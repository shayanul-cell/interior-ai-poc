"""Analysis report and design assistant on the full sample (columns, electrical, plumbing, ceiling layers)."""
from pathlib import Path

from fastapi.testclient import TestClient

from app.assistant import interpret
from app.main import app
from app.pipeline import process

FULL = Path(__file__).parent.parent / "samples" / "sample_2bhk_full.dxf"
PLAIN = Path(__file__).parent.parent / "samples" / "sample_2bhk.dxf"


def test_extra_layers_do_not_change_detection():
    a, b = process(FULL), process(PLAIN)
    assert a["stats"]["rooms"] == b["stats"]["rooms"] == 7
    assert (a["stats"]["doors"], a["stats"]["windows"]) == (b["stats"]["doors"], b["stats"]["windows"])
    assert sorted(r["name"] for r in a["rooms"]) == sorted(r["name"] for r in b["rooms"])
    assert a["size"] == b["size"] == [12.0, 9.0]


def test_full_sample_report():
    a = process(FULL)["analysis"]
    assert len(a["columns"]) == 8
    assert len(a["electrical"]) == 43 and all(e["room"] for e in a["electrical"])
    types = {e["type"] for e in a["electrical"]}
    assert {"Light point", "Downlight", "Ceiling fan", "Socket", "Switch board", "AC point", "Exhaust fan"} <= types
    plumb = {(e["type"], e["roomName"]) for e in a["plumbing"]}
    assert ("Kitchen sink", "Kitchen") in plumb and ("WC", "Toilet") in plumb
    fc = [c for c in a["ceiling"] if c["type"] == "False ceiling"]
    assert {c["level"] for c in fc} == {2.85, 2.7}
    s = {x["label"]: x for x in a["summary"]}
    assert s["Drawing scale"]["value"] == "1:100" and s["North direction"]["status"] == "detected"
    assert s["Ceiling height"]["value"] == "3.00 m"
    rooms = {r["name"]: r for r in a["rooms"]}
    assert rooms["Living / Dining"]["falseCeiling"] == 2.85
    assert rooms["Kitchen"]["plumbing"] == {"Kitchen sink": 1}


def test_every_element_is_traceable():
    a = process(FULL)["analysis"]
    for key in ("doors", "windows", "walls", "columns", "electrical", "plumbing", "ceiling"):
        for e in a[key]:
            assert e["layer"] and e["handle"], (key, e["id"])
            assert e["status"] in ("detected", "calculated", "inferred", "uncertain", "conflicting")
            assert 0 < e["confidence"] <= 1


def test_plain_plan_reports_what_is_missing():
    a = process(PLAIN)["analysis"]
    missing = {m["item"] for m in a["missing"]}
    assert {"Electrical layout", "Plumbing layout", "Ceiling / reflected ceiling plan", "Columns", "Ceiling heights"} <= missing
    assert not a["ceiling"] and not a["electrical"]


def _ctx(out, message, design=None):
    items = [{**it, "id": i + 1} for i, it in enumerate(out["items"])]
    an = {k: v for k, v in out["analysis"].items() if k != "drawing"}
    cat = [{"type": "tv", "label": "TV unit", "w": 1.8, "d": 0.45}, {"type": "plant", "label": "Plant", "w": 0.45, "d": 0.45},
           {"type": "bed", "label": "King bed", "w": 1.9, "d": 2.1}]
    return {"message": message, "rooms": out["rooms"], "design": design or {"items": items, "rooms": {}}, "analysis": an, "catalog": cat,
            "floors": [{"name": "Walnut", "kind": "wood", "color": "#7a5034"}], "paints": [{"name": "Sage", "color": "#b7c4ad"}]}


def test_chat_answers_from_extracted_data():
    out = process(FULL)
    r = interpret(_ctx(out, "How many windows are present?"))
    assert "**9** windows" in r["reply"] and r["design"] is None
    r = interpret(_ctx(out, "Is a false ceiling shown?"))
    assert "+2850" in r["reply"]
    r = interpret(_ctx(process(PLAIN), "Is a false ceiling shown?"))
    assert "No ceiling information" in r["reply"]


def test_chat_edits_are_checked():
    out = process(FULL)
    r = interpret(_ctx(out, "Change the TV unit to a marble finish and introduce warm cove lighting"))
    tv = next(i for i in r["design"]["items"] if i["type"] == "tv")
    assert tv["color"] == "#efece6" and "not in the 3D model yet" in r["reply"]
    r = interpret(_ctx(out, "add a king bed to the study"))
    assert r["design"] is None and "does not fit" in r["reply"]
    r = interpret(_ctx(out, "paint the master bedroom sage and walnut floor in the living room"))
    rooms = {r_["name"]: r_["id"] for r_ in out["rooms"]}
    fin = r["design"]["rooms"]
    assert fin[str(rooms["Master Bedroom"])]["wall"] == "#b7c4ad"
    assert fin[str(rooms["Living / Dining"])]["floor"]["name"] == "Walnut"


def test_chat_endpoint():
    out = process(FULL)
    c = TestClient(app)
    res = c.post("/api/chat", json=_ctx(out, "add a plant to bedroom 2"))
    assert res.status_code == 200
    body = res.json()
    assert body["engine"] == "rules" and len(body["design"]["items"]) == len(out["items"]) + 1
    assert c.post("/api/chat", json={"message": ""}).status_code == 422
