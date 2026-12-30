// A folder of its own for changed copies of the sources. Nothing is ever written into src/, because another check may read or copy it at the same moment.
import { cpSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
/** `put('state', 'page.ts', text)` writes one more copy beside the others, so its own imports still fit, and gives { file, url, name }. `remove()` at the end; a script that throws or is told to stop leaves nothing behind either. */
export function bench(web = path.join(import.meta.dirname, '..')) {
  const dir = mkdtempSync(path.join(realpathSync(tmpdir()), 'ck-plant-'));
  let n = 0;
  cpSync(path.join(web, 'src'), path.join(dir, 'src'), { recursive: true });
  symlinkSync(realpathSync(path.join(web, 'node_modules')), path.join(dir, 'node_modules'));
  writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
  const remove = () => rmSync(dir, { recursive: true, force: true });
  process.once('exit', remove);
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => process.exit(1));
  return {
    put(folder, of, text) {
      n += 1;
      const name = `copy-${n}-${of}`;
      const file = path.join(dir, 'src', folder, name);
      writeFileSync(file, text);
      return { file, url: pathToFileURL(file).href, name };
    },
    remove,
  };
}
