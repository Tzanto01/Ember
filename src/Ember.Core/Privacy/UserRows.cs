using System.Linq.Expressions;
using System.Reflection;
using Ember.Core.Data;
using Ember.Core.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Query;

namespace Ember.Core.Privacy;

/// <summary>
/// Queries over the rows of the <see cref="DataLifecycle"/> entities a user owns directly through their <c>UserId</c>, so a table set
/// chosen by a registry rule is checked, deleted or moved without listing its tables again.
/// </summary>
internal static class UserRows
{
    private const string Owner = "UserId";

    /// <summary>The registry entities owned directly through <c>UserId</c> that match <paramref name="rule"/>, in registry order.</summary>
    public static Type[] Matching(Func<UserData, bool> rule)
        => DataLifecycle.Entities.Where(e => e.Owner == Owner && rule(e)).Select(e => e.Entity).ToArray();

    /// <summary>Whether the user holds a row of any of <paramref name="entities"/>.</summary>
    public static Expression<Func<User, bool>> HoldsAny(EmberDbContext db, IEnumerable<Type> entities)
    {
        var user = Expression.Parameter(typeof(User), "u");
        var body = entities.Aggregate((Expression)Expression.Constant(false),
            (any, entity) => Expression.OrElse(any, Generic<Expression>(nameof(Holds), entity, db, user)));
        return Expression.Lambda<Func<User, bool>>(body, user);
    }

    /// <summary>Whether the user holds no row of any of <paramref name="entities"/>.</summary>
    public static Expression<Func<User, bool>> HoldsNone(EmberDbContext db, IEnumerable<Type> entities)
    {
        var any = HoldsAny(db, entities);
        return Expression.Lambda<Func<User, bool>>(Expression.Not(any.Body), any.Parameters);
    }

    /// <summary>Deletes the user's rows of each of <paramref name="entities"/>, in order.</summary>
    public static async Task DeleteAsync(EmberDbContext db, IEnumerable<Type> entities, Guid userId, CancellationToken cancellationToken)
    {
        foreach (var entity in entities)
            await Generic<Task<int>>(nameof(Delete), entity, db, userId, cancellationToken);
    }

    /// <summary>Gives each of <paramref name="entities"/>' rows of <paramref name="fromUserId"/> to <paramref name="toUserId"/>, in order.</summary>
    public static async Task MoveAsync(EmberDbContext db, IEnumerable<Type> entities, Guid fromUserId, Guid toUserId,
        CancellationToken cancellationToken)
    {
        foreach (var entity in entities)
            await Generic<Task<int>>(nameof(Move), entity, db, fromUserId, toUserId, cancellationToken);
    }

    /// <summary>Either of two conditions on a user, as one expression EF can translate.</summary>
    public static Expression<Func<User, bool>> Or(Expression<Func<User, bool>> left, Expression<Func<User, bool>> right)
        => Expression.Lambda<Func<User, bool>>(
            Expression.OrElse(left.Body, ReplacingExpressionVisitor.Replace(right.Parameters[0], left.Parameters[0], right.Body)),
            left.Parameters);

    private static IQueryable<T> Rows<T>(EmberDbContext db, Guid userId) where T : class
        => db.Set<T>().Where(row => EF.Property<Guid?>(row, Owner) == userId);

    private static Expression Holds<T>(EmberDbContext db, ParameterExpression user) where T : class
    {
        Expression<Func<User, bool>> holds = u => db.Set<T>().Any(row => EF.Property<Guid?>(row, Owner) == u.Id);
        return ReplacingExpressionVisitor.Replace(holds.Parameters[0], user, holds.Body);
    }

    private static Task<int> Delete<T>(EmberDbContext db, Guid userId, CancellationToken cancellationToken) where T : class
        => Rows<T>(db, userId).ExecuteDeleteAsync(cancellationToken);

    private static Task<int> Move<T>(EmberDbContext db, Guid fromUserId, Guid toUserId, CancellationToken cancellationToken) where T : class
        => Rows<T>(db, fromUserId).ExecuteUpdateAsync(s => s.SetProperty(row => EF.Property<Guid?>(row, Owner), toUserId), cancellationToken);

    private static TResult Generic<TResult>(string method, Type entity, params object[] arguments)
        => (TResult)typeof(UserRows).GetMethod(method, BindingFlags.NonPublic | BindingFlags.Static)!
            .MakeGenericMethod(entity).Invoke(null, arguments)!;
}
