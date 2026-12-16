# C++ STL Visualizer

An interactive web page that shows how C++ standard-library containers behave. Pick a
container, pick one of its functions, press **Run**, and watch each step: shifts,
reallocations, pointer hops and swaps. Every action is also added to a real C++ program
that you can copy and compile.

**Available now:** `std::array`, `std::vector`, `std::deque`, `std::list`, `std::stack`, `std::queue`, `std::priority_queue`
**Planned:** set, map, unordered_set/map, trees, graphs

## Run it

Open `index.html` in a browser. No server or install is needed.

## How the C++ fits in

```
cpp/ds_core.cpp    ← the engine: runs each operation on a real std:: container and
                     records a list of animation steps as JSON
build.ps1 / .sh    ← compiles it to WebAssembly → build/ds_core.js
js/engine.js       ← uses the WebAssembly engine if build/ds_core.js exists...
js/engine-js.js    ← ...otherwise this JavaScript mirror of the same engine
js/catalog.js      ← each container's description and functions (signature, complexity, code)
js/app.js          ← the UI: rendering, animation player, settings, program transcript
```

The badge in the top-right corner shows which engine is running.

### Use the real C++ engine

1. Install Emscripten: <https://emscripten.org/docs/getting_started/downloads.html>
2. In a terminal where `emsdk_env` has been run, run `./build.ps1` (Windows) or `./build.sh`.
3. Reload `index.html`. The badge should now read **C++ → WebAssembly**.

With the C++ engine, vector capacities come from the real `std::vector`, and the
"memory addresses" are the elements' real addresses (in WebAssembly memory).

### Test the C++ in a terminal

```
g++ -std=c++17 -O2 cpp/ds_core.cpp -o ds_cli
./ds_cli
vector push_back 42
vector insert 0,7
list sort
```

## Customization (⚙ button)

Theme, accent color, cell size, animation speed, auto-play, indices, memory addresses,
C++ preview, complexity badges, structure facts, and random-fill size and range.
Settings are saved in the browser.

## Adding a structure

1. Add the operations to `cpp/ds_core.cpp` (a `runX` function plus a dispatch line in `exec`).
2. Mirror them in `js/engine-js.js`.
3. Add an entry to `structures` and `groups` in `js/catalog.js`.
4. Add a renderer to `RENDER` in `js/app.js`.
