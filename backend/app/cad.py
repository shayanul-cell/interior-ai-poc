"""Read a DXF (or DWG via ODA File Converter) into flat 2D primitives in drawing units."""
from __future__ import annotations

import math
import re
import shutil
from dataclasses import dataclass, field
from pathlib import Path

import ezdxf
from ezdxf import recover

DOOR_RE = re.compile(r"door|tuer|tür|porte|puerta|porta|deur|dörr|dør|drzwi|двер|门|門|ドア|(?:^|[-_ .])drs?(?:$|[-_ .])", re.I)
WIN_RE = re.compile(r"wind|^win|glaz|fenst|fenetre|fenêtre|ventana|janela|finestra|venster|fönster|vindu|okn|окн|窗|窓|(?:^|[-_ .])(?:wdw|wnd|wn)(?:$|[-_ .])", re.I)
WALL_RE = re.compile(r"wall|wand|^mur|muro|pared|parede|parete|muur|mauer|vägg|vegg|ściana|scian|стен|墙|牆|壁", re.I)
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
    truncated: bool = False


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
    except Exception as exc:
        try:  # binary DXF and some odd exports read better with the plain reader
            return ezdxf.readfile(str(path))
        except Exception:
            raise CadError("This file could not be read as a DXF drawing. Re-save it from your CAD program as DXF and try again.") from exc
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


MAX_SEGS = 400_000  # keeps huge drawings within the server's time and memory budget


def _hidden_layers(doc) -> set[str]:
    out = set()
    for lay in doc.layers:
        try:
            if lay.is_off() or lay.is_frozen():
                out.add(lay.dxf.name)
        except Exception:
            pass
    return out


def _flat(e, rel: float = 0.01) -> list[tuple[float, float]]:
    """Points along a curve entity (ellipse, spline), spaced to about rel of its size."""
    try:
        if e.dxftype() == "ELLIPSE":
            size = float(e.dxf.major_axis.magnitude) or 1.0
        else:
            pts = list(e.control_points) or list(e.fit_points)
            xs, ys = [p[0] for p in pts], [p[1] for p in pts]
            size = max(max(xs) - min(xs), max(ys) - min(ys)) or 1.0
        return [_xy(v) for v in e.flattening(size * rel)]
    except Exception:
        return []


def extract(doc) -> Raw:
    raw = Raw(insunits=INSUNITS.get(int(doc.header.get("$INSUNITS", 0) or 0)))
    hidden = _hidden_layers(doc)

    def walk(entities, layer_override: str | None, hint: str, depth: int) -> None:
        for e in entities:
            if len(raw.segs) > MAX_SEGS:
                raw.truncated = True
                return
            t = e.dxftype()
            layer = e.dxf.get("layer", "0")
            if layer == "0" and layer_override:
                layer = layer_override
            if layer in hidden:
                continue
            try:
                if t == "LINE":
                    raw.segs.append(Seg(_xy(e.dxf.start), _xy(e.dxf.end), layer, hint))
                elif t in ("LWPOLYLINE", "POLYLINE") and _has_bulge(e):
                    walk(e.virtual_entities(), layer, hint, depth)  # arcs inside polylines (door swings)
                elif t == "LWPOLYLINE":
                    pts = [_xy(p) for p in e.vertices_in_wcs()]
                    _poly(raw, pts, e.closed, layer, hint)
                elif t == "POLYLINE":
                    if e.is_2d_polyline:
                        ocs = e.ocs()
                        pts = [_xy(ocs.to_wcs(v.dxf.location)) for v in e.vertices]
                        _poly(raw, pts, e.is_closed, layer, hint)
                    elif e.is_3d_polyline:
                        _poly(raw, [_xy(v.dxf.location) for v in e.vertices], e.is_closed, layer, hint)
                elif t == "ARC":
                    c = _xy(e.ocs().to_wcs(e.dxf.center))
                    sweep = (e.dxf.end_angle - e.dxf.start_angle) % 360 or 360
                    raw.arcs.append(Arc(c, _xy(e.start_point), _xy(e.end_point), float(e.dxf.radius), sweep, layer, hint))
                elif t in ("ELLIPSE", "SPLINE"):
                    pts = _flat(e)
                    if len(pts) > 1:
                        closed = math.dist(pts[0], pts[-1]) < 1e-6
                        _poly(raw, pts[:-1] if closed else pts, closed, layer, hint)
                elif t in ("SOLID", "TRACE", "3DFACE"):
                    pts = []
                    for v in e.wcs_vertices() if hasattr(e, "wcs_vertices") else e.vertices():
                        q = _xy(v)
                        if not pts or math.dist(q, pts[-1]) > 1e-9:
                            pts.append(q)
                    if len(pts) > 2:
                        _poly(raw, pts, True, layer, hint)
                elif t == "MLINE":
                    walk(e.virtual_entities(), layer, hint or "wall", depth)
                elif t == "HATCH":
                    if kind_of(layer, hint) == "wall" or (e.dxf.get("solid_fill", 0) and not SKIP_RE.search(layer)):
                        from ezdxf import path as ezpath
                        for pth in ezpath.from_hatch(e):
                            pts = [_xy(v) for v in pth.flattening(0.5)]
                            if len(pts) > 2:
                                _poly(raw, pts, True, layer, hint)
                elif t in ("TEXT", "MTEXT"):
                    s = _plain(e)
                    if s:
                        raw.texts.append(Text(_text_pos(e), s, layer))
                elif t == "INSERT" and depth < 8:
                    name = e.dxf.name
                    h = hint or ("door" if DOOR_RE.search(name) else "window" if WIN_RE.search(name) else "")
                    for att in getattr(e, "attribs", []):  # room tags are often block attributes
                        s = _plain(att)
                        if s and not att.dxf.get("invisible", 0):
                            raw.texts.append(Text(_text_pos(att), s, att.dxf.get("layer", layer)))
                    inserts = e.multi_insert() if t == "INSERT" and getattr(e, "mcount", 1) > 1 else [e]
                    for ins in inserts:
                        try:
                            walk(ins.virtual_entities(), layer, h, depth + 1)
                        except Exception:
                            continue  # broken block: skip it
            except Exception:
                continue

    def plan_views(entities):
        top = list(entities)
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
        return top

    walk(plan_views(doc.modelspace()), None, "", 0)
    if not raw.segs:  # some drawings live only on a sheet layout (paper space)
        for lay in doc.layouts:
            if lay.name.lower() != "model":
                walk(plan_views(e for e in lay if e.dxftype() != "VIEWPORT"), None, "", 0)
    if not raw.segs:
        raise CadError("No lines were found in this drawing. It may be empty, or hold only an image or 3D solids.")
    return raw


def _text_pos(e) -> tuple[float, float]:
    """Insert point in world coordinates (TEXT/ATTRIB store it in their own coordinate system, e.g. when mirrored)."""
    if e.dxftype() == "MTEXT":
        return _xy(e.dxf.insert)
    try:
        return _xy(e.ocs().to_wcs(e.dxf.insert))
    except Exception:
        return _xy(e.dxf.insert)


def _has_bulge(e) -> bool:
    try:
        if e.dxftype() == "LWPOLYLINE":
            return any(abs(b) > 1e-9 for *_, b in e.get_points("xyb"))
        return e.is_2d_polyline and any(abs(v.dxf.get("bulge", 0)) > 1e-9 for v in e.vertices)
    except Exception:
        return False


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
