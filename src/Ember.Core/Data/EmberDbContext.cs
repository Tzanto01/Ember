using System.Text.Json;
using Ember.Core.Models;
using Ember.Core.Rules;
using Microsoft.AspNetCore.Identity.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.ChangeTracking;

namespace Ember.Core.Data;

/// <summary>
/// Ember's data plus the Identity user tables (no roles). Uses Identity's default schema version:
/// a process that sets <c>IdentityOptions.Stores.SchemaVersion</c> (for passkeys) changes the model and needs a migration.
/// </summary>
public class EmberDbContext : IdentityUserContext<User, Guid>
{
    private static readonly JsonSerializerOptions PillSlotJson = new(JsonSerializerDefaults.Web) { Converters = { new WireFormat.TimeConverter() } };
    private static readonly JsonSerializerOptions HelpItemJson = new(JsonSerializerDefaults.Web);

    /// <summary>
    /// Shadow column of habits, routines and moods holding the int id a row had before UUID ids (null for rows made since), kept only so
    /// the <c>UseUuidIds</c> migration can go back down; step 5 drops it.
    /// </summary>
    public const string LegacyIdColumn = "LegacyId";

    /// <summary>The check constraint that a "What helps me" row holds its list in exactly one form, sealed or plaintext.</summary>
    public const string UserHelpsOneFormConstraint = "CK_UserHelps_OneForm";

    public EmberDbContext(DbContextOptions<EmberDbContext> options) : base(options) { }

    public DbSet<Habit> Habits => Set<Habit>();
    public DbSet<HabitLog> HabitLogs => Set<HabitLog>();
    public DbSet<HabitSlip> HabitSlips => Set<HabitSlip>();
    public DbSet<MadeItDay> MadeItDays => Set<MadeItDay>();
    public DbSet<HabitNote> HabitNotes => Set<HabitNote>();
    public DbSet<DayMark> DayMarks => Set<DayMark>();
    public DbSet<PushSubscription> PushSubscriptions => Set<PushSubscription>();
    public DbSet<Routine> Routines => Set<Routine>();
    public DbSet<DayNote> DayNotes => Set<DayNote>();
    public DbSet<Mood> Moods => Set<Mood>();
    public DbSet<JournalKey> JournalKeys => Set<JournalKey>();
    public DbSet<UserHelps> UserHelps => Set<UserHelps>();
    public DbSet<ReminderMessage> ReminderMessages => Set<ReminderMessage>();
    public DbSet<AuthSession> AuthSessions => Set<AuthSession>();
    public DbSet<ReminderActionToken> ReminderActionTokens => Set<ReminderActionToken>();
    public DbSet<Feedback> Feedback => Set<Feedback>();
    public DbSet<ReminderPhone> ReminderPhones => Set<ReminderPhone>();
    public DbSet<PushReminder> PushReminders => Set<PushReminder>();
    public DbSet<FeedbackImage> FeedbackImages => Set<FeedbackImage>();
    public DbSet<FeedbackIntake> FeedbackIntake => Set<FeedbackIntake>();
    public DbSet<FiresideCode> FiresideCodes => Set<FiresideCode>();
    public DbSet<FiresideLink> FiresideLinks => Set<FiresideLink>();
    public DbSet<Warmth> Warmth => Set<Warmth>();
    public DbSet<LookoutUserRef> LookoutUserRefs => Set<LookoutUserRef>();
    public DbSet<LookoutOutbox> LookoutOutbox => Set<LookoutOutbox>();
    public DbSet<LookoutDiagnostic> LookoutDiagnostics => Set<LookoutDiagnostic>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);

        modelBuilder.Entity<User>(entity =>
        {
            entity.ComplexProperty(u => u.Settings, settings =>
            {
                settings.Property(s => s.Timezone).HasMaxLength(64).IsRequired();
                settings.Property(s => s.Theme).HasMaxLength(32);
                settings.Property(s => s.Language).HasMaxLength(8).IsRequired();
                settings.Property(s => s.SuggestPictures).HasDefaultValue(true).HasSentinel(true);
                settings.Property(s => s.DayEndHour).HasDefaultValue(0);
                settings.Property(s => s.Units).HasDefaultValue(UnitSystem.Metric);
                settings.Property(s => s.DiscordWeeklySummary).HasDefaultValue(true).HasSentinel(true);
                foreach (var property in settings.Metadata.ComplexType.GetProperties()) property.SetColumnName(property.Name);
            });
            entity.Property(u => u.ConsentPolicyVersion).HasMaxLength(16);
            entity.Property(u => u.FiresideConsentVersion).HasMaxLength(16);
            entity.Property(u => u.EmailCodeHash).HasMaxLength(64);
            entity.Property(u => u.EmailCodeKeyHash).HasMaxLength(64);
            entity.HasMany(u => u.Logins)
                  .WithOne()
                  .HasForeignKey(l => l.UserId)
                  .IsRequired();
        });

        modelBuilder.Entity<Habit>(entity =>
        {
            entity.HasKey(h => h.Id);
            entity.Property(h => h.Id).ValueGeneratedNever();
            entity.Property<int?>(LegacyIdColumn);
            entity.Property(h => h.Name).HasMaxLength(Limits.HabitNameLength).IsRequired();
            entity.HasIndex(h => h.NextReminderUtc);
            entity.HasIndex(h => h.SecondReminderUtc);
            entity.Property(h => h.TimesPerDay).HasDefaultValue(1);
            entity.Property(h => h.PictureOfferAnswered).HasDefaultValue(false);
            entity.Property(h => h.OfferNote).HasDefaultValue(true).HasSentinel(true);
            entity.Property(h => h.PillSlots)
                  .HasColumnType("jsonb")
                  .HasConversion(
                      slots => JsonSerializer.Serialize(slots, PillSlotJson),
                      json => JsonSerializer.Deserialize<List<PillSlot>>(json, PillSlotJson) ?? new List<PillSlot>(),
                      new ValueComparer<List<PillSlot>>(
                          (a, b) => a!.SequenceEqual(b!),
                          slots => slots.Aggregate(0, (hash, slot) => HashCode.Combine(hash, slot)),
                          slots => slots.ToList()));
            entity.Property(h => h.PillSlotsCipherIv).HasMaxLength(64);
            entity.Property(h => h.PillSlotsCipherText).HasMaxLength(JournalLimits.PillSlotsCipherTextLength);
            entity.HasOne(h => h.User)
                  .WithMany(u => u.Habits)
                  .HasForeignKey(h => h.UserId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(h => h.Routine)
                  .WithMany(r => r.Habits)
                  .HasForeignKey(h => h.RoutineId)
                  .OnDelete(DeleteBehavior.SetNull);
        });

        modelBuilder.Entity<Routine>(entity =>
        {
            entity.HasKey(r => r.Id);
            entity.Property(r => r.Id).ValueGeneratedNever();
            entity.Property<int?>(LegacyIdColumn);
            entity.Property(r => r.Name).HasMaxLength(Limits.RoutineNameLength).IsRequired();
            entity.HasIndex(r => r.NextReminderUtc);
            entity.HasIndex(r => r.SecondReminderUtc);
            entity.HasOne(r => r.User)
                  .WithMany(u => u.Routines)
                  .HasForeignKey(r => r.UserId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<ReminderMessage>(entity =>
        {
            entity.HasKey(m => m.Id);
            entity.HasIndex(m => m.MessageId);
            entity.HasOne<User>()
                  .WithMany()
                  .HasForeignKey(m => m.UserId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne<Habit>()
                  .WithMany()
                  .HasForeignKey(m => m.HabitId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne<Routine>()
                  .WithMany()
                  .HasForeignKey(m => m.RoutineId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<DayNote>(entity =>
        {
            entity.HasKey(n => n.Id);
            entity.Property(n => n.Text).HasMaxLength(JournalLimits.TextLength);
            entity.Property(n => n.Mood).HasMaxLength(64);
            entity.Property(n => n.CipherIv).HasMaxLength(64);
            entity.Property(n => n.CipherText).HasMaxLength(JournalLimits.CipherTextLength);
            entity.HasIndex(n => new { n.UserId, n.Date }).IsUnique();
            entity.HasOne(n => n.User)
                  .WithMany(u => u.DayNotes)
                  .HasForeignKey(n => n.UserId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<Mood>(entity =>
        {
            entity.HasKey(m => m.Id);
            entity.Property(m => m.Id).ValueGeneratedNever();
            entity.Property<int?>(LegacyIdColumn);
            entity.Property(m => m.Label).HasMaxLength(JournalLimits.LabelLength);
            entity.Property(m => m.Emoji).HasMaxLength(JournalLimits.EmojiLength);
            entity.Property(m => m.CipherIv).HasMaxLength(64);
            entity.Property(m => m.CipherText).HasMaxLength(JournalLimits.CipherTextLength);
            entity.HasIndex(m => m.UserId);
            entity.HasOne(m => m.User)
                  .WithMany(u => u.Moods)
                  .HasForeignKey(m => m.UserId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<JournalKey>(entity =>
        {
            entity.HasKey(k => k.UserId);
            entity.Property(k => k.PassphraseSalt).HasMaxLength(512);
            entity.Property(k => k.PassphraseIv).HasMaxLength(512);
            entity.Property(k => k.PassphraseWrapped).HasMaxLength(512);
            entity.Property(k => k.RecoverySalt).HasMaxLength(512).IsRequired();
            entity.Property(k => k.RecoveryIv).HasMaxLength(512).IsRequired();
            entity.Property(k => k.RecoveryWrapped).HasMaxLength(512).IsRequired();
            entity.HasOne(k => k.User)
                  .WithOne(u => u.JournalKey)
                  .HasForeignKey<JournalKey>(k => k.UserId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<UserHelps>(entity =>
        {
            entity.HasKey(h => h.UserId);
            entity.ToTable(t => t.HasCheckConstraint(UserHelpsOneFormConstraint, "(\"Encrypted\" IS NULL) <> (\"Items\" IS NULL)"));
            entity.Property(h => h.Encrypted).HasMaxLength(Models.UserHelps.MaxEncryptedLength);
            entity.Property(h => h.Items)
                  .HasColumnType("jsonb")
                  .HasConversion(
                      items => JsonSerializer.Serialize(items, HelpItemJson),
                      json => JsonSerializer.Deserialize<List<HelpItem>>(json, HelpItemJson),
                      new ValueComparer<List<HelpItem>?>(
                          (a, b) => a == null ? b == null : b != null && a.SequenceEqual(b),
                          items => items == null ? 0 : items.Aggregate(0, (hash, item) => HashCode.Combine(hash, item)),
                          items => items == null ? null : items.ToList()));
            entity.HasOne(h => h.User)
                  .WithOne(u => u.Helps)
                  .HasForeignKey<UserHelps>(h => h.UserId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<HabitLog>(entity =>
        {
            entity.HasKey(l => l.Id);
            // One log entry per habit per day
            entity.HasIndex(l => new { l.HabitId, l.Date }).IsUnique();
            entity.HasOne(l => l.Habit)
                  .WithMany(h => h.Logs)
                  .HasForeignKey(l => l.HabitId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<HabitSlip>(entity =>
        {
            entity.HasKey(s => s.Id);
            entity.HasIndex(s => new { s.HabitId, s.Date }).IsUnique();
            entity.HasOne(s => s.Habit)
                  .WithMany(h => h.Slips)
                  .HasForeignKey(s => s.HabitId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<MadeItDay>(entity =>
        {
            entity.HasKey(m => m.Id);
            entity.HasIndex(m => new { m.HabitId, m.Date }).IsUnique();
            entity.HasOne(m => m.Habit)
                  .WithMany(h => h.MadeItDays)
                  .HasForeignKey(m => m.HabitId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<HabitNote>(entity =>
        {
            entity.HasKey(n => n.Id);
            entity.Property(n => n.Text).HasMaxLength(JournalLimits.HabitNoteLength);
            entity.Property(n => n.CipherIv).HasMaxLength(64);
            entity.Property(n => n.CipherText).HasMaxLength(JournalLimits.HabitNoteCipherTextLength);
            entity.HasIndex(n => new { n.HabitId, n.Date }).IsUnique();
            entity.HasOne(n => n.Habit)
                  .WithMany(h => h.Notes)
                  .HasForeignKey(n => n.HabitId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<DayMark>(entity =>
        {
            entity.HasKey(m => m.Id);
            entity.HasIndex(m => new { m.UserId, m.Date, m.Kind }).IsUnique();
            entity.HasOne(m => m.User)
                  .WithMany(u => u.DayMarks)
                  .HasForeignKey(m => m.UserId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<PushSubscription>(entity =>
        {
            entity.HasKey(s => s.Id);
            entity.Property(s => s.Endpoint).HasMaxLength(2048).IsRequired();
            entity.Property(s => s.P256dh).HasMaxLength(256).IsRequired();
            entity.Property(s => s.Auth).HasMaxLength(64).IsRequired();
            entity.Property(s => s.Label).HasMaxLength(100);
            entity.HasIndex(s => s.Endpoint).IsUnique();
            entity.HasIndex(s => s.UserId);
            entity.HasIndex(s => s.SessionId);
            entity.HasOne(s => s.User)
                  .WithMany(u => u.PushSubscriptions)
                  .HasForeignKey(s => s.UserId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<ReminderPhone>(entity =>
        {
            entity.HasKey(p => p.Id);
            entity.Property(p => p.InstallId).HasMaxLength(64).IsRequired();
            entity.Property(p => p.Label).HasMaxLength(60).IsRequired();
            entity.HasIndex(p => p.InstallId).IsUnique();
            entity.HasIndex(p => p.UserId);
            entity.HasIndex(p => p.SessionId);
            entity.HasOne(p => p.User)
                  .WithMany(u => u.ReminderPhones)
                  .HasForeignKey(p => p.UserId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<PushReminder>(entity =>
        {
            entity.HasKey(r => r.Id);
            entity.HasOne<User>()
                  .WithMany()
                  .HasForeignKey(r => r.UserId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne<Habit>()
                  .WithMany()
                  .HasForeignKey(r => r.HabitId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne<Routine>()
                  .WithMany()
                  .HasForeignKey(r => r.RoutineId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<AuthSession>(entity =>
        {
            entity.HasKey(s => s.Id);
            entity.Property(s => s.Id).ValueGeneratedNever();
            entity.HasIndex(s => s.UserId);
            entity.HasIndex(s => s.ExpiresUtc);
            entity.Property(s => s.WidgetKeyHash).HasMaxLength(32);
            entity.Property(s => s.Platform).HasMaxLength(16);
            entity.Property(s => s.AppVersion).HasMaxLength(32);
            entity.HasIndex(s => s.WidgetKeyHash).IsUnique();
            entity.HasOne<User>()
                  .WithMany()
                  .HasForeignKey(s => s.UserId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<ReminderActionToken>(entity =>
        {
            entity.HasKey(t => t.Id);
            entity.Property(t => t.TokenHash).HasMaxLength(32).IsRequired();
            entity.HasIndex(t => t.TokenHash).IsUnique();
            entity.HasIndex(t => t.ExpiresUtc);
            entity.HasOne<User>()
                  .WithMany()
                  .HasForeignKey(t => t.UserId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne<Habit>()
                  .WithMany()
                  .HasForeignKey(t => t.HabitId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<Feedback>(entity =>
        {
            entity.HasKey(f => f.Id);
            entity.Property(f => f.Platform).HasMaxLength(16).IsRequired();
            entity.Property(f => f.Version).HasMaxLength(32);
            entity.Property(f => f.Title).HasMaxLength(100).IsRequired();
            entity.Property(f => f.Text).HasMaxLength(2000).IsRequired();
            entity.HasIndex(f => f.CreatedAt);
            entity.HasOne<User>()
                  .WithMany()
                  .HasForeignKey(f => f.UserId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.HasMany(f => f.Images)
                  .WithOne()
                  .HasForeignKey(i => i.FeedbackId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<FeedbackImage>(entity =>
        {
            entity.HasKey(i => i.Id);
            entity.Property(i => i.Id).ValueGeneratedNever();
            entity.Property(i => i.ContentType).HasMaxLength(16).IsRequired();
            entity.Property(i => i.Data).IsRequired();
        });

        modelBuilder.Entity<User>().Property(u => u.FiresideName).HasMaxLength(32);

        modelBuilder.Entity<FiresideCode>(entity =>
        {
            entity.HasKey(c => c.UserId);
            entity.Property(c => c.CodeHash).HasMaxLength(64).IsRequired();
            entity.Property(c => c.CodeProtected).HasMaxLength(512);
            entity.HasIndex(c => c.CodeHash).IsUnique();
            entity.HasIndex(c => c.ExpiresAtUtc);
            entity.HasOne<User>()
                  .WithOne()
                  .HasForeignKey<FiresideCode>(c => c.UserId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<FiresideLink>(entity =>
        {
            entity.HasKey(l => l.Id);
            entity.Property(l => l.KnownName).HasMaxLength(32).IsRequired();
            entity.HasIndex(l => new { l.OwnerId, l.FriendId }).IsUnique();
            entity.HasIndex(l => l.FriendId);
            entity.HasIndex(l => l.JoinNotifyPending).HasFilter("\"JoinNotifyPending\"");
            entity.HasOne<User>()
                  .WithMany()
                  .HasForeignKey(l => l.OwnerId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne(l => l.Friend)
                  .WithMany()
                  .HasForeignKey(l => l.FriendId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<Warmth>(entity =>
        {
            entity.HasKey(w => w.Id);
            entity.Property(w => w.Message).HasMaxLength(16).IsRequired();
            entity.HasIndex(w => new { w.ToUserId, w.FromUserId });
            entity.HasIndex(w => new { w.FromUserId, w.ToUserId, w.SentAtUtc });
            entity.HasIndex(w => w.SentAtUtc);
            entity.HasIndex(w => w.NotifyPending).HasFilter("\"NotifyPending\"");
            entity.HasOne<User>()
                  .WithMany()
                  .HasForeignKey(w => w.FromUserId)
                  .OnDelete(DeleteBehavior.Cascade);
            entity.HasOne<User>()
                  .WithMany()
                  .HasForeignKey(w => w.ToUserId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<LookoutUserRef>(entity =>
        {
            entity.HasKey(r => r.Ref);
            entity.Property(r => r.Ref).HasMaxLength(64);
            entity.HasIndex(r => r.UserId);
            entity.HasOne<User>()
                  .WithMany()
                  .HasForeignKey(r => r.UserId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<LookoutOutbox>(entity =>
        {
            entity.HasKey(o => o.Id);
            entity.Property(o => o.Kind).HasMaxLength(16).IsRequired();
            entity.Property(o => o.Key).HasMaxLength(64);
            entity.Property(o => o.UserRef).HasMaxLength(64);
            entity.HasIndex(o => o.FeedbackId);
            entity.HasOne(o => o.Feedback)
                  .WithMany()
                  .HasForeignKey(o => o.FeedbackId)
                  .OnDelete(DeleteBehavior.Cascade);
        });

        modelBuilder.Entity<LookoutDiagnostic>(entity =>
        {
            entity.HasKey(d => d.Id);
            entity.Property(d => d.Key).HasMaxLength(32).IsRequired();
            entity.Property(d => d.Ref).HasMaxLength(12).IsRequired();
            entity.Property(d => d.Body).IsRequired();
            entity.HasIndex(d => d.Key).IsUnique();
            entity.HasIndex(d => d.Ref).IsUnique();
        });
    }
}
