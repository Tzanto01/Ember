using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Ember.Core.Data.Migrations
{
    /// <summary>
    /// Data only: gives each pill habit whose slot times disagree with its reminder times (every pill habit with reminder times from
    /// before slot times) its reminder times on its slots from the top, as <see cref="Rules.PictureRules.AssignTimes"/> does for a
    /// habit without slot times. Down leaves the slot times: older versions ignore them and keep reminding from the reminder times.
    /// </summary>
    public partial class AssignPillSlotTimes : Migration
    {
        /// <summary>
        /// The update, safe to run again: a row whose slot times already equal its first <c>TimesPerDay</c> reminder times (as
        /// <c>HH:mm</c>, without repeats) is left alone. The release runbook runs it again after a rollback to a version without slot
        /// times and the roll forward, for rows the older version edited. Slot names and notes are kept; slots past the last named one
        /// are added only to carry a time.
        /// </summary>
        public const string Sql = """
            UPDATE "Habits" AS h SET "PillSlots" = coalesce((
                SELECT jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
                           'name', coalesce(h."PillSlots" -> (i - 1) ->> 'name', ''),
                           'note', coalesce(h."PillSlots" -> (i - 1) ->> 'note', ''),
                           'time', CASE WHEN i <= h."TimesPerDay" THEN s.t[i] END)) ORDER BY i)
                FROM (SELECT array_agg(DISTINCT to_char(x, 'HH24:MI') ORDER BY to_char(x, 'HH24:MI')) AS t
                      FROM unnest(h."ReminderTimes") AS x) AS s,
                     generate_series(1, greatest(
                         (SELECT coalesce(max(e.n), 0)::int FROM jsonb_array_elements(h."PillSlots") WITH ORDINALITY AS e(slot, n)
                          WHERE e.slot ->> 'name' <> '' OR e.slot ->> 'note' <> ''),
                         least(coalesce(cardinality(s.t), 0), h."TimesPerDay"))) AS i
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
