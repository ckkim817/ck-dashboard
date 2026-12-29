// Two things that faults.mjs puts into a copy of src/: components that crash, and a page that draws something else than the board. The copy has this file beside main.tsx.
import { Component, createElement, useEffect, type ReactElement, type ReactNode } from 'react';

type Drawn =
  string | { readonly tag: string; readonly properties: Readonly<Record<string, unknown>> | null; readonly children: readonly Drawn[] };
declare global {
  /** The name of the component that crashes. */
  var ckCrash: string | undefined;
  /** What the page draws as soon as the board is there. */
  var ckDrawn: Drawn | undefined;
}

const make = (drawn: Drawn): ReactNode =>
  typeof drawn === 'string' ? drawn : createElement(drawn.tag, drawn.properties, ...drawn.children.map(make));
export const instead = (at: string): ReactElement | null =>
  at === 'showing' && globalThis.ckDrawn !== undefined ? <>{make(globalThis.ckDrawn)}</> : null;

class Boundary extends Component<{ readonly children: ReactNode }> {
  override state = { isBroken: false };
  static getDerivedStateFromError(): { readonly isBroken: boolean } {
    return { isBroken: true };
  }
  override render(): ReactNode {
    return this.state.isBroken ? <p>대신 그린 글</p> : this.props.children;
  }
}
function Bomb(): never {
  throw new TypeError('비밀 제목');
}
function EffectBomb(): null {
  useEffect(() => {
    throw new RangeError('비밀 제목');
  }, []);
  return null;
}
let tries = 0;
/** React draws it once more after the first crash, and then all is well. */
function Once(): ReactElement {
  tries += 1;
  if (tries === 1) throw new TypeError('비밀 제목');
  return <p>다시 그린 글</p>;
}
const press = (): never => {
  throw new SyntaxError('비밀 제목');
};
const CRASHES: Readonly<Record<string, ReactElement>> = {
  'inside of an error boundary': (
    <Boundary>
      <Bomb />
    </Boundary>
  ),
  'without an error boundary': <Bomb />,
  'in an effect': <EffectBomb />,
  'that React recovers from': <Once />,
  'when a button is pressed': (
    <button type="button" onClick={press}>
      터지는 버튼
    </button>
  ),
};
export const Planted = (): ReactNode => CRASHES[globalThis.ckCrash ?? ''] ?? null;
