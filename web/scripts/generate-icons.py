"""Génère les icônes PWA de FitWebApp dans web/public/ (python3 + Pillow).

Motif : anneau de progression vert-lime (#C6FF3D) aux 3/4 avec un point,
sur fond sombre (#0B0D10). Usage : python3 scripts/generate-icons.py
"""
from pathlib import Path
from PIL import Image, ImageDraw

BG = (11, 13, 16, 255)
TRACK = (42, 48, 59, 255)
ACCENT = (198, 255, 61, 255)
PUBLIC = Path(__file__).resolve().parent.parent / "public"
SS = 4  # suréchantillonnage pour l'anticrénelage


def draw_icon(size: int, scale: float, rounded: bool) -> Image.Image:
    """scale = diamètre de l'anneau / taille de l'icône."""
    s = size * SS
    img = Image.new("RGBA", (s, s), (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if rounded:
        d.rounded_rectangle([0, 0, s - 1, s - 1], radius=int(s * 0.22), fill=BG)
    else:
        d.rectangle([0, 0, s, s], fill=BG)
    diam = s * scale
    width = int(diam * 0.16)
    x0 = (s - diam) / 2
    box = [x0, x0, x0 + diam, x0 + diam]
    d.ellipse(box, outline=TRACK, width=width)
    # Arc de -90° (haut) sur 270° dans le sens horaire.
    d.arc(box, start=-90, end=180, fill=ACCENT, width=width)
    # Extrémités arrondies de l'arc.
    r = diam / 2 - width / 2
    cx = cy = s / 2
    for (px, py) in ((cx, cy - r), (cx - r, cy)):
        d.ellipse([px - width / 2, py - width / 2, px + width / 2, py + width / 2], fill=ACCENT)
    # Point central.
    dot = diam * 0.17
    d.ellipse([cx - dot / 2, cy - dot / 2, cx + dot / 2, cy + dot / 2], fill=ACCENT)
    return img.resize((size, size), Image.LANCZOS)


def save(img: Image.Image, name: str, opaque: bool = True) -> None:
    if opaque:
        flat = Image.new("RGB", img.size, BG[:3])
        flat.paste(img, mask=img.split()[3])
        img = flat
    img.save(PUBLIC / name, optimize=True)
    print("écrit", name, img.size)


def main() -> None:
    PUBLIC.mkdir(exist_ok=True)
    save(draw_icon(192, 0.62, rounded=False), "pwa-192x192.png")
    save(draw_icon(512, 0.62, rounded=False), "pwa-512x512.png")
    # Maskable : contenu dans la zone sûre (cercle de 80 %).
    save(draw_icon(512, 0.50, rounded=False), "pwa-maskable-512x512.png")
    # iOS applique son propre masque arrondi : fond plein.
    save(draw_icon(180, 0.62, rounded=False), "apple-touch-icon.png")


if __name__ == "__main__":
    main()
