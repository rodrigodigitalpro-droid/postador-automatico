"""
generate_image.py — Gera imagem PNG com Pillow para Postador Automático.

Uso: python generate_image.py '<JSON>'

JSON campos:
  text            (str)       Texto principal da imagem
  width           (int)       Largura em px (default: 1080)
  height          (int)       Altura em px (default: 1080)
  niche           (str)       Nicho do cliente — seleciona paleta de cores
  instagram_handle (str)      Handle do Instagram para rodapé (opcional)
  slide_number    (int)       Número do slide no carrossel (opcional)
  total_slides    (int)       Total de slides no carrossel (opcional)

Saída: string base64 do PNG em stdout (nada mais).
Logs/debug: stderr apenas.
"""

import sys
import base64
import io
import json
import textwrap
from PIL import Image, ImageDraw, ImageFont
import os

# ---------------------------------------------------------------------------
# Paletas de cores por nicho (D-08)
# ---------------------------------------------------------------------------
PALETTES = {
    "saude": {
        "bg": "#FAFAF5",
        "text": "#2D5016",
        "accent": "#4A8C2A",
    },
    "emagrecimento": {
        "bg": "#FAFAF5",
        "text": "#2D5016",
        "accent": "#4A8C2A",
    },
    "health": {
        "bg": "#FAFAF5",
        "text": "#2D5016",
        "accent": "#4A8C2A",
    },
    "negocios": {
        "bg": "#F5F5F5",
        "text": "#1A1A2E",
        "accent": "#C4960C",
    },
    "empreendedorismo": {
        "bg": "#F5F5F5",
        "text": "#1A1A2E",
        "accent": "#C4960C",
    },
    "business": {
        "bg": "#F5F5F5",
        "text": "#1A1A2E",
        "accent": "#C4960C",
    },
}

PALETTE_DEFAULT = {
    "bg": "#FFFFFF",
    "text": "#1E293B",
    "accent": "#2563EB",
}


def hex_to_rgb(hex_color: str) -> tuple:
    """Converte cor hex (#RRGGBB) para tuple RGB."""
    h = hex_color.lstrip("#")
    return tuple(int(h[i : i + 2], 16) for i in (0, 2, 4))


def load_font(size: int) -> ImageFont.FreeTypeFont:
    """
    Carrega Inter-Bold.ttf do diretório fonts/ relativo ao script.
    Fallbacks: DejaVuSans -> load_default.
    """
    script_dir = os.path.dirname(os.path.abspath(__file__))
    inter_path = os.path.join(script_dir, "fonts", "Inter-Bold.ttf")

    try:
        return ImageFont.truetype(inter_path, size=size)
    except Exception as e:
        print(f"[WARN] Inter-Bold.ttf não encontrado ({e}), tentando DejaVuSans", file=sys.stderr)

    try:
        return ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf", size=size)
    except Exception as e:
        print(f"[WARN] DejaVuSans não encontrado ({e}), usando fonte padrão", file=sys.stderr)

    return ImageFont.load_default()


def font_size_for_text(text: str) -> int:
    """Calcula tamanho de fonte baseado no comprimento do texto (D-03)."""
    n = len(text)
    if n <= 50:
        return 72
    elif n <= 100:
        return 56
    elif n <= 150:
        return 44
    else:
        return 36


def wrap_text(text: str, font: ImageFont.FreeTypeFont, max_width: int) -> list:
    """
    Quebra o texto em linhas que caibam dentro de max_width.
    Usa getbbox para medir largura de cada linha.
    """
    words = text.split()
    lines = []
    current_line = ""

    for word in words:
        test_line = (current_line + " " + word).strip() if current_line else word
        bbox = font.getbbox(test_line)
        line_width = bbox[2] - bbox[0]
        if line_width <= max_width:
            current_line = test_line
        else:
            if current_line:
                lines.append(current_line)
            current_line = word

    if current_line:
        lines.append(current_line)

    return lines if lines else [text]


def apply_opacity(base_color: tuple, opacity: float, bg_color: tuple) -> tuple:
    """Aplica opacidade sobre fundo sólido (simula transparência)."""
    r = int(base_color[0] * opacity + bg_color[0] * (1 - opacity))
    g = int(base_color[1] * opacity + bg_color[1] * (1 - opacity))
    b = int(base_color[2] * opacity + bg_color[2] * (1 - opacity))
    return (r, g, b)


def main():
    if len(sys.argv) < 2:
        print("[ERROR] Uso: python generate_image.py '<JSON>'", file=sys.stderr)
        sys.exit(1)

    try:
        args = json.loads(sys.argv[1])
    except json.JSONDecodeError as e:
        print(f"[ERROR] JSON inválido: {e}", file=sys.stderr)
        sys.exit(1)

    # --- Parâmetros ---
    text = args.get("text", "")
    if not text:
        print("[ERROR] Campo 'text' é obrigatório", file=sys.stderr)
        sys.exit(1)

    width = int(args.get("width", 1080))
    height = int(args.get("height", 1080))
    niche = str(args.get("niche", "")).lower()
    instagram_handle = args.get("instagram_handle")
    # slide_number e total_slides disponíveis para uso futuro
    # slide_number = args.get("slide_number")
    # total_slides = args.get("total_slides")

    # --- Paleta ---
    palette_key = None
    for key in PALETTES:
        if key in niche:
            palette_key = key
            break
    palette = PALETTES.get(palette_key, PALETTE_DEFAULT)

    bg_color = hex_to_rgb(palette["bg"])
    text_color = hex_to_rgb(palette["text"])
    accent_color = hex_to_rgb(palette["accent"])

    # --- Imagem base ---
    img = Image.new("RGB", (width, height), bg_color)
    draw = ImageDraw.Draw(img)

    # --- Fonte e tamanho ---
    size = font_size_for_text(text)
    font = load_font(size)
    small_font = load_font(24)

    # --- Word wrap ---
    max_text_width = width - 120  # 60px padding cada lado
    lines = wrap_text(text, font, max_text_width)

    # --- Medir altura total do bloco de texto ---
    line_bbox = font.getbbox("Ag")
    line_height = (line_bbox[3] - line_bbox[1]) + 16  # +16px espaçamento entre linhas
    total_text_height = line_height * len(lines)

    # --- Posição Y inicial para centralizar verticalmente ---
    start_y = (height - total_text_height) // 2

    # --- Renderizar cada linha centralizada ---
    for i, line in enumerate(lines):
        y = start_y + i * line_height
        draw.text((width // 2, y), line, font=font, fill=text_color, anchor="mt")

    # --- Linha decorativa accent (D-04) ---
    line_y = start_y + total_text_height + 40
    line_x_start = (width - 200) // 2
    line_x_end = line_x_start + 200
    # Garantir que a linha não saia da imagem
    if line_y + 4 < height - 80:
        draw.rectangle(
            [line_x_start, line_y, line_x_end, line_y + 4],
            fill=accent_color,
        )

    # --- Rodapé com @handle (D-07) ---
    if instagram_handle:
        handle_text = f"@{instagram_handle}"
        # Cor accent com 60% de opacidade sobre fundo
        handle_color = apply_opacity(accent_color, 0.6, bg_color)
        # Posição: canto inferior direito, anchor "rm" (right-middle)
        draw.text(
            (width - 80, height - 50),
            handle_text,
            font=small_font,
            fill=handle_color,
            anchor="rm",
        )

    # --- Serializar como PNG base64 e imprimir em stdout ---
    buf = io.BytesIO()
    img.save(buf, format="PNG", optimize=True)
    print(base64.b64encode(buf.getvalue()).decode("utf-8"), flush=True)


if __name__ == "__main__":
    main()
