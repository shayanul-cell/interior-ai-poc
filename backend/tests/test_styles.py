"""One small plan, drawn the many ways real CAD files draw it. Every style must be read
without crashing, and the well-formed ones must give the same rooms.

Plan (mm): 10 x 8 m outer walls 230 thick, inner walls 115. Four rooms:
Living (bottom left), Bedroom (top left), Kitchen (bottom right), Bedroom 2 (top right).
"""
from __future__ import annotations

import math
from pathlib import Path

import ezdxf
import pytest
from fastapi.testclient import TestClient

from app.cad import CadError
from app.main import app
from app.pipeline import process

T, t = 230, 115
# Wall pieces as axis-aligned rectangles (x0, y0, x1, y1), with gaps left for doors and windows.
WALLS = [
    # outer bottom: entrance door gap 3000-3900
    (0, 0, 3000, T), (3900, 0, 10000, T),
    # outer top: windows 1500-3500 and 7000-8500
    (0, 8000 - T, 1500, 8000), (3500, 8000 - T, 7000, 8000), (8500, 8000 - T, 10000, 8000),
    # outer left: window 1500-3000
    (0, T, T, 1500), (0, 3000, T, 8000 - T),
    # outer right: window 1000-2500
    (10000 - T, T, 10000, 1000), (10000 - T, 2500, 10000, 8000 - T),
    # inner vertical x=6000: door 1000-1900
    (6000 - t / 2, T, 6000 + t / 2, 1000), (6000 - t / 2, 1900, 6000 + t / 2, 8000 - T),
    # inner horizontal y=4500 (left half): door 2000-2900
    (T, 4500 - t / 2, 2000, 4500 + t / 2), (2900, 4500 - t / 2, 6000 - t / 2, 4500 + t / 2),
    # inner horizontal y=4000 (right half): door 7000-7800
    (6000 + t / 2, 4000 - t / 2, 7000, 4000 + t / 2), (7800, 4000 - t / 2, 10000 - T, 4000 + t / 2),
]
# Doors: hinge, closed point (across the gap), open point (leaf swung 90 degrees).
DOORS = [
    ((3000, T / 2), (3900, T / 2), (3000, T / 2 + 900)),
    ((6000, 1000), (6000, 1900), (6000 - 900, 1000)),
    ((2000, 4500), (2900, 4500), (2000, 4500 - 900)),
    ((7000, 4000), (7800, 4000), (7000, 4000 + 800)),
]
WINDOWS = [((1500, 8000 - T / 2), (3500, 8000 - T / 2)), ((7000, 8000 - T / 2), (8500, 8000 - T / 2)),
           ((T / 2, 1500), (T / 2, 3000)), ((10000 - T / 2, 1000), (10000 - T / 2, 2500))]
LABELS = [((3000, 2200), "LIVING"), ((3000, 6200), "BEDROOM"), ((8000, 2000), "KITCHEN"), ((8000, 6000), "BEDROOM 2")]
NAMES = ["Living", "Bedroom", "Kitchen", "Bedroom 2"]


def _rect_pts(r):
    x0, y0, x1, y1 = r
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


def _arc_angles(d):
    (h, c, o) = d
    a0 = math.degrees(math.atan2(c[1] - h[1], c[0] - h[0]))
    a1 = math.degrees(math.atan2(o[1] - h[1], o[0] - h[0]))
    if (a1 - a0) % 360 > 180:
        a0, a1 = a1, a0
    return a0, a1


def build(style: str, path: Path, k: float = 1.0, units: int = 4, layers=("A-WALL", "A-DOOR", "A-GLAZ", "A-TEXT"),
          version="R2010", offset=(0.0, 0.0)) -> Path:
    """Write the plan in one drawing style. k scales mm to the drawing unit."""
    doc = ezdxf.new(version)
    doc.header["$INSUNITS"] = units
    LW, LD, LG, LT = layers
    for name in set(layers):
        if name != "0" and name not in doc.layers:
            doc.layers.add(name)
    space = doc.modelspace() if style != "paperspace" else doc.paperspace()
    ox, oy = offset
    P = lambda q: (q[0] * k + ox, q[1] * k + oy)
    target = space
    if style in ("block", "mirrored_block"):
        blk = doc.blocks.new("PLAN")
        target = blk
        P = lambda q: (q[0] * k, q[1] * k)

    # walls
    for r in WALLS:
        pts = [P(q) for q in _rect_pts(r)]
        if style == "single_line":
            x0, y0, x1, y1 = r
            if x1 - x0 > y1 - y0:
                target.add_line(P((x0, (y0 + y1) / 2)), P((x1, (y0 + y1) / 2)), dxfattribs={"layer": LW})
            else:
                target.add_line(P(((x0 + x1) / 2, y0)), P(((x0 + x1) / 2, y1)), dxfattribs={"layer": LW})
        elif style == "hatch_only":
            h = target.add_hatch(color=7, dxfattribs={"layer": LW})
            h.paths.add_polyline_path(pts, is_closed=True)
        elif style == "solid":
            a, b, c, d = pts
            target.add_solid([a, b, d, c], dxfattribs={"layer": LW})
        elif style == "polyline":
            target.add_lwpolyline(pts, close=True, dxfattribs={"layer": LW})
        else:
            for a, b in zip(pts, pts[1:] + pts[:1]):
                target.add_line(a, b, dxfattribs={"layer": LW})

    # doors: swing + leaf
    for d in DOORS:
        h, c, o = (P(q) for q in d)
        r = math.dist(h, c)
        a0, a1 = _arc_angles(d)
        if style == "bulge_doors":
            # polyline from closed to open point with a quarter-circle bulge
            sweep = math.radians((a1 - a0) % 360)
            start = (h[0] + r * math.cos(math.radians(a0)), h[1] + r * math.sin(math.radians(a0)))
            end = (h[0] + r * math.cos(math.radians(a1)), h[1] + r * math.sin(math.radians(a1)))
            target.add_lwpolyline([(*start, math.tan(sweep / 4)), (*end, 0)], format="xyb", dxfattribs={"layer": LD})
        elif style == "segmented_doors":
            pts = [(h[0] + r * math.cos(math.radians(a0 + (a1 - a0) % 360 * i / 18)),
                    h[1] + r * math.sin(math.radians(a0 + (a1 - a0) % 360 * i / 18))) for i in range(19)]
            target.add_lwpolyline(pts, dxfattribs={"layer": LD})
        elif style == "ellipse_doors":
            target.add_ellipse(h, major_axis=(r, 0), ratio=1.0, start_param=math.radians(a0),
                               end_param=math.radians(a0 + (a1 - a0) % 360), dxfattribs={"layer": LD})
        elif style == "no_door_arcs":
            pass  # sliding/cased openings: just gaps
        else:
            target.add_arc(h, r, a0, a1, dxfattribs={"layer": LD})
        target.add_line(h, o, dxfattribs={"layer": LD})

    # windows: two faces + glass line
    for a, b in WINDOWS:
        a, b = (a[0] * 1.0, a[1] * 1.0), (b[0] * 1.0, b[1] * 1.0)
        horiz = abs(a[1] - b[1]) < 1
        for off in (-T / 2, 0, T / 2):
            q0 = (a[0], a[1] + off) if horiz else (a[0] + off, a[1])
            q1 = (b[0], b[1] + off) if horiz else (b[0] + off, b[1])
            target.add_line(P(q0), P(q1), dxfattribs={"layer": LG})

    # labels
    if style == "attrib_labels":
        tag = doc.blocks.new("ROOMTAG")
        tag.add_circle((0, 0), 300 * k)
        tag.add_attdef("NAME", (0, 0), dxfattribs={"height": 200 * k})
        for p, s in LABELS:
            ins = target.add_blockref("ROOMTAG", P(p))
            ins.add_attrib("NAME", s, P(p))
    else:
        for i, (p, s) in enumerate(LABELS):
            if i % 2 and version != "R12":
                target.add_mtext(s, dxfattribs={"layer": LT, "char_height": 200 * k, "insert": P(p)})
            else:
                target.add_text(s, dxfattribs={"layer": LT, "height": 200 * k, "insert": P(p)})

    if style == "block":
        space.add_blockref("PLAN", (ox, oy))
    if style == "mirrored_block":
        space.add_blockref("PLAN", (ox + 50000 * k, oy), dxfattribs={"xscale": -1, "rotation": 30})
    if style == "with_section":
        sec = doc.blocks.new("BUILDING_SECTION")
        for x in range(0, 10001, 1000):
            sec.add_line((x * k, 0), (x * k, 3000 * k))
        sec.add_line((0, 0), (10000 * k, 0))
        space.add_blockref("BUILDING_SECTION", (ox + 15000 * k, oy))
        space.add_text("SECTION A-A", dxfattribs={"height": 300 * k, "insert": (ox + 15000 * k, oy - 800 * k)})
    if style == "hidden_junk":
        doc.layers.add("OLD-SCHEME").off()
        for i in range(30):
            space.add_line(P((500 + i * 300, 500)), P((500 + i * 300, 7000)), dxfattribs={"layer": "OLD-SCHEME"})
    doc.saveas(path)
    return path


def rooms_of(out):
    return sorted(r["name"] for r in out["rooms"])


FULL = ["lines", "polyline", "bulge_doors", "segmented_doors", "ellipse_doors", "block", "mirrored_block",
        "attrib_labels", "paperspace", "with_section", "hidden_junk", "hatch_only", "solid", "no_door_arcs"]


@pytest.mark.parametrize("style", FULL)
def test_style_reads_all_rooms(style, tmp_path):
    out = process(build(style, tmp_path / f"{style}.dxf"))
    assert rooms_of(out) == sorted(NAMES), (style, rooms_of(out), out["warnings"])
    if style not in ("no_door_arcs",):
        assert out["stats"]["doors"] == 4, (style, out["stats"])


@pytest.mark.parametrize("case", [
    dict(k=0.1, units=5),            # centimetres
    dict(k=0.001, units=6),          # metres
    dict(k=1 / 25.4, units=1),       # inches
    dict(k=1 / 304.8, units=2),      # feet
    dict(k=1.0, units=0),            # mm, no unit in header
    dict(k=1 / 25.4, units=4),       # header lies: says mm, drawn in inches
    dict(offset=(512000.0, 4100000.0)),  # survey coordinates far from the origin
    dict(layers=("0", "0", "0", "0")),   # everything on layer 0
    dict(layers=("WAND", "TUER", "FENSTER", "TEXT")),  # German layer names
    dict(layers=("MUROS", "PUERTAS", "VENTANAS", "TEXTOS")),  # Spanish
    dict(version="R12"),
], ids=["cm", "m", "in", "ft", "no-units", "wrong-header", "far-origin", "layer0", "german", "spanish", "R12"])
def test_units_layers_versions(case, tmp_path):
    out = process(build("lines", tmp_path / "p.dxf", **case))
    assert rooms_of(out) == sorted(NAMES), (case, rooms_of(out), out["units"], out["warnings"])
    assert 9.5 < out["size"][0] < 10.5, out["size"]


def test_single_line_walls_still_give_rooms(tmp_path):
    out = process(build("single_line", tmp_path / "p.dxf"))
    assert len(out["rooms"]) >= 3, (rooms_of(out), out["warnings"])


def test_binary_dxf(tmp_path):
    p = build("lines", tmp_path / "p.dxf")
    doc = ezdxf.readfile(p)
    b = tmp_path / "b.dxf"
    doc.saveas(b, fmt="bin")
    assert rooms_of(process(b)) == sorted(NAMES)


@pytest.mark.parametrize("content", [b"", b"hello world", b"0\nSECTION\n2\nENTITIES\n0\nENDSEC\n0\nEOF\n", bytes(range(256)) * 50])
def test_garbage_is_a_clear_error_not_a_crash(content, tmp_path):
    c = TestClient(app)
    r = c.post("/api/plans", files={"file": ("x.dxf", content, "application/dxf")}, data={"units": "auto"})
    assert r.status_code == 422, (r.status_code, r.text)
    assert r.json()["detail"]


def test_text_only_drawing(tmp_path):
    doc = ezdxf.new()
    doc.modelspace().add_text("Just a note", dxfattribs={"insert": (0, 0)})
    doc.saveas(tmp_path / "t.dxf")
    with pytest.raises(CadError):
        process(tmp_path / "t.dxf")


def test_tiny_and_odd_drawings_do_not_crash(tmp_path):
    doc = ezdxf.new()
    msp = doc.modelspace()
    msp.add_line((0, 0), (1, 0))
    msp.add_circle((5, 5), 2)
    msp.add_line((0, 0), (0, 0))  # zero length
    doc.saveas(tmp_path / "o.dxf")
    try:
        process(tmp_path / "o.dxf")
    except CadError:
        pass
