import { spawn } from "child_process";

const STT_URL = process.env.STT_URL || "http://localhost:8090";

/**
 * Convert audio buffer to WAV using ffmpeg.
 * Accepts any format ffmpeg understands (webm, ogg, mp4, etc).
 */
function convertToWav(inputBuffer) {
  return new Promise((resolve, reject) => {
    const ff = spawn("ffmpeg", [
      "-i", "pipe:0",       // read from stdin
      "-ar", "16000",       // 16 kHz sample rate (Whisper expects this)
      "-ac", "1",           // mono
      "-f", "wav",          // output format
      "pipe:1",             // write to stdout
    ], { stdio: ["pipe", "pipe", "pipe"] });

    const chunks = [];
    ff.stdout.on("data", (chunk) => chunks.push(chunk));

    let stderr = "";
    ff.stderr.on("data", (d) => { stderr += d.toString(); });

    ff.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`ffmpeg exited with code ${code}: ${stderr}`));
      } else {
        resolve(Buffer.concat(chunks));
      }
    });

    ff.on("error", reject);
    ff.stdin.write(inputBuffer);
    ff.stdin.end();
  });
}

export async function POST(req) {
  const formData = await req.formData();
  const audio = formData.get("file");
  if (!audio) return Response.json({ error: "No audio file" }, { status: 400 });

  try {
    // Convert whatever the browser sent (webm/ogg/mp4) to 16kHz mono WAV
    const inputBytes = Buffer.from(await audio.arrayBuffer());
    const wavBuffer = await convertToWav(inputBytes);

    const body = new FormData();
    body.append("file", new Blob([wavBuffer], { type: "audio/wav" }), "audio.wav");
    body.append("model", "openai/whisper-large-v3-turbo");

    const res = await fetch(`${STT_URL}/v1/audio/transcriptions`, {
      method: "POST",
      body,
    });

    if (!res.ok) {
      const err = await res.text();
      return Response.json({ error: err }, { status: res.status });
    }

    return Response.json(await res.json());
  } catch (e) {
    console.error("STT route error:", e);
    return Response.json({ error: e.message }, { status: 500 });
  }
}
