"""Build samples/sample_2bhk_full.dxf: the made-up 2BHK plus the layers a real set usually carries
(columns, electrical, plumbing, reflected ceiling, annotations), so the analysis can be demonstrated.

Run from backend/:  .venv/bin/python scripts/make_full_sample.py
"""
from pathlib import Path

import ezdxf

HERE = Path(__file__).resolve().parent.parent
src = HERE / "samples" / "sample_2bhk.dxf"
out = HERE / "samples" / "sample_2bhk_full.dxf"

doc = ezdxf.readfile(src)
msp = doc.modelspace()
for name, color in [("S-COLUMN", 1), ("E-LIGHTING", 2), ("E-POWER", 6), ("P-SANITARY", 5), ("A-CEILING", 4), ("A-ANNO", 7)]:
    doc.layers.add(name, color=color)


def block(name, build):
    b = doc.blocks.new(name)
    build(b)


def poly(space, pts, layer="0"):  # the source file is DXF R12: POLYLINE, not LWPOLYLINE
    space.add_polyline2d(pts, close=True, dxfattribs={"layer": layer})


def rect(b, w, h, layer="0"):
    poly(b, [(-w / 2, -h / 2), (w / 2, -h / 2), (w / 2, h / 2), (-w / 2, h / 2)], layer)


def oval(b, c, rx, ry):
    import math
    poly(b, [(c[0] + rx * math.cos(t / 12 * math.pi), c[1] + ry * math.sin(t / 12 * math.pi)) for t in range(24)])


block("LIGHT_POINT", lambda b: (b.add_circle((0, 0), 120), b.add_line((-120, 0), (120, 0)), b.add_line((0, -120), (0, 120))))
block("DOWNLIGHT", lambda b: (b.add_circle((0, 0), 60), b.add_circle((0, 0), 30)))
block("CEILING_FAN", lambda b: (b.add_circle((0, 0), 90), *[b.add_line((0, 0), (500 * c, 500 * s)) for c, s in ((1, 0), (-0.5, 0.866), (-0.5, -0.866))]))
block("SWITCH_BOARD", lambda b: rect(b, 300, 100))
block("SOCKET_16A", lambda b: (rect(b, 140, 80), b.add_line((-40, 0), (40, 0))))
block("AC_POINT", lambda b: rect(b, 900, 220))
block("TV_POINT", lambda b: (rect(b, 200, 120), b.add_text("TV", height=60).set_placement((0, 0))))
block("DB_PANEL", lambda b: rect(b, 400, 150))
block("EXHAUST_FAN", lambda b: (rect(b, 250, 250), b.add_circle((0, 0), 100)))
block("GEYSER", lambda b: b.add_circle((0, 0), 200))
block("WC", lambda b: (rect(b, 400, 200), oval(b, (0, -350), 175, 250)))
block("WASH_BASIN", lambda b: (rect(b, 550, 420), oval(b, (0, 0), 200, 140)))
block("SHOWER", lambda b: (rect(b, 900, 900), b.add_circle((0, 0), 60)))
block("KITCHEN_SINK", lambda b: (rect(b, 800, 500), rect(b, 340, 380)))
block("FLOOR_TRAP", lambda b: (rect(b, 150, 150), b.add_circle((0, 0), 50)))
block("NORTH_ARROW", lambda b: (poly(b, [(0, 600), (-200, -200), (0, 0), (200, -200)]), b.add_text("N", height=250).set_placement((0, 750))))


def put(name, x, y, layer, rot=0):
    msp.add_blockref(name, (x, y), dxfattribs={"layer": layer, "rotation": rot})


# Columns: 300 x 300 at the outer corners and along the long walls
for x, y in [(150, 150), (11850, 150), (150, 8850), (11850, 8850), (6510, 150), (6510, 8850), (150, 4510), (11850, 4510)]:
    poly(msp, [(x - 150, y - 150), (x + 150, y - 150), (x + 150, y + 150), (x - 150, y + 150)], "S-COLUMN")

# Electrical: lighting
for x, y in [(1800, 2000), (4200, 2000), (3000, 4200), (2600, 6900), (6750, 6900), (8000, 1850), (10650, 1850), (10150, 5800), (10150, 7700)]:
    put("LIGHT_POINT", x, y, "E-LIGHTING")
for x, y in [(2600, 6900), (6750, 6900), (3000, 2300)]:
    put("CEILING_FAN", x + 400, y - 300, "E-LIGHTING")
for x in (1400, 2400, 3400, 4400):  # downlights in the living room false ceiling
    for y in (1300, 3300):
        put("DOWNLIGHT", x, y, "E-LIGHTING")
# Electrical: power
for x, y, r in [(600, 450, 0), (5000, 5300, 0), (5400, 5300, 0), (6800, 450, 0), (8800, 5300, 0), (9800, 450, 0)]:
    put("SWITCH_BOARD", x, y, "E-POWER", r)
for x, y in [(400, 3800), (4700, 1000), (400, 6200), (4700, 8500), (5300, 8500), (8200, 6200), (7000, 3200), (9000, 3200), (11500, 6000)]:
    put("SOCKET_16A", x, y, "E-POWER")
for x, y, r in [(2600, 8650, 0), (6750, 8650, 0), (400, 2400, 90)]:
    put("AC_POINT", x, y, "E-POWER", r)
put("TV_POINT", 4800, 2400, "E-POWER", 90)
put("DB_PANEL", 900, 350, "E-POWER")
put("EXHAUST_FAN", 11500, 2800, "E-POWER")
put("EXHAUST_FAN", 9300, 3200, "E-POWER")
put("GEYSER", 11300, 500, "E-POWER")

# Plumbing
put("WC", 11300, 2900, "P-SANITARY", 180)
put("WASH_BASIN", 10000, 3100, "P-SANITARY", 180)
put("SHOWER", 11200, 800, "P-SANITARY")
put("FLOOR_TRAP", 10600, 1400, "P-SANITARY")
put("WC", 11300, 8300, "P-SANITARY", 180)
put("WASH_BASIN", 9200, 8400, "P-SANITARY", 180)
put("FLOOR_TRAP", 10200, 7400, "P-SANITARY")
put("KITCHEN_SINK", 8000, 3100, "P-SANITARY", 180)

# Reflected ceiling: a gypsum false ceiling with cove in the living room, levels as notes
poly(msp, [(800, 800), (5000, 800), (5000, 3800), (800, 3800)], "A-CEILING")
poly(msp, [(950, 950), (4850, 950), (4850, 3650), (950, 3650)], "A-CEILING")
msp.add_text("GYPSUM FALSE CEILING +2850 WITH COVE LIGHT", height=120, dxfattribs={"layer": "A-CEILING"}).set_placement((1000, 3450))
msp.add_text("CEILING HT 3000", height=120, dxfattribs={"layer": "A-CEILING"}).set_placement((1000, 5300))
msp.add_text("CEILING HT 3000", height=120, dxfattribs={"layer": "A-CEILING"}).set_placement((5200, 5300))
msp.add_text("POP CEILING +2700", height=100, dxfattribs={"layer": "A-CEILING"}).set_placement((6800, 400))

# Annotations
put("NORTH_ARROW", 13200, 8000, "A-ANNO")
msp.add_text("GROUND FLOOR PLAN   SCALE 1:100", height=250, dxfattribs={"layer": "A-ANNO"}).set_placement((0, -900))
msp.add_text("ALL DIMENSIONS IN MM", height=150, dxfattribs={"layer": "A-ANNO"}).set_placement((0, -1300))

doc.saveas(out)
print("wrote", out)
