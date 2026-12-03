// Checkers rules (American / English draughts), shared by the page (window.GW_CHECKERS) and the server (require).
// Board: 64 cells, row-major, row 0 at the top. Pieces: 'b' / 'B' (shown as white, starts at the top, moves first)
// and 'r' / 'R' (red, starts at the bottom). Capital = king. Only dark squares ((row + col) odd) are used.
// Captures are mandatory, a capturing piece keeps jumping while it can, and a piece that reaches the far row becomes a king (its turn ends).
(function (root) {
  const owner = (p) => (p ? p.toLowerCase() : null);
  const isKing = (p) => p === 'B' || p === 'R';

  function initial() {
    const b = new Array(64).fill('');
    for (let i = 0; i < 64; i++) {
      const r = (i / 8) | 0, c = i % 8;
      if ((r + c) % 2 !== 1) continue;
      if (r < 3) b[i] = 'b'; else if (r > 4) b[i] = 'r';
    }
    return b;
  }

  function dirs(p) {
    if (isKing(p)) return [[-1, -1], [-1, 1], [1, -1], [1, 1]];
    return owner(p) === 'b' ? [[1, -1], [1, 1]] : [[-1, -1], [-1, 1]];
  }

  function pieceMoves(board, i) {
    const p = board[i], r = (i / 8) | 0, c = i % 8, steps = [], jumps = [];
    for (const [dr, dc] of dirs(p)) {
      const r1 = r + dr, c1 = c + dc;
      if (r1 < 0 || r1 > 7 || c1 < 0 || c1 > 7) continue;
      const j = r1 * 8 + c1;
      if (!board[j]) { steps.push({ from: i, to: j, cap: -1 }); continue; }
      if (owner(board[j]) === owner(p)) continue;
      const r2 = r1 + dr, c2 = c1 + dc;
      if (r2 < 0 || r2 > 7 || c2 < 0 || c2 > 7) continue;
      const k = r2 * 8 + c2;
      if (!board[k]) jumps.push({ from: i, to: k, cap: j });
    }
    return { steps, jumps };
  }

  /** Legal moves for `color` ('b' or 'r'). `chain` = index of a piece in the middle of a multi-jump (only it may move, only jumping). */
  function legalMoves(board, color, chain = null) {
    if (chain != null) return pieceMoves(board, chain).jumps;
    let steps = [], jumps = [];
    for (let i = 0; i < 64; i++) {
      if (owner(board[i]) !== color) continue;
      const m = pieceMoves(board, i);
      steps = steps.concat(m.steps); jumps = jumps.concat(m.jumps);
    }
    return jumps.length ? jumps : steps;
  }

  /** Apply a legal move. Returns { board, promoted, again } where again = the same piece must keep jumping. */
  function apply(board, mv) {
    const b = board.slice();
    let p = b[mv.from];
    b[mv.from] = '';
    if (mv.cap >= 0) b[mv.cap] = '';
    const row = (mv.to / 8) | 0;
    const promoted = (p === 'b' && row === 7) || (p === 'r' && row === 0);
    if (promoted) p = p.toUpperCase();
    b[mv.to] = p;
    const again = mv.cap >= 0 && !promoted && pieceMoves(b, mv.to).jumps.length > 0;
    return { board: b, promoted, again };
  }

  const api = { initial, legalMoves, apply, owner, isKing };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.GW_CHECKERS = api;
})(typeof window !== 'undefined' ? window : globalThis);
