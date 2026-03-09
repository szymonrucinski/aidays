#!/bin/bash
# Test the vLLM OpenAI-compatible API
PORT="${PORT:-8000}"
BASE_URL="http://localhost:$PORT"

echo "=== Health Check ==="
curl -s "$BASE_URL/health" && echo " OK" || echo " FAIL"

echo ""
echo "=== Available Models ==="
curl -s "$BASE_URL/v1/models" | python3 -m json.tool 2>/dev/null || \
    curl -s "$BASE_URL/v1/models"

echo ""
echo "=== Chat Completion Test ==="
curl -s "$BASE_URL/v1/chat/completions" \
    -H "Content-Type: application/json" \
    -d '{
        "model": "Qwen/Qwen3.5-4B",
        "messages": [
            {"role": "user", "content": "What is 25 * 37? Think step by step."}
        ],
        "max_tokens": 512,
        "temperature": 0.7
    }' | python3 -m json.tool 2>/dev/null || echo "Server may still be loading..."
