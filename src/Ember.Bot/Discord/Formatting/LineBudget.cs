using Ember.Core.Localization;

namespace Ember.Bot.Discord.Formatting;

/// <summary>A list of lines in a Discord text with a length cap, such as an embed description, cut short with an "and N more" line.</summary>
internal static class LineBudget
{
    /// <summary>Room kept for the closing "and N more" line, more than it needs.</summary>
    private const int MoreLineRoom = 40;

    /// <summary>
    /// <paramref name="lines"/> joined by line breaks, at most <paramref name="maxLength"/> characters: the lines that fit, then
    /// <paramref name="prefix"/> and <c>list.more</c> counting the rest.
    /// </summary>
    internal static string Join(Texts t, IReadOnlyList<string> lines, int maxLength, string prefix = "")
    {
        var kept = new List<string>();
        var length = 0;
        foreach (var line in lines)
        {
            var room = kept.Count == lines.Count - 1 ? maxLength : maxLength - MoreLineRoom - prefix.Length;
            if (length + line.Length > room) break;
            kept.Add(line);
            length += line.Length + 1;
        }
        if (kept.Count < lines.Count) kept.Add(prefix + t.Format("list.more", lines.Count - kept.Count));
        return string.Join("\n", kept);
    }
}
