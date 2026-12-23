using Discord;
using Discord.Interactions;

namespace Ember.Bot.Modules;

/// <summary>Marks a module after whose interactions Ember adds nothing of its own, such as the consent question or the paused-reminders notice.</summary>
[AttributeUsage(AttributeTargets.Class)]
internal sealed class QuietAttribute : Attribute
{
    /// <summary>Whether a notice may follow this interaction: it succeeded, was answered, and its module isn't quiet.</summary>
    internal static bool AllowsNoticeAfter(ICommandInfo? command, IInteractionContext context, IResult result)
        => result.IsSuccess && context.Interaction is not IAutocompleteInteraction && context.Interaction.HasResponded
            && command?.Module.Attributes.OfType<QuietAttribute>().Any() != true;
}
