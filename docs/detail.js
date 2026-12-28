// Draws the city maps: our own streets, parks and water, then names, landmarks and buildings on top.
// The names and buildings come from OpenFreeMap, a free public copy of OpenStreetMap that needs no account. Without it, the map still works, just without names.
const SOURCE = 'https://tiles.openfreemap.org/planet';
const textOf = new TextDecoder();

// Reads one map tile in the Mapbox Vector Tile format. Returns { layer: [{ type, tags, rings }] } in tile units.
function readTile(buf, wanted) {
  const b = new Uint8Array(buf), view = new DataView(buf); let i = 0;
  const num = () => { let v = 0, k = 1, c; do { c = b[i++]; v += (c & 127) * k; k *= 128; } while (c >= 128); return v; };
  const each = (end, on) => { while (i < end) { const t = num(), kind = t & 7, stop = kind === 2 ? num() + i : kind === 5 ? i + 4 : kind === 1 ? i + 8 : 0; if (stop) { on(t >> 3, stop); i = stop; } else on(t >> 3, 0, num()); } };
  const str = end => textOf.decode(b.subarray(i, end));
  const out = {};
  each(b.length, (f, end) => {
    if (f !== 3) return;
    let name = '', extent = 4096; const keys = [], vals = [], raw = [], start = i;
    each(end, (g, e) => { if (g === 1) name = str(e); });
    if (!wanted.has(name)) return;
    i = start;
    each(end, (g, e, v) => {
      if (g === 2) raw.push([i, e]); else if (g === 3) keys.push(str(e)); else if (g === 5) extent = v;
      else if (g === 4) each(e, (h, z, n) => vals.push(h === 1 ? str(z) : h === 2 ? view.getFloat32(i, true) : h === 3 ? view.getFloat64(i, true) : h === 6 ? (n % 2 ? -(n + 1) / 2 : n / 2) : n));
    });
    out[name] = raw.map(([from, to]) => {
      const tags = {}, rings = []; let type = 0; i = from;
      each(to, (g, e, v) => {
        if (g === 2) while (i < e) { const k = num(); tags[keys[k]] = vals[num()]; }
        else if (g === 3) type = v;
        else if (g === 4) { let x = 0, y = 0, ring; const step = () => { const n = num(); return n % 2 ? -(n + 1) / 2 : n / 2; };
          while (i < e) { const c = num(), op = c & 7; if (op === 7) { ring.push(ring[0]); continue; } for (let n = c >> 3; n--;) { x += step(); y += step(); if (op === 1) rings.push(ring = []); ring.push([x / extent, y / extent]); } } }
      });
      return { type, tags, rings };
    });
  });
  return out;
}

const SHORT = { Street: 'St', Avenue: 'Ave', Boulevard: 'Blvd', Road: 'Rd', Drive: 'Dr', Lane: 'Ln', Court: 'Ct', Place: 'Pl', Parkway: 'Pkwy', Highway: 'Hwy', Terrace: 'Ter', Circle: 'Cir', North: 'N', South: 'S', East: 'E', West: 'W', Northeast: 'NE', Northwest: 'NW', Southeast: 'SE', Southwest: 'SW' };
function shortName(n) { // "2nd Avenue North" becomes "2nd Ave N", but "North Street" keeps its first word
  const w = n.split(' '); let i = w.length - 1;
  while (i > 0 && SHORT[w[i]]) { w[i] = SHORT[w[i]]; i--; }
  return w.join(' ');
}
const LANDMARK = new Set(['attraction', 'museum', 'stadium', 'college', 'library', 'zoo', 'aquarium', 'monument', 'theatre', 'art_gallery', 'town_hall', 'railway', 'golf', 'campsite', 'garden', 'castle', 'hospital', 'harbor', 'ferry_terminal', 'information', 'bicycle']);
const CLOSE = new Set(['bicycle_rental', 'cafe', 'restaurant', 'bar', 'beer', 'fast_food', 'ice_cream', 'bakery', 'grocery', 'pharmacy', 'lodging', 'toilets', 'drinking_water', 'place_of_worship', 'school', 'sports_centre', 'dog_park', 'playground', 'swimming_pool', 'music', 'parking']); // only when zoomed right in
const RANK = { motorway: 0, trunk: 0, primary: 1, secondary: 2, tertiary: 3, path: 3, track: 5, minor: 4, service: 6 };

const Sheet = L.Renderer.extend({ // one see-through canvas that follows the map
  options: { padding: .25 },
  _initContainer() { this._layers = {}; this._container = document.createElement('canvas'); this._container.style.pointerEvents = 'none'; },
  _destroyContainer() { this._container.remove(); this._container = null; },
  _updatePaths() {},
  _update() {
    if (this._map._animatingZoom && this._bounds) return;
    L.Renderer.prototype._update.call(this);
    const c = this._container, size = this._bounds.getSize(), r = Math.min(2, devicePixelRatio || 1);
    L.DomUtil.setPosition(c, this._bounds.min); c.width = size.x * r; c.height = size.y * r; c.style.width = size.x + 'px'; c.style.height = size.y + 'px';
    const g = c.getContext('2d'); g.setTransform(r, 0, 0, r, 0, 0); this.options.draw(g, size, this._bounds.min, r);
  },
});

// Groups a city's lines and shapes by area, so a redraw skips everything out of view. Positions are map pixels at zoom 14, counted from downtown.
const LEVEL = 14, WORLD = 256 * 2 ** LEVEL;
const flat = ([lon, lat]) => [(lon + 180) / 360 * WORLD, (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * WORLD];
function sheetPaths(shapes, start, filled) { // filled: one block per shape, because overlapping shapes in one block would cut holes in each other
  // shapes: a list of shapes, each a list of rings
  const blocks = new Map();
  for (const [n, rings] of shapes.entries()) {
    let k = null;
    for (const ring of rings) ring.forEach((q, i) => {
      const p = flat(q), x = p[0] - start[0], y = p[1] - start[1];
      if (!k) { const id = filled ? n : Math.floor(x / 512) + ',' + Math.floor(y / 512); k = blocks.get(id); if (!k) blocks.set(id, k = { path: new Path2D(), x0: x, y0: y, x1: x, y1: y }); }
      if (i) k.path.lineTo(x, y); else k.path.moveTo(x, y);
      if (x < k.x0) k.x0 = x; if (x > k.x1) k.x1 = x; if (y < k.y0) k.y0 = y; if (y > k.y1) k.y1 = y;
    });
  }
  return [...blocks.values()];
}
// Colour name, line width (0 for a filled shape) and the zoom where each kind of line first shows.
const KINDS = { park: ['--park', 0, 0], water: ['--water', 0, 0], minor: ['--minor', 1.5, 13], mid: ['--road', 2.5, 12], major: ['--road', 3, 0], hwy: ['--hwy', 4, 0], trail: ['--trail', 2, 0] };

function addDetail(map, look, shapes, core) { // shapes: the city's map file; core: the downtown outline
  const start = flat(core.center), own = {}; for (const k in KINDS) own[k] = sheetPaths(KINDS[k][1] ? (shapes[k] || []).map(l => [l]) : shapes[k] || [], start, !KINDS[k][1]);
  own.core = sheetPaths(core.polygon?.length ? [[core.polygon]] : [], start);
  const cache = new Map(), WANT = new Set(['transportation_name', 'transportation', 'building', 'poi', 'park', 'water_name', 'waterway', 'place']);
  let url = null, dead = false, queued = 0, groundAt = 0, namesAt = 0;
  for (const [n, z] of [['ground', 410], ['ride', 420], ['names', 430]]) { map.createPane(n).style.zIndex = z; }
  map.getPane('ground').style.pointerEvents = map.getPane('names').style.pointerEvents = 'none';
  let stale = 0; // 1: names only, 2: everything
  const redraw = (what = 2) => { stale = Math.max(stale, what); if (!queued && !dead) queued = requestAnimationFrame(() => { queued = 0; if (dead || map._animatingZoom) return; if (stale > 1) ground._update(); names._update(); stale = 0; }); };
  // New tiles are drawn in batches, and never in the middle of a zoom or drag; the redraw at its end picks them up.
  let moving = false, batch = 0; map.on('movestart', () => { moving = true; }).on('moveend', () => { moving = false; });
  const arrived = () => { batch ||= setTimeout(() => { batch = 0; if (!moving) redraw(); }, 80); };
  const level = () => Math.max(6, Math.min(14, Math.round(map.getZoom() - 1)));
  function tile(z, x, y) {
    const k = `${z}/${x}/${y}`; let t = cache.get(k);
    if (t) { cache.delete(k); cache.set(k, t); return t; }
    t = { z, x, y, data: null }; cache.set(k, t); if (cache.size > 80) cache.delete(cache.keys().next().value);
    fetch(url.replace('{z}', z).replace('{x}', x).replace('{y}', y)).then(r => r.ok ? r.arrayBuffer() : Promise.reject(Error(r.status)))
      .then(b => { t.data = readTile(b, WANT); arrived(); }).catch(() => setTimeout(() => cache.delete(k), 15000));
    return t;
  }
  // Tiles under the canvas, each with its size and corner in canvas pixels.
  function tiles(size, min) {
    if (!url) return [];
    const z = level(), side = 256 * 2 ** (map.getZoom() - z), at = map.getPixelOrigin().add(min), out = [], max = 2 ** z;
    for (let x = Math.floor(at.x / side); x * side < at.x + size.x; x++) for (let y = Math.floor(at.y / side); y * side < at.y + size.y; y++)
      if (x >= 0 && y >= 0 && x < max && y < max) { const t = tile(z, x, y); if (t.data) out.push({ t, side, ox: x * side - at.x, oy: y * side - at.y }); }
    return out;
  }
  const trace = (path, rings) => { for (const r of rings) r.forEach((p, i) => i ? path.lineTo(p[0], p[1]) : path.moveTo(p[0], p[1])); };
  function drawGround(g, size, min) {
    const z = groundAt = map.getZoom(), sat = look.satellite(), scale = 2 ** (z - LEVEL), at = map.getPixelOrigin().add(min), ox = start[0] * scale - at.x, oy = start[1] * scale - at.y;
    const lay = (kind, color, width, extra) => {
      g.save(); g.transform(scale, 0, 0, scale, ox, oy); g.lineJoin = 'bevel'; if (kind !== 'minor') g.lineCap = 'round'; g.fillStyle = g.strokeStyle = color; g.lineWidth = (width || .7) / scale; // the thin edge on filled shapes hides seams between neighbours
      const pad = 8 / scale;
      extra?.(scale);
      for (const k of own[kind]) if ((k.x1 + pad) * scale + ox > 0 && (k.y1 + pad) * scale + oy > 0 && (k.x0 - pad) * scale + ox < size.x && (k.y0 - pad) * scale + oy < size.y) { if (!width) g.fill(k.path, 'evenodd'); if (width || kind !== 'core') g.stroke(k.path); }
      g.restore(); };
    const own1 = k => { if (z >= KINDS[k][2]) lay(k, look.color(KINDS[k][0]), KINDS[k][1]); };
    if (!sat) {
      own1('park'); own1('water');
      if (z >= 14.5) for (const { t, side, ox, oy } of tiles(size, min)) {
        if (!t.paths) { t.paths = { building: new Path2D(), service: new Path2D() };
          for (const f of t.data.building || []) trace(t.paths.building, f.rings);
          for (const f of t.data.transportation || []) if (f.tags.class === 'service' && f.type === 2) trace(t.paths.service, f.rings); }
        g.save(); g.beginPath(); g.rect(ox, oy, side, side); g.clip(); g.transform(side, 0, 0, side, ox, oy);
        g.fillStyle = look.color('--building'); g.fill(t.paths.building);
        g.strokeStyle = look.color('--minor'); g.lineWidth = Math.min(4, 2 ** (z - 15)) / side; g.stroke(t.paths.service); g.restore();
      }
      for (const k of ['minor', 'mid', 'major', 'hwy']) own1(k);
    }
    own1('trail');
    const edge = sat ? '#fff' : look.color('--ink');
    if (!sat) lay('core', edge, 0, () => { g.globalAlpha = .05; });
    lay('core', edge, 2, k => g.setLineDash([5 / k, 5 / k]));
  }
  function drawNames(g, size, min) {
    const z = namesAt = map.getZoom(), sat = look.satellite(), all = [], seen = new Map(), cells = new Map(), CELL = 40;
    const ink = sat ? '#fff' : look.color('--ink'), halo = sat ? 'rgba(8,24,30,.85)' : look.color('--land');
    const tint = { trail: sat ? '#b9f2c4' : look.color('--nametrail'), water: sat ? '#bfeaff' : look.color('--namewater') };
    // Space is kept with small circles, which works for slanted names too.
    const near = (x, y, r) => { for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (const c of cells.get((Math.floor(x / CELL) + a) + ',' + (Math.floor(y / CELL) + b)) || []) if ((c[0] - x) ** 2 + (c[1] - y) ** 2 < (c[2] + r) ** 2) return true; return false; };
    const take = (x, y, r) => { const k = Math.floor(x / CELL) + ',' + Math.floor(y / CELL); if (!cells.has(k)) cells.set(k, []); cells.get(k).push([x, y, r]); };
    function claim(x, y, w, h, a) {
      const r = h / 2 + 2, n = Math.max(1, Math.ceil(w / r / 1.6)), c = Math.cos(a), s = Math.sin(a), o = [];
      for (let i = 0; i <= n; i++) { const d = (i / n - .5) * (w - h * .6); o.push([x + c * d, y + s * d]); }
      if (o.some(p => near(p[0], p[1], r))) return false; for (const p of o) take(p[0], p[1], r); return true;
    }
    const corner = map.getPixelOrigin().add(min);
    for (const [ll, w, h] of look.keepClear()) { const p = map.project(ll).subtract(corner); for (let d = -w / 2 + 17; d <= w / 2 - 17 + .1; d += 17) take(p.x + d, p.y + h, 17); }
    for (const { t, side, ox, oy } of tiles(size, min)) {
      const px = p => [ox + p[0] * side, oy + p[1] * side], D = t.data, inside = p => p[0] >= 0 && p[1] >= 0 && p[0] < 1 && p[1] < 1;
      const point = (f, rank, text, o) => { const p = f.rings[0]?.[0]; if (text && p && inside(p)) all.push({ rank, text, p: px(p), ...o }); };
      for (const f of D.place || []) { const c = f.tags.class, n = f.tags['name:en'] || f.tags.name;
        if (/^(suburb|quarter|neighbourhood)$/.test(c)) { if (z >= 12.5 && z < 16.5) point(f, 1.5, n, { size: 13, weight: 600, area: true }); }
        else if (/^(town|village|city)$/.test(c) && z < 13.5) point(f, -1, n, { size: 14, weight: 700 }); }
      for (const f of D.water_name || []) { if (f.type === 1) point(f, 1, f.tags.name, { size: 12.5, color: tint.water }); else line(f, 1, f.tags.name, { size: 12.5, color: tint.water }); }
      for (const f of D.waterway || []) if (f.tags.name && z >= 12) line(f, f.tags.class === 'river' ? 1 : 3.5, f.tags.name, { size: 12, color: tint.water });
      for (const f of D.park || []) if (f.type === 1 && z >= 12 && f.tags.class !== 'protected_site') point(f, 1.2 + Math.min(3, (f.tags.rank || 9) / 10), f.tags.name, { size: 12.5, color: tint.trail });
      for (const f of D.poi || []) { const c = f.tags.class, n = f.tags.name, rank = f.tags.rank || 99; if (!n) continue;
        if (c === 'park') { if (z >= 13.5) point(f, 2.2 + rank / 100, n, { size: 12.5, color: tint.trail }); }
        else if (LANDMARK.has(c) ? z >= (rank < 15 ? 14.3 : 15.5) : z >= 17 && CLOSE.has(c)) point(f, (LANDMARK.has(c) ? 3.2 : 5) + rank / 100, n, { size: 12, dot: true }); }
      for (const f of D.transportation_name || []) { const T = f.tags, c = T.class, fast = c === 'motorway' || (c === 'trunk' && !T.name);
        const ref = T.ref && ({ 'us-interstate': 'I-', 'us-highway': 'US ' }[T.network] ?? '') + T.ref, n = fast ? ref || T.name : T.name || ref; if (!n) continue;
        const walk = c === 'path' || c === 'track'; if (c === 'ferry' || c === 'service' && z < 16.5) continue;
        line(f, RANK[c] ?? 4, shortName(n), { size: (RANK[c] ?? 4) < 3 && !walk ? 13 : 12, weight: fast ? 700 : 600, color: walk ? tint.trail : null, road: true }); }
      function line(f, rank, text, o) { if (text && f.type === 2) for (const r of f.rings) if (r.length > 1) all.push({ rank, text, path: r.map(px), ...o }); }
    }
    all.sort((a, b) => a.rank - b.rank || (b.path?.length || 0) - (a.path?.length || 0));
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    const write = (l, x, y, a, rows) => {
      g.save(); g.translate(x, y); g.rotate(a); g.lineWidth = sat ? 3 : 3.5; g.strokeStyle = halo; g.fillStyle = l.color || ink; if (l.area && !sat) g.globalAlpha = .72;
      rows.forEach((s, i) => { const dy = (i - (rows.length - 1) / 2) * l.size * 1.15; g.strokeText(s, 0, dy); g.fillText(s, 0, dy); }); g.restore(); };
    for (const l of all) {
      const font = `${l.weight || 500} ${l.size}px Gabarito, sans-serif`; if (g.font !== font) g.font = font;
      const old = seen.get(l.text) || [], apart = (x, y, d) => old.every(o => Math.hypot(o[0] - x, o[1] - y) > d);
      if (l.p) {
        const [x, y] = l.p; if (x < 0 || y < 0 || x > size.x || y > size.y || !apart(x, y, 300)) continue;
        const words = l.text.split(' '), rows = ['']; for (const w of words) { const s = (rows.at(-1) + ' ' + w).trim(); if (s.length > 18 && rows.at(-1)) rows.push(w); else rows[rows.length - 1] = s; }
        if (rows.length > 3) continue;
        const wide = Math.max(...rows.map(s => g.measureText(s).width)), high = rows.length * l.size * 1.15, cy = l.dot ? y + 7 + high / 2 : y;
        if (wide > 150 && rows.length === 1 || !rows.every((_, i) => !near(x, cy + (i - (rows.length - 1) / 2) * l.size * 1.15, l.size / 2 + 2)) || l.dot && near(x, y, 4)) continue;
        if (!claim(x, cy, wide, high, 0)) continue;
        if (l.dot) { take(x, y, 4); g.beginPath(); g.arc(x, y, 3.2, 0, 7); g.fillStyle = l.color || ink; g.strokeStyle = halo; g.lineWidth = 2; g.stroke(); g.fill(); }
        write(l, x, cy, 0, rows); old.push([x, y]); seen.set(l.text, old); continue;
      }
      // A street name goes on a stretch straight enough to hold it, and repeats along a long street.
      const w = g.measureText(l.text).width, P = l.path, run = [0]; for (let i = 1; i < P.length; i++) run.push(run[i - 1] + Math.hypot(P[i][0] - P[i - 1][0], P[i][1] - P[i - 1][1]));
      const total = run.at(-1), need = w + 8; if (total < need) continue;
      let j = 1; const at = d => { while (j > 1 && run[j - 1] > d) j--; while (j < P.length - 1 && run[j] < d) j++; const k = (d - run[j - 1]) / (run[j] - run[j - 1] || 1); return [P[j - 1][0] + (P[j][0] - P[j - 1][0]) * k, P[j - 1][1] + (P[j][1] - P[j - 1][1]) * k]; };
      const mid = (total - need) / 2, tries = [mid]; for (let d = 45; d <= mid && tries.length < 80; d += 45) tries.push(mid - d, mid + d);
      for (const d of tries) {
        const a = at(d), m = at(d + need / 2), b = at(d + need), chord = Math.hypot(b[0] - a[0], b[1] - a[1]); if (chord < need * .985) continue;
        const x = (a[0] + b[0]) / 4 + m[0] / 2, y = (a[1] + b[1]) / 4 + m[1] / 2; if (x < 0 || y < 0 || x > size.x || y > size.y || !apart(x, y, 340)) continue;
        let ang = Math.atan2(b[1] - a[1], b[0] - a[0]); if (ang > Math.PI / 2) ang -= Math.PI; else if (ang <= -Math.PI / 2) ang += Math.PI;
        if (!claim(x, y, w, l.size, ang)) continue; write(l, x, y, ang, [l.text]); old.push([x, y]); seen.set(l.text, old);
      }
    }
  }
  const ground = new Sheet({ pane: 'ground', draw: drawGround }).addTo(map), names = new Sheet({ pane: 'names', draw: drawNames }).addTo(map);
  // During a long zoom the last drawing is stretched. It is redrawn only when names get too big or small, or the edges would show.
  map.on('zoom', () => { const z = map.getZoom(), out = groundAt - z, off = z - namesAt; if (out > .5 || out < -1.3) redraw(); else if (off > .6 || off < -.5) redraw(1); });
  map.on('unload', () => { dead = true; cancelAnimationFrame(queued); clearTimeout(batch); });
  document.fonts?.load('600 13px Gabarito').then(() => redraw(1), () => {});
  fetch(SOURCE).then(r => r.ok ? r.json() : Promise.reject(Error(r.status))).then(j => { if (dead) return; url = j.tiles[0]; map.attributionControl.addAttribution('<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a>, © <a href="https://openmaptiles.org" target="_blank" rel="noopener">OpenMapTiles</a>'); redraw(); })
    .catch(e => console.warn('Street names did not load', e));
  return { redraw };
}

// Aerial pictures. The US Geological Survey's are public domain and need no account, but they stop at zoom 16, so closer views look blurry.
// With an Esri key, sharper pictures are laid on top for close views only, which saves Esri's free monthly amount.
// If Esri refuses or runs out, the USGS pictures underneath are what people see.
// The key is meant to be public. It works only for basemaps, and Esri stops at the free limit while pay-as-you-go is off. It expires on 2027-12-29.
const ESRI_KEY = 'AAPTa_5xcar3o4I2E_XJSHtGs7w..l381NosFCcFcx-4pXwLlz1v9iRPE4tHRV3uxBja7AW61WWiiQ7nXts9yAuz5SSFQOGzKQZoXW8JCK_zE2fWkTQa5Aoyp1UxwlWJNIUkHEiKYwOSTacN87OXE32gGoCocpMLhwoIyceUdDBeBFW5sdvrK6D-BuGlbU-jukUYOzJwmdGS1hVoI-VseEg1AnP_eVwDuy3W0A6ZvdGlvvTfzJXccL_4u8G-j-cx2Tqvd4KXLWH06t30SQw0ycQ..AT1_lqM4w5Jt';
function aerial(key = ESRI_KEY) {
  const sharp = devicePixelRatio > 1; // on a sharp screen, use pictures from one zoom level deeper at half the size
  const overlap = layer => layer.on('tileloadstart', e => { const s = e.tile.style; s.width = s.height = parseInt(s.width) + 1 + 'px'; }); // a one-pixel overlap hides the seams between pictures
  const all = L.layerGroup([overlap(L.tileLayer('https://basemap.nationalmap.gov/arcgis/rest/services/USGSImageryOnly/MapServer/tile/{z}/{y}/{x}', { ...(sharp ? { tileSize: 128, zoomOffset: 1, maxNativeZoom: 15 } : { maxNativeZoom: 16 }), maxZoom: 18, zIndex: 1, attribution: 'USGS aerial pictures' }))]);
  if (!key) return all;
  const close = overlap(L.tileLayer('https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?blankTile=false&token=' + encodeURIComponent(key), { ...(sharp ? { tileSize: 128, zoomOffset: 1 } : {}), minZoom: sharp ? 15.5 : 16, maxZoom: 18, zIndex: 2, updateWhenZooming: false,
    attribution: 'Powered by <a href="https://www.esri.com" target="_blank" rel="noopener">Esri</a>. Sources: Esri, Vantor, GeoEye, Earthstar Geographics, CNES/Airbus DS, USDA, USGS, AeroGRID, IGN, and the GIS User Community' }));
  let good = 0, bad = 0;
  close.on('tileload', () => { good++; }).on('tileerror', () => { if (++bad >= 6 && !good) { all.removeLayer(close); console.warn('Sharper pictures are not available, so the USGS ones are shown'); } });
  return all.addLayer(close);
}
