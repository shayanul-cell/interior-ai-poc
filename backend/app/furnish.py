"""Rule-based furniture layout and per-room camera suggestions.

Every placement is checked on the room raster: furniture must sit fully inside its room,
against a wall where required, keep clear of door swings, and leave walking space in front.
"""
from __future__ import annotations

import math

import numpy as np

from .detect import Grid, Plan, Room

ROT = {"S": 0.0, "N": math.pi, "W": -math.pi / 2, "E": math.pi / 2}
OPPOSITE = {"S": "N", "N": "S", "W": "E", "E": "W"}


def _integral(a: np.ndarray) -> np.ndarray:
    s = np.zeros((a.shape[0] + 1, a.shape[1] + 1), dtype=np.int32)
    s[1:, 1:] = a.astype(np.int32).cumsum(0).cumsum(1)
    return s


def _rectsum(S: np.ndarray, j, i, nh: int, nw: int):
    """Sum over rect rows j..j+nh-1, cols i..i+nw-1 (arrays of j, i allowed; out of range -> -1)."""
    H, W = S.shape[0] - 1, S.shape[1] - 1
    j = np.asarray(j)
    i = np.asarray(i)
    ok = (j >= 0) & (i >= 0) & (j + nh <= H) & (i + nw <= W)
    jc, ic = np.clip(j, 0, H - nh), np.clip(i, 0, W - nw)
    v = S[jc + nh, ic + nw] - S[jc, ic + nw] - S[jc + nh, ic] + S[jc, ic]
    return np.where(ok, v, -1)


class Layout:
    def __init__(self, plan: Plan):
        self.plan, self.grid = plan, plan.grid
        self.C = plan.grid.C
        self.B = np.zeros(self.C.shape, dtype=bool)
        self.items: list[dict] = []
        g, x0, y0 = self.grid.g, self.grid.x0, self.grid.y0
        H, W = self.C.shape
        jj, ii = np.mgrid[0:H, 0:W]
        px, py = x0 + (ii + 0.5) * g, y0 + (jj + 0.5) * g
        inside = self.C > 0
        for d in plan.doors:  # keep door swings and thresholds clear
            for (cx, cy), rad in ((d.hinge, d.r), (((d.hinge[0] + d.closed[0]) / 2, (d.hinge[1] + d.closed[1]) / 2), d.r * 0.75)):
                self.B |= inside & ((px - cx) ** 2 + (py - cy) ** 2 <= rad * rad)

    # ---- grid helpers ----
    def cells(self, x, y, w, h):
        g, x0, y0 = self.grid.g, self.grid.x0, self.grid.y0
        i0, i1 = math.ceil((x - x0) / g - 0.5), math.floor((x + w - x0) / g - 0.5)
        j0, j1 = math.ceil((y - y0) / g - 0.5), math.floor((y + h - y0) / g - 0.5)
        H, W = self.C.shape
        return max(0, j0), min(H - 1, j1), max(0, i0), min(W - 1, i1), (j0 < 0 or i0 < 0 or j1 >= H or i1 >= W)

    def fits(self, r: Room, x, y, w, h, loose=False) -> bool:
        j0, j1, i0, i1, out = self.cells(x, y, w, h)
        if out or j1 < j0 or i1 < i0:
            return False
        sub = self.C[j0:j1 + 1, i0:i1 + 1] == r.id
        if not loose:
            sub &= ~self.B[j0:j1 + 1, i0:i1 + 1]
        return bool(sub.all())

    def block(self, x, y, w, h, m=0.0):
        j0, j1, i0, i1, _ = self.cells(x - m, y - m, w + 2 * m, h + 2 * m)
        if j1 >= j0 and i1 >= i0:
            self.B[j0:j1 + 1, i0:i1 + 1] = True

    def win_near(self, x, y):
        return any(math.hypot(w.cx - x, w.cy - y) < w.len / 2 + 0.3 for w in self.plan.windows)

    # ---- placement ----
    def on_wall(self, r: Room, w, d, sides=("S", "N", "W", "E"), front=0.0, along=None, far=None, corner=False, no_win=False, long_wall=False):
        g, x0, y0 = self.grid.g, self.grid.x0, self.grid.y0
        H, W = self.C.shape
        room = self.C == r.id
        free = room & ~self.B
        other = (self.C < 0) | ((self.C > 0) & (self.C != r.id))
        SF, SR, SO = _integral(free), _integral(room), _integral(other)
        bx0, by0, bx1, by1 = r.bb
        ib0, jb0 = max(0, int((bx0 - x0) / g) - 1), max(0, int((by0 - y0) / g) - 1)
        ib1, jb1 = min(W - 1, int((bx1 - x0) / g) + 1), min(H - 1, int((by1 - y0) / g) + 1)
        fr = int(round(front / g))
        best = None
        for side in sides:
            horiz = side in ("S", "N")
            pw, ph = (w, d) if horiz else (d, w)
            nw, nh = max(1, int(round(pw / g))), max(1, int(round(ph / g)))
            jj, ii = np.mgrid[jb0:jb1 + 1, ib0:ib1 + 1]
            ok = _rectsum(SF, jj, ii, nh, nw) == nw * nh
            if side == "S":
                behind = _rectsum(SO, jj - 1, ii, 1, nw) / nw
                fcl = _rectsum(SR, jj + nh, ii, fr, nw) == fr * nw if fr else True
            elif side == "N":
                behind = _rectsum(SO, jj + nh, ii, 1, nw) / nw
                fcl = _rectsum(SR, jj - fr, ii, fr, nw) == fr * nw if fr else True
            elif side == "W":
                behind = _rectsum(SO, jj, ii - 1, nh, 1) / nh
                fcl = _rectsum(SR, jj, ii + nw, nh, fr) == fr * nh if fr else True
            else:
                behind = _rectsum(SO, jj, ii + nw, nh, 1) / nh
                fcl = _rectsum(SR, jj, ii - fr, nh, fr) == fr * nh if fr else True
            ok &= (behind >= 0.75) & fcl
            if not ok.any():
                continue
            cx, cy = x0 + (ii + nw / 2) * g, y0 + (jj + nh / 2) * g
            if corner:
                score = np.min(np.stack([np.hypot(cx - px, cy - py) for px, py in ((bx0, by0), (bx1, by0), (bx0, by1), (bx1, by1))]), 0)
            else:
                ax, ay = along if along else ((bx0 + bx1) / 2, (by0 + by1) / 2)
                score = np.abs(cx - ax) if horiz else np.abs(cy - ay)
                if far:
                    score = score - 1.5 * np.min(np.stack([np.hypot(cx - fx, cy - fy) for fx, fy in far]), 0)
                if long_wall:
                    score = score - 0.4 * ((bx1 - bx0) if horiz else (by1 - by0))
            if no_win:
                for wn in self.plan.windows:
                    score = score + 3.0 * (np.hypot(cx - wn.cx, cy - wn.cy) < wn.len / 2 + 0.3)
            score = np.where(ok, score, np.inf)
            k = np.unravel_index(np.argmin(score), score.shape)
            s = float(score[k])
            if math.isfinite(s) and (best is None or s < best["score"]):
                best = {"score": s, "side": side, "cx": float(cx[k]), "cy": float(cy[k]), "pw": nw * g, "ph": nh * g, "w": w, "d": d, "rot": ROT[side]}
        if best:
            best["x"], best["y"] = best["cx"] - best["pw"] / 2, best["cy"] - best["ph"] / 2
        return best

    def free_rect(self, r: Room, c, w, d, rot, loose=False):
        sw = abs(math.sin(rot)) > 0.5
        pw, ph = (d, w) if sw else (w, d)
        if not self.fits(r, c[0] - pw / 2, c[1] - ph / 2, pw, ph, loose):
            return None
        return {"cx": c[0], "cy": c[1], "w": w, "d": d, "rot": rot, "x": c[0] - pw / 2, "y": c[1] - ph / 2, "pw": pw, "ph": ph}

    def put(self, kind, p, room: Room, margin=0.0, **extra):
        if not p:
            return None
        self.block(p["x"], p["y"], p["pw"], p["ph"], margin)
        it = {"type": kind, "room": room.id, "cx": p["cx"], "cy": p["cy"], "rot": p["rot"], "w": p["w"], "d": p["d"], **extra}
        self.items.append(it)
        return it

    def add(self, kind, room: Room, cx, cy, rot, w, d, **extra):
        it = {"type": kind, "room": room.id, "cx": cx, "cy": cy, "rot": rot, "w": w, "d": d, **extra}
        self.items.append(it)
        return it


def _rel(it, along, out):
    f, r = (-math.sin(it["rot"]), math.cos(it["rot"])), (math.cos(it["rot"]), math.sin(it["rot"]))
    return (it["cx"] + r[0] * along + f[0] * out, it["cy"] + r[1] * along + f[1] * out)


def furnish(plan: Plan) -> list[dict]:
    L = Layout(plan)
    for r in plan.rooms:
        far = [d.hinge for d in plan.doors if r.bb[0] - 0.5 < d.hinge[0] < r.bb[2] + 0.5 and r.bb[1] - 0.5 < d.hinge[1] < r.bb[3] + 0.5]
        T = r.type
        if T == "bedroom":
            bw = 1.8 if r.area > 12 else 1.5
            bed = L.put("bed", L.on_wall(r, bw, 2.05, front=0.6, no_win=True, long_wall=True), r)
            if bed:
                for sgn in (-1, 1):
                    L.put("nightstand", L.free_rect(r, _rel(bed, sgn * (bw / 2 + 0.3), -2.05 / 2 + 0.22), 0.46, 0.4, bed["rot"]), r)
                rc = _rel(bed, 0, 0.45)
                if L.free_rect(r, rc, bw + 0.9, 1.6, bed["rot"], loose=True):
                    L.add("rug", r, rc[0], rc[1], bed["rot"], bw + 0.9, 1.6)
                L.block(bed["cx"] - 1.5, bed["cy"] - 1.5, 3, 3)
                L.put("wardrobe", L.on_wall(r, min(2.4, max(1.2, math.sqrt(r.area) * 0.6)), 0.6, front=0.7, far=[(bed["cx"], bed["cy"])]), r)
                if r.area > 13:
                    L.put("desk", L.on_wall(r, 1.1, 0.55, front=0.6), r)
                L.put("plant", L.on_wall(r, 0.45, 0.45, corner=True), r, decor=True)
        elif T == "living":
            sofa = L.put("sofa", L.on_wall(r, 2.2, 0.9, front=1.3, long_wall=True, no_win=True), r)
            if sofa:
                L.put("coffee", L.free_rect(r, _rel(sofa, 0, 1.18), 1.1, 0.56, sofa["rot"]), r)
                rc = _rel(sofa, 0, 0.95)
                L.add("rug", r, rc[0], rc[1], sofa["rot"], 2.6, 1.8)
                side = next(k for k, v in ROT.items() if abs(v - sofa["rot"]) < 1e-6)
                tv = L.on_wall(r, 1.8, 0.42, sides=(OPPOSITE[side],), along=(sofa["cx"], sofa["cy"]))
                if tv and math.hypot(tv["cx"] - sofa["cx"], tv["cy"] - sofa["cy"]) > 2.2:
                    L.put("tv", tv, r)
                L.put("armchair", L.free_rect(r, _rel(sofa, 1.85, 1.0), 0.85, 0.85, sofa["rot"] - math.pi / 2), r)
                L.block(sofa["cx"] - 0.1, sofa["cy"] - 0.1, 0.2, 0.2, 1.6)
            for _ in range(2):
                L.put("plant", L.on_wall(r, 0.45, 0.45, corner=True), r, decor=True)
            if r.dining:
                best = None
                g = plan.grid.g
                for rot in (0.0, math.pi / 2):
                    pw, ph = (0.9 if rot else 1.6) + 1.3, (1.6 if rot else 0.9) + 1.3
                    for y in np.arange(r.bb[1], r.bb[3], g):
                        for x in np.arange(r.bb[0], r.bb[2], g):
                            if not L.fits(r, x, y, pw, ph):
                                continue
                            c = (x + pw / 2, y + ph / 2)
                            s = -(math.hypot(c[0] - sofa["cx"], c[1] - sofa["cy"]) if sofa else 0)
                            if best is None or s < best[0]:
                                best = (s, c, rot, x, y, pw, ph)
                if best:
                    _, c, rot, x, y, pw, ph = best
                    L.block(x, y, pw, ph)
                    L.add("dining", r, c[0], c[1], rot, 1.6, 0.9)
        elif T == "dining":
            p = L.free_rect(r, (r.cx, r.cy), 2.8, 2.1, 0.0)
            if p:
                L.block(p["x"], p["y"], p["pw"], p["ph"])
                L.add("dining", r, r.cx, r.cy, 0.0, 1.6, 0.9)
        elif T == "kitchen":
            _kitchen(L, r)
        elif T == "bath":
            L.put("shower", L.on_wall(r, 0.9, 0.9, corner=True), r)
            L.put("wc", L.on_wall(r, 0.45, 0.7, front=0.5, far=far or None), r)
            L.put("vanity", L.on_wall(r, 0.7, 0.48, front=0.5), r)
        elif T == "study":
            desk = L.put("desk", L.on_wall(r, 1.2, 0.6, front=0.7, long_wall=True), r)
            L.put("shelf", L.on_wall(r, 0.9, 0.35, front=0.6, far=[(desk["cx"], desk["cy"])] if desk else None), r)
            L.put("armchair", L.on_wall(r, 0.85, 0.85, corner=True, front=0.3), r)
            L.put("plant", L.on_wall(r, 0.45, 0.45, corner=True), r, decor=True)
        elif T == "balcony":
            L.put("lounge", L.on_wall(r, 1.4, 0.7), r)
            for _ in range(3):
                L.put("plant", L.on_wall(r, 0.45, 0.45, corner=True), r, decor=True)
        elif T == "pooja":
            L.put("pooja", L.on_wall(r, 0.9, 0.45, far=far or None), r)
        elif T == "utility":
            L.put("washer", L.on_wall(r, 0.6, 0.6, corner=True), r)
            L.put("shelf", L.on_wall(r, 0.9, 0.35), r)
        elif T == "closet":
            L.put("wardrobe", L.on_wall(r, min(2.4, max(0.9, math.sqrt(r.area) * 0.8)), 0.6, front=0.6, long_wall=True), r)
            L.put("shelf", L.on_wall(r, 0.9, 0.35, front=0.6), r)
        # garage and corridor: left empty on purpose
        if r.kitchen and T != "kitchen":
            _kitchen(L, r)
    return L.items


def _kitchen(L, r: Room) -> None:
    main = None
    for ln in np.arange(3.6, 1.15, -0.3):
        main = L.put("counter", L.on_wall(r, float(ln), 0.6, front=0.9, long_wall=True), r)
        if main:
            break
    if main:
        for ln in np.arange(2.4, 0.95, -0.3):
            if L.put("counter", L.on_wall(r, float(ln), 0.6, front=0.9, far=[(main["cx"], main["cy"])]), r, plain=True):
                break
        L.put("fridge", L.on_wall(r, 0.7, 0.7, front=0.7, corner=True), r)


def room_camera(plan: Plan, r: Room, items: list[dict]) -> dict:
    """Eye at 1.6 m looking at the room's main piece, from a clear spot with line of sight."""
    grid: Grid = plan.grid
    ok = lambda p: grid.at(p[0], p[1]) == r.id
    its = [it for it in items if it["room"] == r.id and it["type"] != "rug"]
    main = max(its, key=lambda it: it["w"] * it["d"], default=None)
    tgt = (main["cx"], main["cy"]) if main else (r.cx, r.cy)

    def in_item(p):
        for it in its:
            sw = abs(math.sin(it["rot"])) > 0.5
            hw, hd = (it["d"] if sw else it["w"]) / 2 + 0.25, (it["w"] if sw else it["d"]) / 2 + 0.25
            if abs(p[0] - it["cx"]) < hw and abs(p[1] - it["cy"]) < hd:
                return True
        return False

    def seg_d(p, a, b):
        ab = (b[0] - a[0], b[1] - a[1])
        t = max(0.0, min(1.0, ((p[0] - a[0]) * ab[0] + (p[1] - a[1]) * ab[1]) / ((ab[0] ** 2 + ab[1] ** 2) or 1)))
        return math.hypot(p[0] - a[0] - ab[0] * t, p[1] - a[1] - ab[1] * t)

    def los(a, b):
        n = max(1, math.ceil(math.dist(a, b) / 0.05))
        return all(ok((a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n)) for k in range(n + 1))

    ring = [(0.4, 0), (-0.4, 0), (0, 0.4), (0, -0.4), (0.28, 0.28), (-0.28, 0.28), (0.28, -0.28), (-0.28, -0.28)]
    bx0, by0, bx1, by1 = r.bb
    ideal = min(4.2, max(2.2, math.hypot(bx1 - bx0, by1 - by0) * 0.6))
    best = None
    for y in np.arange(by0 + 0.4, by1 - 0.39, 0.2):
        for x in np.arange(bx0 + 0.4, bx1 - 0.39, 0.2):
            p = (float(x), float(y))
            if not ok(p) or not all(ok((p[0] + a, p[1] + b)) for a, b in ring) or in_item(p):
                continue
            if any(seg_d(p, d.hinge, d.open) < 0.75 or seg_d(p, d.hinge, d.closed) < 0.6 for d in plan.doors):
                continue
            if main and not los(p, tgt):
                continue
            dd = math.dist(p, tgt)
            s = -abs(dd - ideal) if main else dd
            if best is None or s > best[0]:
                best = (s, p)
    eye = best[1] if best else (r.cx, r.cy)
    return {"eye": [round(eye[0], 3), round(eye[1], 3), 1.6], "target": [round(tgt[0], 3), round(tgt[1], 3), 0.7]}
