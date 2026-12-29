import { describe, it, test } from 'node:test'; import * as fc from 'fast-check';
test('waits', async () => { await fc.assert(fc.property(fc.nat(), (n) => n >= 0)); });
describe('group', () => { it('waits too', async () => { await Promise.resolve(); }); });
export const load = async (name: string): Promise<unknown> => import(name);
