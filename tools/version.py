"""Tag every style and script link in docs/index.html with a fingerprint of its file. Run it last, before each commit that touches docs/.
Browsers keep old copies for a while; a changed tag makes them fetch the new file, so a page never mixes old and new parts."""
import hashlib, os, re
D = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'docs')
page = open(f'{D}/index.html').read()
tag = lambda m: f'{m[1]}{m[2]}?v={hashlib.sha256(open(f"{D}/{m[2]}", "rb").read()).hexdigest()[:8]}"'
new = re.sub(r'((?:href|src)=")([\w-]+\.(?:css|js))(?:\?v=\w+)?"', tag, page)
if new != page: open(f'{D}/index.html', 'w').write(new)
print('updated' if new != page else 'already current')
