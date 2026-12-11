using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Ember.Core.Data.Migrations
{
    /// <summary>
    /// Adds <c>Habits.PillSlotsCipherVersion</c>, <c>PillSlotsCipherIv</c> and <c>PillSlotsCipherText</c>, the pill slots' names and notes
    /// sealed by Private mode. All nullable, null for every existing habit: no data is rewritten, the client seals a habit's text
    /// the next time it unlocks. Down drops the columns; sealed text is lost, the slots' times stay.
    /// </summary>
    public partial class AddHabitPillSlotsCipher : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<string>(
                name: "PillSlotsCipherIv",
                table: "Habits",
                type: "character varying(64)",
                maxLength: 64,
                nullable: true);

            migrationBuilder.AddColumn<string>(
                name: "PillSlotsCipherText",
                table: "Habits",
                type: "character varying(4096)",
                maxLength: 4096,
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "PillSlotsCipherVersion",
                table: "Habits",
                type: "integer",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "PillSlotsCipherIv",
                table: "Habits");

            migrationBuilder.DropColumn(
                name: "PillSlotsCipherText",
                table: "Habits");

            migrationBuilder.DropColumn(
                name: "PillSlotsCipherVersion",
                table: "Habits");
        }
    }
}
