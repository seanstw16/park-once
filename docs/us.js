// The US map: every city as a dot, and as many scores with names as fit without overlapping.
// The highest scores get their place first, and zooming in makes room for the rest.
// Scores come from cities/best.json, which tools/best.py writes.
function usMap(ctx) { // ctx: cities, best, kind(), css(name), pick(id or null), inView(cities)
  const map = L.map('usmap', { renderer: L.canvas({ padding: .5 }), preferCanvas: true, zoomControl: false, minZoom: 2, maxZoom: 9, zoomSnap: .1, zoomDelta: 1, maxBounds: [[5, -195], [76, -45]], maxBoundsViscosity: .8 });
  map.attributionControl.setPrefix(false).addAttribution('State lines: US Census Bureau');
  L.control.zoom({ position: 'topright' }).addTo(map);
  const REGIONS = { 'Lower 48': [[24.5, -124.8], [49.4, -66.9]], Alaska: [[54.5, -169], [71.4, -130]], Hawaii: [[18.8, -160.4], [22.4, -154.7]] };
  const go = name => map.fitBounds(REGIONS[name], { paddingTopLeft: [10, 62], paddingBottomRight: [10, 14], animate: false });
  const states = L.featureGroup().addTo(map), dots = L.layerGroup().addTo(map), pins = L.layerGroup().addTo(map);
  let chosen = null;
  const list = () => Object.values(ctx.cities).map(c => ({ c, ll: [c.center[1], c.center[0]], top: ctx.best[c.id]?.[ctx.kind()] })).filter(x => x.top).sort((a, b) => b.top[0] - a.top[0]);

  // Each city keeps one dot and one pin, so a zoom only moves them or switches them on and off.
  const pinOf = new Map(); let all = [], drawnFor = null, listed = '';
  function setup() { // when the scores switch between car and RV, or the colours change
    all = list(); drawnFor = ctx.kind(); pinOf.clear(); pins.clearLayers(); dots.clearLayers();
    for (const x of all) x.dot = L.circleMarker(x.ll, { radius: 3, stroke: false, fillColor: ctx.css('--calm'), fillOpacity: .6, interactive: false }).addTo(dots);
  }
  function pinFor(x) {
    if (pinOf.has(x.c.id)) return pinOf.get(x.c.id);
    const h = document.createElement('div'), n = document.createElement('div'), t = document.createElement('span'); h.className = 'uspin'; n.className = 'pin'; n.textContent = x.top[0]; t.textContent = x.c.name; h.append(n, t);
    const m = L.marker(x.ll, { icon: L.divIcon({ html: h, className: '', iconSize: [38, 38] }), title: `${x.c.name}, ${x.c.state}`, alt: `${x.c.name}, ${x.c.state}, best score ${x.top[0]}` }).on('click', () => choose(x.c.id));
    m.face = n; pinOf.set(x.c.id, m); return m;
  }
  // Gives each city a place if its pin and name fit. "taken" starts with the corners that hold the buttons, so no city hides under them.
  function arrange() {
    if (drawnFor !== ctx.kind()) setup();
    const size = map.getSize(), taken = [[0, 0, 270, 58], [size.x - 66, 0, size.x, 112]], picked = all.find(x => x.c.id === chosen);
    for (const x of picked ? [picked, ...all.filter(x => x !== picked)] : all) {
      const p = map.latLngToContainerPoint(x.ll), w = Math.max(38, x.c.name.length * 7.6 + 8) / 2, box = [p.x - w, p.y - 19, p.x + w, p.y + 37];
      const fits = p.x > 0 && p.y > 0 && p.x < size.x && p.y < size.y && !taken.some(t => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1]);
      if (!fits) { const m = pinOf.get(x.c.id); if (m && pins.hasLayer(m)) pins.removeLayer(m); continue; }
      taken.push(box); const m = pinFor(x), on = x === picked; m.face.classList.toggle('on', on); m.setZIndexOffset(on ? 9999 : 0); if (!pins.hasLayer(m)) pins.addLayer(m);
    }
  }
  function draw() {
    arrange(); const r = Math.min(4.5, map.getZoom() * .7); for (const x of all) if (x.dot.getRadius() !== r) x.dot.setRadius(r);
    const seen = map.getBounds(), inside = all.filter(x => seen.contains(x.ll)), key = drawnFor + inside.map(x => x.c.id); if (key !== listed) { listed = key; ctx.inView(inside); }
  }
  function choose(id) { chosen = id; arrange(); ctx.pick(id); }
  // A tap picks the nearest city within a fingertip. Otherwise it zooms to the state that was tapped.
  let state = null;
  map.on('click', e => {
    const at = map.latLngToContainerPoint(e.latlng), near = list().map(x => [map.latLngToContainerPoint(x.ll).distanceTo(at), x.c.id]).sort((a, b) => a[0] - b[0])[0], s = state; state = null;
    const reach = s && map.getZoom() < 5 ? 7 : 24; // zoomed out, cities sit too close together to pick one by finger
    if (near && near[0] < reach) choose(near[1]); else { if (chosen) choose(null); if (s && map.getZoom() < 7) map.fitBounds(s, { paddingTopLeft: [16, 62], paddingBottomRight: [16, 16], maxZoom: 8 }); }
  });
  map.on('moveend', draw);
  let tidied = 0; map.on('zoom', () => { const now = performance.now(); if (now - tidied > 90) { tidied = now; arrange(); } }); // keeps names from piling up mid-zoom
  smoothZoom(map);

  const paint = () => { states.setStyle({ color: ctx.css('--stateline'), fillColor: ctx.css('--land') }); setup(); draw(); };
  matchMedia('(prefers-color-scheme:dark)').addEventListener('change', paint);
  fetch('us-states.json').then(r => { if (!r.ok) throw Error(r.status); return r.json(); }).then(t => {
    const { scale: [kx, ky], translate: [tx, ty] } = t.transform;
    const arcs = t.arcs.map(a => { let x = 0, y = 0; return a.map(d => { x += d[0]; y += d[1]; const lon = x * kx + tx; return [y * ky + ty, lon > 0 ? lon - 360 : lon]; }); });
    const ring = r => r.flatMap((i, n) => { const a = i < 0 ? [...arcs[~i]].reverse() : arcs[i]; return n ? a.slice(1) : a; });
    for (const g of t.objects.states.geometries) {
      if (+g.id > 56) continue; // territories, which have no cities in the app
      const l = L.polygon((g.type === 'Polygon' ? [g.arcs] : g.arcs).map(p => p.map(ring)), { weight: 1, fillOpacity: 1, smoothFactor: 1 });
      l.on('click', () => { state = l.getBounds(); }).addTo(states);
    }
    paint();
  }).catch(e => console.error(e)); // the cities still show without the outlines

  let sized = false;
  return { go, draw, choose, clear() { chosen = null; }, shown() { map.invalidateSize({ animate: false }); if (!sized) { sized = true; go('Lower 48'); } draw(); } };
}
