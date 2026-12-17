# AI Interior Design – CAD to 3D (PoC)

Upload a 2D floor plan (DXF, or DWG when the converter is installed). The app detects walls, doors, windows and rooms, places furniture by rules, and shows a 3D interior in four styles (Modern, Contemporary, Minimalist, Luxury). Geometry and layout stay identical across styles.

Internal R&D proof of concept, mTouch Labs.

## What works today

| Step | How | Status |
|---|---|---|
| Read CAD | `ezdxf` (DXF R12–2018, LINE / LWPOLYLINE / POLYLINE / ARC / TEXT / MTEXT / block INSERTs). DWG via ODA File Converter if installed | Working |
| Units | `$INSUNITS` header, otherwise guessed from drawing size; user can override | Working |
| Walls | Pairs parallel face lines 60–500 mm apart into wall rectangles. Uses a wall layer if one exists (`WALL`, `A-WALL`, …) | Working for double-line walls |
| Doors | Arcs of 60–120°, radius 0.5–1.4 m, next to a wall. Hinge, swing side and lintel derived | Working |
| Windows | Lines on a window/glazing layer, grouped per opening | Working |
| Rooms | Walls + doors + windows rasterised (0.1 m grid). Exterior flood fill, then each closed region is a room. Name/type from text labels, else guessed from area | Working |
| Furniture | Rules per room type: against a wall, inside the room, clear of door swings, with walking space in front | Working (rule-based, not AI yet) |
| 3D | three.js: cutaway dollhouse, top view, "step inside" camera per room, 4 styles | Working |
| Analysis report | Every element with its source (layer + entity handle), method, status (detected / calculated / inferred / uncertain / conflicting) and confidence. Room, wall, door and window schedules; columns, electrical, plumbing, ceiling (RCP notes, levels, outlines), finishes, existing furniture blocks, CAD layer and block inventory; missing information and in-drawing conflicts | Working (`backend/app/analysis.py`) |
| Review | Click any element to outline it on the original drawing; verify, reject (rejected doors/windows leave the 3D), correct (extracted value kept), report missing items, approve the plan. Stored per browser | Working |
| Assistant | Chat panel. Answers questions from the extracted data and edits the design (add, move, resize, rotate, recolour, remove, floors, paint, style) through size- and overlap-checked tools. Rule-based for now; an AI model plugs into the same tools later | Working (`backend/app/assistant.py`) |
| Photoreal AI render | – | Next phase |

Measured on the included sample (`backend/samples/sample_2bhk.dxf`) and a variant drawn with polylines, door blocks and MTEXT (`backend/tests/variant_polyline_blocks.dxf`): 7/7 rooms, 7/7 doors, 9/9 windows, room areas within 1% of true values. These are synthetic test plans; real architect files still need testing.

## Architecture

```
Browser (Next.js 14 + React + three.js)
   │  POST /api/plans (multipart: file, units)      GET /api/plans/sample
   ▼  (Next.js rewrites /api/* to the backend)
FastAPI (Python 3.11+)
   cad.py      load DXF/DWG → flat lines, arcs, texts (blocks exploded)
   detect.py   units → walls → doors → windows → room raster → labels/types
   furnish.py  rule-based layout + camera position per room
   pipeline.py → JSON scene: walls, doors, windows, rooms (floor rectangles), items, stats
```

The backend returns a plain JSON scene. The frontend only draws it. That keeps the 3D viewer swappable, and later lets the same JSON feed an AI render service.

## Run locally

Backend (Python 3.11+):

```bash
cd backend
python -m venv .venv && source .venv/bin/activate
pip install -r requirements.txt -r requirements-dev.txt
pytest -q                      # 5 tests
uvicorn app.main:app --reload --port 8000
```

Frontend (Node 18.18+ / 20):

```bash
cd frontend
npm install
npm run dev                    # http://localhost:3000 (proxies /api to :8000)
```

Set `BACKEND_URL` if the API is not on `http://localhost:8000`.

Or both with Docker:

```bash
docker compose up --build      # web on :3000, api on :8000
```

### DWG support

DWG is proprietary. The backend converts it with the free **ODA File Converter** (https://www.opendesign.com/guestfiles/oda_file_converter) through `ezdxf.addons.odafc`. Install it on the server, otherwise DWG uploads return a clear error asking for DXF. Check ODA's licence terms before commercial use.

## Deploy (demo)

1. **Backend on Render:** New → Blueprint → pick this repo. `render.yaml` builds `backend/Dockerfile` on the free plan. Copy the service URL (e.g. `https://interior-ai-api.onrender.com`). The free plan sleeps when idle; the first request after that takes ~30 s.
2. **Frontend on Vercel:** import the repo, set **Root Directory** to `frontend`, add env var `BACKEND_URL` = the Render URL, deploy.

## API

`POST /api/plans` – form fields `file` (.dxf/.dwg, ≤ 30 MB) and `units` (`auto|mm|cm|m|in|ft`). Returns the scene JSON (see `frontend/lib/types.ts`). Errors: 415 wrong type, 413 too large, 422 drawing not usable (message says why).

`GET /api/plans/sample?units=auto` – same output for the bundled sample (`samples/sample_2bhk_full.dxf`: the 2BHK plus column, electrical, plumbing and ceiling layers, built by `scripts/make_full_sample.py`). The web app no longer loads it: users start by dropping or choosing their own DXF. The endpoint stays for tests and demos.

`POST /api/chat` – JSON `{message, rooms, design, analysis, catalog, floors, paints, style, roomId, selected}`. Returns `{reply, design|null, style, changes, highlight, engine}`. The design is only changed when every check passes.

`GET /api/health`.

## Drawing requirements (current limits)

- Walls drawn as two parallel lines (not single centre lines, not hatches only).
- Doors drawn with a swing arc. Windows on a layer whose name contains WIN/WINDOW/GLAZ.
- Each room closed by walls, doors and windows. A gap (e.g. an opening with no door) joins two spaces into one room.
- Room names as TEXT/MTEXT inside the room give the best results; otherwise the type is guessed from area.
- Curved walls are approximated; bulges in polylines are drawn straight.

## Next steps

1. Test on 20–30 real DWG/DXF files from projects and record detection accuracy per element.
2. ML fallback for messy drawings (symbol spotting trained on FloorPlanCAD).
3. Photoreal render: export depth/segmentation maps from the 3D scene → ControlNet + Flux/SDXL, one pass per style.
4. Real furniture catalogue (GLB models) and BOQ/cost per style.
5. Editing: move/replace furniture and regenerate a single room.
