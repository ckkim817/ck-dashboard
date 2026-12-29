// A move of the camera over the land: it turns, scales and shifts what is seen. Kept as `z -> a z + b` in complex numbers, so
// that any part of the move is a move as well.

const times = ([a, b], [c, d]) => [a * c - b * d, a * d + b * c];
const over = ([a, b], [c, d]) => [(a * c + b * d) / (c * c + d * d), (b * c - a * d) / (c * c + d * d)];

export const STILL = { scale: 1, turn: 0, a: [1, 0], b: [0, 0] };

/** The move that brings the point `from` to the point `to`. */
export function cameraTo(from, to, { scale = 1, turn = 0 } = {}) {
  const a = [scale * Math.cos(turn), scale * Math.sin(turn)];
  const [x, y] = times(a, from);
  return { scale, turn, a, b: [to[0] - x, to[1] - y] };
}

/** `share` of a move. Below 0 it is the way back. */
export function part({ scale, turn, a, b }, share) {
  const size = scale ** share;
  const own = [size * Math.cos(turn * share), size * Math.sin(turn * share)];
  const isShift = Math.hypot(a[0] - 1, a[1]) < 1e-6;
  return {
    scale: size, turn: turn * share, a: own,
    b: isShift ? [b[0] * share, b[1] * share] : times(b, over([own[0] - 1, own[1]], [a[0] - 1, a[1]])),
  };
}

/** First `then`, and what comes out of it through `move`. */
export const after = (then, move) => ({
  scale: move.scale * then.scale, turn: move.turn + then.turn, a: times(move.a, then.a), b: moved(move, then.b),
});

export function moved({ a, b }, point) {
  const [x, y] = times(a, point);
  return [x + b[0], y + b[1]];
}

/** For `setTransform` and for CSS. */
export const matrixOf = ({ a, b }) => [a[0], a[1], -a[1], a[0], b[0], b[1]];
