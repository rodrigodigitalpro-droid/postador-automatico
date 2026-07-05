"""Provas visuais do M-110 (prova documental) — renders offline do generate_image.py.

Gera PNGs em _proofs_m110/ usando o slide sintético de PROVA (proof_slide) com
dados fake REALISTAS (publisher "Reuters", manchete real de exemplo, url reuters.com/...).
Sem rede, sem cota — o orquestrador VÊ os PNGs pra conferir o layout:

  a_prova_com_data.png    — card completo (publisher + manchete serif + data + url) + chip com avatar
  b_prova_url_longa.png   — url longa (testa o encurtamento/truncamento) + sem data
  c_prova_sem_avatar.png  — sem avatar (chip cai no losango+@handle) + manchete curta

Reusa o avatar fake do harness M-107 (evita duplicar asset). Se a manchete
estourar o card ou a url vazar, corrija o layout ANTES de responder.
"""
import subprocess, sys, base64, json, os

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SCRIPT = os.path.join(ROOT, "src", "python", "generate_image.py")

# Reusa o avatar fake do M-107 (mesmo padrão de asset local).
FAKE_AVATAR = os.path.join(ROOT, "_proofs_m107", "_fake_avatar.png")

BASE = {
    "width": 1080,
    "height": 1080,
    "niche": "inteligencia artificial",
    "instagram_handle": "@inteligenciafelix",
    "template": "dramatic",
    "author_name": "Rodrigo Felix",
    "avatar_path": FAKE_AVATAR,
    # slide_number/total_slides são irrelevantes p/ o render de prova (a flag
    # proof_slide curto-circuita o roteamento posicional); só descritivos.
    "slide_number": 2,
    "total_slides": 7,
}

CASES = [
    (
        "a_prova_com_data.png",
        {
            **BASE,
            "text": "__PROOF__",
            "proof_slide": {
                "publisher": "Reuters",
                "headline": "OpenAI lanca GPT-5.5 com raciocinio em tempo real e custo menor",
                "dateISO": "2026-07-03",
                "url": "https://www.reuters.com/technology/openai-gpt-55-launch-2026-07-03/",
            },
        },
    ),
    (
        "b_prova_url_longa.png",
        {
            **BASE,
            "text": "__PROOF__",
            "proof_slide": {
                "publisher": "The Verge",
                "headline": "Google Gemini agora roda agentes que executam tarefas no seu computador",
                "url": "https://www.theverge.com/2026/7/2/google-gemini-computer-use-agents-launch-hands-on-first-impressions-review",
            },
        },
    ),
    (
        "c_prova_sem_avatar.png",
        {
            **BASE,
            "avatar_path": None,
            "author_name": "",
            "text": "__PROOF__",
            "proof_slide": {
                "publisher": "Fortune",
                "headline": "IA ja responde por 30% do codigo novo nas big techs",
                "dateISO": "2026-06-28",
                "url": "https://fortune.com/2026/06/28/ai-generated-code-big-tech/",
            },
        },
    ),
]

fail = 0
for name, payload in CASES:
    out = os.path.join(HERE, name)
    res = subprocess.run(
        [sys.executable, SCRIPT, json.dumps(payload)],
        capture_output=True, text=True,
    )
    if res.returncode != 0 or not res.stdout.strip():
        print(f"FAIL {name}\n{res.stderr}", file=sys.stderr)
        fail += 1
        continue
    data = base64.b64decode(res.stdout.strip())
    with open(out, "wb") as f:
        f.write(data)
    print(f"OK {name} ({len(data)} bytes)")
    if res.stderr.strip():
        print(f"  [stderr] {res.stderr.strip()[:300]}")

sys.exit(1 if fail else 0)
