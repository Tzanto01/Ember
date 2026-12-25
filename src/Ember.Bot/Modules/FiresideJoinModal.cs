using Discord.Interactions;

namespace Ember.Bot.Modules;

public class FiresideJoinModal : IModal
{
    public string Title => "Enter a code";

    [InputLabel("The code you got")]
    [ModalTextInput("fireside_code")]
    public string Code { get; set; } = "";
}
