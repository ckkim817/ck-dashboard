// Chrome over its own protocol, without a dependency. Always headless: the tools never open a window on the desktop.

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { changed, decode } from './pixels.mjs';

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
export const STEADY = 24; // the GPU smooths a few edge pixels differently every time. What a person could see changes more than this
const PRESSED = { Tab: 9, Enter: 13, Escape: 27, Space: 32, ArrowLeft: 37, ArrowRight: 39 }; // without its number Chrome does nothing with such a key

/** `vsync: false` lets frames run as fast as they can, for the bench. */
export async function openChrome({ vsync = true } = {}) {
  const folder = mkdtempSync(path.join(os.tmpdir(), 'ckd-lab-chrome-'));
  // On a low battery Chrome draws 30 frames a second, unless somebody has turned that off.
  writeFileSync(path.join(folder, 'Local State'), JSON.stringify({ performance_tuning: { battery_saver_mode: { state: 0 } } }));
  // Over a pipe and not a port: Chrome quits by itself when the pipe closes, so a tool that crashes leaves nothing behind.
  const chrome = spawn(CHROME, [
    '--headless=new', `--user-data-dir=${folder}`, '--remote-debugging-pipe', '--no-first-run', '--hide-scrollbars',
    '--force-color-profile=srgb', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling', ...(vsync ? [] : ['--disable-gpu-vsync', '--disable-frame-rate-limit']), 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const [, , , out, back] = chrome.stdio;
  const gone = new Promise((resolve) => { chrome.once('exit', resolve); });
  const waiting = new Map();
  const listeners = new Set();
  let last = 0;
  const fail = (error) => {
    for (const { reject } of waiting.values()) reject(error);
    waiting.clear();
  };
  chrome.once('error', fail);
  gone.then(() => fail(new Error('Chrome is gone')));
  out.on('error', () => {}); // Chrome may go before the last message arrives
  function receive(message) {
    if (!message.id) {
      for (const listener of listeners) listener(message);
      return;
    }
    const { resolve, reject } = waiting.get(message.id) ?? {};
    waiting.delete(message.id);
    if (message.error) reject?.(new Error(message.error.message));
    else resolve?.(message.result);
  }
  let parts = [];
  back.setEncoding('utf8').on('data', (chunk) => {
    chunk.split('\0').forEach((part, index) => { // every message ends with a zero
      if (index) {
        receive(JSON.parse(parts.join('')));
        parts = [];
      }
      parts.push(part);
    });
  });
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    last += 1;
    waiting.set(last, { resolve, reject });
    out.write(`${JSON.stringify({ id: last, method, params, sessionId })}\0`);
  });
  await send('Browser.getVersion');

  return {
    open: (url, options) => openPage({ send, listeners }, url, options),
    async close() {
      send('Browser.close').catch(() => {}); // the pipe may close before the answer comes, so only the exit counts
      await Promise.race([gone, sleep(2500).then(() => chrome.kill('SIGKILL'))]);
      for (const stream of [out, back]) stream.destroy(); // an updater that Chrome started may still hold them
      rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}

/** A page in its own window, because a tab in the background is painted in parts. */
async function openPage({ send, listeners }, url, { width = 1600, height = 1000, dpr = 1, reduced = false, before = null } = {}) {
  const { targetId } = await send('Target.createTarget', { url: 'about:blank', newWindow: true });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  const page = {
    send: (method, params) => send(method, params, sessionId),
    log: [], // console errors and warnings, exceptions, and what the browser itself complains about
    requests: [],
    on(method, listener) {
      listeners.add((message) => { if (message.sessionId === sessionId && message.method === method) listener(message.params); });
    },
    async evaluate(expression) {
      const { result, exceptionDetails: wrong } = await page.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (wrong) throw new Error(wrong.exception?.description ?? wrong.text);
      return result.value;
    },
    async until(expression, ms = 20_000) {
      for (const end = Date.now() + ms; Date.now() < end; await sleep(60)) {
        // Chrome can lose an answer while a page loads. Then we ask again.
        if (await Promise.race([page.evaluate(expression), sleep(3000)]).catch(() => false)) return true;
      }
      return false;
    },
    /** Laid out and at rest. Fails loudly, with what the console said, and at once when the page is broken. */
    async ready(ms = 20_000) {
      const broken = () => page.log.some((line) => /^(exception|error)/.test(line));
      const end = Date.now() + ms;
      while (Date.now() < end && !broken()) {
        if (await page.until("document.documentElement.dataset.ready === '1'", 400)) return page;
      }
      throw new Error(`${url} never came to rest: ${[...new Set(page.log)].slice(0, 3).join(' | ')}`);
    },
    /** A picture counts only when the next one looks the same. `moving` takes the first one. */
    async picture({ moving = false, ...options } = {}) {
      let png = null;
      for (let tries = 0; tries < 25; tries += 1) {
        const { data } = await page.send('Page.captureScreenshot', { format: 'png', ...options });
        const next = Buffer.from(data, 'base64');
        if (moving || (png && (next.equals(png) || changed(decode(next), decode(png), STEADY) === 0))) return next;
        png = next;
        await sleep(40);
      }
      throw new Error(`${url} never stopped changing`);
    },
    mouse: (type, x, y, { buttons = type === 'mouseReleased' ? 0 : 1, ...rest } = {}) => page.send('Input.dispatchMouseEvent', {
      type, x, y, buttons, button: buttons || type !== 'mouseMoved' ? 'left' : 'none', clickCount: type === 'mouseMoved' ? 0 : 1, ...rest,
    }),
    move: (x, y) => page.mouse('mouseMoved', x, y, { buttons: 0 }),
    /** `times` 2 is a double click. */
    async click(x, y, times = 1) {
      await page.move(x, y);
      for (let clickCount = 1; clickCount <= times; clickCount += 1) {
        await page.mouse('mousePressed', x, y, { clickCount });
        await page.mouse('mouseReleased', x, y, { clickCount });
      }
    },
    key: (type, code, { key = code, text } = {}) => page.send('Input.dispatchKeyEvent', {
      type, code, key, ...(PRESSED[code] ? { windowsVirtualKeyCode: PRESSED[code] } : {}), ...(text && type === 'keyDown' ? { text } : {}),
    }),
    async press(code, options = code === 'Enter' ? { text: '\r' } : {}) {
      await page.key('keyDown', code, options);
      await page.key('keyUp', code, options);
    },
    close: () => send('Target.closeTarget', { targetId }),
  };
  page.on('Runtime.consoleAPICalled', ({ type, args }) => {
    if (['error', 'warning', 'assert'].includes(type)) page.log.push(`${type}: ${args.map((arg) => arg.value ?? arg.description).join(' ')}`);
  });
  page.on('Runtime.exceptionThrown', ({ exceptionDetails: wrong }) => page.log.push(`exception: ${wrong.exception?.description ?? wrong.text}`));
  page.on('Log.entryAdded', ({ entry }) => page.log.push(`${entry.level}: ${entry.text}`));
  page.on('Network.requestWillBeSent', ({ request }) => page.requests.push(`${request.method} ${request.url}`));
  for (const domain of ['Page', 'Runtime', 'Log', 'Network']) await page.send(`${domain}.enable`);
  await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: false });
  if (reduced) await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await before?.(page);
  await page.send('Page.navigate', { url });
  return page;
}
