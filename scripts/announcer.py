"""Optional local Qwen3-TTS worker. The server supplies one public line per request."""
import base64
import contextlib
import json
import os
from pathlib import Path
import subprocess
import sys

import numpy as np

STYLE = (
    "A charismatic American game show host, speaking directly to contestants with a big smile. "
    "Warm, energetic, clear, brisk, and genuinely excited. Build anticipation, punch the price "
    "and the names. No shouting."
)


def master(samples):
    """Keep consonants intact and match the bundled host's pace and loudness."""
    voiced = np.flatnonzero(np.abs(samples) > .002)
    if not voiced.size:
        raise ValueError("Empty take")
    audio = samples[max(0, voiced[0] - 1440):voiced[-1] + 2880]
    return subprocess.check_output([
        "ffmpeg", "-nostdin", "-v", "error", "-f", "f32le", "-ar", "24000", "-ac", "1",
        "-i", "pipe:0", "-af", "highpass=f=80,atempo=1.06,loudnorm=I=-16:TP=-2:LRA=7",
        "-ar", "24000", "-ac", "1", "-f", "f32le", "pipe:1"
    ], input=audio.astype("float32").tobytes(), timeout=3)


def encode(samples):
    return subprocess.check_output([
        "ffmpeg", "-nostdin", "-v", "error", "-f", "f32le", "-ar", "24000", "-ac", "1",
        "-i", "pipe:0", "-c:a", "libmp3lame", "-b:a", "96k", "-f", "mp3", "pipe:1"
    ], input=master(samples), timeout=3)


def synthesize(model, line):
    if not isinstance(line, str) or not line.strip() or len(line) > 300:
        return None
    limit = min(300, 52 + len(line) * 2)
    result = next(model.batch_generate(
        texts=[line], voices=["ryan"], instructs=[STYLE], lang_code="english",
        temperature=.59, top_k=30, top_p=.89, max_tokens=limit, stream=False,
    ))
    samples = np.asarray(result.audio).squeeze()
    # Discard runaway or truncated takes and let the TV use its local voice.
    if len(samples) >= (limit - 1) * 1920:
        return None
    return base64.b64encode(encode(samples)).decode("ascii")


def main():
    # Reserve stdout exclusively for line-delimited JSON. Keep names out of logs.
    output = sys.stdout
    with contextlib.redirect_stdout(sys.stderr):
        os.environ["HF_HUB_OFFLINE"] = "1"
        from mlx_audio.tts.utils import load_model
        model = load_model(str(Path(os.environ["ANNOUNCER_MODEL"]).resolve(strict=True)))
        for request in sys.stdin:
            try:
                audio = synthesize(model, json.loads(request))
            except Exception as error:
                print("Local speech unavailable", type(error).__name__, file=sys.stderr)
                audio = None
            print(json.dumps(audio), file=output, flush=True)


if __name__ == "__main__":
    main()
