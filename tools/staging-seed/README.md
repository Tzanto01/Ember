# Staging test accounts

`seed.ts` creates four test accounts on a running Ember server through its public HTTP API. It reads the sign-up codes from Mailpit's HTTP API.

| Account | What it holds |
| --- | --- |
| `power` | Settings and consent. 13 habits covering every kind and schedule (daily, several times a day, weekdays, weekly, every two weeks, monthly, let-go), every picture, timers, pill slots and reminders, one of them paused. 120 days of history: check-ins, not-done days, slips with reasons and made-it days. Also habit notes, day notes with built-in and custom moods, low days, two routines, a Today order, the "What helps me" list, seen tips, Fireside turned on and a registered reminder phone. |
| `fresh` | Signed up and confirmed, nothing else. The app opens on the consent step. |
| `fireside-a`, `fireside-b` | Consent and one habit checked in today each. Both have Fireside on and are friends through a single-use code (A makes it, B joins). B has sent A warmth. |

## Run

```bash
bun tools/staging-seed/seed.ts --base-url http://127.0.0.1:<api-port> --mailpit-url http://127.0.0.1:<mailpit-port> \
  --allow-origin http://127.0.0.1:<api-port> --allow-origin http://127.0.0.1:<mailpit-port>
```

- Every origin the script talks to must be listed with `--allow-origin`, loopback included: a production API can listen on loopback on the same host, one port away. Write each origin exactly as `scheme://host:port` (lower case, no path, no user name, a trailing slash at most). The script compares the origins of `--base-url` and `--mailpit-url` with that list and refuses, before sending any request, anything not on it. A URL with a user name, a password, a path or a scheme other than http or https is refused too. No host or port is stored in this repository; name them on the command line each time.
- The server must send its mail to that Mailpit, and Mailpit's API must be reachable without a login.
- Each request fails after 30 seconds without an answer.
- Running it again is safe. A stored account that can still sign in is reused, and a part that already exists is skipped (habits by name, moods, routines, notes, low days). A habit whose history or pause fails is deleted again, so the next run creates it in full. A and B are linked only when they don't list each other yet, and B sends warmth only when A shows none from B and the API still allows it today. Only an account that can no longer sign in is created again, with a new address.
- The output says what was created or skipped. It never prints addresses, passwords, tokens or codes.
- Exit codes: 0 means every step worked. 1 lists the failed steps (method, path and status only). 2 means nothing was sent, because an argument was refused or the credentials file can't be used.

## Credentials

`~/.config/ember-staging/test-accounts.json` holds the address and password of each account, grouped by API origin. The folder has mode 700 and the file mode 600. When either is readable by others, the script takes those bits away and says so. The file is replaced in one step on every write. The script refuses to use a file or folder that is a symbolic link, and a file that isn't JSON of the expected shape; the message names the path, and the fix is to move the file away. The addresses look like `ember-seed-power+<random>@example.test`; Mailpit catches them, and no real mailbox receives anything.

## Tests

```bash
bun test ./tools/staging-seed
```

The tests run the script against a stand-in API and Mailpit on 127.0.0.1. They never reach a real server.
