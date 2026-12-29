// The rules of the lab server as plain functions. `npm run guard` attacks the running server with them.

import assert from 'node:assert/strict';
import test from 'node:test';

import { send } from '../../harness/dashboard/http.mjs';
import { dashboardUrl, defaultParent, refusal, securityHeaders } from '../server/lab.mjs';

const PORT = 4322;
const HOST = `127.0.0.1:${PORT}`;
const PAGE = { 'sec-fetch-mode': 'navigate', 'sec-fetch-dest': 'document' };
const ask = (pathname, headers = {}, method = 'GET') => (
  refusal({ method, pathname, port: PORT, headers: { host: HOST, ...headers } })?.join(' ') ?? 'passes');

test('only the lab itself may ask for data', () => {
  const cases = [
    [ask('/api/demo'), 'passes'],
    [ask('/api/demo', { 'sec-fetch-site': 'same-origin', origin: `http://${HOST}` }), 'passes'],
    [ask('/api/demo', { host: `localhost:${PORT}`, origin: `http://localhost:${PORT}` }), 'passes'],
    [ask('/api/demo', { host: 'evil.example:4322' }), '403 forbidden_host'],
    [ask('/api/demo', { host: '127.0.0.1' }), '403 forbidden_host'],
    [ask('/api/demo', { host: undefined }), '403 forbidden_host'],
    [ask('/api/demo', { host: `x.localhost:${PORT}` }), '403 forbidden_host'],
    [ask('/api/demo', { origin: 'http://127.0.0.1:5173' }), '403 forbidden_origin'],
    [ask('/api/demo', { origin: 'null' }), '403 forbidden_origin'],
    [ask('/lab/config', { 'sec-fetch-site': 'same-site' }), '403 forbidden_origin'],
    [ask('/src/main.mjs', { 'sec-fetch-site': 'cross-site' }), '403 forbidden_origin'],
  ];
  for (const [seen, wanted] of cases) assert.equal(seen, wanted);
});

test('another site may link to the page, and do nothing else', () => {
  const link = { 'sec-fetch-site': 'cross-site', ...PAGE };
  assert.equal(ask('/', link), 'passes');
  assert.equal(ask('/api/demo', link), '403 forbidden_origin');
  assert.equal(ask('/', { ...link, 'sec-fetch-dest': 'iframe' }), '403 forbidden_origin');
  assert.equal(ask('/', { ...link, origin: 'http://evil.example' }), '403 forbidden_origin');
  assert.equal(ask('/', link, 'POST'), '403 forbidden_origin');
});

test('data can only be read', () => {
  for (const method of ['POST', 'PATCH', 'DELETE', 'PUT', 'HEAD']) assert.equal(ask('/api/issues/DEMO-2/meta', {}, method), '405 method_not_allowed');
  assert.equal(ask('/apiary', {}, 'HEAD'), 'passes'); // a name that only begins like data
});

test('the headers are those of the dashboard, and a nonce for the styles', () => {
  let sent;
  send({ writeHead: (status, headers) => { sent = headers; }, end() {} }, { body: '' });
  const headers = securityHeaders('abc');
  assert.match(headers['Content-Security-Policy'], /style-src 'self' 'nonce-abc'/);
  for (const [name, value] of Object.entries(headers)) assert.equal(value.replace(" 'nonce-abc'", ''), sent[name], name);
  assert.ok(!Object.keys(headers).some((name) => /access-control/i.test(name)));
});

test('ROADMAP_PARENT beats the scope of the dashboard, and without both there is no Live', () => {
  const health = { defaultScope: { parent: 'DEMO-7' } };
  assert.deepEqual(defaultParent({ env: { ROADMAP_PARENT: ' demo-1 ' }, health }), { parent: 'DEMO-1', from: 'env' });
  assert.deepEqual(defaultParent({ env: { ROADMAP_PARENT: '' }, health }), { parent: 'DEMO-7', from: 'dashboard' });
  assert.deepEqual(defaultParent({ env: {}, health: { defaultScope: null } }), { parent: null, from: null });
  assert.throws(() => defaultParent({ env: { ROADMAP_PARENT: 'not a key' }, health }), /ROADMAP_PARENT must be an issue key/);
});

test('data comes from this machine only', () => {
  assert.equal(dashboardUrl({}), 'http://127.0.0.1:4321');
  assert.equal(dashboardUrl({ ROADMAP_API: 'http://localhost:4999/x' }), 'http://localhost:4999');
  for (const wrong of ['http://example.com', 'https://127.0.0.1:4321', 'file:///etc/hosts', 'nonsense']) {
    assert.throws(() => dashboardUrl({ ROADMAP_API: wrong }), /ROADMAP_API must be http/);
  }
});
