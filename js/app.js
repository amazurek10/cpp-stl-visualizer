// app.js — UI: picking structures, running functions, animating steps.
(function () {
  'use strict';

  const { structures, groups, GROUP_ORDER } = window.Catalog;
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const BLOCK = 4;

  // ---------------------------------------------------------------- settings
  const DEFAULTS = {
    theme: 'dark', accent: 'blue', cell: 'm', speed: 450, autoplay: true,
    showIdx: true, showAddr: false, showCode: true, showCx: true, showFacts: true,
    randCount: 6, randMax: 99,
  };
  const KEY = 'stlviz.settings.v1';
  let settings = { ...DEFAULTS };

  function loadSettings() {
    try { settings = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { settings = { ...DEFAULTS }; }
  }
  function saveSettings() {
    try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* storage may be blocked on file:// */ }
  }
  function applySettings() {
    const root = document.documentElement;
    root.dataset.theme = settings.theme;
    root.dataset.accent = settings.accent;
    root.dataset.cell = settings.cell;
    $$('[data-setting]').forEach((el) => {
      const key = el.dataset.setting;
      if (el.type === 'checkbox') el.checked = !!settings[key];
      else $$('button', el).forEach((b) => b.classList.toggle('active', b.dataset.value === settings[key]));
    });
    $('#speedSetting').value = 1560 - settings.speed;
    $('#speedInline').value = 1560 - settings.speed;
    $('#speedLabel').textContent = `(${settings.speed} ms / step)`;
    $('#randCount').value = settings.randCount;
    $('#randMax').value = settings.randMax;
  }
  function setSetting(key, value) {
    settings[key] = value;
    saveSettings();
    applySettings();
    renderHeader();
    renderOpDetail();
    renderFrame();
  }

  // ---------------------------------------------------------------- app state
  const S = {
    ds: 'vector',
    op: {},            // selected op id per structure
    state: {},         // latest engine state per structure
    program: {},       // transcript lines per structure
    output: {},        // what the program prints, per structure
    log: [],
  };
  const P = { frames: [], i: 0, timer: null, playing: false };

  const def = () => structures[S.ds];
  const curState = () => S.state[S.ds] || { e: [], a: [], cap: -1, off: 0 };
  const rand = () => 1 + Math.floor(Math.random() * Math.max(1, settings.randMax));

  // ---------------------------------------------------------------- C++ highlighting
  function highlight(code) {
    const re = /(\/\/.*$)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(#\s*include\s*<[^>]*>)|(\bstd::\w+)|\b(int|auto|return|bool|const|void|char|size_t|true|false)\b|(\b\d+\b)/gm;
    let out = '';
    let last = 0;
    let m;
    while ((m = re.exec(code))) {
      out += esc(code.slice(last, m.index));
      const cls = m[1] ? (m[1].startsWith('// prints:') ? 'c-print' : m[1].startsWith('// ✗') ? 'c-err' : 'c-com') : m[2] ? 'c-str' : m[3] ? 'c-pre' : m[4] ? 'c-std' : m[5] ? 'c-kw' : 'c-num';
      out += `<span class="${cls}">${esc(m[0])}</span>`;
      last = re.lastIndex;
    }
    return out + esc(code.slice(last));
  }

  // ---------------------------------------------------------------- sidebar
  function renderSidebar() {
    $('#sidebar').innerHTML = groups.map((g) => `
      <div class="nav-group">
        <h3>${esc(g.name)}</h3>
        ${(g.items || []).map((id) => `<button class="nav-item" data-ds="${id}">${esc(structures[id].title)}</button>`).join('')}
        ${(g.soon || []).map((n) => `<button class="nav-item" disabled>${esc(n)}<span class="soon">soon</span></button>`).join('')}
      </div>`).join('');
    $$('#sidebar [data-ds]').forEach((b) => b.addEventListener('click', () => selectDS(b.dataset.ds)));
  }

  // ---------------------------------------------------------------- header
  function renderHeader() {
    const d = def();
    const st = curState();
    $('#dsHeader').innerHTML = `
      <div class="ds-title">
        <h1>${esc(d.type(st))}</h1>
        <span class="chip mono">#include &lt;${esc(d.header)}&gt;</span>
        <span class="chip accent">${esc(d.memory)}</span>
      </div>
      <p class="ds-blurb">${esc(d.blurb)}</p>
      ${settings.showFacts ? `<div class="facts">${d.facts.map((f) => `<span class="chip">${esc(f)}</span>`).join('')}</div>` : ''}`;
  }

  // ---------------------------------------------------------------- functions panel
  function renderOps() {
    const d = def();
    const byGroup = {};
    d.ops.filter((op) => !op.hidden).forEach((op) => { (byGroup[op.group] = byGroup[op.group] || []).push(op); });
    $('#opsList').innerHTML = GROUP_ORDER.filter((g) => byGroup[g]).map((g) => `
      <div class="ops-group">
        <h4>${esc(g)}</h4>
        <div class="chips">
          ${byGroup[g].map((op) => `<button class="op-chip ${S.op[S.ds] === op.id ? 'active' : ''}" data-op="${op.id}">${esc(op.label || op.id)}</button>`).join('')}
        </div>
      </div>`).join('');
    $$('#opsList [data-op]').forEach((b) => b.addEventListener('click', () => {
      S.op[S.ds] = b.dataset.op;
      renderOps();
      renderOpDetail();
      const first = $('#opDetail input, #opDetail select');
      if (first) first.focus();
    }));
  }

  function currentOp() {
    const d = def();
    return d.ops.find((o) => o.id === S.op[S.ds] && !o.hidden) || d.ops.find((o) => !o.hidden);
  }

  function defaultFor(arg) {
    const n = curState().e.length;
    switch (arg.kind) {
      case 'value': return arg.def !== undefined ? arg.def : rand();
      case 'index': return arg.insert ? Math.floor(n / 2) : Math.max(0, Math.floor((n - 1) / 2));
      case 'count': return arg.def !== undefined ? arg.def : 4;
      case 'list': return Array.from({ length: Math.min(settings.randCount, 5) }, rand).join(', ');
      case 'select': return arg.def !== undefined ? arg.def : arg.options[0];
      default: return '';
    }
  }

  function renderOpDetail() {
    const op = currentOp();
    if (!op) { $('#opDetail').innerHTML = ''; return; }
    const fields = op.args.map((a) => {
      const id = `arg-${a.key}`;
      const label = a.label || a.key;
      let input;
      if (a.kind === 'select') {
        input = `<select id="${id}" data-key="${a.key}">${a.options.map((o) => `<option ${o === defaultFor(a) ? 'selected' : ''}>${o}</option>`).join('')}</select>`;
      } else if (a.kind === 'list') {
        input = `<input id="${id}" data-key="${a.key}" type="text" value="${esc(defaultFor(a))}" placeholder="e.g. 3, 8, 1" />`;
      } else {
        input = `<input id="${id}" data-key="${a.key}" type="number" value="${defaultFor(a)}" />`;
      }
      return `<div class="field"><label for="${id}">${esc(label)}</label>${input}</div>`;
    }).join('');

    $('#opDetail').innerHTML = `
      <h3>${esc(op.label || op.id)}</h3>
      <code class="op-sig">${esc(op.sig)}</code>
      <p class="op-desc">${esc(op.desc)}</p>
      ${settings.showCx ? `<span class="chip accent cx">Time: ${esc(op.cx)}</span>` : ''}
      <form class="op-form" id="opForm" autocomplete="off">
        ${fields}
        <button type="submit" class="btn run-btn">Run ▶</button>
      </form>
      ${settings.showCode ? `<div class="preview-label">C++</div><pre class="code" id="codePreview"></pre>` : ''}`;

    const form = $('#opForm');
    form.addEventListener('input', updatePreview);
    form.addEventListener('submit', (ev) => { ev.preventDefault(); runCurrent(); });
    updatePreview();
  }

  function readArgs(op) {
    const values = {};
    const engineArgs = [];
    op.args.forEach((a) => {
      const el = $(`#opDetail [data-key="${a.key}"]`);
      const raw = el ? el.value.trim() : '';
      if (a.kind === 'list') {
        const parts = raw.split(',').map((s) => s.trim()).filter(Boolean);
        values[a.key] = parts;
        engineArgs.push(...parts);
      } else {
        values[a.key] = raw === '' ? '?' : raw;
        engineArgs.push(raw);
      }
    });
    return { values, engineArgs };
  }

  function updatePreview() {
    const pre = $('#codePreview');
    if (!pre) return;
    const op = currentOp();
    pre.innerHTML = highlight(op.code(readArgs(op).values));
  }

  // ---------------------------------------------------------------- running
  function runCurrent() {
    const op = currentOp();
    const { values, engineArgs } = readArgs(op);
    run(op, values, engineArgs);
    renderOpDetail(); // fresh random defaults for the next run
  }

  function run(op, values, engineArgs, opts = {}) {
    const res = Engine.exec(S.ds, op.id, engineArgs);
    S.state[S.ds] = res.state;
    const code = op.code(values);
    const printed = res.ok && code.includes('std::cout') ? printedValue(res.result) : undefined;

    // Code may span several lines; the comment goes on the last one.
    const addLines = (text, comment) => {
      const lines = text.split('\n');
      lines.forEach((l, i) => S.program[S.ds].push({ code: l, comment: i === lines.length - 1 ? comment : '' }));
    };

    if (!opts.silent) {
      if (op.newDecl && res.ok) {
        S.program[S.ds] = [{ code, comment: contents(res.state) }];
        S.output[S.ds] = [];
      } else if (res.ok && printed !== undefined) {
        addLines(code, `prints: ${printed}`);
        S.output[S.ds].push(printed);
      } else if (res.ok && op.id === 'find') {
        addLines(`{ ${code} }`, res.result.replace('std::find → ', 'it → '));
      } else if (res.ok) {
        addLines(code, contents(res.state));
      } else {
        addLines(code.split('\n').map((l) => `// ${l}`).join('\n'), `✗ ${res.error}`);
      }
      S.log.unshift({ ds: S.ds, code, ok: res.ok, msg: res.ok ? res.result : res.error });
      renderProgram();
      renderLog();
    }

    let steps = res.ok ? res.steps : [];
    let final = { ...res.state, h: [], k: res.ok ? 'done' : 'error', n: res.ok ? res.result : res.error };

    // std::find with no match: mark every checked element and keep a banner up
    if (res.ok && op.id === 'find' && res.result.includes('end()')) {
      const all = res.state.e.map((_, i) => i);
      const banner = `✗ ${values.value} is not in ${def().v}: std::find returned end()`;
      steps = steps.map((s) => (s.k === 'miss' ? { ...s, h: all, banner } : s));
      final = { ...final, h: all, k: 'miss', banner };
    }
    playFrames([...steps, final]);
    renderHeader();
  }

  // Engine results for value-returning functions look like "size() → 3".
  function printedValue(result) {
    const i = result.lastIndexOf('→ ');
    return i >= 0 ? result.slice(i + 2).trim() : result;
  }

  // Comment describing the container after a line runs, e.g. "v = {4, 1, 7}  (capacity 6)".
  function contents(state) {
    if (def().describe) return def().describe(state);
    const v = def().v;
    const body = `${v} = {${state.e.join(', ')}}`;
    return S.ds === 'vector' ? `${body}  (capacity ${state.cap})` : body;
  }

  function clearAll() {
    runById('clear', {}, []);
  }

  function runById(id, values, engineArgs) {
    const op = def().ops.find((o) => o.id === id);
    run(op, values, engineArgs);
  }

  function randomFill() {
    const st = curState();
    const limit = def().maxRandom || 16;
    const count = S.ds === 'array' ? st.cap : Math.max(1, Math.min(limit, settings.randCount));
    const vals = Array.from({ length: count }, rand);
    runById('assign', { values: vals }, vals);
  }

  function reset() {
    seed(S.ds);
    selectDS(S.ds);
  }

  function seed(ds) {
    const d = structures[ds];
    if (ds === 'array') Engine.exec('array', 'make', [d.seed.length]);
    if (ds === 'vector') { Engine.exec('vector', 'clear', []); Engine.exec('vector', 'shrink_to_fit', []); } // a fresh vector starts at capacity 0
    const res = Engine.exec(ds, 'assign', d.seed);
    S.state[ds] = res.state;
    const decl = d.decl(d.seed, res.state);
    S.program[ds] = (Array.isArray(decl) ? decl : [decl]).map((code) => ({ code, comment: '' }));
    S.output[ds] = [];
  }

  // ---------------------------------------------------------------- player
  function playFrames(frames) {
    stop();
    P.frames = frames;
    P.i = 0;
    if (frames.length > 1 && settings.autoplay) start();
    renderFrame();
  }
  function start() {
    if (P.i >= P.frames.length - 1) P.i = 0;
    P.playing = true;
    schedule();
    updatePlayer();
  }
  function stop() {
    clearTimeout(P.timer);
    P.playing = false;
    updatePlayer();
  }
  function schedule() {
    clearTimeout(P.timer);
    if (!P.playing) return;
    if (P.i >= P.frames.length - 1) { stop(); return; }
    P.timer = setTimeout(() => { P.i++; renderFrame(); schedule(); }, settings.speed);
  }
  function go(i) {
    stop();
    P.i = Math.max(0, Math.min(P.frames.length - 1, i));
    renderFrame();
  }
  function updatePlayer() {
    const n = P.frames.length;
    $('#pPlay').textContent = P.playing ? '❚❚' : '▶';
    $('#pCounter').textContent = `step ${n ? P.i + 1 : 0} / ${n}`;
    $('#pPrev').disabled = $('#pFirst').disabled = P.i <= 0;
    $('#pNext').disabled = $('#pLast').disabled = P.i >= n - 1;
  }

  // ---------------------------------------------------------------- rendering a frame
  function hex(a) { return a ? '0x' + Number(a).toString(16) : ''; }

  function cell(val, i, addr, cls) {
    return `<div class="cell ${cls}">
      ${settings.showAddr ? `<div class="addr">${hex(addr)}</div>` : ''}
      <div class="box">${val === null ? '' : esc(val)}</div>
      ${settings.showIdx ? `<div class="idx">${i === null ? '' : i}</div>` : ''}
    </div>`;
  }

  function kindClass(f, i) { return f.h && f.h.includes(i) ? `k-${f.k}` : ''; }

  // Empty containers are still drawn: a dashed placeholder slot plus a short note.
  function emptySlot(label) {
    return `<div class="cell empty"><div class="box">∅</div>${settings.showIdx ? `<div class="idx">${esc(label)}</div>` : ''}</div>`;
  }
  function emptyNote(text) { return `<div class="empty-note">${esc(text)}</div>`; }

  function renderArray(f) {
    if (f.cap === 0) {
      return `<div class="mem-label"><b>arr</b> · 0 ints · contiguous, fixed size · no element slots at all</div>
              <div class="buffer zero-buffer ${f.k === 'insert' ? 'realloc' : ''}">
                <div class="zero-slot">∅</div>
                <div class="zero-note">begin() == end()</div>
              </div>
              <div class="mem-label">A zero-size std::array is valid C++. It is the only kind of std::array where empty() is true.</div>`;
    }
    const cells = f.e.map((v, i) => cell(v, i, f.a[i], kindClass(f, i))).join('');
    return `<div class="mem-label"><b>arr</b> · ${f.cap} ints · contiguous, fixed size · sizeof = ${f.cap * 4} bytes</div>
            <div class="buffer">${cells}</div>`;
  }

  function renderVector(f) {
    const n = f.e.length;
    const cap = Math.max(f.cap, 0);
    const base = f.a.length ? f.a[0] : 0;
    let cells = f.e.map((v, i) => cell(v, i, f.a[i], kindClass(f, i))).join('');
    for (let i = n; i < cap; i++) cells += cell(null, i, base ? base + 4 * (i - 0) : 0, 'empty');
    const pct = cap ? Math.round((n / cap) * 100) : 0;
    return `<div class="mem-label"><b>v</b> { data → ${base ? hex(base) : 'nullptr'}, size = <b>${n}</b>, capacity = <b>${cap}</b> }</div>
            ${cap ? `<div class="buffer ${f.k === 'realloc' ? 'realloc' : ''}">${cells}</div>`
                  : `<div class="buffer zero-buffer">${emptySlot('data == nullptr')}</div>
                     ${emptyNote('No buffer yet (capacity 0). The first push_back allocates one.')}`}
            <div class="cap-bar" title="size / capacity"><span style="width:${pct}%"></span></div>
            ${cap > n && P.i >= P.frames.length - 1
              ? `<div class="cap-hint">${cap - n} unused slot(s). clear() and pop_back() never give memory back.
                 <button class="btn ghost small" data-run="shrink_to_fit">v.shrink_to_fit()</button> releases them.</div>`
              : ''}`;
  }

  function renderDeque(f) {
    const n = f.e.length;
    if (!n) {
      return `<div class="mem-label"><b>dq</b> · 0 elements · 0 blocks</div>
        <div class="deque">
          <div class="dq-map"><div class="mem-label">map (block pointers)</div><div class="map-slot">(empty)</div></div>
          <div class="dq-blocks"><div class="block"><div class="mem-label">no blocks</div>
            <div class="buffer zero-buffer">${emptySlot('begin() == end()')}</div></div></div>
        </div>
        ${emptyNote('empty() == true. The next push_front or push_back allocates a block.')}`;
    }
    const nb = Math.ceil((f.off + n) / BLOCK);
    let map = '';
    let blocks = '';
    for (let b = 0; b < nb; b++) {
      let cells = '';
      for (let s = 0; s < BLOCK; s++) {
        const i = b * BLOCK + s - f.off;
        cells += i >= 0 && i < n ? cell(f.e[i], i, f.a[i], kindClass(f, i)) : cell(null, null, 0, 'empty');
      }
      map += `<div class="map-slot">map[${b}] <b>→</b> block ${b}</div>`;
      blocks += `<div class="block"><div class="mem-label">block ${b}</div><div class="buffer">${cells}</div></div>`;
    }
    return `<div class="mem-label"><b>dq</b> · ${n} element(s) in ${nb} block(s) of ${BLOCK} (real deques use ~4 KiB blocks)</div>
            <div class="deque"><div class="dq-map"><div class="mem-label">map (block pointers)</div>${map}</div>
            <div class="dq-blocks">${blocks}</div></div>`;
  }

  function renderList(f) {
    const n = f.e.length;
    if (!n) {
      return `<div class="mem-label"><b>lst</b> · 0 nodes</div>
        <div class="list-row"><span class="nullptr">nullptr ←</span>
          <div class="node empty-node"><div class="node-box"><span class="ptr">◂</span><span class="val">∅</span><span class="ptr">▸</span></div>
          <div class="idx">begin() == end()</div></div>
          <span class="nullptr">→ nullptr</span></div>
        ${emptyNote('empty() == true. There are no nodes; front(), back() and pop_* would be undefined behavior.')}`;
    }
    const nodes = f.e.map((v, i) => `
      ${i > 0 ? '<span class="link">⇄</span>' : ''}
      <div class="node ${kindClass(f, i)}">
        ${settings.showAddr ? `<div class="addr">${hex(f.a[i])}</div>` : ''}
        <div class="node-box"><span class="ptr" title="prev pointer">◂</span><span class="val">${esc(v)}</span><span class="ptr" title="next pointer">▸</span></div>
        ${settings.showIdx ? `<div class="idx">${i === 0 ? 'begin()' : i}</div>` : ''}
      </div>`).join('');
    return `<div class="mem-label"><b>lst</b> · ${n} node(s), each a separate heap allocation</div>
            <div class="list-row"><span class="nullptr">nullptr ←</span>${nodes}<span class="nullptr">→ nullptr</span></div>`;
  }

  // ----- container adapters -----
  function renderStack(f) {
    const n = f.e.length;
    const label = `<div class="mem-label"><b>s</b> · ${n} element(s) · stored in a std::deque&lt;int&gt; c (bottom = c.front(), top = c.back())</div>`;
    const rows = n
      ? f.e.map((v, i) => `
      <div class="stack-row">
        <span class="ptr-label">${i === n - 1 ? 'top() →' : ''}</span>
        ${cell(v, i, f.a[i], kindClass(f, i))}
      </div>`).reverse().join('')
      : `<div class="stack-row"><span class="ptr-label muted">no top()</span>${emptySlot('empty')}</div>`;
    return `${label}
      <div class="stack-wrap">
        <div class="stack-mouth">push ↓ &nbsp; ↑ pop</div>
        <div class="stack-col">${rows}</div>
        <div class="stack-base">bottom</div>
      </div>
      ${n ? '' : emptyNote('empty() == true. Calling top() or pop() now would be undefined behavior.')}`;
  }

  function renderQueue(f) {
    const n = f.e.length;
    const label = `<div class="mem-label"><b>q</b> · ${n} element(s) · stored in a std::deque&lt;int&gt; c (front = c.front(), back = c.back())</div>`;
    const name = (i) => (n === 1 ? 'front/back' : i === 0 ? 'front()' : i === n - 1 ? 'back()' : i);
    const cells = n ? f.e.map((v, i) => cell(v, name(i), f.a[i], kindClass(f, i))).join('') : emptySlot('nobody in line');
    return `${label}
      <div class="queue-row">
        <div class="q-end">← pop()<small>leaves from the front</small></div>
        <div class="buffer ${n ? '' : 'zero-buffer'}">${cells}</div>
        <div class="q-end">← push(x)<small>joins at the back</small></div>
      </div>
      ${n ? '' : emptyNote('empty() == true. Calling front(), back() or pop() now would be undefined behavior.')}`;
  }

  function renderPQ(f) {
    const n = f.e.length;
    const label = `<div class="mem-label"><b>pq</b> · binary max-heap · ${n} element(s) · every parent ≥ its children</div>`;
    const size = { s: 38, m: 50, l: 64 }[settings.cell] || 50;
    const rowH = size + 30;
    if (!n) {
      return `${label}
        <div class="tree" style="height:${rowH}px">
          <div class="tree-node empty-node" style="left:50%; top:0"><div class="box">∅</div><div class="idx">no root</div></div>
        </div>
        <div class="mem-label">underlying <b>std::vector&lt;int&gt; c</b> · empty</div>
        <div class="buffer zero-buffer">${emptySlot('c.empty()')}</div>
        ${emptyNote('empty() == true. Calling top() or pop() now would be undefined behavior.')}`;
    }
    const levels = Math.floor(Math.log2(n)) + 1;
    const pos = (i) => {
      const lvl = Math.floor(Math.log2(i + 1));
      const k = i - (2 ** lvl - 1);
      return { x: ((k + 0.5) / 2 ** lvl) * 100, y: lvl * rowH + size / 2 };
    };
    const hl = new Set(f.h || []);
    let lines = '';
    for (let i = 1; i < n; i++) {
      const p = pos(Math.floor((i - 1) / 2));
      const c = pos(i);
      const on = hl.has(i) && hl.has(Math.floor((i - 1) / 2));
      lines += `<line x1="${p.x}%" y1="${p.y}" x2="${c.x}%" y2="${c.y}" class="${on ? `edge-on k-${f.k}` : ''}" />`;
    }
    const nodes = f.e.map((v, i) => {
      const p = pos(i);
      return `<div class="tree-node ${kindClass(f, i)}" style="left:${p.x}%; top:${p.y - size / 2}px">
        <div class="box">${esc(v)}</div>${settings.showIdx ? `<div class="idx">${i === 0 ? 'top()' : i}</div>` : ''}</div>`;
    }).join('');
    const cells = f.e.map((v, i) => cell(v, i, f.a[i], kindClass(f, i))).join('');
    return `${label}
      <div class="tree" style="height:${levels * rowH}px; min-width:${2 ** (levels - 1) * (size + 14)}px">
        <svg class="tree-edges" width="100%" height="${levels * rowH}">${lines}</svg>${nodes}
      </div>
      <div class="mem-label">underlying <b>std::vector&lt;int&gt; c</b> · the same heap, row by row · children of slot i are 2i+1 and 2i+2</div>
      <div class="buffer">${cells}</div>`;
  }

  const RENDER = {
    array: renderArray, vector: renderVector, deque: renderDeque, list: renderList,
    stack: renderStack, queue: renderQueue, priority_queue: renderPQ,
  };

  function renderFrame() {
    const f = P.frames[P.i] || { ...curState(), h: [], k: 'ready', n: '' };
    $('#stage').innerHTML = (f.banner ? `<div class="miss-banner">${esc(f.banner)}</div>` : '') + RENDER[S.ds](f);
    const isErr = f.k === 'error' || f.k === 'miss';
    $('#captionKind').textContent = f.k || 'ready';
    $('#captionKind').className = `kind-badge ${isErr ? 'error' : ''}`;
    $('#captionNote').textContent = f.n || 'Pick a function on the right and press Run.';
    $('#captionNote').className = `caption-note ${isErr ? 'error' : ''}`;
    renderStats(f);
    updatePlayer();
  }

  function renderStats(f) {
    const n = f.e.length;
    const items = { array: [['N', f.cap], ['size()', n]],
      vector: [['size()', n], ['capacity()', f.cap], ['unused', Math.max(0, f.cap - n)]],
      deque: [['size()', n], ['blocks', n ? Math.ceil((f.off + n) / BLOCK) : 0]],
      list: [['size()', n], ['nodes', n]],
      stack: [['size()', n], ['top()', n ? f.e[n - 1] : '—']],
      queue: [['size()', n], ['front()', n ? f.e[0] : '—'], ['back()', n ? f.e[n - 1] : '—']],
      priority_queue: [['size()', n], ['top()', n ? f.e[0] : '—'], ['tree levels', n ? Math.floor(Math.log2(n)) + 1 : 0]],
    }[S.ds];
    $('#stats').innerHTML = items.map(([k, v]) => `<span>${k} <b>${v}</b></span>`).join('');
  }

  // ---------------------------------------------------------------- program & log
  function renderProgram() {
    const d = def();
    const lines = S.program[S.ds] || [];
    const width = Math.min(56, Math.max(...lines.map((l) => l.code.length), 0) + 2);
    const pad = (code) => code + ' '.repeat(Math.max(2, width - code.length));
    const body = lines.map((l) => `    ${l.comment ? pad(l.code) + '// ' + l.comment : l.code}`).join('\n');
    const src = `${d.includes.map((h) => `#include <${h}>`).join('\n')}\n\nint main() {\n${body}\n}\n`;
    $('#programView').innerHTML = highlight(src);
    $('#programView').dataset.src = src;
    $('#programView').scrollTop = $('#programView').scrollHeight;

    const out = S.output[S.ds] || [];
    $('#outputView').innerHTML = out.length
      ? out.map((o, i) => `<div class="${i === out.length - 1 ? 'latest' : ''}">${esc(o)}</div>`).join('')
      : '<div class="out-empty">Nothing printed yet.</div>';
    $('#outputView').scrollTop = $('#outputView').scrollHeight;
  }

  function renderLog() {
    $('#logView').innerHTML = S.log.slice(0, 200).map((l) => `
      <li><span class="tag">${esc(structures[l.ds].title)}</span><code>${esc(l.code)}</code>
      <div class="${l.ok ? 'ok' : 'err'}">${l.ok ? '→' : '✗'} ${esc(l.msg)}</div></li>`).join('');
  }

  // ---------------------------------------------------------------- selection
  function selectDS(id) {
    if (!structures[id]) id = 'array';
    S.ds = id;
    if (location.hash !== `#${id}`) history.replaceState(null, '', `#${id}`);
    $$('#sidebar [data-ds]').forEach((b) => b.classList.toggle('active', b.dataset.ds === id));
    if (!S.op[id]) S.op[id] = def().ops.find((o) => !o.hidden).id;
    // std::array has no clear(), so the button only appears for containers that do
    $('#clearBtn').classList.toggle('hidden', !def().ops.some((o) => o.id === 'clear'));
    const clearOp = def().ops.find((o) => o.id === 'clear');
    if (clearOp) $('#clearBtn').textContent = `Clear (${clearOp.btn || `${def().v}.clear()`})`;
    renderHeader();
    renderOps();
    renderOpDetail();
    renderProgram();
    playFrames([{ ...curState(), h: [], k: 'ready', n: '' }]);
  }

  // ---------------------------------------------------------------- events
  function bindEvents() {
    $('#randomBtn').addEventListener('click', randomFill);
    $('#resetBtn').addEventListener('click', reset);
    $('#clearBtn').addEventListener('click', clearAll);
    $('#stage').addEventListener('click', (e) => {
      const b = e.target.closest('[data-run]');
      if (b) runById(b.dataset.run, {}, []);
    });

    $('#pPlay').addEventListener('click', () => (P.playing ? stop() : start()));
    $('#pPrev').addEventListener('click', () => go(P.i - 1));
    $('#pNext').addEventListener('click', () => go(P.i + 1));
    $('#pFirst').addEventListener('click', () => go(0));
    $('#pLast').addEventListener('click', () => go(P.frames.length - 1));

    const onSpeed = (el) => el.addEventListener('input', () => {
      settings.speed = 1560 - Number(el.value);
      saveSettings();
      applySettings();
    });
    onSpeed($('#speedInline'));
    onSpeed($('#speedSetting'));

    $$('.tab').forEach((t) => t.addEventListener('click', () => {
      $$('.tab').forEach((x) => x.classList.toggle('active', x === t));
      $('#programPane').classList.toggle('hidden', t.dataset.tab !== 'program');
      $('#logView').classList.toggle('hidden', t.dataset.tab !== 'log');
    }));
    $('#copyBtn').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText($('#programView').dataset.src || '');
        $('#copyBtn').textContent = 'Copied!';
      } catch {
        $('#copyBtn').textContent = 'Copy failed';
      }
      setTimeout(() => { $('#copyBtn').textContent = 'Copy code'; }, 1200);
    });

    // drawer
    const open = (yes) => {
      $('#drawer').classList.toggle('open', yes);
      $('#drawer').setAttribute('aria-hidden', String(!yes));
      $('#drawerBackdrop').classList.toggle('hidden', !yes);
    };
    $('#settingsBtn').addEventListener('click', () => open(true));
    $('#closeDrawer').addEventListener('click', () => open(false));
    $('#drawerBackdrop').addEventListener('click', () => open(false));

    $$('#drawer [data-setting]').forEach((el) => {
      if (el.type === 'checkbox') el.addEventListener('change', () => setSetting(el.dataset.setting, el.checked));
      else $$('button', el).forEach((b) => b.addEventListener('click', () => setSetting(el.dataset.setting, b.dataset.value)));
    });
    $('#randCount').addEventListener('change', (e) => setSetting('randCount', Math.max(1, Math.min(16, Number(e.target.value) || 6))));
    $('#randMax').addEventListener('change', (e) => setSetting('randMax', Math.max(1, Math.min(999, Number(e.target.value) || 99))));
    $('#resetSettings').addEventListener('click', () => {
      settings = { ...DEFAULTS };
      saveSettings();
      applySettings();
      selectDS(S.ds);
    });

    // keyboard: ← → step, space play/pause, Esc closes drawer
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') open(false);
      if (e.target.closest('input, select, textarea, button')) return;
      if (e.key === 'ArrowLeft') go(P.i - 1);
      else if (e.key === 'ArrowRight') go(P.i + 1);
      else if (e.key === ' ') { e.preventDefault(); P.playing ? stop() : start(); }
    });

    window.addEventListener('hashchange', () => selectDS(location.hash.slice(1)));
  }

  // ---------------------------------------------------------------- boot
  async function boot() {
    loadSettings();
    applySettings();
    const kind = await Engine.init();
    const badge = $('#engineBadge');
    if (kind === 'wasm') {
      badge.textContent = 'Engine: C++ → WebAssembly';
      badge.className = 'engine-badge wasm';
      badge.title = 'Every operation runs in cpp/ds_core.cpp on real std:: containers.';
    } else {
      badge.textContent = 'Engine: JavaScript mirror';
      badge.className = 'engine-badge js';
      badge.title = 'Run build.ps1 (needs Emscripten) to compile cpp/ds_core.cpp and use the real C++ engine.';
    }
    Object.keys(structures).forEach(seed);
    renderSidebar();
    bindEvents();
    selectDS(location.hash.slice(1) || 'array');
  }

  boot();
})();
