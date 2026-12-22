// Inbetween engine: no DOM in here, so it can be tested alone.
// A stroke is {p:[x,y,width, x,y,width, ...], c:closed, s:[r,g,b,a]|null line, f:[r,g,b,a]|null fill, m:material name}
const Engine = (() => {
  const TAU = Math.PI * 2, hypot = Math.hypot;
  const lerp = (a, b, t) => a + (b - a) * t;

  // ---------- strokes ----------
  const infoCache = new WeakMap();
  // cumulative length of a stroke, as 0..1 at every point (closed strokes come back to the start)
  function info(s) {
    let r = infoCache.get(s); if (r) return r;
    const p = s.p, n = p.length / 3, m = s.c && n > 2 ? n + 1 : n, u = new Float64Array(m);
    let cx = 0, cy = 0, x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (let i = 0; i < n; i++) {
      const x = p[i * 3], y = p[i * 3 + 1]; cx += x; cy += y;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
    }
    for (let i = 1; i < m; i++) { const a = (i - 1) * 3, b = (i % n) * 3; u[i] = u[i - 1] + hypot(p[b] - p[a], p[b + 1] - p[a + 1]); }
    const len = u[m - 1] || 0;
    if (len) for (let i = 0; i < m; i++) u[i] /= len;
    r = { n, m, u, len, cx: cx / n, cy: cy / n, box: [x0, y0, x1, y1] };
    infoCache.set(s, r); return r;
  }
  function sample(s, t) {
    const { n, m, u, len } = info(s), p = s.p;
    if (!len) return [p[0], p[1], p[2]];
    if (s.c) t = ((t % 1) + 1) % 1; else t = Math.max(0, Math.min(1, t));
    let lo = 0, hi = m - 1;
    while (hi - lo > 1) { const k = (lo + hi) >> 1; if (u[k] <= t) lo = k; else hi = k; }
    const d = u[hi] - u[lo], k = d ? (t - u[lo]) / d : 0, a = lo * 3, b = (hi % n) * 3;
    return [lerp(p[a], p[b], k), lerp(p[a + 1], p[b + 1], k), lerp(p[a + 2], p[b + 2], k)];
  }
  // colour part-way along a stroke that changes colour (v = r,g,b,a for every point)
  function shade(s, t) {
    if (!s.v) return s.s || [0, 0, 0, 0]; const { n, m, u, len } = info(s); if (!len) return s.v.slice(0, 4); if (s.c) t = ((t % 1) + 1) % 1; else t = Math.max(0, Math.min(1, t));
    let lo = 0, hi = m - 1; while (hi - lo > 1) { const k = (lo + hi) >> 1; if (u[k] <= t) lo = k; else hi = k; } const d = u[hi] - u[lo], k = d ? (t - u[lo]) / d : 0, a = lo * 4, b = (hi % n) * 4; return [0, 1, 2, 3].map(i => lerp(s.v[a + i], s.v[b + i], k));
  }
  // add points on long segments so a bone can bend them; original points stay where they are
  function dense(s, seg = 9) {
    const p = s.p, { n, m } = info(s), out = [], v = s.v, V = v ? [] : null;
    for (let i = 0; i < n; i++) {
      const a = i * 3; out.push(p[a], p[a + 1], p[a + 2]); if (v) V.push(v[i * 4], v[i * 4 + 1], v[i * 4 + 2], v[i * 4 + 3]);
      if (i + 1 >= m) break;
      const b = ((i + 1) % n) * 3, k = Math.min(200, Math.ceil(hypot(p[b] - p[a], p[b + 1] - p[a + 1]) / seg));
      for (let j = 1; j < k; j++) out.push(lerp(p[a], p[b], j / k), lerp(p[a + 1], p[b + 1], j / k), lerp(p[a + 2], p[b + 2], j / k)) && v && V.push(...[0, 1, 2, 3].map(q => lerp(v[i * 4 + q], v[((i + 1) % n) * 4 + q], j / k)));
    }
    return V ? { ...s, p: out, v: V } : { ...s, p: out };
  }

  // ---------- similarity transform (turn + scale + move) ----------
  // fitted over point pairs; the turn happens round its own fixed point, which is what makes limbs swing in arcs
  function fit(P, Q) {
    const n = P.length; if (!n) return null;
    let ax = 0, ay = 0, bx = 0, by = 0;
    for (let i = 0; i < n; i++) { ax += P[i][0]; ay += P[i][1]; bx += Q[i][0]; by += Q[i][1]; }
    ax /= n; ay /= n; bx /= n; by /= n;
    let c = 0, s = 0, v = 0;
    for (let i = 0; i < n; i++) {
      const px = P[i][0] - ax, py = P[i][1] - ay, qx = Q[i][0] - bx, qy = Q[i][1] - by;
      c += px * qx + py * qy; s += px * qy - py * qx; v += px * px + py * py;
    }
    let th = Math.atan2(s, c), k = v > 1e-6 ? hypot(s, c) / v : 1;
    if (!(k > .05 && k < 20)) { k = 1; th = 0; }
    const re = k * Math.cos(th), im = k * Math.sin(th), dx = bx - (re * ax - im * ay), dy = by - (im * ax + re * ay);
    // fixed point: c = A c + d
    const a = 1 - re, b = im, det = a * a + b * b;
    const turn = det > .02 && Math.abs(th) > .05;
    return { th, k, dx, dy, turn, fx: turn ? (a * dx - b * dy) / det : ax, fy: turn ? (b * dx + a * dy) / det : ay, mx: turn ? 0 : bx - ax, my: turn ? 0 : by - ay };
  }
  // position at time t of point (x,y) of drawing A; (rx,ry) is what is left to add in A's own frame
  function along(S, x, y, t) {
    const k = Math.pow(S.k, t), c = Math.cos(S.th * t) * k, s = Math.sin(S.th * t) * k;
    x -= S.fx; y -= S.fy;
    return [S.fx + S.mx * t + c * x - s * y, S.fy + S.my * t + s * x + c * y];
  }
  function back(S, x, y) {
    x -= S.fx + S.mx; y -= S.fy + S.my;
    const c = Math.cos(S.th) / S.k, s = -Math.sin(S.th) / S.k;
    return [S.fx + c * x - s * y, S.fy + s * x + c * y];
  }
  const STILL = { th: 0, k: 1, fx: 0, fy: 0, mx: 0, my: 0 };

  // ---------- matching ----------
  function hungarian(C) { // square cost matrix -> column for each row
    const n = C.length, u = new Float64Array(n + 1), v = new Float64Array(n + 1), p = new Int32Array(n + 1), way = new Int32Array(n + 1);
    for (let i = 1; i <= n; i++) {
      p[0] = i; let j0 = 0; const mn = new Float64Array(n + 1).fill(Infinity), used = new Uint8Array(n + 1);
      do {
        used[j0] = 1; const i0 = p[j0]; let d = Infinity, j1 = 0;
        for (let j = 1; j <= n; j++) if (!used[j]) {
          const cur = C[i0 - 1][j - 1] - u[i0] - v[j];
          if (cur < mn[j]) { mn[j] = cur; way[j] = j0; }
          if (mn[j] < d) { d = mn[j]; j1 = j; }
        }
        for (let j = 0; j <= n; j++) if (used[j]) { u[p[j]] += d; v[j] -= d; } else mn[j] -= d;
        j0 = j1;
      } while (p[j0]);
      do { const j1 = way[j0]; p[j0] = p[j1]; j0 = j1; } while (j0);
    }
    const r = new Int32Array(n); for (let j = 1; j <= n; j++) r[p[j] - 1] = j - 1; return r;
  }
  const K = 24;
  const probe = s => Array.from({ length: K }, (_, i) => sample(s, s.c ? i / K : i / (K - 1)));
  // best start point and direction for running along b while running along a
  function align(pa, b, map) {
    const pb = probe(b), A = map ? pa.map(q => along(map, q[0], q[1], 1)) : pa;
    const mid = L => [L.reduce((s, q) => s + q[0], 0) / K, L.reduce((s, q) => s + q[1], 0) / K];
    const [ax, ay] = mid(A), [bx, by] = mid(pb);
    let best = { e: Infinity, off: 0, dir: 1 };
    for (const dir of [1, -1]) for (let o = 0; o < (b.c ? K : 1); o++) {
      let e = 0;
      for (let i = 0; i < K; i++) {
        const j = b.c ? (((o + dir * i) % K) + K) % K : dir > 0 ? i : K - 1 - i;
        e += hypot(A[i][0] - ax - pb[j][0] + bx, A[i][1] - ay - pb[j][1] + by);
      }
      e /= K; if (dir < 0) e = e * 1.25 + 1;
      if (e < best.e) best = { e, off: o / K, dir };
    }
    best.gap = hypot(ax - bx, ay - by); return best;
  }
  const colour = (a, b) => !a !== !b ? 1 : a ? (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2])) / 400 : 0;
  // match: {aIndex: bIndex | -1} set by hand. Returns [[a,b], ...]
  function pairUp(A, B, hand = {}) {
    const n = A.length, m = B.length; if (!n || !m) return { pairs: [], S: STILL };
    let size = 1; { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
      for (const s of [...A, ...B]) { const b = info(s).box; x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]); }
      size = Math.max(20, hypot(x1 - x0, y1 - y0)); }
    const PA = A.map(probe), N = Math.max(n, m), MISS = 1.15;
    const taken = new Set(Object.values(hand).filter(j => j >= 0));
    let S = null, pairs = [];
    for (let pass = 0; pass < (N > 160 ? 1 : 3); pass++) {
      const C = Array.from({ length: N }, () => new Float64Array(N).fill(MISS));
      for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
        const a = A[i], b = B[j], h = hand[i];
        if (h !== undefined || taken.has(j)) { C[i][j] = h === j ? -100 : 50; continue; }
        const ia = info(a), ib = info(b);
        let e = 0;
        if (N > 160) e = 1.2 * hypot(ia.cx - ib.cx, ia.cy - ib.cy) / size; // big drawings: skip the shape test
        else { const al = align(PA[i], b, S); e = (pass ? 2.6 : .9) * al.gap / size + (pass ? 3 : 1.6) * al.e / size; }
        e += .35 * Math.abs(Math.log((ia.len + 4) / (ib.len + 4))) + .5 * colour(a.s, b.s) + .7 * colour(a.f, b.f) + (a.c !== b.c ? .5 : 0) + ((a.op || 0) !== (b.op || 0) ? 3 : 0);
        C[i][j] = e + (pass ? .25 : .6) * Math.abs(i / n - j / m) * (n === m ? 1.4 : 1);
      }
      const r = hungarian(C); pairs = [];
      for (let i = 0; i < n; i++) if (r[i] < m && C[i][r[i]] < MISS) pairs.push([i, r[i]]);
      const P = [], Q = [];
      for (const [i, j] of pairs) {
        const al = align(PA[i], B[j], S);
        for (let k = 0; k < K; k += 2) { const t = A[i].c ? k / K : k / (K - 1), q = sample(B[j], B[j].c ? al.off + al.dir * t : al.dir > 0 ? t : 1 - t); P.push(PA[i][k]); Q.push(q); }
      }
      S = fit(P, Q) || STILL;
    }
    return { pairs, S };
  }

  // everything needed to draw any moment between two drawings
  function link(A, B, hand, arc = true) {
    const { pairs, S } = pairUp(A, B, hand), M = arc ? S : STILL, items = [], usedA = new Set(), at = {};
    for (const [i, j] of pairs) {
      usedA.add(i); at[j] = i;
      const a = A[i], b = B[j], al = align(probe(a), b, S), ia = info(a), ib = info(b);
      const pos = t => b.c ? al.off + al.dir * t : al.dir > 0 ? t : 1 - t; // place on a -> place on b
      const inv = t => b.c ? ((((t - al.off) * al.dir) % 1) + 1) % 1 : al.dir > 0 ? t : 1 - t;
      const N = Math.max(2, Math.min(160, Math.ceil(Math.max(ia.len, ib.len) / 9)));
      let us = Array.from({ length: N + 1 }, (_, k) => k / N).concat([...ia.u], [...ib.u].map(inv)).sort((x, y) => x - y);
      const gap = .8 / Math.max(ia.len, ib.len, 1), end = a.c ? 1 - gap : 2;
      us = us.filter((x, k) => x < end && (!k || x - us[k - 1] > 0));
      const keep = []; for (const x of us) if (!keep.length || x - keep[keep.length - 1] > gap) keep.push(x);
      if (!a.c) keep[keep.length - 1] = 1;
      const pa = [], pb = [], rest = [], tone = a.v || b.v, va = [], vb = [];
      for (const t of keep) {
        const q = sample(a, t), r = sample(b, pos(t)), h = back(M, r[0], r[1]);
        pa.push(...q); pb.push(...r); rest.push(h[0] - q[0], h[1] - q[1]); if (tone) { va.push(...shade(a, t)); vb.push(...shade(b, pos(t))); }
      }
      items.push({ order: i, a, b, i, j, A: { p: pa }, B: { p: pb }, rest, va: tone && va, vb: tone && vb });
    }
    A.forEach((a, i) => usedA.has(i) || items.push({ order: i, a, i, j: -1, A: dense(a) }));
    B.forEach((b, j) => { if (j in at) return; let k = j; while (k >= 0 && !(k in at)) k--; items.push({ order: k < 0 ? -1 : at[k] + .5, b, i: -1, j, B: dense(b) }); });
    items.sort((x, y) => x.order - y.order);
    return { S: M, items, turn: S.th };
  }
  const same = (a, b) => a === b || (!!a && !!b && a.every((v, i) => v === b[i])), moved = (s, p, n) => s.fg ? { ...s, n, p, fg: { ...s.fg, p: carry(s.fg, s.p, p) } } : { ...s, n, p };
  function carry(fg, P, Q) { // a gradient goes wherever its shape went: the best straight mapping from the old points to the new ones
    const n = P.length / 3; let ax = 0, ay = 0, bx = 0, by = 0; for (let i = 0; i < P.length; i += 3) { ax += P[i]; ay += P[i + 1]; bx += Q[i]; by += Q[i + 1]; } ax /= n; ay /= n; bx /= n; by /= n;
    let xx = 1e-6, xy = 0, yy = 1e-6, ux = 1e-6, uy = 0, vx = 0, vy = 1e-6; for (let i = 0; i < P.length; i += 3) { const x = P[i] - ax, y = P[i + 1] - ay, u = Q[i] - bx, v = Q[i + 1] - by; xx += x * x; xy += x * y; yy += y * y; ux += x * u; uy += y * u; vx += x * v; vy += y * v; }
    const det = xx * yy - xy * xy; let a = 1, b = 0, c = 0, d = 1; if (det > 1e-3 * (xx + yy) ** 2) { a = (ux * yy - uy * xy) / det; b = (uy * xx - ux * xy) / det; c = (vx * yy - vy * xy) / det; d = (vy * xx - vx * xy) / det; }
    const go = (x, y) => [bx + a * (x - ax) + b * (y - ay), by + c * (x - ax) + d * (y - ay)], p = fg.p, e = go(p[0], p[1]); if (fg.k === 'linear') return [...e, 1, ...go(p[3], p[4]), 1];
    const S = a * a + b * b + c * c + d * d, D = Math.abs(a * d - b * c), least = Math.sqrt(Math.max(0, (S - Math.sqrt(Math.max(0, S * S - 4 * D * D))) / 2)); return [...e, 1, e[0] + hypot(p[3] - p[0], p[4] - p[1]) * Math.max(.05, least), e[1], 1]; // a round glow stays round, and inside its shape
  }
  const mixc = (a, b, t) => a && b ? (a.every((v, i) => v === b[i]) ? a : a.map((v, i) => i < 3 ? Math.round(lerp(v, b[i], t)) : +lerp(v, b[i], t).toFixed(3))) : t < .5 ? a : b;
  // skinA / skinB bend a point list with the skeleton (identity when there is none)
  function between(L, t, bend = null) {
    const out = [];
    for (const it of L.items) {
      if (it.a && it.b) {
        const p = it.A.p, q = it.B.p, r = it.rest, o = new Array(p.length);
        for (let i = 0, k = 0; i < p.length; i += 3, k += 2) {
          const h = along(L.S, p[i] + r[k] * t, p[i + 1] + r[k + 1] * t, t);
          o[i] = h[0]; o[i + 1] = h[1]; o[i + 2] = lerp(p[i + 2], q[i + 2], t);
        }
        const st = { c: it.a.c, s: mixc(it.a.s, it.b.s, t), f: mixc(it.a.f, it.b.f, t), m: t < .5 ? it.a.m : it.b.m, g: it.a.g || 0, n: it.i, sw: it.a.sw, op: t < .5 ? it.a.op : it.b.op, o: same(it.a.s, it.b.s) && same(it.a.f, it.b.f) ? it.a.o : null, p: o };
        if (it.va) st.v = it.va.map((v, i) => lerp(v, it.vb[i], t));
        if (bend) { const x = bend(it.A, o, 0, it.i), y = bend(it.B, o, 1, it.j); st.p = x.map((v, i) => lerp(v, y[i], t)); }
        const G = it.a.fg, H = it.b.fg; if (G && H && G.k === H.k) { const g = carry(G, it.A.p, st.p), e = carry(H, it.B.p, st.p); st.fg = { k: G.k, s: G.s.length === H.s.length ? G.s.map((q, i) => [lerp(q[0], H.s[i][0], t), mixc(q[1], H.s[i][1], t)]) : t < .5 ? G.s : H.s, p: g.map((v, i) => lerp(v, e[i], t)) }; } else if (G || H) st.fg = t < .5 ? G : H;
        out.push(st);
      } else if (it.a ? t < .5 : t >= .5) { // a line with no partner swaps at the halfway point, but still rides along
        const src = it.a ? it.A : it.B, o = src.p.slice();
        for (let i = 0; i < o.length; i += 3) {
          let x = o[i], y = o[i + 1]; if (it.b) [x, y] = back(L.S, x, y);
          const h = along(L.S, x, y, t); o[i] = h[0]; o[i + 1] = h[1];
        }
        const q = bend ? bend(src, o, it.a ? 0 : 1, it.a ? it.i : it.j) : o; out.push(moved(src, q, it.i));
      }
    }
    return out;
  }

  // ---------- timing ----------
  const EASE = {
    flow: t => t, linear: t => t, slow: t => t * t * (3 - 2 * t), in: t => t * t, out: t => 1 - (1 - t) * (1 - t),
    snap: t => 1 - Math.pow(1 - t, 4), hold: () => 0,
  };
  function span(keys, f) { // keys sorted by frame -> index and progress
    if (!keys.length) return null;
    if (f <= keys[0].frame) return { i: 0, t: 0 };
    const n = keys.length - 1; if (f >= keys[n].frame) return { i: n, t: 0 };
    let i = 0; while (keys[i + 1].frame <= f) i++;
    return { i, t: warp(keys[i], (f - keys[i].frame) / (keys[i + 1].frame - keys[i].frame)) };
  }
  // spacing: a key can carry [when, how far] points that say how the time up to the next key is shared out
  const warpCache = new WeakMap();
  function warp(k, t) {
    const L = k.warp; if (!L?.length || t <= 0 || t >= 1) return t; let c = warpCache.get(L);
    if (!c) { const X = [0, ...L.map(q => q[0]), 1], Y = [0, ...L.map(q => q[1]), 1], n = X.length, d = X.slice(1).map((x, i) => (Y[i + 1] - Y[i]) / (x - X[i])), m = X.map((_, i) => !i ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : 2 * d[i - 1] * d[i] / (d[i - 1] + d[i])); warpCache.set(L, c = { X, Y, m }); } // smooth, and never runs backwards
    let i = 0; while (c.X[i + 1] < t) i++; const h = c.X[i + 1] - c.X[i], u = (t - c.X[i]) / h, u2 = u * u, u3 = u2 * u; return (2 * u3 - 3 * u2 + 1) * c.Y[i] + (u3 - 2 * u2 + u) * h * c.m[i] + (3 * u2 - 2 * u3) * c.Y[i + 1] + (u3 - u2) * h * c.m[i + 1];
  }
  function splitWarp(k, t) { // a new key in the middle keeps the spacing on both sides
    if (!k.warp?.length || t <= 0 || t >= 1) return [undefined, undefined]; const P = warp(k, t), a = k.warp.filter(q => q[0] < t - .001).map(q => [q[0] / t, q[1] / P]), b = k.warp.filter(q => q[0] > t + .001).map(q => [(q[0] - t) / (1 - t), (q[1] - P) / (1 - P)]); return [a.length ? a : undefined, b.length ? b : undefined];
  }
  const TRAVEL = 96;
  function travel(at) { // how far something has moved by each moment, as a share of the whole way. at(u) -> a list of numbers
    const D = [0]; let was = at(0), sum = 0; for (let i = 1; i <= TRAVEL; i++) { const q = at(i / TRAVEL); let d = 0; for (let k = 0; k < q.length; k += 2) d += hypot(q[k] - was[k], (q[k + 1] ?? 0) - (was[k + 1] ?? 0)); sum += d; D.push(sum); was = q; } if (sum < 1e-4) return null;
    return { to: u => { const v = Math.max(0, Math.min(1, u)) * TRAVEL, i = Math.min(TRAVEL - 1, Math.floor(v)); return (D[i] + (D[i + 1] - D[i]) * (v - i)) / sum; }, from: s => { s = Math.max(0, Math.min(1, s)) * sum; let i = 0; while (i < TRAVEL - 1 && D[i + 1] < s) i++; const d = D[i + 1] - D[i]; return (i + (d ? (s - D[i]) / d : 0)) / TRAVEL; } };
  }
  function between2(doc, row, i) { // the movement from key i to the next, for the spacing chart: a pose, a part or a drawing
    if (row.joints !== undefined) { const ids = row.joints?.length ? row.joints : doc.joints.map(j => j.id); return u => { const P = solve(doc.joints, poseIn(doc, i, u)); return ids.flatMap(id => [P[id].x, P[id].y]); }; }
    const K = row.keys, e = K[i].ease; if (row.turn) return u => ['turn', 'nod', 'tilt'].flatMap(n => [curve(K, i, u, q => q[n] || 0), 0]); return u => [EASE[e || 'slow'](u), 0];
  }
  function curve(keys, i, t, get) { // one value; "flow" runs a smooth curve through the neighbours
    const a = keys[i], b = keys[i + 1], va = get(a); if (!b) return va;
    const vb = get(b), e = a.ease || 'flow'; if (e !== 'flow') return lerp(va, vb, EASE[e](t));
    const h = b.frame - a.frame;
    const slope = k => { // no overshoot: flat at a peak, gentle in between
      const p = keys[k - 1], q = keys[k], r = keys[k + 1]; if (!p || !r || (p.ease && p.ease !== 'flow') || (q.ease && q.ease !== 'flow')) return 0;
      const d0 = (get(q) - get(p)) / (q.frame - p.frame), d1 = (get(r) - get(q)) / (r.frame - q.frame);
      return d0 * d1 <= 0 ? 0 : 2 * d0 * d1 / (d0 + d1);
    };
    const m0 = slope(i) * h, m1 = slope(i + 1) * h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * va + (t3 - 2 * t2 + t) * m0 + (3 * t2 - 2 * t3) * vb + (t3 - t2) * m1;
  }

  // ---------- skeleton ----------
  // joints: [{id,name,parent,x,y}], parents always before children. A bone is a joint plus its parent.
  const limit = (j, a) => Math.max(j.min ?? -1e9, Math.min(j.max ?? 1e9, a)); // how far a bone may bend from its resting angle
  const rawPose = (doc, f) => { const s = span(doc.poses, f); return s ? poseIn(doc, s.i, s.t) : { r: {}, m: {}, s: {} }; };
  function poseIn(doc, i, t) { // just the keys: turns (r), moves of the first joint (m) and stretches (s)
    const k = doc.poses, s = { i, t }, r = {}, m = {}, z = {};
    for (const j of doc.joints) {
      r[j.id] = limit(j, curve(k, s.i, s.t, q => q.r[j.id] || 0)); const v = curve(k, s.i, s.t, q => q.s?.[j.id] ?? 1); if (Math.abs(v - 1) > 1e-4) z[j.id] = Math.max(.2, v);
      if (!j.parent) m[j.id] = [curve(k, s.i, s.t, q => q.m?.[j.id]?.[0] || 0), curve(k, s.i, s.t, q => q.m?.[j.id]?.[1] || 0)];
    }
    return { r, m, s: z };
  }
  function solve(joints, pose) { // -> per joint: where it is now, and the turn and stretch of its bone
    const out = {}, by = Object.fromEntries(joints.map(j => [j.id, j]));
    for (const j of joints) {
      const r = pose.r[j.id] || 0;
      if (!j.parent) { const m = pose.m[j.id] || [0, 0]; out[j.id] = { x: j.x + m[0], y: j.y + m[1], a: r, z: 1, ux: 1, uy: 0, ox: j.x, oy: j.y, px: j.x + m[0], py: j.y + m[1] }; continue; }
      const p = by[j.parent], P = out[j.parent], a = P.a + r, z = pose.s?.[j.id] || 1, c = Math.cos(a), s = Math.sin(a), dx = j.x - p.x, dy = j.y - p.y, l = hypot(dx, dy) || 1;
      out[j.id] = { x: P.x + (c * dx - s * dy) * z, y: P.y + (s * dx + c * dy) * z, a, z, ux: dx / l, uy: dy / l, ox: p.x, oy: p.y, px: P.x, py: P.y };
    }
    return out;
  }
  const near = (a, ref) => a - Math.round((a - ref) / TAU) * TAU; // the same angle, the short way round from ref
  // aim one bone at a point, or (pull) bend an elbow or knee so its end gets there
  function aim(joints, k, j, x, y, pull) {
    const J = id => joints.find(q => q.id === id), P = solve(joints, k); if (!j.parent) { k.m[j.id] = [x - j.x, y - j.y]; return; }
    const p = J(j.parent), G0 = p.parent && J(p.parent), l2 = hypot(j.x - p.x, j.y - p.y) * (k.s?.[j.id] || 1), l1 = G0 ? hypot(p.x - G0.x, p.y - G0.y) * (k.s?.[p.id] || 1) : 0;
    if (pull && G0) {
      const G = P[G0.id], D = Math.max(Math.abs(l1 - l2) + .5, Math.min(l1 + l2 - .5, hypot(x - G.x, y - G.y))), base = Math.atan2(y - G.y, x - G.x), bent = (P[p.id].x - G.x) * (P[j.id].y - G.y) - (P[p.id].y - G.y) * (P[j.id].x - G.x) >= 0 ? -1 : 1; let best = null;
      for (const s of [bent, -bent]) { // keep the way it is bent now, unless the limits only allow the other
        const a1 = base + s * Math.acos(Math.max(-1, Math.min(1, (l1 * l1 + D * D - l2 * l2) / (2 * l1 * D)))), ex = G.x + Math.cos(a1) * l1, ey = G.y + Math.sin(a1) * l1, rp = near(a1 - Math.atan2(p.y - G0.y, p.x - G0.x) - G.a, k.r[p.id] || 0);
        const rj = near(Math.atan2(G.y + Math.sin(base) * D - ey, G.x + Math.cos(base) * D - ex) - Math.atan2(j.y - p.y, j.x - p.x) - (G.a + rp), k.r[j.id] || 0), miss = Math.abs(limit(p, rp) - rp) + Math.abs(limit(j, rj) - rj); if (!best || miss < best[0] - .02) best = [miss, rp, rj];
      }
      k.r[p.id] = limit(p, best[1]); k.r[j.id] = limit(j, best[2]); return;
    }
    const Q = P[p.id]; k.r[j.id] = limit(j, near(Math.atan2(y - Q.y, x - Q.x) - Math.atan2(j.y - p.y, j.x - p.x) - Q.a, k.r[j.id] || 0));
  }
  // ---------- follow-through: loose bones lag behind, swing past and settle ----------
  const looseCache = new Map(), opts = { live: false }; // live: while dragging, show the key itself
  function follow(doc) { // -> per frame, how far each loose bone is from where its keys put it
    const L = doc.joints.filter(j => j.parent && j.loose > 0); if (!L.length || !doc.poses.length) return null;
    const key = JSON.stringify([doc.joints, doc.poses, doc.start, doc.end, doc.fps]), hit = looseCache.get(key); if (hit) return hit; if (looseCache.size > 3) looseCache.clear();
    const N = 6, dt = 1 / doc.fps / N, by = Object.fromEntries(doc.joints.map(j => [j.id, j])), S = {}, out = [];
    for (let f = doc.start; f <= doc.end; f++) {
      const now = {}; out.push(now);
      for (let n = f === doc.start ? N - 1 : 0; n < N; n++) {
        const p = rawPose(doc, f - 1 + (n + 1) / N);
        for (const j of L) { // parents come first, so a chain passes its lag along
          const P = solve(doc.joints, p), b = P[j.parent], want = b.a + p.r[j.id], st = S[j.id] ??= { a: want, v: 0, w: want, x: b.x, y: b.y, vx: 0, vy: 0 }, q = by[j.parent], len = Math.max(12, hypot(j.x - q.x, j.y - q.y)), dir = Math.atan2(j.y - q.y, j.x - q.x) + st.a;
          const vx = (b.x - st.x) / dt, vy = (b.y - st.y) / dt, ax = (vx - st.vx) / dt, ay = (vy - st.vy) / dt, wv = (want - st.w) / dt, w0 = TAU * lerp(5.5, 1.15, j.loose), damp = 2 * lerp(.6, .26, j.loose) * w0, push = Math.max(-900, Math.min(900, (ax * Math.sin(dir) - ay * Math.cos(dir)) / len));
          st.v += (w0 * w0 * (want - st.a) + damp * (wv * .45 - st.v) + push * lerp(.3, 1, j.loose)) * dt; st.a += st.v * dt; if (Math.abs(st.a - want) > 1.5) { st.a = want + Math.sign(st.a - want) * 1.5; st.v *= .5; }
          st.w = want; st.x = b.x; st.y = b.y; st.vx = vx; st.vy = vy; p.r[j.id] = limit(j, st.a - b.a); now[j.id] = st.a - want;
        }
      }
    }
    looseCache.set(key, out); return out;
  }
  // ---------- pins: a foot or hand stays put from one frame to another ----------
  const EASE_OUT = 4;
  function pin(doc, f, p) {
    for (const h of doc.holds || []) {
      if (f <= h.from || f > h.to + EASE_OUT) continue; const j = doc.joints.find(q => q.id === h.joint); if (!j) continue;
      const A = solve(doc.joints, rawPose(doc, h.from)), B = solve(doc.joints, p), t = f <= h.to ? 1 : 1 - (f - h.to) / (EASE_OUT + 1), w = t * t * (3 - 2 * t), a = A[j.id], b = B[j.id]; if (!j.parent) { { const m = p.m[j.id] || [0, 0]; p.m[j.id] = [a.x - j.x, a.y - j.y].map((v, i) => lerp(m[i], v, w)); } continue; }
      aim(doc.joints, p, j, lerp(b.x, a.x, w), lerp(b.y, a.y, w), true); const C = solve(doc.joints, p);
      for (const c of doc.joints) if (c.parent === j.id) p.r[c.id] = limit(c, near(lerp(B[c.id].a, near(A[c.id].a, B[c.id].a), w) - C[j.id].a, p.r[c.id] || 0)); // the foot keeps its angle on the ground
    }
    return p;
  }
  function poseAt(doc, f, lag = opts.live ? null : follow(doc)) { const p = rawPose(doc, f), o = lag?.[Math.round(f) - doc.start]; if (o) for (const id in o) p.r[id] = (p.r[id] || 0) + o[id]; return doc.holds?.length ? pin(doc, f, p) : p; }
  function path(doc, id, a, b) { const lag = opts.live ? null : follow(doc), out = []; for (let f = Math.max(doc.start, a); f <= Math.min(doc.end, b); f++) { const q = solve(doc.joints, poseAt(doc, f, lag))[id]; out.push([f, q.x, q.y]); } return out; }
  function segDist(x, y, a, b) {
    const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / l)) : 0;
    return hypot(x - a.x - t * dx, y - a.y - t * dy);
  }
  function bonesOf(joints) { const by = Object.fromEntries(joints.map(j => [j.id, j])); const b = joints.filter(j => j.parent).map(j => ({ id: j.id, a: by[j.parent], b: j })); return b.length ? b : joints.slice(0, 1).map(j => ({ id: j.id, a: j, b: j })); }
  // ---------- ranges: which bone moves which bit of the drawing ----------
  // Every bone has a range, a soft capsule: r1 wide where it starts, r2 wide where it ends. Unset means sized from the drawing.
  const along01 = (x, y, a, b) => { const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy; return l ? Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / l)) : 0; };
  const reach = (x, y, b) => { const t = along01(x, y, b.a, b.b); return hypot(x - b.a.x - t * (b.b.x - b.a.x), y - b.a.y - t * (b.b.y - b.a.y)) / Math.max(1, lerp(b.r1, b.r2, t)); }; // 0 on the bone, 1 at the edge of its range
  function within(s, x, y) { const p = s.p, n = p.length / 3, b = info(s).box; if (x < b[0] || x > b[2] || y < b[1] || y > b[3]) return false; let c = false; for (let i = 0, j = n - 1; i < n; j = i++) { const yi = p[i * 3 + 1], yj = p[j * 3 + 1]; if ((yi > y) !== (yj > y) && x < (p[j * 3] - p[i * 3]) * (y - yi) / (yj - yi) + p[i * 3]) c = !c; } return c; }
  const touches = (s, x, y, d) => { const b = info(s).box; if (x < b[0] - d || x > b[2] + d || y < b[1] - d || y > b[3] + d) return false; if (within(s, x, y)) return true; const p = s.p, n = p.length / 3; for (let i = 0, j = n - 1; i < n; j = i++) if (segDist(x, y, { x: p[j * 3], y: p[j * 3 + 1] }, { x: p[i * 3], y: p[i * 3 + 1] }) < d) return true; return false; };
  const shapeOf = s => s.p.length > 9 && (s.f || s.c);
  const sizeOf = s => { const b = info(s).box; return (b[2] - b[0]) * (b[3] - b[1]); };
  function autoRange(doc, b) {
    const len = hypot(b.b.x - b.a.x, b.b.y - b.a.y), at = [.08, .22, .36, .5, .64, .78, .92].map(t => [lerp(b.a.x, b.b.x, t), lerp(b.a.y, b.b.y, t)]), nx = -(b.b.y - b.a.y) / (len || 1), ny = (b.b.x - b.a.x) / (len || 1); let best = null, size = 0; const lim = len * len * 3; // the biggest shape that is still limb-sized; failing that, the smallest one round it
    for (const l of doc.layers) if (l.bones !== false && (!l.bones || l.bones.includes(b.id))) for (const s of l.drawings[0]?.strokes || []) if (shapeOf(s)) { const v = sizeOf(s); if (v < len * len * .12 || !(best ? v <= lim ? size > lim || v > size : size > lim && v < size : true) || at.filter(q => within(s, ...q)).length < 5) continue; best = s; size = v; }
    if (!best) return [len * .3, len * .3];
    const p = best.p, n = p.length / 3, wide = at.map(([x, y]) => { if (!within(best, x, y)) return null; // distance to the shape's edge on both sides of the bone
      let u = len, v = len; for (let i = 0, j = n - 1; i < n; j = i++) { const ax = p[j * 3] - x, ay = p[j * 3 + 1] - y, bx = p[i * 3] - x, by = p[i * 3 + 1] - y, da = ax * ny - ay * nx, db = bx * ny - by * nx; if ((da > 0) === (db > 0)) continue; const k = da / (da - db), d = (ax + (bx - ax) * k) * nx + (ay + (by - ay) * k) * ny; if (d >= 0) u = Math.min(u, d); else v = Math.min(v, -d); } return (u + v) / 2;
    });
    const all = wide.filter(v => v != null), m = L => { L = L.filter(v => v != null); if (!L.length) L = all.slice(); L.sort((q, r) => q - r); return L[L.length >> 1]; }, w = v => Math.max(5, Math.min(len * .9, v * 1.2)); return [w(m(wide.slice(0, 3))), w(m(wide.slice(4)))];
  }
  const boneCache = new WeakMap();
  const signature = doc => JSON.stringify([doc.joints.map(j => [j.id, j.parent, j.x, j.y, j.r1, j.r2]), doc.layers.map(l => [l.bones, l.drawings.map(d => d.pins || 0)])]);
  function bonesFor(doc) { // bones with their ranges filled in; the key says when anything about the rig changed
    const at = doc.layers[0]?.drawings[0]?.strokes, key = signature(doc), c = at && boneCache.get(at); if (c && c.key === key) return c;
    const list = bonesOf(doc.joints).map(b => { const auto = b.b.r1 == null || b.b.r2 == null ? autoRange(doc, b) : null; return { ...b, r1: b.b.r1 ?? auto[0], r2: b.b.r2 ?? auto[1] }; }), r = { key, list };
    if (at) boneCache.set(at, r); return r;
  }
  // With everything on one layer, a range can brush against a neighbour (an arm beside a body). So each line is first
  // given the bones it really runs along, and small marks follow the shape they are drawn on.
  const keepCache = new WeakMap();
  function keepers(doc, layer, di, B) {
    const d = layer.drawings[di]; if (!d) return []; let c = keepCache.get(d.strokes); if (c && c.key === B.key && c.layer === layer.name) return c.keep;
    const bones = layer.bones ? B.list.filter(b => layer.bones.includes(b.id)) : layer.bones === false ? [] : B.list, keep = [], hosts = [];
    d.strokes.forEach((s, n) => {
      const pin = d.pins?.[n], pb = pin && B.list.find(b => b.id === pin); let own = null, k;
      if (pb) k = [pb]; else if (bones.length < 2) k = bones; else {
        const run = new Map(), N = info(s).n, step = Math.max(1, Math.floor(N / 90)); if (N > 1) for (let i = 0; i < N; i += step) for (let h = 0; h < 2; h++) {
          let x = s.p[i * 3], y = s.p[i * 3 + 1]; if (h) { const q = ((i + step) % N) * 3; if (i + step >= N && !s.c) continue; x = (x + s.p[q]) / 2; y = (y + s.p[q + 1]) / 2; }
          const V = bones.map(q => reach(x, y, q)), e = Math.min(...V); if (e > 1.35) continue; bones.forEach((b, i) => { if (V[i] > Math.min(1.35, e * 1.35 + .05)) return; const t = along01(x, y, b.a, b.b), r = run.get(b); if (r) { r[0] = Math.min(r[0], t); r[1] = Math.max(r[1], t); } else run.set(b, [t, t]); });
        }
        own = [...run].filter(([, r]) => r[1] - r[0] > .48).map(q => q[0]);
        let host = null; const probes = Array.from({ length: 9 }, (_, i) => sample(s, i / (s.c ? 9 : 8)));
        for (let i = hosts.length - 1; i >= 0 && !host; i--) if (sizeOf(hosts[i].s) > sizeOf(s) * .9 && probes.filter(q => touches(hosts[i].s, q[0], q[1], 5)).length >= 7) host = hosts[i];
        k = host && own.every(b => host.k.includes(b)) ? host.k : own.length ? own : bones;
      }
      keep.push(k); if (shapeOf(s) && s.f && (pb || own?.length)) hosts.push({ s, k });
    });
    keepCache.set(d.strokes, { key: B.key, layer: layer.name, keep }); return keep;
  }
  function weigh(p, bones) {
    const n = p.length / 3, k = Math.min(4, bones.length), id = new Array(n * k), w = new Float32Array(n * k);
    for (let i = 0; i < n; i++) {
      const d = bones.map(b => { const e = b.r1 ? reach(p[i * 3], p[i * 3 + 1], b) : segDist(p[i * 3], p[i * 3 + 1], b.a, b.b) / 20, f = Math.max(0, Math.min(1, (1.4 - e) / .4)); return [(f * f * (3 - 2 * f) + 1e-4) / (e * e + .08) ** 2, b.id]; }).sort((a, b) => b[0] - a[0]).slice(0, k);
      const sum = d.reduce((s, q) => s + q[0], 0);
      d.forEach((q, j) => { id[i * k + j] = q[1]; w[i * k + j] = q[0] / sum; });
    }
    return { k, id, w };
  }
  // ---------- swaps: several drawings of one thing (a mouth, an eye), with keys that say which is showing ----------
  const latest = (keys, f, or) => { let v = or; for (const k of keys) if (k.frame <= f) v = k; return v; };
  const optionAt = (w, f) => latest(w.keys, f, null)?.op || 0, stackAt = (o, f) => latest(o.keys, f, null)?.z || 0;
  const slideAt = (w, f) => { const K = w.slides || [], s = span(K, f); return w.options.map((_, op) => s && op ? Math.max(0, Math.min(1, curve(K, s.i, s.t, k => k.v[op] || 0))) : 0); };
  const slideCache = new WeakMap();
  function slidesOf(doc, w, S) { // for each line as drawn: how to get from it to its partner in every other drawing of the set
    let c = slideCache.get(S); if (!c) slideCache.set(S, c = { on: {}, base: {}, extra: {} }); if (c.on[w.id]) return c; c.on[w.id] = true; const base = S.map((s, n) => ({ s, n })).filter(q => q.s.sw === w.id && !q.s.op); if (!base.length) return c;
    for (let op = 1; op < w.options.length; op++) {
      const alt = S.map((s, n) => ({ s, n })).filter(q => q.s.sw === w.id && q.s.op === op); if (!alt.length) continue; const met = new Set();
      for (const it of link(base.map(q => q.s), alt.map(q => q.s), {}, false).items) if (it.a && it.b) { const line = { p: it.A.p, c: it.a.c }, { u } = info(line), d = new Float64Array(FIX * 3); for (let i = 0, k = 0; i < FIX; i++) { const t = it.a.c ? i / FIX : i / (FIX - 1); while (k < u.length - 2 && u[k + 1] < t) k++; const n = it.A.p.length / 3, a = k % n, b = (k + 1) % n, h = u[k + 1] - u[k], v = h ? Math.max(0, Math.min(1, (t - u[k]) / h)) : 0; for (let e = 0; e < 3; e++) d[i * 3 + e] = lerp(it.B.p[a * 3 + e] - it.A.p[a * 3 + e], it.B.p[b * 3 + e] - it.A.p[b * 3 + e], v); } (c.base[base[it.i].n] ??= { w, by: {} }).by[op] = { d, s: it.b.s, f: it.b.f }; met.add(it.j); }
      const lone = base.filter(q => !c.base[q.n]?.by[op]); for (const q of lone) (c.base[q.n] ??= { w, by: {} }).by[op] = null; alt.forEach((q, j) => { if (!met.has(j)) c.extra[q.n] = op; });
    } return c;
  }
  function slid(s, n, c, V) { // one line, part of the way towards the other drawings
    const q = c.base[n]; if (!q) return s; const v = V[q.w.id], d = new Float64Array(FIX * 3); let any = false, S = s.s, F = s.f; for (const op in q.by) { const w = v[op]; if (!w || !q.by[op]) continue; any = true; const e = q.by[op]; for (let i = 0; i < d.length; i++) d[i] += e.d[i] * w; S = mixc(S, e.s, w); F = mixc(F, e.f, w); } if (!any) return s;
    const { u, n: N } = info(s), p = s.p.slice(); for (let i = 0; i < N; i++) { const x = s.c ? u[i] * FIX : u[i] * (FIX - 1), a = Math.floor(x), t = x - a, k = (a % FIX) * 3, m = (s.c ? (a + 1) % FIX : Math.min(FIX - 1, a + 1)) * 3; for (let e = 0; e < 3; e++) p[i * 3 + e] += lerp(d[k + e], d[m + e], t); p[i * 3 + 2] = Math.max(.1, p[i * 3 + 2]); } return { ...moved(s, p, n), s: S, f: F };
  }
  const showing = (doc, s, f, n, S) => { if (n !== undefined && s.sw) { const w = doc.swaps?.find(q => q.id === s.sw); if (w?.slide) { const v = slideAt(w, f), c = slidesOf(doc, w, S); if (s.op) return c.extra[n] === s.op && v[s.op] > .5; const by = c.base[n]?.by; return !by || !Object.keys(by).some(op => by[op] === null && v[op] > .5); } } return shows(doc, s, f); };
  const shows = (doc, s, f) => { const w = doc.swaps?.find(q => q.id === s.sw); return !w || w.slide ? !s.op : optionAt(w, f) === (s.op || 0); };
  // a coarse picture of who moves what, for the coloured overlay and for turning a bone's area
  const mapCache = new WeakMap();
  function influence(doc, f, res = 150) {
    const B = bonesFor(doc), idx = doc.layers.map(l => l.drawings.length ? span(l.drawings, f).i : 0), at = doc.layers[0]?.drawings[0]?.strokes; if (!at) return null;
    const key = B.key + idx + doc.layers.map(l => +!!l.hide) + res + (doc.swaps || []).map(w => optionAt(w, f)), c = mapCache.get(at); if (c && c.key === key) return c;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; doc.layers.forEach((l, n) => { if (!l.hide) for (const s of l.drawings[idx[n]]?.strokes || []) { const b = info(s).box; x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]); } });
    if (x1 < x0) return null; const cell = Math.max(x1 - x0, y1 - y0, 10) / res, w = Math.ceil((x1 - x0) / cell) + 3, h = Math.ceil((y1 - y0) / cell) + 3, ox = x0 - cell, oy = y0 - cell, own = new Array(w * h).fill(null);
    doc.layers.forEach((l, n) => { if (l.hide) return; const S = l.drawings[idx[n]]?.strokes || [], keep = keepers(doc, l, idx[n], B); S.forEach((s, m) => {
      if (s.sw && !showing(doc, s, f)) return;
      const k = keep[m];
      if (s.f) { const p = s.p, N = p.length / 3, b = info(s).box; for (let y = Math.max(0, Math.ceil((b[1] - oy) / cell)); y <= Math.min(h - 1, (b[3] - oy) / cell); y++) { const Y = oy + y * cell, X = []; for (let i = 0, j = N - 1; i < N; j = i++) { const ya = p[i * 3 + 1], yb = p[j * 3 + 1]; if ((ya > Y) !== (yb > Y)) X.push(p[i * 3] + (Y - ya) / (yb - ya) * (p[j * 3] - p[i * 3])); } X.sort((q, r) => q - r); for (let i = 0; i + 1 < X.length; i += 2) for (let x = Math.max(0, Math.ceil((X[i] - ox) / cell)); x <= Math.min(w - 1, (X[i + 1] - ox) / cell); x++) own[y * w + x] = k; } }
      if (s.s) { const q = dense(s, cell).p; for (let i = 0; i < q.length; i += 3) { const a = Math.round((q[i] - ox) / cell), b = Math.round((q[i + 1] - oy) / cell); if (a >= 0 && b >= 0 && a < w && b < h && (!s.f || !own[b * w + a])) own[b * w + a] = own[b * w + a] && !s.f && info(s).len < 40 ? own[b * w + a] : k; } }
    }); });
    const cells = []; for (let i = 0; i < own.length; i++) if (own[i]?.length) { const W = weigh([ox + (i % w) * cell, oy + Math.floor(i / w) * cell, 1], own[i]); cells.push([i, W.id, W.w]); }
    const r = { key, w, h, ox, oy, cell, cells }; mapCache.set(at, r); return r;
  }
  function bend(p, W, J) {
    const o = new Array(p.length), { k, id, w } = W, T = {};
    for (const q in J) T[q] = { ...J[q], c: Math.cos(J[q].a), s: Math.sin(J[q].a) };
    for (let i = 0, n = 0; i < p.length; i += 3, n += k) {
      let x = 0, y = 0;
      for (let j = 0; j < k; j++) {
        const b = T[id[n + j]], v = w[n + j]; if (!b) continue;
        let dx = p[i] - b.ox, dy = p[i + 1] - b.oy; if (b.z !== 1) { const u = (dx * b.ux + dy * b.uy) * b.z, q = (dy * b.ux - dx * b.uy) / b.z; dx = u * b.ux - q * b.uy; dy = u * b.uy + q * b.ux; } // longer means thinner
        x += v * (b.px + b.c * dx - b.s * dy); y += v * (b.py + b.s * dx + b.c * dy);
      }
      o[i] = x; o[i + 1] = y; o[i + 2] = p[i + 2];
    }
    return o;
  }
  // which bones run through a layer: those nearest to a fair share of its points
  function suggest(layer, joints) {
    const bones = bonesOf(joints), hit = {}; let n = 0;
    for (const s of layer.drawings[0]?.strokes || []) for (let i = 0; i < s.p.length; i += 3) {
      let best = null, d = Infinity;
      for (const b of bones) { const q = segDist(s.p[i], s.p[i + 1], b.a, b.b); if (q < d) { d = q; best = b.id; } }
      hit[best] = (hit[best] || 0) + 1; n++;
    }
    const ok = Object.keys(hit).filter(b => hit[b] / n >= .2);
    // prefer the limb: drop a trunk bone when a chain of child bones already covers most of the layer
    return ok.length ? ok : Object.keys(hit).slice(0, 1);
  }

  // ---------- forms: a rough 3D shape behind a flat drawing ----------
  // A part is a set of layers that turn together round a pivot: {id,name,x,y,keys:[{frame,ease,turn,nod,tilt}]}.
  // Each layer in it has a form: puff (its outline inflated), egg, card (flat) or ride (sits on another layer's form).
  const GRID = 104;
  const fields = new WeakMap(), pointCache = new WeakMap(), hostCache = new WeakMap();
  function edt(m, w, h, want) { // squared distance to the nearest cell whose mask equals want
    const INF = 1e9, d = new Float64Array(w * h); for (let i = 0; i < d.length; i++) d[i] = m[i] === want ? 0 : INF;
    const line = (at, n, step) => {
      const v = new Int32Array(n), z = new Float64Array(n + 1), g = new Float64Array(n); for (let i = 0; i < n; i++) g[i] = d[at + i * step];
      let k = 0; z[0] = -INF; z[1] = INF;
      for (let q = 1; q < n; q++) { let x; while ((x = ((g[q] + q * q) - (g[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k])) <= z[k] && k > 0) k--; if (x <= z[k]) { v[k] = q; z[k + 1] = INF; continue; } k++; v[k] = q; z[k] = x; z[k + 1] = INF; }
      k = 0; for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; d[at + q * step] = (q - v[k]) ** 2 + g[v[k]]; }
    };
    for (let x = 0; x < w; x++) line(x, h, w); for (let y = 0; y < h; y++) line(y * w, w, 1); return d;
  }
  const sweep = p => { let a = 0; for (let n = p.length, i = 0, j = n - 3; i < n; j = i, i += 3) a += p[j] * p[i + 1] - p[i] * p[j + 1]; return a / 2; };
  function field(strokes, kind, area = null) {
    let c = area ? {} : fields.get(strokes); if (!c) fields.set(strokes, c = {}); if (c[kind]) return c[kind];
    let shut = strokes.filter(q => q.p.length > 6 && (q.c || q.f)); if (!area && shut.length > 1) { const z = shut.map(q => Math.abs(sweep(q.p))), top = Math.max(...z), big = shut.filter((q, i) => z[i] > top * .12); shut = big; } /* small bits that stick out, like ears, ride on the main shape instead of bending it */ const use = shut.length ? shut : strokes; if (!use.length) return null;
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const q of use) { const b = info(q).box; x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]); }
    if (area) [x0, y0, x1, y1] = area.box;
    const size = Math.max(x1 - x0, y1 - y0, 4), cell = size * 1.3 / GRID, w = Math.ceil((x1 - x0 + size * .3) / cell) + 1, h = Math.ceil((y1 - y0 + size * .3) / cell) + 1, ox = (x0 + x1) / 2 - (w - 1) * cell / 2, oy = (y0 + y1) / 2 - (h - 1) * cell / 2;
    const mask = new Uint8Array(w * h), u = new Float64Array(w * h), egg = kind === 'egg' || !shut.length, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, a = Math.max(2, (x1 - x0) / 2), b = Math.max(2, (y1 - y0) / 2);
    if (area && !egg) { for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) mask[y * w + x] = area.has(ox + x * cell, oy + y * cell) ? 1 : 0; }
    else if (egg) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const e = 1 - ((ox + x * cell - cx) / a) ** 2 - ((oy + y * cell - cy) / b) ** 2; if (e > 0) { mask[y * w + x] = 1; u[y * w + x] = e * a * b; } }
    else for (const q of shut) { // fill each closed shape into the mask
      const p = q.p, n = p.length / 3;
      for (let y = 0; y < h; y++) { const Y = oy + y * cell, X = []; for (let i = 0, j = n - 1; i < n; j = i++) { const ya = p[i * 3 + 1], yb = p[j * 3 + 1]; if ((ya > Y) !== (yb > Y)) X.push([p[i * 3] + (Y - ya) / (yb - ya) * (p[j * 3] - p[i * 3]), ya > yb ? 1 : -1]); }
        X.sort((q, r) => q[0] - r[0]); let wind = 0; for (let k = 0; k + 1 < X.length; k++) { wind += X[k][1]; if (wind) for (let x = Math.max(0, Math.ceil((X[k][0] - ox) / cell)); x <= Math.min(w - 1, (X[k + 1][0] - ox) / cell); x++) mask[y * w + x] = 1; } }
    }
    if (!egg) { // inflate: like a soap film under pressure, so a circle becomes an exact ball
      const at = []; for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) if (mask[y * w + x]) at.push(y * w + x);
      for (let k = 0; k < 220; k++) for (const i of at) u[i] += 1.88 * ((u[i - 1] + u[i + 1] + u[i - w] + u[i + w] + 4 * cell * cell) / 4 - u[i]);
    }
    const out = edt(mask, w, h, 1), inn = edt(mask, w, h, 0); let sd = new Float64Array(w * h), soft = null, deep = 0;
    for (let i = 0; i < sd.length; i++) { sd[i] = (mask[i] ? .5 - Math.sqrt(inn[i]) : Math.sqrt(out[i]) - .5) * cell; deep = Math.max(deep, -sd[i]); }
    for (let k = 0; k < 14; k++) { if (k === 3) soft = sd; const t = sd.slice(); for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; t[i] = (4 * sd[i] + 2 * (sd[i - 1] + sd[i + 1] + sd[i - w] + sd[i + w]) + sd[i - w - 1] + sd[i - w + 1] + sd[i + w - 1] + sd[i + w + 1]) / 16; } sd = t; }
    const dir = sd; sd = soft; // directions come from a smoother map than distances, so outlines stay clean
    const read = (G, x, y) => { x = Math.max(0, Math.min(w - 1.001, (x - ox) / cell)); y = Math.max(0, Math.min(h - 1.001, (y - oy) / cell)); const i = x | 0, j = y | 0, p = x - i, q = y - j, k = j * w + i; return (G[k] * (1 - p) + G[k + 1] * p) * (1 - q) + (G[k + w] * (1 - p) + G[k + w + 1] * p) * q; };
    const F = { all: strokes, size, cell, deep, tol: Math.max(cell * 1.6, size * (egg ? .07 : .018)), box: [x0, y0, x1, y1], sd: (x, y) => read(sd, x, y), z: (x, y) => Math.sqrt(Math.max(0, read(u, x, y))) };
    F.grad = (x, y) => { const e = cell * 2, gx = (read(dir, x + e, y) - read(dir, x - e, y)) / (2 * e), gy = (read(dir, x, y + e) - read(dir, x, y - e)) / (2 * e), l = hypot(gx, gy); return [gx / (l || 1), gy / (l || 1), l]; };
    return c[kind] = F;
  }
  const RAY = 14;
  function survey(src, F) { // what the form looks like at and around every point of a stroke
    let c = pointCache.get(src); if (c && c.F === F) return c;
    const n = src.p.length / 3; c = { F, z: new Float64Array(n), s: new Float64Array(n), g: new Float64Array(n * 3), b: new Float64Array(n * 2), ray: new Float64Array(n * RAY * 2), hold: null };
    for (let i = 0; i < n; i++) {
      const x = src.p[i * 3], y = src.p[i * 3 + 1], sd = F.sd(x, y), [nx, ny, l] = F.grad(x, y); c.z[i] = F.z(x, y); c.s[i] = -sd; c.g.set([nx, ny, l], i * 3);
      const bx = x - sd * nx, by = y - sd * ny; c.b[i * 2] = bx; c.b[i * 2 + 1] = by;
      for (let k = 0; k < RAY; k++) { const q = F.deep * 1.25 * (k / (RAY - 1)) ** 2; c.ray[(i * RAY + k) * 2] = q; c.ray[(i * RAY + k) * 2 + 1] = F.z(bx - q * nx, by - q * ny); }
    }
    // points outside the form (a hair, a whisker) move rigidly with the spot where their stroke meets it
    const far = i => c.s[i] < -F.tol * 1.5; let best = -1, loose = false;
    for (let i = 0; i < n; i++) { if (far(i)) loose = true; if (best < 0 || c.s[i] > c.s[best]) best = i; }
    if (loose) {
      c.hold = new Int32Array(n).fill(-1); const loop = src.c && n > 2;
      if (far(best)) c.hold.fill(best); else for (let i = 0; i < n; i++) if (far(i)) for (let k = 1; k < n; k++) { const a = loop ? (i - k + n) % n : i - k, b = loop ? (i + k) % n : i + k; if (a >= 0 && !far(a)) { c.hold[i] = a; break; } if (b < n && !far(b)) { c.hold[i] = b; break; } }
      pointCache.set(src, c); if (far(best)) { // nowhere on the form: it may be the tip of something that is, like the bobble on an antenna
        c.hold[best] = -1; let near = Math.max(F.size * .05, F.tol * 2); const mine = info(src).box;
        for (const q of F.all) { if (q === src) continue; const b = info(q).box; if (b[0] > mine[2] + near || b[2] < mine[0] - near || b[1] > mine[3] + near || b[3] < mine[1] - near) continue; const Q = survey(q, F); if (!Q.s.some(s => s >= -F.tol * 1.5)) continue; for (let i = 0; i < n; i += 2) for (let k = 0; k < q.p.length; k += 3) { const d = hypot(q.p[k] - src.p[i * 3], q.p[k + 1] - src.p[i * 3 + 1]); if (d < near) { near = d; c.tie = { q, k: k / 3, i }; } } }
      }
    }
    pointCache.set(src, c); return c;
  }
  function turner(part, v, form, F) { // -> (stroke, points) => points as seen after turning
    const ct = Math.cos(v.turn), st = Math.sin(v.turn), cn = Math.cos(v.nod), sn = Math.sin(v.nod), cr = Math.cos(v.tilt), sr = Math.sin(v.tilt), { x: px, y: py } = part, dep = form.depth ?? 1, lift = form.lift || 0;
    const X = (x, z) => (x - px) * ct + z * st, Y = (x, y, z) => (y - py) * cn + (z * ct - (x - px) * st) * sn;
    const seen = new Map(), shift = src => {
      if (seen.has(src)) return seen.get(src); const S = F && survey(src, F), q = src.p, N = q.length / 3, dx = new Float64Array(N), dy = new Float64Array(N), edge = new Float64Array(N);
      for (let i = 0, n = 0; i < q.length; i += 3, n++) {
        const x = q[i], y = q[i + 1]; let ex, ey;
        if (!F) { ex = X(x, lift); ey = Y(x, y, lift); }
        else {
          const nx = S.g[n * 3], ny = S.g[n * 3 + 1], sure = S.g[n * 3 + 2] > .45, s = S.s[n], bx = S.b[n * 2], by = S.b[n * 2 + 1];
          let top = -1e9, far = 0, any = -1e9; // furthest the form reaches towards this edge: front only, and front or back
          if (sure) for (let k = 0; k < RAY; k++) {
            const d = S.ray[(n * RAY + k) * 2], h = S.ray[(n * RAY + k) * 2 + 1] * dep, rx = bx - d * nx, ry = by - d * ny;
            const a = X(rx, lift + h) * nx + Y(rx, ry, lift + h) * ny, b = X(rx, lift - h) * nx + Y(rx, ry, lift - h) * ny;
            if (a > top) { top = a; far = d; } any = Math.max(any, a, b);
          }
          const z = lift + S.z[n] * dep; ex = X(x, z); ey = Y(x, y, z);
          if (sure && s < far) { const m = Math.max(0, top - ex * nx - ey * ny); ex += m * nx; ey += m * ny; } // gone over the horizon: rest on the edge
          const w = !sure ? 0 : s <= F.tol ? 1 : s >= F.tol * 2.6 ? 0 : 1 - ((s - F.tol) / (F.tol * 1.6)) ** 2 * (3 - 2 * (s - F.tol) / (F.tol * 1.6));
          if (w) { // the outline itself: the new edge of the form, not a mark on its surface
            const cx = X(bx, lift), cy = Y(bx, by, lift), m = any - cx * nx - cy * ny, hx = cx + m * nx + (x - bx), hy = cy + m * ny + (y - by); ex = lerp(ex, hx, w); ey = lerp(ey, hy, w); edge[n] = w;
          }
        }
        dx[n] = ex + px - x; dy[n] = ey + py - y;
      }
      if (S) { // even out the outline's movement over a short stretch, then let loose ends follow their anchor
        const reach = F.size * .035, loop = src.c && N > 2;
        const DX = dx.slice(), DY = dy.slice();
        for (let n = 0; n < N; n++) if (edge[n] > .02 && !(S.hold && S.hold[n] >= 0)) {
          let sx = DX[n], sy = DY[n], sw = 1;
          for (const way of [-1, 1]) for (let k = 1; k < 24; k++) {
            let m = n + way * k; if (loop) m = (m + N * 24) % N; else if (m < 0 || m >= N) break;
            const d = hypot(q[m * 3] - q[n * 3], q[m * 3 + 1] - q[n * 3 + 1]); if (d > reach || edge[m] < .02 || (S.hold && S.hold[m] >= 0)) break;
            const g = 1 - (d / reach) ** 2; sx += DX[m] * g; sy += DY[m] * g; sw += g;
          }
          dx[n] = lerp(DX[n], sx / sw, edge[n]); dy[n] = lerp(DY[n], sy / sw, edge[n]);
        }
        if (S.tie) { const { q: Q, k, i } = S.tie, [tx, ty] = shift(Q), a = i, x = q[a * 3] - Q.p[k * 3], y = q[a * 3 + 1] - Q.p[k * 3 + 1]; dx[a] = tx[k] + x * ct - x; dy[a] = ty[k] + y * cn - x * st * sn - y; S.hold.fill(a); S.hold[a] = -1; }
        if (S.hold) for (let n = 0; n < N; n++) { const a = S.hold[n]; if (a < 0) continue; const x = q[n * 3] - q[a * 3], y = q[n * 3 + 1] - q[a * 3 + 1]; dx[n] = dx[a] + x * ct - x; dy[n] = dy[a] + y * cn - x * st * sn - y; }
      }
      const r = [dx, dy]; seen.set(src, r); return r;
    };
    return (src, p) => {
      const o = p.slice(), q = src.p, N = q.length / 3, [dx, dy] = shift(src);
      for (let i = 0, n = 0; n < N; i += 3, n++) { const x = q[i], y = q[i + 1], ex = x + dx[n] - px, ey = y + dy[n] - py; o[i] += px + cr * ex - sr * ey - x; o[i + 1] += py + sr * ex + cr * ey - y; }
      return o;
    };
  }
  // the 3D form behind the area some bones move, whatever layers it is drawn on
  const areaCache = new WeakMap();
  function areaField(doc, part, f) {
    const m = influence(doc, f), at = doc.layers[0]?.drawings[0]?.strokes; if (!m) return null; const kind = part.form?.kind || 'puff', key = m.key + kind + part.bones; let c = areaCache.get(at); if (!c) areaCache.set(at, c = new Map()); if (c.has(key)) return c.get(key); if (c.size > 12) c.clear();
    const on = new Float32Array(m.w * m.h); let a = 1e9, b = 1e9, x = -1, y = -1; for (const [i, id, w] of m.cells) { let v = 0; id.forEach((q, k) => { if (part.bones.includes(q)) v += w[k]; }); on[i] = v; if (v > .5) { a = Math.min(a, i % m.w); x = Math.max(x, i % m.w); b = Math.min(b, Math.floor(i / m.w)); y = Math.max(y, Math.floor(i / m.w)); } }
    const S = doc.layers.flatMap(l => l.hide ? [] : l.drawings[span(l.drawings, f).i]?.strokes || []); let F = null;
    if (x > a && y > b) F = field(S, kind === 'card' ? 'puff' : kind, { box: [m.ox + (a - .5) * m.cell, m.oy + (b - .5) * m.cell, m.ox + (x + .5) * m.cell, m.oy + (y + .5) * m.cell], has: (px, py) => { const u = (px - m.ox) / m.cell, v = (py - m.oy) / m.cell, i = Math.floor(u), j = Math.floor(v), p = u - i, q = v - j; if (i < 0 || j < 0 || i >= m.w - 1 || j >= m.h - 1) return false; const k = j * m.w + i; return (on[k] * (1 - p) + on[k + 1] * p) * (1 - q) + (on[k + m.w] * (1 - p) + on[k + m.w + 1] * p) * q > .5; } });
    c.set(key, F); return F;
  }
  const inside = (layer, F) => { let a = 0, n = 0; for (const s of layer.drawings[0]?.strokes || []) for (let i = 0; i < s.p.length; i += 3) { n++; if (F.sd(s.p[i], s.p[i + 1]) < F.tol) a++; } return n ? a / n : 0; };
  const solid = l => l.form?.kind === 'puff' || l.form?.kind === 'egg';
  function hostOf(doc, layer) {
    if (solid(layer)) return layer; if (layer.form?.kind !== 'ride') return null;
    const c = hostCache.get(layer); if (c && c.rig === rig) return c.host;
    let host = null, best = .25; for (const l of doc.layers) if (l !== layer && l.part === layer.part && solid(l) && l.drawings.length) { const F = field(l.drawings[0].strokes, l.form.kind), v = F ? inside(layer, F) : 0; if (v > best) { best = v; host = l; } }
    hostCache.set(layer, { rig, host }); return host;
  }
  function turnAt(part, f) { const k = part.keys, s = span(k, f); if (!s) return { turn: 0, nod: 0, tilt: 0 }; const g = n => curve(k, s.i, s.t, q => q[n] || 0); return { turn: g('turn'), nod: g('nod'), tilt: g('tilt') }; }
  // a sensible form for a layer joining a part: ride on a bigger solid layer, else inflate, else stay flat
  function guessForm(doc, layer, part) {
    const own = layer.drawings[0]?.strokes || [], area = l => { const F = l.drawings[0] && field(l.drawings[0].strokes, 'puff'); return F ? F.size : 0; };
    for (const l of doc.layers) if (l !== layer && l.part === part && solid(l) && area(l) > area(layer) && inside(layer, field(l.drawings[0].strokes, l.form.kind)) > .7) return { kind: 'ride', depth: 1, lift: 0 };
    return { kind: own.some(s => s.c || s.f) ? 'puff' : 'card', depth: 1, lift: 0 };
  }
  // the bending function for one layer at one moment: form first, then skeleton
  function shaper(doc, layer, f, i, J, flat) {
    let turn = null, areas = null, keep = null, B = null;
    const part = !flat && layer.part && doc.parts?.find(q => q.id === layer.part);
    if (part) { const v = turnAt(part, f); if (v.turn || v.nod || v.tilt) { const host = hostOf(doc, layer), D = k => { const d = layer.drawings[k]; if (!d) return null; if (!host) return turner(part, v, { ...layer.form }, null); const F = field(host.drawings[span(host.drawings, d.frame).i].strokes, host.form.kind); return turner(part, v, { depth: host.form.depth, lift: (host.form.lift || 0) + (layer === host ? 0 : layer.form.lift || 0) }, F); }; turn = [D(i), D(i + 1)]; } }
    if (doc.joints.length && layer.bones !== false) {
      if (!flat && !part) for (const t of doc.parts || []) if (t.bones?.length) { const v = turnAt(t, f); if (v.turn || v.nod || v.tilt) (areas ??= []).push({ ids: new Set(t.bones), fn: [i, i + 1].map(k => { const d = layer.drawings[k], F = d && t.form?.kind !== 'card' ? areaField(doc, t, Math.max(f < d.frame ? d.frame : 0, d.frame)) : null; return d ? turner(t, v, t.form || {}, F) : null; }) }); }
      if (J || areas) { B = bonesFor(doc); keep = [keepers(doc, layer, i, B), keepers(doc, layer, i + 1, B)]; }
    }
    if (!turn && !keep) return null; const all = B && (layer.bones ? B.list.filter(b => layer.bones.includes(b.id)) : B.list);
    return (src, p, side = 0, n = -1) => {
      if (turn) p = (turn[side] || turn[0])(src, p); if (!keep) return p;
      const bones = keep[side]?.[n] || all; if (!bones.length) return p;
      const key = B.key + bones.map(b => b.id); let c = weightCache.get(src); if (!c || c.key !== key) weightCache.set(src, c = { key, W: weigh(src.p, bones) });
      const { k, id, w } = c.W;
      if (areas) for (const a of areas) { const m = new Float32Array(p.length / 3); let any = false; for (let q = 0; q < m.length; q++) for (let e = 0; e < k; e++) if (a.ids.has(id[q * k + e])) { m[q] += w[q * k + e]; any = true; } if (!any) continue; const o = (a.fn[side] || a.fn[0])(src, p); p = p.map((v, q) => q % 3 === 2 ? v : lerp(v, o[q], m[(q / 3) | 0])); }
      return J ? bend(p, c.W, J) : p;
    };
  }
  // how much of a line belongs to a part, 0 to 1 (used to fade everything that won't turn)
  function share(doc, part, layer, di, n) {
    if (!part.bones?.length) return layer.part === part.id ? 1 : 0; if (layer.part || layer.bones === false) return 0; const B = bonesFor(doc), k = keepers(doc, layer, di, B)[n] || B.list, s = layer.drawings[di]?.strokes[n]; if (!s || !k.length) return 0;
    const p = Array.from({ length: 12 }, (_, i) => sample(s, i / 12)).flat(), W = weigh(p, k); let v = 0; W.id.forEach((q, i) => { if (part.bones.includes(q)) v += W.w[i]; }); return v / 12;
  }
  const nets = new WeakMap();
  function overlay(doc, part, f) { // guide lines showing how the forms of a part are turned, and where its pivot is now
    const pose = poseAt(doc, f), J = doc.joints.length ? solve(doc.joints, pose) : null, all = J && bonesFor(doc).list, lines = []; let pivot = [part.x, part.y];
    const net = F => {
      let N = nets.get(F); if (N) return N; N = []; const [x0, y0, x1, y1] = F.box, run = (n, m, at) => { for (let a = 1; a < n; a++) { let p = []; for (let b = 0; b <= m; b++) { const [x, y] = at(a / n, b / m); if (F.sd(x, y) < 0) p.push(x, y, 1); else { if (p.length > 6) N.push({ p, c: 0 }); p = []; } } if (p.length > 6) N.push({ p, c: 0 }); } };
      run(7, 40, (a, b) => [x0 + (x1 - x0) * a, y0 + (y1 - y0) * b]); run(7, 40, (a, b) => [x0 + (x1 - x0) * b, y0 + (y1 - y0) * a]); nets.set(F, N); return N;
    };
    if (part.bones?.length) { const F = areaField(doc, part, f), v = turnAt(part, f), T = F && turner(part, v, part.form || {}, part.form?.kind === 'card' ? null : F), mine = all?.filter(b => part.bones.includes(b.id)) || []; if (F) for (const q of net(F)) { const p = T(q, q.p); lines.push({ ...q, p: J && mine.length ? bend(p, weigh(q.p, mine), J) : p }); } if (J && mine.length) { const p = [part.x, part.y, 1]; pivot = bend(p, weigh(p, mine), J); } return { lines, pivot }; }
    doc.layers.forEach(l => {
      if (l.part !== part.id) return; const i = l.drawings.length ? span(l.drawings, f).i : 0;
      if (l.hide || !solid(l) || !l.drawings[i]) return; const F = field(l.drawings[i].strokes, l.form.kind); if (!F) return;
      const fn = shaper(doc, l, f, i, J, false); for (const q of net(F)) lines.push(fn ? { ...q, p: fn(q, q.p) } : q);
    });
    const own = doc.layers.find(l => l.part === part.id); if (J && own && own.bones !== false) { const b = own.bones ? all.filter(q => own.bones.includes(q.id)) : all; if (b.length) { const p = [part.x, part.y, 1]; pivot = bend(p, weigh(p, b), J); } }
    return { lines, pivot };
  }

  // ---------- a whole frame ----------
  const linkCache = new WeakMap(), denseCache = new WeakMap(), weightCache = new WeakMap();
  let rig = 0;
  const touchRig = () => { rig++; };
  function linkOf(layer, i) {
    const a = layer.drawings[i], b = layer.drawings[i + 1], key = JSON.stringify([a.match || 0, layer.arc !== false]);
    let c = linkCache.get(a.strokes); if (c && c.to === b.strokes && c.key === key) return c.L;
    c = { to: b.strokes, key, L: link(a.strokes, b.strokes, a.match || {}, layer.arc !== false) };
    linkCache.set(a.strokes, c); return c.L;
  }
  function denseOf(s) { let d = denseCache.get(s); if (!d) denseCache.set(s, d = dense(s)); return d; }
  // "on twos": hold each drawing, but always land exactly on every key
  function held(doc, f) {
    const n = doc.step || 1; if (n < 2) return f;
    let k = doc.start;
    for (const q of doc.poses) if (q.frame <= f && q.frame > k) k = q.frame;
    for (const l of doc.layers) for (const q of l.drawings) if (q.frame <= f && q.frame > k) k = q.frame;
    for (const t of doc.parts || []) for (const q of t.keys) if (q.frame <= f && q.frame > k) k = q.frame;
    for (const w of doc.swaps || []) if (w.slide) for (const q of w.slides) if (q.frame <= f && q.frame > k) k = q.frame;
    for (const L of [doc.swaps, doc.orders]) for (const t of L || []) for (const q of t.keys) if (q.frame <= f && q.frame > k) k = q.frame;
    for (const q of doc.fixes || []) if (q.frame <= f && q.frame > k) k = q.frame;
    return k + Math.floor((f - k) / n) * n;
  }
  function frame(doc, f, pose = null, skip = null) {
    const flat = !!pose; f = held(doc, f); pose = pose || poseAt(doc, f); // a pose passed in means: show the plain drawing
    const moving = doc.joints.length && (Object.values(pose.r).some(Boolean) || Object.values(pose.m).some(m => m[0] || m[1]));
    const J = moving ? solve(doc.joints, pose) : null, slide = (doc.swaps || []).filter(w => w.slide), sets = slide.length ? slide : null, V = sets && Object.fromEntries(sets.map(w => [w.id, slideAt(w, f)]));
    const out = doc.layers.map(layer => {
      const s = span(layer.drawings, f); if (!s) return { layer, strokes: [] };
      if (f < layer.drawings[0].frame) return { layer, strokes: [] };
      let fn = shaper(doc, layer, f, s.i, J, flat);
      if (!flat && sets) { const was = fn, D = [s.i, s.i + 1].map(k => layer.drawings[k]).map(d => d && sets.some(w => d.strokes.some(q => q.sw === w.id)) ? sets.reduce((_, w) => slidesOf(doc, w, d.strokes), null) : null); if (D[0] || D[1]) fn = (src, p, side = 0, n = -1) => { const c = D[side], q = c?.base[n]; if (q) { const m = slid({ ...src, p }, n, c, V); p = m.p; } return was ? was(src, p, side, n) : p; }; }
      const a = layer.drawings[s.i], t = s.t && EASE[a.ease || 'slow'](s.t);
      if (!t) return { layer, di: s.i, key: a.frame === f, strokes: fn ? a.strokes.map((q, n) => { const d = denseOf(q); return moved(d, fn(d, d.p, 0, n), n); }) : a.strokes };
      return { layer, di: s.i, strokes: between(linkOf(layer, s.i), t, fn) };
    });
    const some = L => L?.length; if (!some(doc.swaps) && (flat || (!some(doc.fixes) && !some(doc.orders) && !some(doc.learned)))) return out;
    for (const r of out) { r.strokes = r.strokes.map((q, n) => q.n === undefined ? { ...q, n } : q); if (sets && !flat && r.layer.drawings[r.di]) { const S = r.layer.drawings[r.di].strokes, c = slideCache.get(S); if (c) r.strokes = r.strokes.map(q => c.base[q.n] ? (({ s, f }) => ({ ...q, s, f }))(slid({ ...q, p: S[q.n]?.p || q.p }, q.n, c, V)) : q); } if (some(doc.swaps)) r.strokes = r.strokes.filter(q => !q.sw || (flat ? shows(doc, q, f) : showing(doc, q, f, q.n, r.layer.drawings[r.di]?.strokes))); }
    if (flat) return out;
    if (some(doc.learned)) { // corrections that come back whenever a bone bends, or a part turns, the same way
      const W = lessonWeights(doc, f, pose), by = new Map(); for (const x of doc.learned) if (W.get(x) > .001 && !(skip && skip(x))) { const k = x.layer + ':' + x.di + ':' + x.n; by.has(k) ? by.get(k).push(x) : by.set(k, [x]); }
      if (by.size) out.forEach((r, L) => { r.strokes = r.strokes.map(q => { const xs = by.get(L + ':' + r.di + ':' + q.n), src = xs && r.layer.drawings[r.di]?.strokes[q.n]; return src ? moved(q, nudge(q, lesson(src, q, xs, W), 1), q.n) : q; }); });
    }
    if (skip) return out;
    for (const x of doc.fixes || []) { const w = fixWeight(x, f), r = out[x.layer]; if (w && r && r.di === x.di) r.strokes = r.strokes.map(q => q.n === x.n ? moved(q, nudge(q, x.d, w), q.n) : q); }
    for (const o of doc.orders || []) { // move an area in front of or behind everything else
      const z = stackAt(o, f); if (!z) continue; const up = [], seen = out.filter(r => !r.layer.hide && r.strokes.length); if (!seen.length) continue;
      out.forEach((r, L) => { if (r.layer.hide) return; const rest = []; for (const q of r.strokes) (belongs(doc, o, q.L ?? L, q.D ?? r.di, q.n) ? up : rest).push(belongs(doc, o, q.L ?? L, q.D ?? r.di, q.n) ? { ...q, L: q.L ?? L, D: q.D ?? r.di } : q); r.strokes = rest; });
      const to = z > 0 ? seen[seen.length - 1] : seen[0]; to.strokes = z > 0 ? [...to.strokes, ...up] : [...up, ...to.strokes];
    }
    return out;
  }
  const ownCache = new WeakMap();
  function belongs(doc, o, L, di, n) { if (o.layer != null) return o.layer === L; const l = doc.layers[L], S = l?.drawings[di]?.strokes; if (!S || n < 0 || !S[n]) return false; const key = bonesFor(doc).key + o.bones; let c = ownCache.get(S); if (!c || c.key !== key) ownCache.set(S, c = { key, v: [] }); return c.v[n] ??= share(doc, { bones: o.bones }, { ...l, part: null }, di, n) > .5; }
  // ---------- fixes: hand corrections to a generated frame that fade out either side ----------
  // ---------- learned corrections ----------
  // {id, layer, di, n, on: a joint's id or 'part:id', at: [angle] or [turn, nod], d}. d is kept relative to how the line itself has turned, so it stays right when the body moves.
  const placeOf = (doc, on, f, pose) => { if (on.startsWith('part:')) { const t = doc.parts.find(t => 'part:' + t.id === on); if (!t) return null; const v = turnAt(t, f); return [v.turn, v.nod]; } return doc.joints.some(j => j.id === on) ? [near(pose.r[on] || 0, 0)] : null; };
  function lessonWeights(doc, f, pose) { // full where it was made, none as drawn or where another correction for the same bone was made, smooth between
    const W = new Map(), groups = {}; for (const x of doc.learned) if (!x.off) (groups[x.on] ??= []).push(x);
    for (const on in groups) { const v = placeOf(doc, on, f, pose); if (!v) continue; const spots = [v.map(() => 0)]; for (const x of groups[on]) if (!spots.some(q => q.every((a, i) => Math.abs(a - x.at[i]) < .02))) spots.push(x.at);
      for (const x of groups[on]) { let w = 1; for (const q of spots) { if (q.every((a, i) => Math.abs(a - x.at[i]) < .02)) continue; let up = 0, l = 0; q.forEach((a, i) => { up += (v[i] - a) * (x.at[i] - a); l += (x.at[i] - a) ** 2; }); const t = Math.max(0, Math.min(1, up / (l || 1))); w *= t * t * (3 - 2 * t); } W.set(x, w); } } return W;
  }
  function swivel(src, q) { // how far each stretch of a line has turned from how it was drawn
    const A = spots(src), B = spots(q), R = 7, n = FIX, out = []; for (let i = 0; i < n; i++) { const I = []; for (let k = -R; k <= R; k++) { const m = i + k; if (q.c) I.push((m + n) % n); else if (m >= 0 && m < n) I.push(m); } let ax = 0, ay = 0, bx = 0, by = 0; for (const m of I) { ax += A[m][0]; ay += A[m][1]; bx += B[m][0]; by += B[m][1]; } ax /= I.length; ay /= I.length; bx /= I.length; by /= I.length; let c = 1e-6, s = 0; for (const m of I) { const x = A[m][0] - ax, y = A[m][1] - ay, u = B[m][0] - bx, v = B[m][1] - by; c += x * u + y * v; s += x * v - y * u; } const l = hypot(c, s) || 1; out.push([c / l, s / l]); } return out;
  }
  function lesson(src, q, xs, W) { const R = swivel(src, q), d = new Array(FIX * 2).fill(0); for (const x of xs) { const w = W.get(x); for (let i = 0; i < FIX; i++) { const [c, s] = R[i], a = x.d[i * 2], b = x.d[i * 2 + 1]; d[i * 2] += (c * a - s * b) * w; d[i * 2 + 1] += (s * a + c * b) * w; } } return d; }
  function teach(doc, f, on, fixes, uid) { // turn the fixes on one frame into learned corrections. -> the new list
    const pose = poseAt(doc, held(doc, f)), v = placeOf(doc, on, held(doc, f), pose), L = doc.learned || [], base = frame(doc, f, null, () => true), W0 = lessonWeights({ ...doc, learned: L }, f, pose), at = v.map((a, i) => { const hit = L.find(x => x.on === on && x.at.every((b, k) => Math.abs(b - v[k]) < .07)); return hit ? hit.at[i] : a; }); let list = L.slice(); const groups = new Map(); for (const x of fixes) groups.set(x.layer + ':' + x.di + ':' + x.n, x);
    const fresh = []; for (const x of L) if (x.on === on && W0.get(x) > .001) { const k = x.layer + ':' + x.di + ':' + x.n; if (!groups.has(k)) groups.set(k, { layer: x.layer, di: x.di, n: x.n, d: new Array(FIX * 2).fill(0) }); } // lines already corrected near here keep looking the same
    for (const x of groups.values()) { const mine = list.find(q => q.on === on && q.layer === x.layer && q.di === x.di && q.n === x.n && q.at.every((a, i) => a === at[i])); if (!mine) { const q = { id: uid(), layer: x.layer, di: x.di, n: x.n, on, at, d: new Array(FIX * 2).fill(0) }; list.push(q); fresh.push([x, q]); } else { const q = { ...mine, d: mine.d.slice() }; list[list.indexOf(mine)] = q; fresh.push([x, q]); } }
    const next = { ...doc, learned: list }, W1 = lessonWeights(next, f, pose);
    for (const [x, q] of fresh) { const r = base[x.layer], line = r?.strokes.find(s => s.n === x.n) || null, src = doc.layers[x.layer]?.drawings[x.di]?.strokes[x.n]; if (!line || !src || r.di !== x.di) continue; const same = z => z.layer === x.layer && z.di === x.di && z.n === x.n, was = lesson(src, line, L.filter(z => same(z) && W0.get(z)), W0), now = lesson(src, line, list.filter(z => same(z) && W1.get(z)), W1), R = swivel(src, line), w = W1.get(q) || 1; for (let i = 0; i < FIX; i++) { const a = was[i * 2] + x.d[i * 2] - now[i * 2], b = was[i * 2 + 1] + x.d[i * 2 + 1] - now[i * 2 + 1], [c, s] = R[i]; q.d[i * 2] += (c * a + s * b) / w; q.d[i * 2 + 1] += (-s * a + c * b) / w; } }
    return list.filter(q => q.d.some(v => Math.abs(v) > .05));
  }
  function blame(doc, f, fixes) { // which bones and parts could be behind these fixes, most likely first
    const pose = poseAt(doc, held(doc, f)), S = {}; for (const x of fixes) { const l = doc.layers[x.layer], s = l?.drawings[x.di]?.strokes[x.n]; if (!s) continue; const all = spots(s), size = i => hypot(x.d[i * 2], x.d[i * 2 + 1]), p = [], m = []; for (let i = 0; i < FIX; i++) if (size(i) > .3) { p.push(all[i][0], all[i][1], 1); m.push(size(i)); } if (!p.length) continue;
      if (l.part) S['part:' + l.part] = (S['part:' + l.part] || 0) + m.reduce((a, b) => a + b, 0) * 1.2; if (doc.joints.length && l.bones !== false) { const B = bonesFor(doc), bones = keepers(doc, l, x.di, B)[x.n] || (l.bones ? B.list.filter(b => l.bones.includes(b.id)) : B.list); if (!bones.length) continue; const W = weigh(p, bones); W.id.forEach((id, i) => { const v = W.w[i] * m[Math.floor(i / W.k)]; if (!v) return; S[id] = (S[id] || 0) + v; for (const j of doc.joints) if (j.parent === id) S[j.id] = (S[j.id] || 0) + v * .55; for (const t of doc.parts) if (t.bones?.includes(id)) S['part:' + t.id] = (S['part:' + t.id] || 0) + v * 1.2; }); } }
    return Object.entries(S).map(([on, v]) => { const at = placeOf(doc, on, f, pose), far = at ? hypot(...at) : 0; return { on, at, far, v: v * Math.min(1, far / .5) }; }).filter(q => q.at && q.far > .09 && !(doc.joints.find(j => j.id === q.on) && !doc.joints.find(j => j.id === q.on).parent)).sort((a, b) => b.v - a.v);
  }
  const FIX = 48;
  const fixWeight = (x, f) => { const d = f < x.frame ? (x.frame - f) / (x.before + 1) : (f - x.frame) / (x.after + 1), t = Math.max(0, 1 - d); return t * t * (3 - 2 * t); };
  const spots = s => Array.from({ length: FIX }, (_, i) => sample(s, s.c ? i / FIX : i / (FIX - 1)));
  function nudge(s, d, w) { const { u, n } = info(s), o = s.p.slice(); for (let i = 0; i < n; i++) { const v = s.c ? u[i] * FIX : u[i] * (FIX - 1), a = Math.floor(v), t = v - a, p = (a % FIX) * 2, q = (s.c ? (a + 1) % FIX : Math.min(FIX - 1, a + 1)) * 2; o[i * 3] += lerp(d[p], d[q], t) * w; o[i * 3 + 1] += lerp(d[p + 1], d[q + 1], t) * w; } return o; }
  return { warp, splitWarp, travel, between2, slideAt, teach, blame, lessonWeights, info, sample, dense, fit, pairUp, link, linkOf, between, span, poseAt, rawPose, solve, aim, near, path, follow, opts, optionAt, stackAt, showing, fixWeight, spots, nudge, belongs, FIX, bonesOf, suggest, segDist, within, edt, along01, limit, bonesFor, influence, keepers, share, turnAt, guessForm, overlay, frame, held, touchRig, EASE };
})();
if (typeof module !== 'undefined') module.exports = Engine;
