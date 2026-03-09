#!/usr/bin/env python3
"""
Voice Pipeline: Speech → Text → LLM → Speech
==============================================
Talk to Qwen3-8B-Instruct and hear the response via Qwen3-TTS.

Services required (docker compose up):
  - STT  @ localhost:8090  (Whisper - speech to text)
  - LLM  @ localhost:8001  (Qwen3-8B-Instruct-FP8 via TensorRT-LLM)
  - TTS  @ localhost:8091  (Qwen3-TTS - text to speech)

Usage:
  python voice_pipeline.py                    # record from mic
  python voice_pipeline.py --input audio.wav  # from file
"""

import argparse
import io
import sys
import tempfile
import wave

import httpx

STT_URL = "http://localhost:8090"
LLM_URL = "http://localhost:8001"
TTS_URL = "http://localhost:8091"

TTS_VOICE = "ryan"  # Options: vivian, serena, ryan, aiden, dylan, etc.
TTS_LANG = "Auto"


def record_audio(duration: int = 5, sample_rate: int = 16000) -> bytes:
    """Record audio from microphone. Returns WAV bytes."""
    try:
        import sounddevice as sd
    except ImportError:
        print("pip install sounddevice numpy")
        sys.exit(1)

    import numpy as np

    print(f"Recording for {duration}s... Speak now!")
    audio = sd.rec(int(duration * sample_rate), samplerate=sample_rate,
                   channels=1, dtype="int16")
    sd.wait()
    print("Recording done.")

    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(audio.tobytes())
    return buf.getvalue()


def speech_to_text(audio_bytes: bytes) -> str:
    """STT: Send audio to Whisper, get transcription."""
    print("[STT] Transcribing audio...")
    resp = httpx.post(
        f"{STT_URL}/v1/audio/transcriptions",
        files={"file": ("audio.wav", audio_bytes, "audio/wav")},
        data={"model": "Systran/faster-whisper-large-v3-turbo"},
        timeout=60.0,
    )
    resp.raise_for_status()
    text = resp.json().get("text", "").strip()
    print(f"[STT] You said: {text}")
    return text


def text_to_llm(user_text: str, history: list) -> str:
    """LLM: Send text to Qwen3.5-9B, get response."""
    print("[LLM] Thinking...")
    history.append({"role": "user", "content": user_text})

    resp = httpx.post(
        f"{LLM_URL}/v1/chat/completions",
        json={
            "model": "Qwen/Qwen3.5-4B",
            "messages": history,
            "max_tokens": 512,
            "temperature": 0.7,
            "frequency_penalty": 0.6,
            "chat_template_kwargs": {"enable_thinking": False},
        },
        timeout=120.0,
    )
    resp.raise_for_status()
    reply = resp.json()["choices"][0]["message"]["content"].strip()

    history.append({"role": "assistant", "content": reply})
    print(f"[LLM] Response: {reply}")
    return reply


def text_to_speech(text: str, output_path: str = "response.wav"):
    """TTS: Send text to Qwen3-TTS, save audio."""
    print(f"[TTS] Generating speech (voice={TTS_VOICE})...")
    resp = httpx.post(
        f"{TTS_URL}/v1/audio/speech",
        json={
            "model": "qwen3-tts",
            "input": text,
            "voice": TTS_VOICE.capitalize(),
            "language": TTS_LANG,
            "response_format": "wav",
            "speed": 1.0,
        },
        timeout=300.0,
    )
    resp.raise_for_status()

    with open(output_path, "wb") as f:
        f.write(resp.content)
    print(f"[TTS] Audio saved to {output_path}")
    return output_path


def play_audio(path: str):
    """Play audio file."""
    try:
        import sounddevice as sd
        import soundfile as sf

        data, sr = sf.read(path)
        sd.play(data, sr)
        sd.wait()
    except ImportError:
        print(f"(Install sounddevice+soundfile to auto-play, or open {path})")


def main():
    parser = argparse.ArgumentParser(description="Voice Pipeline: Speech→LLM→Speech")
    parser.add_argument("--input", "-i", help="Input WAV file (default: record from mic)")
    parser.add_argument("--duration", "-d", type=int, default=5,
                        help="Recording duration in seconds (default: 5)")
    parser.add_argument("--voice", "-v", default="ryan",
                        help="TTS voice: vivian, serena, ryan, aiden, dylan, etc.")
    parser.add_argument("--loop", action="store_true", help="Continuous conversation mode")
    parser.add_argument("--output", "-o", default="response.wav", help="Output WAV path")
    args = parser.parse_args()

    global TTS_VOICE
    TTS_VOICE = args.voice

    history = [
        {"role": "system", "content": (
            "You are a helpful voice assistant. Keep responses concise and "
            "conversational — they will be spoken aloud via TTS. "
            "Avoid long lists, code blocks, or markdown formatting."
        )}
    ]

    turn = 0
    while True:
        turn += 1
        print(f"\n{'='*50}")
        print(f"Turn {turn}")
        print(f"{'='*50}")

        # 1. Get audio
        if args.input and turn == 1:
            with open(args.input, "rb") as f:
                audio_bytes = f.read()
        else:
            audio_bytes = record_audio(duration=args.duration)

        # 2. Speech → Text
        user_text = speech_to_text(audio_bytes)
        if not user_text:
            print("(No speech detected, try again)")
            continue

        # 3. Text → LLM
        reply = text_to_llm(user_text, history)

        # 4. LLM → Speech
        out = args.output if not args.loop else f"response_{turn}.wav"
        audio_path = text_to_speech(reply, output_path=out)

        # 5. Play response
        play_audio(audio_path)

        if not args.loop:
            break

    print("\nDone!")


if __name__ == "__main__":
    main()
