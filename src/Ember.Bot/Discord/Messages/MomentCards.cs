using System.Globalization;
using Discord;
using Ember.Bot.Discord.Art;
using Ember.Bot.Discord.CustomIds;
using Ember.Bot.Moment;
using Ember.Core.Localization;
using Ember.Core.Models;

namespace Ember.Bot.Discord.Messages;

/// <summary>
/// The cards of <c>/moment</c>. Urgent help is one tap away on every one of them. <paramref name="settings"/> are the account's, null
/// without one; <paramref name="webOrigin"/> adds a link to the app's own flow.
/// </summary>
internal sealed class MomentCards(Texts t, UserSettings? settings, string? webOrigin)
{
    /// <summary>The card of <paramref name="step"/> (see <see cref="MomentIds"/>); the start for a step that doesn't exist.</summary>
    internal Card At(string step)
    {
        if (step == MomentIds.Breathe) return Breathe();
        return int.TryParse(step, NumberStyles.None, CultureInfo.InvariantCulture, out var n) && n < MomentContent.Grounding(t.Language).Texts.Count
            ? Ground(n)
            : Home();
    }

    /// <summary>The crisis lines of <paramref name="region"/>, or of the account's region, with Back to <paramref name="step"/>.</summary>
    internal Card Help(string step, string? region = null)
    {
        if (region is null || !MomentContent.Regions.Contains(region)) region = MomentContent.RegionFor(settings?.Timezone, t.Language);

        var card = NewCard().Heading(t.Get("moment.help"), t.Get("moment.help.lede")).Divider();
        foreach (var line in MomentContent.LinesFor(region, t.Language))
            card.Text($"{Format.Bold(Format.Sanitize(line.Name))}\n{string.Join(" · ", line.Numbers)}\n-# {line.Hours}{(line.Url is null ? "" : $" · {line.Url}")}");

        var menu = new SelectMenuBuilder().WithCustomId(MomentIds.Region(step)).WithPlaceholder(t.Get("moment.help.where"));
        foreach (var option in MomentContent.Regions)
            menu.AddOption(t.Get($"moment.region.{option}"), option, isDefault: option == region);

        return card.Divider().Menu(menu).Buttons(Button("moment.back", MomentIds.Go(step))).Small(t.Get("moment.help.notice")).Build();
    }

    private Card Home()
    {
        List<ButtonBuilder> more = [HelpButton(MomentIds.Home)];
        if (webOrigin is not null) more.Add(ButtonBuilder.CreateLinkButton(t.Get("moment.open-app"), $"{webOrigin}/moment"));
        return NewCard()
            .Heading(t.Get("moment.title"), t.Get("moment.lede"), FireState.Embers)
            .Buttons(Button("moment.breathe", MomentIds.Go(MomentIds.Breathe)),
                ButtonBuilder.CreateSecondaryButton(MomentContent.Grounding(t.Language).Title, MomentIds.Go("0")))
            .Buttons(more)
            .Small(t.Get("moment.nothing-saved"))
            .Build();
    }

    private Card Breathe()
    {
        var breathing = MomentContent.Breathing(t.Language);
        var card = NewCard().Heading(breathing.Title).Text(string.Join('\n', breathing.Before));
        if (settings?.CalmMode == true) card.Text(t.Format("moment.breathe.count", breathing.Rounds));
        else card.Picture(BotArt.BreathingFile, t.Format("moment.breathe.alt", breathing.Inhale, breathing.Exhale)).Text(t.Format("moment.breathe.follow", breathing.Rounds));

        return card.Small(string.Join('\n', breathing.After).ReplaceLineEndings("\n-# "))
            .Buttons(Button("moment.back", MomentIds.Go(MomentIds.Home)), HelpButton(MomentIds.Breathe))
            .Build();
    }

    private Card Ground(int step)
    {
        var (title, texts) = MomentContent.Grounding(t.Language);
        var next = step + 1 < texts.Count ? Button("moment.next", MomentIds.Go($"{step + 1}")) : Button("moment.finish", MomentIds.Go(MomentIds.Home));
        return NewCard()
            .Heading(title)
            .Text(texts[step])
            .Buttons(Button("moment.back", MomentIds.Go(step == 0 ? MomentIds.Home : $"{step - 1}")), next, HelpButton($"{step}"))
            .Small(t.Format("moment.step", step + 1, texts.Count))
            .Build();
    }

    private EmberCard NewCard() => new(CardColors.For(settings?.Theme));

    private ButtonBuilder HelpButton(string step) => Button("moment.help", MomentIds.Help(step));

    private ButtonBuilder Button(string key, string id) => ButtonBuilder.CreateSecondaryButton(t.Get(key), id);
}
