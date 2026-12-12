# Calm guide voice clips

`render.py` turns the guide's fixed spoken lines into Opus clips in `web/public/voice/<lang>/` plus a manifest per language in `web/src/content/voice/<lang>.json` (bundled with the app, so no manifest is fetched). Run it whenever you change spoken guide copy, like `bun run guide:stamp`; CI needs no models.

**Spoken lines:** every `text` step in `web/src/content/practices.{en,de}.json` plus the locale keys `moment.breath.in`, `.hold`, `.out`, `.done` and `moment.timer.done`. Identical texts share one clip. The vitest check `src/lib/moment/voice-clips.test.ts` fails when a line has no clip, or a clip is unused.

**Voices:** English Kokoro `af_heart` (speed 0.9), German Piper `de_DE-thorsten-medium` (length scale 1.12). Sources, hashes and licences: [docs/voice/provenance.md](../../docs/voice/provenance.md).

## After a copy change

1. `python3 tools/voice/render.py --check` lists missing and stale clips; it needs no models.
2. If it lists anything, set up the models (below), then `python3 tools/voice/render.py --models <dir> --lang en` (or `de`). Only changed lines render again; removed lines' clips are deleted.
3. Commit the clips and manifests with the copy change. If a line changed in `src/locales/`, check the guide answers that cover the file (`bun run guide:stamp`).

Changing a voice, a setting or a model file re-renders the whole language (the manifest's `settingsKey`). When you do that, update `docs/voice/provenance.md` (hashes, versions, date) and refresh the dated copies in `docs/voice/licenses/`.

## Models and tools

Heavy: run under `nice -n 15` with at most two threads (`taskset -c 0,1`, `OMP_NUM_THREADS=2`; the script limits ONNX to two threads). Render one language at a time.

```sh
python3 -m venv /tmp/emv/venv        # keep the path short: espeak-ng truncates data paths over about 230 characters
/tmp/emv/venv/bin/pip install -r tools/voice/requirements.txt
```

Put these four files in one folder (for example `/tmp/emv/models/all`), outside the repo, and compare the SHA-256 with `docs/voice/provenance.md`:

- `kokoro-v1.0.onnx` and `voices-v1.0.bin` from <https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0>
- `de_DE-thorsten-medium.onnx` and `de_DE-thorsten-medium.onnx.json` from <https://huggingface.co/rhasspy/piper-voices/tree/main/de/de_DE/thorsten/medium>

`ffmpeg` with libopus must be on the path. Delete the venv and the model files when done; only the manifests, clips and docs stay in the repo.

```sh
OMP_NUM_THREADS=2 nice -n 15 taskset -c 0,1 /tmp/emv/venv/bin/python -W ignore tools/voice/render.py --models /tmp/emv/models/all --lang en
```

The Piper engine is GPL-3.0 and espeak-ng is GPLv3; both are build tools and nothing of them ships. Listen to the new clips before a release: nobody can judge them from the text.
