# Public release checklist

Standing checks before any public release (not a beta cut). Per-release runbooks and go checklists sit next to this file.

- [ ] **Guide voice, Kokoro re-check.** Open the [Kokoro-82M model card](https://huggingface.co/hexgrad/Kokoro-82M) and search the news for claims or takedowns about Kokoro or its training data. Compare the card with the dated copy in [../voice/licenses/](../voice/licenses/); a change in licence or training-data wording, a claim or a takedown means re-rendering the English clips with another voice (`tools/voice/README.md`). Note the date and result in the release record.
- [ ] **Guide voice clips are current.** `python3 tools/voice/render.py --check` reports `ok` for both languages, and the clips were listened to once (English and German) since the last voice or setting change.
- [ ] **Every guide answer** read against the diff since the last release tag or deployed SHA, and the list fixed (`AGENTS.md`, "In-app guide").
- [ ] **Before Ember charges money (Nico):** the one-off IT or IP lawyer review listed in [../voice/provenance.md](../voice/provenance.md).
