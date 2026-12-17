"""Architectural analysis report: everything found in the drawing, each item traced to its source.

Every element carries where it came from (layer, entity handle), how it was found, a status
(detected / calculated / inferred / uncertain / conflicting / not available) and a confidence.
Nothing is invented: what the drawing does not show is listed under `missing`.
"""
from __future__ import annotations

import math
import re
from collections import Counter, defaultdict

import numpy as np

from .cad import Raw, kind_of
from .detect import MEP_LAYER_RE, Plan, Rect, faces_outside

# Layer categories, checked in order. Short discipline prefixes (E-, P-, M-, S-) follow the AIA/NCS habit.
LAYER_CATS = [
    ("column", r"column|colm|(?<![a-z])col(?![a-z])|pillar|^s[-_]|struct|beam"),
    ("ceiling", r"ceil|rcp|false|gypsum|cove"),
    ("electrical", r"elec|power|light|lght|ltg|lamp|switch|socket|^e[-_]"),
    ("plumbing", r"plumb|sanit|drain|water|sewer|pipe|^p[-_]"),
    ("hvac", r"hvac|mech|duct|^m[-_]"),
    ("furniture", r"furn|fixt|equip|interior|^i[-_]"),
    ("dimension", r"dim"),
    ("annotation", r"text|anno|note|tag|title|label|txt"),
    ("hatch", r"hatch|patt"),
    ("grid", r"grid|axis"),
]
LAYER_CATS = [(c, re.compile(p, re.I)) for c, p in LAYER_CATS]

# Symbol (block) types by block name, checked in order.
SYM_TYPES = [
    ("door", None, r"door|dr[-_ ]?\d"),
    ("window", None, r"window|win[-_ ]?\d|glaz"),
    ("north", "North arrow", r"north|n[-_ ]?arrow"),
    ("column", "Column", r"column|pillar|(?<![a-z])col(?![a-z])"),
    ("electrical", "Exhaust fan", r"exhaust|exh"),
    ("electrical", "Ceiling fan", r"fan"),
    ("electrical", "Downlight", r"downlight|recess|(?<![a-z])dl(?![a-z])|can.?light|spot"),
    ("electrical", "Chandelier", r"chandelier|pendant"),
    ("electrical", "Light point", r"light|lamp|bulb|(?<![a-z])lt(?![a-z])|luminaire|tube"),
    ("electrical", "Switch board", r"switch|(?<![a-z])sw|(?<![a-z])sb(?![a-z])"),
    ("electrical", "AC point", r"(?<![a-z])ac(?![a-z])|a/c|aircon|split"),
    ("electrical", "TV point", r"(?<![a-z])tv(?![a-z])(?!.*unit)"),
    ("electrical", "Data / internet point", r"data|(?<![a-z])lan|tele|internet|cat6|wifi"),
    ("electrical", "Distribution board", r"(?<![a-z])db(?![a-z])|panel|mcb|distribution"),
    ("electrical", "Geyser point", r"geyser|water.?heater"),
    ("electrical", "Socket", r"socket|plug|outlet|recept|skt|(?<![0-9])(5|6|15|16|20)a(?![a-z])"),
    ("plumbing", "WC", r"(?<![a-z])wc|toilet|commode|ewc|iwc|water.?closet"),
    ("plumbing", "Urinal", r"urinal"),
    ("plumbing", "Wash basin", r"basin|lavatory|(?<![a-z])wb(?![a-z])|vanity"),
    ("plumbing", "Kitchen sink", r"sink"),
    ("plumbing", "Shower", r"shower"),
    ("plumbing", "Bathtub", r"tub|jacuzzi"),
    ("plumbing", "Floor trap", r"trap|(?<![a-z])ft(?![a-z])|drain|nahani|gully"),
    ("plumbing", "Tap", r"tap|faucet|bib|cock|mixer"),
    ("furniture", "Bed", r"bed"),
    ("furniture", "Sofa", r"sofa|couch|settee"),
    ("furniture", "Dining table", r"dining"),
    ("furniture", "Wardrobe", r"wardrobe|almirah|cupboard|closet"),
    ("furniture", "TV unit", r"tv.?unit|media"),
    ("furniture", "Desk", r"desk|study.?table"),
    ("furniture", "Chair", r"chair"),
    ("furniture", "Table", r"table"),
    ("furniture", "Kitchen unit", r"kitchen|counter|hob|stove|cook|chimney"),
    ("furniture", "Refrigerator", r"fridge|refrig"),
    ("furniture", "Washing machine", r"wash.?mach|(?<![a-z])wm(?![a-z])"),
]
SYM_TYPES = [(c, t, re.compile(p, re.I)) for c, t, p in SYM_TYPES]

CEIL_WORD = re.compile(r"ceil|(?<![a-z])c\.?h\.?(?![a-z])|f\.?c\.?l|false|gypsum|(?<![a-z])pop(?![a-z])|tray|coffer|cove|soffit|bulkhead", re.I)
CEIL_MATERIAL = [("Gypsum", r"gypsum|gyp"), ("POP", r"(?<![a-z])pop(?![a-z])|plaster of paris"), ("Wooden", r"wood|timber|veneer"),
                 ("Metal / grid", r"metal|grid|armstrong|alumin"), ("Tray", r"tray"), ("Coffered", r"coffer"), ("Cove lighting", r"cove")]
FINISH_WORD = [("Vitrified tile", r"vitrified|(?<![a-z])vt(?![a-z])"), ("Ceramic tile", r"ceramic|anti.?skid|tile"), ("Marble", r"marble"),
               ("Granite", r"granite"), ("Wooden flooring", r"wooden floor|laminat|engineered|parquet|hardwood"),
               ("Kota / stone", r"kota|stone|slate"), ("Skirting", r"skirting"), ("Dado", r"dado"), ("Wallpaper", r"wallpaper"),
               ("Cladding", r"cladding|panel"), ("Texture paint", r"texture")]
SCALE_RE = re.compile(r"(?<![\d.])1\s*:\s*(\d{1,4})(?![\d])")
SIZE_RE = re.compile(r"(\d+(?:\.\d+)?)\s*(?:mm|m)?\s*[x×X]\s*(\d+(?:\.\d+)?)")
FTIN_RE = re.compile(r"(\d+)\s*'\s*-?\s*(\d+(?:\.\d+)?)?\s*\"?\s*[x×X]\s*(\d+)\s*'\s*-?\s*(\d+(?:\.\d+)?)?")


def layer_category(layer: str, hint: str = "") -> str:
    k = kind_of(layer, hint)
    if k in ("wall", "door", "window"):
        return k
    for cat, rx in LAYER_CATS:
        if rx.search(layer):
            return cat
    return "opening" if k == "opening" else "other"


def sym_type(name: str, layer: str) -> tuple[str, str | None, bool]:
    """(category, type, matched by name). Unknown blocks on a discipline layer keep that discipline."""
    clean = re.sub(r"^\$?a\$c[0-9a-f]+\$?|^\*", "", name, flags=re.I).replace("_", " ")
    for cat, typ, rx in SYM_TYPES:
        if rx.search(clean):
            return cat, typ, True
    lc = layer_category(layer)
    if lc in ("electrical", "plumbing", "column", "furniture", "ceiling", "hvac"):
        return lc, None, False
    return "other", None, False


def _r(v, n=3):
    return round(float(v), n)


class Analyst:
    def __init__(self, raw: Raw, plan: Plan):
        self.raw, self.plan = raw, plan
        ox, oy = plan.origin
        k = plan.k
        self.tf = lambda q: ((q[0] - ox) * k, (q[1] - oy) * k)
        self.names = {r.id: r.name for r in plan.rooms}
        self.types = {r.id: r.type for r in plan.rooms}

    # ---- helpers -------------------------------------------------------
    def room_at(self, x: float, y: float, reach: int = 4) -> int | None:
        """Room under a point; wall-mounted items (switches, sockets) look up to `reach` cells away."""
        g = self.plan.grid
        best = None
        for rad in range(reach + 1):
            for dj in range(-rad, rad + 1):
                for di in range(-rad, rad + 1):
                    if max(abs(di), abs(dj)) != rad:
                        continue
                    v = g.at(x + di * g.g, y + dj * g.g)
                    if v > 0:
                        d = di * di + dj * dj
                        if best is None or d < best[0]:
                            best = (d, v)
            if best:
                return best[1]
        return None

    def side_rooms(self, r: Rect, extra: float = 0.25) -> tuple[int | None, int | None]:
        n = (-math.sin(r.ang), math.cos(r.ang))
        off = r.th / 2 + extra
        out = []
        for s in (1, -1):
            v = self.plan.grid.at(r.cx + n[0] * off * s, r.cy + n[1] * off * s)
            out.append(v if v > 0 else (None if v == -2 else 0))
        return out[0], out[1]

    def rname(self, rid):
        if rid is None:
            return "Outside"
        if rid == 0:
            return "Unclear"
        return self.names.get(rid, f"Room {rid}")

    def _seg_index(self, kinds: set[str]):
        idx = defaultdict(list)
        memo: dict = {}
        for s in self.raw.segs:
            kd = memo.get((s.layer, s.hint))
            if kd is None:
                kd = memo[(s.layer, s.hint)] = kind_of(s.layer, s.hint)
            if kd in kinds:
                a, b = self.tf(s.a), self.tf(s.b)
                m = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
                idx[(round(m[0]), round(m[1]))].append((m, s))
        return idx

    @staticmethod
    def _nearest(idx, p, reach=1.5):
        best = None
        ci, cj = round(p[0]), round(p[1])
        for di in (-1, 0, 1):
            for dj in (-1, 0, 1):
                for m, s in idx.get((ci + di, cj + dj), ()):
                    d = math.dist(m, p)
                    if d < reach and (best is None or d < best[0]):
                        best = (d, s)
        return best[1] if best else None

    # ---- sections -------------------------------------------------------
    def symbols(self):
        out = defaultdict(list)
        counters = Counter()
        for s in self.raw.syms:
            cat, typ, by_name = sym_type(s.name, s.layer)
            if cat in ("door", "window", "other"):
                continue
            p = self.tf(s.p)
            rid = self.room_at(*p) if cat != "north" else None
            counters[cat] += 1
            prefix = {"electrical": "E", "plumbing": "P", "furniture": "F", "column": "C", "north": "N", "ceiling": "CL", "hvac": "M"}[cat]
            el = {
                "id": f"{prefix}{counters[cat]}", "type": typ or f"Symbol '{s.name}'", "block": s.name,
                "pos": [_r(p[0]), _r(p[1])], "room": rid, "roomName": self.rname(rid) if rid is not None else None,
                "layer": s.layer, "handle": s.h,
                "status": "detected" if by_name else "uncertain",
                "method": f"Block '{s.name}' on layer '{s.layer}'" + ("" if by_name else " (type not recognised from the block name)"),
                "confidence": 0.9 if by_name else 0.55,
            }
            if cat in ("column", "furniture"):
                el["size"] = [_r(s.size[0] * self.plan.k, 2), _r(s.size[1] * self.plan.k, 2)]
            out[cat].append(el)
        return out

    def columns(self, from_syms):
        cols = list(from_syms)
        n = len(cols)
        k = self.plan.k
        seen = set()
        for sh in self.raw.shapes:
            if layer_category(sh.layer) != "column":
                continue
            xs, ys = [p[0] for p in sh.pts], [p[1] for p in sh.pts]
            w, d = (max(xs) - min(xs)) * k, (max(ys) - min(ys)) * k
            if not (0.12 <= w <= 1.5 and 0.12 <= d <= 1.5):
                continue
            c = self.tf(((max(xs) + min(xs)) / 2, (max(ys) + min(ys)) / 2))
            key = (round(c[0], 1), round(c[1], 1))
            if key in seen:
                continue
            seen.add(key)
            n += 1
            rid = self.room_at(*c, reach=3)
            cols.append({
                "id": f"C{n}", "type": "Column", "pos": [_r(c[0]), _r(c[1])], "size": [_r(w, 2), _r(d, 2)],
                "room": rid, "roomName": self.rname(rid) if rid is not None else None,
                "layer": sh.layer, "handle": sh.h, "status": "detected",
                "method": f"Closed outline {w:.2f} × {d:.2f} m on layer '{sh.layer}'", "confidence": 0.85,
            })
        for c0, r, layer, h in self.raw.circles:
            if layer_category(layer) != "column" or not 0.06 <= r * k <= 0.75:
                continue
            c = self.tf(c0)
            key = (round(c[0], 1), round(c[1], 1))
            if key in seen:
                continue
            seen.add(key)
            n += 1
            rid = self.room_at(*c, reach=3)
            cols.append({
                "id": f"C{n}", "type": "Round column", "pos": [_r(c[0]), _r(c[1])], "size": [_r(2 * r * k, 2)] * 2,
                "room": rid, "roomName": self.rname(rid) if rid is not None else None, "layer": layer, "handle": h,
                "status": "detected", "method": f"Circle Ø{2 * r * k:.2f} m on layer '{layer}'", "confidence": 0.8,
            })
        return cols

    def ceiling(self, electrical):
        items, levels = [], []
        n = 0
        for t in self.raw.texts:
            on_layer = layer_category(t.layer) == "ceiling"
            if not (on_layer or CEIL_WORD.search(t.s)):
                continue
            p = self.tf(t.p)
            rid = self.room_at(*p)
            nums = [float(x) for x in re.findall(r"(?<![\d.])[+]?(\d{3,4}(?:\.\d+)?|\d\.\d{1,3})(?![\d])", t.s)]
            level = None
            for v in nums:
                m = v / 1000 if v > 100 else v
                if 2.0 <= m <= 6.0:
                    level = round(m, 3)
                    break
            mats = [name for name, rx in CEIL_MATERIAL if re.search(rx, t.s, re.I)]
            false = bool(re.search(r"false|gypsum|(?<![a-z])pop(?![a-z])|tray|coffer|drop|bulkhead|soffit", t.s, re.I))
            n += 1
            items.append({
                "id": f"CL{n}", "type": "False ceiling" if false else "Ceiling height" if level else "Ceiling note",
                "text": t.s, "level": level, "materials": mats, "pos": [_r(p[0]), _r(p[1])],
                "room": rid, "roomName": self.rname(rid) if rid is not None else None,
                "layer": t.layer, "handle": t.h, "status": "detected",
                "method": f"Text on layer '{t.layer}'", "confidence": 0.85 if (level or mats) else 0.6,
            })
            if level:
                levels.append((rid, level, false))
        k = self.plan.k
        for sh in self.raw.shapes:
            if layer_category(sh.layer) != "ceiling":
                continue
            pts = [self.tf(q) for q in sh.pts]
            area = 0.5 * abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(pts, pts[1:] + pts[:1])))
            if area < 0.5:
                continue
            cx, cy = sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)
            rid = self.room_at(cx, cy)
            n += 1
            items.append({
                "id": f"CL{n}", "type": "Ceiling outline", "text": None, "level": None, "materials": [],
                "area": _r(area, 2), "pos": [_r(cx), _r(cy)], "room": rid, "roomName": self.rname(rid) if rid is not None else None,
                "layer": sh.layer, "handle": sh.h, "status": "calculated",
                "method": f"Closed outline on layer '{sh.layer}', area from its geometry", "confidence": 0.75,
            })
        lights = Counter((e["room"], e["type"]) for e in electrical if e["type"] in ("Downlight", "Light point", "Chandelier", "Ceiling fan"))
        return items, levels, lights

    def rooms(self, by_room, levels, texts_in_room):
        g = self.plan.grid
        out = []
        for r in self.plan.rooms:
            mask = g.C == r.id
            edges = int(np.sum(mask[:, 1:] != mask[:, :-1]) + np.sum(mask[1:, :] != mask[:-1, :]))
            perim = edges * g.g
            labels = texts_in_room.get(r.id, [])
            lvl = [lv for rid, lv, false in levels if rid == r.id and not false]
            fc = [lv for rid, lv, false in levels if rid == r.id and false]
            src = labels[0] if labels else None
            stated = None
            for t in labels + texts_in_room.get(("size", r.id), []):
                sz = parse_size(t["text"], self.plan.unit)
                if sz:
                    stated = {"size": sz, "text": t["text"], "handle": t["handle"], "layer": t["layer"]}
                    break
            rec = {
                "id": r.id, "name": r.name, "type": r.type,
                "nameStatus": "detected" if r.label else "inferred",
                "nameSource": f"Text '{src['text']}' on layer '{src['layer']}'" if src else "No label in the drawing: named and typed from its size",
                "handle": src["handle"] if src else None, "layer": src["layer"] if src else None,
                "typeStatus": "inferred" if r.guess else "detected",
                "area": _r(r.area, 2), "size": [_r(r.size[0], 2), _r(r.size[1], 2)], "perimeter": _r(perim, 1),
                "center": [_r(r.cx), _r(r.cy)], "bbox": [_r(v) for v in r.bb],
                "ceilingHeight": lvl[0] if lvl else None, "falseCeiling": fc[0] if fc else None,
                "doors": by_room["doors"].get(r.id, []), "windows": by_room["windows"].get(r.id, []),
                "electrical": dict(Counter(by_room["electrical"].get(r.id, []))),
                "plumbing": dict(Counter(by_room["plumbing"].get(r.id, []))),
                "furniture": dict(Counter(by_room["furniture"].get(r.id, []))),
                "status": "calculated", "method": "Area counted on a 10 cm grid inside the walls; size is the room's bounding box",
                "confidence": 0.9 if r.label else 0.7,
            }
            if stated:
                w, d = sorted(rec["size"])
                sw, sd = sorted(stated["size"])
                ok = abs(w - sw) <= max(0.15, 0.06 * sw) and abs(d - sd) <= max(0.15, 0.06 * sd)
                rec["statedSize"] = stated
                if not ok:
                    rec["status"] = "conflicting"
            out.append(rec)
        return out

    def run(self) -> dict:
        plan, raw = self.plan, self.raw
        win_idx = self._seg_index({"window", "opening"})
        wall_idx = self._seg_index({"wall"})

        walls = []
        for i, w in enumerate(plan.walls[:3000]):
            a, b = self.side_rooms(w)
            ext = faces_outside(w, plan.grid)
            src = self._nearest(wall_idx, (w.cx, w.cy), reach=max(1.5, w.len))
            walls.append({
                "id": f"WL{i + 1}", "length": _r(w.len, 2), "thickness": _r(w.th, 3), "kind": "External" if ext else "Internal",
                "rooms": sorted({self.rname(x) for x in (a, b) if x}), "cx": _r(w.cx), "cy": _r(w.cy), "ang": _r(w.ang, 4),
                "layer": src.layer if src else None, "handle": src.h if src else None,
                "status": "calculated", "method": "Two parallel lines paired into a wall; length and thickness measured between them",
                "confidence": 0.85 if src else 0.6,
            })

        by_room = {"doors": defaultdict(list), "windows": defaultdict(list), "electrical": defaultdict(list),
                   "plumbing": defaultdict(list), "furniture": defaultdict(list)}
        doors = []
        for i, d in enumerate(plan.doors):
            a, b = self.side_rooms(d.lintel)
            names = [self.rname(x) for x in (a, b)]
            types = [self.types.get(x) for x in (a, b)]
            mid = ((d.hinge[0] + d.open[0]) / 2, (d.hinge[1] + d.open[1]) / 2)
            into = plan.grid.at(*mid)
            kind = ("Main / external door" if None in (a, b) else "Bathroom door" if "bath" in types
                    else "Internal door")
            did = f"D{i + 1}"
            for x in (a, b):
                if x:
                    by_room["doors"][x].append(did)
            doors.append({
                "id": did, "type": kind, "width": _r(d.r, 2), "height": None, "connects": names,
                "swingsInto": self.rname(into) if into > 0 else ("Outside" if into == -2 else "Unclear"),
                "operation": "Hinged (swing drawn)", "pos": [_r(d.lintel.cx), _r(d.lintel.cy)], "ang": _r(d.lintel.ang, 4),
                "layer": d.layer, "handle": d.h, "status": "detected",
                "method": f"Door swing arc on layer '{d.layer}'; width = swing radius", "confidence": 0.9 if kind_of(d.layer, "") == "door" else 0.75,
            })

        windows = []
        for i, w in enumerate(plan.windows):
            a, b = self.side_rooms(w)
            inside = [x for x in (a, b) if x]
            wid = f"W{i + 1}"
            for x in inside:
                by_room["windows"][x].append(wid)
            src = self._nearest(win_idx, (w.cx, w.cy), reach=max(1.0, w.len))
            windows.append({
                "id": wid, "type": "External window" if None in (a, b) else "Internal opening / window",
                "width": _r(w.len, 2), "wallThickness": _r(w.th, 3), "sill": None, "height": None,
                "rooms": [self.rname(x) for x in inside], "pos": [_r(w.cx), _r(w.cy)], "ang": _r(w.ang, 4),
                "layer": src.layer if src else None, "handle": src.h if src else None, "status": "detected",
                "method": "Glazing lines grouped inside a wall; width = their length", "confidence": 0.85 if src else 0.65,
            })

        syms = self.symbols()
        for cat in ("electrical", "plumbing", "furniture"):
            for e in syms.get(cat, []):
                if e["room"]:
                    by_room[cat][e["room"]].append(e["type"])
        columns = self.columns(syms.get("column", []))
        ceiling, levels, lights = self.ceiling(syms.get("electrical", []))

        texts_in_room = defaultdict(list)
        notes, finishes, scale, north_text, unit_note = [], [], None, False, None
        for t in raw.texts:
            p = self.tf(t.p)
            rid = self.room_at(*p, reach=2)
            rec = {"text": t.s, "layer": t.layer, "handle": t.h, "pos": [_r(p[0]), _r(p[1])], "room": rid}
            if rid and not MEP_LAYER_RE.search(t.layer):
                (texts_in_room[rid] if not SIZE_RE.search(t.s) and not FTIN_RE.search(t.s) else texts_in_room[("size", rid)]).append(rec)
            m = SCALE_RE.search(t.s)
            if m and scale is None and re.search(r"scale|1\s*:", t.s, re.I):
                scale = {"value": f"1:{m.group(1)}", "text": t.s, "layer": t.layer, "handle": t.h}
            um = re.search(r"(?:dimensions?|dims?|units?)\b.*\b(?:in|=)\s*(mm|millimet\w*|cm|centimet\w*|m|met(?:er|re)s?|feet|ft|inch\w*)\b", t.s, re.I)
            if um and unit_note is None:
                u = um.group(1).lower()
                unit_note = ("mm" if u.startswith("mm") or u.startswith("milli") else "cm" if u.startswith("c") else
                             "ft" if u.startswith("f") else "in" if u.startswith("inch") else "m", t.s)
            if t.s.strip().upper() in ("N", "NORTH"):
                north_text = True
            for name, rx in FINISH_WORD:
                if re.search(rx, t.s, re.I):
                    finishes.append({**rec, "id": f"FN{len(finishes) + 1}", "type": name, "roomName": self.rname(rid) if rid else None,
                                     "status": "detected", "method": f"Text on layer '{t.layer}'", "confidence": 0.8})
                    break
            if len(t.s) > 12 and not rid and len(notes) < 60:
                notes.append(rec)
        rooms = self.rooms(by_room, levels, texts_in_room)

        # ---- summary ----
        tcount = Counter(r.type for r in plan.rooms)
        g = plan.grid
        built = float(np.sum(g.C != -2)) * g.g * g.g
        north = syms.get("north", [])
        all_levels = [lv for _, lv, false in levels if not false]
        summary = [
            ("Drawing units", f"{plan.unit} ({plan.unit_source})" + (f"; the drawing note says {unit_note[0]}" if unit_note else ""),
             "conflicting" if unit_note and unit_note[0] != plan.unit else
             "detected" if unit_note or "header" in plan.unit_source or "chosen" in plan.unit_source else "inferred"),
            ("Drawing scale", scale["value"] if scale else None, "detected" if scale else "not available"),
            ("North direction", "Shown" if (north or north_text) else None, "detected" if (north or north_text) else "not available"),
            ("Floors in this file", "1 plan view read", "inferred"),
            ("Plan size (outer walls)", f"{plan.size[0]:.2f} × {plan.size[1]:.2f} m", "calculated"),
            ("Built-up area (inside outer wall line)", f"{built:.1f} m²", "calculated"),
            ("Carpet area (sum of rooms)", f"{sum(r.area for r in plan.rooms):.1f} m²", "calculated"),
            ("Rooms", str(len(plan.rooms)), "detected"),
            ("Bedrooms", str(tcount.get("bedroom", 0)), "inferred" if any(r.guess and r.type == "bedroom" for r in plan.rooms) else "detected"),
            ("Bathrooms / toilets", str(tcount.get("bath", 0)), "detected"),
            ("Kitchens", str(tcount.get("kitchen", 0) + sum(1 for r in plan.rooms if r.kitchen)), "detected"),
            ("Living spaces", str(tcount.get("living", 0)), "detected"),
            ("Dining", "Yes" if any(r.dining or r.type == "dining" for r in plan.rooms) else "No", "inferred"),
            ("Balconies", str(tcount.get("balcony", 0)), "detected"),
            ("Ceiling height", f"{all_levels[0]:.2f} m" if all_levels else None, "detected" if all_levels else "not available"),
            ("Walls / doors / windows", f"{len(walls)} / {len(doors)} / {len(windows)}", "detected"),
            ("Columns", str(len(columns)) if columns else None, "detected" if columns else "not available"),
            ("DXF version", raw.version, "detected"),
        ]
        summary = [{"label": a, "value": b, "status": c} for a, b, c in summary]

        missing = []
        def miss(what, why):
            missing.append({"item": what, "detail": why})
        if not syms.get("electrical"):
            miss("Electrical layout", "No electrical symbols or layers in this drawing. Upload the electrical drawing to add switch, light and power points.")
        if not syms.get("plumbing"):
            miss("Plumbing layout", "No plumbing fixtures or layers in this drawing.")
        if not ceiling:
            miss("Ceiling / reflected ceiling plan", "No ceiling information in this drawing. Ceiling design will not be assumed as extracted data.")
        if not all_levels:
            miss("Ceiling heights", "No ceiling height is written on the drawing.")
        if not columns:
            miss("Columns", "No columns on a column or structure layer. Structural members are not guessed from wall shapes.")
        if not scale:
            miss("Drawing scale", "No 'Scale 1:n' note found. Model-space DXF is measured in drawing units, so dimensions do not depend on it.")
        if not (north or north_text):
            miss("North direction", "No north arrow found, so window orientation (sunlight) cannot be worked out.")
        miss("Window sill and door heights", "Plans show widths only; heights need elevations, sections or a schedule.")
        if not finishes:
            miss("Floor and wall finishes", "No flooring or finish notes found.")
        unnamed = [r.name for r in plan.rooms if not r.label]
        if unnamed:
            miss("Room names", f"No label for {', '.join(unnamed)}: names and types were inferred from size. Please check them.")
        miss("Load-bearing walls", "Not inferred from drawing appearance. Needs structural drawings.")

        conflicts = []
        for r in rooms:
            if r["status"] == "conflicting":
                s = r["statedSize"]
                conflicts.append({"item": r["name"], "detail": f"The drawing says {s['text']!r} but the walls measure {r['size'][0]:.2f} × {r['size'][1]:.2f} m.",
                                  "handle": s["handle"], "layer": s["layer"], "room": r["id"]})
        for r in plan.rooms:
            if r.label and r.type == "bedroom" and r.area < 6.5:
                conflicts.append({"item": r.name, "detail": f"Labelled as a bedroom but only {r.area:.1f} m², which is small for one.", "room": r.id})
            if r.label and r.type == "bath" and r.area > 14:
                conflicts.append({"item": r.name, "detail": f"Labelled as a bathroom but {r.area:.1f} m², larger than usual. The room may not be closed off.", "room": r.id})

        # ---- inventory and original drawing ----
        layers = []
        for name, per in raw.counts.items():
            layers.append({"name": name, "category": layer_category(name), "entities": per, "total": sum(per.values())})
        layers.sort(key=lambda l: -l["total"])
        blocks = Counter(s.name for s in raw.syms)
        block_list = [{"name": n, "count": c, "category": sym_type(n, "")[0], "type": sym_type(n, "")[1]} for n, c in blocks.most_common(200)]
        etypes = Counter()
        for per in raw.counts.values():
            etypes.update(per)

        elements = (len(walls) + len(doors) + len(windows) + len(columns) + sum(len(syms.get(c, [])) for c in ("electrical", "plumbing", "furniture"))
                    + len(ceiling) + len(rooms))
        confs = [e["confidence"] for grp in (walls, doors, windows, columns, ceiling, rooms) for e in grp]
        for c in ("electrical", "plumbing", "furniture"):
            confs += [e["confidence"] for e in syms.get(c, [])]
        return {
            "summary": summary, "rooms": rooms, "walls": walls, "doors": doors, "windows": windows, "columns": columns,
            "electrical": syms.get("electrical", []), "plumbing": syms.get("plumbing", []), "ceiling": ceiling,
            "furniture": syms.get("furniture", []), "finishes": finishes, "notes": notes,
            "missing": missing, "conflicts": conflicts,
            "inventory": {"entities": sum(etypes.values()), "byType": dict(etypes.most_common()), "layers": layers, "blocks": block_list,
                          "texts": len(raw.texts), "space": raw.space, "truncated": raw.truncated},
            "quality": {"elements": elements, "confidence": round(sum(confs) / len(confs), 2) if confs else None},
            "drawing": self.drawing(),
        }

    def drawing(self, budget: int = 30_000) -> dict:
        """The uploaded drawing's own lines, in plan metres, grouped by layer: shown under the highlights."""
        per = defaultdict(list)
        for s in self.raw.segs:
            per[s.layer].append((s.a, s.b))
        for a in self.raw.arcs:
            r = math.dist(a.c, a.p0)
            t0 = math.atan2(a.p0[1] - a.c[1], a.p0[0] - a.c[0])
            t1 = math.atan2(a.p1[1] - a.c[1], a.p1[0] - a.c[0])
            sweep = (t1 - t0) % (2 * math.pi) or 2 * math.pi
            if abs(math.degrees(sweep) - a.sweep) > 5:  # arc stored clockwise (mirrored block)
                sweep -= 2 * math.pi
            pts = [(a.c[0] + r * math.cos(t0 + sweep * i / 8), a.c[1] + r * math.sin(t0 + sweep * i / 8)) for i in range(9)]
            per[a.layer] += list(zip(pts, pts[1:]))
        for c, r, layer, _ in self.raw.circles:
            n = 12 if r * self.plan.k < 0.5 else 24
            pts = [(c[0] + r * math.cos(2 * math.pi * i / n), c[1] + r * math.sin(2 * math.pi * i / n)) for i in range(n + 1)]
            per[layer] += list(zip(pts, pts[1:]))
        total = sum(len(v) for v in per.values()) or 1
        step = max(1, math.ceil(total / budget))
        layers = []
        for name, segs in per.items():
            flat = []
            for a, b in segs[::step]:
                pa, pb = self.tf(a), self.tf(b)
                flat += [round(pa[0], 2), round(pa[1], 2), round(pb[0], 2), round(pb[1], 2)]
            layers.append({"name": name, "category": layer_category(name), "segs": flat})
        layers.sort(key=lambda l: l["category"] == "wall")  # walls drawn last, on top
        texts = []
        for t in self.raw.texts[:3000]:
            p = self.tf(t.p)
            texts.append([round(p[0], 3), round(p[1], 3), t.s[:60], t.layer])
        return {"layers": layers, "texts": texts, "sampled": step > 1}


def parse_size(s: str, unit: str) -> list[float] | None:
    """Room size written on a plan, in metres: '3000 x 3600', '3.0 x 3.6', 12'0" x 10'6"."""
    m = FTIN_RE.search(s)
    if m:
        a = int(m.group(1)) * 0.3048 + float(m.group(2) or 0) * 0.0254
        b = int(m.group(3)) * 0.3048 + float(m.group(4) or 0) * 0.0254
        return [round(a, 2), round(b, 2)]
    m = SIZE_RE.search(s)
    if not m:
        return None
    a, b = float(m.group(1)), float(m.group(2))
    k = 0.001 if max(a, b) > 100 else 1.0 if max(a, b) < 30 else None
    if k is None:
        return None
    a, b = a * k, b * k
    return [round(a, 2), round(b, 2)] if 1.0 <= a <= 30 and 1.0 <= b <= 30 else None


def analyse(raw: Raw, plan: Plan) -> dict:
    return Analyst(raw, plan).run()
