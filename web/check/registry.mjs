// A registry on 127.0.0.1 for the tests of the lockfile guard. Every package is made up.
import { createHash } from 'node:crypto';
import http from 'node:http';
import { gzipSync } from 'node:zlib';

const DAY = 864e5;
/** A .tgz with these files, always the same bytes for the same files. */
export function tarOf(files) {
  const blocks = [];
  for (const [name, text] of Object.entries(files)) {
    const body = Buffer.from(text);
    const head = Buffer.alloc(512);
    head.write(`package/${name}`, 0);
    head.write('0000755\0', 100);
    head.write('0000000\0', 108);
    head.write('0000000\0', 116);
    head.write(`${body.length.toString(8).padStart(11, '0')}\0`, 124);
    head.write('00000000000\0', 136);
    head.write('        ', 148); // the checksum counts its own place as blanks
    head.write('0', 156);
    head.write('ustar\0' + '00', 257);
    const sum = head.reduce((all, byte) => all + byte, 0);
    head.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
    blocks.push(head, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]), { level: 9 });
}

/** `list` is [{ name, version, days, files, ...fields of package.json }]. Returns Map(name -> Map(version -> { manifest, bytes, at, integrity })). */
export function shelf(list) {
  const out = new Map();
  for (const { name, version, days, files = {}, ...fields } of list) {
    const manifest = { name, version, ...fields };
    const bytes = tarOf({ 'package.json': JSON.stringify(manifest), 'index.js': `module.exports = '${name}@${version}';\n`, ...files });
    const integrity = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
    if (!out.has(name)) out.set(name, new Map());
    out.get(name).set(version, { manifest, bytes, at: Date.now() - days * DAY, integrity });
  }
  return out;
}

const NAME = String.raw`((?:@[^/]+\/)?[^/]+)`;
const VERSION = String.raw`(\d+\.\d+\.\d+(?:-[\w.]+)?)`;
const ARCHIVE = new RegExp(`^/${NAME}/-/.*-${VERSION}\\.tgz$`);
const ONE = new RegExp(`^/${NAME}/${VERSION}$`);
/**
 * { url, log, close() } with one line of `log` per request. `fault(path, count)` can spoil an answer, where `count` says how often this path was asked for:
 * { hang }, { reset }, { html } or { status, headers, body }.
 */
export async function serve(packages, { fault = () => null } = {}) {
  const log = [];
  const count = new Map();
  let url = '';
  const docOf = (name, version) => {
    const { manifest, bytes, integrity } = packages.get(name).get(version);
    const tarball = `${url}/${name}/-/${name.split('/').at(-1)}-${version}.tgz`;
    return { ...manifest, _id: `${name}@${version}`, dist: { integrity, shasum: createHash('sha1').update(bytes).digest('hex'), tarball } };
  };
  const answer = (at) => {
    const json = (value) => ({ status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify(value) });
    const [, name, version] = ARCHIVE.exec(at) ?? ONE.exec(at) ?? [];
    const one = packages.get(name)?.get(version);
    if (one && ARCHIVE.test(at))
      return {
        status: 200,
        headers: { 'content-type': 'application/octet-stream', 'last-modified': new Date(one.at).toUTCString() },
        body: one.bytes,
      };
    if (one) return json(docOf(name, version));
    const all = packages.get(at.slice(1));
    if (!all) return { ...json({ error: 'not found' }), status: 404 };
    return json({
      name: at.slice(1),
      'dist-tags': { latest: [...all.keys()].at(-1) },
      versions: Object.fromEntries([...all.keys()].map((key) => [key, docOf(at.slice(1), key)])),
      time: Object.fromEntries([...all].map(([key, { at: time }]) => [key, new Date(time).toISOString()])),
    });
  };
  const server = http.createServer((request, response) => {
    const at = decodeURIComponent(request.url);
    log.push(`${request.method} ${at}`);
    count.set(at, (count.get(at) ?? 0) + 1);
    const wrong = fault(at, count.get(at));
    if (wrong?.hang) return;
    if (wrong?.reset) {
      request.socket.destroy();
      return;
    }
    const login = { status: 200, headers: { 'content-type': 'text/html' }, body: '<html>please log in</html>' };
    const { status, headers = {}, body = '' } = wrong?.html ? login : (wrong ?? answer(at));
    response.writeHead(status, headers).end(request.method === 'HEAD' ? undefined : body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  url = `http://127.0.0.1:${server.address().port}`;
  const close = () =>
    new Promise((resolve) => {
      server.close(resolve);
      server.closeAllConnections();
    });
  return { url, log, close };
}
