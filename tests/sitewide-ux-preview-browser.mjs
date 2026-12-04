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
      return {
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
      v.h1InsideFinder && v.h1Count===1 && v.searchHeight>=44 && v.searchTop<height,
      JSON.stringify({h1:v.topTitle,searchTop:v.searchTop}));
    check(width + 'px: no horizontal overflow',
      v.contentWidth <= v.clientWidth + 2,
      JSON.stringify({scrollWidth:v.contentWidth,clientWidth:v.clientWidth}));
    check(width + 'px: newsletter is a compact second-stage invitation',
      v.newsletterPresent && v.heroHeight>100 && v.heroHeight<(mobile ? 560 : 420),
      'height='+v.heroHeight);
    check(width + 'px: checked feed has working direct event links or explicit fallback',
      (v.cards>0 && v.primaryLinks.length===v.cards && v.primaryLinks.every(x=>/^\/whats-on\/(?:\?event=[^&?#]+|events\/[a-z0-9-]+\/)$/.test(x))) ||
      (v.cards===0 && v.fallback), 'cards='+v.cards);
    if (!v.fallback) {
      const expected = width <= 720 ? 2 : 4;
      check(width + 'px: appropriate number of immediately useful highlights',
        v.cards===expected, 'expected '+expected+', found '+v.cards);
    }
    if(width===390 && v.consentHeight) {
      check('Mobile consent does not cover most of the first screen',
        v.consentHeight<300 && v.consentRejectPresent && v.consentAllowPresent,
        'height='+v.consentHeight);
      check('Newsletter is not buried below four full mobile cards',
        v.heroTop<1700, 'heroTop='+v.heroTop);
    }
    await screenshot('homepage-' + width + '.png');
    if(width===390 || width===1366) await fullScreenshot('homepage-full-' + width + '.png');
    console.log('METRICS '+width+' '+JSON.stringify(v));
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
    return {
      categoryNames:[...document.querySelectorAll('[data-explore-grid] .reader-explore-copy strong')]
        .map(x=>x.textContent.trim()),
      headline:document.querySelector('.reader-hero h2')?.textContent.trim(),
      newsletterButton:document.querySelector('.reader-signup button')?.textContent.trim(),
      usefulLine:document.querySelector('.home-newsletter-usefulness')?.textContent.trim(),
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
    homeState.headline==='Good local ideas, every Friday' &&
    homeState.newsletterButton==='Get it free' &&
    homeState.usefulLine.includes('Free things to do'));
  check('Dynamic featured story directs readers to the current weekend finder',
    homeState.featuredHref==='/whats-on/?filter=weekend');
  check('Hero uses the current source artwork with non-destructive vivid contrast',
    homeState.imageGrade.includes('saturate(1.2)') &&
    homeState.illustrationSource.includes('sk8-miniature-hero-hires-v3.png'));
  check('Editorial art fills its intended media frame without generic SVG fallback',
    homeState.thirdArtFit==='cover' &&
    homeState.thirdArtWidth >= homeState.thirdFrameWidth-2 &&
    homeState.articleSvgCount===0);
  await evaluate("localStorage.setItem('sk8_subscriber_recognition_v1',JSON.stringify({version:1,recognised:true,savedAt:new Date().toISOString(),expiresAt:Date.now()+86400000}));true");
  await navigate('/?reader-full-preview=recognised');
  check('Recognised readers open useful guide content directly',
    await evaluate("['/free-cheap-guide/guide/','/52-adventures/guide/'].every(h => [...document.querySelectorAll('.home-resource-guide a[href]')].some(a => a.getAttribute('href') === h))"));
  await evaluate("localStorage.removeItem('sk8_subscriber_recognition_v1');true");
  await navigate('/');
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
    status:document.querySelector('main')?.textContent.includes('Updated 17 October 2026'),
    countRemoved:!document.querySelector('main')?.textContent.includes('40 activities ·')
  }))()`);
  check('Guides prioritises four usable resources before optional future items',
    guide.subscriberHelp && guide.futureClosed && guide.available===4 &&
    guide.status && guide.countRemoved,JSON.stringify(guide));
  check('Guide finder links to live family ideas rather than unfinished content',
    guide.guideTitle==='Find a useful local guide.' && guide.familyRoute);
  if (guide.consentHeight) {
    check('Guide consent on phones is compact with equal decision choices',
      guide.consentHeight<300 && guide.equalConsent,
      JSON.stringify({height:guide.consentHeight,allowAndReject:guide.equalConsent}));
  }
  await evaluate("document.querySelector('.sitewide-developing summary').click(); true");
  check('Planned guides can still be found without false live promises',
    await evaluate("document.querySelector('.sitewide-developing').open && document.querySelectorAll('.sitewide-developing .guide-card').length===2"));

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



  // Homepage resource shelf: inspect the exact source and verify the reader order at three widths.
  const shelfSource=await readFile('index.html');
  const shelfResponse=await fetch(BASE+'/',{cache:'no-store',signal:AbortSignal.timeout(15000)});
  check('Home resource shelf uses exact checked-out HTML',shelfResponse.ok&&(await shelfResponse.text())===shelfSource.toString());
  for (const [width,height,mobile] of [[320,720,true],[390,844,true],[1366,900,false]]) {
    await viewport(width,height,mobile);
    await navigate('/');
    await waitFor("Boolean(document.querySelector('.home-resource-grid'))",'resource shelf at '+width+'px');
    await evaluate("document.querySelector('.home-resources-section').scrollIntoView({block:'start',behavior:'instant'});true");
    await waitFor("!document.querySelector('.home-seasonal-feature') || Boolean(document.querySelector('.home-seasonal-art img')?.naturalWidth)",'seasonal raster artwork at '+width+'px',14000);
    const shelf=await evaluate(`(() => {
      const section=document.querySelector('.home-resources-section');
      const feature=section.querySelector('.home-seasonal-feature');
      const grid=section.querySelector('.home-resource-grid');
      const cards=[...grid.children];
      const box=e=>{const r=e?.getBoundingClientRect();return r&&[r.left,r.top,r.right,r.bottom,r.width,r.height]};
      const cta=feature?.querySelector('.home-seasonal-cta');
      const ctaBox=box(cta);
      const day=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/London',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
      const art=feature?.querySelector('img');
      return {
        scroll:document.documentElement.scrollWidth,width:innerWidth,client:document.documentElement.clientWidth,viewportHeight:innerHeight,
        titles:cards.map(e=>e.querySelector('h3')?.textContent),
        cards:cards.map(box),cover:box(section.querySelector('.reader-latest-cover')),
        currentIssue:cards[0]?.querySelector('.button')?.getAttribute('href'),
        feature:box(feature),heading:box(feature?.querySelector('h3')),
        title:feature?.querySelector('h3')?.textContent,cta:ctaBox,href:cta?.href,
        art:art?.complete&&art?.naturalWidth>0,grid:box(grid),active:day<='2027-01-03'
      };
    })()`);
    const [first,second,third]=shelf.cards;
    check(width+'px homepage resource shelf gives the direct seasonal action priority without crowding existing guides',
      shelf.width===width&&shelf.scroll<=shelf.client+2&&shelf.cards.length===3&&
      /^Issue \d+$/.test(shelf.titles[0])&&shelf.titles[1]==='Free & Cheap Guide'&&shelf.titles[2]==='52 Adventures'&&
      /^\/issues\/issue-\d+\/$/.test(shelf.currentIssue)&&shelf.cover?.[5]<=130&&
      (mobile?first[3]<=second[1]&&second[3]<=third[1]:
        Math.abs(first[1]-second[1])<2&&Math.abs(second[1]-third[1])<2&&first[2]<second[0]&&second[2]<third[0])&&
      (shelf.active?Boolean(shelf.feature&&shelf.title==='Christmas & New Year Guide'&&shelf.art&&
        shelf.feature[3]<=shelf.grid[1]&&shelf.heading?.[3]<=shelf.cta?.[1]&&shelf.cta?.[1]>=0&&
        shelf.cta?.[3]<=shelf.viewportHeight&&shelf.cta?.[5]>=44&&shelf.cta?.[2]<=shelf.client+1&&
        shelf.href==='https://sk8-christmas-guide-2026.sk8scoop-3277.chatgpt.site/'):!shelf.feature),
      JSON.stringify(shelf));
    await screenshot(width+'-home-resource-shelf.png');
  }
  // The six requested homepage cards are the only users of these original assets.
  const categories = ['cheadle','cheadle-hulme','gatley','heald-green','kids-family','outdoors'];
  const homeScript='/assets/homepage-nue.js';
  const homeScriptPreview=await fetch(BASE+homeScript+'?v=home-art-1',{cache:'no-store',signal:AbortSignal.timeout(15000)});
  check('Homepage category hydration uses the exact checked-out script',
    homeScriptPreview.ok&&(await homeScriptPreview.text())===(await readFile('.'+homeScript,'utf8')));
  const assetPairs=await Promise.all(categories.map(async name=>{
    const path='/assets/images/home-local/'+name+'.webp';
    const [expected,response]=await Promise.all([readFile('.'+path),fetch(BASE+path,{cache:'no-store',signal:AbortSignal.timeout(15000)})]);
    const served=Buffer.from(await response.arrayBuffer());
    return { name, bytes:served.length, matches:response.ok&&response.headers.get('content-type')?.includes('image/webp')&&expected.equals(served) };
  }));
  check('All six compressed local illustrations match the checked-out WebP files',
    assetPairs.every(x=>x.matches&&x.bytes<80000)&&assetPairs.reduce((n,x)=>n+x.bytes,0)<350000,
    JSON.stringify(assetPairs));
  for (const [width,height,mobile] of [[320,780,true],[390,844,true],[1366,900,false]]) {
    await viewport(width,height,mobile);
    await navigate('/?illustrated-home-qa='+width);
    await waitFor("Boolean(document.querySelector('[data-explore-grid] a[data-home-local-art]'))",'two illustrated category covers on homepage');
    await evaluate("document.querySelector('#your-area').scrollIntoView({block:'start',behavior:'instant'});true");
    await waitFor("[...document.querySelectorAll('#your-area img.home-local-art')].every(img=>img.complete&&img.naturalWidth>0)",'four village illustrations at '+width);
    await screenshot(width+'-home-locality-illustrations.png');
    await evaluate("document.querySelector('[data-explore-grid]').scrollIntoView({block:'start',behavior:'instant'});true");
    await waitFor("[...document.querySelectorAll('[data-explore-grid] img.home-local-art')].every(img=>img.complete&&img.naturalWidth>0)",'two illustrated category covers at '+width);
    const artwork=await evaluate(`(() => {
      const titles=['Cheadle','Cheadle Hulme','Gatley','Heald Green','Kids & Family','Outdoors'];
      const path=['/cheadle/','/cheadle-hulme/','/gatley/','/heald-green/','/kids-family/','/outdoors/'];
      const cards=[...document.querySelectorAll('#your-area .home-locality-links a,[data-explore-grid] a[data-home-local-art]')];
      const w=document.documentElement.clientWidth;
      return {fits:document.documentElement.scrollWidth<=w+1,
       cards:cards.map((a,i)=>{
        const art=a.querySelector('img.home-local-art'), label=a.querySelector(i<4?'span':'.reader-explore-copy strong');
        const r=a.getBoundingClientRect(),pageArt=art.getBoundingClientRect(),text=label.getBoundingClientRect();
        return { matches:a.getAttribute('href')===path[i]&&label.textContent.trim()===titles[i],
         shown:art.complete&&art.naturalWidth>300&&art.getAttribute('alt')===''&&art.loading==='lazy'&&art.currentSrc.includes('/home-local/'),
         usable:r.height>=100 && r.left>=0 && r.right<=w+1 && pageArt.width>=100&&pageArt.height>=90&&getComputedStyle(art).objectFit==='cover',
         clear:text.height>=12 && text.left>=r.left && text.right<=r.right+1 && (i<4?pageArt.bottom<=text.top+1:pageArt.bottom<=text.top+1||pageArt.right<=text.left+1) };
       })
      };
    })()`);
    check(width+'px: all six linked illustrations decode, have readable independent labels and fit the viewport',
      artwork.fits&&artwork.cards.length===6&&artwork.cards.every(x=>x.matches&&x.shown&&x.usable&&x.clear),
      JSON.stringify(artwork));
    await screenshot(width+'-home-category-illustrations.png');
  }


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
