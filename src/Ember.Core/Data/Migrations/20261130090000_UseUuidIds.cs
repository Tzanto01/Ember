using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Ember.Core.Data.Migrations
{
    /// <summary>
    /// Gives habits, routines and moods UUID keys (API v1.34). Hand-written: every existing row keeps its identity through
    /// <see cref="Rules.Ids.LegacyId"/> of its int id, computed in SQL by <see cref="LegacyUuidFunction"/>, and the int stays in a nullable
    /// <c>LegacyId</c> column until step 5. Every foreign key follows its parent, and the Today order keys (<c>h:&lt;id&gt;</c>,
    /// <c>r:&lt;id&gt;</c>) and plaintext <c>custom:&lt;id&gt;</c> moods are rewritten in place, keeping their order. Runs in one transaction
    /// and takes <c>ACCESS EXCLUSIVE</c> on every table it touches. <see cref="Down"/> restores the int keys from <c>LegacyId</c>, numbering
    /// rows made after the migration after the largest one.
    /// </summary>
    public partial class UseUuidIds : Migration
    {
        /// <summary>
        /// Creates <c>pg_temp.legacy_uuid(kind text, n int)</c>, the SQL twin of <see cref="Rules.Ids.LegacyId"/>; the legacy-ids fixture
        /// holds both to the same bytes.
        /// </summary>
        public const string LegacyUuidFunction = """
            CREATE OR REPLACE FUNCTION pg_temp.legacy_uuid(kind text, n int) RETURNS uuid LANGUAGE plpgsql IMMUTABLE STRICT AS $$
            DECLARE
                b bytea := substring(sha256(convert_to('ember-legacy:' || kind || ':' || n::text, 'UTF8')) FROM 1 FOR 16);
            BEGIN
                b := set_byte(b, 6, (get_byte(b, 6) & 15) | 128);
                b := set_byte(b, 8, (get_byte(b, 8) & 63) | 128);
                RETURN encode(b, 'hex')::uuid;
            END $$;
            """;

        /// <summary>
        /// Creates <c>pg_temp.legacy_key(key text, prefix text, kind text)</c>: <c>prefix || legacy_uuid(kind, n)</c> for a key that is
        /// <c>prefix</c> followed by a positive int <c>n</c> in canonical form, as Ember stored them, any other key unchanged.
        /// </summary>
        private const string LegacyKeyFunction = """
            CREATE OR REPLACE FUNCTION pg_temp.legacy_key(key text, prefix text, kind text) RETURNS text LANGUAGE plpgsql IMMUTABLE AS $$
            DECLARE
                digits text;
            BEGIN
                IF key IS NULL OR left(key, length(prefix)) <> prefix THEN
                    RETURN key;
                END IF;
                digits := substr(key, length(prefix) + 1);
                IF digits !~ '^[1-9][0-9]{0,9}$' THEN
                    RETURN key;
                END IF;
                IF digits::bigint > 2147483647 THEN
                    RETURN key;
                END IF;
                RETURN prefix || pg_temp.legacy_uuid(kind, digits::int)::text;
            END $$;
            """;

        private sealed record Parent(string Table, string Kind);

        private sealed record Child(string Table, string Column, string Parent, string Kind, bool Required, string OnDelete, string Index,
            bool Unique);

        private static readonly Parent[] Parents = [new("Habits", "habit"), new("Routines", "routine"), new("Moods", "mood")];

        private static readonly Child[] Children =
        [
            new("Habits", "RoutineId", "Routines", "routine", false, "SET NULL", "\"RoutineId\"", false),
            new("HabitLogs", "HabitId", "Habits", "habit", true, "CASCADE", "\"HabitId\", \"Date\"", true),
            new("HabitSlips", "HabitId", "Habits", "habit", true, "CASCADE", "\"HabitId\", \"Date\"", true),
            new("MadeItDays", "HabitId", "Habits", "habit", true, "CASCADE", "\"HabitId\", \"Date\"", true),
            new("HabitNotes", "HabitId", "Habits", "habit", true, "CASCADE", "\"HabitId\", \"Date\"", true),
            new("ReminderActionTokens", "HabitId", "Habits", "habit", true, "CASCADE", "\"HabitId\"", false),
            new("ReminderMessages", "HabitId", "Habits", "habit", false, "CASCADE", "\"HabitId\"", false),
            new("ReminderMessages", "RoutineId", "Routines", "routine", false, "CASCADE", "\"RoutineId\"", false),
            new("PushReminders", "HabitId", "Habits", "habit", false, "CASCADE", "\"HabitId\"", false),
            new("PushReminders", "RoutineId", "Routines", "routine", false, "CASCADE", "\"RoutineId\"", false),
        ];

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(LegacyUuidFunction);
            migrationBuilder.Sql(LegacyKeyFunction);
            migrationBuilder.Sql("""ALTER TABLE "DayNotes" ALTER COLUMN "Mood" TYPE character varying(64);""");

            foreach (var c in Children)
                migrationBuilder.Sql($"""
                    ALTER TABLE "{c.Table}" ADD "{c.Column}Uuid" uuid;
                    UPDATE "{c.Table}" SET "{c.Column}Uuid" = pg_temp.legacy_uuid('{c.Kind}', "{c.Column}") WHERE "{c.Column}" IS NOT NULL;
                    ALTER TABLE "{c.Table}" DROP COLUMN "{c.Column}";
                    ALTER TABLE "{c.Table}" RENAME COLUMN "{c.Column}Uuid" TO "{c.Column}";
                    {NotNull(c)}
                    """);

            foreach (var p in Parents)
                migrationBuilder.Sql($"""
                    ALTER TABLE "{p.Table}" ADD "NewId" uuid;
                    UPDATE "{p.Table}" SET "NewId" = pg_temp.legacy_uuid('{p.Kind}', "Id");
                    ALTER TABLE "{p.Table}" DROP CONSTRAINT "PK_{p.Table}";
                    ALTER TABLE "{p.Table}" ALTER COLUMN "Id" DROP IDENTITY IF EXISTS;
                    ALTER TABLE "{p.Table}" ALTER COLUMN "Id" DROP DEFAULT;
                    ALTER TABLE "{p.Table}" ALTER COLUMN "Id" DROP NOT NULL;
                    ALTER TABLE "{p.Table}" RENAME COLUMN "Id" TO "LegacyId";
                    ALTER TABLE "{p.Table}" RENAME COLUMN "NewId" TO "Id";
                    ALTER TABLE "{p.Table}" ALTER COLUMN "Id" SET NOT NULL;
                    ALTER TABLE "{p.Table}" ADD CONSTRAINT "PK_{p.Table}" PRIMARY KEY ("Id");
                    """);

            foreach (var c in Children) migrationBuilder.Sql(Link(c));

            migrationBuilder.Sql("""
                UPDATE "AspNetUsers" u SET "TodayOrder" = ARRAY(
                    SELECT pg_temp.legacy_key(pg_temp.legacy_key(t.k, 'h:', 'habit'), 'r:', 'routine')
                    FROM unnest(u."TodayOrder") WITH ORDINALITY AS t(k, i)
                    ORDER BY t.i)
                WHERE u."TodayOrder" IS NOT NULL;
                UPDATE "DayNotes" SET "Mood" = pg_temp.legacy_key("Mood", 'custom:', 'mood')
                WHERE "CipherVersion" IS NULL AND "Mood" LIKE 'custom:%';
                DROP FUNCTION pg_temp.legacy_key(text, text, text);
                DROP FUNCTION pg_temp.legacy_uuid(text, int);
                """);

            migrationBuilder.Sql($"ANALYZE {string.Join(", ", Tables())};");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            foreach (var p in Parents)
                migrationBuilder.Sql($"""
                    UPDATE "{p.Table}" t SET "LegacyId" = n.id
                    FROM (
                        SELECT "Id", (SELECT COALESCE(MAX("LegacyId"), 0) FROM "{p.Table}") + row_number() OVER (ORDER BY "CreatedAt", "Id") AS id
                        FROM "{p.Table}" WHERE "LegacyId" IS NULL
                    ) n
                    WHERE t."Id" = n."Id";
                    """);

            migrationBuilder.Sql("""
                UPDATE "AspNetUsers" u SET "TodayOrder" = ARRAY(
                    SELECT COALESCE('h:' || h."LegacyId", 'r:' || r."LegacyId", t.k)
                    FROM unnest(u."TodayOrder") WITH ORDINALITY AS t(k, i)
                    LEFT JOIN "Habits" h ON t.k = 'h:' || h."Id"::text
                    LEFT JOIN "Routines" r ON t.k = 'r:' || r."Id"::text
                    ORDER BY t.i)
                WHERE u."TodayOrder" IS NOT NULL;
                UPDATE "DayNotes" n SET "Mood" = 'custom:' || m."LegacyId"
                FROM "Moods" m
                WHERE n."CipherVersion" IS NULL AND n."Mood" = 'custom:' || m."Id"::text;
                ALTER TABLE "DayNotes" ALTER COLUMN "Mood" TYPE character varying(32);
                """);

            foreach (var c in Children)
                migrationBuilder.Sql($"""
                    ALTER TABLE "{c.Table}" ADD "{c.Column}Int" integer;
                    UPDATE "{c.Table}" c SET "{c.Column}Int" = p."LegacyId" FROM "{c.Parent}" p WHERE p."Id" = c."{c.Column}";
                    ALTER TABLE "{c.Table}" DROP COLUMN "{c.Column}";
                    ALTER TABLE "{c.Table}" RENAME COLUMN "{c.Column}Int" TO "{c.Column}";
                    {NotNull(c)}
                    """);

            foreach (var p in Parents)
                migrationBuilder.Sql($"""
                    ALTER TABLE "{p.Table}" DROP CONSTRAINT "PK_{p.Table}";
                    ALTER TABLE "{p.Table}" DROP COLUMN "Id";
                    ALTER TABLE "{p.Table}" RENAME COLUMN "LegacyId" TO "Id";
                    ALTER TABLE "{p.Table}" ALTER COLUMN "Id" SET NOT NULL;
                    ALTER TABLE "{p.Table}" ALTER COLUMN "Id" ADD GENERATED BY DEFAULT AS IDENTITY;
                    SELECT setval(pg_get_serial_sequence('"{p.Table}"', 'Id'), COALESCE(MAX("Id"), 1), MAX("Id") IS NOT NULL) FROM "{p.Table}";
                    ALTER TABLE "{p.Table}" ADD CONSTRAINT "PK_{p.Table}" PRIMARY KEY ("Id");
                    """);

            foreach (var c in Children) migrationBuilder.Sql(Link(c));
        }

        private static string NotNull(Child c) => c.Required ? $"""ALTER TABLE "{c.Table}" ALTER COLUMN "{c.Column}" SET NOT NULL;""" : "";

        private static string Link(Child c)
        {
            var index = $"IX_{c.Table}_{c.Index.Replace("\"", "").Replace(", ", "_")}";
            return $"""
                CREATE {(c.Unique ? "UNIQUE " : "")}INDEX "{index}" ON "{c.Table}" ({c.Index});
                ALTER TABLE "{c.Table}" ADD CONSTRAINT "FK_{c.Table}_{c.Parent}_{c.Column}"
                    FOREIGN KEY ("{c.Column}") REFERENCES "{c.Parent}" ("Id") ON DELETE {c.OnDelete};
                """;
        }

        private static IEnumerable<string> Tables()
            => Parents.Select(p => p.Table).Concat(Children.Select(c => c.Table)).Append("DayNotes").Append("AspNetUsers").Distinct()
                .Select(t => $"\"{t}\"");
    }
}
