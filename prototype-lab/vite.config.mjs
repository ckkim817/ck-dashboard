import { readFileSync } from 'node:fs';

import { labServer } from './server/lab.mjs';

const SPECIMEN = /^\/lab\/specimen\/(cycle|rich|busy)$/;

const specimen = (pathname) => {
  const [, name] = SPECIMEN.exec(pathname) ?? [];
  return name ? readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url)) : null;
};

export default {
  plugins: [labServer({ load: () => import('../harness/dashboard/server.mjs'), specimen })],
  server: { port: Number(process.env.LAB_PORT ?? 4322) },
  // Named here, so that the first visit does not find a new library and load the page twice.
  optimizeDeps: {
    include: [
      'gsap', 'gsap/Draggable', 'gsap/Flip', 'gsap/InertiaPlugin', 'gsap/SplitText', 'motion', 'd3-shape',
      'three', 'three/addons/postprocessing/Pass.js',
    ],
  },
  logLevel: 'warn',
};
