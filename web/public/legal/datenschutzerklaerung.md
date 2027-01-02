# Datenschutzerklärung für Ember

> **English summary (not binding; the German text below is the binding version).**
> Ember is a free habit tracker. In this policy "we" means the Ember team, the people who build and run Ember (for now only the operator), and "the operator" is the controller named in section 1, who is responsible for everything this policy says about us. You can use it through a Discord bot, a web app and an Android app. The Android app is a direct download (no Google Play) and checks the same server for new versions. Ember also refuses a web build or an Android app that is too old: the web app then loads the new version, and the Android app shows only an update screen. The operator runs Ember on a server in Germany. You can use Ember with an account (synced across your devices) or without one. When you use the app without an account, your data stays on your device, but the app still asks the server for service notices. An account needs an email address and a password, or a Discord login. Habit names, pill box slot names and notes, check-ins, low days, day notes, habit notes, moods, let-go slips and "What helps me" can reveal health information, so Ember stores them only with your explicit consent (Art. 9(2)(a) of the EU General Data Protection Regulation, GDPR). Routine names and push subscriptions do not need that consent yet. For each habit we also store the display choices you make, such as a picture and what one tap stands for. Your account also stores whether you want picture suggestions and whether you see amounts in metric or imperial units. You can withdraw the consent as easily as you gave it, in Settings under "Privacy" or with `/privacy withdraw`: Ember then saves nothing new, reminders stop, your data is export-only, and Ember deletes it after 30 days, with a reminder 3 days before. The same applies if you choose "No thanks". Private mode is optional and recommended. It encrypts day notes (with moment reflections), habit notes, your own moods, "What helps me" and pill box slot names and notes end to end on your device, so the server and Cloudflare see only ciphertext for them. Without it they are stored readable on the server. A recovery code always unlocks Private mode, and a passphrase is optional. If you lose the recovery code and your passphrase, if you set one, and no device has Private mode unlocked any more, nobody can read those entries again, the operator included. The protection relies on unchanged app code, and the web app loads its code from our server through Cloudflare. Habit names, check-ins, slip reasons, slot times and the other data that reminders and streaks need stay readable. Fireside is off by default. Turning it on asks for its own explicit consent, because the people you link with see your chosen name, when you ask for warmth and, if you allow it per person, whether you checked in today. Ember shows no ads, uses no third-party analytics or tracking services and no AI, and sells no data. The operator counts usage himself, only from account creation, sign-in and app-use times and each session's platform and app version, never from health data, sees only totals, and you can object. The operator reads the feedback you send in his private dashboard. Ember also stores it in Lookout, the operator's own ticket system on the same server (no third party), under a random id instead of your account. Lookout deletes it 12 months after you sent it, its pictures 30 days after the report is resolved or declined, and all of it when you delete your account. The daily feedback email only says how many reports came in. Emails that Ember sends through Resend can be read by the operator in Resend's dashboard. In the app, the "I need a moment" flow stores and sends nothing; only a reflection you choose to save is stored, in that day's note: encrypted while Private mode is on, readable on the server while it is off. In Discord, `/moment` runs over Discord, which sees what you open and select there; Ember stores nothing from it. From the Android app or the web app you can send us a tech report: you see all of it first and it goes only when you tap Send (consent, Art. 6(1)(a) GDPR and § 25 TDDDG); from the Android app it holds versions, your phone model, and app launches, returns to the app and exits of the last 7 days, from the web app only the Ember version, your browser with its major version and your operating system; never your account or content, is not linked to you, and is kept for at most about 60 days (plus up to 30 days in a backup of the operator's ticket system). The Android app can show an optional weekly cheer. It is off by default. When it is on, your phone shows a notification on Sunday at 9:00, or when your Saturday ends if that is later, with how many check-ins you made in the last 7 days, and the notification may appear on your lock screen. With an account the phone fetches those numbers from the server from then on, once it is online, and stores no text. If that fails until your Sunday ends, no notification appears. Discord carries your messages as the platform. You can export your data and delete everything at once. You can delete your account in Settings or on the page /delete-account. Export files (JSON or CSV) have a new layout: an account section, record IDs (older records get derived ones) and a CSV row for your account. Moving data from the device into a new account is one upload that keeps the device's IDs; with Private mode, notes, moods and pill box slot names and notes are encrypted on the device first. Entries from before your first habit are not uploaded and are removed from the device with the rest unless you exported a backup first. Linking your Discord login to an Ember account that the bot created for you moves that account's data into your account and then deletes that bot-only account. Your Discord account itself is untouched. If only the bot-only account uses Private mode, its key comes along. If both use it, linking is refused. Plain day notes and habit notes on the same day are joined, and an encrypted or too long note keeps your account's note. The export in the web app also holds the feedback linked to your account (without its pictures) and a list of your sign-in sessions without session IDs or keys; the Discord export does not include those. Anonymous feedback is not linked to you and is not in either export. Both exports hold your answer about reminders in Discord and when Ember asked or you first answered.

---

**Stand:** 2. Januar 2027

Ember befindet sich in einer Beta-Phase. Funktionen können sich noch ändern. Diese Erklärung beschreibt den Stand vom oben genannten Datum.

Ember ist ein kostenloser Habit-Tracker. Diese Erklärung sagt dir, welche Daten Ember verarbeitet, warum, wie lange und welche Rechte du hast.

## 1. Wer ist verantwortlich?

Verantwortlich im Sinne der Datenschutz-Grundverordnung (DSGVO) ist:

Nico Pauly Wöllnitz
Erzbergerstraße 129
46145 Oberhausen
Deutschland

E-Mail: contact@nicowoellnitz.de

Einen Datenschutzbeauftragten gibt es derzeit nicht. Bei allen Fragen zum Datenschutz schreib an die E-Mail-Adresse oben.

**Die Namen in dieser Erklärung.**

- **Der Betreiber** ist der oben genannte Verantwortliche.
- **Wir** (auch „uns“ oder „das Ember-Team“) sind die Menschen, die Ember entwickeln und betreiben. Derzeit ist das nur der Betreiber. Für alles, was diese Erklärung über uns sagt, ist der Betreiber als Verantwortlicher zuständig.
- **Ember** ist der Dienst mit seiner Software: der Server, der Discord-Bot und die Apps. Wenn hier steht, dass Ember etwas tut, ist damit der Dienst gemeint. Verantwortlich dafür ist der Betreiber.
- **Die App** ist die Android-App oder die Web-App, je nachdem, womit du Ember nutzt. Wo nur eine von beiden gemeint ist, steht ihr Name.

## 2. Das Wichtigste in Kürze

- Ember speichert nur, was die Funktionen brauchen: dein Konto, deine Habits, Check-ins, Tagesnotizen und Erinnerungen.
- Habit-Namen, Namen und Notizen der Pillendosen-Fächer, Check-ins, Tiefs, Tagesnotizen, Habit-Notizen, Stimmungen, Ausrutscher mit Gründen, „Heute geschafft“-Tage und „Was mir hilft“ können etwas über deine Gesundheit verraten. Ember speichert sie nur mit deiner ausdrücklichen Einwilligung. Du kannst sie jederzeit so einfach widerrufen, wie du sie gegeben hast (Abschnitt 4). Routinen-Namen brauchen bisher keine Einwilligung.
- Den „Privaten Modus“ kannst du einschalten. Er ist freiwillig, und wir empfehlen ihn. Dann verschlüsselt dein Gerät Tagesnotizen, Habit-Notizen, eigene Stimmungen, „Was mir hilft“ sowie Namen und Notizen der Pillendosen-Fächer Ende-zu-Ende, und auf dem Server liegen sie nur verschlüsselt. Sonst liegen sie dort im Klartext. Lesbar bleiben auch im „Privaten Modus“ Habit-Namen, Check-ins, Tiefs, Ausrutscher mit Gründen und die Uhrzeiten der Pillendosen-Fächer, weil Erinnerungen und Statistiken sie brauchen (Abschnitt 3.4).
- „Am Lagerfeuer“ (Fireside) ist standardmäßig aus. Beim Einschalten fragt Ember eigens nach deiner ausdrücklichen Einwilligung. Die Menschen, mit denen du dich verbindest, sehen dann deinen Namen, ob du heute um Wärme bittest und, wenn du es pro Person erlaubst, ob du heute eingecheckt hast (Abschnitt 3.13).
- In der App speichert und sendet der Ablauf „Ich brauche einen Moment“ nichts. Nur eine Reflexion, die du bewusst speicherst, landet in deiner Tagesnotiz für den Tag: verschlüsselt, wenn der „Private Modus“ eingeschaltet ist, sonst im Klartext. In Discord läuft `/moment` über Discord: Discord sieht, was du dort öffnest und auswählst, Ember speichert davon nichts (Abschnitt 3.12).
- Der Betreiber liest Feedback, auch Bilder, in seinem Dashboard. Die tägliche Feedback-E-Mail nennt nur die Zahl neuer Meldungen. Die E-Mails, die Ember verschickt, kann der Betreiber in seinem Resend-Konto einsehen (Abschnitt 6.6).
- Aus der Android-App und der Web-App kannst du uns einen technischen Bericht schicken („Technischen Bericht senden“). Du siehst ihn vorher ganz, und er wird erst verschickt, wenn du auf „Senden“ tippst. Aus der Android-App enthält er Versionen, dein Handymodell sowie App-Starts, Rückkehr in die App und Abstürze der letzten 7 Tage, aus der Web-App nur die Ember-Version, deinen Browser mit Hauptversion und dein Betriebssystem. Nie enthält er dein Konto, deine Habits oder deine Notizen. Er ist nicht mit deinem Konto verknüpft (Abschnitt 3.14).
- Keine Werbung, keine Tracking-Dienste, keine Analyse-Dienste von Drittanbietern, keine KI. Der Betreiber wertet Nutzungszahlen selbst aus (Abschnitt 6.6): nur Summen, keine einzelnen Personen, und nur aus Anmelde- und Nutzungszeiten, nie aus Gesundheitsdaten. Wir verkaufen keine Daten.
- Du kannst deine Daten jederzeit exportieren und alles auf einmal löschen. Backups behalten Daten noch einige Wochen (Abschnitt 7).

## 3. Welche Daten verarbeitet Ember?

Ember legt Daten nur an, wenn du eine Funktion nutzt, die sie braucht. Du kannst Ember auch ganz ohne Konto nutzen (siehe 3.9).

### 3.1 Konto und Anmeldung

| Daten | Wofür |
|---|---|
| E-Mail-Adresse und Passwort (das Passwort nur als nicht umkehrbaren Hash) | Anmeldung, Bestätigung der E-Mail-Adresse und Zurücksetzen des Passworts. Konten, die nur mit Discord angelegt wurden, haben keine E-Mail-Adresse. |
| Anmeldung mit E-Mail-Adresse: gehashter Bestätigungscode, sein Ablauf, die Zahl der Versuche und ein Hash des Geräteschlüssels, den die App mitschickt | Damit nur das Gerät, das die Anmeldung begonnen hat, sie mit dem Code abschließen kann. Der Eintrag gilt, bis der Code benutzt oder durch einen neuen ersetzt wird. Nicht bestätigte Konten löscht Ember nach 7 Tagen (Abschnitt 7). |
| Anmeldeversuche: Zahl der fehlgeschlagenen Versuche und Ende einer Sperre | Schutz vor Rateangriffen auf dein Passwort. Die Zahl setzt sich bei der nächsten erfolgreichen Anmeldung zurück. |
| Discord-Nutzer-ID, wenn du Discord verbunden hast | Damit du dich mit Discord anmelden kannst und der Discord-Bot dich deinem Konto zuordnet. Ember fragt bei Discord die Berechtigung „identify“ an. Discord liefert dabei auch Name und Profilbild. Ember übernimmt davon nur die Nutzer-ID und verwirft den Rest. |
| Anmeldung in zwei Schritten: geheimer Schlüssel für deine Authenticator-App und Wiederherstellungscodes. Ein Wiederherstellungscode gilt nur einmal und wird nach der Benutzung entwertet. | Damit der Anmeldecode geprüft und die Anmeldung zusätzlich geschützt werden kann. |
| Zeitpunkt der Kontoerstellung | Damit wir den Dienst betreiben können und der Betreiber in seinem Dashboard sieht, wie viele Konten dazukommen (Abschnitt 6.6). Bei Konten, die es schon vorher gab, setzt Ember den Zeitpunkt des ersten Habits oder der ersten Anmeldesitzung ein, je nachdem, was früher war. |
| Anmeldesitzungen: eine Sitzungs-ID pro Anmeldung auf einem Gerät, Zeitpunkt der Anmeldung, Ablaufzeit und letzte Nutzung. Außerdem Plattform und App-Version deiner Sitzung: ob du Ember im Web, in der Android-App oder über Discord nutzt und welche Version das ist. Keine IP-Adresse, kein User-Agent, kein Gerätemodell. | Damit du dich auf einem Gerät oder auf allen Geräten abmelden kannst (Abschnitt 8). Plattform und App-Version, damit wir den Dienst betreiben, Versionen verwalten und bei Problemen helfen können (Abschnitt 6.6). |
| Zeitzone, die Uhrzeit, zu der dein Tag endet (ohne andere Einstellung Mitternacht), Design, Gnadentage, Einstellung für die zweite Erinnerung, Anzeige der Streaks ein oder aus, Bild-Vorschläge ein oder aus, Einheiten, Wochenübersicht auf Discord ein oder aus, die Reihenfolge deiner Habits und Routinen unter „Heute“ (nur wenn du sie selbst verschoben hast; als Liste der Kennungen von Habits und Routinen), Sprache, „Ruhiger Modus“ und die Tipps, die du schon gesehen hast | Damit „heute“, Streaks und Erinnerungen nach deiner Uhrzeit laufen. Hast du keine Zeitzone gewählt, übernimmt die App die Zeitzone deines Geräts. Die Anzeige der Streaks schaltest du unter „Habits & Streaks“ in den Einstellungen. Für neue Konten ist sie aus. Bild-Vorschläge und Einheiten stellst du ebenfalls dort und unter „Sprache & Zeit“ ein. Die Wochenübersicht auf Discord schaltest du unter „Erinnerungen & Töne“ aus, sichtbar nur, solange Discord verbunden ist. Schaltest du sie aus, kommt die Sonntagsnachricht nicht. Die Sprache gilt für die App, E-Mails, Erinnerungen und den Discord-Bot. Neue Konten übernehmen sie aus der Anmeldung oder der Discord-Sprache. Die gesehenen Tipps speichert Ember, damit einmalige Hinweise nicht wiederkommen. |
| Einwilligungsnachweis: Zeitpunkt, Version der Datenschutzerklärung und der Tag der letzten Abfrage. Hast du „Nein danke“ gewählt, steht dort das Ende der 30-Tage-Pause. Hast du widerrufen oder „Nein danke“ gewählt, außerdem der Zeitpunkt davon und wann Ember dich an die Löschung erinnert hat. Für „Am Lagerfeuer“ der Zeitpunkt und die Version deiner Einwilligung. | Damit wir nachweisen können, dass du eingewilligt hast (Art. 7 Abs. 1 DSGVO), dich bei einer neuen Version erneut fragen können und deine Daten nach einem Widerruf rechtzeitig löschen (Abschnitt 4). |
| Erstellungszeitpunkt des Kontos | Steckt in der Konto-Kennung. Ember speichert ihn nicht als eigenes Feld. Damit werden nie bestätigte Konten nach 7 Tagen gelöscht (Abschnitt 7). |

**Discord verbinden.** Hast du den Discord-Bot schon genutzt, ohne ein Ember-Konto anzulegen, hat Ember für dich ein reines Discord-Konto angelegt: ein Ember-Konto ohne E-Mail-Adresse und Passwort, das nur deine Discord-Nutzer-ID kennt. Verbindest du dein Konto mit deinem Discord-Login, zieht Ember die Daten dieses reinen Discord-Kontos in dein Konto um und löscht es danach. Dein Konto bei Discord selbst bleibt unberührt, und dein Discord-Login bleibt mit deinem Konto verbunden. Vorher prüft Ember die Daten des reinen Discord-Kontos nach den heutigen Regeln. Schlägt die Prüfung fehl, findet das Verbinden nicht statt, und beide Konten bleiben, wie sie sind. Vor dem Verbinden zeigt dir Ember eine Vorschau: die Habits, die umziehen, und die Tage, an denen eine Tagesnotiz bleibt, wie sie ist. Deine Einstellungen bleiben. Die gesehenen Tipps beider Konten gelten weiter.

Haben beide Konten an einem Tag eine Tagesnotiz oder eine Habit-Notiz im Klartext, fügt Ember sie zusammen. Die Notiz deines Kontos kommt zuerst. Ist eine der beiden Notizen verschlüsselt, oder wären die zusammengefügten Texte zu lang (Tagesnotiz über 2000 Zeichen, Habit-Notiz über 280 Zeichen), bleibt die Notiz deines Kontos, wie sie ist. Die Notiz aus dem reinen Discord-Konto kommt an diesem Tag dann nicht mit. Bei Habit-Notizen gilt dieselbe Regel, auch wenn die Vorschau sie nicht aufführt.

Hat nur das reine Discord-Konto den „Privaten Modus“ eingeschaltet, gilt er danach für dein Konto: Ember übernimmt dessen verschlüsselten Schlüssel, mit den Habits auch die verschlüsselten Namen und Notizen ihrer Pillendosen-Fächer und, wenn dein Konto keine hat, die verschlüsselte Liste „Was mir hilft“. Du entsperrst ihn dann mit dem Wiederherstellungscode von dort oder, falls dort eine festgelegt ist, mit der Passphrase von dort. Haben beide Konten den „Privaten Modus“ eingeschaltet, findet das Verbinden nicht statt. Schalte ihn dann zuerst in einem der beiden Konten aus. Eine Liste „Was mir hilft“ aus dem reinen Discord-Konto übernimmt Ember, wenn dein Konto keine hat, verschlüsselt oder im Klartext. Kommen Einträge im Klartext in ein Konto mit „Privatem Modus“, etwa diese Liste, Notizen oder Namen und Notizen der Pillendosen-Fächer, verschlüsselt dein Gerät sie beim nächsten Entsperren. Bis dahin liegen sie im Klartext auf dem Server. Hat dein Konto noch keine Antwort auf die Frage nach Erinnerungen in Discord, übernimmt Ember die Antwort aus dem reinen Discord-Konto.

### 3.2 Habits, Check-ins und Routinen

Gesundheitsbezogene Daten, siehe Abschnitt 4.

| Daten | Wofür |
|---|---|
| Habit-Name (höchstens 100 Zeichen), Art (aufbauen oder loslassen), Häufigkeit (täglich, an bestimmten Wochentagen oder x-mal pro Woche), Anzahl Check-ins pro Tag, Timer-Länge in Minuten (nur, wenn du eine einträgst), Erinnerungszeit, Pause (erster und letzter pausierter Tag), die Erinnerungsziele, die du für dieses Habit ausgeschaltet hast, Erstellungszeitpunkt | Damit Ember deine Habits anzeigt, auswertet und dich daran erinnert. |
| Routine: Name (höchstens 50 Zeichen), Erinnerungszeit, die Erinnerungsziele, die du für diese Routine ausgeschaltet hast, welche Habits dazugehören und Erstellungszeitpunkt | Damit du Habits zusammenfassen und gemeinsam erinnert werden kannst. |
| Check-ins: Datum (ohne Uhrzeit), erledigt oder nicht, Anzahl und ob du den Tag mit „Nicht erledigt“ übersprungen hast; bei Check-ins über Discord außerdem die ID des Servers, auf dem du sie gemacht hast (leer bei Check-ins in einer Direktnachricht). Ein übersprungener Tag beendet die Erinnerungen dieses Tages auf allen Zielen. | Damit Ember Streaks sowie Wochen- und Jahresübersichten berechnen kann. Du kannst vergangene Tage ab dem Start eines Habits nachtragen, ändern oder leeren. |
| Ausrutscher bei Habits zum Loslassen: Datum, Anzahl pro Tag und die Gründe, die du angibst (gestresst, gelangweilt, müde, einsam, mit anderen zusammen, etwas anderes) | Damit Ember die freien Tage zählt und du Ausrutscher notieren kannst. Ein Ausrutscher gehört zum Habit und wird mit ihm gelöscht. Gründe wie „einsam“ oder „gestresst“ können etwas über deine Gesundheit verraten, deshalb gilt für sie Abschnitt 4. |
| „Heute geschafft“ bei Habits zum Loslassen: Datum des Tages, den du so markierst, und Erstellungszeitpunkt | Damit Ember dir an einem Tag ohne Ausrutscher ein „geschafft“ zeigen kann. Es ändert keine Zahl. Die Markierung gehört zum Habit und wird mit ihm gelöscht. Sie kann etwas über deine Gesundheit verraten, deshalb gilt für sie Abschnitt 4. Auch ohne Konto liegt sie nur auf deinem Gerät. |
| Tiefs: das Datum jedes Tages, den du als Tief markierst. Ein Tief gilt für alle deine Habits. | Ein Tief schützt deine Streaks an diesem Tag. Du kannst es jederzeit wieder entfernen. |
| Gnadentage pro Woche (0 bis 3) | Ein verpasster Tag beendet deinen Streak nicht sofort. |
| Nächster geplanter Erinnerungszeitpunkt (UTC) und, falls eine zweite Erinnerung ansteht, ihr Zeitpunkt | Damit Erinnerungen pünktlich kommen, auch bei Sommer- und Winterzeit. |
| Erinnerungen in Discord, die noch Schaltflächen haben: Kanal-ID, Nachrichten-ID und Tag | Damit Ember die Nachricht schließen kann, sobald sie nicht mehr gebraucht wird. Der Eintrag wird gelöscht, wenn die Nachricht geschlossen ist. |
| Zustellstatus der Erinnerungs-DMs: Zahl der fehlgeschlagenen Zustellungen in Folge, Zeitpunkt der Pause und des Hinweises | Wenn Discord deine Nachrichten mehrmals hintereinander nicht zustellen kann (zum Beispiel weil du DMs von Servermitgliedern ausgeschaltet hast), pausiert Ember die Erinnerungen und sagt dir das einmal. |

Für jedes Habit speichern wir außerdem, welches Bild es unter „Heute“ zeigt, wofür ein Tippen steht (Menge und Einheit), ob du das Bild-Angebot schon beantwortet hast und ob Ember nach dem Abhaken nach einer Notiz zu ihm fragt. Dein Konto speichert außerdem, ob Ember dir Bilder vorschlagen darf und ob du Mengen metrisch oder imperial siehst. Diese Angaben brauchen keine eigene Einwilligung. Sie gehören zum Habit, das es nur mit deiner Einwilligung gibt, und Ember löscht sie mit ihm, auch nach einem Widerruf (Abschnitt 4).

Ein Pillendosen-Bild gibt jedem Fach einen Namen und eine Notiz, zum Beispiel „Morgens“ und „Vitamin D“. Der Text ist frei und kann etwas über deine Gesundheit verraten, etwa ein Medikament. Ember speichert neuen Fach-Text nur mit deiner Einwilligung (Abschnitt 4).

Namen und Notizen der Pillendosen-Fächer liegen im Klartext auf dem Server, solange du den „Privaten Modus“ (3.4) nicht einschaltest. Ist er eingeschaltet, verschlüsselt dein Gerät sie, bevor sie zum Server gehen. Die Uhrzeiten der Fächer bleiben lesbar, weil die Erinnerungen sie brauchen. Ausrutscher und Gründe liegen immer im Klartext auf dem Server, auch im „Privaten Modus“.

### 3.3 Tagebuch und Stimmungen

Gesundheitsbezogene Daten, siehe Abschnitt 4.

| Daten | Wofür |
|---|---|
| Tagesnotiz: Text (höchstens 2000 Zeichen) und/oder Stimmung für einen Tag | Damit du deinen Tag festhalten kannst. Eine Tagesnotiz gehört zum ganzen Tag, nicht zu einem einzelnen Habit. |
| Habit-Notiz (optional): kurzer Text (höchstens 280 Zeichen) zu einem Habit an einem Tag | Damit du zu einem Habit etwas festhalten kannst. Ember fragt nie von sich aus danach. Nur wenn du „Nach dem Abhaken eine Notiz anbieten“ einschaltest, bietet Ember dir nach einem Check-in ein Feld dafür an. Diese Einstellung speichert Ember bei deinem Konto. |
| Eigene Stimmungen: Bezeichnung (höchstens 24 Zeichen), optional ein Emoji, ob sie archiviert ist, und Erstellungszeitpunkt | Damit du eigene Stimmungen auswählen kannst. Archivierte Stimmungen bleiben an den Tagen sichtbar, an denen du sie gesetzt hast. |
| „Was mir hilft“ (optional): eine Liste mit höchstens 20 Einträgen, je ein Text (höchstens 80 Zeichen), bei einer Übung deren Kennung, und wann du den Eintrag hinzugefügt hast | Damit du in schwierigen Momenten siehst, was dir schon geholfen hat. |

Tagesnotizen, Habit-Notizen, Stimmungen und „Was mir hilft“ liegen **im Klartext** auf dem Server, solange du den „Privaten Modus“ (3.4) nicht einschaltest.

Eine Tagesnotiz kann auch Reflexionen aus dem Ablauf „Ich brauche einen Moment“ enthalten (Abschnitt 3.12).

### 3.4 Privater Modus (optional, Ende-zu-Ende verschlüsselt)

Der „Private Modus“ ist freiwillig, und wir empfehlen ihn. Du schaltest ihn in den Einstellungen ein und aus. Bei deiner ersten Habit-Notiz fragt Ember, ob du ihn nutzen möchtest. Früher hieß er „privates Tagebuch“.

Schaltest du den „Privaten Modus“ ein, erzeugt dein Browser oder deine App einen zufälligen Schlüssel. Mit ihm verschlüsselt dein Gerät diese Einträge, bevor sie zum Server gehen:

- Tagesnotizen mit ihrer Stimmung, auch gespeicherte Reflexionen (Abschnitt 3.12),
- Habit-Notizen,
- eigene Stimmungen (Bezeichnung und Emoji),
- die Liste „Was mir hilft“ (Abschnitt 3.3, verschlüsselt höchstens 16 KiB),
- Namen und Notizen der Pillendosen-Fächer, als ein verschlüsselter Block pro Habit.

Was davon schon im Klartext auf dem Server liegt, verschlüsselt dein Gerät beim Einschalten. Wird das unterbrochen, macht es weiter, sobald der „Private Modus“ auf einem Gerät wieder entsperrt ist. Bis dahin liegen diese Einträge noch im Klartext auf dem Server.

**Entsperren.** Auch den Schlüssel selbst verschlüsselt dein Gerät, bevor er zum Server geht:

- mit einem Wiederherstellungscode, den dein Gerät beim Einschalten erzeugt und dir einmal zeigt. Den Code gibt es immer.
- auf Wunsch zusätzlich mit einer Passphrase, die du selbst festlegst. Eine neue Passphrase muss mindestens 12 Zeichen haben und schwer zu erraten sein. Du kannst sie später ändern oder wieder entfernen.

Auf jedem Gerät entsperrst du den „Privaten Modus“ mit dem Code oder der Passphrase. Mit „Auf diesem Gerät merken“ bleibt der Schlüssel auf dem Gerät gespeichert (Abschnitt 3.8), sonst nur im Arbeitsspeicher, bis du die Seite neu lädst oder die App schließt. Ember schickt Wiederherstellungscode und Passphrase nie an den Server. Wer den verschlüsselten Schlüssel in die Hände bekommt, etwa aus einem Backup, kann aber Passphrasen durchprobieren. Wähle deshalb eine lange Passphrase. Der Wiederherstellungscode ist zufällig und viel schwerer zu erraten.

**Was der Server lesen kann.**

- Von den verschlüsselten Einträgen liegt auf dem Server nur der verschlüsselte Text. Dazu kommen der verschlüsselte Schlüssel sowie Salt und Parameter (Zusatzwerte, mit denen dein Gerät ihn wieder entschlüsseln kann). Fassungen aus der Zeit vor dem Einschalten bleiben im Klartext in den Backups, bis diese gelöscht werden, höchstens etwa 6 Wochen (Abschnitt 7).
- Lesbar bleiben E-Mail-Adresse, Discord-Nutzer-ID, Habit- und Routinen-Namen, die Uhrzeiten der Pillendosen-Fächer, Check-ins mit Datum, Tiefs, Ausrutscher mit Gründen und „Heute geschafft“-Tage, weil Erinnerungen und Statistiken sie brauchen. Ebenso lesbar bleiben dein Name bei „Am Lagerfeuer“ (Abschnitt 3.13) und Feedback, das du schickst (Abschnitt 3.10).
- Außerdem sieht der Server, an welchen Tagen du eine Tagesnotiz hast, zu welchem Habit und an welchem Tag du eine Habit-Notiz hast, welche Habits verschlüsselten Text für ihre Fächer haben und wie viele Fächer eine Pillendose hat, wie viele eigene Stimmungen du hast, wann du sie angelegt hast und ob sie archiviert sind, ob es eine Liste „Was mir hilft“ gibt und wann du sie zuletzt geändert hast, und wie lang die verschlüsselten Texte sind.
- Cloudflare (Abschnitt 6.2) sieht diese Einträge im „Privaten Modus“ ebenfalls nur verschlüsselt. Ohne „Privaten Modus“ sieht Cloudflare sie wie deine übrigen Eingaben im Klartext.
- Die Verschlüsselung läuft im Code der App auf deinem Gerät. Die Web-App lädt diesen Code von unserem Server über Cloudflare. Wer diesen Weg kontrolliert, also der Betreiber oder Cloudflare, könnte dir theoretisch veränderten Code ausliefern, der deine Eingaben oder den Schlüssel mitliest. Wir tun das nicht, können es in der Web-App aber technisch nicht ausschließen. Der Schutz setzt voraus, dass der Code unverändert ist.

**Wenn du alles verlierst.** Verlierst du den Wiederherstellungscode und die Passphrase, falls du eine hast, und ist der „Private Modus“ auf keinem Gerät mehr entsperrt, kann niemand die verschlüsselten Einträge wieder lesen, auch wir nicht. Wir können sie nicht wiederherstellen. Du kannst sie dann nur noch verwerfen (siehe unten).

**Ausschalten.** Zum Ausschalten muss der „Private Modus“ auf dem Gerät entsperrt sein. Hat dein Konto ein Passwort, fragt Ember danach. Dein Gerät entschlüsselt dann alle Einträge und lädt sie wieder im Klartext hoch, auch Reflexionen, „Was mir hilft“ und die Namen und Notizen der Pillendosen-Fächer. Erst wenn nichts Verschlüsseltes mehr übrig ist, löscht Ember den verschlüsselten Schlüssel. Wird das Ausschalten unterbrochen, machst du nach dem nächsten Entsperren in den Einstellungen weiter. Bis dahin liegt ein Teil der Einträge schon im Klartext auf dem Server.

**Verwerfen.** Kannst du den „Privaten Modus“ nicht mehr entsperren, kannst du alles verwerfen, was er verschlüsselt hält. Hat dein Konto ein Passwort, fragt Ember danach. Ember löscht dann endgültig die verschlüsselten Tagesnotizen, Habit-Notizen und eigenen Stimmungen, die verschlüsselte Liste „Was mir hilft“ und die verschlüsselten Namen und Notizen der Pillendosen-Fächer, danach den Schlüssel. Der „Private Modus“ ist dann aus. Deine Habits, Check-ins, Tiefs und die Uhrzeiten der Fächer bleiben. Kopien in Backups löscht Ember nach Abschnitt 7.

### 3.5 Erinnerungen und Benachrichtigungen

Erinnerungen gehen an jedes Ziel, das du in den Einstellungen eingeschaltet hast: Discord, jeden Browser mit Web-Push und jedes Telefon mit der Android-App. Für jedes Habit und jede Routine kannst du einzelne Ziele ausschalten; Ember speichert dann nur, welche das sind. Hast du den heutigen Tag eines Habits übersprungen, erinnert Ember daran an diesem Tag nicht mehr.

- **Discord-Direktnachrichten:** Erinnerungen, die Einladung, einen offenen Tag nachzutragen, Hinweise zu Pausen und Lücken, die Wochenübersicht (die du in den Einstellungen ausschalten kannst) und die Erinnerung vor einer Löschung nach einem Widerruf (Abschnitt 4). Die Nachrichten laufen über Discord (siehe 6.1). Ember fragt einmal per Direktnachricht, ob du Erinnerungen auch in Discord möchtest, und speichert deine Antwort und den Zeitpunkt der Frage. Hat Ember nicht gefragt, speichert es stattdessen den Zeitpunkt deiner ersten Antwort. Stellst du im Bot eine Erinnerungszeit ein, bevor du geantwortet hast, gilt das als „ja“.
- **Web-Push (Benachrichtigungen im Browser):** Wenn du sie einschaltest, speichert Ember die Adresse (Endpunkt), die dein Browser beim Push-Dienst bekommt, zwei Schlüssel für die Verschlüsselung und den Zeitpunkt, zu dem du das Abo zuletzt gespeichert hast. Dazu kommen eine Bezeichnung des Browsers, die Ember aus dessen User-Agent bildet (zum Beispiel „Firefox on Linux“), ob Erinnerungen dort ein- oder ausgeschaltet sind, und die Anmeldesitzung, in der du das Abo gespeichert hast. Damit eine Erinnerung verschwindet, sobald du das Habit erledigt hast, merkt sich Ember, an welches Habit oder welche Routine es an diesem Tag per Web-Push erinnert hat. Der Knopf „Erledigt“ auf einer Web-Push-Erinnerung funktioniert mit einem einmaligen Code. Ember speichert davon nur einen Hash, gebunden an Habit und Tag. Die Nachricht ist verschlüsselt. Standardmäßig nennt sie keinen Habit-Namen, weil sie auf dem Sperrbildschirm erscheinen kann. In den Einstellungen kannst du für jeden Browser einschalten, dass sie den Namen des Habits oder der Routine nennt; Ember speichert diese Wahl beim Abo. Den Hinweis am Ende eines Timers zeigt die geöffnete Seite selbst, ohne Server und ohne Push-Dienst, und nur, wenn du Benachrichtigungen schon erlaubt hast. Den Namen des Habits nennt er nur, wenn du Namen für diesen Browser eingeschaltet hast.
- **Android-App:** Erinnerungen plant die App auf deinem Gerät, und zwar bis zu 14 Tage im Voraus, damit sie auch ohne Internet kommen. Das Widget auf dem Startbildschirm zeigt deine heutigen Habits und kann ein Habit auch abhaken, ohne dass du die App öffnest (Abschnitt 3.8). Wenn dein Tag endet (ohne andere Einstellung um Mitternacht) und ab und zu zwischendurch lädt es deine heutigen und morgigen Habits selbst vom Server, auch wenn die App geschlossen ist. Beim Abmelden leert die App beides. Mit Konto meldet sich die App beim Server als Erinnerungsziel an: mit einer zufälligen Kennung dieser Installation, einer Gerätebezeichnung aus dem Modellnamen im User-Agent der App (zum Beispiel „Pixel 8“, sonst „Android phone“), ob Erinnerungen dort ein- oder ausgeschaltet sind, der Anmeldesitzung und dem Zeitpunkt der letzten Anmeldung. So kannst du das Telefon in den Einstellungen sehen und ausschalten. Der Eintrag gehört zu dieser Anmeldesitzung und wird mit ihr gelöscht. Startest du einen Timer, plant die App auch den Hinweis am Ende auf deinem Gerät. Er nennt das Habit nur, wenn du Namen in Erinnerungen eingeschaltet hast. Beim Stoppen und beim Abmelden entfernt die App ihn.
- **Wochenrückblick (nur Android-App, aus, bis du ihn einschaltest):** Ist er an, plant die App am Sonntag um 9 Uhr deiner Zeit, oder wenn dein Samstag endet, falls das später ist, eine Benachrichtigung mit deinen Zahlen aus den letzten 7 Tagen. Mit Konto speichert die App dafür keinen Text. Mit dem Schlüssel des Widgets (Abschnitt 3.8) holt sie die Wochenzahlen und zwei Textzeilen ab dann vom Server, sobald das Telefon eine Internetverbindung hat. Klappt das nicht, bevor dein Sonntag endet, entfällt die Benachrichtigung. Dabei gehen keine Habit-Namen mit. Ohne Konto macht die App den Text aus den Daten auf dem Gerät und hält ihn bis zum Sonntag bereit. Die Benachrichtigung kann auf dem Sperrbildschirm stehen und dort die Zahl deiner Check-ins zeigen. Schaltest du den Wochenrückblick aus, meldest du dich ab oder widerrufst du die Einwilligung, entfernt die App die geplante Benachrichtigung und den Text.

### 3.6 Daten, die Ember nur kurz verwendet

- **Dein Discord-Benutzername**, wenn du mit `/habit share` eine Streak-Karte in einem Kanal postest. Der Name steht dann auf der Karte. Ember speichert ihn nicht.
- **Technische Angaben zu jeder Discord-Interaktion**, zum Beispiel aus welchem Server oder Kanal ein Befehl kommt. Ember nutzt sie nur, um zu antworten. Gespeichert wird davon nur die Server-ID bei einem Check-in.
- **Deine IP-Adresse:** Ember nutzt sie im Arbeitsspeicher, um zu viele Anfragen abzuwehren (Ratenbegrenzung). Bei IPv6 nutzt Ember nur das Netz (die ersten 64 Bit). Für E-Mail-Adressen merkt sich Ember nur einen Hash, ebenfalls nur im Arbeitsspeicher. Die Zähler landen nicht in der Datenbank und sind nach einem Neustart weg. Ausnahme sind die Fehlversuche bei Codes für „Am Lagerfeuer“, die dein Konto speichert (Abschnitt 3.13).
- **Version der App bei Anfragen an die Schnittstelle:** Die Android-App und die Web-App schicken bei ihren Anfragen an `/api` ihre Version in einer Kopfzeile mit, zum Beispiel `android/0.10.0-beta.6` oder `web/…`. Ist eine Android-App oder eine Web-App zu alt, lehnt Ember ihre Anfragen ab. Die Android-App zeigt dann nur die Seite „Bitte aktualisiere Ember“. Die Web-App zeigt „Eine neue Version von Ember ist bereit“ und lädt sich in die neue Version neu. Bei einer Anmeldung und bei Anfragen mit Anmeldung speichert Ember die Version bei deiner Sitzung (Abschnitte 3.1 und 7). Ohne Anmeldung speichert Ember sie nicht. Ember schreibt sie nicht in die Protokolle (Abschnitt 3.7).

### 3.7 Technische Protokolle (Logs)

Die Dienste schreiben technische Protokolle, zum Beispiel wenn eine Erinnerung nicht zugestellt werden kann oder ein Fehler auftritt. Darin stehen Nutzer-IDs (intern und Discord-Nutzer-IDs), IDs von Push-Abos, IDs von Habits, Zeitpunkte, Fehlermeldungen und Stack-Traces (die Abfolge der Programmteile bei einem Fehler). Habit-Namen stehen dort nicht. E-Mail-Adressen stehen dort im Betrieb nicht; bei E-Mails stehen nur der Betreff und die Domain des Empfängers drin. Die Protokolle dienen nur dazu, Fehler zu finden und den Betrieb sicher zu halten. Für Bot und API werden sie nach Größe rotiert: pro Dienst bleiben höchstens drei Dateien mit je 10 MB, ältere Einträge werden dabei überschrieben.

### 3.8 Cookies und Speicher im Browser und in der App

Ember setzt keine Cookies für Werbung oder Tracking. Diese Cookies sind technisch notwendig, damit Anmeldung und Schutz funktionieren:

| Name | Zweck | Dauer |
|---|---|---|
| `__Host-Ember` | Hält dich angemeldet. Nur über HTTPS, für JavaScript nicht lesbar. | Bis du den Browser schließt. Mit „Angemeldet bleiben“ und bei jeder Anmeldung mit Discord 14 Tage, bei jeder Nutzung verlängert. |
| `XSRF-TOKEN` | Schutz vor Anfragen, die andere Seiten in deinem Namen senden. | Sitzung |
| ASP.NET-Schutz-Cookie für Formulare | Schutz vor gefälschten Anfragen. | Sitzung |
| `Identity.External` und Cookies des Discord-Anmeldevorgangs | Nur während der Anmeldung mit Discord. | Minuten |
| `Identity.TwoFactorUserId` | Zwischenschritt bei der Anmeldung in zwei Schritten. | Minuten |
| `__Secure-ember.merge` | Hält einen angefragten Kontoabgleich mit Discord für 15 Minuten. | 15 Minuten |
| `__Secure-ember.discord-link` | Hält beim Verknüpfen mit Discord die Anfrage fest. Nur über HTTPS, für JavaScript nicht lesbar. | 5 Minuten |

Außerdem speichern die Web-App und die Android-App einige Dinge auf dem Gerät. Die Liste zeigt, was wo liegt und wann es weg ist:

| Wo | Name | Was drin steht | Wann es gelöscht wird |
|---|---|---|---|
| Browser, Local Storage | `ember.mode` | Ob du mit oder ohne Konto nutzt | Wenn du den Modus wechselst oder die Website-Daten löschst |
| Browser, Local Storage | `ember.theme`, `ember.accountTheme` | Dein gewähltes Design und das Design, das dein Konto zuletzt hatte | Beim Abmelden oder wenn du die Website-Daten löschst |
| Browser, Local Storage | `ember.colorScheme` | Hell, dunkel oder System. Nur auf diesem Gerät, nicht im Konto | Wenn du „System“ wählst oder die Website-Daten löschst |
| Browser, Local Storage | `ember.calm` | Ob der „Ruhige Modus“ auf diesem Gerät an ist (Kopie der Einstellung) | Wenn du ihn änderst oder die Website-Daten löschst |
| Browser, Local Storage | `ember.language` | Die Sprache, die du auf diesem Gerät gewählt hast | Wenn du sie änderst oder die Website-Daten löschst |
| Browser, Local Storage | `ember.signupEmail` | E-Mail-Adresse aus der Anmeldung, bis die Bestätigung abgeschlossen ist | Nach der Bestätigung, beim Abmelden, spätestens nach einem Tag |
| Browser, Local Storage | `ember.staySignedIn` | Kennung deines Kontos. Nur, wenn du bei der Anmeldung mit E-Mail und Passwort „Angemeldet bleiben“ gewählt hast | Beim Abmelden |
| Browser, Local Storage | `ember.offlineMe` | Kopie deines Kontostands: E-Mail-Adresse, Zeitzone, Uhrzeit, zu der dein Tag endet, Design, Stand der Einwilligung und des „Privaten Modus“. Nur mit „Angemeldet bleiben“ | Beim Abmelden oder wenn die Sitzung abläuft. Die Kopie wird nur am selben Tag genutzt |
| Browser, Local Storage | `ember.momentVoice` | Ob „Ich brauche einen Moment“ dich per Stimme führt | Wenn du es änderst oder die Website-Daten löschst |
| Browser und Android-App, Local Storage | `ember.dismissedNotices` | Kennungen der Hinweise, die du geschlossen hast, der Stand dieser Datenschutzerklärung, den du schon kennst, und mit der Kennung deines Kontos ein Merker, dass du die Frage bei deiner ersten Habit-Notiz („Normal“ oder „Privater Modus (empfohlen)“) beantwortet hast. Die Antwort selbst steht nicht darin | Wenn du die Website-Daten oder die Daten der App löschst. Beim Abmelden bleibt der Eintrag |
| Browser und Android-App, Local Storage | `ember.tips.<Kennung>` | Mit der Kennung deines Kontos im Namen: wann du welchen Tipp gesehen hast und welche Tipps noch anstehen | Wenn du die Website-Daten oder die Daten der App löschst. Beim Abmelden und nach der Kontolöschung bleibt der Eintrag, weil er nur Zeitpunkte und Tippnamen enthält, keine Gesundheitsangaben |
| Browser und Android-App, Local Storage | `ember.habitTimer` | Der Timer auf diesem Gerät: Kennung deines Kontos, Kennung und Name des Habits, Länge, Tag des Starts, Endzeit oder Restzeit und ob das Ende schon gemeldet wurde. Er wird nie an den Server gesendet | Wenn du ihn stoppst oder den Hinweis am Ende beantwortest, spätestens beim Abmelden oder wenn du die Website-Daten oder die Daten der App löschst |
| Browser und Android-App, Local Storage | `ember.timerSound` | Ob ein Timer am Ende einen Ton spielt. Nur auf diesem Gerät | Wenn du den Ton ausschaltest, dich abmeldest oder die Website-Daten oder die Daten der App löschst |
| Browser und Android-App, Local Storage | `ember.weeklyCheer` | Ob der Wochenrückblick auf diesem Gerät an ist (nur Android-App) | Wenn du ihn ausschaltest oder die Website-Daten oder die Daten der App löschst |
| Browser, Local Storage | `ember.browserReminderNames`, `ember.browserReminderNamesFor` | Ob dieser Browser Habit-Namen in Erinnerungen zeigen soll, und für welches Konto | Wenn du die Einstellung änderst oder die Website-Daten löschst |
| Browser und Android-App, Local Storage | `ember.seenReleaseNotes` | Die letzte Version, deren Neuigkeiten du auf diesem Gerät gesehen hast, damit der Hinweis zu einer neuen Version auf „Heute“ nur einmal erscheint | Wenn du die Website-Daten oder die Daten der App löschst. Beim Abmelden bleibt der Eintrag |
| Browser und Android-App, Local Storage | `ember.tzClaimed.<Kennung>` | Mit der Kennung deines Kontos im Namen: Merker, dass die Zeitzone dieses Geräts einmal in dein Konto übernommen wurde, weil dort noch keine eingestellt war | Wenn du die Website-Daten oder die Daten der App löschst. Beim Abmelden bleibt der Eintrag |
| Browser, Session Storage | `ember.preloadReload` | Zeitpunkt des letzten Neuladens nach einem App-Update | Am Ende der Browser-Sitzung |
| Browser, IndexedDB `ember-device` | Speicher `cache` | Kopie deiner Habit-Liste. Nur mit „Angemeldet bleiben“. Namen und Notizen der Pillendosen-Fächer aus dem „Privaten Modus“ stehen darin nur verschlüsselt | Beim Abmelden oder wenn die Sitzung abläuft |
| Browser, IndexedDB `ember-device` | Speicher `edits` | Änderungen, die du offline gemacht hast und noch nicht gesendet sind | Sobald sie gesendet sind. Beim Abmelden werden die offenen Änderungen verworfen |
| Browser, IndexedDB `ember-journal` | Speicher `keys` | Schlüssel des „Privaten Modus“, nur mit „Auf diesem Gerät merken“. Für JavaScript nicht auslesbar | Beim Abmelden, beim Ausschalten des „Privaten Modus“ oder wenn du ihn auf diesem Gerät vergisst |
| Browser, IndexedDB `ember-journal` | Speicher `held` | Änderungen an Notizen, die warten, weil der „Private Modus“ gerade gesperrt ist. Sie liegen dort unverschlüsselt | Sobald sie übertragen sind, beim Abmelden |
| Browser, IndexedDB `ember-local` | Speicher `data` | Alle Daten ohne Konto: Habits, Check-ins, Ausrutscher, Tiefs, Routinen, Tagesnotizen, Stimmungen und Einstellungen. Schaltest du beim Umzug in ein Konto den „Privaten Modus“ ein, enthält der Speicher danach nur noch den Wiederherstellungscode und deine Einstellungen, bis du bestätigst, dass du den Code gesichert hast | Wenn du die Daten auf diesem Gerät löschst. Nach dem Hochladen in ein Konto, sobald die Übertragung bestätigt ist; mit dem Wiederherstellungscode erst, wenn du ihn bestätigst |
| Browser, Cache Storage | Dateien der Web-App, Schriften (`ember-fonts`) und die Sprache für Benachrichtigungen des Service Workers (`ember-language`) | Damit die App auch ohne Verbindung startet. Die Sprache ist die auf diesem Gerät gewählte | Wenn du die Website-Daten löschst. Neue Versionen ersetzen die Dateien |
| Android-App, Local Storage | `ember.reminderPlanned` | Prüfsumme des 14-Tage-Erinnerungsplans | Beim Abmelden und wenn der Plan neu geschrieben wird |
| Android-App, Local Storage | `ember.reminderIssued` | Erinnerungen, die schon ausgelöst wurden: Konto-Kennung, Habit-Kennung und Datum | Beim Abmelden |
| Android-App, Local Storage | `ember.installId` | Zufällige Kennung dieser Installation, mit der sich das Telefon als Erinnerungsziel anmeldet | Wenn du die App deinstallierst oder ihre Daten löschst |
| Android-App, Local Storage | `ember.reminderPhone` | Kennung dieses Telefons als Erinnerungsziel und ob es eingeschaltet ist, für Erinnerungen ohne Internet | Beim Abmelden |
| Android-App, Local Storage | `ember.reminderNames` | Einstellung „Namen der Habits in Erinnerungen zeigen“ (aus, wenn nicht gewählt) | Beim Abmelden, dann wieder aus |
| Android-App, Local Storage | `ember.exactAlarmAsked` | Merker, dass die Beta-App die Einstellung „Alarme und Erinnerungen“ schon einmal geöffnet hat, damit Erinnerungen pünktlich kommen | Wenn du die App deinstallierst oder ihre Daten löschst |
| Android-App, App-eigener Speicher (nicht gesichert) | App-Starts und Rückkehr in die App mit festen Wörtern, Zahlen, Versionen und Ja/Nein-Werten | Für den technischen Bericht (Abschnitt 3.14). Nichts geht weg, bevor du auf „Senden“ tippst | Nach 7 Tagen, bei jedem Schreiben, Lesen und App-Start geprüft |
| Android-App, App-eigener Speicher (nicht gesichert) | Eigene Absturzaufzeichnungen: Namen der Ausnahmetypen und Stellen im Code, nie Meldungen | Für den technischen Bericht (Abschnitt 3.14) | Nach 7 Tagen, bei jedem Schreiben, Lesen und App-Start geprüft |
| Android-App, App-eigener Speicher (nicht gesichert) | Zufällige Installationsnummer für den technischen Bericht | Nur damit Ember die Zahl der Berichte begrenzen kann (Abschnitt 3.14) | Wenn du die App deinstallierst oder ihre Daten löschst |
| Android-App, Widget | Heutige und morgige Habits für das Widget (Namen und Stand) | App-eigener Speicher, nicht verschlüsselt. Nur die App liest ihn, und die Sicherung des Telefons nimmt ihn nicht mit | Beim Abmelden |
| Android-App, Widget | Schlüssel, mit dem das Widget Habits abhakt und deine heutigen und morgigen Habits vom Server lädt | Verschlüsselt im Android-Keystore. Der Server speichert nur einen Hash davon. Ein neuer Schlüssel ersetzt den alten | Beim Abmelden. Der Schlüssel gilt nur für die Anmeldesitzung und endet mit ihr |
| Android-App, App-eigener Speicher (nicht gesichert) | Wochenrückblick: Zeitzone, Uhrzeit, zu der dein Tag endet, ob ein Konto angemeldet ist, der Sonntag des letzten Versands und ohne Konto die zwei Texte der Wochenkarte (Zahlen und Zeilen, ohne Habit-Namen). Mit Konto speichert die App keinen Text | Für die Benachrichtigung am Sonntag | Wenn du den Wochenrückblick ausschaltest, dich abmeldest oder die Einwilligung widerrufst. Ein neuer Text ersetzt den alten |
| Android-App, Widget | Check-ins aus dem Widget, die die App noch nicht übertragen hat | App-eigener Speicher | Sobald sie übertragen sind, beim Abmelden |
| Android-App, sicherer Speicher (Keystore) | Anmeldetoken und, falls gemerkt, der Schlüssel des „Privaten Modus“ | Anmeldung und „Privater Modus“ | Beim Abmelden |

Beim Abmelden meldet die Web-App das Gerät beim Server ab und entfernt das Push-Abo dieses Geräts. Die Speicherung im Browser und in der App ist für Anmeldung, Schutz und die Funktionen nötig, die du nutzt. Eine Einwilligung dafür brauchen wir nach § 25 Abs. 2 Nr. 2 TDDDG nicht.

### 3.9 Ohne Konto: Daten nur auf dem Gerät

Wenn du die App ohne Konto nutzt, bleiben deine Daten auf deinem Gerät: Habits, Check-ins, Ausrutscher, Tiefs, Routinen, Tagesnotizen, Stimmungen und Einstellungen. Sie gehen nicht an den Server, nicht an Discord und nicht an Push-Dienste. Nur Feedback und ein technischer Bericht, den du selbst abschickst, gehen an den Server (Abschnitte 3.10 und 3.14).

Auch ohne Konto fragt die App den Server nach Service-Hinweisen: beim Start, alle 10 Minuten, solange die App offen ist, und wenn du zurückkehrst. Die Android-App prüft außerdem, ob es eine neuere Version gibt. Bei diesen Anfragen geht keine Angabe aus deinen Daten an den Server, nur die Version der App (Abschnitt 3.6). Sichtbar sind deine IP-Adresse und deine Browser- oder App-Kennung (User-Agent). Mehr dazu in Abschnitt 6.2.

Der Browser oder das Betriebssystem kann die Daten löschen, zum Beispiel wenn du die Website-Daten entfernst, die App deinstallierst oder Safari eine Website nach sieben Tagen ohne Besuch aufräumt. Mit „Backup exportieren“ speicherst du eine Datei mit deinen Daten. Die Datei hat das Format 3. Sicherungen im älteren Format 2 lassen sich noch einspielen.

Legst du später ein Konto an, lädt die App deine Daten in einer einzigen Übertragung hoch und behält dabei die Kennungen des Geräts. Ist im Konto der „Private Modus“ eingeschaltet, oder schaltest du ihn beim Umzug ein, verschlüsselt die App Tagesnotizen, Habit-Notizen, Stimmungen sowie Namen und Notizen der Pillendosen-Fächer auf dem Gerät, bevor sie hochgeladen werden. Ein Konto nimmt den Umzug nur an, wenn es keine Daten hat, die nicht in dieser Übertragung stecken. Wiederholt sich der Umzug nach einem Verbindungsabbruch, legt Ember nichts doppelt an. Enthält ein Import Daten von vor dem 1. Januar 2020, lehnt Ember ihn ganz ab, und es wird nichts gespeichert. Tagesnotizen und Tiefs von vor dem Start deines frühesten Habits lässt die App weg, ebenso Habit-Notizen von vor dem Start ihres Habits. Ohne Habit lässt sie alle Tagesnotizen und Tiefs weg. Diese Einträge kommen nicht in dein Konto. Die lokale Kopie löscht die App erst, wenn alle Schritte erfolgreich waren. Dann sind auch die weggelassenen Einträge nicht mehr auf dem Gerät, außer du hast vorher ein Backup exportiert.

### 3.10 Feedback

Über „Feedback senden“ in den Einstellungen der Web-App und der Android-App, auf der Seite `/feedback` der Web-App oder mit `/feedback` im Discord-Bot kannst du uns eine Nachricht schicken. Ember speichert dazu:

- den Titel (höchstens 100 Zeichen) und den Text, den du schreibst (höchstens 2000 Zeichen),
- bis zu 5 Bilder, zusammen höchstens 10 MB, wenn du welche anhängst (in der Web-App und der Android-App nur angemeldet),
- über welchen Weg es kam (Web-App, Android-App oder Discord),
- die Version der App, wenn sie bekannt ist,
- den Zeitpunkt,
- die Verknüpfung mit deinem Konto, wenn du angemeldet bist. So können wir dich bei Rückfragen direkt erreichen. Mit „Feedback anonym senden“ speichert Ember das Feedback ohne Bezug zu deinem Konto, ebenso ohne Konto, abgemeldet oder in Discord ohne Ember-Konto. Der Text oder ein Bild kann dich trotzdem erkennbar machen.

Deine Habits, Check-ins, Tagesnotizen und anderen Daten schickt Ember dabei nicht mit. Auch ohne Konto gehen nur das Feedback und ein technischer Bericht, den du selbst abschickst, an den Server (Abschnitte 3.10 und 3.14); deine Daten auf dem Gerät bleiben dort. Im Discord-Bot laufen Text und Bilder über Discord (Abschnitt 6.1); Ember lädt die Bilder dort herunter. Bitte schreib nichts ins Feedback, was du nicht teilen möchtest.

**Gesundheitsangaben im Feedback.** Am Formular steht dieser Hinweis: „Wenn dein Feedback oder ein Bild Angaben zu deiner Gesundheit enthält, willigst du mit dem Absenden ausdrücklich ein, dass der Betreiber sie zur Bearbeitung deines Feedbacks und, wenn du angemeldet bist, für Export und Löschung verarbeitet (Art. 9 Abs. 2 lit. a DSGVO). Du kannst das jederzeit per E-Mail an contact@nicowoellnitz.de widerrufen.“

**Bilder.** Ember nimmt nur JPEG, PNG und WebP an. Die Web-App und die Android-App verkleinern Bilder schon auf deinem Gerät. Bevor Ember ein Bild speichert, entfernt der Server die Metadaten, zum Beispiel EXIF-Angaben wie Aufnahmeort (GPS), Aufnahmezeit und Kameramodell. Wir nutzen die Bilder nur, um dein Feedback zu bearbeiten und Ember zu verbessern. Sie bleiben gespeichert, bis das gemeldete Problem erledigt ist, und werden 30 Tage danach gelöscht, spätestens aber 12 Monate nach dem Eingang. Der Betreiber sieht die Bilder in seinem Feedback-Board (Abschnitt 6.6). Bildschirmfotos aus Ember können Tagesnotizen, Stimmungen oder Habit-Namen zeigen. Schau deshalb vor dem Senden, ob darauf etwas zu sehen ist, das du nicht teilen möchtest, auch Angaben über andere Menschen.

Wir nutzen das Feedback nur, um es zu bearbeiten und Ember zu verbessern, und, wenn es mit deinem Konto verknüpft ist, für Export und Löschung. Einmal am Tag schickt Ember dem Betreiber über Resend (Abschnitt 6.3) eine E-Mail, die nur sagt, wie viele neue Rückmeldungen es gibt und wann sie eingegangen sind. Titel, Text, Bilder, Bildkennungen, Weg und App-Version stehen nicht darin. Das Feedback selbst liest der Betreiber nur im Feedback-Board (Abschnitt 6.6). Schlägt der Versand fehl, schickt Ember dem Betreiber eine Fehlermeldung ohne Inhalte, mit der Zahl und dem Alter der offenen Rückmeldungen. Ältere Feedback-E-Mails aus der Zeit vor dieser Fassung enthielten noch Titel und Text. Diese Kopien liegen im Postfach des Betreibers. Weil die E-Mails keine Konto-ID enthalten, werden sie bei einer Kontolöschung nicht einzeln gelöscht (Abschnitt 7). Der Betreiber kann im Feedback-Board private Notizen zu einem Feedback schreiben und dessen Status setzen (Abschnitt 6.6). Ember löscht Feedback nach 12 Monaten automatisch. Ist es mit deinem Konto verknüpft, löscht Ember es zusammen mit dem Konto, auch früher und auch in Lookout (Abschnitt 7). Rechtsgrundlage ist Art. 6 Abs. 1 lit. f DSGVO, und bei Gesundheitsangaben zusätzlich Art. 9 Abs. 2 lit. a DSGVO. Unser berechtigtes Interesse ist, Fehler zu finden und Ember so weiterzuentwickeln, wie es den Menschen hilft, die es nutzen. Du kannst widersprechen (Art. 21 DSGVO, Abschnitt 9).

**Ablage in Lookout.** Ember schickt jedes Feedback zusätzlich an Lookout, das eigene Ticket-System des Betreibers. Lookout läuft auf demselben Server wie Ember, ist kein Dienst eines Dritten und nur über das private Netz des Betreibers erreichbar (Abschnitt 6.6). Lookout bekommt Titel, Text, Bilder, Weg, App-Version und Zeitpunkt, aber nicht deine Konto-ID, deine E-Mail-Adresse oder deine Discord-ID. Ist das Feedback mit deinem Konto verknüpft, bekommt Lookout stattdessen eine zufällige Kennung, die nur Ember deinem Konto zuordnen kann. So kann Ember dein Feedback dort löschen, wenn du dein Konto löschst. Anonym gesendetes Feedback kommt ohne Kennung an. Feedback, das vor dieser Fassung eingegangen ist, überträgt Ember einmalig mit Status und Notizen des Betreibers. Wie lange Lookout das Feedback behält, steht in Abschnitt 7.

### 3.11 Was Ember nicht verarbeitet

- Nachrichteninhalte aus Discord. Der Bot liest keine Nachrichten mit und nutzt keine privilegierten Gateway-Intents.
- Mitgliederlisten, Online-Status und Freundeslisten.
- Standortdaten, Kontakte, Telefonnummern und Zahlungsdaten. Ember hat keine Bezahlfunktion.
- Werbe-Kennungen und Geräte-Fingerabdrücke.
- Analyse- oder Absturzberichts-Bibliotheken wie Firebase in der Android-App. Die App führt nur eigene Aufzeichnungen auf dem Gerät, die erst gesendet werden, wenn du es willst (Abschnitt 3.14).

### 3.12 Momente („Ich brauche einen Moment“)

Der Ablauf „Ich brauche einen Moment“ begleitet dich durch einen schwierigen Moment: innehalten, benennen, eine kurze Übung machen und danach optional etwas festhalten. In der Web-App und der Android-App läuft er auf deinem Gerät:

- **Auf dem Gerät.** Was du auswählst (Gefühl, Stärke, Übung und Schritte) bleibt im Arbeitsspeicher deines Geräts. Ember sendet es nicht an den Server, schreibt es nicht in den Browser oder die App (weder in den Local Storage noch in IndexedDB) und legt dafür keinen Eintrag an. Verlässt du den Ablauf oder lädst du die Seite neu, ist es weg.
- **Ohne Konto.** Der Ablauf braucht kein Konto und keine Verbindung zum Server, sobald die App geladen ist.
- **Krisennummern.** Die Nummern sind fest in der App eingebaut. Ember fragt sie nicht ab. Welche Nummern erscheinen, richtet sich nach dem Land, das du auswählst, oder nach Sprache und Zeitzone deines Geräts. Deine Auswahl gilt nur für diese Sitzung und wird nicht gespeichert.
- **Anrufen.** Ein Tipp auf eine Nummer öffnet die Telefon-App deines Geräts. Das Gespräch läuft zwischen dir und dem Dienst beziehungsweise deinem Telefonanbieter. Ember stellt die Verbindung nicht her und bekommt davon nichts mit.
- **Android-Verknüpfungen.** Das Momente-Widget und die Verknüpfung auf dem Startbildschirm enthalten keine Daten. Das Widget zeigt nur seine Beschriftung und öffnet den Ablauf. Für das „Heute“-Widget gilt weiter Abschnitt 3.8.
- **Reflexion.** Eine Reflexion ist optional. Ember speichert sie nur, wenn du auf „Speichern“ tippst, mit einem Konto angemeldet bist und eingewilligt hast (Abschnitt 4). Dann landet sie als Teil der Tagesnotiz für diesen Tag (Abschnitt 3.3). Ist der „Private Modus“ eingeschaltet, muss er entsperrt sein, und dein Gerät verschlüsselt die Reflexion, bevor sie zum Server geht. Der Server sieht dann nur die verschlüsselte Tagesnotiz. Ist er ausgeschaltet, liegt die Reflexion wie die übrige Tagesnotiz im Klartext auf dem Server. Speicherst du sie nicht, bleibt sie nur auf dem Bildschirm.
- **Deine Momente.** Die Seite „Deine Momente“ baut Ember auf deinem Gerät aus deinen Tagesnotizen auf. Ist der „Private Modus“ eingeschaltet, entschlüsselt dein Gerät sie dafür. Dafür gibt es auf dem Server keine eigene Tabelle. Wählst du bei einer Reflexion „hat geholfen“ und eine Übung, steht das als Eintrag im Text der Tagesnotiz.
- **Sprachführung.** Ob die Sprachführung an ist, merkt sich der Browser auf diesem Gerät (Abschnitt 3.8).
- **Privaten Modus ausschalten.** Schaltest du den „Privaten Modus“ aus, lädt dein Gerät auch die Reflexionen im Klartext hoch, wie alle anderen Einträge (Abschnitt 3.4).

**In Discord.** Mit `/moment` öffnest du im Discord-Bot zwei Übungen (langsames Atmen und „5, 4, 3, 2, 1“) und die Krisennummern. Die Antwort wird nur dir angezeigt. Ember fragt dort nicht nach deinem Gefühl und nimmt keinen Text entgegen. Anders als in der App läuft das nicht nur auf deinem Gerät: Befehl, Auswahl und Antworten gehen über Discord. Discord erfährt so, dass du `/moment` nutzt, welche Übung und welchen Schritt du öffnest, ob du „Dringende Hilfe“ öffnest und welches Land dort angezeigt oder ausgewählt ist (Abschnitt 6.1). Damit Ember antworten kann, bekommt es von Discord deine Nutzer-ID und deine Discord-Sprache und sieht nach, ob zu der ID ein Konto gehört. Hast du eines, nutzt Ember daraus deine Sprache, dein Design, deine Zeitzone (für das Land der Krisennummern) und den „Ruhigen Modus“. Ember speichert davon nichts. Tritt ein Fehler auf, kann er ohne deinen Namen und deine Nutzer-ID in den technischen Protokollen stehen (Abschnitt 3.7). Ein Konto brauchst du nicht, und Ember legt auch keins an.

Ember wertet nicht aus, was du schreibst. Es gibt keine automatische Auswertung von Texten, keine Erkennung von Krisen und keine KI. In der App richtet sich die Übung nach dem Gefühl, das du angibst, nicht nach dem, was du schreibst.

Eine Reflexion kann Angaben zu deiner Gesundheit enthalten, zum Beispiel wie es dir gerade geht. Dafür gelten die Regeln für Tagesnotizen in Abschnitt 4. Der Ablauf selbst speichert nichts und braucht deshalb keine eigene Einwilligung.

### 3.13 Am Lagerfeuer (Fireside)

Mit „Am Lagerfeuer“ verbindest du dich mit Menschen, denen du vertraust, und ihr schickt euch ab und zu Wärme. Die Funktion ist standardmäßig aus. Du schaltest sie in den Einstellungen selbst ein und wählst dort deinen Namen. Vorher fragt Ember auf einer kurzen eigenen Seite nach deiner ausdrücklichen Einwilligung (siehe Rechtsgrundlage unten). Dafür speichert Ember:

| Daten | Wofür |
|---|---|
| Ob „Am Lagerfeuer“ an ist, Zeitpunkt und Version deiner Einwilligung dafür, dein Name dort (1 bis 32 Zeichen) und ob du Benachrichtigungen willst. Schaltest du es aus, bleibt dein Name gespeichert, damit du ihn beim nächsten Einschalten nicht neu eingeben musst. | Damit andere dich finden und Ember dich benachrichtigen kann. |
| Deine Bitte um Wärme für heute. Sie gilt, bis dein Tag endet (ohne andere Einstellung um Mitternacht in deiner Zeitzone). | Damit die Menschen am Lagerfeuer sehen, dass du heute um Wärme bittest. |
| Verbindungen zu anderen Menschen: Stummschaltung, ob du deinen Check-in-Status für diese Person freigibst, und Umbenennungen. Höchstens 20 Verbindungen. | Damit ihr euch gegenseitig am Lagerfeuer seht. |
| Einmal-Codes: Ember speichert nur einen Hash des Codes und zusätzlich eine verschlüsselte Fassung, damit du den Code noch einmal ansehen kannst. Ein Code gilt 30 Minuten und wird benutzt oder gelöscht. Ein neuer Code ersetzt den alten. | Damit eine Person sich mit deinem Code verbinden kann. |
| Fehlversuche beim Eingeben eines Codes: Zahl und Beginn des aktuellen Stundenfensters, in deinem Konto | Schutz gegen Raten. Nach 10 Fehlversuchen in einer Stunde nimmt Ember keine Eingaben mehr von dir an, bis die Stunde vorbei ist. |
| Wärme-Nachrichten: eine von fünf festen Nachrichten, Absender, Empfänger, Zeitpunkt, ob der Empfänger sie weggeklickt hat und ob noch eine Benachrichtigung aussteht | Damit ihr euch Wärme schicken könnt. Nach 30 Tagen löscht Ember sie. |

Die fünf Nachrichten sind fest: „Ich denk an dich“, „Ich bin stolz auf dich“, „Sei heute sanft zu dir“, „Du bist nicht allein“ und „Ich schick dir eine warme Decke“. Freitext gibt es dort nicht.

**Was die Menschen am Lagerfeuer sehen.** Eine verbundene Person sieht deinen Namen, ob du heute um Wärme gebeten hast (nur bis dein Tag endet) und ob du heute eingecheckt hast. Den Check-in-Status sieht sie nur, wenn du ihn für genau diese Person freigegeben hast, und nicht mehr, sobald du deine Einwilligung nach Abschnitt 4 widerrufen oder „Nein danke“ gewählt hast. Am Zeitpunkt, zu dem deine Bitte endet oder dein Check-in-Status auf den neuen Tag wechselt, kann sie erkennen, wann dein Tag endet. Sie sieht außerdem, wenn du deinen Namen änderst. Sie sieht nicht deine Habits, Stimmungen, Tagesnotizen, dein Tagebuch oder deine Momente.

**Benachrichtigungen.** Ember benachrichtigt die Menschen am Lagerfeuer über Wärme und Umbenennungen, per Discord-Direktnachricht oder per Web-Push. In der Discord-Nachricht steht dein Name. Im Web-Push steht er nur, wenn der Browser Namen zeigen darf (Abschnitt 3.5).

**Löschen.** Schaltest du „Am Lagerfeuer“ aus, endet deine Einwilligung dafür, und Ember entfernt alle deine Verbindungen, Codes und Wärme-Nachrichten in beide Richtungen. Entfernst du eine Person, löscht Ember die Verbindung und alle Wärme-Nachrichten zwischen euch. Mit deinem Konto löscht Ember alles davon.

**Export.** Im Export (Abschnitt 9) stehen deine Einstellungen für „Am Lagerfeuer“: an oder aus, Name und Benachrichtigungen. Verbindungen, Codes und Wärme-Nachrichten sind nicht im Export.

**Rechtsgrundlage.** Für Name, Verbindungen, Codes und Wärme-Nachrichten gilt Art. 6 Abs. 1 lit. b DSGVO. Deine Bitte um Wärme und die Freigabe deines Check-in-Status sagen etwas über deinen Zustand und können Gesundheitsdaten sein. Dafür holt Ember beim Einschalten von „Am Lagerfeuer“ deine ausdrückliche Einwilligung ein (Art. 9 Abs. 2 lit. a DSGVO) und speichert Zeitpunkt und Version. Du widerrufst sie jederzeit, indem du „Am Lagerfeuer“ ausschaltest oder die Freigabe für eine Person zurücknimmst. Diese Einwilligung ist getrennt von der Einwilligung nach Abschnitt 4.

### 3.14 Technischen Bericht senden (Android-App und Web-App)

Wenn sich die Android-App oder die Web-App seltsam verhält, kannst du uns einen technischen Bericht schicken. Du findest die Funktion in beiden Apps unter Einstellungen, „Feedback & Infos“, „Technischen Bericht senden“. Ember zeigt dir zuerst den ganzen Bericht. Er geht erst an den Server, wenn du auf „Senden“ tippst. Neben der Schaltfläche steht: „Wenn du auf Senden tippst, teilst du genau diesen Bericht mit dem Ember-Team.“ Das geht auch ohne Konto.

**Auf deinem Handy (Android-App).**

- Ember merkt sich App-Starts (feste Wörter, Zahlen, Versionen und Ja/Nein-Werte) und eigene Absturzaufzeichnungen (Namen der Ausnahmetypen und Stellen im Code, nie die Fehlermeldungen) höchstens 7 Tage. Dazu zählt auch jede Rückkehr in die App aus dem Hintergrund: wie lange es danach dauerte, bis der Bildschirm gezeichnet war, die App den Fokus bekam, du zum ersten Mal getippt oder die App wieder verlassen hast, ob die App sichtbar war und etwas angezeigt hat und ob Ember den Bildschirm neu starten musste. Auch das sind nur feste Wörter, Zahlen und Ja/Nein-Werte, nie Namen von Bildschirmen oder Seiten und nie Inhalte. Beides liegt in einem App-eigenen Speicher, den die Sicherung deines Telefons nicht mitnimmt. Ember löscht ältere Einträge bei jedem Schreiben, jedem Lesen und jedem Start der App.
- Wann die App zuletzt beendet wurde und warum (zum Beispiel Absturz, keine Reaktion oder wenig Arbeitsspeicher), liest Ember erst beim Öffnen des Berichts aus dem Verlauf, den Android selbst führt.
- Außerdem liegt dort eine zufällige Installationsnummer (16 zufällige Bytes). Sie geht bei jedem Senden mit, nur damit Ember die Zahl der Berichte begrenzen kann. Sie ist nicht Teil des Berichts. Sie bleibt, bis du die App deinstallierst oder ihre Daten löschst.
- Bevor du auf „Senden“ tippst, verlässt nichts davon dein Handy.

**In der Web-App.** Die Web-App führt keine Aufzeichnungen. Erst wenn du den Bericht öffnest, liest sie aus der Kennung deines Browsers (User-Agent) den Namen des Browsers mit Hauptversion und den Namen des Betriebssystems. Statt der Installationsnummer schickt sie eine zufällige Nummer mit, die für jedes Laden der Seite neu ist und die sie nur im Arbeitsspeicher hält; sie dient ebenfalls nur der Begrenzung und ist nicht Teil des Berichts.

**Was im Bericht steht.**

- aus der Android-App: die App-Version, die Android-Version mit API-Stufe sowie Hersteller und Modell deines Geräts,
- bis zu 50 Einträge zu App-Starts und zur Rückkehr in die App und bis zu 5 App-Beendigungen aus den letzten 7 Tagen, jeweils mit der Uhrzeit auf die Minute,
- zu jeder Beendigung: der Grund (zum Beispiel Absturz, keine Reaktion, Absturz im nativen Code, wenig Arbeitsspeicher), das Signal, bis zu 10 Namen von Ausnahmetypen und höchstens 40 Stellen im Code (Klasse.Methode:Zeile; native Bibliotheken nur mit Dateinamen),
- aus der Web-App nur: die Ember-Version, der Name deines Browsers mit Hauptversion (zum Beispiel „Firefox 133“) und der Name deines Betriebssystems ohne Version (zum Beispiel „Windows“), keine App-Starts und keine Beendigungen,
- bei beiden ein zufälliger Code (EMB- und 8 Zeichen) und die Serverzeit, die Ember beim Senden hinzufügt.

**Was nie dabei ist.**

- Konto, Nutzer-ID, E-Mail-Adresse, Discord-ID, Anmeldetoken und Cookies. Der Bericht geht auch dann anonym ab, wenn du angemeldet bist.
- Habits, Check-ins, Notizen, Routinen, Erinnerungen, Bildschirme oder Seiten, die du geöffnet hast.
- Fehlermeldungen, Android-Beschreibungen zum Beenden, andere Threads, Speicher- oder Registerinhalte.
- Fingerabdruck, Build-Kennung, Seriennummer, ANDROID_ID, Sprache, Zeitzone, Mobilfunkanbieter, Bildschirmangaben und Dateipfade.
- aus der Web-App: der vollständige User-Agent, die Version des Betriebssystems und das Gerätemodell.

**Auf dem Server.**

- Der Bericht wartet in einer eigenen Warteschlange in Embers Datenbank, bis Lookout den Eingang bestätigt. Kann er nicht zugestellt werden, löscht Ember ihn spätestens nach 30 Tagen. Der Inhalt steht nie in Protokollen.
- Deine IP-Adresse nutzt Ember nur im Arbeitsspeicher als Schlüssel für die Ratenbegrenzung (bei IPv6 nur das Netz, die ersten 64 Bit), höchstens einen Tag lang. Ember speichert sie nicht und schreibt sie nicht in Protokolle. Auf Embers eigenem Server protokolliert für diesen Weg kein Dienst die IP-Adresse.
- Die Installationsnummer (aus der Web-App die zufällige Nummer der Seite) gibt es auf dem Server nur im Arbeitsspeicher, als Prüfwert (HMAC) mit einem Schlüssel, der für jeden Programmlauf neu und zufällig ist, höchstens einen Tag lang. Ember speichert oder protokolliert sie nie.
- Die Verbindung läuft über Cloudflare (Abschnitt 6.2). Cloudflare sieht dabei deine IP-Adresse und den Inhalt des Berichts und protokolliert technische Verbindungsdaten nach eigenen Regeln.

**Wer den Bericht bekommt.** Der Bericht geht an Lookout, das eigene Ticket-System des Betreibers auf demselben Server (Abschnitt 3.10, 6.6). Außer Cloudflare auf dem Übertragungsweg bekommt kein Dritter den Bericht. Lookout bekommt keine Konto-ID, weil es keine gibt.

**Wie lange.** Lookout löscht den Bericht 30 Tage nach dem Eingang. Der Bericht liegt also im ungünstigsten Fall rund 60 Tage bei uns: bis zu 30 Tage in Embers Warteschlange und danach 30 Tage in Lookout. Sicherungen von Lookout werden nach höchstens 30 Tagen gelöscht, eine Kopie kann dort also noch bis zu 30 Tage länger liegen. Beide Datenbanksicherungen von Ember (die nächtliche und die vor jedem Deployment) lassen die Berichte aus.

**Früher löschen lassen.** In der App steht: „Ember behält den Bericht 30 Tage, nachdem er beim Team angekommen ist. Wenn er früher gelöscht werden soll, schick seinen Code in Embers Discord und sag Bescheid.“ Du kannst den Code auch per E-Mail an contact@nicowoellnitz.de schicken. Der Betreiber löscht den Bericht dann in Lookout und, falls er noch wartet, in der Warteschlange. Ohne den Code kann Ember deinen Bericht nicht finden, weil er mit nichts bei dir verknüpft ist.

**Nicht mit deinem Konto verknüpft.** Weil Berichte nie mit deinem Konto verknüpft sind, stehen sie nicht in deinem Export (Abschnitt 9) und werden nicht mit dem Konto gelöscht.

**Rechtsgrundlage.** Deine Einwilligung (Art. 6 Abs. 1 lit. a DSGVO), die du gibst, indem du nach der Vorschau auf „Senden“ tippst, und für das Auslesen der Geräte- und Browserangaben § 25 Abs. 1 TDDDG. Du kannst sie für die Zukunft widerrufen, indem du die Löschung des Berichts verlangst (siehe oben). Was bis dahin geschehen ist, bleibt rechtmäßig. Die Ratenbegrenzung stützt sich auf Art. 6 Abs. 1 lit. f DSGVO (Abschnitt 5).

## 4. Gesundheitsdaten (Art. 9 DSGVO)

Viele Habits haben mit Gesundheit zu tun, zum Beispiel „Medikamente nehmen“, „Schlafen“ oder „Sport“. Ember bietet einige davon sogar als Vorlage an. Aus Habit-Namen, Namen und Notizen der Pillendosen-Fächer, Check-ins, Tiefs, Tagesnotizen, Habit-Notizen, Stimmungen, Ausrutschern mit Gründen, „Heute geschafft“-Tagen und „Was mir hilft“ lässt sich deshalb unter Umständen etwas über deine Gesundheit ablesen. Solche Daten sind nach Art. 9 DSGVO besonders geschützt.

Wir behandeln deshalb **alle** Habit-Namen, Namen und Notizen der Pillendosen-Fächer, Check-ins, Tiefs, Tagesnotizen, Habit-Notizen, Stimmungen, Ausrutscher mit Gründen, „Heute geschafft“-Tage und die Liste „Was mir hilft“ so, als könnten sie Gesundheitsdaten sein. Ember speichert sie nur mit deiner **ausdrücklichen Einwilligung** (Art. 9 Abs. 2 lit. a DSGVO). Routinen-Namen und Push-Abos brauchen bisher keine Einwilligung. Auch das Umbenennen eines Habits braucht sie, weil es einen neuen Habit-Namen speichert. Neuer Text für die Pillendosen-Fächer braucht sie aus demselben Grund. Wer Fächer nur leert oder unverändert lässt, braucht keine. Für „Am Lagerfeuer“ fragt Ember eine eigene Einwilligung ab (Abschnitt 3.13).

### So fragt Ember nach deiner Einwilligung

- **Neue Nutzer:** Bevor du dein erstes Habit anlegst (auch aus einer Vorlage), einen Check-in machst, einen Ausrutscher, einen „Heute geschafft“-Tag, ein Tief, eine Tagesnotiz, eine Habit-Notiz oder eine eigene Stimmung speicherst, eine Erinnerung als erledigt markierst, einen Namen oder eine Notiz für ein Pillendosen-Fach speicherst, die Liste „Was mir hilft“ anlegst, Daten importierst oder Konten zusammenführst, fragt Ember dich, ob das für dich in Ordnung ist. Die Abfrage nennt, welche Daten das sind, welche Dienste sie erreichen (Cloudflare, Discord), dass der Betreiber technisch Zugriff auf den Server hat und wie du widerrufst. In der Web-App und der Android-App ist es eine eigene Seite: Du bestätigst mit einem Häkchen, dass du mindestens 16 Jahre alt bist, und antwortest mit „Ich stimme zu“ oder „Nein danke“. Im Discord-Bot antwortest du mit den Schaltflächen „Ich stimme zu, ich bin mindestens 16“ oder „Nein danke“. Die Texte dieser Abfrage gibt es auf Deutsch und Englisch, je nach der Sprache, die du in Ember gewählt hast. Erst nach deiner Zustimmung speichert Ember diese Daten.
- **Bestehende Nutzer ohne Einwilligung:** Hast du Ember schon genutzt und nie zugestimmt, gilt für dich ab dieser Fassung dasselbe wie nach „Nein danke“: Ember legt nichts Neues an und schickt keine Erinnerungen mehr, deine Daten kannst du nur noch exportieren, und die 30 Tage beginnen mit dem Erscheinen dieser Fassung. Vor der Löschung erinnert dich Ember daran.
- **Bestehende Nutzer mit Einwilligung zu einer früheren Fassung:** Ember fragt dich noch einmal, in der Web-App einmal pro Sitzung und im Discord-Bot höchstens einmal am Tag. Bis du antwortest, bleiben deine vorhandenen Daten gespeichert und die Erinnerungen laufen weiter, weil deine frühere Einwilligung sie abdeckt. Neue Habits, Check-ins, Tiefs, Ausrutscher, Tagesnotizen, Habit-Notizen, Stimmungen, neuer Text für Pillendosen-Fächer und „Was mir hilft“ gehen erst nach deiner Zustimmung zu dieser Fassung.
- **Wenn du „Nein danke“ wählst:** Ember legt nichts Neues an und schickt keine Erinnerungen mehr. Vorhandene Daten bleiben nur noch für Export und Löschung erreichbar. Wenn du innerhalb von 30 Tagen nicht zustimmst, löscht Ember die Daten nach Abschnitt 4. Vorher erinnert dich Ember daran, 3 Tage vor der Löschung per Discord-Direktnachricht und Web-Push, soweit du diese Ziele nutzt. Der Discord-Bot bietet dir die Löschung sofort an. Stimmst du innerhalb der 30 Tage doch zu, löscht Ember nichts. Dein Konto und deine Einstellungen bleiben. Der Discord-Bot fragt dich 30 Tage lang nicht von sich aus.
- **Wenn sich diese Erklärung ändert:** Nicht jede neue Fassung braucht eine neue Einwilligung. Ändert sich die Erklärung, aber nicht das, wozu du eingewilligt hast, zeigt dir Ember in der Web-App und in der Android-App einmal den Hinweis „Wir haben die Datenschutzerklärung aktualisiert.“ mit einem Link zur neuen Fassung. Deine Einwilligung gilt dann weiter. Im Discord-Bot erscheint dieser Hinweis nicht. Nur wenn sich ändert, wozu du einwilligst, fragt Ember dich noch einmal, so wie oben für bestehende Nutzer mit Einwilligung zu einer früheren Fassung beschrieben.

Wenn du zustimmst, speichert Ember den Zeitpunkt und die Version dieser Erklärung (Abschnitt 3.1).

### Tagesnotizen, Habit-Notizen, Stimmungen und Tiefs sind nicht sichtbar für andere Nutzer

Tagesnotizen, Habit-Notizen und Stimmungen erscheinen nie im Discord-Bot, in Benachrichtigungen, in der Wochenübersicht oder im Export des Discord-Bots (`/export`). Ein Tief erscheint auf einer Streak-Karte, die du mit `/habit share` postest, nur als normale Lücke.

### Widerruf

Du kannst deine Einwilligung jederzeit so einfach widerrufen, wie du sie gegeben hast (Art. 7 Abs. 3 DSGVO): in der Web-App und der Android-App in den Einstellungen unter „Datenschutz“ mit „Einwilligung widerrufen“, im Discord-Bot mit `/privacy withdraw`. Danach speichert Ember keine neuen Daten nach Abschnitt 4 mehr, und die Erinnerungen hören sofort auf, auch die, die die App auf deinem Handy plant, sobald sie den Server erreicht. Du kannst deine vorhandenen Daten exportieren. Löschst du sie nicht selbst, löscht Ember sie nach 30 Tagen. 3 Tage vorher erinnert dich Ember daran, per Discord-Direktnachricht und Web-Push, soweit du diese Ziele nutzt. Stimmst du vorher wieder zu, löscht Ember nichts. Dein Konto und deine Einstellungen bleiben. Auch das Löschen des Kontos widerruft die Einwilligung (in den Einstellungen unter „Dein Konto löschen“ oder im Discord-Bot mit `/privacy delete`). Was bis zum Widerruf passiert ist, bleibt rechtmäßig. Nach der Löschung bleiben noch Kopien auf anderen Geräten, in Backups, in technischen Protokollen mit Nutzer-IDs bis zu deren Rotation und bei Dienstleistern (Abschnitt 9).

## 5. Zwecke und Rechtsgrundlagen

| Zweck | Rechtsgrundlage |
|---|---|
| Konto, Anmeldung, Sitzungen, Sperre nach Fehlversuchen, Bestätigung der E-Mail-Adresse, Zurücksetzen des Passworts, Anmeldung in zwei Schritten, Verknüpfung mit Discord, Einstellungen für Bild-Vorschläge, Einheiten und die Wochenübersicht auf Discord | Art. 6 Abs. 1 lit. b DSGVO (Nutzungsvertrag, siehe Nutzungsbedingungen). Für die Sicherheit des Kontos zusätzlich Art. 6 Abs. 1 lit. f DSGVO. |
| Habits (mit Bild, Menge, Einheit und Pillendosen-Fächern), Check-ins, Tiefs, Ausrutscher, „Heute geschafft“-Tage, Gnadentage, Streaks, deine eigenen Statistiken, Erinnerungen, Wochenübersicht, Export und Löschung | Art. 6 Abs. 1 lit. b DSGVO. Für Habit-Namen, Namen und Notizen der Pillendosen-Fächer, Check-ins, Tiefs, Ausrutscher und „Heute geschafft“-Tage zusätzlich Art. 9 Abs. 2 lit. a DSGVO (Einwilligung). |
| Tagesnotizen, Habit-Notizen, Stimmungen und „Was mir hilft“ | Art. 6 Abs. 1 lit. b DSGVO und Art. 9 Abs. 2 lit. a DSGVO (Einwilligung). |
| „Privater Modus“: der verschlüsselte Schlüssel mit Salt und Parameter (Abschnitt 3.4) | Art. 6 Abs. 1 lit. b DSGVO. Die verschlüsselten Einträge selbst folgen den Zeilen oben. |
| Momente: Ablauf auf dem Gerät | Keine Verarbeitung durch Ember. Eine gespeicherte Reflexion landet als Teil der Tagesnotiz und folgt den Regeln für Tagesnotizen (Abschnitt 3.12). |
| Momente in Discord mit `/moment` | Art. 6 Abs. 1 lit. b DSGVO. Ember antwortet nur und speichert nichts (Abschnitt 3.12). |
| Routinen, Push-Abos | Art. 6 Abs. 1 lit. b DSGVO. Keine Einwilligung bisher. |
| Erinnerungen über Discord, Web-Push und lokal in der App, Erinnerungsziele, Knopf „Erledigt“ auf Erinnerungen | Art. 6 Abs. 1 lit. b DSGVO. Jedes Ziel schaltest du selbst ein oder aus. |
| „Am Lagerfeuer“: Einstellungen, Name, Verbindungen, Codes und Wärme-Nachrichten | Art. 6 Abs. 1 lit. b DSGVO (Abschnitt 3.13). |
| „Am Lagerfeuer“: Bitte um Wärme und Freigabe des Check-in-Status | Art. 9 Abs. 2 lit. a DSGVO (eigene Einwilligung beim Einschalten, Abschnitt 3.13). |
| Löschung nach Widerruf oder „Nein danke“ und die Erinnerung davor (Abschnitt 4) | Art. 6 Abs. 1 lit. c DSGVO in Verbindung mit Art. 17 Abs. 1 lit. b DSGVO. Für die Erinnerung davor Art. 6 Abs. 1 lit. f DSGVO. Unser berechtigtes Interesse ist, dass du nicht ohne Vorwarnung Daten verlierst. |
| E-Mails zur Bestätigung und zum Zurücksetzen des Passworts | Art. 6 Abs. 1 lit. b DSGVO. Weil die Adresse auch einer anderen Person gehören kann, zusätzlich Art. 6 Abs. 1 lit. f DSGVO. Unser berechtigtes Interesse ist, dass nur der Inhaber einer Adresse ein Konto damit anlegen kann. Die E-Mail zur Bestätigung enthält einen kurzen Hinweis, wer verantwortlich ist, und einen Link zu dieser Datenschutzerklärung. |
| Hinweis-E-Mail an eine Adresse, die schon ein Konto hat (Abschnitt 6.3) | Art. 6 Abs. 1 lit. f DSGVO. Unser berechtigtes Interesse ist der Schutz der Konten. Auch diese E-Mail enthält einen kurzen Hinweis, wer verantwortlich ist, und einen Link zu dieser Datenschutzerklärung. |
| Feedback, die tägliche Feedback-E-Mail an den Betreiber (nur Zahl und Zeitpunkte) und das Feedback-Board mit Notizen (Abschnitt 3.10, 6.6) | Art. 6 Abs. 1 lit. f DSGVO. Unser berechtigtes Interesse ist, Ember zu verbessern. Bei Gesundheitsangaben im Feedback zusätzlich Art. 9 Abs. 2 lit. a DSGVO (Hinweis am Formular, Abschnitt 3.10). |
| Technischer Bericht aus der Android-App oder der Web-App (Abschnitt 3.14) | Art. 6 Abs. 1 lit. a DSGVO (Einwilligung durch Tippen auf „Senden“ nach der Vorschau) und § 25 Abs. 1 TDDDG für das Auslesen der Geräte- und Browserangaben. Ratenbegrenzung mit IP-Adresse und Installationsnummer (Web-App: zufällige Nummer der Seite) im Arbeitsspeicher: Art. 6 Abs. 1 lit. f DSGVO (siehe die Zeile zu Protokollen und Ratenbegrenzung). |
| Zeitpunkt der Kontoerstellung, Plattform und App-Version der Sitzung, die App-Version bei Anfragen und die Nutzungszahlen des Betreibers daraus und aus Anmelde- und Nutzungszeiten (Abschnitt 3.1, 6.6) | Art. 6 Abs. 1 lit. f DSGVO. Unser berechtigtes Interesse ist, Ember zu betreiben und weiterzuentwickeln, Versionen zu verwalten und bei Problemen zu helfen. Die Version bei Anfragen prüft Ember außerdem, um zu alte Android-Apps und Web-Versionen abzuweisen (Abschnitt 3.6). Keine Gesundheitsdaten, keine Einwilligung nötig. Du kannst widersprechen (Abschnitt 9). |
| Hinweise (Service-Mitteilungen) und Update-Prüfung über den Server und den Cloudflare-Worker (Abschnitt 6.2) | Art. 6 Abs. 1 lit. f DSGVO. Unser berechtigtes Interesse ist, dir wichtige Hinweise zu zeigen. Auf dem Gerät speichert die App nur, welche Hinweise du geschlossen hast. |
| Widget-Schlüssel (Abschnitt 3.8): Check-ins aus dem Widget, das Laden von heute und morgen und der Wochenrückblick (Abschnitt 3.5) | Art. 6 Abs. 1 lit. b DSGVO für die Funktion. Zahlen und Namen, die aus deinen Gesundheitsangaben entstehen, zusätzlich Art. 9 Abs. 2 lit. a DSGVO. Art. 6 Abs. 1 lit. f DSGVO für die Sicherheit. |
| Einwilligungsnachweis (auch Widerruf und Einwilligung für „Am Lagerfeuer“) | Art. 6 Abs. 1 lit. c DSGVO in Verbindung mit Art. 7 Abs. 1 DSGVO |
| Technische Protokolle, Ratenbegrenzung, Fehlersuche, Sicherheit, Backups | Art. 6 Abs. 1 lit. f DSGVO. Unser berechtigtes Interesse ist ein sicherer, stabiler Betrieb und dass deine Daten nach einem technischen Ausfall nicht verloren gehen. |
| Cookies und Speicher im Browser und in der App (Abschnitt 3.8) | § 25 Abs. 2 Nr. 2 TDDDG. Die Verarbeitung der Daten selbst richtet sich nach den Zeilen oben. |

Es gibt keine automatisierte Entscheidungsfindung und kein Profiling im Sinne von Art. 22 DSGVO. Streaks und deine eigenen Statistiken sind einfache Berechnungen, die nur dir angezeigt werden und keine rechtliche oder ähnlich erhebliche Wirkung haben. Die Nutzungszahlen des Betreibers (Abschnitt 6.6) sind Summen und werden nicht auf einzelne Personen angewendet.

## 6. Wer bekommt deine Daten?

### 6.1 Discord

Ember läuft über Discord. Was du im Bot tust und was Ember dir schickt (Antworten, Erinnerungen, Wochenübersichten, Exporte), läuft über die Server von Discord. Discord verarbeitet diese Daten als eigener Verantwortlicher nach seinen eigenen Regeln. Mit Discord hast du einen eigenen Vertrag. Discord ist kein Auftragsverarbeiter von Ember.

- Anbieter: Discord Inc., USA.
- Datenschutzerklärung von Discord: https://discord.com/privacy
- Drittlandübermittlung: Discord verarbeitet Daten auch in den USA. Weil Discord eigener Verantwortlicher ist, stützt Discord die Übermittlung auf seine eigene Grundlage. Discord nimmt am EU-US Data Privacy Framework teil und nutzt nach eigenen Angaben außerdem Standardvertragsklauseln.
- Erinnerungen: Nutzt du Discord als Erinnerungsziel, bekommt Discord die Erinnerungen mit den Namen deiner Habits.

Die Verbindung zwischen dir und Discord ist verschlüsselt (TLS).

**Bitte beachte:** Direktnachrichten von Ember, Streak-Karten aus `/habit share` und Nachrichten in einem Kanal liegen bei Discord. Ember kann sie nach dem Senden nicht zurückholen, auch nicht mit `/privacy delete`. Moderatoren eines Servers können Streak-Karten in ihrem Server löschen.

### 6.2 Hosting und öffentlicher Zugang

Ember läuft auf einem Server in Deutschland, den der Betreiber selbst bei sich zu Hause betreibt. Es gibt keinen Dienstleister, der den Server betreibt oder Zugriff auf die Datenbank hat.

Die Web-App und die API sind öffentlich über einen Cloudflare Tunnel erreichbar. Dabei gilt:

- **Cloudflare, Inc.**, USA, ist Auftragsverarbeiter nach Art. 28 DSGVO. Cloudflare nimmt die Verbindungen aus dem Internet entgegen und leitet sie über den Tunnel an unseren Server weiter.
- Cloudflare beendet die TLS-Verschlüsselung. Dadurch kann Cloudflare die Inhalte der Anfragen sehen, die über den Tunnel laufen, also auch deine Eingaben in der Web-App. Einträge, die dein Gerät im „Privaten Modus“ verschlüsselt, sieht Cloudflare nur verschlüsselt. Den Code der Web-App liefert Cloudflare allerdings mit aus (Abschnitt 3.4). Cloudflare sieht außerdem deine IP-Adresse und technische Verbindungsdaten.
- Cloudflare verarbeitet Daten auch in den USA. Cloudflare nimmt am EU-US Data Privacy Framework teil, darauf stützt sich die Übermittlung. Soweit es nicht greift, gelten Standardvertragsklauseln. Mit Cloudflare besteht ein Auftragsverarbeitungsvertrag (DPA).
- Vor der Web-App läuft außerdem ein kleines Programm bei Cloudflare (Worker). Es leitet Anfragen unverändert an unseren Server weiter. Ist der Server nicht erreichbar, liefert es eine gespeicherte Kopie der Web-App und eine Wartungsmeldung für die Schnittstelle. Ember speichert dort nichts. Ember hat keine eigene Protokollierung eingerichtet. Cloudflare protokolliert technische Verbindungsdaten nach eigenen Regeln.
- Die Hinweisdatei, die Apps abrufen, enthält keine personenbezogenen Daten. Ihr Abruf geht über Cloudflare und zeigt dem Server und Cloudflare deine IP-Adresse und deine Browser- oder App-Kennung.
- Die Datenbank, der Discord-Bot und Ember selbst bleiben auf dem eigenen Server.
- Der Zugang des Betreibers zu seinem Dashboard läuft über Tailscale, ein verschlüsseltes privates Netz. Tailscale vermittelt nur diesen verschlüsselten Verbindungsweg und sieht technische Verbindungsdaten der Geräte des Betreibers, keine Inhalte.

### 6.3 E-Mail-Versand

Ember verschickt E-Mails über den Dienst **Resend**. Vertragspartner ist **Plus Five Five, Inc.** (Resend), 2261 Market Street #5039, San Francisco, CA 94114, USA. Resend verarbeitet die E-Mails als Auftragsverarbeiter nach Art. 28 DSGVO. Mit der Anmeldung bei Resend gilt dessen Auftragsverarbeitungsvertrag (DPA) auch für uns.

Ember verschickt diese E-Mails:

- Bestätigung der E-Mail-Adresse mit einem Code und einem Link,
- Zurücksetzen des Passworts mit einem Code oder einem Link,
- Hinweis an eine Adresse, die schon ein Konto hat, wenn jemand sich mit ihr registrieren will. Die Mail enthält Links zum Anmelden und zum Zurücksetzen des Passworts. Sie geht an die Adresse auch dann, wenn die Anmeldung nicht von ihrem Inhaber stammt. Ember begrenzt diese Mails pro Adresse und pro IP-Adresse,
- die tägliche Feedback-E-Mail an den Betreiber (Abschnitt 3.10) und die Fehlermeldung zum Feedback-Versand. Beide enthalten keine Inhalte aus dem Feedback, nur Zahlen und Zeitpunkte.

Für den Versand gilt:

- Übermittelt werden die Empfängeradresse, der Betreff und der vollständige Text. Der Text enthält auch Codes und Links.
- Die E-Mails an den Betreiber landen in seinem Postfach unter nicowoellnitz.de. Das Postfach betreibt Proton Mail (Proton AG, Schweiz; für die Schweiz gilt ein Angemessenheitsbeschluss der EU-Kommission).
- Resend löscht E-Mail- und Protokolldaten 30 Tage nach dem Versand. Eine einzelne E-Mail vorher löschen lässt sich nur über den Support von Resend.
- Alle gespeicherten Daten liegen in den USA, auch wenn Ember die E-Mails über die EU-Region von Resend (Irland) verschickt. Die EU-Region bestimmt nur, über welche Infrastruktur die Mails laufen und von wo sie abgehen.
- Die Unterauftragnehmer von Resend sitzen in den USA. Für den Versand nutzt Resend Amazon Web Services.
- Die Übermittlung in die USA stützt sich auf die EU-Standardvertragsklauseln (Beschluss 2021/914) im Auftragsverarbeitungsvertrag von Resend. Resend nimmt außerdem am EU-US Data Privacy Framework teil.
- Öffnungs- und Klickverfolgung sind bei Resend für alle E-Mails von Ember ausgeschaltet.
- Der Betreiber sieht jede versendete E-Mail in seinem Resend-Konto, mit Absender, Empfänger, Betreff und vollständigem Inhalt, also auch Codes und Links. Das gilt für die 30 Tage, in denen Resend die Mails speichert.

### 6.4 Push-Dienste der Browser

Wenn du Web-Push einschaltest, schickt Ember die Nachricht über den Push-Dienst deines Browsers. Je nach Browser ist das Google (Chrome und andere Chromium-Browser, auch auf Android), Mozilla (Firefox), Apple (Safari, auch für installierte Web-Apps auf dem iPhone) oder Microsoft (Edge unter Windows). Der Push-Dienst sieht die Adresse deines Browser-Abos und den Zeitpunkt der Nachricht. Den Inhalt kann er nicht lesen, weil Ember ihn verschlüsselt. Die Push-Dienste verarbeiten diese Daten als eigene Verantwortliche nach ihren eigenen Datenschutzregeln. Die Anbieter können diese Daten auch in den USA verarbeiten. Für die Übermittlung sorgen sie selbst. Google und Microsoft nehmen am EU-US Data Privacy Framework teil. Apple und Mozilla nutzen nach eigenen Angaben eigene Garantien für die Übermittlung, etwa Standardvertragsklauseln.

### 6.5 Sonst niemand

Außer an die oben genannten Dienste (Discord, Cloudflare, Resend und die Push-Dienste der Browser) und an den Speicher für die verschlüsselten Backups (Abschnitt 7) geben wir deine Daten an niemanden weiter. Bei „Am Lagerfeuer“ gibst du Angaben an die Menschen weiter, die du verbindest (Abschnitt 3.13). Wir verkaufen deine Daten nicht und nutzen sie nicht für Werbung. Ember setzt keine Analyse-, Tracking- oder KI-Dienste von Drittanbietern ein. Die Nutzungszahlen in Abschnitt 6.6 sind eigene Auswertungen des Betreibers. Schriften und Skripte lädt Ember nicht von fremden Servern. Eine Weitergabe an Behörden erfolgt nur, wenn ein Gesetz es verlangt. Die Fußzeile und „Über Ember“ verlinken auf Ko-fi. Ember lädt von dort nichts. Erst wenn du den Link öffnest, verarbeitet Ko-fi Daten nach seinen eigenen Regeln.

### 6.6 Was der Betreiber sieht

Der Betreiber hat Zugriff auf den Server und die Datenbank (Abschnitt 8). Für seine Arbeit nutzt er ein privates Dashboard. Es ist nur über sein privates Netz (Tailscale) erreichbar, und nur der Betreiber hat Zugang. Es zeigt:

- **Feedback:** Titel, Text, Bilder, Weg, Version, Zeitpunkt, ob du angemeldet warst oder anonym gesendet hast, und den Status. Der Betreiber kann private Notizen schreiben und den Status setzen. Notizen und die Position des Feedbacks auf dem Board löscht Ember zusammen mit dem Feedback (Abschnitt 3.10). Dasselbe Feedback liegt außerdem in Lookout, dem Ticket-System des Betreibers in diesem Dashboard. Dort sieht er statt deines Kontos nur, ob das Feedback anonym kam (Abschnitt 3.10).
- **Nutzungszahlen:** Wie viele Menschen an einem Tag, in einer Woche oder in einem Monat aktiv waren, wie viele wiederkommen und an wie vielen Tagen Menschen aktiv sind. Dafür liest das Dashboard nur, wann ein Konto angelegt wurde und wann eine Anmeldesitzung angelegt und zuletzt genutzt wurde, mit der Konto-Kennung, sowie Plattform und App-Version der Sitzungen. Daraus zeigt es nur Summen: wie viele Nutzer es gibt, wie viele pro Woche neu dazukommen, wie viele aktiv sind und wiederkommen, und wie sich die Nutzung auf Plattformen und Versionen verteilt. Check-ins, Tiefs, Tagesnotizen, Stimmungen, Ausrutscher, „Was mir hilft“ und „Am Lagerfeuer“ nutzt es dafür nicht, auch nicht zum Zählen. Angezeigt werden nur Summen, keine einzelnen Personen.
- **Resend-Konto:** die versendeten E-Mails mit Inhalt, 30 Tage lang (Abschnitt 6.3).
- **Technische Berichte:** Bericht-Code, Zeitpunkt, die Geräte- oder Browserangaben, App-Starts, Rückkehr in die App und App-Beendigungen aus Abschnitt 3.14, im Ticket-System Lookout. Der Betreiber sieht kein Konto, weil der Bericht mit keinem verknüpft ist.

Was der „Private Modus“ verschlüsselt, sieht der Betreiber auch in der Datenbank nur verschlüsselt, dazu die Angaben aus Abschnitt 3.4.

Die Nutzungszahlen stützen sich auf Art. 6 Abs. 1 lit. f DSGVO. Eine Einwilligung brauchen sie nicht. Du kannst dem widersprechen (Art. 21 DSGVO, Abschnitt 9).

## 7. Wie lange speichert Ember deine Daten?

- **Dein Konto und deine Daten** bleiben gespeichert, bis du sie löschst. Einzelne Habits, Routinen, Check-ins, Tiefs, Ausrutscher, Tagesnotizen, Habit-Notizen und Stimmungen kannst du in der App oder im Bot entfernen. Die Kontolöschung entfernt alles auf dem Server sofort, Kopien bleiben nach Abschnitt 9.
- **Habit-Notizen:** bis du sie löschst, längstens bis zum Löschen des Habits oder des Kontos. Nach einem Widerruf oder „Nein danke“ löscht Ember sie mit den anderen Daten nach Abschnitt 4 nach 30 Tagen.
- **Nach Widerruf oder „Nein danke“:** Die Daten nach Abschnitt 4 bleiben höchstens 30 Tage, nur für Export und Löschung. Dann löscht Ember sie, frühestens 3 Tage nach der Erinnerung. Kommt die Erinnerung über keines deiner Ziele an, versucht Ember es jeden Tag erneut, höchstens bis 7 Tage nach dem Löschtermin. Die Löschung verschiebt sich dadurch um höchstens 10 Tage. Konto, Einstellungen und Routinen bleiben. Der Zeitpunkt des Widerrufs bleibt als Nachweis beim Konto (Abschnitt 3.1).
- **Konten, deren E-Mail-Adresse nie bestätigt wurde,** werden nach 7 Tagen automatisch gelöscht, wenn sie noch keine Daten und keine Discord-Anmeldung haben.
- **Zeitpunkt der Kontoerstellung:** solange das Konto besteht.
- **Anmeldesitzungen:** Eine Sitzung läuft 14 Tage nach der letzten Nutzung ab. Plattform und App-Version bleiben bei der Sitzung und werden mit ihr gelöscht. Abgelaufene Sitzungen löscht Ember einmal am Tag. Pro Konto bleiben höchstens 50 Sitzungen, bei einer neuen Anmeldung endet dann die älteste. Der Schlüssel für Check-ins aus dem Widget gilt nur für eine Sitzung und endet mit ihr.
- **Erinnerungen in Discord:** Der Eintrag bleibt, bis die Nachricht geschlossen oder ersetzt wird. Danach wird er gelöscht.
- **Knopf „Erledigt“ auf Web-Push-Erinnerungen:** Der Eintrag bleibt, bis die Erinnerung abläuft. Danach löscht Ember ihn einmal am Tag.
- **Web-Push-Abos:** bis du sie abmeldest, Benachrichtigungen ausschaltest, der Push-Dienst das Abo als ungültig meldet oder dein Konto gelöscht wird. Beim Abmelden entfernt die Web-App das Abo. Endet die Anmeldesitzung, in der du es gespeichert hast, löscht Ember das Abo ebenfalls.
- **Telefone als Erinnerungsziel:** bis die Anmeldesitzung endet, in der sich die App angemeldet hat (Abmelden oder Ablauf), oder dein Konto gelöscht wird. Pro Konto bleiben höchstens 10 Telefone; meldet sich ein elftes an, entfällt das, das sich am längsten nicht angemeldet hat.
- **Web-Push-Erinnerungen, die zugestellt wurden:** bis das Habit oder die Routine erledigt ist, spätestens am nächsten Tag um 10 Uhr, oder um die Uhrzeit, zu der dein Tag endet, falls das später ist.
- **Am Lagerfeuer:** Codes gelten 30 Minuten und werden danach gelöscht, ein benutzter Code sofort. Wärme-Nachrichten löscht Ember nach 30 Tagen. Verbindungen bestehen, bis du sie entfernst, „Am Lagerfeuer“ ausschaltest oder dein Konto löschst. Fehlversuche zählt Ember für eine Stunde.
- **„Was mir hilft“:** bis du die Liste änderst oder leerst oder dein Konto löschst. Verwirfst du die verschlüsselten Einträge des „Privaten Modus“ (Abschnitt 3.4), löscht Ember auch eine verschlüsselte Liste. Nach einem Widerruf oder „Nein danke“ gilt Abschnitt 4.
- **Verschlüsselter Schlüssel des „Privaten Modus“ mit Salt und Parameter:** bis du den „Privaten Modus“ ausschaltest, seine Einträge verwirfst oder dein Konto löschst.
- **Bild, Menge, Einheit, Antwort auf das Bild-Angebot und Pillendosen-Fächer:** mit dem Habit, zu dem sie gehören. Pillendosen-Fächer verschwinden, sobald du sie leerst oder das Bild wechselst. Verwirfst du die verschlüsselten Einträge des „Privaten Modus“, löscht Ember die verschlüsselten Namen und Notizen der Fächer, ihre Uhrzeiten bleiben. Die Antwort auf das Bild-Angebot bleibt, bis das Habit gelöscht wird.
- **Ausrutscher und „Heute geschafft“-Tage:** mit dem Habit, zu dem sie gehören. Ausrutscher kannst du in der Historie auch einzeln entfernen.
- **Feedback:** 12 Monate nach dem Eingang, mit deinem Konto auch früher (anonym gesendetes Feedback nicht, es hat keinen Bezug zum Konto). **Bilder im Feedback:** 30 Tage nachdem das gemeldete Problem erledigt ist, spätestens 12 Monate nach dem Eingang. Notizen des Betreibers und die Position auf dem Feedback-Board löscht Ember zusammen mit dem Feedback.
- **Feedback in Lookout (Abschnitt 3.10):** 12 Monate nach dem Eingang, Bilder 30 Tage nachdem das gemeldete Problem erledigt oder abgelehnt ist, spätestens mit dem Feedback. Löschst du dein Konto, schickt Ember die Löschung an Lookout, nach allem Feedback, das vorher dorthin unterwegs war. Ist Lookout gerade nicht erreichbar, holt Ember die Löschung nach, sobald es wieder erreichbar ist. Anonym gesendetes Feedback hat keinen Bezug zum Konto und bleibt bis zum Ablauf der 12 Monate. Sicherungen von Lookout werden nach höchstens 30 Tagen gelöscht.
- **Technische Berichte (Abschnitt 3.14):** Auf dem Handy 7 Tage. In Embers Warteschlange bis Lookout den Eingang bestätigt, höchstens 30 Tage. In Lookout 30 Tage nach dem Eingang, in Sicherungen von Lookout bis zu 30 Tage länger. Die IP-Adresse und die Installationsnummer (Web-App: die zufällige Nummer der Seite) stehen höchstens einen Tag im Arbeitsspeicher.
- **Kopien der Feedback-E-Mails:** im Postfach des Betreibers und bei Resend. Neue Feedback-E-Mails enthalten keine Inhalte mehr (Abschnitt 3.10). Ältere enthielten Titel und Text. Der Betreiber löscht sie nach 12 Monaten automatisch. Weil die E-Mails keine Konto-ID enthalten, werden sie bei einer Kontolöschung nicht einzeln gelöscht. Resend löscht sie nach 30 Tagen.
- **Resend-Protokolle und E-Mails:** 30 Tage nach dem Versand (Abschnitt 6.3).
- **Technische Protokolle:** siehe Abschnitt 3.7.
- **Backups:** Die Datenbank sichert Ember jede Nacht auf einer eigenen Festplatte desselben Servers. Wir behalten die Sicherungen der letzten 7 Tage und eine Sicherung pro Woche für die letzten 4 Wochen, ältere werden gelöscht. Vor jedem Deployment der Software gibt es zusätzlich einen Dump der Datenbank. Diese Dumps liegen auf derselben eigenen Festplatte wie die nächtlichen Sicherungen und werden nach 35 Tagen gelöscht. Eine Kopie der nächtlichen Sicherungen und der Dumps liegt Ende-zu-Ende verschlüsselt bei Proton Drive (Proton AG, Schweiz; für die Schweiz gilt ein Angemessenheitsbeschluss der EU-Kommission). Der Server verschlüsselt die Kopie vor dem Hochladen mit den Schlüsseln des Proton-Kontos des Betreibers. Deshalb kann Proton sie nicht lesen. Löscht der Server eine Sicherung oder einen Dump, löscht der nächste nächtliche Abgleich auch die Kopie bei Proton Drive. Dort kommt sie zuerst in den Papierkorb, den der Server einmal pro Woche leert. Bis zur Löschung können gelöschte Daten also bis zu etwa 6 Wochen in einem Backup stehen. Backups nutzen wir nur, um den Betrieb nach einem technischen Ausfall wiederherzustellen. Müssen wir ein Backup einspielen, löschen wir danach erneut alle Konten, die seit dem Backup gelöscht wurden, und die Daten nach Abschnitt 4, die Ember seitdem nach einem Widerruf oder „Nein danke“ gelöscht hat. Auch Widerrufe und „Nein danke“ seit dem Backup wiederholen wir. Dafür führt Ember eine Liste dieser Löschungen und Widerrufe. Sie enthält nur die Konto-ID, die Art des Eintrags und den Zeitpunkt. Jeder Eintrag wird nach 40 Tagen gelöscht. Die Berichte aus Abschnitt 3.14 nehmen beide Sicherungen nicht mit.
- **Daten bei Discord:** nach den Regeln von Discord.
- **Ohne Konto:** auf dem Gerät, bis du sie löschst oder Browser beziehungsweise Betriebssystem sie entfernen.

## 8. Wie schützen wir deine Daten?

- **Datensparsamkeit:** Ember speichert nur die oben genannten Daten. Check-ins haben nur ein Datum, keine Uhrzeit.
- **Kein Mitlesen von Chats:** Der Bot liest keine Nachrichten mit.
- **Verschlüsselte Verbindung:** Web-App und API sind nur über HTTPS erreichbar.
- **Passwörter:** Ember speichert nur einen Hash. Nach fünf Fehlversuchen ist die Anmeldung 15 Minuten gesperrt. Zusätzlich begrenzt Ember die Anzahl der Anfragen. Die Zähler dafür stehen nur im Arbeitsspeicher.
- **Sitzungen:** Abmelden beendet nur die Sitzung auf diesem Gerät. „Überall abmelden“ in den Einstellungen beendet alle Sitzungen. Das Zurücksetzen des Passworts beendet alle Sitzungen. Das Ein- oder Ausschalten der Anmeldung in zwei Schritten, das Verknüpfen oder Trennen von Discord und das Zusammenführen von Konten beenden die anderen Sitzungen.
- **Schlüssel und Codes:** Der Server speichert Widget-Schlüssel und die Codes für den Knopf „Erledigt“ nur als Hash. Codes für „Am Lagerfeuer“ speichert er als Hash und zusätzlich verschlüsselt, damit du sie wieder anzeigen kannst.
- **Anmeldung in zwei Schritten:** optional mit einer Authenticator-App und Wiederherstellungscodes.
- **Privater Modus:** Ende-zu-Ende verschlüsselt (Abschnitt 3.4).
- **Privat als Standard:** Antworten auf deine Befehle sieht in der Regel nur du. Öffentlich wird nur, was du selbst postest (`/habit share`).
- **Zugriff:** Nur der Betreiber hat Zugriff auf den Server und die Datenbank. Das Dashboard zeigt nur die Angaben aus Abschnitt 6.6. Resend zeigt dem Betreiber die versendeten E-Mails (Abschnitt 6.3).
- **Löschen auf Knopfdruck:** Die Kontolöschung entfernt deine Daten aus der Datenbank auf dem Server sofort. Kopien in Backups (Abschnitt 7), auf anderen Geräten (Abschnitt 9), in technischen Protokollen mit Nutzer-IDs bis zu deren Rotation (Abschnitt 3.7), in Lookout bis die Löschung dort ankommt (Abschnitt 7), in älteren E-Mails an den Betreiber und bei Resend bleiben noch bis zu deren Löschung.

## 9. Deine Rechte

Du hast nach der DSGVO diese Rechte:

- **Auskunft** (Art. 15): welche Daten wir über dich haben.
- **Berichtigung** (Art. 16): falsche Daten korrigieren lassen.
- **Löschung** (Art. 17): deine Daten löschen lassen.
- **Einschränkung der Verarbeitung** (Art. 18).
- **Datenübertragbarkeit** (Art. 20): deine Daten in einem gängigen, maschinenlesbaren Format.
- **Widerspruch** (Art. 21) gegen Verarbeitungen auf Grundlage berechtigter Interessen (Abschnitt 5, Zeilen mit lit. f).
- **Widerruf von Einwilligungen** (Art. 7 Abs. 3), jederzeit mit Wirkung für die Zukunft (Abschnitt 4, für „Am Lagerfeuer“ Abschnitt 3.13, für Feedback Abschnitt 3.10).

**Widerspruchsrecht.** Wenn wir Daten auf Grundlage unseres berechtigten Interesses (Art. 6 Abs. 1 lit. f DSGVO) verarbeiten, kannst du dem jederzeit aus Gründen widersprechen, die sich aus deiner besonderen Situation ergeben (Art. 21 DSGVO). Schreib an contact@nicowoellnitz.de.

Die meisten Rechte kannst du selbst ausüben:

| Was du willst | So geht es |
|---|---|
| Alle deine Daten sehen oder mitnehmen | Web-App oder Android-App: Einstellungen, Abschnitt „Deine Daten“, Export als JSON oder CSV. Der Export enthält deine Einstellungen (Sprache, „Ruhiger Modus“, gesehene Tipps, die Reihenfolge unter „Heute“, Bild-Vorschläge, Einheiten und die Wochenübersicht auf Discord), einen Konto-Abschnitt mit der E-Mail-Adresse, der Discord-Nutzer-ID, dem Erstellungszeitpunkt, ob die Anmeldung in zwei Schritten eingeschaltet ist (ohne Schlüssel und Codes), dem Einwilligungsnachweis, den Einstellungen für „Am Lagerfeuer“, dem Pausenstand der Erinnerungen per Discord-Direktnachricht, deiner Antwort auf die Frage nach Erinnerungen in Discord und dem Zeitpunkt der Frage oder deiner ersten Antwort, und alle Habits (mit Art, Bild, Menge, Einheit, Timer-Länge, Pillendosen-Fächern und deinen Erinnerungsausnahmen), Routinen, Check-ins (auch ob ein Tag übersprungen wurde), Ausrutscher, die Tage, die du bei Habits zum Loslassen als „Heute geschafft“ markiert hast, Tiefs, Tagesnotizen, Habit-Notizen, Stimmungen, die Adressen deiner Push-Abos (ohne Schlüssel) mit Bezeichnung und Ein/Aus, deine Telefone (Bezeichnung, Ein/Aus, Zeitpunkt, ohne Installationskennung), den verschlüsselten Schlüssel des „Privaten Modus“ und die Liste „Was mir hilft“ (verschlüsselt, solange der „Private Modus“ eingeschaltet ist). Was der „Private Modus“ verschlüsselt, auch Namen und Notizen der Pillendosen-Fächer, bleibt in der Datei verschlüsselt. Die Web-App bietet außerdem einen entschlüsselten Export an, mit Tagesnotizen, Habit-Notizen, Stimmungen, „Was mir hilft“ und den Namen und Notizen der Pillendosen-Fächer. Außerdem stehen im Export dein Feedback, das mit deinem Konto verknüpft ist (Titel, Text, Weg, Version und Zeitpunkt), und eine Liste deiner Anmeldesitzungen (Anmeldung, Ablauf, letzte Nutzung, Plattform, App-Version und ob ein Widget-Schlüssel gesetzt ist), ohne Sitzungs-ID und ohne Schlüssel. Bilder aus dem Feedback stehen nicht im Export. Die JSON-Datei trägt `formatVersion: 3`. Habits, Routinen und Stimmungen haben eine Kennung. Bei Einträgen aus der Zeit vor diesem Format leitet Ember sie aus der früheren Nummer ab. Die CSV-Datei hat eine Zeile pro Eintrag und eine eigene Zeile für dein Konto, und ihre Spaltennamen haben sich geändert. Nicht im Export sind Verbindungen, Codes und Wärme-Nachrichten am Lagerfeuer, anonym gesendetes Feedback, Notizen des Betreibers zu deinem Feedback und technische Berichte (Abschnitt 3.14). Discord: `/export` enthält Einstellungen, Habits, Check-ins, Ausrutscher, „Heute geschafft“-Tage, Tiefs und Routinen sowie einen Konto-Abschnitt mit Einwilligungsnachweis, Einstellungen für „Am Lagerfeuer“, Pausenstand der Erinnerungen und deiner Antwort auf die Frage nach Erinnerungen in Discord mit dem Zeitpunkt der Frage oder deiner ersten Antwort, aber ohne E-Mail-Adresse, Discord-Nutzer-ID und Erstellungszeitpunkt. Kein Feedback, keine Sitzungen und keine Texte, die der „Private Modus“ verschlüsselt. Den vollständigen Export gibt es in der Web-App. Pro Konto läuft immer nur ein Export, höchstens 10 pro Stunde. Nach einem Widerruf bleibt der Export bis zur Löschung möglich. |
| Deine Einwilligung widerrufen, ohne das Konto zu löschen | Web-App oder Android-App: Einstellungen, „Datenschutz“, „Einwilligung widerrufen“. Discord: `/privacy withdraw`. Was dann passiert, steht in Abschnitt 4. |
| Wissen, welches Feedback zu deinem Konto gespeichert ist | Dein Feedback steht im Export der Web-App (Einstellungen, „Deine Daten“), ohne Bilder. Das gilt für Feedback, das mit deinem Konto verknüpft ist. Anonym gesendetes Feedback hat keinen Bezug zu deinem Konto und steht deshalb nicht darin. Dieselben Inhalte liegen auch in Lookout (Abschnitt 3.10), sie stehen nicht noch einmal im Export. Für Notizen des Betreibers zu deinem Feedback und bei Fragen schreib an contact@nicowoellnitz.de (Art. 15 DSGVO). |
| Einen technischen Bericht löschen lassen | Schick den Code des Berichts (EMB-…) in Embers Discord oder per E-Mail an contact@nicowoellnitz.de. Der Betreiber löscht den Bericht in Lookout und, falls er noch wartet, in der Warteschlange. Der Bericht ist nicht mit deinem Konto verknüpft, steht nicht im Export und wird nicht mit dem Konto gelöscht (Abschnitt 3.14). |
| Dein Konto löschen | Web-App oder Android-App: Einstellungen, „Dein Konto löschen“, oder die Seite /delete-account. Mit Passwort und Eingabe von LÖSCHEN. Bei Konten ohne Passwort nur mit LÖSCHEN. Discord: `/privacy delete`, dann „Alles löschen“. Hat dein Konto ein Passwort oder eine Anmeldung in zwei Schritten, löschst du es nur in den Einstellungen oder auf der Seite /delete-account, und der Bot verweist dorthin. Das lässt sich nicht rückgängig machen. Exportiere vorher, wenn du deine Daten behalten möchtest. Auf anderen Geräten bleiben lokale Kopien (Abschnitt 3.8), bis das Gerät den Server das nächste Mal erreicht. Dann meldet die App dich ab und löscht die Kopien. Backups behalten die Daten bis zur Rotation (Abschnitt 7), technische Protokolle mit Nutzer-IDs ebenfalls bis zu ihrer Rotation (Abschnitt 3.7). Kopien von Feedback-Mails und bei Resend bleiben nach Abschnitt 3.10 und 6.3 bestehen. Erinnerungen in Discord bleiben als Nachrichten stehen, ihre Schaltflächen führen aber ins Leere. |
| Ein Habit löschen oder umbenennen, die Häufigkeit oder die Erinnerung ändern | Discord: `/habit delete`, `/habit edit`, `/habit frequency`. Web-App: Habit öffnen, dann „Habit bearbeiten“ oder „Habit löschen“. |
| Einen Check-in korrigieren, nachtragen oder ein Tief setzen oder entfernen | Discord: `/habit history`. Web-App: Tab „Verlauf“, dann das Habit. |
| Eine Tagesnotiz, Habit-Notiz oder Stimmung ändern | Web-App oder Android-App (Tagebuch, Habit-Notizen beim Habit). |
| Discord trennen | Web-App oder Android-App: Einstellungen, „Discord trennen“. Das geht nur, wenn du ein Passwort und eine bestätigte E-Mail-Adresse hast, sonst könntest du dich nicht mehr anmelden. |

Für alles andere, oder wenn etwas nicht funktioniert, schreib an contact@nicowoellnitz.de. Wir antworten so schnell wie möglich, spätestens innerhalb eines Monats. Damit wir sicher sind, dass die Anfrage von dir kommt, fragen wir eventuell nach deiner Discord-Nutzer-ID oder bitten dich, dich über Discord zu bestätigen.

### Beschwerderecht

Du kannst dich bei einer Datenschutz-Aufsichtsbehörde beschweren (Art. 77 DSGVO). Für uns zuständig ist:

Landesbeauftragte für Datenschutz und Informationsfreiheit Nordrhein-Westfalen
Kavalleriestraße 2-4, 40213 Düsseldorf
www.ldi.nrw.de

Wir freuen uns aber, wenn du uns zuerst schreibst. Oft lässt sich etwas schnell klären.

## 10. Mindestalter

Ember ist für Menschen ab 16 Jahren. Wenn du den Discord-Bot nutzt, gelten außerdem die Bedingungen von Discord. Für die Einwilligung in die Verarbeitung von Gesundheitsdaten (Abschnitt 4) musst du mindestens **16** Jahre alt sein (Art. 8 Abs. 1 DSGVO). Bei der Einwilligung bestätigst du das ausdrücklich, in der Web-App und der Android-App mit einem Häkchen, im Discord-Bot mit der Schaltfläche „Ich stimme zu, ich bin mindestens 16“. Discord lässt Nutzer schon ab 13 Jahren zu. Ember kann das Alter nicht prüfen.

## 11. Pflicht zur Bereitstellung

Du musst Ember keine Daten geben. Ohne ein Konto mit E-Mail-Adresse oder Discord-Anmeldung, ohne Habit-Namen und Check-ins kann Ember auf dem Server aber nicht arbeiten. Du kannst Ember dann vollständig auf deinem Gerät nutzen (Abschnitt 3.9). Zeitzone, Erinnerungen, Gnadentage, Tiefs, Tagesnotizen, Habit-Notizen, Stimmungen, „Am Lagerfeuer“ und „Was mir hilft“ sind freiwillig. Die Einwilligung (Abschnitt 4) brauchst du, um Habits anzulegen und Check-ins, Tiefs, Ausrutscher, Tagesnotizen, Habit-Notizen, Stimmungen, „Was mir hilft“ oder importierte Daten zu speichern. Ohne sie oder nach einem Widerruf bleiben dein Konto und deine Einstellungen nutzbar. Deine vorhandenen Daten kannst du dann nur noch exportieren, bis Ember sie nach 30 Tagen löscht (Abschnitt 4).

## 12. Änderungen

Wenn sich Ember ändert, passen wir diese Erklärung an. Das Datum oben zeigt die aktuelle Fassung. Über wichtige Änderungen informieren wir dich in Ember. Brauchen wir für etwas Neues deine Einwilligung, fragen wir dich vorher, wie in Abschnitt 4 beschrieben.
