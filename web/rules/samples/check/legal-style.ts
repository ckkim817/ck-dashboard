// The control of the CSP test builds a style element by hand, inside the page.
export const f = (): void => { const s = document.createElement('style'); s.textContent = 'a{}'; document.head.append(s); };
