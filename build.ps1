# Compiles the C++ engine to WebAssembly so the page runs your real C++ code.
# Requires Emscripten (https://emscripten.org/docs/getting_started/downloads.html),
# with emsdk_env activated in this terminal so `em++` is on PATH.
#
# SINGLE_FILE embeds the .wasm inside build/ds_core.js, so index.html still
# works when opened straight from disk (file://) with no local server.

$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force "$PSScriptRoot/build" | Out-Null

em++ "$PSScriptRoot/cpp/ds_core.cpp" `
  -std=c++17 -O2 -fexceptions `
  -sMODULARIZE=1 -sEXPORT_NAME=createDSCore `
  -sSINGLE_FILE=1 -sALLOW_MEMORY_GROWTH=1 `
  -sEXPORTED_FUNCTIONS=_ds_exec `
  -sEXPORTED_RUNTIME_METHODS=ccall `
  -o "$PSScriptRoot/build/ds_core.js"

Write-Host "Built build/ds_core.js. Reload index.html; the header badge should say 'C++ → WebAssembly'."
