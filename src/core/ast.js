/**
 * CBlocks 内部AST（抽象構文木）データモデル
 * Block Editor ⇔ Internal AST ⇔ Text Editor の共通データ基盤。
 * すべてのノードは安定した blockId / id と位置情報 span、メタデータを保持します。
 */

import { createId, ensureId } from './ids.js';

export const AST_VERSION = 1;

/**
 * 共通ASTノード生成
 * @param {string} kind
 * @param {Record<string, any>} props
 * @param {string} [id]
 */
export function node(kind, props = {}, id = undefined) {
  const prefix =
    kind === 'TranslationUnit' ? 'tu' :
    kind === 'FunctionDef' || kind === 'FunctionDecl' ? 'fn' :
    kind === 'VarDecl' || kind === 'ParamDecl' ? 'var' :
    'blk';
  return {
    id: ensureId(id, prefix),
    kind,
    ...props,
  };
}

export function createTranslationUnit(items = [], props = {}) {
  return node('TranslationUnit', {
    version: AST_VERSION,
    items,
    ...props,
  }, props.id);
}

export function createTypeSpec(base = 'int', opts = {}) {
  return {
    base,                   // 'int' | 'char' | 'float' | 'double' | 'void' | 'struct Foo' | 'size_t' etc.
    pointerDepth: opts.pointerDepth ?? 0,
    pointerQualifiers: opts.pointerQualifiers ? [...opts.pointerQualifiers] : [],
    qualifiers: opts.qualifiers ? [...opts.qualifiers] : [],   // 'const' | 'volatile' | 'restrict' | '_Atomic'
    storage: opts.storage ? [...opts.storage] : [],            // 'static' | 'extern' | 'inline' | '_Alignas(...)'
    signedness: opts.signedness ?? '',                         // '' | 'signed' | 'unsigned'
    lengthMod: opts.lengthMod ?? '',                           // '' | 'short' | 'long' | 'long long'
    isArray: Boolean(opts.isArray),
    arraySize: opts.arraySize ?? null,                         // Expr node or string or null (for [])
    raw: opts.raw ?? null,
    alignAs: opts.alignAs ?? null,
  };
}

/**
 * TypeSpec を標準的なC言語の型文字列に整形
 * @param {object} t
 * @returns {string}
 */
export function formatTypeSpec(t, opts = {}) {
  if (!t) return 'int';
  if (typeof t === 'string') return t;
  if (t.raw && !opts.ignoreRaw) return t.raw;

  const parts = [];
  if (t.alignAs) parts.push(`_Alignas(${t.alignAs})`);
  if (t.storage?.length) parts.push(...t.storage);
  if (t.qualifiers?.length) parts.push(...t.qualifiers);
  if (t.signedness) parts.push(t.signedness);
  if (t.lengthMod) parts.push(t.lengthMod);
  if (t.base) parts.push(t.base);

  let str = parts.join(' ').replace(/\s+/g, ' ').trim() || 'int';
  const depth = t.pointerDepth ?? 0;
  for (let i = 0; i < depth; i++) {
    const pq = t.pointerQualifiers?.[i];
    str += (i === 0 ? ' *' : '*') + (pq ? `${pq} ` : '');
  }
  return str.trim();
}

/**
 * C言語の型文字列を構造化 TypeSpec に変換
 * @param {string} typeStr
 * @returns {object}
 */
export function parseTypeString(typeStr) {
  const s = (typeStr || 'int').trim();
  if (!s) return createTypeSpec('int');

  // 関数ポインタなど複雑な型は raw 保持
  if (s.includes('(') && s.includes(')')) {
    return createTypeSpec(s, { raw: s });
  }

  let working = s;
  let pointerDepth = 0;
  const pointerQualifiers = [];
  // 末尾の * とポインタ修飾子を分離
  const starIdx = working.indexOf('*');
  if (starIdx !== -1) {
    const ptrPart = working.slice(starIdx);
    working = working.slice(0, starIdx).trim();
    const segments = ptrPart.split('*').slice(1);
    pointerDepth = segments.length;
    for (const seg of segments) {
      pointerQualifiers.push(seg.trim());
    }
  }

  const tokens = working.split(/\s+/).filter(Boolean);
  const storage = [];
  const qualifiers = [];
  let signedness = '';
  const lengthTokens = [];
  const baseTokens = [];
  let alignAs = null;

  for (const tok of tokens) {
    if (tok === 'static' || tok === 'extern' || tok === 'inline' || tok === 'register' || tok === 'auto') {
      storage.push(tok);
    } else if (tok === 'const' || tok === 'volatile' || tok === 'restrict' || tok === '_Atomic') {
      qualifiers.push(tok);
    } else if (tok === 'signed' || tok === 'unsigned') {
      signedness = tok;
    } else if (tok === 'short' || tok === 'long') {
      lengthTokens.push(tok);
    } else if (tok.startsWith('_Alignas(')) {
      alignAs = tok.slice(9, -1);
    } else {
      baseTokens.push(tok);
    }
  }

  let base = baseTokens.join(' ');
  const lengthMod = lengthTokens.join(' ');
  if (!base) {
    base = lengthMod || signedness ? 'int' : 'int';
  }

  return createTypeSpec(base, {
    pointerDepth,
    pointerQualifiers,
    qualifiers,
    storage,
    signedness,
    lengthMod,
    alignAs,
  });
}

/**
 * 深い複製（IDを保持するか新規発番するか選択可）
 */
export function cloneAst(value, regenerateIds = false) {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => cloneAst(item, regenerateIds));
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (k === 'id' && regenerateIds && typeof v === 'string') {
      const prefix = v.split('_')[0] || 'blk';
      out[k] = createId(prefix);
    } else {
      out[k] = cloneAst(v, regenerateIds);
    }
  }
  return out;
}

/**
 * AST全ノードを再帰的に走査
 * @param {object} root
 * @param {(n: object, parent: object|null, key: string|null, index: number|null) => void} visitor
 */
export function walkAst(root, visitor, parent = null, key = null, index = null) {
  if (!root || typeof root !== 'object') return;
  if (Array.isArray(root)) {
    for (let i = 0; i < root.length; i++) {
      walkAst(root[i], visitor, parent, key, i);
    }
    return;
  }
  if (typeof root.kind === 'string') {
    visitor(root, parent, key, index);
  }
  for (const [k, v] of Object.entries(root)) {
    if (k === 'span' || k === 'meta' || k === 'typeSpec') continue;
    if (v && typeof v === 'object') {
      walkAst(v, visitor, root, k, null);
    }
  }
}

/**
 * 指定IDのノードを検索
 */
export function findNodeById(root, targetId) {
  if (!root || !targetId) return null;
  let found = null;
  walkAst(root, (n) => {
    if (!found && n.id === targetId) found = n;
  });
  return found;
}

/**
 * 指定IDノードの親コンテナ配列とインデックスを検索
 */
export function findNodeLocation(root, targetId) {
  let result = null;
  function search(obj, parent, key) {
    if (result || !obj || typeof obj !== 'object') return;
    if (Array.isArray(obj)) {
      for (let i = 0; i < obj.length; i++) {
        const item = obj[i];
        if (item && typeof item === 'object' && item.id === targetId) {
          result = { node: item, parent, key, list: obj, index: i };
          return;
        }
        search(item, parent, key);
      }
      return;
    }
    for (const [k, v] of Object.entries(obj)) {
      if (k === 'span' || k === 'meta' || k === 'typeSpec') continue;
      if (v && typeof v === 'object') {
        if (v.id === targetId) {
          result = { node: v, parent: obj, key: k, list: null, index: -1 };
          return;
        }
        search(v, obj, k);
      }
    }
  }
  search(root, null, null);
  return result;
}

/**
 * 式の簡易テキスト表現（ブロック内ラベル表示・インスペクタ用）
 */
export function exprToBriefText(expr) {
  if (expr === null || expr === undefined) return '';
  if (typeof expr === 'string' || typeof expr === 'number' || typeof expr === 'boolean') {
    return String(expr);
  }
  switch (expr.kind) {
    case 'Literal':
      return expr.raw ?? String(expr.value ?? '');
    case 'Identifier':
      return expr.name ?? '';
    case 'BinaryExpr':
      return `${exprToBriefText(expr.left)} ${expr.op} ${exprToBriefText(expr.right)}`;
    case 'UnaryExpr':
      return expr.postfix
        ? `${exprToBriefText(expr.operand)}${expr.op}`
        : `${expr.op}${exprToBriefText(expr.operand)}`;
    case 'AssignExpr':
      return `${exprToBriefText(expr.target)} ${expr.op || '='} ${exprToBriefText(expr.value)}`;
    case 'CallExpr':
      return `${exprToBriefText(expr.callee)}(${(expr.args || []).map(exprToBriefText).join(', ')})`;
    case 'IndexExpr':
      return `${exprToBriefText(expr.array)}[${exprToBriefText(expr.index)}]`;
    case 'MemberExpr':
      return `${exprToBriefText(expr.object)}${expr.op || '.'}${expr.member}`;
    case 'CastExpr':
      return `(${formatTypeSpec(expr.typeSpec)})${exprToBriefText(expr.expr)}`;
    case 'SizeofExpr':
      return expr.typeSpec ? `sizeof(${formatTypeSpec(expr.typeSpec)})` : `sizeof(${exprToBriefText(expr.expr)})`;
    case 'AlignofExpr':
      return `_Alignof(${formatTypeSpec(expr.typeSpec)})`;
    case 'TernaryExpr':
      return `${exprToBriefText(expr.test)} ? ${exprToBriefText(expr.consequent)} : ${exprToBriefText(expr.alternate)}`;
    case 'InitList':
      return `{ ${(expr.elements || []).map(exprToBriefText).join(', ')} }`;
    case 'RawExpr':
      return expr.code ?? '';
    default:
      return expr.code ?? expr.name ?? '';
  }
}

/**
 * 変数や識別子の参照数を数える（MemoryPair削除警告用）
 */
export function collectVariableReferences(root, varName, excludeIds = new Set()) {
  const refs = [];
  if (!root || !varName) return refs;
  walkAst(root, (n) => {
    if (excludeIds.has(n.id)) return;
    if (n.kind === 'Identifier' && n.name === varName) {
      refs.push(n);
    } else if (n.kind === 'VarDecl' && n.name === varName && !excludeIds.has(n.id)) {
      refs.push(n);
    } else if (n.kind === 'RawStmt' || n.kind === 'RawExpr' || n.kind === 'RawDecl') {
      const re = new RegExp(`\\b${varName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`);
      if (re.test(n.code || '')) refs.push(n);
    }
  });
  return refs;
}

/**
 * ファイル内のトップレベルおよびブロック内の文リストを取得
 */
export function getStatements(container) {
  if (!container) return [];
  if (container.kind === 'TranslationUnit') return container.items ?? [];
  if (container.kind === 'BlockStmt') return container.statements ?? [];
  if (container.kind === 'FunctionDef') return container.body?.statements ?? [];
  if (container.kind === 'IncludeGuard') return container.items ?? [];
  if (container.kind === 'IfDefBlock') return container.thenItems ?? [];
  return [];
}

/**
 * ノードがブロック内に子文を持てるか判定
 */
export const CONTAINER_KINDS = new Set([
  'FunctionDef',
  'IfStmt',
  'WhileStmt',
  'DoWhileStmt',
  'ForStmt',
  'SwitchStmt',
  'CaseClause',
  'BlockStmt',
  'StructDecl',
  'UnionDecl',
  'EnumDecl',
  'IncludeGuard',
  'IfDefBlock',
]);

/**
 * 日本語C標準メタデータ
 */
export const C_STANDARDS = {
  c11: {
    id: 'c11',
    label: 'C11 (ISO/IEC 9899:2011)',
    short: 'C11',
    features: ['_Atomic', '_Alignas', '_Alignof', '_Static_assert', '_Generic', '_Bool'],
    notes: 'マルチスレッド・アトミック・アラインメント・匿名構造体を標準化。',
  },
  c17: {
    id: 'c17',
    label: 'C17 (ISO/IEC 9899:2018)',
    short: 'C17',
    features: ['C11不具合修正版', '高い互換性', '_Static_assert', '_Alignas'],
    notes: 'C11の不具合修正版。最も安定して広く使われる標準バージョン。',
  },
  c23: {
    id: 'c23',
    label: 'C23 (ISO/IEC 9899:2024)',
    short: 'C23',
    features: ['nullptr', 'bool / true / false キーワード', 'constexpr', 'typeof', '[[attributes]]', '0b 2進リテラル'],
    notes: '最新のC標準。nullptr・boolキーワード・constexpr・2進リテラルなどを追加。',
  },
};
