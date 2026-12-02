#!/usr/bin/env bash
# 安装 Whisper 转写环境(独立 venv,不污染系统 Python)
set -e
cd "$(dirname "$0")"

if [ ! -d .venv ]; then
    python3 -m venv .venv
fi

# 国内网络下载慢时,取消下一行注释使用清华 PyPI 镜像:
# export PIP_INDEX=https://pypi.tuna.tsinghua.edu.cn/simple

# 国内网络下载模型慢时,取消下一行注释使用 HuggingFace 镜像:
# export HF_ENDPOINT=https://hf-mirror.com

PIP_ARGS=()
if [ -n "${PIP_INDEX:-}" ]; then
    PIP_ARGS=(-i "$PIP_INDEX")
fi

.venv/bin/pip install -U pip "${PIP_ARGS[@]}"
.venv/bin/pip install "${PIP_ARGS[@]}" -r requirements.txt

echo
echo "Whisper 环境就绪。"
echo "首次转写会自动下载模型(默认 small 约 460MB),国内用户建议设置:"
echo "  export HF_ENDPOINT=https://hf-mirror.com"
