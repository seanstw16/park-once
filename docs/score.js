// How a spot's score is put together. The six parts come from the city file (0 to 100, 100 is best).
// Unknown parts are left out instead of guessed.
const PARTS = [
  ['stress', 'Calm streets', 35],
  ['distance', 'Distance', 20],
  ['hills', 'Hills', 15],
  ['surface', 'Surface', 10],
  ['cost', 'Cost', 10],
  ['food', 'Food nearby', 10],
];
const LEVELS = ['Ignore', 'A little', 'Normal', 'A lot'];
const FACTOR = [0, 0.5, 1, 2.5];

const PATH_BONUS = 3; // points for a ride that is all separated bike path or lane; the "Calm streets" slider scales it
// Same formula as the scoring test: a weighted average plus the path bonus, then limits that keep cheap parking
// from rescuing a stressful ride, a very long ride or a short parking time limit. Sliders change the weights, never the limits.
function formula(spot, levels, table) {
  let sum = 0, weight = 0;
  for (const [k, , usual] of PARTS) {
    const v = spot.parts[k];
    if (typeof v !== 'number') continue;
    const w = (table?.[k] ?? usual) * FACTOR[levels[k]];
    sum += v * w; weight += w;
  }
  if (!weight) return null;
  const { stress = 100, distance = 100 } = spot.parts;
  const base = Math.min(100, sum / weight + PATH_BONUS * FACTOR[levels.stress] * (spot.separated_pct || 0) / 100);
  return base * Math.min(1, .45 + .55 * stress / 60) * Math.min(1, .35 + .65 * distance / 50) * (spot.stay_factor ?? 1);
}
function scoreSpot(spot, levels, weights) {
  if (PARTS.every(([k]) => levels[k] === 2)) return spot.score; // untouched sliders: the tested score itself
  const n = formula(spot, levels, weights?.[spot.kind]);
  return n == null ? null : Math.round(n);
}
if (typeof module !== 'undefined') module.exports = { PARTS, formula, scoreSpot };
