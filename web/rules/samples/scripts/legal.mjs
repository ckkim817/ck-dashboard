import { readFileSync } from 'node:fs';
const found = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
export const names = Object.keys(found.dependencies ?? {});
export const load = async (name) => import(name);
