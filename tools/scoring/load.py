"""Read one city's OpenStreetMap extract into plain tables: streets/paths, parking, camps, places, basemap."""
import gc,osmium,sys,pickle,collections
gc.disable()
from osmium.geom import WKBFactory
src,out=sys.argv[1:3]
NOT_ROAD={'proposed','construction','abandoned','razed','platform','raceway','elevator','corridor','rest_area','services','bus_stop'}
SHOP_SKIP={'vacant','car','car_repair','car_parts','tyres','storage_rental','funeral_directors'}
class H(osmium.SimpleHandler):
    def __init__(s):
        super().__init__(); s.nodes={}; s.ways=[]; s.polys=[]; s.pois=[]; s.lines=[]; s.sig=set(); s.xing={}; s.rel_routes=[]
    def poi(s,t):
        a,sh,l,to=t.get('amenity'),t.get('shop'),t.get('leisure'),t.get('tourism')
        if a in('cafe',) or sh=='coffee': return 'coffee'
        if a in('restaurant','fast_food','bar','pub','ice_cream','food_court','biergarten') or sh in('bakery','deli'): return 'food'
        if sh in('supermarket','greengrocer','convenience','grocery'): return 'grocery'
        if sh and sh not in SHOP_SKIP: return 'shop'
        if to in('museum','gallery','attraction','hotel') or a in('theatre','library','cinema','arts_centre','music_venue','nightclub','marketplace','post_office','bank','pharmacy') : return 'sight'
        if a=='bicycle_repair_station': return None
    def node(s,n):
        if not n.tags: return
        t=dict(n.tags); loc=(n.location.lon,n.location.lat)
        if t.get('highway')=='traffic_signals' or t.get('crossing')=='traffic_signals' or t.get('crossing:signals')=='yes': s.sig.add(n.id)
        if t.get('barrier') in('gate','fence','wall') and t.get('bicycle') in('no','private') : s.xing[n.id]='blocked'
        k=s.poi(t)
        if k: s.pois.append((k,t.get('name'),*loc,'n%d'%n.id))
        if t.get('tourism') in('camp_site','caravan_site') or t.get('amenity')=='parking' or t.get('highway')=='trailhead':
            s.polys.append(('n%d'%n.id,t,[loc]))
    def way(s,w):
        t=dict(w.tags)
        if not t: return
        try: c=[(n.ref,n.lon,n.lat) for n in w.nodes if n.location.valid()]
        except Exception: return
        if len(c)<2: return
        hw=t.get('highway')
        if hw and hw not in NOT_ROAD and t.get('area')!='yes': s.ways.append((w.id,t,c)); return
        xy=[(a,b) for _,a,b in c]; cx=sum(p[0] for p in xy)/len(xy); cy=sum(p[1] for p in xy)/len(xy)
        k=s.poi(t)
        if k: s.pois.append((k,t.get('name'),cx,cy,'w%d'%w.id))
        if t.get('waterway')in('river',) or t.get('railway')=='rail': s.lines.append((t,xy))
        if any(q in t for q in('amenity','tourism','leisure','landuse','natural','water','waterway','building')):
            if t.get('building') and not any(q in t for q in('amenity','tourism','leisure')): return
            s.polys.append(('w%d'%w.id,t,xy))
    def area(s,a):
        if a.from_way(): return
        t=dict(a.tags)
        if t.get('natural')=='water' or t.get('leisure') or t.get('landuse') or t.get('tourism') or t.get('amenity')=='parking':
            for r in a.outer_rings():
                s.polys.append(('r%d'%a.orig_id(),t,[(n.lon,n.lat) for n in r]))
    def relation(s,r):
        t=dict(r.tags)
        if t.get('route')in('bicycle','mtb','foot','hiking'): s.rel_routes.append((t,[m.ref for m in r.members if m.type=='w']))
h=H(); h.apply_file(src,locations=True,idx='flex_mem',filters=[osmium.filter.EmptyTagFilter()])   # skip the millions of plain shape points
pickle.dump(h.__dict__ if 0 else dict(ways=h.ways,polys=h.polys,pois=h.pois,lines=h.lines,sig=h.sig,blocked=set(h.xing),routes=h.rel_routes),open(out,'wb'))
print({k:len(getattr(h,k)) for k in('ways','polys','pois','lines','sig','rel_routes')})
