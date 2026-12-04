'use strict';
(() => {
const $=id=>document.getElementById(id), all=(s,c=document)=>Array.from(c.querySelectorAll(s));
const data=JSON.parse($('guide-data').textContent), fs=['query','date','area','price','experience'].map($);
const norm=x=>String(x).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[’']/g,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const cards=(id)=>all('[data-event]',$(id));
const christmas=cards('results'), newyear=cards('new-year-events'), featured=cards('featured'), dialog=$('details'), supported=typeof dialog.showModal==='function';
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const quicks=all('[data-quick]'), surprises=all('.surprise'), load=$('load-more'), motion=window.matchMedia('(prefers-reduced-motion: reduce)');
const searchable=new Map(Object.values(data).map(x=>[x.id,norm([x.title,x.category,x.area,x.venue,x.description,x.price].join(' '))]));
let limit=12, lastFocus, matches=[], yearOnly=false, weekendOnly=false; const seen=new Set();
const yearcut='2026-12-27', seasonEnd='2027-01-03';
const isCurrent=(x,day)=>!x.datesUnconfirmed&&(x.schedule?x.schedule.includes(day):x.start<=day&&x.end>=day);
const priceOk=(x,price)=>!price||price==='under10'&&x.priceBand==='free'||x.priceBand===price;
const ukDay=new Intl.DateTimeFormat('en-GB',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'});
const displayDay = new Intl.DateTimeFormat('en-GB',{timeZone:'UTC',day:'numeric',month:'short'});
const isoToday=()=>{ const p=Object.fromEntries(ukDay.formatToParts(new Date()).map(({type,value})=>[type,value])); return p.year+'-'+p.month+'-'+p.day; };
const addDays=(iso,n)=>new Date(Date.parse(iso+'T12:00:00Z')+n*864e5).toISOString().slice(0,10);
const dayRange=()=>{
  const current=isoToday(), today=current<'2026-12-04'?'2026-12-04':current;
  const weekday=new Date(today+'T12:00:00Z').getUTCDay();
  if(weekday===0)return [today];
  const sat=addDays(today,6-weekday);
  return [sat,addDays(sat,1)];
};
const currentBetween=(x,first,last)=>!x.datesUnconfirmed && (x.schedule ? x.schedule.some(d=>d>=first&&d<=last) : x.start<=last&&x.end>=first);
const stillListed=(x,today)=>today<=seasonEnd && (x.datesUnconfirmed ? x.end>=today : currentBetween(x,today,seasonEnd));
function candidates(season){
  const today=isoToday(), date=$('date').value;
  const seasonStart=season==='newyear'||yearOnly?yearcut:today;
  const first=today>seasonStart?today:seasonStart;
  if(date&&date<first)return [];
  if(weekendOnly && dayRange().at(-1)<first)return [];
  return matches.filter(x=>currentBetween(x,first,seasonEnd) && (season==='all'||season==='newyear'&&x.late||season==='christmas'&&x.season==='christmas'&&!yearOnly));
}
function render(){
  const [q,day,area,price,experience]=fs.map(n=>n.value);
  const words=norm(q).split(' ').filter(Boolean), weekend=dayRange(), today=isoToday();
  if(today<=seasonEnd) $('date').min=today<'2026-12-04'?'2026-12-04':today;
  matches=Object.values(data).filter(x=>stillListed(x,today)&&(!day||day>=today)&&(!yearOnly||x.late)&&(!day||isCurrent(x,day)&&(!yearOnly||day>=yearcut))&&
    (!weekendOnly || weekend.some(d=>isCurrent(x,d)&&(!yearOnly||d>=yearcut)))&&(!experience||x.category===experience)&&priceOk(x,price)&&
    (!area||(area==='@core'?x.core:area==='@nearby'?x.region==='Nearby':area==='@wider'?x.region==='Further afield':x.area===area))&&
    words.every(w=>searchable.get(x.id).includes(w)));
  const allowed=new Set(matches.map(x=>x.id));
  const c=christmas.filter(el=>allowed.has(el.dataset.event)&&!yearOnly);
  const y=newyear.filter(el=>allowed.has(el.dataset.event)&&(!day||day>=yearcut));
  const show=(list,subset)=>{const yes=new Set(subset);list.forEach(el=>el.hidden=!yes.has(el));};
  show(christmas,c.slice(0,limit));show(newyear,y);
  const f=featured.filter(el=>data[el.dataset.event]&&!data[el.dataset.event].datesUnconfirmed&&stillListed(data[el.dataset.event],today));
  show(featured,f);
  if(f.length<featured.length){
    const nav=all('nav a[href="#picks"]')[0];
    if(nav)nav.textContent='Featured picks';
    $('picks-heading').textContent=f.length?'Featured ideas still to come':'No remaining featured picks';
    const intro=all('.section-intro',$('picks'))[0];
    if(intro)intro.textContent=f.length?'An edited shortlist of the featured ideas still to come. The archive images and illustration set the scene, not the events themselves.':'Those dates have passed. Use the finder below to check for remaining listings.';
  }
  $('result-count').textContent=matches.length+' matching '+(matches.length===1?'event':'events')+' · '+Math.min(c.length,limit)+' shown here'+(weekendOnly?' · '+weekend.map(d=>displayDay.format(new Date(d+'T12:00:00Z'))).join(' and '):'');
  $('new-year-count').textContent=y.length+' New Year '+(y.length===1?'listing':'listings');
  $('ny-matches').textContent='See '+y.length+' New Year '+(y.length===1?'listing':'listings')+' ↓';
  $('ny-matches').hidden=!y.length;$('empty-christmas').hidden=!!c.length;$('empty-christmas').textContent=yearOnly?'New Year filter is on. Jump to the results below or clear it to browse Christmas.':'No Christmas matches. Try a different filter or see New Year below.';$('empty-newyear').hidden=!!y.length;
  load.hidden=c.length<=limit;load.textContent='Show '+Math.min(12,Math.max(0,c.length-limit))+' more events ('+Math.max(0,c.length-limit)+' remaining)';
  const active={free:price==='free',under10:price==='under10',core:area==='@core',newyear:yearOnly,weekend:weekendOnly};
  quicks.forEach(b=>b.setAttribute('aria-pressed',String(active[b.dataset.quick])));
  surprises.forEach(b=>{b.disabled=!candidates(b.dataset.season).length;b.title=b.disabled?'No suitable listings; try clearing the filters.':'Pick one of the matching events';});
}
function open(event, trigger, random=false){
  if(!event)return;
  if(!supported){ location.href=event.source;return; }
  lastFocus=trigger;
  const dt=(l,v)=>v?'<div><dt>'+esc(l)+'</dt><dd>'+esc(v)+'</dd></div>':'';
  const a=(u,l,cls)=>'<a class="button '+cls+'" href="'+esc(u)+'" target="_blank" rel="noopener noreferrer">'+esc(l)+' <span aria-hidden="true">→</span><span class="visually-hidden"> (new tab)</span></a>';
  const other=event.bookingUrl && event.source!==event.bookingUrl;
  $('dialog-content').innerHTML='<p class="eyebrow">'+esc((random?'Surprise me · ':'')+event.category)+'</p><h2 id="event-title">'+esc(event.title)+'</h2><p class="event-description">'+esc(event.description)+'</p><dl>'+
    dt('Date',event.label)+dt('Time',event.time)+dt('Where',event.venue+' · '+event.area)+dt('Price',event.price)+dt('Booking',event.booking)+dt('Access',event.access)+dt('Checked',displayDay.format(new Date(event.checked+'T12:00:00Z'))+' · Recheck before visiting')+'</dl><div class="dialog-actions">'+
    a(other?event.bookingUrl:event.source,other?'See venue or booking details':event.sourceLabel||'Check details with the organiser','primary')+(other?a(event.source,event.sourceLabel||'Original listing','secondary'):'')+(event.extraSource?a(event.extraSource,event.extraSourceLabel||'Additional organiser details','secondary'):'')+'</div>';
  if(!dialog.open)dialog.showModal();
  dialog.querySelector('.close').focus();
}
if(supported){
 all('[data-id]').forEach(a=>{a.setAttribute('aria-haspopup','dialog');a.addEventListener('click',event=>{if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;event.preventDefault();open(data[a.dataset.id],a);});});
 dialog.addEventListener('click',e=>{if(e.target===dialog)dialog.close()});
 dialog.addEventListener('close',()=>{if(lastFocus?.isConnected&&!lastFocus.closest('[hidden]'))lastFocus.focus();else $('query').focus()});
}
const update=()=>{limit=12;render();};
$('filters').addEventListener('submit',e=>e.preventDefault());
const manualUpdate=e=>{if(e.target===$('date'))weekendOnly=false;update();};
fs.forEach(x=>{x.addEventListener('input',manualUpdate);x.addEventListener('change',manualUpdate);});
quicks.forEach(b=>b.addEventListener('click',()=>{
 const k=b.dataset.quick;
 if(k==='newyear')yearOnly=!yearOnly;
 else if(k==='weekend'){weekendOnly=!weekendOnly;if(weekendOnly)$('date').value='';}
 else {const x=k==='core'?$('area'):$('price'),v=k==='core'?'@core':k;x.value=x.value===v?'':v;}
 update();
}));
all('[data-hero-quick]').forEach(a=>a.addEventListener('click',event=>{
 if(event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
 $('filters').reset();yearOnly=false;weekendOnly=false;
 const k=a.dataset.heroQuick;
 if(k==='family')$('experience').value='Family';
 else if(k==='under10')$('price').value='under10';
 else if(k==='weekend')weekendOnly=true;
 update();
 setTimeout(()=>$('events-heading').focus({preventScroll:true}),50);
}));
$('clear').addEventListener('click',()=>{$('filters').reset();yearOnly=false;weekendOnly=false;update();$('query').focus()});
load.addEventListener('click',()=>{const previous=christmas.filter(n=>!n.hidden).length;limit+=12;render();christmas.filter(n=>!n.hidden)[previous]?.querySelector('.card-control').focus()});
surprises.forEach(b=>{ b.hidden=false;b.addEventListener('click',()=>{
 let list=candidates(b.dataset.season); if(!list.length)return;
 const fresh=list.filter(x=>!seen.has(x.id));if(fresh.length)list=fresh;else list.forEach(x=>seen.delete(x.id));
 const x=list[Math.floor(Math.random()*list.length)];seen.add(x.id);open(x,b,true);
});});
const snow=$('snow-toggle');const setMotion=()=>{snow.hidden=motion.matches};
snow.addEventListener('click',()=>{const p=document.body.classList.toggle('effects-paused');snow.setAttribute('aria-pressed',String(p));snow.textContent=p?'Resume falling stars':'Pause falling stars'});
motion.addEventListener?.('change',setMotion);setMotion();
$('finder').hidden=false;
if(isoToday()>seasonEnd){
  const banner=all('.private-mark')[0];
  if(banner){
    const link=document.createElement('a');
    link.href='/whats-on/';
    link.textContent='See current SK8 events';
    banner.replaceChildren('This seasonal guide has ended. ',link);
  }
}
render();
})();
