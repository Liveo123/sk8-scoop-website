import { registerRadarMember, recordRadarReferral } from './radar-referral-service.js';
// South Manchester Radar: isolated, single-opt-in MailerLite signup.
// Served on the existing Cloudflare Worker with an existing, private API key.
// IMPORTANT: never add Radar readers to an SK8 Scoop group.
const RADAR_GROUP = '202394374779176114';
const PRODUCTION_HOSTS = new Set(['www.sk8scoop.com', 'sk8scoop.com']);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAILERLITE = 'https://connect.mailerlite.com/api';
const REFERRAL_CODE_PATTERN = /^R[A-HJ-NP-Z2-9]{12}$/;
const REFERRAL_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

// Opaque, unguessable code. It does not embed a reader's name or email address.
// A code on a signup is only an attribution claim; no points are awarded here.
function newReferralCode() {
  const random = crypto.getRandomValues(new Uint8Array(12));
  return 'R' + Array.from(random, value => REFERRAL_ALPHABET[value & 31]).join('');
}

function inGroup(subscriber, groupId) {
  return !!groupId && (subscriber?.groups || []).some(group => String(group.id) === groupId);
}

function reply(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer'
    }
  });
}

async function mailerLiteRequest(env, path, options = {}) {
  return fetch(MAILERLITE + path, {
    ...options,
    headers: {
      accept: 'application/json',
      authorization: 'Bearer ' + String(env.MAILERLITE_API_TOKEN),
      ...(options.body ? { 'content-type': 'application/json' } : {})
    }
  });
}

export async function handleRadarSignup(request, env) {
  if (request.method !== 'POST') return reply({ error: 'Method not allowed.' }, 405);
  const url = new URL(request.url);
  // Preview builds MUST never create real MailerLite contacts.
  if (!PRODUCTION_HOSTS.has(url.hostname)) {
    return reply({ error: 'Preview mode: real signups are disabled.' }, 503);
  }
  // Keep real subscriptions blocked until the owner approves the launch.
  if (env.RADAR_SIGNUP_ENABLED !== 'true') {
    return reply({ error: 'Radar signups are not live yet.' }, 503);
  }
  const origin = request.headers.get('origin');
  const fetchSite = request.headers.get('sec-fetch-site');
  if ((origin && origin !== url.origin) || (fetchSite && !['same-origin', 'none'].includes(fetchSite))) {
    return reply({ error: 'Invalid request origin.' }, 403);
  }
  if (!(request.headers.get('content-type') || '').toLowerCase().startsWith('application/x-www-form-urlencoded')) {
    return reply({ error: 'Unsupported form submission.' }, 415);
  }
  if (Number(request.headers.get('content-length') || 0) > 8192) {
    return reply({ error: 'Submission too large.' }, 413);
  }

  let body;
  try {
    const raw = await request.text();
    if (raw.length > 8192) return reply({ error: 'Submission too large.' }, 413);
    body = new URLSearchParams(raw);
  } catch {
    return reply({ error: 'The form could not be read.' }, 400);
  }
  // Honeypot: deliberately do not record bot submissions.
  if (body.get('website')) return reply({ success: true });
  if (body.getAll('email').length !== 1 || body.getAll('consent').length !== 1) {
    return reply({ error: 'Invalid form submission.' }, 400);
  }

  const email = String(body.get('email') || '').trim().toLowerCase();
  if (email.length > 254 || !EMAIL_RE.test(email)) return reply({ error: 'Enter a valid email address.' }, 400);
  if (body.get('consent') !== 'yes') {
    return reply({ error: 'Please consent to receive South Manchester Radar.' }, 400);
  }
  // Both guide variants already submit this form field on organic and paid routes.
  // The optional signed A/B token measures conversions; it must not gate signup.
  const variants = body.getAll('christmas_variant');
  if (variants.length > 1 || (variants.length === 1 && !['A', 'B'].includes(variants[0]))) {
    return reply({ error: 'Invalid guide signup. Refresh the page and try again.' }, 400);
  }
  const seasonal = variants.length === 1 && env.RADAR_CHRISTMAS_GROUP_ENABLED === 'true';
  const christmasGroup = seasonal ? String(env.RADAR_CHRISTMAS_GROUP_ID || '').trim() : '';
  if (seasonal && (!/^\d{7,22}$/.test(christmasGroup) || christmasGroup === RADAR_GROUP)) {
    console.error('radar_christmas_group_not_configured');
    return reply({ error: 'Subscription service temporarily unavailable. You can still open the guide below.' }, 503);
  }

  if (body.getAll('referral_code').length > 1) {
    return reply({ error: 'Only one referral code may be submitted.' }, 400);
  }
  // Radar remains single opt-in. Referral eligibility has a SEPARATE optional inbox-confirmation step.
  const referralEnabled = env.RADAR_REFERRAL_ENABLED === 'true';
  const claimedCode = referralEnabled ? String(body.get('referral_code') || '').trim().toUpperCase() : '';
  if (claimedCode && !REFERRAL_CODE_PATTERN.test(claimedCode)) {
    return reply({ error: 'Check the referral code, or leave it blank.' }, 400);
  }
  const ageMs = Date.now() - Number(body.get('started_at') || 0);
  if (!Number.isFinite(ageMs) || ageMs < 1200 || ageMs > 6 * 60 * 60 * 1000) {
    return reply({ error: 'Refresh the page and try again.' }, 400);
  }
  const token = String(body.get('cf-turnstile-response') || '');
  if (!token || token.length > 3000) return reply({ error: 'Complete the human check.' }, 400);
  if (!env.TURNSTILE_SECRET_KEY || !env.MAILERLITE_API_TOKEN) {
    return reply({ error: 'Subscription service temporarily unavailable.' }, 503);
  }

  try {
    const challenge = new URLSearchParams({
      secret: String(env.TURNSTILE_SECRET_KEY),
      response: token
    });
    const ip = request.headers.get('CF-Connecting-IP');
    if (ip) challenge.set('remoteip', ip);
    const turnstileResponse = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: challenge
    });
    if (!turnstileResponse.ok) throw new Error('Turnstile unavailable');
    const verified = await turnstileResponse.json();
    if (verified.success !== true || verified.action !== 'newsletter_signup' ||
        verified.hostname !== url.hostname) {
      return reply({ error: 'Human check failed. Please try again.' }, 403);
    }

    // The MailerLite account is shared by SK8 and Radar. Read first to
    // avoid reactivating globally unsubscribed, bounced or junk contacts.
    const existingResponse = await mailerLiteRequest(env, '/subscribers/' + encodeURIComponent(email));
    if (existingResponse.status !== 200 && existingResponse.status !== 404) {
      console.error('radar_subscriber_lookup_error', existingResponse.status);
      return reply({ error: 'Subscription service temporarily unavailable.' }, 502);
    }
    let existing = null;
    if (existingResponse.status === 200) {
      const lookup = await existingResponse.json();
      existing = lookup && lookup.data;
      if (!existing || !existing.status) return reply({ error: 'Subscription could not be checked.' }, 502);
      if (existing.status !== 'active') {
        // Safe fallback: only MailerLite's supported reactivation workflow
        // should resubscribe previously unsubscribed contacts.
        return reply({
          error: 'This address needs a manual subscription check. Please email contact@sk8scoop.com.'
        }, 409);
      }
    }
    const alreadyRadar = inGroup(existing, RADAR_GROUP);
    const alreadyChristmas = inGroup(existing, christmasGroup);
    if (alreadyRadar && (!seasonal || alreadyChristmas)) {
      return reply({ success: true, already_subscribed: true });
    }

    const priorCode = typeof existing?.fields?.radar_referral_code === 'string'
      ? existing.fields.radar_referral_code.trim().toUpperCase() : '';
    if (!alreadyRadar && claimedCode && priorCode && claimedCode === priorCode) {
      return reply({ error: 'You cannot use your own referral code.' }, 400);
    }
    const ownCode = REFERRAL_CODE_PATTERN.test(priorCode) ? priorCode : newReferralCode();
    const fields = referralEnabled && !alreadyRadar ? { radar_referral_code: ownCode } : null;
    // A claimed referral never modifies an existing SK8 membership or generic
    // subscriber fields. Existing attribution is not overwritten.
    if (fields && claimedCode && !existing?.fields?.radar_referred_by) {
      fields.radar_referred_by = claimedCode;
    }
    const firstGroup = seasonal ? christmasGroup : RADAR_GROUP;
    const payload = { email, groups: [firstGroup], ...(fields ? { fields } : {}), resubscribe: false };
    if (!existing) {
      payload.status = 'active';
      payload.opted_in_at = new Date().toISOString().replace('T', ' ').slice(0, 19);
      if (ip) payload.optin_ip = ip;
    }
    // Preserve any existing SK8 subscriber's original account-level IP metadata.
    if (ip && !existing) payload.ip_address = ip;
    let subscriberId = alreadyChristmas ? String(existing.id) : '';
    if (!subscriberId) {
      const added = await mailerLiteRequest(env, '/subscribers', {
        method: 'POST',
        body: JSON.stringify(payload)
      });
      if (!added.ok) {
        console.error('radar_signup_upsert_error', added.status);
        return reply({ error: 'Subscription could not be saved. Please try again.' }, 502);
      }
      const created = await added.json();
      if (!created?.data?.id || created.data.status !== 'active') {
        return reply({ error: 'Subscription could not be verified. Please contact us.' }, 502);
      }
      subscriberId = String(created.data.id);
    }
    const verifyMembership = async () => {
      const result = await mailerLiteRequest(env, '/subscribers/' + encodeURIComponent(subscriberId));
      if (!result.ok) {
        console.error('radar_signup_membership_verification_error', result.status);
        return null;
      }
      const resultBody = await result.json();
      return resultBody?.data?.status === 'active' ? resultBody.data : null;
    };
    const membershipError = () => reply({
      error: 'We could not confirm your Radar signup. Please try again later or email contact@sk8scoop.com.'
    }, 502);
    // Confirm the guide group BEFORE adding the newsletter group. The live
    // newsletter workflow can then skip its generic welcome for guide readers.
    // On a retry after a partial write, resume without rejoining the first group.
    let subscriber = alreadyChristmas ? existing : await verifyMembership();
    if (!inGroup(subscriber, firstGroup)) {
      console.error('radar_signup_membership_not_verified');
      return membershipError();
    }
    if (seasonal && !inGroup(subscriber, RADAR_GROUP)) {
      const joined = await mailerLiteRequest(env,
        '/subscribers/' + encodeURIComponent(subscriberId) + '/groups/' + RADAR_GROUP,
        { method: 'POST' }
      );
      if (!joined.ok) console.error('radar_christmas_main_group_write_unconfirmed', joined.status);
      subscriber = await verifyMembership();
    }
    if (!inGroup(subscriber, RADAR_GROUP) || (seasonal && !inGroup(subscriber, christmasGroup))) {
      console.error('radar_signup_final_membership_not_verified');
      return membershipError();
    }
    // An optional claimed code is NOT a reward. Register the new member's
    // code in D1; only an independently confirmed mailbox can earn credit.
    // Any referral failure must not undo an otherwise valid Radar signup.
    // A retry must not overwrite or substitute a prior referral claim.
    const confirmedCode = alreadyChristmas ? priorCode : ownCode;
    const confirmedClaim = alreadyChristmas
      ? String(existing?.fields?.radar_referred_by || '') : claimedCode;
    if (referralEnabled && !alreadyRadar && REFERRAL_CODE_PATTERN.test(confirmedCode)) {
      try {
        const registered = await registerRadarMember(env, {
          id: subscriberId,
          fields: { radar_referral_code: confirmedCode }
        });
        if (REFERRAL_CODE_PATTERN.test(confirmedClaim) && registered.ready) {
          await recordRadarReferral(env, {
            referee: { id: subscriberId, email },
            claimedCode: confirmedClaim, existingRadar: false
          });
        }
      } catch {
        console.error('radar_referral_recording_unavailable');
      }
    }
    const source = body.get('source') === 'sk8_invite' ? 'sk8_invite' : 'radar_main';
    // Aggregate channel only. Never log email, consent data or IP.
    console.log('radar_signup_success', source);
    // Preserve the paid experiment's definition: a new newsletter member,
    // not an existing Radar reader who just requested this year's guide.
    return reply({
      success: true,
      already_subscribed: alreadyRadar,
      ...(seasonal && !alreadyChristmas ? { christmas_group_added: true } : {})
    });
  } catch (error) {
    console.error('radar_signup_service_error', String(error && error.message || 'upstream'));
    return reply({ error: 'Subscription service temporarily unavailable.' }, 502);
  }
}
