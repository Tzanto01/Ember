using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Ember.Core.Data.Migrations
{
    /// <summary>
    /// Adds <c>Habits.PeriodWeeks</c>, <c>PeriodAnchor</c> and <c>ReminderDay</c> for every-few-weeks and monthly habits
    /// (<c>FrequencyType</c> 3 needs no column change). All nullable, null for every existing habit: an existing weekly habit stays
    /// every week, reminded on every open day. Down drops the columns; it does not turn monthly habits (FrequencyType 3) back into
    /// weekly ones, which the rollback runbook does before.
    /// </summary>
    public partial class AddHabitPeriods : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AddColumn<DateOnly>(
                name: "PeriodAnchor",
                table: "Habits",
                type: "date",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "PeriodWeeks",
                table: "Habits",
                type: "integer",
                nullable: true);

            migrationBuilder.AddColumn<int>(
                name: "ReminderDay",
                table: "Habits",
                type: "integer",
                nullable: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropColumn(
                name: "PeriodAnchor",
                table: "Habits");

            migrationBuilder.DropColumn(
                name: "PeriodWeeks",
                table: "Habits");

            migrationBuilder.DropColumn(
                name: "ReminderDay",
                table: "Habits");
        }
    }
}
