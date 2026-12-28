// Ratings and problem reports. People pick from fixed answers and never type text,
// so nothing personal can be sent and nothing needs moderating.
// Each answer is saved under its own throwaway anonymous account. That lets a person change
// their answer, and nobody can link the answers one person gave for different spots.
// While FEEDBACK.key is empty, the app shows no rating block at all.
const FEEDBACK = { project: 'park-once', key: 'AIzaSyCDh8JHOuIVqggQpibNqKIdVCjpyc12L30' };
const REASONS = {
  private: 'Not open to the public', limit: 'Time limit or no overnight', cost: 'Cost is wrong', closed: 'Closed or gone',
  unsafe: "Didn't feel safe", ride: 'Bad bike ride', norv: "Doesn't take RVs",
};
const feedback = (() => {
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const API = FEEDBACK.api || { store: 'https://firestore.googleapis.com', auth: 'https://identitytoolkit.googleapis.com', token: 'https://securetoken.googleapis.com' };
  const root = `projects/${FEEDBACK.project}/databases/(default)/documents`, url = `${API.store}/v1/${root}`, key = '?key=' + encodeURIComponent(FEEDBACK.key);
  const STORE = 'park-once-answers';
  let mine = {}; try { mine = JSON.parse(localStorage.getItem(STORE) || '{}'); } catch {}
  const post = async (u, body, token) => {
    const r = await fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) }, body: JSON.stringify(body), signal: AbortSignal.timeout(12000) });
    if (!r.ok) throw Error(`${r.status} ${await r.text()}`); return r.json();
  };
  const read = async spot => (await post(`${url}:runQuery${key}`, { structuredQuery: { from: [{ collectionId: 'answers' }], where: { fieldFilter: { field: { fieldPath: 'spot' }, op: 'EQUAL', value: { stringValue: spot } } }, limit: 100 } }))
    .filter(x => x.document).map(x => ({ id: x.document.name.split('/').pop(), answer: x.document.fields.answer.stringValue }));
  // answer is 'good', one of REASONS, or null to take the answer back.
  async function send(spot, answer) {
    let a = mine[spot], token;
    if (a) { const t = await post(`${API.token}/v1/token${key}`, { grant_type: 'refresh_token', refresh_token: a.refresh }); token = t.id_token; }
    else { const t = await post(`${API.auth}/v1/accounts:signUp${key}`, { returnSecureToken: true }); token = t.idToken; a = { id: t.localId, refresh: t.refreshToken }; }
    const name = `${root}/answers/${a.id}`;
    await post(`${url}:commit${key}`, { writes: [answer
      ? { update: { name, fields: { spot: { stringValue: spot }, answer: { stringValue: answer } } }, updateTransforms: [{ fieldPath: 'at', setToServerValue: 'REQUEST_TIME' }] }
      : { delete: name }] }, token);
    if (answer) mine[spot] = { ...a, answer }; else delete mine[spot];
    try { localStorage.setItem(STORE, JSON.stringify(mine)); } catch {}
  }
  const people = n => n === 1 ? '1 person' : `${n} people`;

  // Returns [warning for the top of the page, rating block]. Both fill in once the answers arrive.
  return function (s, cityId) {
    const spot = `${cityId}/${s.id}`, top = el('p', 'note'), box = el('section', 'fb'); top.hidden = true;
    if (!FEEDBACK.key) { box.hidden = true; return [top, box]; }
    const sum = el('p', 'sub'), btns = el('div', 'fbtns'), why = el('div', 'fwhy'), msg = el('p', 'sub'); msg.setAttribute('role', 'status'); why.hidden = true;
    let all = null, busy = false;
    const make = (text, answer) => { const b = el('button', '', text); b.type = 'button'; b.dataset.answer = answer; return b; };
    const good = make('Good spot', 'good'), bad = make("Something's wrong", '');
    bad.setAttribute('aria-expanded', 'false');
    const chips = Object.entries(REASONS).filter(([k]) => k !== 'norv' || s.kind === 'camp').map(([k, t]) => make(t, k));
    btns.append(good, bad); why.append(...chips); box.append(el('h2', '', 'Have you been here?'), sum, btns, why, msg);
    const draw = () => {
      const now = mine[spot]?.answer;
      good.setAttribute('aria-pressed', now === 'good'); bad.setAttribute('aria-pressed', !!now && now !== 'good'); for (const c of chips) c.setAttribute('aria-pressed', c.dataset.answer === now);
      if (!all) return;
      const list = all.filter(x => x.id !== mine[spot]?.id).map(x => x.answer); if (now) list.push(now);
      const n = list.filter(x => x === 'good').length, wrong = Object.keys(REASONS).map(k => [REASONS[k], list.filter(x => x === k).length]).filter(x => x[1]).sort((a, b) => b[1] - a[1]);
      sum.textContent = n ? `${people(n)} rated this a good spot.` : list.length ? '' : 'No ratings yet. Yours would be the first.';
      sum.hidden = !sum.textContent; top.hidden = !wrong.length;
      top.textContent = wrong.length ? `Reported by visitors, not checked: ${wrong.map(([t, c]) => `${t.toLowerCase().replace('rvs', 'RVs')} (${c})`).join(', ')}.` : '';
    };
    const choose = async answer => {
      if (busy) return; busy = true; msg.textContent = 'Sending'; const undo = mine[spot]?.answer === answer, before = mine[spot]?.id;
      try {
        await send(spot, undo ? null : answer);
        if (undo && all) all = all.filter(x => x.id !== before);
        why.hidden = true; bad.setAttribute('aria-expanded', 'false'); msg.textContent = undo ? 'Your answer was removed.' : 'Thanks. Tap your answer again to remove it.';
      } catch (e) { console.error(e); msg.textContent = "That didn't send. Check your connection and try again."; }
      busy = false; draw();
    };
    good.onclick = () => choose('good'); for (const c of chips) c.onclick = () => choose(c.dataset.answer);
    bad.onclick = () => { why.hidden = !why.hidden; bad.setAttribute('aria-expanded', !why.hidden); };
    draw(); read(spot).then(r => { all = r; draw(); }).catch(e => { console.error(e); sum.textContent = 'Ratings did not load.'; });
    return [top, box];
  };
})();
