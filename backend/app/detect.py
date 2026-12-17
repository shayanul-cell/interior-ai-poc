"""Turn raw CAD primitives into walls, doors, windows and rooms (all in metres, plan centred on 0,0)."""
from __future__ import annotations

import math
import re
from dataclasses import dataclass, field

import numpy as np
from scipy import ndimage

from .cad import SKIP_RE, CadError, Raw, kind_of

UNIT = {"mm": 0.001, "cm": 0.01, "m": 1.0, "in": 0.0254, "ft": 0.3048}
MIN_T, MAX_T = 0.06, 0.5  # wall thickness range in metres
GRID = 0.1                # room raster cell size (m)
EDGE = 0.03               # raster safety margin around walls (m)

ROOM_TYPES = [
    ("garage", r"garage|carport|car ?park"),
    ("bath", r"toilet|bath|\bwc\b|w\.c|wash ?room|powder|lav"),
    ("closet", r"\bw\.?i\.?c\b|closet|walk.?in|wardrobe|dressing"),
    ("kitchen", r"kitchen|\bkit\b|pantry|cook"),
    ("bedroom", r"bed|master|guest|kids?\b|child"),
    ("living", r"living|lounge|\bhall\b|drawing|family|sitting|great ?room|\bden\b"),
    ("dining", r"dining|dinning"),
    ("study", r"study|office|work|library"),
    ("balcony", r"balcony|sit ?out|terrace|deck|verandah|porch|garden|patio"),
    ("pooja", r"pooja|puja|prayer|mandir"),
    ("utility", r"util|store|laundry|service|wash area|mud ?room"),
    ("corridor", r"passage|corridor|lobby|foyer|entry|entrance"),
]
# When one region carries several room names (open plans), the first type here wins.
TYPE_RANK = ["living", "bedroom", "kitchen", "dining", "study", "garage", "bath", "balcony", "utility", "closet", "pooja", "corridor"]
# Door/window size tags ("3068", "5050 XO", "16070 O.H. DOOR") are not room names.
TAG_RE = re.compile(r"^\d{3,}\b|\b(door|window|win|s\.g\.d)\b", re.I)
MEP_LAYER_RE = re.compile(r"elec|power|light|lght|ltg|plumb|sanit|drain|water|ceil|rcp|hvac|mech|(?:^|[-_ ])[EPM][-_]", re.I)
DIM_RE = re.compile(r"^[\d\s.,'\"x×X\-+:/()mMfFtT]+$")


@dataclass
class Rect:
    cx: float
    cy: float
    len: float
    th: float
    ang: float

    def as_dict(self):
        return {"cx": round(self.cx, 4), "cy": round(self.cy, 4), "len": round(self.len, 4), "th": round(self.th, 4), "ang": round(self.ang, 5)}


@dataclass
class Door:
    hinge: tuple[float, float]
    closed: tuple[float, float]
    open: tuple[float, float]
    r: float
    lintel: Rect
    layer: str = ""
    h: str = ""


@dataclass
class Grid:
    C: np.ndarray  # int32: -2 exterior, -1 wall, 0 small void, >0 room id
    x0: float
    y0: float
    g: float

    def cell(self, x: float, y: float) -> tuple[int, int]:
        return int(math.floor((x - self.x0) / self.g)), int(math.floor((y - self.y0) / self.g))

    def at(self, x: float, y: float) -> int:
        i, j = self.cell(x, y)
        H, W = self.C.shape
        if 0 <= i < W and 0 <= j < H:
            return int(self.C[j, i])
        return -2


@dataclass
class Room:
    id: int
    area: float
    cx: float
    cy: float
    bb: tuple[float, float, float, float]
    size: tuple[float, float]
    label: str | None = None
    type: str | None = None
    guess: bool = False
    dining: bool = False
    kitchen: bool = False  # open plan: a kitchen shares this space
    name: str = ""


@dataclass
class Plan:
    unit: str
    unit_source: str
    size: tuple[float, float]
    walls: list[Rect]
    doors: list[Door]
    windows: list[Rect]
    rooms: list[Room]
    grid: Grid
    warnings: list[str] = field(default_factory=list)
    k: float = 1.0                          # drawing units -> metres
    origin: tuple[float, float] = (0.0, 0.0)  # drawing point that maps to (0, 0)


def _norm(v):
    l = math.hypot(*v) or 1.0
    return (v[0] / l, v[1] / l)


def _dot(a, b):
    return a[0] * b[0] + a[1] * b[1]


def _sub(a, b):
    return (a[0] - b[0], a[1] - b[1])


def dist_to_rect(p, r: Rect) -> float:
    c, s = math.cos(r.ang), math.sin(r.ang)
    dx, dy = p[0] - r.cx, p[1] - r.cy
    lu = abs(dx * c + dy * s) - r.len / 2
    lv = abs(-dx * s + dy * c) - r.th / 2
    return math.hypot(max(lu, 0), max(lv, 0))


def nearest_wall(p, walls: list[Rect]):
    best = (math.inf, None)
    for w in walls:
        d = dist_to_rect(p, w)
        if d < best[0]:
            best = (d, w)
    return best


def _size_guess(extent: float) -> str:
    if extent > 2500:
        u = "mm"
    elif extent > 250:
        u = "cm"
    elif extent > 70:
        u = "in"
    elif extent > 25:
        u = "ft"
    else:
        u = "m"
    return u


PLAN_MIN, PLAN_MAX = 3.0, 400.0  # plausible plan extent in metres


def pick_unit(raw: Raw, choice: str, extent: float, wall_segs) -> tuple[str, str]:
    """Pick drawing units. Headers are often wrong (e.g. $INSUNITS=mm on an inch drawing),
    so every plausible unit is scored by how many wall face pairs it yields, and the header
    is kept only when it does about as well as the best unit."""
    if choice != "auto":
        return choice, "chosen by user"
    cands = [u for u, k in UNIT.items() if PLAN_MIN <= extent * k <= PLAN_MAX]
    score = {}
    if wall_segs:
        for u in cands:
            k = UNIT[u]
            score[u] = len(pair_walls([((a[0] * k, a[1] * k), (b[0] * k, b[1] * k)) for a, b in wall_segs], False))
    best = max(score, key=score.get) if score and max(score.values()) > 0 else None
    hdr = raw.insunits
    if hdr and best and score.get(hdr, 0) < 0.7 * score[best]:
        nm = {"mm": "mm", "cm": "cm", "m": "metres", "in": "inches", "ft": "feet"}
        return best, f"file header says {nm[hdr]}, but wall thickness fits {nm[best]}"
    if hdr and (hdr in cands or not cands):
        return hdr, "from file header"
    if best:
        return best, "guessed from wall thickness"
    return _size_guess(extent), "guessed from drawing size"


def interpret(raw: Raw, unit_choice: str = "auto") -> Plan:
    warns: list[str] = []
    raw_walls = [(s.a, s.b) for s in raw.segs if kind_of(s.layer, s.hint) == "wall"]
    if not raw_walls:
        raw_walls = [(s.a, s.b) for s in raw.segs if kind_of(s.layer, s.hint) == "other" and not SKIP_RE.search(s.layer)]
    # Size the plan by its walls when there are any, so title blocks, north arrows and notes don't move it.
    ext = raw_walls if len(raw_walls) >= 4 else [(s.a, s.b) for s in raw.segs]
    xs = [q[0] for ab in ext for q in ab]
    ys = [q[1] for ab in ext for q in ab]
    x0, x1, y0, y1 = min(xs), max(xs), min(ys), max(ys)
    unit, how = pick_unit(raw, unit_choice, max(x1 - x0, y1 - y0), raw_walls)
    k, cx, cy = UNIT[unit], (x0 + x1) / 2, (y0 + y1) / 2
    tf = lambda q: ((q[0] - cx) * k, (q[1] - cy) * k)

    segs = [(tf(s.a), tf(s.b), kind_of(s.layer, s.hint), s.layer) for s in raw.segs]
    wall_segs = [(a, b) for a, b, kd, _ in segs if kd == "wall"]
    has_wall_layer = bool(wall_segs)
    if not has_wall_layer:
        wall_segs = [(a, b) for a, b, kd, layer in segs if kd == "other" and not SKIP_RE.search(layer)]
        warns.append("No wall layer found, so all plain lines were treated as possible walls.")

    if raw.truncated:
        warns.append("This drawing is very large, so only part of it was read.")
    walls = pair_walls(wall_segs, has_wall_layer)
    if not walls:
        # Walls drawn as single lines (centre lines or sketches): use the lines themselves as thin walls.
        cand = wall_segs or [(a, b) for a, b, kd, layer in segs if kd != "skip" and not SKIP_RE.search(layer)]
        walls = [Rect((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, math.dist(a, b), 0.12, math.atan2(b[1] - a[1], b[0] - a[0]))
                 for a, b in cand if math.dist(a, b) >= 0.3]
        if not walls:
            raise CadError("No walls found in this drawing. Walls should be drawn as lines on the floor plan.")
        warns.append("Walls are drawn as single lines, so wall thickness was assumed.")

    doors = find_doors(raw, tf, walls)
    windows = find_windows([(a, b) for a, b, kd, _ in segs if kd == "window"], walls)
    # A generic openings layer mixes windows with door leaves and closet doors. Every
    # opening closes its room, but only those in walls facing outside are windows.
    openings = find_windows(opening_lines([(a, b) for a, b, kd, _ in segs if kd == "opening"], doors, walls), walls)
    # Electrical, plumbing and ceiling notes ("FALSE CEILING +2850") are not room names.
    texts = [(tf(t.p), t.s) for t in raw.texts if not MEP_LAYER_RE.search(t.layer)]
    plugs = find_doorways(walls, [d.lintel for d in doors] + windows + openings)
    grid, rooms = find_rooms(walls, doors, windows + openings + plugs, texts, warns)
    door_tags = [p for p, s in texts if re.search(r"\bdoor\b|\bo\.h\.", s, re.I)]
    windows += [o for o in openings if faces_outside(o, grid)
                and not any(math.dist(p, (o.cx, o.cy)) < max(1.5, o.len / 2) for p in door_tags)]
    return Plan(unit, how, ((x1 - x0) * k, (y1 - y0) * k), walls, doors, windows, rooms, grid, warns, k, (cx, cy))


def find_doorways(walls: list[Rect], filled: list[Rect]) -> list[Rect]:
    """Door-sized gaps between two walls in line (doorways drawn without a swing, sliding doors):
    plug them so the rooms on either side stay separate."""
    ends = []
    for k, w in enumerate(walls):
        if w.len < 0.2:
            continue
        u = (math.cos(w.ang), math.sin(w.ang))
        for sgn in (1, -1):
            e = (w.cx + u[0] * sgn * w.len / 2, w.cy + u[1] * sgn * w.len / 2)
            ends.append((e, (u[0] * sgn, u[1] * sgn), k))
    cell = 1.5
    grid: dict[tuple[int, int], list[int]] = {}
    for n, (e, _, _) in enumerate(ends):
        grid.setdefault((math.floor(e[0] / cell), math.floor(e[1] / cell)), []).append(n)
    centres = [(f.cx, f.cy, max(f.len, 0.6)) for f in filled]
    out, seen = [], set()
    for n, (e, d, k) in enumerate(ends):
        ci, cj = math.floor(e[0] / cell), math.floor(e[1] / cell)
        best = None
        for di in (-1, 0, 1):
            for dj in (-1, 0, 1):
                for m in grid.get((ci + di, cj + dj), ()):
                    e2, d2, k2 = ends[m]
                    if k2 == k or _dot(d, d2) > -0.998:
                        continue
                    v = _sub(e2, e)
                    gap, side = _dot(v, d), abs(v[0] * d[1] - v[1] * d[0])
                    w1, w2 = walls[k], walls[k2]
                    if not 0.55 <= gap <= 1.35 or side > min(w1.th, w2.th) / 2:
                        continue
                    if best is None or gap < best[0]:
                        best = (gap, m)
        if best is None:
            continue
        gap, m = best
        key = (min(n, m), max(n, m))
        if key in seen:
            continue
        seen.add(key)
        e2 = ends[m][0]
        mid = ((e[0] + e2[0]) / 2, (e[1] + e2[1]) / 2)
        if any(math.dist(mid, (x, y)) < L / 2 + 0.2 for x, y, L in centres):
            continue  # already a door or window there
        th = min(walls[k].th, walls[ends[m][2]].th)
        out.append(Rect(mid[0], mid[1], gap, th, math.atan2(d[1], d[0])))
    return out


def pair_walls(raw_segs, has_wall_layer: bool) -> list[Rect]:
    """Pair parallel face lines (a wall drawn as two lines) into wall rectangles."""
    AB, RB = 90, 0.6
    S = []
    for a, b in raw_segs:
        dx, dy = b[0] - a[0], b[1] - a[1]
        L = math.hypot(dx, dy)
        if L < 0.12:
            continue
        u = (dx / L, dy / L)
        ang = math.atan2(u[1], u[0]) % math.pi
        mid = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
        ab = min(AB - 1, int(ang / math.pi * AB))
        ac = (ab + 0.5) * math.pi / AB
        rho = _dot(mid, (-math.sin(ac), math.cos(ac)))
        S.append({"a": a, "b": b, "len": L, "u": u, "n": (-u[1], u[0]), "mid": mid, "ab": ab, "rho": rho, "used": False})
    buckets: dict[tuple[int, int], list[int]] = {}
    for k, s in enumerate(S):
        buckets.setdefault((s["ab"], math.floor(s["rho"] / RB)), []).append(k)

    def test(s, t):
        if abs(s["u"][0] * t["u"][1] - s["u"][1] * t["u"][0]) > 0.05:
            return None
        d0, d1 = _dot(_sub(t["a"], s["a"]), s["n"]), _dot(_sub(t["b"], s["a"]), s["n"])
        if abs(d0 - d1) > 0.03:
            return None
        d = (d0 + d1) / 2
        if not MIN_T <= abs(d) <= MAX_T:
            return None
        ta, tb = _dot(_sub(t["a"], s["a"]), s["u"]), _dot(_sub(t["b"], s["a"]), s["u"])
        lo, hi = min(ta, tb), max(ta, tb)
        if min(hi, s["len"]) - max(lo, 0) < min(0.15, 0.5 * min(s["len"], t["len"])):
            return None
        return abs(d), (1 if d > 0 else -1), lo, hi

    walls, seen, keys = [], set(), set()
    for k, s in enumerate(S):
        best: dict[int, tuple] = {}
        extra = MAX_T + 0.04 * math.hypot(*s["mid"]) + RB
        for db in (-1, 0, 1):
            b2, ref = s["ab"] + db, s["rho"]
            if b2 < 0 or b2 >= AB:
                b2, ref = b2 % AB, -ref
            for rb in range(math.floor((ref - extra) / RB), math.floor((ref + extra) / RB) + 1):
                for j in buckets.get((b2, rb), ()):
                    if j == k:
                        continue
                    r = test(s, S[j])
                    if r and (r[1] not in best or r[0] < best[r[1]][1][0]):
                        best[r[1]] = (j, r)
        for j, (d, side, lo, hi) in best.values():
            s["used"] = S[j]["used"] = True
            pk = (min(k, j), max(k, j))
            if pk in seen:
                continue
            seen.add(pk)
            t0, t1 = min(0.0, lo), max(s["len"], hi)
            tm = (t0 + t1) / 2
            c = (s["a"][0] + s["u"][0] * tm + s["n"][0] * side * d / 2, s["a"][1] + s["u"][1] * tm + s["n"][1] * side * d / 2)
            w = Rect(c[0], c[1], t1 - t0, d, math.atan2(s["u"][1], s["u"][0]))
            key = (round(w.cx, 2), round(w.cy, 2), round(w.len, 2), round(w.th, 2), round(w.ang % math.pi, 2))
            if key not in keys:
                keys.add(key)
                walls.append(w)
    if has_wall_layer:
        for s in S:
            if not s["used"] and s["len"] > 0.3:
                walls.append(Rect(s["mid"][0], s["mid"][1], s["len"], 0.1, math.atan2(s["u"][1], s["u"][0])))
    return walls


def find_doors(raw: Raw, tf, walls: list[Rect]) -> list[Door]:
    doors = []
    leaves = None
    for a in raw.arcs:
        if a.sweep < 60 or a.sweep > 120 or kind_of(a.layer, a.hint) == "window":
            continue
        c, p0, p1 = tf(a.c), tf(a.p0), tf(a.p1)
        r = math.dist(c, p0)
        if not 0.5 <= r <= 1.4:
            continue
        dh, wh = nearest_wall(c, walls)
        if dh > 0.35:
            continue
        if leaves is None:  # door leaf lines, usually drawn in the open position from the hinge
            leaves = {}
            for sg in raw.segs:
                if kind_of(sg.layer, sg.hint) != "wall":
                    a_, b_ = tf(sg.a), tf(sg.b)
                    for p_, q_ in ((a_, b_), (b_, a_)):
                        leaves.setdefault((round(p_[0] / 0.1), round(p_[1] / 0.1)), []).append((p_, q_))
        tol = 0.05 * r
        def leaf_to(p):
            ci, cj = round(c[0] / 0.1), round(c[1] / 0.1)
            return any(math.dist(a_, c) < tol and math.dist(b_, p) < tol
                       for di in (-1, 0, 1) for dj in (-1, 0, 1) for a_, b_ in leaves.get((ci + di, cj + dj), ()))
        l0, l1 = leaf_to(p0), leaf_to(p1)
        if l0 != l1:
            closed, opened = (p1, p0) if l0 else (p0, p1)
        else:
            d0, _ = nearest_wall(p0, walls)
            d1, _ = nearest_wall(p1, walls)
            closed, opened = (p0, p1) if d0 <= d1 else (p1, p0)
        th = max(0.1, min(0.4, wh.th if wh else 0.15))
        u, o = _norm(_sub(closed, c)), _norm(_sub(opened, c))
        mid = ((c[0] + closed[0]) / 2 - o[0] * th / 2, (c[1] + closed[1]) / 2 - o[1] * th / 2)
        doors.append(Door(c, closed, opened, r, Rect(mid[0], mid[1], r, th, math.atan2(u[1], u[0])), a.layer, a.h))
    return doors


def find_windows(lines, walls: list[Rect]) -> list[Rect]:
    clusters = []
    for a, b in lines:
        L = math.dist(a, b)
        if L < 0.3:
            continue
        u = _norm(_sub(b, a))
        n, m = (-u[1], u[0]), ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
        for w in clusters:
            if abs(u[0] * w["u"][1] - u[1] * w["u"][0]) > 0.05:
                continue
            off, al = _dot(_sub(m, w["o"]), w["n"]), _dot(_sub(m, w["o"]), w["u"])
            if abs(off) < 0.5 and abs(al) < 0.3 * w["len"] + 0.2:
                w["offs"].append(off)
                break
        else:
            clusters.append({"o": m, "u": u, "n": n, "len": L, "offs": [0.0]})
    out = []
    for w in clusters:
        lo, hi = min(w["offs"]), max(w["offs"])
        c = (w["o"][0] + w["n"][0] * (lo + hi) / 2, w["o"][1] + w["n"][1] * (lo + hi) / 2)
        _, near = nearest_wall(c, walls)
        th = max(hi - lo, min(near.th, 0.4) if near else 0.15, 0.1)
        out.append(Rect(c[0], c[1], w["len"], th, math.atan2(w["u"][1], w["u"][0])))
    return out


def opening_lines(lines, doors: list[Door], walls: list[Rect]):
    """Lines on an openings layer that could be glazing: long enough, inside or flush with
    a wall, and not part of a detected door (leaf, frame, swing)."""
    out = []
    for a, b in lines:
        if math.dist(a, b) < 0.45:
            continue
        m = ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
        if any(math.dist(m, d.hinge) < d.r + 0.15 for d in doors):
            continue
        if nearest_wall(m, walls)[0] > 0.15:
            continue
        out.append((a, b))
    return out


def faces_outside(w: Rect, grid: Grid) -> bool:
    """True when one side of the opening is outside the building and the other is not."""
    n = (-math.sin(w.ang), math.cos(w.ang))
    for off in (0.3, 0.5, 0.8):
        d = w.th / 2 + off
        sides = [grid.at(w.cx + n[0] * d * s, w.cy + n[1] * d * s) for s in (1, -1)]
        if (sides[0] == -2) != (sides[1] == -2) and max(sides) >= 0:
            return True
    return False


def _mark(C: np.ndarray, x0: float, y0: float, g: float, r: Rect, e: float) -> None:
    H, W = C.shape
    c, s = math.cos(r.ang), math.sin(r.ang)
    hx, hy = r.len / 2 + e, r.th / 2 + e
    ex, ey = abs(c) * hx + abs(s) * hy, abs(s) * hx + abs(c) * hy
    i0, i1 = max(0, int((r.cx - ex - x0) / g)), min(W - 1, int(math.ceil((r.cx + ex - x0) / g)))
    j0, j1 = max(0, int((r.cy - ey - y0) / g)), min(H - 1, int(math.ceil((r.cy + ey - y0) / g)))
    if i1 < i0 or j1 < j0:
        return
    ii, jj = np.meshgrid(np.arange(i0, i1 + 1), np.arange(j0, j1 + 1))
    dx, dy = x0 + (ii + 0.5) * g - r.cx, y0 + (jj + 0.5) * g - r.cy
    hit = (np.abs(dx * c + dy * s) <= hx) & (np.abs(-dx * s + dy * c) <= hy)
    C[j0:j1 + 1, i0:i1 + 1][hit] = -1


def room_type(text: str):
    for t, pat in ROOM_TYPES:
        if re.search(pat, text, re.I):
            return t
    return None


def _room_from_mask(rid: int, mask: np.ndarray, x0: float, y0: float, g: float) -> Room:
    jj, ii = np.nonzero(mask)
    return Room(
        id=rid, area=float(len(ii)) * g * g,
        cx=x0 + (ii.mean() + 0.5) * g, cy=y0 + (jj.mean() + 0.5) * g,
        bb=(x0 + ii.min() * g, y0 + jj.min() * g, x0 + (ii.max() + 1) * g, y0 + (jj.max() + 1) * g),
        size=((ii.max() - ii.min() + 1) * g, (jj.max() - jj.min() + 1) * g),
    )


# Spaces worth their own zone in an open plan. Entries, halls-as-corridors and closets stay
# part of whichever zone surrounds them.
ZONE_TYPES = ("living", "kitchen", "dining", "study", "bedroom", "utility", "bath", "garage", "balcony", "pooja")
MIN_ZONE = 2.5  # m2


def split_open_plans(grid: Grid, rooms: list[Room], names: dict) -> dict:
    """A region with several room names of different types (open plan: great room + kitchen +
    dining) is split into one room per name. Each cell goes to the name it can be reached
    from first walking inside the region, so zones follow the shape of the space."""
    C, g = grid.C, grid.g
    H, W = C.shape
    next_id = max((r.id for r in rooms), default=0) + 1
    out = {}
    for r in list(rooms):
        found = names.get(r.id, [])
        seeds, seen = [], set()
        for s, t, at in found:
            if t in ZONE_TYPES and t not in seen and len(s.split()) <= 3:
                seen.add(t)
                seeds.append((s, t, at))
        while len(seeds) >= 2:
            owner = _geodesic_owner(C, r.id, [grid.cell(*at) for _, _, at in seeds], g)
            areas = [float((owner == k).sum()) * g * g for k in range(len(seeds))]
            small = min(range(len(seeds)), key=lambda k: areas[k])
            if areas[small] >= MIN_ZONE:
                break
            seeds.pop(small)  # too small to be a room of its own: fold it into its neighbours
        if len(seeds) < 2:
            out[r.id] = found
            continue
        rooms.remove(r)
        parts = []
        for k in range(len(seeds)):
            mask = owner == k
            nr = _room_from_mask(next_id, mask, grid.x0, grid.y0, g)
            C[mask] = next_id
            next_id += 1
            rooms.append(nr)
            parts.append(nr)
            out[nr.id] = []
        for s, t, at in found:  # every name goes to the zone it sits in, seed names first
            v = grid.at(*at)
            if v not in out:
                i, j = grid.cell(*at)
                v = parts[int(owner[min(max(j, 0), H - 1), min(max(i, 0), W - 1)])].id if owner[min(max(j, 0), H - 1), min(max(i, 0), W - 1)] >= 0 else parts[0].id
            out.setdefault(v, []).append((s, t, at))
        for nr, (s, t, at) in zip(parts, seeds):
            lst = out[nr.id]
            lst.sort(key=lambda n: n[0] != s)
    return out


def _geodesic_owner(C: np.ndarray, rid: int, seed_cells, g: float) -> np.ndarray:
    """For every cell of room rid: index of the nearest seed by walking distance (8-connected)."""
    import heapq
    H, W = C.shape
    inside = C == rid
    owner = np.full(C.shape, -1, dtype=np.int32)
    dist = np.full(C.shape, np.inf)
    ys, xs = np.nonzero(inside)
    heap = []
    for k, (i, j) in enumerate(seed_cells):
        if not (0 <= j < H and 0 <= i < W and inside[j, i]):  # label just outside: snap to nearest cell
            n = int(np.argmin((xs - i) ** 2 + (ys - j) ** 2))
            i, j = int(xs[n]), int(ys[n])
        if dist[j, i] > 0:
            dist[j, i], owner[j, i] = 0.0, k
            heapq.heappush(heap, (0.0, j, i, k))
    steps = [(-1, 0, 1.0), (1, 0, 1.0), (0, -1, 1.0), (0, 1, 1.0), (-1, -1, 1.414), (-1, 1, 1.414), (1, -1, 1.414), (1, 1, 1.414)]
    while heap:
        d, j, i, k = heapq.heappop(heap)
        if d > dist[j, i]:
            continue
        for dj, di, c in steps:
            y, x = j + dj, i + di
            if 0 <= y < H and 0 <= x < W and inside[y, x] and d + c < dist[y, x]:
                dist[y, x], owner[y, x] = d + c, k
                heapq.heappush(heap, (d + c, y, x, k))
    return owner


def _leaks(C, labels, border, texts, x0, y0, g) -> bool:
    """True when a room name (not an outdoor one) lands in space connected to the outside."""
    H, W = C.shape
    for p, s in texts:
        if len(s.split()) > 3 or DIM_RE.match(s) or TAG_RE.search(s):
            continue
        t = room_type(s)
        if not t or t == "balcony":
            continue
        i, j = int((p[0] - x0) / g), int((p[1] - y0) / g)
        if 0 <= i < W and 0 <= j < H and labels[j, i] in border:
            return True
    return False


def find_rooms(walls, doors, windows, texts, warns) -> tuple[Grid, list[Room]]:
    rs = [math.hypot(w.len, w.th) / 2 for w in walls]
    x0 = min(w.cx - r for w, r in zip(walls, rs)) - 1
    x1 = max(w.cx + r for w, r in zip(walls, rs)) + 1
    y0 = min(w.cy - r for w, r in zip(walls, rs)) - 1
    y1 = max(w.cy + r for w, r in zip(walls, rs)) + 1
    g = GRID
    while (x1 - x0) / g * (y1 - y0) / g > 3e6:
        g *= 1.5
    W, H = int(math.ceil((x1 - x0) / g)), int(math.ceil((y1 - y0) / g))
    C = np.zeros((H, W), dtype=np.int32)
    for r in walls:
        _mark(C, x0, y0, g, r, EDGE)
    for d in doors:
        _mark(C, x0, y0, g, d.lintel, EDGE)
    for w in windows:
        _mark(C, x0, y0, g, w, EDGE)

    labels, n = ndimage.label(C == 0)  # 4-connected
    border = set(np.unique(np.concatenate([labels[0], labels[-1], labels[:, 0], labels[:, -1]]))) - {0}
    if _leaks(C, labels, border, texts, x0, y0, g):
        # A room name sits "outside": an outer opening (sliding door, unmarked gap) let the inside
        # leak out. Find the outside again with gaps up to ~2.6 m closed, and keep the rest as rooms.
        k = max(1, int(round(1.3 / g)))
        walls_m = C == -1
        closed = ndimage.binary_closing(np.pad(walls_m, k), structure=np.ones((3, 3)), iterations=k)[k:-k, k:-k]
        ext_lab, _ = ndimage.label(~closed)
        ext_ids = set(np.unique(np.concatenate([ext_lab[0], ext_lab[-1], ext_lab[:, 0], ext_lab[:, -1]]))) - {0}
        outside = np.isin(ext_lab, list(ext_ids)) & ~walls_m
        inside = (C == 0) & ~outside
        labels, n = ndimage.label(inside)
        C[outside] = -2
        border = set()
        warns.append("Some outer openings were not closed in the drawing, so they were closed automatically.")
    else:
        C[np.isin(labels, list(border))] = -2

    rooms: list[Room] = []
    rid = 0
    idx = np.arange(1, n + 1)
    counts = ndimage.sum(np.ones_like(labels), labels, idx)
    for lab, cnt in zip(idx, counts):
        if lab in border:
            continue
        mask = labels == lab
        area = float(cnt) * g * g
        if area < 1.2:
            C[mask] = 0
            continue
        rid += 1
        C[mask] = rid
        rooms.append(_room_from_mask(rid, mask, x0, y0, g))
    grid = Grid(C, x0, y0, g)
    if not rooms:
        warns.append("No closed rooms were found. Check that walls, doors and windows close every room.")

    by_id = {r.id: r for r in rooms}
    names: dict[int, list[tuple[str, str | None]]] = {}
    for p, s in texts:
        if DIM_RE.match(s) or TAG_RE.search(s) or len(s) > 40:
            continue
        found, at = 0, p
        for rad in range(5):
            for dj in range(-rad, rad + 1):
                for di in range(-rad, rad + 1):
                    at = (p[0] + di * g, p[1] + dj * g)
                    v = grid.at(*at)
                    if v > 0:
                        found = v
                        break
                if found:
                    break
            if found:
                break
        if found in by_id and s.lower() not in (n[0].lower() for n in names.get(found, [])):
            names.setdefault(found, []).append((s, room_type(s), at))
    names = split_open_plans(grid, rooms, names)
    by_id = {r.id: r for r in rooms}
    for rid, found_names in names.items():
        r = by_id.get(rid)
        if r is None or not found_names:
            continue
        # Room names are short; longer typed text is usually a note ("wall between garage and ...").
        typed = [(s, t) for s, t, _ in found_names if t and len(s.split()) <= 3]
        if not typed:
            r.label = found_names[0][0]
            continue
        types = {t for _, t in typed}
        r.type = min(types, key=TYPE_RANK.index)
        first = {}
        for s, t in typed:
            first.setdefault(t, s)
        if r.type == "living":
            r.label = " / ".join(first[t] for t in ("living", "kitchen", "dining") if t in first)
        else:
            r.label = first[r.type]
        r.dining = "dining" in types or bool(re.search(r"dining|dinning", r.label, re.I))
        r.kitchen = r.type != "kitchen" and "kitchen" in types

    rooms.sort(key=lambda r: -r.area)
    has_living = any(r.type == "living" for r in rooms)
    n = 1
    for r in rooms:
        if not r.type:
            r.guess = True
            a = r.area
            r.type = "living" if (not has_living and a > 14) else "bath" if a < 4.5 else "utility" if a < 7 else "study" if a < 9.5 else "bedroom" if a < 17 else "living"
            has_living = has_living or r.type == "living"
        r.name = r.label.title() if r.label else f"Room {n}"
        if not r.label:
            n += 1
        if r.type == "living" and r.area > 24 and not any(o.type == "dining" for o in rooms):
            r.dining = True
    return grid, rooms
