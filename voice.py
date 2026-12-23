# Speaks text with Kokoro on this PC. One JSON line in, one JSON line out with the sound in it.
import base64, json, sys
from pathlib import Path

import numpy as np
from kokoro_onnx import Kokoro

home = Path(sys.argv[1])
voice = Kokoro(str(home / "kokoro-v1.0.onnx"), str(home / "voices-v1.0.bin"))
out = sys.stdout


def say(o):
    out.write(json.dumps(o) + "\n")
    out.flush()


say({"ready": True, "voices": [v for v in voice.get_voices() if v[:2] in ("af", "am", "bf", "bm")]})
for line in sys.stdin:
    q = json.loads(line)
    try:
        lang = "en-gb" if q["voice"][0] == "b" else "en-us"
        sound, rate = voice.create(q["text"], voice=q["voice"], speed=q.get("speed", 1.0), lang=lang)
        pcm = (np.clip(sound, -1, 1) * 32767).astype("<i2").tobytes()
        say({"id": q["id"], "rate": rate, "sound": base64.b64encode(pcm).decode()})
    except Exception as e:
        say({"id": q["id"], "error": str(e)})
