"""Write docs/cities/index.json, the list the app's city search uses, from cities.csv and the finished city files."""
import csv,json,os
H=os.path.dirname(os.path.abspath(__file__)); D=H+'/../docs/cities'
STATES=dict(p.split('=') for p in 'AL=Alabama|AK=Alaska|AZ=Arizona|AR=Arkansas|CA=California|CO=Colorado|CT=Connecticut|DE=Delaware|DC=District of Columbia|FL=Florida|GA=Georgia|HI=Hawaii|ID=Idaho|IL=Illinois|IN=Indiana|IA=Iowa|KS=Kansas|KY=Kentucky|LA=Louisiana|ME=Maine|MD=Maryland|MA=Massachusetts|MI=Michigan|MN=Minnesota|MS=Mississippi|MO=Missouri|MT=Montana|NE=Nebraska|NV=Nevada|NH=New Hampshire|NJ=New Jersey|NM=New Mexico|NY=New York|NC=North Carolina|ND=North Dakota|OH=Ohio|OK=Oklahoma|OR=Oregon|PA=Pennsylvania|RI=Rhode Island|SC=South Carolina|SD=South Dakota|TN=Tennessee|TX=Texas|UT=Utah|VT=Vermont|VA=Virginia|WA=Washington|WV=West Virginia|WI=Wisconsin|WY=Wyoming'.split('|'))
CHECKED={'nashville'}   # cities where someone local has graded the results
out=[]
for c in csv.DictReader(open(H+'/cities.csv')):
    f=f"{D}/{c['id']}.json"
    if not(os.path.exists(f) and os.path.exists(f"{D}/{c['id']}-map.json")): continue
    d=json.load(open(f)); x,y=d['core']['center']
    out.append(dict(id=c['id'],name=c['name'],state=c['state'],stateName=STATES[c['state']],center=[round(x,3),round(y,3)],scene=d.get('scene','city'),checked=c['id'] in CHECKED))
out.sort(key=lambda c:(c['name'],c['state'])); json.dump(out,open(D+'/index.json','w'),separators=(',',':')); print(len(out),'cities listed')
