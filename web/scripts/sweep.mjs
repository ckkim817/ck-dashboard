// Removes what this process and runs that were killed have left behind. The name of such a folder holds the pid of its maker.
import { existsSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';

const isAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
};
/** The first group of `pattern` is the pid. No verdict may depend on this. */
export const sweep = (folder, pattern) => {
  for (const name of existsSync(folder) ? readdirSync(folder) : []) {
    const pid = Number(pattern.exec(name)?.[1]);
    if (!pid || (pid !== process.pid && isAlive(pid))) continue;
    try {
      rmSync(path.join(folder, name), { recursive: true, force: true, maxRetries: 5 });
    } catch {
      // the next run tries again
    }
  }
};
