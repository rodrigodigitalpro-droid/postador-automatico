# Renderiza um card "thread" de teste (nome longo + foto) e salva PNG, pra
# validar o fix de formatação (nome não colide com o menu + pontos centralizados).
import subprocess, sys, json, base64, os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SCRIPT = os.path.join(ROOT, "src", "python", "generate_image.py")
OUT = r"C:/Users/RODRIG~1/AppData/Local/Temp/reel-qa/thread_card_test.png"

# foto opcional pra testar o slot de imagem (reusa um b-roll qualquer existente)
bg = r"C:/Users/Rodrigo Felix/Desktop/reel-teste/avatar-broll/1_canva.png"
args = {
    "template": "thread",
    "nicho": "inteligência artificial",
    "text": "Na corrida do ouro, muita gente quebrou tentando achar ouro. Mas quem vendia pá, bota e comida.. **ganhava com todo mundo.**",
    "slide_number": 2,
    "author_name": "Rodrigo Felix | IA sem complicação",
    "instagram_handle": "inteligenciafelix",
    "slide_number": 1,
    "total_slides": 7,
}
if os.path.exists(bg):
    args["background_path"] = bg

r = subprocess.run([sys.executable, SCRIPT, json.dumps(args)], capture_output=True, text=True)
if r.returncode != 0 or not r.stdout.strip():
    print("ERRO:", r.stderr[:600])
    sys.exit(1)
with open(OUT, "wb") as f:
    f.write(base64.b64decode(r.stdout.strip()))
print("OK", OUT, os.path.getsize(OUT), "bytes")
if r.stderr.strip():
    print("stderr:", r.stderr[:300])
