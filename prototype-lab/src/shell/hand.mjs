// What the hand means anywhere on the ground. The one gesture that finishes an issue belongs to the world itself.

const DWELL = 90; // ms on a title before the roadmap answers
const GRACE = 140; // ms off a title before it stops: the way to the next one
const STICK = 28; // px the hand has to go before another title counts, because the picture may move under it. A world can ask for more
const REACH = 8; // px beside the words that still mean them: the space between two words, and between two lines
const STILL = 6; // px a press may move and still be a click
const NOTCH = 48; // wheel distance of one page
const PAUSE = 280; // ms before the wheel counts again

/** The title that (x, y) is on, `away` 0, or the nearest one within reach. `titles` is what a world says in `describe()`. */
export function titleNear(titles, x, y) {
  let nearest = { key: null, away: REACH };
  for (const { key, quads } of titles) {
    for (const quad of quads) {
      const away = awayFrom(quad, x, y);
      if (away < nearest.away) nearest = { key, away };
    }
  }
  return nearest;
}

/** How far (x, y) is from a quad: its four corners in a row, clockwise, turned or not. */
function awayFrom(quad, x, y) {
  let [least, isInside] = [Infinity, true];
  for (let i = 0; i < 8; i += 2) {
    const [ax, ay, bx, by] = [quad[i], quad[i + 1], quad[(i + 2) % 8], quad[(i + 3) % 8]];
    const [dx, dy, px, py] = [bx - ax, by - ay, x - ax, y - ay];
    const along = Math.max(0, Math.min(1, (px * dx + py * dy) / (dx * dx + dy * dy)));
    least = Math.min(least, Math.hypot(px - along * dx, py - along * dy));
    if (dx * py < dy * px) isInside = false;
  }
  return isInside ? 0 : least;
}

const isWord = (element) => !element.childElementCount && element.textContent.trim() !== '';

/** Is this small print, or the space between two of its words? */
const isPrint = ({ clientX, clientY }) => [[0, 0], [-REACH, 0], [REACH, 0], [0, -REACH], [0, REACH]]
  .some(([dx, dy]) => document.elementFromPoint(clientX + dx, clientY + dy)?.closest('[data-text]'));

/**
 * Calls `point(key | null)`, `click(key | null, isPrint)` and `turn(-1 | 1)`. `titles()` says where the titles are as soon as they
 * stand still, `stick()` is the distance the world asks for, and while it `isBusy()` the world hears of no press.
 */
export function watchHand(ground, { titles, isBusy, point, click, turn, stick = () => STICK }) {
  let over = null;
  let timer = null;
  let at = { x: 0, y: 0 };
  let since = null; // where the hand was when a title answered
  let pressed = null; // where, and on which issue. The answer to a click may move the picture before the click comes here
  let buttons = 0; // that are down
  let rolled = 0;
  let quietUntil = 0;

  /**
   * The issue at a point: the title it is on, or a thing or a name that belongs to an issue, or the title it is close to. The box of a
   * letter is larger than its ink, so it is asked last. A word that belongs to no issue means none.
   */
  const keyAt = ({ target, clientX, clientY }) => {
    const { key: own, of } = target.closest('[data-key], [data-of]')?.dataset ?? {};
    if (!own && !of && isWord(target)) return null;
    const { key, away } = titleNear(titles(), clientX, clientY);
    return away ? of ?? key ?? own ?? null : key;
  };
  const far = (from, distance) => !from || Math.hypot(at.x - from.x, at.y - from.y) > distance;
  const aim = (key) => {
    if (key === over || !far(since, stick() ?? STICK)) return;
    over = key;
    clearTimeout(timer);
    timer = setTimeout(() => {
      since = over ? at : null;
      point(over);
    }, key ? DWELL : GRACE);
  };

  /** What the hand means. The picture may have moved, so until the hand goes on it is still the title that has answered. */
  const meant = (event) => {
    at = { x: event.clientX, y: event.clientY };
    return since && !far(since, stick() ?? STICK) ? over : keyAt(event);
  };

  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) {
    addEventListener(type, (event) => { buttons = event.buttons; }, { capture: true });
  }
  ground.addEventListener('pointermove', (event) => {
    if (event.clientX === at.x && event.clientY === at.y) return; // the picture moved, not the hand
    at = { x: event.clientX, y: event.clientY };
    if (!event.buttons) aim(keyAt(event));
  });
  ground.addEventListener('pointerleave', () => {
    since = null;
    aim(null);
  });
  ground.addEventListener('pointerdown', (event) => {
    pressed = { x: event.clientX, y: event.clientY, key: meant(event) };
    if (isBusy()) event.stopPropagation();
  }, { capture: true });
  ground.addEventListener('click', (event) => {
    at = { x: event.clientX, y: event.clientY };
    if (event.detail > 1 || far(pressed, STILL)) return; // the second click of a double click asks for nothing new
    click(pressed.key, isPrint(event));
  });
  ground.addEventListener('wheel', (event) => {
    if (event.timeStamp < quietUntil) return;
    rolled += event.deltaY;
    if (Math.abs(rolled) < NOTCH) return;
    turn(Math.sign(rolled));
    rolled = 0;
    quietUntil = event.timeStamp + PAUSE;
  }, { passive: true });

  return {
    meant,
    isDown: () => buttons > 0,
    /** The screen has changed under the hand: nothing is pointed at until it moves again. */
    forget() {
      clearTimeout(timer);
      over = since = null;
      rolled = 0;
    },
  };
}
