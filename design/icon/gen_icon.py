# PPM icon, round 4: an original ghost = the agent that quietly works your tickets.
# It holds a ticket card with a check (merged -> Done); its tail is three drips of different lengths, like board columns.
# Style: dark tile, white glyph, holographic outline ring with a soft glow.
import os, sys

TILE = [("0", "#1b1e27"), ("1", "#0c0e13")]
INK = "#0f1117"
CARD_T = "rotate(-10 560 500)"          # the card is held at a slight tilt

def ghost_shapes(simple):
    """Ghost body as a union of simple shapes (824-tile coordinates)."""
    lobes = [(210, 652), (336.7, 712), (463.3, 672)]       # x of each drip, bottom y (uneven = board columns)
    s = [("circle", 400, 330, 190), ("rect", 210, 330, 380, 300, 0)]
    for x, bottom in lobes:
        s.append(("rect", x, 560, 126.7, bottom - 560, 63.35))
    return s

def card_shape():
    return ("rect", 470, 430, 190, 150, 34)

def draw(shape, fill, grow=0, stroke=None, transform=None):
    t = f' transform="{transform}"' if transform else ''
    sw = f' stroke="{stroke or fill}" stroke-width="{2 * grow}" stroke-linejoin="round"' if grow else ''
    if shape[0] == "circle":
        _, cx, cy, r = shape
        return f'<circle cx="{cx}" cy="{cy}" r="{r}" fill="{fill}"{sw}{t}/>'
    _, x, y, w, h, rx = shape
    return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" fill="{fill}"{sw}{t}/>'

def silhouette(simple, grow, color):
    out = "".join(draw(sh, color, grow) for sh in ghost_shapes(simple))
    if not simple:
        out += draw(card_shape(), color, grow, transform=CARD_T)
    return out

def glyph(simple):
    g = "".join(draw(sh, "url(#white)") for sh in ghost_shapes(simple))
    if simple:   # 16–32 px: body + two round eyes
        g += f'<circle cx="335" cy="345" r="40" fill="{INK}"/><circle cx="465" cy="345" r="40" fill="{INK}"/>'
        return g
    # happy eyes (closed arcs)
    g += f'<path d="M300 352 q30 -44 60 0 M420 352 q30 -44 60 0" fill="none" stroke="{INK}" stroke-width="26" stroke-linecap="round"/>'
    # the ticket card: separated from the body by a thin dark gap, PPM blue->violet, white check
    g += f'<g transform="{CARD_T}">'
    g += draw(card_shape(), "url(#card)", grow=11, stroke=INK)
    g += '<rect x="496" y="452" width="62" height="14" rx="7" fill="#ffffff" opacity="0.55"/>'
    g += '<path d="M522 522 l26 26 l52 -54" fill="none" stroke="#ffffff" stroke-width="26" stroke-linecap="round" stroke-linejoin="round"/>'
    g += '</g>'
    return g

def svg(inset=100, ratio=0.225, shadow=True, simple=False, size=1024):
    s = size - 2 * inset; r = s * ratio; k = s / 824
    gap, band = (30, 36) if simple else (24, 26)
    st = "".join(f'<stop offset="{o}" stop-color="{c}"/>' for o, c in TILE)
    sh = f'<rect x="{inset}" y="{inset + 10}" width="{s}" height="{s}" rx="{r}" fill="#000" opacity="0.45" filter="url(#ts)"/>' if shadow else ''
    cx, cy, sc = (400, 426, 0.93) if simple else (430, 426, 0.80)
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" width="{size}" height="{size}">
<defs>
<linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">{st}</linearGradient>
<radialGradient id="hi" cx="0.5" cy="0" r="0.8"><stop offset="0" stop-color="#fff" stop-opacity="0.07"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
<linearGradient id="rim" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0.16"/><stop offset="0.4" stop-color="#fff" stop-opacity="0.03"/><stop offset="1" stop-color="#fff" stop-opacity="0.05"/></linearGradient>
<linearGradient id="holoA" gradientUnits="userSpaceOnUse" x1="160" y1="120" x2="700" y2="420"><stop offset="0" stop-color="#3d8bff"/><stop offset="0.5" stop-color="#7c5cff"/><stop offset="1" stop-color="#c04dff"/></linearGradient>
<linearGradient id="holoB" gradientUnits="userSpaceOnUse" x1="0" y1="380" x2="0" y2="780"><stop offset="0" stop-color="#22e3c4" stop-opacity="0"/><stop offset="0.45" stop-color="#22e3c4" stop-opacity="0.9"/><stop offset="1" stop-color="#c6f432"/></linearGradient>
<linearGradient id="white" gradientUnits="userSpaceOnUse" x1="0" y1="140" x2="0" y2="720"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#e6e9f0"/></linearGradient>
<linearGradient id="card" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#3d8bff"/><stop offset="1" stop-color="#7c5cff"/></linearGradient>
<filter id="glow" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="14"/></filter>
<filter id="ts" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="16"/></filter>
<mask id="ring" maskUnits="userSpaceOnUse" x="0" y="0" width="824" height="824">
<rect width="824" height="824" fill="#000"/>{silhouette(simple, gap + band, "#fff")}{silhouette(simple, gap, "#000")}</mask>
</defs>
{sh}
<rect x="{inset}" y="{inset}" width="{s}" height="{s}" rx="{r}" fill="url(#bg)"/>
<rect x="{inset}" y="{inset}" width="{s}" height="{s}" rx="{r}" fill="url(#hi)"/>
<rect x="{inset + 2}" y="{inset + 2}" width="{s - 4}" height="{s - 4}" rx="{r - 2}" fill="none" stroke="url(#rim)" stroke-width="4"/>
<g transform="translate({inset} {inset}) scale({k})"><g transform="translate(412 412) scale({sc}) translate({-cx} {-cy})">
<g mask="url(#ring)"><rect width="824" height="824" fill="url(#holoA)"/><rect width="824" height="824" fill="url(#holoB)"/></g>
<g mask="url(#ring)" filter="url(#glow)" opacity="0.55"><rect width="824" height="824" fill="url(#holoA)"/><rect width="824" height="824" fill="url(#holoB)"/></g>
{glyph(simple)}
</g></g>
</svg>'''

if __name__ == "__main__":
    out = sys.argv[1] if len(sys.argv) > 1 else "out"; os.makedirs(out, exist_ok=True)
    files = {
        "icon-macos.svg":       svg(inset=100, ratio=0.225, shadow=True),
        "icon-macos-small.svg": svg(inset=100, ratio=0.225, shadow=False, simple=True),
        "icon.svg":             svg(inset=32, ratio=0.22, shadow=False),
        "icon-small.svg":       svg(inset=0, ratio=0.20, shadow=False, simple=True),
    }
    for k, v in files.items(): open(f"{out}/{k}", "w").write(v)
