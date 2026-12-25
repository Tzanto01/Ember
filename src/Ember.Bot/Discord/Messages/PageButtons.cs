using Discord;
using Ember.Core.Localization;

namespace Ember.Bot.Discord.Messages;

/// <summary>Paging a card: its page number and the back and next buttons.</summary>
internal static class PageButtons
{
    /// <summary>
    /// Back and next for <paramref name="page"/> (from 0) of <paramref name="pages"/>, each carrying the page it opens; none for a single page.
    /// On the first and the last page the button that leads nowhere is disabled.
    /// </summary>
    internal static IEnumerable<ButtonBuilder> For(Texts t, int page, int pages, Func<int, string> pageId) => pages < 2 ? [] :
    [
        ButtonBuilder.CreateSecondaryButton(t.Get("common.page.back"), pageId(Math.Max(page - 1, 0))).WithDisabled(page == 0),
        ButtonBuilder.CreateSecondaryButton(t.Get("common.page.next"), pageId(Math.Min(page + 1, pages - 1))).WithDisabled(page == pages - 1),
    ];

    /// <summary>How many pages of <paramref name="pageSize"/> hold <paramref name="count"/> items, and <paramref name="page"/> clamped into them.</summary>
    internal static (int Page, int Pages) Clamp(int page, int count, int pageSize)
    {
        var pages = Math.Max(1, (count + pageSize - 1) / pageSize);
        return (Math.Clamp(page, 0, pages - 1), pages);
    }
}
