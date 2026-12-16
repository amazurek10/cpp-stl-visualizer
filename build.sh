#!/usr/bin/env sh
# Compiles the C++ engine to WebAssembly (see build.ps1 for details).
set -e
cd "$(dirname "$0")"
mkdir -p build
em++ cpp/ds_core.cpp \
  -std=c++17 -O2 -fexceptions \
  -sMODULARIZE=1 -sEXPORT_NAME=createDSCore \
  -sSINGLE_FILE=1 -sALLOW_MEMORY_GROWTH=1 \
  -sEXPORTED_FUNCTIONS=_ds_exec \
  -sEXPORTED_RUNTIME_METHODS=ccall \
  -o build/ds_core.js
echo "Built build/ds_core.js"
