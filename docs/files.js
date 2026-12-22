// Reading and writing files: Blender add-on JSON, SVG, project files, zip, frame export.
const Files = (() => {
  const css = c => c ? `rgba(${c[0]},${c[1]},${c[2]},${c[3]})` : 'none';
  const num = v => Number.isFinite(+v) ? +v : 0;
  const cleanColour = c => Array.isArray(c) && c.length >= 3 ? [0, 1, 2, 3].map(i => i < 3 ? Math.max(0, Math.min(255, num(c[i]))) : Math.max(0, Math.min(1, c[3] === undefined ? 1 : num(c[3])))) : null;
  const EASES = Object.keys(Engine.EASE);

  const gradientOf = q => { if (!q || !['linear', 'radial'].includes(q.k) || !Array.isArray(q.s)) return {}; const p = (q.p || []).map(num), s = q.s.slice(0, 16).map(e => [Math.max(0, Math.min(1, num(e?.[0]))), cleanColour(e?.[1])]).filter(e => e[1]).sort((a, b) => a[0] - b[0]); return s.length > 1 && (p.length === 4 || p.length === 6) ? { fg: { k: q.k, p: p.length === 4 ? [p[0], p[1], 1, p[2], p[3], 1] : p, s } } : {}; };
  const BLENDS = { REGULAR: 'source-over', MULTIPLY: 'multiply', HARDLIGHT: 'hard-light', ADD: 'lighter', SUBTRACT: 'difference', DIVIDE: 'color-dodge' };
  // turn anything we open into a safe, complete document
  function normal(d) {
    if (!d || d.app !== 'inbetween' || !Array.isArray(d.layers)) throw new Error('This JSON file did not come from the Blender add-on or this app.');
    if (d.kind === 'frames') throw new Error('That file holds finished frames for Blender. Open the drawing or the project file instead.');
    const str = (v, or) => typeof v === 'string' && v ? v.slice(0, 80) : or, ease = (v, or) => EASES.includes(v) ? v : or;
    const spacing = v => { const L = (Array.isArray(v) ? v : []).map(q => [num(q?.[0]), num(q?.[1])]).filter(q => q[0] > 0 && q[0] < 1 && q[1] > 0 && q[1] < 1).sort((a, b) => a[0] - b[0]).filter((q, i, A) => !i || (q[0] - A[i - 1][0] > .001 && q[1] > A[i - 1][1])).slice(0, 400); return L.length ? { warp: L } : {}; };
    const layers = d.layers.map((l, i) => ({
      name: str(l.name, 'Layer ' + (i + 1)), hide: !!l.hide, opacity: l.opacity === undefined ? 1 : num(l.opacity), depth: num(l.depth), arc: l.arc !== false, blend: BLENDS[l.blend] ? l.blend : 'REGULAR', masks: (Array.isArray(l.masks) ? l.masks : []).filter(m => m?.n).map(m => ({ n: String(m.n).slice(0, 80), inv: !!m.inv })),
      part: l.part ? String(l.part) : null, form: l.form ? { kind: ['puff', 'egg', 'card', 'ride'].includes(l.form.kind) ? l.form.kind : 'puff', depth: num(l.form.depth ?? 1), lift: num(l.form.lift) } : null,
      bones: l.bones === false ? false : Array.isArray(l.bones) ? l.bones.map(String) : null,
      drawings: (l.drawings || []).map(k => {
        const strokes = [], place = {};
        (k.strokes || []).forEach((s, n) => { const p = (s.p || []).map(num); if (p.length >= 3 && p.length % 3 === 0) { place[n] = strokes.length; strokes.push({ p, c: s.c && p.length > 6 ? 1 : 0, s: cleanColour(s.s), f: cleanColour(s.f), m: str(s.m, null), g: num(s.g), ...gradientOf(s.fg), ...(Array.isArray(s.v) && s.v.length === p.length / 3 * 4 ? { v: s.v.map((v, i) => i % 4 < 3 ? Math.max(0, Math.min(255, num(v))) : Math.max(0, Math.min(1, num(v)))) } : {}), ...(/^-?\d+:\d+$/.test(s.o || '') ? { o: s.o } : Number.isInteger(s.o) && d.kind === 'art' ? { o: `${Math.round(num(k.frame))}:${s.o}` } : {}), ...(s.sw ? { sw: String(s.sw), op: num(s.op) } : {}) }); } });
        const match = {}; for (const a in k.match || {}) match[+a] = num(k.match[a]); const pins = {}; for (const a in k.pins || {}) pins[+a] = String(k.pins[a]);
        return { frame: Math.round(num(k.frame)), ...(k.from != null ? { from: Math.round(num(k.from)) } : {}), ease: ease(k.ease, 'slow'), ...spacing(k.warp), match, pins, strokes };
      }).sort((a, b) => a.frame - b.frame),
    })).filter(l => l.drawings.some(k => k.strokes.length));
    if (!layers.length) throw new Error('There are no lines in that file.');
    const seen = new Set(), joints = (d.joints || []).map(j => ({ id: String(j.id), name: str(j.name, 'Joint'), parent: j.parent ? String(j.parent) : null, x: num(j.x), y: num(j.y), r1: j.r1 == null ? null : Math.max(1, num(j.r1)), r2: j.r2 == null ? null : Math.max(1, num(j.r2)), min: j.min == null ? null : num(j.min), max: j.max == null ? null : num(j.max), mirror: j.mirror ? String(j.mirror) : null, loose: Math.max(0, Math.min(1, num(j.loose))), tip: !!j.tip })).filter(j => { const ok = !j.parent || seen.has(j.parent); seen.add(j.id); return ok; });
    const poses = (d.poses || []).map(k => ({ frame: Math.round(num(k.frame)), ease: ease(k.ease, 'flow'), ...spacing(k.warp), r: Object.fromEntries(Object.entries(k.r || {}).map(([a, v]) => [a, num(v)])), m: Object.fromEntries(Object.entries(k.m || {}).map(([a, v]) => [a, [num(v?.[0]), num(v?.[1])]])), s: Object.fromEntries(Object.entries(k.s || {}).map(([a, v]) => [a, Math.max(.2, Math.min(4, num(v) || 1))])) })).sort((a, b) => a.frame - b.frame);
    const parts = (d.parts || []).map(t => ({ id: String(t.id), name: str(t.name, 'Part'), bones: Array.isArray(t.bones) && t.bones.length ? t.bones.map(String) : null, form: t.bones ? { kind: ['puff', 'egg', 'card'].includes(t.form?.kind) ? t.form.kind : 'puff', depth: num(t.form?.depth ?? 1), lift: num(t.form?.lift) } : null, x: num(t.x), y: num(t.y), keys: (t.keys || []).map(k => ({ frame: Math.round(num(k.frame)), ease: ease(k.ease, 'flow'), ...spacing(k.warp), turn: num(k.turn), nod: num(k.nod), tilt: num(k.tilt) })).sort((a, b) => a.frame - b.frame) }));
    for (const l of layers) if (!parts.some(t => t.id === l.part)) l.part = l.form = null; else l.form ??= { kind: 'puff', depth: 1, lift: 0 };
    const fr = v => Math.round(num(v)), list = v => Array.isArray(v) ? v : [], byFrame = (a, b) => a.frame - b.frame, isJ = id => joints.some(j => j.id === id);
    const swaps = list(d.swaps).map(w => ({ id: String(w.id), name: str(w.name, 'Set'), kind: ['eyes', 'mouth', 'face'].includes(w.kind) ? w.kind : 'other', options: list(w.options).map((o, i) => ({ name: str(o?.name, 'Drawing ' + (i + 1)), role: str(o?.role, null) })), keys: list(w.keys).map(k => ({ frame: fr(k.frame), op: num(k.op) })).sort(byFrame), ...(w.slide ? { slide: true } : {}), slides: list(w.slides).map(k => ({ frame: fr(k.frame), ease: ease(k.ease, 'slow'), ...spacing(k.warp), v: list(k.v).map(q => Math.max(0, Math.min(1, num(q)))) })).sort(byFrame) }));
    const holds = list(d.holds).map(q => ({ id: String(q.id), joint: String(q.joint), from: fr(q.from), to: fr(q.to) })).filter(q => isJ(q.joint) && q.to > q.from);
    const orders = list(d.orders).map(o => ({ id: String(o.id), name: str(o.name, 'Order'), bones: o.layer == null ? list(o.bones).map(String).filter(isJ) : null, layer: o.layer == null ? null : num(o.layer), keys: list(o.keys).map(k => ({ frame: fr(k.frame), z: Math.sign(num(k.z)) })).sort(byFrame) })).filter(o => o.layer != null || o.bones.length);
    const fixes = list(d.fixes).filter(x => list(x.d).length === Engine.FIX * 2).map(x => ({ id: String(x.id), layer: num(x.layer), di: num(x.di), n: num(x.n), frame: fr(x.frame), before: Math.max(0, fr(x.before)), after: Math.max(0, fr(x.after)), d: x.d.map(num) }));
    const learned = list(d.learned).filter(x => list(x.d).length === Engine.FIX * 2 && list(x.at).length && (isJ(x.on) || parts.some(t => 'part:' + t.id === x.on))).map(x => ({ id: String(x.id), layer: num(x.layer), di: num(x.di), n: num(x.n), on: String(x.on), at: x.at.map(num), ...(x.off ? { off: true } : {}), d: x.d.map(num) }));
    const refs = list(d.refs).filter(r => /^data:image\/(png|jpeg|webp);base64,/.test(r.src || '')).map(r => ({ id: String(r.id), name: str(r.name, 'Image'), src: r.src, hide: !!r.hide, front: !!r.front, out: !!r.out, opacity: Math.max(0, Math.min(1, num(r.opacity ?? 1))), x: num(r.x), y: num(r.y), w: num(r.w) || 640, h: num(r.h) || 360 }));
    const sound = d.sound && /^data:audio\/[\w.+-]+;base64,/.test(d.sound.src || '') ? { name: str(d.sound.name, 'Sound'), src: d.sound.src, at: fr(d.sound.at ?? 1) } : null;
    const keys = layers.flatMap(l => l.drawings.map(k => k.frame)), first = Math.min(...keys), last = Math.max(...keys);
    let start = Math.round(num(d.start ?? 1)), end = Math.round(num(d.end ?? 48));
    start = Math.min(start, first);
    if (d.kind === 'art') end = last > first ? last + 8 : start + 47;
    return { name: str(d.name, 'Drawing'), w: num(d.w) || 1280, h: num(d.h) || 720, fps: num(d.fps) || 24, start, end: Math.max(end, start + 1), step: [1, 2, 3].includes(d.step) ? d.step : 1, blender: d.blender || null, layers, joints, poses, parts, swaps, holds, orders, fixes, learned, ignore: list(d.ignore).map(String), refs, sound };
  }

  // ---------- SVG in ----------
  const NS = 'http://www.w3.org/2000/svg', SHAPES = ['path', 'polyline', 'polygon', 'line', 'rect', 'circle', 'ellipse'], GEO = ['transform', 'd', 'points', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'width', 'height'];
  function gradientIn(src, id, el, M, op, colour) { // an SVG gradient, turned into two points on the page and a list of colours
    let g = src.querySelector('#' + CSS.escape(id)); if (!g || !/Gradient$/.test(g.localName)) return null; const chain = []; for (let q = g, n = 0; q && n < 5; n++) { chain.push(q); const h = (q.getAttribute('href') || q.getAttributeNS('http://www.w3.org/1999/xlink', 'href') || '').slice(1); q = h ? src.querySelector('#' + CSS.escape(h)) : null; }
    const at = (n, or) => { for (const q of chain) if (q.hasAttribute(n)) return q.getAttribute(n); return or; }, box = at('gradientUnits', 'objectBoundingBox') !== 'userSpaceOnUse', B = box ? el.getBBox() : null, val = (n, or) => { const v = String(at(n, or)), k = parseFloat(v) || 0; return /%$/.test(v) ? k / 100 : k; }, stops = [...(chain.find(q => q.querySelector('stop'))?.querySelectorAll('stop') || [])];
    const S = stops.map(q => { const v = n => q.style?.getPropertyValue(n) || q.getAttribute(n), o = q.getAttribute('offset') || '0'; return [Math.max(0, Math.min(1, parseFloat(o) / (/%$/.test(o) ? 100 : 1) || 0)), colour(v('stop-color') || '#000', op * (v('stop-opacity') ? parseFloat(v('stop-opacity')) : 1)) || [0, 0, 0, 0]]; }); if (S.length < 2) return S.length ? { k: 'linear', p: [0, 0, 1, 1, 0, 1], s: [S[0], [1, S[0][1]]] } : null;
    const t = document.createElementNS(NS, 'g'); if (at('gradientTransform')) t.setAttribute('transform', at('gradientTransform')); const T = t.transform.baseVal.consolidate()?.matrix || { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }, go = (x, y) => { [x, y] = [T.a * x + T.c * y + T.e, T.b * x + T.d * y + T.f]; if (B) { x = B.x + x * B.width; y = B.y + y * B.height; } return [M.a * x + M.c * y + M.e, M.b * x + M.d * y + M.f, 1]; };
    if (g.localName === 'radialGradient') { const x = val('cx', '50%'), y = val('cy', '50%'), r = val('r', '50%'); return { k: 'radial', p: [...go(x, y), ...go(x + r, y)], s: S }; } return { k: 'linear', p: [...go(val('x1', '0%'), val('y1', '0%')), ...go(val('x2', '100%'), val('y2', '0%'))], s: S };
  }
  function svg(text) {
    const src = new DOMParser().parseFromString(text, 'image/svg+xml').documentElement;
    if (src.localName !== 'svg') throw new Error('That is not a readable SVG file.');
    const box = (src.getAttribute('viewBox') || '').split(/[\s,]+/).map(Number), size = box.length === 4 && box[2] > 0 ? box : [0, 0, parseFloat(src.getAttribute('width')) || 1000, parseFloat(src.getAttribute('height')) || 1000];
    const live = document.createElementNS(NS, 'svg'); live.style.cssText = 'position:fixed;left:0;top:0;width:10px;height:10px;opacity:0;pointer-events:none'; document.body.append(live);
    const probe = document.createElement('i'); live.after(probe);
    const colour = (v, a) => { if (!v || v === 'none' || v === 'transparent' || /^url/.test(v)) return null; probe.style.color = '#000'; probe.style.color = v === 'currentColor' ? '#000' : v; const m = getComputedStyle(probe).color.match(/[\d.]+/g).map(Number); return [m[0], m[1], m[2], (m[3] ?? 1) * a]; };
    const frames = {}; // frame -> layer name -> strokes
    const label = g => { const raw = g.getAttributeNS('http://www.inkscape.org/namespaces/inkscape', 'label') || g.getAttribute('id') || ''; const m = raw.match(/^layer\.(.*)\.uuid_/); return (m ? m[1] : raw).slice(0, 60); };
    try {
      const walk = (el, out, st, frame, layer, deep) => {
        for (const k of el.children) {
          const tag = k.localName, get = n => k.style?.getPropertyValue(n) || k.getAttribute(n), s = { ...st };
          for (const n of ['fill', 'stroke', 'stroke-width']) { const v = get(n); if (v) s[n] = v; }
          s.o = st.o * (get('opacity') ? parseFloat(get('opacity')) : 1);
          const fo = parseFloat(get('fill-opacity') ?? st.fo), so = parseFloat(get('stroke-opacity') ?? st.so); s.fo = fo; s.so = so;
          if (get('display') === 'none') continue;
          const c = document.createElementNS(NS, SHAPES.includes(tag) ? tag : 'g');
          for (const a of GEO) if (k.hasAttribute(a)) c.setAttribute(a, k.getAttribute(a));
          if (tag === 'g' || tag === 'svg' || tag === 'a') {
            out.append(c); const id = k.getAttribute('id') || '', fr = id.match(/^blender_frame\.(\d+)/), isL = /^layer\./.test(id), only = el.children.length === 1;
            walk(k, c, s, fr ? +fr[1] : frame, isL || (!layer && !fr && !/^blender_object/.test(id) && !only) ? label(k) || 'Layer ' + (deep + 1) : layer, deep + 1);
          } else if (SHAPES.includes(tag)) {
            out.append(c); const f = colour(s.fill ?? '#000', s.o * s.fo), l = colour(s.stroke, s.o * s.so), M = c.getCTM(), z = Math.sqrt(Math.abs(M.a * M.d - M.b * M.c)) || 1, w = (parseFloat(s['stroke-width'] ?? 1) || 1) * z;
            const gr = /^url\(['"]?#([^'")]+)/.exec(s.fill || ''), fg = gr && gradientIn(src, gr[1], c, M, s.o * s.fo, colour); if (!f && !l && !fg) continue;
            const add = (P, closed) => { if (P.length > 1) ((frames[frame] ??= {})[layer || 'Lines'] ??= []).push({ p: P.flatMap(q => [M.a * q[0] + M.c * q[1] + M.e, M.b * q[0] + M.d * q[1] + M.f, w]), c: closed ? 1 : 0, s: l, f: fg ? fg.s[fg.s.length >> 1][1] : f, m: null, ...(fg ? { fg } : {}) }); };
            const d = c.getAttribute('d') || '';
            if (tag === 'path' && !/[^MLZmlz\d.,\s+\-eE]/.test(d) && !/[ml]/.test(d)) { // plain points: keep them exactly
              for (const part of d.split(/(?=M)/)) { const v = (part.match(/[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) || []).map(Number), P = []; for (let i = 0; i + 1 < v.length; i += 2) P.push([v[i], v[i + 1]]); add(P, /z/i.test(part) || !l); }
            } else for (const part of tag === 'path' ? d.split(/(?=M)/).filter(Boolean) : [null]) {
              if (part) c.setAttribute('d', part);
              const len = c.getTotalLength(); if (!len) continue;
              const n = Math.max(6, Math.min(400, Math.ceil(len * z / 5))), closed = part ? /z\s*$/i.test(part) || !l : !['polyline', 'line'].includes(tag), P = [];
              for (let i = 0; i < (closed ? n : n + 1); i++) { const q = c.getPointAtLength(len * i / n); P.push([q.x, q.y]); }
              add(P, closed);
            }
          }
        }
      };
      walk(src, live, { o: 1, fo: 1, so: 1 }, 0, '', 0);
    } finally { live.remove(); probe.remove(); }
    return { size, frames };
  }
  function fromSvgs(list, name) { // several files, or several Blender frames, become key drawings
    const sets = [], named = list.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    let size = null;
    for (const f of named) { const r = svg(f.text); size ??= r.size; for (const k of Object.keys(r.frames).map(Number).sort((a, b) => a - b)) sets.push({ k, layers: r.frames[k], size: r.size }); }
    if (!sets.length) throw new Error('There are no lines in that SVG.');
    const many = named.length > 1 || new Set(sets.map(s => s.k)).size < sets.length, layers = [];
    const z = Math.min(1280 / size[2], 960 / size[3]) * .8, w = 1280, h = Math.round(Math.max(size[3] * z / .8, 480));
    sets.forEach((s, i) => { for (const n in s.layers) {
      let l = layers.find(q => q.name === n); if (!l) layers.push(l = { name: n, drawings: [] });
      const ox = (w - s.size[2] * z) / 2 - s.size[0] * z, oy = (h - s.size[3] * z) / 2 - s.size[1] * z;
      l.drawings.push({ frame: many ? 1 + i * 12 : s.k || 1, strokes: s.layers[n].map(q => ({ ...q, ...(q.fg ? { fg: { ...q.fg, p: q.fg.p.map((v, j) => j % 3 === 0 ? v * z + ox : j % 3 === 1 ? v * z + oy : v) } } : {}), p: q.p.map((v, j) => j % 3 === 0 ? v * z + ox : j % 3 === 1 ? v * z + oy : v * z) })) });
    } });
    return normal({ app: 'inbetween', kind: 'art', name, w, h, layers });
  }

  // ---------- out ----------
  const project = (d, light) => JSON.stringify({ app: 'inbetween', v: 1, kind: 'project', ...d, refs: light ? [] : d.refs.filter(r => r.src), sound: light ? null : d.sound }); // light leaves out pictures and sound
  const r2 = v => Math.round(v * 100) / 100;
  function blenderFrames(doc) {
    const layers = doc.layers.map(l => ({ name: l.name, hide: l.hide, opacity: l.opacity, depth: l.depth, blend: l.blend, masks: l.masks, frames: [] })), last = [];
    for (let f = doc.start; f <= doc.end; f++) {
      if (Engine.held(doc, f) !== f) continue;
      const pose = doc.poses.some(k => k.frame === f) || doc.fixes.some(k => k.frame === f);
      Engine.frame(doc, f).forEach((r, i) => {
        const strokes = r.strokes.map(s => ({ p: s.p.map(r2), c: s.c, s: s.s, f: s.f, m: s.m, g: s.g || 0, ...(s.v ? { v: s.v.map((v, i) => i % 4 < 3 ? Math.round(v) : r2(v)) } : {}), ...(s.fg ? { fg: { k: s.fg.k, p: s.fg.p.map(r2), s: s.fg.s } } : {}), ...(s.o ? { o: s.o } : {}) })), sig = JSON.stringify(strokes);
        const own = r.layer.drawings.some(k => k.frame === f), key = own || (r.layer.drawings.length < 2 && (pose || doc.parts.some(t => (t.id === r.layer.part || t.bones) && t.keys.some(k => k.frame === f))));
        if (sig === last[i] && !own) return; last[i] = sig;
        if (!strokes.length && !layers[i].frames.length) return;
        layers[i].frames.push({ frame: f, key, strokes });
      });
    }
    return JSON.stringify({ app: 'inbetween', v: 1, kind: 'frames', name: doc.name, w: doc.w, h: doc.h, fps: doc.fps, start: doc.start, end: doc.end, blender: doc.blender, layers });
  }
  const even = p => { for (let i = 5; i < p.length; i += 3) if (Math.abs(p[i] - p[2]) > .15) return false; return true; };
  // outline of a stroke whose width changes, as one polygon per segment plus round joints (all wound the same way)
  function outline(s, poly, dot) {
    const p = s.p, n = p.length / 3, m = s.c ? n : n - 1;
    for (let i = 0; i < n; i++) dot(p[i * 3], p[i * 3 + 1], Math.max(.2, p[i * 3 + 2] / 2));
    for (let i = 0; i < m; i++) {
      const a = i * 3, b = ((i + 1) % n) * 3, dx = p[b] - p[a], dy = p[b + 1] - p[a + 1], l = Math.hypot(dx, dy); if (l < .01) continue;
      const nx = -dy / l, ny = dx / l, u = p[a + 2] / 2, v = p[b + 2] / 2;
      poly([p[a] - nx * u, p[a + 1] - ny * u, p[b] - nx * v, p[b + 1] - ny * v, p[b] + nx * v, p[b + 1] + ny * v, p[a] + nx * u, p[a + 1] + ny * u]);
    }
  }
  const esc = v => String(v).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
  function svgOf(doc, f) {
    let o = `<svg xmlns="${NS}" viewBox="0 0 ${doc.w} ${r2(doc.h)}" width="${doc.w}" height="${r2(doc.h)}" stroke-linecap="round" stroke-linejoin="round">\n`;
    const R = Engine.frame(doc, f); let n = 0, defs = ''; const web = { MULTIPLY: 'multiply', HARDLIGHT: 'hard-light', ADD: 'plus-lighter', SUBTRACT: 'difference', DIVIDE: 'color-dodge' };
    const ramp = q => { const id = 'g' + ++n, p = q.p.map(r2), stops = q.s.map(([t, c]) => `<stop offset="${r2(t)}" stop-color="${css([c[0], c[1], c[2], 1])}" stop-opacity="${c[3]}"/>`).join(''); defs += q.k === 'linear' ? `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${p[0]}" y1="${p[1]}" x2="${p[3]}" y2="${p[4]}">${stops}</linearGradient>\n` : `<radialGradient id="${id}" gradientUnits="userSpaceOnUse" cx="${p[0]}" cy="${p[1]}" r="${r2(Math.hypot(p[3] - p[0], p[4] - p[1]))}">${stops}</radialGradient>\n`; return `url(#${id})`; };
    const plain = L => { let d = ''; for (const s of L) { let t = ''; for (let i = 0; i < s.p.length; i += 3) t += (i ? 'L' : 'M') + r2(s.p[i]) + ' ' + r2(s.p[i + 1]); d += `<path d="${t}${s.c ? 'Z' : ''}" fill="${s.f ? '#fff' : 'none'}" stroke="${s.s ? '#fff' : 'none'}" stroke-width="${r2(s.p[2])}"/>`; } return d; };
    for (const { layer, strokes } of R) {
      if (layer.hide) continue; const mix = web[layer.blend] ? ` style="mix-blend-mode:${web[layer.blend]}"` : '', M = (layer.masks || []).filter(m => R.some(q => q.layer.name === m.n)); let cut = ''; for (const inv of [false, true]) { const L = M.filter(m => m.inv === inv); if (!L.length) continue; const id = 'm' + ++n, art = L.flatMap(m => R.filter(q => q.layer.name === m.n)).map(q => plain(q.strokes)).join(''); defs += `<mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="${doc.w}" height="${r2(doc.h)}">${inv ? `<rect width="${doc.w}" height="${r2(doc.h)}" fill="#fff"/><g style="filter:brightness(0)">${art}</g>` : art}</mask>\n`; cut += `<g mask="url(#${id})"${mix && !cut ? mix : ''}>`; }
      o += `${cut}<g id="${esc(layer.name)}" opacity="${layer.opacity}"${cut ? '' : mix}>\n`;
      const trace = s => { let d = ''; for (let i = 0; i < s.p.length; i += 3) d += (i ? 'L' : 'M') + r2(s.p[i]) + ' ' + r2(s.p[i + 1]); return s.c ? d + 'Z' : d; }, seen = new Set();
      for (const s of strokes) {
        const d = trace(s);
        const same = even(s.p);
        if (s.f && !(s.g && seen.has(s.g))) { seen.add(s.g); o += `<path d="${s.g ? strokes.filter(q => q.g === s.g).map(trace).join('') : d}" fill="${s.fg ? ramp(s.fg) : css(s.f)}" fill-rule="evenodd"/>\n`; }
        if (s.v && s.s) { const p = s.p, N = p.length / 3; for (let i = 0; i < (s.c ? N : N - 1); i++) { const k = (i + 1) % N; o += `<path d="M${r2(p[i * 3])} ${r2(p[i * 3 + 1])}L${r2(p[k * 3])} ${r2(p[k * 3 + 1])}" fill="none" stroke="${css([0, 1, 2, 3].map(q => q < 3 ? Math.round((s.v[i * 4 + q] + s.v[k * 4 + q]) / 2) : r2((s.v[i * 4 + 3] + s.v[k * 4 + 3]) / 2)))}" stroke-width="${r2((p[i * 3 + 2] + p[k * 3 + 2]) / 2)}"${s.v[i * 4 + 3] < .99 || s.v[k * 4 + 3] < .99 ? ' stroke-linecap="butt"' : ''}/>\n`; } continue; }
        if (s.s && same) o += `<path d="${d}" fill="none" stroke="${css(s.s)}" stroke-width="${r2(s.p[2])}"/>\n`;
        if (s.s && !same) { let q = ''; outline(s, v => { q += `M${r2(v[0])} ${r2(v[1])}L${r2(v[2])} ${r2(v[3])} ${r2(v[4])} ${r2(v[5])} ${r2(v[6])} ${r2(v[7])}Z`; }, (x, y, r) => { q += `M${r2(x - r)} ${r2(y)}a${r2(r)} ${r2(r)} 0 1 1 ${r2(2 * r)} 0a${r2(r)} ${r2(r)} 0 1 1 ${r2(-2 * r)} 0Z`; }); o += `<path d="${q}" fill="${css(s.s)}"/>\n`; }
      }
      o += '</g>' + (cut ? '</g>'.repeat(cut.split('<g').length - 1) : '') + '\n';
    }
    return o.replace('>\n', '>\n' + (defs ? `<defs>\n${defs}</defs>\n` : '')) + '</svg>';
  }
  const fillOf = (g, s) => { if (!s.fg) return css(s.f); const p = s.fg.p, G = s.fg.k === 'linear' ? g.createLinearGradient(p[0], p[1], p[3], p[4]) : g.createRadialGradient(p[0], p[1], 0, p[0], p[1], Math.max(.01, Math.hypot(p[3] - p[0], p[4] - p[1]))); for (const [t, q] of s.fg.s) G.addColorStop(t, css(q)); return G; };
  function shaded(g, s) { // a line whose colour or strength changes along its length
    const p = s.p, v = s.v, n = p.length / 3, m = s.c ? n : n - 1, solid = v.every((q, i) => i % 4 < 3 || q > .995), at = (i, j, t) => `rgba(${[0, 1, 2].map(k => Math.round(v[i * 4 + k] * (1 - t) + v[j * 4 + k] * t))},${v[i * 4 + 3] * (1 - t) + v[j * 4 + 3] * t})`; g.lineCap = solid ? 'round' : 'butt';
    for (let i = 0; i < m; i++) { const j = (i + 1) % n, a = i * 3, b = j * 3, l = Math.hypot(p[b] - p[a], p[b + 1] - p[a + 1]) || 1, e = solid ? 0 : .5 * ((v[i * 4 + 3] + v[j * 4 + 3]) / 2) ** 2 / l, ux = (p[b] - p[a]) * e, uy = (p[b + 1] - p[a + 1]) * e; g.beginPath(); g.moveTo(p[a] - ux, p[a + 1] - uy); g.lineTo(p[b] + ux, p[b + 1] + uy); g.lineWidth = Math.max(.4, (p[a + 2] + p[b + 2]) / 2); g.strokeStyle = at(i, j, .5); g.stroke(); }
    if (!solid && !s.c) for (const i of [0, n - 1]) { const q = i ? i - 1 : 1, a = Math.atan2(p[i * 3 + 1] - p[q * 3 + 1], p[i * 3] - p[q * 3]); g.beginPath(); g.arc(p[i * 3], p[i * 3 + 1], Math.max(.2, p[i * 3 + 2] / 2), a - Math.PI / 2, a + Math.PI / 2); g.fillStyle = at(i, i, 0); g.fill(); } g.lineCap = 'round';
  }
  let spare = [];
  // a whole frame, with layer opacity, blend modes and masks. alpha(r) can dim a layer; draw can replace how its strokes are painted
  function picture(g, R, alpha = () => 1, draw = (q, r) => paint(q, r.strokes)) {
    for (const r of R) {
      const l = r.layer; if (l.hide || !r.strokes.length) continue; const masks = l.masks?.length ? l.masks.filter(m => R.some(q => q.layer.name === m.n)) : [], op = l.opacity * alpha(r); if (!masks.length && (l.blend || 'REGULAR') === 'REGULAR') { g.globalAlpha = op; draw(g, r, op); g.globalAlpha = 1; continue; }
      const sheet = k => { const c = spare[k] ??= document.createElement('canvas'), q = c.getContext('2d'); if (c.width !== g.canvas.width || c.height !== g.canvas.height) { c.width = g.canvas.width; c.height = g.canvas.height; } q.setTransform(1, 0, 0, 1, 0, 0); q.globalCompositeOperation = 'source-over'; q.globalAlpha = 1; q.clearRect(0, 0, c.width, c.height); q.setTransform(g.getTransform()); return q; };
      const a = sheet(0); draw(a, r, 1); a.globalAlpha = 1; const flat = (q, o) => { q.setTransform(1, 0, 0, 1, 0, 0); q.globalCompositeOperation = o; q.globalAlpha = 1; };
      const plus = masks.filter(m => !m.inv), minus = masks.filter(m => m.inv), shape = L => { const b = sheet(1); for (const m of L) for (const q of R) if (q.layer.name === m.n) paint(b, q.strokes); return b.canvas; }; if (plus.length) { const m = shape(plus); flat(a, 'destination-in'); a.drawImage(m, 0, 0); } if (minus.length) { const m = shape(minus); flat(a, 'destination-out'); a.drawImage(m, 0, 0); }
      g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = op; g.globalCompositeOperation = BLENDS[l.blend] || 'source-over'; g.drawImage(a.canvas, 0, 0); g.restore();
    }
  }
  function paint(g, strokes, tint) {
    g.lineCap = g.lineJoin = 'round'; const seen = new Set(); // strokes sharing a fill group make one shape, with holes
    for (const s of strokes) {
      const p = s.p, add = q => { const v = q.p; g.moveTo(v[0], v[1]); for (let i = 3; i < v.length; i += 3) g.lineTo(v[i], v[i + 1]); if (q.c) g.closePath(); }, trace = () => { g.beginPath(); add(s); };
      if (s.f && !tint && !(s.g && seen.has(s.g))) { seen.add(s.g); g.beginPath(); (s.g ? strokes.filter(q => q.g === s.g) : [s]).forEach(add); g.fillStyle = fillOf(g, s); g.fill('evenodd'); }
      if (!s.s && !tint) continue; const col = tint || css(s.s);
      if (s.v && !tint) { shaded(g, s); continue; }
      if (even(p) || tint) { trace(); g.strokeStyle = col; g.lineWidth = Math.max(1, tint ? Math.min(p[2], 3) : p[2]); g.stroke(); continue; }
      g.beginPath(); outline(s, v => { g.moveTo(v[0], v[1]); g.lineTo(v[2], v[3]); g.lineTo(v[4], v[5]); g.lineTo(v[6], v[7]); g.closePath(); }, (x, y, r) => { g.moveTo(x + r, y); g.arc(x, y, r, 0, 6.2832); });
      g.fillStyle = col; g.fill();
    }
  }
  const T = new Uint32Array(256).map((_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xEDB88320 ^ (n >>> 1) : n >>> 1; return n; });
  function zip(files) { // stored, not compressed: [{name, data:Uint8Array}]
    const te = new TextEncoder(), parts = [], dir = []; let at = 0;
    for (const f of files) {
      const n = te.encode(f.name), d = f.data; let c = -1; for (let i = 0; i < d.length; i++) c = T[(c ^ d[i]) & 255] ^ (c >>> 8); c = (c ^ -1) >>> 0;
      const h = (sig, extra) => { const b = new DataView(new ArrayBuffer(extra ? 46 : 30)); let o = 0; const w4 = v => { b.setUint32(o, v, true); o += 4; }, w2 = v => { b.setUint16(o, v, true); o += 2; }; w4(sig); if (extra) w2(20); w2(20); w2(0x800); w2(0); w2(0); w2(0x21); w4(c); w4(d.length); w4(d.length); w2(n.length); w2(0); if (extra) { w2(0); w2(0); w2(0); w4(0); w4(at); } return new Uint8Array(b.buffer); };
      dir.push(h(0x02014b50, 1), n); const H = h(0x04034b50); parts.push(H, n, d); at += H.length + n.length + d.length;
    }
    const size = dir.reduce((s, x) => s + x.length, 0), e = new DataView(new ArrayBuffer(22)); e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, at, true);
    return new Blob([...parts, ...dir, new Uint8Array(e.buffer)], { type: 'application/zip' });
  }
  return { picture, normal, fromSvgs, project, blenderFrames, svgOf, paint, zip, css };
})();
