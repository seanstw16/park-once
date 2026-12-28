"""Turn a scored list of spots into the app's city file.
Usage: python city.py data scores.json ../docs/cities nashville
Scores are never changed here:
this only adds street names, an elevation profile, coffee counts and a map cut to fit the rides. Rerun when the scores change."""
import json, math, os, re, sys, urllib.request
from concurrent.futures import ThreadPoolExecutor
import numpy as np, shapely
import pyarrow.parquet as pq, pyarrow.compute as pc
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
def fetch(k):
    p=f'{D}/t_{k[0]}_{k[1]}.png'
    if os.path.exists(p): return
    b=urllib.request.urlopen(f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{Z}/{k[0]}/{k[1]}.png',timeout=60).read(); open(p,'wb').write(b)
def tile(lon,lat): n=2**Z; return int((lon+180)/360*n),int((1-math.asinh(math.tan(math.radians(lat)))/math.pi)/2*n)
with ThreadPoolExecutor(16) as ex: list(ex.map(fetch,{tile(*q) for s in S for r in s['route'] for q in r['p']}))
KX=math.cos(math.radians(doc['core']['center'][1]))*69.172; KY=69.0   # miles per degree
notes=json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'notes.json')))
for s in S:
    s['note']=notes.get(s['id'],s.get('note') or '')
    if re.search(r"\b(I|my|you|your)\b",s['note'],re.I): sys.exit('Write a public note for '+s['id']+' in notes.json')
bits=list({tuple(sorted((tuple(a),tuple(b)))) for s in S for r in s['route'] for a,b in zip(r['p'],r['p'][1:])})
RT=STRtree(shapely.linestrings(np.array(bits)))
def enc(co):   # Google's encoded polyline format at 5 decimals, [lon,lat] in and lat first inside; about a fifth of the size of plain JSON
    o=[]; a=b=0
    for x,y in co:
        x,y=round(x*1e5),round(y*1e5)
        for v in(y-b,x-a):
            v=~(v<<1) if v<0 else v<<1
            while v>=32: o.append(chr((32|v&31)+63)); v>>=5
            o.append(chr(v+63))
        a,b=x,y
    return ''.join(o)
tb=pq.read_table(D+'/segment.parquet',columns=['geometry','subtype','class','names','road_flags']); tb=tb.filter(pc.equal(tb['subtype'],'road'))
Garr=shapely.from_wkb(tb['geometry'].to_numpy(zero_copy_only=False)); cl=np.array(tb['class'].to_pylist(),dtype=object)
gone=np.full(len(Garr),np.inf); _i,_d=RT.query_nearest(Garr,max_distance=.031,return_distance=True,all_matches=False); gone[_i[0]]=_d
def within(d): return gone<=d   # which streets run within d degrees of any ride
hit=within(.0004)&~np.isin(cl,('motorway','trunk')); near=np.where(hit)[0].tolist()
seg=dict(zip(near,tb.take(near).select(['class','names','road_flags']).to_pylist())); G=Garr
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
    e=np.array(el).reshape(-1,2); ok=~np.isnan(e[:,1])
    if ok.sum()>3:
        xs=np.linspace(e[0,0],e[-1,0],min(40,max(8,len(e)))); y=np.interp(e[:,0],e[ok,0],e[ok,1]); y=np.convolve(np.pad(y,2,'edge'),np.ones(5)/5,'valid')
        s['profile_ft']=[round(float(v)) for v in np.interp(xs,e[:,0],y)]
    h=np.hypot(*(fx-[s['lon']*KX,s['lat']*KY]).T)<.5; s['coffee_nearby']=int((h&(fk=='c')).sum()); s['food_nearby']=int((h&(fk=='e')).sum())
    used|={i for i in np.where(h&(fk=='c'))[0]}
    s['route']=[{**r,'p':enc(LineString(r['p']).simplify(.00003).coords)} for r in s['route'] if len(r['p'])>1]
    s['tags']={k:v for k,v in s['tags'].items() if k in('website','surface','capacity')}
doc['encoded']=1; doc['coffee']=[[round(F[i][0],5),round(F[i][1],5),F[i][3]] for i in sorted(used)]
# which shared background suits the city: open water near downtown, big hills around it, or neither
cx,cy=doc['core']['center']; ring=[(cx+r*math.cos(a)/KX,cy+r*math.sin(a)/KY) for r in(4,7,10,13) for a in np.linspace(0,2*math.pi,12,endpoint=False)]
hs=[elev(*q) for q in ring]; disc=Point(cx,cy).buffer(2/69)
wet=shapely.union_all([shapely.make_valid(g).intersection(disc) for g in shapely.from_wkb(pq.read_table(D+'/water.parquet',columns=['geometry'])['geometry'].to_numpy(zero_copy_only=False)) if 'Polygon' in g.geom_type and g.intersects(disc)]).area/disc.area
doc['scene']='hills' if max(hs)-min(hs)>900 else 'water' if wet>.12 else 'city'
json.dump(doc,open(OUT+f'/{CITY}.json','w'),separators=(',',':'),ensure_ascii=False)
lay={k:[] for k in('hwy','major','mid','minor','trail','water','park')}; R=enc
w,s_,e_,n=shapely.total_bounds(RT.geometries); bb=box(w-.036,s_-.036,e_+.036,n+.036); shapely.prepare(bb)
inbb=shapely.intersects(bb,Garr); inz=within(.006); inw=within(.03); ln=shapely.length(Garr)
def put(k,mask,t): lay[k]+=[enc(g.coords) for g in shapely.simplify(Garr[mask],t)]
put('hwy',np.isin(cl,('motorway','trunk'))&inbb,.0001); put('major',np.isin(cl,('primary','secondary'))&inw,.0001); put('mid',(cl=='tertiary')&inz,.0001)
put('minor',np.isin(cl,('residential','unclassified','living_street','pedestrian'))&inz,.00008); put('trail',((cl=='cycleway')|(cl=='path')&(ln>.002))&inw,.00005)
def poly(g,t,m):
    for p in (g.geoms if hasattr(g,'geoms') else [g]):
        if p.geom_type=='Polygon' and p.area>m:
            q=p.simplify(t); yield [R(q.exterior.coords)]+[R(i.coords) for i in q.interiors if shapely.Polygon(i).area>m]
for name,t,m in(('water',.00012,1.2e-6),('land_use',.00015,3e-6)):
    for r in pq.read_table(D+f'/{name}.parquet',columns=['geometry','subtype','class']).to_pylist():
        if name=='land_use' and not(r['subtype'] in('park','protected') or r['class'] in('golf_course','nature_reserve')): continue
        g=wkb.loads(r['geometry'])
        if 'Polygon' in g.geom_type: lay['water' if name=='water' else 'park']+=list(poly(shapely.make_valid(g).intersection(bb),t,m))
lay['encoded']=1
json.dump(lay,open(OUT+f'/{CITY}-map.json','w'),separators=(',',':'))
print(len(S),'spots written')
