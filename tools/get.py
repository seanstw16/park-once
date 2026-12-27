"""Download one Overture Maps layer for a box.
Usage: python get.py theme=transportation/type=segment -87.05,35.95,-86.45,36.35 data"""
import pyarrow.dataset as ds, pyarrow.fs as f, pyarrow.compute as pc, pyarrow.parquet as pq, sys, time, os
s=f.S3FileSystem(anonymous=True,region='us-west-2')
W,S,E,N=map(float,sys.argv[2].split(','))   # west,south,east,north
flt=(pc.field('bbox','xmin')<E)&(pc.field('bbox','xmax')>W)&(pc.field('bbox','ymin')<N)&(pc.field('bbox','ymax')>S)
b='overturemaps-us-west-2/release/2026-12-16.0/'
os.makedirs(sys.argv[3],exist_ok=True); t=sys.argv[1]; name=t.split('=')[-1]; t0=time.time()
d=ds.dataset(b+t,filesystem=s,format='parquet')
tb=d.to_table(filter=flt)
pq.write_table(tb,f'{sys.argv[3]}/{name}.parquet'); print(name,tb.num_rows,round(time.time()-t0),tb.schema.names)
