"""Score every public lot and campground for one city. Usage: score.py city.pkl elevation_dir config.json results.pkl
Everything city-specific is in the config; the rules below are the same for any city."""
import gc,sys,os,array,pickle,json,math,re,collections,gzip,urllib.request,urllib.error
import numpy as np
from scipy.spatial import cKDTree
from scipy.sparse import csr_matrix
from scipy.sparse.csgraph import dijkstra
from scipy.ndimage import gaussian_filter,label
gc.disable()   # millions of small tuples and no cycles, so collecting only costs time
D=pickle.load(open(sys.argv[1],'rb')); EL=sys.argv[2]; CFG=json.load(open(sys.argv[3]))
lat0,lon0=CFG['center']; KX=111320*math.cos(math.radians(lat0)); KY=110950.
P=lambda lon,lat:((lon-lon0)*KX,(lat-lat0)*KY); MI=1609.34

# ---------- elevation (about 30 m grid; smoothed so bridges and creek banks don't invent hills)
_t={}
def tile(k):
    if k not in _t:
        f=f"{EL}/{'N' if k[0]>=0 else 'S'}{abs(k[0]):02d}{'E' if k[1]>=0 else 'W'}{abs(k[1]):03d}.hgt"
        if not os.path.exists(f):
            n=os.path.basename(f)
            try: b=gzip.decompress(urllib.request.urlopen(f'https://s3.amazonaws.com/elevation-tiles-prod/skadi/{n[:3]}/{n}.gz',timeout=120).read())
            except urllib.error.HTTPError as e:
                if e.code!=404: raise
                b=bytes(2*3601*3601)   # open sea has no tile
            open(f'{f}.{os.getpid()}','wb').write(b); os.replace(f'{f}.{os.getpid()}',f)
        a=np.fromfile(f,'>i2').astype('f4'); n=int(math.sqrt(a.size)); a=a.reshape(n,n); a[a<-100]=0
        _t[k]=gaussian_filter(a,2.0)
    return _t[k]
def elev(lon,lat):   # arrays in, meters out
    z=np.zeros(len(lon)); ka,ko=np.floor(lat).astype(int),np.floor(lon).astype(int)
    for k in set(zip(ka.tolist(),ko.tolist())):
        m=(ka==k[0])&(ko==k[1]); a=tile(k); n=a.shape[0]-1
        y=(k[0]+1-lat[m])*n; x=(lon[m]-k[1])*n; i,j=np.minimum(y.astype(int),n-1),np.minimum(x.astype(int),n-1); u,v=y-i,x-j
        z[m]=a[i,j]*(1-u)*(1-v)+a[i+1,j]*u*(1-v)+a[i,j+1]*(1-u)*v+a[i+1,j+1]*u*v
    return z

# ---------- bike rules and traffic stress (LTS 1 calm ... 4 hostile)
def mph(t):
    m=re.match(r'(\d+)',t.get('maxspeed','')); 
    if not m: return None
    v=int(m[1]); return v if 'mph' in t['maxspeed'] else v*.621
def num(s):
    m=re.match(r'\d+',s or ''); return int(m[0]) if m else None
BAD=('gravel','dirt','ground','grass','sand','mud','earth','woodchips','unpaved','fine_gravel','pebblestone','rock','compacted')
PATHS=('cycleway','path','footway','pedestrian','track','bridleway','steps')
BIKE_NAME=re.compile(r'greenway|bikeway|bicycle|bike|levee|rail trail',re.I)
def classify(t,w=None):
    """returns (lts, kind, speed factor/walk flag) or None when bikes can't go"""
    h=t['highway']; b=t.get('bicycle'); acc=t.get('access')
    if b in('no','use_sidepath','private') : 
        if h in PATHS and b=='no' and t.get('foot')!='no': return (1,'walk')
        return None
    if acc in('private','no','customers','delivery','military') and b not in('yes','designated','permissive'): return None
    if h in('motorway','motorway_link') : return None
    if h=='steps': return (1,'stairs')
    if h in PATHS:
        if h in('cycleway',) or b in('yes','designated','permissive') : return (1,'path')
        if h in('path','track'): return (1,'path')
        if t.get('footway') not in('sidewalk','crossing','traffic_island','access_aisle') and (BIKE_NAME.search(t.get('name','')) or w in BR): return (1,'path')
        return (1,'walk')               # sidewalks: allowed, but walk the bike
    if h=='service':
        if t.get('service') in('parking_aisle','driveway','drive-through'): return (1,'lot')
        return (1,'lot')
    v=mph(t); ln=num(t.get('lanes'))
    dv={'trunk':50,'primary':40,'secondary':35,'tertiary':30}.get(h.replace('_link',''),25); v=v or dv
    ln=ln or {'trunk':4,'primary':4,'secondary':2}.get(h.replace('_link',''),2)
    if t.get('oneway')=='yes': ln=ln*2 if ln>1 else 2
    cw=' '.join(t.get(k,'') for k in('cycleway','cycleway:both','cycleway:left','cycleway:right'))
    if 'track' in cw or 'separate' in cw: return (1 if v<=35 else 2,'protected')
    buf=any('buffer' in k and x not in('no','0') for k,x in t.items() if k.startswith('cycleway')) or 'separation' in ' '.join(t)
    if h in('residential','living_street','unclassified','road','busway'):
        l=1 if (v<=25 and ln<=2 and h!='unclassified') else 2 if v<=30 and ln<=3 else 3 if v<=35 else 4
        if h=='unclassified' and v<=25 and ln<=2: l=2
        return (l,'street')
    if re.search(r'\blane\b',cw):
        l=2 if (v<=30 and ln<=3) or (buf and v<=35 and ln<=4) else 3 if v<=35 or (v<=40 and buf) else 4
        return (l,'lane')
    if v<=25 and ln<=2: l=2
    elif v<=30 and ln<=3: l=3 if h!='tertiary' else 2 if v<=25 else 3
    elif v<=35 and ln<=3: l=3
    else: l=4
    return (l,'road')
PAVED=('asphalt','concrete','paved','paving_stones','concrete:plates','wood','boardwalk')
def separated(t,w,kind):
    """a real bike path or a lane kept apart from cars. A plain woodland trail or farm track is car-free but isn't one, and a painted lane isn't either"""
    if kind=='protected': return True
    if kind!='path' or t.get('mtb:scale') not in(None,'0'): return False
    return t['highway']=='cycleway' or t.get('bicycle') in('yes','designated') or w in BR or bool(BIKE_NAME.search(t.get('name',''))) or (t['highway']=='path' and t.get('surface') in PAVED)
MULT={1:1.0,2:1.25,3:2.6,4:6.0}
BR={m for t,ms in D['routes'] if t.get('route')=='bicycle' for m in ms}
closed=set(CFG.get('closed_ways',[]))
idx={}; LL=[]
def nid(r,lo,la):
    if r not in idx: idx[r]=len(LL); LL.append((lo,la))
    return idx[r]
NL=collections.Counter()
for w,t,c in D['ways']:
    if t['highway'] in('residential','unclassified') and t.get('name'): NL[t['name']]+=sum(math.hypot(*(np.subtract(P(*a[1:]),P(*b[1:])))) for a,b in zip(c,c[1:]))
# one entry per direction of every street piece, kept in flat arrays because a big metro has over ten million of them
KIND=['walk','stairs','path','lot','street','protected','lane','road']; KI={k:i for i,k in enumerate(KIND)}
NI=array.array('i')   # nodes of every street in order
SEP=set(); WR=[]; major=collections.defaultdict(int); segs=[]
for w,t,c in D['ways']:
    if w in closed: continue
    q=classify(t,w)
    if t['highway'].split('_')[0] in('trunk','primary','secondary','motorway'):
        l=classify({**t,'bicycle':'yes'}); 
        for r,_,_ in c: major[r]=max(major[r],(l or (4,))[0])
    if not q: continue
    lts,kind=q
    if separated(t,w,kind): SEP.add(w)
    # no speed limit on the map and the street runs a mile or more: probably a through street, not a quiet lane
    if kind=='street' and lts==1 and 'maxspeed' not in t and NL.get(t.get('name'),0)>1600: lts=2
    unp=t.get('surface') in BAD or (t['highway'] in('track',) and 'surface' not in t)
    mtb='mtb:scale' in t and t.get('mtb:scale') not in('0',); 
    ow=t.get('oneway')=='yes' or t.get('junction')=='roundabout'
    if ow and (t.get('oneway:bicycle')=='no' or 'opposite' in ' '.join(t.get(k,'') for k in('cycleway','cycleway:left','cycleway:right')) or kind in('path','walk')): ow=False
    if t.get('oneway')=='-1': c=c[::-1]; ow=kind not in('path','walk')
    br=t.get('bridge') not in(None,'no') or t.get('tunnel') not in(None,'no')
    ids=[nid(*x) for x in c]; NI.extend(ids); WR.append((len(ids),w,lts,KI[kind],unp,mtb,ow,br))
    segs.append((w,t,ids,lts,kind))
N=len(LL); LL=np.array(LL); XY=np.c_[(LL[:,0]-lon0)*KX,(LL[:,1]-lat0)*KY]; NI=np.array(NI)
NZ=elev(LL[:,0],LL[:,1]); LL=None; n,wy,lts,kd,unp,mtb,ow,br=(np.array(x) for x in zip(*WR)); end=np.cumsum(n); z=NZ[NI]
for q in np.where(br)[0]: a,b=end[q]-n[q],end[q]; z[a:b]=np.linspace(z[a],z[b-1],n[q])
MJ=np.zeros(N)   # how major a road crosses each node
for r,m in major.items():
    if r in idx: MJ[idx[r]]=m
sig,blocked=np.zeros(N,bool),np.zeros(N,bool)
for m,st in((sig,D['sig']),(blocked,D['blocked'])): m[[idx[r] for r in st if r in idx]]=True
idx=None
last=np.zeros(len(NI),bool); last[end-1]=True; i=np.where(~last)[0]; i=i[NI[i]!=NI[i+1]]; q=np.repeat(np.arange(len(n)),n)[i]   # street pieces, and the street each is on
u,v=NI[i],NI[i+1]; L=np.hypot(XY[u,0]-XY[v,0],XY[u,1]-XY[v,1]); dz=z[i+1]-z[i]; l,k=lts[q],kd[q]
isk=lambda *a:np.isin(k,[KI[x] for x in a]); soft=isk('path','walk')
f=np.array([MULT.get(x,0) for x in range(5)])[l]*np.where(unp[q],1.15,1)*np.where(mtb[q],3,1)*np.where(isk('walk'),2.6,np.where(isk('lot'),1.15,1)); f[isk('stairs')]=8
def way(a,b,g,push):   # one direction of travel, arriving at node b
    up=np.maximum(0,g); cost=L*(np.where(push,2.2,f))+up*12   # pushing: walk the bike the wrong way
    mj=MJ[b]; cost+=np.where((mj>0)&(l<3)&~sig[b],60*(mj-1),0)+np.where(blocked[b],1e5,0)
    return dict(u=a,v=b,cost=cost,L=L,lts=l,kind=np.where(push,KI['walk'],k),unp=unp[q],up=up,way=wy[q],down=np.maximum(0,-g))
fw,bk=way(u,v,dz,np.zeros(len(i),bool)),way(v,u,-dz,ow[q]); keep=np.c_[np.ones(len(i),bool),~(ow[q]&(soft|(l>=3)))].ravel()
A={c:np.c_[fw[c],bk[c]].ravel()[keep] for c in fw}; del fw,bk,z,NZ
key=A['u'].astype('i8')*N+A['v']
o=np.lexsort((A['cost'],key)); first=np.ones(len(o),bool); first[1:]=key[o][1:]!=key[o][:-1]; o=o[first]   # keep the cheapest of any doubled pieces
key=key[o]; A={k:x[o] for k,x in A.items()}; del o,first
EK,EA=key,A
class Edges:   # E[(u,v)] -> (cost, length, stress, kind, unpaved, climb, way, descent)
    def __len__(s): return len(EK)
    def __getitem__(s,q):
        i=np.searchsorted(EK,q[0]*N+q[1]); return (EA['cost'][i].item(),EA['L'][i].item(),EA['lts'][i].item(),KIND[EA['kind'][i]],bool(EA['unp'][i]),EA['up'][i].item(),EA['way'][i].item(),EA['down'][i].item())
E=Edges()
print('network nodes',N,'edges',len(E))
G=csr_matrix((A['cost'],(A['u'],A['v'])),shape=(N,N))
from scipy.sparse.csgraph import connected_components
nc,lab=connected_components(G,directed=True,connection='strong'); big=np.argmax(np.bincount(lab)); good=np.where(lab==big)[0]
T=cKDTree(XY[good]); near=lambda p:(lambda d,i:(float(d),int(good[i])))(*T.query(p))

# ---------- walkable core: how many everyday places are within a 5-minute walk, on a 100 m grid
seen=set(); pois=[]
for k,nm,lo,la,i in D['pois']:
    x,y=P(lo,la); key=(k,nm,round(x/60),round(y/60))
    if nm and key in seen: continue
    seen.add(key); pois.append((k,nm,x,y,lo,la))
S=100; x0,y0=XY.min(0)-500; nx,ny=((XY.max(0)-[x0,y0])/S+6).astype(int)
def dens(ks):
    a=np.zeros((ny,nx)); 
    for k,_,x,y,_,_ in pois:
        i,j=int((y-y0)/S),int((x-x0)/S)
        if k in ks and 0<=i<ny and 0<=j<nx: a[i,j]+=1
    return gaussian_filter(a,2.5)*2*math.pi*2.5**2   # about places within ~400 m
f,cf,sh,si=dens(('food',)),dens(('coffee',)),dens(('shop','grocery')),dens(('sight',))
# diminishing returns: ten restaurants is a street, a hundred is not ten times better
walk=100*(.40*(1-np.exp(-f/12))+.20*(1-np.exp(-cf/2.5))+.25*(1-np.exp(-sh/12))+.15*(1-np.exp(-si/4)))
grid=lambda x,y:(min(max(int((y-y0)/S),0),ny-1),min(max(int((x-x0)/S),0),nx-1))
# parking-lot strip malls also have shops; require a street grid (intersections) too
deg=collections.Counter(); 
for w,t,ids,l,k in segs:
    if k in('street','road','lane','protected') :
        for n,i in enumerate(ids): deg[i]+=1 if n in(0,len(ids)-1) else 2
ia=np.zeros((ny,nx))
for i,dg in deg.items():
    if dg>=3: ia[grid(*XY[i])]+=1
inter=gaussian_filter(ia,2.5)*2*math.pi*2.5**2
walk*=np.clip(inter/CFG.get('min_intersections',22),0,1)**.7
CAP=CFG.get('core_cap_cells',300); PULL=1000
def find_cores(th,least=5):
    lb,n=label(walk>=th,structure=np.ones((3,3))); cs=[]
    for q in range(1,n+1):
        m=lb==q
        if m.sum()<least: continue
        ii,jj=np.where(m); w=walk[m]; cx,cy=x0+(np.average(jj,weights=w)+.5)*S,y0+(np.average(ii,weights=w)+.5)*S
        away=np.hypot(x0+(jj+.5)*S,y0+(ii+.5)*S)   # each block's distance from the city center
        cs.append(dict(id=q,off=float(away.min() if m.sum()>CAP else math.hypot(cx,cy)),pull=float(((f+cf+sh+si)[m]*np.exp(-away/PULL)).sum()),cells=int(m.sum()),area_mi2=float(m.sum()*S*S/MI**2),mass=float((f+cf+sh+si)[m].sum()),x=cx,y=cy,peak=float(w.max())))
    cs.sort(key=lambda c:-c['mass']); return lb,cs
def central(cs,reach=4000):   # the biggest core near the city center. A place two thirds of a mile out counts for about a third as much, block by block, and
    # a big core is in reach if its nearest edge is, because the middle of Manhattan is miles from City Hall and Boston runs up to Cambridge
    cs=[c for c in cs if c['off']<reach]
    return max(cs,key=lambda c:c['pull'],default=None)
# look for downtown within about 1.2 miles of the city center, then farther out. A small town has no block that reaches the
# usual mark, so lower it until the main street shows up; otherwise a mall 2 miles away would pass for a sleepy downtown.
top=CFG.get('core_threshold',62); tries=[(t,CFG.get('core_reach',2000)) for t in range(top,13,-6)]+[(t,4000) for t in range(top,13,-6)]
for TH,reach in tries:
    lb,cores=find_cores(TH,5 if TH==top else 3); main=central(cores,reach)
    if main: break
if main is None: sys.exit('No walkable core within 2.5 miles of the city center')
cores.remove(main); cores.insert(0,main); CORE=lb==main['id']
# in a big, dense city the core can cover most of town; keep the busiest part, small enough to walk across
if main['cells']>CAP:
    gy,gx=np.mgrid[:ny,:nx]; off=np.hypot(x0+(gx+.5)*S,y0+(gy+.5)*S)   # distance from the city center, so Boston means downtown and not Back Bay
    busy=np.where(CORE,gaussian_filter((f+cf+sh+si)*CORE,4)*np.exp(-off/1000),-1); ii,jj=np.where(CORE); pi,pj=np.unravel_index(busy.argmax(),busy.shape)
    keep=np.argsort((ii-pi)**2+(jj-pj)**2)[:CAP]; CORE=np.zeros_like(CORE); CORE[ii[keep],jj[keep]]=True
    part,_=label(CORE,structure=np.ones((3,3))); CORE=part==part[pi,pj]
    ii,jj=np.where(CORE); main.update(cells=int(CORE.sum()),area_mi2=float(CORE.sum()*S*S/MI**2),mass=float((f+cf+sh+si)[CORE].sum()),x=x0+(jj.mean()+.5)*S,y=y0+(ii.mean()+.5)*S,trimmed=True)
SMALL=main['mass']<400   # a small downtown, where paid parking can't be assumed
print('threshold',TH,'small' if SMALL else '','trimmed' if main.get('trimmed') else '')
print('cores'); 
for c in cores[:14]: 
    c['lon'],c['lat']=c['x']/KX+lon0,c['y']/KY+lat0; 
    ng=[p[1] for p in pois if p[1] and math.hypot(p[2]-c['x'],p[3]-c['y'])<250][:3]; print(c['id'],c['cells'],round(c['mass']),round(c['peak']),round(c['lat'],4),round(c['lon'],4),ng)
incore=np.array([CORE[grid(*p)] for p in XY])
# use the street network the core is on, which is not always the biggest on the map (Port Townsend is across the water from Seattle)
b2=np.argmax(np.bincount(lab[incore])) if incore.any() else big
if b2!=big: good=np.where(lab==b2)[0]; T=cKDTree(XY[good])
# arrive anywhere a street enters the core
src=[i for i in good if incore[i]]
H=N
R=csr_matrix((np.concatenate([A['cost'],np.full(len(src),1e-3)]),(np.concatenate([A['v'],np.full(len(src),H)]),np.concatenate([A['u'],src]))),shape=(N+1,N+1))
dist,pred=dijkstra(R,indices=H,return_predecessors=True)
def route(a):
    p=[a]
    while pred[p[-1]]!=H and pred[p[-1]]>=0: p.append(int(pred[p[-1]]))
    return p

# ---------- candidates
def inside(p,x,y):   # p: corner arrays x,y and the same shifted by one
    a,b,c,d=p; m=(b>y)!=(d>y); return bool(np.count_nonzero(x<(c[m]-a[m])*(y-b[m])/(d[m]-b[m])+a[m])%2)
def ring(p): q=np.array(p,float); return q[:,0],q[:,1],np.roll(q[:,0],1),np.roll(q[:,1],1)
def area(p): return abs(sum(p[i-1][0]*p[i][1]-p[i][0]*p[i-1][1] for i in range(len(p))))/2
parks=[]; camps=[]; lots=[]; campus=[]
bb=lambda p,m:[min(q[0] for q in p)-m,min(q[1] for q in p)-m,max(q[0] for q in p)+m,max(q[1] for q in p)+m]
for i,t,xy in D['polys']:
    p=[P(*q) for q in xy]
    if t.get('leisure')in('park','nature_reserve') and len(p)>3: parks.append((t.get('name','a park'),p,[min(q[0] for q in p)-40,min(q[1] for q in p)-40,max(q[0] for q in p)+40,max(q[1] for q in p)+40]))
    if t.get('amenity') in('hospital','university','college','school','clinic','place_of_worship','prison') and len(p)>3: campus.append((t.get('name','a campus'),p,bb(p,0)))
    if t.get('tourism') in('camp_site','caravan_site'): camps.append((i,t,p,xy))
    if t.get('amenity')=='parking': lots.append((i,t,p,xy))
PB,CB=(np.array([q[2] for q in s]).reshape(-1,4) for s in(parks,campus)); PR,CR={},{}
def around(B,RR,S,x,y):   # places whose outline holds this point, in map order
    for i in np.where((B[:,0]<=x)&(x<=B[:,2])&(B[:,1]<=y)&(y<=B[:,3]))[0]:
        if i not in RR: RR[i]=ring(S[i][1])
        if inside(RR[i],x,y): yield S[i]
def inpark(x,y): return min(((area(p),nm) for nm,p,_ in around(PB,PR,parks,x,y)),key=lambda a:a[0],default=(0,None))[1]
def incampus(x,y): return next((nm for nm,_,_ in around(CB,CR,campus,x,y)),None)
xc,yc=np.where(CORE.T); yb,xb=np.where(walk>=TH); KBUSY=cKDTree(np.c_[x0+(xb+.5)*S,y0+(yb+.5)*S]); KCORE=cKDTree(np.c_[x0+(xc+.5)*S,y0+(yc+.5)*S])
sname=collections.defaultdict(list)
for w,t,ids,l,k in segs:
    if t.get('name') and k in('street','road','lane','protected'): 
        for i in ids[::2]: sname[(int(XY[i][0]//200),int(XY[i][1]//200))].append((XY[i][0],XY[i][1],t['name']))
def street(x,y):
    c=[(math.hypot(a-x,b-y),n) for i in(-1,0,1) for j in(-1,0,1) for a,b,n in sname[(int(x//200)+i,int(y//200)+j)]]
    return min(c)[1] if c else None
food=np.array([(p[2],p[3]) for p in pois if p[0] in('food','coffee')]); cof=np.array([(p[2],p[3]) for p in pois if p[0]=='coffee']); gro=np.array([(p[2],p[3]) for p in pois if p[0]=='grocery'])
KF,KC,KG=cKDTree(food),cKDTree(cof),cKDTree(gro)
def ramp(x,pts):
    return float(np.interp(x,[a for a,_ in pts],[b for _,b in pts]))
W=CFG.get('weights',dict(stress=40,distance=20,hills=12,surface=5,cost=13,food=10))
def evaluate(x,y,rv):
    d,a=near((x,y))
    if d>250 or not np.isfinite(dist[a]): return None
    p=route(a); es=[E[(p[i],p[i+1])] for i in range(len(p)-1)]
    L=sum(e[1] for e in es)+d; by=collections.Counter(); kinds=collections.Counter()
    for e in es: by['walk' if e[3] in('walk','stairs') else e[2]]+=e[1]; kinds[e[3]]+=e[1]
    up=sum(e[5]+e[7] for e in es); unp=sum(e[1] for e in es if e[4]); Lm=L/MI
    sep=sum(e[1] for e in es if e[3] in('path','protected') and e[6] in SEP)/max(L,400)
    # stress: share of the ride on bad streets, and the longest bad stretch in a row (weakest link)
    run=worst=0; w4=0
    for e in es:
        if e[2]>=3: run+=e[1]*(2 if e[2]==4 else 1); worst=max(worst,run)
        elif e[1]>40: run=0
    bad=by[3]+2*by[4]; share=bad/max(L,400)
    stress=100*math.exp(-3.0*share)*(.25+.75*math.exp(-worst/700))*(1-.10*min(1,by[2]/max(L,400)))
    stress*=1-.6*min(1,(kinds['walk']+kinds['stairs']*3)/max(L,400))
    dist_s=ramp(Lm,[(0,100),(1,100),(2,92),(3,80),(5,55),(8,25),(12,5),(18,0)] if not rv else [(0,100),(2,100),(4,88),(7,65),(10,42),(15,15),(22,0)])
    ftmi=up*3.281/max(2*Lm,1); hills=ramp(ftmi,[(0,100),(25,95),(50,75),(100,35),(160,0)])
    c4=len(KF.query_ball_point((x,y),500)); cc=KC.query((x,y))[0]; g=KG.query((x,y))[0]
    food_s=min(100,60*(1-math.exp(-c4/4))+40*math.exp(-max(0,cc-150)/700))
    if rv: food_s=min(100,.6*food_s+40*math.exp(-max(0,g-300)/1500))
    return dict(route=p,mi=Lm,sep=sep,lts={k:round(v/MI,2) for k,v in by.items()},kinds={k:round(v/MI,2) for k,v in kinds.items()},up_ft=up*3.281,ftmi=ftmi,worst_mi=worst/MI,unp=unp/max(L,1),coffee_m=float(cc),food_n=c4,
      s=dict(stress=stress,distance=dist_s,hills=hills,surface=100*(1-min(1,unp/max(L,1))),food=food_s),cost=float(dist[a]))
PATH_BONUS=3   # points for a ride that is all separated path or lane. Calm streets already score nearly as well, so this only settles close calls
def total(s,W,stay=1,sep=0):
    # stay: exploring takes about 4 hours, so a shorter time limit scales the whole score down
    k=[i for i in W if i in s and s[i] is not None]; base=min(100,sum(W[i]*s[i] for i in k)/sum(W[i] for i in k)+PATH_BONUS*sep)
    # weakest-link rule: a scary route can't be rescued by cheap parking and coffee
    return base*min(1,.45+.55*s['stress']/60)*min(1,.35+.65*s['distance']/50)*stay
def hours(v):
    m=re.match(r'(?:PT)?(\d+(?:\.\d+)?)\s*(h|hours?|hr|m|min|minutes?|d|days?)\b',str(v or ''),re.I)
    if not m: return None
    u=m[2][0].lower(); return float(m[1])*(1 if u=='h' else 1/60 if u=='m' else 24)
ENTRY=re.compile(r'\b(State|National) (Park|Monument|Seashore|Recreation Area)\b|\bState (Historic|Historical|Natural) (Park|Site|Area)\b'); FREE_ENTRY=('TN','PA','OH','KY','IL','MO','IA','AR')   # these states let visitors into state parks free
PUBLIC=('yes','public','permissive'); out=[]; skipped=collections.Counter()
for i,t,p,xy in lots:
    x,y=np.mean(p,0)
    if t.get('access') in('private','no','permit','residents','employees','customers','delivery','military','university','students'): skipped['marked private or customers only']+=1; continue
    if t.get('operator:type') in('religious','private','business','private_non_profit'): skipped['run by a private owner or church']+=1; continue
    if re.search(r'cell ?phone|kiss.{1,5}ride|employee|staff|accessible|disabled|handicap',t.get('name',''),re.I): skipped['staff, disabled-only or waiting area']+=1; continue
    if t.get('parking') in('street_side','lane','on_kerb','half_on_kerb'): skipped['street-side bays']+=1; continue
    inc=bool(CORE[grid(x,y)]); pk=inpark(x,y); nm=t.get('name') or ''
    ov=CFG.get('overrides',{}).get(i)
    if ov and ov.get('exclude'): skipped['ruled out by a checked source']+=1; continue
    if incampus(x,y): skipped['on a hospital, school or church campus']+=1; continue
    dc=KCORE.query((x,y))[0]; inc=inc or dc<160; why=None
    if t.get('access') in PUBLIC: why='tagged public'
    elif t.get('fee') not in(None,'no'): why='tagged with a fee'
    elif t.get('park_ride') not in(None,'no') : why='park and ride'
    elif pk: why='inside '+pk
    elif re.search(r'\b(public|greenway|trailhead|library|metro|municipal|park.?(n|and|&).?ride)\b',nm,re.I) or re.search(r'\b(city|county|town|village|parking authority)\b.*\b(garage|lot|parking)\b',nm,re.I): why='name suggests public'
    if not why: skipped['no sign it is public']+=1; continue
    a=area(p) if len(p)>3 else 0; cap=num(t.get('capacity')); est=cap or (int(a/32*num(t.get('building:levels') or t.get('levels') or '1') if t.get('parking')!='surface' else a/32) if a else None)
    if est is not None and est<8: skipped['fewer than about 8 spaces']+=1; continue
    fee=(ov or {}).get('fee') or t.get('fee')
    if fee=='no' and t.get('fee:conditional','').startswith('yes'): fee='yes'   # free only outside posted hours
    if fee=='no': cost,cs='Free',100
    elif fee and fee!='no': cost,cs=('Paid, high-price area',0) if inc or dc<800 else ('Paid',30)
    elif SMALL and (inc or dc<600): cost,cs='Unknown',50
    elif inc or walk[grid(x,y)]>=max(TH,62) or dc<600 or t.get('parking') in('underground','multi-storey'): cost,cs='Probably paid',10
    elif pk and main.get('trimmed') and KBUSY.query((x,y))[0]<500: cost,cs='Unknown',50   # parks in a big dense city often charge
    elif pk: cost,cs='Probably free',85
    else: cost,cs='Unknown',50
    # state and national parks often charge at the gate even when the lot itself is mapped as free
    if ENTRY.search(pk or '') or ENTRY.search(nm):
        if 'State' not in (pk or nm) or CFG.get('state') not in FREE_ENTRY: cost,cs='Park entry fee possible',min(cs,50)
    pr=(ov or {}).get('day_price')
    if pr is not None: cost,cs=('Free' if pr==0 else f'About ${pr} a day'),ramp(pr,[(0,100),(5,60),(10,30),(15,10),(20,0)])
    out.append(dict(kind='car',id=i,t=t,x=x,y=y,name=nm,park=pk,why=why,spaces=est,cost_label=cost,cs=cs,incore=inc,maxstay=hours((ov or {}).get('maxstay') or t.get('maxstay'))))
for i,q in CFG.get('additions',{}).items():
    x,y=P(q['lon'],q['lat']); out.append(dict(kind='car',id=i,t={},x=x,y=y,name=q['name'],park=None,why='added by hand',spaces=None,cost_label=q['cost'],cs={'Free':100,'Probably free':85}.get(q['cost'],50),incore=False))
for i,t,p,xy in camps:
    x,y=np.mean(p,0)
    if CFG.get('overrides',{}).get(i,{}).get('exclude'): skipped['ruled out by a checked source']+=1; continue
    if re.search(r'\b[Ss]ite \d|[Gg]roup|[Yy]outh|[Pp]rimitive|[Bb]ackcountry|Yurt|Children|Staff|Check-in|YMCA|YWCA|BSA|Scout|JCC|Private|Air Force|Settlement Camp|Entrance|Day Camp\b|Summer Camp\b|Trailer (Park|Court)|Mobile Home|Bible|Methodist|Baptist|Lutheran|Presbyterian|Christian|Catholic|Church|Salvation Army|^\W*\w{1,2}\W*$',t.get('name','')) or not t.get('name') or ('Rentals' in t['name'] and not re.search(r'\bRV\b|Camp',t['name'])): skipped['camp: single site, group or unnamed']+=1; continue
    if t.get('access') in('private','no') or t.get('group_only')=='yes' or t.get('scout')=='yes' or t.get('backcountry')=='yes': skipped['camp: private or group']+=1; continue
    rv=t.get('tourism')=='caravan_site' or t.get('caravans') not in(None,'no') or t.get('motorhome') not in(None,'no') or t.get('power_supply') not in(None,'no') or bool(re.search(r'\bRV\b|KOA',t.get('name','')))
    if t.get('caravans')=='no' and not re.search(r'\bRV\b',t.get('name','')): skipped['camp: no RVs']+=1; continue
    out.append(dict(kind='rv',id=i,t=t,x=x,y=y,name=t.get('name',''),park=None,why='RV tagged' if rv else 'RV access not stated',spaces=num(t.get('capacity')),cost_label='Fee',cs=None,incore=False,rvok=rv))
res=[]
for o in out:
    # only straight-line distance rules a place out; a bad ride scores low but stays on the list
    far=math.hypot(o['x']-main['x'],o['y']-main['y'])/MI
    if far>(12 if o['kind']=='car' else 25): skipped['too far in a straight line']+=1; continue
    e=evaluate(o['x'],o['y'],o['kind']=='rv')
    if not e: skipped['no bike route']+=1; continue
    e['s']['cost']=o['cs']; o.update(e); o['ride']=o['kind']=='car' and not(CFG.get('overrides',{}).get(o['id'],{}).get('verified')) and (o['t'].get('park_ride') not in(None,'no') or bool(re.search(r'park.{1,5}ride',o['name'],re.I)))
    # many transit agencies tow cars from park-and-rides when the driver didn't take transit, so an unchecked one counts for less
    o['stay']=(min(1,o['maxstay']/4) if o.get('maxstay') else 1)*(.8 if o['ride'] else 1)
    # mappers often mark a store's own lot as open to everyone; with no name, owner or park to back that up, it counts for less
    # the same goes for a lot named after a mall, a big store or a train station
    o['shopname']=bool(re.search(r'(?<!National )\bMall\b|\bShopping\b|\bAmtrak\b|\b(Walmart|Kroger|Costco|Safeway) *(Parking|$)',o['name'])) and 'Trail' not in o['name']
    o['store']=o['kind']=='car' and o['why']=='tagged public' and not(o['ride'] or (o['name'] and not o['shopname']) or o['park'] or o['t'].get('operator') or o['t'].get('website') or o['t'].get('fee') not in(None,'no') or CFG.get('overrides',{}).get(o['id'],{}).get('verified') or o['id'] in CFG.get('trusted',[]))
    o['stay']*=.85 if o['store'] else 1; o['total']=total(e['s'],W,o['stay']); o['lon'],o['lat']=o['x']/KX+lon0,o['y']/KY+lat0
    o['street']=street(o['x'],o['y']); res.append(o)
lm=[(p[2],p[3],p[1]) for p in pois if p[1] and p[0] in('sight','food','coffee')]
KL=cKDTree(np.array([(a,b) for a,b,_ in lm]))
for o in res:
    d,i=KL.query((o['x'],o['y'])); o['near']=lm[i][2] if d<200 else None
    q=lambda n:n if n!='a park' else None
    o['label']=o['name'] or (f"{q(o['park'])} lot" if o['park'] and q(o['park']) else f"Lot near {o['near']}" if o['near'] else f"Lot on {o['street']}" if o['street'] else 'Unnamed lot')
res.sort(key=lambda o:-o['total'])
one={}   # one place drawn as several pieces shares one id: keep its best piece
for o in res: one.setdefault(o['id'],o)
res=list(one.values())
# neighbouring lots are one choice: keep the best within a short walk (same park or 250 m)
kept=[]
for o in res:
    d=next((k for k in kept if k['kind']==o['kind'] and (math.hypot(k['x']-o['x'],k['y']-o['y'])<(250 if o['kind']=='car' else 300) or (k['park'] and k['park']!='a park' and k['park']==o['park'] and math.hypot(k['x']-o['x'],k['y']-o['y'])<1600)) and k['incore']==o['incore']),None)
    if d: d['also']=d.get('also',0)+1; continue
    kept.append(o)
# added after the choice between neighbouring lots, so a small bonus never swaps which one is listed
for o in kept: o['total']=total(o['s'],W,o['stay'],o['sep'])
kept.sort(key=lambda o:-o['total'])
print('skipped',dict(skipped)); print('candidates',len(res),'kept',len(kept))
for K in('car','rv'):
    print('==',K)
    for n,o in enumerate([o for o in kept if o['kind']==K and not o['incore']][:45 if K=='car' else 30],1):
        print(n,round(o['total']),o['label'][:40],'|',o['park'],'|',o['street'],'|',o['why'][:22],o['cost_label'],o['spaces'],'core' if o['incore'] else '',f"{o['mi']:.1f}mi",o['lts'],f"up{o['up_ft']:.0f}",{k:round(v) for k,v in o['s'].items() if v is not None},f"{o['lat']:.4f},{o['lon']:.4f}",o['id'])
used={(a,b):E[(a,b)] for o in kept for a,b in zip(o['route'],o['route'][1:])}   # only the street pieces some ride uses
pickle.dump(dict(kept=kept,cores=cores,XY=XY,CORE=CORE,x0=x0,y0=y0,S=S,E=used,skipped=skipped),open(sys.argv[4],'wb'))
