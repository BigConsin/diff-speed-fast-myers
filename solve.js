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
// which the backtrack then walks), and no path objects are allocated. The
// search is also confined to a diagonal band around the end diagonal: a
// common subsequence of the two middles (LIS over lines unique in both,
// greedily filled in between) gives an upper bound U on the edit distance,
// and a state with d + |kEnd - k| > U provably cannot lie on a shortest
// path, nor can a shortest path step from it into the band, so those
// diagonals are skipped without changing any result.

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

// Upper bound on the edit distance of aMid/bMid: n + m - 2 * (length of a
// common subsequence). The subsequence is built from LIS anchors over lines
// unique in both texts, then a greedy fill inside each gap between anchors.
function distanceUpperBound(aMid, bMid, distinct) {
  const n = aMid.length;
  const m = bMid.length;
  if (n === 0 || m === 0) return n + m;
  const cntB = new Int32Array(distinct);
  for (let j = 0; j < m; j++) cntB[bMid[j]]++;
  const off = new Int32Array(distinct + 1);
  for (let i = 0; i < distinct; i++) off[i + 1] = off[i] + cntB[i];
  const posFlat = new Int32Array(m);
  {
    const w = off.slice(0, distinct);
    for (let j = 0; j < m; j++) posFlat[w[bMid[j]]++] = j;
  }
  const cntA = new Int32Array(distinct);
  for (let i = 0; i < n; i++) cntA[aMid[i]]++;

  // LIS over the (a-index, b-index) pairs of lines unique in both texts.
  const pairI = [];
  const pairJ = [];
  const pairPrev = [];
  const tails = [];
  for (let i = 0; i < n; i++) {
    const id = aMid[i];
    if (cntA[id] !== 1 || cntB[id] !== 1) continue;
    const j = posFlat[off[id]];
    const pi = pairJ.length;
    pairI.push(i);
    pairJ.push(j);
    let lo = 0;
    let hi = tails.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (pairJ[tails[mid]] < j) lo = mid + 1;
      else hi = mid;
    }
    pairPrev.push(lo > 0 ? tails[lo - 1] : -1);
    if (lo === tails.length) tails.push(pi);
    else tails[lo] = pi;
  }
  const anchorA = [];
  const anchorB = [];
  if (tails.length > 0) {
    let t = tails[tails.length - 1];
    while (t !== -1) {
      anchorA.push(pairI[t]);
      anchorB.push(pairJ[t]);
      t = pairPrev[t];
    }
    anchorA.reverse();
    anchorB.reverse();
  }
  let matches = anchorA.length;

  // Greedy fill between anchors. Cursors only move forward: gaps are
  // processed in order and their b-ranges increase.
  const cursor = off.slice(0, distinct);
  let pa = 0;
  let pb = 0;
  const fill = (a1, b1) => {
    let cnt = 0;
    let j = pb;
    for (let i = pa; i < a1; i++) {
      const id = aMid[i];
      const end = off[id] + cntB[id];
      let c = cursor[id];
      while (c < end && posFlat[c] < j) c++;
      if (c < end && posFlat[c] < b1) {
        cnt++;
        j = posFlat[c] + 1;
        c++;
      }
      cursor[id] = c;
    }
    return cnt;
  };
  for (let g = 0; g < anchorA.length; g++) {
    matches += fill(anchorA[g], anchorB[g]);
    pa = anchorA[g] + 1;
    pb = anchorB[g] + 1;
  }
  matches += fill(n, m);
  return n + m - 2 * matches;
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

  // ---- Myers forward pass over the middle, banded around the end
  // diagonal kEnd = nMid - mMid. snapLo[d]/snapHi[d] give the j range kept
  // at depth d (diagonal k = -d + 2j); the snapshot stores the furthest old
  // position reached per kept diagonal, or -1 when unreachable, at
  // trace[snapOff[d] + (j - snapLo[d])]. Snapshots are written straight
  // into the trace, so the next depth reads its predecessor row back from
  // there and no separate frontier buffers or copy pass are needed; y is
  // always x - k, and on a diagonal the snake is a scan of x against the
  // single bound min(nMid, mMid + k), kept as a running value. The end can
  // only be reached on diagonal kEnd, so the reach check runs only there.
  const aMid = a.subarray(aBase, aBase + nMid);
  const bMid = b.subarray(bBase, bBase + mMid);
  const kEnd = nMid - mMid;
  let trace = new Int32Array(1 << 21);
  const snapOff = [];
  const snapLo = [];
  const snapHi = [];

  const search = (U) => {
    snapOff.length = 0;
    snapLo.length = 0;
    snapHi.length = 0;
    let traceUsed = 0;
    const bandLo = (d) => {
      const kb = kEnd - (U - d);
      return Math.ceil(((kb > -d ? kb : -d) + d) / 2);
    };
    const bandHi = (d) => {
      const kb = kEnd + (U - d);
      return Math.floor(((kb < d ? kb : d) + d) / 2);
    };
    // d = 0: just the initial snake.
    let prevLo = bandLo(0);
    let prevHi = bandHi(0);
    let prevOff = 0;
    {
      const lim = nMid < mMid ? nMid : mMid;
      let X = 0;
      while (X < lim && aMid[X] === bMid[X]) X++;
      snapOff.push(0);
      snapLo.push(prevLo);
      snapHi.push(prevHi);
      traceUsed = prevHi - prevLo + 1;
      trace[0] = X;
      if (X >= nMid && X >= mMid) return 0;
    }
    for (let d = 1; d <= U; d++) {
      const curLo = bandLo(d);
      const curHi = bandHi(d);
      const curOff = traceUsed;
      snapOff.push(curOff);
      snapLo.push(curLo);
      snapHi.push(curHi);
      traceUsed += curHi - curLo + 1;
      if (traceUsed > trace.length) {
        let cap = trace.length * 2;
        while (cap < traceUsed) cap *= 2;
        const nt = new Int32Array(cap);
        nt.set(trace.subarray(0, curOff));
        trace = nt;
      }
      const jEnd = (d + kEnd) % 2 === 0 ? (d + kEnd) / 2 : -1;
      let k = -d + 2 * curLo;
      let idx = curLo - prevLo;
      let w = 0;
      let found = false;
      let j = curLo;
      // Left edge: present exactly when curLo === prevLo; this diagonal's
      // deletion predecessor lies outside the previous row.
      if (curLo === prevLo) {
        const xa = trace[prevOff + idx];
        const insX = xa >= 0 && xa - (k + 1) < mMid ? xa : -2;
        if (insX === -2) {
          trace[curOff + w] = -1;
        } else {
          let X = insX;
          let Y = X - k;
          let lim = mMid + k;
          if (lim > nMid) lim = nMid;
          while (X < lim && aMid[X] === bMid[Y]) { X++; Y++; }
          trace[curOff + w] = X;
          if (j === jEnd && X >= nMid && Y >= mMid) found = true;
        }
        j++; k += 2; idx++; w++;
      }
      // Interior diagonals: both predecessors are in the previous row.
      if (!found) {
        const inHi = Math.min(curHi, prevHi);
        for (; j <= inHi; j++, k += 2, idx++, w++) {
          const xr = trace[prevOff + idx - 1];
          const xa = trace[prevOff + idx];
          const delX = xr >= 0 && xr < nMid ? xr + 1 : -2;
          const insX = xa >= 0 && xa - (k + 1) < mMid ? xa : -2;
          if (delX === -2 && insX === -2) {
            trace[curOff + w] = -1;
            continue;
          }
          let X = delX >= insX ? delX : insX;
          let Y = X - k;
          let lim = mMid + k;
          if (lim > nMid) lim = nMid;
          while (X < lim && aMid[X] === bMid[Y]) { X++; Y++; }
          trace[curOff + w] = X;
          if (j === jEnd && X >= nMid && Y >= mMid) { found = true; break; }
        }
      }
      // Right edge: present exactly when curHi === prevHi + 1; this
      // diagonal's insertion predecessor lies outside the previous row.
      if (!found && curHi === prevHi + 1 && j === curHi) {
        const xr = trace[prevOff + idx - 1];
        const delX = xr >= 0 && xr < nMid ? xr + 1 : -2;
        if (delX === -2) {
          trace[curOff + w] = -1;
        } else {
          let X = delX;
          let Y = X - k;
          let lim = mMid + k;
          if (lim > nMid) lim = nMid;
          while (X < lim && aMid[X] === bMid[Y]) { X++; Y++; }
          trace[curOff + w] = X;
          if (j === jEnd && X >= nMid && Y >= mMid) found = true;
        }
      }
      if (found) return d;
      prevLo = curLo;
      prevHi = curHi;
      prevOff = curOff;
    }
    return -1;
  };

  let U = distanceUpperBound(aMid, bMid, ids.size);
  if (U > nMid + mMid) U = nMid + mMid;
  let dFinal = search(U);
  if (dFinal < 0) dFinal = search(nMid + mMid); // bound failed: full search
  if (dFinal < 0) throw new Error('makefun-diff: the search ended without reaching both ends');
  const snapX = (d, k) => {
    const j = (k + d) / 2;
    if (j < snapLo[d] || j > snapHi[d]) return -1;
    return trace[snapOff[d] + (j - snapLo[d])];
  };
  // ---- Backtrack: per edit step d, its kind and the snake that follows it.
  const editKind = new Uint8Array(dFinal + 1); // 1 = deletion, 2 = insertion
  const snakeAfter = new Int32Array(dFinal + 1);
  {
    let bx = nMid;
    let by = mMid;
    for (let d = dFinal; d >= 1; d--) {
      const k = bx - by;
      const xr = snapX(d - 1, k - 1);
      const xa = snapX(d - 1, k + 1);
      const canR = xr >= 0 && xr < nMid;
      const canA = xa >= 0 && xa - (k + 1) < mMid;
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
