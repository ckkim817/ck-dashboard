export function Globals() {
  void fetch('/api/snapshot'); // G1 fetch expect: no-restricted-globals
  localStorage.setItem('a', 'b'); // G2 localStorage expect: no-restricted-globals
  history.pushState(null, '', '/'); // G3 history expect: no-restricted-globals
  window.focus(); // G4 window expect: no-restricted-globals
  const where = globalThis.innerWidth; // G5 globalThis expect: no-restricted-globals
  return <p>{location.href}{where}</p>; // G6 location expect: no-restricted-globals
}
