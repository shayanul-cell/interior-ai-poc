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

    walk(doc.modelspace(), None, "", 0)
    if not raw.segs:
        raise CadError("No lines were found in this drawing.")
    return raw


def _poly(raw: Raw, pts, closed: bool, layer: str, hint: str) -> None:
    for a, b in zip(pts, pts[1:]):
        raw.segs.append(Seg(a, b, layer, hint))
    if closed and len(pts) > 2:
        raw.segs.append(Seg(pts[-1], pts[0], layer, hint))


def arc_radius(a: Arc) -> float:
    return math.dist(a.c, a.p0)
