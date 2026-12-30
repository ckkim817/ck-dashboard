// Every small change of one file, made on its syntax tree. A text pattern cannot do this: `a || b && false` is still true when `a` is.
// The parser is the compiler that the repository already pins (`typescript/sync`), so there is no new dependency.
import { API } from 'typescript/sync';
import * as ts from 'typescript/ast';
const K = ts.SyntaxKind;
const NOT = 'not';
/** What each operator becomes. All that TypeScript knows are here except `=` and `,`.
 *  `??` has two: as `&&` it can be null, which the compiler nearly always sees. As `||` it also throws away 0, '' and false, and only a test sees that. */
export const SWAP = {
  '===': ['!=='],
  '!==': ['==='],
  '==': ['!='],
  '!=': ['=='],
  '<': ['<='],
  '<=': ['<'],
  '>': ['>='],
  '>=': ['>'],
  in: [NOT],
  instanceof: [NOT],
  '&&': ['||'],
  '||': ['&&'],
  '??': ['&&', '||'],
  '+': ['-'],
  '-': ['+'],
  '*': ['/'],
  '/': ['*'],
  '%': ['*'],
  '**': ['*'],
  '&': ['|'],
  '|': ['&'],
  '^': ['&'],
  '<<': ['>>'],
  '>>': ['<<'],
  '>>>': ['<<'],
  '+=': ['-='],
  '-=': ['+='],
  '*=': ['/='],
  '/=': ['*='],
  '%=': ['*='],
  '**=': ['*='],
  '&=': ['|='],
  '|=': ['&='],
  '^=': ['&='],
  '<<=': ['>>='],
  '>>=': ['<<='],
  '>>>=': ['<<='],
  '&&=': ['||='],
  '||=': ['&&='],
  '??=': ['||=', '='],
};
/** Before or after one value: `-x` as `x`, `i++` as `i--`. */
export const UNARY = { '!': '', '-': '', '~': '', '+': '-', '++': '--', '--': '++' };
const LOGIC = new Set(['&&', '||', '??']);
const FILL = new Set(['&&=', '||=', '??=']);
const THROWS = "(() => { throw new Error('never run'); })()";
const isDefault = (node) => node.kind === K.BinaryExpression && node.operatorToken.kind === K.EqualsToken;
let api = null;
/** Ends the parser process. */
export const close = () => {
  api?.close();
  api = null;
};
/** [{ line, column, what, code, must }] for each mutant of `text`. `lines`: only those that touch one of these lines. `must`: V8 does not count this part, so scripts/unrun.mjs cannot see whether it ran. When nobody notices that it throws, no test ran it. */
export function mutantsOf(file, text, lines = null) {
  api ??= new API();
  const held = api.createSourceFile(file, text);
  const { sourceFile } = held;
  const out = [];
  const starts = [0];
  for (let i = 0; i < text.length; i += 1) if (text[i] === '\n') starts.push(i + 1);
  const lineOf = (at) => {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (starts[mid] <= at) low = mid;
      else high = mid - 1;
    }
    return low + 1;
  };
  const touches = (from, to) => {
    const first = lineOf(from);
    const last = lineOf(Math.max(from, to - 1));
    return !lines || [...lines].some((line) => line >= first && line <= last);
  };
  const put = (from, to, by, what, must = false) => {
    if (!touches(from, to)) return;
    const first = lineOf(from);
    const code = text.slice(0, from) + by + text.slice(to);
    if (code !== text)
      out.push({
        line: first,
        column: from - starts[first - 1] + 1,
        what: `${what}: ${text.slice(from, to).replace(/\s+/g, ' ').slice(0, 60)} -> ${by || 'nothing'}`,
        code,
        must,
      });
  };
  const at = (node) => node.getStart(sourceFile);
  const all = (node, by, what) => put(at(node), node.end, by, what);
  const never = (node, what, end = '') => {
    if (node) put(at(node), node.end, THROWS + end, `never run, ${what}`, true);
  };
  /** A call that throws hides the rest of its block from V8. Where the last of the wanted statements is reached, so are those before it. */
  const reach = (list) =>
    never(
      [...list].findLast(
        (one, i) =>
          i > 0 &&
          touches(at(one), one.end) &&
          !/^(return\s+)?assertNever\(|^(async\s+)?(function|class|type|interface)\b/.test(text.slice(at(one), one.end)),
      ),
      'rest of a block',
      ';',
    );
  /** One item of a list goes, together with the comma that belongs to it. */
  const drop = (list, i, what) => {
    if (i + 1 < list.length) put(at(list[i]), at(list[i + 1]), '', what);
    else put(i ? list[i - 1].end : at(list[i]), list[i].end, '', what);
  };
  const visit = (node) => {
    if (node.kind >= K.FirstTypeNode && node.kind <= K.LastTypeNode) return; // a type does nothing at run time, and the compiler judges it
    switch (node.kind) {
      case K.InterfaceDeclaration:
      case K.TypeAliasDeclaration:
      case K.ImportDeclaration:
        return;
      case K.DoStatement:
        never(node.expression, 'end of a loop'); // and its condition, as below
      case K.IfStatement:
      case K.WhileStatement:
        for (const by of ['true', 'false']) all(node.expression, by, 'condition');
        break;
      case K.ForStatement:
        never(node.incrementor, 'step of a loop');
        break;
      case K.ConditionalExpression:
        for (const by of ['true', 'false']) all(node.condition, by, 'condition');
        break;
      case K.BinaryExpression: {
        const op = text.slice(at(node.operatorToken), node.operatorToken.end);
        const [left, right] = [node.left, node.right].map((part) => text.slice(at(part), part.end));
        // `&&`, `||` and `??` bind differently, so the whole expression is written again with brackets
        for (const by of SWAP[op] ?? [])
          if (by === NOT) all(node, `!(${left} ${op} ${right})`, 'operator');
          else if (LOGIC.has(op)) all(node, `((${left}) ${by} (${right}))`, 'operator');
          else put(at(node.operatorToken), node.operatorToken.end, by, 'operator');
        if (LOGIC.has(op)) {
          all(node, left, 'right part gone');
          all(node, right, 'left part gone');
        }
        if (FILL.has(op)) never(node.right, 'right side');
        break;
      }
      case K.PrefixUnaryExpression: {
        const from = at(node.operand);
        const op = text.slice(at(node), from).trim();
        if (op in UNARY) put(at(node), from, UNARY[op], op === '!' ? 'not' : 'operator');
        break;
      }
      case K.PostfixUnaryExpression: {
        const from = node.operand.end;
        const op = text.slice(from, node.end).trim();
        if (op in UNARY) put(from, node.end, UNARY[op], 'operator');
        break;
      }
      case K.AwaitExpression:
        put(at(node), at(node.expression), '', 'not waited for');
        break;
      case K.TrueKeyword:
        all(node, 'false', 'value');
        break;
      case K.FalseKeyword:
        all(node, 'true', 'value');
        break;
      case K.ObjectLiteralExpression: {
        const list = [...node.properties];
        const spread = list.findIndex((p) => p.kind === K.SpreadAssignment);
        if (spread >= 0)
          list.forEach((p, i) => {
            if (i > spread) drop(list, i, 'field not set');
          });
        break;
      }
      case K.ArrayLiteralExpression: {
        const list = [...node.elements];
        list.forEach((item, i) => {
          if (item.kind === K.SpreadElement || item.kind === K.ObjectLiteralExpression) drop(list, i, 'item gone');
          if (isDefault(item)) never(item.right, 'default value');
        });
        break;
      }
      case K.Parameter:
      case K.BindingElement:
        never(node.initializer, 'default value');
        break;
      case K.PropertyAssignment:
        if (isDefault(node.initializer)) never(node.initializer.right, 'default value');
        break;
      case K.ShorthandPropertyAssignment:
        never(node.objectAssignmentInitializer, 'default value');
        break;
      case K.CaseClause:
        if (node.statements.length) put(at(node.statements[0]), node.statements.at(-1).end, '', 'case is empty');
        reach(node.statements);
        break;
      case K.DefaultClause:
      case K.Block:
        reach(node.statements);
        break;
      default:
    }
    node.forEachChild(visit);
  };
  visit(sourceFile);
  held.dispose();
  const seen = new Set();
  return out.filter(({ code }) => !seen.has(code) && seen.add(code));
}
