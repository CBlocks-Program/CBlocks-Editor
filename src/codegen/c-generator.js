/**
 * CBlocks Cコード生成器 (Internal AST -> Idiomatic C Source)
 * 正確な line <-> blockId ソースマップを同時に生成します。
 * Raw C ノードやコメントは元の書式を一切破壊せずそのまま出力します。
 */

import { formatTypeSpec, exprToBriefText } from '../core/ast.js';

const BINARY_PREC = {
  ',': 1,
  '=': 2, '+=': 2, '-=': 2, '*=': 2, '/=': 2, '%=': 2,
  '<<=': 2, '>>=': 2, '&=': 2, '^=': 2, '|=': 2,
  '?:': 3,
  '||': 4,
  '&&': 5,
  '|': 6,
  '^': 7,
  '&': 8,
  '==': 9, '!=': 9,
  '<': 10, '<=': 10, '>': 10, '>=': 10,
  '<<': 11, '>>': 11,
  '+': 12, '-': 12,
  '*': 13, '/': 13, '%': 13,
};

export function generateExpr(expr, parentPrec = 0) {
  if (expr === null || expr === undefined) return '';
  if (typeof expr === 'number' || typeof expr === 'boolean') return String(expr);
  if (typeof expr === 'string') return expr;

  switch (expr.kind) {
    case 'Literal': {
      if (expr.raw !== undefined && expr.raw !== null && expr.raw !== '') {
        return String(expr.raw);
      }
      if (expr.litType === 'string') return JSON.stringify(String(expr.value ?? ''));
      if (expr.litType === 'char') return `'${expr.value ?? ''}'`;
      return String(expr.value ?? '0');
    }
    case 'Identifier':
      return expr.name || '';
    case 'RawExpr':
      return expr.code || '';
    case 'BinaryExpr': {
      const prec = BINARY_PREC[expr.op] ?? 12;
      const lhs = generateExpr(expr.left, prec);
      const rhs = generateExpr(expr.right, prec + 1);
      const s = `${lhs} ${expr.op} ${rhs}`;
      return prec < parentPrec ? `(${s})` : s;
    }
    case 'AssignExpr': {
      const prec = 2;
      const lhs = generateExpr(expr.target, prec + 1);
      const rhs = generateExpr(expr.value, prec);
      const s = `${lhs} ${expr.op || '='} ${rhs}`;
      return prec < parentPrec ? `(${s})` : s;
    }
    case 'UnaryExpr': {
      if (expr.postfix) {
        const inner = generateExpr(expr.operand, 15);
        return `${inner}${expr.op}`;
      }
      const prec = 14;
      const inner = generateExpr(expr.operand, prec);
      const needSpace = (expr.op === 'sizeof' || expr.op === '_Alignof') && !inner.startsWith('(');
      const s = `${expr.op}${needSpace ? ' ' : ''}${inner}`;
      return prec < parentPrec ? `(${s})` : s;
    }
    case 'CallExpr': {
      const callee = generateExpr(expr.callee, 15);
      const args = (expr.args || []).map((a) => generateExpr(a, 2)).join(', ');
      return `${callee}(${args})`;
    }
    case 'IndexExpr': {
      const arr = generateExpr(expr.array, 15);
      const idx = generateExpr(expr.index, 0);
      return `${arr}[${idx}]`;
    }
    case 'MemberExpr': {
      const obj = generateExpr(expr.object, 15);
      return `${obj}${expr.op || '.'}${expr.member}`;
    }
    case 'CastExpr': {
      const typeStr = formatTypeSpec(expr.typeSpec);
      const inner = generateExpr(expr.expr, 14);
      const s = `(${typeStr})${inner}`;
      return 14 < parentPrec ? `(${s})` : s;
    }
    case 'SizeofExpr': {
      if (expr.typeSpec) return `sizeof(${formatTypeSpec(expr.typeSpec)})`;
      return `sizeof(${generateExpr(expr.expr, 0)})`;
    }
    case 'AlignofExpr':
      return `_Alignof(${formatTypeSpec(expr.typeSpec)})`;
    case 'TernaryExpr': {
      const test = generateExpr(expr.test, 4);
      const cons = generateExpr(expr.consequent, 0);
      const alt = generateExpr(expr.alternate, 3);
      const s = `${test} ? ${cons} : ${alt}`;
      return 3 < parentPrec ? `(${s})` : s;
    }
    case 'InitList': {
      const elems = (expr.elements || []).map((e) => {
        if (e && e.designator) {
          return `${e.designator} = ${generateExpr(e.value, 2)}`;
        }
        return generateExpr(e, 2);
      });
      return `{ ${elems.join(', ')} }`;
    }
    case 'CompoundLiteral':
      return `(${formatTypeSpec(expr.typeSpec)}){ ${(expr.elements || []).map((e) => generateExpr(e, 2)).join(', ')} }`;
    default:
      return exprToBriefText(expr);
  }
}

/**
 * 変数宣言の配列サフィックス整形
 */
function formatArraySuffix(typeSpec) {
  if (!typeSpec?.isArray) return '';
  if (typeSpec.arraySizes?.length) {
    return typeSpec.arraySizes.map((sz) => `[${sz ? generateExpr(sz, 0) : ''}]`).join('');
  }
  if (typeSpec.arraySize === null || typeSpec.arraySize === undefined || typeSpec.arraySize === '') {
    return '[]';
  }
  return `[${generateExpr(typeSpec.arraySize, 0)}]`;
}

function formatVarDeclarator(n) {
  if (n.rawDecl) return n.rawDecl;
  const ts = n.typeSpec || { base: 'int', pointerDepth: 0 };
  if (ts.raw && ts.raw.includes('(*)')) {
    return ts.raw.replace(/\(\s*\*\s*\)/, `(*${n.name})`);
  }
  const typeStr = formatTypeSpec(ts);
  const arrSuffix = formatArraySuffix(ts);
  const needsSpace = !typeStr.endsWith('*');
  return `${typeStr}${needsSpace ? ' ' : ''}${n.name}${arrSuffix}`;
}

function formatParam(p) {
  if (p.kind === 'Ellipsis' || p.name === '...') return '...';
  if (p.raw) return p.raw;
  if (!p.name) return formatTypeSpec(p.typeSpec);
  return formatVarDeclarator(p);
}

/**
 * TranslationUnit AST からCコードとソースマップを生成
 * @param {object} tu
 * @param {object} [opts]
 * @returns {{ code: string, lineToBlockId: Map<number, string>, blockIdToLineRange: Map<string, { start: number, end: number }> }}
 */
export function generateC(tu, opts = {}) {
  const indentUnit = opts.indent ?? '    ';
  const lines = [];
  const lineToBlockId = new Map();
  const blockIdToLineRange = new Map();

  const emitLine = (text, blockId = null) => {
    const lineNo = lines.length + 1;
    lines.push(text);
    if (blockId) {
      if (!lineToBlockId.has(lineNo)) lineToBlockId.set(lineNo, blockId);
      const prev = blockIdToLineRange.get(blockId);
      if (prev) {
        prev.end = lineNo;
      } else {
        blockIdToLineRange.set(blockId, { start: lineNo, end: lineNo });
      }
    }
  };

  const emitNode = (n, depth = 0) => {
    if (!n) return;
    const pad = indentUnit.repeat(depth);

    switch (n.kind) {
      case 'BlankLine':
        emitLine('', null);
        return;

      case 'Comment': {
        const text = n.text ?? '';
        if (n.multiline || text.includes('\n')) {
          const body = text.startsWith('/*') ? text : `/* ${text} */`;
          for (const part of body.split('\n')) {
            emitLine(`${pad}${part}`, n.id);
          }
        } else {
          const line = text.startsWith('//') ? text : `// ${text}`;
          emitLine(`${pad}${line}`, n.id);
        }
        return;
      }

      case 'RawDecl':
      case 'RawStmt': {
        const raw = n.code ?? '';
        const rawLines = raw.split('\n');
        for (const rl of rawLines) {
          emitLine(rl.length === 0 ? '' : `${pad}${rl}`, n.id);
        }
        return;
      }

      case 'IncludeDirective': {
        const delimL = n.isSystem ? '<' : '"';
        const delimR = n.isSystem ? '>' : '"';
        emitLine(`#include ${delimL}${n.header}${delimR}`, n.id);
        return;
      }

      case 'DefineDirective': {
        const params = Array.isArray(n.params) ? `(${n.params.join(', ')})` : '';
        const value = n.value !== undefined && n.value !== '' ? ` ${n.value}` : '';
        emitLine(`#define ${n.name}${params}${value}`, n.id);
        return;
      }

      case 'PragmaDirective':
        emitLine(`#pragma ${n.value || ''}`.trimEnd(), n.id);
        return;

      case 'PreprocessorDirective':
        emitLine(n.raw || `#${n.directive || ''}`, n.id);
        return;

      case 'IncludeGuard': {
        emitLine(`#ifndef ${n.macro}`, n.id);
        emitLine(`#define ${n.macro}`, n.id);
        if (n.items?.length) {
          emitLine('', null);
          emitList(n.items, depth);
          emitLine('', null);
        }
        emitLine(`#endif`, n.id);
        return;
      }

      case 'IfDefBlock': {
        const directive = n.directive || 'ifdef';
        emitLine(`#${directive} ${n.condition || ''}`.trimEnd(), n.id);
        if (n.thenItems?.length) emitList(n.thenItems, depth);
        if (n.elifBranches?.length) {
          for (const br of n.elifBranches) {
            emitLine(`#elif ${br.condition}`, n.id);
            if (br.items?.length) emitList(br.items, depth);
          }
        }
        if (n.elseItems?.length) {
          emitLine('#else', n.id);
          emitList(n.elseItems, depth);
        }
        emitLine('#endif', n.id);
        return;
      }

      case 'StructDecl':
      case 'UnionDecl': {
        const kw = n.kind === 'StructDecl' ? 'struct' : 'union';
        const typedefPrefix = n.isTypedef ? 'typedef ' : '';
        const tagPart = n.tag ? ` ${n.tag}` : '';
        if (!n.fields) {
          emitLine(`${pad}${typedefPrefix}${kw}${tagPart}${n.typedefName ? ` ${n.typedefName}` : ''};`, n.id);
          return;
        }
        emitLine(`${pad}${typedefPrefix}${kw}${tagPart} {`, n.id);
        for (const f of n.fields) {
          if (f.kind === 'Comment' || f.kind === 'RawDecl') {
            emitNode(f, depth + 1);
          } else {
            const bit = f.bitWidth !== undefined && f.bitWidth !== null ? ` : ${f.bitWidth}` : '';
            emitLine(`${indentUnit.repeat(depth + 1)}${formatVarDeclarator(f)}${bit};`, f.id || n.id);
          }
        }
        const suffix = n.isTypedef && n.typedefName ? ` ${n.typedefName}` : '';
        emitLine(`${pad}}${suffix};`, n.id);
        return;
      }

      case 'EnumDecl': {
        const typedefPrefix = n.isTypedef ? 'typedef ' : '';
        const tagPart = n.tag ? ` ${n.tag}` : '';
        emitLine(`${pad}${typedefPrefix}enum${tagPart} {`, n.id);
        const members = n.members || [];
        members.forEach((m, i) => {
          const comma = i < members.length - 1 ? ',' : '';
          const valPart = m.value !== undefined && m.value !== null ? ` = ${generateExpr(m.value, 2)}` : '';
          emitLine(`${indentUnit.repeat(depth + 1)}${m.name}${valPart}${comma}`, m.id || n.id);
        });
        const suffix = n.isTypedef && n.typedefName ? ` ${n.typedefName}` : '';
        emitLine(`${pad}}${suffix};`, n.id);
        return;
      }

      case 'TypedefDecl': {
        if (n.raw) {
          emitLine(`${pad}${n.raw.endsWith(';') ? n.raw : n.raw + ';'}`, n.id);
          return;
        }
        const typeStr = formatTypeSpec(n.typeSpec);
        emitLine(`${pad}typedef ${typeStr}${typeStr.endsWith('*') ? '' : ' '}${n.name};`, n.id);
        return;
      }

      case 'FunctionDecl': {
        const ret = formatTypeSpec(n.returnType);
        const params = (n.params || []).length
          ? n.params.map(formatParam).join(', ')
          : (n.emptyParams ? '' : 'void');
        const sep = ret.endsWith('*') ? '' : ' ';
        emitLine(`${pad}${ret}${sep}${n.name}(${params});`, n.id);
        return;
      }

      case 'FunctionDef': {
        const ret = formatTypeSpec(n.returnType);
        const params = (n.params || []).length
          ? n.params.map(formatParam).join(', ')
          : (n.emptyParams ? '' : 'void');
        const sep = ret.endsWith('*') ? '' : ' ';
        emitLine(`${pad}${ret}${sep}${n.name}(${params}) {`, n.id);
        emitList(n.body?.statements || [], depth + 1);
        emitLine(`${pad}}`, n.id);
        return;
      }

      case 'VarDecl': {
        if (n.isFuncPointer) {
          const ret = formatTypeSpec(n.returnType || { base: 'int' });
          const params = (n.paramTypes || []).join(', ') || 'void';
          const initPart = n.init ? ` = ${generateExpr(n.init, 2)}` : '';
          emitLine(`${pad}${ret} (*${n.name})(${params})${initPart};`, n.id);
          return;
        }
        const decl = formatVarDeclarator(n);
        const initPart = n.init !== undefined && n.init !== null ? ` = ${generateExpr(n.init, 2)}` : '';
        emitLine(`${pad}${decl}${initPart};`, n.id);
        return;
      }

      case 'ReallocStmt': {
        // 失敗時に元のポインタを失わない安全な一時ポインタ展開
        const ptrName = n.varName || 'ptr';
        const tmpName = `_tmp_${ptrName.replace(/[^a-zA-Z0-9_]/g, '_')}`;
        const sizeCode = generateExpr(n.sizeExpr, 2) || 'sizeof(int) * 8';
        emitLine(`${pad}void *${tmpName} = realloc(${ptrName}, ${sizeCode});`, n.id);
        emitLine(`${pad}if (${tmpName} != NULL) {`, n.id);
        emitLine(`${pad}${indentUnit}${ptrName} = ${tmpName};`, n.id);
        emitLine(`${pad}}`, n.id);
        return;
      }

      case 'FreeStmt': {
        const target = typeof n.target === 'string' ? n.target : generateExpr(n.target, 0);
        emitLine(`${pad}free(${target});`, n.id);
        if (n.setNullAfter) {
          emitLine(`${pad}${target} = NULL;`, n.id);
        }
        return;
      }

      case 'ExprStmt': {
        const code = generateExpr(n.expr, 0);
        emitLine(`${pad}${code};`, n.id);
        return;
      }

      case 'BlockStmt': {
        emitLine(`${pad}{`, n.id);
        emitList(n.statements || [], depth + 1);
        emitLine(`${pad}}`, n.id);
        return;
      }

      case 'IfStmt': {
        const cond = generateExpr(n.test, 0) || '1';
        emitLine(`${pad}if (${cond}) {`, n.id);
        emitList(n.consequent?.statements || [], depth + 1);
        let alt = n.alternate;
        while (alt && alt.kind === 'IfStmt') {
          emitLine(`${pad}} else if (${generateExpr(alt.test, 0) || '1'}) {`, alt.id);
          emitList(alt.consequent?.statements || [], depth + 1);
          alt = alt.alternate;
        }
        if (alt) {
          emitLine(`${pad}} else {`, n.id);
          emitList(alt.statements || (alt.kind === 'BlockStmt' ? alt.statements : [alt]), depth + 1);
        }
        emitLine(`${pad}}`, n.id);
        return;
      }

      case 'WhileStmt': {
        const cond = generateExpr(n.test, 0) || '1';
        emitLine(`${pad}while (${cond}) {`, n.id);
        emitList(n.body?.statements || [], depth + 1);
        emitLine(`${pad}}`, n.id);
        return;
      }

      case 'DoWhileStmt': {
        emitLine(`${pad}do {`, n.id);
        emitList(n.body?.statements || [], depth + 1);
        emitLine(`${pad}} while (${generateExpr(n.test, 0) || '0'});`, n.id);
        return;
      }

      case 'ForStmt': {
        let initStr = '';
        if (n.init) {
          if (n.init.kind === 'VarDecl') {
            const decl = formatVarDeclarator(n.init);
            const initVal = n.init.init !== undefined && n.init.init !== null ? ` = ${generateExpr(n.init.init, 2)}` : '';
            initStr = `${decl}${initVal}`;
          } else {
            initStr = generateExpr(n.init, 0);
          }
        }
        const testStr = n.test ? generateExpr(n.test, 0) : '';
        const updateStr = n.update ? generateExpr(n.update, 0) : '';
        emitLine(`${pad}for (${initStr}; ${testStr}; ${updateStr}) {`, n.id);
        emitList(n.body?.statements || [], depth + 1);
        emitLine(`${pad}}`, n.id);
        return;
      }

      case 'SwitchStmt': {
        emitLine(`${pad}switch (${generateExpr(n.discriminant, 0)}) {`, n.id);
        for (const c of n.cases || []) {
          emitNode(c, depth + 1);
        }
        emitLine(`${pad}}`, n.id);
        return;
      }

      case 'CaseClause': {
        if (n.isDefault || n.test === null) {
          emitLine(`${pad}default:`, n.id);
        } else {
          emitLine(`${pad}case ${generateExpr(n.test, 0)}:`, n.id);
        }
        emitList(n.statements || [], depth + 1);
        return;
      }

      case 'BreakStmt':
        emitLine(`${pad}break;`, n.id);
        return;

      case 'ContinueStmt':
        emitLine(`${pad}continue;`, n.id);
        return;

      case 'ReturnStmt':
        if (n.value !== undefined && n.value !== null && n.value !== '') {
          emitLine(`${pad}return ${generateExpr(n.value, 0)};`, n.id);
        } else {
          emitLine(`${pad}return;`, n.id);
        }
        return;

      case 'GotoStmt':
        emitLine(`${pad}goto ${n.label};`, n.id);
        return;

      case 'LabelStmt':
        emitLine(`${indentUnit.repeat(Math.max(0, depth - 1))}${n.label}:`, n.id);
        if (n.stmt) emitNode(n.stmt, depth);
        return;

      case 'InlineAsmStmt':
        emitLine(`${pad}__asm__ volatile(${JSON.stringify(n.code || 'nop')});`, n.id);
        return;

      case 'EmptyStmt':
        emitLine(`${pad};`, n.id);
        return;

      default:
        if (n.code) {
          emitLine(`${pad}${n.code}`, n.id);
        }
        return;
    }
  };

  const emitList = (items, depth) => {
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      emitNode(item, depth);
      if (depth === 0 && i < items.length - 1) {
        const next = items[i + 1];
        const isDirectivePair =
          (item.kind === 'IncludeDirective' || item.kind === 'DefineDirective' || item.kind === 'PragmaDirective') &&
          (next.kind === 'IncludeDirective' || next.kind === 'DefineDirective' || next.kind === 'PragmaDirective');
        if (!isDirectivePair && item.kind !== 'BlankLine' && next.kind !== 'BlankLine') {
          emitLine('', null);
        }
      }
    }
  };

  emitList(tu?.items || [], 0);
  const code = lines.join('\n') + (lines.length ? '\n' : '');
  return { code, lineToBlockId, blockIdToLineRange };
}
