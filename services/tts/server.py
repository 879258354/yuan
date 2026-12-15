import json, io, wave, array, threading, time, re
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import numpy as np
import sherpa_onnx

MODEL_DIR = r"C:\yuan-tts\vits-zh-hf-theresa"
PORT = 3011

cfg = sherpa_onnx.OfflineTtsConfig(
    model=sherpa_onnx.OfflineTtsModelConfig(
        vits=sherpa_onnx.OfflineTtsVitsModelConfig(
            model=MODEL_DIR + r"\theresa.onnx",
            lexicon=MODEL_DIR + r"\lexicon.txt",
            tokens=MODEL_DIR + r"\tokens.txt",
        ),
        num_threads=4,
        provider="cpu",
    ),
    max_num_sentences=1,
    rule_fsts=",".join([
        MODEL_DIR + r"\date.fst",
        MODEL_DIR + r"\number.fst",
        MODEL_DIR + r"\phone.fst",
        MODEL_DIR + r"\new_heteronym.fst",
    ]),
)

print("loading tts model ...", flush=True)
TTS = sherpa_onnx.OfflineTts(cfg)
LOCK = threading.Lock()
print("tts ready: sample_rate=%d speakers=%d port=%d" % (TTS.sample_rate, TTS.num_speakers, PORT), flush=True)


# 标点 → 停顿秒数（模型本身不吃中文标点，靠切分后在句间插入真实静音）
_PAUSE = {'，': .15, ',': .15, '、': .11, '；': .22, ';': .22, '：': .20, ':': .20,
          '。': .30, '.': .30, '！': .32, '!': .32, '？': .34, '?': .34,
          '…': .36, '—': .22, '\n': .25}
_SPLIT_RE = re.compile(r'[，,、；;：:。.！!？?…—\n]+')
# 只保留中文、字母、数字，去掉读不出来的符号
_STRIP_RE = re.compile(r'[^\w\u4e00-\u9fff]+')


def _clauses(text):
    """把文本按标点切成 [(核心文本, 其后停顿秒)]，声音更清晰、有呼吸感。"""
    out, pos = [], 0
    for m in _SPLIT_RE.finditer(text):
        chunk = text[pos:m.start()]
        if chunk:
            core = _STRIP_RE.sub('', chunk)
            if core:
                out.append((core, _PAUSE.get(m.group()[-1], .12)))
        pos = m.end()
    tail = text[pos:]
    if tail:
        core = _STRIP_RE.sub('', tail)
        if core:
            out.append((core, 0.0))
    return out


def _chunk(core, limit=45):
    """超长无标点句按长度再切，避免一长串糊在一起。"""
    if len(core) <= limit:
        return [core]
    return [core[i:i + limit] for i in range(0, len(core), limit)]


def synth_wav(text, sid=0, speed=1.0):
    sid = max(0, min(int(sid), TTS.num_speakers - 1))
    speed = float(speed) if speed else 1.0
    clauses = _clauses(text) or [(_STRIP_RE.sub('', text).strip(), 0.0)]
    expanded = []
    for core, p in clauses:
        chunks = _chunk(core)
        for j, c in enumerate(chunks):
            # 分块内部小停顿，仅本句最后一块用标点停顿
            expanded.append((c, p if j == len(chunks) - 1 else .06))
    clauses = expanded
    sr = TTS.sample_rate
    pieces = []
    with LOCK:
        for i, (core, pause) in enumerate(clauses):
            if not core:
                continue
            audio = TTS.generate(core, sid=sid, speed=speed)
            pieces.append(np.asarray(audio.samples, dtype=np.float32))
            # 分块内部用小停顿，句末用标点停顿
            p = pause if pause > 0 else (.06 if i < len(clauses) - 1 else 0.0)
            if p > 0:
                pieces.append(np.zeros(int(sr * p), dtype=np.float32))
    samples = np.concatenate(pieces) if pieces else np.zeros(1, dtype=np.float32)
    samples = np.clip(samples, -1.0, 1.0)
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        a = array.array("h", (samples * 32767).astype(np.int16).tolist())
        w.writeframes(a.tobytes())
    return buf.getvalue()


class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def _send(self, code, body, ctype="application/json"):
        if isinstance(body, str):
            body = body.encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.startswith("/health"):
            self._send(200, json.dumps({"ok": True, "speakers": TTS.num_speakers, "sample_rate": TTS.sample_rate}))
        else:
            self._send(404, json.dumps({"error": "not found"}))

    def do_POST(self):
        if not self.path.startswith("/tts"):
            self._send(404, json.dumps({"error": "not found"}))
            return
        try:
            n = int(self.headers.get("Content-Length", 0))
            req = json.loads(self.rfile.read(n) or b"{}")
            text = (req.get("text") or "").strip()
            if not text:
                self._send(400, json.dumps({"error": "empty text"}))
                return
            sid = req.get("sid", 0)
            speed = req.get("speed", req.get("rate", 1.0))
            t0 = time.time()
            wav = synth_wav(text, sid, speed)
            print("tts ok sid=%s len=%d %.2fs" % (sid, len(text), time.time() - t0), flush=True)
            self._send(200, wav, "audio/wav")
        except Exception as e:
            print("tts error:", repr(e), flush=True)
            self._send(500, json.dumps({"error": str(e)}))


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", PORT), H).serve_forever()
