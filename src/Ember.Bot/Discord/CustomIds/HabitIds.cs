namespace Ember.Bot.Discord.CustomIds;

/// <summary><c>/habit</c>: the habit pickers, the add and rename forms, the template picker, grace days and the streaks toggle.</summary>
internal static class HabitIds
{
    public const string SelectCheckIn = "habit:select:checkin";
    public const string SelectShare = "habit:select:share";
    public const string SelectDelete = "habit:select:delete";
    public const string SelectEdit = "habit:select:edit";
    public const string SelectPause = "habit:select:pause";
    public const string SelectFrequency = "habit:select:frequency";
    public const string SelectHistory = "habit:select:history";

    /// <summary>Appended to a <c>Select…</c> id: the pattern of that picker's further menus past its first 25 habits (<see cref="SelectMore"/>).</summary>
    public const string More = ":*";

    public const string ListPagePattern = "habit:list:page:*";
    public const string StatsPagePattern = "habit:stats:page:*";

    /// <summary>The add form; it has no arguments, so the id is its own handler pattern.</summary>
    public const string AddModal = "habit:add:modal";

    /// <summary>The template picker; it has no arguments, so the id is its own handler pattern.</summary>
    public const string TemplateSelect = "habit:template:select";

    public const string RenameModalPattern = "habit:rename:modal:*:*";
    public const string GracePattern = "habit:grace:*";
    public const string StreaksPattern = "habit:streaks:*";

    /// <summary>The rename form for <paramref name="habitId"/> as the clicked button carried it, and the message to update afterwards.</summary>
    public static string RenameModal(string habitId, ulong sourceMessageId) => $"habit:rename:modal:{habitId}:{sourceMessageId}";

    /// <summary>Menu <paramref name="part"/> (from 2) of the habit picker whose first menu is <paramref name="selectId"/>, one of the <c>Select…</c> ids.</summary>
    public static string SelectMore(string selectId, int part) => $"{selectId}:{part}";

    /// <summary>Shows page <paramref name="page"/> (from 0) of <c>/habit list</c>.</summary>
    public static string ListPage(int page) => $"habit:list:page:{page}";

    /// <summary>Shows page <paramref name="page"/> (from 0) of <c>/habit streak</c>.</summary>
    public static string StatsPage(int page) => $"habit:stats:page:{page}";

    public static string Grace(int days) => $"habit:grace:{days}";

    /// <summary>Shows (<c>on</c>) or hides (<c>off</c>) the streak lines.</summary>
    public static string Streaks(bool show) => $"habit:streaks:{(show ? "on" : "off")}";
}
