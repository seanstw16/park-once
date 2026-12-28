import pickle,json,math,datetime,sys,numpy as np
from shapely.geometry import LineString,box
from shapely.ops import unary_union
# usage: export.py config.json city.pkl results.pkl out.json
CF=json.load(open(sys.argv[1])); D=pickle.load(open(sys.argv[2],'rb')); R=pickle.load(open(sys.argv[3],'rb')); OUT=sys.argv[4]
lat0,lon0=CF['center']; KX=111320*math.cos(math.radians(lat0));KY=110950.
E=R['E'];XY=R['XY'];ll=lambda x,y:[round(x/KX+lon0,5),round(y/KY+lat0,5)]
def cells(mask):
    ii,jj=np.where(mask); S=R['S']
    g=unary_union([box(R['x0']+j*S-1,R['y0']+i*S-1,R['x0']+(j+1)*S+1,R['y0']+(i+1)*S+1) for i,j in zip(ii,jj)]).buffer(60).buffer(-60).simplify(35)
    return max(g.geoms,key=lambda a:a.area) if g.geom_type=='MultiPolygon' else g
core=cells(R['CORE']); corell=[ll(*p) for p in core.exterior.coords]
def runs(o):
    out=[]
    r=o['route']
    for a,b in zip(r,r[1:]):
        e=E[(a,b)]; s=5 if e[3] in('walk','stairs') else e[2]
        if out and out[-1][0]==s: out[-1][1].append(b)
        else: out.append([s,[a,b]])
    # fold tiny crossings (<15 m) into their neighbour so the map is readable; scores are unaffected
    res=[]
    for s,p in out:
        L=sum(math.dist(XY[i],XY[j]) for i,j in zip(p,p[1:]))
        if res and L<15 and s<4: res[-1][1]+=p[1:]
        elif res and res[-1][0]==s: res[-1][1]+=p[1:]
        else: res.append([s,list(p)])
    f=[]
    for s,p in res:
        c=[tuple(XY[i]) for i in p]; g=list(LineString(c).simplify(5).coords) if len(c)>1 else c
        f.append((s,[ll(*q) for q in g]))
    return f
NOTE=CF.get('notes',{})
spots=[]
for o in R['kept']:
    o['label']=CF.get('names',{}).get(o['id'],o['label'])
    if o['incore']: continue
    s=o['s']; L=o['mi']; l=o['lts']; walk=l.get('walk',0)
    sp=dict(id=o['id'].replace('x','added/') if o['id'][0]=='x' else ('way/' if o['id'][0]=='w' else 'node/' if o['id'][0]=='n' else 'relation/')+o['id'][1:],kind='parking' if o['kind']=='car' else 'camp',name=(f"{o['street']} lot, near {o['near']}" if o['label'].startswith('Lot near') and o['street'] else o['label']),lat=round(o['lat'],5),lon=round(o['lon'],5),score=round(o['total']),
      parts={k:round(v) for k,v in s.items() if v is not None},miles=round(L,1),climb_ft=round(o['up_ft']/10)*10,low_stress_pct=round(100*min(1,(l.get(1,0)+l.get(2,0))/max(L,.05))),walk_pct=round(100*min(1,walk/max(L,.05))),paved_pct=round(100*(1-o['unp'])),separated_pct=round(100*o['sep']),
      fee='paid' if o['cost_label'].startswith(('Paid','About $')) else 'free' if o['cost_label']=='Free' else 'unknown',fee_note=o['cost_label'],spaces=o['spaces'],max_stay_h=o.get('maxstay'),stay_factor=o['stay'],street=o['street'],basis=o['why'],
      tags={k:v for k,v in o['t'].items() if k in('access','fee','parking','capacity','operator','surface','caravans','tents','power_supply','website','opening_hours','maxstay')},
      route=[{'s':1 if a==5 else a,**({'walk':True} if a==5 else {}),'p':p} for a,p in runs(o)],verified=bool(CF.get('overrides',{}).get(o['id'],{}).get('verified')),note=NOTE.get(o['id'],'') or ("This is a park-and-ride. Some transit agencies only allow it for people riding the bus or train, so check the signs." if o.get('ride') else "This lot is named after a store, mall or train station, so it may be for customers only. It ranks lower for that." if o.get('store') and o.get('shopname') else "The map gives this lot no name or owner, so it may belong to a nearby business. It ranks lower for that." if o.get('store') else "The map doesn't say whether this one takes RVs." if o['why']=='RV access not stated' else ''))
    spots.append(sp)
out=dict(city=CF['city'],state=CF.get('state'),version='scoring-v2',placeholder=False,generated=datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ'),source='OpenStreetMap contributors (ODbL), planet of '+CF.get('map_date','2026-12-21')+'; elevation: AWS Terrain Tiles',core=dict(name=CF['core_name'],center=ll(R['cores'][0]['x'],R['cores'][0]['y']),polygon=corell),weights=dict(parking=dict(stress=40,distance=20,cost=13,hills=12,food=10,surface=5),camp=dict(stress=40,distance=20,hills=12,food=10,surface=5),formula='base = sum(weight*part)/sum(weights of the parts present) + 3*(share of the ride on separated paths or lanes), at most 100; score = base * min(1, 0.45+0.55*stress/60) * min(1, 0.35+0.65*distance/50) * stay_factor'),spots=spots)
json.dump(out,open(OUT,'w'),separators=(',',':'))
print(len(spots),'spots; core',round(core.area/1609.34**2,2),'sq mi')
