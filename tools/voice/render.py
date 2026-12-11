#!/usr/bin/env python3
"""Renders the calm guide's fixed lines to Opus clips (web/public/voice/<lang>/) and writes each language's manifest
(web/src/content/voice/<lang>.json, bundled with the app).

    python3 tools/voice/render.py --models <dir> [--lang en|de] [--check]

--check needs no models: it lists missing and stale clips and exits 1 when there are any (run it after editing guide copy).
The lines, voices and settings are described in tools/voice/README.md.
"""
import argparse
import hashlib
import json
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
WEB = ROOT / "web"
OUT = WEB / "public" / "voice"
MANIFESTS = WEB / "src" / "content" / "voice"
LANGUAGES = ("en", "de")
THREADS = 2
BITRATE = "24k"
TARGET_RMS = 0.07
PEAK_CEILING = 0.89
# Bump when trim_and_level or encode change in a way the constants above don't show.
PIPELINE_VERSION = 1

# The five UI strings the guide speaks; practice steps are every step with `text`.
UI_KEYS = ("moment.breath.in", "moment.breath.hold", "moment.breath.out", "moment.breath.done", "moment.timer.done")

VOICES = {
    "en": {
        "engine": "kokoro-onnx",
        "voice": "af_heart",
        "model": "kokoro-v1.0.onnx",
        "extra": "voices-v1.0.bin",
        "settings": {"speed": 0.9, "lang": "en-us", "trim": True},
    },
    "de": {
        "engine": "piper",
        "voice": "de_DE-thorsten-medium",
        "model": "de_DE-thorsten-medium.onnx",
        "extra": "de_DE-thorsten-medium.onnx.json",
        "settings": {"length_scale": 1.12},
    },
}


def lines(language: str) -> list[str]:
    """The fixed lines in spoken order: every practice step with text, then the UI strings, duplicates dropped."""
    practices = json.loads((WEB / "src" / "content" / f"practices.{language}.json").read_text("utf8"))
    locale = json.loads((WEB / "src" / "locales" / f"{language}.json").read_text("utf8"))
    found = [step["text"] for practice in practices for step in practice["steps"] if "text" in step]
    found += [locale[key] for key in UI_KEYS]
    return list(dict.fromkeys(found))


def clip_name(text: str, key: str) -> str:
    """Hash of the text plus the settings key, so re-rendering with other settings gives new URLs (caches never serve old audio)."""
    return f"{hashlib.sha256(text.encode('utf8')).hexdigest()[:16]}-{key}.webm"


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as file:
        for block in iter(lambda: file.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def manifest_path(language: str) -> Path:
    return MANIFESTS / f"{language}.json"


def read_manifest(language: str) -> dict:
    path = manifest_path(language)
    return json.loads(path.read_text("utf8")) if path.exists() else {}


def settings_key(language: str, model_sha: str, extra_sha: str) -> str:
    """Identifies everything that shapes the audio; a different key re-renders every clip of the language."""
    spec = VOICES[language]
    payload = json.dumps(
        {
            "engine": spec["engine"],
            "voice": spec["voice"],
            "settings": spec["settings"],
            "model": model_sha,
            "extra": extra_sha,
            "pipeline": [PIPELINE_VERSION, BITRATE, TARGET_RMS, PEAK_CEILING],
        },
        sort_keys=True,
    )
    return hashlib.sha256(payload.encode("utf8")).hexdigest()[:12]


def manifest_key(language: str, manifest: dict) -> str | None:
    """The key the current voice, settings and pipeline give for the model files the manifest records."""
    model = manifest.get("model", {})
    try:
        return settings_key(language, model["sha256"], model[VOICES[language]["extra"]])
    except KeyError:
        return None


def problems(language: str) -> list[str]:
    """Missing, stale and orphaned clips for `language`, judged from the manifest and the files only."""
    manifest = read_manifest(language)
    clips = manifest.get("clips", {})
    wanted = lines(language)
    found = []
    if manifest and manifest.get("settingsKey") != manifest_key(language, manifest):
        found.append("voice, settings or render pipeline changed since the clips were rendered: render again")
    found += [f"missing: {text[:60]!r}" for text in wanted if text not in clips]
    found += [f"stale (line no longer in the guide): {text[:60]!r}" for text in clips if text not in wanted]
    for text, entry in clips.items():
        name = clip_name(text, manifest.get("settingsKey", ""))
        if text in wanted and (entry["file"] != name or not (OUT / language / entry["file"]).is_file()):
            found.append(f"no clip file: {text[:60]!r}")
    kept = {entry["file"] for entry in clips.values()}
    directory = OUT / language
    if directory.is_dir():
        found += [f"orphan file: {path.name}" for path in sorted(directory.glob("*.webm")) if path.name not in kept]
    return found


def trim_and_level(samples, rate: int):
    import numpy as np

    audio = samples.astype(np.float32)
    loud = np.flatnonzero(np.abs(audio) > 0.003)
    if loud.size:
        audio = audio[max(0, loud[0] - int(0.03 * rate)) : loud[-1] + int(0.15 * rate)]
    rms = float(np.sqrt(np.mean(audio**2))) or 1.0
    audio = audio * (TARGET_RMS / rms)
    peak = float(np.max(np.abs(audio))) or 1.0
    return audio * min(1.0, PEAK_CEILING / peak) if peak > PEAK_CEILING else audio


def encode(samples, rate: int, target: Path) -> None:
    subprocess.run(
        [
            "nice", "-n", "15", "ffmpeg", "-v", "error", "-y", "-f", "f32le", "-ar", str(rate), "-ac", "1", "-i", "-",
            "-map_metadata", "-1", "-fflags", "+bitexact", "-flags", "+bitexact",
            "-c:a", "libopus", "-b:a", BITRATE, "-application", "voip", target.as_posix(),
        ],
        input=samples.astype("<f4").tobytes(),
        check=True,
    )


def session(model: Path):
    import onnxruntime

    options = onnxruntime.SessionOptions()
    options.intra_op_num_threads = THREADS
    options.inter_op_num_threads = 1
    return onnxruntime.InferenceSession(model.as_posix(), sess_options=options, providers=["CPUExecutionProvider"])


def synthesizer(language: str, models: Path):
    """Returns `(speak, versions)`: `speak(text)` gives `(float samples, rate)`; versions names the tools used."""
    from importlib.metadata import version

    spec = VOICES[language]
    model = models / spec["model"]
    if spec["engine"] == "kokoro-onnx":
        from kokoro_onnx import Kokoro

        engine = Kokoro.from_session(session(model), (models / spec["extra"]).as_posix())
        return (
            lambda text: engine.create(text, voice=spec["voice"], **spec["settings"]),
            {"kokoro-onnx": version("kokoro-onnx"), "onnxruntime": version("onnxruntime")},
        )
    import numpy as np
    from piper_tts import PiperVoice, SynthesisConfig

    voice = PiperVoice.load(model, models / spec["extra"])
    voice.session = session(model)
    config = SynthesisConfig(**spec["settings"])

    def speak(text: str):
        chunks = list(voice.synthesize(text, syn_config=config))
        return np.concatenate([chunk.audio_float_array for chunk in chunks]), chunks[0].sample_rate

    return speak, {"piper-tts": version("piper-tts"), "onnxruntime": version("onnxruntime")}


def render(language: str, models: Path) -> None:
    spec = VOICES[language]
    model_sha = sha256_of(models / spec["model"])
    extra_sha = sha256_of(models / spec["extra"])
    key = settings_key(language, model_sha, extra_sha)
    directory = OUT / language
    directory.mkdir(parents=True, exist_ok=True)
    speak, versions = synthesizer(language, models)
    clips = {}
    wanted = lines(language)
    for number, text in enumerate(wanted, 1):
        name = clip_name(text, key)
        target = directory / name
        if not target.is_file():
            samples, rate = speak(text)
            encode(trim_and_level(samples, rate), rate, target)
            print(f"{language} {number}/{len(wanted)} {name} {target.stat().st_size} B", flush=True)
        clips[text] = {"file": name, "bytes": target.stat().st_size}
    manifest = {
        "engine": spec["engine"],
        "voice": spec["voice"],
        "settings": spec["settings"],
        "settingsKey": key,
        "model": {"file": spec["model"], "sha256": model_sha, spec["extra"]: extra_sha},
        "tools": versions,
        "clips": clips,
    }
    manifest_path(language).write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", "utf8")
    for path in directory.glob("*.webm"):
        if path.name not in {entry["file"] for entry in clips.values()}:
            path.unlink()
            print(f"removed unused {path.name}")
    total = sum(entry["bytes"] for entry in clips.values())
    print(f"{language}: {len(clips)} clips, {total} bytes; {json.dumps(manifest['model'])}; {versions}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--models", type=Path, default=os.environ.get("EMBER_VOICE_MODELS"), help="folder with the model files")
    parser.add_argument("--lang", choices=LANGUAGES, action="append", help="render only this language (repeatable)")
    parser.add_argument("--check", action="store_true", help="report missing and stale clips without rendering")
    args = parser.parse_args()
    languages = args.lang or list(LANGUAGES)
    if args.check:
        bad = {language: problems(language) for language in languages}
        for language, found in bad.items():
            print(f"{language}: {len(lines(language))} lines, {'ok' if not found else f'{len(found)} problems'}")
            for item in found:
                print(f"  {item}")
        return 1 if any(bad.values()) else 0
    if not args.models:
        parser.error("--models (or EMBER_VOICE_MODELS) is required to render")
    os.environ.setdefault("OMP_NUM_THREADS", str(THREADS))
    for language in languages:
        render(language, Path(args.models))
    return 0


if __name__ == "__main__":
    sys.exit(main())
