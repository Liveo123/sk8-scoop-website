"""Generate crawlable finder text from existing editorial sources. Run from any path."""
from pathlib import Path
from html import escape
from datetime import datetime
import json
import re
import sys

FAMILY = Path(__file__).resolve().parents[1] / 'kids-family'
TUTORS = FAMILY / 'tutor-finder/index.html'
SEASONAL = FAMILY / 'holiday-club-finder/index.html'
CLUBS = FAMILY / 'holiday-clubs/index.html'

def h(v):
    return escape(str(v), quote=True)

def text_tutors(s):
    data = json.loads(re.search(r'<script type="application/json" id="tutor-data">(.*?)</script>', s, re.S).group(1))
    groups = [
        ('sk8', 'Cheadle, Cheadle Hulme, Gatley and Heald Green'),
        ('nearby', 'Other nearby tutors'), ('wider', 'Wider Manchester area'), ('online', 'Online tuition'),
    ]
    body = [
        '<section id="tutor-text-list" class="parent-panel" aria-labelledby="tutor-text-heading">',
        '<h3 id="tutor-text-heading">Browse tutors without filters</h3>',
        '<p>Start in SK8 for maths, English, science, 11+ or exam support. Check with each provider which subjects, age groups and formats are available, and ask about fees and safeguarding before booking.</p>',
    ]
    total=0
    for rank, label in groups:
        group = sorted((r for r in data if r.get('locality') == rank), key=lambda p: p['name'].casefold())
        if not group:
            continue
        body.append('<h4>' + h(label) + '</h4><ul>')
        for t in group:
            if not t['url'].startswith('https://'):
                raise ValueError('Non-HTTPS provider link')
            subjects = ', '.join(t['subjects'])
            checked = datetime.fromisoformat(t['sourceChecked']).strftime('%d %B %Y').lstrip('0')
            body.append(f'<li><a href="{h(t["url"])}">{h(t["name"])}</a> — {h(t["area"])}. {h(subjects)}. <small>Source checked {h(checked)}.</small></li>')
            total+=1
        body.append('</ul>')
    if total!=len(data):
        raise ValueError('Some tutor rows have an unrecognised locality')
    return '\n'.join(body+['</section>'])

def clubs_directory(_):
    source = SEASONAL.read_text(encoding='utf-8')
    content = re.search(r'<section[^>]*id="more-in-sk8".*?</section>', source, re.S).group(0)
    groups = re.findall(r'<h3>(.*?)</h3><ul>(.*?)</ul>', content, re.S)
    if not groups:
        raise ValueError('Missing source directory')
    rows=0
    body=[]
    for group, links in groups:
        area_id=group.lower().replace(" ","-")
        body.append(f'<section class="neighbourhood" aria-labelledby="{area_id}"><h3 id="{area_id}">{group}</h3><ul>')
        items=re.findall(r'<li><strong>(.*?)</strong><p>(.*?)</p><a[^>]*href="([^"]+)"[^>]*>.*?</a></li>', links, re.S)
        if len(items)!=links.count('<li>'):
            raise ValueError(f'Could not read all provider links: {group}')
        for name, description, href in items:
            if not href.startswith('https://'):
                raise ValueError('Non-HTTPS provider link')
            # Keep durable information here. Dated offers belong to the separate seasonal finder.
            parts=re.split(r'; |\.\s+', description)
            valid=[p.rstrip('.') for p in parts if not re.search(r'Christmas|February|October|December|winter|\b20\d\d\b',p,re.I)]
            detail=('. '.join(valid)+'.') if valid else 'Contact the organiser for the next school-holiday programme.'
            body.append(f'<li><a href="{href}">{name}</a><p>{detail}</p></li>')
            rows+=1
        body.append('</ul></section>')
    if rows!=content.count('<li>'):
        raise ValueError('Some entries from the source directory were not copied')
    return '\n'.join(body)

def check_or_update(path, marker, render, check):
    original=path.read_text(encoding='utf-8')
    a=f'<!-- {marker} START -->'
    b=f'<!-- {marker} END -->'
    if original.count(a)!=1 or original.count(b)!=1:
        raise ValueError(f'Bad section marker for {path}')
    text=re.sub(re.escape(a)+r'.*?'+re.escape(b), lambda _:a+'\n'+render(original)+'\n'+b, original, flags=re.S)
    if check and text!=original:
        raise SystemExit(f'Stale crawler text: {path}')
    if not check and text!=original:
        path.write_text(text, encoding='utf-8', newline='')

if __name__=='__main__':
    check='--check' in sys.argv
    check_or_update(TUTORS, 'TUTOR TEXT LIST', text_tutors, check)
    check_or_update(CLUBS, 'EVERGREEN CLUB DIRECTORY', clubs_directory, check)
