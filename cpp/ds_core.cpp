// ds_core.cpp — the C++ engine behind the STL Visualizer.
//
// Every operation runs on a REAL standard-library container (std::array,
// std::vector, std::deque, std::list). While it runs, the engine records
// snapshots ("steps") that the web page animates, and returns them as JSON.
//
// Build for the browser (needs Emscripten):   ./build.ps1   or   ./build.sh
// Build as a terminal program to test it:     g++ -std=c++17 -O2 cpp/ds_core.cpp -o ds_cli
//   then type lines like:   vector push_back 42
//                           vector insert 0,7
//                           list sort
//
// Exported API (called from JavaScript):
//   const char* ds_exec(const char* ds, const char* op, const char* args)
//     ds   : "array" | "vector" | "deque" | "list" | "stack" | "queue" | "priority_queue"
//     op   : operation id, e.g. "push_back", "insert", "sort"
//     args : comma-separated integers, e.g. "2,42"

#include <algorithm>
#include <array>
#include <cstddef>
#include <cstdint>
#include <deque>
#include <functional>
#include <iterator>
#include <list>
#include <queue>
#include <sstream>
#include <stack>
#include <stdexcept>
#include <string>
#include <type_traits>
#include <variant>
#include <vector>

#ifdef __EMSCRIPTEN__
#include <emscripten/emscripten.h>
#define DS_EXPORT extern "C" EMSCRIPTEN_KEEPALIVE
#else
#include <iostream>
#define DS_EXPORT extern "C"
#endif

namespace viz {

constexpr std::size_t kMaxElems = 32;    // keep the picture readable
constexpr std::size_t kMaxReserve = 64;
constexpr long kBlock = 4;               // simulated deque block size (real ones hold ~4 KiB)

using Args = std::vector<int>;
using Idx = std::vector<int>;

// One frame of the animation: the container's contents plus what to highlight.
struct Step {
    std::vector<int> elems;
    std::vector<std::uintptr_t> addrs;   // real addresses of each element
    Idx hl;                              // highlighted positions
    std::string kind;                    // compare, swap, insert, remove, read, ...
    std::string note;                    // human explanation
    long long cap = -1;                  // capacity (vector) or N (array), -1 = n/a
    long off = 0;                        // deque: slot of the front element in its block
};

struct Recorder {
    std::vector<Step> steps;
    std::string result;
    std::string error;
    Step state;
};

std::string str(long long v) { return std::to_string(v); }

long mod(long x, long m) { return ((x % m) + m) % m; }

Idx range(int from, int to) {
    Idx out;
    for (int i = from; i < to; ++i) out.push_back(i);
    return out;
}

int arg(const Args& a, std::size_t i, const char* name) {
    if (i >= a.size()) throw std::invalid_argument(std::string("Missing argument: ") + name);
    return a[i];
}

std::string limitMsg() {
    return "Visualizer limit: at most " + str(kMaxElems) + " elements, so the picture stays readable.";
}

template <class C>
Step capture(const C& c, long long cap, long off) {
    Step s;
    for (const auto& x : c) {
        s.elems.push_back(x);
        s.addrs.push_back(reinterpret_cast<std::uintptr_t>(&x));
    }
    s.cap = cap;
    s.off = off;
    return s;
}

// Binds a container to the recorder so operations can call snap(...).
template <class C>
class Ctx {
public:
    Ctx(C& container, Recorder& rec, std::function<long long()> cap, std::function<long()> off)
        : c(container), r(rec), cap_(std::move(cap)), off_(std::move(off)) {}

    void snap(Idx hl, const std::string& kind, const std::string& note) {
        Step s = capture(c, cap_(), off_());
        s.hl = std::move(hl);
        s.kind = kind;
        s.note = note;
        r.steps.push_back(std::move(s));
    }

    C& c;
    Recorder& r;

private:
    std::function<long long()> cap_;
    std::function<long()> off_;
};

// ---------------------------------------------------------------------------
// Operations every sequence container shares
// ---------------------------------------------------------------------------
template <class C>
bool opCommon(Ctx<C>& x, const std::string& op, const Args& a) {
    C& c = x.c;
    const int n = static_cast<int>(std::distance(c.begin(), c.end()));

    if (op == "size") {
        x.snap(range(0, n), "read", "size() is O(1): the container keeps track of its length.");
        x.r.result = "size() → " + str(n);
        return true;
    }
    if (op == "empty") {
        x.snap(range(0, n), "read", n == 0 ? "No elements." : "Has " + str(n) + " element(s).");
        x.r.result = std::string("empty() → ") + (n == 0 ? "true" : "false");
        return true;
    }
    if (op == "front" || op == "back") {
        if (n == 0) {
            x.r.error = "Undefined behavior: " + op + "() on an empty container.";
            return true;
        }
        const bool front = op == "front";
        const int v = front ? *c.begin() : *std::prev(c.end());
        x.snap({front ? 0 : n - 1}, "read", op + "() returns a reference to the " + (front ? "first" : "last") + " element.");
        x.r.result = op + "() → " + str(v);
        return true;
    }
    if (op == "find") {
        const int target = arg(a, 0, "value");
        int i = 0;
        for (auto it = c.begin(); it != c.end(); ++it, ++i) {
            x.snap({i}, "compare", "*it == " + str(target) + " ?   (*it is " + str(*it) + ")");
            if (*it == target) {
                x.snap({i}, "found", "Match! std::find returns an iterator to index " + str(i) + ".");
                x.r.result = "std::find → iterator to index " + str(i);
                return true;
            }
        }
        x.snap({}, "miss", "Reached end() without a match.");
        x.r.result = "std::find → end()  (not found)";
        return true;
    }
    return false;
}

// Lomuto-partition quicksort that records every compare and swap.
// (std::sort is an introsort: quicksort + heapsort + insertion sort. We
// animate its quicksort phase; the final order is identical.)
template <class C>
void quickViz(Ctx<C>& x, int lo, int hi) {
    C& c = x.c;
    if (lo >= hi) return;
    const int pivot = c[static_cast<std::size_t>(hi)];
    x.snap({hi}, "pivot", "Partition [" + str(lo) + ".." + str(hi) + "] around pivot " + str(pivot) + ".");
    int i = lo;
    for (int j = lo; j < hi; ++j) {
        const int cj = c[static_cast<std::size_t>(j)];
        x.snap({j, hi}, "compare", str(cj) + " < " + str(pivot) + " ?");
        if (cj < pivot) {
            if (i != j) {
                std::swap(c[static_cast<std::size_t>(i)], c[static_cast<std::size_t>(j)]);
                x.snap({i, j}, "swap", "Yes: swap it into the \"smaller\" region.");
            }
            ++i;
        }
    }
    if (i != hi) {
        std::swap(c[static_cast<std::size_t>(i)], c[static_cast<std::size_t>(hi)]);
        x.snap({i, hi}, "swap", "Move the pivot to its final position.");
    }
    x.snap({i}, "sorted", "Pivot " + str(pivot) + " is now in its final place (index " + str(i) + ").");
    quickViz(x, lo, i - 1);
    quickViz(x, i + 1, hi);
}

// Operations for random-access containers (array, vector, deque).
template <class C>
bool opRandomAccess(Ctx<C>& x, const std::string& op, const Args& a) {
    C& c = x.c;
    const int n = static_cast<int>(c.size());

    if (op == "at") {
        const int i = arg(a, 0, "index");
        int v = 0;
        try {
            v = c.at(static_cast<std::size_t>(i));   // the real bounds-checked access
        } catch (const std::out_of_range&) {
            x.r.error = "at(" + str(i) + ") threw std::out_of_range: index is not below size() (" + str(n) + ").";
            return true;
        }
        x.snap({i}, "read", "at(" + str(i) + ") checks the bounds, then reads in O(1).");
        x.r.result = "at(" + str(i) + ") → " + str(v);
        return true;
    }
    if (op == "set") {
        const int i = arg(a, 0, "index");
        const int v = arg(a, 1, "value");
        if (i < 0 || i >= n) {
            x.r.error = "Undefined behavior: operator[] with index " + str(i) + " on size " + str(n) +
                        ". operator[] does no bounds check; at() would throw instead.";
            return true;
        }
        const int old = c[static_cast<std::size_t>(i)];
        c[static_cast<std::size_t>(i)] = v;
        x.snap({i}, "write", "[" + str(i) + "]: " + str(old) + " → " + str(v) + "  (O(1) write)");
        x.r.result = "[" + str(i) + "] = " + str(v);
        return true;
    }
    if (op == "sort") {
        quickViz(x, 0, n - 1);
        x.snap(range(0, n), "sorted", std::string("Sorted. std::is_sorted → ") +
                                          (std::is_sorted(c.begin(), c.end()) ? "true" : "false"));
        x.r.result = "sorted " + str(n) + " element(s)";
        return true;
    }
    if (op == "reverse") {
        for (int i = 0, j = n - 1; i < j; ++i, --j) {
            std::swap(c[static_cast<std::size_t>(i)], c[static_cast<std::size_t>(j)]);
            x.snap({i, j}, "swap", "std::reverse swaps from both ends toward the middle.");
        }
        if (n < 2) x.snap(range(0, n), "done", "Nothing to reverse.");
        x.r.result = "reversed " + str(n) + " element(s)";
        return true;
    }
    return false;
}

// ---------------------------------------------------------------------------
// std::array — the size N is part of the type, so we keep one of several
// array types in a std::variant and dispatch with std::visit.
// ---------------------------------------------------------------------------
using ArrayVar = std::variant<std::array<int, 0>, std::array<int, 5>, std::array<int, 8>, std::array<int, 10>, std::array<int, 12>>;
ArrayVar gArr = std::array<int, 8>{};

template <std::size_t N>
void runArrayN(std::array<int, N>& arr, const std::string& op, const Args& a, Recorder& r) {
    Ctx<std::array<int, N>> x(arr, r, [] { return static_cast<long long>(N); }, [] { return 0L; });
    if (opCommon(x, op, a) || opRandomAccess(x, op, a)) return;
    const int n = static_cast<int>(N);

    if (op == "fill") {
        const int v = arg(a, 0, "value");
        arr.fill(v);
        x.snap(range(0, n), "write", "fill(" + str(v) + ") writes the value into all " + str(n) + " slots.");
        r.result = "every element = " + str(v);
    } else if (op == "assign") {
        if (a.size() > N) {
            r.error = "Too many values: std::array<int, " + str(n) + "> holds exactly " + str(n) + ".";
            return;
        }
        arr.fill(0);
        std::copy(a.begin(), a.end(), arr.begin());
        x.snap(range(0, n), "write", "Aggregate assignment: listed values first, the remaining slots become 0.");
        r.result = "assigned " + str(static_cast<long long>(a.size())) + " value(s)";
    } else if (op == "push_back" || op == "pop_back" || op == "insert" || op == "erase") {
        r.error = "std::array has a fixed size, so it has no " + op + "(). Use std::vector for a growable array.";
    } else {
        r.error = "std::array has no operation '" + op + "'.";
    }
}

void runArray(const std::string& op, const Args& a, Recorder& r) {
    if (op == "make") {
        switch (arg(a, 0, "N")) {
            case 0: gArr = std::array<int, 0>{}; break;   // legal! the only std::array where empty() is true
            case 5: gArr = std::array<int, 5>{}; break;
            case 8: gArr = std::array<int, 8>{}; break;
            case 10: gArr = std::array<int, 10>{}; break;
            case 12: gArr = std::array<int, 12>{}; break;
            default: r.error = "N must be 0, 5, 8, 10 or 12 here (it is a compile-time constant)."; return;
        }
        std::visit([&r](auto& arr) {
            using A = std::decay_t<decltype(arr)>;
            Ctx<A> x(arr, r, [] { return static_cast<long long>(std::tuple_size<A>::value); }, [] { return 0L; });
            x.snap(range(0, static_cast<int>(arr.size())), "insert",
                   "A brand-new std::array<int, " + str(static_cast<long long>(arr.size())) +
                       ">{}: every slot is value-initialized to 0.");
        }, gArr);
        r.result = "new array created";
        return;
    }
    std::visit([&](auto& arr) { runArrayN(arr, op, a, r); }, gArr);
}

// ---------------------------------------------------------------------------
// std::vector
// ---------------------------------------------------------------------------
std::vector<int> gVec;

std::string reallocNote(std::size_t oldCap, std::size_t newCap) {
    return "Reallocation! capacity " + str(static_cast<long long>(oldCap)) + " → " +
           str(static_cast<long long>(newCap)) +
           ": a new buffer is allocated, every element moves over, the old one is freed. "
           "Old pointers and iterators are now invalid.";
}

void runVector(const std::string& op, const Args& a, Recorder& r) {
    std::vector<int>& v = gVec;
    Ctx<std::vector<int>> x(v, r, [&v] { return static_cast<long long>(v.capacity()); }, [] { return 0L; });
    if (opCommon(x, op, a) || opRandomAccess(x, op, a)) return;
    const int n = static_cast<int>(v.size());
    auto sizeCap = [&v] {
        return "size " + str(static_cast<long long>(v.size())) + ", capacity " + str(static_cast<long long>(v.capacity()));
    };

    if (op == "push_back") {
        const int val = arg(a, 0, "value");
        if (v.size() >= kMaxElems) { r.error = limitMsg(); return; }
        const std::size_t oldCap = v.capacity();
        v.push_back(val);
        if (v.capacity() != oldCap) x.snap(range(0, n), "realloc", reallocNote(oldCap, v.capacity()));
        x.snap({n}, "insert", "Construct " + str(val) + " in the first free slot (index " + str(n) + ").");
        r.result = sizeCap();
    } else if (op == "pop_back") {
        if (n == 0) { r.error = "Undefined behavior: pop_back() on an empty vector."; return; }
        x.snap({n - 1}, "remove", "Destroy the last element (" + str(v.back()) + ").");
        v.pop_back();
        x.snap({}, "done", sizeCap() + ". pop_back never gives memory back.");
        r.result = sizeCap();
    } else if (op == "insert") {
        const int i = arg(a, 0, "index");
        const int val = arg(a, 1, "value");
        if (i < 0 || i > n) {
            r.error = "Undefined behavior: insert position " + str(i) + " is outside [begin(), end()] (size " + str(n) + ").";
            return;
        }
        if (v.size() >= kMaxElems) { r.error = limitMsg(); return; }
        if (i < n) x.snap(range(i, n), "shift", "Elements " + str(i) + ".." + str(n - 1) + " must each move one slot right: O(n − i).");
        const std::size_t oldCap = v.capacity();
        v.insert(v.begin() + i, val);
        if (v.capacity() != oldCap) x.snap(range(0, n + 1), "realloc", reallocNote(oldCap, v.capacity()));
        x.snap({i}, "insert", "Construct " + str(val) + " at index " + str(i) + ".");
        r.result = sizeCap();
    } else if (op == "erase") {
        const int i = arg(a, 0, "index");
        if (i < 0 || i >= n) {
            r.error = "Undefined behavior: erase() needs a valid element, but index " + str(i) + " is out of range (size " + str(n) + ").";
            return;
        }
        x.snap({i}, "remove", "Destroy " + str(v[static_cast<std::size_t>(i)]) + " at index " + str(i) + ".");
        v.erase(v.begin() + i);
        if (i < n - 1) x.snap(range(i, n - 1), "shift", "Every element after the gap moves one slot left: O(n − i).");
        r.result = sizeCap();
    } else if (op == "clear") {
        if (n > 0) x.snap(range(0, n), "remove", "Destroy all " + str(n) + " elements.");
        v.clear();
        x.snap({}, "done", "size 0, but capacity is still " + str(static_cast<long long>(v.capacity())) + ": clear() keeps the buffer.");
        r.result = sizeCap();
    } else if (op == "capacity") {
        x.snap(range(0, n), "read", str(n) + " of " + str(static_cast<long long>(v.capacity())) + " slots are in use.");
        r.result = "capacity() → " + str(static_cast<long long>(v.capacity()));
    } else if (op == "reserve") {
        const int want = arg(a, 0, "n");
        if (want < 0 || want > static_cast<int>(kMaxReserve)) { r.error = "Visualizer limit: reserve between 0 and " + str(kMaxReserve) + "."; return; }
        const std::size_t oldCap = v.capacity();
        v.reserve(static_cast<std::size_t>(want));
        if (v.capacity() != oldCap) x.snap(range(0, n), "realloc", reallocNote(oldCap, v.capacity()));
        else x.snap(range(0, n), "done", "reserve(" + str(want) + ") ≤ capacity: nothing happens.");
        r.result = sizeCap();
    } else if (op == "resize") {
        const int want = arg(a, 0, "n");
        const int fill = a.size() > 1 ? a[1] : 0;
        if (want < 0 || want > static_cast<int>(kMaxElems)) { r.error = limitMsg(); return; }
        if (want < n) {
            x.snap(range(want, n), "remove", "Shrinking: destroy the last " + str(n - want) + " element(s).");
            v.resize(static_cast<std::size_t>(want));
            x.snap({}, "done", sizeCap() + ". Capacity is unchanged.");
        } else if (want > n) {
            const std::size_t oldCap = v.capacity();
            v.resize(static_cast<std::size_t>(want), fill);
            if (v.capacity() != oldCap) x.snap(range(0, n), "realloc", reallocNote(oldCap, v.capacity()));
            x.snap(range(n, want), "insert", "Growing: " + str(want - n) + " new element(s) set to " + str(fill) + ".");
        } else {
            x.snap(range(0, n), "done", "Already size " + str(n) + ": nothing to do.");
        }
        r.result = sizeCap();
    } else if (op == "shrink_to_fit") {
        const std::size_t oldCap = v.capacity();
        v.shrink_to_fit();
        if (v.capacity() != oldCap) {
            x.snap(range(0, n), "realloc", "Reallocate into an exact-fit buffer: capacity " + str(static_cast<long long>(oldCap)) + " → " +
                                               str(static_cast<long long>(v.capacity())) + ".");
        } else {
            x.snap(range(0, n), "done", "Already a tight fit (and shrink_to_fit is only a non-binding request).");
        }
        r.result = sizeCap();
    } else if (op == "assign") {
        if (a.size() > kMaxElems) { r.error = limitMsg(); return; }
        const std::size_t oldCap = v.capacity();
        v.assign(a.begin(), a.end());
        x.snap(range(0, static_cast<int>(v.size())), "insert",
               "Replace the contents with " + str(static_cast<long long>(v.size())) + " element(s)" +
                   (v.capacity() != oldCap ? "; the buffer was reallocated." : "."));
        r.result = sizeCap();
    } else {
        r.error = "std::vector has no operation '" + op + "'.";
    }
}

// ---------------------------------------------------------------------------
// std::deque — elements live in fixed-size blocks. We cannot peek inside the
// real block map portably, so we model it: gDqStart is the slot index of the
// front element; block = floor(slot / kBlock). The addresses we report are
// still the real ones from the real std::deque.
// ---------------------------------------------------------------------------
std::deque<int> gDq;
long gDqStart = 0;

void runDeque(const std::string& op, const Args& a, Recorder& r) {
    std::deque<int>& d = gDq;
    Ctx<std::deque<int>> x(d, r, [] { return -1LL; }, [] { return mod(gDqStart, kBlock); });
    if (opCommon(x, op, a) || opRandomAccess(x, op, a)) return;
    const int n = static_cast<int>(d.size());
    auto sz = [&d] { return "size " + str(static_cast<long long>(d.size())); };

    if (op == "push_back") {
        const int val = arg(a, 0, "value");
        if (d.size() >= kMaxElems) { r.error = limitMsg(); return; }
        const bool newBlock = n == 0 || mod(gDqStart + n, kBlock) == 0;
        d.push_back(val);
        x.snap({n}, "insert", newBlock ? "The last block is full: allocate a new block at the back. No existing element moves."
                                       : "There is a free slot in the last block: O(1).");
        r.result = sz();
    } else if (op == "push_front") {
        const int val = arg(a, 0, "value");
        if (d.size() >= kMaxElems) { r.error = limitMsg(); return; }
        const bool newBlock = n == 0 || mod(gDqStart, kBlock) == 0;
        --gDqStart;
        d.push_front(val);
        x.snap({0}, "insert", newBlock ? "The first block is full: allocate a new block in front. No existing element moves."
                                       : "There is a free slot in the first block: O(1). (A vector can't do this!)");
        r.result = sz();
    } else if (op == "pop_back") {
        if (n == 0) { r.error = "Undefined behavior: pop_back() on an empty deque."; return; }
        x.snap({n - 1}, "remove", "Destroy the last element (" + str(d.back()) + ").");
        const bool frees = mod(gDqStart + n - 1, kBlock) == 0;
        d.pop_back();
        x.snap({}, "done", frees ? "That block is now empty, so it is released." : sz() + ".");
        r.result = sz();
    } else if (op == "pop_front") {
        if (n == 0) { r.error = "Undefined behavior: pop_front() on an empty deque."; return; }
        x.snap({0}, "remove", "Destroy the first element (" + str(d.front()) + ").");
        d.pop_front();
        ++gDqStart;
        x.snap({}, "done", mod(gDqStart, kBlock) == 0 ? "That block is now empty, so it is released." : sz() + ".");
        r.result = sz();
    } else if (op == "insert") {
        const int i = arg(a, 0, "index");
        const int val = arg(a, 1, "value");
        if (i < 0 || i > n) {
            r.error = "Undefined behavior: insert position " + str(i) + " is outside [begin(), end()] (size " + str(n) + ").";
            return;
        }
        if (d.size() >= kMaxElems) { r.error = limitMsg(); return; }
        if (i < n - i) {   // closer to the front: shift the front part toward the front
            if (i > 0) x.snap(range(0, i), "shift", "Index " + str(i) + " is nearer the front, so the " + str(i) + " element(s) before it move one slot toward the front.");
            --gDqStart;
        } else if (i < n) {
            x.snap(range(i, n), "shift", "Index " + str(i) + " is nearer the back, so elements " + str(i) + ".." + str(n - 1) + " move one slot toward the back.");
        }
        d.insert(d.begin() + i, val);
        x.snap({i}, "insert", "Construct " + str(val) + " at index " + str(i) + ". A deque moves whichever side is shorter.");
        r.result = sz();
    } else if (op == "erase") {
        const int i = arg(a, 0, "index");
        if (i < 0 || i >= n) {
            r.error = "Undefined behavior: erase() needs a valid element, but index " + str(i) + " is out of range (size " + str(n) + ").";
            return;
        }
        x.snap({i}, "remove", "Destroy " + str(d[static_cast<std::size_t>(i)]) + " at index " + str(i) + ".");
        const bool front = i <= (n - 1) / 2;
        d.erase(d.begin() + i);
        if (front) {
            ++gDqStart;
            if (i > 0) x.snap(range(0, i), "shift", "Nearer the front: the " + str(i) + " element(s) before the gap move one slot back.");
        } else if (i < n - 1) {
            x.snap(range(i, n - 1), "shift", "Nearer the back: the elements after the gap move one slot forward.");
        }
        r.result = sz();
    } else if (op == "clear") {
        if (n > 0) x.snap(range(0, n), "remove", "Destroy all " + str(n) + " elements and release the blocks.");
        d.clear();
        gDqStart = 0;
        x.snap({}, "done", "size 0");
        r.result = sz();
    } else if (op == "assign") {
        if (a.size() > kMaxElems) { r.error = limitMsg(); return; }
        d.assign(a.begin(), a.end());
        gDqStart = 0;
        x.snap(range(0, static_cast<int>(d.size())), "insert", "Replace the contents with " + str(static_cast<long long>(d.size())) + " element(s).");
        r.result = sz();
    } else {
        r.error = "std::deque has no operation '" + op + "'.";
    }
}

// ---------------------------------------------------------------------------
// std::list — a doubly linked list. No random access: to reach position i
// you must walk i nodes.
// ---------------------------------------------------------------------------
std::list<int> gList;

void runList(const std::string& op, const Args& a, Recorder& r) {
    std::list<int>& l = gList;
    Ctx<std::list<int>> x(l, r, [] { return -1LL; }, [] { return 0L; });
    if (opCommon(x, op, a)) return;
    const int n = static_cast<int>(l.size());
    auto sz = [&l] { return "size " + str(static_cast<long long>(l.size())); };
    auto walkTo = [&](int i) {
        auto it = l.begin();
        for (int k = 0; k < i; ++k, ++it) {
            x.snap({k}, "visit", "++it: follow the next pointer (hop " + str(k + 1) + " of " + str(i) + "). Lists have no random access.");
        }
        return it;
    };

    if (op == "push_back" || op == "push_front") {
        const int val = arg(a, 0, "value");
        if (l.size() >= kMaxElems) { r.error = limitMsg(); return; }
        const bool back = op == "push_back";
        if (back) l.push_back(val); else l.push_front(val);
        x.snap({back ? n : 0}, "insert", "Allocate a new node and link it at the " + std::string(back ? "back" : "front") +
                                             ": two pointer updates, O(1). No other node moves.");
        r.result = sz();
    } else if (op == "pop_back" || op == "pop_front") {
        if (n == 0) { r.error = "Undefined behavior: " + op + "() on an empty list."; return; }
        const bool back = op == "pop_back";
        x.snap({back ? n - 1 : 0}, "remove", "Unlink the " + std::string(back ? "last" : "first") + " node and free it: O(1).");
        if (back) l.pop_back(); else l.pop_front();
        x.snap({}, "done", sz() + ".");
        r.result = sz();
    } else if (op == "insert") {
        const int i = arg(a, 0, "index");
        const int val = arg(a, 1, "value");
        if (i < 0 || i > n) {
            r.error = "Undefined behavior: insert position " + str(i) + " is outside [begin(), end()] (size " + str(n) + ").";
            return;
        }
        if (l.size() >= kMaxElems) { r.error = limitMsg(); return; }
        auto it = walkTo(i);
        l.insert(it, val);
        x.snap({i}, "insert", "Link a new node before the iterator: O(1) once you are there (getting there was O(i)).");
        r.result = sz();
    } else if (op == "erase") {
        const int i = arg(a, 0, "index");
        if (i < 0 || i >= n) {
            r.error = "Undefined behavior: erase() needs a valid element, but index " + str(i) + " is out of range (size " + str(n) + ").";
            return;
        }
        auto it = walkTo(i);
        x.snap({i}, "remove", "Unlink node " + str(*it) + ": its neighbours now point at each other. Other iterators stay valid.");
        l.erase(it);
        x.snap({}, "done", sz() + ".");
        r.result = sz();
    } else if (op == "remove") {
        const int val = arg(a, 0, "value");
        Idx hits;
        int k = 0;
        for (int e : l) {
            x.snap({k}, "compare", str(e) + " == " + str(val) + " ?");
            if (e == val) hits.push_back(k);
            ++k;
        }
        if (!hits.empty()) x.snap(hits, "remove", "Unlink every node equal to " + str(val) + ".");
        l.remove(val);
        x.snap({}, "done", "Removed " + str(static_cast<long long>(hits.size())) + " node(s).");
        r.result = "removed " + str(static_cast<long long>(hits.size())) + ", " + sz();
    } else if (op == "unique") {
        Idx dups;
        int k = 0, prev = 0;
        for (int e : l) {
            if (k > 0 && e == prev) dups.push_back(k);
            prev = e;
            ++k;
        }
        if (!dups.empty()) x.snap(dups, "remove", "These nodes equal the node right before them.");
        l.unique();
        x.snap({}, "done", "Removed " + str(static_cast<long long>(dups.size())) + " consecutive duplicate(s). Tip: sort() first to remove all duplicates.");
        r.result = "removed " + str(static_cast<long long>(dups.size())) + ", " + sz();
    } else if (op == "sort") {
        x.snap(range(0, n), "visit", "list::sort() is a merge sort that relinks nodes. No value is copied: each node keeps its address.");
        l.sort();
        x.snap(range(0, n), "sorted", "Sorted. Turn on \"Memory addresses\": each value kept its own node.");
        r.result = "sorted " + str(n) + " node(s)";
    } else if (op == "reverse") {
        l.reverse();
        x.snap(range(0, n), "relink", "Every node's prev/next pointers were swapped. Values never moved.");
        r.result = "reversed " + str(n) + " node(s)";
    } else if (op == "clear") {
        if (n > 0) x.snap(range(0, n), "remove", "Unlink and free all " + str(n) + " nodes.");
        l.clear();
        x.snap({}, "done", "size 0");
        r.result = sz();
    } else if (op == "assign") {
        if (a.size() > kMaxElems) { r.error = limitMsg(); return; }
        l.assign(a.begin(), a.end());
        x.snap(range(0, static_cast<int>(l.size())), "insert", "Replace the contents with " + str(static_cast<long long>(l.size())) + " node(s).");
        r.result = sz();
    } else if (op == "at" || op == "set" || op == "operator[]") {
        r.error = "std::list has no random access (no at() or operator[]). Walk with an iterator instead.";
    } else {
        r.error = "std::list has no operation '" + op + "'.";
    }
}

// ---------------------------------------------------------------------------
// Container adapters: std::stack, std::queue, std::priority_queue.
// Each Viz* type derives from the real adapter ONLY to make its protected
// underlying container `c` readable, so we can draw it. Every operation goes
// through the adapter's normal public interface.
// "assign" and "clear" are visualizer helpers (adapters have neither member):
// they rebuild the adapter by assigning a fresh one and pushing values.
// ---------------------------------------------------------------------------
struct VizStack : std::stack<int> { using std::stack<int>::c; };
struct VizQueue : std::queue<int> { using std::queue<int>::c; };
struct VizPQ : std::priority_queue<int> { using std::priority_queue<int>::c; };

VizStack gStack;
VizQueue gQueue;
VizPQ gPQ;
constexpr std::size_t kMaxHeap = 15;   // 4 tree levels, still readable

std::string heapLimitMsg() {
    return "Visualizer limit: at most " + str(kMaxHeap) + " elements, so the tree stays readable.";
}

void runStack(const std::string& op, const Args& a, Recorder& r) {
    VizStack& s = gStack;
    Ctx<std::deque<int>> x(s.c, r, [] { return -1LL; }, [] { return 0L; });
    const int n = static_cast<int>(s.size());
    auto sz = [&s] { return "size " + str(static_cast<long long>(s.size())); };

    if (op == "push") {
        const int val = arg(a, 0, "value");
        if (s.size() >= kMaxElems) { r.error = limitMsg(); return; }
        s.push(val);
        x.snap({n}, "insert", "push(" + str(val) + ") calls c.push_back(): " + str(val) + " is the new top. O(1)");
        r.result = sz();
    } else if (op == "pop") {
        if (n == 0) { r.error = "Undefined behavior: pop() on an empty stack."; return; }
        x.snap({n - 1}, "remove", "pop() calls c.pop_back(): the top (" + str(s.top()) +
                                      ") is removed. pop() returns void, so read top() first if you need the value.");
        s.pop();
        x.snap(n > 1 ? Idx{n - 2} : Idx{}, "done", n > 1 ? "New top: " + str(s.top()) + "." : "The stack is now empty.");
        r.result = sz();
    } else if (op == "top") {
        if (n == 0) { r.error = "Undefined behavior: top() on an empty stack."; return; }
        x.snap({n - 1}, "read", "top() returns c.back(): the only element a stack lets you see.");
        r.result = "top() → " + str(s.top());
    } else if (op == "size" || op == "empty") {
        opCommon(x, op, a);
    } else if (op == "assign") {
        if (a.size() > kMaxElems) { r.error = limitMsg(); return; }
        s = VizStack();
        for (int v : a) s.push(v);
        x.snap(range(0, static_cast<int>(a.size())), "insert", "Pushed the values in order: the last one pushed is on top.");
        r.result = sz();
    } else if (op == "clear") {
        if (n > 0) x.snap(range(0, n), "remove", "std::stack has no clear(): assign an empty stack instead.");
        s = VizStack();
        x.snap({}, "done", "size 0");
        r.result = sz();
    } else {
        r.error = "std::stack has no operation '" + op + "'.";
    }
}

void runQueue(const std::string& op, const Args& a, Recorder& r) {
    VizQueue& q = gQueue;
    Ctx<std::deque<int>> x(q.c, r, [] { return -1LL; }, [] { return 0L; });
    const int n = static_cast<int>(q.size());
    auto sz = [&q] { return "size " + str(static_cast<long long>(q.size())); };

    if (op == "push") {
        const int val = arg(a, 0, "value");
        if (q.size() >= kMaxElems) { r.error = limitMsg(); return; }
        q.push(val);
        x.snap({n}, "insert", "push(" + str(val) + ") calls c.push_back(): it joins at the back of the line. O(1)");
        r.result = sz();
    } else if (op == "pop") {
        if (n == 0) { r.error = "Undefined behavior: pop() on an empty queue."; return; }
        x.snap({0}, "remove", "pop() calls c.pop_front(): the front (" + str(q.front()) +
                                  ") leaves first. First in, first out. pop() returns void.");
        q.pop();
        x.snap(n > 1 ? Idx{0} : Idx{}, "done", n > 1 ? "New front: " + str(q.front()) + "." : "The queue is now empty.");
        r.result = sz();
    } else if (op == "front" || op == "back") {
        if (n == 0) { r.error = "Undefined behavior: " + op + "() on an empty queue."; return; }
        const bool front = op == "front";
        x.snap({front ? 0 : n - 1}, "read", front ? "front(): the oldest element, the next one to leave."
                                                  : "back(): the newest element, the last one that joined.");
        r.result = op + "() → " + str(front ? q.front() : q.back());
    } else if (op == "size" || op == "empty") {
        opCommon(x, op, a);
    } else if (op == "assign") {
        if (a.size() > kMaxElems) { r.error = limitMsg(); return; }
        q = VizQueue();
        for (int v : a) q.push(v);
        x.snap(range(0, static_cast<int>(a.size())), "insert", "Pushed the values in order: the first one pushed is at the front.");
        r.result = sz();
    } else if (op == "clear") {
        if (n > 0) x.snap(range(0, n), "remove", "std::queue has no clear(): assign an empty queue instead.");
        q = VizQueue();
        x.snap({}, "done", "size 0");
        r.result = sz();
    } else {
        r.error = "std::queue has no operation '" + op + "'.";
    }
}

// std::priority_queue is a max-heap stored in a std::vector. We can't watch
// the real std::push_heap / std::pop_heap step by step, so we replay the same
// algorithms (libc++'s sift-up, and its Floyd-style pop) on a copy to record
// the animation, then run the real operation. The final picture always comes
// from the real priority_queue.
void runPQ(const std::string& op, const Args& a, Recorder& r) {
    VizPQ& pq = gPQ;
    std::vector<int> sim(pq.c.begin(), pq.c.end());
    Ctx<std::vector<int>> x(sim, r, [] { return -1LL; }, [] { return 0L; });
    const int n = static_cast<int>(sim.size());
    auto sz = [&pq] { return "size " + str(static_cast<long long>(pq.size())); };

    auto siftUp = [&](int i) {
        while (i > 0) {
            const int p = (i - 1) / 2;
            x.snap({i, p}, "compare", "Is the parent " + str(sim[static_cast<std::size_t>(p)]) + " < " +
                                          str(sim[static_cast<std::size_t>(i)]) + " ?");
            if (!(sim[static_cast<std::size_t>(p)] < sim[static_cast<std::size_t>(i)])) {
                x.snap({i}, "sorted", "No: the heap rule (parent ≥ child) holds, so stop.");
                return;
            }
            std::swap(sim[static_cast<std::size_t>(p)], sim[static_cast<std::size_t>(i)]);
            x.snap({p, i}, "swap", "Yes: swap with the parent (sift up).");
            i = p;
        }
        x.snap({0}, "sorted", "Reached the root.");
    };

    if (op == "push") {
        const int val = arg(a, 0, "value");
        if (pq.size() >= kMaxHeap) { r.error = heapLimitMsg(); return; }
        sim.push_back(val);
        x.snap({n}, "insert", "Append " + str(val) + " to the end of c: the next free spot in the bottom row of the tree.");
        siftUp(n);
        pq.push(val);   // the real operation
        r.result = sz();
    } else if (op == "pop") {
        if (n == 0) { r.error = "Undefined behavior: pop() on an empty priority_queue."; return; }
        x.snap({0}, "remove", "pop() removes top() = " + str(sim[0]) + ", the largest element (the root).");
        int hole = 0;
        if (n > 1) {
            int child = 0;
            while (true) {   // Floyd's sift-down: promote the larger child until we reach a leaf
                child = 2 * child + 1;
                if (child + 1 < n && sim[static_cast<std::size_t>(child)] < sim[static_cast<std::size_t>(child + 1)]) ++child;
                x.snap({hole, child}, "compare", "The larger child here is " + str(sim[static_cast<std::size_t>(child)]) + ".");
                std::swap(sim[static_cast<std::size_t>(hole)], sim[static_cast<std::size_t>(child)]);
                x.snap({hole, child}, "swap", "Move " + str(sim[static_cast<std::size_t>(hole)]) +
                                                  " up. The removed top sinks toward a leaf.");
                hole = child;
                if (child > (n - 2) / 2) break;
            }
            if (hole != n - 1) {
                std::swap(sim[static_cast<std::size_t>(hole)], sim[static_cast<std::size_t>(n - 1)]);
                x.snap({hole, n - 1}, "swap", "Move the last element (" + str(sim[static_cast<std::size_t>(hole)]) +
                                                  ") into that leaf; the removed top goes to the very end.");
            }
        }
        sim.pop_back();
        x.snap({}, "done", "c.pop_back() deletes the old top from the end of the vector.");
        if (n > 1 && hole != n - 1) siftUp(hole);
        pq.pop();   // the real operation
        r.result = sz();
    } else if (op == "top") {
        if (n == 0) { r.error = "Undefined behavior: top() on an empty priority_queue."; return; }
        x.snap({0}, "read", "top() returns c.front(): the root is always the largest element. O(1)");
        r.result = "top() → " + str(pq.top());
    } else if (op == "size" || op == "empty") {
        opCommon(x, op, a);
    } else if (op == "assign") {
        if (a.size() > kMaxHeap) { r.error = heapLimitMsg(); return; }
        pq = VizPQ();
        for (int v : a) pq.push(v);
        sim.assign(pq.c.begin(), pq.c.end());
        x.snap(range(0, static_cast<int>(sim.size())), "insert", "Pushed the values one by one; the largest ends up at the root.");
        r.result = sz();
    } else if (op == "clear") {
        if (n > 0) x.snap(range(0, n), "remove", "std::priority_queue has no clear(): assign an empty one instead.");
        pq = VizPQ();
        sim.clear();
        x.snap({}, "done", "size 0");
        r.result = sz();
    } else {
        r.error = "std::priority_queue has no operation '" + op + "'.";
        return;
    }

    // If the replay ever disagrees with the real heap, show the real one.
    if (!std::equal(sim.begin(), sim.end(), pq.c.begin(), pq.c.end())) {
        sim.assign(pq.c.begin(), pq.c.end());
        x.snap({}, "done", "Final arrangement, as stored by the real std::priority_queue.");
    }
    // Steps were recorded on the copy; show the real slots' addresses instead.
    const Step real = capture(pq.c, -1, 0);
    for (Step& s : r.steps) {
        s.addrs = s.elems.size() == real.addrs.size() ? real.addrs : std::vector<std::uintptr_t>(s.elems.size(), 0);
    }
}

// ---------------------------------------------------------------------------
// Plumbing: argument parsing, JSON output, dispatch
// ---------------------------------------------------------------------------
Args parseArgs(const std::string& s) {
    Args out;
    std::istringstream is(s);
    std::string tok;
    while (std::getline(is, tok, ',')) {
        const auto b = tok.find_first_not_of(" \t\r\n");
        if (b == std::string::npos) continue;
        const auto e = tok.find_last_not_of(" \t\r\n");
        tok = tok.substr(b, e - b + 1);
        long long v = 0;
        std::size_t used = 0;
        try {
            v = std::stoll(tok, &used);
        } catch (const std::exception&) {
            throw std::invalid_argument("Not an integer: " + tok);
        }
        if (used != tok.size()) throw std::invalid_argument("Not an integer: " + tok);
        if (v < -999999 || v > 999999) throw std::invalid_argument("Values must be between -999999 and 999999.");
        out.push_back(static_cast<int>(v));
    }
    return out;
}

void captureState(const std::string& ds, Recorder& r) {
    if (ds == "array") {
        std::visit([&r](auto& arr) { r.state = capture(arr, static_cast<long long>(arr.size()), 0); }, gArr);
    } else if (ds == "vector") {
        r.state = capture(gVec, static_cast<long long>(gVec.capacity()), 0);
    } else if (ds == "deque") {
        r.state = capture(gDq, -1, mod(gDqStart, kBlock));
    } else if (ds == "list") {
        r.state = capture(gList, -1, 0);
    } else if (ds == "stack") {
        r.state = capture(gStack.c, -1, 0);
    } else if (ds == "queue") {
        r.state = capture(gQueue.c, -1, 0);
    } else if (ds == "priority_queue") {
        r.state = capture(gPQ.c, -1, 0);
    }
}

std::string esc(const std::string& s) {
    std::string o;
    for (char ch : s) {
        switch (ch) {
            case '"': o += "\\\""; break;
            case '\\': o += "\\\\"; break;
            case '\n': o += "\\n"; break;
            default: o += ch;
        }
    }
    return o;
}

template <class T>
void writeList(std::ostringstream& os, const std::vector<T>& v) {
    os << '[';
    for (std::size_t i = 0; i < v.size(); ++i) {
        if (i) os << ',';
        os << v[i];
    }
    os << ']';
}

void writeStep(std::ostringstream& os, const Step& s) {
    os << "{\"e\":";
    writeList(os, s.elems);
    os << ",\"a\":";
    writeList(os, s.addrs);
    os << ",\"h\":";
    writeList(os, s.hl);
    os << ",\"k\":\"" << esc(s.kind) << "\",\"n\":\"" << esc(s.note) << "\",\"cap\":" << s.cap << ",\"off\":" << s.off << '}';
}

std::string toJson(const Recorder& r) {
    std::ostringstream os;
    os << "{\"engine\":\"cpp\",\"ok\":" << (r.error.empty() ? "true" : "false") << ",\"error\":\"" << esc(r.error)
       << "\",\"result\":\"" << esc(r.result) << "\",\"steps\":[";
    for (std::size_t i = 0; i < r.steps.size(); ++i) {
        if (i) os << ',';
        writeStep(os, r.steps[i]);
    }
    os << "],\"state\":";
    writeStep(os, r.state);
    os << '}';
    return os.str();
}

std::string exec(const std::string& ds, const std::string& op, const std::string& argStr) {
    Recorder r;
    try {
        const Args a = parseArgs(argStr);
        if (ds == "array") runArray(op, a, r);
        else if (ds == "vector") runVector(op, a, r);
        else if (ds == "deque") runDeque(op, a, r);
        else if (ds == "list") runList(op, a, r);
        else if (ds == "stack") runStack(op, a, r);
        else if (ds == "queue") runQueue(op, a, r);
        else if (ds == "priority_queue") runPQ(op, a, r);
        else r.error = "Unknown data structure: " + ds;
    } catch (const std::exception& e) {
        r.error = e.what();
    }
    captureState(ds, r);
    return toJson(r);
}

}  // namespace viz

DS_EXPORT const char* ds_exec(const char* ds, const char* op, const char* args) {
    static std::string out;   // must outlive the call so JS can read it
    out = viz::exec(ds ? ds : "", op ? op : "", args ? args : "");
    return out.c_str();
}

#ifndef __EMSCRIPTEN__
int main() {
    std::cout << "ds_core CLI. Type: <ds> <op> [comma,separated,args]   e.g.  vector push_back 42\n";
    std::string line;
    while (std::getline(std::cin, line)) {
        std::istringstream is(line);
        std::string ds, op, args;
        is >> ds >> op;
        std::getline(is, args);
        if (ds.empty()) continue;
        std::cout << ds_exec(ds.c_str(), op.c_str(), args.c_str()) << "\n";
    }
    return 0;
}
#endif
