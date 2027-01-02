using Ember.Core.Localization;
using Ember.Core.Models;

namespace Ember.Core.Rules;

/// <summary>
/// A change to an account's <see cref="UserSettings"/> as <c>PATCH /me</c>, an import or the bot sends it, each field as sent; null keeps
/// the current value. <c>Units</c> is <c>metric</c> or <c>imperial</c>. <c>TipsSeen</c> lists tips to mark seen (unknown ids are
/// ignored); <c>TodayOrder</c> replaces the Today order with the entries that name one of the account's habits outside a routine or
/// routines.
/// </summary>
public sealed record SettingsChange(
    string? Timezone = null, int? GraceDaysPerWeek = null, string? Theme = null, int? SecondReminderMinutes = null, bool? ShowStreaks = null,
    string? Language = null, bool? CalmMode = null, bool? OfferHabitNote = null, bool? SuggestPictures = null, string? Units = null,
    bool? DiscordWeeklySummary = null, IReadOnlyList<string?>? TipsSeen = null, IReadOnlyList<string?>? TodayOrder = null,
    int? DayEndHour = null)
{
    /// <summary>
    /// <paramref name="current"/> with this change's fields; only for a change <see cref="SettingsValidation.Validate"/> found no errors
    /// in. <c>TipsSeen</c> and <c>TodayOrder</c> are not applied here, since they depend on what is stored.
    /// </summary>
    public UserSettings ApplyTo(UserSettings current) => current with
    {
        Timezone = Timezone is null ? current.Timezone : SettingsValidation.FindIanaZone(Timezone)!.Id,
        GraceDaysPerWeek = GraceDaysPerWeek ?? current.GraceDaysPerWeek,
        Theme = Theme ?? current.Theme,
        SecondReminderMinutes = SecondReminderMinutes ?? current.SecondReminderMinutes,
        ShowStreaks = ShowStreaks ?? current.ShowStreaks,
        Language = Language ?? current.Language,
        CalmMode = CalmMode ?? current.CalmMode,
        OfferHabitNote = OfferHabitNote ?? current.OfferHabitNote,
        SuggestPictures = SuggestPictures ?? current.SuggestPictures,
        Units = SettingsValidation.ParseUnits(Units) ?? current.Units,
        DiscordWeeklySummary = DiscordWeeklySummary ?? current.DiscordWeeklySummary,
        DayEndHour = DayEndHour ?? current.DayEndHour,
    };
}

/// <summary>
/// The settings rules every write path checks: <c>PATCH /me</c> and the import check what they were sent here, and
/// <see cref="Services.UserSettingsService"/> checks what it is about to store. Errors are keyed by the API's field names (camelCase) in
/// the order found, each with the API's message; an empty result means the change may be stored.
/// </summary>
public static class SettingsValidation
{
    public static Dictionary<string, string[]> Validate(SettingsChange change)
    {
        var errors = new Dictionary<string, string[]>();
        if (change.Timezone is not null && FindIanaZone(change.Timezone) is null)
            errors["timezone"] = ["Unknown IANA timezone."];
        if (change.GraceDaysPerWeek is < 0 or > 3)
            errors["graceDaysPerWeek"] = ["Must be between 0 and 3."];
        if (change.Theme is not null && !UserSettings.Themes.Contains(change.Theme))
            errors["theme"] = ["Unknown theme."];
        if (change.SecondReminderMinutes is { } minutes && !UserSettings.SecondReminderChoices.Contains(minutes))
            errors["secondReminderMinutes"] = ["Must be 0, 15, 30, 60 or 120."];
        if (change.Language is not null && !Languages.All.Contains(change.Language))
            errors["language"] = ["Must be en or de."];
        if (change.TodayOrder?.Count > UserSettings.MaxTodayOrderEntries)
            errors["todayOrder"] = [$"At most {UserSettings.MaxTodayOrderEntries} entries."];
        if (change.Units is not null && ParseUnits(change.Units) is null)
            errors["units"] = ["Must be metric or imperial."];
        if (change.DayEndHour is < 0 or > UserSettings.MaxDayEndHour)
            errors["dayEndHour"] = [$"Must be between 0 and {UserSettings.MaxDayEndHour}."];
        return errors;
    }

    /// <summary>The system time zone with the IANA id <paramref name="id"/>; null for a Windows id or an unknown one.</summary>
    internal static TimeZoneInfo? FindIanaZone(string id)
        => TimeZoneInfo.TryFindSystemTimeZoneById(id, out var zone) && zone.HasIanaId ? zone : null;

    /// <summary>The <see cref="UnitSystem"/> named <c>metric</c> or <c>imperial</c>; null for null or any other name.</summary>
    internal static UnitSystem? ParseUnits(string? units) => units switch
    {
        "metric" => UnitSystem.Metric,
        "imperial" => UnitSystem.Imperial,
        _ => null,
    };
}
