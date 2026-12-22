/**
 * CBlocks C11 / C17 / C23 レキサー (トークナイザ)
 * すべてのトークンに行・列・オフセット範囲を付与し、コメントとプリプロセッサ行を保持します。
 */

export const C_KEYWORDS = new Set([
  'auto', 'break', 'case', 'char', 'const', 'continue', 'default', 'do',
  'double', 'else', 'enum', 'extern', 'float', 'for', 'goto', 'if',
  'inline', 'int', 'long', 'register', 'restrict', 'return', 'short',
  'signed', 'sizeof', 'static', 'struct', 'switch', 'typedef', 'union',
  'unsigned', 'void', 'volatile', 'while',
  '_Alignas', '_Alignof', '_Atomic', '_Bool', '_Complex', '_Generic',
  '_Imaginary', '_Noreturn', '_Static_assert', '_Thread_local',
  // C23 キーワード
  'alignas', 'alignof', 'bool', 'constexpr', 'false', 'nullptr',
  'static_assert', 'thread_local', 'true', 'typeof', 'typeof_unqual',
  // 拡張予約語
  '__asm__', '__asm', 'asm', '__attribute__', '__extension__',
]);

const THREE_CHAR_OPS = new Set(['<<=', '>>=', '...']);
const TWO_CHAR_OPS = new Set([
  '==', '!=', '<=', '>=', '&&', '||', '++', '--', '->',
  '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '##',
]);

/**
 * Cソースをトークン列に変換
 * @param {string} source
 * @param {{ fileName?: string, cStandard?: string, includeTrivia?: boolean }} [opts]
 */
export function tokenizeC(source, opts = {}) {
  const src = source || '';
  const len = src.length;
  const tokens = [];
  const diagnostics = [];
  const fileName = opts.fileName || 'unknown.c';
  const includeTrivia = opts.includeTrivia ?? true;

  let pos = 0;
  let line = 1;
  let col = 1;

  const advance = () => {
    const ch = src[pos++];
    if (ch === '\n') {
      line++;
      col = 1;
    } else {
      col++;
    }
    return ch;
  };

  while (pos < len) {
    const ch = src[pos];

    // 空白スキップ
    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n' || ch === '\f' || ch === '\v') {
      advance();
      continue;
    }

    const start = pos;
    const startLine = line;
    const startCol = col;

    // プリプロセッサ行 (# が行頭または空白のみの後)
    if (ch === '#') {
      // バックスラッシュ行継続を含めて読む
      while (pos < len) {
        if (src[pos] === '\\' && src[pos + 1] === '\n') {
          advance();
          advance();
          continue;
        }
        if (src[pos] === '\\' && src[pos + 1] === '\r' && src[pos + 2] === '\n') {
          advance();
          advance();
          advance();
          continue;
        }
        if (src[pos] === '\n') break;
        advance();
      }
      tokens.push({
        type: 'preprocessor',
        value: src.slice(start, pos).trimEnd(),
        start,
        end: pos,
        line: startLine,
        col: startCol,
      });
      continue;
    }

    // 行コメント
    if (ch === '/' && src[pos + 1] === '/') {
      while (pos < len && src[pos] !== '\n') advance();
      if (includeTrivia) {
        tokens.push({
          type: 'comment',
          multiline: false,
          value: src.slice(start, pos),
          start,
          end: pos,
          line: startLine,
          col: startCol,
        });
      }
      continue;
    }

    // ブロックコメント
    if (ch === '/' && src[pos + 1] === '*') {
      advance();
      advance();
      let closed = false;
      while (pos < len) {
        if (src[pos] === '*' && src[pos + 1] === '/') {
          advance();
          advance();
          closed = true;
          break;
        }
        advance();
      }
      if (!closed) {
        diagnostics.push({
          fileName,
          line: startLine,
          column: startCol,
          severity: 'error',
          message: '複数行コメント /* ... */ が閉じられていません。',
          hint: 'コメントの末尾に */ を追加してください。',
        });
      }
      if (includeTrivia) {
        tokens.push({
          type: 'comment',
          multiline: true,
          value: src.slice(start, pos),
          start,
          end: pos,
          line: startLine,
          col: startCol,
        });
      }
      continue;
    }

    // 文字列リテラル
    if (ch === '"') {
      advance();
      let closed = false;
      while (pos < len) {
        const c = advance();
        if (c === '\\' && pos < len) {
          advance();
          continue;
        }
        if (c === '"') {
          closed = true;
          break;
        }
        if (c === '\n') break;
      }
      if (!closed) {
        diagnostics.push({
          fileName,
          line: startLine,
          column: startCol,
          severity: 'error',
          message: '文字列リテラルが閉じられていません。',
          hint: '文字列の末尾に " を追加してください。',
        });
      }
      tokens.push({
        type: 'string',
        value: src.slice(start, pos),
        start,
        end: pos,
        line: startLine,
        col: startCol,
      });
      continue;
    }

    // 文字リテラル
    if (ch === "'") {
      advance();
      let closed = false;
      while (pos < len) {
        const c = advance();
        if (c === '\\' && pos < len) {
          advance();
          continue;
        }
        if (c === "'") {
          closed = true;
          break;
        }
        if (c === '\n') break;
      }
      if (!closed) {
        diagnostics.push({
          fileName,
          line: startLine,
          column: startCol,
          severity: 'error',
          message: '文字リテラルが閉じられていません。',
          hint: "文字リテラルの末尾に ' を追加してください。",
        });
      }
      tokens.push({
        type: 'char',
        value: src.slice(start, pos),
        start,
        end: pos,
        line: startLine,
        col: startCol,
      });
      continue;
    }

    // 数値リテラル (10進 / 16進 / 8進 / C23 2進 / 浮動小数 / サフィックス)
    if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[pos + 1] || ''))) {
      while (pos < len && /[0-9a-zA-Z._']/.test(src[pos])) {
        if ((src[pos] === 'e' || src[pos] === 'E' || src[pos] === 'p' || src[pos] === 'P') &&
            (src[pos + 1] === '+' || src[pos + 1] === '-')) {
          advance();
        }
        advance();
      }
      tokens.push({
        type: 'number',
        value: src.slice(start, pos),
        start,
        end: pos,
        line: startLine,
        col: startCol,
      });
      continue;
    }

    // 識別子・キーワード
    if (/[a-zA-Z_$]/.test(ch)) {
      while (pos < len && /[a-zA-Z0-9_$]/.test(src[pos])) advance();
      const val = src.slice(start, pos);
      tokens.push({
        type: C_KEYWORDS.has(val) ? 'keyword' : 'ident',
        value: val,
        start,
        end: pos,
        line: startLine,
        col: startCol,
      });
      continue;
    }

    // 3文字・2文字・1文字演算子 / 区切り記号
    const three = src.slice(pos, pos + 3);
    if (THREE_CHAR_OPS.has(three)) {
      advance(); advance(); advance();
      tokens.push({ type: 'punct', value: three, start, end: pos, line: startLine, col: startCol });
      continue;
    }
    const two = src.slice(pos, pos + 2);
    if (TWO_CHAR_OPS.has(two)) {
      advance(); advance();
      tokens.push({ type: 'punct', value: two, start, end: pos, line: startLine, col: startCol });
      continue;
    }

    const one = advance();
    if ('(){}[];,.:?~+-*/%&|^!<>=@'.includes(one)) {
      tokens.push({ type: 'punct', value: one, start, end: pos, line: startLine, col: startCol });
    } else {
      diagnostics.push({
        fileName,
        line: startLine,
        column: startCol,
        severity: 'error',
        message: `認識できない文字 '${one}' があります。`,
        hint: '全角文字や不正な記号が混入していないか確認してください。',
      });
      tokens.push({ type: 'unknown', value: one, start, end: pos, line: startLine, col: startCol });
    }
  }

  tokens.push({ type: 'eof', value: '', start: len, end: len, line, col });
  return { tokens, diagnostics };
}

/**
 * C文字列リテラルのエスケープをデコード
 */
export function unescapeCString(raw) {
  if (typeof raw !== 'string') return '';
  let s = raw;
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    s = s.slice(1, -1);
  }
  return s.replace(/\\(n|r|t|0|\\|"|'|a|b|f|v|x[0-9a-fA-F]{1,2})/g, (_, esc) => {
    switch (esc) {
      case 'n': return '\n';
      case 'r': return '\r';
      case 't': return '\t';
      case '0': return '\0';
      case '\\': return '\\';
      case '"': return '"';
      case "'": return "'";
      case 'a': return '\x07';
      case 'b': return '\b';
      case 'f': return '\f';
      case 'v': return '\v';
      default:
        if (esc.startsWith('x')) {
          return String.fromCharCode(parseInt(esc.slice(1), 16));
        }
        return esc;
    }
  });
}

/**
 * C数値リテラルのパース
 */
export function parseCNumber(raw) {
  const cleaned = String(raw || '0').replace(/'/g, '');
  const isFloat = /[.]|[eEpP]/.test(cleaned) && !/^0[xXbB]/.test(cleaned) ||
    (/^0[xX]/.test(cleaned) && /[pP]/.test(cleaned)) ||
    /[fF]$/.test(cleaned) && !/^0[xX]/.test(cleaned);
  const stripped = cleaned.replace(/[uUlLfF]+$/, '');
  if (/^0[bB]/.test(stripped)) {
    return { value: parseInt(stripped.slice(2), 2), isFloat: false, isUnsigned: /[uU]/.test(cleaned) };
  }
  if (/^0[xX]/.test(stripped)) {
    return { value: parseInt(stripped.slice(2), 16), isFloat: false, isUnsigned: /[uU]/.test(cleaned) };
  }
  if (isFloat) {
    return {
      value: parseFloat(stripped),
      isFloat: true,
      isFloat32: /[fF]$/.test(cleaned),
      isUnsigned: false,
    };
  }
  if (/^0[0-7]+$/.test(stripped)) {
    return { value: parseInt(stripped, 8), isFloat: false, isUnsigned: /[uU]/.test(cleaned) };
  }
  return { value: parseInt(stripped, 10), isFloat: false, isUnsigned: /[uU]/.test(cleaned) };
}
