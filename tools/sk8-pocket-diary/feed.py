"""A conservative, offline formatter for an editorially approved occurrence dataset.
The existing Website Update Factory must supply approved occurrence records, not run discovery here.
"""
from pathlib import Path
from datetime import datetime,date,timedelta,timezone
from zoneinfo import ZoneInfo
import json, re, os, tempfile
Z=ZoneInfo('Europe/London')
HEAD='BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//SK8 Scoop//Local events//EN\r\nCALSCALE:GREGORIAN\r\nX-WR-CALNAME:SK8 Scoop local events\r\nX-WR-TIMEZONE:Europe/London\r\n'
FOOT='END:VCALENDAR\r\n'
SCOPES={'all':lambda r:True,'core':lambda r:r['area'] in ('Cheadle','Cheadle Hulme','Gatley','Heald Green'),'arts':lambda r:r['category']=='Arts','outdoors':lambda r:r['category']=='Outdoors'}
def esc(s):return str(s).replace('\\','\\\\').replace('\n','\\n').replace(';','\\;').replace(',','\\,').replace('\r','')
def fold(s):
 out=[];part=''
 for ch in s:
  if len((part+ch).encode('utf-8'))>75:out.append(part);part=' '+ch
  else:part+=ch
 return '\r\n'.join(out+[part])
def utc(day,time):
 raw=datetime.fromisoformat(day+'T'+time)
 candidates=[]
 for f in (0,1):
  local=raw.replace(tzinfo=Z,fold=f);u=local.astimezone(timezone.utc)
  if u.astimezone(Z).replace(tzinfo=None)==raw:candidates.append(u)
 assert len(set(candidates))==1,'Ambiguous or nonexistent local time; editor must resolve'
 return candidates[0].strftime('%Y%m%dT%H%M%SZ')
def validate(r):
 assert re.fullmatch(r'[a-z0-9][a-z0-9-]{2,150}',r['id'])
 date.fromisoformat(r['date']);date.fromisoformat(r['checked'])
 assert r['status'] in ('verified','cancelled','pending')
 assert isinstance(r['sequence'],int) and r['sequence']>=0
 assert all(isinstance(r[k],str) and r[k].strip() for k in ('title','venue','area','category','source_url','cost'))
 assert r['source_url'].startswith('https://') and not any(c in r['source_url'] for c in '\r\n')
 if r.get('start'):
  assert re.fullmatch(r'\d{2}:\d{2}',r['start'])
  utc(r['date'],r['start'])
  if r.get('end'):
   assert utc(r.get('end_date',r['date']),r['end'])>utc(r['date'],r['start'])
 if r.get('all_day'):
  assert not r.get('start')
  assert date.fromisoformat(r.get('end_date_exclusive',str(date.fromisoformat(r['date'])+timedelta(days=1))))>date.fromisoformat(r['date'])
def eligible(r,today):
 # An explicit cancellation of something previously published is an update, not deletion.
 if r['status']=='cancelled':
  return (date.fromisoformat(r['date'])>=today-timedelta(days=30) and r['sequence']>0 and bool(r.get('start') or r.get('all_day')))
 if r['status']!='verified' or not (r.get('start') or r.get('all_day')):return False
 day=date.fromisoformat(r['date'])
 checked=date.fromisoformat(r['checked'])
 # Conservative freshness gate: same approved data; pre-event source recheck required.
 return today<=day<=today+timedelta(days=365) and 0<=(today-checked).days<=14
def event(r,stamp):
 props=['BEGIN:VEVENT','UID:'+r['id']+'@sk8scoop.com','DTSTAMP:'+stamp,'SEQUENCE:'+str(r['sequence'])]
 if r.get('all_day'):
  props+=['DTSTART;VALUE=DATE:'+r['date'].replace('-',''),'DTEND;VALUE=DATE:'+r.get('end_date_exclusive',str(date.fromisoformat(r['date'])+timedelta(days=1))).replace('-','')]
 else:
  props+=['DTSTART:'+utc(r['date'],r['start'])]
  if r.get('end'):props+=['DTEND:'+utc(r.get('end_date',r['date']),r['end'])]
 props+=['SUMMARY:'+esc(r['title']),'LOCATION:'+esc(r['venue']),'DESCRIPTION:'+esc(r.get('description','')+' '+r.get('time_note','')+' Price: '+r['cost']+'. Source: '+r['source_url']),'URL:'+r['source_url'],'STATUS:'+('CANCELLED' if r['status']=='cancelled' else 'CONFIRMED'),'END:VEVENT']
 return '\r\n'.join(map(fold,props))+'\r\n'
def render(rows,today,stamp,previous=None):
 for r in rows:validate(r)
 byid={r['id']:r for r in rows};assert len(byid)==len(rows),'duplicate stable ID'
 # A missing or unverified future event is NOT proof of cancellation. Hold all feed publication and flag review;
 # last verified bundle stays intact rather than silently deleting previously published dates.
 for old in previous or []:
  if old['status']=='verified' and (old.get('start') or old.get('all_day')) and date.fromisoformat(old['date'])>=today:
   now=byid.get(old['id'])
   assert now and now['status']!='pending','Previously published event requires editorial review; no inferred cancellation'
   assert now['sequence']>=old['sequence'],'sequence cannot fall'
   major=('date','start','end','end_date','end_date_exclusive','title','venue','status','category','area')
   if any(now.get(k)!=old.get(k) for k in major):assert now['sequence']>old['sequence'],'changed event must increase sequence'
   assert eligible(now,today),'Previously published event stale; recheck before publication'
 entries=[r for r in rows if eligible(r,today)]
 if previous and not entries and any(date.fromisoformat(r['date'])>=today for r in previous):raise ValueError('unexpected empty feed')
 return {k:(HEAD+''.join(event(r,stamp) for r in sorted(entries,key=lambda r:(r['date'],r.get('start') or '',r['id'])) if predicate(r))+FOOT).encode() for k,predicate in SCOPES.items()}
def build(input_path,output_dir,today,stamp,previous_path=None):
 """All validation occurs before writing. Call within isolated candidate/atomic deployment tree."""
 rows=json.loads(Path(input_path).read_text()); prior=json.loads(Path(previous_path).read_text()) if previous_path else None
 files=render(rows,today,stamp,prior)
 out=Path(output_dir);out.mkdir(parents=True,exist_ok=True)
 for k,data in files.items():
  tmp=out/(k+'.ics.tmp');tmp.write_bytes(data);os.replace(tmp,out/(k+'.ics'))
 return files
if __name__=='__main__':
 import sys
 build(sys.argv[1],sys.argv[2],date.fromisoformat(sys.argv[3]),sys.argv[4],sys.argv[5] if len(sys.argv)>5 else None)
