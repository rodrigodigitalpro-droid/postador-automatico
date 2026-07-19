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
import subprocess
import sys
import tempfile
import time
import urllib.request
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
    # 1300 chars: o diagnóstico M-152d (estado do pot server + potlog + tail
    # do log do yt-dlp) precisa caber — truncar mata a parte acionável.
    print(json.dumps({"ok": False, "error": msg[:1300]}))
    sys.exit(0)


# M-152d — server de PO TOKEN (bgutil) como processo EFÊMERO. O YouTube em
# datacenter exige sessão (cookies) + PO token juntos (matriz de evidência no
# MELHORIAS, M-152c); o server Node buildado no container (extensão do
# trigger.config.ts) gera os tokens e o plugin pip os entrega ao yt-dlp.
# Retorna (proc, base_url) — (None, None) quando o server não existe (dev
# local) ou não subiu (o download segue sem token, best-effort).
def start_pot_server(diag: list):
    home = os.environ.get("BGUTIL_SERVER_HOME", "/opt/bgutil/server")
    main_js = os.path.join(home, "build", "main.js")
    if not os.path.isfile(main_js):
        diag.append(f"pot: main.js ausente em {home}")
        return None, None, None
    # M-152d(4) — o 6º run mostrou "server não subiu" SEM motivo (saída ia pro
    # DEVNULL). Agora: node localizado explicitamente + stderr/stdout num temp
    # anexado ao diagnóstico do erro.
    import shutil

    # M-152d(5) — Node 22 dedicado da layer quando existir (o runtime do
    # container é 21 e as deps do bgutil são ESM-only → crash no boot).
    node_bin = os.environ.get("BGUTIL_NODE_BIN", "").strip() or None
    if node_bin and not os.path.isfile(node_bin):
        node_bin = None
    if not node_bin:
        node_bin = shutil.which("node")
    if not node_bin:
        diag.append("pot: node NAO esta no PATH do processo python")
        return None, None, None
    log_fd, log_path = tempfile.mkstemp(suffix=".potlog")
    try:
        proc = subprocess.Popen(
            [node_bin, main_js, "--port", "4416"],
            stdout=log_fd,
            stderr=subprocess.STDOUT,
        )
    except Exception as e:
        os.close(log_fd)
        diag.append(f"pot: Popen falhou: {str(e)[:120]}")
        return None, None, log_path
    finally:
        try:
            os.close(log_fd)
        except Exception:
            pass
    # Poll do /ping em IPv4 E IPv6: no Linux o bind [::] cobre os dois, mas o
    # endereço que RESPONDE varia por stack (no Windows dev só [::1] responde
    # — provado no teste local). Teto de ~45s: o 5º run provou que o cold
    # start do server (canvas/jsdom) em CPU compartilhada passa de 12s.
    for _ in range(90):
        # Crash no boot: sai já com o exit code (o tail do potlog diz o resto).
        rc = proc.poll()
        if rc is not None:
            diag.append(f"pot: server MORREU no boot (exit {rc})")
            return None, None, log_path
        for candidate in ("http://127.0.0.1:4416", "http://[::1]:4416"):
            try:
                with urllib.request.urlopen(candidate + "/ping", timeout=1) as r:
                    if r.status == 200:
                        return proc, candidate, log_path
            except Exception:
                pass
        time.sleep(0.5)
    # Não subiu — mata e segue sem token (o erro do download dirá o resto).
    diag.append("pot: timeout de 45s sem responder ao ping")
    try:
        proc.terminate()
    except Exception:
        pass
    return None, None, log_path


def _tail_file(path, limit=300):
    try:
        with open(path, "r", encoding="utf-8", errors="replace") as f:
            data = f.read()
        return data[-limit:].replace("\n", " | ").strip()
    except Exception:
        return ""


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
        # M-152d(2) — warnings LIGADOS e coletados pelo logger abaixo: o erro
        # final anexa o diagnóstico (server do token subiu? token foi pedido?
        # qual client reclamou?) — 4º run falhou e não dava pra saber o porquê.
        "no_warnings": False,
        "socket_timeout": 30,
        "retries": 2,
        "merge_output_format": "mp4",
        # M-152d(3) — habilita o NODE como runtime do solver de desafios JS
        # (EJS): o yt-dlp só liga o deno por default e o container tem node
        # ("No supported JavaScript runtime could be found" no 5º run).
        # M-152d(5) — aponta pro Node 22 da layer quando existir (o node 21
        # do runtime quebra com deps ESM-only; mesmo motivo do pot server).
        "js_runtimes": {
            "deno": {"path": None},
            "node": {
                "path": (
                    os.environ.get("BGUTIL_NODE_BIN", "").strip() or None
                )
                if os.path.isfile(os.environ.get("BGUTIL_NODE_BIN", "").strip() or "/nonexistent")
                else None
            },
        },
        # M-152d — clients no DEFAULT do yt-dlp: com cookies + PO token do
        # bgutil (server efêmero abaixo), o yt-dlp escolhe o caminho web e o
        # plugin injeta o token onde precisar. Histórico da calibração (matriz
        # completa no MELHORIAS M-152c): web sem token = storyboards; android
        # ignora cookies = bot check em datacenter; "tv" = DRM.
    }

    # M-152d(2) — coletor de mensagens do yt-dlp pro diagnóstico do erro.
    log_tail: list[str] = []

    class _CollectingLogger:
        def _keep(self, m: str) -> None:
            t = str(m).strip()
            if t:
                log_tail.append(t[:200])
                del log_tail[:-12]  # só as últimas 12

        def debug(self, m: str) -> None:
            # mensagens "[debug] " são ruído; as demais (fase de extração,
            # PO token do plugin) interessam.
            if not str(m).startswith("[debug]"):
                self._keep(m)

        def info(self, m: str) -> None:
            self._keep(m)

        def warning(self, m: str) -> None:
            self._keep("WARN: " + str(m))

        def error(self, m: str) -> None:
            self._keep("ERR: " + str(m))

    ydl_opts["logger"] = _CollectingLogger()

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

    # M-152d — sobe o server de PO token (efêmero; morto no finally). base_url
    # dinâmica porque o endereço que responde varia por stack (IPv4/IPv6).
    pot_diag: list = []
    pot_proc, pot_base_url, pot_log_path = start_pot_server(pot_diag)
    if pot_base_url:
        ydl_opts.setdefault("extractor_args", {})["youtubepot-bgutilhttp"] = {
            "base_url": [pot_base_url]
        }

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
        # M-152d(2) — diagnóstico completo no erro: estado do server de PO
        # token + últimas mensagens do yt-dlp (mostra se o token foi pedido
        # e qual client reclamou). Sem isto, cada falha custa um ciclo cego.
        pot_state = pot_base_url or "; ".join(pot_diag) or "?"
        pot_out = _tail_file(pot_log_path) if pot_log_path else ""
        diag = (
            f" || pot={pot_state}"
            + (f" | potlog: {pot_out}" if pot_out else "")
            + " | log: "
            + " ;; ".join(log_tail[-6:])
        )
        fail(f"download falhou: {msg}{diag}")
        return
    finally:
        if cookies_path:
            try:
                os.unlink(cookies_path)
            except Exception:
                pass
        # M-152d — o server de PO token morre junto com o download.
        if pot_proc:
            try:
                pot_proc.terminate()
                pot_proc.wait(timeout=5)
            except Exception:
                pass
        if pot_log_path:
            try:
                os.unlink(pot_log_path)
            except Exception:
                pass

    print(json.dumps({"ok": True, "path": out_path}))


if __name__ == "__main__":
    main()
