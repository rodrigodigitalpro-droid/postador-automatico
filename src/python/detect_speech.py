"""
detect_speech.py — Fase 14 (2b): DETECTOR DE FALA LOCAL (Silero VAD em ONNX).

PORQUÊ: quem dizia se o clipe do tweet-reel tinha fala era o próprio Gemini que
faz a legenda. Quando ele respondia "sem fala" para um vídeo com fala em inglês
(ou quando o áudio nem chegava a ser extraído), o reel ia ao ar sem legenda — e
vídeo em inglês sem legenda não se entende. Este script mede a fala no próprio
áudio, sem rede e sem modelo de linguagem: o Silero VAD dá, para cada janela de
32 ms, a probabilidade de haver voz humana. Quem decide o que fazer com a
medida é o src/media/speech-check.ts.

Contrato igual ao download_video.py: JSON em argv[1], resultado em stdout como
JSON; qualquer erro vira {"ok": false, "error": ...} com exit 0 — NUNCA lança
(o chamador trata a falha como "indeterminado" e segue o comportamento antigo).

Entrada: {"pcm_path": str, "model_path"?: str}
  pcm_path    áudio PCM cru s16le, mono, 16 kHz (2ª saída do ffmpeg do
              extractTranscriptionAudio, em src/media/tweet-reel-subtitles.ts).
  model_path  opcional (harness); default: models/silero_vad.onnx ao lado
              deste arquivo (empacotado pelo additionalFiles do trigger.config).

Saída: {
  "ok": true,
  "speech_seconds": float,  janelas com p > 0,5 × 0,032 s
  "ratio": float,           janelas com p > 0,5 ÷ total de janelas
  "longest_run": float,     maior sequência ininterrupta de janelas com p > 0,5 (s)
  "p_max": float,           maior probabilidade de fala entre as janelas
  "segments": [[início, fim], ...],  trechos de fala, em segundos
  "duration": float,        segundos de áudio analisados
  "elapsed_ms": int         tempo da inferência
}

Dependências: onnxruntime e numpy (requirements.txt). O CI só instala Pillow —
por isso nada do `npm test` nem do `npm run test:render` importa este arquivo;
a prova com áudio real é o harness
src/media/__tests__/_speech-check.harness.test.ts.
"""

import json
import os
import sys
import time

SAMPLE_RATE = 16000
# O Silero VAD v5+ recebe janelas de 512 amostras (32 ms a 16 kHz) precedidas
# das 64 últimas amostras da janela anterior (contexto) — mesmo protocolo do
# OnnxWrapper do pacote oficial silero-vad.
WINDOW = 512
CONTEXT = 64
WINDOW_SECONDS = WINDOW / SAMPLE_RATE

# Régua da medida (a mesma das medições dos 16 reels reais na especificação da
# Fase 14): uma janela conta como fala quando p > 0,5.
THRESHOLD = 0.5
# Trechos de fala (campo "segments"): histerese do get_speech_timestamps do
# Silero. O trecho abre com p > 0,5 e só fecha depois de ~0,3 s seguidos de
# p < 0,35; trecho com menos de ~0,25 s é descartado (estalo, não fala).
NEG_THRESHOLD = 0.35
MIN_SILENCE_WINDOWS = 10  # 0,32 s
MIN_SPEECH_WINDOWS = 8  # 0,256 s
# Teto do que é analisado (15 min, o máximo de um reel): limita memória e tempo.
MAX_SECONDS = 900
MAX_SEGMENTS = 500


def fail(msg: str) -> None:
    print(json.dumps({"ok": False, "error": str(msg)[:500]}))
    sys.exit(0)


def default_model_path() -> str:
    return os.path.join(
        os.path.dirname(os.path.abspath(__file__)), "models", "silero_vad.onnx"
    )


def speech_segments(probs: list, duration: float) -> list:
    """PURA — trechos de fala [início, fim] em segundos, a partir das
    probabilidades por janela. `duration` limita o fim do último trecho (a
    última janela pode ter sido completada com zeros)."""
    segments = []
    start = None  # índice da janela em que o trecho aberto começou
    silence_from = None  # índice da janela em que o silêncio corrente começou
    for i, p in enumerate(probs):
        if p > THRESHOLD:
            if start is None:
                start = i
            silence_from = None
        elif p < NEG_THRESHOLD and start is not None:
            if silence_from is None:
                silence_from = i
            if i + 1 - silence_from >= MIN_SILENCE_WINDOWS:
                if silence_from - start >= MIN_SPEECH_WINDOWS:
                    segments.append((start, silence_from))
                start = None
                silence_from = None
        # Entre 0,35 e 0,5 nada muda: nem abre trecho nem conta como silêncio.
    if start is not None:
        end = silence_from if silence_from is not None else len(probs)
        if end - start >= MIN_SPEECH_WINDOWS:
            segments.append((start, end))
    out = []
    for a, b in segments[:MAX_SEGMENTS]:
        out.append(
            [
                round(a * WINDOW_SECONDS, 2),
                round(min(b * WINDOW_SECONDS, duration), 2),
            ]
        )
    return out


def summarize(probs: list, duration: float) -> dict:
    """PURA — os números que o speech-check.ts classifica."""
    speech_windows = 0
    longest = 0
    run = 0
    p_max = 0.0
    for p in probs:
        if p > p_max:
            p_max = p
        if p > THRESHOLD:
            speech_windows += 1
            run += 1
            if run > longest:
                longest = run
        else:
            run = 0
    total = len(probs)
    return {
        "speech_seconds": round(speech_windows * WINDOW_SECONDS, 3),
        "ratio": round(speech_windows / total, 4) if total else 0.0,
        "longest_run": round(longest * WINDOW_SECONDS, 3),
        "p_max": round(p_max, 4),
        "segments": speech_segments(probs, duration),
        "duration": round(duration, 3),
    }


def main() -> None:
    if len(sys.argv) < 2:
        fail("args ausentes")
    try:
        args = json.loads(sys.argv[1])
    except Exception:
        fail("args nao sao JSON")
        return
    if not isinstance(args, dict):
        fail("args nao sao um objeto JSON")
        return

    pcm_path = str(args.get("pcm_path") or "")
    if not pcm_path:
        fail("pcm_path obrigatorio")
    if not os.path.isfile(pcm_path):
        fail(f"pcm nao encontrado: {pcm_path}")
    model_path = str(args.get("model_path") or "") or default_model_path()
    if not os.path.isfile(model_path):
        fail(f"modelo nao encontrado: {model_path}")

    try:
        import numpy as np  # instalados via requirements.txt (pythonExtension)
        import onnxruntime as ort
    except Exception as e:  # pragma: no cover
        fail(f"onnxruntime/numpy indisponivel: {e}")
        return

    try:
        samples = np.fromfile(pcm_path, dtype="<i2", count=MAX_SECONDS * SAMPLE_RATE)
    except Exception as e:
        fail(f"leitura do pcm falhou: {e}")
        return
    n = int(samples.shape[0])
    if n == 0:
        fail("pcm vazio")
    audio = samples.astype(np.float32) / 32768.0
    # A última janela é completada com zeros (silêncio).
    resto = n % WINDOW
    if resto:
        audio = np.concatenate([audio, np.zeros(WINDOW - resto, dtype=np.float32)])

    try:
        opts = ort.SessionOptions()
        # Modelo minúsculo e sequencial (o estado passa de uma janela para a
        # outra): mais threads só gastariam CPU. Mesmo ajuste do pacote oficial.
        opts.inter_op_num_threads = 1
        opts.intra_op_num_threads = 1
        opts.log_severity_level = 3
        session = ort.InferenceSession(
            model_path, sess_options=opts, providers=["CPUExecutionProvider"]
        )
    except Exception as e:
        fail(f"modelo nao carregou: {e}")
        return

    started = time.perf_counter()
    probs = []
    try:
        frame = np.zeros((1, CONTEXT + WINDOW), dtype=np.float32)
        state = np.zeros((2, 1, 128), dtype=np.float32)
        sr = np.array(SAMPLE_RATE, dtype=np.int64)
        for i in range(0, int(audio.shape[0]), WINDOW):
            # Contexto = as 64 últimas amostras da janela anterior (zeros na 1ª).
            frame[0, :CONTEXT] = frame[0, -CONTEXT:]
            frame[0, CONTEXT:] = audio[i : i + WINDOW]
            out, state = session.run(
                None, {"input": frame, "state": state, "sr": sr}
            )
            p = float(out[0][0])
            if p != p:  # NaN não é JSON válido — conta como "sem fala"
                p = 0.0
            probs.append(min(1.0, max(0.0, p)))
    except Exception as e:
        fail(f"inferencia falhou: {e}")
        return

    result = summarize(probs, n / SAMPLE_RATE)
    result["ok"] = True
    result["elapsed_ms"] = int((time.perf_counter() - started) * 1000)
    print(json.dumps(result))


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except BaseException as e:  # nunca lança: qualquer imprevisto vira JSON
        fail(f"erro inesperado: {e}")
