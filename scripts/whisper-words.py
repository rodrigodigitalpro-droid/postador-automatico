# Transcrição por PALAVRA (timestamps) offline via faster-whisper — alimenta o
# editor talking-head sem depender do Gemini. Uso: python whisper-words.py <audio> <out.json> [idioma]
# Fase 14 (3d, revisão) — o idioma é opcional (default "pt", o de sempre);
# "auto" deixa o Whisper detectar. É a referência da sincronia da legenda
# queimada nas amostras do tweet-reel (src/media/__tests__/_amostras-3d.harness.test.ts).
import sys, json
from faster_whisper import WhisperModel

audio = sys.argv[1]
out = sys.argv[2]
idioma = sys.argv[3] if len(sys.argv) > 3 else "pt"
# 'small' equilibra qualidade x velocidade no CPU; pt-BR.
model = WhisperModel("small", device="cpu", compute_type="int8")
segments, info = model.transcribe(audio, language=None if idioma == "auto" else idioma, word_timestamps=True)

words = []
for seg in segments:
    if not seg.words:
        continue
    for w in seg.words:
        tok = (w.word or "").strip()
        if tok:
            words.append({"word": tok, "start": round(float(w.start), 3), "end": round(float(w.end), 3)})

with open(out, "w", encoding="utf-8") as f:
    json.dump(words, f, ensure_ascii=False)
print(f"WORDS={len(words)} DUR={words[-1]['end'] if words else 0}")
