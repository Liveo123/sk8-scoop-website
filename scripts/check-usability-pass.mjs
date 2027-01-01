import { readFileSync, existsSync } from 'node:fs';
import assert from 'node:assert/strict';

const read = path => readFileSync(path, 'utf8');
const home = read('index.html');
const whatson = read('whats-on/index.html');
const nav = read('assets/site.js');
const filters = read('assets/whats-on.js');
const month = read('assets/whats-on-calendar.js');
const css = read('assets/usability-pass-20261023.css');
const artwork = read('assets/homepage-52-adventures-image.css');
const pass = (test, message) => {
  assert.ok(test, message);
  console.log('PASS ' + message);
};
pass(home.includes('assets/homepage-52-adventures-image.css?v=1') &&
  artwork.includes('52-adventures-user-artwork-fallback-20261024.png') &&
  artwork.includes('color:#104850'),
  'Permanent 52 Adventures illustration loaded as faint backdrop behind sharp dark teal type');
pass(home.indexOf('reader-first-discovery') < home.indexOf('reader-hero reader-hero-photo'),
  'Usefulness-first homepage hierarchy retained');
pass(home.includes('reader-first-search-help') && home.includes('aria-describedby="reader-first-search-help"'),
  'Homepage search scope explained accessibly');
pass(home.includes('/whats-on/?filter=weekend&amp;type=free'),
  'Popular free weekend route leads into combinable filters');
pass(home.includes('reader-first-other-ideas') && home.includes('/whats-on/?filter=free'),
  'Less-used ideas disclosed and original free preset retained');
const approvedHome=/<body[^>]*class="[^"]*sk8-approved-editorial[^"]*"[^>]*data-editorial-page="home"/.test(home);
const approvedEvents=/<body[^>]*class="[^"]*sk8-approved-editorial[^"]*"[^>]*data-editorial-page="events"/.test(whatson);
const spot=home.indexOf('<section class="holiday-club-home-section"');
const permanent=home.includes('aria-label="Year-round indoor play"');
if(approvedHome){
  pass(spot>home.indexOf('<section class="section reader-first-discovery') &&
    spot<home.indexOf('section reader-worth') && spot<home.indexOf('reader-hero reader-hero-photo') &&
    home.includes('data-track-event="homepage_christmas_indoor_play_click"') &&
    home.includes('href="/indoor-play/#finder"') && !home.includes('October half-term'),
    'Approved editorial layout retains indoor finder ahead of editorial articles and newsletter form');
  pass(permanent ? home.includes('id="christmas-guide"') && home.includes('id="christmas-guide" aria-labelledby="home-christmas-reader-heading" data-expire-after="2027-01-03"') &&
    home.includes('id="winter-guide" data-show-from="2027-01-04"') : home.includes('class="holiday-club-home-section" aria-label="Christmas holiday indoor play" data-expire-after="2027-01-03"'),
    'Dated Christmas promotion expires on UK 3 January; permanent indoor finder is not wrongly removed');
}else{
  pass(home.indexOf('holiday-club-home-section') > home.indexOf('reader-hero reader-hero-photo') &&
    home.indexOf('holiday-club-home-section') < home.indexOf('section reader-worth') &&
    home.includes('data-track-event="homepage_christmas_indoor_play_click"') &&
    home.includes('class="holiday-club-home-section" aria-label="Christmas holiday indoor play" data-expire-after="2027-01-03"') &&
    home.includes('href="/indoor-play/#finder"') && !home.includes('October half-term'),
    'Christmas indoor-play card follows newsletter hero, links to the finder and expires after 3 January');
}
pass(whatson.indexOf('whats-on-holiday-quicklink') > whatson.indexOf('whats-on-header-links') &&
  whatson.indexOf('whats-on-holiday-quicklink') < whatson.indexOf('whats-on-listings-section') &&
  whatson.includes('data-track-event="whats_on_holiday_club_planner_click"'),
  'Holiday club planner featured inside compact What’s On header ahead of event filters');
const permanentPlanner=approvedEvents&&whatson.includes('School holiday clubs and one-off activities');
pass(permanentPlanner ? whatson.includes('class="whats-on-holiday-quicklink" href="/kids-family/holiday-club-finder/" data-nue-link') :
  whatson.includes('class="whats-on-holiday-quicklink" href="/kids-family/holiday-club-finder/" data-expire-after="2027-01-03"') &&
  whatson.includes('Christmas day camps and one-off activities'),
  'What’s On keeps the correct seasonal or year-round holiday club planner and destination');
pass(whatson.includes("timeZone:'Europe/London'") &&
  whatson.includes('today > node.dataset.expireAfter'),
  'What’s On seasonal promotions are removed based on UK local date');
pass(css.includes('.holiday-club-spotlight-cta.button') &&
  css.includes('background:#084e59!important;color:#fff!important'),
  'Holiday planner CTA uses accessible white text on dark teal');
pass(nav.includes("const secondaryItems=[") && nav.includes("['Advertise','/advertise.html']") &&
  nav.includes("['Contact','/contact/']") && nav.includes("navMore.className='nav-more'"),
  'All publisher routes retained behind keyboard-accessible More');
pass(nav.includes("event.key!=='Escape'") && nav.includes('menu.focus()'),
  'Navigation can be dismissed with Escape');
pass(whatson.includes('data-event-filter="today"') && whatson.includes('data-event-filter="week"') &&
  whatson.includes('data-event-filter="weekend"') && whatson.includes('data-event-filter="free"') &&
  whatson.includes('data-event-filter="family"'), 'Original time and free/family deep links available');
pass(whatson.includes('data-event-audience="free"') &&
  whatson.includes('data-event-audience="family"') &&
  whatson.includes('Choose either or both'), 'Free and family constraints are independent');
pass(filters.includes("['free', 'family', 'free-family'].includes(requestedFilter)") &&
  filters.includes("params.get('type')") &&
  filters.includes("url.searchParams.set('filter', activeAudience)"),
  'Legacy URLs and combined-share links kept compatible');
pass(filters.includes("activeAudience.includes('free')") &&
  filters.includes("activeAudience.includes('family')") &&
  filters.includes("activeFilter === 'weekend' && !isWeekend(event)"),
  'All three filter dimensions constrain results');
pass(filters.includes("data-whats-on-selection") && filters.includes("whats_on_filters_cleared") &&
  filters.includes('emptyClear?.addEventListener'),
  'Results summary and one-step no-results recovery in place');
pass(month.includes("activeAudience = event.detail?.audience || 'all'") &&
  month.includes('matchingForCalendar(event, date)'),
  'Calendar follows selected conditions');
pass((css.match(/\{/g) || []).length === (css.match(/\}/g) || []).length &&
  css.includes('min-height:44px') && css.includes('min-height:46px'),
  'Stylesheet balanced and minimum touch targets specified');
pass(home.includes('data-signup-form') && home.includes('data-form-position="hero"') &&
  home.includes('data-form-position="footer"'), 'Existing MailerLite form contract untouched');
pass(whatson.includes('sk8-calendar-core.js') && whatson.includes('assets/whats-on.js') &&
  whatson.includes('data-calendar-month-grid'), 'Existing live calendar retained');
pass(!css.includes('<svg') && !home.includes('<svg') && !whatson.includes('<svg'),
  'No new prohibited SVG visuals');
pass(existsSync('data/events.json') && existsSync('assets/global-search.js'),
  'Verified-event source and publication-wide search retained');

console.log('PASS usability source tests complete.');
