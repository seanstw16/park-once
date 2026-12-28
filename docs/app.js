{
const $ = id => document.getElementById(id);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const css = name => { const p = el('span'); p.style.color = `var(${name})`; document.body.append(p); const c = getComputedStyle(p).color; p.remove(); return c; };
const KEY = 'park-once';
// cities/index.json lists every city; tools/index.py writes it from the finished city files.
let CITIES = {};
const statusOf = c => c.checked ? 'Scores have had one round of local checks.' : 'No local has checked these scores yet.';
const openOf = s => s.verified ? 'A published source confirms visitors can use this one.' : s.kind === 'camp' ? 'Not verified. Check with the campground before you go.' : 'Not verified. The map suggests anyone can park here, but nobody has confirmed it, so check the signs.';
const normal = () => Object.fromEntries(PARTS.map(p => [p[0], 2]));
const S = { city: 'nashville', kind: 'parking', levels: normal(), free: false, savedOnly: false, sat: false, saved: [], opened: false };
try { const o = JSON.parse(localStorage.getItem(KEY) || '{}'); if (o.city && o.opened === undefined) o.opened = true; Object.assign(S, o, { levels: { ...normal(), ...o.levels } }); } catch {}
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch {} };

let city, map, pins, route, dots, open = null, at = 0;
const reduce = (legs) => { // stretches under 0.15 mi are grouped, so the ride reads as a few steps
  const o = []; for (const [n, m, st] of legs) { const last = o.at(-1); if (m < .15) { if (last?.short) { last.m += m; last.st = Math.max(last.st, st); } else o.push({ n: 'Short connections', m, st, short: true }); } else o.push({ n, m, st }); } return o.filter(x => !(x.short && x.m < .05)); };
const PLAIN = /^(Alley or lot|Sidewalk|Path|Bike path|Unnamed street)$/;
const minutes = s => Math.max(1, Math.round(s.miles / 9.5 * 60));
const headline = s => { const n = s.name.replace(/,.*/, ''), near = n.match(/^(?:Lot|Garage) (on|near) (.+)/), park = n.match(/^(.*(?:Park|Bottoms|Center)) lot$/);
  return s.kind === 'camp' ? 'Stay at ' + n : near ? `Park ${near[1]} ${near[2]}` : park ? 'Park at ' + park[1] : / lot$/.test(n) ? `Park at the ${n}` : 'Park at ' + n; };
function blurb(s) {
  const long = (s.legs || []).filter(l => !PLAIN.test(l[0])).sort((a, b) => b[1] - a[1]).slice(0, 2).map(l => l[0]);
  const cost = { Free: 'Free parking. ', Paid: 'Paid parking. ', 'Paid, high-price area': 'Paid parking in a high-price area. ', 'Probably free': 'Probably free. ', 'Probably paid': 'Probably paid. ' }[feeOf(s)] || (/^about/i.test(feeOf(s)) ? `Parking is ${feeOf(s).toLowerCase()}. ` : '');
  const hard = s.kind === 'camp' && scoreSpot(s, S.levels, city.weights) < 50 ? ' The ride is long or stressful, so it scores low.' : '';
  return cost + (s.max_stay_h ? `There's a ${s.max_stay_h}-hour limit. ` : '') + `It's ${s.miles} miles to downtown` + (long.length ? `, mainly on ${long.join(' and ')}.` : '.') + hard;
}
function drawHome() {
  const r = ranked(), camp = S.kind === 'camp', n = r.length; at = n ? at % n : 0; const s = r[at]?.s;
  $('art').innerHTML = drawArt(S.city, S.kind, CITIES[S.city].scene); $('swap').textContent = camp ? 'I have a car' : 'I have an RV'; $('cityname').textContent = CITIES[S.city].name;
  $('ptitle').textContent = s ? headline(s) : 'Nothing matches'; $('pblurb').textContent = s ? blurb(s) : city.spots.some(x => x.kind === S.kind) ? 'Your filters leave no spots. Open the full list to change them.' : `The map data has no ${camp ? 'campgrounds within 25' : 'public lots within 12'} miles.`;
  $('pfacts').replaceChildren(...(s ? [[minutes(s) + ' min', 'by bike'], [(s.low_stress_pct ?? '–') + '%', 'calm riding'], [(s.climb_ft ?? '–') + ' ft', 'of climb']] : []).map(([a, b]) => { const d = el('div'); d.append(el('b', '', a), el('span', '', b)); return d; }));
  $('psee').hidden = $('pnext').hidden = !s; if (s) $('psee').href = '#' + hashOf(s);
  $('pall').textContent = `Compare all ${city.spots.filter(x => x.kind === S.kind).length} ${camp ? 'campgrounds' : 'spots'}`;
  $('pnote').textContent = [s && openOf(s), statusOf(CITIES[S.city])].filter(Boolean).join(' ');
  return s;
}
const feeOf = s => { const n = s.fee_note; return n && n !== 'Unknown' ? n : { free: 'Free', paid: 'Paid' }[s.fee] || 'Cost unknown'; };
const limitOf = s => s.max_stay_h ? `${s.max_stay_h}-hour limit` : '';
const isFree = s => /^(probably )?free/i.test(feeOf(s));
const feeLong = s => { const f = feeOf(s); return /^probably/i.test(f) ? f + '. That is our guess, not a map fact.' : /^about/i.test(f) ? f + '. Check the sign for the current price.' : /^park entry/i.test(f) ? 'The park may charge at the gate.' : f === 'Fee' ? 'There is a fee. Check the campground for the price.' : f === 'Cost unknown' ? 'Not in the map data.' : f + ', according to the map.'; };
const hashOf = s => 'spot-' + s.id.replace(/[^a-z0-9]+/gi, '-');
const miles = pts => { let t = 0; for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], b = pts[i]; t += Math.hypot((b[0] - a[0]) * Math.cos(a[1] * Math.PI / 180) * 69.17, (b[1] - a[1]) * 69); } return t; };
// Ride pieces from the spot to downtown: share of length and calm or busy.
const pieces = s => { const r = (s.route || []).map(x => ({ L: miles(x.p), look: x.walk ? 'walk' : x.s > 2 ? 'busy' : 'calm' })); const t = r.reduce((a, x) => a + x.L, 0) || 1; return r.map(x => ({ pct: x.L / t * 100, look: x.look })); };
const ranked = () => city.spots.filter(s => s.kind === S.kind && (!S.free || isFree(s)) && (!S.savedOnly || S.saved.includes(s.id)))
  .map(s => ({ s, n: scoreSpot(s, S.levels, city.weights) })).sort((a, b) => (b.n ?? -1) - (a.n ?? -1));

function segs(s, reverse) {
  const box = el('span'); const p = pieces(s); if (reverse) p.reverse();
  for (const x of p) { const i = el('i', x.look); i.style.width = x.pct + '%'; box.append(i); }
  return box;
}
function row(s, n, scale) {
  const b = el('button', 'row'); b.type = 'button';
  const t = el('span', 'top'); t.append(el('b', '', n ?? '–'), el('strong', '', s.name), el('small', '', [`${s.miles} mi`, feeOf(s).replace(/,.*/, ''), limitOf(s)].filter(Boolean).join(', ')));
  b.append(t);
  if (scale) { const st = el('span', 'strip'), w = Math.min(100, s.miles / scale * 100); const sg = segs(s, true); sg.style.width = w + '%'; const em = el('em', s.miles > scale ? 'far' : ''); em.style.left = `min(${w}%, 100% - 11px)`; st.append(sg, em); b.append(st); }
  b.setAttribute('aria-label', `${s.name}, score ${n ?? 'unknown'}, ${s.miles} miles, ${feeOf(s)}`);
  b.onclick = () => { location.hash = hashOf(s); };
  return b;
}
function drawList() {
  const r = ranked(), camp = S.kind === 'camp';
  $('title').textContent = `How each ${camp ? 'campground' : 'lot'} rides into ${CITIES[S.city].name}`;
  $('tab-parking').setAttribute('aria-pressed', !camp); $('tab-camp').setAttribute('aria-pressed', camp);
  // Rides longer than the scale run off the end with an arrow, so one far spot doesn't shrink the rest.
  const max = Math.min(camp ? 20 : 6, Math.max(1, ...r.map(x => x.s.miles))), step = max > 12 ? 5 : max > 5 ? 2 : 1, scale = Math.ceil(max / step) * step;
  $('axis').replaceChildren(); $('axis').hidden = !r.length;
  for (let m = 0; m <= scale; m += step) { if (m && m / scale < .3) continue; const t = el('span', '', m ? m + ' mi' : 'Downtown'); t.style.left = m / scale * 100 + '%'; $('axis').append(t); }
  $('list').replaceChildren(...r.map(x => { const li = el('li'); li.append(row(x.s, x.n, scale)); return li; }));
  if (!r.length) $('list').append(el('li', 'msg', S.savedOnly ? 'No saved spots here yet. Open a spot and save it.' : city.spots.some(x => x.kind === S.kind) ? 'No spots match. Turn off the free filter to see more.' : 'None in the map data for this city.'));
  drawPins(r);
}
let redrawNames = () => {};
function drawPins(r) {
  if (!map) return; pins.clearLayers(); redrawNames(1);
  const show = open && !r.slice(0, 100).some(x => x.s === open) ? [...r.slice(0, 100), { s: open, n: scoreSpot(open, S.levels, city.weights) }] : r.slice(0, 100); // big cities have hundreds of lots; the list still shows them all
  show.forEach((x, i) => {
    const on = x.s === open, z = on ? 40 : 34;
    const h = el('div', 'pin' + (on ? ' on' : ''), x.n ?? '–'); h.style.width = h.style.height = z + 'px';
    L.marker([x.s.lat, x.s.lon], { icon: L.divIcon({ html: h, className: '', iconSize: [z, z] }), zIndexOffset: on ? 9999 : 500 - i, alt: x.s.name, title: x.s.name, keyboard: true })
      .on('click', () => { if (matchMedia('(min-width:900px)').matches || document.body.dataset.view === 'spot') location.hash = hashOf(x.s); else { drawRoute(x.s); $('peek').hidden = false; $('peek').replaceChildren(row(x.s, x.n)); } }).addTo(pins);
  });
}
function drawRoute(s) {
  if (!map) return; route.clearLayers(); dots.clearLayers(); if (!s) return;
  const ll = p => p.map(q => [q[1], q[0]]), rt = s.route || [];
  if (rt.length) L.polyline(rt.map(x => ll(x.p)), { color: css('--bg'), weight: 11, interactive: false, pane: 'ride' }).addTo(route);
  for (const x of rt) L.polyline(ll(x.p), { color: css(x.walk ? '--calm' : x.s > 2 ? '--busy' : '--calm'), weight: x.walk ? 5 : 6, dashArray: x.walk ? '1 9' : null, interactive: false, pane: 'ride' }).addTo(route);
  const near = (city.coffee || []).filter(c => miles([[s.lon, s.lat], c]) < .5).slice(0, 12);
  for (const c of near) L.circleMarker([c[1], c[0]], { pane: 'ride', radius: 6, color: css('--bg'), weight: 2, fillColor: css('--ink'), fillOpacity: 1 }).bindTooltip(el('span', '', c[2]), { className: 'cof' }).addTo(dots);
}
function fit(s) {
  if (!map) return; map.invalidateSize();
  const pts = s ? [[s.lat, s.lon], ...(s.route || []).flatMap(x => x.p.map(q => [q[1], q[0]]))] : [...ranked().slice(0, 12).map(x => [x.s.lat, x.s.lon]), [city.core.center[1], city.core.center[0]]];
  if (pts.length) map.fitBounds(pts, { padding: [34, 34], maxZoom: 15, animate: false });
}
function profile(s) {
  const e = s.profile_ft; if (!e || e.length < 3) return null;
  // Show at least 60 ft of height, so a flat ride looks flat.
  const mid = (Math.min(...e) + Math.max(...e)) / 2, half = Math.max(30, (Math.max(...e) - Math.min(...e)) / 2 + 6), lo = mid - half, hi = mid + half, p = e.map((v, i) => `${(i / (e.length - 1) * 100).toFixed(2)} ${((hi - v) / (hi - lo) * 74).toFixed(1)}`).join('L');
  const NS = 'http://www.w3.org/2000/svg', g = document.createElementNS(NS, 'svg'); g.id = 'prof'; g.setAttribute('viewBox', '0 0 100 74'); g.setAttribute('preserveAspectRatio', 'none'); g.setAttribute('role', 'img'); g.setAttribute('aria-label', `Elevation from ${Math.min(...e)} to ${Math.max(...e)} feet`);
  for (const [d, a] of [[`M0 74L${p}L100 74Z`, { fill: 'var(--hill)' }], [`M${p}`, { fill: 'none', stroke: 'var(--calm)', 'stroke-width': 3, 'vector-effect': 'non-scaling-stroke' }]]) { const q = document.createElementNS(NS, 'path'); q.setAttribute('d', d); for (const k in a) q.setAttribute(k, a[k]); g.append(q); }
  return g;
}
const pair = (a, b) => { const d = el('div', 'pair'); d.append(el('span', '', a), el('span', '', b)); return d; };
function link(text, href, main) { const a = el('a', 'go' + (main ? ' main' : ''), text); a.href = href; a.target = '_blank'; a.rel = 'noopener'; return a; }
function drawSpot(s) {
  const v = $('spotview'), h = el('div', 'head'), back = el('button', 'back'), t = el('div');
  back.type = 'button'; back.setAttribute('aria-label', 'Back to results'); back.innerHTML = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
  back.onclick = () => { location.hash = from; };
  t.append(el('h1', '', s.name), el('div', 'sub', `${s.miles} mi, about ${minutes(s)} minutes by bike`));
  if (me) t.append(el('div', 'sub', `${miles([[me[1], me[0]], [s.lon, s.lat]]).toFixed(1)} mi from you in a straight line`));
  h.append(back, t, el('b', '', scoreSpot(s, S.levels, city.weights) ?? '–')); h.className = 'head band'; v.replaceChildren(h);
  const [reported, rate] = feedback(s, S.city); v.append(reported);
  v.append(el('p', 'sub', openOf(s)));
  if (s.max_stay_h) v.append(el('p', 'note', `Parking limit: ${s.max_stay_h} hours.`));
  if (s.note) v.append(el('p', 'note', s.note));
  const pf = profile(s);
  if (s.climb_ft != null) { v.append(el('h2', '', 'The ride in'), pair('Elevation', `${s.climb_ft} ft of climb, there and back`)); if (pf) v.append(pf); }
  const sb = segs(s); sb.className = 'sbar'; v.append(sb, pair(s.kind === 'camp' ? 'Campground' : 'Lot', 'Downtown'));
  if (s.legs?.length) {
    const o = el('ol', 'legs'); o.style.marginTop = '14px';
    for (const { n, m, st } of reduce(s.legs)) { const li = el('li'); li.append(el('b', '', n), el('span', '', `${m.toFixed(1)} mi`)); if (st > 2) li.append(el('em', '', st === 5 ? 'Walk your bike in places' : 'Busy in places')); o.append(li); }
    o.append(el('li', 'end')); o.lastChild.append(el('b', '', 'Downtown')); v.append(o);
  }
  v.append(el('h2', '', 'Why this score'));
  for (const [k, name] of PARTS) {
    const p = el('div', 'part'), n = s.parts[k]; p.append(el('span', '', name));
    if (typeof n === 'number') { const i = el('i'); i.style.setProperty('--v', n + '%'); p.append(i, el('b', '', n)); } else p.append(el('span', 'na', k === 'cost' ? feeLong(s) : 'Not in the map data')); v.append(p);
  }
  if (s.separated_pct >= 5) v.append(el('p', 'sub', `About ${s.separated_pct}% of the ride is on separated bike paths or lanes, which adds a little to the score.`));
  if (s.kind === 'parking') v.append(el('p', 'sub', `Cost: ${feeLong(s)}${s.spaces ? ` About ${s.spaces} spaces.` : ''}`));
  if (s.coffee_nearby != null) v.append(el('p', 'sub', `${s.coffee_nearby} coffee ${s.coffee_nearby === 1 ? 'place' : 'places'} and ${s.food_nearby} restaurants or bars within half a mile.`));
  const a = el('div', 'acts'), at = `${s.lat},${s.lon}`, c = city.core.center;
  a.append(link(s.kind === 'camp' ? 'Drive to this campground' : 'Drive to this lot', `https://www.google.com/maps/dir/?api=1&destination=${at}&travelmode=driving`, true),
    link('Bike directions in Google Maps', `https://www.google.com/maps/dir/?api=1&origin=${at}&destination=${c[1]},${c[0]}&travelmode=bicycling`));
  const w = s.tags?.website; if (/^https?:\/\//.test(w || '')) a.append(link('Campground website', w.replace(/^http:/, 'https:')));
  const sv = el('button', 'go'); sv.type = 'button'; const lab = () => { sv.textContent = S.saved.includes(s.id) ? 'Saved. Tap to remove' : 'Save this spot'; }; lab();
  sv.onclick = () => { S.saved = S.saved.includes(s.id) ? S.saved.filter(i => i !== s.id) : [...S.saved, s.id]; keep(); lab(); drawList(); }; a.append(sv); v.append(a);
  v.append(el('p', 'sub', 'Google picks its own bike route, so it may differ from the one drawn here.'));
  v.append(rate);
}
let scrollAt = 0, from = 'home';
function show() {
  $('welcome').hidden = location.hash.length > 1;
  if (location.hash.length < 2) return showWelcome();
  if (location.hash === '#us') return showUS();
  $('usview').hidden = true;
  if (!city) { document.body.dataset.view = 'home'; $('homeview').hidden = false; if (CITIES[S.city]) load(S.city); return; }
  const h = location.hash.slice(1), s = city.spots.find(x => hashOf(x) === h), was = open; open = s || null;
  if (!$('listview').hidden && !was) scrollAt = $('panel').scrollTop;
  const view = s ? 'spot' : h === 'map' || h === 'list' ? h : 'home'; if (!s) from = view;
  if (s && s.kind !== S.kind) { S.kind = s.kind; keep(); }
  document.body.dataset.view = view; $('homeview').hidden = view !== 'home'; $('listview').hidden = !!s || view === 'home'; $('spotview').hidden = !s; $('peek').hidden = true;
  $('toggle').textContent = view === 'map' ? 'Show the list' : 'Show on a map';
  drawList(); if (s) { drawSpot(s); $('panel').scrollTop = 0; } else $('panel').scrollTop = view === 'list' ? scrollAt : 0;
  const p = view === 'home' ? drawHome() : s; drawRoute(p); fit(p);
}
// The home page opens first for everyone. A person who has opened a city before gets a link back to it.
const outside = () => ['welcome', 'us'].includes(document.body.dataset.view);
function showWelcome() {
  document.body.dataset.view = 'welcome'; for (const v of ['homeview', 'listview', 'spotview', 'usview', 'peek']) $(v).hidden = true;
  $('wmsg').textContent = ''; $('wback').hidden = !S.opened || !CITIES[S.city];
  if (!$('wback').hidden) $('wback').textContent = `Back to ${CITIES[S.city].name}`;
  const n = Object.keys(CITIES).length; if (n) $('wcount').textContent = `${n} US cities`;
}
$('heroart').innerHTML = drawArt('', 'camp', 'hills'); $('heroart').firstChild.setAttribute('viewBox', '-14 0 418 372'); // a little wider, so the bike isn't cut off
let us = null, best = null;
async function showUS() {
  document.body.dataset.view = 'us'; for (const v of ['homeview', 'listview', 'spotview', 'peek']) $(v).hidden = true;
  $('usview').hidden = false; $('uscard').hidden = true; $('usback').hidden = !city; if (city) $('usback').setAttribute('aria-label', `Back to ${CITIES[S.city].name}`);
  const camp = S.kind === 'camp'; $('usswap').textContent = camp ? 'I have a car' : 'I have an RV';
  $('ushelp').textContent = `Each number is the best ${camp ? 'campground' : 'parking'} score in that city, out of 100. Tap a city, or tap a state to zoom in.`;
  try { best ||= await get('cities/best.json'); } catch (e) { console.error(e); $('ushelp').textContent = 'The scores did not load. Check your connection and reload the page.'; return; }
  if (location.hash !== '#us') return;
  us ||= usMap({ cities: CITIES, best, kind: () => S.kind, css, pick: cityCard, inView: cityRows }); us.clear(); us.shown();
}
// The cities on the visible part of the map, best score first.
function cityRows(all) {
  const what = S.kind === 'camp' ? 'campgrounds' : 'parking', shown = all.slice(0, 100);
  $('uscount').textContent = all.length ? `Best ${what} in view` : 'No cities in view';
  $('uscities').replaceChildren(...shown.map(({ c, top }) => {
    const li = el('li'), b = el('button', 'row usline'), t = el('span'); b.type = 'button';
    t.append(el('strong', '', `${c.name}, ${c.state}`), el('small', '', top[1])); b.append(el('b', '', top[0]), t);
    b.onclick = () => us.choose(c.id); li.append(b); return li;
  }));
  if (all.length > shown.length) $('uscities').append(el('li', 'msg', `${all.length - shown.length} more. Zoom in to see them.`));
  $('uslist').scrollTop = 0;
}
function cityCard(id) {
  const box = $('uscard'); box.hidden = !id; if (!id) return;
  const c = CITIES[id], [n, name, count] = best[id][S.kind], what = S.kind === 'camp' ? 'campground' : 'parking spot', b = el('button', 'go main', `Open ${c.name}`), t = el('div');
  t.append(el('strong', '', `${c.name}, ${c.state}`), el('span', '', `Best of ${count} ${what}${count === 1 ? '' : 's'}: ${name}`)); b.type = 'button';
  if (PARTS.some(([k]) => S.levels[k] !== 2)) t.append(el('span', '', 'This score leaves out your What matters settings.'));
  b.onclick = async () => { b.textContent = 'Opening'; if (!await load(id)) { b.textContent = 'No connection. Try again'; } };
  box.replaceChildren(el('b', '', n), t, b);
}
// Phone location. Used only on this device to draw a dot and give a distance. Moving the map there loads names and pictures for that area, as moving it by hand does.
let me = null, meDot = null;
function locateButton() {
  if (!navigator.geolocation || !isSecureContext || self !== top) return;
  const C = L.Control.extend({ options: { position: 'topright' }, onAdd() {
    const d = L.DomUtil.create('div', 'leaflet-bar'), b = el('button', 'locate', 'Near me'); b.type = 'button'; d.append(b); L.DomEvent.disableClickPropagation(d);
    b.onclick = () => { b.textContent = 'Finding you'; navigator.geolocation.getCurrentPosition(p => {
      me = [p.coords.latitude, p.coords.longitude]; b.textContent = 'Near me'; meDot?.remove();
      meDot = L.circleMarker(me, { radius: 9, color: '#fff', weight: 3, fillColor: '#1a73e8', fillOpacity: 1 }).bindTooltip('You are here').addTo(map); map.setView(me, 14);
      if (open) drawSpot(open);
    }, e => { b.textContent = e.code === 1 ? 'Location is off' : 'No location found'; }, { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 }); };
    return d; } });
  map.addControl(new C());
}
function satelliteButton(change) {
  const C = L.Control.extend({ options: { position: 'topleft' }, onAdd() {
    const d = L.DomUtil.create('div', 'leaflet-bar'), b = el('button', 'locate'), say = () => { b.textContent = S.sat ? 'Street map' : 'Satellite'; }; b.type = 'button'; say(); d.append(b); L.DomEvent.disableClickPropagation(d);
    b.onclick = () => { S.sat = !S.sat; keep(); say(); change(); }; return d; } });
  map.addControl(new C());
}
function sliders() {
  $('sliders').replaceChildren(...PARTS.map(([k, name]) => {
    const l = el('label', 'sl'), i = el('input'), o = el('output', '', LEVELS[S.levels[k]]); i.type = 'range'; i.min = 0; i.max = 3; i.step = 1; i.value = S.levels[k]; i.id = 'w-' + k;
    i.setAttribute('aria-valuetext', LEVELS[S.levels[k]]);
    i.oninput = () => { S.levels[k] = +i.value; o.textContent = LEVELS[i.value]; i.setAttribute('aria-valuetext', LEVELS[i.value]); keep(); at = 0; drawList(); };
    l.append(el('span', '', name), i, o); return l;
  }));
  $('freeonly').checked = S.free; $('savedonly').checked = S.savedOnly;
}
let stopWatch = () => {};
function dropMap() { if (!map) return; stopWatch(); map.remove(); map = null; meDot = null; }
function buildMap(b) {
  dropMap();
  map = L.map('map', { preferCanvas: true, renderer: L.canvas({ padding: .4 }), zoomControl: false, attributionControl: true, zoomSnap: 0, zoomDelta: 1, minZoom: 8, maxZoom: 18 }).setView([city.core.center[1], city.core.center[0]], 12);
  map.attributionControl.setPrefix(false).addAttribution('© OpenStreetMap contributors, Overture Maps');
  const look = { satellite: () => S.sat, color: name => (tones[name] ||= css(name)), keepClear: () => { // names stay out from under the score pins
    const o = [[[city.core.center[1], city.core.center[0]], 76, -18]]; pins?.eachLayer(m => o.push([m.getLatLng(), 34, 0])); return o; } };
  let tones = {}; const detail = addDetail(map, look, b, city.core), photo = aerial();
  route = L.featureGroup().addTo(map); dots = L.featureGroup().addTo(map); pins = L.layerGroup().addTo(map); redrawNames = detail.redraw;
  L.marker([city.core.center[1], city.core.center[0]], { interactive: false, icon: L.divIcon({ className: 'core', html: el('span', '', /^Downtown /.test(city.core.name || 'Downtown ') ? 'Downtown' : city.core.name), iconSize: [80, 20], iconAnchor: [40, 28] }), zIndexOffset: 20000 }).addTo(map);
  L.control.zoom({ position: 'topright' }).addTo(map); locateButton(); satelliteButton(() => { showPhoto(); detail.redraw(); });
  const showPhoto = () => { $('map').classList.toggle('sat', S.sat); if (S.sat) photo.addTo(map); else photo.remove(); };
  showPhoto(); smoothZoom(map);
  const dark = matchMedia('(prefers-color-scheme:dark)'), re = () => { tones = {}; detail.redraw(); drawRoute(open || (document.body.dataset.view === 'home' ? ranked()[at]?.s : null)); }; dark.addEventListener('change', re);
  const themeWatch = new MutationObserver(re); themeWatch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  stopWatch = () => { dark.removeEventListener('change', re); themeWatch.disconnect(); };
}
$('tab-parking').onclick = () => { S.kind = 'parking'; keep(); scrollAt = 0; drawList(); fit(); };
$('tab-camp').onclick = () => { S.kind = 'camp'; keep(); scrollAt = 0; drawList(); fit(); };
$('swap').onclick = () => { S.kind = S.kind === 'camp' ? 'parking' : 'camp'; at = 0; keep(); show(); };
$('pnext').onclick = () => { at++; drawRoute(drawHome()); fit(ranked()[at]?.s); };
$('openprefs').onclick = () => { const p = $('prefs'); p.hidden = !p.hidden; $('openprefs').setAttribute('aria-expanded', !p.hidden); };
$('prefs').onsubmit = e => e.preventDefault();
$('freeonly').onchange = e => { S.free = e.target.checked; keep(); drawList(); };
$('savedonly').onchange = e => { S.savedOnly = e.target.checked; keep(); drawList(); };
$('reset').onclick = () => { S.levels = normal(); S.free = S.savedOnly = false; keep(); sliders(); drawList(); };
$('toggle').onclick = () => { location.hash = document.body.dataset.view === 'map' ? 'list' : 'map'; };
addEventListener('hashchange', show);
if (location.hash.length > 1) { $('welcome').hidden = true; document.body.dataset.view = 'home'; $('homeview').hidden = false; } // direct links skip the home page
sliders();
// Lines are stored in Google's encoded polyline format, which keeps each city small enough to load over a phone signal.
function decode(t) {
  const o = []; let i = 0, y = 0, x = 0;
  const next = () => { let v = 0, k = 0, c; do { c = t.charCodeAt(i++) - 63; v |= (c & 31) << k; k += 5; } while (c >= 32); return v & 1 ? ~(v >> 1) : v >> 1; };
  while (i < t.length) { y += next(); x += next(); o.push([x / 1e5, y / 1e5]); }
  return o;
}
const get = u => fetch(u).then(r => { if (!r.ok) throw Error(r.status); return r.json(); });
let turn = 0;
async function load(id) {
  const mine = ++turn; if (document.body.dataset.view === 'welcome') $('wmsg').textContent = `Opening ${CITIES[id].name}`; $('cityname').textContent = 'Loading'; $('toggle').disabled = true;
  try {
    const c = await get(`cities/${id}.json`); if (mine !== turn) return;
    if (c.encoded) for (const s of c.spots) for (const r of s.route) r.p = decode(r.p);
    if (outside()) history.pushState(null, '', '#home'); // the back button returns to the home page or the US map
    else if (city) history.replaceState(null, '', '#home');
    at = 0; scrollAt = 0;
    dropMap(); city = c; open = null; S.city = id; S.opened = true; keep();
    $('credit').textContent = statusOf(CITIES[id]) + ' Places and streets come from OpenStreetMap and Overture Maps. Check signs before you leave the car.';
    show();
  } catch (e) {
    console.error(e); if (mine !== turn) return;
    const msg = `The ${CITIES[id].name} data did not load. Check your connection and try again.`;
    $('cityname').textContent = CITIES[city ? S.city : id].name; $('pblurb').textContent = msg; $('toggle').disabled = !map;
    $('wmsg').textContent = msg; if (location.hash === '#us') $('ushelp').textContent = msg;
    if (!city) { $('ptitle').textContent = 'No connection'; $('list').replaceChildren(el('li', 'msg', msg)); }
    return false;
  }
  get(`cities/${id}-map.json`)
    .then(b => { if (mine !== turn) return; if (b.encoded) for (const k in b) if (Array.isArray(b[k])) b[k] = b[k].map(x => Array.isArray(x) ? x.map(decode) : decode(x)); buildMap(b); $('toggle').disabled = false; if (!outside()) show(); })
    .catch(e => { console.error(e); if (mine === turn) $('toggle').textContent = 'The map did not load'; });
  return true;
}
function listCities() {
  const plain = t => t.toLowerCase().replace(/[.,']/g, '').replace(/\bsaint\b/g, 'st').replace(/\s+/g, ' ').trim(); // so "Saint Louis" and "st louis, mo" both find St. Louis
  const q = plain($('citysearch').value), hit = Object.entries(CITIES).filter(([, c]) => plain(`${c.name} ${c.state}`).includes(q) || plain(c.stateName || '').startsWith(q) || plain(`${c.name} ${c.stateName || ''}`).includes(q));
  $('cities').replaceChildren(...hit.map(([id, c]) => {
    const b = el('button', 'go', `${c.name}, ${c.state}`); b.type = 'button'; b.setAttribute('aria-current', id === S.city);
    b.onclick = () => { $('citybox').close(); if (!city || id !== S.city) load(id); else if (outside()) location.hash = 'home'; }; return b;
  }));
  if (!hit.length) $('cities').append(el('p', 'sub', 'That city is not in the app yet.'));
}
$('citysearch').oninput = listCities;
const cityBox = () => { $('cityus').hidden = location.hash === '#us'; $('citysearch').value = ''; listCities(); $('citybox').showModal(); };
$('cityname').onclick = $('ussearch').onclick = $('wfind').onclick = cityBox;
$('cityus').onclick = () => $('citybox').close();
$('usswap').onclick = () => { S.kind = S.kind === 'camp' ? 'parking' : 'camp'; at = 0; keep(); showUS(); };
for (const b of $('usregions').children) b.onclick = () => { us?.go(b.textContent); };
$('citybox').onclick = e => { if (e.target === $('citybox')) $('citybox').close(); };
$('cityclose').onclick = () => $('citybox').close();
get('cities/index.json').then(list => {
  CITIES = Object.fromEntries(list.map(c => [c.id, c])); if (!Object.hasOwn(CITIES, S.city)) S.city = 'nashville';
  show();
}).catch(e => { console.error(e); $('ptitle').textContent = 'No connection'; $('pblurb').textContent = $('wmsg').textContent = 'The city list did not load. Check your connection and reload the page.'; });
}
