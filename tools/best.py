"""Write docs/cities/best.json, the best score per city that the US map shows. Run it last, after city files change."""
import json, os
D = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'docs', 'cities')
out = {}
for c in json.load(open(f'{D}/index.json')):
    spots = json.load(open(f"{D}/{c['id']}.json"))['spots']; out[c['id']] = {}
    for kind in ('parking', 'camp'):
        s = [x for x in spots if x['kind'] == kind and x['score'] is not None]
        if s: top = max(s, key=lambda x: x['score']); out[c['id']][kind] = [top['score'], top['name'], len(s)]
json.dump(out, open(f'{D}/best.json', 'w'), separators=(',', ':'), ensure_ascii=False); print(len(out), 'cities')
