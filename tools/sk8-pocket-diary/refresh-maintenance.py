"""Existing expiry job only; no source discovery or external writes. Hold last feed on failure."""
from pathlib import Path
from datetime import datetime,timezone
from zoneinfo import ZoneInfo
import json,os,sys,subprocess
root=Path.cwd();today=sys.argv[1] if len(sys.argv)>1 else datetime.now(ZoneInfo('Europe/London')).date().isoformat()
stamp=sys.argv[2] if len(sys.argv)>2 else datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')
data=root/'data/events.json';prev=root/'data/pocket-diary-published-manifest.json'
keys=('id','title','date','area','venue','cost','description','status','checked','source_url','booking_url')
rows=[{**{k:r[k] for k in keys},**r['diary']} for r in json.loads(data.read_text()) if 'diary' in r]
if rows==json.loads(prev.read_text()):
 print('Diary canonical source unchanged; no regeneration needed.');sys.exit(0)
env={**os.environ,'SK8_DIARY_RELEASE':'1'}
ret=subprocess.run([sys.executable,str(Path(__file__).parent/'build-diary.py'),str(data),today,stamp,str(prev)],env=env)
if ret.returncode:
 print('::warning::Pocket Diary source change not verified; retain last verified calendar and request editorial review.')
 # Existing expiry work may still proceed; no claim of feed refresh.
 sys.exit(0)
print('Pocket Diary regenerated from checked canonical occurrence metadata.')
