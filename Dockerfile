# =============================================================================
# TensorRT-LLM Docker Image for NVIDIA DGX Spark (GB10 / SM121 / ARM64 Blackwell)
# Optimized for: AxionML/Qwen3.5-4B-NVFP4 (FP4 quantized)
#
# Uses trtllm-serve for OpenAI-compatible inference
# =============================================================================

FROM nvcr.io/nvidia/tensorrt-llm/release:1.2.0rc6

LABEL maintainer="srn"
LABEL description="TensorRT-LLM on DGX Spark (GB10/SM121) for Qwen3.5-4B-NVFP4"

ENV HF_HOME=/root/.cache/huggingface
ENV LD_LIBRARY_PATH="/usr/local/tensorrt/targets/aarch64-linux-gnu/lib:${LD_LIBRARY_PATH}"

RUN mkdir -p /models

# TRT-LLM extra config for KV cache and cuda graphs
COPY trtllm_config.yaml /opt/trtllm_config.yaml

EXPOSE 8000

ENTRYPOINT ["trtllm-serve", "serve"]
CMD [ \
    "AxionML/Qwen3.5-4B-NVFP4", \
    "--host", "0.0.0.0", \
    "--port", "8000", \
    "--reasoning_parser", "qwen3", \
    "--extra_llm_api_options", "/opt/trtllm_config.yaml" \
]
