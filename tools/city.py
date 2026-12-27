"""Turn a scored list of spots into the app's city file.
Usage: python city.py data scores.json ../docs/cities nashville
Scores are never changed here:
this only adds street names, an elevation profile, coffee counts and a map cut to fit the rides. Rerun when the scores change."""
import json, math, os, re, sys, urllib.request
import numpy as np, shapely
import pyarrow.parquet as pq
from PIL import Image
from shapely import wkb, STRtree
from shapely.geometry import Point, LineString, box
D,SRC,OUT,CITY=sys.argv[1:5]
Z=13; cache={}
def elev(lon,lat):
    n=2**Z; x=(lon+180)/360*n; y=(1-math.asinh(math.tan(math.radians(lat)))/math.pi)/2*n
    k=(int(x),int(y))
    if k not in cache:
        p=f'{D}/t_{k[0]}_{k[1]}.png'
        if not os.path.exists(p): open(p,'wb').write(urllib.request.urlopen(f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{Z}/{k[0]}/{k[1]}.png').read())
        a=np.asarray(Image.open(p).convert('RGB')).astype(float); cache[k]=a[...,0]*256+a[...,1]+a[...,2]/256-32768
    return cache[k][int((y-k[1])*256),int((x-k[0])*256)]*3.28084

doc=json.load(open(SRC)); S=doc['spots']
KX=math.cos(math.radians(doc['core']['center'][1]))*69.172; KY=69.0   # miles per degree
notes=json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'notes.json')))
for s in S:
    s['note']=notes.get(s['id'],s.get('note') or '')
    if re.search(r"\b(I|my|you|your)\b",s['note'],re.I): sys.exit('Write a public note for '+s['id']+' in notes.json')
allr=shapely.unary_union([LineString(r['p']) for s in S for r in s['route'] if len(r['p'])>1])
zone=allr.buffer(.006); tight=allr.buffer(.0004); shapely.prepare(zone); shapely.prepare(tight)
seg=[r for r in pq.read_table(D+'/segment.parquet').to_pylist() if r['subtype']=='road']
G=[wkb.loads(r['geometry']) for r in seg]
near=[i for i,g in enumerate(G) if seg[i]['class'] not in('motorway','trunk') and tight.intersects(g)]
sc=lambda g:shapely.transform(g,lambda a:a*[KX,KY]); T=[sc(G[i]) for i in near]; tr=STRtree(T)
GEN={'cycleway':'Bike path','footway':'Sidewalk','path':'Path','service':'Alley or lot','pedestrian':'Walkway','track':'Track'}
def what(a,b):
    m=Point((a[0]+b[0])/2*KX,(a[1]+b[1])/2*KY); th=math.atan2((b[1]-a[1])*KY,(b[0]-a[0])*KX); best=None
    for j in tr.query(m.buffer(.012)):
        d=T[j].distance(m); p=T[j].project(m); q0,q1=T[j].interpolate(max(0,p-.004)),T[j].interpolate(p+.004)
        t=abs(math.sin(math.atan2(q1.y-q0.y,q1.x-q0.x)-th)); v=d+.012*t
        if best is None or v<best[0]: best=(v,near[j])
    if not best: return 'Unnamed street',False
    r=seg[best[1]]; br=any('is_bridge' in (f['values'] or []) for f in r['road_flags'] or [])
    return (r['names'] or {}).get('primary') or GEN.get(r['class'],'Unnamed street'),br
F=[]
for r in pq.read_table(D+'/place.parquet',columns=['geometry','basic_category','confidence','operating_status','names']).to_pylist():
    k={'coffee_shop':'c','cafe':'c','bakery':'c','restaurant':'e','bar':'e'}.get(r['basic_category'])
    if k and r['confidence']>=.8 and r['operating_status'] in(None,'open') and r['names']: g=wkb.loads(r['geometry']); F.append((g.x,g.y,k,r['names']['primary'],r['confidence']))
fx=np.array([(f[0]*KX,f[1]*KY) for f in F]); fk=np.array([f[2] for f in F]); used=set()
for s in S:
    legs=[]; el=[]; d0=0
    for r in s['route']:
        for a,b in zip(r['p'],r['p'][1:]):
            L=math.hypot((b[0]-a[0])*KX,(b[1]-a[1])*KY)
            if not L: continue
            n,br=what(a,b); st=5 if r.get('walk') else r['s']
            if legs and legs[-1][0]==n: legs[-1][1]+=L; legs[-1][2]=max(legs[-1][2],st if L>.02 or st==5 else 1)
            else: legs.append([n,L,st])
            k=max(1,round(L/.03))
            for i in range(k): t=(i+.5)/k; el.append((d0+t*L,np.nan if br else elev(a[0]+t*(b[0]-a[0]),a[1]+t*(b[1]-a[1]))))
            d0+=L
    o=[]
    for q in legs:
        if o and o[-1][0]==q[0]: o[-1][1]+=q[1]; o[-1][2]=max(o[-1][2],q[2])
        elif o and q[1]<.03: o[-1][1]+=q[1]
        elif o and o[-1][1]<.03: q[1]+=o[-1][1]; o[-1]=q
        else: o.append(q)
    s['legs']=[[n,round(L,2),c] for n,L,c in o]
    e=np.array(el); ok=~np.isnan(e[:,1])
    if ok.sum()>3:
        xs=np.linspace(e[0,0],e[-1,0],min(40,max(8,len(e)))); y=np.interp(e[:,0],e[ok,0],e[ok,1]); y=np.convolve(np.pad(y,2,'edge'),np.ones(5)/5,'valid')
        s['profile_ft']=[round(float(v)) for v in np.interp(xs,e[:,0],y)]
    h=np.hypot(*(fx-[s['lon']*KX,s['lat']*KY]).T)<.5; s['coffee_nearby']=int((h&(fk=='c')).sum()); s['food_nearby']=int((h&(fk=='e')).sum())
    used|={i for i in np.where(h&(fk=='c'))[0]}
    s['route']=[{**r,'p':[[round(x,5),round(y,5)] for x,y in LineString(r['p']).simplify(.00003).coords]} for r in s['route'] if len(r['p'])>1]
    s['tags']={k:v for k,v in s['tags'].items() if k in('website','surface','capacity')}
doc['coffee']=[[round(F[i][0],5),round(F[i][1],5),F[i][3]] for i in sorted(used)]
json.dump(doc,open(OUT+f'/{CITY}.json','w'),separators=(',',':'),ensure_ascii=False)
lay={k:[] for k in('hwy','major','mid','minor','trail','water','park')}; R=lambda co:[[round(x,5),round(y,5)] for x,y in co]
for r,g in zip(seg,G):
    c=r['class']; ln=lambda t:R(g.simplify(t).coords)
    if c in('motorway','trunk'): lay['hwy'].append(ln(.0001))
    elif c in('primary','secondary'): lay['major'].append(ln(.0001))
    elif c=='tertiary' and zone.intersects(g): lay['mid'].append(ln(.0001))
    elif c in('residential','unclassified','living_street','pedestrian') and zone.intersects(g): lay['minor'].append(ln(.00008))
    elif c=='cycleway' or c=='path' and g.length>.002: lay['trail'].append(ln(.00005))
def poly(g,t,m):
    for p in (g.geoms if hasattr(g,'geoms') else [g]):
        if p.geom_type=='Polygon' and p.area>m:
            q=p.simplify(t); yield [R(q.exterior.coords)]+[R(i.coords) for i in q.interiors if shapely.Polygon(i).area>m]
w,s_,e_,n=zone.bounds; bb=box(w-.03,s_-.03,e_+.03,n+.03)
for name,t,m in(('water',.00012,1.2e-6),('land_use',.00015,3e-6)):
    for r in pq.read_table(D+f'/{name}.parquet').to_pylist():
        if name=='land_use' and not(r['subtype'] in('park','protected') or r['class'] in('golf_course','nature_reserve')): continue
        g=wkb.loads(r['geometry'])
        if 'Polygon' in g.geom_type: lay['water' if name=='water' else 'park']+=list(poly(shapely.make_valid(g).intersection(bb),t,m))
json.dump(lay,open(OUT+f'/{CITY}-map.json','w'),separators=(',',':'))
print(len(S),'spots written')
