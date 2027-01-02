using Ember.Core.Data;
using Ember.Core.Models;
using Ember.Core.Rules;
using Microsoft.EntityFrameworkCore;

namespace Ember.Core.Services;

/// <summary>
/// The account's <see cref="UserSettings"/>: reading them (an account that doesn't exist reads as the defaults), the local day they
/// lead to, and changing them.
/// </summary>
public class UserSettingsService
{
    private readonly EmberDbContext _db;
    private readonly TimeProvider _time;

    public UserSettingsService(EmberDbContext db, TimeProvider time)
    {
        _db = db;
        _time = time;
    }

    /// <summary>The account's settings, not tracked; the defaults when the account doesn't exist.</summary>
    public async Task<UserSettings> GetAsync(Guid userId)
        => await _db.Users.Where(u => u.Id == userId).Select(u => u.Settings).FirstOrDefaultAsync() ?? new UserSettings();

    public async Task<int> GetGraceDaysAsync(Guid userId) => (await GetAsync(userId)).GraceDaysPerWeek;

    public async Task<string> GetLanguageAsync(Guid userId) => (await GetAsync(userId)).Language;

    /// <summary>The account's time zone; UTC when its id is unknown.</summary>
    public async Task<TimeZoneInfo> GetTimeZoneAsync(Guid userId) => TimeZones.Find((await GetAsync(userId)).Timezone) ?? TimeZoneInfo.Utc;

    /// <summary>The account's current day (<see cref="TimeZones.LocalToday(UserSettings, DateTimeOffset)"/>; UTC when its time zone is unknown).</summary>
    public async Task<DateOnly> GetLocalTodayAsync(Guid userId) => TimeZones.LocalToday(await GetAsync(userId), _time.GetUtcNow());

    /// <summary>The date on the account's calendar (<see cref="TimeZones.CalendarToday"/>), for real dates rather than habit days.</summary>
    public async Task<DateOnly> GetCalendarTodayAsync(Guid userId) => TimeZones.CalendarToday((await GetAsync(userId)).Timezone, _time.GetUtcNow());

    public async Task<bool> HasTimezoneSetAsync(Guid userId) => (await GetAsync(userId)).Timezone != "UTC";

    public async Task<bool> GetShowStreaksAsync(Guid userId) => (await GetAsync(userId)).ShowStreaks;

    /// <summary>
    /// Whether the bot should ask the streaks question: the account exists, shows no streaks and has not seen the
    /// <see cref="UserSettings.StreaksTip"/>.
    /// </summary>
    public async Task<bool> NeedsStreaksQuestionAsync(Guid userId)
        => await _db.Users.AnyAsync(u => u.Id == userId && !u.Settings.ShowStreaks && !u.Settings.TipsSeen.Contains(UserSettings.StreaksTip));

    /// <summary>
    /// The user's own change (<c>PATCH /me</c>, the bot), stored like <see cref="StoreAsync"/>; setting <c>ShowStreaks</c> also answers
    /// the <see cref="UserSettings.StreaksTip"/>. Returns the field errors; nothing is stored when there are any.
    /// </summary>
    public Task<Dictionary<string, string[]>> UpdateAsync(Guid userId, SettingsChange change)
        => StoreAsync(userId, change.ShowStreaks is null ? change : change with { TipsSeen = [.. change.TipsSeen ?? [], UserSettings.StreaksTip] });

    /// <summary>
    /// Checks <paramref name="change"/> (<see cref="SettingsValidation.Validate"/>) and, without errors, stores it: the account's settings
    /// are read fresh, changed and saved once, writing only the settings whose value changed. Tips are then added with
    /// <see cref="MarkTipSeenAsync"/>, and a Today order keeps the entries <see cref="SetTodayOrderAsync"/> keeps. Doesn't reschedule
    /// reminders, and stores nothing for an account that doesn't exist. Afterwards the tracked account holds the stored settings.
    /// </summary>
    internal async Task<Dictionary<string, string[]>> StoreAsync(Guid userId, SettingsChange change)
    {
        var errors = SettingsValidation.Validate(change);
        if (errors.Count > 0) return errors;

        var order = change.TodayOrder is { } wanted ? await OwnEntriesAsync(userId, wanted) : null;
        var user = await SaveSettingsAsync(userId, current => order is null ? change.ApplyTo(current) : change.ApplyTo(current) with { TodayOrder = order });
        if (user is null) return errors;

        var newTips = (change.TipsSeen ?? []).OfType<string>().Where(UserSettings.TipIds.Contains).Except(user.Settings.TipsSeen).ToList();
        foreach (var tip in newTips) await MarkTipSeenAsync(userId, tip);
        if (newTips.Count > 0) await _db.Entry(user).ReloadAsync();
        return errors;
    }

    /// <summary>
    /// Stores <paramref name="order"/> as the account's <see cref="UserSettings.TodayOrder"/>, keeping only the first occurrence of each
    /// <c>h:&lt;id&gt;</c> of the user's habits outside a routine and <c>r:&lt;id&gt;</c> of the user's routines, in canonical form.
    /// Null resets to automatic. Returns what was stored. Callers enforce <see cref="UserSettings.MaxTodayOrderEntries"/>.
    /// </summary>
    public async Task<List<string>?> SetTodayOrderAsync(Guid userId, IReadOnlyList<string?>? order)
    {
        var kept = order is null ? null : await OwnEntriesAsync(userId, order);
        await SaveSettingsAsync(userId, current => current with { TodayOrder = kept });
        return kept;
    }

    /// <summary>
    /// Adds <paramref name="tipId"/> to the account's <see cref="UserSettings.TipsSeen"/> unless it is already there. One atomic
    /// statement, so tips marked at the same time all stay.
    /// </summary>
    public Task MarkTipSeenAsync(Guid userId, string tipId)
        => _db.Database.ExecuteSqlAsync(
            $"""UPDATE "AspNetUsers" SET "TipsSeen" = array_append("TipsSeen", {tipId}) WHERE "Id" = {userId} AND NOT ({tipId} = ANY("TipsSeen"))""");

    private async Task<List<string>> OwnEntriesAsync(Guid userId, IReadOnlyList<string?> order)
    {
        var valid = (await _db.Habits.Where(h => h.UserId == userId && h.RoutineId == null).Select(h => h.Id).ToListAsync())
            .Select(id => $"h:{id}")
            .Concat((await _db.Routines.Where(r => r.UserId == userId).Select(r => r.Id).ToListAsync()).Select(id => $"r:{id}"))
            .ToHashSet();
        var seen = new HashSet<string>();
        return order.OfType<string>().Where(k => valid.Contains(k) && seen.Add(k)).ToList();
    }

    /// <summary>
    /// Applies <paramref name="change"/> to the account's stored settings and saves once, writing only the changed columns. The save
    /// carries Identity's <c>ConcurrencyStamp</c>, so a sign-in or other account write landing in between makes it read the account
    /// again and apply the change to that, up to three times. Returns the saved account, or null when it doesn't exist.
    /// </summary>
    private async Task<User?> SaveSettingsAsync(Guid userId, Func<UserSettings, UserSettings> change)
    {
        for (var attempt = 1; ; attempt++)
        {
            if (await FreshUserAsync(userId) is not { } user) return null;
            user.Settings = change(user.Settings);
            try
            {
                await _db.SaveChangesAsync();
                return user;
            }
            catch (DbUpdateConcurrencyException) when (attempt < 3)
            {
            }
        }
    }

    /// <summary>The tracked account with its stored values, reloaded when this context already tracked it; null when it doesn't exist.</summary>
    private async Task<User?> FreshUserAsync(Guid userId)
    {
        if (_db.Users.Local.FindEntry(userId) is not { } tracked) return await _db.Users.FirstOrDefaultAsync(u => u.Id == userId);

        await tracked.ReloadAsync();
        return tracked.State == EntityState.Detached ? null : tracked.Entity;
    }
}
