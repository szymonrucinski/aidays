#!/bin/bash
# =============================================================================
# Quick-run script for TensorRT-LLM on DGX Spark with Qwen3.5-4B-NVFP4
# Usage:
#   ./run.sh
# =============================================================================
set -euo pipefail

IMAGE_NAME="trtllm-dgx-spark:latest"
CONTAINER_NAME="trtllm-qwen3-8b"
MODEL="Qwen/Qwen3.5-4B"
PORT="${PORT:-8000}"

# Stop existing container if running
docker rm -f "$CONTAINER_NAME" 2>/dev/null || true

echo "Starting TensorRT-LLM server for $MODEL on DGX Spark..."
echo "API will be available at http://localhost:$PORT"
echo ""

docker run -d \
    --name "$CONTAINER_NAME" \
    --gpus all \
    --ipc=host \
    --shm-size=16g \
    -p "$PORT":8000 \
    -v hf-cache:/root/.cache/huggingface \
    -e NVIDIA_VISIBLE_DEVICES=all \
    -e NVIDIA_DRIVER_CAPABILITIES=compute,utility \
    ${HF_TOKEN:+-e HF_TOKEN="$HF_TOKEN"} \
    "$IMAGE_NAME" \
    serve \
    "$MODEL" \
    --host 0.0.0.0 \
    --port 8000 \
    --reasoning_parser qwen3 \
    --extra_llm_api_options /opt/trtllm_config.yaml \
    "$@"

echo ""
echo "Container started. Tailing logs (Ctrl+C to detach)..."
docker logs -f "$CONTAINER_NAME"
