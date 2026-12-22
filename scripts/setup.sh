#!/usr/bin/env bash
# Recreates vendor/ (Kokoro library + WASM) and models/ (model + five voices) after `npm install`.
# Run from anywhere: the script cds to the repo root. Model files come from Hugging Face over HTTPS.
set -euo pipefail
cd "$(dirname "$0")/.."

MODEL=onnx-community/Kokoro-82M-v1.0-ONNX
BASE=https://huggingface.co/$MODEL/resolve/main
VOICES="af_heart af_bella af_nicole bf_emma am_michael"

# Library and WASM: copied from node_modules (kokoro-js@1.2.1, onnxruntime-web from its dependency tree).
rm -rf vendor && mkdir -p vendor
cp node_modules/kokoro-js/dist/kokoro.web.js vendor/
cp node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.mjs node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm vendor/

# Model: q8 ONNX (WASM fallback), fp32 ONNX (WebGPU), config and tokenizer, plus the five voices.
DIR=models/$MODEL
rm -rf models && mkdir -p "$DIR/onnx" "$DIR/voices"
for f in config.json tokenizer.json tokenizer_config.json; do curl -sSfL -o "$DIR/$f" "$BASE/$f"; done
curl -sSfL -o "$DIR/onnx/model_quantized.onnx" "$BASE/onnx/model_quantized.onnx"
curl -sSfL -o "$DIR/onnx/model.onnx" "$BASE/onnx/model.onnx"  # fp32, used on WebGPU
for v in $VOICES; do curl -sSfL -o "$DIR/voices/$v.bin" "$BASE/voices/$v.bin"; done
echo "vendor/ and models/ ready"
