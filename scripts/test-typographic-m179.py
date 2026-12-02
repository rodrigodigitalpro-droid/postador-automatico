# M-179 — TESTE do template TIPOGRÁFICO (morte ao tutorial ilustrado).
#
# A suíte oficial é vitest (TS); o render Pillow é Python, então este gate vive
# como script da casa (mesmo padrão de scripts/test-thread-card.py). Ele valida a
# regra (d) da reforma: a VARIAÇÃO DE COMPOSIÇÃO é DETERMINÍSTICA por seed
# (mesmo post → mesma arte; posts diferentes → composições variando, matando o
# "template repetido de Canva"). Também confere que os 4 tipos de slide renderizam
# um PNG válido (capa/miolo/recap/CTA) sem estourar.
#
# Uso: python scripts/test-typographic-m179.py   (exit 0 = OK, 1 = falhou)
import os
import sys
import json
import base64
import subprocess

# Windows dev: o console cai em cp1252 e quebra na seta "→"/acentos dos logs.
# Força UTF-8 no stdout/stderr (no-op em Linux/Trigger.dev, que já é UTF-8).
try:
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
except Exception:
    pass

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "src", "python"))
import generate_image as g  # noqa: E402

SCRIPT = os.path.join(ROOT, "src", "python", "generate_image.py")

failures = []


def check(cond, msg):
    if not cond:
        failures.append(msg)
        print(f"[FAIL] {msg}")
    else:
        print(f"[ok]   {msg}")


# ── (d1) DETERMINISMO: o mesmo texto SEMPRE dá o mesmo seed e a mesma composição.
t = "3 IAS QUE FAZEM SEU TRABALHO DE GRAÇA"
seed_a = g._typographic_seed(t)
seed_b = g._typographic_seed(t)
check(seed_a == seed_b, "seed é determinístico (mesmo texto → mesmo seed)")
comp_a = g._typographic_composition(seed_a)
comp_b = g._typographic_composition(seed_b)
check(comp_a == comp_b, "composição é determinística (mesmo seed → mesma composição)")

# seed NÃO usa hash() nativo (que é randomizado por processo): reproduz em prod.
check(isinstance(seed_a, int) and seed_a >= 0, "seed é inteiro estável (sha256, não hash() nativo)")

# ── (d2) VARIAÇÃO: textos diferentes produzem FAMÍLIAS de composição diferentes.
themes = [
    "3 IAS QUE FAZEM SEU TRABALHO DE GRAÇA",
    "O ERRO QUE TRAVA SUA IA",
    "PARE DE PAGAR POR CHATGPT PLUS",
    "5 PROMPTS QUE MUDAM TUDO",
    "A IA QUE NINGUEM TE CONTOU",
    "SEU CONCORRENTE JA USA ISSO",
    "O FIM DO GOOGLE COMECOU",
    "VOCE ESTA USANDO IA ERRADO",
]
families = set()
for th in themes:
    c = g._typographic_composition(g._typographic_seed(th))
    families.add((c["align"], c["anchor"], c["accent"], c["bar"]))
check(len(families) >= 2, f"composições VARIAM entre posts (famílias distintas: {len(families)})")

# a composição só assume valores do CONTRATO (nunca lixo).
for th in themes:
    c = g._typographic_composition(g._typographic_seed(th))
    check(c["align"] in ("left", "center"), f"align válido p/ '{th[:20]}'")
    check(c["anchor"] in ("bottom", "center", "top"), f"anchor válido p/ '{th[:20]}'")
    check(c["accent"] in (g.NEBULA_CYAN, g.NEBULA_VIOLET), f"accent é ciano OU violeta p/ '{th[:20]}'")
    check(isinstance(c["bar"], bool), f"bar é bool p/ '{th[:20]}'")


# ── (d3) RENDER: os 4 tipos de slide produzem PNG válido (magic bytes) e não vazio.
def render(text, sn, ts, seed_text):
    args = {
        "text": text, "width": 1080, "height": 1080,
        "niche": "inteligencia artificial", "instagram_handle": "postador.ai",
        "slide_number": sn, "total_slides": ts, "template": "typographic",
        "author_name": "Rodrigo Felix", "_comp_seed_text": seed_text,
    }
    r = subprocess.run([sys.executable, SCRIPT, json.dumps(args)],
                       capture_output=True, text=True)
    if r.returncode != 0 or not r.stdout.strip():
        return None, r.stderr[:300]
    return base64.b64decode(r.stdout.strip()), None


seed_text = themes[0]
PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
for name, text, sn, ts in [
    ("capa", themes[0], 1, 6),
    ("miolo", "NotebookLM::resume qualquer PDF em segundos", 3, 6),
    ("recap", "3 ferramentas gratis fazem o mesmo. Salva pra nao esquecer.", 5, 6),
    ("cta", "Qual voce testa primeiro?::COMENTA::posto IA todo dia", 6, 6),
]:
    png, err = render(text, sn, ts, seed_text)
    check(png is not None, f"slide '{name}' renderizou ({err or ''})")
    if png is not None:
        check(png.startswith(PNG_MAGIC) and len(png) > 5000,
              f"slide '{name}' é PNG válido não-vazio ({len(png)} bytes)")

# ── determinismo do RENDER: mesmo slide, 2 execuções → bytes idênticos.
png1, _ = render(themes[0], 1, 6, seed_text)
png2, _ = render(themes[0], 1, 6, seed_text)
check(png1 is not None and png1 == png2, "render é determinístico (2 execuções → bytes idênticos)")


# ── M-236 — overlay do tweet-reel: TODA a tinta dentro da área segura do Reels
# (nada acima de y=230 nem abaixo de y=1440; 230 px livres à direita). Mede o
# bounding box do canal ALPHA (o PNG é transparente fora do texto/avatar/chip).
def _ink_bbox(args):
    img = g.render_tweet_overlay(args, 1080, 1920, g.select_palette("inteligencia artificial"))
    return img.getchannel("A").getbbox()


_longa = ("Essa ferramenta de inteligência artificial gerou um comercial inteiro "
          "em minutos e ninguém percebeu que nada daquilo foi filmado de verdade")
for label, extra in [
    ("card + gancho curto", {"phrase": "Isso foi 100% feito por IA", "tweet_card": True}),
    ("card + frase longa", {"phrase": _longa, "tweet_card": True}),
    ("frase pura", {"phrase": "Ninguém percebeu que era IA", "tweet_card": False}),
    ("nome comprido", {"phrase": _longa, "tweet_card": True,
                       "author_name": "Rodrigo Felix Inteligência Artificial Aplicada"}),
]:
    args = {"author_name": "Rodrigo Felix", "instagram_handle": "postador.ai",
            "avatar_path": None, "show_read_caption": True}
    args.update(extra)
    bb = _ink_bbox(args)
    check(bb is not None, f"overlay '{label}' tem tinta")
    if bb is not None:
        x0, y0, x1, y1 = bb
        check(y0 >= g.TWEET_OVERLAY_SAFE_TOP and y1 <= g.TWEET_OVERLAY_SAFE_BOTTOM
              and x1 <= 1080 - g.TWEET_OVERLAY_SAFE_RIGHT_FREE and x0 >= 0,
              f"overlay '{label}' dentro da área segura (bbox={bb})")


# ── Fase 14 (3a) — geometria v2 (TWEET_REEL_LAYOUT=v2): a legenda desceu para
# baixo do vídeo e o vídeo começa logo abaixo da faixa do título, que termina
# em title_bottom (TITULO_BASE_V2 de src/media/tweet-reel-layout.ts). Toda a
# tinta do overlay fica acima dela e dentro da área segura; a montagem v2 manda
# show_read_caption=False.
TITULO_BASE_V2 = 612
for label, extra in [
    ("v2: card + gancho curto", {"phrase": "Isso foi 100% feito por IA", "tweet_card": True}),
    ("v2: card + gancho de 9 palavras",
     {"phrase": "Robô humanoide dobra roupa sozinho em demonstração ao vivo", "tweet_card": True}),
    ("v2: card + frase longa", {"phrase": _longa, "tweet_card": True}),
    ("v2: frase pura", {"phrase": "Ninguém percebeu que era IA", "tweet_card": False}),
    ("v2: com o chip", {"phrase": "Isso foi 100% feito por IA", "tweet_card": True,
                        "show_read_caption": True}),
]:
    args = {"author_name": "Rodrigo Felix", "instagram_handle": "postador.ai",
            "avatar_path": None, "show_read_caption": False, "title_bottom": TITULO_BASE_V2}
    args.update(extra)
    bb = _ink_bbox(args)
    check(bb is not None, f"overlay '{label}' tem tinta")
    if bb is not None:
        x0, y0, x1, y1 = bb
        check(y0 >= g.TWEET_OVERLAY_SAFE_TOP and y1 <= TITULO_BASE_V2
              and x1 <= 1080 - g.TWEET_OVERLAY_SAFE_RIGHT_FREE and x0 >= 0,
              f"overlay '{label}' acima da base do título v2 ({TITULO_BASE_V2}) e na área segura (bbox={bb})")

# Revisão do 3a — a frase manual do /radar chega a 280 caracteres (limite do
# painel). No piso de 30 px do fit_text a última linha passava da base da faixa
# (tinta até y=655; em caixa alta, 695) e caía em cima do vídeo, que começa em
# y=628. Na v2 a frase encolhe até 22 px e, no limite (palavras largas demais),
# as linhas que sobram saem e a última fecha com reticências.
_280 = ("Essa ferramenta de inteligência artificial gerou um comercial inteiro em minutos "
        "e ninguém percebeu que nada daquilo foi filmado de verdade, e agora todo mundo quer "
        "saber como isso foi feito sem câmera nenhuma e sem atores, só com um prompt e alguns "
        "minutos de espera na frente do computador, e o resultado ficou melhor que muita "
        "produção cara de agência grande de publicidade")[:280]
check(len(_280) == 280, "frase de 280 caracteres (o teto do painel /radar)")
for label, extra in [
    ("v2: card + frase de 280 caracteres", {"phrase": _280}),
    ("v2: card + 280 caracteres em caixa alta", {"phrase": _280.upper()}),
    ("v2: card + palavras largas demais (corte com reticências)",
     {"phrase": " ".join(["WMWMWMW"] * 35)}),
]:
    args = {"author_name": "Rodrigo Felix", "instagram_handle": "postador.ai",
            "avatar_path": None, "show_read_caption": False, "title_bottom": TITULO_BASE_V2,
            "tweet_card": True}
    args.update(extra)
    bb = _ink_bbox(args)
    check(bb is not None, f"overlay '{label}' tem tinta")
    if bb is not None:
        x0, y0, x1, y1 = bb
        check(y0 >= g.TWEET_OVERLAY_SAFE_TOP and y1 <= TITULO_BASE_V2
              and x1 <= 1080 - g.TWEET_OVERLAY_SAFE_RIGHT_FREE and x0 >= 0,
              f"overlay '{label}' acima da base do título v2 ({TITULO_BASE_V2}) e na área segura (bbox={bb})")

# A frase real mais longa cabe inteira no piso (sem corte): 280 caracteres em
# caixa alta, na faixa do card (de y=386 a 612, 776 px de largura útil).
_fonte, _linhas, _lh = g.fit_text(_280.upper(), 776, TITULO_BASE_V2 - 386, 66,
                                  loader=lambda sz: g.load_inter(sz, 700),
                                  min_size=g.TWEET_OVERLAY_V2_MIN_PHRASE)
check(_lh * len(_linhas) <= TITULO_BASE_V2 - 386
      and " ".join(_linhas).split() == _280.upper().split(),
      f"280 caracteres em caixa alta cabem inteiros no piso v2 ({len(_linhas)} linhas de {_lh} px)")
# O corte: fica com as linhas que cabem e a última fecha com reticências.
_f22 = g.load_inter(22, 700)
check(g._cut_lines_with_ellipsis(["uma linha", "outra linha", "a terceira"], _f22, 776, 2)
      == ["uma linha", "outra linha…"], "corte com reticências fica com as linhas que cabem")
check(g._cut_lines_with_ellipsis(["W" * 60, "sobra"], _f22, 300, 1) == ["…"],
      "corte com reticências nunca passa da largura (palavra larga demais vira só '…')")
check(g._cut_lines_with_ellipsis(["linha única"], _f22, 776, 0) == ["linha única"],
      "sem linha a mais, nada é cortado nem ganha reticências")

# Sem title_bottom (o default, TWEET_REEL_LAYOUT=v1), o overlay é o de antes:
# a chave ausente e a chave nula dão o MESMO PNG.
_v1 = {"author_name": "Rodrigo Felix", "instagram_handle": "postador.ai", "avatar_path": None,
       "show_read_caption": True, "phrase": _longa, "tweet_card": True}
_paleta = g.select_palette("inteligencia artificial")
check(g.render_tweet_overlay(_v1, 1080, 1920, _paleta).tobytes()
      == g.render_tweet_overlay(dict(_v1, title_bottom=None), 1080, 1920, _paleta).tobytes(),
      "overlay sem title_bottom = o de antes (chave ausente ou nula, mesmo PNG)")


# ── Fase 14 (3b) — TÍTULO GRANDE (overlay_v2, geometria v2): o gancho de 3 a 8
# palavras sai em 80–88 px e até 3 linhas, com avatar e @ pequenos, sem o chip.
# A tinta fica entre y=230 e a base que o script devolve (≤ 612) e à esquerda de
# x=850; a base devolvida é a da tinta (o vídeo sobe até ela).
def _v2(extra):
    args = {"author_name": "Rodrigo Felix", "instagram_handle": "postador.ai",
            "avatar_path": None, "show_read_caption": False,
            "title_bottom": TITULO_BASE_V2, "tweet_card": True}
    args.update(extra)
    img, base = g.render_tweet_overlay_v2(args, 1080, 1920, _paleta)
    return img.getchannel("A").getbbox(), base


_GANCHOS = [
    ("curto", "Robô dobra roupa sozinho"),
    ("médio com número", "Kling 3 faz vídeos de 15 segundos"),
    ("3 linhas", "Robô humanoide dobra roupa sozinho em demonstração ao vivo"),
    ("com número e nome", "A Figure ensinou o robô a lavar louça em 2 dias"),
    ("pergunta", "Você deixaria um robô cuidar da sua casa?"),
    ("8 palavras largas", "Montadora mostra máquinas trabalhando madrugada adentro sem operários"),
]
for label, frase in _GANCHOS:
    bb, base = _v2({"phrase": frase})
    check(bb is not None and 230 <= bb[1] and bb[3] <= base <= TITULO_BASE_V2
          and bb[2] <= 1080 - g.TWEET_OVERLAY_SAFE_RIGHT_FREE and bb[0] >= 0,
          f"título grande '{label}': tinta entre y=230 e a base devolvida ({base} ≤ 612), "
          f"à esquerda de x=850 (bbox={bb})")
    check(bb is not None and base - bb[3] <= 2,
          f"título grande '{label}': a base devolvida é a da tinta (base={base}, tinta até {bb and bb[3]})")
    # a fonte e as linhas, pela mesma conta do render (faixa de y=306 a 612)
    _f, _linhas, _lh, _grande = g._tweet_overlay_v2_phrase(frase, 776, TITULO_BASE_V2 - 306, 1.0, 2)
    check(_grande and len(_linhas) <= 3 and _f.size >= g.TWEET_OVERLAY_V2_PHRASE_BIG_MIN,
          f"título grande '{label}': {len(_linhas)} linha(s) de {_f.size} px (até 3, de 48 a 88)")

_f, _linhas, _lh, _ = g._tweet_overlay_v2_phrase("Robô dobra roupa sozinho", 776, 306, 1.0, 2)
check(_f.size == 88 and len(_linhas) == 2, f"gancho curto no alvo: 88 px, 2 linhas ({_f.size} px, {len(_linhas)})")

# Linhas equilibradas: nenhuma palavra sozinha na última linha do título (a
# conferência visual de 02/12 mostrou "Jogo de carro / infinito no Claude /
# Sonnet") e nenhuma linha passa da largura útil. Revisão do 3b: nem no meio
# nem no fim — a menor largura deixava "IA cria música / a partir de /
# relâmpagos" e "Gemini 4 Neon / criou / fliperama retrô" (gancho real do
# e316969e); a largura é a da tinta.
for _frase in ["Jogo de carro infinito no Claude Sonnet", "Robô dobra roupa sozinho",
               "Embo capta 110 milhões de dólares para robôs",
               "Seedance 2.5 faz vídeo em 4K no CapCut",
               "IA cria música a partir de relâmpagos",
               "Gemini 4 Neon criou fliperama retrô"] + [fr for _, fr in _GANCHOS]:
    _f, _linhas, _lh, _grande = g._tweet_overlay_v2_phrase(_frase, 776, 306, 1.0, 2)
    check(_grande and all(len(l.split()) >= 2 for l in _linhas)
          and max(_f.getbbox(l)[2] for l in _linhas) <= 776
          and " ".join(_linhas).split() == _frase.split(),
          f"título equilibrado, sem palavra sozinha em linha nenhuma: {_linhas} ({_f.size} px)")
_f80 = g.load_inter(80, 700)
_linhas = g._balance_lines("IA cria música a partir de relâmpagos", _f80, 776, 3)
check(_linhas == ["IA cria música", "a partir", "de relâmpagos"],
      f"equilíbrio com a última palavra mais larga: {_linhas}")
# Palavra que só cabe sozinha continua sozinha (sem passar da largura).
_f, _linhas, _lh, _ = g._tweet_overlay_v2_phrase("Robô computacionalmente esperto", 776, 306, 1.0, 2)
check(len(_linhas) == 3 and max(_f.getbbox(l)[2] for l in _linhas) <= 776,
      f"palavra que só cabe sozinha fica sozinha, dentro da largura: {_linhas} ({_f.size} px)")
check(g._balance_lines("uma frase qualquer", g.load_inter(88, 700), 776, 1)
      == g.wrap_text("uma frase qualquer", g.load_inter(88, 700), 776),
      "linha única não é mexida pelo equilíbrio")
_f, _linhas, _lh, _ = g._tweet_overlay_v2_phrase("A Figure ensinou o robô a lavar louça em 2 dias",
                                                 776, 306, 1.0, 2)
check(_f.size >= 80 and len(_linhas) == 3, f"gancho de 3 linhas na faixa do alvo: {_f.size} px (≥ 80)")

# Frase longa (a manual do /radar chega a 280 caracteres) e as bordas da régua
# do 3a: nunca passa da base, nem quando corta com reticências.
for label, extra in [
    ("280 caracteres", {"phrase": _280}),
    ("280 caracteres em caixa alta", {"phrase": _280.upper()}),
    ("palavras largas demais", {"phrase": " ".join(["WMWMWMW"] * 35)}),
    ("frase pura (sem card)", {"phrase": "Robô dobra roupa sozinho", "tweet_card": False}),
    ("nome e @ compridos", {"phrase": "Robô dobra roupa sozinho",
                            "author_name": "Rodrigo Felix Inteligência Artificial Aplicada e Mais",
                            "instagram_handle": "postador.automatico.inteligencia.artificial"}),
    ("faixa mais baixa (title_bottom 560)", {"phrase": _longa, "title_bottom": 560}),
]:
    bb, base = _v2(extra)
    limite = extra.get("title_bottom", TITULO_BASE_V2)
    check(bb is not None and 230 <= bb[1] and bb[3] <= base <= limite
          and bb[2] <= 1080 - g.TWEET_OVERLAY_SAFE_RIGHT_FREE and bb[0] >= 0,
          f"título grande '{label}': dentro da faixa até {limite} e da área segura (bbox={bb}, base={base})")

# A frase pura fica centrada na largura útil (de 72 a 850).
bb, _ = _v2({"phrase": "Robô dobra roupa sozinho", "tweet_card": False})
check(bb is not None and abs((bb[0] + bb[2]) / 2 - (72 + 848) / 2) <= 6,
      f"frase pura centrada na largura útil (bbox={bb})")
# Revisão do 3b — palavra longa: um tamanho só vale se nenhuma linha passar da
# largura útil. "neurodegenerativas" (de uma frase real da descoberta, a do
# GPT-Rosalind) em 80 px tinha 794 px e a tinta ia até x=865; "Inacreditavelmente"
# em 88 px, até x=905. O link colado na frase manual (nem no piso cabe) fecha
# com reticências.
_ROSALIND = ("OpenAI revela como sua ferramenta GPT-Rosalind impulsiona a descoberta de "
             "medicamentos, oferecendo novas pistas para tratar doenças neurodegenerativas em minutos.")
_LINK = "Veja em https://exemplo.com/" + "a" * 90
for label, frase in [
    ("neurodegenerativas", "IA acha remédio para doenças neurodegenerativas"),
    ("computacionalmente", "Robô computacionalmente esperto"),
    ("inacreditavelmente", "Inacreditavelmente rápido robô"),
    ("frase real da descoberta", _ROSALIND),
    ("link sem espaço", _LINK),
]:
    for card in [True, False]:
        bb, base = _v2({"phrase": frase, "tweet_card": card})
        check(bb is not None and bb[2] <= 1080 - g.TWEET_OVERLAY_SAFE_RIGHT_FREE
              and 230 <= bb[1] and bb[3] <= base <= TITULO_BASE_V2 and bb[0] >= 0,
              f"palavra longa '{label}' ({'card' if card else 'frase pura'}): tinta à esquerda de "
              f"x=850 e dentro da faixa (bbox={bb}, base={base})")
for frase in ["IA acha remédio para doenças neurodegenerativas", "Inacreditavelmente rápido robô"]:
    _f, _linhas, _lh, _grande = g._tweet_overlay_v2_phrase(frase, 776, 306, 1.0, 2)
    check(_grande and max(_f.getbbox(l)[2] for l in _linhas) <= 776
          and " ".join(_linhas).split() == frase.split(),
          f"palavra longa no título grande: a fonte desce até caber ({_linhas}, {_f.size} px)")
_f, _linhas, _lh, _ = g._tweet_overlay_v2_phrase(_LINK, 776, 306, 1.0, 2)
check(_linhas[-1].endswith("…") and max(_f.getbbox(l)[2] for l in _linhas) <= 776,
      f"link que nem no piso cabe fecha com reticências ({_linhas[-1][-12:]!r}, {_f.size} px)")
# O fit_text de sempre (sem fit_width) continua medindo só altura e linhas.
_args_fit = ("IA acha remédio para doenças neurodegenerativas", 776, 306, 88)
_fit_kw = dict(loader=lambda sz: g.load_inter(sz, 700), min_size=48, leading=1.08, max_lines=3)
check(g.fit_text(*_args_fit, **_fit_kw)[0].size == 80
      and g.fit_text(*_args_fit, fit_width=True, **_fit_kw)[0].size == 76,
      "fit_text sem fit_width é o de sempre (80 px); com fit_width, desce até caber (76 px)")

# Revisão do 3b — nome com maiúscula acentuada: a tinta do cabeçalho começava em
# y=226 ("Ângela Ávila"), acima da área segura; agora começa no topo.
for _nome in ["Ângela Ávila", "Érico Ítalo Ômega", "ÁÂÃÉÊÍÓÔÕÚ"]:
    bb, base = _v2({"phrase": "Robô dobra roupa sozinho", "author_name": _nome})
    check(bb is not None and bb[1] >= 230 and bb[2] <= 1080 - g.TWEET_OVERLAY_SAFE_RIGHT_FREE,
          f"nome com maiúscula acentuada '{_nome}': tinta a partir de y=230 (bbox={bb})")

# Sem frase, a base é a do cabeçalho (o avatar termina em y=286).
_, base = _v2({"phrase": ""})
check(base == 286, f"sem frase, a base é a do cabeçalho ({base})")

# Pela CLI: com overlay_v2, JSON com o PNG e a base; sem, o base64 de sempre.
_cli = {"tweet_overlay": True, "width": 1080, "height": 1920, "niche": "inteligencia artificial",
        "author_name": "Rodrigo Felix", "instagram_handle": "postador.ai", "avatar_path": None,
        "phrase": "Robô dobra roupa sozinho", "show_read_caption": False, "tweet_card": True,
        "title_bottom": TITULO_BASE_V2}
_r = subprocess.run([sys.executable, SCRIPT, json.dumps(dict(_cli, overlay_v2=True))],
                    capture_output=True, text=True)
try:
    _saida = json.loads(_r.stdout)
    _png = base64.b64decode(_saida["png"])
    check(_png.startswith(PNG_MAGIC) and isinstance(_saida["title_bottom"], int)
          and 230 < _saida["title_bottom"] <= TITULO_BASE_V2,
          f"CLI com overlay_v2: JSON com o PNG e a base ({_saida['title_bottom']})")
except Exception as e:  # noqa: BLE001
    check(False, f"CLI com overlay_v2 devolve JSON legível ({e}; stderr={_r.stderr[:200]})")
_r = subprocess.run([sys.executable, SCRIPT, json.dumps(_cli)], capture_output=True, text=True)
check(_r.returncode == 0 and base64.b64decode(_r.stdout.strip()).startswith(PNG_MAGIC),
      "CLI sem overlay_v2: o base64 de sempre (caminho do 3a)")

if failures:
    print(f"\n{len(failures)} FALHA(S)")
    sys.exit(1)
print("\nTODOS OS CHECKS PASSARAM (M-179 typographic)")
