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
from PIL import Image, ImageDraw, ImageFont, ImageFilter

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


def fit_text(text: str, max_width: int, max_height: int, base_size: int, loader=load_font) -> tuple:
    """
    Auto-ajuste: encontra o maior tamanho de fonte (a partir de base_size)
    em que o texto, com wrap, caiba em (max_width, max_height).
    `loader(size)` escolhe a fonte/peso (default: load_font/bold). Retorna
    (font, lines, line_height).
    """
    size = base_size
    min_size = 30
    while size >= min_size:
        font = loader(size)
        lines = wrap_text(text, font, max_width)
        lh = line_metrics(font)
        if lh * len(lines) <= max_height:
            return font, lines, lh
        size -= 4
    font = loader(min_size)
    return font, wrap_text(text, font, max_width), line_metrics(font)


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
    text = (args.get("text", "") or "").replace("**", "").replace("*", "").replace("`", "")
    author_name = (args.get("author_name") or "").strip()
    handle = args.get("instagram_handle")
    avatar_path = args.get("avatar_path")
    bg_path = args.get("background_path")
    slide_number = args.get("slide_number")
    total_slides = args.get("total_slides")
    accent = hex_to_rgb(palette["accent"])

    if not author_name:
        author_name = str(handle).replace("_", " ").title() if handle else "Autor"

    canvas_bg = (234, 238, 242)
    card_bg = (255, 255, 255)
    ink = (15, 20, 25)       # #0F1419 (texto Twitter claro)
    muted = (83, 100, 113)   # #536471 (handle/secundário)

    img = Image.new("RGBA", (width, height), canvas_bg + (255,))

    margin = int(56 * s)
    card_x0, card_y0 = margin, int(80 * s)
    card_x1, card_y1 = width - margin, height - int(112 * s)
    radius = int(48 * s)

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

    name_font = load_inter(int(40 * s), 700)   # nome em Bold (como no Twitter)
    handle_font = load_light_font(int(32 * s))  # @handle em Regular (fonte de sistema confiável)
    name_x = ax + av + int(28 * s)
    draw.text((name_x, ay + int(12 * s)), author_name, font=name_font, fill=ink, anchor="la")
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
        font=load_inter(int(34 * s), 400),
        fill=muted,
        anchor="ra",
    )

    header_bottom = ay + av
    text_top = header_bottom + int(40 * s)
    footer_h = int(56 * s)
    bottom_limit = card_y1 - pad - footer_h

    base = min(base_font_size_for_text(text, width), int(56 * s))
    full_area_h = max(0, bottom_limit - text_top)  # nunca negativo (altura atípica)
    gap = int(30 * s)
    # Corpo do tweet em REGULAR de verdade: o set_variation_by_axes do Inter não
    # aplica peso 400 no runtime do Trigger (saía em Bold). Fonte de sistema regular.
    body_loader = load_light_font

    # PREFERE mostrar a foto quando há uma (imagem é o que segura o leitor):
    # reserva uma faixa pra foto e encaixa o texto acima. Só desiste da foto se
    # o texto não couber nem no menor tamanho — aí vira um tweet só de texto.
    show_image = bool(bg_path and isinstance(bg_path, str) and os.path.exists(bg_path))
    # Área muito curta (altura atípica): não reserva faixa de foto — só texto.
    if show_image and full_area_h < int(180 * s):
        show_image = False
    lines: list = []
    if show_image:
        img_h = min(int(full_area_h * 0.42), int(540 * s))
        text_area_h = full_area_h - img_h - gap
        font, lines, lh = fit_text(text, inner_w, text_area_h, base, loader=body_loader)
        text_h = lh * len(lines)
        if text_h > text_area_h:  # nem no menor tamanho coube acima da foto
            show_image = False

    if show_image:
        ty = text_top
        for i, ln in enumerate(lines):
            draw.text((inner_x0, ty + i * lh), ln, font=font, fill=ink, anchor="la")
        iy = ty + text_h + gap
        ph_h = min(img_h, bottom_limit - iy)
        if ph_h > int(150 * s):
            try:
                photo = rounded_cover(bg_path, inner_w, ph_h, int(28 * s))
                img.paste(photo, (inner_x0, iy), photo)
            except Exception as e:
                print(f"[WARN] foto embutida falhou ({e})", file=sys.stderr)
    else:
        font, lines, lh = fit_text(text, inner_w, full_area_h, base, loader=body_loader)
        text_h = lh * len(lines)
        ty = text_top + max(0, (full_area_h - text_h) // 2)
        for i, ln in enumerate(lines):
            draw.text((inner_x0, ty + i * lh), ln, font=font, fill=ink, anchor="la")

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
        dot_r = int(7 * s)
        dot_gap = int(26 * s)
        total_w = ts * (dot_r * 2) + (ts - 1) * (dot_gap - dot_r * 2)
        dx = (width - total_w) // 2
        dy = card_y1 + int(48 * s)
        for d in range(ts):
            cx = dx + d * gap + dot_r
            col = accent + (255,) if d == sn - 1 else (muted + (120,))
            draw.ellipse([cx - dot_r, dy - dot_r, cx + dot_r, dy + dot_r], fill=col)

    return img.convert("RGB")


def main():
    if len(sys.argv) < 2:
        print("[ERROR] Uso: python generate_image.py '<JSON>'", file=sys.stderr)
        sys.exit(1)

    try:
        args = json.loads(sys.argv[1])
    except json.JSONDecodeError as e:
        print(f"[ERROR] JSON inválido: {e}", file=sys.stderr)
        sys.exit(1)

    text = args.get("text", "")
    if not text:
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
    # barra de accent + label
    bar_h = int(line_metrics(kicker_font) * 0.9)
    draw.rectangle([kx, ky, kx + int(8 * (width / 1080.0)), ky + bar_h], fill=accent_color)
    label_txt = kicker_label.upper()
    draw.text(
        (kx + int(22 * (width / 1080.0)), ky + bar_h // 2),
        label_txt,
        font=kicker_font,
        fill=accent_color,
        anchor="lm",
    )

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
