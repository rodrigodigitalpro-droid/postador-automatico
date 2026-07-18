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
        # mp4 progressivo até 1080p (o Short é <=60s; ffmpeg do container faz
        # merge quando vier separado — a extensão ffmpeg() já o instala).
        "format": "bv*[height<=1080][ext=mp4]+ba[ext=m4a]/b[height<=1080][ext=mp4]/b[height<=1080]",
        "outtmpl": out_path,
        "max_filesize": MAX_BYTES,
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "socket_timeout": 30,
        "retries": 2,
        "merge_output_format": "mp4",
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
        fail(f"download falhou: {e}")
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
