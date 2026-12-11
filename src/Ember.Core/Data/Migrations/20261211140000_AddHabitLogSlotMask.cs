using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Ember.Core.Data.Migrations
{
    /// <summary>
    /// Adds <c>HabitLogs.SlotMask</c>, the slots a day's check-ins ticked, and fills it for every existing log with its first
    /// <c>Count</c> slots: a count was always shown as that many slots filled from the top, so no tick moves. Down drops the column;
    /// older versions read only <c>Count</c>.
    /// </summary>
    public partial class AddHabitLogSlotMask : Migration
    {
        /// <summary>
        /// The backfill, safe to run again: only logs with check-ins and an empty mask change. The release runbook runs it again after a
        /// rollback to a version without slots and the roll forward, for logs the older version wrote. (Reads repair a mask whose bit
        /// count differs from <c>Count</c> on their own, <see cref="Rules.DaySlots.MaskOf"/>; this keeps the stored rows in step.)
        /// </summary>
        public const string BackfillSql = """
            UPDATE "HabitLogs" SET "SlotMask" = (1 << least("Count", 10)) - 1
            WHERE "Count" > 0 AND "SlotMask" = 0
            """;

        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<int>(
                name: "SlotMask",
                table: "HabitLogs",
                type: "integer",
                nullable: false,
                defaultValue: 0);

            migrationBuilder.Sql(BackfillSql);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "SlotMask",
                table: "HabitLogs");
        }
    }
}
