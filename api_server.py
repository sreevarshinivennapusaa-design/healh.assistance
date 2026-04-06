"""
FastAPI server: serves the web dashboard and AI health endpoints.
Run: uvicorn api_server:app --reload --host 127.0.0.1 --port 8000

Optional: put Firebase web keys in ``.env`` or ``health.env`` (see ``env.example``)
so ``/api/firebase-config`` serves them to the browser (public keys only).
"""

from __future__ import annotations

import os
import smtplib
import ssl
from email.message import EmailMessage
from pathlib import Path
from typing import Any, Literal

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from health_core import (
    LANGUAGE_CODES,
    build_wellness_suggestion_list,
    compute_daily_health_score,
    score_band,
    smart_assistant_reply,
    translate_text,
)

try:
    from dotenv import load_dotenv

    _root = Path(__file__).resolve().parent
    # Default python-dotenv only reads ".env"; also load "health.env" if you use that name.
    load_dotenv(_root / ".env")
    load_dotenv(_root / "health.env", override=True)
except ImportError:
    pass
def _web_ui_dir() -> Path:
    """Resolve folder containing index.html (supports ``Web`` or ``web``)."""
    base = Path(__file__).resolve().parent
    for name in ("Web", "web"):
        d = base / name
        if (d / "index.html").is_file():
            return d
    return base / "web"


WEB_DIR = _web_ui_dir()

app = FastAPI(title="AI Health Assistant", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class HealthRequest(BaseModel):
    query: str = Field(..., min_length=1, max_length=4000)
    language: str = Field(default="English")
    # Kept for compatibility; all actions use the same smart router.
    action: str = Field(default="assistant")


class HealthResponse(BaseModel):
    message: str
    action: str
    language: str


class WellnessRequest(BaseModel):
    sleep_hours: float = Field(ge=0, le=24)
    water_glasses: float = Field(ge=0, le=40)
    steps: int = Field(ge=0, le=200_000)
    mood: Literal["great", "ok", "low", "anxious"] | None = None
    temperature_c: float | None = Field(default=None, ge=-60, le=60)
    mode: Literal["general", "student", "fitness", "weight_loss"] = "general"
    local_hour: int | None = Field(default=None, ge=0, le=23)


class WellnessResponse(BaseModel):
    score: int
    band: str
    label: str
    suggestions: list[str]


class EmailReportRequest(BaseModel):
    email: str
    date: str
    score: int
    band: str
    label: str
    sleepHours: float
    waterGlasses: float
    steps: int
    mood: str | None
    mode: str
    suggestions: list[str]


@app.get("/api/health-check")
def health_check():
    return {"status": "ok"}


@app.get("/api/firebase-config")
def firebase_config() -> dict[str, Any]:
    """Public Firebase web SDK options (safe to expose in the browser)."""
    api_key = os.environ.get("FIREBASE_API_KEY", "").strip()
    if not api_key:
        return {"configured": False, "firebase": None}
    return {
        "configured": True,
        "firebase": {
            "apiKey": api_key,
            "authDomain": os.environ.get("FIREBASE_AUTH_DOMAIN", "").strip(),
            "projectId": os.environ.get("FIREBASE_PROJECT_ID", "").strip(),
            "storageBucket": os.environ.get("FIREBASE_STORAGE_BUCKET", "").strip(),
            "messagingSenderId": os.environ.get("FIREBASE_MESSAGING_SENDER_ID", "").strip(),
            "appId": os.environ.get("FIREBASE_APP_ID", "").strip(),
        },
    }


def _smtp_send(to_email: str, subject: str, body_text: str) -> None:
    host = os.environ.get("EMAIL_SMTP_HOST", "").strip()
    port_s = os.environ.get("EMAIL_SMTP_PORT", "587").strip()
    username = os.environ.get("EMAIL_USERNAME", "").strip()
    password = os.environ.get("EMAIL_PASSWORD", "")
    from_email = os.environ.get("EMAIL_FROM", "").strip()
    use_tls = os.environ.get("EMAIL_USE_TLS", "true").strip().lower() in {
        "1",
        "true",
        "yes",
        "y",
        "t",
    }

    if not host or not from_email or not username or not password:
        raise RuntimeError(
            "SMTP email not configured. Set EMAIL_SMTP_HOST, EMAIL_SMTP_PORT, EMAIL_USERNAME, EMAIL_PASSWORD, EMAIL_FROM."
        )

    port = int(port_s)

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = from_email
    msg["To"] = to_email
    msg.set_content(body_text)

    if use_tls:
        context = ssl.create_default_context()
        with smtplib.SMTP(host, port, timeout=20) as server:
            server.ehlo()
            server.starttls(context=context)
            server.ehlo()
            server.login(username, password)
            server.send_message(msg)
    else:
        with smtplib.SMTP(host, port, timeout=20) as server:
            server.login(username, password)
            server.send_message(msg)


@app.post("/api/send-report")
def send_report(body: EmailReportRequest):
    if not body.email:
        raise HTTPException(status_code=400, detail="Missing email.")

    subject = f"Your AI Health Assistant report ({body.date})"
    suggestions_preview = "\n".join([f"- {s}" for s in (body.suggestions or [])][:12])
    mood_txt = body.mood or "N/A"

    body_text = (
        f"AI Health Assistant — Daily Care\n"
        f"Date: {body.date}\n\n"
        f"Score: {body.score} ({body.band} - {body.label})\n"
        f"Mode: {body.mode}\n"
        f"Sleep: {body.sleepHours} hours\n"
        f"Water: {body.waterGlasses} glasses\n"
        f"Steps: {body.steps}\n"
        f"Mood: {mood_txt}\n\n"
        f"Suggestions for today:\n"
        f"{suggestions_preview if suggestions_preview else '- No suggestions yet.'}\n\n"
        f"Note: educational wellness support only, not medical advice."
    )

    try:
        _smtp_send(body.email, subject, body_text)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e)) from e

    return {"status": "sent"}


@app.post("/api/health", response_model=HealthResponse)
def health_endpoint(body: HealthRequest):
    lang = body.language if body.language in LANGUAGE_CODES else "English"
    code = LANGUAGE_CODES[lang]

    try:
        raw = smart_assistant_reply(body.query)
        message = translate_text(raw, dest_language=code)
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e)) from e

    return HealthResponse(message=message, action=body.action, language=lang)


@app.post("/api/wellness/score", response_model=WellnessResponse)
def wellness_score(body: WellnessRequest):
    score = compute_daily_health_score(
        body.sleep_hours,
        body.water_glasses,
        body.steps,
        body.mood,
    )
    band, label = score_band(score)
    suggestions = build_wellness_suggestion_list(
        body.sleep_hours,
        body.water_glasses,
        body.steps,
        body.mood,
        temperature_c=body.temperature_c,
        mode=body.mode,
        local_hour=body.local_hour,
    )
    seen: set[str] = set()
    uniq: list[str] = []
    for s in suggestions:
        if s not in seen:
            seen.add(s)
            uniq.append(s)
    return WellnessResponse(score=score, band=band, label=label, suggestions=uniq[:10])


@app.get("/")
def serve_index():
    index = WEB_DIR / "index.html"
    if not index.is_file():
        raise HTTPException(status_code=503, detail="Web UI missing")
    return FileResponse(index)


if WEB_DIR.is_dir():
    app.mount("/assets", StaticFiles(directory=str(WEB_DIR)), name="assets")
