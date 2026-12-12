using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace Ember.Core.Data.Migrations
{
    /// <summary>
    /// Lets the "What helps me" list be plaintext: makes <c>UserHelps.Encrypted</c> nullable and adds <c>UserHelps.Items</c> (<c>jsonb</c>,
    /// nullable), with a check constraint that exactly one of the two is set. Existing rows keep their ciphertext; nothing is rewritten.
    /// Down deletes the plaintext lists (back them up first, see the contract's rollback steps), then drops the column and makes
    /// <c>Encrypted</c> required again.
    /// </summary>
    public partial class AddUserHelpsItems : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.AlterColumn<string>(
                name: "Encrypted",
                table: "UserHelps",
                type: "character varying(16384)",
                maxLength: 16384,
                nullable: true,
                oldClrType: typeof(string),
                oldType: "character varying(16384)",
                oldMaxLength: 16384);

            migrationBuilder.AddColumn<string>(
                name: "Items",
                table: "UserHelps",
                type: "jsonb",
                nullable: true);

            migrationBuilder.AddCheckConstraint(
                name: "CK_UserHelps_OneForm",
                table: "UserHelps",
                sql: "(\"Encrypted\" IS NULL) <> (\"Items\" IS NULL)");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.Sql("DELETE FROM \"UserHelps\" WHERE \"Items\" IS NOT NULL;");

            migrationBuilder.DropCheckConstraint(
                name: "CK_UserHelps_OneForm",
                table: "UserHelps");

            migrationBuilder.DropColumn(
                name: "Items",
                table: "UserHelps");

            migrationBuilder.AlterColumn<string>(
                name: "Encrypted",
                table: "UserHelps",
                type: "character varying(16384)",
                maxLength: 16384,
                nullable: false,
                defaultValue: "",
                oldClrType: typeof(string),
                oldType: "character varying(16384)",
                oldMaxLength: 16384,
                oldNullable: true);
        }
    }
}
