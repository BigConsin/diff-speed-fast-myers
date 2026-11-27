// Fast drop-in replacement for makefun-diff 1.0.0.
//
// Returns exactly the patch string makefun-diff 1.0.0 returns for { old, new }:
// lines are cut after every "\n" ("\r" is part of its line; a last line without
// "\n" is a line too, and differs from the same text with one), the common line
// prefix and then the common line suffix of the rest are kept, and between them
// Myers's greedy search runs with makefun-diff's tie-break (the candidate
// reaching furthest into the old text, the deletion on a tie, no pruning of
// edge diagonals, snakes followed as far as they go). The patch format, hunk
// context (3 lines) and merging (runs at most 6 kept lines apart share a hunk)
// are makefun-diff's.
//
// Speed comes from the data layout, not from a different algorithm: lines are
// interned once to integer ids (so line equality is an integer compare), the
// Myers frontier is kept in flat Int32Arrays (one snapshot per edit depth d,
// which the backtrack then walks), and no path objects are allocated.

const CONTEXT = 3;

/** Intern a text's lines to integer ids; also return the raw line strings. */
function tokenize(text, ids) {
  if (text.length === 0) return { toks: new Int32Array(0), parts: [], bare: false, count: 0 };
  const parts = text.split('\n');
  const bare = parts[parts.length - 1] !== '';
  const count = bare ? parts.length : parts.length - 1;
  const toks = new Int32Array(count);
  for (let i = 0; i < count; i++) {
    const p = parts[i];
    let id = ids.get(p);
    if (id === undefined) {
      id = ids.size;
      ids.set(p, id);
    }
    toks[i] = id;
  }
  // A last line with no "\n" must never equal the same text with one: flip its
  // id into negative space, shared by both texts through the same id map, so a
  // bare last line still equals the other text's bare last line when identical.
  if (bare) toks[count - 1] = ~toks[count - 1];
  return { toks, parts, bare, count };
}

export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const ids = new Map();
  const A = tokenize(input.old, ids);
  const B = tokenize(input.new, ids);
  const a = A.toks;
  const b = B.toks;
  const n = A.count;
  const m = B.count;

  // Common prefix, then common suffix of what is left.
  let prefix = 0;
  const pLim = n < m ? n : m;
  while (prefix < pLim && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;

  const nMid = n - prefix - suffix;
  const mMid = m - prefix - suffix;
  const aBase = prefix;
  const bBase = prefix;

  // ---- Myers forward pass over the middle, snapshotting the frontier per d.
  // trace[off[d] + j] is the furthest old position (count of old lines used)
  // reached on diagonal k = -d + 2j after d edits and the following snake, or
  // -1 when that diagonal is unreachable at depth d. off[d] = d(d+1)/2.
  // The live frontier itself is kept in two small reusable buffers (x and y
  // per diagonal) so the inner loop touches only cache-hot arrays. On a
  // diagonal the snake's new position is x - k, so a snake is a scan of x
  // against the single bound min(nMid, mMid + k).
  const aMid = a.subarray(aBase, aBase + nMid);
  const bMid = b.subarray(bBase, bBase + mMid);
  let trace = new Int32Array(1 << 20);
  const off = (d) => (d * (d + 1)) / 2;
  const ensure = (need) => {
    if (need <= trace.length) return;
    let cap = trace.length;
    while (cap < need) cap *= 2;
    const nt = new Int32Array(cap);
    nt.set(trace);
    trace = nt;
  };
  let bufX = new Int32Array(nMid + mMid + 2);
  let bufY = new Int32Array(nMid + mMid + 2);
  let tmpX = new Int32Array(nMid + mMid + 2);
  let tmpY = new Int32Array(nMid + mMid + 2);

  let dFinal = -1;
  // d = 0: just the initial snake.
  {
    const lim = nMid < mMid ? nMid : mMid;
    let X = 0;
    while (X < lim && aMid[X] === bMid[X]) X++;
    bufX[0] = X;
    bufY[0] = X;
    trace[0] = X;
    if (X >= nMid && X >= mMid) dFinal = 0;
  }
  if (dFinal < 0) {
    const maxD = nMid + mMid;
    outer:
    for (let d = 1; d <= maxD; d++) {
      const curOff = off(d);
      ensure(curOff + d + 1);
      let k = -d;
      // Edge j = 0 (k = -d): only an insertion, from the previous j = 0.
      {
        const xa = bufX[0];
        if (xa < 0 || bufY[0] >= mMid) {
          tmpX[0] = -1;
          tmpY[0] = 0;
        } else {
          let X = xa;
          let lim = mMid + k;
          if (lim > nMid) lim = nMid;
          while (X < lim && aMid[X] === bMid[X - k]) X++;
          tmpX[0] = X;
          tmpY[0] = X - k;
          if (X >= nMid && X - k >= mMid) { dFinal = d; trace.set(tmpX.subarray(0, d + 1), curOff); break outer; }
        }
      }
      // Interior diagonals: both candidates.
      for (let j = 1; j < d; j++) {
        k += 2;
        const xr = bufX[j - 1];
        const xa = bufX[j];
        const delX = xr >= 0 && xr < nMid ? xr + 1 : -2;
        const insX = xa >= 0 && bufY[j] < mMid ? xa : -2;
        if (delX === -2 && insX === -2) {
          tmpX[j] = -1;
          tmpY[j] = 0;
          continue;
        }
        let X = delX >= insX ? delX : insX;
        let lim = mMid + k;
        if (lim > nMid) lim = nMid;
        while (X < lim && aMid[X] === bMid[X - k]) X++;
        tmpX[j] = X;
        tmpY[j] = X - k;
        if (X >= nMid && X - k >= mMid) { dFinal = d; trace.set(tmpX.subarray(0, d + 1), curOff); break outer; }
      }
      // Edge j = d (k = d): only a deletion, from the previous j = d - 1.
      {
        k += 2;
        const j = d;
        const xr = bufX[j - 1];
        if (xr < 0 || xr >= nMid) {
          tmpX[j] = -1;
          tmpY[j] = 0;
        } else {
          let X = xr + 1;
          let lim = mMid + k;
          if (lim > nMid) lim = nMid;
          while (X < lim && aMid[X] === bMid[X - k]) X++;
          tmpX[j] = X;
          tmpY[j] = X - k;
          if (X >= nMid && X - k >= mMid) { dFinal = d; trace.set(tmpX.subarray(0, d + 1), curOff); break outer; }
        }
      }
      trace.set(tmpX.subarray(0, d + 1), curOff);
      const sx = bufX; bufX = tmpX; tmpX = sx;
      const sy = bufY; bufY = tmpY; tmpY = sy;
    }
  }
  if (dFinal < 0) throw new Error('makefun-diff: the search ended without reaching both ends');
  // ---- Backtrack: per edit step d, its kind and the snake that follows it.
  const editKind = new Uint8Array(dFinal + 1); // 1 = deletion, 2 = insertion
  const snakeAfter = new Int32Array(dFinal + 1);
  {
    let bx = nMid;
    let by = mMid;
    for (let d = dFinal; d >= 1; d--) {
      const k = bx - by;
      const prevOff = off(d - 1);
      const hasR = k > -d;
      const hasA = k < d;
      const xr = hasR ? trace[prevOff + (k + d - 2) / 2] : -1;
      const xa = hasA ? trace[prevOff + (k + d) / 2] : -1;
      const canR = hasR && xr >= 0 && xr < nMid;
      const canA = hasA && xa >= 0 && xa - (k + 1) < mMid;
      let xMid;
      let yMid;
      if (canR && (!canA || xr + 1 >= xa)) {
        editKind[d] = 1;
        xMid = xr + 1;
        yMid = xMid - k;
      } else {
        editKind[d] = 2;
        xMid = xa;
        yMid = xMid - k;
      }
      const s = bx - xMid;
      snakeAfter[d] = s;
      bx = editKind[d] === 1 ? xr : xa;
      by = bx - (editKind[d] === 1 ? k - 1 : k + 1);
    }
    snakeAfter[0] = bx; // the initial snake
  }

  // ---- Change runs: edits between positive keeps, deletions and insertions
  // totalled per run (the patch prints a run's deletions before its insertions).
  const changes = [];
  let o = prefix;
  let p = prefix;
  let deleted = 0;
  let inserted = 0;
  let cur = null;
  let needNew = true;
  const applyKeep = (len) => {
    if (len > 0) {
      o += len;
      p += len;
      needNew = true;
    }
  };
  applyKeep(snakeAfter[0]);
  for (let d = 1; d <= dFinal; d++) {
    if (needNew || cur === null) {
      cur = { o, p, dels: 0, ins: 0 };
      changes.push(cur);
      needNew = false;
    }
    if (editKind[d] === 1) {
      cur.dels++;
      o++;
      deleted++;
    } else {
      cur.ins++;
      p++;
      inserted++;
    }
    applyKeep(snakeAfter[d]);
  }

  // ---- Hunks and patch text.
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  const aParts = A.parts;
  const bParts = B.parts;
  const aBare = A.bare;
  const bBare = B.bare;
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const afterRaw = n - (last.o + last.dels);
    const after = afterRaw < CONTEXT ? afterRaw : CONTEXT;
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(at === n - 1 && aBare ? `=${aParts[at]}\n%\n` : `=${aParts[at]}\n`);
      for (let i = 0; i < c.dels; i++) {
        const idx = c.o + i;
        out.push(idx === n - 1 && aBare ? `-${aParts[idx]}\n%\n` : `-${aParts[idx]}\n`);
      }
      for (let i = 0; i < c.ins; i++) {
        const idx = c.p + i;
        out.push(idx === m - 1 && bBare ? `+${bParts[idx]}\n%\n` : `+${bParts[idx]}\n`);
      }
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(at === n - 1 && aBare ? `=${aParts[at]}\n%\n` : `=${aParts[at]}\n`);
  }
  return out.join('');
}
