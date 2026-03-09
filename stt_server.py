"""
Minimal OpenAI-compatible STT server using openai-whisper (PyTorch).
Works on ARM64/CUDA (DGX Spark) where ctranslate2 has no GPU wheels.

Endpoint: POST /v1/audio/transcriptions
Health:   GET /health
"""

import io
import os
import tempfile

import torch
import uvicorn
import whisper
from fastapi import FastAPI, File, Form, UploadFile
from fastapi.responses import JSONResponse

MODEL_SIZE = os.environ.get("WHISPER_MODEL", "large-v3-turbo")
DEVICE = os.environ.get("WHISPER_DEVICE", "cuda" if torch.cuda.is_available() else "cpu")

app = FastAPI(title="Whisper STT")
model = None


@app.on_event("startup")
def load_model():
    global model
    print(f"Loading Whisper model: {MODEL_SIZE} on {DEVICE}")
    model = whisper.load_model(MODEL_SIZE, device=DEVICE)
    print("Model loaded.")


@app.get("/health")
def health():
    return {"status": "ok", "model": MODEL_SIZE, "device": DEVICE}


@app.post("/v1/audio/transcriptions")
async def transcribe(
    file: UploadFile = File(...),
    model: str = Form(default="whisper-1"),
    language: str = Form(default=None),
    response_format: str = Form(default="json"),
):
    audio_bytes = await file.read()

    with tempfile.NamedTemporaryFile(suffix=".wav", delete=False) as tmp:
        tmp.write(audio_bytes)
        tmp_path = tmp.name

    try:
        whisper_model = globals()["model"]
        kwargs = {"fp16": DEVICE == "cuda"}
        if language:
            kwargs["language"] = language

        result = whisper_model.transcribe(tmp_path, **kwargs)
        text = result["text"].strip()
    finally:
        os.unlink(tmp_path)

    return JSONResponse({"text": text})


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "8090"))
    uvicorn.run(app, host="0.0.0.0", port=port)
