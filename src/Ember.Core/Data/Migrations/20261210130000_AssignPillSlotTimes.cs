using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Ember.Core.Data.Migrations
{
    /// <summary>
    /// Data only: gives each pill habit whose slot times disagree with its reminder times (every pill habit with reminder times from
    /// before slot times) its reminder times on its slots, placed as <see cref="Rules.PictureRules.AssignTimes"/> places them, so the
    /// stored slots read as they did before. Down leaves the slot times: older versions ignore them and keep reminding from the
    /// reminder times.
    /// </summary>
    public partial class AssignPillSlotTimes : Migration
    {
        /// <summary>
        /// The update, safe to run again: a row whose slot times already equal its first <c>TimesPerDay</c> reminder times (as
        /// <c>HH:mm</c>, without repeats) is left alone. The release runbook runs it again after a rollback to a version without slot
        /// times and the roll forward, for rows the older version edited. Slot names and notes are kept; slots past the last named one
        /// are added only to carry a time. Per row, <c>tt</c> is the target times, <c>st</c> the slot times within the count, and
        /// <c>t</c> the placed times: in place of the slot times when there are as many, else kept where still a target with the rest
        /// in the free slots from the top, else, when that breaks the order, all from the top.
        /// </summary>
        public const string Sql = """
            UPDATE "Habits" AS h SET "PillSlots" = coalesce((
                SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                           'name', coalesce(h."PillSlots" -> (i - 1) ->> 'name', ''),
                           'note', coalesce(h."PillSlots" -> (i - 1) ->> 'note', ''),
                           'time', r.t[i])) ORDER BY i)
                FROM (SELECT greatest(h."TimesPerDay", 0) AS n) AS c
                CROSS JOIN LATERAL (
                    SELECT coalesce(((SELECT array_agg(DISTINCT to_char(x, 'HH24:MI') ORDER BY to_char(x, 'HH24:MI'))
                                      FROM unnest(h."ReminderTimes") AS x))[1:c.n], ARRAY[]::text[]) AS tt,
                           ARRAY(SELECT h."PillSlots" -> (j - 1) ->> 'time' FROM generate_series(1, c.n) AS j ORDER BY j) AS st) AS a
                CROSS JOIN LATERAL (
                    SELECT ARRAY(SELECT j FROM generate_series(1, c.n) AS j WHERE a.st[j] IS NOT NULL ORDER BY j) AS timed,
                           ARRAY(SELECT CASE WHEN a.st[j] = ANY(a.tt) THEN a.st[j] END FROM generate_series(1, c.n) AS j ORDER BY j) AS kept) AS k
                CROSS JOIN LATERAL (
                    SELECT ARRAY(SELECT x FROM unnest(a.tt) WITH ORDINALITY AS u(x, o)
                                 WHERE x <> ALL(array_remove(k.kept, NULL)) ORDER BY o) AS rest) AS m
                CROSS JOIN LATERAL (
                    SELECT ARRAY(SELECT coalesce(k.kept[j], m.rest[(SELECT count(*) FROM generate_series(1, j) AS g WHERE k.kept[g] IS NULL)::int])
                                 FROM generate_series(1, c.n) AS j ORDER BY j) AS filled) AS f
                CROSS JOIN LATERAL (
                    SELECT CASE
                        WHEN cardinality(k.timed) = cardinality(a.tt)
                            THEN ARRAY(SELECT a.tt[array_position(k.timed, j)] FROM generate_series(1, c.n) AS j ORDER BY j)
                        WHEN coalesce((SELECT bool_and(q.v > q.p) FROM (SELECT u.v, lag(u.v) OVER (ORDER BY u.o) AS p
                                       FROM unnest(f.filled) WITH ORDINALITY AS u(v, o) WHERE u.v IS NOT NULL) AS q), true)
                            THEN f.filled
                        ELSE a.tt END AS t) AS r
                CROSS JOIN LATERAL generate_series(1, greatest(
                    (SELECT coalesce(max(e.n), 0)::int FROM jsonb_array_elements(h."PillSlots") WITH ORDINALITY AS e(slot, n)
                     WHERE e.slot ->> 'name' <> '' OR e.slot ->> 'note' <> ''),
                    (SELECT coalesce(max(u.o), 0)::int FROM unnest(r.t) WITH ORDINALITY AS u(v, o) WHERE u.v IS NOT NULL))) AS i
            ), '[]')
            WHERE h."Picture" = 1 AND (
                ARRAY(SELECT e.slot ->> 'time' FROM jsonb_array_elements(h."PillSlots") WITH ORDINALITY AS e(slot, n)
                      WHERE e.slot ->> 'time' IS NOT NULL ORDER BY e.n)
                IS DISTINCT FROM
                coalesce(((SELECT array_agg(DISTINCT to_char(x, 'HH24:MI') ORDER BY to_char(x, 'HH24:MI'))
                           FROM unnest(h."ReminderTimes") AS x))[1:greatest(h."TimesPerDay", 0)], ARRAY[]::text[])
                OR EXISTS (SELECT 1 FROM jsonb_array_elements(h."PillSlots") WITH ORDINALITY AS e(slot, n)
                           WHERE e.n > h."TimesPerDay" AND e.slot ->> 'time' IS NOT NULL));
            """;

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql(Sql);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
        }
    }
}
