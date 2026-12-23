using Discord;
using Ember.Core.Localization;

namespace Ember.Bot.Discord.Messages;

/// <summary>The back and next buttons under a paged reply such as <c>/habit list</c>, each carrying the page it opens.</summary>
internal static class PageButtons
{
    /// <summary>
    /// Adds back and next on a row of their own below the rows <paramref name="builder"/> already has, for <paramref name="page"/> (from 0)
    /// of <paramref name="pages"/>; nothing for a single page. On the first and the last page the button that leads nowhere is disabled.
    /// </summary>
    internal static ComponentBuilder Add(ComponentBuilder builder, Texts t, int page, int pages, Func<int, string> pageId)
    {
        if (pages < 2) return builder;
        var row = builder.ActionRows?.Count ?? 0;
        return builder
            .WithButton(t.Get("common.page.back"), pageId(Math.Max(page - 1, 0)), ButtonStyle.Secondary, disabled: page == 0, row: row)
            .WithButton(t.Get("common.page.next"), pageId(Math.Min(page + 1, pages - 1)), ButtonStyle.Secondary, disabled: page == pages - 1, row: row);
    }

    /// <summary>How many pages of <paramref name="pageSize"/> hold <paramref name="count"/> items, and <paramref name="page"/> clamped into them.</summary>
    internal static (int Page, int Pages) Clamp(int page, int count, int pageSize)
    {
        var pages = Math.Max(1, (count + pageSize - 1) / pageSize);
        return (Math.Clamp(page, 0, pages - 1), pages);
    }
}
