const LLM_URL = process.env.LLM_URL || "http://localhost:8001";

export async function POST(req) {
  const { messages } = await req.json();

  const res = await fetch(`${LLM_URL}/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: "Qwen/Qwen3.5-4B",
      messages,
      max_tokens: 100,
      temperature: 0.7,
      frequency_penalty: 1.0,
      stream: true,
      chat_template_kwargs: { enable_thinking: false },
    }),
  });

  if (!res.ok) {
    const err = await res.text();
    return Response.json({ error: err }, { status: res.status });
  }

  // Stream the response through
  return new Response(res.body, {
    headers: { "Content-Type": "text/event-stream" },
  });
}
