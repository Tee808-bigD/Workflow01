"""
main.py — FastAPI app
WebSocket /ws/research streams agent events in real time
Supports Human-in-the-Loop: pauses after Planner for sub-task editing.
"""

import json
import os
from dotenv import load_dotenv

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from agents import config_status, run_planner, run_research

load_dotenv()

app = FastAPI(title="Research Swarm API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=[os.getenv("CORS_ORIGIN", "http://localhost:5173")],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/")
async def root():
    return {
        "name": "Research Swarm API",
        "status": "ok",
        "endpoints": {
            "health": "/health",
            "config": "/config",
            "websocket": "/ws/research",
            "docs": "/docs",
        },
        "message": "Use the React app for the UI and connect to /ws/research for live runs.",
    }


@app.get("/health")
async def health():
    config = config_status()
    return {"status": "ok" if config["ok"] else "config_error", "config": config}


@app.get("/config")
async def config():
    return config_status()


@app.websocket("/ws/research")
async def research_ws(websocket: WebSocket):
    """
    Client sends: { "question": "..." }
    Server streams: agent event dicts as JSON lines
    Supports HITL: after Planner, sends pause event and waits for
    { "action": "continue", "subtasks": [...] } from client.
    """
    await websocket.accept()

    try:
        raw = await websocket.receive_text()
        payload = json.loads(raw)
        question = payload.get("question", "").strip()

        if not question:
            await websocket.send_json({"agent": "system", "status": "error", "message": "No question provided"})
            await websocket.close()
            return

        config = config_status()
        if not config["ok"]:
            await websocket.send_json({"agent": "system", "status": "error", "message": "; ".join(config["issues"])})
            await websocket.close()
            return

        # Phase 1: Run Planner
        async for event in run_planner(question):
            await websocket.send_json(event)

        # Phase 2: Wait for user to edit sub-tasks and continue
        try:
            raw = await websocket.receive_text()
            payload = json.loads(raw)
        except Exception:
            await websocket.send_json({"agent": "system", "status": "error", "message": "Invalid response from client"})
            await websocket.close()
            return

        if payload.get("action") != "continue":
            await websocket.send_json({"agent": "system", "status": "error", "message": "Expected 'continue' action"})
            await websocket.close()
            return

        subtasks = payload.get("subtasks", [])
        if not subtasks:
            await websocket.send_json({"agent": "system", "status": "error", "message": "No sub-tasks provided"})
            await websocket.close()
            return

        # Phase 3: Run Researcher + Synthesizer with edited sub-tasks
        async for event in run_research(question, subtasks):
            await websocket.send_json(event)

    except WebSocketDisconnect:
        pass
    except Exception as e:
        try:
            await websocket.send_json({"agent": "system", "status": "error", "message": str(e)})
        except Exception:
            pass
    finally:
        try:
            await websocket.close()
        except Exception:
            pass
