using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Ember.Core.Data.Migrations
{
    /// <summary>
    /// Adds <c>Habits.StartedOn</c>, the first day a build habit counts from when the user chose one. Nullable, null for every existing
    /// habit (no backfill): null means the creation day, as before. Down drops the column.
    /// </summary>
    public partial class AddHabitStartedOn : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateOnly>(
                name: "StartedOn",
                table: "Habits",
                type: "date",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "StartedOn",
                table: "Habits");
        }
    }
}
