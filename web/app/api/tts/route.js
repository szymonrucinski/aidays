const TTS_URL = process.env.TTS_URL || "http://localhost:8091";

export async function POST(req) {
  const { text, voice = "Vivian", language = "English" } = await req.json();

  const voiceName = voice.charAt(0).toUpperCase() + voice.slice(1).toLowerCase();

  const res = await fetch(`${TTS_URL}/v1/audio/speech`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "qwen3-tts",
      input: text,
      voice: voiceName,
      language,
      response_format: "wav",
      speed: 1.0,
      stream: true,
    }),
  });

  if (!res.ok) {
    const err = await res.text();
    return Response.json({ error: err }, { status: res.status });
  }

  return new Response(res.body, {
    headers: {
      "Content-Type": "audio/wav",
      "Content-Disposition": "inline",
      "Transfer-Encoding": "chunked",
    },
  });
}
