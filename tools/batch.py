"""Build one or more cities from the list in cities.csv, start to finish.
Usage: python batch.py WORK_DIR jobs [id ...]      (no ids: every city that has an extract and no finished file)
WORK_DIR/extract/<id>.osm.pbf is the OpenStreetMap cutout for each city; `python batch.py WORK_DIR boxes` writes the
cutting list for `osmium extract`. Sourced corrections for a city go in fixes/<id>.json (overrides, additions, notes, names)."""
import csv,json,math,os,subprocess,sys,time
from concurrent.futures import ThreadPoolExecutor
HERE=os.path.dirname(os.path.abspath(__file__)); W=os.path.abspath(sys.argv[1]); OUT=os.path.join(HERE,'..','docs','cities')
C={r['id']:r for r in csv.DictReader(open(HERE+'/cities.csv'))}
KEEP=['nwr/'+k for k in('highway','amenity','shop','tourism','leisure')]+['n/crossing','n/crossing:signals','n/barrier','w/railway=rail','wr/landuse','wr/natural','wr/water','w/waterway','r/route=bicycle,mtb,foot,hiking']
def bounds(c,mi=27):   # campgrounds count up to 25 miles out
    la,lo=float(c['lat']),float(c['lon']); dy=mi/69; dx=dy/math.cos(math.radians(la)); return [round(v,4) for v in(lo-dx,la-dy,lo+dx,la+dy)]
if sys.argv[2]=='boxes':
    os.makedirs(W+'/extract',exist_ok=True)
    json.dump({'directory':W+'/extract','extracts':[{'output':i+'.osm.pbf','bbox':bounds(c)} for i,c in C.items() if not os.path.exists(f'{W}/extract/{i}.osm.pbf')]},open(W+'/boxes.json','w'))
    sys.exit()
def build(i):
    c=C[i]; d=f'{W}/{i}'; os.makedirs(d,exist_ok=True); os.makedirs(W+'/el',exist_ok=True); t0=time.time(); T=[]
    fx=f'{HERE}/fixes/{i}.json'; cfg=dict(center=[float(c['lat']),float(c['lon'])],city=c['name'],state=c['state'],core_name='Downtown '+c['name'])
    if os.path.exists(fx): cfg.update(json.load(open(fx)))   # may also set core_name, center or core_threshold
    json.dump(cfg,open(d+'/config.json','w')); log=open(d+'/log.txt','w')
    def run(*a):
        t=time.time(); r=subprocess.run([sys.executable,*a],stdout=log,stderr=subprocess.STDOUT); T.append(round(time.time()-t))
        if r.returncode: raise RuntimeError(os.path.basename(a[0])+' failed')
    over=None if os.path.exists(d+'/place.parquet') else subprocess.Popen(['flock',W+'/get.lock',sys.executable,HERE+'/get.py',','.join(map(str,bounds(c))),d],stdout=open(d+'/get.txt','w'),stderr=subprocess.STDOUT)   # download while the scoring runs, one city at a time because each needs about 2 GB of memory
    try:
        if not os.path.exists(d+'/osm.pkl'):
            if os.path.exists(W+'/extract/FILTERED'): src=f'{W}/extract/{i}.osm.pbf'   # an empty file with this name says the extracts were cut from a file already filtered by KEEP
            else:
                # drop buildings and other things the scoring never looks at, which makes reading several times faster
                src=d+'/osm.osm.pbf'; subprocess.run(['osmium','tags-filter','--overwrite','-o',src,f'{W}/extract/{i}.osm.pbf',*KEEP],check=True,stdout=log,stderr=log)
            run(HERE+'/scoring/load.py',src,d+'/osm.pkl')
        run(HERE+'/scoring/score.py',d+'/osm.pkl',W+'/el',d+'/config.json',d+'/results.pkl')
        run(HERE+'/scoring/export.py',d+'/config.json',d+'/osm.pkl',d+'/results.pkl',d+'/scores.json')
        if over and over.wait(): raise RuntimeError('get.py failed')
        run(HERE+'/city.py',d,d+'/scores.json',OUT,i)
        for f in('osm.osm.pbf','osm.pkl','results.pkl'): os.path.exists(f'{d}/{f}') and os.remove(f'{d}/{f}')   # large, and quick to make again
    except (RuntimeError,subprocess.CalledProcessError) as e: return f'{i}: FAILED, {e}. See {d}/log.txt and get.txt'
    finally:
        log.close()
        if over and over.poll() is None: over.kill()
    return f"{i}: {time.time()-t0:.0f}s {T}, {os.path.getsize(f'{OUT}/{i}.json')/1e6:.2f} + {os.path.getsize(f'{OUT}/{i}-map.json')/1e6:.2f} MB"
ids=sys.argv[3:] or [i for i in C if os.path.exists(f'{W}/extract/{i}.osm.pbf') and not os.path.exists(f'{OUT}/{i}.json')]
with ThreadPoolExecutor(int(sys.argv[2])) as ex:
    for r in ex.map(build,ids): print(r,flush=True)
