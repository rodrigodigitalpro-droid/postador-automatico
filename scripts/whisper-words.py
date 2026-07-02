# Transcrição por PALAVRA (timestamps) offline via faster-whisper — alimenta o
# editor talking-head sem depender do Gemini. Uso: python whisper-words.py <audio> <out.json>
import sys, json
from faster_whisper import WhisperModel

audio = sys.argv[1]
out = sys.argv[2]
# 'small' equilibra qualidade x velocidade no CPU; pt-BR.
model = WhisperModel("small", device="cpu", compute_type="int8")
segments, info = model.transcribe(audio, language="pt", word_timestamps=True)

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
