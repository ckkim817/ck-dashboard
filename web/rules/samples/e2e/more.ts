// e2e/ builds elements by hand inside the test page, to see that the CSP stops them.
import { spawn } from 'node:child_process';
import * as fc from 'fast-check';
export const m1 = (t: string): t is 'a' => t === 'a'; // expect: no-restricted-syntax
export const m2 = () => Math.random(); // expect: no-restricted-properties
export const m3 = 'a%00B7%b'; // expect: bun/no-restricted-text
export const legal = () => { const s = document.createElement('style'); s.innerHTML = 'a{}'; document.head.appendChild(s); return [spawn, fc.nat, '막힌다']; };
