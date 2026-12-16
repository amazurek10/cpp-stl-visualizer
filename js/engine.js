// engine.js — picks the engine.
// If build/ds_core.js (the C++ engine compiled to WebAssembly) loaded, every
// operation runs in real C++. Otherwise the JavaScript mirror is used.
(function () {
  'use strict';

  let impl = window.JSEngine;
  let kind = 'js';

  async function init() {
    if (typeof window.createDSCore === 'function') {
      try {
        const mod = await window.createDSCore();
        impl = {
          exec(ds, op, args) {
            const json = mod.ccall('ds_exec', 'string', ['string', 'string', 'string'], [ds, op, args]);
            return JSON.parse(json);
          },
        };
        kind = 'wasm';
      } catch (err) {
        console.warn('WebAssembly engine failed to start; using the JavaScript mirror.', err);
      }
    }
    return kind;
  }

  window.Engine = {
    init,
    kind: () => kind,
    exec: (ds, op, args) => impl.exec(ds, op, (args || []).join(',')),
  };
})();
