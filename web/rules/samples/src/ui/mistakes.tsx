import { useEffect, useState } from 'react'; // expect: @typescript-eslint/no-restricted-imports
declare const send: (n: number) => Promise<void>; // expect: no-restricted-syntax
export function Mistakes({ id, html }: { readonly id: number; readonly html: string }) {
  const [n, set] = useState(0);
  useEffect(() => { set(id); }, [id]); // R1 setState at once inside an effect expect: react-hooks/set-state-in-effect
  useEffect(() => { void send(id + n); }, []); // R2 missing dependencies expect: react-hooks/exhaustive-deps
  if (id > 1) { const [late] = useState(0); return <i>{late}</i>; } // R3 conditional hook expect: react-hooks/rules-of-hooks
  return <section>
    <div onClick={() => { set(1); }}>open</div>{/* R4 click without a key, R5 click on a static element expect: jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
    <img src="/a.png" />{/* R6 no alt expect: jsx-a11y/alt-text */}
    <button onClick={() => { set(2); }}>{n}</button>{/* R7 no type expect: react/button-has-type */}
    <p dangerouslySetInnerHTML={{ __html: html }} />{/* R8 HTML from text expect: react/no-danger */}
    <a>x</a>{/* R9 no href expect: jsx-a11y/anchor-is-valid */}
    <input autoFocus />{/* R10 takes the focus expect: jsx-a11y/no-autofocus */}
  </section>;
}
