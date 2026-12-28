"""Download the Overture Maps layers city.py needs, for one box.
Usage: python get.py -87.05,35.95,-86.45,36.35 data"""
import pyarrow.dataset as ds, pyarrow.fs as f, pyarrow.compute as pc, pyarrow.parquet as pq, sys, time, os
from concurrent.futures import ThreadPoolExecutor
W,S,E,N=map(float,sys.argv[1].split(','))   # west,south,east,north
OUT=sys.argv[2]; os.makedirs(OUT,exist_ok=True)
REL='overturemaps-us-west-2/release/2026-12-16.0/'
LAYERS={'theme=transportation/type=segment':['geometry','subtype','class','names','road_flags'],'theme=base/type=land_use':['geometry','subtype','class'],
  'theme=base/type=water':['geometry','subtype','class'],'theme=places/type=place':['geometry','basic_category','confidence','operating_status','names']}
flt=(pc.field('bbox','xmin')<E)&(pc.field('bbox','xmax')>W)&(pc.field('bbox','ymin')<N)&(pc.field('bbox','ymax')>S)
def get(t):
    t0=time.time(); d=ds.dataset(REL+t,filesystem=f.S3FileSystem(anonymous=True,region='us-west-2'),format='parquet')
    tb=d.to_table(filter=flt,columns=LAYERS[t]); name=t.split('=')[-1]
    pq.write_table(tb,f'{OUT}/{name}.parquet'); return f'{name} {tb.num_rows} rows {time.time()-t0:.0f}s'
with ThreadPoolExecutor(4) as ex: print('; '.join(ex.map(get,LAYERS)))
