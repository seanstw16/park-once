"""List what visitors answered in the app. Usage: python3 tools/reports.py [since, such as 2027-01-01]
Problem reports come first, most reported spot first. Nothing here has been checked."""
import collections, json, os, re, sys, urllib.request

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'docs')
PROJECT, KEY = re.search(r"const FEEDBACK = \{ project: '([^']+)', key: '([^']+)'", open(f'{ROOT}/feedback.js').read()).groups()
URL = f'https://firestore.googleapis.com/v1/projects/{PROJECT}/databases/(default)/documents:runQuery?key={KEY}'
since = (sys.argv[1] if len(sys.argv) > 1 else '2026-01-01') + 'T00:00:00Z'

def page(after):
    q = {'from': [{'collectionId': 'answers'}], 'limit': 300, 'orderBy': [{'field': {'fieldPath': 'at'}}, {'field': {'fieldPath': '__name__'}}],
         'where': {'fieldFilter': {'field': {'fieldPath': 'at'}, 'op': 'GREATER_THAN_OR_EQUAL', 'value': {'timestampValue': since}}}}
    if after: q['startAt'] = {'before': False, 'values': [after['fields']['at'], {'referenceValue': after['name']}]}
    r = urllib.request.Request(URL, json.dumps({'structuredQuery': q}).encode(), {'Content-Type': 'application/json'})
    return [x['document'] for x in json.load(urllib.request.urlopen(r, timeout=30)) if 'document' in x]

answers, last = [], None
while True:
    docs = page(last); answers += docs
    if len(docs) < 300: break
    last = docs[-1]

by_spot = collections.defaultdict(collections.Counter)
for d in answers: by_spot[d['fields']['spot']['stringValue']][d['fields']['answer']['stringValue']] += 1
names = {}
for city in {s.split('/')[0] for s in by_spot}:
    path = f'{ROOT}/cities/{city}.json'
    if os.path.exists(path): names.update({f"{city}/{s['id']}": f"{s['name']} (score {s['score']}, {s['lat']},{s['lon']})" for s in json.load(open(path))['spots']})
wrong = lambda c: sum(n for k, n in c.items() if k != 'good')
print(f'{len(answers)} answers on {len(by_spot)} spots since {since[:10]}')
for spot, c in sorted(by_spot.items(), key=lambda x: (-wrong(x[1]), -x[1]['good'])):
    print(spot, '|', names.get(spot, 'not in the app now'), '|', ', '.join(f'{k} {n}' for k, n in c.most_common()))
