import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';

const BASE = (process.env.PREVIEW_URL || '').replace(/\/$/, '');
assert.match(BASE, /^https:\/\/[a-z0-9-]+\.previews\.sk8scoop\.com$/i,
  'Browser verification is preview-only, never production');
const CHROME = process.env.CHROME || 'google-chrome';
const PORT = 9251;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const results = [];
// The feed is authoritative, not a quota. Calculate eligibility independently
// from the stored source records, then assert the exact capped count.
const asDate = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const t = new Date(value + 'T00:00:00Z');
  return Number.isFinite(t.getTime()) && t.toISOString().slice(0, 10) === value;
};
const londonToday = new Intl.DateTimeFormat('en-CA', {
  timeZone:'Europe/London', year:'numeric', month:'2-digit', day:'2-digit'
}).formatToParts(new Date()).reduce((p,x)=>(p[x.type]=x.value,p),{});
const qaToday = londonToday.year+'-'+londonToday.month+'-'+londonToday.day;
const limitDate = new Date(qaToday+'T00:00:00Z');
limitDate.setUTCFullYear(limitDate.getUTCFullYear()+1);
const qaHorizon=limitDate.toISOString().slice(0,10);
const eligibleSource = feed => feed.flatMap(event => {
  if(!event || event.status!=='verified' || !asDate(event.date))return [];
  let session=event.date;
  if(event.date_mode==='specific_dates') {
    const future=(Array.isArray(event.occurrences)?event.occurrences:[])
      .flatMap(x=>typeof x==='string'?[x]:(x&&x.status!=='cancelled'&&x.status!=='unverified'?[x.date]:[]))
      .filter(x=>asDate(x)&&x>=qaToday).sort();
    session=future[0]||'';
  }else if(event.date_mode==='daily'&&asDate(event.end_date)&&event.end_date>=qaToday){
    session=event.date>qaToday?event.date:qaToday;
  }
  if(!asDate(session)||session<qaToday||session>=qaHorizon)return [];
  const slug=String(event.seo?.slug||'');
  return [{href:/^[a-z0-9-]+$/.test(slug)?'/whats-on/events/'+slug+'/':'/whats-on/?event='+encodeURIComponent(event.id),session}];
});
const feedResponse=await fetch(BASE+'/data/events.json',{cache:'no-store'});
assert.ok(feedResponse.ok,'Preview event feed is reachable');
const liveSource=await feedResponse.json();
assert.ok(Array.isArray(liveSource),'Preview feed is an array');
const eligibleLive=eligibleSource(liveSource);
const expectedCount=(coverage,width)=>Math.min(coverage,width<=720?2:4);

const check = (name, success, detail = '') => {
  results.push({ name, success: Boolean(success), detail });
  console.log((success ? 'PASS: ' : 'FAIL: ') + name + (detail ? ' (' + detail + ')' : ''));
  assert.ok(success, name + ': ' + detail);
};
await mkdir('visual-qa/reader-first', { recursive: true });
const chrome = spawn(CHROME, [
  '--headless=new', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage',
  '--no-first-run', '--disable-background-networking', '--hide-scrollbars',
  '--remote-debugging-port=' + PORT, '--user-data-dir=/tmp/sk8-reader-first-' + process.pid,
  '--window-size=1366,900', 'about:blank'
], { stdio: ['ignore', 'ignore', 'pipe'] });
chrome.stderr.on('data', buf => {
  const line = String(buf);
  if (/FATAL|DevTools listening|ERROR/i.test(line)) process.stderr.write(line.slice(0, 900));
});
let ws;
try {
  let chromeReady = false;
  for (let i = 0; i < 150; i++) {
    try {
      chromeReady = (await fetch('http://127.0.0.1:' + PORT + '/json/version')).ok;
      if (chromeReady) break;
    } catch {}
    if (chrome.exitCode !== null) break;
    await sleep(200);
  }
  check('Headless browser started', chromeReady);
  const page = await (await fetch('http://127.0.0.1:' + PORT + '/json/new?about:blank', { method:'PUT' })).json();
  ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once:true });
    ws.addEventListener('error', reject, { once:true });
  });
  let sequence = 0;
  const pending = new Map();
  ws.addEventListener('message', ev => {
    const m = JSON.parse(String(ev.data));
    if (!m.id || !pending.has(m.id)) return;
    const entry = pending.get(m.id);
    pending.delete(m.id);
    m.error ? entry.reject(new Error(m.error.message)) : entry.resolve(m.result);
  });
  const command = (method, params = {}) => new Promise((resolve,reject)=>{
    const id = ++sequence;
    pending.set(id, { resolve, reject });
    ws.send(JSON.stringify({ id,method,params }));
  });
  const evaluate = async expression => {
    const r = await command('Runtime.evaluate', { expression, awaitPromise:true, returnByValue:true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text || 'Browser expression failed');
    return r.result?.value;
  };
  const waitFor = async (expression, label, timeout=20000) => {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      try {
        if (await evaluate(expression)) return;
      } catch {}
      await sleep(200);
    }
    throw new Error('Timed out waiting for ' + label);
  };
  const viewport = async (width, height, mobile = false) => command(
    'Emulation.setDeviceMetricsOverride', {
      width, height, deviceScaleFactor:1, mobile, screenWidth:width, screenHeight:height
    }
  );
  const navigate = async path => {
    await command('Page.navigate', { url: BASE + path });
    await waitFor("document.readyState === 'complete'", 'page load ' + path);
    await sleep(500);
  };
  const screenshot = async filename => {
    const shot = await command('Page.captureScreenshot', {
      format:'png', fromSurface:true, captureBeyondViewport:false
    });
    await writeFile('visual-qa/reader-first/'+filename,Buffer.from(shot.data,'base64'));
  };
  const fullScreenshot = async filename => {
    const metrics = await command('Page.getLayoutMetrics');
    const size = metrics.cssContentSize || metrics.contentSize;
    const shot = await command('Page.captureScreenshot',{
      format:'png',fromSurface:true,captureBeyondViewport:true,
      clip:{x:0,y:0,width:size.width,height:Math.min(size.height,10000),scale:1}
    });
    await writeFile('visual-qa/reader-first/'+filename,Buffer.from(shot.data,'base64'));
  };
  await command('Page.enable');
  await command('Runtime.enable');
  await command('Network.enable');
  // Do not send subscription requests or load analytics and Meta tracking in tests.
  await command('Network.setBlockedURLs', { urls:[
    '*://*.googletagmanager.com/*','*://*.google-analytics.com/*',
    '*://connect.facebook.net/*','*://*.facebook.com/tr*'
  ]});
  for (const [width,height,mobile] of [[390,844,true],[768,1024,true],[1366,900,false]]) {
    await viewport(width,height,mobile);
    await navigate('/?reader-first-qa=' + width);
    await waitFor(
      "Boolean(document.querySelector('.reader-first-event-grid, .reader-first-fallback'))",
      'checked event cards or honest fallback at ' + width + 'px'
    );
    const v=await evaluate(`(() => {
      const finder=document.querySelector('.reader-first-discovery');
      const hero=document.querySelector('.reader-hero');
      const title=document.querySelector('h1');
      const search=document.querySelector('#reader-first-search-input');
      const a=finder.getBoundingClientRect(),b=hero.getBoundingClientRect(),s=search.getBoundingClientRect();
      const approvedEditorial=document.body.classList.contains('sk8-approved-editorial')&&document.body.dataset.editorialPage==='home';
      const join=document.querySelector('.edition-header-join'),j=join?.getBoundingClientRect();
      return {
        approvedEditorial, mastheadJoin:join?.getAttribute('href'), mastheadJoinTop:j?.top, mastheadJoinBottom:j?.bottom,mastheadJoinHeight:j?.height,mastheadJoinWidth:j?.width,
        width:innerWidth, viewport:innerHeight, contentWidth:document.documentElement.scrollWidth,
        clientWidth:document.documentElement.clientWidth,
        finderTop:a.top,finderBottom:a.bottom,heroTop:b.top,heroHeight:b.height,
        searchTop:s.top,searchHeight:s.height,searchWidth:s.width,
        topTitle:title?.textContent,h1Count:document.querySelectorAll('h1').length,
        h1InsideFinder:finder.contains(title),
        cards:document.querySelectorAll('.reader-first-event').length,
        fallback:!!document.querySelector('.reader-first-fallback'),
        doubleSearch:document.querySelectorAll('#reader-first-search-input').length,
        primaryLinks:[...document.querySelectorAll('.reader-first-event h3 a')].map(x=>x.getAttribute('href')),
        primaryDates:[...document.querySelectorAll('.reader-first-event time')].map(x=>x.getAttribute('datetime')),
        newsletterPresent:!!document.querySelector('.reader-hero form.reader-signup'),
        consentHeight:document.querySelector('.privacy-choices:not([hidden])')?.getBoundingClientRect().height || 0,
        consentRejectPresent:!!document.querySelector('.privacy-choices [data-consent-none]'),
        consentAllowPresent:!!document.querySelector('.privacy-choices [data-consent-all]')
      };
    })()`);
    check(width + 'px: first-screen finder before newsletter',
      v.finderTop >= -3 && v.finderTop < height*.35 && v.finderBottom<=v.heroTop+3,
      JSON.stringify({finderTop:v.finderTop,heroTop:v.heroTop,screen:height}));
    check(width + 'px: helpful H1 and search precede signup',
      v.h1InsideFinder && v.h1Count===1 && v.searchHeight>=44 && v.searchTop<height &&
      (v.approvedEditorial?v.topTitle==='Your weekend, sorted.':v.topTitle==='Find something to do around SK8'),
      JSON.stringify({h1:v.topTitle,searchTop:v.searchTop}));
    check(width + 'px: no horizontal overflow',
      v.contentWidth <= v.clientWidth + 2,
      JSON.stringify({scrollWidth:v.contentWidth,clientWidth:v.clientWidth}));
    check(width + 'px: compact complete newsletter invitation',
      v.newsletterPresent && v.heroHeight>100 && v.heroHeight<(mobile?560:v.approvedEditorial?height/2:420),
      'height='+v.heroHeight+', inline distance='+v.heroTop);
    if(v.approvedEditorial){
      check(width+'px: direct newsletter link is in the first screen, ahead of the inline form',
        v.mastheadJoin==='/join/' && v.mastheadJoinTop>=0 && v.mastheadJoinBottom<=height && v.mastheadJoinHeight>=24 && v.mastheadJoinWidth>=44 && v.mastheadJoinTop<v.finderTop,
        'masthead y='+v.mastheadJoinTop+', target height='+v.mastheadJoinHeight+', inline form y='+v.heroTop);
      await evaluate("document.querySelector('.edition-header-join').click(); true");
      await waitFor("location.pathname.replace(/\\/$/,'')==='/join'",'one-click newsletter page');
      check(width+'px: masthead CTA opens the real signup page without inline-form dependency',await evaluate("Boolean(document.querySelector('main form[data-signup-form] input[type=email]'))"));
      await navigate('/?reader-first-return='+width);
    }
    check(width + 'px: checked feed has working direct event links or explicit fallback',
      (v.cards>0 && v.primaryLinks.length===v.cards && v.primaryLinks.every(x=>/^\/whats-on\/(?:\?event=[^&?#]+|events\/[a-z0-9-]+\/)$/.test(x))) ||
      (v.cards===0 && v.fallback), 'cards='+v.cards);
    const expected=expectedCount(eligibleLive.length,width);
    check(width + 'px: exact capped count from verified source inventory',
      v.cards===expected && v.fallback===(expected===0), 'eligible '+eligibleLive.length+', expected '+expected+', found '+v.cards);
    check(width + 'px: every visible card belongs to independently checked source',
      v.primaryLinks.length===v.cards && v.primaryDates.length===v.cards &&
      v.primaryLinks.every((href,i)=>eligibleLive.some(item=>item.href===href&&item.session===v.primaryDates[i])) &&
      new Set(v.primaryLinks).size===v.cards, 'checked '+v.cards+' destinations');
    if(width===390 && v.consentHeight) {
      check('Mobile consent does not cover most of the first screen',
        v.consentHeight<300 && v.consentRejectPresent && v.consentAllowPresent,
        'height='+v.consentHeight);
      if(v.approvedEditorial){
        // Owner approved later inline form; retain measurable first-screen direct path.
        check('Mobile newsletter is available before all editorial cards',v.mastheadJoinTop<height && v.mastheadJoin==='/join/','masthead y='+v.mastheadJoinTop+', inline y='+v.heroTop);
      }else check('Newsletter is not buried below four full mobile cards',v.heroTop<1700,'heroTop='+v.heroTop);
    }
    await screenshot('homepage-' + width + '.png');
    if(width===390 || width===1366) await fullScreenshot('homepage-full-' + width + '.png');
    console.log('METRICS '+width+' '+JSON.stringify(v));
  }
  // Exercise sparse and full inventory in the actual preview rendering code,
  // not by changing production feed records. Intercept only the test page's
  // event-fetch; remove the override before ordinary continuation checks.
  const expired = new Date(qaToday+'T00:00:00Z'); expired.setUTCDate(expired.getUTCDate()-1);
  const past=expired.toISOString().slice(0,10);
  const makeEvent=(id,status='verified',date=qaToday)=>({id:'qa-fixture-'+id,title:'Synthetic QA '+id,status,date,date_mode:'single',area:'Cheadle',venue:'Synthetic test only',cost:'Free'});
  for(const count of [0,1,2,4,5]) {
    const fixture=Array.from({length:count},(_,i)=>makeEvent('checked-'+i)).concat([
      makeEvent('cancelled','cancelled'),makeEvent('unverified','unverified'),
      makeEvent('expired','verified',past),makeEvent('invalid','verified','2027-02-30')
    ]);
    assert.equal(eligibleSource(fixture).length,count,'fixture source count');
    const script=await command('Page.addScriptToEvaluateOnNewDocument',{source:
      '(()=>{const original=window.fetch.bind(window);const fixture='+JSON.stringify(fixture)+';window.fetch=(input,init)=>{const u=new URL(typeof input==="string"?input:input.url,location.href);return u.origin===location.origin&&u.pathname==="/data/events.json"?Promise.resolve(new Response(JSON.stringify(fixture),{status:200,headers:{"Content-Type":"application/json"}})):original(input,init);};})();'
    });
    try {
      for(const [width,height,mobile] of [[390,844,true],[768,1024,true]]) {
        await viewport(width,height,mobile);
        await navigate('/?reader-first-fixture='+count+'-'+width);
        await waitFor("Boolean(document.querySelector('.reader-first-event-grid, .reader-first-fallback'))",'fixture settled');
        const f=await evaluate(`(()=>({cards:document.querySelectorAll('.reader-first-event').length,fallback:!!document.querySelector('.reader-first-fallback'),links:[...document.querySelectorAll('.reader-first-event h3 a')].map(x=>x.getAttribute('href')),guide:!!document.querySelector('[data-reader-first-events] a[href="/free-cheap-guide/guide/"]'),calendar:!!document.querySelector('[data-reader-first-events] a[href="/whats-on/"]')}))()`);
        const expected=expectedCount(count,width);
        check('Synthetic '+count+' eligible, '+width+'px: correct visible count',f.cards===expected&&f.fallback===(expected===0),'found '+f.cards+', expected '+expected);
        check('Synthetic '+count+' eligible, '+width+'px: no invented or stale events / honest fallback',
          expected===0?f.guide&&f.calendar:f.links.length===expected&&f.links.every(x=>eligibleSource(fixture).some(v=>v.href===x)));
      }
    }finally{await command('Page.removeScriptToEvaluateOnNewDocument',{identifier:script.identifier});}
  }
  await viewport(390,844,true);
  await navigate('/');
  await waitFor("document.querySelectorAll('[data-explore-grid] .reader-explore-tile').length === 6",
    'six refreshed editorial categories');
  await waitFor("document.querySelector('.reader-worth .reader-story:nth-child(2) .reader-link')?.href.includes('/whats-on/?filter=weekend')",
    'current weekend finder continuation');
  const homeState=await evaluate(`(() => {
    const card=document.querySelector('.reader-worth .reader-story:nth-child(3)');
    const frame=card?.querySelector('.dicm-visual');
    const art=frame?.querySelector('.dicm-art');
    const visual=getComputedStyle(document.querySelector('.reader-hero-photo'),'::before');
    const approvedEditorial=document.body.classList.contains('sk8-approved-editorial')&&document.body.dataset.editorialPage==='home';
    const heroFigure=document.querySelector('.reader-first-discovery figure.edition-photo');
    const heroPhoto=heroFigure?.querySelector('img');
    const thirdFigure=card?.querySelector('figure.edition-story-photo');
    const thirdPhoto=thirdFigure?.querySelector('img');
    return {
      approvedEditorial,
      heroArchivePhoto:!!(heroPhoto?.naturalWidth && heroFigure?.querySelector('figcaption a[href*="creativecommons.org"]') && heroFigure?.querySelector('figcaption a[href*="wikimedia.org"]')),
      thirdArchivePhoto:!!(thirdPhoto?.naturalWidth && thirdFigure?.querySelector('figcaption a[href*="creativecommons.org"]') && thirdFigure?.querySelector('figcaption a[href*="wikimedia.org"]')),
      thirdArchiveFit:thirdPhoto&&getComputedStyle(thirdPhoto).objectFit,
      thirdPhotoWidth:thirdPhoto?.getBoundingClientRect().width,
      thirdFigureWidth:thirdFigure?.getBoundingClientRect().width,
      categoryNames:[...document.querySelectorAll('[data-explore-grid] .reader-explore-copy strong')]
        .map(x=>x.textContent.trim()),
      headline:document.querySelector('.reader-hero h2')?.textContent.trim(),
      newsletterButton:document.querySelector('.reader-signup button')?.textContent.trim(),
      usefulLine:document.querySelector(approvedEditorial?'.reader-hero-lead':'.home-newsletter-usefulness')?.textContent.trim(),
      featuredHref:document.querySelector('.reader-worth .reader-story:nth-child(2) .reader-link')?.getAttribute('href'),
      imageGrade:visual.filter,illustrationSource:visual.backgroundImage,
      thirdArtWidth:art?.getBoundingClientRect().width,
      thirdFrameWidth:frame?.getBoundingClientRect().width,
      thirdArtFit:art && getComputedStyle(art).objectFit,
      articleSvgCount:document.querySelectorAll('.reader-worth .reader-story svg').length
    };
  })()`);
  check('Whole-page category index is complementary, ordered and not duplicated',
    homeState.categoryNames.join('|')==='Kids & Family|Outdoors|Food & Drink|Useful Updates|Local History|Planning & Development',
    JSON.stringify(homeState.categoryNames));
  check('Newsletter has a distinct concrete weekly offer',
    (homeState.approvedEditorial?homeState.headline==='Good local ideas. Every Friday.':homeState.headline==='Good local ideas, every Friday') &&
    homeState.newsletterButton==='Get it free' &&
    (homeState.approvedEditorial?['Local events','free ideas','Cheadle','Gatley','Free, every Friday.'].every(x=>homeState.usefulLine?.includes(x)):homeState.usefulLine?.includes('Free things to do')));
  check('Dynamic featured story routes into the current weekend finder',
    homeState.featuredHref==='/whats-on/?filter=weekend');
  if(homeState.approvedEditorial){
    check('Approved hero is an actual loaded archive photograph with source and licence',homeState.heroArchivePhoto);
    check('Approved editorial photo fills its intended media frame with source and licence; no generic SVG',
      homeState.thirdArchivePhoto && homeState.thirdArchiveFit==='cover' &&
      homeState.thirdPhotoWidth>=homeState.thirdFigureWidth-2 && homeState.articleSvgCount===0);
  }else{
    check('Hero uses the current source artwork with non-destructive vivid contrast',
      homeState.imageGrade.includes('saturate(1.2)') &&
      homeState.illustrationSource.includes('sk8-miniature-hero-hires-v3.png'));
    check('Editorial art fills its intended media frame without generic SVG fallback',
      homeState.thirdArtFit==='cover' &&
      homeState.thirdArtWidth>=homeState.thirdFrameWidth-2 &&
      homeState.articleSvgCount===0);
  }
  await evaluate("localStorage.setItem('sk8_subscriber_recognition_v1',JSON.stringify({version:1,recognised:true,savedAt:new Date().toISOString(),expiresAt:Date.now()+86400000}));true");
  await navigate('/?reader-full-preview=recognised');
  check('Recognised readers open useful guide content directly',
    await evaluate("['/free-cheap-guide/guide/','/52-adventures/guide/'].every(h => [...document.querySelectorAll('.home-resource-guide a[href]')].some(a => a.getAttribute('href') === h))"));
  await evaluate("localStorage.removeItem('sk8_subscriber_recognition_v1');true");
  await navigate('/');
  if(eligibleLive.length>0){
  await waitFor("Boolean(document.querySelector('.reader-first-event h3 a'))",'first verified homepage event');
  const detailHref=await evaluate("document.querySelector('.reader-first-event h3 a')?.getAttribute('href')");
  const detailTitle=await evaluate("document.querySelector('.reader-first-event h3 a')?.textContent?.trim()");
  const detailSession=await evaluate("document.querySelector('.reader-first-event time')?.getAttribute('datetime')");
  const detailUrl=new URL(detailHref,BASE);
  check('Homepage event offers an internal detail route with a verified date',
    detailUrl.origin===new URL(BASE).origin && detailUrl.pathname.startsWith('/whats-on/') &&
    Boolean(detailTitle) && /^\d{4}-\d{2}-\d{2}$/.test(detailSession || ''));
  await navigate(detailHref);
  if (/^\/whats-on\/events\/[a-z0-9-]+\/$/.test(detailUrl.pathname)) {
    // The first upcoming event may have a dedicated SEO leaf page, not a ?event= calendar link.
    // Confirm the leaf's visible headline and its Event JSON-LD both match the selected event/date.
    const detailMatches="(() => { const h=document.querySelector('main h1'); const script=document.getElementById('sk8-single-event-schema'); let event; try { event=JSON.parse(script?.textContent||'null'); } catch { return false; } return h?.textContent?.trim()==="+JSON.stringify(detailTitle)+" && event?.['@type']==='Event' && event?.name==="+JSON.stringify(detailTitle)+" && String(event?.startDate||'').slice(0,10)==="+JSON.stringify(detailSession)+"; })()";
    await waitFor(detailMatches,'homepage event links to matching dated event leaf with Event schema');
    check('NUE event continuation reaches the matching full event leaf', await evaluate(detailMatches));
  } else {
    const detailId=detailUrl.searchParams.get('event');
    check('Homepage calendar fallback identifies a specific event',Boolean(detailId));
    const detailMatches="Boolean([...document.querySelectorAll('[data-event-id]')].find(x=>x.dataset.eventId==="+JSON.stringify(detailId)+"||x.dataset.seriesId==="+JSON.stringify(detailId)+"))";
    await waitFor(detailMatches,'homepage event has an actual calendar detail card');
    check('NUE event continuation reaches the corresponding full event detail',await evaluate(detailMatches));
  }
  }else{
    check('Empty verified inventory: honest fallback still links to useful guide and calendar',await evaluate("Boolean(document.querySelector('[data-reader-first-events] .reader-first-fallback') && document.querySelector('[data-reader-first-events] a[href=\\\"/free-cheap-guide/guide/\\\"]') && document.querySelector('[data-reader-first-events] a[href=\\\"/whats-on/\\\"]'))"));
  }
  await navigate('/whats-on/?filter=weekend');
  await waitFor(
    "document.querySelector('button[data-event-filter=weekend]')?.getAttribute('aria-pressed') === 'true'",
    'weekend preset');
  check('Weekend chip routes into the functioning calendar',
    await evaluate("document.querySelector('button[data-event-filter=weekend]')?.getAttribute('aria-pressed') === 'true'"));
  await navigate('/whats-on/?area=Gatley');
  await waitFor(
    "document.querySelector('button[data-event-area=Gatley]')?.getAttribute('aria-pressed') === 'true'",
    'Gatley area preset');
  check('Core-area links route into correct filters',
    await evaluate("document.querySelector('button[data-event-area=Gatley]')?.getAttribute('aria-pressed') === 'true'"));
  await writeFile('visual-qa/reader-first/results.json',JSON.stringify({
    base:BASE,mode:'read-only-preview',checks:results
  },null,2));
  console.log('Reader-first mobile/desktop preview verification passed: '+results.length+' assertions.');
} finally {
  try { ws?.close(); } catch {}
  try { chrome.kill('SIGTERM'); } catch {}
}
