"""FastAPI service: upload a floor plan, get back a furnished 3D scene description."""
from __future__ import annotations

import logging
import os
import tempfile
from pathlib import Path

from fastapi import Body, FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

from .assistant import interpret
from .cad import CadError
from .pipeline import process

log = logging.getLogger(__name__)
SAMPLES = Path(__file__).resolve().parent.parent / "samples"
MAX_BYTES = 30 * 1024 * 1024
UNITS = {"auto", "mm", "cm", "m", "in", "ft"}

app = FastAPI(title="AI Interior PoC API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.getenv("CORS_ORIGINS", "http://localhost:3000").split(","),
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
def health():
    return {"ok": True}


@app.post("/api/plans")
async def create_plan(file: UploadFile = File(...), units: str = Form("auto")):
    if units not in UNITS:
        raise HTTPException(422, f"units must be one of {sorted(UNITS)}")
    suffix = Path(file.filename or "").suffix.lower()
    if suffix not in (".dxf", ".dwg"):
        raise HTTPException(415, "Please upload a .dxf or .dwg file.")
    data = await file.read()
    if len(data) > MAX_BYTES:
        raise HTTPException(413, "File is larger than 30 MB. Remove extra drawings and try again.")
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / f"upload{suffix}"
        path.write_bytes(data)
        try:
            return process(path, units, name=file.filename)
        except CadError as exc:
            raise HTTPException(422, str(exc)) from exc
        except MemoryError as exc:
            raise HTTPException(422, "This drawing is too large for the demo server. Remove extra sheets and try again.") from exc
        except Exception as exc:  # never a bare 500: tell the user what happened
            log.exception("could not process %s", file.filename)
            raise HTTPException(422, "This drawing could not be read as a floor plan. "
                                     f"Try another DXF, or set the drawing units by hand. ({type(exc).__name__})") from exc


@app.get("/api/plans/sample")
def sample_plan(units: str = "auto"):
    if units not in UNITS:
        raise HTTPException(422, f"units must be one of {sorted(UNITS)}")
    return process(SAMPLES / "sample_2bhk_full.dxf", units, name="Sample 2BHK (made-up plan, 12 × 9 m)")


@app.post("/api/chat")
def chat(ctx: dict = Body(...)):
    """Design assistant. Rule-based for now; the same design tools will serve an AI model later."""
    if not isinstance(ctx.get("message"), str) or not ctx["message"].strip():
        raise HTTPException(422, "Type a message.")
    if not isinstance(ctx.get("rooms"), list) or not isinstance(ctx.get("design"), dict):
        raise HTTPException(422, "Open a plan first.")
    try:
        return interpret(ctx)
    except Exception as exc:
        log.exception("chat failed")
        raise HTTPException(422, f"Sorry, I couldn't process that ({type(exc).__name__}). Try a shorter request.") from exc
