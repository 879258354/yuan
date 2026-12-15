import sys, time, wave
import sherpa_onnx

D = r"E:\椤圭洰鐩綍\ai-workbench\services\tts\models\vits-zh-hf-theresa"

cfg = sherpa_onnx.OfflineTtsConfig(
    model=sherpa_onnx.OfflineTtsModelConfig(
        vits=sherpa_onnx.OfflineTtsVitsModelConfig(
            model=D + r"\theresa.onnx",
            lexicon=D + r"\lexicon.txt",
            tokens=D + r"\tokens.txt",
        ),
        num_threads=4,
        provider="cpu",
    ),
    max_num_sentences=1,
    rule_fsts=",".join([
        D + r"\date.fst",
        D + r"\number.fst",
        D + r"\phone.fst",
        D + r"\new_heteronym.fst",
    ]),
)

t0 = time.time()
tts = sherpa_onnx.OfflineTts(cfg)
print("load_sec=%.2f sample_rate=%d num_speakers=%d" % (time.time() - t0, tts.sample_rate, tts.num_speakers))

text = "浣犲ソ鍛€锛屾垜鏄厓锛屽緢楂樺叴瑙佸埌浣犮€備粖澶╁ぉ姘旂湡涓嶉敊鍛紒"
for sid in [0, 1, 2, 3]:
    t1 = time.time()
    audio = tts.generate(text, sid=sid, speed=1.0)
    dt = time.time() - t1
    dur = len(audio.samples) / audio.sample_rate
    print("sid=%d gen=%.2fs dur=%.2fs rtf=%.2f" % (sid, dt, dur, dt / max(dur, 0.001)))
    p = r"E:\椤圭洰鐩綍\ai-workbench\services\tts\models\test_sid%d.wav" % sid
    with wave.open(p, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(audio.sample_rate)
        import array
        a = array.array("h", [int(max(-1, min(1, s)) * 32767) for s in audio.samples])
        w.writeframes(a.tobytes())
    print("saved", p)

