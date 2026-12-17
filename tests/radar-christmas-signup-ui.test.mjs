// Deterministic UI test: all provider callbacks and fetches are isolated in a VM.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';

const script=readFileSync(new URL('../radar/christmas/signup.js',import.meta.url),'utf8');
const variants=['a','b'].map(v=>readFileSync(new URL('../radar/christmas/'+v+'.html',import.meta.url),'utf8'));
const advanceMicrotasks=()=>new Promise(resolve=>setImmediate(resolve));

function harness(options={}){
  const settings={host:'www.sk8scoop.com',url:'/radar/christmas/a?utm_source=meta&utm_medium=paid_social&utm_campaign=radar_christmas_2026_creative&utm_content=nostalgia&christmas_assignment=test-assignment',width:900,script:'load',config:'ok',post:'ok',...options};
  let now=1796400000000, id=0;
  const timers=new Map(), fetches=[], widgets=[], removed=[], scripts=[], elements={};
  const toggleClass=()=>{};
  const make=(initial={})=>({value:'',textContent:'',checked:false,hidden:false,disabled:false,clientWidth:settings.width,
    classList:{toggle:toggleClass},attrs:{},events:{},children:[],addEventListener(event,fn){this.events[event]=fn},
    replaceChildren(){this.children=[]},focus(){this.focused=true},...initial});
  for(const key of ['radar-signup','email','consent','form-message','join-button','turnstile-token','started-at','source','turnstile-container','verification-message','verification-retry','open-after'])elements[key]=make();
  Object.assign(elements['join-button'],{disabled:true,textContent:'Get the free guide & join Radar'});
  elements['verification-retry'].hidden=true;elements['open-after'].hidden=true;
  elements['radar-signup'].reportValidity=()=>elements.email.value.includes('@')&&elements.consent.checked;
  const window={};const direct={href:'guide/index.html'};
  const fakeTurnstile={
    render(box,config){widgets.push(config);box.children.push({kind:'isolated test widget'});return 'widget-'+widgets.length},
    remove(target){removed.push(target)}
  };
  const ctx={
    window,location:new URL(settings.url,'https://'+settings.host),URLSearchParams,
    Date:class extends Date{static now(){return now}},
    AbortController,
    setTimeout(fn,ms){const key=++id;timers.set(key,{fn,end:now+ms});return key;},
    clearTimeout(key){timers.delete(key);},
    document:{
      getElementById(key){return elements[key]},
      querySelectorAll(selector){assert.equal(selector,'.guide-link');return [direct,elements['open-after']]},
      createElement(name){assert.equal(name,'script');return {remove(){this.removed=true}}},
      head:{append(x){
        scripts.push(x);
        if(settings.script==='stall')return;
        queueMicrotask(()=>{
          if(settings.script==='error'){x.onerror?.();return;}
          window.turnstile=fakeTurnstile;
          x.onload?.();
        });
      }}
    },
    FormData:class{
      constructor(f){assert.equal(f,elements['radar-signup']);return [
        ['email',elements.email.value],['consent',elements.consent.checked?'yes':''],
        ['started_at',elements['started-at'].value],['source',elements.source.value],['christmas_variant','A'],
        ['cf-turnstile-response',elements['turnstile-token'].value]
      ];}
    },
    fetch:async(path,opts)=>{
      fetches.push({path,opts});
      if(path==='/api/signup-config'){
        if(settings.config==='stall')return new Promise((resolve,reject)=>opts.signal.addEventListener('abort',()=>reject(new DOMException('Aborted','AbortError'))));
        if(settings.config==='error')return {ok:false};
        return {ok:true,json:async()=>({siteKey:'fixture-public-key'})};
      }
      assert.equal(path,'/api/radar-signup');
      assert.equal(opts.method,'POST');
      if(settings.post==='timeout')throw new DOMException('Timed out','TimeoutError');
      if(settings.post==='error')return {ok:false,json:async()=>({error:'Signup error for test.'})};
      return {ok:true,json:async()=>({success:true,already_subscribed:['duplicate','christmas-existing'].includes(settings.post),christmas_group_added:settings.post==='christmas-existing'})};
    },
  };
  runInNewContext(script,ctx,{timeout:1000});
  async function tick(ms){
    const end=now+ms;
    let work=true;
    while(work){
      const pending=[...timers.entries()].filter(([,v])=>v.end<=end).sort((a,b)=>a[1].end-b[1].end);
      if(!pending.length){work=false;continue;}
      const [key,t]=pending[0];now=t.end;timers.delete(key);t.fn();await advanceMicrotasks();
    }
    now=end;await advanceMicrotasks();
  }
  function fill(){elements.email.value='test@example.com';elements.consent.checked=true;}
  async function submit(){await elements['radar-signup'].events.submit({preventDefault(){}});}
  async function retry(){elements['verification-retry'].events.click();await advanceMicrotasks();}
  return {e:elements,settings,widgets,removed,scripts,fetches,direct,fill,submit,retry,tick,posts:()=>fetches.filter(x=>x.path==='/api/radar-signup')};
}

test('both variants retain Radar-only explicit consent, real guided controls and the existing direct reader path',()=>{
  for(const html of variants){
    assert.match(html,/<input id="consent"[^>]+required=""[^>]+type="checkbox"/);
    assert.match(html,/South Manchester Radar’s free weekly newsletter\. It is separate from SK8 Scoop/);
    assert.match(html,/<button[^>]+disabled="" id="join-button"[^>]+aria-describedby="verification-message"/);
    assert.match(html,/<p[^>]+id="verification-message"[^>]+role="status"/);
    assert.match(html,/<button[^>]+id="verification-retry"[^>]+type="button" hidden/);
    assert.match(html,/href="guide\/index\.html"[^>]+>Read the Christmas guide without subscribing/);
    assert.match(html,/signup\.js\?v=christmas-routing-1/);
    assert.match(html,/name="christmas_variant"[^>]+value="[AB]"/);
  }
});
test('staging never initialises verification, sends zero requests and keeps the reader guide usable',async()=>{
  const h=harness({host:'fix-radar-christmas-signup-recovery.previews.sk8scoop.com'});
  h.fill();await h.submit();
  assert.equal(h.e['join-button'].disabled,true);
  assert.match(h.e['verification-message'].textContent,/disabled in this preview/);
  assert.equal(h.direct.href,'/radar/christmas/guide/');
  assert.deepEqual(h.fetches,[]);assert.deepEqual(h.scripts,[]);
});
test('a stalled script ends with a real retry, and retry preserves email and unchecked/checked consent state',async()=>{
  const h=harness({script:'stall',width:280});
  h.fill();assert.match(h.e['verification-message'].textContent,/Loading/);
  await h.tick(9000);assert.equal(h.e['verification-retry'].hidden,false);
  assert.match(h.e['verification-message'].textContent,/did not load/);
  assert.equal(h.scripts[0].removed,true);
  assert.equal(h.e['join-button'].disabled,true);assert.equal(h.posts().length,0);
  h.settings.script='load';await h.retry();
  assert.equal(h.e.email.value,'test@example.com');assert.equal(h.e.consent.checked,true);
  assert.equal(h.widgets[0].size,'compact');assert.equal(h.widgets[0].action,'newsletter_signup');
  assert.equal(h.e['join-button'].disabled,true);
  h.widgets[0].callback('fixture-token');await h.tick(1300);assert.equal(h.e['join-button'].disabled,false);
  await h.submit();assert.equal(h.posts().length,1);
  const data=h.posts()[0].opts.body;
  assert.equal(data.get('christmas_assignment'),'test-assignment');
  assert.equal(data.get('consent'),'yes');assert.equal(data.get('cf-turnstile-response'),'fixture-token');
  assert.equal(h.e['open-after'].hidden,false);
});
test('a stalled settings response aborts and retries without rendering an unconfigured widget',async()=>{
  const h=harness({config:'stall'});await advanceMicrotasks();
  await h.tick(8000);assert.equal(h.widgets.length,0);assert.equal(h.e['verification-retry'].hidden,false);
  assert.equal(h.fetches[0].opts.signal.aborted,true);
  h.settings.config='ok';await h.retry();assert.equal(h.widgets.length,1);
  assert.equal(h.fetches.filter(x=>x.path==='/api/signup-config').length,2);
});
test('a rendered-but-stalled widget exposes recovery without invalidating a visible active challenge',async()=>{
  const h=harness();await advanceMicrotasks();assert.equal(h.widgets[0].size,'flexible');
  await h.tick(11000);assert.equal(h.e['verification-retry'].hidden,false);
  assert.match(h.e['verification-message'].textContent,/blank or stuck/);
  assert.equal(h.e['join-button'].disabled,true);assert.equal(h.removed.length,0);
  h.widgets[0].callback('fixture-token');assert.equal(h.e['join-button'].disabled,false);
  assert.equal(h.e['verification-retry'].hidden,true);
});
test('provider timeout, token expiry and a provider error clear verification and leave a useful retry',async()=>{
  for(const callback of ['timeout-callback','expired-callback','error-callback']){
    const h=harness();await advanceMicrotasks();
    h.widgets[0].callback('fixture-token');assert.equal(h.e['join-button'].disabled,false);
    h.widgets[0][callback]();
    assert.equal(h.e['turnstile-token'].value,'');assert.equal(h.e['join-button'].disabled,true);
    assert.equal(h.e['verification-retry'].hidden,false);assert.equal(h.posts().length,0);
    await h.retry();
    h.widgets[0].callback('old-fixture-token');
    assert.equal(h.e['turnstile-token'].value,'');
    h.widgets[1].callback('new-fixture-token');
    assert.equal(h.e['turnstile-token'].value,'new-fixture-token');
    assert.equal(h.e['join-button'].disabled,false);
  }
});
test('no request posts without valid consent and a fresh verification token',async()=>{
  const h=harness();await advanceMicrotasks();h.fill();await h.submit();
  assert.equal(h.posts().length,0);
  h.e.consent.checked=false;h.widgets[0].callback('fixture-token');await h.tick(1300);
  await h.submit();assert.equal(h.posts().length,0);
});
test('network timeout or server refusal does not falsely claim a signup and does not clear the input',async()=>{
  for(const post of ['timeout','error']){
    const h=harness({post});await advanceMicrotasks();
    h.fill();h.widgets[0].callback('fixture-token');await h.tick(1300);
    await h.submit();
    assert.equal(h.posts().length,1);assert.equal(h.e.email.value,'test@example.com');
    assert.equal(h.e.consent.checked,true);assert.equal(h.e['turnstile-token'].value,'');
    assert.equal(h.e['join-button'].disabled,true);assert.equal(h.e['open-after'].hidden,true);
    assert.equal(h.e['verification-retry'].hidden,false);
    assert.match(h.e['form-message'].textContent,post==='timeout'?/couldn’t confirm/:/Signup error/);
  }
});

test('an existing Radar reader can join the guide without misleading duplicate messaging', async () => {
  const h = harness({post:'christmas-existing'});
  await advanceMicrotasks();
  h.fill();h.widgets[0].callback('fixture-token');await h.tick(1300);
  await h.submit();
  assert.match(h.e['form-message'].textContent,/send you a copy by email/);
  assert.equal(h.e['open-after'].hidden,false);
});
