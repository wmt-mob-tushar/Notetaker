#!/bin/bash
# Set up the OFFLINE transcriber: a Python venv with the engines, then download the models so the first
# transcription doesn't have to. Safe to re-run (pip and the model cache skip what is already there).
#
#   bash transcriber/setup.sh                       # engines + all offline models (~3 GB download)
#   bash transcriber/setup.sh parakeet-v2 whisper   # engines + only these models
#   bash transcriber/setup.sh --no-models           # engines only (models download on first use instead)
#
# Models (same ones the transcriber loads, so they land in the right cache):
#   parakeet-v2   NVIDIA Parakeet TDT 0.6B v2, English        ~0.7 GB   (onnx-asr, int8)
#   parakeet-v3   NVIDIA Parakeet TDT 0.6B v3, European       ~0.7 GB   (onnx-asr, int8)
#   whisper       Whisper large-v3-turbo, 99 languages, Hindi ~1.6 GB   (faster-whisper, int8)
# Cache: ~/.cache/huggingface (override with HF_HOME). Whisper model name: LOCAL_WHISPER_MODEL (default large-v3-turbo).
set -euo pipefail
SELF="$(readlink -f "$0")"
cd "$(dirname "$SELF")"

ALL_MODELS=(parakeet-v2 parakeet-v3 whisper)
models=()
download=1
for arg in "$@"; do
  case "$arg" in
    --no-models) download=0 ;;
    -h|--help) sed -n '2,14p' "$SELF" | sed 's/^# \{0,1\}//'; exit 0 ;;
    parakeet-v2|parakeet-v3|whisper) models+=("$arg") ;;
    *) echo "✗ unknown option '$arg' (models: ${ALL_MODELS[*]}, or --no-models)" >&2; exit 2 ;;
  esac
done
[ ${#models[@]} -eq 0 ] && models=("${ALL_MODELS[@]}")

command -v python3 >/dev/null || { echo "✗ python3 is required (3.10+): sudo apt install python3 python3-venv" >&2; exit 1; }
python3 -c 'import sys; sys.exit(0 if sys.version_info >= (3, 10) else 1)' || { echo "✗ Python 3.10+ is required (found $(python3 --version))" >&2; exit 1; }

echo "• venv + engines (faster-whisper, onnx-asr)"
[ -d .venv ] || python3 -m venv .venv
.venv/bin/pip install -q --upgrade pip
# av<18: PyAV 18+/19 dropped the open(metadata_errors=) argument that faster-whisper still passes when decoding audio
.venv/bin/pip install -q faster-whisper "onnx-asr[cpu,hub]" "av>=11,<18"

if [ "$download" -eq 0 ]; then
  echo "✓ transcriber engines ready (models not downloaded; they fetch on first use)"
  exit 0
fi

echo "• downloading offline models: ${models[*]}"
MODELS="${models[*]}" .venv/bin/python - <<'PY'
import os, sys, time

def parakeet(version):
    import onnx_asr
    onnx_asr.load_model(f"nemo-parakeet-tdt-0.6b-{version}", quantization="int8")   # downloads + verifies it loads

def whisper():
    from faster_whisper import WhisperModel
    WhisperModel(os.environ.get("LOCAL_WHISPER_MODEL", "large-v3-turbo"), device="cpu", compute_type="int8")

JOBS = {"parakeet-v2": lambda: parakeet("v2"), "parakeet-v3": lambda: parakeet("v3"), "whisper": whisper}
failed = []
for name in os.environ["MODELS"].split():
    t = time.time()
    print(f"  - {name} ...", flush=True)
    try:
        JOBS[name]()
        print(f"    ok ({time.time() - t:.0f}s)", flush=True)
    except Exception as e:                                   # keep going: one bad download shouldn't block the others
        failed.append(name)
        print(f"    FAILED: {type(e).__name__}: {str(e)[:300]}", flush=True)
if failed:
    print(f"\n✗ not downloaded: {', '.join(failed)}. Check the network, then re-run this script.", file=sys.stderr)
    sys.exit(1)
PY

echo "✓ transcriber ready — offline models cached in ${HF_HOME:-$HOME/.cache/huggingface}"
