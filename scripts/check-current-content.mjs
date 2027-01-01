import fs from 'node:fs';

const read = path => fs.readFileSync(path, 'utf8');
const configText = read('assets/config.js');
const indexText = read('index.html');
const archiveText = read('archive.html');
const latestText = read('latest/index.html');
const homepage = JSON.parse(read('data/homepage.json'));

const failures = [];
const assert = (condition, message) => {
  if (!condition) failures.push(message);
};

const block = (name, until) => {
  const pattern = new RegExp(`${name}:\\s*\\{([\\s\\S]*?)\\n\\s*\\},\\n\\s*${until}`);
  const match = configText.match(pattern);
  if (!match) throw new Error(`Could not parse ${name} from assets/config.js`);
  return match[1];
};

const stringProp = (source, name) => {
  const match = source.match(new RegExp(`${name}:\\s*"([^"]*)"`));
  if (!match) throw new Error(`Could not parse ${name}`);
  return match[1];
};

const numberProp = (source, name) => {
  const match = source.match(new RegExp(`${name}:\\s*(\\d+)`));
  if (!match) throw new Error(`Could not parse ${name}`);
  return Number(match[1]);
};

const publicStats = block('publicStats', 'currentIssue:');
const currentIssue = block('currentIssue', 'stripeLinks:');
const issue = {
  number: /number:\s*null\b/.test(currentIssue) ? null : numberProp(currentIssue, 'number'),
  dateIso: stringProp(currentIssue, 'dateIso'),
  dateDisplay: stringProp(currentIssue, 'dateDisplay'),
  headline: stringProp(currentIssue, 'headline'),
  summary: stringProp(currentIssue, 'summary'),
  url: stringProp(currentIssue, 'url'),
  issuesPublished: numberProp(publicStats, 'issuesPublished')
};

issue.key = /key:\s*"([^"]+)"/.exec(currentIssue)?.[1] || String(issue.number);
issue.label = /label:\s*"([^"]+)"/.exec(currentIssue)?.[1] || `Issue ${issue.number}`;
issue.badge = /badge:\s*"([^"]+)"/.exec(currentIssue)?.[1] || String(issue.number);
issue.cache = /cacheVersion:\s*"([^"]+)"/.exec(currentIssue)?.[1] || `issue${issue.number}`;
assert(issue.number !== null || (issue.key !== 'null' && issue.label !== 'Issue null' && issue.badge !== 'null'), 'Unnumbered special needs explicit key, label and badge.');
const comparable = text => text
  .replaceAll('&amp;', '&')
  .replaceAll('&pound;', '£')
  .replaceAll('&#39;', "'")
  .replaceAll('&quot;', '"');

const indexComparable = comparable(indexText);
const archiveComparable = comparable(archiveText);
const latestComparable = comparable(latestText);

assert(!configText.includes('homeStories:'), 'assets/config.js must not contain the obsolete homeStories dataset.');
assert(/^\d{4}-\d{2}-\d{2}$/.test(String(homepage.updated || '')), 'data/homepage.json updated must be an ISO date.');
assert((homepage.reviewed || homepage.updated) >= issue.dateIso, `data/homepage.json updated date (${homepage.updated}) must not be older than current issue date (${issue.dateIso}).`);
assert(Array.isArray(homepage.stories) && homepage.stories.length === 3, 'Homepage must contain exactly three current attention stories.');

const londonToday = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
for (const story of homepage.stories || []) {
  if (story.expires) assert(story.expires >= londonToday, `Homepage story is expired (${story.expires}): ${story.title}`);
  assert(indexComparable.includes(story.title), `index.html fallback is missing homepage story title: ${story.title}`);
  assert(indexComparable.includes(story.summary), `index.html fallback is missing homepage story summary: ${story.title}`);
  assert(indexComparable.includes(story.href), `index.html fallback is missing homepage story link: ${story.href}`);
  assert(indexComparable.includes(story.linkLabel), `index.html fallback is missing homepage story link label: ${story.linkLabel}`);
}

assert(indexComparable.includes(issue.label.toUpperCase()), `Homepage latest panel must show ISSUE ${issue.number}.`);
assert(indexComparable.includes(`<h3>${issue.label}</h3>`), `Homepage latest panel heading must show Issue ${issue.number}.`);
assert(indexComparable.includes(issue.summary), 'Homepage latest panel must contain the current issue summary.');
assert(indexComparable.includes(issue.url), 'Homepage latest panel must link directly to the current issue.');
assert(indexText.includes(`config.js?v=${issue.cache}`), `Homepage must version assets/config.js with current Issue ${issue.number}.`);

assert(archiveComparable.includes(issue.number===null ? `${issue.issuesPublished} numbered issues, plus specials` : `${issue.issuesPublished} issues and counting`), `Archive hero must show ${issue.issuesPublished} issues and counting.`);
assert(archiveComparable.includes(`data-issue="${issue.key}"`), `Archive must contain a static card for Issue ${issue.number}.`);
assert(archiveComparable.includes(issue.headline), 'Archive current issue card must contain the current issue headline.');
assert(archiveComparable.includes(issue.summary), 'Archive current issue card must contain the current issue summary.');
assert(archiveComparable.includes(issue.url), 'Archive current issue card must link to the current issue.');
assert(archiveText.includes(`config.js?v=${issue.cache}`), `Archive must version assets/config.js with current Issue ${issue.number}.`);

assert(latestComparable.includes(issue.label), `Latest page must reference Issue ${issue.number}.`);
assert(latestComparable.includes(issue.dateDisplay), 'Latest page must contain the current issue date.');
assert(latestComparable.includes(issue.summary), 'Latest page must contain the current issue summary.');
assert(latestComparable.includes(issue.url), 'Latest page must link to the current issue.');
assert(latestText.includes(`config.js?v=${issue.cache}`), `Latest page must version assets/config.js with current Issue ${issue.number}.`);

if(issue.number === null) {
  const receipt=JSON.parse(read('data/newsletter-edition-receipt.json'));
  const latest=receipt.records.find(x=>x.key===receipt.latest_key);
  assert(latest && latest.key===issue.key && latest.iso===issue.dateIso && latest.route===issue.url && latest.headline===issue.headline,'Special edition must match exact current receipt.');
  for(const row of receipt.records) assert(archiveComparable.includes(`data-issue="${row.key}"`) && archiveComparable.includes(row.route), 'Archive missing exact companion: '+row.key);
}
if (failures.length) {
  console.error('Current-content freshness check failed:');
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log(`Current-content freshness check passed for ${issue.label}.`);
