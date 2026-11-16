#!/bin/bash
# Create the transcriber venv. Offline engines: faster-whisper (Whisper) + onnx-asr (Parakeet).
set -e
cd "$(dirname "$0")"
[ -d .venv ] || python3 -m venv .venv
.venv/bin/pip install -q --upgrade pip
.venv/bin/pip install -q faster-whisper "onnx-asr[cpu,hub]"
echo "transcriber ready"
