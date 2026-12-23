// Runs `main` with captured output.

import { main } from '../bin/roadmap-ctl.mjs';
import { now } from './demo.mjs';

function capture() {
  const chunks = [];
  return { write: (chunk) => chunks.push(String(chunk)), text: () => chunks.join('') };
}

/** `json` is the parsed stdout when --json was given; parsing fails unless it is one document. */
export async function runCli(argv, deps = {}) {
  const stdout = capture();
  const stderr = capture();
  const code = await main(argv, { env: {}, now, stdout, stderr, ...deps });
  return {
    code, stdout: stdout.text(), stderr: stderr.text(), json: argv.includes('--json') ? JSON.parse(stdout.text()) : null,
  };
}
