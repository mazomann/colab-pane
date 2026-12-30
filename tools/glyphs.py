"""Writes glyphs.ts: Google Sans letters as outlines. python glyphs.py <font.ttf> <glyphs.ts>"""
import io, json, sys
import uharfbuzz as hb
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

CHARS = [chr(n) for n in range(32, 127)] + list('…–’“”·✓×')
out = {}
for weight in (400, 500):
    font = instantiateVariableFont(TTFont(sys.argv[1]), {'opsz': 17, 'wght': weight, 'GRAD': 0})
    raw = io.BytesIO(); font.save(raw)
    shaper = hb.Font(hb.Face(raw.getvalue()))
    cmap, glyphs = font.getBestCmap(), font.getGlyphSet()
    chars = [c for c in CHARS if ord(c) in cmap]
    def width(text):
        buf = hb.Buffer(); buf.add_str(text); buf.guess_segment_properties()
        hb.shape(shaper, buf, {'liga': False, 'calt': False, 'clig': False})
        return sum(p.x_advance for p in buf.glyph_positions)
    one = {c: width(c) for c in chars}
    paths = {}
    for c in chars:
        pen = SVGPathPen(glyphs, ntos=lambda v: str(round(v)))
        glyphs[cmap[ord(c)]].draw(TransformPen(pen, (1, 0, 0, -1, 0, 0)))
        paths[c] = [one[c], pen.getCommands()]
    kern = {a + b: d for a in chars for b in chars if abs(d := width(a + b) - one[a] - one[b]) >= 8}
    out[weight] = {'glyphs': paths, 'kern': kern}
    print(weight, len(paths), 'letters', len(kern), 'pairs', font['name'].getDebugName(1))
with open(sys.argv[2], 'w', encoding='utf-8', newline='\n') as f:
    f.write('// Google Sans letters as outlines, made by tools/glyphs.py. Copyright 2025 The Google Sans Project\n'
            '// Authors, SIL Open Font License 1.1: see FONT-LICENSE.txt. 1000 units to the em, baseline at 0, y down.\n'
            '/** Each letter as [advance, path], and the pairs that sit closer or wider than their advances. */\n'
            'export const OUTLINES: Record<400 | 500, { glyphs: Record<string, [number, string]>; kern: Record<string, number> }> = ')
    f.write(json.dumps(out, ensure_ascii=False, separators=(',', ':')) + '\n')
