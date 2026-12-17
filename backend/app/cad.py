"""Read a DXF (or DWG via ODA File Converter) into flat 2D primitives in drawing units."""
from __future__ import annotations

import math
import re
import shutil
from dataclasses import dataclass, field
from pathlib import Path

import ezdxf
from ezdxf import recover

DOOR_RE = re.compile(r"door|tuer|tür|porte|puerta", re.I)
WIN_RE = re.compile(r"wind|^win|glaz|fenst|fenetre|ventana", re.I)
WALL_RE = re.compile(r"wall|wand|^mur|muro", re.I)
OPEN_RE = re.compile(r"opening|openg|oeffnung|öffnung|ouverture|abertura", re.I)
SKIP_RE = re.compile(r"dim|text|anno|hatch|furn|grid|axis|title|border|frame|patt|elec|plumb|sanit|logo|sheet|vport|defpoints", re.I)

INSUNITS = {1: "in", 2: "ft", 4: "mm", 5: "cm", 6: "m"}


class CadError(ValueError):
    """A problem with the uploaded drawing that the user can fix."""


@dataclass
class Seg:
    a: tuple[float, float]
    b: tuple[float, float]
    layer: str
    hint: str = ""


@dataclass
class Arc:
    c: tuple[float, float]
    p0: tuple[float, float]
    p1: tuple[float, float]
    r: float
    sweep: float
    layer: str
    hint: str = ""


@dataclass
class Text:
    p: tuple[float, float]
    s: str
    layer: str


@dataclass
class Raw:
    segs: list[Seg] = field(default_factory=list)
    arcs: list[Arc] = field(default_factory=list)
    texts: list[Text] = field(default_factory=list)
    insunits: str | None = None


VIEW_RE = re.compile(r"(?<![a-z])(sections?|elevations?|elev)(?![a-z])", re.I)
PLAN_RE = re.compile(r"(?<![a-z])plan(?![a-z])", re.I)


def kind_of(layer: str, hint: str) -> str:
    if hint:
        return hint
    if DOOR_RE.search(layer):
        return "door"
    if WIN_RE.search(layer):
        return "window"
    if WALL_RE.search(layer):
        return "wall"
    if OPEN_RE.search(layer):
        return "opening"  # generic openings layer (US style): windows plus door leaves/frames
    return "other"


def load_document(path: Path) -> ezdxf.document.Drawing:
    suffix = path.suffix.lower()
    if suffix == ".dwg":
        from ezdxf.addons import odafc

        if not (odafc.is_installed() or shutil.which("ODAFileConverter")):
            raise CadError(
                "DWG needs the free ODA File Converter on the server. Install it, or save the drawing as DXF and upload that."
            )
        try:
            return odafc.readfile(str(path))
        except Exception as exc:  # converter failures are user-facing
            raise CadError(f"Could not convert this DWG: {exc}") from exc
    if suffix != ".dxf":
        raise CadError("Please upload a .dxf or .dwg file.")
    try:
        doc, _auditor = recover.readfile(str(path))
    except (IOError, ezdxf.DXFStructureError) as exc:
        raise CadError(f"This DXF could not be read: {exc}") from exc
    return doc


def _xy(v) -> tuple[float, float]:
    return (float(v[0]), float(v[1]))


def _plain(e) -> str:
    if e.dxftype() == "MTEXT":
        s = e.plain_text()
    else:
        s = e.dxf.get("text", "")
    # AutoCAD control codes: %%u underline, %%o overline, %%k strike, %%c/%%d/%%p symbols, %%nnn char code.
    s = re.sub(r"%%(\d{3})", lambda m: chr(int(m.group(1))) if 32 <= int(m.group(1)) < 127 else "", s)
    s = re.sub(r"%%[uokcdpUOKCDP%]", "", s)
    return re.sub(r"\s+", " ", s).strip()


def extract(doc) -> Raw:
    raw = Raw(insunits=INSUNITS.get(int(doc.header.get("$INSUNITS", 0) or 0)))

    def walk(entities, layer_override: str | None, hint: str, depth: int) -> None:
        for e in entities:
            t = e.dxftype()
            layer = e.dxf.get("layer", "0")
            if layer == "0" and layer_override:
                layer = layer_override
            try:
                if t == "LINE":
                    raw.segs.append(Seg(_xy(e.dxf.start), _xy(e.dxf.end), layer, hint))
                elif t == "LWPOLYLINE":
                    pts = [_xy(p) for p in e.vertices_in_wcs()]
                    _poly(raw, pts, e.closed, layer, hint)
                elif t == "POLYLINE" and e.is_2d_polyline:
                    ocs = e.ocs()
                    pts = [_xy(ocs.to_wcs(v.dxf.location)) for v in e.vertices]
                    _poly(raw, pts, e.is_closed, layer, hint)
                elif t == "ARC":
                    c = _xy(e.ocs().to_wcs(e.dxf.center))
                    sweep = (e.dxf.end_angle - e.dxf.start_angle) % 360 or 360
                    raw.arcs.append(Arc(c, _xy(e.start_point), _xy(e.end_point), float(e.dxf.radius), sweep, layer, hint))
                elif t in ("TEXT", "MTEXT"):
                    s = _plain(e)
                    if s:
                        raw.texts.append(Text(_xy(e.dxf.insert), s, layer))
                elif t == "INSERT" and depth < 6:
                    name = e.dxf.name
                    h = hint or ("door" if DOOR_RE.search(name) else "window" if WIN_RE.search(name) else "")
                    try:
                        walk(e.virtual_entities(), layer, h, depth + 1)
                    except Exception:
                        continue  # non-uniform scaling or broken block: skip it
            except Exception:
                continue

    top = list(doc.modelspace())
    # Sheets often hold the plan next to sections/elevations: keep only the plan views.
    def is_other_view(e) -> bool:
        if e.dxftype() == "INSERT":
            return bool(VIEW_RE.search(e.dxf.name))
        if e.dxftype() in ("TEXT", "MTEXT"):
            return bool(VIEW_RE.search(_plain(e))) and not PLAN_RE.search(_plain(e))
        return False
    kept = [e for e in top if not is_other_view(e)]
    if any(e.dxftype() == "INSERT" for e in kept) or len(kept) > len(top) // 2:
        top = kept
    walk(top, None, "", 0)
    if not raw.segs:
        raise CadError("No lines were found in this drawing.")
    return raw


def _fit_arc(pts) -> tuple[tuple[float, float], float, float] | None:
    """Centre, radius and sweep (deg) if an open polyline traces a circular arc (door swings drawn as segments)."""
    if len(pts) < 6:
        return None
    (ax, ay), (bx, by), (cx, cy) = pts[0], pts[len(pts) // 2], pts[-1]
    d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by))
    if abs(d) < 1e-9:
        return None
    a2, b2, c2 = ax * ax + ay * ay, bx * bx + by * by, cx * cx + cy * cy
    o = ((a2 * (by - cy) + b2 * (cy - ay) + c2 * (ay - by)) / d, (a2 * (cx - bx) + b2 * (ax - cx) + c2 * (bx - ax)) / d)
    r = math.dist(o, pts[0])
    if r <= 0 or any(abs(math.dist(o, q) - r) > 0.02 * r for q in pts):
        return None
    sweep = 0.0
    for q0, q1 in zip(pts, pts[1:]):
        t0, t1 = math.atan2(q0[1] - o[1], q0[0] - o[0]), math.atan2(q1[1] - o[1], q1[0] - o[0])
        step = (t1 - t0 + math.pi) % (2 * math.pi) - math.pi
        if abs(step) > math.radians(30):
            return None
        sweep += step
    sweep = abs(math.degrees(sweep))
    return (o, r, sweep) if 20 <= sweep <= 200 else None


def _poly(raw: Raw, pts, closed: bool, layer: str, hint: str) -> None:
    fit = None if closed else _fit_arc(pts)
    if fit:
        o, r, sweep = fit
        raw.arcs.append(Arc(o, pts[0], pts[-1], r, sweep, layer, hint))
        return
    for a, b in zip(pts, pts[1:]):
        raw.segs.append(Seg(a, b, layer, hint))
    if closed and len(pts) > 2:
        raw.segs.append(Seg(pts[-1], pts[0], layer, hint))


def arc_radius(a: Arc) -> float:
    return math.dist(a.c, a.p0)
