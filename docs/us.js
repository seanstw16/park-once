// The US map: every city as a dot, and as many scores with names as fit without overlapping.
// The highest scores get their place first, and zooming in makes room for the rest.
// Scores come from cities/best.json, which tools/best.py writes.
function usMap(ctx) { // ctx: cities, best, kind(), css(name), pick(id or null), inView(cities)
  const map = L.map('usmap', { preferCanvas: true, zoomControl: false, minZoom: 2, maxZoom: 9, zoomSnap: .1, zoomDelta: 1, maxBounds: [[5, -195], [76, -45]], maxBoundsViscosity: .8 });
  map.attributionControl.setPrefix(false).addAttribution('State lines: US Census Bureau');
  L.control.zoom({ position: 'topright' }).addTo(map);
  const REGIONS = { 'Lower 48': [[24.5, -124.8], [49.4, -66.9]], Alaska: [[54.5, -169], [71.4, -130]], Hawaii: [[18.8, -160.4], [22.4, -154.7]] };
  const go = name => map.fitBounds(REGIONS[name], { paddingTopLeft: [10, 62], paddingBottomRight: [10, 14], animate: false });
  const states = L.featureGroup().addTo(map), dots = L.layerGroup().addTo(map), pins = L.layerGroup().addTo(map);
  let chosen = null;
  const list = () => Object.values(ctx.cities).map(c => ({ c, ll: [c.center[1], c.center[0]], top: ctx.best[c.id]?.[ctx.kind()] })).filter(x => x.top).sort((a, b) => b.top[0] - a.top[0]);

  // "taken" starts with the corners that hold the buttons, so no city hides under them.
  function draw(relist = true) {
    const size = map.getSize(), taken = [[0, 0, 270, 58], [size.x - 66, 0, size.x, 112]], all = list(), shown = map.getBounds().pad(.1);
    dots.clearLayers(); pins.clearLayers(); const exact = map.getBounds(); if (relist) ctx.inView(all.filter(x => exact.contains(x.ll)));
    all.sort((a, b) => (b.c.id === chosen) - (a.c.id === chosen));
    for (const x of all) {
      if (!shown.contains(x.ll)) continue;
      const on = x.c.id === chosen, p = map.latLngToContainerPoint(x.ll), w = Math.max(38, x.c.name.length * 7.6 + 8) / 2, box = [p.x - w, p.y - 19, p.x + w, p.y + 37];
      const fits = p.x > 0 && p.y > 0 && p.x < size.x && p.y < size.y && !taken.some(t => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1]);
      if (!fits) { L.circleMarker(x.ll, { radius: Math.min(4.5, map.getZoom() * .7), stroke: false, fillColor: ctx.css('--calm'), fillOpacity: .6, interactive: false }).addTo(dots); continue; }
      taken.push(box);
      const h = document.createElement('div'), n = document.createElement('div'), t = document.createElement('span'); h.className = 'uspin'; n.className = 'pin' + (on ? ' on' : ''); n.textContent = x.top[0]; t.textContent = x.c.name; h.append(n, t);
      L.marker(x.ll, { icon: L.divIcon({ html: h, className: '', iconSize: [38, 38] }), title: `${x.c.name}, ${x.c.state}`, alt: `${x.c.name}, ${x.c.state}, best score ${x.top[0]}`, zIndexOffset: on ? 9999 : 0 }).on('click', () => choose(x.c.id)).addTo(pins);
    }
  }
  function choose(id) { chosen = id; draw(false); ctx.pick(id); }
  // A tap picks the nearest city within a fingertip. Otherwise it zooms to the state that was tapped.
  let state = null;
  map.on('click', e => {
    const at = map.latLngToContainerPoint(e.latlng), near = list().map(x => [map.latLngToContainerPoint(x.ll).distanceTo(at), x.c.id]).sort((a, b) => a[0] - b[0])[0], s = state; state = null;
    const reach = s && map.getZoom() < 5 ? 7 : 24; // zoomed out, cities sit too close together to pick one by finger
    if (near && near[0] < reach) choose(near[1]); else { if (chosen) choose(null); if (s && map.getZoom() < 7) map.fitBounds(s, { paddingTopLeft: [16, 62], paddingBottomRight: [16, 16], maxZoom: 8 }); }
  });
  map.on('moveend', () => draw());

  const paint = () => { states.setStyle({ color: ctx.css('--stateline'), fillColor: ctx.css('--land') }); draw(); };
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
