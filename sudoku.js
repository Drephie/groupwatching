// Sudoku for the empty screen: one shared puzzle per room, medium difficulty.
// A grid is an 81-character string, '0' = empty. Every puzzle has exactly one solution.

// numbers shown at the start, per difficulty
const GIVENS = { easy: 40, medium: 32, hard: 26 };

const shuffle = (a) => { for (let i = a.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };
const box = (i) => 3 * ((i / 27) | 0) + (((i % 9) / 3) | 0);

// Count solutions (stops at `limit`). Fills `g` in place with the first solution when one exists and keep = true.
function solve(g, limit = 2, keep = false) {
  const rows = new Array(9).fill(0), cols = new Array(9).fill(0), boxes = new Array(9).fill(0);
  const empty = [];
  for (let i = 0; i < 81; i++) {
    const v = g[i];
    if (v) { const m = 1 << v; rows[(i / 9) | 0] |= m; cols[i % 9] |= m; boxes[box(i)] |= m; } else empty.push(i);
  }
  let count = 0;
  const work = g.slice();
  (function go(k) {
    if (count >= limit) return;
    if (k === empty.length) { count++; if (keep && count === 1) for (let i = 0; i < 81; i++) g[i] = work[i]; return; }
    // pick the empty cell with the fewest options
    let best = -1, bestMask = 0, bestN = 10;
    for (let e = k; e < empty.length; e++) {
      const i = empty[e];
      const used = rows[(i / 9) | 0] | cols[i % 9] | boxes[box(i)];
      let n = 0; for (let v = 1; v <= 9; v++) if (!(used & (1 << v))) n++;
      if (n < bestN) { bestN = n; best = e; bestMask = used; if (n <= 1) break; }
    }
    [empty[k], empty[best]] = [empty[best], empty[k]];
    const i = empty[k], r = (i / 9) | 0, c = i % 9, b = box(i);
    for (const v of keep && k === 0 ? shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9]) : [1, 2, 3, 4, 5, 6, 7, 8, 9]) {
      const m = 1 << v;
      if (bestMask & m) continue;
      work[i] = v; rows[r] |= m; cols[c] |= m; boxes[b] |= m;
      go(k + 1);
      work[i] = 0; rows[r] &= ~m; cols[c] &= ~m; boxes[b] &= ~m;
      if (count >= limit) break;
    }
    [empty[k], empty[best]] = [empty[best], empty[k]];
  })(0);
  return count;
}

function fullGrid() {
  const g = new Array(81).fill(0);
  // fill the three diagonal boxes at random (they don't touch each other), then solve the rest
  for (const b of [0, 4, 8]) {
    const nums = shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    const r0 = 3 * ((b / 3) | 0), c0 = 3 * (b % 3);
    for (let k = 0; k < 9; k++) g[(r0 + ((k / 3) | 0)) * 9 + c0 + (k % 3)] = nums[k];
  }
  solve(g, 1, true);
  return g;
}

/** A new puzzle: { givens, solution } as 81-char strings. difficulty: easy | medium | hard. */
function newPuzzle(difficulty = 'medium') {
  const target = GIVENS[difficulty] || GIVENS.medium;
  const sol = fullGrid();
  const g = sol.slice();
  let shown = 81;
  for (const i of shuffle([...Array(81).keys()])) {
    if (shown <= target) break;
    const keep = g[i];
    g[i] = 0;
    if (solve(g.slice(), 2) !== 1) g[i] = keep; else shown--;
  }
  return { givens: g.join(''), solution: sol.join('') };
}

module.exports = { newPuzzle, LEVELS: Object.keys(GIVENS) };
