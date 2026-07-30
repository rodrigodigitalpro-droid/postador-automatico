"""
W-27 — Gerador de ícones PWA para o Postador Automático.

Gera 3 arquivos em web/public/icons/:
  - icon-192.png        (192x192) — manifest PWA (any)
  - icon-512.png        (512x512) — manifest PWA (maskable)
  - apple-touch-icon.png (180x180) — iOS "Adicionar à tela de início"

Design:
  - Fundo: gradiente diagonal ciano Nebula (#22d3cb) → violeta (#8b5cf6)
    (tokens --brand → --iris da identidade Nebula, convertidos de oklch pra hex)
  - Símbolo: "P" bold centrado, cor escura (#111827) para contraste AA/AAA
  - Forma: cantos arredondados (safe zone adequada pra cada formato)

ESTE SCRIPT É ONE-OFF: rode uma vez e pode apagar.
"""

import math
import os
from PIL import Image, ImageDraw, ImageFont

# Resolve o diretório de saída relativo à localização deste script.
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
OUTPUT_DIR = os.path.join(SCRIPT_DIR, "..", "public", "icons")
os.makedirs(OUTPUT_DIR, exist_ok=True)

# Cores Nebula (hex convertido dos tokens oklch de globals.css)
CYAN   = (34, 211, 203)   # #22d3cb — --brand oklch(0.797 0.134 211.5)
VIOLET = (139, 92, 246)   # #8b5cf6 — --iris  oklch(0.657 0.176 286.1)
DARK   = (17, 24, 39)     # #111827 — --background oklch(0.151 0.02 269.2)


def lerp_color(a, b, t):
    return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3))


def make_gradient(size: int) -> Image.Image:
    """Gradiente ciano→violeta na diagonal TL→BR."""
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    pixels = img.load()
    diagonal = math.sqrt(2) * size
    for y in range(size):
        for x in range(size):
            t = (x + y) / diagonal
            r, g, b = lerp_color(CYAN, VIOLET, t)
            pixels[x, y] = (r, g, b, 255)
    return img


def round_corners(img: Image.Image, radius: int) -> Image.Image:
    size = img.size
    mask = Image.new("L", size, 0)
    draw = ImageDraw.Draw(mask)
    draw.rounded_rectangle([(0, 0), (size[0]-1, size[1]-1)], radius=radius, fill=255)
    result = Image.new("RGBA", size, (0, 0, 0, 0))
    result.paste(img, (0, 0), mask=mask)
    return result


def draw_letter(img: Image.Image, letter: str, font_size: int, color=(17, 24, 39)):
    draw = ImageDraw.Draw(img)
    size = img.size[0]
    font = None
    # Fontes bold disponíveis no Windows; fallback para default do Pillow.
    for fp in [
        r"C:\Windows\Fonts\arialbd.ttf",
        r"C:\Windows\Fonts\calibrib.ttf",
        r"C:\Windows\Fonts\verdanab.ttf",
        r"C:\Windows\Fonts\arial.ttf",
    ]:
        if os.path.exists(fp):
            try:
                font = ImageFont.truetype(fp, font_size)
                break
            except Exception:
                pass
    if font is None:
        font = ImageFont.load_default()

    bbox = draw.textbbox((0, 0), letter, font=font)
    w, h = bbox[2] - bbox[0], bbox[3] - bbox[1]
    x = (size - w) // 2 - bbox[0]
    y = (size - h) // 2 - bbox[1]
    draw.text((x, y), letter, fill=color, font=font)


def generate_icon(size: int, filename: str, maskable: bool = False):
    img = make_gradient(size)
    radius = size // 6 if not maskable else size // 12
    img = round_corners(img, radius)
    font_size = int(size * 0.48)
    draw_letter(img, "P", font_size, color=DARK)
    out = os.path.join(OUTPUT_DIR, filename)
    img.save(out, "PNG", optimize=True)
    print(f"Gerado: {out} ({size}x{size}, maskable={maskable})")


if __name__ == "__main__":
    generate_icon(192, "icon-192.png", maskable=False)
    generate_icon(512, "icon-512.png", maskable=True)
    generate_icon(180, "apple-touch-icon.png", maskable=False)
    print("Icones PWA gerados com sucesso.")
