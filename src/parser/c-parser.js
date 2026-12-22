/**
 * CBlocks C11 / C17 / C23 構文パーサー
 * 再帰下降＋Pratt式パーサーにより、.c / .h を内部ASTへ変換します。
 * - プロジェクト全体の typedef 名を認識
 * - ヘッダーインクルードガード (#ifndef X / #define X ... #endif) を認識
 * - 未対応の高度構文(__asm__, __attribute__, 複雑宣言)は Raw C ノードとして無損失保持
 * - 本物の構文エラーはファイル名・行・列・日本語理由・修正ヒント付きで報告
 */

import { tokenizeC, parseCNumber, unescapeCString } from './c-lexer.js';
import { createTranslationUnit, createTypeSpec, node } from '../core/ast.js';

const BUILTIN_TYPE_WORDS = new Set([
  'void', 'char', 'short', 'int', 'long', 'float', 'double',
  'signed', 'unsigned', '_Bool', 'bool', '_Complex', '_Imaginary',
  'const', 'volatile', 'restrict', '_Atomic',
  'static', 'extern', 'inline', 'register', 'auto', '_Thread_local', 'thread_local', '_Noreturn',
  'struct', 'union', 'enum', 'typeof', 'typeof_unqual', 'constexpr',
]);

const STANDARD_TYPEDEFS = new Set([
  'size_t', 'ssize_t', 'ptrdiff_t', 'intptr_t', 'uintptr_t',
  'int8_t', 'int16_t', 'int32_t', 'int64_t',
  'uint8_t', 'uint16_t', 'uint32_t', 'uint64_t',
  'wchar_t', 'char16_t', 'char32_t', 'FILE', 'va_list',
  'bool', 'max_align_t',
]);

const ASSIGN_OPS = new Set(['=', '+=', '-=', '*=', '/=', '%=', '<<=', '>>=', '&=', '^=', '|=']);

const BINARY_INFO = {
  '||': [4, 'L'],
  '&&': [5, 'L'],
  '|': [6, 'L'],
  '^': [7, 'L'],
  '&': [8, 'L'],
  '==': [9, 'L'], '!=': [9, 'L'],
  '<': [10, 'L'], '<=': [10, 'L'], '>': [10, 'L'], '>=': [10, 'L'],
  '<<': [11, 'L'], '>>': [11, 'L'],
  '+': [12, 'L'], '-': [12, 'L'],
  '*': [13, 'L'], '/': [13, 'L'], '%': [13, 'L'],
};

/**
 * ソース内の typedef 名を軽量に事前収集
 */
export function scanTypedefNames(source) {
  const names = new Set();
  const re1 = /\btypedef\b[^;{}]*?\b([a-zA-Z_]\w*)\s*;/g;
  let m;
  while ((m = re1.exec(source || '')) !== null) {
    names.add(m[1]);
  }
  const re2 = /\btypedef\s+(?:struct|union|enum)\b[^{]*\{[\s\S]*?\}\s*([a-zA-Z_]\w*)\s*;/g;
  while ((m = re2.exec(source || '')) !== null) {
    names.add(m[1]);
  }
  const re3 = /\btypedef\b[^;]*?\(\s*\*\s*([a-zA-Z_]\w*)\s*\)\s*\([^)]*\)\s*;/g;
  while ((m = re3.exec(source || '')) !== null) {
    names.add(m[1]);
  }
  return names;
}

/**
 * Cソース文字列を解析して Internal AST と診断リストを返す
 * @param {string} source
 * @param {{ fileName?: string, cStandard?: string, knownTypedefs?: Set<string> }} [opts]
 */
export function parseC(source, opts = {}) {
  const src = source ?? '';
  const fileName = opts.fileName || 'main.c';
  const cStandard = opts.cStandard || 'c17';
  const lex = tokenizeC(src, { fileName, cStandard, includeTrivia: true });
  const tokens = lex.tokens;
  const diagnostics = [...lex.diagnostics];

  const typedefs = new Set(STANDARD_TYPEDEFS);
  if (opts.knownTypedefs) {
    for (const t of opts.knownTypedefs) typedefs.add(t);
  }
  for (const t of scanTypedefNames(src)) typedefs.add(t);

  let i = 0;

  const peek = (offset = 0) => tokens[Math.min(tokens.length - 1, i + offset)] || tokens[tokens.length - 1];
  const next = () => tokens[Math.min(tokens.length - 1, i++)];
  const atEnd = () => peek().type === 'eof';
  const isVal = (val, offset = 0) => {
    const t = peek(offset);
    return t.type !== 'eof' && t.type !== 'comment' && t.type !== 'preprocessor' && t.value === val;
  };

  const reportError = (tok, message, hint = '') => {
    diagnostics.push({
      fileName,
      line: tok?.line ?? 1,
      column: tok?.col ?? 1,
      severity: 'error',
      message,
      hint,
    });
  };

  const consumeComment = () => {
    const tok = next();
    const raw = tok.value;
    const isMulti = tok.multiline;
    const text = isMulti ? raw : raw.replace(/^\/\/\s?/, '');
    return node('Comment', {
      text,
      multiline: isMulti,
      span: { start: tok.start, end: tok.end, line: tok.line, col: tok.col },
    });
  };

  const isTypeStart = (tok = peek()) => {
    if (!tok) return false;
    if (tok.value === '_Alignas' || tok.value === 'alignas') return true;
    if (tok.type === 'keyword' && BUILTIN_TYPE_WORDS.has(tok.value)) return true;
    if (tok.type === 'ident' && typedefs.has(tok.value)) return true;
    return false;
  };

  const skipTo = (syncValues) => {
    while (!atEnd()) {
      const t = peek();
      if (syncValues.has(t.value)) return;
      next();
    }
  };

  const readBalancedSlice = (openCh, closeCh) => {
    const startTok = peek();
    if (!isVal(openCh)) return { text: '', start: startTok.start, end: startTok.start };
    next();
    let depth = 1;
    while (!atEnd() && depth > 0) {
      const t = next();
      if (t.value === openCh) depth++;
      else if (t.value === closeCh) depth--;
    }
    if (depth > 0) {
      reportError(startTok, `'${openCh}' に対応する '${closeCh}' がありません。`, `対応する '${closeCh}' を追加してください。`);
    }
    const endTok = tokens[Math.max(0, i - 1)];
    return { text: src.slice(startTok.start, endTok.end), start: startTok.start, end: endTok.end };
  };

  /**
   * プリプロセッサ行をパース
   */
  const parsePreprocessor = (stopAtEndif = false) => {
    const tok = next();
    const lineText = tok.value.trim();
    const span = { start: tok.start, end: tok.end, line: tok.line, col: tok.col };

    const incMatch = lineText.match(/^#\s*include\s*([<"])([^>"]+)[>"]/);
    if (incMatch) {
      return node('IncludeDirective', {
        header: incMatch[2],
        isSystem: incMatch[1] === '<',
        span,
      });
    }

    const defFuncMatch = lineText.match(/^#\s*define\s+([a-zA-Z_]\w*)\(([^)]*)\)(?:\s+([\s\S]*))?$/);
    if (defFuncMatch) {
      return node('DefineDirective', {
        name: defFuncMatch[1],
        params: defFuncMatch[2].split(',').map((s) => s.trim()).filter(Boolean),
        value: (defFuncMatch[3] || '').trim(),
        span,
      });
    }

    const defMatch = lineText.match(/^#\s*define\s+([a-zA-Z_]\w*)(?:\s+([\s\S]*))?$/);
    if (defMatch) {
      return node('DefineDirective', {
        name: defMatch[1],
        params: null,
        value: (defMatch[2] || '').trim(),
        span,
      });
    }

    const pragmaMatch = lineText.match(/^#\s*pragma\s+([\s\S]*)$/);
    if (pragmaMatch) {
      return node('PragmaDirective', {
        value: pragmaMatch[1].trim(),
        span,
      });
    }

    const condMatch = lineText.match(/^#\s*(ifndef|ifdef|if)\s+([\s\S]*)$/);
    if (condMatch) {
      const directive = condMatch[1];
      const cond = condMatch[2].trim();

      // ヘッダーインクルードガード (#ifndef FOO_H / #define FOO_H ... #endif) を特別扱い
      if (directive === 'ifndef' && !stopAtEndif && peek().type === 'preprocessor') {
        const nextLine = peek().value.trim();
        const guardDef = nextLine.match(/^#\s*define\s+([a-zA-Z_]\w*)\s*$/);
        if (guardDef && guardDef[1] === cond) {
          next(); // consume #define MACRO
          const guardItems = [];
          while (!atEnd()) {
            const p = peek();
            if (p.type === 'preprocessor' && /^#\s*endif\b/.test(p.value.trim())) {
              next();
              break;
            }
            const item = parseTopLevelItem();
            if (item) guardItems.push(item);
          }
          return node('IncludeGuard', { macro: cond, items: guardItems, span });
        }
      }

      const thenItems = [];
      const elifBranches = [];
      let elseItems = [];
      let targetArr = thenItems;
      let closed = false;

      while (!atEnd()) {
        const p = peek();
        if (p.type === 'preprocessor') {
          const t = p.value.trim();
          if (/^#\s*endif\b/.test(t)) {
            next();
            closed = true;
            break;
          }
          const elifM = t.match(/^#\s*elif\s+([\s\S]*)$/);
          if (elifM) {
            next();
            const arr = [];
            elifBranches.push({ condition: elifM[1].trim(), items: arr });
            targetArr = arr;
            continue;
          }
          if (/^#\s*else\b/.test(t)) {
            next();
            elseItems = [];
            targetArr = elseItems;
            continue;
          }
        }
        const item = parseTopLevelItem();
        if (item) targetArr.push(item);
      }

      if (!closed) {
        reportError(tok, `#${directive} に対応する #endif が見つかりません。`, '条件コンパイルブロックの末尾に #endif を追加してください。');
      }
      return node('IfDefBlock', {
        directive,
        condition: cond,
        thenItems,
        elifBranches,
        elseItems,
        span,
      });
    }

    return node('PreprocessorDirective', { raw: lineText, span });
  };

  /**
   * 型指定子 (storage / qualifiers / signedness / length / struct / union / enum / base)
   */
  const parseTypeSpec = () => {
    const startTok = peek();
    const storage = [];
    const qualifiers = [];
    let signedness = '';
    const lengthParts = [];
    let base = '';
    let alignAs = null;
    let structNode = null;

    while (!atEnd()) {
      const t = peek();
      if (t.type === 'comment') {
        next();
        continue;
      }
      if (t.value === '_Alignas' || t.value === 'alignas') {
        next();
        if (isVal('(')) {
          const sl = readBalancedSlice('(', ')');
          alignAs = sl.text.slice(1, -1).trim();
        }
        continue;
      }
      if (t.value === '__attribute__' || t.value === '__extension__') {
        next();
        if (isVal('(')) readBalancedSlice('(', ')');
        continue;
      }
      if (t.value === 'static' || t.value === 'extern' || t.value === 'inline' || t.value === 'register' || t.value === 'auto' || t.value === '_Noreturn' || t.value === '_Thread_local' || t.value === 'thread_local') {
        storage.push(next().value);
        continue;
      }
      if (t.value === 'const' || t.value === 'volatile' || t.value === 'restrict' || t.value === '_Atomic') {
        qualifiers.push(next().value);
        continue;
      }
      if (t.value === 'signed' || t.value === 'unsigned') {
        signedness = next().value;
        continue;
      }
      if (t.value === 'short' || t.value === 'long') {
        lengthParts.push(next().value);
        continue;
      }
      if (t.value === 'struct' || t.value === 'union') {
        const kw = next().value;
        let tag = '';
        if (peek().type === 'ident') {
          tag = next().value;
        }
        if (isVal('{')) {
          structNode = parseStructOrUnionBody(kw, tag, false, startTok);
          base = tag ? `${kw} ${tag}` : kw;
        } else {
          base = `${kw} ${tag}`.trim();
        }
        break;
      }
      if (t.value === 'enum') {
        next();
        let tag = '';
        if (peek().type === 'ident') tag = next().value;
        if (isVal('{')) {
          structNode = parseEnumBody(tag, false, startTok);
          base = tag ? `enum ${tag}` : 'enum';
        } else {
          base = `enum ${tag}`.trim();
        }
        break;
      }
      if (t.value === 'void' || t.value === 'char' || t.value === 'int' || t.value === 'float' || t.value === 'double' || t.value === '_Bool' || t.value === 'bool' || t.value === '_Complex') {
        if (!base) base = next().value;
        else break;
        continue;
      }
      if (t.type === 'ident' && typedefs.has(t.value) && !base && !signedness && lengthParts.length === 0) {
        base = next().value;
        break;
      }
      break;
    }

    if (!base) base = (signedness || lengthParts.length) ? 'int' : '';

    return {
      typeSpec: createTypeSpec(base || 'int', {
        storage,
        qualifiers,
        signedness,
        lengthMod: lengthParts.join(' '),
        alignAs,
      }),
      inlineDef: structNode,
    };
  };

  const parsePointerStars = (typeSpec) => {
    let pointerDepth = 0;
    const pointerQualifiers = [];
    while (isVal('*')) {
      next();
      pointerDepth++;
      const pqs = [];
      while (peek().value === 'const' || peek().value === 'volatile' || peek().value === 'restrict' || peek().value === '_Atomic') {
        pqs.push(next().value);
      }
      pointerQualifiers.push(pqs.join(' '));
    }
    return {
      ...typeSpec,
      pointerDepth,
      pointerQualifiers,
    };
  };

  const parseStructOrUnionBody = (kw, tag, isTypedef, startTok) => {
    next(); // '{'
    const fields = [];
    while (!atEnd() && !isVal('}')) {
      if (peek().type === 'comment') {
        fields.push(consumeComment());
        continue;
      }
      if (peek().type === 'preprocessor') {
        fields.push(parsePreprocessor());
        continue;
      }
      const fStart = peek();
      if (!isTypeStart()) {
        const startPos = peek().start;
        skipTo(new Set([';', '}']));
        if (isVal(';')) next();
        fields.push(node('RawDecl', { code: src.slice(startPos, tokens[i - 1]?.end ?? startPos).trim() }));
        continue;
      }
      const { typeSpec: baseTs } = parseTypeSpec();
      const ts = parsePointerStars(baseTs);
      if (isVal('(')) {
        // 構造体内の関数ポインタや複雑メンバは RawDecl 保持
        skipTo(new Set([';', '}']));
        if (isVal(';')) next();
        fields.push(node('RawDecl', { code: src.slice(fStart.start, tokens[i - 1]?.end ?? fStart.end).trim() }));
        continue;
      }
      let name = '';
      if (peek().type === 'ident') name = next().value;
      const arraySizes = [];
      while (isVal('[')) {
        next();
        const sz = isVal(']') ? null : parseExpression(0);
        if (isVal(']')) next();
        arraySizes.push(sz);
      }
      let bitWidth = null;
      if (isVal(':')) {
        next();
        bitWidth = next().value;
      }
      if (isVal(';')) next();
      else reportError(peek(), '構造体メンバの末尾にセミコロン ; がありません。', 'メンバ宣言の末尾に ; を追加してください。');

      fields.push(node('VarDecl', {
        name,
        typeSpec: {
          ...ts,
          isArray: arraySizes.length > 0,
          arraySize: arraySizes[0] ?? null,
          arraySizes: arraySizes.length > 1 ? arraySizes : undefined,
        },
        bitWidth,
      }));
    }
    if (isVal('}')) next();
    else reportError(startTok, `${kw} 定義の閉じ波括弧 } がありません。`, '末尾に } を追加してください。');

    return node(kw === 'struct' ? 'StructDecl' : 'UnionDecl', {
      tag,
      isTypedef,
      typedefName: '',
      fields,
      span: { start: startTok.start, end: tokens[Math.max(0, i - 1)].end, line: startTok.line, col: startTok.col },
    });
  };

  const parseEnumBody = (tag, isTypedef, startTok) => {
    next(); // '{'
    const members = [];
    while (!atEnd() && !isVal('}')) {
      if (peek().type === 'comment') {
        next();
        continue;
      }
      const mTok = next();
      if (mTok.type !== 'ident') {
        reportError(mTok, 'enum メンバ名が必要です。');
        skipTo(new Set([',', '}']));
        if (isVal(',')) next();
        continue;
      }
      let value = null;
      if (isVal('=')) {
        next();
        value = parseExpression(2);
      }
      members.push(node('EnumMember', { name: mTok.value, value }));
      if (isVal(',')) next();
    }
    if (isVal('}')) next();
    else reportError(startTok, 'enum 定義の閉じ波括弧 } がありません。');
    return node('EnumDecl', {
      tag,
      isTypedef,
      typedefName: '',
      members,
      span: { start: startTok.start, end: tokens[Math.max(0, i - 1)].end, line: startTok.line, col: startTok.col },
    });
  };

  const parseParamList = () => {
    next(); // '('
    const params = [];
    let emptyParams = true;
    if (isVal(')')) {
      next();
      return { params, emptyParams: true };
    }
    emptyParams = false;
    if (peek().value === 'void' && isVal(')', 1)) {
      next();
      next();
      return { params: [], emptyParams: false };
    }
    while (!atEnd() && !isVal(')')) {
      if (isVal('...')) {
        next();
        params.push(node('Ellipsis', { name: '...' }));
        if (isVal(',')) next();
        continue;
      }
      const pStart = peek();
      if (!isTypeStart()) {
        skipTo(new Set([',', ')']));
        params.push(node('ParamDecl', { name: '', raw: src.slice(pStart.start, peek().start).trim() }));
        if (isVal(',')) next();
        continue;
      }
      const { typeSpec: baseTs } = parseTypeSpec();
      const ts = parsePointerStars(baseTs);
      // 関数ポインタ引数
      if (isVal('(')) {
        skipTo(new Set([',', ')']));
        params.push(node('ParamDecl', { name: '', typeSpec: ts, raw: src.slice(pStart.start, peek().start).trim() }));
        if (isVal(',')) next();
        continue;
      }
      let name = '';
      if (peek().type === 'ident') name = next().value;
      let isArray = false;
      let arraySize = null;
      if (isVal('[')) {
        next();
        isArray = true;
        arraySize = isVal(']') ? null : parseExpression(0);
        if (isVal(']')) next();
      }
      params.push(node('ParamDecl', {
        name,
        typeSpec: { ...ts, isArray, arraySize },
      }));
      if (isVal(',')) next();
    }
    if (isVal(')')) next();
    else reportError(peek(), '関数引数の閉じ括弧 ) がありません。', '引数リストの末尾に ) を追加してください。');
    return { params, emptyParams };
  };

  /**
   * 宣言 / 関数定義 / typedef / 構造体
   */
  const parseDeclarationOrFunc = (isTopLevel = true) => {
    const startTok = peek();

    // typedef
    if (peek().value === 'typedef') {
      next();
      if (peek().value === 'struct' || peek().value === 'union') {
        const kw = next().value;
        let tag = '';
        if (peek().type === 'ident') tag = next().value;
        if (isVal('{')) {
          const def = parseStructOrUnionBody(kw, tag, true, startTok);
          if (peek().type === 'ident') {
            def.typedefName = next().value;
            typedefs.add(def.typedefName);
          }
          if (isVal(';')) next();
          else reportError(peek(), 'typedef 宣言の末尾にセミコロン ; がありません。');
          return def;
        }
      }
      if (peek().value === 'enum') {
        next();
        let tag = '';
        if (peek().type === 'ident') tag = next().value;
        if (isVal('{')) {
          const def = parseEnumBody(tag, true, startTok);
          if (peek().type === 'ident') {
            def.typedefName = next().value;
            typedefs.add(def.typedefName);
          }
          if (isVal(';')) next();
          else reportError(peek(), 'typedef enum の末尾にセミコロン ; がありません。');
          return def;
        }
      }
      // 関数ポインタ typedef などは Raw 保持しつつ名前登録
      const saveI = i;
      const { typeSpec: baseTs } = parseTypeSpec();
      const ts = parsePointerStars(baseTs);
      if (peek().type === 'ident' && isVal(';', 1)) {
        const name = next().value;
        typedefs.add(name);
        next(); // ';'
        return node('TypedefDecl', { name, typeSpec: ts, span: { start: startTok.start, end: tokens[i - 1].end, line: startTok.line, col: startTok.col } });
      }
      i = saveI;
      skipTo(new Set([';']));
      const endPos = isVal(';') ? next().end : peek().end;
      const rawText = src.slice(startTok.start, endPos).trim();
      const fpName = rawText.match(/\(\s*\*\s*([a-zA-Z_]\w*)\s*\)/)?.[1];
      if (fpName) typedefs.add(fpName);
      return node('TypedefDecl', { name: fpName || '', raw: rawText, span: { start: startTok.start, end: endPos, line: startTok.line, col: startTok.col } });
    }

    const saveBefore = i;
    const { typeSpec: baseTs, inlineDef } = parseTypeSpec();
    const ts = parsePointerStars(baseTs);

    // struct Foo { ... }; 単独定義
    if (inlineDef && isVal(';')) {
      next();
      return inlineDef;
    }

    // 関数ポインタ変数宣言: int (*fp)(int, int) = add;
    if (isVal('(') && isVal('*', 1)) {
      next(); // '('
      next(); // '*'
      const fpName = peek().type === 'ident' ? next().value : '';
      if (isVal(')')) next();
      const paramTypes = [];
      if (isVal('(')) {
        const sl = readBalancedSlice('(', ')');
        const inside = sl.text.slice(1, -1).trim();
        if (inside) {
          for (const part of inside.split(',')) paramTypes.push(part.trim());
        }
      }
      let init = null;
      if (isVal('=')) {
        next();
        init = parseExpression(2);
      }
      if (isVal(';')) next();
      return node('VarDecl', {
        name: fpName,
        isFuncPointer: true,
        returnType: ts,
        paramTypes,
        init,
        typeSpec: createTypeSpec(`${ts.base} (*)(${paramTypes.join(', ')})`, { raw: `${ts.base} (*)(${paramTypes.join(', ')})`, pointerDepth: 1 }),
        span: { start: startTok.start, end: tokens[Math.max(0, i - 1)].end, line: startTok.line, col: startTok.col },
      });
    }

    if (peek().type !== 'ident') {
      // 未対応宣言 -> RawDecl/RawStmt 保持
      i = saveBefore;
      skipTo(new Set([';', '}']));
      if (isVal(';')) next();
      const endPos = tokens[Math.max(0, i - 1)].end;
      const code = src.slice(startTok.start, endPos).trim();
      if (!code) return null;
      return node(isTopLevel ? 'RawDecl' : 'RawStmt', {
        code,
        span: { start: startTok.start, end: endPos, line: startTok.line, col: startTok.col },
      });
    }

    const name = next().value;

    // 関数定義 / 関数宣言
    if (isTopLevel && isVal('(')) {
      const { params, emptyParams } = parseParamList();
      if (isVal(';')) {
        next();
        return node('FunctionDecl', {
          name,
          returnType: ts,
          params,
          emptyParams,
          span: { start: startTok.start, end: tokens[i - 1].end, line: startTok.line, col: startTok.col },
        });
      }
      if (isVal('{')) {
        const body = parseBlockStmt();
        return node('FunctionDef', {
          name,
          returnType: ts,
          params,
          emptyParams,
          body,
          span: { start: startTok.start, end: tokens[i - 1].end, line: startTok.line, col: startTok.col },
        });
      }
      reportError(peek(), `関数 '${name}' の後に '{' または ';' が必要です。`);
    }

    // 変数宣言 (配列・初期化・カンマ複数宣言対応)
    const parseOneRest = (varName, firstTs, tokStart) => {
      const arraySizes = [];
      while (isVal('[')) {
        next();
        const sz = isVal(']') ? null : parseExpression(0);
        if (isVal(']')) next();
        else reportError(peek(), '配列サイズの閉じ角括弧 ] がありません。');
        arraySizes.push(sz);
      }
      let init = null;
      if (isVal('=')) {
        next();
        init = parseInitializer();
      }
      return node('VarDecl', {
        name: varName,
        typeSpec: {
          ...firstTs,
          isArray: arraySizes.length > 0,
          arraySize: arraySizes[0] ?? null,
          arraySizes: arraySizes.length > 1 ? arraySizes : undefined,
        },
        init,
        span: { start: tokStart.start, end: tokens[Math.max(0, i - 1)].end, line: tokStart.line, col: tokStart.col },
      });
    };

    const firstVar = parseOneRest(name, ts, startTok);
    const decls = [firstVar];

    while (isVal(',')) {
      next();
      const extraTs = parsePointerStars(baseTs);
      if (peek().type !== 'ident') break;
      const extraTok = next();
      decls.push(parseOneRest(extraTok.value, extraTs, extraTok));
    }

    if (isVal(';')) {
      next();
    } else {
      reportError(peek(), `変数 '${name}' の宣言末尾にセミコロン ; がありません。`, '行末に ; を追加してください。');
    }

    return decls.length === 1 ? decls[0] : { __multi: true, nodes: decls };
  };

  const parseInitializer = () => {
    if (isVal('{')) {
      next();
      const elements = [];
      while (!atEnd() && !isVal('}')) {
        if (isVal('.') || isVal('[')) {
          // C99/C11 指定子付き初期化子は Raw テキスト付き要素として保持
          const dStart = peek().start;
          while (!atEnd() && !isVal('=') && !isVal(',') && !isVal('}')) next();
          if (isVal('=')) {
            const designator = src.slice(dStart, peek().start).trim();
            next();
            const val = parseInitializer();
            elements.push({ designator, value: val });
          } else {
            elements.push(node('RawExpr', { code: src.slice(dStart, peek().start).trim() }));
          }
        } else {
          elements.push(parseInitializer());
        }
        if (isVal(',')) next();
      }
      if (isVal('}')) next();
      else reportError(peek(), '初期化リストの閉じ波括弧 } がありません。');
      return node('InitList', { elements });
    }
    return parseExpression(2);
  };

  /**
   * ブロック文 { ... }
   */
  const parseBlockStmt = () => {
    const startTok = peek();
    if (!isVal('{')) {
      const single = parseStatement();
      return node('BlockStmt', { statements: single ? [single] : [] });
    }
    next(); // '{'
    const statements = [];
    while (!atEnd() && !isVal('}')) {
      const st = parseStatement();
      if (!st) continue;
      if (st.__multi) {
        statements.push(...st.nodes);
      } else {
        statements.push(st);
      }
    }
    if (isVal('}')) {
      next();
    } else {
      reportError(startTok, 'ブロックの閉じ波括弧 } がありません。', 'ブロックの終わりに } を追加してください。');
    }
    return node('BlockStmt', {
      statements,
      span: { start: startTok.start, end: tokens[Math.max(0, i - 1)].end, line: startTok.line, col: startTok.col },
    });
  };

  /**
   * 文のパース
   */
  const parseStatement = () => {
    const tok = peek();
    if (atEnd()) return null;

    if (tok.type === 'comment') return consumeComment();
    if (tok.type === 'preprocessor') return parsePreprocessor(true);

    if (isVal(';')) {
      next();
      return node('EmptyStmt', { span: { start: tok.start, end: tok.end, line: tok.line, col: tok.col } });
    }

    if (isVal('{')) return parseBlockStmt();

    // インラインアセンブリ (ターゲット依存: 無損失保持)
    if (tok.value === '__asm__' || tok.value === '__asm' || tok.value === 'asm') {
      const startPos = tok.start;
      skipTo(new Set([';']));
      const endPos = isVal(';') ? next().end : peek().end;
      const code = src.slice(startPos, endPos).trim();
      return node('RawStmt', {
        code,
        isInlineAsm: true,
        span: { start: startPos, end: endPos, line: tok.line, col: tok.col },
      });
    }

    // if
    if (tok.value === 'if') {
      next();
      if (isVal('(')) next();
      else reportError(peek(), 'if の条件は ( ) で囲む必要があります。');
      const test = parseExpression(0);
      if (isVal(')')) next();
      else reportError(peek(), 'if 条件の閉じ括弧 ) がありません。');
      const consequent = parseBlockStmt();
      let alternate = null;
      if (peek().value === 'else') {
        next();
        if (peek().value === 'if') {
          alternate = parseStatement();
        } else {
          alternate = parseBlockStmt();
        }
      }
      return node('IfStmt', { test, consequent, alternate, span: { start: tok.start, end: tokens[i - 1].end, line: tok.line, col: tok.col } });
    }

    // while
    if (tok.value === 'while') {
      next();
      if (isVal('(')) next();
      const test = parseExpression(0);
      if (isVal(')')) next();
      else reportError(peek(), 'while 条件の閉じ括弧 ) がありません。');
      const body = parseBlockStmt();
      return node('WhileStmt', { test, body, span: { start: tok.start, end: tokens[i - 1].end, line: tok.line, col: tok.col } });
    }

    // do-while
    if (tok.value === 'do') {
      next();
      const body = parseBlockStmt();
      if (peek().value === 'while') next();
      else reportError(peek(), 'do ブロックの後に while が必要です。');
      if (isVal('(')) next();
      const test = parseExpression(0);
      if (isVal(')')) next();
      if (isVal(';')) next();
      else reportError(peek(), 'do-while 文の末尾に ; がありません。');
      return node('DoWhileStmt', { body, test, span: { start: tok.start, end: tokens[i - 1].end, line: tok.line, col: tok.col } });
    }

    // for
    if (tok.value === 'for') {
      next();
      if (isVal('(')) next();
      let init = null;
      if (!isVal(';')) {
        if (isTypeStart()) {
          const d = parseDeclarationOrFunc(false);
          init = d?.__multi ? d.nodes[0] : d;
        } else {
          init = parseExpression(0);
          if (isVal(';')) next();
        }
      } else {
        next();
      }
      let test = null;
      if (!isVal(';')) test = parseExpression(0);
      if (isVal(';')) next();
      let update = null;
      if (!isVal(')')) update = parseExpression(0);
      if (isVal(')')) next();
      else reportError(peek(), 'for 文の閉じ括弧 ) がありません。');
      const body = parseBlockStmt();
      return node('ForStmt', { init, test, update, body, span: { start: tok.start, end: tokens[i - 1].end, line: tok.line, col: tok.col } });
    }

    // switch
    if (tok.value === 'switch') {
      next();
      if (isVal('(')) next();
      const discriminant = parseExpression(0);
      if (isVal(')')) next();
      if (isVal('{')) next();
      const cases = [];
      let currentCase = null;
      while (!atEnd() && !isVal('}')) {
        if (peek().value === 'case') {
          const cTok = next();
          const test = parseExpression(2);
          if (isVal(':')) next();
          currentCase = node('CaseClause', { test, isDefault: false, statements: [], span: { start: cTok.start, end: tokens[i - 1].end, line: cTok.line, col: cTok.col } });
          cases.push(currentCase);
          continue;
        }
        if (peek().value === 'default') {
          const dTok = next();
          if (isVal(':')) next();
          currentCase = node('CaseClause', { test: null, isDefault: true, statements: [], span: { start: dTok.start, end: tokens[i - 1].end, line: dTok.line, col: dTok.col } });
          cases.push(currentCase);
          continue;
        }
        const st = parseStatement();
        if (st) {
          const list = st.__multi ? st.nodes : [st];
          if (currentCase) currentCase.statements.push(...list);
          else {
            currentCase = node('CaseClause', { test: null, isDefault: true, statements: [...list] });
            cases.push(currentCase);
          }
        }
      }
      if (isVal('}')) next();
      else reportError(tok, 'switch 文の閉じ波括弧 } がありません。');
      return node('SwitchStmt', { discriminant, cases, span: { start: tok.start, end: tokens[i - 1].end, line: tok.line, col: tok.col } });
    }

    if (tok.value === 'break') {
      next();
      if (isVal(';')) next();
      else reportError(peek(), 'break の後にセミコロン ; がありません。');
      return node('BreakStmt', { span: { start: tok.start, end: tokens[i - 1].end, line: tok.line, col: tok.col } });
    }

    if (tok.value === 'continue') {
      next();
      if (isVal(';')) next();
      else reportError(peek(), 'continue の後にセミコロン ; がありません。');
      return node('ContinueStmt', { span: { start: tok.start, end: tokens[i - 1].end, line: tok.line, col: tok.col } });
    }

    if (tok.value === 'return') {
      next();
      const value = isVal(';') ? null : parseExpression(0);
      if (isVal(';')) next();
      else reportError(peek(), 'return 文の末尾にセミコロン ; がありません。', '行末に ; を追加してください。');
      return node('ReturnStmt', { value, span: { start: tok.start, end: tokens[i - 1].end, line: tok.line, col: tok.col } });
    }

    if (tok.value === 'goto') {
      next();
      const lbl = peek().type === 'ident' ? next().value : '';
      if (isVal(';')) next();
      else reportError(peek(), 'goto 文の末尾にセミコロン ; がありません。');
      return node('GotoStmt', { label: lbl, span: { start: tok.start, end: tokens[i - 1].end, line: tok.line, col: tok.col } });
    }

    // ラベル: ident :
    if (tok.type === 'ident' && isVal(':', 1)) {
      const lbl = next().value;
      next(); // ':'
      return node('LabelStmt', { label: lbl, span: { start: tok.start, end: tokens[i - 1].end, line: tok.line, col: tok.col } });
    }

    // ローカル変数宣言
    if (isTypeStart()) {
      return parseDeclarationOrFunc(false);
    }

    // 式文 (free(...) は専用ノードに変換)
    const exprStart = peek();
    const expr = parseExpression(0);
    if (isVal(';')) {
      next();
    } else {
      reportError(peek(), '文の末尾にセミコロン ; がありません。', '文末に ; を追加してください。');
      skipTo(new Set([';', '}']));
      if (isVal(';')) next();
    }

    if (expr && expr.kind === 'CallExpr' && expr.callee?.kind === 'Identifier' && expr.callee.name === 'free' && expr.args?.length === 1) {
      return node('FreeStmt', {
        target: expr.args[0].kind === 'Identifier' ? expr.args[0].name : expr.args[0],
        setNullAfter: false,
        span: { start: exprStart.start, end: tokens[i - 1].end, line: exprStart.line, col: exprStart.col },
      });
    }

    if (!expr) return null;
    return node('ExprStmt', {
      expr,
      span: { start: exprStart.start, end: tokens[i - 1].end, line: exprStart.line, col: exprStart.col },
    });
  };

  /**
   * Pratt 式パーサー
   */
  const parseExpression = (minPrec = 0) => {
    let left = parsePrefix();
    if (!left) return null;

    while (!atEnd()) {
      const tok = peek();
      if (tok.type === 'comment' || tok.type === 'preprocessor') {
        next();
        continue;
      }

      // カンマ演算子 (minPrec == 0 のときのみ)
      if (tok.value === ',' && minPrec === 0) {
        // ただし文脈上引数区切りなどの場合は呼び出し側が minPrec=2 を渡す
        next();
        const right = parseExpression(1);
        left = node('BinaryExpr', { op: ',', left, right });
        continue;
      }

      // 代入演算子 (右結合, prec=2)
      if (ASSIGN_OPS.has(tok.value) && minPrec <= 2) {
        const op = next().value;
        const right = parseExpression(2);
        left = node('AssignExpr', { op, target: left, value: right });
        continue;
      }

      // 三項演算子 ?: (右結合, prec=3)
      if (tok.value === '?' && minPrec <= 3) {
        next();
        const consequent = parseExpression(0);
        if (isVal(':')) next();
        else reportError(peek(), '三項演算子 ? に対応する : がありません。');
        const alternate = parseExpression(3);
        left = node('TernaryExpr', { test: left, consequent, alternate });
        continue;
      }

      // 二項演算子
      const info = BINARY_INFO[tok.value];
      if (!info) break;
      const [prec, assoc] = info;
      if (prec < minPrec) break;
      const op = next().value;
      const nextMin = assoc === 'L' ? prec + 1 : prec;
      const right = parseExpression(nextMin);
      left = node('BinaryExpr', { op, left, right });
    }

    return left;
  };

  const parsePrefix = () => {
    while (peek().type === 'comment') next();
    const tok = peek();
    if (atEnd() || tok.value === ';' || tok.value === ')' || tok.value === '}' || tok.value === ']') {
      return null;
    }

    // sizeof
    if (tok.value === 'sizeof') {
      next();
      if (isVal('(')) {
        if (isTypeStart(peek(1))) {
          next();
          const { typeSpec: baseTs } = parseTypeSpec();
          const ts = parsePointerStars(baseTs);
          if (isVal(')')) next();
          return node('SizeofExpr', { typeSpec: ts, expr: null });
        }
        next();
        const inner = parseExpression(0);
        if (isVal(')')) next();
        return node('SizeofExpr', { typeSpec: null, expr: inner });
      }
      const operand = parsePrefix();
      return node('SizeofExpr', { typeSpec: null, expr: operand });
    }

    // _Alignof / alignof
    if (tok.value === '_Alignof' || tok.value === 'alignof') {
      next();
      if (isVal('(')) {
        next();
        const { typeSpec: baseTs } = parseTypeSpec();
        const ts = parsePointerStars(baseTs);
        if (isVal(')')) next();
        return node('AlignofExpr', { typeSpec: ts });
      }
    }

    // 単項演算子
    if (['++', '--', '+', '-', '!', '~', '*', '&'].includes(tok.value)) {
      const op = next().value;
      const operand = parsePrefix();
      return node('UnaryExpr', { op, operand, postfix: false });
    }

    // キャスト式 / 複合リテラル / 括弧式
    if (isVal('(')) {
      if (isTypeStart(peek(1))) {
        next(); // '('
        const { typeSpec: baseTs } = parseTypeSpec();
        const ts = parsePointerStars(baseTs);
        if (isVal(')')) next();
        if (isVal('{')) {
          const list = parseInitializer();
          return parsePostfix(node('CompoundLiteral', { typeSpec: ts, elements: list.elements || [] }));
        }
        const expr = parsePrefix();
        return node('CastExpr', { typeSpec: ts, expr });
      }
      next(); // '('
      const inner = parseExpression(0);
      if (isVal(')')) next();
      else reportError(tok, '開き括弧 ( に対応する閉じ括弧 ) がありません。');
      return parsePostfix(inner);
    }

    // リテラル
    if (tok.type === 'number') {
      next();
      const parsed = parseCNumber(tok.value);
      return parsePostfix(node('Literal', {
        litType: parsed.isFloat ? 'float' : 'int',
        raw: tok.value,
        value: parsed.value,
        isFloat32: Boolean(parsed.isFloat32),
        isUnsigned: Boolean(parsed.isUnsigned),
      }));
    }
    if (tok.type === 'string') {
      next();
      let raw = tok.value;
      let val = unescapeCString(raw);
      // 隣接文字列リテラルの結合
      while (peek().type === 'string') {
        const extra = next();
        raw += ' ' + extra.value;
        val += unescapeCString(extra.value);
      }
      return parsePostfix(node('Literal', { litType: 'string', raw, value: val }));
    }
    if (tok.type === 'char') {
      next();
      const ch = unescapeCString(tok.value);
      return parsePostfix(node('Literal', { litType: 'char', raw: tok.value, value: ch.charCodeAt(0) || 0 }));
    }
    if (tok.value === 'NULL' || tok.value === 'nullptr') {
      next();
      return parsePostfix(node('Identifier', { name: tok.value }));
    }
    if (tok.value === 'true' || tok.value === 'false') {
      next();
      return parsePostfix(node('Literal', { litType: 'bool', raw: tok.value, value: tok.value === 'true' ? 1 : 0 }));
    }
    if (tok.type === 'ident') {
      next();
      return parsePostfix(node('Identifier', { name: tok.value }));
    }

    // 未対応のトークン -> RawExpr で安全に拾う
    const bad = next();
    reportError(bad, `予期しないトークン '${bad.value}' が見つかりました。`, '式や記号の書き方を確認してください。');
    return node('RawExpr', { code: bad.value });
  };

  const parsePostfix = (expr) => {
    let cur = expr;
    while (!atEnd()) {
      if (isVal('(')) {
        next();
        const args = [];
        while (!atEnd() && !isVal(')')) {
          const arg = parseExpression(2);
          if (arg) args.push(arg);
          if (isVal(',')) next();
          else break;
        }
        if (isVal(')')) next();
        else reportError(peek(), '関数呼び出しの閉じ括弧 ) がありません。');
        cur = node('CallExpr', { callee: cur, args });
        continue;
      }
      if (isVal('[')) {
        next();
        const idx = parseExpression(0);
        if (isVal(']')) next();
        else reportError(peek(), '配列添字の閉じ角括弧 ] がありません。');
        cur = node('IndexExpr', { array: cur, index: idx });
        continue;
      }
      if (isVal('.') || isVal('->')) {
        const op = next().value;
        const member = peek().type === 'ident' ? next().value : '';
        cur = node('MemberExpr', { object: cur, op, member });
        continue;
      }
      if (isVal('++') || isVal('--')) {
        const op = next().value;
        cur = node('UnaryExpr', { op, operand: cur, postfix: true });
        continue;
      }
      break;
    }
    return cur;
  };

  const parseTopLevelItem = () => {
    const tok = peek();
    if (atEnd()) return null;
    if (tok.type === 'comment') return consumeComment();
    if (tok.type === 'preprocessor') return parsePreprocessor();
    if (isVal(';')) {
      next();
      return node('EmptyStmt');
    }
    if (tok.value === '__asm__' || tok.value === '__asm' || tok.value === 'asm') {
      const startPos = tok.start;
      skipTo(new Set([';']));
      const endPos = isVal(';') ? next().end : peek().end;
      return node('RawDecl', { code: src.slice(startPos, endPos).trim(), isInlineAsm: true });
    }
    if (isTypeStart() || tok.value === 'typedef') {
      const res = parseDeclarationOrFunc(true);
      return res;
    }
    // トップレベル未対応構文(マクロ呼び出し等)は RawDecl として無損失保持
    const startPos = tok.start;
    skipTo(new Set([';', '}']));
    if (isVal(';')) next();
    const endPos = tokens[Math.max(0, i - 1)].end;
    const raw = src.slice(startPos, endPos).trim();
    if (!raw) {
      next();
      return null;
    }
    return node('RawDecl', {
      code: raw,
      span: { start: startPos, end: endPos, line: tok.line, col: tok.col },
    });
  };

  const items = [];
  while (!atEnd()) {
    const prevI = i;
    const item = parseTopLevelItem();
    if (item) {
      if (item.__multi) items.push(...item.nodes);
      else items.push(item);
    }
    if (i === prevI && !atEnd()) {
      // 無限ループ防止
      next();
    }
  }

  return {
    ast: createTranslationUnit(items, { fileName }),
    diagnostics,
    typedefs,
  };
}
