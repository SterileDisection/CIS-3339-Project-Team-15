// Sprint 3: end-to-end check of the security and registration rules against a RUNNING backend.
//
//   1. npm run db:init
//   2. npm start            (in another terminal)
//   3. npm run verify       (optionally: API_URL=https://your-deployed-api npm run verify)
//
// It logs in as the viewer and the editor from backend/.env and checks, over real HTTP:
//   S1  401 without a token, 403 for a viewer on every kind of write, same failed-login message,
//       404 for records of another organization (read, update, delete, register), CORS origin
//   B1  register twice -> one record, deregister twice -> "Not registered", 404 across orgs
//   B2  every error is { error }, no stack traces, GET /health without login
// The B1 check registers a client and removes them again, so the data ends up unchanged.
// Needs Node 18+ (built-in fetch). Exit code 0 = all checks passed.

const mongoose = require('mongoose');
const { config } = require('../config/env');
const { clients, events } = require('../models/models');
const { OTHER_ORG } = require('./seedData');

const API = (process.env.API_URL || `http://localhost:${config.port}`).replace(/\/+$/, '');
const results = [];

async function call(method, path, { token, body, origin } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (origin) headers.Origin = origin;
  const res = await fetch(API + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  let data = text;
  try {
    data = JSON.parse(text);
  } catch (err) {
    // plain text success messages stay strings
  }
  return { status: res.status, data, headers: res.headers, text };
}

function check(area, name, passed, detail = '') {
  results.push({ area, check: name, result: passed ? 'PASS' : 'FAIL', detail: passed ? '' : detail });
}

const isErrorShape = (r) => r.data && typeof r.data.error === 'string' && !/\bat\s.+\(.+:\d+:\d+\)/.test(r.text);

async function login(username, password) {
  const r = await call('POST', '/users/login', { body: { username, password } });
  if (r.status !== 200 || !r.data.token) throw new Error(`Login as "${username}" failed (${r.status}): ${r.text}`);
  return r.data.token;
}

async function main() {
  console.log(`Checking ${API}\n`);

  // B2: health
  const health = await call('GET', '/health');
  check('B2', 'GET /health works without login', health.status === 200 && health.data.status === 'ok', health.text);
  check('B2', 'database is connected', health.data.db === 'connected', health.text);

  // S1: login messages
  const badUser = await call('POST', '/users/login', { body: { username: 'no-such-user-xyz', password: 'x' } });
  const badPass = await call('POST', '/users/login', {
    body: { username: config.seed.editorUsername, password: 'definitely-wrong' }
  });
  check(
    'S1',
    'failed login: same message for bad username and bad password',
    badUser.data.error === 'Invalid username or password' && badPass.data.error === badUser.data.error,
    `${badUser.text} / ${badPass.text}`
  );
  const injection = await call('POST', '/users/login', { body: { username: { $ne: null }, password: { $ne: null } } });
  check('S1', 'login rejects non-string credentials', injection.status === 400, injection.text);

  // S1: requireAuth
  for (const path of ['/clients', '/events', '/services', '/clients/byzip', '/events/attendance']) {
    const r = await call('GET', path);
    check('S1', `GET ${path} without token -> 401`, r.status === 401 && isErrorShape(r), `${r.status} ${r.text}`);
  }
  const forged = await call('GET', '/clients', { token: 'not.a.token' });
  check('S1', 'corrupted token -> 401', forged.status === 401, `${forged.status}`);

  const viewer = await login(config.seed.viewerUsername, config.seed.viewerPassword);
  const editor = await login(config.seed.editorUsername, config.seed.editorPassword);

  // connect to the database only to look up ids for the tests
  await mongoose.connect(config.mongoUrl, { serverSelectionTimeoutMS: 10000 });
  const orgId = new mongoose.Types.ObjectId(config.orgId);
  const otherOrgId = new mongoose.Types.ObjectId(OTHER_ORG._id);
  const ownClient = await clients.findOne({ orgId }).lean();
  const ownEvent = await events.findOne({ orgId, attendees: { $ne: ownClient && ownClient._id } }).lean();
  const otherClient = await clients.findOne({ orgId: otherOrgId }).lean();
  const otherEvent = await events.findOne({ orgId: otherOrgId }).lean();
  if (!ownClient || !ownEvent || !otherClient || !otherEvent) {
    throw new Error('Sample data is missing. Run "npm run db:init" first.');
  }

  // reads work for both roles
  const viewerList = await call('GET', '/clients', { token: viewer });
  check(
    'S1',
    'viewer can read clients',
    viewerList.status === 200 && Array.isArray(viewerList.data),
    `${viewerList.status}`
  );
  check(
    'S1',
    'client list only holds this organization',
    Array.isArray(viewerList.data) && !viewerList.data.some((c) => c._id === String(otherClient._id)),
    'other org client was listed'
  );

  // S1: requireRole('editor') -> 403 for every kind of write
  const writes = [
    [
      'POST',
      '/clients',
      { firstName: 'X', lastName: 'Y', phoneNumber: { primary: '7135550000' }, address: { city: 'Houston' } }
    ],
    ['PUT', `/clients/update/${ownClient._id}`, { firstName: 'Changed' }],
    ['DELETE', `/clients/${ownClient._id}`],
    ['POST', '/events', { name: 'X', date: '2030-01-01' }],
    ['PUT', `/events/register?event=${ownEvent._id}&client=${ownClient._id}`],
    ['PUT', `/events/deregister?event=${ownEvent._id}&client=${ownClient._id}`],
    ['POST', '/services', { name: 'X' }],
    ['DELETE', `/services/${new mongoose.Types.ObjectId()}`]
  ];
  for (const [method, path, body] of writes) {
    const r = await call(method, path, { token: viewer, body });
    check(
      'S1',
      `viewer ${method} ${path.split('?')[0]} -> 403`,
      r.status === 403 && isErrorShape(r),
      `${r.status} ${r.text}`
    );
  }

  // S1: organization isolation (editor of ORG_ID vs. records of the other org)
  const iso = [
    ['GET', `/clients/id/${otherClient._id}`],
    ['PUT', `/clients/update/${otherClient._id}`, { firstName: 'Hacked' }],
    ['DELETE', `/clients/${otherClient._id}`],
    ['GET', `/events/id/${otherEvent._id}`],
    ['GET', `/events/attendees/${otherEvent._id}`],
    ['PUT', `/events/update/${otherEvent._id}`, { name: 'Hacked' }],
    ['DELETE', `/events/${otherEvent._id}`]
  ];
  for (const [method, path, body] of iso) {
    const r = await call(method, path, { token: editor, body });
    check(
      'S1',
      `other org record: ${method} ${path} -> 404`,
      r.status === 404 && isErrorShape(r),
      `${r.status} ${r.text}`
    );
  }
  const stillThere = await clients.findById(otherClient._id).lean();
  check(
    'S1',
    'other org client was not modified',
    stillThere && stillThere.firstName === otherClient.firstName,
    'record changed'
  );

  // B1: registration rules
  const reg = `/events/register?event=${ownEvent._id}&client=${ownClient._id}`;
  const dereg = `/events/deregister?event=${ownEvent._id}&client=${ownClient._id}`;
  const first = await call('PUT', reg, { token: editor });
  check(
    'B1',
    'first register -> { eventId, clientId }',
    first.status === 200 &&
      first.data.eventId === String(ownEvent._id) &&
      first.data.clientId === String(ownClient._id),
    first.text
  );
  const second = await call('PUT', reg, { token: editor });
  check(
    'B1',
    'second register -> "Already registered"',
    second.status === 200 && second.data.message === 'Already registered',
    second.text
  );
  const afterTwo = await events.findById(ownEvent._id).lean();
  const copies = afterTwo.attendees.filter((id) => String(id) === String(ownClient._id)).length;
  check('B1', 'exactly one attendee record after registering twice', copies === 1, `found ${copies}`);
  const out1 = await call('PUT', dereg, { token: editor });
  check(
    'B1',
    'first deregister -> { eventId, clientId }',
    out1.status === 200 && out1.data.clientId === String(ownClient._id),
    out1.text
  );
  const out2 = await call('PUT', dereg, { token: editor });
  check(
    'B1',
    'second deregister -> "Not registered"',
    out2.status === 200 && out2.data.message === 'Not registered',
    out2.text
  );
  const cross = await call('PUT', `/events/register?event=${otherEvent._id}&client=${ownClient._id}`, {
    token: editor
  });
  check(
    'B1',
    'register own client for other org event -> 404',
    cross.status === 404 && isErrorShape(cross),
    `${cross.status} ${cross.text}`
  );
  const cross2 = await call('PUT', `/events/register?event=${ownEvent._id}&client=${otherClient._id}`, {
    token: editor
  });
  check(
    'B1',
    'register other org client for own event -> 404',
    cross2.status === 404,
    `${cross2.status} ${cross2.text}`
  );

  // B2: error shapes and status codes
  const invalid = await call('POST', '/clients', { token: editor, body: { firstName: 'OnlyFirst' } });
  check(
    'B2',
    'validation error -> 400 { error }',
    invalid.status === 400 && isErrorShape(invalid),
    `${invalid.status} ${invalid.text}`
  );
  const missing = await call('GET', `/clients/id/${new mongoose.Types.ObjectId()}`, { token: editor });
  check(
    'B2',
    'not found -> 404 { error }',
    missing.status === 404 && isErrorShape(missing),
    `${missing.status} ${missing.text}`
  );
  const unknown = await call('GET', '/no-such-route');
  check('B2', 'unknown route -> 404 { error }', unknown.status === 404 && isErrorShape(unknown), `${unknown.status}`);
  const badJson = await fetch(`${API}/users/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{bad'
  });
  const badJsonBody = await badJson.json().catch(() => ({}));
  check(
    'B2',
    'malformed JSON -> 400 { error }',
    badJson.status === 400 && typeof badJsonBody.error === 'string',
    `${badJson.status}`
  );

  // S1: CORS
  const allowedOrigin = config.corsOrigins[0];
  const good = await call('GET', '/health', { origin: allowedOrigin });
  const evil = await call('GET', '/health', { origin: 'https://evil.example.com' });
  check(
    'S1',
    `CORS allows ${allowedOrigin}`,
    good.headers.get('access-control-allow-origin') === allowedOrigin,
    String(good.headers.get('access-control-allow-origin'))
  );
  check(
    'S1',
    'CORS blocks other origins',
    !evil.headers.get('access-control-allow-origin'),
    String(evil.headers.get('access-control-allow-origin'))
  );
}

main()
  .catch((err) => {
    check('setup', 'script ran', false, err.message);
  })
  .finally(async () => {
    await mongoose.disconnect();
    console.table(results);
    const failed = results.filter((r) => r.result === 'FAIL').length;
    console.log(failed ? `\n${failed} check(s) FAILED` : `\nAll ${results.length} checks passed`);
    process.exitCode = failed ? 1 : 0;
  });
