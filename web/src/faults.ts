// Counts every fault into html[data-faults]. A script of its own and the first one of the page, so that it also sees what fails before React starts.
// What it keeps are words of the lists below and line numbers. A message, a name or a path can hold the key of an issue or what a person has typed, in any encoding, so a gap in a list costs a name and never leaks.
declare global {
  /** The first 20. */
  var ckFaults: { readonly kind: string; readonly where: string }[] | undefined;
  /** For what the browser does not report by itself. Undefined when this file did not load, and then `data-faults` is missing too. */
  var ckFault: ((kind: string, where?: string) => void) | undefined;
}
/** What JavaScript and the browser call their errors. */
const ERRORS =
  'AbortError AggregateError ConstraintError DataCloneError DataError EncodingError Error EvalError HierarchyRequestError IndexSizeError InvalidAccessError InvalidCharacterError InvalidModificationError InvalidNodeTypeError InvalidStateError NamespaceError NetworkError NotAllowedError NotFoundError NotReadableError NotSupportedError OperationError QuotaExceededError RangeError ReferenceError SecurityError SuppressedError SyntaxError TimeoutError TypeError UnknownError URIError WrongDocumentError';
/** The elements that load a file. */
const ELEMENTS = 'audio embed image img input link object script source track video';
const DIRECTIVES =
  'base-uri child-src connect-src default-src font-src form-action frame-src img-src manifest-src media-src object-src require-trusted-types-for script-src script-src-attr script-src-elem style-src style-src-attr style-src-elem trusted-types worker-src';
/** The page and the files that the build makes for it. */
const FILES = /^\/(?:index\.html|favicon\.svg|app\.css|(?:app|faults|theme|chunk-[a-z0-9]{8})\.js)?$/;

const root = document.documentElement;
const list: { readonly kind: string; readonly where: string }[] = [];
let count = 0;

/** Counts first. A thrown value can throw again when somebody looks at it, and then only its name is lost. */
function report(describe: () => readonly [kind: string, where: string]): void {
  count += 1;
  root.dataset['faults'] = String(count);
  if (list.length === 20) return;
  try {
    const [kind, where] = describe();
    list.push({ kind, where });
  } catch {
    list.push({ kind: 'unknown', where: '' });
  }
}
const known = (words: string, word: string): string => (words.split(' ').includes(word) ? word : 'unknown');
/** What was thrown can be anything, also an object that calls itself by a text of a person. */
const nameOf = (thrown: unknown): string =>
  thrown === null ? 'null' : thrown instanceof Error ? known(ERRORS, thrown.name) : typeof thrown;
/** A file of ours by its path, and one word for any other address. */
function pathOf(url: string): string {
  const at = url === '' ? null : URL.parse(url, location.href);
  if (at === null) return '';
  if (at.origin !== location.origin) return 'elsewhere';
  return FILES.test(at.pathname) ? at.pathname : at.pathname.startsWith('/api/') ? '/api' : 'other';
}
function lineOf(url: string, line: number): string {
  const path = pathOf(url);
  return FILES.test(path) ? `${path}:${line}` : path;
}
const addressOf = (target: EventTarget | null): string =>
  target instanceof HTMLImageElement
    ? target.currentSrc // also of a srcset or a picture
    : target instanceof Element
      ? (target.getAttribute('src') ?? target.getAttribute('href') ?? '')
      : '';
/** Without an error the text is that of the browser, or of whoever has made the event. */
const LOOP = 'ResizeObserver loop';
const causeOf = ({ error, message }: ErrorEvent): string => (error === null && message.startsWith(LOOP) ? LOOP : nameOf(error));

globalThis.ckFaults = list;
globalThis.ckFault = (kind, where = '') => report(() => [kind, where]);
// Before the target gets it: a file that did not load tells only its own element.
addEventListener(
  'error',
  (event: Event) =>
    report(() =>
      event instanceof ErrorEvent
        ? [`error ${causeOf(event)}`, lineOf(event.filename, event.lineno)]
        : [`load ${known(ELEMENTS, event.target instanceof Element ? event.target.localName : '')}`, pathOf(addressOf(event.target))],
    ),
  true,
);
addEventListener('unhandledrejection', (event) => report(() => [`rejection ${nameOf(event.reason)}`, '']), true);
addEventListener(
  'securitypolicyviolation',
  (event) => report(() => [`csp ${known(DIRECTIVES, event.effectiveDirective)}`, lineOf(event.sourceFile, event.lineNumber)]),
  true,
);
// The last line: a 0 says that all three listen.
root.dataset['faults'] = '0';
