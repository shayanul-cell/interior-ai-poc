"""End-to-end: CAD file -> JSON scene description the frontend renders."""
from __future__ import annotations

import logging
import time
from pathlib import Path

import numpy as np

from .analysis import analyse
from .cad import extract, load_document
from .detect import Plan, Room, interpret
from .furnish import furnish, room_camera

log = logging.getLogger(__name__)


def _runs(mask: np.ndarray, x0: float, y0: float, g: float, pad: float) -> list[list[float]]:
    """Merge a cell mask into row-run rectangles [xa, ya, xb, yb] (metres), padded so floors tuck under walls."""
    out = []
    for j in range(mask.shape[0]):
        row = mask[j]
        if not row.any():
            continue
        d = np.diff(np.concatenate(([0], row.astype(np.int8), [0])))
        starts, ends = np.nonzero(d == 1)[0], np.nonzero(d == -1)[0] - 1
        for a, b in zip(starts, ends):
            out.append([round(float(x0 + a * g - pad), 3), round(float(y0 + j * g - pad), 3), round(float(x0 + (b + 1) * g + pad), 3), round(float(y0 + (j + 1) * g + pad), 3)])
    return out


def _room_json(plan: Plan, r: Room, cams) -> dict:
    g = plan.grid
    return {
        "id": r.id, "name": r.name, "type": r.type, "typeGuessed": r.guess, "label": r.label,
        "area": round(float(r.area), 2), "size": [round(float(r.size[0]), 2), round(float(r.size[1]), 2)],
        "center": [round(float(r.cx), 3), round(float(r.cy), 3)], "bbox": [round(float(v), 3) for v in r.bb],
        "floor": _runs(g.C == r.id, g.x0, g.y0, g.g, 0.08),
        "camera": cams[r.id],
    }


def process(path: Path, units: str = "auto", name: str | None = None) -> dict:
    t0 = time.perf_counter()
    doc = load_document(path)
    raw = extract(doc)
    plan = interpret(raw, units)
    try:
        items = furnish(plan)
    except Exception:  # furniture is a bonus: never lose the plan over it
        log.exception("furnish failed")
        items = []
        plan.warnings.append("Furniture could not be placed in this plan.")
    cams = {}
    for r in plan.rooms:
        try:
            cams[r.id] = room_camera(plan, r, items)
        except Exception:
            cams[r.id] = {"eye": [round(r.cx, 3), round(r.cy, 3), 1.6], "target": [round(r.cx + 1, 3), round(r.cy, 3), 0.7]}
    g = plan.grid
    building = (g.C != -2)
    try:
        report = analyse(raw, plan)
    except Exception:  # the report is extra: never lose the plan over it
        log.exception("analysis failed")
        report = None
        plan.warnings.append("The detailed analysis could not be built for this drawing.")
    return {
        "analysis": report,
        "file": name or path.name,
        "units": {"unit": plan.unit, "source": plan.unit_source},
        "size": [round(plan.size[0], 2), round(plan.size[1], 2)],
        "walls": [w.as_dict() for w in plan.walls],
        "doors": [{"hinge": list(map(lambda v: round(v, 4), d.hinge)), "closed": [round(v, 4) for v in d.closed],
                   "open": [round(v, 4) for v in d.open], "width": round(d.r, 3), "lintel": d.lintel.as_dict()} for d in plan.doors],
        "windows": [w.as_dict() for w in plan.windows],
        "rooms": [_room_json(plan, r, cams) for r in plan.rooms],
        "slab": _runs(building, g.x0, g.y0, g.g, 0.0),
        "items": [{k: (round(v, 4) if isinstance(v, float) else v) for k, v in it.items()} for it in items],
        "warnings": plan.warnings,
        "stats": {"walls": len(plan.walls), "doors": len(plan.doors), "windows": len(plan.windows), "rooms": len(plan.rooms),
                  "items": len(items), "ms": round((time.perf_counter() - t0) * 1000)},
    }
