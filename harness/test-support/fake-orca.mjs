#!/usr/bin/env node
// Stand-in for the Orca executable. Logs each call as one JSON line in FAKE_ORCA_LOG and prints the
// response planned for that call in FAKE_ORCA_PLAN (the last one repeats).

import { appendFileSync, existsSync, readFileSync, statSync } from 'node:fs';

const { FAKE_ORCA_LOG: log, FAKE_ORCA_PLAN: plan } = process.env;
const argv = process.argv.slice(2);
const previous = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean).length : 0;
const responses = JSON.parse(readFileSync(plan, 'utf8'));
const response = responses[Math.min(previous, responses.length - 1)];

const flag = argv.indexOf('--body-file');
const file = flag === -1 ? null : argv[flag + 1];
const body = file && {
  file,
  content: readFileSync(file).toString('base64'),
  mode: statSync(file).mode & 0o777,
};
appendFileSync(log, `${JSON.stringify({ pid: process.pid, argv, body })}\n`);

if (response.hang) {
  process.on('SIGTERM', () => {});
  setInterval(() => {}, 1000);
} else {
  process.stdout.write(response.stdout ?? JSON.stringify(response.json));
  process.stderr.write(response.stderr ?? '');
  process.exitCode = response.exit ?? 0;
}
