import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleRadarSignup } from '../radar-signup-api.js';
import { christmasEntry, christmasSignup } from '../radar-christmas-ab.js';

const RADAR = '202394374779176114';
const CHRISTMAS = '123456789012345678';
const SK8 = '987654321098765432';
const MOCK_ID = '12345678';
const EMAIL = 'reader@example.test';
const URL_BASE = 'https://www.sk8scoop.com';
const apiPath = '/api/radar-signup';

function object(groups, status = 'active', fields = {}) {
  return { id: MOCK_ID, email: EMAIL, groups: groups.map(id => ({ id })), status, fields };
}
function mockProvider(t, initial, { badMainOnce = false, mainStatusUnclear = false, hideSeasonal = false } = {}) {
  let record = initial && structuredClone(initial);
  const calls = [];
  const writes = [];
  let fail = badMainOnce;
  const addGroup = id => {
    if (!record.groups.some(group => group.id === id)) record.groups.push({ id });
  };
  t.mock.method(globalThis, 'fetch', async (address, options = {}) => {
    const p = new URL(address);
    const method = options.method ?? 'GET';
    calls.push([method, p.pathname]);
    if (p.hostname === 'challenges.cloudflare.com') {
      return Response.json({ success: true, action: 'newsletter_signup', hostname: 'www.sk8scoop.com' });
    }
    assert.equal(p.hostname, 'connect.mailerlite.com', 'no real HTTP is used');
    if (method === 'GET') {
      if (!record) return Response.json({}, { status: 404 });
      const snapshot = structuredClone(record);
      if (hideSeasonal) snapshot.groups = snapshot.groups.filter(group => group.id !== CHRISTMAS);
      return Response.json({ data: snapshot });
    }
    if (p.pathname === '/api/subscribers') {
      const { groups, status, fields, ...rest } = JSON.parse(options.body);
      assert.equal(rest.resubscribe, false);
      writes.push({ type: 'upsert', groups, fields, status, ...rest });
      if (!record) record = object([], status || 'active');
      for (const id of groups) addGroup(id);
      Object.assign(record.fields, fields ?? {});
      return Response.json({ data: record }, { status: 201 });
    }
    assert.equal(p.pathname, '/api/subscribers/' + MOCK_ID + '/groups/' + RADAR);
    writes.push({ type: 'join', groups: [RADAR] });
    if (fail) {
      fail = false;
      return Response.json({}, { status: 503 });
    }
    addGroup(RADAR);
    return mainStatusUnclear ? Response.json({}, { status: 503 }) : Response.json({ data: { id: RADAR } });
  });
  return { calls, writes, current: () => record };
}
const env = overrides => ({
  RADAR_CHRISTMAS_GROUP_ENABLED: 'true', RADAR_CHRISTMAS_GROUP_ID: CHRISTMAS,
  RADAR_SIGNUP_ENABLED: 'true', TURNSTILE_SECRET_KEY: 'fictional', MAILERLITE_API_TOKEN: 'fictional',
  ...overrides
});
function request(variant, { values = {}, url = URL_BASE+apiPath, headers = {} } = {}) {
  const form = new URLSearchParams({ email: EMAIL, consent: 'yes',
    started_at: String(Date.now() - 2500), 'cf-turnstile-response': 'fictional', ...values });
  if (variant) form.append('christmas_variant', variant);
  return new Request(url,
    { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: form });
}
const memberships = provider => provider.current().groups.map(g => g.id);
const summary = provider => provider.writes.map(w => [w.type, ...w.groups]);
const seasonalWrites = [['upsert', CHRISTMAS], ['join', RADAR]];

for (const variant of ['A','B']) {
  test('variant '+variant+' enrolls a new reader into Christmas first and confirms both groups; no experiment token needed', async t => {
    const p = mockProvider(t, null);
    const response = await handleRadarSignup(request(variant), env());
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {success: true, already_subscribed: false, christmas_group_added: true});
    assert.deepEqual(summary(p), seasonalWrites);
    const calls = p.calls.filter(x => x[1].startsWith('/api/subscribers'));
    assert.deepEqual(calls.map(x=>x[0]), ['GET','POST','GET','POST','GET']);
    assert.deepEqual(memberships(p), [CHRISTMAS, RADAR]);
  });
}
test('regular or SK8 invitation Radar signup writes only Radar', async t => {
  const p = mockProvider(t, object([SK8], 'active', { original_source: 'legacy' }));
  const response = await handleRadarSignup(request(null,{values:{source:'sk8_invite'}}), env());
  assert.equal(response.status, 200);
  assert.deepEqual(summary(p), [['upsert', RADAR]]);
  assert.deepEqual(memberships(p), [SK8, RADAR]);
  assert.equal(p.current().fields.original_source, 'legacy');
});
test('flag missing preserves current Christmas landing behavior', async t => {
  const p = mockProvider(t, null);
  const response = await handleRadarSignup(request('A'), env({RADAR_CHRISTMAS_GROUP_ENABLED: undefined}));
  assert.equal(response.status, 200);
  assert.deepEqual(summary(p), [['upsert', RADAR]]);
});
test('existing Radar reader joins only Christmas; a second attempt mutates nothing', async t => {
  const p = mockProvider(t, object([RADAR, SK8], 'active', { original_source: 'legacy' }));
  const a = await handleRadarSignup(request('A',{values:{referral_code:'RAAAAAAAAAAAA'}}), env({RADAR_REFERRAL_ENABLED:'true'}));
  const b = await handleRadarSignup(request('B'), env());
  assert.deepEqual(await a.json(), {success: true, already_subscribed: true, christmas_group_added: true});
  assert.deepEqual(await b.json(), {success: true, already_subscribed: true});
  assert.deepEqual(summary(p), [['upsert', CHRISTMAS]]);
  assert.equal(p.writes[0].fields, undefined);
  assert.deepEqual(memberships(p), [RADAR, SK8, CHRISTMAS]);
});
test('existing SK8-only reader opts into both Radar groups without resetting metadata', async t => {
  const p = mockProvider(t, object([SK8], 'active', { original_source: 'legacy' }));
  assert.equal((await handleRadarSignup(request('B'), env())).status, 200);
  assert.deepEqual(summary(p), seasonalWrites);
  assert.equal(p.writes[0].status, undefined);
  assert.equal(p.writes[0].opted_in_at, undefined);
  assert.equal(p.current().fields.original_source, 'legacy');
  assert.deepEqual(memberships(p), [SK8, CHRISTMAS, RADAR]);
});
for (const status of ['unsubscribed', 'unconfirmed', 'bounced', 'junk']) {
  test('does not reactivate ' + status + ' addresses', async t => {
    const p = mockProvider(t, object([SK8], status));
    assert.equal((await handleRadarSignup(request('A'), env())).status, 409);
    assert.deepEqual(p.writes, []);
    assert.equal(p.current().status, status);
  });
}
test('requires opt-in and validates origin and environment before provider writes', async t => {
  const p = mockProvider(t, null);
  assert.equal((await handleRadarSignup(request('A',{values:{consent:'no'}}), env())).status,400);
  assert.equal((await handleRadarSignup(request('A',{headers:{origin:'https://other.example'}}), env())).status,403);
  assert.equal((await handleRadarSignup(request('A',{url:'https://preview.example'+apiPath}), env())).status,503);
  assert.equal((await handleRadarSignup(request('A'), env({RADAR_SIGNUP_ENABLED:'false'}))).status,503);
  assert.deepEqual(p.calls, []);
});
test('invalid season configuration cannot redirect a reader into an unknown/main group', async t => {
  const p = mockProvider(t, null);
  for(const id of ['', RADAR, 'broken']) {
    assert.equal((await handleRadarSignup(request('A'), env({RADAR_CHRISTMAS_GROUP_ID:id}))).status,503);
  }
  assert.deepEqual(p.calls, []);
});
test('invalid and repeated variant markers fail validation', async t => {
  const p = mockProvider(t, null);
  assert.equal((await handleRadarSignup(request('C'), env())).status,400);
  assert.equal((await handleRadarSignup(request('A',{values:{christmas_variant:'B'}}), env())).status,400);
  assert.deepEqual(p.calls, []);
});
test('if first membership is not verified, do not trigger main workflow', async t => {
  const p = mockProvider(t, null,{hideSeasonal:true});
  assert.equal((await handleRadarSignup(request('A'), env())).status,502);
  assert.deepEqual(summary(p), [['upsert', CHRISTMAS]]);
});
test('retry after a partial signup repairs main membership without another Christmas join', async t => {
  const p = mockProvider(t, null,{badMainOnce:true});
  assert.equal((await handleRadarSignup(request('A'), env())).status,502);
  assert.deepEqual(memberships(p),[CHRISTMAS]);
  const response = await handleRadarSignup(request('A'), env());
  assert.equal(response.status,200);
  assert.deepEqual(summary(p), [['upsert', CHRISTMAS], ['join', RADAR], ['join', RADAR]]);
  assert.deepEqual(memberships(p),[CHRISTMAS,RADAR]);
});
test('readback confirms main join after an unclear upstream response', async t => {
  const p = mockProvider(t, null,{mainStatusUnclear:true});
  assert.equal((await handleRadarSignup(request('A'), env())).status,200);
  assert.deepEqual(memberships(p),[CHRISTMAS,RADAR]);
});
for (const existing of [false,true]) {
  test('paid attribution records '+(existing?'no':'one')+' conversion for '+(existing?'existing':'new')+' Radar reader', async t => {
    const p = mockProvider(t, existing ? object([RADAR]) : null);
    const statements=[];
    const mockEnv = env({ RADAR_CHRISTMAS_AB_ENABLED:'true',
      RADAR_CHRISTMAS_AB_SECRET:'test-not-a-production-secret-must-be-long',
      DB:{ prepare(sql){ return { bind(...vars){ return { run(){statements.push([sql,...vars]); return {meta:{changes:1}}; } }; } }; } }
    });
    const redirect=await christmasEntry(new Request(URL_BASE+'/radar/christmas/?utm_source=meta&utm_medium=paid_social&utm_campaign=radar_christmas_2026_creative&utm_content=nostalgia'),mockEnv);
    const token = new URL(redirect.headers.get('location'),URL_BASE).searchParams.get('christmas_assignment');
    assert.ok(token);
    for(let i=0;i<2;i++){
      const response=await christmasSignup(request('A',{values:{christmas_assignment:token}}),mockEnv,handleRadarSignup);
      assert.equal(response.status, 200);
    }
    assert.equal(statements.filter(([sql])=>sql.startsWith('UPDATE')).length, existing?0:1);
    assert.ok(memberships(p).includes(CHRISTMAS));
  });
}
