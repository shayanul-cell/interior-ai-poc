from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.pipeline import process

HERE = Path(__file__).parent
SAMPLE = HERE.parent / "samples" / "sample_2bhk.dxf"
VARIANT = HERE / "variant_polyline_blocks.dxf"

# Ground truth for the sample plan (interior areas in m²)
EXPECTED = {"Kitchen": 9.27, "Study": 4.77, "Master Bedroom": 17.49, "Bedroom 2": 12.57}


@pytest.mark.parametrize("path", [SAMPLE, VARIANT], ids=["lines", "polylines+blocks+mtext"])
def test_detects_all_elements(path):
    out = process(path)
    s = out["stats"]
    assert (s["doors"], s["windows"], s["rooms"]) == (7, 9, 7)
    assert out["units"]["unit"] == "mm"
    names = sorted(r["name"] for r in out["rooms"])
    assert names == sorted(["Living / Dining", "Kitchen", "Toilet", "Toilet", "Master Bedroom", "Bedroom 2", "Study"])


def test_areas_close_to_truth():
    rooms = {r["name"]: r for r in process(SAMPLE)["rooms"]}
    for name, area in EXPECTED.items():
        assert abs(rooms[name]["area"] - area) / area < 0.03, (name, rooms[name]["area"], area)


def test_every_room_gets_furniture_and_camera():
    out = process(SAMPLE)
    furnished = {it["room"] for it in out["items"]}
    for r in out["rooms"]:
        assert r["id"] in furnished, r["name"]
        assert len(r["camera"]["eye"]) == 3


def test_api_sample_and_upload():
    c = TestClient(app)
    assert c.get("/api/health").json() == {"ok": True}
    assert c.get("/api/plans/sample").json()["stats"]["rooms"] == 7
    with open(SAMPLE, "rb") as f:
        r = c.post("/api/plans", files={"file": ("plan.dxf", f, "application/dxf")}, data={"units": "auto"})
    assert r.status_code == 200 and r.json()["file"] == "plan.dxf"
    bad = c.post("/api/plans", files={"file": ("plan.pdf", b"x", "application/pdf")})
    assert bad.status_code == 415
