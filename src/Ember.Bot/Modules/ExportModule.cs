using System.Text;
using Discord;
using Discord.Interactions;
using Ember.Bot.Discord.Formatting;
using Ember.Bot.Discord.Messages;
using Ember.Core.Document;
using Ember.Core.Localization;
using Ember.Core.Services;
using Microsoft.Extensions.Configuration;

namespace Ember.Bot.Modules;

public class ExportModule : InteractionModuleBase<SocketInteractionContext>
{
    public enum ExportFormat
    {
        [ChoiceDisplay("CSV (spreadsheet)")] Csv,
        [ChoiceDisplay("JSON")] Json,
    }

    private readonly HabitService _habits;
    private readonly AccountService _accounts;
    private readonly IConfiguration _config;

    public ExportModule(HabitService habits, AccountService accounts, IConfiguration config)
    {
        _habits = habits;
        _accounts = accounts;
        _config = config;
    }

    /// <summary>
    /// <c>/export [format]</c>: sends what the bot shows (settings, every habit including those without logs, every log with its
    /// guild id, day marks and routines) to the user's DMs, or as an ephemeral file if DMs fail. Day notes, moods, the journal key,
    /// the email, push subscriptions and logins never go to Discord (<see cref="DataDocumentBuilder.BuildAsync"/> with <c>forDiscord</c>);
    /// the message points to the web app for the full export.
    /// CSV (default) is a single file: one row per record with a <c>record_type</c> column; see <see cref="DocumentCsv.Build"/>.
    /// </summary>
    [SlashCommand("export", "Export your habits, check-ins and settings to your DMs")]
    public async Task ExportAsync(
        [Summary("format", "File format (default CSV)")] ExportFormat format = ExportFormat.Csv)
    {
        await DeferAsync(ephemeral: true);

        var document = await _accounts.GetDocumentAsync(await _habits.FindDiscordUserAsync(Context.User.Id), forDiscord: true);
        var t = await BotTexts.ForAsync(_habits, Context.Interaction);

        if (document is null)
        {
            await FollowupAsync(t.Get("export.nothing"), ephemeral: true);
            return;
        }

        var edge = await CardColors.ForAsync(_habits, Context.User.Id);
        var dm = ExportCard(t, edge, _config, document, format, t.Format("export.dm.intro", format.ToString().ToUpperInvariant()));
        try
        {
            var channel = await Context.User.CreateDMChannelAsync();
            await channel.SendFilesAsync(dm.Files, components: dm.Components, allowedMentions: AllowedMentions.None);
        }
        catch
        {
            var here = ExportCard(t, edge, _config, document, format, t.Get("export.no-dm"));
            try
            {
                await FollowupWithFilesAsync(here.Files, components: here.Components, allowedMentions: AllowedMentions.None, ephemeral: true);
            }
            finally
            {
                here.Release();
            }
            return;
        }
        finally
        {
            dm.Release();
        }
        await FollowupAsync(t.Get("export.sent"), ephemeral: true);
    }

    /// <summary>The message with the file on it.</summary>
    internal static Card ExportCard(Texts t, Color edge, IConfiguration config, DataDocument document, ExportFormat format, string intro)
    {
        var (content, extension) = format == ExportFormat.Json
            ? (Encoding.UTF8.GetBytes(document.ToJson()), "json")
            : (DocumentCsv.Bytes(document), "csv");
        return new EmberCard(edge)
            .Heading(t.Get("export.dm.title"), intro)
            .Text(t.Plural("export.dm.counts", document.Habits.Count, document.Logs.Count))
            .File(new FileAttachment(new MemoryStream(content), $"ember-export-{DateTime.UtcNow:yyyy-MM-dd}.{extension}", t.Get("export.attachment")))
            .Text(FullExportLine(t, config))
            .Small(t.Get("export.dm.footer"))
            .Build();
    }

    /// <summary>Where the full export (with day notes, moods and account details) lives: the web app's settings.</summary>
    internal static string FullExportLine(Texts t, IConfiguration config)
        => WebLinks.Origin(config) is { } origin
            ? t.Format("export.full.link", origin)
            : t.Get("export.full.app");
}
