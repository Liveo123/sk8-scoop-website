import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

const BASE = (process.env.PREVIEW_URL || '').replace(/\/$/, '');
assert.match(BASE, /^https:\/\/[a-z0-9-]+\.previews\.sk8scoop\.com$/i,
  'Browser verification is preview-only, never production');
const CHROME = process.env.CHROME || 'google-chrome';
const PORT = 9254;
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
for(const n of [0,1,2,4,5]) {
  assert.equal(expectedCount(n,390),[0,1,2,2,2][[0,1,2,4,5].indexOf(n)]);
  assert.equal(expectedCount(n,768),[0,1,2,4,4][[0,1,2,4,5].indexOf(n)]);
}


const check = (name, success, detail = '') => {
  results.push({ name, success: Boolean(success), detail });
  console.log((success ? 'PASS: ' : 'FAIL: ') + name + (detail ? ' (' + detail + ')' : ''));
  assert.ok(success, name + ': ' + detail);
};
await mkdir('visual-qa/sitewide', { recursive: true });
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
    await writeFile('visual-qa/sitewide/'+filename,Buffer.from(shot.data,'base64'));
  };
  const fullScreenshot = async filename => {
    const metrics = await command('Page.getLayoutMetrics');
    const size = metrics.cssContentSize || metrics.contentSize;
    const shot = await command('Page.captureScreenshot',{
      format:'png',fromSurface:true,captureBeyondViewport:true,
      clip:{x:0,y:0,width:size.width,height:Math.min(size.height,10000),scale:1}
    });
    await writeFile('visual-qa/sitewide/'+filename,Buffer.from(shot.data,'base64'));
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
  // Noticeboard's reader-first card layout must render across real mobile breakpoints.
  // The exact hosted response must match this revision; no production browsing or analytics.
  const noticeboardResponse=await fetch(BASE+'/noticeboard/',{cache:'no-store'});
  check('Exact Noticeboard HTML matches the checked revision',
    noticeboardResponse.ok && Buffer.from(await noticeboardResponse.arrayBuffer()).equals(await readFile('noticeboard/index.html')));
  for(const [width,height,mobile] of [[320,780,true],[375,812,true],[768,1024,true],[1366,900,false]]){
    await viewport(width,height,mobile);
    await navigate('/noticeboard/');
    const board=await evaluate(`(() => {
      const main=document.querySelector('main'),hero=document.querySelector('.board-hero');
      const first=main?.querySelector('.notice-card'),offer=main?.querySelector('.board-offer');
      const link=first?.querySelector('a'),h=hero?.querySelector('h1');
      const cards=[...main.querySelectorAll('.notice-card')];
      return {scroll:document.documentElement.scrollWidth,client:document.documentElement.clientWidth,
        heading:h?.textContent,heroHeight:hero.getBoundingClientRect().height,
        firstTop:first.getBoundingClientRect().top,offerTop:offer.getBoundingClientRect().top,
        titleSize:parseFloat(getComputedStyle(h).fontSize),cardFont:parseFloat(getComputedStyle(first).fontSize),
        cardTitle:parseFloat(getComputedStyle(first.querySelector('h3')).fontSize),
        minLinkHeight:Math.min(...cards.map(c=>c.querySelector('a').getBoundingClientRect().height)),
        columns:getComputedStyle(main.querySelector('.board-grid')).gridTemplateColumns.split(' ').length,
        ids:cards.map(c=>c.dataset.noticeId),track:cards.map(c=>c.querySelector('a').dataset.linkLocation),
        labels:cards.every(c=>c.querySelector('.notice-meta')&&c.querySelector('.example-label')),
        pricing:offer.textContent.includes('£3')&&offer.textContent.includes('£10'),
        submitLinks:[...main.querySelectorAll('a[data-track-event="noticeboard_submit_click"]')].map(a=>({url:a.href,location:a.dataset.linkLocation,label:a.textContent.trim()})),
        paidLink:[...main.querySelectorAll('a[href="https://tally.so/r/VpVXMM"]')].map(a=>({location:a.dataset.linkLocation,label:a.textContent.trim(),rect:a.getBoundingClientRect().height}))};
    })()`);
    check('Noticeboard '+width+'px: nine distinct notices, prices, tracking and two submission links preserved',
      board.ids.length===9&&new Set(board.ids).size===9&&new Set(board.track).size===9&&board.labels&&board.pricing&&
      board.submitLinks.filter(x=>x.url.startsWith('https://tally.so/r/J1dLD7?')).length===2&&
      board.submitLinks.length===3&&board.paidLink.length===1&&board.paidLink[0].location==='noticeboard-paid-request'&&
      board.paidLink[0].label==='Request or repeat a paid Pinboard notice'&&board.paidLink[0].rect>=44,JSON.stringify(board.ids));
    check('Noticeboard '+width+'px: compact newsletter-style heading, notices first, no overflow',
      board.heading==='The SK8 Pinboard'&&board.heroHeight<=180&&board.firstTop<height&&board.offerTop>board.firstTop&&board.scroll<=board.client+2,
      JSON.stringify(board));
    check('Noticeboard '+width+'px: readable card type and link targets',
      board.cardFont>=15&&board.cardTitle>=19&&board.minLinkHeight>=44&&board.columns===(width<=600?1:2)&&board.titleSize<=(width<=600?28:36),JSON.stringify(board));
    await screenshot('noticeboard-'+width+'.png');
  }
  await viewport(390,844,true);
  await navigate('/');
  await waitFor("document.querySelectorAll('[data-explore-grid] .reader-explore-tile').length === 6",
    'six refreshed editorial categories');
  await waitFor("document.querySelector('.reader-worth .reader-story:nth-child(2) .reader-link')?.href.includes('/whats-on/?filter=weekend')",
    'current weekend event finder continuation');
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
  if (eligibleLive.length>0) {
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
  } else {
    check('Empty verified inventory: honest fallback retains guide and calendar navigation',await evaluate(`Boolean(document.querySelector('.reader-first-fallback') && document.querySelector('.reader-first-fallback a[href="/free-cheap-guide/guide/"]') && document.querySelector('.reader-first-fallback a[href="/whats-on/"]'))`));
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
  // Sitewide template contract: cross-product journeys must agree on a
  // single authoritative header, verified event data and reversible filters.
  await viewport(390,844,true);
  const routes=['/','/whats-on/','/search/','/guides/','/around-sk8/',
    '/cheadle/','/kids-family/','/my-sk8/','/join/','/advertise.html'];
  for (const route of routes) {
    await navigate(route);
    await waitFor("Boolean(document.querySelector('.site-header'))",'header on '+route);
    const v=await evaluate(`(() => ({
      title:document.title, heading:document.querySelector('main h1')?.textContent || '',
      width:innerWidth, scrollWidth:document.documentElement.scrollWidth,
      clientWidth:document.documentElement.clientWidth,
      style:!!document.querySelector('link[data-sitewide-ux]'),
      explore:!!document.querySelector('#main-nav a[href="/around-sk8/"]'),
      searchIcon:!!document.querySelector('.global-search-toggle .sk8-search-glass'),
      anySearchSvg:document.querySelectorAll('.global-search-utility svg').length,
      active:document.querySelector('#main-nav [aria-current="page"]')?.getAttribute('href')||''
    }))()`);
    check('Mobile '+route+' has one consistent real header and readable width',
      v.style && v.explore && v.searchIcon && !v.anySearchSvg &&
      v.scrollWidth <= v.clientWidth+2,
      JSON.stringify(v));
    if(['/search/','/whats-on/','/guides/','/cheadle/'].includes(route))
      await screenshot('mobile-'+route.replace(/[^a-z0-9]+/gi,'-')+'.png');
    if(route==='/cheadle/'){
      check('Place hub marks Explore SK8 as active',
        v.active==='/around-sk8/',JSON.stringify({active:v.active}));
    }
  }

  await navigate('/guides/');
  const guide=await evaluate(`(() => ({
    subscriberHelp:!!document.querySelector('.sitewide-guide-disclosure:not([open])'),
    guideTitle:document.querySelector('.page-hero h1')?.textContent.trim(),
    familyRoute:!!document.querySelector('.guide-finder-board a.guide-finder-cell[href="/kids-family/"]'),
    consentHeight:document.querySelector('.privacy-choices:not([hidden])')?.getBoundingClientRect().height||0,
    equalConsent:!!document.querySelector('.privacy-choices [data-consent-all]') && !!document.querySelector('.privacy-choices [data-consent-none]'),
    futureClosed:!!document.querySelector('.sitewide-developing:not([open])'),
    available:document.querySelectorAll('.guide-grid > article.guide-card').length,
    currentIds:[...document.querySelectorAll('.guide-grid > article.guide-card')].map(el=>el.id),
    futureIds:[...document.querySelectorAll('.sitewide-developing .guide-card')].map(el=>el.id),
    futureHidden:[...document.querySelectorAll('.sitewide-developing .guide-card')].every(el=>!el.checkVisibility({contentVisibilityAuto:true,checkOpacity:true,checkVisibilityCSS:true})),
    launched:!!document.querySelector('.secrets-guide-card'),
    secretsVisible:!!document.querySelector('.guide-grid > #secrets .guide-status')?.getClientRects().length,
    secretsStatus:document.querySelector('.guide-grid > #secrets')?.innerText||'',
    samplerLinks:[...document.querySelectorAll('.guide-grid > #secrets .secrets-promo-button')].map(a=>({href:a.href,visible:!!a.getClientRects().length})),
    status:document.querySelector('main')?.textContent.includes('Updated 17 October 2026'),
    countRemoved:!document.querySelector('main')?.textContent.includes('40 activities ·')
  }))()`);
  const currentGuideIds=guide.launched?['secrets','free-cheap','52-adventures','halloween','summer']:['free-cheap','52-adventures','halloween','summer'];
  const futureGuideIds=guide.launched?['getting-around']:['secrets','getting-around'];
  check('Guides prioritises the exact available shelf before optional future items',
    guide.subscriberHelp && guide.futureClosed && guide.futureHidden && guide.available===currentGuideIds.length &&
    JSON.stringify(guide.currentIds)===JSON.stringify(currentGuideIds) &&
    JSON.stringify(guide.futureIds)===JSON.stringify(futureGuideIds) &&
    guide.status && guide.countRemoved,JSON.stringify(guide));
  if(guide.launched){
    const canonical='https://secrets-of-sk8.sk8scoop-3277.chatgpt.site/?utm_source=sk8scoop&utm_medium=owned&utm_campaign=secrets_sk8_launch_2027&utm_content=website_guides_card';
    check('Launched Secrets is a visibly available sampler with one exact CTA',
      guide.secretsVisible && guide.secretsStatus.includes('Read four free') && guide.secretsStatus.includes('20 illustrated stories') &&
      !/Coming soon|In development|50 Secrets/i.test(guide.secretsStatus) &&
      guide.samplerLinks.length===1 && guide.samplerLinks[0].visible && guide.samplerLinks[0].href===canonical,JSON.stringify(guide));
  }
  check('Guide finder links to live family ideas rather than unfinished content',
    guide.guideTitle==='Find a useful local guide.' && guide.familyRoute);
  if (guide.consentHeight) {
    check('Guide consent on phones is compact with equal decision choices',
      guide.consentHeight<300 && guide.equalConsent,
      JSON.stringify({height:guide.consentHeight,allowAndReject:guide.equalConsent}));
  }
  await evaluate("document.querySelector('.sitewide-developing summary').click(); true");
  check('Planned guides can still be found without false live promises',
    await evaluate("document.querySelector('.sitewide-developing').open && document.querySelectorAll('.sitewide-developing .guide-card').length==="+futureGuideIds.length+" && [...document.querySelectorAll('.sitewide-developing .guide-card')].every(el=>el.checkVisibility({contentVisibilityAuto:true,checkOpacity:true,checkVisibilityCSS:true}))"));

  await navigate('/search/?q=Gatley');
  await waitFor("document.querySelector('[data-search-status]') && !document.querySelector('[data-search-status]').textContent.includes('Loading')",
    'real search records');
  await evaluate("document.querySelector('[data-search-type=Stories]').click();document.querySelector('[data-search-area=Gatley]').click();true");
  check('Search shows clear-filters recovery after narrowing results',
    await evaluate("!document.querySelector('[data-search-clear-filters]').hidden"));
  await evaluate("document.querySelector('[data-search-clear-filters]').click();true");
  check('Search reset clears both type and area without deleting query',
    await evaluate("document.querySelector('[data-search-clear-filters]').hidden && document.querySelector('[data-search-area=all]').getAttribute('aria-pressed')==='true' && document.querySelector('[data-search-type=all]').getAttribute('aria-pressed')==='true' && new URLSearchParams(location.search).get('q')==='Gatley'"));

  // Use a currently checked event from the actual data rather than a hardcoded
  // stale calendar event; no fake search input or external booking submitted.
  const pick=await evaluate(`(async()=>{
    const list=await fetch('/data/events.json',{cache:'no-store'}).then(r=>r.json());
    const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    const viable=list.filter(e=>e.status==='verified' && e.id && String(e.date||'')>=today);
    const item=viable[0]||list.find(e=>e.status==='verified' && e.id);
    return item?{id:item.id,title:item.title,date:item.date,slug:item.seo?.slug||''}:null;
  })()`);
  check('Verified source contains a real event for search QA',Boolean(pick));
  await navigate('/search/?q='+encodeURIComponent(pick.title));
  const eventSlug=/^[a-z0-9-]+$/.test(pick.slug) ? pick.slug : '';
  const eventHref=eventSlug ? '/whats-on/events/'+eventSlug+'/' : '/whats-on/?event='+encodeURIComponent(pick.id);
  const exactLink=JSON.stringify(eventHref);
  await waitFor("Boolean([...document.querySelectorAll('.search-result-card a')].find(a => a.getAttribute('href')==="+exactLink+"))",
    'current verified event deep-link');
  check('Search event routes to exact SK8 details before external booking',
    await evaluate("Boolean([...document.querySelectorAll('.search-result-card a')].find(a=>a.getAttribute('href')==="+exactLink+"))"));
  await navigate(eventHref);
  if (eventSlug) {
    const leafMatches="(() => { const h=document.querySelector('main h1'); const script=document.querySelector('#sk8-single-event-schema'); let event; try { event=JSON.parse(script?.textContent||'null'); } catch { return false; } return h?.textContent?.trim()==="+JSON.stringify(pick.title)+" && event?.['@type']==='Event' && event?.name==="+JSON.stringify(pick.title)+" && String(event?.startDate||'').slice(0,10)==="+JSON.stringify(pick.date)+"; })()";
    await waitFor(leafMatches,'search result leads to matching event leaf and date');
    check('Search event detail leaf has matching title, date and Event schema',await evaluate(leafMatches));
  } else {
    const eventFound="Boolean([...document.querySelectorAll('[data-event-id]')].find(e=>e.dataset.eventId==="+JSON.stringify(pick.id)+"||e.dataset.seriesId==="+JSON.stringify(pick.id)+"))";
    await waitFor(eventFound,'search result leads to matching calendar card');
    check('Search event detail calendar route identifies the correct event',await evaluate(eventFound));
  }
  await screenshot('mobile-search-verified.png');

  // Validate real static event leaf pages against the same checked event feed.
  // No external booking, email submission or payment is triggered by this QA.
  const pilotEvents=[
    ['cheadle-library-christmas-craft-night-2026-11-12',
      '/whats-on/events/cheadle-library-christmas-craft-night-2026/', '2026-11-12'],
    ['lum-head-2027-intake-open-day-2026-11-19',
      '/whats-on/events/lum-head-gatley-nursery-reception-open-day-2026/', '2026-11-19']
  ];
  // One-off events must drop out of live calendars after their date, while historical
  // article pages may remain. Only current events can be required in the active feed.
  const todayUK=await evaluate("new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date())");
  const activePilotEvents=pilotEvents.filter(([,route,date])=>date>=todayUK);
  for (const [eventId,route] of activePilotEvents) {
    await navigate(route);
    await waitFor("Boolean(document.querySelector('[data-sk8-event-actions] .my-sk8-save'))",
      'local save and plan controls on '+route);
    const pageInfo=await evaluate(`(async()=>{
      const source=await fetch('/data/events.json',{cache:'no-store'}).then(r=>r.json());
      const event=source.find(e=>e.id===${JSON.stringify(eventId)});
      const schema=JSON.parse(document.querySelector('#sk8-single-event-schema')?.textContent||'{}');
      const article=document.querySelector('.event-leaf-article');
      return {
        sourcePresent:!!event,bodyId:document.body.dataset.sk8EventId,
        title:document.querySelector('h1')?.textContent.trim(),
        titleCount:document.querySelectorAll('h1').length,
        schemaType:schema['@type'],schemaName:schema.name,
        date:schema.startDate,dateSource:event?.date,
        venue:schema.location?.name,address:schema.location?.address,
        ownCanonical:document.querySelector('link[rel="canonical"]')?.getAttribute('href'),
        sourceVisible:article?.textContent.includes(event?.cost),
        officialHref:document.querySelector('[data-event-primary]')?.getAttribute('href'),
        actions:document.querySelectorAll('[data-sk8-event-actions] .my-sk8-action').length,
        sourceActions:window.SK8_EVENT_DATA?.length,
        eventArtwork:article?.querySelectorAll('img').length,
        viewport:document.documentElement.clientWidth,
        scrollWidth:document.documentElement.scrollWidth
      };
    })()`);
    check('Full verified event leaf content, address and self-canonical: '+eventId,
      pageInfo.sourcePresent && pageInfo.bodyId===eventId &&
      pageInfo.titleCount===1 && pageInfo.title===pageInfo.schemaName &&
      pageInfo.schemaType==='Event' &&
      pageInfo.date?.startsWith(pageInfo.dateSource+'T') &&
      pageInfo.address?.addressCountry==='GB' &&
      Boolean(pageInfo.address?.streetAddress)&&Boolean(pageInfo.address?.postalCode) &&
      pageInfo.ownCanonical==='https://www.sk8scoop.com'+route &&
      pageInfo.sourceVisible && pageInfo.officialHref?.startsWith('https://www.stockport.gov.uk/events/') &&
      pageInfo.actions>=4 && pageInfo.sourceActions===1 &&
      pageInfo.eventArtwork===0 && pageInfo.scrollWidth<=pageInfo.viewport+2,
      JSON.stringify(pageInfo));
    await screenshot('mobile-event-'+eventId+'.png');
  }
  if (activePilotEvents.some(([id])=>id==='cheadle-library-christmas-craft-night-2026-11-12')) {
    await navigate('/search/?q=Christmas+Craft+Night');
    await waitFor("Boolean(document.querySelector('.search-result-card a[href*=christmas-craft-night]'))",
      'source-checked upcoming event page appears in search');
    check('Search links directly to the eligible event page',
      await evaluate("Boolean(document.querySelector('.search-result-card a[href=\"/whats-on/events/cheadle-library-christmas-craft-night-2026/\"]'))"));
  }
  await navigate('/whats-on/');
  await waitFor("Boolean(window.SK8_EVENT_DATA)",'live event data loaded for spotlight expiry checks');
  const activePilotHrefs=activePilotEvents.map(([,route])=>route);
  const spotlightLinks=await evaluate("[...document.querySelectorAll('.whats-on-pilot-pages a[href]')].map(a=>a.getAttribute('href'))");
  check('What’s On shows only date-valid crawlable pilot routes',
    spotlightLinks.length===activePilotHrefs.length &&
    activePilotHrefs.every(href=>spotlightLinks.includes(href)),
    JSON.stringify({todayUK,spotlightLinks,activePilotHrefs}));

  await navigate('/whats-on/?filter=weekend&area=Gatley');
  const compact=await evaluate(`(() => {
    const hero=document.querySelector('.whats-on-compact-hero');
    const filters=document.querySelector('.whats-on-filter-toolbar');
    const h=hero.getBoundingClientRect(),f=filters.getBoundingClientRect();
    return {
      heroHeight:h.height,heroBottom:h.bottom,filtersTop:f.top,
      imageInjected:!!document.querySelector('.whats-on-hero-visual, .whats-on-hero-grid'),
      jumpToListings:!!document.querySelector('.whats-on-page-hero a[href="#current-listings"]'),
      filterCount:document.querySelectorAll('[data-event-filter]').length,
      links:[...document.querySelectorAll('.whats-on-header-links a')].map(a=>a.getAttribute('href')),
      width:document.documentElement.scrollWidth,
      viewport:document.documentElement.clientWidth
    };
  })()`);
  check('What’s On has a compact task-first intro and filters on the first mobile screen',
    compact.heroHeight<265 && compact.filtersTop<400 &&
    compact.filtersTop>=compact.heroBottom-2 &&
    !compact.imageInjected && !compact.jumpToListings &&
    compact.filterCount>=6 && compact.width<=compact.viewport+2,
    JSON.stringify(compact));
  check('My SK8, seasonal club planner and event submission remain reachable without an extra jump button',
    compact.links.includes('/my-sk8/') &&
    (compact.links.includes('../submit-event/')||compact.links.includes('/submit-event/')) &&
    compact.links.every(href=>['/my-sk8/','../submit-event/','/submit-event/','/kids-family/holiday-club-finder/'].includes(href)) &&
    compact.links.length>=2 && compact.links.length<=3);
  const newsletter = await evaluate(`(() => {
    const panel=document.querySelector('#whats-on-newsletter');
    const link=panel?.querySelector('a[href="/join/"]');
    return {visible:!!link?.getClientRects().length,label:link?.textContent.trim() || ''};
  })()`);
  check('What’s On has a visible newsletter invitation to the existing signup page',
    newsletter.visible && newsletter.label === 'Get the free Friday email');
  await screenshot('mobile-whatson-compact.png');
  await waitFor("document.querySelector('[data-whats-on-clear-filters]') && !document.querySelector('[data-whats-on-clear-filters]').hidden",
    'active calendar filters');
  await evaluate("document.querySelector('[data-whats-on-clear-filters]').click();true");
  check('What\'s On reset clears event type and area',
    await evaluate("document.querySelector('[data-event-filter=all]')?.getAttribute('aria-pressed')==='true' && document.querySelector('[data-event-area=all]')?.getAttribute('aria-pressed')==='true' && document.querySelector('[data-whats-on-clear-filters]').hidden"));
  await screenshot('mobile-whatson-reset.png');

  await viewport(1200,800,false);
  await navigate('/guides/');
  const desktop=await evaluate(`(() => ({
    doc:document.documentElement.scrollWidth,client:document.documentElement.clientWidth,
    nav:document.querySelector('#main-nav')?.getBoundingClientRect().width||0,
    header:document.querySelector('.header-row')?.getBoundingClientRect().width||0,
    explore:!!document.querySelector('#main-nav a[href="/around-sk8/"]')
  }))()`);
  check('1200px desktop nav does not create sideways scrolling',
    desktop.doc<=desktop.client+2 && desktop.explore,
    JSON.stringify(desktop));
  await screenshot('desktop-guides-1200.png');
  await viewport(1366,900,false);
  await navigate('/whats-on/');
  const desktopEvents=await evaluate(`(() => ({
    heroHeight:document.querySelector('.whats-on-compact-hero').getBoundingClientRect().height,
    filtersTop:document.querySelector('.whats-on-filter-toolbar').getBoundingClientRect().top,
    imageInjected:!!document.querySelector('.whats-on-hero-visual')
  }))()`);
  check('Desktop What’s On begins with useful filters rather than a big hero',
    desktopEvents.heroHeight<200 && desktopEvents.filtersTop<350 &&
    !desktopEvents.imageInjected,JSON.stringify(desktopEvents));
  await screenshot('desktop-whatson-compact.png');
  await navigate('/search/?q=free');
  await screenshot('desktop-search-1366.png');


  // Issue 24: test the exact polished HTML and the actual narrow layout.
  const editionRoute='/issues/issue-24/';
  const editionSource=await readFile('issues/issue-24/index.html');
  const editionResponse=await fetch(BASE+editionRoute,{cache:'no-store',signal:AbortSignal.timeout(15000)});
  const editionBytes=Buffer.from(await editionResponse.arrayBuffer());
  check('Issue 24 hosted HTML exactly matches the checked-out companion',editionResponse.ok && editionBytes.equals(editionSource));
  for (const [width,height,mobile] of [[320,720,true],[1366,900,false]]) {
    await viewport(width,height,mobile);
    await navigate(editionRoute);
    const edition=await evaluate(`(() => {
      const hero=document.querySelector('.issue-hero');
      const lead=hero?.querySelector('.issue-lead');
      const cta=hero?.querySelector('a[href="#weekend-headlines"]');
      const title=hero?.querySelector('h1');
      const box=e=>{const r=e?.getBoundingClientRect();return r&&[r.left,r.top,r.right,r.bottom,r.width,r.height]};
      const img=hero?.querySelector('img');
      return {
        width:innerWidth,scroll:document.documentElement.scrollWidth,client:document.documentElement.clientWidth,
        heroBackground:hero&&getComputedStyle(hero).backgroundImage,logo:img?.complete&&img?.naturalWidth>0,
        title:box(title),lead:box(lead),cta:box(cta),ctaHref:cta?.getAttribute('href'),
        titleText:title?.textContent,leadText:lead?.textContent,ctaText:cta?.textContent,screenshotHeight:innerHeight,
        firstCards:[...document.querySelectorAll('#weekend-headlines .issue-card')].map(box),
        outline:[...document.querySelectorAll('.issue-main > section')].map(e=>e.id),
        lastCount:document.querySelectorAll('#everything-else li').length
      };
    })()`);
    const [first,second]=edition.firstCards;
    check(width+'px Edition 24 keeps the lead, 44px jump CTA and ordered content readable',
      edition.width===width && edition.scroll<=edition.client+2 && edition.logo &&
      edition.heroBackground?.includes('linear-gradient') &&
      edition.titleText?.includes('Christmas Parade') && edition.leadText?.includes('free Christmas parade') &&
      edition.ctaText==='Main picks' && edition.ctaHref==='#weekend-headlines' &&
      edition.title?.[1]>=0 && edition.title?.[3]<=edition.lead?.[1] &&
      edition.lead?.[3]<=edition.cta?.[1] && edition.cta?.[3]<=edition.screenshotHeight &&
      edition.cta?.[5]>=44 && edition.cta?.[2]<=edition.client+1 &&
      edition.outline.join(',')==='weekend-headlines,sunday-travel,weekend-at-a-glance,guides-and-finders,local-stories,pinboard,weekend-challenge,book-ahead,everything-else,poll' &&
      edition.lastCount===10 && first && second &&
      (mobile ? first[3]<=second[1] : Math.abs(first[1]-second[1])<1 && first[2]<second[0]),
      JSON.stringify(edition));
    await screenshot(width+'-edition-24-companion.png');
  }

  await writeFile('visual-qa/sitewide/results.json',JSON.stringify({
    base:BASE,mode:'read-only-preview',checks:results
  },null,2));
  console.log('Site-wide mobile/desktop preview verification passed: '+results.length+' assertions.');
} finally {
  try { ws?.close(); } catch {}
  try { chrome.kill('SIGTERM'); } catch {}
}
