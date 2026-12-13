# Staging test accounts

`seed.ts` creates four test accounts on a running Ember server through its public HTTP API. It reads the sign-up codes from Mailpit's HTTP API.

| Account | What it holds |
| --- | --- |
| `power` | Settings and consent. 13 habits covering every kind and schedule (daily, several times a day, weekdays, weekly, every two weeks, monthly, let-go), every picture, timers, pill slots and reminders, one of them paused. 120 days of history: check-ins, not-done days, slips with reasons and made-it days. Also habit notes, day notes with built-in and custom moods, low days, two routines, a Today order, the "What helps me" list, seen tips, Fireside turned on and a registered reminder phone. |
| `fresh` | Signed up and confirmed, nothing else. The app opens on the consent step. |
| `fireside-a`, `fireside-b` | Consent and one habit checked in today each. Both have Fireside on and are friends through a single-use code (A makes it, B joins). B has sent A warmth. |

## Run

```bash
bun tools/staging-seed/seed.ts --base-url http://<tailnet-host>:<api-port> --mailpit-url http://<tailnet-host>:<mailpit-port> --allow-host <tailnet-host>
```

- The script refuses, before sending any request, a URL whose host is not `127.0.0.1`, `::1` or `localhost` and not given with `--allow-host`. Hosts are compared exactly, so a longer name that only contains an allowed host is refused. A URL with a user name, a password, a path or a scheme other than http or https is refused too. No host is stored in this repository; name it on the command line each time.
- The server must send its mail to that Mailpit, and Mailpit's API must be reachable without a login.
- Running it again is safe. A stored account that can still sign in is reused, and a part that already exists is skipped (habits by name, moods, routines, notes, low days). Only an account that can no longer sign in is created again, with a new address.
- The output says what was created or skipped. It never prints addresses, passwords, tokens or codes. Exit code 0 means every step worked; 1 lists the failed steps (method, path and status only); 2 means the arguments were refused.

## Credentials

`~/.config/ember-staging/test-accounts.json` holds the address and password of each account, grouped by API origin. The folder has mode 700 and the file mode 600. The file is replaced in one step on every write. The addresses look like `ember-seed-power+<random>@example.test`; Mailpit catches them, and no real mailbox receives anything.

## Tests

```bash
bun test tools/staging-seed
```

The tests run the script against a stand-in API and Mailpit on 127.0.0.1. They never reach a real server.
