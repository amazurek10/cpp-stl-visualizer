// catalog.js — what each data structure is and which functions it offers.
// To add a new structure later: add an entry to `structures`, list it in
// `groups`, and implement its operations in both engines.
(function () {
  'use strict';

  const list = (vals) => `{${vals.join(', ')}}`;

  // Reusable operation definitions. `v` is the variable name (arr, v, dq, lst).
  const OPS = {
    push_back: (v, cx = 'Amortized O(1)') => ({
      id: 'push_back', group: 'Modifiers', sig: 'void push_back(const T& value);', cx,
      desc: 'Adds an element to the end.',
      args: [{ key: 'value', kind: 'value' }],
      code: (a) => `${v}.push_back(${a.value});`,
    }),
    push_front: (v, cx = 'O(1)') => ({
      id: 'push_front', group: 'Modifiers', sig: 'void push_front(const T& value);', cx,
      desc: 'Adds an element to the front.',
      args: [{ key: 'value', kind: 'value' }],
      code: (a) => `${v}.push_front(${a.value});`,
    }),
    pop_back: (v) => ({
      id: 'pop_back', group: 'Modifiers', sig: 'void pop_back();', cx: 'O(1)',
      desc: 'Removes the last element. Calling it on an empty container is undefined behavior.',
      args: [], code: () => `${v}.pop_back();`,
    }),
    pop_front: (v) => ({
      id: 'pop_front', group: 'Modifiers', sig: 'void pop_front();', cx: 'O(1)',
      desc: 'Removes the first element. Calling it on an empty container is undefined behavior.',
      args: [], code: () => `${v}.pop_front();`,
    }),
    insert: (v, cx, desc) => ({
      id: 'insert', group: 'Modifiers', sig: 'iterator insert(const_iterator pos, const T& value);', cx, desc,
      args: [{ key: 'index', kind: 'index', insert: true }, { key: 'value', kind: 'value' }],
      code: (a) => `${v}.insert(${a.index == 0 ? `${v}.begin()` : `std::next(${v}.begin(), ${a.index})`}, ${a.value});`,
    }),
    erase: (v, cx, desc) => ({
      id: 'erase', group: 'Modifiers', sig: 'iterator erase(const_iterator pos);', cx, desc,
      args: [{ key: 'index', kind: 'index' }],
      code: (a) => `${v}.erase(${a.index == 0 ? `${v}.begin()` : `std::next(${v}.begin(), ${a.index})`});`,
    }),
    clear: (v) => ({
      id: 'clear', group: 'Modifiers', sig: 'void clear() noexcept;', cx: 'O(n)',
      desc: 'Destroys every element. size() becomes 0.',
      args: [], code: () => `${v}.clear();`,
    }),
    assign: (v, sig = 'void assign(std::initializer_list<T> il);') => ({
      id: 'assign', group: 'Modifiers', sig, cx: 'O(n)',
      desc: 'Replaces the whole contents with the listed values.',
      args: [{ key: 'values', kind: 'list' }],
      code: (a) => `${v} = ${list(a.values)};`,
    }),
    at: (v) => ({
      id: 'at', group: 'Element access', sig: 'reference at(size_type pos);', cx: 'O(1)',
      desc: 'Bounds-checked access: throws std::out_of_range if pos >= size().',
      args: [{ key: 'index', kind: 'index' }],
      code: (a) => `std::cout << ${v}.at(${a.index}) << '\\n';`,
    }),
    set: (v) => ({
      id: 'set', label: 'operator[]', group: 'Element access', sig: 'reference operator[](size_type pos);', cx: 'O(1)',
      desc: 'Unchecked access, used here to write a value. An out-of-range index is undefined behavior.',
      args: [{ key: 'index', kind: 'index' }, { key: 'value', kind: 'value' }],
      code: (a) => `${v}[${a.index}] = ${a.value};`,
    }),
    front: (v) => ({
      id: 'front', group: 'Element access', sig: 'reference front();', cx: 'O(1)',
      desc: 'Reference to the first element (undefined behavior if empty).',
      args: [], code: () => `std::cout << ${v}.front() << '\\n';`,
    }),
    back: (v) => ({
      id: 'back', group: 'Element access', sig: 'reference back();', cx: 'O(1)',
      desc: 'Reference to the last element (undefined behavior if empty).',
      args: [], code: () => `std::cout << ${v}.back() << '\\n';`,
    }),
    size: (v) => ({
      id: 'size', group: 'Capacity', sig: 'size_type size() const noexcept;', cx: 'O(1)',
      desc: 'Number of elements.', args: [], code: () => `std::cout << ${v}.size() << '\\n';`,
    }),
    empty: (v) => ({
      id: 'empty', group: 'Capacity', sig: 'bool empty() const noexcept;', cx: 'O(1)',
      desc: 'True when size() == 0.', args: [], code: () => `std::cout << std::boolalpha << ${v}.empty() << '\\n';`,
    }),
    sort: (v) => ({
      id: 'sort', label: 'std::sort', group: 'Algorithms', sig: 'void std::sort(RandomIt first, RandomIt last);', cx: 'O(n log n)',
      desc: 'Sorts ascending. Real std::sort is an introsort; the animation shows its quicksort partitioning.',
      args: [], code: () => `std::sort(${v}.begin(), ${v}.end());`,
    }),
    reverse: (v) => ({
      id: 'reverse', label: 'std::reverse', group: 'Algorithms', sig: 'void std::reverse(BidirIt first, BidirIt last);', cx: 'O(n)',
      desc: 'Reverses the order by swapping pairs from both ends.',
      args: [], code: () => `std::reverse(${v}.begin(), ${v}.end());`,
    }),
    find: (v) => ({
      id: 'find', label: 'std::find', group: 'Algorithms', sig: 'InputIt std::find(InputIt first, InputIt last, const T& value);', cx: 'O(n)',
      desc: 'Linear search: walks from begin() until it finds the value or reaches end().',
      args: [{ key: 'value', kind: 'value' }], scoped: true,
      code: (a) => `auto it = std::find(${v}.begin(), ${v}.end(), ${a.value});`,
    }),
  };

  const structures = {
    array: {
      title: 'std::array', type: (s) => `std::array<int, ${s.cap}>`, header: 'array', v: 'arr',
      memory: 'Contiguous · fixed size',
      blurb: 'A fixed-size wrapper around a C-style array. N is part of the type, so it is decided at compile time: the array can never grow or shrink, and it needs no heap allocation.',
      facts: ['Random access O(1)', 'Size fixed at compile time', 'No heap allocation', 'Never reallocates'],
      decl: (vals, s) => `std::array<int, ${s ? s.cap : 8}> arr = ${list(vals)};`,
      seed: [5, 2, 9, 1, 7, 3, 8, 4],
      includes: ['array', 'algorithm', 'iostream'],
      ops: [
        OPS.at('arr'), OPS.set('arr'), OPS.front('arr'), OPS.back('arr'),
        OPS.size('arr'),
        { ...OPS.empty('arr'), desc: 'True when size() == 0. A std::array\'s size is fixed by its type, so this is always false unless N is 0. Use "change N" → 0 to see true.' },
        {
          id: 'fill', group: 'Modifiers', sig: 'void fill(const T& value);', cx: 'O(n)',
          desc: 'Assigns the same value to every element.',
          args: [{ key: 'value', kind: 'value' }], code: (a) => `arr.fill(${a.value});`,
        },
        OPS.assign('arr', 'array& operator=(const array& other);  // from a braced list'),
        OPS.sort('arr'), OPS.reverse('arr'), OPS.find('arr'),
        {
          id: 'make', label: 'change N', group: 'Setup', sig: 'template<class T, std::size_t N> struct array;', cx: 'compile time',
          desc: 'Declare a new array with a different N. Because N is part of the type, this is a brand-new variable, not a resize.',
          args: [{ key: 'N', kind: 'select', options: [0, 5, 8, 10, 12], def: 10 }], newDecl: true,
          code: (a) => `std::array<int, ${a.N}> arr{};`,
        },
      ],
    },

    vector: {
      title: 'std::vector', type: () => 'std::vector<int>', header: 'vector', v: 'v',
      memory: 'Contiguous · dynamic size',
      blurb: 'A growable array on the heap. Elements are stored contiguously. When it runs out of capacity it allocates a bigger buffer (libc++ and libstdc++ double it, MSVC grows by 1.5×) and moves every element over.',
      facts: ['Random access O(1)', 'push_back amortized O(1)', 'Insert/erase in the middle O(n)', 'Reallocation invalidates iterators'],
      decl: (vals) => `std::vector<int> v = ${list(vals)};`,
      seed: [4, 1, 7],
      includes: ['vector', 'algorithm', 'iostream'],
      ops: [
        OPS.push_back('v'), OPS.pop_back('v'),
        OPS.insert('v', 'O(n − pos)', 'Inserts before position pos; every later element shifts right.'),
        OPS.erase('v', 'O(n − pos)', 'Removes the element at pos; every later element shifts left.'),
        OPS.clear('v'), OPS.assign('v'),
        {
          id: 'resize', group: 'Modifiers', sig: 'void resize(size_type count, const T& value);', cx: 'O(|count − size|)',
          desc: 'Changes size(). New elements get value; extra elements are destroyed.',
          args: [{ key: 'n', label: 'count', kind: 'count', def: 6 }, { key: 'value', kind: 'value', def: 0 }],
          code: (a) => `${'v'}.resize(${a.n}, ${a.value});`,
        },
        OPS.at('v'), OPS.set('v'), OPS.front('v'), OPS.back('v'),
        OPS.size('v'), OPS.empty('v'),
        {
          id: 'capacity', group: 'Capacity', sig: 'size_type capacity() const noexcept;', cx: 'O(1)',
          desc: 'How many elements fit before the next reallocation.',
          args: [], code: () => "std::cout << v.capacity() << '\\n';",
        },
        {
          id: 'reserve', group: 'Capacity', sig: 'void reserve(size_type new_cap);', cx: 'O(n) if it reallocates',
          desc: 'Ensures capacity is at least new_cap. Never shrinks. Use it to avoid repeated reallocations.',
          args: [{ key: 'n', label: 'new_cap', kind: 'count', def: 16 }], code: (a) => `v.reserve(${a.n});`,
        },
        {
          id: 'shrink_to_fit', group: 'Capacity', sig: 'void shrink_to_fit();', cx: 'O(n)',
          desc: 'Asks the vector to drop unused capacity (a non-binding request).',
          args: [], code: () => 'v.shrink_to_fit();',
        },
        OPS.sort('v'), OPS.reverse('v'), OPS.find('v'),
      ],
    },

    deque: {
      title: 'std::deque', type: () => 'std::deque<int>', header: 'deque', v: 'dq',
      memory: 'Chunked · blocks + map',
      blurb: 'A double-ended queue. Elements live in fixed-size blocks, tracked by a "map" of block pointers. It can grow at both ends in O(1) without moving existing elements, and still offers random access.',
      facts: ['push/pop at both ends O(1)', 'Random access O(1)', 'Not contiguous', 'Insert in the middle moves the shorter side'],
      decl: (vals) => `std::deque<int> dq = ${list(vals)};`,
      seed: [3, 6, 9, 12, 15],
      includes: ['deque', 'algorithm', 'iostream'],
      ops: [
        OPS.push_back('dq', 'O(1)'), OPS.push_front('dq'), OPS.pop_back('dq'), OPS.pop_front('dq'),
        OPS.insert('dq', 'O(min(pos, n − pos))', 'Inserts before pos, shifting whichever side (front or back) is shorter.'),
        OPS.erase('dq', 'O(min(pos, n − pos))', 'Removes the element at pos, shifting whichever side is shorter.'),
        OPS.clear('dq'), OPS.assign('dq'),
        OPS.at('dq'), OPS.set('dq'), OPS.front('dq'), OPS.back('dq'),
        OPS.size('dq'), OPS.empty('dq'),
        OPS.sort('dq'), OPS.reverse('dq'), OPS.find('dq'),
      ],
    },

    list: {
      title: 'std::list', type: () => 'std::list<int>', header: 'list', v: 'lst',
      memory: 'Node-based · doubly linked',
      blurb: 'A doubly linked list. Each element lives in its own heap node with prev/next pointers. Inserting or erasing anywhere is O(1) once you have an iterator, but reaching position i means walking i nodes.',
      facts: ['Insert/erase O(1) at an iterator', 'No random access', 'Iterators stay valid', 'Has its own sort(), remove(), unique()'],
      decl: (vals) => `std::list<int> lst = ${list(vals)};`,
      seed: [8, 3, 5, 3, 1],
      includes: ['list', 'algorithm', 'iostream'],
      ops: [
        OPS.push_back('lst', 'O(1)'), OPS.push_front('lst'), OPS.pop_back('lst'), OPS.pop_front('lst'),
        OPS.insert('lst', 'O(1) + walk O(pos)', 'Links a new node before pos. The link is O(1); walking to pos is O(pos).'),
        OPS.erase('lst', 'O(1) + walk O(pos)', 'Unlinks the node at pos. Other iterators stay valid.'),
        OPS.clear('lst'), OPS.assign('lst'),
        {
          id: 'remove', group: 'Operations', sig: 'size_type remove(const T& value);', cx: 'O(n)',
          desc: 'Removes every node equal to value (a member function, unlike std::remove).',
          args: [{ key: 'value', kind: 'value' }], code: (a) => `lst.remove(${a.value});`,
        },
        {
          id: 'unique', group: 'Operations', sig: 'size_type unique();', cx: 'O(n)',
          desc: 'Removes consecutive duplicate nodes.',
          args: [], code: () => 'lst.unique();',
        },
        {
          id: 'sort', label: 'sort', group: 'Operations', sig: 'void sort();', cx: 'O(n log n)',
          desc: 'Member merge sort. std::sort cannot be used on a list because it needs random-access iterators.',
          args: [], code: () => 'lst.sort();',
        },
        {
          id: 'reverse', label: 'reverse', group: 'Operations', sig: 'void reverse() noexcept;', cx: 'O(n)',
          desc: 'Reverses the list by relinking nodes.',
          args: [], code: () => 'lst.reverse();',
        },
        OPS.front('lst'), OPS.back('lst'),
        OPS.size('lst'), OPS.empty('lst'),
        OPS.find('lst'),
      ],
    },

    // ----- container adapters ------------------------------------------------
    stack: {
      title: 'std::stack', type: () => 'std::stack<int>', header: 'stack', v: 's',
      memory: 'Adapter · LIFO on top of std::deque',
      blurb: 'A last-in, first-out wrapper around another container (std::deque by default). You can only reach the top: push puts an element on top, pop removes it, top looks at it. No iteration, no indexing.',
      facts: ['Last in, first out', 'push / pop / top O(1)', 'Only the top is visible', 'Underlying container: std::deque'],
      decl: (vals) => adapterDecl('std::stack<int>', 's', vals),
      describe: (st) => `s (bottom → top): {${st.e.join(', ')}}`,
      seed: [2, 5, 9],
      includes: ['stack', 'iostream'],
      ops: [
        adapterPush('s', 'O(1)', 'Puts value on top of the stack.'),
        adapterPop('s', 'O(1)', 'Removes the top element. It returns void, so call top() first if you need the value. Undefined behavior if empty.'),
        {
          id: 'top', group: 'Element access', sig: 'reference top();', cx: 'O(1)',
          desc: 'The element on top: the last one pushed. Undefined behavior if empty.',
          args: [], code: () => "std::cout << s.top() << '\\n';",
        },
        OPS.size('s'), OPS.empty('s'),
        ...adapterHelpers('std::stack<int>', 's'),
      ],
    },

    queue: {
      title: 'std::queue', type: () => 'std::queue<int>', header: 'queue', v: 'q',
      memory: 'Adapter · FIFO on top of std::deque',
      blurb: 'A first-in, first-out wrapper around another container (std::deque by default), like a line at a shop. Elements join at the back with push and leave from the front with pop.',
      facts: ['First in, first out', 'push / pop O(1)', 'See only front() and back()', 'Underlying container: std::deque'],
      decl: (vals) => adapterDecl('std::queue<int>', 'q', vals),
      describe: (st) => `q (front → back): {${st.e.join(', ')}}`,
      seed: [3, 7, 1],
      includes: ['queue', 'iostream'],
      ops: [
        adapterPush('q', 'O(1)', 'Adds value at the back of the queue.'),
        adapterPop('q', 'O(1)', 'Removes the front element (the oldest). It returns void. Undefined behavior if empty.'),
        { ...OPS.front('q'), desc: 'The oldest element: the next one to leave. Undefined behavior if empty.' },
        { ...OPS.back('q'), desc: 'The newest element: the last one pushed. Undefined behavior if empty.' },
        OPS.size('q'), OPS.empty('q'),
        ...adapterHelpers('std::queue<int>', 'q'),
      ],
    },

    priority_queue: {
      title: 'std::priority_queue', type: () => 'std::priority_queue<int>', header: 'queue', v: 'pq',
      memory: 'Adapter · max-heap on top of std::vector',
      blurb: 'A queue where the largest element always comes out first. It is stored as a binary heap inside a std::vector: every parent is at least as large as its children, so the largest is always at the root. The children of slot i are slots 2i+1 and 2i+2.',
      facts: ['top() is always the largest', 'push / pop O(log n)', 'top O(1)', 'Binary heap in a std::vector'],
      decl: (vals) => adapterDecl('std::priority_queue<int>', 'pq', vals),
      describe: (st) => `pq heap: {${st.e.join(', ')}}${st.e.length ? `, top = ${st.e[0]}` : ''}`,
      seed: [5, 1, 8, 3, 9],
      maxRandom: 15,
      includes: ['queue', 'iostream'],
      ops: [
        adapterPush('pq', 'O(log n)', 'Adds value at the end of the heap, then sifts it up: it swaps with its parent while the parent is smaller.'),
        adapterPop('pq', 'O(log n)', 'Removes the largest element (the root), then repairs the heap. It returns void. Undefined behavior if empty.'),
        {
          id: 'top', group: 'Element access', sig: 'const_reference top() const;', cx: 'O(1)',
          desc: 'The largest element, always at the root of the heap. Undefined behavior if empty.',
          args: [], code: () => "std::cout << pq.top() << '\\n';",
        },
        OPS.size('pq'), OPS.empty('pq'),
        ...adapterHelpers('std::priority_queue<int>', 'pq'),
      ],
    },
  };

  // Helpers for the adapters ----------------------------------------------------
  function pushLoop(v, vals) { return `for (int x : {${vals.join(', ')}}) ${v}.push(x);`; }

  function adapterDecl(type, v, vals) {
    return vals.length ? [`${type} ${v};`, pushLoop(v, vals)] : [`${type} ${v};`];
  }

  function adapterPush(v, cx, desc) {
    return {
      id: 'push', group: 'Modifiers', sig: 'void push(const value_type& value);', cx, desc,
      args: [{ key: 'value', kind: 'value' }], code: (a) => `${v}.push(${a.value});`,
    };
  }

  function adapterPop(v, cx, desc) {
    return { id: 'pop', group: 'Modifiers', sig: 'void pop();', cx, desc, args: [], code: () => `${v}.pop();` };
  }

  // Adapters have no assign() or clear(). The Random fill / Reset / Clear
  // buttons still need them, so these are hidden (not listed under Functions)
  // and written as the real C++ you would use instead.
  function adapterHelpers(type, v) {
    return [
      {
        id: 'assign', hidden: true, group: 'Modifiers', sig: '', cx: 'O(n)', desc: '',
        args: [{ key: 'values', kind: 'list' }],
        code: (a) => `${v} = ${type}();\n${pushLoop(v, a.values)}`,
      },
      {
        id: 'clear', hidden: true, group: 'Modifiers', sig: '', cx: 'O(n)', desc: '', btn: `${v} = ${type}()`,
        args: [], code: () => `${v} = ${type}();`,
      },
    ];
  }

  const groups = [
    { name: 'Sequence containers', items: ['array', 'vector', 'deque', 'list'] },
    { name: 'Container adapters', items: ['stack', 'queue', 'priority_queue'] },
    { name: 'Associative', soon: ['set', 'map'] },
    { name: 'Unordered', soon: ['unordered_set', 'unordered_map'] },
    { name: 'Trees & graphs', soon: ['binary tree', 'graph'] },
  ];

  const GROUP_ORDER = ['Modifiers', 'Element access', 'Capacity', 'Operations', 'Algorithms', 'Setup'];

  window.Catalog = { structures, groups, GROUP_ORDER };
})();
