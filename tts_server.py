"""
OpenAI-compatible TTS server using faster-qwen3-tts with CUDA graph acceleration.
Supports streaming: returns chunked PCM16 audio as it generates.

Endpoint: POST /v1/audio/speech
"""

import io
import os
import struct
import logging
import numpy as np
import soundfile as sf
from fastapi import FastAPI, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("tts-server")

app = FastAPI(title="Qwen3-TTS (faster)")

_model = None

MODEL_NAME = os.environ.get(
    "TTS_MODEL", "Qwen/Qwen3-TTS-12Hz-1.7B-CustomVoice"
)

SAMPLE_RATE = 24000


def get_model():
    global _model
    if _model is None:
        from faster_qwen3_tts import FasterQwen3TTS

        logger.info(f"Loading model: {MODEL_NAME}")
        _model = FasterQwen3TTS.from_pretrained(MODEL_NAME)
        logger.info("Model loaded and CUDA graphs captured.")
    return _model


class SpeechRequest(BaseModel):
    model: str = "qwen3-tts"
    input: str
    voice: str = "Vivian"
    language: str = "English"
    response_format: str = "wav"
    speed: float = 1.0
    stream: bool = False


def make_wav_header(sample_rate, num_channels=1, bits_per_sample=16):
    """Create a WAV header with unknown length (streaming)."""
    # Use 0xFFFFFFFF for unknown length
    data_size = 0xFFFFFFFF
    header = struct.pack(
        '<4sI4s4sIHHIIHH4sI',
        b'RIFF', data_size, b'WAVE',
        b'fmt ', 16, 1, num_channels,
        sample_rate, sample_rate * num_channels * bits_per_sample // 8,
        num_channels * bits_per_sample // 8, bits_per_sample,
        b'data', data_size,
    )
    return header


import re

def split_into_segments(text, max_chars=200):
    """Split text into sentence-sized segments so TTS doesn't truncate."""
    # Split on sentence boundaries
    parts = re.split(r'(?<=[.!?])\s+', text.strip())
    segments = []
    current = ""
    for part in parts:
        if current and len(current) + len(part) + 1 > max_chars:
            segments.append(current.strip())
            current = part
        else:
            current = (current + " " + part).strip() if current else part
    if current.strip():
        segments.append(current.strip())
    return segments if segments else [text]


def audio_stream_generator(req: SpeechRequest):
    """Yield WAV header then PCM16 chunks as they are generated.
    Splits long text into segments to avoid model truncation."""
    model = get_model()

    # Send WAV header first
    yield make_wav_header(SAMPLE_RATE)

    segments = split_into_segments(req.input)
    logger.info(f"TTS: {len(segments)} segment(s) for {len(req.input)} chars")

    for i, seg in enumerate(segments):
        logger.info(f"TTS segment {i+1}/{len(segments)}: '{seg[:60]}...' ({len(seg)} chars)")
        chunk_count = 0
        try:
            for audio_chunk, sr, info in model.generate_custom_voice_streaming(
                text=seg,
                language=req.language,
                speaker=req.voice.lower(),
                chunk_size=8,
            ):
                pcm = (np.clip(audio_chunk, -1.0, 1.0) * 32767).astype(np.int16)
                chunk_count += 1
                yield pcm.tobytes()
        except Exception as e:
            logger.error(f"TTS segment {i+1} failed after {chunk_count} chunks: {e}")
            break
        logger.info(f"TTS segment {i+1} done: {chunk_count} chunks")


@app.post("/v1/audio/speech")
async def create_speech(req: SpeechRequest):
    if not req.input or not req.input.strip():
        raise HTTPException(status_code=400, detail="Empty input text")

    if req.stream:
        return StreamingResponse(
            audio_stream_generator(req),
            media_type="audio/wav",
            headers={"Content-Disposition": "inline", "X-Streaming": "true"},
        )

    # Non-streaming: generate full audio then return
    model = get_model()
    try:
        audio_list, sr = model.generate_custom_voice(
            text=req.input,
            language=req.language,
            speaker=req.voice.lower(),
        )
    except Exception as e:
        logger.error(f"TTS generation failed: {e}")
        raise HTTPException(status_code=500, detail=str(e))

    buf = io.BytesIO()
    sf.write(buf, audio_list[0], sr, format="WAV")
    buf.seek(0)

    return StreamingResponse(
        buf,
        media_type="audio/wav",
        headers={"Content-Disposition": "inline"},
    )


@app.get("/health")
async def health():
    return {"status": "ok"}


if __name__ == "__main__":
    import uvicorn

    if os.environ.get("TTS_WARMUP_ON_START", "true").lower() == "true":
        logger.info("Warming up model...")
        get_model()
        logger.info("Warmup complete.")

    uvicorn.run(app, host="0.0.0.0", port=8091)
