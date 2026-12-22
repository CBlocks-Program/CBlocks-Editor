/**
 * CBlocks Cコードエディタ
 * - シンタックスハイライトオーバーレイ (キーワード/型/文字列/数値/コメント/プリプロセッサ/関数)
 * - 行番号ガター・エラー行ハイライト・選択ブロック行強調
 * - Tabキーでのインデント挿入 & スクロール完全同期
 */

const C_KW_SET = new Set([
  'if', 'else', 'for', 'while', 'do', 'switch', 'case', 'default', 'break', 'continue',
  'return', 'goto', 'sizeof', '_Alignof', 'alignof', 'typedef', 'struct', 'union', 'enum',
  'const', 'volatile', 'restrict', '_Atomic', 'static', 'extern', 'inline', 'constexpr',
  'true', 'false', 'NULL', 'nullptr',
]);

const C_TYPE_SET = new Set([
  'void', 'char', 'short', 'int', 'long', 'float', 'double', 'signed', 'unsigned',
  '_Bool', 'bool', 'size_t', 'ptrdiff_t', 'int8_t', 'int16_t', 'int32_t', 'int64_t',
  'uint8_t', 'uint16_t', 'uint32_t', 'uint64_t', 'va_list', 'FILE',
]);

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function highlightCCode(code) {
  const src = String(code || '');
  const tokenRe = /(\/\*[\s\S]*?\*\/|\/\/.*|^[ \t]*#.*$|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b0[xX][0-9a-fA-F]+[uUlL]*\b|\b0[bB][01]+[uUlL]*\b|\b\d+(?:\.\d+)?[fFuUlL]*\b|\b[a-zA-Z_]\w*\b)/gm;
  let out = '';
  let last = 0;
  let m;
  while ((m = tokenRe.exec(src)) !== null) {
    out += escapeHtml(src.slice(last, m.index));
    const tok = m[0];
    if (tok.startsWith('//') || tok.startsWith('/*')) {
      out += `<span class="tok-cmt">${escapeHtml(tok)}</span>`;
    } else if (tok.trimStart().startsWith('#')) {
      out += `<span class="tok-pp">${escapeHtml(tok)}</span>`;
    } else if (tok[0] === '"' || tok[0] === "'") {
      out += `<span class="tok-str">${escapeHtml(tok)}</span>`;
    } else if (/^\d/.test(tok)) {
      out += `<span class="tok-num">${escapeHtml(tok)}</span>`;
    } else if (C_KW_SET.has(tok)) {
      out += `<span class="tok-kw">${escapeHtml(tok)}</span>`;
    } else if (C_TYPE_SET.has(tok)) {
      out += `<span class="tok-type">${escapeHtml(tok)}</span>`;
    } else if (src[m.index + tok.length] === '(') {
      out += `<span class="tok-fn">${escapeHtml(tok)}</span>`;
    } else {
      out += escapeHtml(tok);
    }
    last = m.index + tok.length;
  }
  out += escapeHtml(src.slice(last));
  if (src.endsWith('\n')) out += ' ';
  return out;
}

export class CodeEditorController {
  constructor(opts = {}) {
    this.textarea = opts.textarea;
    this.highlightEl = opts.highlightEl;
    this.gutterEl = opts.gutterEl;
    this.stackEl = opts.stackEl;
    this.errorBannerEl = opts.errorBannerEl;
    this.onChange = opts.onChange || (() => {});
    this.onCursorLine = opts.onCursorLine || (() => {});

    this.errorLines = new Set();
    this.highlightRange = null; // { start, end }
    this.debounceTimer = null;

    this._bind();
  }

  _bind() {
    this.textarea.addEventListener('input', () => {
      this._renderOverlay(this.textarea.value);
      clearTimeout(this.debounceTimer);
      this.debounceTimer = setTimeout(() => {
        this.onChange(this.textarea.value);
      }, 220);
    });

    this.textarea.addEventListener('keydown', (e) => {
      if (e.key === 'Tab') {
        e.preventDefault();
        const s = this.textarea.selectionStart;
        const end = this.textarea.selectionEnd;
        const val = this.textarea.value;
        this.textarea.value = val.slice(0, s) + '    ' + val.slice(end);
        this.textarea.selectionStart = this.textarea.selectionEnd = s + 4;
        this._renderOverlay(this.textarea.value);
        this.onChange(this.textarea.value);
      }
    });

    const emitCursor = () => {
      const pos = this.textarea.selectionStart || 0;
      const line = this.textarea.value.slice(0, pos).split('\n').length;
      this.onCursorLine(line);
    };
    this.textarea.addEventListener('click', emitCursor);
    this.textarea.addEventListener('keyup', emitCursor);

    this.stackEl.addEventListener('scroll', () => {
      this.gutterEl.scrollTop = this.stackEl.scrollTop;
    });
  }

  setValue(text, opts = {}) {
    if (this.textarea.value !== text) {
      const prevStart = this.textarea.selectionStart;
      this.textarea.value = text || '';
      if (opts.keepCursor) {
        this.textarea.selectionStart = this.textarea.selectionEnd = Math.min(prevStart, this.textarea.value.length);
      }
    }
    this._renderOverlay(this.textarea.value);
  }

  setDiagnostics(diagnostics = []) {
    this.errorLines.clear();
    const errs = diagnostics.filter((d) => d.severity === 'error');
    for (const d of errs) {
      if (d.line) this.errorLines.add(d.line);
    }
    if (this.errorBannerEl) {
      if (errs.length > 0) {
        const first = errs[0];
        this.errorBannerEl.hidden = false;
        this.errorBannerEl.innerHTML = `<strong>構文エラー (${first.fileName}:${first.line}:${first.column}):</strong> ${escapeHtml(first.message)}${first.hint ? ` — ヒント: ${escapeHtml(first.hint)}` : ''}`;
      } else {
        this.errorBannerEl.hidden = true;
      }
    }
    this._renderGutter(this.textarea.value);
  }

  setHighlightRange(range) {
    this.highlightRange = range;
    this._renderGutter(this.textarea.value);
  }

  jumpToLine(lineNo) {
    const lines = this.textarea.value.split('\n');
    const target = Math.max(1, Math.min(lines.length, lineNo || 1));
    let offset = 0;
    for (let i = 0; i < target - 1; i++) offset += lines[i].length + 1;
    this.textarea.focus();
    this.textarea.selectionStart = this.textarea.selectionEnd = offset;
    this.stackEl.scrollTop = Math.max(0, (target - 5) * 19.375);
  }

  _renderOverlay(text) {
    this.highlightEl.innerHTML = highlightCCode(text);
    this._renderGutter(text);
    // テキストエリアの高さを内容に合わせる
    const lines = text.split('\n').length;
    const minH = Math.max(300, lines * 20 + 40);
    this.textarea.style.blockSize = `${minH}px`;
  }

  _renderGutter(text) {
    const lineCount = Math.max(1, String(text || '').split('\n').length);
    const frag = document.createDocumentFragment();
    for (let i = 1; i <= lineCount; i++) {
      const div = document.createElement('div');
      div.className = 'code-gutter-line';
      if (this.errorLines.has(i)) div.classList.add('has-error');
      else if (this.highlightRange && i >= this.highlightRange.start && i <= this.highlightRange.end) {
        div.classList.add('is-highlighted');
      }
      div.textContent = String(i);
      frag.append(div);
    }
    this.gutterEl.innerHTML = '';
    this.gutterEl.append(frag);
  }
}
