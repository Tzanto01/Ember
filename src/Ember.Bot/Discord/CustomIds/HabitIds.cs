namespace Ember.Bot.Discord.CustomIds;

/// <summary><c>/habit</c>: the habit pickers and the add and rename forms.</summary>
internal static class HabitIds
{
    public const string SelectManage = "habit:select:manage";
    public const string SelectShare = "habit:select:share";

    /// <summary>Appended to a <c>Select…</c> id: the pattern of that picker's further menus past its first 25 habits (<see cref="SelectMore"/>).</summary>
    public const string More = ":*";

    /// <summary>The add form; it has no arguments, so the id is its own handler pattern.</summary>
    public const string AddModal = "habit:add:modal";

    public const string RenameModalPattern = "habit:rename:modal:*";

    public static string RenameModal(Guid habitId) => $"habit:rename:modal:{habitId}";

    /// <summary>Menu <paramref name="part"/> (from 2) of the habit picker whose first menu is <paramref name="selectId"/>, one of the <c>Select…</c> ids.</summary>
    public static string SelectMore(string selectId, int part) => $"{selectId}:{part}";
}
