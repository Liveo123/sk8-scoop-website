import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const read = p => fs.readFileSync(path.join(root,p),'utf8');
const fail = message => { throw new Error(message); };
const expect = (condition, message) => { if (!condition) fail(message); };
const contains = (file, text) => expect(read(file).includes(text), `${file} missing: ${text}`);
const excludes = (file, text) => expect(!read(file).includes(text), `${file} must not contain: ${text}`);

// Production NUE architecture.
expect(fs.existsSync(path.join(root,'assets/nue.css')), 'assets/nue.css is missing');
expect(!fs.existsSync(path.join(root,'assets/nue-preview.css')), 'legacy assets/nue-preview.css still exists');
const walk = dir => fs.readdirSync(dir,{withFileTypes:true}).flatMap(entry => {
  const rel = path.relative(root,path.join(dir,entry.name));
  if (rel.startsWith('.git')) return [];
  return entry.isDirectory() ? walk(path.join(dir,entry.name)) : [rel];
});
for (const file of walk(root).filter(file => /\.(html|js|css)$/.test(file))) {
  excludes(file,'nue-preview.css');
}
contains('assets/config.js','nue-analytics.js');
contains('assets/config.js','nue-links.js');
contains('assets/config.js',"sk8SecondaryDesign = 'production'");

// Indexable launched reader destinations.
const indexablePages = [
  'whats-on/index.html','food-drink/index.html','kids-family/index.html','outdoors/index.html',
  'local-history/index.html','planning/index.html','updates/index.html','around-sk8/index.html'
];
for (const file of indexablePages) excludes(file,'noindex');
excludes('robots.txt','Disallow: /whats-on/');
contains('robots.txt','Sitemap: https://www.sk8scoop.com/sitemap.xml');
for (const route of ['/whats-on/','/food-drink/','/kids-family/','/outdoors/','/local-history/','/planning/','/updates/','/around-sk8/']) {
  contains('sitemap.xml',`https://www.sk8scoop.com${route}`);
  contains('sitemap.html',`href="${route.replace(/^\//,'')}"`);
}

// What’s On usefulness and search structure.
contains('whats-on/index.html','data-event-area="Cheadle"');
contains('whats-on/index.html','data-event-area="Cheadle Hulme"');
contains('whats-on/index.html','data-event-area="Gatley"');
contains('whats-on/index.html','data-event-area="Heald Green"');
contains('whats-on/index.html','data-event-filter="today"');
contains('whats-on/index.html','data-event-filter="week"');
contains('whats-on/index.html','"@type":"CollectionPage"');
excludes('assets/whats-on.js', "sk8-event-list-schema");
excludes('assets/whats-on.js', "'@type': 'Event'");
contains('whats-on/index.html','whats-on-pilot-pages');
contains('assets/whats-on.js','activeArea');
contains('assets/whats-on.js','event_detail_click');

// Homepage proposition experiment.
contains('index.html','data-experiment="homepage-utility-promise-v1"');
// Reader-first successor: utility and source-checked events precede the
// email acquisition hero, while the weekly flagship remains available.
contains('index.html','<h1 id="reader-first-heading">Your weekend, sorted.</h1>');
contains('index.html','<h2>Good local ideas. Every Friday.</h2>');
const homeSignupSection = read('index.html').match(/<section class="reader-hero reader-hero-photo"[^>]*>([\s\S]*?)<\/section>/)?.[1] || '';
expect(homeSignupSection.includes('Local events, free ideas and useful news') && homeSignupSection.includes('Free, every Friday.'), 'Newsletter promise must be clear within its own signup section');
const heroSignupForm = homeSignupSection.match(/<form class="reader-signup"[^>]*>[\s\S]*?<\/form>/)?.[0] || '';
expect(heroSignupForm.includes('action="https://assets.mailerlite.com/jsonp/2462354/forms/193724501149615325/subscribe"') && heroSignupForm.includes('method="post"') && heroSignupForm.includes('data-signup-form') && heroSignupForm.includes('data-form-position="hero"'), 'Exact protected homepage signup form contract');
expect(/<input\b[^>]*type="email"[^>]*name="fields\[email\]"[^>]*required[^>]*>/.test(heroSignupForm) && heroSignupForm.includes('type="submit">Get it free</button>'), 'Required email and clear submit action must remain');
contains('assets/config.js',"/assets/signup-protection.js");
contains('assets/signup-protection.js','cf-turnstile-response');
contains('assets/homepage-nue.js','No spam. Unsubscribe any time.');
contains('index.html','Get it free');
expect(read('index.html').indexOf('class="section reader-first-discovery"') <
  read('index.html').indexOf('class="reader-hero reader-hero-photo"'),
  'Reader-first discovery must precede the newsletter conversion hero');

// Current visual-refresh contracts.
contains('index.html','home-resource-adventures');
contains('index.html','52 Adventures collage showing local outings, events, food, outdoors and discovery ideas');
expect(fs.existsSync(path.join(root,'assets/images/52-adventures-guide-logo.webp')), '52 Adventures fallback logo asset is missing');
const adventureLogo = 'https://res.cloudinary.com/gocq00bt/image/upload/f_auto,q_auto,w_900/v1791279264/sk8-scoop/52-adventures/52-adventures-guide-logo-official.png';
for (const file of ['index.html','guides/index.html','52-adventures/index.html','52-adventures/guide/index.html','52-adventures/success/index.html']) {
  contains(file,adventureLogo);
  if (file === 'index.html') {
    const adventureImage = Array.from(read(file).matchAll(/<img\b[^>]+>/g), m => m[0]).filter(tag => tag.includes('52 Adventures collage showing local outings'));
    expect(adventureImage.length === 1 && adventureImage[0].includes('src=\"' + adventureLogo + '\"') && !adventureImage[0].includes('data:image/webp;base64'), 'Homepage 52 Adventures logo must use the exact Cloudinary image, not inline data');
  } else excludes(file,'data:image/webp;base64');
}
// Approved homepage archive photos are a separate editorial use, with provenance
// and an explicit current payload ceiling; the 52 Adventures logo remains external.
const homepagePhotoHtml = read('index.html');
const embeddedArchiveSrc = [...homepagePhotoHtml.matchAll(/data:image\/webp;base64,[A-Za-z0-9+/=]+/g)].map(m => m[0]);
const creditedArchivePhotos = [...homepagePhotoHtml.matchAll(/<img\b[^>]+src="(data:image\/webp;base64,[A-Za-z0-9+/=]+)"[^>]+>\s*<figcaption>([^]*?)<\/figcaption>/g)];
expect(embeddedArchiveSrc.length === creditedArchivePhotos.length, 'Every inline homepage WebP must be an immediately credited archive photo');
expect(embeddedArchiveSrc.reduce((sum, src) => sum + src.length, 0) <= 588886, 'Homepage inline archive image payload exceeds approved 588886-character ceiling');
for (const [,src,credit] of creditedArchivePhotos) {
  expect(credit.includes('(archive photograph)') && credit.includes('Resized for web') && /href="https:\/\/commons\.wikimedia\.org\/wiki\/File:[^"]+"/.test(credit) && /href="https:\/\/creativecommons\.org\/licenses\/by-sa\/(?:2\.0|4\.0)\/"/.test(credit), 'Every inline archive photo needs its archive label, adaptation note, source and licence');
}
// The newly approved real venue photo is local and must remain independently credited.
const exterior = homepagePhotoHtml.match(/<img\b[^>]+src="\/assets\/images\/bramall-hall-2021-gary-bealr\.webp"[^>]+>\s*<figcaption>([^]*?)<\/figcaption>/);
expect(exterior && exterior[1].includes('Gary Bealr') && exterior[1].includes('November 2021') && exterior[1].includes('(archive photograph)') && exterior[1].includes('Resized for web') && exterior[1].includes('creativecommons.org/licenses/by-sa/4.0/') && exterior[1].includes('commons.wikimedia.org/wiki/File:Bramhall_-_Bramall_Hall_-_20211121111258.jpg'), 'Homepage venue photo must be credited, dated archive photography');
expect(fs.existsSync(path.join(root,'assets/images/bramall-hall-2021-gary-bealr.webp')), 'Bramall venue photograph missing');
excludes('whats-on/index.html','id="edition-bramall-photo"');
contains('52-adventures/index.html','id="a52-legibility-v1"');
contains('52-adventures/guide/index.html','id="a52-legibility-v1"');
// SEO hygiene contracts.
contains('52-adventures/index.html','property="og:title" content="52 Adventures | SK8 Scoop"');
contains('52-adventures/index.html','"@type":"WebPage"');
contains('free-cheap-guide/index.html','property="og:title" content="Free &amp; Cheap Guide | SK8 Scoop"');
contains('free-cheap-guide/index.html','"@type":"WebPage"');
contains('privacy.html','rel="canonical" href="https://www.sk8scoop.com/privacy"');
contains('terms.html','rel="canonical" href="https://www.sk8scoop.com/terms"');
contains('sitemap.xml','https://www.sk8scoop.com/52-adventures/</loc><lastmod>2026-09-26</lastmod>');
contains('sitemap.xml','https://www.sk8scoop.com/free-cheap-guide/</loc><lastmod>2026-09-30</lastmod>');
contains('sitemap.xml','https://www.sk8scoop.com/guides/</loc><lastmod>2026-10-23</lastmod>');
const publishedIssueMatch = read('assets/config.js').match(/issuesPublished:\s*(\d+)/);
expect(Boolean(publishedIssueMatch), 'assets/config.js is missing the published issue count');
const publishedIssueCount = Number(publishedIssueMatch?.[1] || 0);
const archiveSpecial=/currentIssue:\s*\{\s*number:\s*null/.test(read('assets/config.js'));
contains('archive.html',archiveSpecial ? `Browse ${publishedIssueCount} numbered SK8 Scoop issues` : `Browse all ${publishedIssueCount} published SK8 Scoop issues`);

// Halloween indexing contracts.
contains('halloween-half-term-guide/index.html','rel="canonical" href="https://www.sk8scoop.com/halloween-half-term-guide/"');
contains('halloween-half-term-guide/index.html','property="og:title"');
contains('halloween-half-term-guide/guide/index.html','name="robots" content="noindex,follow"');
contains('sitemap.xml','https://www.sk8scoop.com/halloween-half-term-guide/</loc><lastmod>2026-09-29</lastmod>');
contains('sitemap.html','href="halloween-half-term-guide/"');
contains('guides/index.html','id="halloween"');
contains('guides/index.html','Halloween &amp; Half-Term Family Guide 2026');
contains('guides/index.html','href="../halloween-half-term-guide/"'); // Halloween guide appears on Guides hub

contains('latest/index.html','/assets/latest-polish.css');
expect(read('latest/index.html').includes('latest-issue-mosaic') || read('latest/index.html').includes('Read, then explore SK8'),'Latest page preserves a clearly labelled visual/source route panel');
contains('latest/index.html','latest-feature-card');
const currentIssueMatch = read('assets/config.js').match(/currentIssue:\s*\{\s*number:\s*(\d+|null)/);
expect(Boolean(currentIssueMatch), 'assets/config.js is missing currentIssue.number');
const specialEdition = currentIssueMatch[1]==='null';
const currentIssueNumber = specialEdition ? null : Number(currentIssueMatch[1]);
const specialReceipt = specialEdition ? JSON.parse(read('data/newsletter-edition-receipt.json')) : null;
const latestReceipt = specialEdition ? specialReceipt.records.find(x=>x.key===specialReceipt.latest_key) : null;
expect(!specialEdition || latestReceipt && read('assets/config.js').includes(latestReceipt.route) && read('assets/config.js').includes(latestReceipt.iso),'Exact special edition receipt and companion required');
contains('latest/index.html',specialEdition ? latestReceipt.label : `Issue ${currentIssueNumber}`);
expect(read('latest/index.html').includes('/planning/') || read('latest/index.html').includes('/updates/'), 'Latest issue requires at least one actionable planning or local-updates route');
contains('latest/index.html','/local-history/');
excludes('assets/latest-polish.css','NEXT FRIDAY');
const latestHtml = read('latest/index.html');
expect((latestHtml.match(/<section\b/g) || []).length === (latestHtml.match(/<\/section>/g) || []).length, 'latest/index.html has unbalanced section tags');
contains('advertise.html','ad-simple-grid');
contains('assets/advertise-rework-oct8.css','.ad-premium-grid');

// Current advertiser offer and backend contract, approved 8 October 2026.
contains('advertise.html','Show local readers <em>what you offer</em>');
contains('advertise.html','882 active SK8 email subscribers');
contains('advertise.html','group, checked 30 December 2026');
contains('advertise.html','List size, not a guarantee of advert views, clicks or sales.');
contains('advertise.html','assets/advertise-clarity-oct9.css');
contains('advertise.html','ad-hero-quick-grid');
contains('advertise.html','ad-sk8-map-backdrop');
contains('assets/advertise-concrete-offer.css','data:image/webp;base64,');
// Removed external SVG checks: browser renders local inline WebP, consistent with no-SVG rule.
// Removed external SVG checks: browser renders local inline WebP, consistent with no-SVG rule.
// Removed external SVG checks: browser renders local inline WebP, consistent with no-SVG rule.
contains('assets/advertise-concrete-offer.css','#products .ad-simple-card.ad-simple-featured');
excludes('advertise.html','ad-newsletter-backdrop');
contains('advertise.html','Guide card · £28');
contains('advertise.html','Newsletter advert · £35');
contains('advertise.html','Guide + newsletter · £60');
contains('advertise.html','Guide section sponsor · £96');
contains('advertise.html','Main Guide sponsor · £125');
for (const key of ['starter_newsletter','guide_card','guide_bundle','guide_section','guide_main']) {
  contains('advertise.html',`value="${key}"`);
  contains('worker.js',`'${key}'`);
  contains('functions/api/advertiser-enquiry.js',`'${key}'`);
}
for (const obsolete of ['£40','£75','Guide section sponsor · £110','Main Guide sponsor · £150','Who it is for','Clicks matter. Business outcomes matter more.','halloween_guide"']) excludes('advertise.html',obsolete);
contains('advertise.html','data-guide-choice-wrap');
contains('advertise.html','ad-example-only');
contains('advertise.html','name="artwork_option"');
contains('advertise.html','/advertise/example/');
contains('advertise/example/index.html','FICTIONAL BUSINESS');
contains('advertise.html','ad-policy-short');
contains('advertise.html','ad-help-grid');
contains('advertise.html','assets/advertise-rework-oct8.css');
contains('advertise.html','data-experiment="advertiser-local-hero-v2"');
const adHtml = read('advertise.html');
expect((adHtml.match(/<section\b/g) || []).length === (adHtml.match(/<\/section>/g) || []).length,'advertise.html has balanced sections');
expect(adHtml.indexOf('id="products"') < adHtml.indexOf('id="campaign-enquiry"') && adHtml.indexOf('id="campaign-enquiry"') < adHtml.indexOf('id="what-you-buy"'),'Price, enquiry, sample order maintained');
contains('worker-business-v2.js','guide_section: 9600');
contains('worker-business-v2.js','guide_main: 12500');
contains('worker-business-v2.js',"2026-10-v3");
// Older route keys remain accepted only for earlier approved enquiries/payments.
contains('worker.js',"'halloween_guide'");
contains('worker.js',"'halloween_combo'");
contains('worker.js',"'temp_test'");
contains('worker.js',"'temp_grow'");

// Public input form contracts, checked without creating production records.
contains('submit/index.html','action="/api/reader-submission"');
contains('submit/index.html','name="privacy_confirmed"');
contains('worker.js',"url.pathname === '/api/reader-submission'");
contains('contact/index.html','data-form-kind="contact-message"');
contains('contact/index.html','assets/formspark-contact.js');
contains('assets/config.js','https://submit-form.com/X3MWnWHXI');
contains('submit-event/index.html','action="/api/submit-event"');
contains('worker.js',"url.pathname === '/api/submit-event'");
contains('advertise.html','action="/api/advertiser-enquiry"');
for (const field of ['contact_name','website','preferred_date','advert_copy']) {
  const adField = read('advertise.html').match(new RegExp('<(?:input|textarea)[^>]*name="'+field+'"[^>]*>'));
  expect(adField && !adField[0].includes('required'), 'Advertiser first-stage field should be optional: '+field);
}
contains('worker.js',"const required = ['business_name', 'email', 'package', 'terms_accepted']");
contains('functions/api/advertiser-enquiry.js',"const required=['business_name','email','package','terms_accepted']");
contains('worker.js',"d.preferred_date || 'To be agreed'");
contains('functions/api/advertiser-enquiry.js',"d.preferred_date||'To be agreed'");

contains('worker.js',"url.pathname === '/api/advertiser-enquiry'");

// Subscriber-aware header actions must stay consistent across the whole site.
contains('assets/site.js',"const subscriberKey='sk8_subscriber_recognition_v1'");
contains('assets/site.js',"latest.className='button reader-nav-latest'");
contains('assets/site.js',"latest.textContent='Latest issue'");
contains('assets/site.js',"latest.href='/latest'");
contains('assets/site.js',"nav.insertBefore(latest,navMore)");
contains('assets/site.js',"['What’s New','/whats-new/']");
contains('assets/site.js',"['Pocket Diary','/whats-on/calendar/']");
contains('assets/site.js',"['Friday Puzzle','/weekly-challenge/']");
contains('assets/site.js',"joinButton.textContent='Join free'");
excludes('assets/site.js',"['Join','/join/']");
contains('assets/styles.css','.nav .reader-nav-latest{');
contains('assets/styles.css','.nav .reader-nav-join{');
contains('assets/styles.css','@media(max-width:1359px){');
contains('assets/styles.css','background:#f8791b!important');

// Global navigation contract: adding My SK8 must not silently remove established reader routes.
for (const navEntry of [
  "['Home','/']",
  "['What’s On','/whats-on/']",
  "['My SK8','/my-sk8/']",
  "['Guides','/guides/']",
  "['Where to start','/start/']",
  "['Submit','/submit/']",
  "['Contact','/contact/']",
  "['Advertise','/advertise.html']"
]) {
  contains('assets/site.js',navEntry);
}

// Connected experience measurement.
for (const eventName of ['join_page_visit','where_to_start_page_visit','reader_submission_page_visit','contact_page_visit','food_drink_page_visit','kids_family_page_visit','outdoors_page_visit','local_history_page_visit','planning_page_visit','useful_updates_page_visit','around_sk8_page_visit','nue_continuation']) {
  contains('assets/nue-analytics.js',eventName);
}

// Rights-cleared local photography added with visible attribution.
contains('assets/nue-links.js','john-millington-cc-david-dixon.jpg');
contains('assets/nue-links.js','Photo: David Dixon / Geograph, CC BY-SA 2.0');
contains('assets/nue-links.js','abney-hall-cc-benjamin-shaw.jpg');
contains('assets/nue-links.js','Photo: Benjamin Shaw, CC BY-SA 4.0');

// Search & Discovery contract: every curated internal search result must resolve to a repository route.
expect(fs.existsSync(path.join(root,'search/index.html')), 'search/index.html is missing');
expect(fs.existsSync(path.join(root,'assets/search.js')), 'assets/search.js is missing');
const discovery = JSON.parse(read('data/discovery.json'));
expect(Array.isArray(discovery.records), 'data/discovery.json records must be an array');
for (const record of discovery.records) {
  if (!String(record.href || '').startsWith('/')) continue;
  const route = String(record.href).split(/[?#]/)[0];
  let rel;
  if (route === '/') rel = 'index.html';
  else if (route.endsWith('/')) rel = `${route.replace(/^\//,'')}index.html`;
  else rel = route.replace(/^\//,'');
  expect(fs.existsSync(path.join(root,rel)), `Discovery record ${record.id || record.title} points to missing route: ${record.href}`);
}

// Newsletter archive extraction: selected articles only, never wholesale archive indexing.
const selectedArchiveRecords = [
  ['gatley-shouter','/local-history/gatley-shouter/'],
  ['cheadle-station-cheshire-line-tavern','/local-history/cheadle-station-cheshire-line-tavern/'],
  ['heald-green-mercury-frog','/local-history/heald-green-mercury-frog/'],
  ['heald-green-east','/planning/heald-green-east/'],
  ['secondary-school-applications-2027','/kids-family/secondary-school-applications-2027/'],
  ['cheadle-eco-park','/planning/cheadle-eco-park/']
];
for (const [id,href] of selectedArchiveRecords) {
  const record = discovery.records.find(item => item.id === id);
  expect(record, `Missing newsletter archive discovery record: ${id}`);
  expect(record.href === href, `${id} has unexpected discovery href: ${record.href}`);
}
const schoolRecord = discovery.records.find(item => item.id === 'secondary-school-applications-2027');
expect(schoolRecord.expires === '2026-10-31', 'School application guide must expire from current search after 31 October 2026');
for (const area of ['Cheadle','Cheadle Hulme','Gatley','Heald Green']) {
  expect((schoolRecord.areas || []).includes(area), `School application guide missing area search coverage: ${area}`);
}
contains('local-history/index.html','/local-history/gatley-shouter/');
contains('local-history/index.html','/local-history/cheadle-station-cheshire-line-tavern/');
contains('local-history/index.html','/local-history/heald-green-mercury-frog/');
contains('planning/index.html','/planning/heald-green-east/');
contains('planning/index.html','/planning/cheadle-eco-park/');
contains('kids-family/index.html','/kids-family/secondary-school-applications-2027/');
for (const file of [
  'local-history/gatley-shouter/index.html',
  'local-history/cheadle-station-cheshire-line-tavern/index.html',
  'local-history/heald-green-mercury-frog/index.html',
  'planning/heald-green-east/index.html',
  'planning/cheadle-eco-park/index.html',
  'kids-family/secondary-school-applications-2027/index.html'
]) {
  excludes(file,'storage.mlcdn.com');
}

// Global header search: one reusable utility, no second search engine.
expect(fs.existsSync(path.join(root,'assets/global-search.js')), 'assets/global-search.js is missing');
expect(fs.existsSync(path.join(root,'assets/global-search.css')), 'assets/global-search.css is missing');
contains('assets/config.js','/assets/global-search.css');
contains('assets/config.js','/assets/global-search.js');
contains('assets/config.js','20270101-unified1');
contains('assets/site.js','20270101-unified1');
expect(fs.existsSync(path.join(root,'assets/sk8-unified-ux.css')), 'unified nav stylesheet missing');
contains('assets/site.js',"(max-width:1020px)");
contains('assets/sk8-unified-ux.css','@media(max-width:1020px)');
contains('assets/global-search.js',"form.action = '/search/'");
contains('assets/global-search.js','header_search_open');
contains('assets/global-search.js','header_search_submit');
contains('assets/global-search.js','query_length: queryLength');
contains('assets/global-search.js',"event.key !== '/'");
contains('assets/global-search.js',"'(min-width: 1021px)'");
contains('assets/global-search.js',"'(min-width: 1450px), (min-width: 821px) and (max-width: 1359px)'");
contains('assets/global-search.css','@media(min-width:1360px)');
contains('assets/global-search.css','@media(min-width:1450px)');
contains('assets/global-search.css','@media(min-width:821px) and (max-width:1359px)');
contains('assets/global-search.css','@media(max-width:820px)');
contains('assets/global-search.css','width:min(1340px,calc(100% - 16px))');
contains('assets/global-search.css','.global-search-form:focus-within');
excludes('assets/global-search.js','query_text');
contains('assets/search.js','hasEnoughQueryCoverage');
contains('assets/search.js','minimumMatches = terms.length === 1 ? 1 : Math.ceil(terms.length * 0.6)');

// Website Harvest release gate.
// The public currentIssue cannot advance without a disposition for the final published issue.
// This deliberately checks the FINAL issue record, so late-added stories cannot bypass the website handoff.
{
  const harvestPath = 'data/website-harvest.json';
  expect(fs.existsSync(path.join(root,harvestPath)), `${harvestPath} is missing`);
  const harvest = JSON.parse(read(harvestPath));
  const configText = read('assets/config.js');
  expect(harvest.final_issue_checked === true, 'Website Harvest must be rebuilt from the final published issue');
  const expectedIssue = specialEdition ? latestReceipt.key : String(currentIssueNumber);
  expect(String(harvest.issue) === expectedIssue, `Website Harvest issue ${harvest.issue} does not match public current issue ${expectedIssue}`);
  if(specialEdition){
    expect(harvest.issue_date === latestReceipt.iso,'Harvest date must agree with exact sent receipt');
    expect(harvest.items.length === 43 && new Set(harvest.items.map(x=>x.id)).size===43,'All 43 final verified headings require one disposition; no shortcuts');
  }
  expect(Array.isArray(harvest.items) && harvest.items.length > 0, 'Website Harvest has no item dispositions');

  const allowedDispositions = new Set([
    'standalone_page','existing_surface','whats_on','whats_on_sold_out','whats_on_expired','whats_on_unavailable',
    'expired_no_web_add','do_not_publish','no_web_add'
  ]);
  const events = JSON.parse(read('data/events.json'));
  const discoveryRecords = JSON.parse(read('data/discovery.json')).records || [];
  for (const item of harvest.items) {
    expect(item.id && item.disposition, 'Every Website Harvest item needs id + disposition');
    expect(allowedDispositions.has(item.disposition), `Unknown Website Harvest disposition for ${item.id}: ${item.disposition}`);
    if (item.disposition === 'standalone_page') {
      expect(String(item.route || '').startsWith('/'), `${item.id} standalone_page missing route`);
      const route = item.route;
      const rel = route.endsWith('/') ? `${route.replace(/^\//,'')}index.html` : route.replace(/^\//,'');
      expect(fs.existsSync(path.join(root,rel)), `Website Harvest route missing from repo: ${route}`);
      expect(discoveryRecords.some(record => record.href === route), `Website Harvest route missing from search/discovery: ${route}`);
      contains('sitemap.xml',`https://www.sk8scoop.com${route}`);
    }
    if (item.disposition === 'existing_surface') {
      expect(String(item.route || '').startsWith('/'), `${item.id} existing_surface missing route`);
      // An archived newsletter link is not a search/discovery handoff.
      // Existing standalone articles in the reader categories must be discoverable as real pages.
      const route = String(item.route || '');
      if (/^\/(local-history|outdoors|food-drink|kids-family)\/[^/]+\/$/.test(route)) {
        const rel = route.replace(/^\//,'') + 'index.html';
        expect(fs.existsSync(path.join(root,rel)), `${item.id} existing article route missing: ${route}`);
        expect(discoveryRecords.some(record => record.href === route),
          `${item.id} existing article missing from on-site discovery: ${route}`);
        contains('sitemap.xml',`https://www.sk8scoop.com${route}`);
      }
    }
    if (item.disposition === 'whats_on' || item.disposition === 'whats_on_sold_out') {
      const event = events.find(record => record.id === item.event_id);
      expect(event, `Website Harvest event missing from data/events.json: ${item.id}`);
      if (item.disposition === 'whats_on_sold_out') {
        expect(String(event.availability || '').toLowerCase() === 'sold_out', `${item.id} must have availability=sold_out`);
      }
    }
    if (['whats_on_expired','whats_on_unavailable','expired_no_web_add','do_not_publish','no_web_add'].includes(item.disposition)) {
      expect(Boolean(item.reason), `${item.id} needs a reason for ${item.disposition}`);
    }
  }
}

// Published, evergreen local-history pages should not silently retain a preview-only
// robots noindex directive. Search records and XML sitemap must agree with the page.
const searchableHistory = JSON.parse(read('data/discovery.json')).records.filter(record =>
  record.category === 'Local History' && record.freshness === 'evergreen' &&
  /^\/local-history\/[^/]+\/$/.test(String(record.href || '')));
for (const record of searchableHistory) {
  const route = String(record.href);
  const rel = route.replace(/^\//, '') + 'index.html';
  expect(fs.existsSync(path.join(root,rel)), 'Indexed local-history page not found: ' + route);
  const page = read(rel);
  expect(!/<meta\s+name=["']robots["']\s+content=["'][^"']*noindex/i.test(page),
    'Published evergreen local-history page remains noindex: ' + route);
  contains('sitemap.xml','https://www.sk8scoop.com' + route);
}

console.log('Post-launch NUE v2 preflight passed.');
