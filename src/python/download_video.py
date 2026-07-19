"""
download_video.py — M-152: baixa um vídeo curto (YouTube Short do radar) via
yt-dlp pro caminho pedido. Contrato igual ao generate_image.py: JSON em
argv[1], resultado em stdout como JSON {"ok": bool, "path"?: str, "error"?: str}.

Guardas:
  - só URLs http(s) de hosts do YouTube (o radar só emite youtube.com/watch);
  - formato mp4 <=1080p, teto de 200MB (o assemble tem o mesmo teto no fetch);
  - qualquer erro vira {"ok": false, "error": ...} — o chamador decide o fluxo
    (o candidato vira 'failed' com motivo claro; NUNCA stacktrace cru).

HONESTIDADE OPERACIONAL: o YouTube às vezes bloqueia download de IPs de
datacenter (bot check). Quando isso acontecer o erro do yt-dlp desce no campo
"error" e o card do radar mostra o motivo — não é bug do Postador.
"""

import base64
import json
import os
import sys
import tempfile
from urllib.parse import urlparse

ALLOWED_HOSTS = (
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "youtu.be",
    "music.youtube.com",
)

MAX_BYTES = 200 * 1024 * 1024


def fail(msg: str) -> None:
    print(json.dumps({"ok": False, "error": msg[:400]}))
    sys.exit(0)


def main() -> None:
    if len(sys.argv) < 2:
        fail("args ausentes")
    try:
        args = json.loads(sys.argv[1])
    except Exception:
        fail("args nao sao JSON")
        return

    url = str(args.get("url") or "")
    out_path = str(args.get("out_path") or "")
    if not url or not out_path:
        fail("url/out_path obrigatorios")

    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https"):
        fail(f"protocolo proibido: {parsed.scheme}")
    host = (parsed.hostname or "").lower()
    if host not in ALLOWED_HOSTS:
        fail(f"host nao permitido: {host}")

    try:
        import yt_dlp  # instalado via requirements.txt (pythonExtension)
    except Exception as e:  # pragma: no cover
        fail(f"yt-dlp indisponivel no container: {e}")
        return

    ydl_opts = {
        # M-152c — cascata PERMISSIVA. Caso real (19/07, Neymar xZpEwuOGuqs):
        # localmente o vídeo tinha TODOS os formatos (h264+m4a inclusive), mas
        # o container recebeu um conjunto REDUZIDO do YouTube (datacenter +
        # sessão) e a cascata antiga — presa a mp4 nos degraus úteis — morreu
        # com "Requested format is not available". Preferimos mp4/h264, mas
        # aceitamos QUALQUER formato baixável (vp9/av1/webm): o reel builder
        # re-processa com ffmpeg de toda forma (inclusive transcode WebM M-150).
        "format": (
            "bv*[height<=1080][ext=mp4]+ba[ext=m4a]"
            "/bv*[height<=1080]+ba"
            "/b[height<=1080]"
            "/bv*+ba/b"
        ),
        "outtmpl": out_path,
        "max_filesize": MAX_BYTES,
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "socket_timeout": 30,
        "retries": 2,
        "merge_output_format": "mp4",
        # M-152c(2) — diagnóstico empírico (19/07, 3 rodadas locais + 2 runs):
        # clients WEB exigem PO token (sem ele: só storyboards → "Requested
        # format is not available"); com cookiefile presente o yt-dlp PREFERE
        # web → beco. Clients ANDROID ignoram cookies e servem formatos SEM
        # PO token (android_vr = o que o default usa e entrega 1080p local;
        # android = fallback com o 18 combinado 360p). NÃO usar "tv" (serve
        # stream com DRM — provado local). Se o IP do container levar bot
        # check no fluxo android, o diagnóstico abaixo mostra — aí a saída é
        # infra de PO token (bgutil provider, decisão à parte).
        "extractor_args": {
            "youtube": {
                "player_client": ["android_vr", "android", "web_safari", "web"]
            }
        },
    }

    # M-152b — o YouTube bloqueia download de IP de datacenter sem sessão
    # ("Sign in to confirm you're not a bot" — caso real 18/07). Env OPCIONAL
    # YTDLP_COOKIES_B64 = cookies.txt (formato Netscape) em base64, exportado
    # de um navegador logado. Presente → escreve num temp e passa ao yt-dlp.
    cookies_path = None
    cookies_b64 = os.environ.get("YTDLP_COOKIES_B64", "").strip()
    if cookies_b64:
        try:
            raw = base64.b64decode(cookies_b64)
            fd, cookies_path = tempfile.mkstemp(suffix=".txt")
            with os.fdopen(fd, "wb") as f:
                f.write(raw)
            ydl_opts["cookiefile"] = cookies_path
        except Exception:
            cookies_path = None  # cookies quebrados → segue sem (best-effort)

    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            ydl.download([url])
    except Exception as e:
        msg = str(e)
        # M-152c — diagnóstico ACIONÁVEL: se nem a cascata permissiva casou, o
        # YouTube serviu um conjunto estranho — lista os format_ids recebidos
        # no erro (o card do radar mostra; a próxima iteração calibra por dado
        # real em vez de palpite).
        if "Requested format is not available" in msg:
            try:
                probe_opts = dict(ydl_opts)
                probe_opts.pop("format", None)
                with yt_dlp.YoutubeDL(probe_opts) as probe:
                    info = probe.extract_info(url, download=False)
                ids = [
                    str(f.get("format_id"))
                    for f in (info.get("formats") or [])
                ][:20]
                msg += f" | formatos servidos ao container: {','.join(ids) or '(nenhum)'}"
            except Exception as probe_err:
                # M-152c(2) — o probe TAMBÉM pode ser barrado (2ª chamada
                # rápida em datacenter); o motivo entra no erro em vez de
                # sumir (1º teste falhou mudo e custou um ciclo de deploy).
                msg += f" | probe de formatos falhou: {str(probe_err)[:150]}"
        fail(f"download falhou: {msg}")
        return
    finally:
        if cookies_path:
            try:
                os.unlink(cookies_path)
            except Exception:
                pass

    print(json.dumps({"ok": True, "path": out_path}))


if __name__ == "__main__":
    main()
