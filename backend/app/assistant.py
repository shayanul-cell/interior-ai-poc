"""Design assistant: answers questions from the extracted plan and edits the design through checked tools.

Two layers:
- `Tools`: the design actions (add, move, resize, rotate, recolour, remove, floor, paint, fabric, style).
  Every action checks room bounds and overlaps against the verified geometry before it changes anything.
  These are the functions an AI model will call once a provider is chosen.
- `interpret`: for now a rule-based reader that turns plain-English requests into tool calls and answers
  questions from the analysis. It never invents measurements: answers quote the extracted data.
"""
from __future__ import annotations

import copy
import math
import re
from typing import Any

# --- vocabulary ----------------------------------------------------------------------------------

ITEM_WORDS = [  # (type, catalog label to prefer, regex)
    ("tv", "TV unit", r"tv(?: unit| console| cabinet)?|television|media unit"),
    ("sofa", None, r"sofa|couch|settee"),
    ("armchair", None, r"arm ?chair|accent chair"),
    ("coffee", None, r"coffee table|centre table|center table"),
    ("rug", None, r"rug|carpet"),
    ("shelf", None, r"book ?shel(?:f|ves)|shel(?:f|ves)|bookcase"),
    ("lounge", None, r"lounge chairs?"),
    ("plant", None, r"plants?"),
    ("dining", None, r"dining(?: table)?|dinner table"),
    ("bed", "King bed", r"king(?: size)? bed"),
    ("bed", "Single bed", r"single bed|kids? bed"),
    ("bed", "Double bed", r"(?:double |queen )?bed"),
    ("nightstand", None, r"night ?stands?|bedside(?: tables?)?|side tables?"),
    ("wardrobe", None, r"wardrobes?|almirah|cupboard|closet"),
    ("desk", None, r"desk|study table|work ?table"),
    ("counter", None, r"(?:kitchen )?counter|kitchen unit|cabinets?"),
    ("fridge", None, r"fridge|refrigerator"),
    ("washer", None, r"washing machine|washer"),
    ("vanity", None, r"vanity|wash ?basin|basin"),
    ("wc", None, r"\bwc\b|toilet seat|commode"),
    ("shower", None, r"shower"),
    ("pooja", None, r"pooja(?: unit)?|mandir|prayer unit"),
]
ITEM_WORDS = [(t, lab, re.compile(r"\b(?:" + p + r")\b", re.I)) for t, lab, p in ITEM_WORDS]

COLOURS = {
    "white": "#f1f0ec", "off white": "#ece6da", "cream": "#efe4cc", "beige": "#d9c8a9", "greige": "#d8d0c4", "grey": "#9a9da3",
    "gray": "#9a9da3", "light grey": "#c9cacd", "charcoal": "#43464c", "black": "#2b2c2f", "brown": "#7a5034", "tan": "#b98f62",
    "walnut": "#7a5034", "oak": "#c49a6c", "teak": "#9a6a3c", "sage": "#b7c4ad", "green": "#5f7f5a", "olive": "#7d7a45",
    "emerald": "#2f6b50", "forest": "#3f5a48", "blue": "#4f6f9a", "navy": "#33435e", "sky": "#bfd3e2", "teal": "#3c7a7a",
    "red": "#a8443a", "maroon": "#6e2b2b", "terracotta": "#c98b6b", "rust": "#a5552f", "orange": "#d9813d", "ochre": "#ddb56f",
    "mustard": "#c99a2e", "yellow": "#e6c35c", "pink": "#ddb0b0", "blush": "#ecd2cb", "lavender": "#b9aecb", "purple": "#6f5a85",
    "marble": "#efece6", "gold": "#c7a250",
}
STYLES = sorted(["Modern", "Contemporary", "Minimalist", "Luxury", "Scandinavian", "Japandi", "Industrial", "Contemporary Indian",
                 "Traditional Indian", "Mediterranean", "Bohemian"], key=len, reverse=True)  # longest first: "Contemporary Indian" before "Contemporary"
ACTION_VERBS = r"add|put|place|insert|include|move|shift|push|slide|bring|remove|delete|take out|get rid of|drop|change|make|paint|set|rotate|turn|use|resize|swap|replace|introduce|give|apply|colou?r|enlarge|shrink|widen|reduce|increase"
QUESTION_START = re.compile(r"^(?:what|whats|what's|how|which|is|are|does|do|did|can|explain|describe|tell|show|list|where|why|summari[sz]e|give me|suggest|recommend|help)\b", re.I)

# Colour palettes by room type, each with its reason (used for suggestions).
PALETTES = {
    "bedroom": [("Sage", "calm, low-contrast green that suits rest and works in daylight or warm lamps"),
                ("Blush", "soft warm tone that keeps a bedroom cosy without darkening it"),
                ("Greige", "neutral that lets bedding and wood furniture carry the colour")],
    "living": [("Warm white", "keeps a large shared space bright and makes the most of window light"),
               ("Greige", "warm neutral that hides marks better than pure white"),
               ("Terracotta", "an accent wall behind the sofa or TV adds warmth")],
    "kitchen": [("Warm white", "reflects light onto worktops"), ("Sage", "fresh with wood and white cabinets"),
                ("Sky", "light and clean, good with steel appliances")],
    "bath": [("Sky", "fresh and light in small rooms"), ("Warm white", "brightest option for windowless toilets"),
             ("Sage", "soft and spa-like")],
    "study": [("Sage", "restful for long screen hours"), ("Navy", "an accent wall for focus, if the room gets good light"),
              ("Greige", "quiet backdrop for shelves")],
}


def _num(s: str) -> float | None:
    try:
        return float(s)
    except (TypeError, ValueError):
        return None


def _length(text: str) -> float | None:
    """A length in metres from '50 cm', '0.5 m', '500 mm', '2 ft', '1.8'."""
    m = re.search(r"(\d+(?:\.\d+)?)\s*(mm|cm|m|metres?|meters?|ft|feet|foot|in|inch(?:es)?)?\b", text, re.I)
    if not m:
        return None
    v, u = float(m.group(1)), (m.group(2) or "").lower()
    if u == "mm":
        return v / 1000
    if u == "cm":
        return v / 100
    if u in ("ft", "feet", "foot"):
        return v * 0.3048
    if u.startswith("in"):
        return v * 0.0254
    if u:
        return v
    return v / 100 if v > 20 else v  # bare numbers: "50" means cm, "1.8" means m


# --- geometry ------------------------------------------------------------------------------------

EXTRA = {"dining": (0.7, 0.7, 0.0), "desk": (0.0, 0.6, 0.3)}
UNDER = {"rug"}


def footprint(it):
    ew, ed, s = EXTRA.get(it["type"], (0, 0, 0))
    r = it["rot"]
    return (it["cx"] - math.sin(r) * s, it["cy"] + math.cos(r) * s, (it["w"] + ew) / 2, (it["d"] + ed) / 2, r)


def _corners(o):
    cx, cy, hw, hd, a = o
    c, s = math.cos(a), math.sin(a)
    return [(cx + u * c - v * s, cy + u * s + v * c) for u, v in ((-hw, -hd), (hw, -hd), (hw, hd), (-hw, hd))]


def overlaps(a, b, margin=0.02):
    pa, pb = _corners(a), _corners(b)
    for o in (a, b):
        for ax in ((math.cos(o[4]), math.sin(o[4])), (-math.sin(o[4]), math.cos(o[4]))):
            ra = [p[0] * ax[0] + p[1] * ax[1] for p in pa]
            rb = [p[0] * ax[0] + p[1] * ax[1] for p in pb]
            if max(ra) - margin <= min(rb) or max(rb) - margin <= min(ra):
                return False
    return True


def inside_room(it, room, tol=0.1):
    """All four corners on the room's floor (floor rects run 8 cm under the walls)."""
    rects = room.get("floor") or [room["bbox"]]
    for x, y in _corners(footprint(it)):
        if not any(r[0] - tol <= x <= r[2] + tol and r[1] - tol <= y <= r[3] + tol for r in rects):
            return False
    return True


# --- tools -----------------------------------------------------------------------------------------

class Tools:
    """Design actions on a copy of the design. Each returns (ok, message)."""

    def __init__(self, ctx: dict):
        self.rooms = {r["id"]: r for r in ctx["rooms"]}
        self.design = copy.deepcopy(ctx["design"])
        self.catalog = ctx.get("catalog", [])
        self.floors = ctx.get("floors", [])
        self.paints = ctx.get("paints", [])
        self.windows = (ctx.get("analysis") or {}).get("windows", [])
        self.style = ctx.get("style")
        self.changed = False
        self.highlight: dict | None = None

    # helpers
    def name(self, rid):
        f = self.design.get("rooms", {}).get(str(rid)) or self.design.get("rooms", {}).get(rid) or {}
        return f.get("name") or self.rooms[rid]["name"]

    def items_in(self, rid, typ=None):
        return [i for i in self.design["items"] if i["room"] == rid and (typ is None or i["type"] == typ)]

    def clashes(self, it):
        if it["type"] in UNDER:
            return []
        fa = footprint(it)
        return [o for o in self.design["items"] if o["id"] != it["id"] and o["type"] not in UNDER and overlaps(fa, footprint(o))]

    def _finish(self, rid):
        rooms = self.design.setdefault("rooms", {})
        key = str(rid)
        if key not in rooms and rid in rooms:
            key = rid
        return rooms.setdefault(key, {})

    def _label(self, it):
        return next((c["label"] for c in self.catalog if c["type"] == it["type"] and abs(c["w"] - it["w"]) < 0.01), None) or \
            next((c["label"] for c in self.catalog if c["type"] == it["type"]), it["type"])

    def _the(self, it):
        return f"{_low(self._label(it))} in {self.name(it['room'])}"

    def free_spot(self, it, rid):
        """Somewhere in the room where the piece fits without overlapping: backs against walls first, then anywhere."""
        room = self.rooms[rid]
        x0, y0, x1, y1 = room["bbox"]
        cands = []
        for rot in (0.0, math.pi, -math.pi / 2, math.pi / 2):
            f = (-math.sin(rot), math.cos(rot))
            d = it["d"] / 2 + 0.02
            if rot == 0.0:
                line = [(x, y0 + 0.08 + d) for x in _steps(x0, x1)]
            elif rot == math.pi:
                line = [(x, y1 - 0.08 - d) for x in _steps(x0, x1)]
            elif rot == -math.pi / 2:
                line = [(x1 - 0.08 - d, y) for y in _steps(y0, y1)]
            else:
                line = [(x0 + 0.08 + d, y) for y in _steps(y0, y1)]
            cands += [(p, rot) for p in line]
        cx, cy = room["center"]
        cands.sort(key=lambda c: math.dist(c[0], (cx, cy)) * 0.2)
        cands += [((x, y), 0.0) for x in _steps(x0, x1, 0.2) for y in _steps(y0, y1, 0.2)]
        for (x, y), rot in cands:
            t = {**it, "cx": round(x, 3), "cy": round(y, 3), "rot": rot}
            if inside_room(t, room, tol=0.0) and not self.clashes(t):
                return t
        return None

    # actions
    def add_item(self, typ: str, rid: int, label: str | None = None, w: float | None = None, d: float | None = None):
        opts = [c for c in self.catalog if c["type"] == typ]
        if not opts:
            return False, f"There is no {typ} in the furniture catalogue yet."
        c = next((o for o in opts if label and o["label"].lower() == label.lower()), opts[0])
        new_id = max([0] + [i["id"] for i in self.design["items"]]) + 1
        it = {"id": new_id, "type": typ, "room": rid, "cx": 0.0, "cy": 0.0, "rot": 0.0, "w": w or c["w"], "d": d or c["d"], "user": True}
        placed = self.free_spot(it, rid)
        if not placed:
            have = ", ".join(sorted({self._label(i).lower() for i in self.items_in(rid) if i["type"] not in UNDER}))
            return False, f"A {_low(c['label'])} ({it['w']:.2f} × {it['d']:.2f} m) does not fit anywhere free in {self.name(rid)} " \
                          f"({self.rooms[rid]['size'][0]:.2f} × {self.rooms[rid]['size'][1]:.2f} m" + (f", which already has: {have}" if have else "") + \
                          "). Remove or move something first."
        self.design["items"].append(placed)
        self.changed = True
        self.highlight = {"item": new_id, "room": rid}
        return True, f"Added a {_low(c['label'])} ({placed['w']:.2f} × {placed['d']:.2f} m) to {self.name(rid)}."

    def remove_item(self, it):
        self.design["items"] = [i for i in self.design["items"] if i["id"] != it["id"]]
        self.changed = True
        self.highlight = {"room": it["room"]}
        return True, f"Removed the {_low(self._label(it))} from {self.name(it['room'])}."

    def _apply(self, it, patch, verb):
        t = {**it, **patch, "user": True}
        room = self.rooms[t["room"]]
        if not inside_room(t, room):
            return False, f"Can't {verb}: the {self._the(it)} would go through the wall " \
                          f"(room is {room['size'][0]:.2f} × {room['size'][1]:.2f} m). Try a smaller distance or another direction."
        hit = self.clashes(t)
        for i, o in enumerate(self.design["items"]):
            if o["id"] == it["id"]:
                self.design["items"][i] = t
        self.changed = True
        self.highlight = {"item": t["id"], "room": t["room"]}
        warn = f" Note: it now overlaps the {', '.join(sorted({_low(self._label(o)) for o in hit}))}." if hit else ""
        return True, warn

    def resize_item(self, it, w=None, d=None, scale=None):
        nw, nd = it["w"], it["d"]
        if scale:
            nw, nd = nw * scale, nd * scale
        if w:
            nw = w
        if d:
            nd = d
        if not (0.2 <= nw <= 6 and 0.2 <= nd <= 6):
            return False, "Sizes must be between 20 cm and 6 m."
        ok, msg = self._apply(it, {"w": round(nw, 3), "d": round(nd, 3)}, "resize it")
        return ok, (f"Resized the {self._the(it)} to {nw:.2f} × {nd:.2f} m." + msg) if ok else msg

    def rotate_item(self, it, deg):
        ok, msg = self._apply(it, {"rot": (it["rot"] + math.radians(deg)) % (2 * math.pi)}, "rotate it")
        return ok, (f"Turned the {self._the(it)} {abs(deg):.0f}°." + msg) if ok else msg

    def move_item(self, it, dx=0.0, dy=0.0, to_room=None, near_window=False):
        if to_room is not None and to_room != it["room"]:
            moved = self.free_spot({**it, "room": to_room}, to_room)
            if not moved:
                return False, f"The {_low(self._label(it))} does not fit anywhere free in {self.name(to_room)}."
            for i, o in enumerate(self.design["items"]):
                if o["id"] == it["id"]:
                    self.design["items"][i] = {**moved, "user": True}
            self.changed = True
            self.highlight = {"item": it["id"], "room": to_room}
            return True, f"Moved the {_low(self._label(it))} to {self.name(to_room)}."
        if near_window:
            wins = [w for w in self.windows if self.name(it["room"]) in w.get("rooms", []) or self.rooms[it["room"]]["name"] in w.get("rooms", [])]
            if not wins:
                return False, f"No window was detected in {self.name(it['room'])}."
            w = min(wins, key=lambda w: math.dist(w["pos"], (it["cx"], it["cy"])))
            n = (-math.sin(w["ang"]), math.cos(w["ang"]))
            c = self.rooms[it["room"]]["center"]
            if (c[0] - w["pos"][0]) * n[0] + (c[1] - w["pos"][1]) * n[1] < 0:
                n = (-n[0], -n[1])
            off = w["wallThickness"] / 2 + it["d"] / 2 + 0.35
            rot = math.atan2(-n[0], n[1]) + math.pi  # back to the room, facing the window
            patch = {"cx": round(w["pos"][0] + n[0] * off, 3), "cy": round(w["pos"][1] + n[1] * off, 3), "rot": rot % (2 * math.pi)}
            ok, msg = self._apply(it, patch, "move it there")
            return ok, (f"Moved the {self._the(it)} next to window {w['id']}." + msg) if ok else msg
        ok, msg = self._apply(it, {"cx": round(it["cx"] + dx, 3), "cy": round(it["cy"] + dy, 3)}, "move it that far")
        return ok, (f"Moved the {self._the(it)} {math.hypot(dx, dy) * 100:.0f} cm." + msg) if ok else msg

    def set_item_color(self, it, color, name):
        self._apply(it, {"color": color}, "")
        return True, f"The {self._the(it)} is now {name}."

    def set_floor(self, rid, floor):
        self._finish(rid)["floor"] = floor
        self.changed, self.highlight = True, {"room": rid}
        return True, f"{self.name(rid)} floor is now {floor['name'].lower()}."

    def set_wall(self, rid, color, name):
        self._finish(rid)["wall"] = color
        self.changed, self.highlight = True, {"room": rid}
        return True, f"{self.name(rid)} walls are now painted {name.lower()}."

    def set_fabric(self, rid, color, name):
        self._finish(rid)["fabric"] = color
        self.changed, self.highlight = True, {"room": rid}
        return True, f"Upholstery in {self.name(rid)} is now {name.lower()}."

    def set_style(self, style):
        self.style = style
        self.design["style"] = style
        self.changed = True
        return True, f"Switched the whole home to the {style} style."


def _low(label: str) -> str:
    """'Sofa (3 seat)' -> 'sofa (3 seat)', but 'TV unit' and 'WC' keep their capitals."""
    return label if len(label) > 1 and label[1].isupper() else label[:1].lower() + label[1:]


def _steps(a, b, step=0.1):
    n = max(1, int((b - a) / step))
    return [a + (b - a) * i / n for i in range(n + 1)]


# --- rule-based reader ------------------------------------------------------------------------------

class Reader:
    def __init__(self, ctx: dict):
        self.ctx = ctx
        self.t = Tools(ctx)
        self.a = ctx.get("analysis") or {}
        self.room_ctx: int | None = ctx.get("roomId")
        self.item_ctx: int | None = ctx.get("selected")
        self.done: list[str] = []
        self.failed: list[str] = []
        self.answers: list[str] = []

    # resolution
    def find_room(self, text: str) -> int | None:
        low = text.lower()
        best = None
        for rid, r in self.t.rooms.items():
            for nm in {self.t.name(rid), r["name"]}:
                n = nm.lower()
                if n and re.search(r"\b" + re.escape(n) + r"\b", low):
                    if best is None or len(n) > best[0]:
                        best = (len(n), rid)
        if best:
            return best[1]
        words = {"bedroom": r"\bbed ?rooms?\b|\bmaster\b", "living": r"\bliving|lounge|hall\b|drawing room", "kitchen": r"\bkitchen",
                 "bath": r"\btoilets?\b|bath ?rooms?|washroom|\bwc\b(?=.*room)", "study": r"\bstudy|office", "dining": r"\bdining",
                 "balcony": r"balcony|terrace", "utility": r"utility|laundry|store"}
        for typ, rx in words.items():
            if re.search(rx, low):
                cands = [rid for rid, r in self.t.rooms.items() if r["type"] == typ or (typ == "dining" and r["type"] == "living")]
                if "master" in low:
                    cands = [rid for rid in cands if "master" in self.t.name(rid).lower()] or cands
                if cands:
                    return max(cands, key=lambda rid: self.t.rooms[rid]["area"])
        return None

    def find_item(self, text: str, rid: int | None, explicit: bool = True):
        for typ, label, rx in ITEM_WORDS:
            if rx.search(text):
                pool = self.t.items_in(rid, typ) if rid is not None else []
                if not pool and not (explicit and rid is not None):  # room only from context: look everywhere
                    pool = sorted((i for i in self.t.design["items"] if i["type"] == typ), key=lambda i: -self.t.rooms[i["room"]]["area"])
                sel = next((i for i in pool if i["id"] == self.item_ctx), None)
                return typ, label, sel or (pool[0] if pool else None)
        if self.item_ctx is not None and re.search(r"\b(it|this|that|selected|the piece)\b", text, re.I):
            it = next((i for i in self.t.design["items"] if i["id"] == self.item_ctx), None)
            if it:
                return it["type"], None, it
        return None, None, None

    def colour(self, text: str):
        low = text.lower()
        for p in sorted(self.t.paints, key=lambda p: -len(p["name"])):
            if p["name"].lower() in low:
                return p["color"], p["name"]
        for name in sorted(COLOURS, key=len, reverse=True):
            if re.search(r"\b" + name + r"\b", low):
                return COLOURS[name], name
        m = re.search(r"#[0-9a-f]{6}\b", low)
        return (m.group(0), m.group(0)) if m else (None, None)

    def floor(self, text: str):
        low = text.lower()
        for f in sorted(self.t.floors, key=lambda f: -len(f["name"])):
            if f["name"].lower() in low:
                return f
        for kind, rx in (("marble", r"marble"), ("wood", r"wood|wooden|timber|oak|walnut|laminate"), ("tile", r"tile|tiles|vitrified|ceramic")):
            if re.search(rx, low):
                return next((f for f in self.t.floors if f["kind"] == kind), None)
        return None

    # clauses
    def run(self, message: str):
        for clause in split_clauses(message):
            try:
                self.clause(clause)
            except Exception as exc:  # one bad clause must not lose the others
                self.failed.append(f"I couldn't do “{clause}” ({type(exc).__name__}).")
        return self.reply()

    def clause(self, c: str):
        low = c.lower().strip(" .!")
        rid = self.find_room(low)
        if rid is not None:
            self.room_ctx = rid
        if QUESTION_START.search(low) or low.endswith("?"):
            if self.answer(low, rid):
                return
        if self.act(low, rid):
            return
        if not self.answer(low, rid):
            self.failed.append(f"I didn't understand “{c.strip()}”.")

    def act(self, low: str, rid):
        explicit = rid is not None
        rid = rid if rid is not None else self.room_ctx
        typ, label, item = self.find_item(low, rid, explicit)
        # whole-home style
        for s in STYLES:
            if re.search(r"\b" + s.lower() + r"\b", low) and re.search(r"style|look|theme|mood|make|switch|change|use|go", low):
                ok, m = self.t.set_style(s)
                self.done.append(m)
                return True
        # remove
        if re.search(r"\b(remove|delete|take out|get rid of|drop)\b", low):
            if not item:
                return self._miss(typ, rid, "remove")
            ok, m = self.t.remove_item(item)
            self.done.append(m)
            return True
        # add
        if re.search(r"\b(add|put|place|insert|include|introduce|bring in|need)\b", low) and typ and not re.search(r"\b(move|shift)\b", low):
            target = rid if rid is not None else (item["room"] if item else None)
            if target is None:
                self.failed.append(f"Which room should the {typ} go in?")
                return True
            w = _length(m.group(1)) if (m := re.search(r"(\d+(?:\.\d+)?\s*(?:mm|cm|m|ft)?)\s*(?:wide|width|long)", low)) else None
            ok, m2 = self.t.add_item(typ, target, label, w=w)
            (self.done if ok else self.failed).append(m2)
            return True
        # floor
        if not low.startswith("paint") and re.search(r"\bfloor(ing)?\b", low) and (f := self.floor(low.split("floor", 1)[-1] + " " + low)):
            target = rid if rid is not None else self.room_ctx
            if target is None:
                for r in self.t.rooms:
                    self.t.set_floor(r, f)
                self.done.append(f"Every room now has a {f['name'].lower()} floor.")
            else:
                self.done.append(self.t.set_floor(target, f)[1])
            return True
        # walls / paint
        if re.search(r"\b(paint|walls?)\b", low) and not item:
            col, nm = self.colour(low)
            if not col:
                self.failed.append("Which colour? For example sage, greige, sky, navy or terracotta.")
                return True
            targets = [rid] if rid is not None else ([self.room_ctx] if self.room_ctx is not None else list(self.t.rooms))
            if re.search(r"\b(all|every|whole|entire)\b", low):
                targets = list(self.t.rooms)
            for r in targets:
                self.t.set_wall(r, col, nm)
            self.done.append(f"Painted {', '.join(self.t.name(r) for r in targets) if len(targets) < 4 else 'every room'} {nm}.")
            return True
        # upholstery
        if re.search(r"\b(upholstery|fabric|cushions?|soft furnishings?)\b", low):
            col, nm = self.colour(low)
            target = rid if rid is not None else self.room_ctx
            if col and target is not None:
                self.done.append(self.t.set_fabric(target, col, nm)[1])
                return True
        if not item:
            if typ and re.search(ACTION_VERBS, low):
                return self._miss(typ, rid, "change")
            if re.search(r"panel|cladding|cove|false ceiling|ceiling|lighting|lights?|curtain|wallpaper", low) and re.search(ACTION_VERBS, low):
                self.failed.append(f"“{low}”: panels, wallpaper, curtains and ceiling or lighting design are not in the 3D model yet.")
                return True
            return False
        # rotate
        if re.search(r"\b(rotate|turn|spin|face)\b", low):
            deg = _num(m.group(1)) if (m := re.search(r"(\d+)\s*(?:°|deg|degrees?)", low)) else 90.0
            if "around" in low or "180" in low:
                deg = 180 if "around" in low else deg
            if re.search(r"\b(left|anti|counter)", low):
                deg = deg
            elif re.search(r"\bright|clockwise\b", low):
                deg = -deg
            ok, m2 = self.t.rotate_item(item, deg)
            (self.done if ok else self.failed).append(m2)
            return True
        # move
        if re.search(r"\b(move|shift|push|slide|bring|put|place)\b", low):
            to_room = rid if (rid is not None and rid != item["room"] and re.search(r"\b(to|into|in)\b", low)) else None
            if to_room is not None:
                ok, m2 = self.t.move_item(item, to_room=to_room)
            elif re.search(r"window", low):
                ok, m2 = self.t.move_item(item, near_window=True)
            else:
                dist = _length(low) or 0.3
                dirs = {"left": (-1, 0), "west": (-1, 0), "right": (1, 0), "east": (1, 0), "up": (0, 1), "north": (0, 1),
                        "down": (0, -1), "south": (0, -1)}
                f = (-math.sin(item["rot"]), math.cos(item["rot"]))
                dirs.update({"forward": f, "front": f, "back": (-f[0], -f[1]), "backward": (-f[0], -f[1]), "wall": (-f[0], -f[1])})
                v = next((dv for k, dv in dirs.items() if re.search(r"\b" + k + r"\b", low)), None)
                if v is None:
                    self.failed.append("Which way? Say left, right, up, down, forward or back, and how far (for example 50 cm).")
                    return True
                ok, m2 = self.t.move_item(item, dx=v[0] * dist, dy=v[1] * dist)
            (self.done if ok else self.failed).append(m2)
            return True
        # resize
        m = re.search(r"(\d+(?:\.\d+)?\s*(?:mm|cm|m|ft)?)\s*(?:wide|width|long|length)", low) or re.search(r"(?:width|wide|long)\s*(?:to|of|=)?\s*(\d+(?:\.\d+)?\s*(?:mm|cm|m|ft)?)", low)
        md = re.search(r"(\d+(?:\.\d+)?\s*(?:mm|cm|m|ft)?)\s*deep|depth\s*(?:to|of)?\s*(\d+(?:\.\d+)?\s*(?:mm|cm|m|ft)?)", low)
        if m or md or re.search(r"\b(bigger|larger|smaller|enlarge|shrink|widen|narrower|wider)\b", low):
            scale = 1.15 if re.search(r"bigger|larger|enlarge|widen|wider", low) else 0.87 if re.search(r"smaller|shrink|narrower", low) else None
            w = _length(m.group(1)) if m else None
            d = _length(md.group(1) or md.group(2)) if md else None
            ok, m2 = self.t.resize_item(item, w=w, d=d, scale=None if (w or d) else scale)
            (self.done if ok else self.failed).append(m2)
            return True
        # recolour / finish
        if re.search(r"\b(colou?r|finish|make|change|paint|use|set|swap)\b", low):
            if "marble" in low:
                ok, m2 = self.t.set_item_color(item, COLOURS["marble"], "marble-finished")
            else:
                col, nm = self.colour(low)
                if not col:
                    self.failed.append(f"Which colour or finish for the {_low(self.t._label(item))}?")
                    return True
                ok, m2 = self.t.set_item_color(item, col, nm)
            self.done.append(m2)
            return True
        return False

    def _miss(self, typ, rid, verb):
        where = f" in {self.t.name(rid)}" if rid is not None else ""
        self.failed.append(f"There is no {typ or 'such piece'}{where} to {verb}.")
        return True

    # questions
    def answer(self, low: str, rid) -> bool:
        a = self.a
        rooms = a.get("rooms", [])
        if re.search(r"\b(help|what can you do|commands)\b", low):
            self.answers.append(HELP)
            return True
        if re.search(r"explain|describe|summar|overview|tell me about (my|the) (plan|house|home|flat|apartment)", low):
            self.answers.append(self.summary())
            return True
        if re.search(r"missing|not (shown|available)|incomplete|gaps?", low):
            self.answers.append("**Not in the drawing:**\n" + "\n".join(f"- **{m['item']}**: {m['detail']}" for m in a.get("missing", [])) if a.get("missing") else "Nothing important is listed as missing.")
            if a.get("conflicts"):
                self.answers.append("**Needs checking:**\n" + "\n".join(f"- {c['item']}: {c['detail']}" for c in a["conflicts"]))
            return True
        if re.search(r"false ceiling|ceiling", low):
            ce = [c for c in a.get("ceiling", []) if rid is None or c.get("room") == rid]
            if not ce:
                self.answers.append("No ceiling information is in this drawing" + (f" for {self.t.name(rid)}" if rid else "") + ". I won't assume ceiling details.")
            else:
                self.answers.append("**Ceiling, from the drawing:**\n" + "\n".join(
                    f"- {c['type']}{' in ' + c['roomName'] if c.get('roomName') else ''}: " + (f"“{c['text']}”" if c.get("text") else f"outline {c.get('area', 0):.1f} m²")
                    + (f" (level {c['level']:.2f} m)" if c.get("level") else "") + f" · layer {c['layer']}" for c in ce))
            if rid:
                self.t.highlight = {"room": rid}
            return True
        m = re.search(r"how many\s+([a-z /-]+?)(?:\s+(?:are|is|do|does|in|there)\b|\?|$)", low)
        if m:
            self.answers.append(self.count(m.group(1), rid))
            return True
        if re.search(r"dimension|size|how (big|large)|area|measure", low):
            targets = [r for r in rooms if rid is None or r["id"] == rid]
            if rid is not None:
                self.t.highlight = {"room": rid}
            self.answers.append("\n".join(
                f"- **{r['name']}**: {r['size'][0]:.2f} × {r['size'][1]:.2f} m, {r['area']:.1f} m² (measured from the walls. Name: {r['nameSource']})"
                + (f". The drawing writes “{r['statedSize']['text']}”" if r.get("statedSize") else "") for r in targets) or "No rooms were found.")
            return True
        if re.search(r"light|electric|switch|socket|plug|power|fan|\bac\b", low):
            self.answers.append(self.points("electrical", rid))
            return True
        if re.search(r"plumb|water|drain|sanitary|fixture", low):
            self.answers.append(self.points("plumbing", rid))
            return True
        if re.search(r"material|finish|specif", low):
            fs = a.get("finishes", [])
            self.answers.append("**Finishes written on the drawing:**\n" + "\n".join(f"- {f['type']}: “{f['text']}”" + (f" in {f['roomName']}" if f.get("roomName") else "") for f in fs)
                                if fs else "No materials or finishes are specified in this drawing. I can suggest some: ask for a colour palette or say “oak floor in the bedroom”.")
            return True
        if re.search(r"window", low):
            ws = [w for w in a.get("windows", []) if rid is None or self.t.name(rid) in w["rooms"] or self.t.rooms[rid]["name"] in w["rooms"]]
            self.answers.append(f"{len(ws)} window(s)" + (f" in {self.t.name(rid)}" if rid else "") + ":\n" + "\n".join(
                f"- {w['id']}: {w['width']:.2f} m wide, {w['type'].lower()}" + (f" ({', '.join(w['rooms'])})" if w["rooms"] else "") for w in ws)
                + "\nSill heights are not shown on the plan.")
            return True
        if re.search(r"door", low):
            ds = [d for d in a.get("doors", []) if rid is None or self.t.name(rid) in d["connects"] or self.t.rooms[rid]["name"] in d["connects"]]
            self.answers.append(f"{len(ds)} door(s):\n" + "\n".join(f"- {d['id']}: {d['width']:.2f} m, {d['connects'][0]} ↔ {d['connects'][1]}, swings into {d['swingsInto']}" for d in ds))
            return True
        if re.search(r"colou?r|palette|paint", low):
            target = rid if rid is not None else self.room_ctx
            typ = self.t.rooms[target]["type"] if target is not None else "living"
            pal = PALETTES.get(typ, PALETTES["living"])
            where = self.t.name(target) if target is not None else "the living spaces"
            self.answers.append(f"**Palette for {where}:**\n" + "\n".join(f"- **{n}**: {why}" for n, why in pal)
                                + f"\nSay “paint {where.lower()} {pal[0][0].lower()}” to apply one.")
            return True
        if re.search(r"layout|design (my|the)|arrange|furnish", low):
            self.answers.append("Every room already has a starting layout sized to its walls. Ask me to add, move, resize or remove pieces, "
                                "or use **Plan info → Reset** to go back to the automatic layout.")
            return True
        if re.search(r"budget|cost|price|boq|estimate", low):
            self.answers.append("Costing and BOQ are not built yet. They need a priced product catalogue, which comes in a later phase.")
            return True
        if re.search(r"column|pillar", low):
            cs = a.get("columns", [])
            self.answers.append(f"{len(cs)} column(s) found on structural layers." if cs else "No columns are drawn on a column or structure layer.")
            return True
        if re.search(r"room", low):
            self.answers.append(self.count("rooms", rid))
            return True
        return False

    def summary(self):
        a = self.a
        s = {x["label"]: x["value"] for x in a.get("summary", [])}
        rooms = a.get("rooms", [])
        lines = [f"This plan is **{s.get('Plan size (outer walls)', '?')}**, about **{s.get('Carpet area (sum of rooms)', '?')}** of rooms in "
                 f"**{len(rooms)} spaces**: {s.get('Bedrooms', '0')} bedroom(s), {s.get('Bathrooms / toilets', '0')} toilet(s), "
                 f"{s.get('Kitchens', '0')} kitchen(s)."]
        lines.append("\n".join(f"- **{r['name']}**: {r['size'][0]:.2f} × {r['size'][1]:.2f} m ({r['area']:.1f} m²)" for r in rooms))
        e, p, c = len(a.get("electrical", [])), len(a.get("plumbing", [])), len(a.get("ceiling", []))
        lines.append(f"The drawing also has {s.get('Walls / doors / windows', '?')} walls/doors/windows"
                     + (f", {e} electrical points" if e else "") + (f", {p} plumbing fixtures" if p else "")
                     + (f", {c} ceiling notes" if c else "") + ".")
        if a.get("missing"):
            lines.append("Not in the drawing: " + ", ".join(m["item"].lower() for m in a["missing"]) + ".")
        return "\n\n".join(lines)

    def count(self, what: str, rid):
        a = self.a
        w = what.strip().lower()
        pools = [("bedroom", lambda: [r for r in a.get("rooms", []) if r["type"] == "bedroom"]),
                 ("bath|toilet|washroom", lambda: [r for r in a.get("rooms", []) if r["type"] == "bath"]),
                 ("room|space", lambda: a.get("rooms", [])),
                 ("window", lambda: a.get("windows", [])), ("door", lambda: a.get("doors", [])), ("wall", lambda: a.get("walls", [])),
                 ("column|pillar", lambda: a.get("columns", [])),
                 ("light|lamp", lambda: [e for e in a.get("electrical", []) if e["type"] in ("Light point", "Downlight", "Chandelier")]),
                 ("fan", lambda: [e for e in a.get("electrical", []) if "fan" in e["type"].lower()]),
                 ("socket|plug|power point", lambda: [e for e in a.get("electrical", []) if e["type"] == "Socket"]),
                 ("switch", lambda: [e for e in a.get("electrical", []) if e["type"] == "Switch board"]),
                 ("electrical|point", lambda: a.get("electrical", [])), ("plumbing|fixture", lambda: a.get("plumbing", [])),
                 ("furniture|piece|item", lambda: self.t.design["items"])]
        for rx, f in pools:
            if re.search(rx, w):
                xs = f()
                if rid is not None and xs and isinstance(xs[0], dict) and "room" in xs[0] and rx not in ("room|space",):
                    xs = [x for x in xs if x.get("room") == rid or self.t.name(rid) in (x.get("rooms") or x.get("connects") or [])]
                where = f" in {self.t.name(rid)}" if rid is not None and rx != "room|space" else ""
                extra = ""
                if rx == "room|space":
                    extra = ": " + ", ".join(r["name"] for r in xs)
                return f"**{len(xs)}** {w}{where}{extra}." + ("" if xs or rx in ("room|space",) else " None are shown in this drawing.")
        return f"I can count rooms, bedrooms, toilets, doors, windows, walls, columns, lights, fans, sockets, switches and plumbing fixtures, not “{w}”."

    def points(self, cat, rid):
        xs = [e for e in self.a.get(cat, []) if rid is None or e.get("room") == rid]
        name = "electrical points" if cat == "electrical" else "plumbing fixtures"
        if not xs:
            return f"No {name} are shown in this drawing" + (f" for {self.t.name(rid)}" if rid else "") + "."
        if rid is not None:
            self.t.highlight = {"room": rid}
        by = {}
        for e in xs:
            by.setdefault(e.get("roomName") or "Unassigned", {}).setdefault(e["type"], 0)
            by[e.get("roomName") or "Unassigned"][e["type"]] += 1
        return f"**{len(xs)} {name}** from the drawing:\n" + "\n".join(f"- **{r}**: " + ", ".join(f"{n} × {t.lower()}" for t, n in sorted(c.items())) for r, c in by.items())

    def reply(self) -> dict:
        parts = []
        if self.answers:
            parts += self.answers
        if self.done:
            parts.append("**Done:**\n" + "\n".join(f"- {d}" for d in self.done))
        if self.failed:
            parts.append(("**Couldn't do:**\n" if self.done else "") + "\n".join(f"- {f}" if self.done else f for f in self.failed))
        if not parts:
            parts.append(HELP)
        return {
            "reply": "\n\n".join(parts),
            "design": self.t.design if self.t.changed else None,
            "style": self.t.style,
            "changes": self.done,
            "highlight": self.t.highlight,
            "engine": "rules",
        }


HELP = ("I read your plan's extracted data and can change the design. Try:\n"
        "- “Explain my floor plan” · “What is missing?” · “How many windows?”\n"
        "- “Size of the master bedroom” · “Is a false ceiling shown?” · “Lighting points in the kitchen”\n"
        "- “Add a desk to the study” · “Move the sofa 50 cm left” · “Make the bed 1.8 m wide”\n"
        "- “Paint the bedroom sage” · “Walnut floor in the living room” · “Change the TV unit to a marble finish”\n"
        "- “Suggest a colour palette for the kitchen” · “Switch to the Luxury style”")


def split_clauses(message: str) -> list[str]:
    parts = re.split(r"\s*(?:[,;\n]|\band then\b|\bthen\b|\balso\b|\band\b)\s*", message.strip())
    out: list[str] = []
    for p in parts:
        if not p:
            continue
        standalone = re.match(r"^(?:" + ACTION_VERBS + r")\b", p, re.I) or QUESTION_START.search(p) or \
            re.search(r"\b(floor(ing)?|walls?|paint(ed)?|upholstery|fabric)\b", p, re.I)
        if out and not standalone:
            out[-1] += " and " + p
        else:
            out.append(p)
    return out or [message]


def interpret(ctx: dict) -> dict:
    return Reader(ctx).run(str(ctx.get("message", ""))[:2000])
