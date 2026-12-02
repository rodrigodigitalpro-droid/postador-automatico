"""
generate_image.py — Gera imagem PNG PREMIUM com Pillow para Postador Automático.

Uso: python generate_image.py '<JSON>'

JSON campos (CONTRATO — não alterar nomes/semântica):
  text             (str)        Texto principal da imagem (obrigatório)
  width            (int)        Largura em px (default: 1080)
  height           (int)        Altura em px (default: 1080)
  niche            (str)        Nicho do cliente — seleciona paleta de cores
  instagram_handle (str|null)   Handle do Instagram para rodapé (opcional)
  slide_number     (int|null)   Número do slide no carrossel (opcional)
  total_slides     (int|null)   Total de slides no carrossel (opcional)
  background_path  (str|null)   Caminho de imagem de fundo gerada por IA (OPCIONAL).
                                Se presente e o arquivo existir, é usada como
                                fundo (cover) com overlay escuro para legibilidade.

Saída: APENAS a string base64 do PNG em stdout.
Logs/debug: stderr apenas.

Design premium 100% Pillow puro (sem novas deps):
  - Fundo em gradiente diagonal por nicho (ou imagem IA via background_path).
  - Contraste automático de texto (luminância do fundo).
  - Hierarquia tipográfica forte, margens de segurança generosas.
  - Kicker (rótulo do nicho), barra de accent, aspas decorativas, rodapé @handle.
  - Indicador de carrossel premium (progresso, paginação, capa vs conteúdo, "arraste →").
  - Adapta layout a 1080x1080 (feed) e 1080x1920 (stories/cover).
"""

import sys
import base64
import io
import json
import os
import unicodedata
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageEnhance, ImageChops

# ---------------------------------------------------------------------------
# Paletas premium por nicho (D-08)
# Cada paleta: gradiente (bg1 -> bg2 diagonal), accent vibrante e label do kicker.
# Cores escolhidas para alto contraste e estética editorial moderna.
# ---------------------------------------------------------------------------
PALETTES = {
    # Fitness — energia/performance (carvão -> azul petróleo, accent verde-limão)
    "fitness": {"bg1": "#0F1923", "bg2": "#1B3A4B", "accent": "#A3E635", "label": "FITNESS"},
    "treino": {"bg1": "#0F1923", "bg2": "#1B3A4B", "accent": "#A3E635", "label": "TREINO"},
    "academia": {"bg1": "#0F1923", "bg2": "#1B3A4B", "accent": "#A3E635", "label": "FITNESS"},
    # Saúde / emagrecimento — natural e limpo (verde profundo -> verde-musgo)
    "saude": {"bg1": "#0B3D2E", "bg2": "#1F6F54", "accent": "#9AE6B4", "label": "SAÚDE • DICA"},
    "saúde": {"bg1": "#0B3D2E", "bg2": "#1F6F54", "accent": "#9AE6B4", "label": "SAÚDE • DICA"},
    "emagrecimento": {"bg1": "#13402B", "bg2": "#2C6E49", "accent": "#B7F0C1", "label": "EMAGRECIMENTO"},
    "health": {"bg1": "#0B3D2E", "bg2": "#1F6F54", "accent": "#9AE6B4", "label": "HEALTH"},
    "nutri": {"bg1": "#13402B", "bg2": "#2C6E49", "accent": "#B7F0C1", "label": "NUTRIÇÃO"},
    # Negócios / empreendedorismo — premium escuro (grafite -> azul-noite, accent dourado)
    "negocios": {"bg1": "#11131A", "bg2": "#252B3B", "accent": "#E0B33A", "label": "NEGÓCIOS"},
    "negócios": {"bg1": "#11131A", "bg2": "#252B3B", "accent": "#E0B33A", "label": "NEGÓCIOS"},
    "empreendedorismo": {"bg1": "#11131A", "bg2": "#252B3B", "accent": "#E0B33A", "label": "EMPREENDER"},
    "empreend": {"bg1": "#11131A", "bg2": "#252B3B", "accent": "#E0B33A", "label": "EMPREENDER"},
    "business": {"bg1": "#11131A", "bg2": "#252B3B", "accent": "#E0B33A", "label": "BUSINESS"},
    "marketing": {"bg1": "#161226", "bg2": "#2E2150", "accent": "#F0A93A", "label": "MARKETING"},
    # Finanças / investimentos — confiança (verde-petróleo escuro, accent verde-dinheiro)
    "financas": {"bg1": "#0A1F1A", "bg2": "#143D33", "accent": "#34D399", "label": "FINANÇAS"},
    "finanças": {"bg1": "#0A1F1A", "bg2": "#143D33", "accent": "#34D399", "label": "FINANÇAS"},
    "investimento": {"bg1": "#0A1F1A", "bg2": "#143D33", "accent": "#34D399", "label": "INVESTIMENTOS"},
    "investiment": {"bg1": "#0A1F1A", "bg2": "#143D33", "accent": "#34D399", "label": "INVESTIMENTOS"},
    "dinheiro": {"bg1": "#0A1F1A", "bg2": "#143D33", "accent": "#34D399", "label": "DINHEIRO"},
    "financeir": {"bg1": "#0A1F1A", "bg2": "#143D33", "accent": "#34D399", "label": "FINANÇAS"},
    # Beleza / moda — elegante (vinho/borgonha -> rosé, accent rosa-claro)
    "beleza": {"bg1": "#2A0E1E", "bg2": "#5A2240", "accent": "#F9A8D4", "label": "BELEZA"},
    "moda": {"bg1": "#2A0E1E", "bg2": "#5A2240", "accent": "#F9A8D4", "label": "MODA"},
    "estetica": {"bg1": "#2A0E1E", "bg2": "#5A2240", "accent": "#F9A8D4", "label": "ESTÉTICA"},
    "estética": {"bg1": "#2A0E1E", "bg2": "#5A2240", "accent": "#F9A8D4", "label": "ESTÉTICA"},
    "maquiagem": {"bg1": "#2A0E1E", "bg2": "#5A2240", "accent": "#F9A8D4", "label": "MAKE"},
    # Tecnologia — futurista (azul-noite -> roxo, accent ciano)
    "tecnologia": {"bg1": "#0A0F2C", "bg2": "#241B4D", "accent": "#38BDF8", "label": "TECNOLOGIA"},
    "tech": {"bg1": "#0A0F2C", "bg2": "#241B4D", "accent": "#38BDF8", "label": "TECH"},
    "programacao": {"bg1": "#0A0F2C", "bg2": "#241B4D", "accent": "#38BDF8", "label": "DEV"},
    "programação": {"bg1": "#0A0F2C", "bg2": "#241B4D", "accent": "#38BDF8", "label": "DEV"},
    "inteligencia artificial": {"bg1": "#0A0F2C", "bg2": "#241B4D", "accent": "#38BDF8", "label": "IA"},
    # Educação — confiável/acolhedor (azul-profundo -> índigo, accent âmbar)
    "educacao": {"bg1": "#0C1E3A", "bg2": "#1E3A6E", "accent": "#FBBF24", "label": "EDUCAÇÃO"},
    "educação": {"bg1": "#0C1E3A", "bg2": "#1E3A6E", "accent": "#FBBF24", "label": "EDUCAÇÃO"},
    "ensino": {"bg1": "#0C1E3A", "bg2": "#1E3A6E", "accent": "#FBBF24", "label": "ENSINO"},
    "concurso": {"bg1": "#0C1E3A", "bg2": "#1E3A6E", "accent": "#FBBF24", "label": "CONCURSOS"},
    "idiomas": {"bg1": "#0C1E3A", "bg2": "#1E3A6E", "accent": "#FBBF24", "label": "IDIOMAS"},
    # Gastronomia — apetitoso (marrom-escuro -> terracota, accent laranja)
    "gastronomia": {"bg1": "#2A1206", "bg2": "#5A2A12", "accent": "#FB923C", "label": "GASTRONOMIA"},
    "culinaria": {"bg1": "#2A1206", "bg2": "#5A2A12", "accent": "#FB923C", "label": "CULINÁRIA"},
    "culinária": {"bg1": "#2A1206", "bg2": "#5A2A12", "accent": "#FB923C", "label": "CULINÁRIA"},
    "receita": {"bg1": "#2A1206", "bg2": "#5A2A12", "accent": "#FB923C", "label": "RECEITA"},
    "comida": {"bg1": "#2A1206", "bg2": "#5A2A12", "accent": "#FB923C", "label": "GASTRONOMIA"},
    # Espiritualidade — sereno/místico (índigo-profundo -> ametista, accent lavanda)
    "espiritualidade": {"bg1": "#1A1036", "bg2": "#3B2461", "accent": "#C4B5FD", "label": "ESPIRITUALIDADE"},
    "espiritual": {"bg1": "#1A1036", "bg2": "#3B2461", "accent": "#C4B5FD", "label": "ESPIRITUAL"},
    "meditacao": {"bg1": "#1A1036", "bg2": "#3B2461", "accent": "#C4B5FD", "label": "MEDITAÇÃO"},
    "meditação": {"bg1": "#1A1036", "bg2": "#3B2461", "accent": "#C4B5FD", "label": "MEDITAÇÃO"},
    "religiao": {"bg1": "#1A1036", "bg2": "#3B2461", "accent": "#C4B5FD", "label": "FÉ"},
    "religião": {"bg1": "#1A1036", "bg2": "#3B2461", "accent": "#C4B5FD", "label": "FÉ"},
    "fe": {"bg1": "#1A1036", "bg2": "#3B2461", "accent": "#C4B5FD", "label": "FÉ"},
}

# DEFAULT premium — não azul genérico: grafite editorial -> azul-ardósia, accent coral.
PALETTE_DEFAULT = {
    "bg1": "#16181F",
    "bg2": "#2B3140",
    "accent": "#FF7A59",
    "label": "DICA DO DIA",
}


def _strip_accents(s: str) -> str:
    """Remove acentos para casar nicho com chaves de paleta de forma robusta."""
    return "".join(
        c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn"
    )


def select_palette(niche_raw: str) -> dict:
    """
    Escolhe a paleta do nicho por substring, IGNORANDO acentos e caixa — ex.:
    "Inteligência Artificial" casa a chave "inteligencia artificial" (paleta IA
    ciano). Prefere o match mais específico (chave mais longa). Default se nada casa.
    """
    niche_norm = _strip_accents(str(niche_raw).lower())
    best_key = None
    for key in PALETTES:
        if _strip_accents(key) in niche_norm:
            if best_key is None or len(key) > len(best_key):
                best_key = key
    return PALETTES[best_key] if best_key else PALETTE_DEFAULT


def hex_to_rgb(hex_color: str) -> tuple:
    """Converte cor hex (#RRGGBB) para tuple RGB."""
    h = hex_color.lstrip("#")
    return tuple(int(h[i : i + 2], 16) for i in (0, 2, 4))


def relative_luminance(rgb: tuple) -> float:
    """Luminância relativa perceptual (0..255). Usada para contraste de texto."""
    r, g, b = rgb
    return 0.2126 * r + 0.7152 * g + 0.0722 * b


def _font_dir() -> str:
    return os.path.join(os.path.dirname(os.path.abspath(__file__)), "fonts")


def load_font(size: int) -> ImageFont.FreeTypeFont:
    """
    Fonte de PESO FORTE para o texto principal/kicker.
    Inter-Bold.ttf (bundled) -> DejaVuSans-Bold -> DejaVuSans -> default.
    """
    inter_path = os.path.join(_font_dir(), "Inter-Bold.ttf")
    candidates = [
        inter_path,
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "C:/Windows/Fonts/arialbd.ttf",
    ]
    for path in candidates:
        try:
            return ImageFont.truetype(path, size=size)
        except Exception:
            continue
    print("[WARN] Nenhuma fonte bold encontrada, usando fonte padrão", file=sys.stderr)
    return ImageFont.load_default()


def load_archivo(size: int) -> ImageFont.FreeTypeFont:
    """
    Archivo Black (bundled) — display "poster" CAIXA-ALTA do template 'dramatic'
    (estilo @modocaverna). Fallback gracioso para load_font (Inter-Bold) quando
    a fonte bundled não estiver disponível, preservando portabilidade dev↔Trigger.
    """
    archivo_path = os.path.join(_font_dir(), "ArchivoBlack-Regular.ttf")
    try:
        return ImageFont.truetype(archivo_path, size=size)
    except Exception:
        return load_font(size)


def load_light_font(size: int) -> ImageFont.FreeTypeFont:
    """
    Fonte de peso REGULAR para elementos secundários (rodapé, indicadores).
    Tenta regulares do sistema; cai para Inter-Bold se nada disponível.
    Mantém portabilidade entre Windows (dev) e Linux (Trigger.dev runtime).
    """
    candidates = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        "C:/Windows/Fonts/arial.ttf",
        "C:/Windows/Fonts/segoeui.ttf",
    ]
    for path in candidates:
        try:
            return ImageFont.truetype(path, size=size)
        except Exception:
            continue
    return load_font(size)  # fallback: bold bundled


def load_serif(size: int) -> tuple:
    """M-110 — fonte SERIF para a manchete do card de PROVA DOCUMENTAL (a "cara de
    jornal"). O repo não empacota serif, então tentamos serifs do SISTEMA (Georgia/
    Times no Windows dev, DejaVuSerif/Liberation no Linux Trigger.dev). Se NENHUMA
    existir, caímos no Archivo Black — mas em tamanho MENOR e com o retorno
    `is_serif=False` para o layout ajustar (tracking normal, sem fingir serif).
    Retorna (fonte, is_serif). Fallback gracioso — nunca lança."""
    candidates = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSerif.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSerif-Regular.ttf",
        "/usr/share/fonts/truetype/liberation2/LiberationSerif-Regular.ttf",
        "/usr/share/fonts/truetype/freefont/FreeSerif.ttf",
        "C:/Windows/Fonts/georgia.ttf",
        "C:/Windows/Fonts/times.ttf",
        "C:/Windows/Fonts/constan.ttf",  # Constantia
    ]
    for path in candidates:
        try:
            return ImageFont.truetype(path, size=size), True
        except Exception:
            continue
    # Sem serif no sistema: Archivo Black menor, tratado como NÃO-serif pelo layout.
    return load_archivo(int(size * 0.82)), False


def load_serif_bold(size: int) -> tuple:
    """Variante mais pesada da serif (para a manchete). Mesmo fallback de load_serif.
    Retorna (fonte, is_serif)."""
    candidates = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSerif-Bold.ttf",
        "/usr/share/fonts/truetype/liberation2/LiberationSerif-Bold.ttf",
        "/usr/share/fonts/truetype/freefont/FreeSerifBold.ttf",
        "C:/Windows/Fonts/georgiab.ttf",
        "C:/Windows/Fonts/timesbd.ttf",
        "C:/Windows/Fonts/constanb.ttf",
    ]
    for path in candidates:
        try:
            return ImageFont.truetype(path, size=size), True
        except Exception:
            continue
    return load_serif(size)


def load_inter(size: int, weight: int = 400) -> ImageFont.FreeTypeFont:
    """
    Inter no PESO desejado a partir da fonte VARIÁVEL bundled (a Inter-Bold.ttf
    do projeto é, na verdade, a Inter variável — eixos [Optical size, Weight]).
    Garante o MESMO resultado em dev e em produção (não depende de fonte do
    sistema). Fallback gracioso: se a variação não for suportada, fica no peso
    padrão da fonte (Regular).
    """
    path = os.path.join(_font_dir(), "Inter-Bold.ttf")
    try:
        f = ImageFont.truetype(path, size=size)
    except Exception:
        return load_font(size)
    try:
        f.set_variation_by_axes([14, weight])  # [Optical size=14 (texto), Weight]
    except Exception:
        pass
    return f


def text_width(font: ImageFont.FreeTypeFont, s: str) -> int:
    bbox = font.getbbox(s)
    return bbox[2] - bbox[0]


def wrap_text(text: str, font: ImageFont.FreeTypeFont, max_width: int) -> list:
    """Quebra texto em linhas que caibam em max_width (mede com getbbox)."""
    words = text.split()
    lines = []
    current_line = ""
    for word in words:
        test_line = (current_line + " " + word).strip() if current_line else word
        if text_width(font, test_line) <= max_width:
            current_line = test_line
        else:
            if current_line:
                lines.append(current_line)
            current_line = word
    if current_line:
        lines.append(current_line)
    return lines if lines else [text]


def line_metrics(font: ImageFont.FreeTypeFont, leading: float = 1.28) -> int:
    """Altura de linha confortável com base na métrica da fonte."""
    bbox = font.getbbox("ÁgWpqÇ")
    h = bbox[3] - bbox[1]
    return int(h * leading)


# ── M-84: NEGRITO POR ÊNFASE (régua frankcosta) ───────────────────────────────
# O corpo do card pode misturar peso: setup em REGULAR + frase-chave/punchline em
# **negrito**. A IA marca a ênfase com **...**; aqui parseamos, quebramos em linhas
# medindo cada palavra pelo SEU peso, e desenhamos palavra-a-palavra.
def parse_richtext_tokens(text: str) -> list:
    """[(palavra, bold)] respeitando marcadores **negrito** (os ** são consumidos)."""
    import re as _re

    tokens = []
    bold = False
    for part in _re.split(r"(\*\*)", text or ""):
        if part == "**":
            bold = not bold
            continue
        for w in part.split():
            w = w.replace("*", "")  # tira asterisco SOLTO (itálico não suportado)
            if w:
                tokens.append((w, bold))
    return tokens


def wrap_richtext(tokens: list, font_reg, font_bold, max_width: int) -> list:
    """Quebra tokens (palavra,bold) em linhas — lista de [(palavra,bold)] — medindo
    cada palavra pela fonte do seu peso. Espaço da fonte regular entre palavras."""
    lines, cur, cur_w = [], [], 0
    space_w = text_width(font_reg, " ")
    for w, b in tokens:
        fw = text_width(font_bold if b else font_reg, w)
        add = fw + (space_w if cur else 0)
        if cur and cur_w + add > max_width:
            lines.append(cur)
            cur, cur_w = [(w, b)], fw
        else:
            cur.append((w, b))
            cur_w += add
    if cur:
        lines.append(cur)
    return lines if lines else [[("", False)]]


def draw_richtext(draw, lines: list, x: int, y: int, lh: int, font_reg, font_bold, color) -> int:
    """Desenha linhas de richtext (peso por palavra). Retorna a altura usada."""
    space_w = text_width(font_reg, " ")
    for i, line in enumerate(lines):
        cx, ly = x, y + i * lh
        for j, (w, b) in enumerate(line):
            f = font_bold if b else font_reg
            if j > 0:
                cx += space_w
            draw.text((cx, ly), w, font=f, fill=color, anchor="la")
            cx += text_width(f, w)
    return lh * len(lines)


def _lines_fit_width(lines: list, font, max_width: int) -> bool:
    """Fase 14 (revisão do 3b) — nenhuma linha passa de `max_width`, medida até
    a borda direita da TINTA (desenhada com anchor "la" a partir do x da
    linha). O wrap_text deixa sozinha numa linha a palavra mais larga que ela."""
    return all(font.getbbox(line)[2] <= max_width for line in lines)


def fit_text(text: str, max_width: int, max_height: int, base_size: int, loader=load_font,
             min_size: int = 30, leading: float = 1.28, max_lines: int = 0,
             fit_width: bool = False) -> tuple:
    """
    Auto-ajuste: encontra o maior tamanho de fonte (a partir de base_size)
    em que o texto, com wrap, caiba em (max_width, max_height).
    `loader(size)` escolhe a fonte/peso (default: load_font/bold). Retorna
    (font, lines, line_height). `min_size` é o piso (30 px em todo modo; só a
    frase do overlay v2 do tweet-reel desce abaixo dele). Fase 14 (3b):
    `leading` é a entrelinha do line_metrics (1.28 em todo modo; o título
    grande do overlay v2 usa a de título) e `max_lines` > 0 também exige no
    máximo essa quantidade de linhas (0 = sem limite, o de sempre). Revisão do
    3b: `fit_width` também exige que nenhuma linha passe da largura
    (_lines_fit_width) — a palavra mais larga que a linha faz a fonte descer;
    False = o de sempre (só o título grande do overlay v2 liga).
    """
    size = base_size
    while size >= min_size:
        font = loader(size)
        lines = wrap_text(text, font, max_width)
        lh = line_metrics(font, leading)
        if (lh * len(lines) <= max_height and (max_lines <= 0 or len(lines) <= max_lines)
                and (not fit_width or _lines_fit_width(lines, font, max_width))):
            return font, lines, lh
        size -= 4
    font = loader(min_size)
    return font, wrap_text(text, font, max_width), line_metrics(font, leading)


def base_font_size_for_text(text: str, width: int) -> int:
    """Tamanho inicial pela densidade do texto (refinado depois por fit_text)."""
    n = len(text)
    scale = width / 1080.0
    if n <= 40:
        s = 96
    elif n <= 80:
        s = 78
    elif n <= 140:
        s = 62
    elif n <= 220:
        s = 50
    else:
        s = 42
    return int(s * scale)


def draw_gradient(size: tuple, c1: tuple, c2: tuple) -> Image.Image:
    """
    Gradiente diagonal suave de c1 (topo-esquerda) para c2 (base-direita),
    em Pillow puro (sem numpy). Renderiza linha-a-linha num gradiente vertical
    e aplica leve viés diagonal para profundidade editorial.
    """
    w, h = size
    base = Image.new("RGB", (w, h), c1)
    draw = ImageDraw.Draw(base)
    # Gradiente vertical principal
    for y in range(h):
        t = y / max(1, h - 1)
        r = int(c1[0] + (c2[0] - c1[0]) * t)
        g = int(c1[1] + (c2[1] - c1[1]) * t)
        b = int(c1[2] + (c2[2] - c1[2]) * t)
        draw.line([(0, y), (w, y)], fill=(r, g, b))

    # Camada diagonal sutil (canto inferior direito recebe mais de c2) — soft light fake
    diag = Image.new("L", (w, h), 0)
    ddraw = ImageDraw.Draw(diag)
    step = max(2, w // 256)
    for x in range(0, w, step):
        alpha = int(60 * (x / max(1, w - 1)))  # 0..60
        ddraw.line([(x, 0), (x, h)], fill=alpha, width=step)
    overlay = Image.new("RGB", (w, h), c2)
    base = Image.composite(overlay, base, diag)

    # Vinheta sutil para foco central (escurece bordas levemente)
    vignette = Image.new("L", (w, h), 0)
    vdraw = ImageDraw.Draw(vignette)
    margin = int(min(w, h) * 0.06)
    vdraw.rectangle([margin, margin, w - margin, h - margin], fill=255)
    vignette = vignette.filter(ImageFilter.GaussianBlur(min(w, h) * 0.10))
    dark = Image.new("RGB", (w, h), (0, 0, 0))
    base = Image.composite(base, Image.blend(base, dark, 0.22), vignette)
    return base


def cover_resize(img: Image.Image, size: tuple) -> Image.Image:
    """Redimensiona+corta (cover) uma imagem para preencher size mantendo proporção."""
    w, h = size
    iw, ih = img.size
    scale = max(w / iw, h / ih)
    nw, nh = int(iw * scale), int(ih * scale)
    img = img.resize((nw, nh), Image.LANCZOS)
    left = (nw - w) // 2
    top = (nh - h) // 2
    return img.crop((left, top, left + w, top + h))


def build_ai_background(path: str, size: tuple) -> Image.Image:
    """Usa imagem IA como fundo (cover) + overlay escuro gradiente p/ legibilidade."""
    src = Image.open(path).convert("RGB")
    bg = cover_resize(src, size)
    w, h = size
    # Overlay escuro com mais opacidade na base (onde o texto/rodapé costuma cair)
    overlay = Image.new("L", (w, h), 0)
    odraw = ImageDraw.Draw(overlay)
    for y in range(h):
        t = y / max(1, h - 1)
        a = int(120 + 90 * t)  # 120..210
        odraw.line([(0, y), (w, y)], fill=a)
    dark = Image.new("RGB", (w, h), (8, 10, 14))
    bg = Image.composite(dark, bg, overlay)
    return bg


def rounded_pill(draw, xy, radius, fill):
    draw.rounded_rectangle(xy, radius=radius, fill=fill)


def apply_grain(img: Image.Image, sigma: int = 22, alpha: float = 0.05) -> Image.Image:
    """M-100 — grão fino de filme mesclado com alpha baixo. Quebra o gradiente LISO
    (a assinatura nº1 de 'imagem gerada por IA') e dá textura de impressão editorial.
    Pillow puro, custo baixo. Falha graciosa → devolve a imagem intacta."""
    try:
        base = img.convert("RGB")
        w, h = base.size
        noise = Image.effect_noise((w, h), sigma).convert("L")
        grain = Image.merge("RGB", (noise, noise, noise))
        return Image.blend(base, grain, alpha)
    except Exception:
        return img.convert("RGB")


# ---------------------------------------------------------------------------
# W-28 — Template "fio" (card estilo print de tweet) para carrossel narrativo.
# ---------------------------------------------------------------------------
def _circle_mask(size: int) -> Image.Image:
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).ellipse([0, 0, size - 1, size - 1], fill=255)
    return mask


def make_avatar(avatar_path, name: str, size: int, accent: tuple) -> Image.Image:
    """Avatar circular: foto de perfil (cover) ou monograma com iniciais."""
    if avatar_path and isinstance(avatar_path, str) and os.path.exists(avatar_path):
        try:
            src = Image.open(avatar_path).convert("RGB")
            src = cover_resize(src, (size, size))
            out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
            out.paste(src, (0, 0), _circle_mask(size))
            return out
        except Exception as e:
            print(f"[WARN] avatar foto falhou ({e}), usando monograma", file=sys.stderr)
    # Monograma: círculo com a cor de accent (escurecida se muito clara) + iniciais.
    lum = relative_luminance(accent)
    bg = accent if lum < 180 else tuple(int(c * 0.55) for c in accent)
    out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(out)
    d.ellipse([0, 0, size - 1, size - 1], fill=bg + (255,))
    parts = [w for w in (name or "").split() if w]
    initials = "".join(p[0] for p in parts[:2]).upper() or "@"
    d.text(
        (size / 2, size / 2 - size * 0.02),
        initials,
        font=load_inter(int(size * 0.40), 700),
        fill=(255, 255, 255),
        anchor="mm",
    )
    return out


def rounded_cover(img_path: str, box_w: int, box_h: int, radius: int) -> Image.Image:
    """Foto (cover-crop) com cantos arredondados, para embutir no card."""
    src = Image.open(img_path).convert("RGB")
    src = cover_resize(src, (box_w, box_h))
    mask = Image.new("L", (box_w, box_h), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        [0, 0, box_w - 1, box_h - 1], radius=radius, fill=255
    )
    out = Image.new("RGBA", (box_w, box_h), (0, 0, 0, 0))
    out.paste(src, (0, 0), mask)
    return out


def rounded_contain(
    img_path: str, box_w: int, box_h: int, radius: int, bg_rgb: tuple
) -> Image.Image:
    """M-172 — foto INTEIRA (contain, sem corte) centrada num painel de fundo
    com cantos arredondados. Para screenshot/infográfico de notícia, cortar
    (cover) mutila o conteúdo — aqui a imagem aparece completa."""
    src = Image.open(img_path).convert("RGB")
    src.thumbnail((box_w, box_h), Image.LANCZOS)
    panel = Image.new("RGB", (box_w, box_h), bg_rgb)
    panel.paste(src, ((box_w - src.width) // 2, (box_h - src.height) // 2))
    mask = Image.new("L", (box_w, box_h), 0)
    ImageDraw.Draw(mask).rounded_rectangle(
        [0, 0, box_w - 1, box_h - 1], radius=radius, fill=255
    )
    out = Image.new("RGBA", (box_w, box_h), (0, 0, 0, 0))
    out.paste(panel, (0, 0), mask)
    return out


def render_photo_slide(args: dict, width: int, height: int, palette: dict) -> Image.Image:
    """
    M-172 — slide de FOTO do post original (tweet-print multi-imagem).

    Caso real (21/07): a notícia do X tinha 3 imagens e o print publicava só a
    1ª. Agora o card do tweet vira o slide 1 e cada foto original ganha um
    slide próprio: fundo Nebula dark (mesmo canvas do print), a foto INTEIRA
    (contain — screenshot de notícia não pode ser cortado), crédito discreto
    do autor e a paginação padrão do fio (bolinhas + "arraste →").
    """
    s = width / 1080.0
    accent = hex_to_rgb(palette["accent"])
    canvas_bg = (11, 13, 20)   # fundo Nebula (#0b0d14) — o mesmo do card dark
    panel_bg = (22, 24, 28)    # painel atrás da foto (#16181c)
    muted = (113, 118, 123)

    img = Image.new("RGBA", (width, height), canvas_bg + (255,))
    draw = ImageDraw.Draw(img, "RGBA")
    margin = int(56 * s)
    top = int(80 * s)
    bottom = height - int(112 * s)

    bg_path = args.get("background_path")
    if bg_path and isinstance(bg_path, str) and os.path.exists(bg_path):
        photo = rounded_contain(
            bg_path, width - 2 * margin, bottom - top, int(40 * s), panel_bg
        )
        img.paste(photo, (margin, top), photo)

    # Crédito discreto do autor original (o crédito completo vive na legenda).
    handle = str(args.get("instagram_handle") or "").strip().lstrip("@")
    if handle:
        draw.text(
            (margin, height - int(76 * s)),
            f"@{handle}",
            font=load_inter(int(30 * s), 600),
            fill=muted + (255,),
            anchor="la",
        )

    # Paginação (mesma gramática visual do card thread — M-81).
    slide_number = args.get("slide_number")
    total_slides = args.get("total_slides")
    if slide_number and total_slides:
        sn, ts = int(slide_number), int(total_slides)
        if sn < ts:
            draw.text(
                (width - margin, height - int(76 * s)),
                "arraste  →",
                font=load_inter(int(28 * s), 400),
                fill=accent + (255,),
                anchor="ra",
            )
        dot_r = int(7 * s)
        dot_gap = int(26 * s)
        span = (ts - 1) * dot_gap
        dx = (width - span) // 2
        dy = height - int(48 * s)
        for d in range(ts):
            cx = dx + d * dot_gap
            col = accent + (255,) if d == sn - 1 else (muted + (120,))
            draw.ellipse([cx - dot_r, dy - dot_r, cx + dot_r, dy + dot_r], fill=col)

    return img.convert("RGB")


def render_thread_card(args: dict, width: int, height: int, palette: dict) -> Image.Image:
    """
    Card estilo "tweet" para carrossel em formato de FIO (thread).
    Layout claro (print de tweet): avatar + nome + @handle, o texto do tweet
    e, quando couber, uma foto embutida com cantos arredondados.

    Identidade SEMPRE da própria conta (author_name + handle) — nunca de
    terceiros. Sem selo de verificado (não implica verificação falsa).
    """
    s = width / 1080.0
    # Limpa markdown (a IA às vezes escreve *ênfase* — o Instagram/o card mostram
    # os símbolos literalmente). Belt: o prompt também proíbe markdown.
    # M-84 — PRESERVA o ** (negrito por ênfase, parseado no corpo via richtext);
    # tira só backticks. Asterisco SOLTO é limpo no parse_richtext_tokens.
    text = (args.get("text", "") or "").replace("`", "")
    # M-81/M-113 — nome LIMPO (tagline cortada): nome longo colidia com o menu
    # do card; o encolhimento de fonte existente vira só a 2ª defesa.
    author_name = _clean_author_name((args.get("author_name") or "").strip())
    handle = args.get("instagram_handle")
    avatar_path = args.get("avatar_path")
    bg_path = args.get("background_path")
    slide_number = args.get("slide_number")
    total_slides = args.get("total_slides")
    accent = hex_to_rgb(palette["accent"])
    # M-154 — modo DARK (tweet-print: feedback do fundador 18/07) + MANCHETE
    # PT-BR no topo da imagem (o "o que isso significa" antes do print).
    dark = bool(args.get("dark"))
    headline = (args.get("headline") or "").strip().replace("`", "")

    if not author_name:
        author_name = str(handle).replace("_", " ").title() if handle else "Autor"

    if dark:
        canvas_bg = (11, 13, 20)     # fundo Nebula (#0b0d14)
        card_bg = (22, 24, 28)       # card do X em dark (#16181c)
        ink = (231, 233, 234)        # texto claro do X dark (#e7e9ea)
        muted = (113, 118, 123)      # secundário (#71767b)
    else:
        canvas_bg = (234, 238, 242)
        card_bg = (255, 255, 255)
        ink = (15, 20, 25)       # #0F1419 (texto Twitter claro)
        muted = (83, 100, 113)   # #536471 (handle/secundário)

    img = Image.new("RGBA", (width, height), canvas_bg + (255,))

    margin = int(56 * s)
    card_x0, card_y0 = margin, int(80 * s)
    card_x1, card_y1 = width - margin, height - int(112 * s)
    radius = int(48 * s)

    # M-154 — MANCHETE no topo (quando dada): fonte forte, wrap em até 4
    # linhas, barrinha de accent embaixo; o card desce pra abrir espaço.
    if headline:
        head_x0 = margin
        head_w = width - 2 * margin
        head_top = int(72 * s)
        head_max_h = int(300 * s)
        h_font, h_lines, h_lh = fit_text(
            headline,
            head_w,
            head_max_h,
            int(58 * s),
            loader=lambda sz: load_inter(sz, 800),
        )
        hd = ImageDraw.Draw(img, "RGBA")
        hy = head_top
        head_ink = (255, 255, 255) if dark else (15, 20, 25)
        for ln in h_lines[:4]:
            hd.text((head_x0, hy), ln, font=h_font, fill=head_ink + (255,), anchor="la")
            hy += h_lh
        # Barrinha de accent (assinatura visual da marca).
        bar_y = hy + int(18 * s)
        hd.rounded_rectangle(
            [head_x0, bar_y, head_x0 + int(120 * s), bar_y + int(10 * s)],
            radius=int(5 * s),
            fill=accent + (255,),
        )
        card_y0 = bar_y + int(48 * s)

    # Sombra suave do card.
    shadow = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle(
        [card_x0, card_y0 + int(14 * s), card_x1, card_y1 + int(22 * s)],
        radius=radius,
        fill=(15, 23, 42, 70),
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(int(20 * s)))
    img = Image.alpha_composite(img, shadow)

    draw = ImageDraw.Draw(img, "RGBA")
    draw.rounded_rectangle(
        [card_x0, card_y0, card_x1, card_y1], radius=radius, fill=card_bg + (255,)
    )

    pad = int(56 * s)
    inner_x0 = card_x0 + pad
    inner_x1 = card_x1 - pad
    inner_w = inner_x1 - inner_x0

    # Header: avatar + nome + @handle + "..." (sem selo de verificado).
    av = int(116 * s)
    avatar = make_avatar(avatar_path, author_name, av, accent)
    ax, ay = inner_x0, card_y0 + pad
    img.paste(avatar, (ax, ay), avatar)

    handle_font = load_light_font(int(32 * s))  # @handle em Regular (fonte de sistema confiável)
    name_x = ax + av + int(28 * s)
    # M-81 — o "•••" (menu) fica à direita; o NOME tem que caber ANTES dele.
    menu_font = load_inter(int(34 * s), 400)
    menu_w = draw.textlength("•••", font=menu_font)
    name_avail = (inner_x1 - menu_w - int(24 * s)) - name_x
    # M-81 — mostra o NOME COMPLETO, IDÊNTICO ao perfil (ex.: "Rodrigo Felix | IA
    # sem complicação"). Se não couber até o menu, DIMINUI a fonte até caber — NÃO
    # trunca (o fundador quer o nome inteiro). Só corta em último caso (nome
    # absurdamente longo mesmo no menor tamanho).
    name_size = int(40 * s)
    name_font = load_inter(name_size, 700)
    if name_avail > 0:
        while name_size > int(24 * s) and draw.textlength(author_name, font=name_font) > name_avail:
            name_size -= int(2 * s)
            name_font = load_inter(name_size, 700)
    name_draw = author_name
    if name_avail > 0 and draw.textlength(name_draw, font=name_font) > name_avail:
        while name_draw and draw.textlength(name_draw, font=name_font) > name_avail:
            name_draw = name_draw[:-1]
        name_draw = name_draw.rstrip() + "…"
    draw.text((name_x, ay + int(12 * s)), name_draw, font=name_font, fill=ink, anchor="la")
    if handle:
        draw.text(
            (name_x, ay + int(12 * s) + line_metrics(name_font)),
            f"@{handle}",
            font=handle_font,
            fill=muted,
            anchor="la",
        )
    draw.text(
        (inner_x1, ay + int(6 * s)),
        "•••",
        font=menu_font,
        fill=muted,
        anchor="ra",
    )

    header_bottom = ay + av
    text_top = header_bottom + int(40 * s)
    footer_h = int(56 * s)
    bottom_limit = card_y1 - pad - footer_h

    # M-84 — corpo com NEGRITO por ÊNFASE (régua frankcosta): a IA marca a frase-
    # chave/punchline com **...**. O dimensionamento (fit) usa o texto SEM os
    # marcadores; o desenho é RICHTEXT (peso por palavra).
    plain = (text or "").replace("**", "").replace("*", "")
    base = min(base_font_size_for_text(plain, width), int(56 * s))
    full_area_h = max(0, bottom_limit - text_top)  # nunca negativo (altura atípica)
    gap = int(30 * s)

    def render_body(max_h):
        """Ajusta o tamanho pelo texto puro e devolve (linhas_richtext, lh, reg, bold)."""
        font, _lines, lh = fit_text(plain, inner_w, max_h, base, loader=load_light_font)
        sz = font.size
        reg = load_light_font(sz)
        bold = load_inter(sz, 700)
        rt = wrap_richtext(parse_richtext_tokens(text), reg, bold, inner_w)
        return rt, lh, reg, bold

    # PREFERE mostrar a foto quando há uma (imagem é o que segura o leitor):
    # reserva uma faixa pra foto e encaixa o texto acima. Só desiste da foto se
    # o texto não couber nem no menor tamanho — aí vira um tweet só de texto.
    show_image = bool(bg_path and isinstance(bg_path, str) and os.path.exists(bg_path))
    # Área muito curta (altura atípica): não reserva faixa de foto — só texto.
    if show_image and full_area_h < int(180 * s):
        show_image = False

    # M-158 — FOTO PRIORITÁRIA (tweet-print): a imagem é PARTE do post — nunca
    # é descartada; o texto longo é TRUNCADO com "…" (estética de print real,
    # como o "Show more" do X). Sem a flag, comportamento antigo (texto vence).
    photo_priority = bool(args.get("photo_priority")) and show_image

    rt_lines, lh, reg, bold = [], 0, None, None
    if show_image:
        img_h = min(int(full_area_h * 0.42), int(540 * s))
        text_area_h = full_area_h - img_h - gap
        rt_lines, lh, reg, bold = render_body(text_area_h)
        if lh * len(rt_lines) > text_area_h:  # nem no menor tamanho coube acima da foto
            if photo_priority and lh > 0:
                max_lines = max(3, text_area_h // lh)
                rt_lines = rt_lines[: int(max_lines)]
                if rt_lines:
                    rt_lines[-1] = list(rt_lines[-1]) + [("…", False)]
            else:
                show_image = False

    if show_image:
        ty = text_top
        text_h = draw_richtext(draw, rt_lines, inner_x0, ty, lh, reg, bold, ink)
        iy = ty + text_h + gap
        ph_h = min(img_h, bottom_limit - iy)
        if ph_h > int(150 * s):
            try:
                photo = rounded_cover(bg_path, inner_w, ph_h, int(28 * s))
                img.paste(photo, (inner_x0, iy), photo)
            except Exception as e:
                print(f"[WARN] foto embutida falhou ({e})", file=sys.stderr)
    else:
        rt_lines, lh, reg, bold = render_body(full_area_h)
        text_h = lh * len(rt_lines)
        ty = text_top + max(0, (full_area_h - text_h) // 2)
        draw_richtext(draw, rt_lines, inner_x0, ty, lh, reg, bold, ink)

    # Rodapé: "arraste →" (não-último) + bolinhas de paginação sob o card.
    if slide_number and total_slides:
        sn, ts = int(slide_number), int(total_slides)
        if sn < ts:
            draw.text(
                (inner_x1, card_y1 - pad + int(6 * s)),
                "arraste  →",
                font=load_inter(int(28 * s), 400),
                fill=accent,
                anchor="rs",
            )
        # M-81 — pontinhos CENTRALIZADOS: espaçamento centro-a-centro = dot_gap.
        # Bug: o loop usava `gap` (30, do texto) em vez de `dot_gap` (26) e somava
        # dot_r, então a fileira saía descentralizada/espaçada errado.
        dot_r = int(7 * s)
        dot_gap = int(26 * s)
        span = (ts - 1) * dot_gap
        dx = (width - span) // 2
        dy = card_y1 + int(48 * s)
        for d in range(ts):
            cx = dx + d * dot_gap
            col = accent + (255,) if d == sn - 1 else (muted + (120,))
            draw.ellipse([cx - dot_r, dy - dot_r, cx + dot_r, dy + dot_r], fill=col)

    return img.convert("RGB")


# ---------------------------------------------------------------------------
# Template "dramatic" (estilo @modocaverna) — capa com manchete gigante Archivo
# Black CAIXA-ALTA ancorada embaixo, slides numerados com barra de accent, slide
# de texto fundo branco e CTA com palavra em caixa violeta. Protótipo aprovado:
# Desktop/reel-teste/carousel/carousel_render.py (1080x1350). Aqui o motor é
# QUADRADO (1080x1080): todas as coordenadas Y são FATORES de `height` (não
# valores fixos de 1350) para adaptar proporcionalmente.
#
# Convenção (sem alterar o schema slides:string[] — cada slide é uma STRING em
# `text`); o layout é decidido por POSIÇÃO + delimitador "::":
#   slide_number == 1                  → CAPA   (text = manchete)
#   slide_number == total_slides       → CTA    (text = "Pergunta::PALAVRA::resto")
#   slide_number == total_slides - 1   → TEXTO  (fundo branco, parágrafos)
#   demais                             → NUMERADO ("Título::Subtítulo"; nº = sn-1)
# ---------------------------------------------------------------------------
DRAMATIC_ACCENT = (34, 211, 238)   # ciano (marca)
DRAMATIC_HILITE = (124, 58, 237)   # violeta (destaque do CTA)
DRAMATIC_WHITE = (255, 255, 255)
DRAMATIC_NEAR_BLACK = (17, 18, 20)
DRAMATIC_INK = (24, 24, 27)


def _dramatic_measure(draw, text, fnt):
    b = draw.textbbox((0, 0), text, font=fnt)
    return b[2] - b[0], b[3] - b[1]


def _dramatic_wrap(draw, text, fnt, max_w):
    words = text.split()
    lines, cur = [], ""
    for w_ in words:
        cand = (cur + " " + w_).strip()
        if _dramatic_measure(draw, cand, fnt)[0] <= max_w or not cur:
            cur = cand
        else:
            lines.append(cur)
            cur = w_
    if cur:
        lines.append(cur)
    return lines if lines else [text]


def _dramatic_fit(draw, text, loader, max_w, max_h, start_size, min_size=30, leading=1.06):
    """Reduz a fonte até o bloco caber em max_w x max_h. Retorna (fnt, lines, line_h)."""
    size = start_size
    while size >= min_size:
        fnt = loader(size)
        lines = _dramatic_wrap(draw, text, fnt, max_w)
        asc, desc = fnt.getmetrics()
        line_h = int((asc + desc) * leading)
        if len(lines) * line_h <= max_h:
            return fnt, lines, line_h
        size -= 2
    fnt = loader(min_size)
    asc, desc = fnt.getmetrics()
    return fnt, _dramatic_wrap(draw, text, fnt, max_w), int((asc + desc) * leading)


def _dramatic_draw_lines(draw, lines, fnt, x, y, line_h, fill, align="left", center_w=None):
    for ln in lines:
        if align == "center" and center_w is not None:
            lw = _dramatic_measure(draw, ln, fnt)[0]
            lx = x + (center_w - lw) // 2
        else:
            lx = x
        draw.text((lx, y), ln, font=fnt, fill=fill)
        y += line_h
    return y


def _dramatic_bottom_gradient(width, height, start_y, end_y, max_a=238):
    """RGBA preta: alpha 0 acima de start_y, sobe até max_a em end_y, max_a abaixo."""
    overlay = Image.new("L", (width, height), 0)
    od = ImageDraw.Draw(overlay)
    for yy in range(height):
        if yy <= start_y:
            a = 0
        elif yy >= end_y:
            a = max_a
        else:
            a = int(max_a * (yy - start_y) / (end_y - start_y))
        od.line([(0, yy), (width, yy)], fill=a)
    g = Image.new("RGBA", (width, height), (8, 9, 12, 0))
    g.putalpha(overlay)
    return g


def _clean_author_name(name):
    """M-111d — nome de perfil do IG vem com TAGLINE ("Rodrigo Felix | IA sem
    complicação") e o chip virava um trem comprido (queixa do fundador no 1º
    post real). Pro chip/follow vale só o NOME: corta no 1º separador de
    tagline. Nunca devolve vazio (cai no nome original)."""
    if not name:
        return name
    import re
    cut = re.split(r"\s*[|–—]\s*|\s+-\s+", str(name), maxsplit=1)[0].strip()
    return cut or name


def _dramatic_identity_chip(draw, cx, y, handle, author_name, avatar_path, scale, use_dark, img):
    """M-107 #2 — CHIP DE IDENTIDADE COMPLETO: avatar CIRCULAR pequeno (~44px @1080)
    + nome em bold + @handle em cinza menor ao lado, centralizado em cx. SEM selo
    de verificado — a conta NÃO é verificada; copiar o selo azul do @diegoalmeida
    seria DESONESTO (pareceria uma verificação que não existe). O contraste (texto
    claro/escuro) segue o mesmo cálculo do losango. `img` recebe o paste do avatar
    circular (a mesma imagem RGBA que `draw` desenha)."""
    # M-111d — layout EMPILHADO (nome em cima, handle embaixo), como nas
    # referências: lado a lado, um nome longo virava um trem desalinhado.
    av = int(52 * scale)
    name = _clean_author_name((author_name or "").strip())
    name_fnt = load_inter(int(28 * scale), 700)
    handle_txt = f"@{handle}" if handle else ""
    handle_fnt = load_light_font(int(22 * scale))
    gap_av = int(14 * scale)      # avatar → bloco de texto
    name_w = _dramatic_measure(draw, name, name_fnt)[0] if name else 0
    handle_w = _dramatic_measure(draw, handle_txt, handle_fnt)[0] if handle_txt else 0
    text_w = max(name_w, handle_w)
    total = av + gap_av + text_w
    x0 = cx - total // 2
    # CLAMP nas bordas: o chip completo (avatar+nome+handle) é bem mais largo que
    # o losango — ancorado num cx de canto (slide numerado) ele estourava o quadro
    # e o handle saía cortado (visto na prova offline do M-107).
    edge = int(0.031 * img.width)
    x0 = max(edge, min(x0, img.width - edge - total))
    # Avatar circular real (make_avatar cai no monograma se a foto falhar).
    accent = DRAMATIC_ACCENT
    avatar = make_avatar(avatar_path, name or handle, av, accent)
    img.paste(avatar, (x0, y - int(2 * scale)), avatar)
    tx = x0 + av + gap_av
    # cor com contraste automático + stroke na cor oposta (legível em qualquer fundo)
    sw = max(1, int(2 * scale))
    if use_dark:
        name_fill, handle_fill, stroke = DRAMATIC_INK, (90, 96, 104), (255, 255, 255, 150)
    else:
        name_fill, handle_fill, stroke = DRAMATIC_WHITE, (196, 200, 208), (0, 0, 0, 150)
    # bloco empilhado centralizado na altura do avatar
    _, nh = _dramatic_measure(draw, name or "A", name_fnt)
    _, hh = _dramatic_measure(draw, handle_txt or "A", handle_fnt)
    line_gap = int(4 * scale)
    block_h = (nh if name else 0) + (line_gap + hh if handle_txt and name else (hh if handle_txt else 0))
    ty = y + (av - block_h) // 2 - int(2 * scale)
    if name:
        draw.text((tx, ty), name, font=name_fnt, fill=name_fill,
                  stroke_width=sw, stroke_fill=stroke)
        ty += nh + line_gap
    if handle_txt:
        draw.text((tx, ty), handle_txt, font=handle_fnt, fill=handle_fill,
                  stroke_width=sw, stroke_fill=stroke)


def _dramatic_brand(draw, cx, y, handle, scale=1.0, light=True, base=None,
                    avatar_path=None, author_name=None, img=None):
    """Spark losango ciano + @handle centralizado em cx.

    CONTRASTE AUTOMÁTICO: se `base` (a imagem de fundo RGBA) for passada, amostra
    a luminância média EXATAMENTE sob o handle e escolhe texto ESCURO (fundo
    claro) ou CLARO (fundo escuro). Sempre desenha com um CONTORNO na cor oposta
    (stroke) — assim o @ fica legível em qualquer foto (clara, escura ou mista) e
    nunca some no fundo (queixa do fundador: @ branco em foto quase-branca). Sem
    `base`, mantém o comportamento por `light` (slides de fundo branco).

    M-107 #2 — QUANDO `avatar_path` + `author_name` chegam (e `img` para colar o
    avatar), desenha o CHIP COMPLETO (avatar circular + nome bold + handle cinza),
    SEM selo de verificado. Sem eles → o losango + @handle de sempre."""
    # amostra de luminância (compartilhada pelo losango e pelo chip completo)
    use_dark_default = not light
    if avatar_path and author_name and img is not None:
        use_dark = use_dark_default
        if base is not None:
            try:
                th = int(48 * scale)
                box = (max(0, cx - int(160 * scale)), max(0, y),
                       min(base.width, cx + int(160 * scale)), min(base.height, y + th))
                avg = base.convert("RGB").crop(box).resize((1, 1), Image.BILINEAR).getpixel((0, 0))
                lum = 0.299 * avg[0] + 0.587 * avg[1] + 0.114 * avg[2]
                use_dark = lum >= 150
            except Exception:
                pass
        _dramatic_identity_chip(draw, cx, y, handle, author_name, avatar_path,
                                scale, use_dark, img)
        return
    txt = f"@{handle}" if handle else "@"
    fnt = load_light_font(int(30 * scale))
    tw = _dramatic_measure(draw, txt, fnt)[0]
    r = int(11 * scale)
    gap = int(14 * scale)
    total = r * 2 + gap + tw
    x0 = cx - total // 2
    midy = y + int(16 * scale)
    draw.polygon(
        [(x0 + r, midy - r), (x0 + 2 * r, midy), (x0 + r, midy + r), (x0, midy)],
        fill=DRAMATIC_ACCENT,
    )
    tx = x0 + 2 * r + gap
    use_dark = not light
    if base is not None:
        try:
            th = int(40 * scale)
            box = (
                max(0, x0), max(0, y),
                min(base.width, x0 + total), min(base.height, y + th),
            )
            avg = base.convert("RGB").crop(box).resize((1, 1), Image.BILINEAR).getpixel((0, 0))
            lum = 0.299 * avg[0] + 0.587 * avg[1] + 0.114 * avg[2]
            use_dark = lum >= 150  # fundo claro → texto escuro
        except Exception:
            pass
    sw = max(1, int(2 * scale))
    if use_dark:
        draw.text((tx, y), txt, font=fnt, fill=DRAMATIC_INK,
                  stroke_width=sw, stroke_fill=(255, 255, 255, 150))
    else:
        draw.text((tx, y), txt, font=fnt, fill=DRAMATIC_WHITE,
                  stroke_width=sw, stroke_fill=(0, 0, 0, 150))


def _dramatic_pill(draw, cx, y, text, fnt, pad_x=34, pad_y=18, fill=DRAMATIC_WHITE,
                   fg=DRAMATIC_NEAR_BLACK, radius=40):
    tw, th = _dramatic_measure(draw, text, fnt)
    w = tw + pad_x * 2
    h = th + pad_y * 2
    x0 = cx - w // 2
    draw.rounded_rectangle([x0, y, x0 + w, y + h], radius=radius, fill=fill)
    draw.text((x0 + pad_x, y + pad_y - 2), text, font=fnt, fill=fg)
    return h


def _brand_grade(photo, palette):
    """M-106 #2 — GRADE DE COR DA MARCA sobre toda foto de fundo.

    Sem isto, cada slide chegava com a cor crua da fonte (verde-limao de stock,
    matrix, videogame) e o carrossel nao parecia UMA marca. Receita (Pillow puro):
    dessatura ~40%%, multiplica suavemente com o gradiente da paleta do nicho e
    preserva profundidade re-misturando com a foto dessaturada. E o equivalente
    raster do REEL_STYLE_SUFFIX que o degrau Gemini ja pede por prompt - agora os
    degraus screenshot e stock saem com a MESMA identidade.
    Kill-switch: env BRAND_GRADE=off (herdado da task; ver BRAND_GRADE_ON).
    """
    bg1 = hex_to_rgb(palette["bg1"])
    bg2 = hex_to_rgb(palette["bg2"])
    desat = ImageEnhance.Color(photo).enhance(0.6)
    grad = draw_gradient(photo.size, bg1, bg2).convert("RGB")
    # multiply puxa a foto para o range tonal da marca; blend 0.65/0.35 mantem
    # a leitura da foto (multiply puro escureceria demais fundo claro).
    tinted = ImageChops.multiply(desat, grad)
    graded = Image.blend(desat, tinted, 0.35)
    # leve reforco de contraste para a foto nao ficar "lavada" pos-multiply.
    return ImageEnhance.Contrast(graded).enhance(1.06)


# M-106 #2 — kill-switch da grade de cor (o processo Python herda o env da task).
BRAND_GRADE_ON = os.environ.get("BRAND_GRADE", "on").lower() != "off"


def _dramatic_base(width, height, bg_path, palette, brand_grade=BRAND_GRADE_ON):
    """Fundo dos slides com foto: usa a imagem IA (cover) ou cai para gradiente do nicho."""
    if bg_path and isinstance(bg_path, str) and os.path.exists(bg_path):
        try:
            photo = cover_resize(Image.open(bg_path).convert("RGB"), (width, height))
            if brand_grade:
                photo = _brand_grade(photo, palette)
            return photo.convert("RGBA")
        except Exception as e:
            print(f"[WARN] dramatic background_path falhou ({e}), usando gradiente", file=sys.stderr)
    bg1 = hex_to_rgb(palette["bg1"])
    bg2 = hex_to_rgb(palette["bg2"])
    return draw_gradient((width, height), bg1, bg2).convert("RGBA")


def _dramatic_draw_lines_stroke(draw, lines, fnt, x, y, line_h, fill, stroke_w, stroke_fill):
    """Como _dramatic_draw_lines, mas com CONTORNO (stroke) por linha — peso de
    manchete de tabloide (M-107 #11). Alinhado à esquerda."""
    for ln in lines:
        draw.text((x, y), ln, font=fnt, fill=fill,
                  stroke_width=stroke_w, stroke_fill=stroke_fill)
        y += line_h
    return y


def _dramatic_cover(width, height, headline, bg_path, handle, palette,
                    logo_path=None, avatar_path=None, author_name=None,
                    swipe_pill=True):
    M = int(84 * width / 1080.0)
    # A CAPA continua FULL-BLEED (5/5 capas de referência são full-bleed) — só o
    # miolo (numerados) virou card controlado (M-107 #8).
    base = _dramatic_base(width, height, bg_path, palette)
    # M-107 #11 — tarja inferior mais DENSA e começando um pouco mais alto (peso
    # de manchete de tabloide): alpha máx 246→252, start 0.415→0.40.
    base = Image.alpha_composite(
        base,
        _dramatic_bottom_gradient(width, height, int(height * 0.40), int(height * 0.763), 252),
    )
    d = ImageDraw.Draw(base)
    fnt, lines, lh = _dramatic_fit(
        d, headline.upper(), load_archivo, width - 2 * M, int(height * 0.42),
        int(86 * width / 1080.0), int(44 * width / 1080.0), 1.04
    )
    block_h = len(lines) * lh
    y = int(height * 0.881) - block_h
    # M-107 #11 — STROKE sutil na manchete (preto translúcido) → ganha peso de
    # tabloide e nunca some na foto sob a tarja.
    _dramatic_draw_lines_stroke(
        d, lines, fnt, M, y, lh, DRAMATIC_WHITE,
        max(2, int(3 * width / 1080.0)), (0, 0, 0, 170),
    )
    # M-107 #6 — LOGO REAL da marca da notícia (logo.dev) como selo na capa, quando
    # o post é sobre uma empresa/produto específico (slideDomains[0] != "").
    # Selo PEQUENO de canto (small=True): 6/8 capas de referência trazem o logo
    # discreto — o selo grande centrado é só do miolo.
    if logo_path:
        base = _dramatic_logo_badge(base, logo_path, width, height, small=True)
        d = ImageDraw.Draw(base)
    # M-106 #6 — handle no TOPO da capa (antes flutuava no MEIO da foto, em area
    # ocupada/clara); topo e a zona morta visual, como nos slides numerados.
    # M-107 #2 — chip completo (avatar+nome+handle) quando disponível.
    _dramatic_brand(d, width // 2, int(height * 0.052), handle, light=True, base=base,
                    avatar_path=avatar_path, author_name=author_name, img=base)
    if swipe_pill:
        _dramatic_pill(d, width // 2, int(height * 0.924), "Deslize para o lado  →",
                       load_light_font(int(30 * width / 1080.0)))
    return base.convert("RGB")


def _dramatic_logo_badge(base, logo_path, width, height, small=False):
    """Cola o LOGO REAL da ferramenta (logo.dev) como um selo branco arredondado
    no terço superior do slide — a 'cara' real da ferramenta valida a coerência
    do conteúdo (pedido do fundador). `base` é RGBA. Falha graciosamente
    (retorna base intacta) se o arquivo não abrir / for inválido.

    M-107 #6 — `small=True` (CAPA): selo DISCRETO no canto superior esquerdo
    (nas referências o logo da capa é pequeno; o selo grande centrado brigaria
    com a manchete e o chip). O selo grande centrado segue nos numerados."""
    try:
        logo = Image.open(logo_path).convert("RGBA")
    except Exception:
        return base
    lw, lh = logo.size
    if lw <= 0 or lh <= 0:
        return base
    badge_w = int((190 if small else 440) * width / 1080.0)
    pad = int((24 if small else 52) * width / 1080.0)
    inner = badge_w - 2 * pad
    scale = min(inner / lw, inner / lh)
    nw, nh = max(1, int(lw * scale)), max(1, int(lh * scale))
    logo = logo.resize((nw, nh), Image.LANCZOS)
    badge_h = nh + 2 * pad
    bx = int(84 * width / 1080.0) if small else (width - badge_w) // 2
    by = int(120 * width / 1080.0) if small else int(height * 0.135)
    card = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    cd = ImageDraw.Draw(card)
    cd.rounded_rectangle(
        [bx, by, bx + badge_w, by + badge_h],
        radius=int(30 * width / 1080.0), fill=(255, 255, 255, 247),
    )
    card.paste(logo, (bx + (badge_w - nw) // 2, by + (badge_h - nh) // 2), logo)
    return Image.alpha_composite(base, card)


def _dramatic_photo_card(base, bg_path, palette, width, height, top, card_h):
    """M-107 #8 — GABARITO VISUAL FIXO: a foto do slide numerado entra como CARD
    CONTROLADO (faixa superior arredondada) sobre a base preta da marca, em vez de
    full-bleed atrás do texto. 7/8 referências usam foto controlada sobre base
    preta → o post inteiro ganha cara de UM sistema. A foto recebe o _brand_grade
    (M-106) e uma borda sutil (branco a 12%). `base` é RGBA (o gradiente da marca).
    Falha graciosa: sem foto/erro → devolve `base` intacta (fica só o gradiente)."""
    if not (bg_path and isinstance(bg_path, str) and os.path.exists(bg_path)):
        return base
    try:
        photo = cover_resize(Image.open(bg_path).convert("RGB"), (width, card_h))
        if BRAND_GRADE_ON:
            photo = _brand_grade(photo, palette)
        radius = int(28 * width / 1080.0)
        mask = Image.new("L", (width, card_h), 0)
        ImageDraw.Draw(mask).rounded_rectangle(
            [0, 0, width - 1, card_h - 1], radius=radius, fill=255
        )
        card = Image.new("RGBA", (width, card_h), (0, 0, 0, 0))
        card.paste(photo, (0, 0), mask)
        base.paste(card, (0, top), card)
        # Borda sutil (1-2px, branco a 12%) para separar o card do fundo preto.
        bd = ImageDraw.Draw(base)
        bd.rounded_rectangle(
            [0, top, width - 1, top + card_h - 1],
            radius=radius, outline=(255, 255, 255, 31),
            width=max(1, int(2 * width / 1080.0)),
        )
    except Exception as e:
        print(f"[WARN] dramatic photo card falhou ({e}), só gradiente", file=sys.stderr)
    return base


def _dramatic_numbered(width, height, number, title, subtitle, bg_path, handle, palette,
                       logo_path=None, avatar_path=None, author_name=None):
    M = int(84 * width / 1080.0)
    # M-107 #8 — o FUNDO é SEMPRE o gradiente escuro da marca (nunca a foto
    # full-bleed): a foto vira um CARD controlado na faixa superior. Sem isso cada
    # slide chegava com uma foto crua diferente e o carrossel parecia 7 posts.
    bg1 = hex_to_rgb(palette["bg1"])
    bg2 = hex_to_rgb(palette["bg2"])
    base = draw_gradient((width, height), bg1, bg2).convert("RGBA")
    # Foto como CARD arredondado na faixa de topo (~52% da altura) com brand grade
    # e borda sutil. Sem foto → fica só o gradiente da marca (coerente).
    card_h = int(height * 0.52)
    base = _dramatic_photo_card(base, bg_path, palette, width, height, 0, card_h)
    # M-107 #1 — NUMERAL removido: 0/11 referências numeram; a progressão é guiada
    # pela capa "deslize" (reverte o numeral do M-100). Sem faixa de topo vazia
    # para ancorar → não há mais numeral fantasma.
    d = ImageDraw.Draw(base)
    head = title.upper() if title else str(number)
    fnt, lines, lh = _dramatic_fit(
        d, head, load_archivo, width - 2 * M, int(height * 0.20),
        int(64 * width / 1080.0), int(40 * width / 1080.0), 1.05
    )
    # M-106 #6 — TETO de densidade do subtitulo: 3 linhas. Primeiro tenta 39px;
    # se estourar, reduz para 34px; ainda estourando, trunca na 3a linha com
    # reticencias. O subtitulo agora fica sobre o GRADIENTE (não sobre a foto),
    # então é sempre legível.
    sfnt = load_light_font(int(39 * width / 1080.0))
    slines = _dramatic_wrap(d, subtitle, sfnt, width - 2 * M) if subtitle else []
    if len(slines) > 3:
        sfnt = load_light_font(int(34 * width / 1080.0))
        slines = _dramatic_wrap(d, subtitle, sfnt, width - 2 * M)
    if len(slines) > 3:
        slines = slines[:3]
        slines[-1] = slines[-1].rstrip(" .,;:") + "…"
    sasc, sdesc = sfnt.getmetrics()
    slh = int((sasc + sdesc) * 1.22)
    gap = int(26 * width / 1080.0)
    total = len(lines) * lh + (gap + len(slines) * slh if slines else 0)
    # Bloco título+subtítulo ancorado EMBAIXO, sobre o gradiente (abaixo do card).
    y = int(height * 0.905) - total
    d.rounded_rectangle(
        [M, y - int(34 * width / 1080.0), M + int(70 * width / 1080.0), y - int(24 * width / 1080.0)],
        radius=int(6 * width / 1080.0), fill=DRAMATIC_ACCENT,
    )
    y = _dramatic_draw_lines(d, lines, fnt, M, y, lh, DRAMATIC_WHITE)
    if slines:
        y += gap
        _dramatic_draw_lines(d, slines, sfnt, M, y, slh, (232, 234, 238))
    # M-107 #2 — chip de identidade completo (avatar + nome + handle) quando há
    # avatar/nome; senão losango + @handle (comportamento atual). Posição de topo.
    _dramatic_brand(d, width - int(215 * width / 1080.0), int(70 * width / 1080.0),
                    handle, scale=0.92, light=True, base=base,
                    avatar_path=avatar_path, author_name=author_name, img=base)
    if logo_path:
        base = _dramatic_logo_badge(base, logo_path, width, height)
    return base.convert("RGB")


def _dramatic_text(width, height, text, handle, avatar_path=None, author_name=None):
    M = int(84 * width / 1080.0)
    base = Image.new("RGB", (width, height), DRAMATIC_WHITE)
    d = ImageDraw.Draw(base)
    # Quebra o texto em parágrafos: 1º vira "lead" (bold grande), os demais "body".
    parts = [p.strip() for p in (text or "").split("\n") if p.strip()]
    if len(parts) <= 1:
        chunks = [s.strip() for s in (text or "").split(". ") if s.strip()]
        parts = []
        if chunks:
            parts.append(chunks[0] + ("." if not chunks[0].endswith(".") else ""))
            if len(chunks) > 1:
                rest = ". ".join(chunks[1:])
                parts.append(rest + ("." if not rest.endswith(".") else ""))
    blocks = []
    for i, p in enumerate(parts):
        blocks.append((p, "lead" if i == 0 else "body"))
    y = int(height * 0.111)
    for txt, kind in blocks:
        if kind == "lead":
            fnt = load_archivo(int(56 * width / 1080.0)); fill = DRAMATIC_INK; lead = 1.12; gp = int(40 * width / 1080.0)
        else:
            fnt = load_light_font(int(41 * width / 1080.0)); fill = (44, 46, 52); lead = 1.34; gp = int(34 * width / 1080.0)
        lines = _dramatic_wrap(d, txt, fnt, width - 2 * M)
        asc, desc = fnt.getmetrics()
        lh = int((asc + desc) * lead)
        y = _dramatic_draw_lines(d, lines, fnt, M, y, lh, fill)
        y += gp
    # M-107 #2 — chip completo no rodapé (fundo branco → contraste escuro).
    _dramatic_brand(d, width // 2, int(height * 0.926), handle, light=False,
                    avatar_path=avatar_path, author_name=author_name, img=base)
    return base


def _dramatic_cta(width, height, headline, accent_word, before, after, handle,
                  avatar_path=None, author_name=None):
    """M-106 #6 — CTA com CAIXA DE COMANDO: pergunta em Archivo + palavra de
    comando (COMENTA/SALVA/...) numa caixa violeta gigante, bloco CENTRADO
    verticalmente (antes ancorava no topo e a metade de baixo ficava vazia;
    e a altura da caixa era medida no prefixo `before` — com before vazio a
    caixa colapsava e a palavra transbordava)."""
    M = int(84 * width / 1080.0)
    base = Image.new("RGB", (width, height), DRAMATIC_WHITE)
    d = ImageDraw.Draw(base)
    _dramatic_brand(d, width // 2, int(height * 0.082), handle, scale=1.15, light=False,
                    avatar_path=avatar_path, author_name=author_name, img=base)
    # mede tudo ANTES pra centralizar o conjunto (pergunta + caixa + apoio)
    fnt, lines, lh = _dramatic_fit(
        d, headline, load_archivo, width - 2 * M, int(height * 0.31),
        int(60 * width / 1080.0), int(40 * width / 1080.0), 1.12
    )
    head_h = len(lines) * lh
    gap1 = int(64 * width / 1080.0)
    cfnt = load_archivo(int(52 * width / 1080.0))
    aw, ah = _dramatic_measure(d, accent_word, cfnt)
    pad_x = int(40 * width / 1080.0)
    pad_y = int(24 * width / 1080.0)
    box_w = aw + pad_x * 2
    box_h = ah + pad_y * 2
    afnt = load_light_font(int(44 * width / 1080.0))
    alines = _dramatic_wrap(d, after, afnt, width - 2 * M) if after else []
    aasc, adesc = afnt.getmetrics()
    alh = int((aasc + adesc) * 1.3)
    gap2 = int(50 * width / 1080.0) if alines else 0
    total_h = head_h + gap1 + box_h + (gap2 + len(alines) * alh)
    y = max(int(height * 0.22), (height - total_h) // 2)
    y = _dramatic_draw_lines(d, lines, fnt, M, y, lh, DRAMATIC_INK)
    y += gap1
    bx = (width - box_w) // 2
    d.rounded_rectangle(
        [bx, y, bx + box_w, y + box_h],
        radius=int(20 * width / 1080.0), fill=DRAMATIC_HILITE,
    )
    d.text((bx + pad_x, y + pad_y - int(4 * width / 1080.0)), accent_word,
           font=cfnt, fill=DRAMATIC_WHITE)
    if alines:
        y2 = y + box_h + gap2
        _dramatic_draw_lines(d, alines, afnt, M, y2, alh, (44, 46, 52),
                             align="center", center_w=width - 2 * M)
    return base


def _diagonal_gradient(size, c1, c2):
    """Gradiente DIAGONAL (topo-esq → base-dir) c1→c2, sem numpy. Base do slide de
    conversão (pattern-interrupt vibrante, oposto ao resto do post). Implementado
    por composição barata de um gradiente vertical + uma máscara horizontal."""
    w, h = size
    vert = Image.new("RGB", (w, h), c1)
    vd = ImageDraw.Draw(vert)
    for y in range(h):
        t = y / max(1, h - 1)
        vd.line([(0, y), (w, y)], fill=(
            int(c1[0] + (c2[0] - c1[0]) * t),
            int(c1[1] + (c2[1] - c1[1]) * t),
            int(c1[2] + (c2[2] - c1[2]) * t),
        ))
    horiz = Image.new("L", (w, h), 0)
    hd = ImageDraw.Draw(horiz)
    step = max(2, w // 256)
    for x in range(0, w, step):
        hd.line([(x, 0), (x, h)], fill=int(255 * (x / max(1, w - 1))), width=step)
    c2img = Image.new("RGB", (w, h), c2)
    return Image.composite(c2img, vert, horiz)


def _dramatic_follow(width, height, handle, author_name, avatar_path, palette):
    """M-107 #1/#6 (item 1 da fila) — SLIDE DE CONVERSÃO DEDICADO (o mais valioso).
    5/5 carrosséis de referência fecham com um slide-CTA visual de follow com prova
    social. Aqui: fundo pattern-interrupt (gradiente accent→violeta VIBRANTE
    diagonal, OPOSTO ao resto do post) + card branco central com avatar circular
    REAL grande, nome bold, @handle cinza, botão IG "Seguir" azul e uma linha de
    benefício. SEM selo de verificado (a conta não é verificada — seria desonesto)."""
    s = width / 1080.0
    # Pattern-interrupt: accent (ciano da marca) → violeta vibrante, diagonal.
    bg = _diagonal_gradient((width, height), DRAMATIC_ACCENT, DRAMATIC_HILITE).convert("RGBA")
    d = ImageDraw.Draw(bg, "RGBA")
    # partículas/pontos sutis (textura, quebra o gradiente liso)
    import random as _random
    rng = _random.Random(42)  # determinístico → mesmo resultado em dev e prod
    for _ in range(90):
        px = rng.randint(0, width - 1)
        py = rng.randint(0, height - 1)
        pr = int(rng.choice([3, 4, 6, 8]) * s)
        d.ellipse([px - pr, py - pr, px + pr, py + pr], fill=(255, 255, 255, 26))

    # Card branco arredondado central
    card_w = int(820 * s)
    card_h = int(880 * s)
    cx0 = (width - card_w) // 2
    cy0 = (height - card_h) // 2
    radius = int(48 * s)
    # sombra suave
    shadow = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle(
        [cx0, cy0 + int(16 * s), cx0 + card_w, cy0 + card_h + int(24 * s)],
        radius=radius, fill=(0, 0, 0, 90),
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(int(26 * s)))
    bg = Image.alpha_composite(bg, shadow)
    d = ImageDraw.Draw(bg, "RGBA")
    d.rounded_rectangle([cx0, cy0, cx0 + card_w, cy0 + card_h],
                        radius=radius, fill=(255, 255, 255, 255))

    ccx = width // 2  # centro horizontal do card
    ink = (17, 18, 20)
    muted = (110, 116, 124)
    cur_y = cy0 + int(80 * s)

    # Avatar circular REAL grande (~180px), com anel accent fino
    av = int(180 * s)
    ring = int(6 * s)
    ax = ccx - av // 2
    d.ellipse([ax - ring, cur_y - ring, ax + av + ring, cur_y + av + ring],
              fill=DRAMATIC_ACCENT + (255,))
    avatar = make_avatar(avatar_path, author_name or handle, av, DRAMATIC_ACCENT)
    bg.paste(avatar, (ax, cur_y), avatar)
    d = ImageDraw.Draw(bg, "RGBA")
    cur_y += av + int(44 * s)

    # Nome em bold preto
    name = _clean_author_name((author_name or (str(handle).replace("_", " ").title() if handle else "")).strip())
    if name:
        nfnt = load_inter(int(50 * s), 700)
        # encolhe se não couber no card
        while _dramatic_measure(d, name, nfnt)[0] > card_w - int(80 * s) and nfnt.size > int(30 * s):
            nfnt = load_inter(nfnt.size - int(2 * s), 700)
        nw, nh = _dramatic_measure(d, name, nfnt)
        d.text((ccx - nw // 2, cur_y), name, font=nfnt, fill=ink)
        cur_y += nh + int(20 * s)

    # @handle em cinza
    if handle:
        hfnt = load_light_font(int(36 * s))
        htxt = f"@{handle}"
        hw, hh = _dramatic_measure(d, htxt, hfnt)
        d.text((ccx - hw // 2, cur_y), htxt, font=hfnt, fill=muted)
        cur_y += hh + int(52 * s)
    else:
        cur_y += int(52 * s)

    # Botão IG "Seguir" (retângulo arredondado azul #0095F6, texto branco)
    ig_blue = (0, 149, 246)
    bfnt = load_inter(int(40 * s), 700)
    btxt = "Seguir"
    bw_txt, bh_txt = _dramatic_measure(d, btxt, bfnt)
    btn_w = max(int(360 * s), bw_txt + int(120 * s))
    btn_h = int(88 * s)
    bx0 = ccx - btn_w // 2
    d.rounded_rectangle([bx0, cur_y, bx0 + btn_w, cur_y + btn_h],
                        radius=int(18 * s), fill=ig_blue + (255,))
    d.text((ccx - bw_txt // 2, cur_y + (btn_h - bh_txt) // 2 - int(4 * s)),
           btxt, font=bfnt, fill=(255, 255, 255))
    cur_y += btn_h + int(44 * s)

    # Linha de benefício em cinza escuro
    benefit = "IA na prática, todo dia"
    efnt = load_light_font(int(34 * s))
    ew, eh = _dramatic_measure(d, benefit, efnt)
    d.text((ccx - ew // 2, cur_y), benefit, font=efnt, fill=(70, 74, 82))

    return bg.convert("RGB")


def _dramatic_proof(width, height, proof, handle, author_name, avatar_path, palette):
    """M-110 #prova-documental — SLIDE DE PROVA: card branco/creme recriando a FONTE
    da notícia sobre o gradiente escuro da marca. "A arte AFIRMA, a evidência
    QUANTIFICA": 6/11 concorrentes usam screenshot/recriação de fonte externa.
    Layout do card: pill "FONTE" (accent) no topo → nome do veículo (Inter bold caps)
    → manchete REAL em serif grande → data em cinza → linha divisória → URL REAL (JÁ
    validada pelo motor contra o brief) em itálico cinza pequeno na base. Chip de
    identidade no topo do slide. SEM selo de verificado (a conta não é verificada).

    A url é desenhada DETERMINÍSTICAMENTE a partir do dado já validado — a IA nunca
    "escreve URL solta". Best-effort no chamador: qualquer erro aqui não derruba o
    carrossel (o carousel-task captura). `proof` = {publisher, headline, dateISO?, url}."""
    s = width / 1080.0
    pub = str((proof or {}).get("publisher") or "").strip()
    headline = str((proof or {}).get("headline") or "").strip()
    date_iso = str((proof or {}).get("dateISO") or "").strip()
    url = str((proof or {}).get("url") or "").strip()
    handle = (handle or "").lstrip("@") or None

    # Fundo: gradiente escuro da marca (mesma identidade dos outros slides).
    bg1 = hex_to_rgb(palette["bg1"])
    bg2 = hex_to_rgb(palette["bg2"])
    base = draw_gradient((width, height), bg1, bg2).convert("RGBA")
    d = ImageDraw.Draw(base, "RGBA")

    # Chip de identidade no TOPO do slide (mesmo padrão das outras — canto/topo).
    author_name = (author_name or "").strip() or None
    _dramatic_brand(d, width // 2, int(0.052 * height), handle, scale=1.0, light=True,
                    base=base, avatar_path=avatar_path, author_name=author_name, img=base)

    # ── CARD branco/creme arredondado central (~86% da largura) ──
    card_w = int(width * 0.86)
    cx0 = (width - card_w) // 2
    pad = int(58 * s)               # respiro interno do card
    inner_w = card_w - 2 * pad
    cream = (250, 249, 245)         # branco/creme (papel), não branco puro
    ink = (24, 24, 27)
    muted = (120, 124, 132)

    # ── medição do conteúdo p/ dimensionar a altura do card ──
    # Pill "FONTE"
    pill_fnt = load_inter(int(24 * s), 700)
    pill_txt = "FONTE"
    # Publisher (Inter bold, caixa alta, pequeno)
    pub_fnt = load_inter(int(34 * s), 800)
    pub_up = pub.upper()
    # Manchete em serif grande (auto-fit por redução até caber em 4 linhas)
    def _fit_headline(max_lines=4):
        size = int(64 * s)
        min_size = int(38 * s)
        while size >= min_size:
            fnt, is_serif = load_serif_bold(size)
            lines = _dramatic_wrap(d, headline, fnt, inner_w)
            if len(lines) <= max_lines:
                return fnt, lines, is_serif
            size -= 2
        fnt, is_serif = load_serif_bold(min_size)
        lines = _dramatic_wrap(d, headline, fnt, inner_w)[:max_lines]
        if lines:
            lines[-1] = lines[-1].rstrip(" .,;:") + "…"
        return fnt, lines, is_serif
    hl_fnt, hl_lines, _hl_serif = _fit_headline()
    hasc, hdesc = hl_fnt.getmetrics()
    hl_lh = int((hasc + hdesc) * 1.14)
    # Data (cinza)
    date_fnt = load_light_font(int(28 * s))
    # URL em itálico cinza pequeno (tenta itálico do sistema; senão light comum)
    url_fnt = load_italic(int(27 * s))
    url_display = _shorten_url(url, url_fnt, d, inner_w)

    # alturas de cada bloco (com gaps)
    _, pill_h = _dramatic_measure(d, pill_txt, pill_fnt)
    pill_box_h = pill_h + int(20 * s)
    _, pub_h = _dramatic_measure(d, pub_up or "A", pub_fnt)
    _, date_h = _dramatic_measure(d, date_iso or "A", date_fnt)
    _, url_h = _dramatic_measure(d, url_display or "A", url_fnt)
    gap_pill = int(30 * s)
    gap_pub = int(26 * s)
    gap_after_hl = int(30 * s)
    gap_before_div = int(28 * s)
    gap_after_div = int(28 * s)
    hl_block = len(hl_lines) * hl_lh
    content_h = (
        pill_box_h + gap_pill
        + pub_h + gap_pub
        + hl_block + gap_after_hl
        + (date_h if date_iso else 0)
        + gap_before_div + gap_after_div
        + url_h
    )
    card_h = content_h + 2 * pad
    # centraliza o card verticalmente (com leve deslocamento p/ o chip do topo)
    cy0 = max(int(0.15 * height), (height - card_h) // 2 + int(12 * s))

    # sombra suave do card
    shadow = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).rounded_rectangle(
        [cx0, cy0 + int(14 * s), cx0 + card_w, cy0 + card_h + int(22 * s)],
        radius=int(40 * s), fill=(0, 0, 0, 100),
    )
    shadow = shadow.filter(ImageFilter.GaussianBlur(int(24 * s)))
    base = Image.alpha_composite(base, shadow)
    d = ImageDraw.Draw(base, "RGBA")
    d.rounded_rectangle([cx0, cy0, cx0 + card_w, cy0 + card_h],
                        radius=int(40 * s), fill=cream + (255,))

    accent = DRAMATIC_ACCENT
    x = cx0 + pad
    y = cy0 + pad

    # Pill "FONTE" (accent) — canto superior esquerdo do card.
    pw = _dramatic_measure(d, pill_txt, pill_fnt)[0] + int(28 * s)
    d.rounded_rectangle([x, y, x + pw, y + pill_box_h],
                        radius=int(pill_box_h // 2), fill=accent + (255,))
    d.text((x + int(14 * s), y + (pill_box_h - pill_h) // 2 - int(2 * s)),
           pill_txt, font=pill_fnt, fill=(10, 20, 24))
    y += pill_box_h + gap_pill

    # Nome do veículo (Inter bold, caixa alta).
    if pub_up:
        d.text((x, y), pub_up, font=pub_fnt, fill=ink)
    y += pub_h + gap_pub

    # Manchete REAL em serif grande.
    for ln in hl_lines:
        d.text((x, y), ln, font=hl_fnt, fill=ink)
        y += hl_lh
    # após o loop, y já está no fim do bloco da manchete; adiciona o gap acordado.
    y += gap_after_hl

    # Data em cinza.
    if date_iso:
        d.text((x, y), _format_date_pt(date_iso), font=date_fnt, fill=muted)
        y += date_h
    y += gap_before_div

    # Linha divisória sutil.
    d.line([(x, y), (x + inner_w, y)], fill=(220, 218, 210, 255),
           width=max(1, int(2 * s)))
    y += gap_after_div

    # URL REAL em itálico cinza pequeno (JÁ validada pelo motor).
    if url_display:
        d.text((x, y), url_display, font=url_fnt, fill=(140, 144, 152))

    return base.convert("RGB")


def load_italic(size: int) -> ImageFont.FreeTypeFont:
    """M-110 — fonte ITÁLICA para a URL do card de prova. Tenta itálicos do sistema;
    fallback gracioso → fonte light comum (a URL só perde o itálico, segue legível)."""
    candidates = [
        "/usr/share/fonts/truetype/dejavu/DejaVuSans-Oblique.ttf",
        "/usr/share/fonts/truetype/liberation/LiberationSans-Italic.ttf",
        "/usr/share/fonts/truetype/liberation2/LiberationSans-Italic.ttf",
        "C:/Windows/Fonts/ariali.ttf",
        "C:/Windows/Fonts/georgiai.ttf",
    ]
    for path in candidates:
        try:
            return ImageFont.truetype(path, size=size)
        except Exception:
            continue
    return load_light_font(size)


def _shorten_url(url: str, fnt, draw, max_w: int) -> str:
    """M-110 — encurta a URL p/ caber numa linha do card SEM inventar nada: tira só
    o esquema (https://) e o "www.", e trunca no meio do PATH com "…" quando estoura
    a largura (mantém o domínio inteiro, que é o que prova a fonte). PURA-ish (usa
    draw só p/ medir). Nunca acrescenta caractere ao domínio."""
    u = (url or "").strip()
    u = u.replace("https://", "").replace("http://", "")
    if u.startswith("www."):
        u = u[4:]
    if _dramatic_measure(draw, u, fnt)[0] <= max_w:
        return u
    # trunca preservando o domínio (antes da 1ª "/") e cortando o path.
    # PISO = o domínio inteiro: cortar dentro dele ("reuters.co…") viraria
    # atribuição de fonte ENGANOSA — exatamente o oposto do slide de prova
    # (pego em review adversarial do M-110). Se nem o domínio couber, devolve
    # o domínio inteiro mesmo estourando (o auto-fit da fonte resolve acima).
    slash = u.find("/")
    domain_part = u[:slash] if slash > 0 else u
    while len(u) > len(domain_part) and _dramatic_measure(draw, u + "…", fnt)[0] > max_w:
        u = u[:-1]
    if u == domain_part:
        return domain_part
    return (u + "…") if u else ""


def _format_date_pt(date_iso: str) -> str:
    """M-110 — formata YYYY-MM-DD como 'DD mmm YYYY' (pt-BR abreviado). Entrada fora
    do padrão → devolve como veio (fallback gracioso, nunca lança)."""
    import re as _re
    m = _re.match(r"^(\d{4})-(\d{2})-(\d{2})$", (date_iso or "").strip())
    if not m:
        return (date_iso or "").strip()
    meses = ["jan", "fev", "mar", "abr", "mai", "jun",
             "jul", "ago", "set", "out", "nov", "dez"]
    y, mo, dd = m.group(1), int(m.group(2)), m.group(3)
    if not (1 <= mo <= 12):
        return date_iso.strip()
    return f"{dd} {meses[mo - 1]} {y}"


def _strip_leading_number(text: str) -> str:
    """Remove um enumerador inicial ('1. ', '1)Item', '12) X') do título.

    O número GRANDE do slide quem coloca é o renderer (sn - 1). Se o roteirista
    (IA) também numerar o título, vira numeração DUPLA — ex.: head
    '1  1. CHATGPT / GEMINI', que o leitor enxerga como '1.1'.

    Regra: 1+ dígitos seguidos de '.'/')' cujo PRÓXIMO caractere NÃO seja dígito.
    Isso cobre tanto '1. CHATGPT' quanto '1.CHATGPT'/'1)Item' (sem espaço),
    e PRESERVA versões/decimais legítimos como '1.5x mais rápido', '3.0 update'
    e títulos sem separador como '5 ferramentas'/'2024 em IA'. Resto não-vazio.
    """
    if not text:
        return text
    s = text.lstrip()
    i = 0
    while i < len(s) and s[i].isdigit():
        i += 1
    if 0 < i < len(s) and s[i] in ".)" and (i + 1 >= len(s) or not s[i + 1].isdigit()):
        rest = s[i + 1:].lstrip()
        if rest:
            return rest
    return text


def render_dramatic(args: dict, width: int, height: int, palette: dict) -> Image.Image:
    """
    Carrossel "dramatic" (estilo @modocaverna). Decide o layout por POSIÇÃO do
    slide + delimitador "::" (ver convenção no cabeçalho da seção). Capa e slides
    numerados usam `background_path` (foto IA) quando disponível; senão, gradiente
    do nicho. Slide de texto e CTA são fundo branco.
    """
    text = (args.get("text", "") or "").replace("**", "").replace("*", "").replace("`", "")
    # Normaliza o handle: o chip/pill SEMPRE prepende "@", então um valor que já
    # venha com "@" viraria "@@handle" (visto na prova offline do M-107).
    handle = (args.get("instagram_handle") or "").lstrip("@") or None
    bg_path = args.get("background_path")
    sn = int(args.get("slide_number") or 1)
    ts = int(args.get("total_slides") or 1)
    # M-107 #2 — identidade do autor (chip completo avatar+nome+handle em TODOS
    # os layouts; régua: 7/8 concorrentes). Ausente → losango+@handle de sempre.
    author_name = (args.get("author_name") or "").strip() or None
    avatar_path = args.get("avatar_path")

    # M-107 #1 — SLIDE DE CONVERSÃO: flag curto-circuita o roteamento posicional
    # (o carousel-task appenda um slide sintético "__FOLLOW__" ao final; o texto
    # nunca é renderizado). Assim a numeração dos slides da IA não muda.
    if args.get("follow_slide"):
        return _dramatic_follow(
            width, height, handle, author_name, avatar_path, palette,
        )

    # M-110 — SLIDE DE PROVA DOCUMENTAL: a flag curto-circuita o roteamento
    # posicional (o carousel-task insere um slide sintético "__PROOF__" na posição
    # 2; o `text` nunca é renderizado). A url já foi validada pelo motor.
    proof = args.get("proof_slide")
    if proof:
        return _dramatic_proof(
            width, height, proof, handle, author_name, avatar_path, palette,
        )

    # CAPA — recebe também o logo da marca central (M-107 #6, slideDomains[0]).
    if sn == 1:
        return _dramatic_cover(width, height, text, bg_path, handle, palette,
                               logo_path=args.get("logo_path"),
                               avatar_path=avatar_path, author_name=author_name)

    # CTA (último slide)
    if sn == ts:
        segs = [s.strip() for s in text.split("::")]
        if len(segs) >= 2:
            headline = segs[0]
            accent_word = segs[1]
            after = segs[2] if len(segs) >= 3 else ""
        else:
            headline = segs[0] if segs else text
            accent_word = ""
            after = ""
        if not accent_word:
            # CTA simples: só a manchete, sem caixa violeta.
            base = Image.new("RGB", (width, height), DRAMATIC_WHITE)
            d = ImageDraw.Draw(base)
            M = int(84 * width / 1080.0)
            _dramatic_brand(d, width // 2, int(height * 0.111), handle, scale=1.15, light=False,
                            avatar_path=avatar_path, author_name=author_name, img=base)
            fnt, lines, lh = _dramatic_fit(
                d, headline, load_archivo, width - 2 * M, int(height * 0.45),
                int(60 * width / 1080.0), int(40 * width / 1080.0), 1.12
            )
            # M-106 #6 — bloco CENTRADO verticalmente (antes ancorava em 30%%
            # da altura e a metade de baixo ficava vazia).
            block_h = len(lines) * lh
            y0 = max(int(height * 0.24), (height - block_h) // 2)
            _dramatic_draw_lines(d, lines, fnt, M, y0, lh, DRAMATIC_INK)
            return base
        # M-106 #6 — a PALAVRA depois de "::" ja e o comando (COMENTA/SALVA/...);
        # o prefixo fixo "Comente" virava redundancia ("Comente COMENTA").
        return _dramatic_cta(width, height, headline, accent_word.upper(), "", after, handle,
                             avatar_path=avatar_path, author_name=author_name)

    # SLIDE DE TEXTO (penúltimo)
    if sn == ts - 1:
        return _dramatic_text(width, height, text, handle,
                              avatar_path=avatar_path, author_name=author_name)

    # SLIDE NUMERADO (demais) — número exibido = sn - 1 (capa é o slide 1, então
    # a 1ª ferramenta = slide 2 → exibe 1, batendo com a numeração PLANA da
    # legenda). O título é limpo de qualquer "N." que a IA tenha posto, senão
    # vira numeração dupla ('1  1. CHATGPT' = '1.1'). Ver _strip_leading_number.
    parts = text.split("::", 1)
    title = _strip_leading_number(parts[0].strip())
    subtitle = parts[1].strip() if len(parts) > 1 else ""
    # logo_path (OPCIONAL): logo real da ferramenta (logo.dev), quando o slide
    # cita uma ferramenta nomeada. Ausente → slide normal (sem selo).
    return _dramatic_numbered(
        width, height, sn - 1, title, subtitle, bg_path, handle, palette,
        logo_path=args.get("logo_path"),
        avatar_path=avatar_path, author_name=author_name,
    )


# ---------------------------------------------------------------------------
# M-179 — TEMPLATE "typographic" (MORTE AO TUTORIAL ILUSTRADO).
#
# POR QUÊ: o carrossel "tutorial ilustrado" (texto de passo + foto de banco
# achada por keyword) falhou 22 remendos porque pro passo de UI NÃO EXISTE foto
# de stock certa — o sistema pedia a genérica por design. O fundador decretou a
# morte do formato. O carrossel GERADO vira 100% TIPOGRÁFICO ("tweet em slides"):
# ZERO foto, 1 ideia por slide, identidade visual PRÓPRIA (Nebula: fundo escuro,
# acento ciano+violeta — a marca da casa; ver DRAMATIC_ACCENT/DRAMATIC_HILITE e a
# paleta de IA #0A0F2C→#241B4D). SEM foto, SEM stock, SEM screenshot de fundo.
#
# ANTI-"template repetido de Canva": a COMPOSIÇÃO varia de forma DETERMINÍSTICA
# por post — um seed derivado do HASH do texto do slide 1 escolhe entre 3 famílias
# de composição (alinhamento esquerda/centro, posição do bloco, acento ciano OU
# violeta, presença de barra/linha de destaque). Determinístico = testável e
# reprodutível (mesmo post → mesma arte em dev e em prod).
# ---------------------------------------------------------------------------

# Paleta Nebula (marca da casa) — independe do nicho: a identidade do carrossel
# gerado é SEMPRE a da casa (o fundador quer UMA cara consistente, ver W-25/painel).
NEBULA_BG1 = (10, 15, 44)      # #0A0F2C (azul-noite profundo)
NEBULA_BG2 = (36, 27, 77)      # #241B4D (violeta escuro)
NEBULA_CYAN = (34, 211, 238)   # #22d3ee (acento ciano da marca)
NEBULA_VIOLET = (124, 92, 255) # #7c5cff (acento violeta da marca)
NEBULA_INK = (245, 247, 250)   # texto claro sobre fundo escuro
NEBULA_MUTED = (150, 158, 178) # secundário (número/handle discretos)


def _typographic_seed(text: str) -> int:
    """Seed DETERMINÍSTICO derivado do texto do slide 1 (o post inteiro deriva
    dele). hashlib (não hash() nativo — este é randomizado por processo via
    PYTHONHASHSEED e quebraria a reprodutibilidade dev↔prod). Retorna um inteiro
    estável pro mesmo texto."""
    import hashlib
    h = hashlib.sha256((text or "").strip().encode("utf-8")).hexdigest()
    return int(h[:8], 16)


def _typographic_composition(seed: int) -> dict:
    """Escolhe UMA das 3 famílias de composição a partir do seed (determinístico).
    Varia: alinhamento (esquerda/centro), ancoragem vertical do bloco (baixo/
    centro/topo), acento (ciano OU violeta) e presença de barra/linha de destaque.
    Isto mata o "cara de template único de Canva" sem virar aleatório (o mesmo
    post rende SEMPRE a mesma composição — testável)."""
    variant = seed % 3
    # Acento alterna por um bit independente do variant (mais combinações visíveis
    # entre posts vizinhos, sem perder o determinismo).
    accent = NEBULA_CYAN if (seed // 3) % 2 == 0 else NEBULA_VIOLET
    if variant == 0:
        # A — esquerda, bloco ancorado EMBAIXO, barra de destaque (editorial).
        return {"align": "left", "anchor": "bottom", "accent": accent, "bar": True}
    if variant == 1:
        # B — centro, bloco CENTRADO, sem barra (poster limpo).
        return {"align": "center", "anchor": "center", "accent": accent, "bar": False}
    # C — esquerda, bloco no ALTO, linha de destaque acima (manchete de topo).
    return {"align": "left", "anchor": "top", "accent": accent, "bar": True}


def _typographic_bg(width, height, seed):
    """Fundo Nebula: gradiente escuro da marca + grão (quebra o liso 'de IA') +
    um brilho radial sutil de acento posicionado pelo seed (dá profundidade e
    varia entre posts sem custo de foto). Pillow puro, determinístico."""
    base = draw_gradient((width, height), NEBULA_BG1, NEBULA_BG2).convert("RGBA")
    # Brilho radial suave de acento (canto derivado do seed) — leve, só atmosfera.
    accent = NEBULA_CYAN if (seed // 3) % 2 == 0 else NEBULA_VIOLET
    corner = seed % 4  # 4 posições possíveis do brilho
    gx = (0.18 if corner in (0, 2) else 0.82)
    gy = (0.20 if corner in (0, 1) else 0.80)
    glow = Image.new("L", (width, height), 0)
    gd = ImageDraw.Draw(glow)
    r = int(min(width, height) * 0.55)
    cx, cy = int(width * gx), int(height * gy)
    gd.ellipse([cx - r, cy - r, cx + r, cy + r], fill=70)
    glow = glow.filter(ImageFilter.GaussianBlur(int(min(width, height) * 0.16)))
    tint = Image.new("RGBA", (width, height), accent + (0,))
    tint.putalpha(glow)
    base = Image.alpha_composite(base, tint)
    return base


def _typographic_footer(draw, width, height, handle, sn, ts, accent):
    """Rodapé comum dos slides tipográficos: @handle discreto à esquerda,
    "arraste →" nos não-últimos, e bolinhas de paginação centralizadas na base.
    Espelha a gramática visual do dramatic (M-81) na identidade Nebula."""
    s = width / 1080.0
    if handle:
        draw.text(
            (int(84 * s), height - int(70 * s)),
            f"@{handle}",
            font=load_light_font(int(28 * s)),
            fill=NEBULA_MUTED + (255,),
            anchor="la",
        )
    if not (sn and ts):
        return
    if sn < ts:
        draw.text(
            (width - int(84 * s), height - int(70 * s)),
            "arraste  →",
            font=load_inter(int(28 * s), 400),
            fill=accent + (255,),
            anchor="ra",
        )
    dot_r = int(7 * s)
    dot_gap = int(26 * s)
    span = (ts - 1) * dot_gap
    dx = (width - span) // 2
    dy = height - int(44 * s)
    for d in range(ts):
        cx = dx + d * dot_gap
        col = accent + (255,) if d == sn - 1 else (NEBULA_MUTED + (110,))
        draw.ellipse([cx - dot_r, dy - dot_r, cx + dot_r, dy + dot_r], fill=col)


def _typographic_cover(width, height, headline, handle, comp,
                       avatar_path=None, author_name=None, sn=1, ts=1):
    """CAPA tipográfica: o GANCHO gigante (Archivo Black CAPS) sobre o gradiente
    Nebula. Sem foto — a força é a tipografia + a identidade da marca. Composição
    (alinhamento/ancoragem/acento/barra) vem do seed (determinística)."""
    s = width / 1080.0
    seed = _typographic_seed(headline)
    accent = comp["accent"]
    base = _typographic_bg(width, height, seed)
    d = ImageDraw.Draw(base, "RGBA")
    M = int(84 * s)
    align = comp["align"]
    center_w = width - 2 * M
    fnt, lines, lh = _dramatic_fit(
        d, (headline or "").upper(), load_archivo, center_w, int(height * 0.52),
        int(96 * s), int(48 * s), 1.05
    )
    block_h = len(lines) * lh
    if comp["anchor"] == "bottom":
        y = int(height * 0.80) - block_h
    elif comp["anchor"] == "top":
        y = int(height * 0.20)
    else:
        y = (height - block_h) // 2
    # Barra/linha de destaque de acento (quando a composição pede).
    if comp["bar"]:
        bx = M if align == "left" else (width - int(90 * s)) // 2
        by = y - int(40 * s)
        d.rounded_rectangle(
            [bx, by, bx + int(90 * s), by + int(12 * s)],
            radius=int(6 * s), fill=accent + (255,),
        )
    _dramatic_draw_lines(
        d, lines, fnt, M, y, lh, NEBULA_INK,
        align=align, center_w=center_w if align == "center" else None,
    )
    # Chip de identidade no topo (mesmo helper do dramatic, sem selo de verificado).
    _dramatic_brand(d, width // 2, int(height * 0.055), handle, light=True, base=base,
                    avatar_path=avatar_path, author_name=author_name, img=base)
    d = ImageDraw.Draw(base, "RGBA")
    _typographic_footer(d, width, height, handle, sn, ts, accent)
    return base.convert("RGB")


def _typographic_numbered(width, height, number, title, subtitle, handle, comp,
                          avatar_path=None, author_name=None, sn=1, ts=1):
    """SLIDE DE MIOLO tipográfico: número DISCRETO de acento + a ideia (título
    grande + subtítulo curto opcional), sobre o gradiente Nebula. Uma ideia por
    slide, sem foto. Composição derivada do seed do próprio título."""
    s = width / 1080.0
    seed = _typographic_seed(title or subtitle or str(number))
    accent = comp["accent"]
    base = _typographic_bg(width, height, seed)
    d = ImageDraw.Draw(base, "RGBA")
    M = int(84 * s)
    align = comp["align"]
    center_w = width - 2 * M
    # Número discreto (acento) — o "1", "2"... da lista tipográfica.
    num_fnt = load_archivo(int(120 * s))
    num_txt = str(number)
    if align == "center":
        nw = _dramatic_measure(d, num_txt, num_fnt)[0]
        nx = (width - nw) // 2
    else:
        nx = M
    ny = int(height * 0.16)
    d.text((nx, ny), num_txt, font=num_fnt, fill=accent + (255,))
    _, nh = _dramatic_measure(d, num_txt, num_fnt)
    # Título grande + subtítulo curto, ancorados sob o número.
    tfnt, tlines, tlh = _dramatic_fit(
        d, (title or "").upper(), load_archivo, center_w, int(height * 0.28),
        int(72 * s), int(40 * s), 1.06
    )
    sfnt = load_light_font(int(40 * s))
    slines = _dramatic_wrap(d, subtitle, sfnt, center_w) if subtitle else []
    if len(slines) > 3:
        slines = slines[:3]
        slines[-1] = slines[-1].rstrip(" .,;:") + "…"
    sasc, sdesc = sfnt.getmetrics()
    slh = int((sasc + sdesc) * 1.24)
    gap = int(28 * s)
    tblock = len(tlines) * tlh + (gap + len(slines) * slh if slines else 0)
    y = ny + nh + int(48 * s)
    # Barra de destaque entre número e título (quando a composição pede).
    if comp["bar"]:
        bx = M if align == "left" else (width - int(90 * s)) // 2
        d.rounded_rectangle(
            [bx, y - int(28 * s), bx + int(90 * s), y - int(18 * s)],
            radius=int(5 * s), fill=accent + (255,),
        )
    y = _dramatic_draw_lines(
        d, tlines, tfnt, M, y, tlh, NEBULA_INK,
        align=align, center_w=center_w if align == "center" else None,
    )
    if slines:
        y += gap
        _dramatic_draw_lines(
            d, slines, sfnt, M, y, slh, (215, 219, 230),
            align=align, center_w=center_w if align == "center" else None,
        )
    _dramatic_brand(d, width - int(215 * s), int(70 * s), handle, scale=0.92,
                    light=True, base=base, avatar_path=avatar_path,
                    author_name=author_name, img=base)
    d = ImageDraw.Draw(base, "RGBA")
    _typographic_footer(d, width, height, handle, sn, ts, accent)
    return base.convert("RGB")


def _typographic_recap(width, height, text, handle, comp,
                       avatar_path=None, author_name=None, sn=1, ts=1):
    """PENÚLTIMO slide: RECAP salvável — a ideia inteira destilada numa linha/bloco
    que o leitor quer guardar (screenshot-worthy), sobre o gradiente Nebula. Sem
    número, sem foto."""
    s = width / 1080.0
    seed = _typographic_seed(text)
    accent = comp["accent"]
    base = _typographic_bg(width, height, seed)
    d = ImageDraw.Draw(base, "RGBA")
    M = int(84 * s)
    center_w = width - 2 * M
    # "PRA SALVAR" pequeno de acento no topo do bloco (assina o slide de recap).
    kicker_fnt = load_inter(int(30 * s), 800)
    kicker = "PRA SALVAR"
    fnt, lines, lh = _dramatic_fit(
        d, text or "", load_archivo, center_w, int(height * 0.44),
        int(64 * s), int(38 * s), 1.12
    )
    block_h = len(lines) * lh
    kicker_h = _dramatic_measure(d, kicker, kicker_fnt)[1] + int(30 * s)
    total = kicker_h + block_h
    y = (height - total) // 2
    kx = M
    d.text((kx, y), kicker, font=kicker_fnt, fill=accent + (255,))
    y += kicker_h
    _dramatic_draw_lines(d, lines, fnt, M, y, lh, NEBULA_INK)
    _dramatic_brand(d, width // 2, int(height * 0.90), handle, light=True, base=base,
                    avatar_path=avatar_path, author_name=author_name, img=base)
    d = ImageDraw.Draw(base, "RGBA")
    _typographic_footer(d, width, height, handle, sn, ts, accent)
    return base.convert("RGB")


def _typographic_cta(width, height, headline, accent_word, after, handle, comp,
                     avatar_path=None, author_name=None, sn=1, ts=1):
    """ÚLTIMO slide: CTA — pergunta + PALAVRA DE COMANDO (COMENTA/SALVA/...) numa
    caixa de acento gigante, sobre o gradiente Nebula. Reusa a gramática do
    _dramatic_cta (M-106 #6) na identidade tipográfica da casa (fundo escuro)."""
    s = width / 1080.0
    seed = _typographic_seed(headline)
    accent = comp["accent"]
    base = _typographic_bg(width, height, seed)
    d = ImageDraw.Draw(base, "RGBA")
    M = int(84 * s)
    center_w = width - 2 * M
    _dramatic_brand(d, width // 2, int(height * 0.075), handle, scale=1.15,
                    light=True, base=base, avatar_path=avatar_path,
                    author_name=author_name, img=base)
    d = ImageDraw.Draw(base, "RGBA")
    fnt, lines, lh = _dramatic_fit(
        d, headline, load_archivo, center_w, int(height * 0.30),
        int(60 * s), int(40 * s), 1.12
    )
    head_h = len(lines) * lh
    gap1 = int(60 * s)
    box_h = 0
    box_w = 0
    cfnt = load_archivo(int(52 * s))
    if accent_word:
        aw, ah = _dramatic_measure(d, accent_word, cfnt)
        pad_x = int(40 * s)
        pad_y = int(24 * s)
        box_w = aw + pad_x * 2
        box_h = ah + pad_y * 2
    afnt = load_light_font(int(42 * s))
    alines = _dramatic_wrap(d, after, afnt, center_w) if after else []
    aasc, adesc = afnt.getmetrics()
    alh = int((aasc + adesc) * 1.3)
    gap2 = int(48 * s) if alines else 0
    total = head_h + (gap1 + box_h if accent_word else 0) + (gap2 + len(alines) * alh)
    y = max(int(height * 0.24), (height - total) // 2)
    y = _dramatic_draw_lines(d, lines, fnt, M, y, lh, NEBULA_INK,
                             align="center", center_w=center_w)
    if accent_word:
        y += gap1
        bx = (width - box_w) // 2
        d.rounded_rectangle(
            [bx, y, bx + box_w, y + box_h],
            radius=int(20 * s), fill=accent + (255,),
        )
        # Texto do comando: escuro sobre o acento claro (legível em ciano/violeta).
        d.text((bx + int(40 * s), y + int(24 * s) - int(4 * s)), accent_word,
               font=cfnt, fill=DRAMATIC_NEAR_BLACK)
        y += box_h
    if alines:
        y += gap2
        _dramatic_draw_lines(d, alines, afnt, M, y, alh, (215, 219, 230),
                             align="center", center_w=center_w)
    _typographic_footer(d, width, height, handle, sn, ts, accent)
    return base.convert("RGB")


def render_typographic(args: dict, width: int, height: int, palette: dict) -> Image.Image:
    """M-179 — carrossel 100% TIPOGRÁFICO ("tweet em slides"). ZERO foto, identidade
    Nebula (dark + ciano/violeta), 1 ideia por slide. Roteia por POSIÇÃO + "::"
    (mesma convenção do dramatic, SEM background_path):
      follow_slide / proof_slide  → slides SINTÉTICOS (M-107/M-110) intactos.
      slide_number == 1           → CAPA   (gancho gigante).
      slide_number == total       → CTA    ("Pergunta::PALAVRA::apoio").
      slide_number == total - 1   → RECAP  (salvável, sem "::").
      demais                      → NUMERADO ("Título::Subtítulo"; nº = sn-1).
    A COMPOSIÇÃO (alinhamento/ancoragem/acento/barra) é DETERMINÍSTICA por post:
    derivada do hash do texto do slide 1, para o carrossel inteiro compartilhar
    uma mesma "família" visual (coerência) — passada via args['_comp_seed_text']
    pelo dispatcher, com fallback pro texto do próprio slide."""
    text = (args.get("text", "") or "").replace("**", "").replace("*", "").replace("`", "")
    handle = (args.get("instagram_handle") or "").lstrip("@") or None
    sn = int(args.get("slide_number") or 1)
    ts = int(args.get("total_slides") or 1)
    author_name = (args.get("author_name") or "").strip() or None
    avatar_path = args.get("avatar_path")

    # M-107 — slide de CONVERSÃO (follow) e M-110 — slide de PROVA seguem no
    # visual dramatic (arte própria, sem foto): não quebra o roteamento deles.
    if args.get("follow_slide"):
        return _dramatic_follow(width, height, handle, author_name, avatar_path, palette)
    proof = args.get("proof_slide")
    if proof:
        return _dramatic_proof(width, height, proof, handle, author_name, avatar_path, palette)

    # Composição DETERMINÍSTICA compartilhada pelo carrossel: deriva do texto do
    # slide 1 (passado pelo dispatcher). Sem ele (chamada isolada) → do slide atual.
    comp_seed_text = args.get("_comp_seed_text") or text
    comp = _typographic_composition(_typographic_seed(comp_seed_text))

    # CAPA
    if sn == 1:
        return _typographic_cover(width, height, text, handle, comp,
                                  avatar_path=avatar_path, author_name=author_name,
                                  sn=sn, ts=ts)
    # CTA (último)
    if sn == ts:
        segs = [x.strip() for x in text.split("::")]
        headline = segs[0] if segs else text
        accent_word = segs[1].upper() if len(segs) >= 2 else ""
        after = segs[2] if len(segs) >= 3 else ""
        return _typographic_cta(width, height, headline, accent_word, after, handle,
                                comp, avatar_path=avatar_path, author_name=author_name,
                                sn=sn, ts=ts)
    # RECAP (penúltimo)
    if sn == ts - 1:
        return _typographic_recap(width, height, text, handle, comp,
                                  avatar_path=avatar_path, author_name=author_name,
                                  sn=sn, ts=ts)
    # NUMERADO (demais) — número exibido = sn - 1 (capa é o slide 1). Limpa "N."
    # que a IA tenha posto (senão numeração dupla — ver _strip_leading_number).
    parts = text.split("::", 1)
    title = _strip_leading_number(parts[0].strip())
    subtitle = parts[1].strip() if len(parts) > 1 else ""
    return _typographic_numbered(width, height, sn - 1, title, subtitle, handle, comp,
                                 avatar_path=avatar_path, author_name=author_name,
                                 sn=sn, ts=ts)


def _image_headline(text: str, max_chars: int = 130) -> str:
    """M-92 — TRAVA determinística: a imagem ÚNICA mostra só o HOOK (1-2 frases
    curtas), nunca a legenda inteira. A IA às vezes ignora o "~14 palavras" do
    prompt e devolve um texto gigante → o render carimba uma PAREDE de texto
    ilegível (queixa do fundador). Pega as 1ªs frases até ~max_chars; se a 1ª já
    for gigante, trunca por palavra com reticências. PURA."""
    import re
    t = " ".join(str(text or "").split())
    if len(t) <= max_chars:
        return t
    parts = re.split(r"(?<=[.!?])\s+", t)
    head = ""
    for p in parts:
        if head and len(head) + 1 + len(p) > max_chars:
            break
        head = (head + " " + p).strip() if head else p
    if not head:  # 1ª frase já estoura → trunca por palavra
        head = t[:max_chars].rsplit(" ", 1)[0].rstrip(",;:") + "…"
    return head


# ---------------------------------------------------------------------------
# M-111 — Overlay do "reel modo tweet" (montador tweet-reel-builder.ts).
# Régua real dos 2 exemplos analisados (referencias/dossies):
#   • ig-DaWB0Hcho9X (diegoalmeida × Higgsfield): card de tweet no terço superior
#     — avatar circular real + nome bold + @handle cinza (SEM selo de verificado,
#     a conta não é verificada) — e a FRASE em bold logo abaixo do card;
#   • ig-DaaRInPBTqI (modocaverna × meme): FRASE PURA branca centrada, sem card.
#
# Este modo devolve um PNG RGBA TRANSPARENTE 1080x1920: o ffmpeg do builder
# compõe sobre o canvas PRETO + o clipe letterboxed. Só o terço superior tem
# tinta (card + frase); a metade de baixo fica transparente pro vídeo aparecer.
# "Leia a legenda" pequeno em cinza fica ACIMA do rodapé (opcional).
# ---------------------------------------------------------------------------
# M-236 — área segura do Reels (base 1080x1920; escala com a largura).
TWEET_OVERLAY_SAFE_TOP = 230
TWEET_OVERLAY_SAFE_BOTTOM = 1440
TWEET_OVERLAY_SAFE_RIGHT_FREE = 230
# Fase 14 (revisão do 3a) — piso da frase na geometria v2 (title_bottom): a
# frase manual do /radar chega a 280 caracteres e, no piso de 30 px do
# fit_text, passava da base da faixa do título (a última linha caía em cima do
# vídeo). Medido em 02/12/2026: 280 caracteres cabem em 26 px e, em caixa alta,
# em 22 px (5 linhas).
TWEET_OVERLAY_V2_MIN_PHRASE = 22


def _ink_bottom(lines: list, font, lh: int, stroke_w: int) -> int:
    """Base da TINTA do bloco de linhas desenhado com anchor "la" a cada `lh`,
    contada do topo do bloco (com o contorno). A última linha não leva a
    entrelinha que o fit_text soma: é a tinta que não pode passar da faixa."""
    return max((i * lh + font.getbbox(line, anchor="la", stroke_width=stroke_w)[3]
                for i, line in enumerate(lines)), default=0)


def _cut_lines_with_ellipsis(lines: list, font, max_width: int, max_lines: int) -> list:
    """Fica com as `max_lines` primeiras linhas (pelo menos 1) e fecha a última
    com reticências, tirando palavras do fim dela até caber em `max_width`.
    Sem linha a mais, nada é cortado nem ganha reticências."""
    max_lines = max(1, max_lines)
    if len(lines) <= max_lines:
        return lines
    kept = list(lines[:max_lines])
    words = kept[-1].split()
    while words and text_width(font, " ".join(words) + "…") > max_width:
        words.pop()
    kept[-1] = " ".join(words) + "…"
    return kept


def render_tweet_overlay(args: dict, width: int, height: int, palette: dict) -> Image.Image:
    """PNG RGBA TRANSPARENTE 1080x1920 com o card de tweet + a frase por cima do
    clipe. Reusa os helpers da casa (make_avatar/load_inter/load_light_font).

    Args esperados:
      author_name       (str)      nome de exibição do autor (nossa conta)
      instagram_handle   (str)     @handle (sem selo de verificado)
      avatar_path        (str|null) foto de perfil; ausente → monograma
      phrase             (str)      frase-gancho PT-BR (M-236: alvo ≤ 8 palavras)
      show_read_caption  (bool)     desenha "Leia a legenda" discreto na base
      tweet_card         (bool)     True = card de tweet (default); False = frase
                                    pura estilo modocaverna (sem avatar/nome)
      title_bottom       (int|null) Fase 14 (3a): base da faixa do título na
                                    geometria v2 (px do canvas 1080x1920). A
                                    frase cabe acima dela; ausente = régua de
                                    antes (o clipe começa em 0.40*H)
    """
    s = width / 1080.0
    # M-113 — mesmo nome limpo do gabarito em todo card com identidade.
    author_name = _clean_author_name((args.get("author_name") or "").strip())
    handle = args.get("instagram_handle")
    avatar_path = args.get("avatar_path")
    phrase = " ".join(str(args.get("phrase") or args.get("text") or "").split())
    show_read_caption = bool(args.get("show_read_caption"))
    # Card de tweet por padrão; frase pura (modocaverna) quando tweet_card=False.
    tweet_card = args.get("tweet_card", True)
    accent = hex_to_rgb(palette["accent"])

    if not author_name:
        author_name = str(handle).replace("_", " ").title() if handle else "Autor"

    # Canvas TRANSPARENTE — o preto e o vídeo entram no ffmpeg do builder.
    img = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img, "RGBA")

    # Cores sobre fundo PRETO do reel: texto branco, handle cinza, sombra sutil
    # pra descolar da imagem do vídeo se o overlay encostar no clipe.
    white = (245, 247, 250)
    muted = (150, 160, 172)          # cinza do @handle (estilo tweet dark)
    shadow = (0, 0, 0, 170)

    # M-236 — TODO texto dentro da ÁREA SEGURA do Reels 1080x1920 (a mesma
    # régua da legenda M-235 em tweet-reel-subtitles.ts): nada acima de y=230
    # nem abaixo de y=1440, e 230 px livres à direita (coluna de botões do IG
    # cobre o que passar disso). A folga do contorno (stroke) sai da largura
    # útil pra borda real da tinta não cruzar o limite.
    stroke_w = max(1, int(2 * s))
    margin = int(72 * s)
    inner_x0 = margin
    inner_x1 = width - int(TWEET_OVERLAY_SAFE_RIGHT_FREE * s) - stroke_w
    inner_w = inner_x1 - inner_x0

    y = int(TWEET_OVERLAY_SAFE_TOP * s)  # topo da área segura do IG

    if tweet_card:
        # ── Cabeçalho do card: avatar circular + nome bold + @handle cinza ──────
        # SEM selo de verificado (M-111): copiar o azul do @diegoalmeida seria
        # desonesto — a conta não é verificada.
        av = int(104 * s)
        avatar = make_avatar(avatar_path, author_name, av, accent)
        ax, ay = inner_x0, y
        img.paste(avatar, (ax, ay), avatar)

        name_font = load_inter(int(40 * s), 700)
        handle_font = load_light_font(int(31 * s))
        name_x = ax + av + int(26 * s)
        # Nome não pode invadir a borda direita; encolhe até caber (nunca trunca no
        # caso comum — nomes das nossas contas são curtos).
        name_size = int(40 * s)
        avail = inner_x1 - name_x
        while name_size > int(26 * s) and draw.textlength(author_name, font=name_font) > avail:
            name_size -= int(2 * s)
            name_font = load_inter(name_size, 700)
        # nome (com sombra) alinhado ao topo do avatar
        draw.text((name_x, ay + int(6 * s)), author_name, font=name_font, fill=white,
                  stroke_width=max(1, int(2 * s)), stroke_fill=shadow)
        if handle:
            draw.text(
                (name_x, ay + int(6 * s) + line_metrics(name_font)),
                f"@{handle}", font=handle_font, fill=muted,
                stroke_width=max(1, int(2 * s)), stroke_fill=shadow,
            )
        y = ay + av + int(52 * s)

    # ── A FRASE: bold, quebrada em 3-4 linhas, alinhada como o exemplo ──────────
    # No card (diegoalmeida) a frase fica à esquerda, colada no card; na frase
    # pura (modocaverna) fica CENTRADA. Auto-fit: reduz a fonte até caber na
    # largura E numa faixa que TERMINA antes de ~0.40*H — onde o clipe
    # letterboxed começa no builder (M-111: card+frase no terço superior, clipe
    # abaixo). Sem esse teto a frase de 4 linhas encostava no vídeo.
    phrase_top_limit = int(height * 0.40)   # onde o clipe começa (builder)
    # M-236 — o "Leia a legenda" saiu do rodapé (y≈1730, fora da área segura e
    # embaixo da legenda M-235, ancorada em y=1440) e passou a fechar a faixa
    # de texto do topo: a frase cede a altura do chip.
    rc_font = load_light_font(int(30 * s)) if show_read_caption else None
    rc_pad_x, rc_pad_y = int(26 * s), int(14 * s)
    rc_block_h = (line_metrics(rc_font) + 2 * rc_pad_y + int(18 * s)) if rc_font else 0
    phrase_area_h = max(int(height * 0.14), phrase_top_limit - y - rc_block_h)
    # Fase 14 (3a) — geometria v2 (TWEET_REEL_LAYOUT=v2): a legenda desceu para
    # baixo do vídeo, o vídeo subiu e começa logo abaixo da faixa do título, que
    # o builder manda pronta. A frase (e o chip) cabem acima dela — sem o piso
    # de 14% da altura, que empurraria a frase para cima do vídeo.
    title_bottom = args.get("title_bottom")
    if title_bottom is not None:
        phrase_top_limit = int(float(title_bottom) * s)
        phrase_area_h = max(1, phrase_top_limit - y - rc_block_h)
    base = int(66 * s) if tweet_card else int(76 * s)
    phrase_font, phrase_lines, lh = fit_text(
        phrase, inner_w, phrase_area_h, base, loader=lambda sz: load_inter(sz, 700)
    )
    if (title_bottom is not None
            and _ink_bottom(phrase_lines, phrase_font, lh, stroke_w) > phrase_area_h):
        # Revisão do 3a — nem no piso de 30 px a frase coube acima da faixa (a
        # frase manual do /radar chega a 280 caracteres): encolhe até
        # TWEET_OVERLAY_V2_MIN_PHRASE e, se ainda passar (palavras largas
        # demais), as linhas que sobram saem e a última fecha com reticências.
        # A frase nunca desce sobre o vídeo; a que já cabia sai como antes.
        phrase_font, phrase_lines, lh = fit_text(
            phrase, inner_w, phrase_area_h, base, loader=lambda sz: load_inter(sz, 700),
            min_size=int(TWEET_OVERLAY_V2_MIN_PHRASE * s),
        )
        if _ink_bottom(phrase_lines, phrase_font, lh, stroke_w) > phrase_area_h:
            phrase_lines = _cut_lines_with_ellipsis(
                phrase_lines, phrase_font, inner_w, phrase_area_h // lh
            )
    align_center = not tweet_card
    for i, line in enumerate(phrase_lines):
        ly = y + i * lh
        if align_center:
            lw = draw.textlength(line, font=phrase_font)
            lx = inner_x0 + (inner_w - lw) / 2
        else:
            lx = inner_x0
        draw.text((lx, ly), line, font=phrase_font, fill=white,
                  stroke_width=stroke_w, stroke_fill=shadow, anchor="la")

    # ── "Leia a legenda" discreto logo ABAIXO da frase (só se a legenda tem
    # contexto). M-236: antes ficava em height-190 (fora da área segura).
    if rc_font is not None:
        rc_txt = "Leia a legenda"
        rc_w = draw.textlength(rc_txt, font=rc_font)
        # centrado na largura útil (dentro da área segura, nunca sob os botões)
        rc_x = inner_x0 + (inner_w - rc_w) / 2
        phrase_bottom = y + len(phrase_lines) * lh
        rc_y = min(phrase_bottom + int(18 * s) + rc_pad_y,
                   phrase_top_limit - line_metrics(rc_font) - rc_pad_y)
        # chip translúcido pra ancorar sobre o vídeo sem competir com a imagem
        pad_x, pad_y = rc_pad_x, rc_pad_y
        draw.rounded_rectangle(
            [rc_x - pad_x, rc_y - pad_y, rc_x + rc_w + pad_x, rc_y + line_metrics(rc_font) + pad_y - int(6 * s)],
            radius=int(24 * s), fill=(0, 0, 0, 130),
        )
        draw.text((rc_x, rc_y), rc_txt, font=rc_font, fill=(220, 226, 233), anchor="la")

    return img


# ---------------------------------------------------------------------------
# Fase 14 (3b) — overlay v2: TÍTULO GRANDE (geometria v2, TWEET_REEL_LAYOUT=v2,
# só a conta do dono). O gancho de 3 a 8 palavras é lido de relance no 1º
# segundo (regra 1 do Cérebro Viral): a frase sai em 80–88 px e até 3 linhas,
# sem o chip "Leia a legenda", com avatar e @ pequenos em cima. A faixa vai de
# y=230 até title_bottom (no máximo TITULO_BASE_V2 = 612, de
# src/media/tweet-reel-layout.ts) e o script devolve a base REAL do bloco (a
# tinta da última linha): com o título curto, o vídeo sobe junto
# (computeLayoutV2({ tituloBase })).
# ---------------------------------------------------------------------------
TWEET_OVERLAY_V2_TITLE_BOTTOM = 612
TWEET_OVERLAY_V2_PHRASE_MAX = 88
# Se nem em 48 px a frase cabe em 3 linhas (o gancho de 8 palavras compridas
# cabe em 52), ela é longa (a manual do /radar chega a 280 caracteres): sai de
# TWEET_OVERLAY_V2_PHRASE_LONG_MAX px para baixo, com mais linhas, e segue a
# régua do 3a — encolhe até TWEET_OVERLAY_V2_MIN_PHRASE e, no limite, corta
# com reticências.
TWEET_OVERLAY_V2_PHRASE_BIG_MIN = 48
TWEET_OVERLAY_V2_PHRASE_LONG_MAX = 60
TWEET_OVERLAY_V2_MAX_LINES = 3
# Entrelinha de título: ~1,26 em entre as linhas de base (a de 1.28 do
# line_metrics dá ~1,5 em — folgada demais para o título grande).
TWEET_OVERLAY_V2_LEADING = 1.08
TWEET_OVERLAY_V2_AVATAR = 56
TWEET_OVERLAY_V2_NAME = 28
TWEET_OVERLAY_V2_HANDLE = 24
TWEET_OVERLAY_V2_GAP = 20


def _balance_lines(text: str, font, max_width: int, n_lines: int) -> list:
    """Fase 14 (3b) — as mesmas `n_lines` linhas da quebra gulosa, com larguras
    parecidas: a menor largura em que a quebra gulosa ainda dá `n_lines` linhas
    (busca binária). Evita a palavra sozinha na última linha do título ("Jogo
    de carro / infinito no Claude / Sonnet" vira "Jogo de carro / infinito no
    / Claude Sonnet"). Nenhuma linha passa de `max_width`.

    Revisão do 3b — a menor largura não garante isso: quando a palavra mais
    larga é a última, ou uma do meio cabe sozinha ("IA cria música / a partir
    de / relâmpagos", "Gemini 4 Neon / criou / fliperama retrô"), entre todas
    as quebras em `n_lines` linhas que cabem fica a com menos linhas de uma
    palavra só; empatando, a de linha mais larga menor e, depois, a de larguras
    mais parecidas."""
    lines = wrap_text(text, font, max_width)
    if n_lines < 2 or len(lines) != n_lines:
        return lines
    lo, hi = 1, max_width
    while lo < hi:
        mid = (lo + hi) // 2
        if len(wrap_text(text, font, mid)) <= n_lines:
            hi = mid
        else:
            lo = mid + 1
    balanced = wrap_text(text, font, lo)
    if not _lines_fit_width(balanced, font, max_width):
        balanced = lines
    words = text.split()
    if len(words) <= n_lines or all(len(line.split()) >= 2 for line in balanced):
        return balanced
    from itertools import combinations
    best, best_cost = balanced, None
    for cuts in combinations(range(1, len(words)), n_lines - 1):
        bounds = (0,) + cuts + (len(words),)
        cand = [" ".join(words[a:b]) for a, b in zip(bounds, bounds[1:])]
        widths = [font.getbbox(line)[2] for line in cand]
        if max(widths) > max_width:
            continue
        cost = (sum(1 for a, b in zip(bounds, bounds[1:]) if b - a == 1),
                max(widths), sum((max(widths) - w) ** 2 for w in widths))
        if best_cost is None or cost < best_cost:
            best, best_cost = cand, cost
    return best


def _cut_wide_line(line: str, font, max_width: int) -> str:
    """Revisão do 3b — a linha que passa de `max_width` (_lines_fit_width)
    perde letras do fim e fecha com reticências; a que cabe sai como está."""
    if _lines_fit_width([line], font, max_width):
        return line
    while len(line) > 1 and not _lines_fit_width([line + "…"], font, max_width):
        line = line[:-1]
    return line.rstrip() + "…"


def _tweet_overlay_v2_phrase(phrase: str, max_width: int, area_h: int, s: float,
                             stroke_w: int) -> tuple:
    """Fase 14 (3b) — fonte e linhas do gancho no título grande. O maior
    tamanho de 88 a 48 px com até 3 linhas que caiba na faixa, com as linhas
    equilibradas (_balance_lines); frase mais longa (a manual do /radar) sai de
    60 px para baixo, com mais linhas, e segue a régua do 3a: encolhe até
    TWEET_OVERLAY_V2_MIN_PHRASE e, no limite, as linhas que sobram saem e a
    última fecha com reticências. Devolve (fonte, linhas, entrelinha, grande).

    Revisão do 3b — nos dois caminhos um tamanho só vale se nenhuma linha
    passar da largura útil (fit_width): a palavra longa ("neurodegenerativas"
    em 80 px tem 794 px) ficava sozinha numa linha e a tinta passava de x=850.
    Ela faz a fonte descer de 4 em 4 px até caber. A palavra que nem no piso
    cabe (um link colado na frase manual) fecha com reticências."""
    bold = lambda sz: load_inter(sz, 700)  # noqa: E731
    font, lines, lh = fit_text(
        phrase, max_width, area_h, int(TWEET_OVERLAY_V2_PHRASE_MAX * s), loader=bold,
        min_size=int(TWEET_OVERLAY_V2_PHRASE_BIG_MIN * s), leading=TWEET_OVERLAY_V2_LEADING,
        max_lines=TWEET_OVERLAY_V2_MAX_LINES, fit_width=True,
    )
    if (len(lines) <= TWEET_OVERLAY_V2_MAX_LINES and lh * len(lines) <= area_h
            and _lines_fit_width(lines, font, max_width)):
        return font, _balance_lines(phrase, font, max_width, len(lines)), lh, True
    font, lines, lh = fit_text(
        phrase, max_width, area_h, int(TWEET_OVERLAY_V2_PHRASE_LONG_MAX * s), loader=bold,
        min_size=int(TWEET_OVERLAY_V2_MIN_PHRASE * s), leading=TWEET_OVERLAY_V2_LEADING,
        fit_width=True,
    )
    if _ink_bottom(lines, font, lh, stroke_w) > area_h:
        lines = _cut_lines_with_ellipsis(lines, font, max_width, area_h // max(1, lh))
    return font, [_cut_wide_line(line, font, max_width) for line in lines], lh, False


def render_tweet_overlay_v2(args: dict, width: int, height: int, palette: dict) -> tuple:
    """Fase 14 (3b) — PNG RGBA TRANSPARENTE com o título grande da geometria v2.
    Devolve (imagem, base do bloco do título em px do canvas 1080x1920).

    Args: os de render_tweet_overlay (author_name, instagram_handle,
    avatar_path, phrase, tweet_card) e title_bottom (o máximo da faixa; ausente
    = 612). show_read_caption é ignorado: a v2 não tem o chip. A tinta fica
    entre y=230 e title_bottom e à esquerda de x=850 (área segura do Reels).
    """
    s = width / 1080.0
    author_name = _clean_author_name((args.get("author_name") or "").strip())
    handle = args.get("instagram_handle")
    avatar_path = args.get("avatar_path")
    phrase = " ".join(str(args.get("phrase") or args.get("text") or "").split())
    tweet_card = args.get("tweet_card", True)
    accent = hex_to_rgb(palette["accent"])
    if not author_name:
        author_name = str(handle).replace("_", " ").title() if handle else "Autor"
    title_bottom = args.get("title_bottom")
    if title_bottom is None:
        title_bottom = TWEET_OVERLAY_V2_TITLE_BOTTOM

    img = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img, "RGBA")
    white = (245, 247, 250)
    muted = (150, 160, 172)
    shadow = (0, 0, 0, 170)

    # Mesma régua de área segura do v1 (M-236): margem de 72 px e 230 px
    # livres à direita, descontado o contorno.
    stroke_w = max(1, int(2 * s))
    inner_x0 = int(72 * s)
    inner_x1 = width - int(TWEET_OVERLAY_SAFE_RIGHT_FREE * s) - stroke_w
    inner_w = inner_x1 - inner_x0
    top = int(TWEET_OVERLAY_SAFE_TOP * s)
    limit = int(float(title_bottom) * s)
    y = top
    block_bottom = top

    if tweet_card:
        # ── Cabeçalho pequeno: o avatar e, ao lado, o nome em negrito e o @ ──
        av = int(TWEET_OVERLAY_V2_AVATAR * s)
        avatar = make_avatar(avatar_path, author_name, av, accent)
        img.paste(avatar, (inner_x0, y), avatar)
        text_x = inner_x0 + av + int(16 * s)
        avail = inner_x1 - text_x
        name_size = int(TWEET_OVERLAY_V2_NAME * s)
        name_font = load_inter(name_size, 700)
        while name_size > int(20 * s) and draw.textlength(author_name, font=name_font) > avail:
            name_size -= max(1, int(2 * s))
            name_font = load_inter(name_size, 700)
        handle_font = load_light_font(int(TWEET_OVERLAY_V2_HANDLE * s))

        def _fit_line(txt, font):
            # Nunca passa da borda direita: o que sobra sai com reticências.
            if draw.textlength(txt, font=font) <= avail:
                return txt
            while len(txt) > 1 and draw.textlength(txt + "…", font=font) > avail:
                txt = txt[:-1]
            return txt.rstrip() + "…"

        # Nome e @ empilhados na altura do avatar (anchor "ls": linha de base).
        # Revisão do 3b — a maiúscula acentuada ("Ângela Ávila"), com o
        # contorno, subia até y=226, acima da área segura: os dois descem o que
        # faltar para a tinta do nome começar no topo (sem acento, nada muda).
        name_line = _fit_line(author_name, name_font)
        name_base = y + int(av * 0.46)
        desce = max(0, top - (name_base + name_font.getbbox(
            name_line, anchor="ls", stroke_width=stroke_w)[1]))
        draw.text((text_x, name_base + desce), name_line,
                  font=name_font, fill=white, stroke_width=stroke_w, stroke_fill=shadow,
                  anchor="ls")
        if handle:
            draw.text((text_x, y + int(av * 0.92) + desce), _fit_line(f"@{handle}", handle_font),
                      font=handle_font, fill=muted, stroke_width=stroke_w, stroke_fill=shadow,
                      anchor="ls")
        block_bottom = y + av
        y = y + av + int(TWEET_OVERLAY_V2_GAP * s)

    # ── O GANCHO: grande, até 3 linhas ───────────────────────────────────────
    area_h = max(1, limit - y)
    phrase_font, phrase_lines, lh, _big = _tweet_overlay_v2_phrase(
        phrase, inner_w, area_h, s, stroke_w
    )
    for i, line in enumerate(phrase_lines):
        if tweet_card:
            lx = inner_x0
        else:
            lx = inner_x0 + (inner_w - draw.textlength(line, font=phrase_font)) / 2
        draw.text((lx, y + i * lh), line, font=phrase_font, fill=white,
                  stroke_width=stroke_w, stroke_fill=shadow, anchor="la")
    if phrase:
        block_bottom = max(block_bottom, y + _ink_bottom(phrase_lines, phrase_font, lh, stroke_w))

    # Base do bloco no canvas 1080x1920 (o que a geometria do 3a recebe).
    base = -(-block_bottom * 1080 // width)  # teto da divisão inteira
    return img, int(min(int(float(title_bottom)), max(TWEET_OVERLAY_SAFE_TOP, base)))


def main():
    if len(sys.argv) < 2:
        print("[ERROR] Uso: python generate_image.py '<JSON>'", file=sys.stderr)
        sys.exit(1)

    try:
        args = json.loads(sys.argv[1])
    except json.JSONDecodeError as e:
        print(f"[ERROR] JSON inválido: {e}", file=sys.stderr)
        sys.exit(1)

    # --- M-111: overlay do "reel modo tweet" — desvia ANTES do guard de `text`
    # (este modo usa `phrase`, não `text`) e imprime um PNG RGBA TRANSPARENTE. ---
    if bool(args.get("tweet_overlay")):
        w = int(args.get("width", 1080))
        h = int(args.get("height", 1920))
        palette = select_palette(str(args.get("niche", "")))
        if bool(args.get("overlay_v2")):
            # Fase 14 (3b) — título grande: a saída vira JSON com o PNG e a base
            # do bloco do título (a montagem sobe o vídeo até ela).
            overlay, title_bottom = render_tweet_overlay_v2(args, w, h, palette)
            buf = io.BytesIO()
            overlay.save(buf, format="PNG")
            print(json.dumps({"png": base64.b64encode(buf.getvalue()).decode("utf-8"),
                              "title_bottom": title_bottom}), flush=True)
            return
        overlay = render_tweet_overlay(args, w, h, palette)
        buf = io.BytesIO()
        overlay.save(buf, format="PNG")  # sem optimize: preserva o canal ALPHA
        print(base64.b64encode(buf.getvalue()).decode("utf-8"), flush=True)
        return

    text = args.get("text", "")
    # M-172 — o slide de foto não tem texto (a foto É o conteúdo); os demais
    # templates seguem exigindo.
    is_photo_slide = str(args.get("template", "default")).lower() == "photo_slide"
    if not text and not is_photo_slide:
        print("[ERROR] Campo 'text' é obrigatório", file=sys.stderr)
        sys.exit(1)

    width = int(args.get("width", 1080))
    height = int(args.get("height", 1080))
    niche_raw = str(args.get("niche", ""))
    instagram_handle = args.get("instagram_handle")
    slide_number = args.get("slide_number")
    total_slides = args.get("total_slides")
    background_path = args.get("background_path")

    is_carousel = bool(slide_number) and bool(total_slides)
    is_cover = is_carousel and int(slide_number) == 1
    is_tall = height >= width * 1.4  # stories/reel cover (1080x1920)

    # M-92 — imagem ÚNICA (sem contexto de slide) só mostra o HOOK, nunca a
    # legenda inteira. Slides de carrossel/vídeo já são curtos (não capa).
    if not is_carousel:
        text = _image_headline(text)

    # --- Paleta (match por substring, ignorando acentos e caixa) ---
    palette = select_palette(niche_raw)

    bg1 = hex_to_rgb(palette["bg1"])
    bg2 = hex_to_rgb(palette["bg2"])
    accent_color = hex_to_rgb(palette["accent"])
    kicker_label = palette["label"]

    # --- W-28: template "fio" (card estilo tweet) — desvia do render padrão ---
    if str(args.get("template", "default")).lower() == "thread":
        card = render_thread_card(args, width, height, palette)
        buf = io.BytesIO()
        card.save(buf, format="PNG", optimize=True)
        print(base64.b64encode(buf.getvalue()).decode("utf-8"), flush=True)
        return

    # --- M-172: slide de foto do tweet-print multi-imagem ---
    if str(args.get("template", "default")).lower() == "photo_slide":
        card = render_photo_slide(args, width, height, palette)
        buf = io.BytesIO()
        card.save(buf, format="PNG", optimize=True)
        print(base64.b64encode(buf.getvalue()).decode("utf-8"), flush=True)
        return

    # --- M-179: template "typographic" — carrossel TIPOGRÁFICO (tweet em slides,
    # ZERO foto, identidade Nebula da casa). Desvia ANTES do dramatic. ---
    if str(args.get("template", "default")).lower() == "typographic":
        img = render_typographic(args, width, height, palette)
        img = apply_grain(img)  # M-100 — grão fino tira a cara de "gerado"
        buf = io.BytesIO()
        img.save(buf, format="PNG", optimize=True)
        print(base64.b64encode(buf.getvalue()).decode("utf-8"), flush=True)
        return

    # --- Template "dramatic" (estilo @modocaverna) — desvia do render padrão ---
    if str(args.get("template", "default")).lower() == "dramatic":
        img = render_dramatic(args, width, height, palette)
        img = apply_grain(img)  # M-100 — textura de filme (tira a cara de "gerado")
        buf = io.BytesIO()
        img.save(buf, format="PNG", optimize=True)
        print(base64.b64encode(buf.getvalue()).decode("utf-8"), flush=True)
        return

    # --- M-113 — IDENTIDADE ÚNICA DA MARCA (pedido do fundador ao ver o grid
    # com 3 tipografias): a imagem ÚNICA (formato image e capa de talking-head)
    # usa o MESMO gabarito da capa do carrossel — Archivo condensada CAPS +
    # stroke de tabloide + tarja densa + chip de identidade + selo de logo —
    # SEM a pill "Deslize" (nada pra deslizar). Só a FOTO muda por conteúdo.
    # O render default antigo (letra mista, mais leve) fica só como fallback
    # de carrossel legado sem template.
    if not is_carousel:
        handle_norm = (instagram_handle or "").lstrip("@") or None
        img = _dramatic_cover(
            width, height, text, background_path, handle_norm, palette,
            logo_path=args.get("logo_path"),
            avatar_path=args.get("avatar_path"),
            author_name=_clean_author_name((args.get("author_name") or "").strip()) or None,
            swipe_pill=False,
        )
        img = apply_grain(img)
        buf = io.BytesIO()
        img.save(buf, format="PNG", optimize=True)
        print(base64.b64encode(buf.getvalue()).decode("utf-8"), flush=True)
        return

    # --- Fundo ---
    used_ai_bg = False
    if background_path and isinstance(background_path, str) and os.path.exists(background_path):
        try:
            img = build_ai_background(background_path, (width, height))
            used_ai_bg = True
        except Exception as e:
            print(f"[WARN] Falha ao usar background_path ({e}), usando gradiente", file=sys.stderr)
            img = draw_gradient((width, height), bg1, bg2)
    else:
        img = draw_gradient((width, height), bg1, bg2)

    draw = ImageDraw.Draw(img, "RGBA")

    # --- Contraste automático de texto ---
    if used_ai_bg:
        # overlay escuro garante fundo escuro -> texto claro
        avg_lum = 40.0
    else:
        avg_lum = (relative_luminance(bg1) + relative_luminance(bg2)) / 2.0
    if avg_lum < 140:
        text_color = (245, 247, 250)
        muted_color = (245, 247, 250, 170)
    else:
        text_color = (24, 27, 34)
        muted_color = (24, 27, 34, 180)

    # --- Margens de segurança generosas ---
    margin = int(96 * (width / 1080.0))
    content_w = width - 2 * margin

    # --- Zonas reservadas (topo p/ kicker, base p/ rodapé) ---
    top_zone = margin + int(70 * (width / 1080.0))
    bottom_zone = height - margin - int(70 * (width / 1080.0))
    text_area_h = bottom_zone - top_zone - int(80 * (width / 1080.0))

    # --- Texto principal: auto-fit ---
    base_size = base_font_size_for_text(text, width)
    if is_cover:
        base_size = int(base_size * 1.08)
    font, lines, line_height = fit_text(text, content_w, text_area_h, base_size)
    total_text_height = line_height * len(lines)

    # --- Aspas decorativas (capa ou texto curto) ---
    show_quote = is_cover or (not is_carousel and len(lines) <= 4)
    quote_font = load_font(int(180 * (width / 1080.0)))

    # --- Posição vertical equilibrada do bloco de texto ---
    center = (top_zone + bottom_zone) / 2.0
    start_y = int(center - total_text_height / 2.0)
    if show_quote:
        start_y += int(30 * (width / 1080.0))  # compensa aspas acima

    # --- KICKER (rótulo do nicho) no topo, em pílula com accent ---
    kicker_font = load_font(int(26 * (width / 1080.0)))
    kx = margin
    ky = margin
    # Rótulo de nicho ("IA") REMOVIDO do topo a pedido do fundador.
    # Mantemos bar_h apenas para posicionar o indicador de página (NN/NN) e o
    # selo de capa — sem desenhar a barra de accent nem o texto do nicho.
    bar_h = int(line_metrics(kicker_font) * 0.9)

    # --- Aspas decorativas grandes (sutil, accent translúcido) ---
    if show_quote:
        qx = margin - int(6 * (width / 1080.0))
        qy = start_y - int(150 * (width / 1080.0))
        draw.text((qx, qy), "\u201C", font=quote_font, fill=accent_color + (70,))

    # --- Renderiza texto principal (alinhado à esquerda, editorial) ---
    for i, line in enumerate(lines):
        y = start_y + i * line_height
        draw.text((margin, y), line, font=font, fill=text_color, anchor="la")

    # --- Barra de accent abaixo do texto ---
    bar_y = start_y + total_text_height + int(34 * (width / 1080.0))
    bar_w = int(120 * (width / 1080.0))
    if bar_y + 6 < bottom_zone:
        draw.rounded_rectangle(
            [margin, bar_y, margin + bar_w, bar_y + int(8 * (width / 1080.0))],
            radius=int(4 * (width / 1080.0)),
            fill=accent_color,
        )

    # --- Indicador de carrossel premium ---
    if is_carousel:
        sn = int(slide_number)
        ts = int(total_slides)
        prog_font = load_light_font(int(26 * (width / 1080.0)))
        prog_txt = f"{sn:02d} / {ts:02d}"
        # progresso no topo-direito
        draw.text((width - margin, margin + bar_h // 2), prog_txt, font=prog_font,
                  fill=muted_color, anchor="rm")

        # bolinhas de paginação discretas, base-centro
        dot_r = int(6 * (width / 1080.0))
        gap = int(22 * (width / 1080.0))
        total_dots_w = ts * (dot_r * 2) + (ts - 1) * (gap - dot_r * 2)
        dx = (width - total_dots_w) // 2
        dy = bottom_zone + int(34 * (width / 1080.0))
        if dy + dot_r < height - int(20 * (width / 1080.0)):
            for d in range(ts):
                cx = dx + d * gap + dot_r
                if d == sn - 1:
                    draw.ellipse([cx - dot_r, dy - dot_r, cx + dot_r, dy + dot_r], fill=accent_color)
                else:
                    draw.ellipse([cx - dot_r, dy - dot_r, cx + dot_r, dy + dot_r],
                                 fill=text_color[:3] + (90,) if len(text_color) == 3 else text_color)

        # "arraste →" sutil nos slides de conteúdo (não na capa, não no último)
        if not is_cover and sn < ts:
            swipe_font = load_light_font(int(24 * (width / 1080.0)))
            swipe_txt = "arraste  \u2192"
            sx = width - margin
            sy = bottom_zone - int(2 * (width / 1080.0))
            draw.text((sx, sy), swipe_txt, font=swipe_font, fill=accent_color + (220,), anchor="rs")

        # destaque de CAPA: selo "CAPA" pequeno sob o kicker
        if is_cover:
            cover_font = load_light_font(int(22 * (width / 1080.0)))
            draw.text((margin, ky + bar_h + int(14 * (width / 1080.0))),
                      "INÍCIO DO CONTEÚDO", font=cover_font, fill=muted_color, anchor="lt")

    # --- Rodapé com @handle (elegante, base-esquerda) ---
    if instagram_handle:
        handle_font = load_light_font(int(28 * (width / 1080.0)))
        handle_text = f"@{instagram_handle}"
        hy = height - margin + int(8 * (width / 1080.0))
        # ponto accent + handle
        dot = int(7 * (width / 1080.0))
        draw.ellipse(
            [margin, hy - dot, margin + dot * 2, hy + dot],
            fill=accent_color,
        )
        draw.text((margin + dot * 2 + int(16 * (width / 1080.0)), hy),
                  handle_text, font=handle_font, fill=text_color, anchor="lm")

    # --- Serializar como PNG base64 e imprimir SOMENTE isso em stdout ---
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    print(base64.b64encode(buf.getvalue()).decode("utf-8"), flush=True)


if __name__ == "__main__":
    main()
