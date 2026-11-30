using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace Ember.Core.Data;

internal static class DbErrors
{
    /// <summary>True when the save failed because another row already holds the primary key of <paramref name="table"/>.</summary>
    public static bool IsPrimaryKeyTaken(DbUpdateException exception, string table)
        => exception.InnerException is PostgresException { SqlState: PostgresErrorCodes.UniqueViolation } postgres
            && postgres.ConstraintName == $"PK_{table}";
}
