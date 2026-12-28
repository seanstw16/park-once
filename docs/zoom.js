// Smooth zooming on the US map for a trackpad or mouse wheel. Leaflet's own version waits, then jumps in steps.
// This one follows the fingers on every frame and keeps the point under the pointer in place.
function smoothZoom(map) {
  const box = map.getContainer(), FRAME = 1000 / 60;
  let goal = 0, last = 0, point = null, spot = null, frame = 0, then = 0, idle = 0;
  map.scrollWheelZoom.disable();
  const clamp = z => Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), z));
  function stop(settle) { if (!frame) return; cancelAnimationFrame(frame); frame = 0; if (settle) map._moveEnd(true); }
  function step(now) {
    if (map.getZoom() !== last) return stop(false); // a button or a tap moved the map, so let that win
    const gap = Math.min(64, then ? now - then : FRAME); then = now;
    let z = last + (goal - last) * (1 - Math.exp(-gap / 45)); if (Math.abs(goal - z) < .002) z = goal;
    if (z !== last) {
      const c = map.unproject(map.project(spot, z).subtract(point.subtract(map.getSize().divideBy(2))), z);
      map._move(map.options.maxBounds ? map._limitCenter(c, z, L.latLngBounds(map.options.maxBounds)) : c, z); last = map.getZoom(); idle = 0;
    } else if ((idle += gap) > 140) return stop(true);
    frame = requestAnimationFrame(step);
  }
  function toward(z, e) {
    if (map._animatingZoom) return;
    const p = map.mouseEventToContainerPoint(e);
    if (!frame) { map._stop(); last = map.getZoom(); then = idle = 0; map._moveStart(true, false); frame = requestAnimationFrame(step); point = null; }
    if (!point || p.distanceTo(point) > 1) { point = p; spot = map.containerPointToLatLng(p); }
    goal = clamp(z); idle = 0;
  }
  const from = () => frame ? goal : map.getZoom();
  box.addEventListener('wheel', e => {
    e.preventDefault(); const d = e.deltaY * (e.deltaMode === 1 ? 20 : e.deltaMode === 2 ? 300 : 1);
    toward(from() - Math.max(-240, Math.min(240, d)) * (e.ctrlKey ? .012 : .003), e); // browsers report a trackpad pinch as ctrl plus a small scroll
  }, { passive: false });
  // Safari reports a trackpad pinch with its own events. On a phone, Leaflet already handles the pinch.
  let start = 0;
  if (!L.Browser.touch || matchMedia('(hover:hover)').matches) {
    box.addEventListener('gesturestart', e => { e.preventDefault(); start = from(); });
    box.addEventListener('gesturechange', e => { e.preventDefault(); toward(start + Math.log2(e.scale), e); });
    box.addEventListener('gestureend', e => e.preventDefault());
  }
  box.addEventListener('pointerdown', () => stop(true)); map.on('unload', () => stop(false));
}
