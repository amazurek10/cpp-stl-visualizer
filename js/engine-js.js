// engine-js.js — a JavaScript mirror of cpp/ds_core.cpp.
//
// The page uses this only when the WebAssembly build (build/ds_core.js) is
// missing. It returns exactly the same JSON shape as the C++ engine. Memory
// addresses here are simulated; the C++ build reports real ones. Vector
// growth follows libc++ (the standard library Emscripten uses): capacity
// becomes max(2 × capacity, needed size).
(function () {
  'use strict';

  const MAX = 32;
  const MAX_RESERVE = 64;
  const BLOCK = 4;

  const mod = (x, m) => ((x % m) + m) % m;
  const range = (a, b) => { const r = []; for (let i = a; i < b; i++) r.push(i); return r; };

  let heap = 0x11a40;
  function alloc(bytes) {
    const p = heap;
    heap += Math.max(bytes, 4) + 16;
    heap += (16 - (heap % 16)) % 16;
    return p;
  }

  class VizError extends Error {}
  const fail = (msg) => { throw new VizError(msg); };
  const limitMsg = () => `Visualizer limit: at most ${MAX} elements, so the picture stays readable.`;

  function arg(a, i, name) {
    if (i >= a.length) fail(`Missing argument: ${name}`);
    return a[i];
  }

  // ----- containers ---------------------------------------------------------
  const arr = {
    data: new Array(8).fill(0), base: alloc(32),
    elems() { return this.data.slice(); },
    addrs() { return this.data.map((_, i) => this.base + 4 * i); },
    cap() { return this.data.length; }, off() { return 0; },
  };

  const vec = {
    data: [], capacity: 0, base: 0,
    elems() { return this.data.slice(); },
    addrs() { return this.data.map((_, i) => this.base + 4 * i); },
    cap() { return this.capacity; }, off() { return 0; },
    realloc(newCap) { this.capacity = newCap; this.base = newCap ? alloc(newCap * 4) : 0; },
    grow(needed) { if (needed > this.capacity) this.realloc(Math.max(2 * this.capacity, needed)); },
  };

  const DQ_BASE = 0x40000;
  const dq = {
    data: [], start: 0,
    elems() { return this.data.slice(); },
    addrs() {
      return this.data.map((_, i) => {
        const slot = this.start + i;
        return DQ_BASE + Math.floor(slot / BLOCK) * 0x40 + mod(slot, BLOCK) * 4;
      });
    },
    cap() { return -1; }, off() { return mod(this.start, BLOCK); },
  };

  const lst = {
    nodes: [],
    node(v) { return { v, addr: alloc(12) }; },
    elems() { return this.nodes.map((n) => n.v); },
    addrs() { return this.nodes.map((n) => n.addr); },
    cap() { return -1; }, off() { return 0; },
  };

  const C = { array: arr, vector: vec, deque: dq, list: lst };

  function snapOf(c, h, k, n) {
    return { e: c.elems(), a: c.addrs(), h, k, n, cap: c.cap(), off: c.off() };
  }

  // ----- shared operations ----------------------------------------------------
  function opCommon(c, r, op, a) {
    const e = c.elems();
    const n = e.length;
    switch (op) {
      case 'size':
        r.snap(range(0, n), 'read', 'size() is O(1): the container keeps track of its length.');
        r.result = `size() → ${n}`;
        return true;
      case 'empty':
        r.snap(range(0, n), 'read', n === 0 ? 'No elements.' : `Has ${n} element(s).`);
        r.result = `empty() → ${n === 0}`;
        return true;
      case 'front':
      case 'back': {
        if (n === 0) fail(`Undefined behavior: ${op}() on an empty container.`);
        const front = op === 'front';
        r.snap([front ? 0 : n - 1], 'read', `${op}() returns a reference to the ${front ? 'first' : 'last'} element.`);
        r.result = `${op}() → ${front ? e[0] : e[n - 1]}`;
        return true;
      }
      case 'find': {
        const t = arg(a, 0, 'value');
        for (let i = 0; i < n; i++) {
          r.snap([i], 'compare', `*it == ${t} ?   (*it is ${e[i]})`);
          if (e[i] === t) {
            r.snap([i], 'found', `Match! std::find returns an iterator to index ${i}.`);
            r.result = `std::find → iterator to index ${i}`;
            return true;
          }
        }
        r.snap([], 'miss', 'Reached end() without a match.');
        r.result = 'std::find → end()  (not found)';
        return true;
      }
    }
    return false;
  }

  function quickViz(d, r, lo, hi) {
    if (lo >= hi) return;
    const pivot = d[hi];
    r.snap([hi], 'pivot', `Partition [${lo}..${hi}] around pivot ${pivot}.`);
    let i = lo;
    for (let j = lo; j < hi; j++) {
      r.snap([j, hi], 'compare', `${d[j]} < ${pivot} ?`);
      if (d[j] < pivot) {
        if (i !== j) {
          [d[i], d[j]] = [d[j], d[i]];
          r.snap([i, j], 'swap', 'Yes: swap it into the "smaller" region.');
        }
        i++;
      }
    }
    if (i !== hi) {
      [d[i], d[hi]] = [d[hi], d[i]];
      r.snap([i, hi], 'swap', 'Move the pivot to its final position.');
    }
    r.snap([i], 'sorted', `Pivot ${pivot} is now in its final place (index ${i}).`);
    quickViz(d, r, lo, i - 1);
    quickViz(d, r, i + 1, hi);
  }

  function opRandomAccess(c, r, op, a) {
    const d = c.data;
    const n = d.length;
    switch (op) {
      case 'at': {
        const i = arg(a, 0, 'index');
        if (i < 0 || i >= n) fail(`at(${i}) threw std::out_of_range: index is not below size() (${n}).`);
        r.snap([i], 'read', `at(${i}) checks the bounds, then reads in O(1).`);
        r.result = `at(${i}) → ${d[i]}`;
        return true;
      }
      case 'set': {
        const i = arg(a, 0, 'index'), v = arg(a, 1, 'value');
        if (i < 0 || i >= n) fail(`Undefined behavior: operator[] with index ${i} on size ${n}. operator[] does no bounds check; at() would throw instead.`);
        const old = d[i];
        d[i] = v;
        r.snap([i], 'write', `[${i}]: ${old} → ${v}  (O(1) write)`);
        r.result = `[${i}] = ${v}`;
        return true;
      }
      case 'sort':
        quickViz(d, r, 0, n - 1);
        r.snap(range(0, n), 'sorted', 'Sorted. std::is_sorted → true');
        r.result = `sorted ${n} element(s)`;
        return true;
      case 'reverse':
        for (let i = 0, j = n - 1; i < j; i++, j--) {
          [d[i], d[j]] = [d[j], d[i]];
          r.snap([i, j], 'swap', 'std::reverse swaps from both ends toward the middle.');
        }
        if (n < 2) r.snap(range(0, n), 'done', 'Nothing to reverse.');
        r.result = `reversed ${n} element(s)`;
        return true;
    }
    return false;
  }

  // ----- std::array -----------------------------------------------------------
  function runArray(r, op, a) {
    if (op === 'make') {
      const N = arg(a, 0, 'N');
      if (![0, 5, 8, 10, 12].includes(N)) fail('N must be 0, 5, 8, 10 or 12 here (it is a compile-time constant).');
      arr.data = new Array(N).fill(0);
      arr.base = alloc(N * 4);
      r.snap(range(0, N), 'insert', `A brand-new std::array<int, ${N}>{}: every slot is value-initialized to 0.`);
      r.result = 'new array created';
      return;
    }
    if (opCommon(arr, r, op, a) || opRandomAccess(arr, r, op, a)) return;
    const N = arr.data.length;
    if (op === 'fill') {
      const v = arg(a, 0, 'value');
      arr.data.fill(v);
      r.snap(range(0, N), 'write', `fill(${v}) writes the value into all ${N} slots.`);
      r.result = `every element = ${v}`;
    } else if (op === 'assign') {
      if (a.length > N) fail(`Too many values: std::array<int, ${N}> holds exactly ${N}.`);
      arr.data.fill(0);
      a.forEach((v, i) => { arr.data[i] = v; });
      r.snap(range(0, N), 'write', 'Aggregate assignment: listed values first, the remaining slots become 0.');
      r.result = `assigned ${a.length} value(s)`;
    } else if (['push_back', 'pop_back', 'insert', 'erase'].includes(op)) {
      fail(`std::array has a fixed size, so it has no ${op}(). Use std::vector for a growable array.`);
    } else fail(`std::array has no operation '${op}'.`);
  }

  // ----- std::vector ----------------------------------------------------------
  const reallocNote = (o, n) =>
    `Reallocation! capacity ${o} → ${n}: a new buffer is allocated, every element moves over, the old one is freed. Old pointers and iterators are now invalid.`;

  function runVector(r, op, a) {
    if (opCommon(vec, r, op, a) || opRandomAccess(vec, r, op, a)) return;
    const d = vec.data;
    const n = d.length;
    const sizeCap = () => `size ${vec.data.length}, capacity ${vec.capacity}`;

    switch (op) {
      case 'push_back': {
        const val = arg(a, 0, 'value');
        if (n >= MAX) fail(limitMsg());
        const old = vec.capacity;
        vec.grow(n + 1);
        d.push(val);
        if (vec.capacity !== old) r.snap(range(0, n), 'realloc', reallocNote(old, vec.capacity));
        r.snap([n], 'insert', `Construct ${val} in the first free slot (index ${n}).`);
        r.result = sizeCap();
        break;
      }
      case 'pop_back':
        if (n === 0) fail('Undefined behavior: pop_back() on an empty vector.');
        r.snap([n - 1], 'remove', `Destroy the last element (${d[n - 1]}).`);
        d.pop();
        r.snap([], 'done', `${sizeCap()}. pop_back never gives memory back.`);
        r.result = sizeCap();
        break;
      case 'insert': {
        const i = arg(a, 0, 'index'), val = arg(a, 1, 'value');
        if (i < 0 || i > n) fail(`Undefined behavior: insert position ${i} is outside [begin(), end()] (size ${n}).`);
        if (n >= MAX) fail(limitMsg());
        if (i < n) r.snap(range(i, n), 'shift', `Elements ${i}..${n - 1} must each move one slot right: O(n − i).`);
        const old = vec.capacity;
        vec.grow(n + 1);
        d.splice(i, 0, val);
        if (vec.capacity !== old) r.snap(range(0, n + 1), 'realloc', reallocNote(old, vec.capacity));
        r.snap([i], 'insert', `Construct ${val} at index ${i}.`);
        r.result = sizeCap();
        break;
      }
      case 'erase': {
        const i = arg(a, 0, 'index');
        if (i < 0 || i >= n) fail(`Undefined behavior: erase() needs a valid element, but index ${i} is out of range (size ${n}).`);
        r.snap([i], 'remove', `Destroy ${d[i]} at index ${i}.`);
        d.splice(i, 1);
        if (i < n - 1) r.snap(range(i, n - 1), 'shift', 'Every element after the gap moves one slot left: O(n − i).');
        r.result = sizeCap();
        break;
      }
      case 'clear':
        if (n > 0) r.snap(range(0, n), 'remove', `Destroy all ${n} elements.`);
        d.length = 0;
        r.snap([], 'done', `size 0, but capacity is still ${vec.capacity}: clear() keeps the buffer.`);
        r.result = sizeCap();
        break;
      case 'capacity':
        r.snap(range(0, n), 'read', `${n} of ${vec.capacity} slots are in use.`);
        r.result = `capacity() → ${vec.capacity}`;
        break;
      case 'reserve': {
        const want = arg(a, 0, 'n');
        if (want < 0 || want > MAX_RESERVE) fail(`Visualizer limit: reserve between 0 and ${MAX_RESERVE}.`);
        const old = vec.capacity;
        if (want > old) vec.realloc(want);
        if (vec.capacity !== old) r.snap(range(0, n), 'realloc', reallocNote(old, vec.capacity));
        else r.snap(range(0, n), 'done', `reserve(${want}) ≤ capacity: nothing happens.`);
        r.result = sizeCap();
        break;
      }
      case 'resize': {
        const want = arg(a, 0, 'n');
        const fill = a.length > 1 ? a[1] : 0;
        if (want < 0 || want > MAX) fail(limitMsg());
        if (want < n) {
          r.snap(range(want, n), 'remove', `Shrinking: destroy the last ${n - want} element(s).`);
          d.length = want;
          r.snap([], 'done', `${sizeCap()}. Capacity is unchanged.`);
        } else if (want > n) {
          const old = vec.capacity;
          vec.grow(want);
          while (d.length < want) d.push(fill);
          if (vec.capacity !== old) r.snap(range(0, n), 'realloc', reallocNote(old, vec.capacity));
          r.snap(range(n, want), 'insert', `Growing: ${want - n} new element(s) set to ${fill}.`);
        } else {
          r.snap(range(0, n), 'done', `Already size ${n}: nothing to do.`);
        }
        r.result = sizeCap();
        break;
      }
      case 'shrink_to_fit': {
        const old = vec.capacity;
        if (old > n) vec.realloc(n);
        if (vec.capacity !== old) r.snap(range(0, n), 'realloc', `Reallocate into an exact-fit buffer: capacity ${old} → ${vec.capacity}.`);
        else r.snap(range(0, n), 'done', 'Already a tight fit (and shrink_to_fit is only a non-binding request).');
        r.result = sizeCap();
        break;
      }
      case 'assign': {
        if (a.length > MAX) fail(limitMsg());
        const old = vec.capacity;
        if (a.length > old) vec.realloc(a.length);
        vec.data = a.slice();
        r.snap(range(0, a.length), 'insert', `Replace the contents with ${a.length} element(s)${vec.capacity !== old ? '; the buffer was reallocated.' : '.'}`);
        r.result = sizeCap();
        break;
      }
      default:
        fail(`std::vector has no operation '${op}'.`);
    }
  }

  // ----- std::deque -----------------------------------------------------------
  function runDeque(r, op, a) {
    if (opCommon(dq, r, op, a) || opRandomAccess(dq, r, op, a)) return;
    const d = dq.data;
    const n = d.length;
    const sz = () => `size ${dq.data.length}`;

    switch (op) {
      case 'push_back': {
        const val = arg(a, 0, 'value');
        if (n >= MAX) fail(limitMsg());
        const newBlock = n === 0 || mod(dq.start + n, BLOCK) === 0;
        d.push(val);
        r.snap([n], 'insert', newBlock ? 'The last block is full: allocate a new block at the back. No existing element moves.'
                                       : 'There is a free slot in the last block: O(1).');
        r.result = sz();
        break;
      }
      case 'push_front': {
        const val = arg(a, 0, 'value');
        if (n >= MAX) fail(limitMsg());
        const newBlock = n === 0 || mod(dq.start, BLOCK) === 0;
        dq.start--;
        d.unshift(val);
        r.snap([0], 'insert', newBlock ? 'The first block is full: allocate a new block in front. No existing element moves.'
                                       : "There is a free slot in the first block: O(1). (A vector can't do this!)");
        r.result = sz();
        break;
      }
      case 'pop_back': {
        if (n === 0) fail('Undefined behavior: pop_back() on an empty deque.');
        r.snap([n - 1], 'remove', `Destroy the last element (${d[n - 1]}).`);
        const frees = mod(dq.start + n - 1, BLOCK) === 0;
        d.pop();
        r.snap([], 'done', frees ? 'That block is now empty, so it is released.' : `${sz()}.`);
        r.result = sz();
        break;
      }
      case 'pop_front':
        if (n === 0) fail('Undefined behavior: pop_front() on an empty deque.');
        r.snap([0], 'remove', `Destroy the first element (${d[0]}).`);
        d.shift();
        dq.start++;
        r.snap([], 'done', mod(dq.start, BLOCK) === 0 ? 'That block is now empty, so it is released.' : `${sz()}.`);
        r.result = sz();
        break;
      case 'insert': {
        const i = arg(a, 0, 'index'), val = arg(a, 1, 'value');
        if (i < 0 || i > n) fail(`Undefined behavior: insert position ${i} is outside [begin(), end()] (size ${n}).`);
        if (n >= MAX) fail(limitMsg());
        if (i < n - i) {
          if (i > 0) r.snap(range(0, i), 'shift', `Index ${i} is nearer the front, so the ${i} element(s) before it move one slot toward the front.`);
          dq.start--;
        } else if (i < n) {
          r.snap(range(i, n), 'shift', `Index ${i} is nearer the back, so elements ${i}..${n - 1} move one slot toward the back.`);
        }
        d.splice(i, 0, val);
        r.snap([i], 'insert', `Construct ${val} at index ${i}. A deque moves whichever side is shorter.`);
        r.result = sz();
        break;
      }
      case 'erase': {
        const i = arg(a, 0, 'index');
        if (i < 0 || i >= n) fail(`Undefined behavior: erase() needs a valid element, but index ${i} is out of range (size ${n}).`);
        r.snap([i], 'remove', `Destroy ${d[i]} at index ${i}.`);
        const front = i <= Math.trunc((n - 1) / 2);
        d.splice(i, 1);
        if (front) {
          dq.start++;
          if (i > 0) r.snap(range(0, i), 'shift', `Nearer the front: the ${i} element(s) before the gap move one slot back.`);
        } else if (i < n - 1) {
          r.snap(range(i, n - 1), 'shift', 'Nearer the back: the elements after the gap move one slot forward.');
        }
        r.result = sz();
        break;
      }
      case 'clear':
        if (n > 0) r.snap(range(0, n), 'remove', `Destroy all ${n} elements and release the blocks.`);
        d.length = 0;
        dq.start = 0;
        r.snap([], 'done', 'size 0');
        r.result = sz();
        break;
      case 'assign':
        if (a.length > MAX) fail(limitMsg());
        dq.data = a.slice();
        dq.start = 0;
        r.snap(range(0, a.length), 'insert', `Replace the contents with ${a.length} element(s).`);
        r.result = sz();
        break;
      default:
        fail(`std::deque has no operation '${op}'.`);
    }
  }

  // ----- std::list ------------------------------------------------------------
  function runList(r, op, a) {
    if (opCommon(lst, r, op, a)) return;
    const nodes = lst.nodes;
    const n = nodes.length;
    const sz = () => `size ${lst.nodes.length}`;
    const walkTo = (i) => {
      for (let k = 0; k < i; k++) r.snap([k], 'visit', `++it: follow the next pointer (hop ${k + 1} of ${i}). Lists have no random access.`);
    };

    switch (op) {
      case 'push_back':
      case 'push_front': {
        const val = arg(a, 0, 'value');
        if (n >= MAX) fail(limitMsg());
        const back = op === 'push_back';
        if (back) nodes.push(lst.node(val)); else nodes.unshift(lst.node(val));
        r.snap([back ? n : 0], 'insert', `Allocate a new node and link it at the ${back ? 'back' : 'front'}: two pointer updates, O(1). No other node moves.`);
        r.result = sz();
        break;
      }
      case 'pop_back':
      case 'pop_front': {
        if (n === 0) fail(`Undefined behavior: ${op}() on an empty list.`);
        const back = op === 'pop_back';
        r.snap([back ? n - 1 : 0], 'remove', `Unlink the ${back ? 'last' : 'first'} node and free it: O(1).`);
        if (back) nodes.pop(); else nodes.shift();
        r.snap([], 'done', `${sz()}.`);
        r.result = sz();
        break;
      }
      case 'insert': {
        const i = arg(a, 0, 'index'), val = arg(a, 1, 'value');
        if (i < 0 || i > n) fail(`Undefined behavior: insert position ${i} is outside [begin(), end()] (size ${n}).`);
        if (n >= MAX) fail(limitMsg());
        walkTo(i);
        nodes.splice(i, 0, lst.node(val));
        r.snap([i], 'insert', 'Link a new node before the iterator: O(1) once you are there (getting there was O(i)).');
        r.result = sz();
        break;
      }
      case 'erase': {
        const i = arg(a, 0, 'index');
        if (i < 0 || i >= n) fail(`Undefined behavior: erase() needs a valid element, but index ${i} is out of range (size ${n}).`);
        walkTo(i);
        r.snap([i], 'remove', `Unlink node ${nodes[i].v}: its neighbours now point at each other. Other iterators stay valid.`);
        nodes.splice(i, 1);
        r.snap([], 'done', `${sz()}.`);
        r.result = sz();
        break;
      }
      case 'remove': {
        const val = arg(a, 0, 'value');
        const hits = [];
        nodes.forEach((nd, k) => {
          r.snap([k], 'compare', `${nd.v} == ${val} ?`);
          if (nd.v === val) hits.push(k);
        });
        if (hits.length) r.snap(hits, 'remove', `Unlink every node equal to ${val}.`);
        lst.nodes = nodes.filter((nd) => nd.v !== val);
        r.snap([], 'done', `Removed ${hits.length} node(s).`);
        r.result = `removed ${hits.length}, ${sz()}`;
        break;
      }
      case 'unique': {
        const dups = [];
        nodes.forEach((nd, k) => { if (k > 0 && nd.v === nodes[k - 1].v) dups.push(k); });
        if (dups.length) r.snap(dups, 'remove', 'These nodes equal the node right before them.');
        lst.nodes = nodes.filter((nd, k) => !(k > 0 && nd.v === nodes[k - 1].v));
        r.snap([], 'done', `Removed ${dups.length} consecutive duplicate(s). Tip: sort() first to remove all duplicates.`);
        r.result = `removed ${dups.length}, ${sz()}`;
        break;
      }
      case 'sort':
        r.snap(range(0, n), 'visit', 'list::sort() is a merge sort that relinks nodes. No value is copied: each node keeps its address.');
        nodes.sort((x, y) => x.v - y.v); // Array.prototype.sort is stable, like list::sort
        r.snap(range(0, n), 'sorted', 'Sorted. Turn on "Memory addresses": each value kept its own node.');
        r.result = `sorted ${n} node(s)`;
        break;
      case 'reverse':
        nodes.reverse();
        r.snap(range(0, n), 'relink', "Every node's prev/next pointers were swapped. Values never moved.");
        r.result = `reversed ${n} node(s)`;
        break;
      case 'clear':
        if (n > 0) r.snap(range(0, n), 'remove', `Unlink and free all ${n} nodes.`);
        lst.nodes = [];
        r.snap([], 'done', 'size 0');
        r.result = sz();
        break;
      case 'assign':
        if (a.length > MAX) fail(limitMsg());
        lst.nodes = a.map((v) => lst.node(v));
        r.snap(range(0, a.length), 'insert', `Replace the contents with ${a.length} node(s).`);
        r.result = sz();
        break;
      case 'at':
      case 'set':
        fail('std::list has no random access (no at() or operator[]). Walk with an iterator instead.');
        break;
      default:
        fail(`std::list has no operation '${op}'.`);
    }
  }

  // ----- container adapters (mirror of runStack / runQueue / runPQ) ---------------
  const MAX_HEAP = 15;
  const heapLimitMsg = () => `Visualizer limit: at most ${MAX_HEAP} elements, so the tree stays readable.`;

  // stack and queue sit on a deque: model its slot addresses like dq above
  function dequeLike(base) {
    return {
      data: [], start: 0,
      elems() { return this.data.slice(); },
      addrs() {
        return this.data.map((_, i) => {
          const slot = this.start + i;
          return base + Math.floor(slot / BLOCK) * 0x40 + mod(slot, BLOCK) * 4;
        });
      },
      cap() { return -1; }, off() { return 0; },
    };
  }
  const stk = dequeLike(0x60000);
  const que = dequeLike(0x70000);
  const pq = {
    data: [], base: 0x80000,
    elems() { return this.data.slice(); },
    addrs() { return this.data.map((_, i) => this.base + 4 * i); },
    cap() { return -1; }, off() { return 0; },
  };
  Object.assign(C, { stack: stk, queue: que, priority_queue: pq });

  function runStack(r, op, a) {
    const d = stk.data;
    const n = d.length;
    const sz = () => `size ${stk.data.length}`;
    switch (op) {
      case 'push': {
        const val = arg(a, 0, 'value');
        if (n >= MAX) fail(limitMsg());
        d.push(val);
        r.snap([n], 'insert', `push(${val}) calls c.push_back(): ${val} is the new top. O(1)`);
        r.result = sz();
        break;
      }
      case 'pop':
        if (n === 0) fail('Undefined behavior: pop() on an empty stack.');
        r.snap([n - 1], 'remove', `pop() calls c.pop_back(): the top (${d[n - 1]}) is removed. pop() returns void, so read top() first if you need the value.`);
        d.pop();
        r.snap(n > 1 ? [n - 2] : [], 'done', n > 1 ? `New top: ${d[n - 2]}.` : 'The stack is now empty.');
        r.result = sz();
        break;
      case 'top':
        if (n === 0) fail('Undefined behavior: top() on an empty stack.');
        r.snap([n - 1], 'read', 'top() returns c.back(): the only element a stack lets you see.');
        r.result = `top() → ${d[n - 1]}`;
        break;
      case 'size':
      case 'empty':
        opCommon(stk, r, op, a);
        break;
      case 'assign':
        if (a.length > MAX) fail(limitMsg());
        stk.data = a.slice();
        stk.start = 0;
        r.snap(range(0, a.length), 'insert', 'Pushed the values in order: the last one pushed is on top.');
        r.result = sz();
        break;
      case 'clear':
        if (n > 0) r.snap(range(0, n), 'remove', 'std::stack has no clear(): assign an empty stack instead.');
        stk.data = [];
        stk.start = 0;
        r.snap([], 'done', 'size 0');
        r.result = sz();
        break;
      default:
        fail(`std::stack has no operation '${op}'.`);
    }
  }

  function runQueue(r, op, a) {
    const d = que.data;
    const n = d.length;
    const sz = () => `size ${que.data.length}`;
    switch (op) {
      case 'push': {
        const val = arg(a, 0, 'value');
        if (n >= MAX) fail(limitMsg());
        d.push(val);
        r.snap([n], 'insert', `push(${val}) calls c.push_back(): it joins at the back of the line. O(1)`);
        r.result = sz();
        break;
      }
      case 'pop':
        if (n === 0) fail('Undefined behavior: pop() on an empty queue.');
        r.snap([0], 'remove', `pop() calls c.pop_front(): the front (${d[0]}) leaves first. First in, first out. pop() returns void.`);
        d.shift();
        que.start++;
        r.snap(n > 1 ? [0] : [], 'done', n > 1 ? `New front: ${d[0]}.` : 'The queue is now empty.');
        r.result = sz();
        break;
      case 'front':
      case 'back': {
        if (n === 0) fail(`Undefined behavior: ${op}() on an empty queue.`);
        const front = op === 'front';
        r.snap([front ? 0 : n - 1], 'read', front ? 'front(): the oldest element, the next one to leave.'
                                                  : 'back(): the newest element, the last one that joined.');
        r.result = `${op}() → ${front ? d[0] : d[n - 1]}`;
        break;
      }
      case 'size':
      case 'empty':
        opCommon(que, r, op, a);
        break;
      case 'assign':
        if (a.length > MAX) fail(limitMsg());
        que.data = a.slice();
        que.start = 0;
        r.snap(range(0, a.length), 'insert', 'Pushed the values in order: the first one pushed is at the front.');
        r.result = sz();
        break;
      case 'clear':
        if (n > 0) r.snap(range(0, n), 'remove', 'std::queue has no clear(): assign an empty queue instead.');
        que.data = [];
        que.start = 0;
        r.snap([], 'done', 'size 0');
        r.result = sz();
        break;
      default:
        fail(`std::queue has no operation '${op}'.`);
    }
  }

  function pqPush(h, v) { // plain sift-up, used by assign
    h.push(v);
    let i = h.length - 1;
    while (i > 0) {
      const p = Math.floor((i - 1) / 2);
      if (!(h[p] < h[i])) break;
      [h[p], h[i]] = [h[i], h[p]];
      i = p;
    }
  }

  function runPQ(r, op, a) {
    const h = pq.data;
    const n = h.length;
    const sz = () => `size ${pq.data.length}`;
    const siftUp = (i) => {
      while (i > 0) {
        const p = Math.floor((i - 1) / 2);
        r.snap([i, p], 'compare', `Is the parent ${h[p]} < ${h[i]} ?`);
        if (!(h[p] < h[i])) { r.snap([i], 'sorted', 'No: the heap rule (parent ≥ child) holds, so stop.'); return; }
        [h[p], h[i]] = [h[i], h[p]];
        r.snap([p, i], 'swap', 'Yes: swap with the parent (sift up).');
        i = p;
      }
      r.snap([0], 'sorted', 'Reached the root.');
    };
    switch (op) {
      case 'push': {
        const val = arg(a, 0, 'value');
        if (n >= MAX_HEAP) fail(heapLimitMsg());
        h.push(val);
        r.snap([n], 'insert', `Append ${val} to the end of c: the next free spot in the bottom row of the tree.`);
        siftUp(n);
        r.result = sz();
        break;
      }
      case 'pop': {
        if (n === 0) fail('Undefined behavior: pop() on an empty priority_queue.');
        r.snap([0], 'remove', `pop() removes top() = ${h[0]}, the largest element (the root).`);
        let hole = 0;
        if (n > 1) {
          let child = 0;
          for (;;) {
            child = 2 * child + 1;
            if (child + 1 < n && h[child] < h[child + 1]) child++;
            r.snap([hole, child], 'compare', `The larger child here is ${h[child]}.`);
            [h[hole], h[child]] = [h[child], h[hole]];
            r.snap([hole, child], 'swap', `Move ${h[hole]} up. The removed top sinks toward a leaf.`);
            hole = child;
            if (child > Math.trunc((n - 2) / 2)) break;
          }
          if (hole !== n - 1) {
            [h[hole], h[n - 1]] = [h[n - 1], h[hole]];
            r.snap([hole, n - 1], 'swap', `Move the last element (${h[hole]}) into that leaf; the removed top goes to the very end.`);
          }
        }
        h.pop();
        r.snap([], 'done', 'c.pop_back() deletes the old top from the end of the vector.');
        if (n > 1 && hole !== n - 1) siftUp(hole);
        r.result = sz();
        break;
      }
      case 'top':
        if (n === 0) fail('Undefined behavior: top() on an empty priority_queue.');
        r.snap([0], 'read', 'top() returns c.front(): the root is always the largest element. O(1)');
        r.result = `top() → ${h[0]}`;
        break;
      case 'size':
      case 'empty':
        opCommon(pq, r, op, a);
        break;
      case 'assign':
        if (a.length > MAX_HEAP) fail(heapLimitMsg());
        pq.data = [];
        a.forEach((v) => pqPush(pq.data, v));
        r.snap(range(0, a.length), 'insert', 'Pushed the values one by one; the largest ends up at the root.');
        r.result = sz();
        break;
      case 'clear':
        if (n > 0) r.snap(range(0, n), 'remove', 'std::priority_queue has no clear(): assign an empty one instead.');
        pq.data = [];
        r.snap([], 'done', 'size 0');
        r.result = sz();
        break;
      default:
        fail(`std::priority_queue has no operation '${op}'.`);
    }
  }

  // ----- entry point ------------------------------------------------------------
  function parseArgs(s) {
    return String(s).split(',').map((t) => t.trim()).filter(Boolean).map((t) => {
      if (!/^[+-]?\d+$/.test(t)) fail(`Not an integer: ${t}`);
      const v = Number(t);
      if (v < -999999 || v > 999999) fail('Values must be between -999999 and 999999.');
      return v;
    });
  }

  const runners = {
    array: runArray, vector: runVector, deque: runDeque, list: runList,
    stack: runStack, queue: runQueue, priority_queue: runPQ,
  };

  function exec(ds, op, argStr) {
    const c = C[ds];
    const r = {
      engine: 'js', ok: true, error: '', result: '', steps: [],
      snap(h, k, n) { this.steps.push(snapOf(c, h, k, n)); },
    };
    try {
      if (!c) fail(`Unknown data structure: ${ds}`);
      runners[ds](r, op, parseArgs(argStr));
    } catch (err) {
      if (!(err instanceof VizError)) console.error(err);
      r.ok = false;
      r.error = err.message;
    }
    const out = { engine: r.engine, ok: r.ok, error: r.error, result: r.result, steps: r.steps };
    out.state = c ? snapOf(c, [], '', '') : { e: [], a: [], h: [], k: '', n: '', cap: -1, off: 0 };
    return out;
  }

  window.JSEngine = { exec };
})();
