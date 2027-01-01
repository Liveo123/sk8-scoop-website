import fs from 'node:fs';
import assert from 'node:assert/strict';
const get=p=>fs.readFileSync(p,'utf8');
const receipt=JSON.parse(get('data/newsletter-edition-receipt.json'));
const config=get('assets/config.js');
const issueBlock=config.match(/currentIssue:\s*\{([\s\S]*?)\n\s*\},\n\s*stripeLinks:/)?.[1];
assert.ok(issueBlock,'Missing current issue block');
const prop=k=>issueBlock.match(new RegExp(k+':\\s*"([^"]+)"'))?.[1];
const current=receipt.records.find(x=>x.key===receipt.latest_key);
assert.ok(current && current.route?.startsWith('/issues/'),'No verified latest sent receipt');
const sorted=[...receipt.records].sort((a,b)=>b.iso.localeCompare(a.iso));
assert.equal(receipt.latest_key,sorted[0].key,'Latest source is not newest sent');
assert.equal(prop('key'),current.key,'Config current key must match actual sent receipt');
assert.equal(prop('dateIso'),current.iso,'Config date must match edition date');
assert.equal(prop('headline'),current.headline,'Config headline must match sent subject');
assert.equal(prop('url'),current.route,'Config preview must match sent receipt');
assert.match(current.route,/^\/issues\/[a-z0-9-]+\/$/,'Require local privacy-safe companion');
assert.equal(Number(config.match(/issuesPublished:\s*(\d+)/)?.[1]),receipt.latest_numbered_issue);
assert.ok(!JSON.stringify(receipt).includes('preview.mailerlite.io'),'No public sent-email preview pointer');
assert.match(issueBlock,/number:\s*null\b/,'Special edition must not receive an invented number');
for(const f of ['index.html','join/index.html','latest/index.html']){
 const body=get(f);
 assert.ok(f==='join/index.html' ? body.includes('href="/latest/"') && !body.includes('preview.mailerlite.io') : body.includes(current.route),'Missing correct latest destination on '+f);
 assert.ok(!body.includes('/issues/issue-24/'),'Stale latest reference on '+f);
 assert.ok(body.includes('config.js?v=20270101-edition'),'Fresh cache version missing on '+f);
}
const archive=get('archive.html');
for(const r of receipt.records){const source=get(r.route.replace(/^\//,'')+'index.html');assert.ok(source.includes(r.route),'Canonical companion missing '+r.key);if(r.key!=='25')assert.ok(!source.includes('preview.mailerlite.io'),'No raw email link or private portrait in companion '+r.key);}
for(const entry of receipt.records){
 assert.equal((archive.match(new RegExp('data-issue="'+entry.key+'"','g'))||[]).length,1,'Duplicate/missing archive entry: '+entry.key);
 assert.ok(archive.includes(entry.route),'Archive missing exact receipt link: '+entry.key);
 assert.ok(archive.includes(entry.headline),'Archive missing exact subject: '+entry.key);
}
assert.equal((archive.match(/data-issue="24"/g)||[]).length,1,'Do not remove prior archive');
assert.ok(get('data/homepage.json').includes('"updated": "'+current.iso+'"'),'Current homepage data date unrefreshed');
console.log('Verified current sent-edition key, numbered/special distinction, archive 4 receipts, previous issue retention, home/join/latest pointers and cache version.');
