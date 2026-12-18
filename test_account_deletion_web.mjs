import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  DELETE_CONFIRMATION_PHRASE,
  EMAIL_REQUEST_COOLDOWN_MS,
  deleteOwnAccount,
  readVerifiedSession,
  requestDeletionLink
} from './assets/account-deletion-core.mjs';

const site = new URL('.', import.meta.url);
const read = path => readFile(new URL(path, site), 'utf8');
const memoryStorage = () => {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)) };
};

let otpCall = null;
const storage = memoryStorage();
const auth = {
  async signInWithOtp(options) { otpCall = options; return { error: null }; },
  async getSession() { return { data: { session: null }, error: null }; }
};
const request = await requestDeletionLink({
  auth,
  email: '  synthetic@example.invalid ',
  redirectTo: 'https://mychapters-legal.onrender.com/hesap-silme/',
  storage,
  now: 1_000
});
assert.equal(request.status, 'submitted');
assert.equal(otpCall.email, 'synthetic@example.invalid');
assert.equal(otpCall.options.shouldCreateUser, false, 'unknown email never triggers account creation');
assert.equal(otpCall.options.emailRedirectTo, 'https://mychapters-legal.onrender.com/hesap-silme/');
assert.equal(await requestDeletionLink({ auth, email: 'synthetic@example.invalid', redirectTo: '/', storage, now: 1_001 }).then(x => x.status), 'cooldown');

let calls = 0;
const unknownAccountAuth = { async signInWithOtp() { calls++; return { error: new Error('synthetic provider response') }; } };
assert.equal((await requestDeletionLink({ auth: unknownAccountAuth, email: 'missing@example.invalid', redirectTo: '/', storage: memoryStorage() })).status, 'submitted', 'provider errors do not disclose whether an account exists');
assert.equal(calls, 1);
assert.equal(EMAIL_REQUEST_COOLDOWN_MS, 60_000);

assert.deepEqual(await readVerifiedSession({ async getSession() { return { data: { session: null }, error: null }; } }), { authenticated: false, email: null });
let invocationCount = 0;
const noSessionClient = {
  auth: { async getSession() { return { data: { session: null }, error: null }; }, async signOut() {} },
  functions: { async invoke() { invocationCount++; return { data: { deleted: true } }; } }
};
assert.equal((await deleteOwnAccount(noSessionClient, { confirmed: true, phrase: DELETE_CONFIRMATION_PHRASE })).status, 'authentication_required');
assert.equal((await deleteOwnAccount(noSessionClient, { confirmed: false, phrase: DELETE_CONFIRMATION_PHRASE })).status, 'confirmation_required');
assert.equal(invocationCount, 0, 'no verification session or explicit confirmation means no deletion call');

const callsRecorded = [];
const verifiedClient = {
  auth: {
    async getSession() { return { data: { session: { access_token: 'synthetic-access-token', user: { id: 'synthetic-user-id', email: 'synthetic@example.invalid' } } }, error: null }; },
    async signOut(options) { callsRecorded.push(['signOut', options]); }
  },
  functions: {
    async invoke(name, options) { callsRecorded.push(['invoke', name, options]); return { data: { deleted: true }, error: null }; }
  }
};
assert.deepEqual(await readVerifiedSession(verifiedClient.auth), { authenticated: true, email: 'synthetic@example.invalid' });
assert.equal((await deleteOwnAccount(verifiedClient, { confirmed: true, phrase: DELETE_CONFIRMATION_PHRASE })).status, 'deleted');
assert.deepEqual(callsRecorded[0], ['invoke', 'account-deletion', { body: { confirm: DELETE_CONFIRMATION_PHRASE } }]);
assert.deepEqual(callsRecorded[1], ['signOut', { scope: 'local' }]);

const failedClient = {
  ...verifiedClient,
  auth: { ...verifiedClient.auth, async signOut() { assert.fail('failed deletion must preserve session for retry'); } },
  functions: { async invoke() { return { data: { deleted: false }, error: new Error('synthetic failure') }; } }
};
assert.equal((await deleteOwnAccount(failedClient, { confirmed: true, phrase: DELETE_CONFIRMATION_PHRASE })).status, 'retryable_failure');

const tr = await read('./hesap-silme/index.html');
const en = await read('./account-deletion/index.html');
const page = await read('./assets/account-deletion-page.mjs');
const core = await read('./assets/account-deletion-core.mjs');
const edge = await read('../My Chapters/supabase/functions/account-deletion/index.ts');
const config = await read('../My Chapters/supabase/config.toml');
for (const html of [tr, en]) {
  for (const id of ['deletionRequestForm', 'deletionEmail', 'deletionVerifiedPanel', 'deletionConfirmed', 'deletionPhrase', 'deletionCancelButton', 'deletionCompletePanel']) assert.ok(html.includes(`id="${id}"`), `page is missing ${id}`);
  assert.ok(html.includes('assets/account-deletion-page.mjs'));
  assert.doesNotMatch(html, /<form\b/i, 'failure to load JavaScript cannot submit the email or confirmation fields to the static host');
}
assert.match(core, /shouldCreateUser: false/);
assert.match(page, /account-deletion/);
assert.match(edge, /request\.method === 'OPTIONS'/, 'Edge Function must accept browser preflight');
assert.match(edge, /https:\/\/mychapters-legal\.onrender\.com/);
assert.match(config, /\[functions\.account-deletion\][\s\S]*?verify_jwt = true/);
assert.doesNotMatch(page + core, /SUPABASE_SERVICE_ROLE|service_role|serviceKey/);
assert.ok(tr.includes('stilkit.app@gmail.com') && en.includes('stilkit.app@gmail.com'));
assert.ok(tr.includes('gizlilik/') && en.includes('privacy/'));

console.log('Web account-deletion synthetic tests: PASS (no account creation, enumeration-safe response, cooldown, verified-session gate, explicit final confirmation, own-account function call, retry, TR/EN routes and CORS configuration)');
