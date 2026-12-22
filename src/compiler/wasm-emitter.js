/**
 * CBlocks ブラウザ内 C -> WebAssembly バイナリコンパイラ (wasm32 ILP32 ABI)
 *
 * 特徴:
 * - 外部ツール不要で純粋JavaScriptから有効な IEEE WebAssembly (.wasm) バイナリを生成
 * - 正確な ILP32 ABI: char=1, short=2, int=4, long=4, long long=8, float=4, double=8, T*=4
 * - 構造体パディング＆共用体(offset 0共有)を厳密に計算
 * - 下方向シャドウスタック ($__stack_pointer) により &x・配列・構造体・共用体・可変長printf引数を完全サポート
 * - 0x00000..0x003FF を NULL ガード領域として予約
 * - ポインタ演算のスケーリング (ptr + n => ptr + n * sizeof(*ptr))
 * - 関数ポインタ (WebAssembly.Table + call_indirect)
 * - if/else, while, do-while, for, switch/case/default(fallthrough対応), break, continue, return, goto/label
 */

import { parseC } from '../parser/c-parser.js';
import { preprocessProject } from './preprocessor.js';
import { unescapeCString } from '../parser/c-lexer.js';
import { formatTypeSpec } from '../core/ast.js';

// ===== WASM 定数 =====
const VT_I32 = 0x7f;
const VT_I64 = 0x7e;
const VT_F32 = 0x7d;
const VT_F64 = 0x7c;
const VT_VOID = 0x40;

const OP = {
  unreachable: 0x00,
  nop: 0x01,
  block: 0x02,
  loop: 0x03,
  if: 0x04,
  else: 0x05,
  end: 0x0b,
  br: 0x0c,
  br_if: 0x0d,
  return: 0x0f,
  call: 0x10,
  call_indirect: 0x11,
  drop: 0x1a,
  select: 0x1b,
  local_get: 0x20,
  local_set: 0x21,
  local_tee: 0x22,
  global_get: 0x23,
  global_set: 0x24,
  i32_load: 0x28,
  i64_load: 0x29,
  f32_load: 0x2a,
  f64_load: 0x2b,
  i32_load8_s: 0x2c,
  i32_load8_u: 0x2d,
  i32_load16_s: 0x2e,
  i32_load16_u: 0x2f,
  i32_store: 0x36,
  i64_store: 0x37,
  f32_store: 0x38,
  f64_store: 0x39,
  i32_store8: 0x3a,
  i32_store16: 0x3b,
  i32_const: 0x41,
  i64_const: 0x42,
  f32_const: 0x43,
  f64_const: 0x44,
  i32_eqz: 0x45,
  i32_eq: 0x46,
  i32_ne: 0x47,
  i32_lt_s: 0x48,
  i32_lt_u: 0x49,
  i32_gt_s: 0x4a,
  i32_gt_u: 0x4b,
  i32_le_s: 0x4c,
  i32_le_u: 0x4d,
  i32_ge_s: 0x4e,
  i32_ge_u: 0x4f,
  i64_eq: 0x51,
  i64_ne: 0x52,
  i64_lt_s: 0x53,
  i64_lt_u: 0x54,
  i64_gt_s: 0x55,
  i64_gt_u: 0x56,
  i64_le_s: 0x57,
  i64_le_u: 0x58,
  i64_ge_s: 0x59,
  i64_ge_u: 0x5a,
  f64_eq: 0x61,
  f64_ne: 0x62,
  f64_lt: 0x63,
  f64_gt: 0x64,
  f64_le: 0x65,
  f64_ge: 0x66,
  i32_add: 0x6a,
  i32_sub: 0x6b,
  i32_mul: 0x6c,
  i32_div_s: 0x6d,
  i32_div_u: 0x6e,
  i32_rem_s: 0x6f,
  i32_rem_u: 0x70,
  i32_and: 0x71,
  i32_or: 0x72,
  i32_xor: 0x73,
  i32_shl: 0x74,
  i32_shr_s: 0x75,
  i32_shr_u: 0x76,
  i64_add: 0x7c,
  i64_sub: 0x7d,
  i64_mul: 0x7e,
  i64_div_s: 0x7f,
  i64_div_u: 0x80,
  i64_rem_s: 0x81,
  i64_rem_u: 0x82,
  i64_and: 0x83,
  i64_or: 0x84,
  i64_xor: 0x85,
  i64_shl: 0x86,
  i64_shr_s: 0x87,
  i64_shr_u: 0x88,
  f32_neg: 0x8c,
  f32_add: 0x92,
  f32_sub: 0x93,
  f32_mul: 0x94,
  f32_div: 0x95,
  f64_neg: 0x9a,
  f64_add: 0xa0,
  f64_sub: 0xa1,
  f64_mul: 0xa2,
  f64_div: 0xa3,
  i32_wrap_i64: 0xa7,
  i32_trunc_f32_s: 0xa8,
  i32_trunc_f64_s: 0xaa,
  i64_extend_i32_s: 0xac,
  i64_extend_i32_u: 0xad,
  f32_convert_i32_s: 0xb2,
  f32_convert_i32_u: 0xb3,
  f32_demote_f64: 0xb6,
  f64_convert_i32_s: 0xb7,
  f64_convert_i32_u: 0xb8,
  f64_convert_i64_s: 0xb9,
  f64_promote_f32: 0xbb,
};

// ===== LEB128 エンコーダ =====
function uleb(val) {
  let n = val >>> 0;
  const out = [];
  do {
    let b = n & 0x7f;
    n >>>= 7;
    if (n !== 0) b |= 0x80;
    out.push(b);
  } while (n !== 0);
  return out;
}

function sleb(val) {
  let n = BigInt(Math.trunc(Number(val)));
  const out = [];
  let more = true;
  while (more) {
    let b = Number(n & 0x7fn);
    n >>= 7n;
    if ((n === 0n && (b & 0x40) === 0) || (n === -1n && (b & 0x40) !== 0)) {
      more = false;
    } else {
      b |= 0x80;
    }
    out.push(b);
  }
  return out;
}

function f32Bytes(val) {
  const buf = new ArrayBuffer(4);
  new DataView(buf).setFloat32(0, val, true);
  return [...new Uint8Array(buf)];
}

function f64Bytes(val) {
  const buf = new ArrayBuffer(8);
  new DataView(buf).setFloat64(0, val, true);
  return [...new Uint8Array(buf)];
}

function encodeStr(s) {
  const bytes = new TextEncoder().encode(s);
  return [...uleb(bytes.length), ...bytes];
}

function section(id, bodyBytes) {
  return [id, ...uleb(bodyBytes.length), ...bodyBytes];
}

function alignUp(val, align) {
  const a = Math.max(1, align);
  return Math.ceil(val / a) * a;
}

function typeKey(params, results) {
  return `(${params.join(',')})->(${results.join(',')})`;
}

// ===== ホストインポート定義 =====
const HOST_IMPORTS = [
  // stdio
  { name: '__cblocks_vprintf', params: [VT_I32, VT_I32], results: [VT_I32], retC: 'int', variadic: true },
  { name: '__cblocks_vsnprintf', params: [VT_I32, VT_I32, VT_I32, VT_I32], results: [VT_I32], retC: 'int', variadic: true },
  { name: 'puts', params: [VT_I32], results: [VT_I32], retC: 'int' },
  { name: 'putchar', params: [VT_I32], results: [VT_I32], retC: 'int' },
  // stdlib
  { name: 'malloc', params: [VT_I32], results: [VT_I32], retC: 'void *' },
  { name: 'calloc', params: [VT_I32, VT_I32], results: [VT_I32], retC: 'void *' },
  { name: 'realloc', params: [VT_I32, VT_I32], results: [VT_I32], retC: 'void *' },
  { name: 'free', params: [VT_I32], results: [], retC: 'void' },
  { name: 'abs', params: [VT_I32], results: [VT_I32], retC: 'int' },
  { name: 'rand', params: [], results: [VT_I32], retC: 'int' },
  { name: 'srand', params: [VT_I32], results: [], retC: 'void' },
  { name: 'exit', params: [VT_I32], results: [], retC: 'void' },
  // string
  { name: 'strlen', params: [VT_I32], results: [VT_I32], retC: 'unsigned int' },
  { name: 'strcmp', params: [VT_I32, VT_I32], results: [VT_I32], retC: 'int' },
  { name: 'strncmp', params: [VT_I32, VT_I32, VT_I32], results: [VT_I32], retC: 'int' },
  { name: 'strcpy', params: [VT_I32, VT_I32], results: [VT_I32], retC: 'char *' },
  { name: 'strncpy', params: [VT_I32, VT_I32, VT_I32], results: [VT_I32], retC: 'char *' },
  { name: 'memcpy', params: [VT_I32, VT_I32, VT_I32], results: [VT_I32], retC: 'void *' },
  { name: 'memset', params: [VT_I32, VT_I32, VT_I32], results: [VT_I32], retC: 'void *' },
  // math
  { name: 'sin', params: [VT_F64], results: [VT_F64], retC: 'double' },
  { name: 'cos', params: [VT_F64], results: [VT_F64], retC: 'double' },
  { name: 'tan', params: [VT_F64], results: [VT_F64], retC: 'double' },
  { name: 'sqrt', params: [VT_F64], results: [VT_F64], retC: 'double' },
  { name: 'pow', params: [VT_F64, VT_F64], results: [VT_F64], retC: 'double' },
  { name: 'fabs', params: [VT_F64], results: [VT_F64], retC: 'double' },
  { name: 'floor', params: [VT_F64], results: [VT_F64], retC: 'double' },
  { name: 'ceil', params: [VT_F64], results: [VT_F64], retC: 'double' },
  { name: 'atan2', params: [VT_F64, VT_F64], results: [VT_F64], retC: 'double' },
  // ctype
  { name: 'isdigit', params: [VT_I32], results: [VT_I32], retC: 'int' },
  { name: 'isalpha', params: [VT_I32], results: [VT_I32], retC: 'int' },
  { name: 'isspace', params: [VT_I32], results: [VT_I32], retC: 'int' },
  { name: 'toupper', params: [VT_I32], results: [VT_I32], retC: 'int' },
  { name: 'tolower', params: [VT_I32], results: [VT_I32], retC: 'int' },
  // graphics
  { name: 'cblocks_window_open', params: [VT_I32, VT_I32, VT_I32], results: [], retC: 'void' },
  { name: 'cblocks_window_close', params: [], results: [], retC: 'void' },
  { name: 'cblocks_next_frame', params: [], results: [VT_I32], retC: 'int' },
  { name: 'cblocks_clear_rgba', params: [VT_I32, VT_I32, VT_I32, VT_I32], results: [], retC: 'void' },
  { name: 'cblocks_draw_rect', params: [VT_I32, VT_I32, VT_I32, VT_I32, VT_I32, VT_I32, VT_I32, VT_I32], results: [], retC: 'void' },
  { name: 'cblocks_draw_rect_outline', params: [VT_I32, VT_I32, VT_I32, VT_I32, VT_I32, VT_I32, VT_I32, VT_I32, VT_I32], results: [], retC: 'void' },
  { name: 'cblocks_draw_circle', params: [VT_I32, VT_I32, VT_I32, VT_I32, VT_I32, VT_I32, VT_I32], results: [], retC: 'void' },
  { name: 'cblocks_draw_line', params: [VT_I32, VT_I32, VT_I32, VT_I32, VT_I32, VT_I32, VT_I32, VT_I32, VT_I32], results: [], retC: 'void' },
  { name: 'cblocks_draw_text_ex', params: [VT_I32, VT_I32, VT_I32, VT_I32, VT_I32, VT_I32, VT_I32, VT_I32, VT_I32, VT_I32, VT_I32], results: [], retC: 'void' },
  { name: 'cblocks_draw_image_stamp', params: [VT_I32, VT_I32, VT_I32, VT_I32, VT_I32, VT_I32, VT_I32], results: [], retC: 'void' },
  { name: 'cblocks_present', params: [], results: [], retC: 'void' },
  // input
  { name: 'cblocks_mouse_x', params: [], results: [VT_I32], retC: 'int' },
  { name: 'cblocks_mouse_y', params: [], results: [VT_I32], retC: 'int' },
  { name: 'cblocks_mouse_pos', params: [VT_I32, VT_I32], results: [], retC: 'void' },
  { name: 'cblocks_mouse_button', params: [VT_I32], results: [VT_I32], retC: 'int' },
  { name: 'cblocks_key_down', params: [VT_I32], results: [VT_I32], retC: 'int' },
  { name: 'cblocks_last_key', params: [], results: [VT_I32], retC: 'int' },
  { name: 'cblocks_pop_char', params: [], results: [VT_I32], retC: 'int' },
  // audio
  { name: 'cblocks_play_audio', params: [VT_I32], results: [], retC: 'void' },
  // NULLトラップ通知
  { name: '__cblocks_trap', params: [VT_I32], results: [], retC: 'void' },
];

export const WASM_MEMORY_LAYOUT = {
  NULL_GUARD_END: 0x00400,
  DATA_START: 0x00400,
  STACK_TOP: 0x20000,   // シャドウスタック先頭 (下方向成長)
  HEAP_START: 0x20000,  // ヒープ領域先頭
  INITIAL_PAGES: 4,     // 256 KB 初期メモリ (動的成長可)
};

export const WASM32_ABI_SIZES = [
  { type: 'char / signed char / unsigned char', size: 1, align: 1, note: '1バイト整数/文字' },
  { type: '_Bool / bool (C23)', size: 1, align: 1, note: '真偽値 (0 or 1)' },
  { type: 'short / unsigned short', size: 2, align: 2, note: '16ビット整数' },
  { type: 'int / unsigned int', size: 4, align: 4, note: '32ビット整数 (ILP32)' },
  { type: 'long / unsigned long', size: 4, align: 4, note: 'wasm32 ILP32 では 4バイト' },
  { type: 'long long / unsigned long long', size: 8, align: 8, note: '64ビット整数' },
  { type: 'float', size: 4, align: 4, note: 'IEEE 754 単精度浮動小数' },
  { type: 'double', size: 8, align: 8, note: 'IEEE 754 倍精度浮動小数' },
  { type: 'void * / T * (ポインタ)', size: 4, align: 4, note: 'wasm32 アドレス幅 32ビット' },
  { type: 'size_t / ptrdiff_t', size: 4, align: 4, note: 'wasm32 配列・サイズ型' },
];

/**
 * プロジェクトの複数 .c / .h ファイルをコンパイルして WASM バイナリを生成
 * @param {Array<{ path: string, kind: string, text: string }>} files
 * @param {{ cStandard?: string, target?: string, enabledExtensions?: string[] }} [opts]
 */
export function compileCProjectToWasm(files, opts = {}) {
  const diagnostics = [];

  if (opts.target === 'freestanding') {
    diagnostics.push({
      fileName: 'build/config.json',
      line: 1,
      column: 1,
      severity: 'info',
      message: 'Freestanding / Kernel モードでブラウザ内コンパイルを実行します（OS依存機能は未提供）。',
    });
  }

  const pp = preprocessProject(files, opts);
  diagnostics.push(...pp.diagnostics);

  const parsed = parseC(pp.source, { fileName: 'preprocessed.c', cStandard: opts.cStandard || 'c17' });
  diagnostics.push(...parsed.diagnostics);

  if (diagnostics.some((d) => d.severity === 'error')) {
    return { ok: false, wasm: null, diagnostics, abi: WASM32_ABI_SIZES, exports: [], dataEnd: WASM_MEMORY_LAYOUT.DATA_START };
  }

  const compiler = new WasmCompiler(parsed.ast, diagnostics, opts);
  const wasm = compiler.compile();

  if (diagnostics.some((d) => d.severity === 'error') || !wasm) {
    return { ok: false, wasm: null, diagnostics, abi: WASM32_ABI_SIZES, exports: [], dataEnd: compiler.dataCursor };
  }

  const valid = WebAssembly.validate(wasm);
  if (!valid) {
    diagnostics.push({
      fileName: 'compiler',
      line: 1,
      column: 1,
      severity: 'error',
      message: '生成された WebAssembly バイナリの検証 (WebAssembly.validate) に失敗しました。',
      hint: '複雑なC構文が含まれている可能性があります。コンソール詳細を確認してください。',
    });
    return { ok: false, wasm: null, diagnostics, abi: WASM32_ABI_SIZES, exports: [], dataEnd: compiler.dataCursor };
  }

  return {
    ok: true,
    wasm,
    diagnostics,
    abi: WASM32_ABI_SIZES,
    exports: compiler.exportedNames,
    dataEnd: compiler.dataCursor,
    stringTable: compiler.stringTableInfo,
    funcTable: compiler.userFuncs.map((f) => f.name),
  };
}

class WasmCompiler {
  constructor(tu, diagnostics, opts = {}) {
    this.tu = tu;
    this.diagnostics = diagnostics;
    this.opts = opts;

    this.typedefs = new Map();
    this.structs = new Map(); // name -> { kind: 'struct'|'union', fields: Map, size, align }
    this.enums = new Map();   // memberName -> int value
    this.globals = new Map(); // name -> { addr, typeSpec, size }
    this.dataSegments = [];   // { offset, bytes }
    this.dataCursor = WASM_MEMORY_LAYOUT.DATA_START;
    this.stringPool = new Map(); // text -> addr
    this.stringTableInfo = [];

    this.types = [];          // [{ params, results }]
    this.typeIndexMap = new Map();
    this.importFuncs = new Map();
    this.funcList = [];       // imports first, then user funcs
    this.userFuncs = [];
    this.userFuncMap = new Map();
    this.tableFuncs = [];     // funcIndex list for call_indirect
    this.tableIndexMap = new Map();
    this.exportedNames = [];

    this._initBuiltinTypedefs();
    this._registerHostImports();
  }

  _err(msg, n = null, hint = '') {
    this.diagnostics.push({
      fileName: this.tu.fileName || 'main.c',
      line: n?.span?.line ?? 1,
      column: n?.span?.col ?? 1,
      severity: 'error',
      message: msg,
      hint,
    });
  }

  _initBuiltinTypedefs() {
    this.typedefs.set('size_t', { base: 'int', signedness: 'unsigned', pointerDepth: 0 });
    this.typedefs.set('ssize_t', { base: 'int', pointerDepth: 0 });
    this.typedefs.set('ptrdiff_t', { base: 'int', pointerDepth: 0 });
    this.typedefs.set('int8_t', { base: 'char', signedness: 'signed', pointerDepth: 0 });
    this.typedefs.set('uint8_t', { base: 'char', signedness: 'unsigned', pointerDepth: 0 });
    this.typedefs.set('int16_t', { base: 'short', signedness: 'signed', pointerDepth: 0 });
    this.typedefs.set('uint16_t', { base: 'short', signedness: 'unsigned', pointerDepth: 0 });
    this.typedefs.set('int32_t', { base: 'int', signedness: 'signed', pointerDepth: 0 });
    this.typedefs.set('uint32_t', { base: 'int', signedness: 'unsigned', pointerDepth: 0 });
    this.typedefs.set('int64_t', { base: 'int', lengthMod: 'long long', pointerDepth: 0 });
    this.typedefs.set('uint64_t', { base: 'int', lengthMod: 'long long', signedness: 'unsigned', pointerDepth: 0 });
    this.typedefs.set('intptr_t', { base: 'int', pointerDepth: 0 });
    this.typedefs.set('uintptr_t', { base: 'int', signedness: 'unsigned', pointerDepth: 0 });
    this.typedefs.set('va_list', { base: 'void', pointerDepth: 1 });
    this.typedefs.set('bool', { base: '_Bool', pointerDepth: 0 });
  }

  _internType(params, results) {
    const key = typeKey(params, results);
    if (this.typeIndexMap.has(key)) return this.typeIndexMap.get(key);
    const idx = this.types.length;
    this.types.push({ params, results });
    this.typeIndexMap.set(key, idx);
    return idx;
  }

  _registerHostImports() {
    for (const imp of HOST_IMPORTS) {
      const typeIdx = this._internType(imp.params, imp.results);
      const funcIdx = this.funcList.length;
      const entry = { ...imp, typeIdx, funcIdx, isImport: true };
      this.funcList.push(entry);
      this.importFuncs.set(imp.name, entry);
    }
  }

  _resolveType(ts) {
    if (!ts) return { base: 'int', pointerDepth: 0 };
    if (typeof ts === 'string') return { base: ts, pointerDepth: 0 };
    let cur = { ...ts };
    let guard = 0;
    while (!cur.pointerDepth && this.typedefs.has(cur.base) && guard++ < 8) {
      const target = this.typedefs.get(cur.base);
      cur = {
        ...target,
        pointerDepth: (cur.pointerDepth || 0) + (target.pointerDepth || 0),
        isArray: cur.isArray || target.isArray,
        arraySize: cur.isArray ? cur.arraySize : target.arraySize,
      };
    }
    return cur;
  }

  _isFloatType(ts) {
    const t = this._resolveType(ts);
    return !t.pointerDepth && !t.isArray && (t.base === 'float' || t.base === 'double');
  }

  _isUnsignedType(ts) {
    const t = this._resolveType(ts);
    if (t.pointerDepth > 0 || t.isArray) return true;
    return t.signedness === 'unsigned' || t.base === '_Bool' || t.base === 'bool';
  }

  _wasmValType(ts) {
    const t = this._resolveType(ts);
    if (t.pointerDepth > 0 || t.isArray) return VT_I32;
    if (t.base === 'void') return VT_VOID;
    if (t.base === 'float') return VT_F32;
    if (t.base === 'double') return VT_F64;
    if (t.lengthMod === 'long long') return VT_I64;
    if (t.base === 'struct' || t.base?.startsWith('struct ') || t.base === 'union' || t.base?.startsWith('union ')) return VT_I32;
    if (this.structs.has(t.base)) return VT_I32;
    return VT_I32;
  }

  _evalConstInt(expr) {
    if (!expr) return 0;
    if (expr.kind === 'Literal') return Math.trunc(Number(expr.value) || 0);
    if (expr.kind === 'Identifier') {
      if (this.enums.has(expr.name)) return this.enums.get(expr.name);
      return 0;
    }
    if (expr.kind === 'SizeofExpr') {
      if (expr.typeSpec) return this._sizeof(expr.typeSpec);
      return 4;
    }
    if (expr.kind === 'AlignofExpr') return this._alignof(expr.typeSpec);
    if (expr.kind === 'UnaryExpr') {
      const v = this._evalConstInt(expr.operand);
      if (expr.op === '-') return -v;
      if (expr.op === '+') return +v;
      if (expr.op === '~') return ~v;
      if (expr.op === '!') return v ? 0 : 1;
    }
    if (expr.kind === 'BinaryExpr') {
      const l = this._evalConstInt(expr.left);
      const r = this._evalConstInt(expr.right);
      switch (expr.op) {
        case '+': return (l + r) | 0;
        case '-': return (l - r) | 0;
        case '*': return Math.imul(l, r);
        case '/': return r ? Math.trunc(l / r) : 0;
        case '%': return r ? l % r : 0;
        case '<<': return l << r;
        case '>>': return l >> r;
        case '&': return l & r;
        case '|': return l | r;
        case '^': return l ^ r;
        default: return 0;
      }
    }
    if (expr.kind === 'CastExpr') return this._evalConstInt(expr.expr);
    return 0;
  }

  _baseSizeAlign(ts) {
    const t = this._resolveType(ts);
    if (t.pointerDepth > 0) return { size: 4, align: 4 };
    if (t.base === 'void') return { size: 1, align: 1 };
    if (t.base === 'char' || t.base === '_Bool' || t.base === 'bool') return { size: 1, align: 1 };
    if (t.lengthMod === 'short') return { size: 2, align: 2 };
    if (t.lengthMod === 'long long') return { size: 8, align: 8 };
    if (t.base === 'float') return { size: 4, align: 4 };
    if (t.base === 'double') return { size: 8, align: 8 };
    const structKey = this.structs.has(t.base) ? t.base : t.base?.replace(/^(struct|union)\s+/, '');
    if (this.structs.has(structKey)) {
      const s = this.structs.get(structKey);
      return { size: s.size, align: s.align };
    }
    return { size: 4, align: 4 };
  }

  _sizeof(ts) {
    if (!ts) return 4;
    const t = this._resolveType(ts);
    if (t.isArray) {
      const elemTs = { ...t, isArray: false, arraySize: null, arraySizes: undefined };
      const elemSz = this._sizeof(elemTs);
      if (t.arraySizes?.length) {
        return t.arraySizes.reduce((acc, s) => acc * Math.max(1, this._evalConstInt(s)), elemSz);
      }
      const count = t.arraySize ? Math.max(1, this._evalConstInt(t.arraySize)) : 1;
      return elemSz * count;
    }
    return this._baseSizeAlign(t).size;
  }

  _alignof(ts) {
    const t = this._resolveType(ts);
    if (t.isArray) {
      return this._baseSizeAlign({ ...t, isArray: false }).align;
    }
    return this._baseSizeAlign(t).align;
  }

  _isAggregate(ts) {
    const t = this._resolveType(ts);
    if (t.pointerDepth > 0) return false;
    if (t.isArray) return true;
    const key = this.structs.has(t.base) ? t.base : t.base?.replace(/^(struct|union)\s+/, '');
    return this.structs.has(key);
  }

  _getStructDef(ts) {
    const t = this._resolveType(ts);
    const key = this.structs.has(t.base) ? t.base : t.base?.replace(/^(struct|union)\s+/, '');
    return this.structs.get(key) || null;
  }

  _internString(text) {
    if (this.stringPool.has(text)) return this.stringPool.get(text);
    const bytes = new TextEncoder().encode(text + '\0');
    const addr = this.dataCursor;
    this.dataSegments.push({ offset: addr, bytes: [...bytes] });
    this.dataCursor += bytes.length;
    this.stringPool.set(text, addr);
    this.stringTableInfo.push({ addr, text });
    return addr;
  }

  _allocStaticData(size, align = 4, initBytes = null) {
    this.dataCursor = alignUp(this.dataCursor, align);
    const addr = this.dataCursor;
    const bytes = initBytes || new Array(size).fill(0);
    this.dataSegments.push({ offset: addr, bytes });
    this.dataCursor += Math.max(size, bytes.length);
    return addr;
  }

  _registerTableFunc(funcIdx) {
    if (this.tableIndexMap.has(funcIdx)) return this.tableIndexMap.get(funcIdx);
    const slot = this.tableFuncs.length;
    this.tableFuncs.push(funcIdx);
    this.tableIndexMap.set(funcIdx, slot);
    return slot;
  }

  _collectTopLevel() {
    // Pass 1: enum / typedef / struct / union
    for (const item of this.tu.items || []) {
      if (item.kind === 'RawStmt' || item.kind === 'RawDecl') {
        if (item.isInlineAsm && this.opts.target === 'wasm') {
          this._err('Browser C / WASM ターゲットではネイティブ inline asm を実行できません。', item, 'Native C または Freestanding ターゲットを使用してください。');
        }
        continue;
      }
      if (item.kind === 'EnumDecl') {
        let nextVal = 0;
        for (const m of item.members || []) {
          if (m.value !== null && m.value !== undefined) nextVal = this._evalConstInt(m.value);
          this.enums.set(m.name, nextVal++);
        }
        if (item.isTypedef && item.typedefName) {
          this.typedefs.set(item.typedefName, { base: 'int', pointerDepth: 0 });
        }
      } else if (item.kind === 'TypedefDecl' && item.name && item.typeSpec) {
        this.typedefs.set(item.name, item.typeSpec);
      } else if (item.kind === 'StructDecl' || item.kind === 'UnionDecl') {
        const isUnion = item.kind === 'UnionDecl';
        const fields = new Map();
        let offset = 0;
        let maxAlign = 1;
        let maxSize = 0;
        for (const fl of item.fields || []) {
          if (!fl.name) continue;
          const sz = this._sizeof(fl.typeSpec);
          const al = this._alignof(fl.typeSpec);
          maxAlign = Math.max(maxAlign, al);
          if (isUnion) {
            fields.set(fl.name, { offset: 0, typeSpec: fl.typeSpec, size: sz });
            maxSize = Math.max(maxSize, sz);
          } else {
            offset = alignUp(offset, al);
            fields.set(fl.name, { offset, typeSpec: fl.typeSpec, size: sz });
            offset += sz;
          }
        }
        const totalSize = alignUp(isUnion ? maxSize : offset, maxAlign);
        const def = { kind: isUnion ? 'union' : 'struct', fields, size: Math.max(1, totalSize), align: maxAlign };
        if (item.tag) this.structs.set(item.tag, def);
        if (item.typedefName) this.structs.set(item.typedefName, def);
      }
    }

    // Pass 2: globals & function signatures
    for (const item of this.tu.items || []) {
      if (item.kind === 'VarDecl') {
        const sz = this._sizeof(item.typeSpec);
        const al = this._alignof(item.typeSpec);
        const initBytes = new Array(sz).fill(0);
        if (item.init) {
          const dv = new DataView(new ArrayBuffer(Math.max(8, sz)));
          if (this._isFloatType(item.typeSpec)) {
            const val = item.init.kind === 'UnaryExpr' && item.init.op === '-'
              ? -Number(item.init.operand?.value || 0)
              : Number(item.init.value || 0);
            if (sz === 4) dv.setFloat32(0, val, true);
            else dv.setFloat64(0, val, true);
          } else {
            dv.setInt32(0, this._evalConstInt(item.init), true);
          }
          for (let b = 0; b < sz; b++) initBytes[b] = dv.getUint8(b);
        }
        const addr = this._allocStaticData(sz, al, initBytes);
        this.globals.set(item.name, { name: item.name, addr, typeSpec: item.typeSpec, size: sz });
      } else if (item.kind === 'FunctionDef') {
        const paramTypes = (item.params || []).filter((p) => p.kind !== 'Ellipsis').map((p) => this._wasmValType(p.typeSpec));
        const retWasm = this._wasmValType(item.returnType);
        const results = retWasm === VT_VOID ? [] : [retWasm];
        const typeIdx = this._internType(paramTypes, results);
        const funcIdx = this.funcList.length;
        const entry = {
          name: item.name,
          node: item,
          params: (item.params || []).filter((p) => p.kind !== 'Ellipsis'),
          paramWasmTypes: paramTypes,
          returnType: item.returnType,
          retWasm,
          results,
          typeIdx,
          funcIdx,
          isImport: false,
        };
        this.funcList.push(entry);
        this.userFuncs.push(entry);
        this.userFuncMap.set(item.name, entry);
      }
    }
  }

  compile() {
    this._collectTopLevel();
    if (this.diagnostics.some((d) => d.severity === 'error')) return null;

    // 関数ごとのバイトコード生成
    const codeBodies = [];
    for (const fn of this.userFuncs) {
      codeBodies.push(this._compileFunction(fn));
    }
    if (this.diagnostics.some((d) => d.severity === 'error')) return null;

    // ===== WASM バイナリ構築 =====
    const magic = [0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00];

    // Section 1: Type
    const typeSec = [
      ...uleb(this.types.length),
      ...this.types.flatMap((t) => [0x60, ...uleb(t.params.length), ...t.params, ...uleb(t.results.length), ...t.results]),
    ];

    // Section 2: Import (memory + host funcs)
    const importEntries = [];
    importEntries.push([...encodeStr('env'), ...encodeStr('memory'), 0x02, 0x00, ...uleb(WASM_MEMORY_LAYOUT.INITIAL_PAGES)]);
    for (const imp of HOST_IMPORTS) {
      const f = this.importFuncs.get(imp.name);
      importEntries.push([...encodeStr('env'), ...encodeStr(imp.name), 0x00, ...uleb(f.typeIdx)]);
    }
    const importSec = [...uleb(importEntries.length), ...importEntries.flat()];

    // Section 3: Function (user funcs)
    const funcSec = [...uleb(this.userFuncs.length), ...this.userFuncs.map((f) => uleb(f.typeIdx)).flat()];

    // Section 4: Table (for function pointers)
    const tableCount = Math.max(1, this.tableFuncs.length);
    const tableSec = [0x01, 0x70, 0x00, ...uleb(tableCount)];

    // Section 6: Global ($__stack_pointer = global 0, mutable i32)
    const globalSec = [0x01, VT_I32, 0x01, OP.i32_const, ...sleb(WASM_MEMORY_LAYOUT.STACK_TOP), OP.end];

    // Section 7: Export
    const exportEntries = [];
    for (const fn of this.userFuncs) {
      if (fn.name === 'main' || fn.name.startsWith('on_') || !fn.returnType?.storage?.includes('static')) {
        exportEntries.push([...encodeStr(fn.name), 0x00, ...uleb(fn.funcIdx)]);
        this.exportedNames.push(fn.name);
      }
    }
    exportEntries.push([...encodeStr('__stack_pointer'), 0x03, ...uleb(0)]);
    const exportSec = [...uleb(exportEntries.length), ...exportEntries.flat()];

    // Section 9: Element (function table entries)
    const elemSec = this.tableFuncs.length > 0
      ? [0x01, 0x00, OP.i32_const, ...sleb(0), OP.end, ...uleb(this.tableFuncs.length), ...this.tableFuncs.flatMap((idx) => uleb(idx))]
      : [];

    // Section 10: Code
    const codeSec = [
      ...uleb(codeBodies.length),
      ...codeBodies.flatMap((b) => [...uleb(b.length), ...b]),
    ];

    // Section 11: Data
    const dataSec = [
      ...uleb(this.dataSegments.length),
      ...this.dataSegments.flatMap((seg) => [
        0x00, OP.i32_const, ...sleb(seg.offset), OP.end,
        ...uleb(seg.bytes.length), ...seg.bytes,
      ]),
    ];

    const out = [
      ...magic,
      ...section(1, typeSec),
      ...section(2, importSec),
      ...section(3, funcSec),
      ...section(4, tableSec),
      ...section(6, globalSec),
      ...section(7, exportSec),
      ...(elemSec.length ? section(9, elemSec) : []),
      ...section(10, codeSec),
      ...(this.dataSegments.length ? section(11, dataSec) : []),
    ];

    return new Uint8Array(out);
  }

  _compileFunction(fn) {
    const code = [];
    const emit = (...bytes) => code.push(...bytes);

    // 全ローカル変数はシャドウスタックフレーム内に配置し、&x や配列・構造体・共用体を完全統一処理
    const locals = []; // extra wasm locals (excluding params)
    const addTempLocal = (vt = VT_I32) => {
      const idx = fn.params.length + locals.length;
      locals.push(vt);
      return idx;
    };

    const frameBaseLocal = addTempLocal(VT_I32);
    const scratchI32 = addTempLocal(VT_I32);
    const scratchI32B = addTempLocal(VT_I32);
    const assignAddrLocal = addTempLocal(VT_I32);
    const incAddrLocal = addTempLocal(VT_I32);
    const incValLocal = addTempLocal(VT_I32);
    const scratchF64 = addTempLocal(VT_F64);
    const scratchI64 = addTempLocal(VT_I64);
    const dispatchLocal = addTempLocal(VT_I32); // goto / switch 補助

    const varEnv = new Map(); // name -> { offset, typeSpec, size }
    let frameSize = 0;

    const allocFrameSlot = (name, typeSpec) => {
      const sz = this._sizeof(typeSpec);
      const al = this._alignof(typeSpec);
      frameSize = alignUp(frameSize, al);
      const offset = frameSize;
      frameSize += sz;
      const slot = { name, offset, typeSpec: this._resolveType(typeSpec), size: sz };
      varEnv.set(name, slot);
      return slot;
    };

    // 引数用フレームスロットを予約
    const paramSlots = fn.params.map((p) => allocFrameSlot(p.name, p.typeSpec));

    // 関数内の全ローカル宣言を事前収集してフレームサイズを確定
    const collectVars = (st) => {
      if (!st) return;
      if (st.kind === 'VarDecl' && st.name) {
        if (!varEnv.has(st.name)) allocFrameSlot(st.name, st.typeSpec);
      } else if (st.kind === 'BlockStmt') {
        for (const s of st.statements || []) collectVars(s);
      } else if (st.kind === 'IfStmt') {
        collectVars(st.consequent);
        collectVars(st.alternate);
      } else if (st.kind === 'WhileStmt' || st.kind === 'DoWhileStmt' || st.kind === 'ForStmt') {
        if (st.init?.kind === 'VarDecl') collectVars(st.init);
        collectVars(st.body);
      } else if (st.kind === 'SwitchStmt') {
        for (const c of st.cases || []) {
          for (const s of c.statements || []) collectVars(s);
        }
      }
    };
    collectVars(fn.node.body);

    // 可変長引数用一時バッファ
    frameSize = alignUp(frameSize, 8);
    const varargsOffset = frameSize;
    frameSize += 128;
    frameSize = alignUp(frameSize, 16);

    // プロローグ: シャドウスタック確保 + 引数をフレームへ格納
    emit(OP.global_get, ...uleb(0));
    emit(OP.i32_const, ...sleb(frameSize));
    emit(OP.i32_sub);
    emit(OP.local_tee, ...uleb(frameBaseLocal));
    emit(OP.global_set, ...uleb(0));

    paramSlots.forEach((slot, pi) => {
      const vt = fn.paramWasmTypes[pi];
      emit(OP.local_get, ...uleb(frameBaseLocal));
      emit(OP.i32_const, ...sleb(slot.offset));
      emit(OP.i32_add);
      emit(OP.local_get, ...uleb(pi));
      emitStore(vt, slot.size);
    });

    const emitEpilogue = () => {
      emit(OP.local_get, ...uleb(frameBaseLocal));
      emit(OP.i32_const, ...sleb(frameSize));
      emit(OP.i32_add);
      emit(OP.global_set, ...uleb(0));
    };

    const emitNullGuardCheck = () => {
      // アドレスが 0x400 未満なら即座に __cblocks_trap(1) を通知して unreachable
      emit(OP.local_tee, ...uleb(scratchI32));
      emit(OP.i32_const, ...sleb(WASM_MEMORY_LAYOUT.NULL_GUARD_END));
      emit(OP.i32_lt_u);
      emit(OP.if, VT_VOID);
      emit(OP.i32_const, ...sleb(1));
      emit(OP.call, ...uleb(this.importFuncs.get('__cblocks_trap').funcIdx));
      emit(OP.unreachable);
      emit(OP.end);
      emit(OP.local_get, ...uleb(scratchI32));
    };

    function emitLoad(vt, size, unsigned = false, align = 0) {
      if (vt === VT_F32) emit(OP.f32_load, align || 2, 0);
      else if (vt === VT_F64) emit(OP.f64_load, align || 3, 0);
      else if (vt === VT_I64) emit(OP.i64_load, align || 3, 0);
      else if (size === 1) emit(unsigned ? OP.i32_load8_u : OP.i32_load8_s, 0, 0);
      else if (size === 2) emit(unsigned ? OP.i32_load16_u : OP.i32_load16_s, 1, 0);
      else emit(OP.i32_load, 2, 0);
    }

    function emitStore(vt, size) {
      if (vt === VT_F32) emit(OP.f32_store, 2, 0);
      else if (vt === VT_F64) emit(OP.f64_store, 3, 0);
      else if (vt === VT_I64) emit(OP.i64_store, 3, 0);
      else if (size === 1) emit(OP.i32_store8, 0, 0);
      else if (size === 2) emit(OP.i32_store16, 1, 0);
      else emit(OP.i32_store, 2, 0);
    }

    const coerceType = (fromWt, toWt, unsigned = false) => {
      if (fromWt === toWt || toWt === VT_VOID) return;
      if (fromWt === VT_I32 && toWt === VT_F64) emit(unsigned ? OP.f64_convert_i32_u : OP.f64_convert_i32_s);
      else if (fromWt === VT_I32 && toWt === VT_F32) emit(unsigned ? OP.f32_convert_i32_u : OP.f32_convert_i32_s);
      else if (fromWt === VT_I32 && toWt === VT_I64) emit(unsigned ? OP.i64_extend_i32_u : OP.i64_extend_i32_s);
      else if (fromWt === VT_I64 && toWt === VT_I32) emit(OP.i32_wrap_i64);
      else if (fromWt === VT_I64 && toWt === VT_F64) emit(OP.f64_convert_i64_s);
      else if (fromWt === VT_F32 && toWt === VT_F64) emit(OP.f64_promote_f32);
      else if (fromWt === VT_F64 && toWt === VT_F32) emit(OP.f32_demote_f64);
      else if (fromWt === VT_F64 && toWt === VT_I32) emit(OP.i32_trunc_f64_s);
      else if (fromWt === VT_F32 && toWt === VT_I32) emit(OP.i32_trunc_f32_s);
    };

    const inferType = (expr) => {
      if (!expr) return { base: 'int', pointerDepth: 0 };
      switch (expr.kind) {
        case 'Literal':
          if (expr.litType === 'string') return { base: 'char', pointerDepth: 1 };
          if (expr.litType === 'float') return { base: expr.isFloat32 ? 'float' : 'double', pointerDepth: 0 };
          return { base: 'int', signedness: expr.isUnsigned ? 'unsigned' : '', pointerDepth: 0 };
        case 'Identifier': {
          if (expr.name === 'NULL' || expr.name === 'nullptr') return { base: 'void', pointerDepth: 1 };
          if (this.enums.has(expr.name)) return { base: 'int', pointerDepth: 0 };
          if (varEnv.has(expr.name)) return varEnv.get(expr.name).typeSpec;
          if (this.globals.has(expr.name)) return this.globals.get(expr.name).typeSpec;
          if (this.userFuncMap.has(expr.name)) return { base: 'void', pointerDepth: 1 };
          return { base: 'int', pointerDepth: 0 };
        }
        case 'UnaryExpr': {
          const it = this._resolveType(inferType(expr.operand));
          if (expr.op === '&') return { ...it, pointerDepth: (it.pointerDepth || 0) + 1, isArray: false };
          if (expr.op === '*') {
            if (it.isArray) return { ...it, isArray: false, arraySize: null };
            return { ...it, pointerDepth: Math.max(0, (it.pointerDepth || 1) - 1) };
          }
          return it;
        }
        case 'IndexExpr': {
          const at = this._resolveType(inferType(expr.array));
          if (at.isArray) return { ...at, isArray: false, arraySize: null };
          return { ...at, pointerDepth: Math.max(0, (at.pointerDepth || 1) - 1) };
        }
        case 'MemberExpr': {
          let ot = this._resolveType(inferType(expr.object));
          if (expr.op === '->') ot = { ...ot, pointerDepth: Math.max(0, (ot.pointerDepth || 1) - 1) };
          const sdef = this._getStructDef(ot);
          if (sdef && sdef.fields.has(expr.member)) return sdef.fields.get(expr.member).typeSpec;
          return { base: 'int', pointerDepth: 0 };
        }
        case 'CastExpr':
          return this._resolveType(expr.typeSpec);
        case 'SizeofExpr':
        case 'AlignofExpr':
          return { base: 'int', signedness: 'unsigned', pointerDepth: 0 };
        case 'CallExpr': {
          if (expr.callee?.kind === 'Identifier') {
            const name = expr.callee.name;
            if (this.userFuncMap.has(name)) return this.userFuncMap.get(name).returnType;
            if (this.importFuncs.has(name)) {
              const rc = this.importFuncs.get(name).retC;
              if (rc === 'void') return { base: 'void', pointerDepth: 0 };
              if (rc === 'double') return { base: 'double', pointerDepth: 0 };
              if (rc.includes('*')) return { base: 'void', pointerDepth: 1 };
              return { base: 'int', pointerDepth: 0 };
            }
          }
          return { base: 'int', pointerDepth: 0 };
        }
        case 'BinaryExpr': {
          if (['==', '!=', '<', '<=', '>', '>=', '&&', '||'].includes(expr.op)) return { base: 'int', pointerDepth: 0 };
          const lt = this._resolveType(inferType(expr.left));
          const rt = this._resolveType(inferType(expr.right));
          if (expr.op === '+' || expr.op === '-') {
            if ((lt.pointerDepth || lt.isArray) && (rt.pointerDepth || rt.isArray) && expr.op === '-') {
              return { base: 'int', pointerDepth: 0 };
            }
            if (lt.pointerDepth || lt.isArray) return lt;
            if (rt.pointerDepth || rt.isArray) return rt;
          }
          if (this._isFloatType(lt) || this._isFloatType(rt)) {
            return lt.base === 'double' || rt.base === 'double' ? { base: 'double', pointerDepth: 0 } : { base: 'float', pointerDepth: 0 };
          }
          if (lt.lengthMod === 'long long' || rt.lengthMod === 'long long') return { base: 'int', lengthMod: 'long long', pointerDepth: 0 };
          return lt;
        }
        case 'AssignExpr':
          return inferType(expr.target);
        case 'TernaryExpr':
          return inferType(expr.consequent);
        default:
          return { base: 'int', pointerDepth: 0 };
      }
    };

    const emitLValueAddr = (expr) => {
      if (expr.kind === 'Identifier') {
        if (varEnv.has(expr.name)) {
          const slot = varEnv.get(expr.name);
          emit(OP.local_get, ...uleb(frameBaseLocal));
          emit(OP.i32_const, ...sleb(slot.offset));
          emit(OP.i32_add);
          return slot.typeSpec;
        }
        if (this.globals.has(expr.name)) {
          const g = this.globals.get(expr.name);
          emit(OP.i32_const, ...sleb(g.addr));
          return g.typeSpec;
        }
        this._err(`未定義の変数 '${expr.name}' です。`, expr);
        emit(OP.i32_const, 0);
        return { base: 'int', pointerDepth: 0 };
      }
      if (expr.kind === 'UnaryExpr' && expr.op === '*') {
        emitExpr(expr.operand);
        emitNullGuardCheck();
        return inferType(expr);
      }
      if (expr.kind === 'IndexExpr') {
        const arrTs = this._resolveType(inferType(expr.array));
        const elemTs = arrTs.isArray
          ? { ...arrTs, isArray: false, arraySize: null }
          : { ...arrTs, pointerDepth: Math.max(0, (arrTs.pointerDepth || 1) - 1) };
        const elemSz = this._sizeof(elemTs);
        if (arrTs.isArray) emitLValueAddr(expr.array);
        else emitExpr(expr.array);
        emitNullGuardCheck();
        const iw = emitExpr(expr.index);
        coerceType(iw, VT_I32);
        if (elemSz !== 1) {
          emit(OP.i32_const, ...sleb(elemSz));
          emit(OP.i32_mul);
        }
        emit(OP.i32_add);
        return elemTs;
      }
      if (expr.kind === 'MemberExpr') {
        let objTs;
        if (expr.op === '->') {
          objTs = this._resolveType(inferType(expr.object));
          emitExpr(expr.object);
          emitNullGuardCheck();
          objTs = { ...objTs, pointerDepth: Math.max(0, (objTs.pointerDepth || 1) - 1) };
        } else {
          objTs = emitLValueAddr(expr.object);
        }
        const sdef = this._getStructDef(objTs);
        const field = sdef?.fields.get(expr.member);
        if (!field) {
          this._err(`メンバ '${expr.member}' が見つかりません。`, expr);
          return { base: 'int', pointerDepth: 0 };
        }
        if (field.offset !== 0) {
          emit(OP.i32_const, ...sleb(field.offset));
          emit(OP.i32_add);
        }
        return field.typeSpec;
      }
      this._err('左辺値としてアドレスを取得できない式です。', expr);
      emit(OP.i32_const, 0);
      return { base: 'int', pointerDepth: 0 };
    };

    const emitCopyBytes = (dstLocal, srcLocal, size) => {
      for (let off = 0; off < size;) {
        if (size - off >= 4) {
          emit(OP.local_get, ...uleb(dstLocal));
          emit(OP.local_get, ...uleb(srcLocal));
          emit(OP.i32_load, 2, ...uleb(off));
          emit(OP.i32_store, 2, ...uleb(off));
          off += 4;
        } else {
          emit(OP.local_get, ...uleb(dstLocal));
          emit(OP.local_get, ...uleb(srcLocal));
          emit(OP.i32_load8_u, 0, ...uleb(off));
          emit(OP.i32_store8, 0, ...uleb(off));
          off += 1;
        }
      }
    };

    const emitExpr = (expr) => {
      if (!expr) { emit(OP.i32_const, 0); return VT_I32; }

      switch (expr.kind) {
        case 'Literal': {
          if (expr.litType === 'string') {
            const strVal = expr.value !== undefined ? expr.value : unescapeCString(expr.raw);
            emit(OP.i32_const, ...sleb(this._internString(strVal)));
            return VT_I32;
          }
          if (expr.litType === 'float') {
            if (expr.isFloat32) {
              emit(OP.f32_const, ...f32Bytes(Number(expr.value)));
              return VT_F32;
            }
            emit(OP.f64_const, ...f64Bytes(Number(expr.value)));
            return VT_F64;
          }
          emit(OP.i32_const, ...sleb(Math.trunc(Number(expr.value) || 0)));
          return VT_I32;
        }

        case 'Identifier': {
          if (expr.name === 'NULL' || expr.name === 'nullptr') {
            emit(OP.i32_const, 0);
            return VT_I32;
          }
          if (this.enums.has(expr.name)) {
            emit(OP.i32_const, ...sleb(this.enums.get(expr.name)));
            return VT_I32;
          }
          if (this.userFuncMap.has(expr.name)) {
            const slot = this._registerTableFunc(this.userFuncMap.get(expr.name).funcIdx);
            emit(OP.i32_const, ...sleb(slot + 1)); // 0はNULL予約
            return VT_I32;
          }
          const slot = varEnv.get(expr.name) || this.globals.get(expr.name);
          if (!slot) {
            this._err(`未定義の識別子 '${expr.name}' です。`, expr);
            emit(OP.i32_const, 0);
            return VT_I32;
          }
          if (slot.typeSpec.isArray || this._isAggregate(slot.typeSpec)) {
            // 配列・構造体は先頭アドレスを返す
            emitLValueAddr(expr);
            return VT_I32;
          }
          emitLValueAddr(expr);
          const wt = this._wasmValType(slot.typeSpec);
          emitLoad(wt, this._sizeof(slot.typeSpec), this._isUnsignedType(slot.typeSpec));
          return wt;
        }

        case 'SizeofExpr': {
          const sz = expr.typeSpec ? this._sizeof(expr.typeSpec) : this._sizeof(inferType(expr.expr));
          emit(OP.i32_const, ...sleb(sz));
          return VT_I32;
        }

        case 'AlignofExpr': {
          emit(OP.i32_const, ...sleb(this._alignof(expr.typeSpec)));
          return VT_I32;
        }

        case 'CastExpr': {
          const fromWt = emitExpr(expr.expr);
          const fromTs = inferType(expr.expr);
          const toWt = this._wasmValType(expr.typeSpec);
          if (toWt === VT_VOID) { emit(OP.drop); return VT_VOID; }
          coerceType(fromWt, toWt, this._isUnsignedType(fromTs));
          return toWt;
        }

        case 'UnaryExpr': {
          if (expr.op === '&') {
            emitLValueAddr(expr.operand);
            return VT_I32;
          }
          if (expr.op === '*') {
            const innerTs = this._resolveType(inferType(expr.operand));
            const targetTs = { ...innerTs, pointerDepth: Math.max(0, (innerTs.pointerDepth || 1) - 1) };
            emitExpr(expr.operand);
            emitNullGuardCheck();
            if (this._isAggregate(targetTs)) return VT_I32;
            const wt = this._wasmValType(targetTs);
            emitLoad(wt, this._sizeof(targetTs), this._isUnsignedType(targetTs));
            return wt;
          }
          if (expr.op === '++' || expr.op === '--') {
            const targetTs = emitLValueAddr(expr.operand);
            emit(OP.local_tee, ...uleb(incAddrLocal));
            const wt = this._wasmValType(targetTs);
            const sz = this._sizeof(targetTs);
            const step = targetTs.pointerDepth > 0
              ? this._sizeof({ ...targetTs, pointerDepth: targetTs.pointerDepth - 1 })
              : 1;
            emitLoad(wt, sz, this._isUnsignedType(targetTs));
            if (expr.postfix) {
              emit(OP.local_set, ...uleb(incValLocal));
              emit(OP.local_get, ...uleb(incAddrLocal));
              emit(OP.local_get, ...uleb(incValLocal));
              emit(OP.i32_const, ...sleb(step));
              emit(expr.op === '++' ? OP.i32_add : OP.i32_sub);
              emitStore(wt, sz);
              emit(OP.local_get, ...uleb(incValLocal));
            } else {
              emit(OP.i32_const, ...sleb(step));
              emit(expr.op === '++' ? OP.i32_add : OP.i32_sub);
              emit(OP.local_set, ...uleb(incValLocal));
              emit(OP.local_get, ...uleb(incAddrLocal));
              emit(OP.local_get, ...uleb(incValLocal));
              emitStore(wt, sz);
              emit(OP.local_get, ...uleb(incValLocal));
            }
            return VT_I32;
          }
          if (expr.op === '-') {
            const wt = emitExpr(expr.operand);
            if (wt === VT_F64) emit(OP.f64_neg);
            else if (wt === VT_F32) emit(OP.f32_neg);
            else {
              emit(OP.local_set, ...uleb(scratchI32));
              emit(OP.i32_const, 0);
              emit(OP.local_get, ...uleb(scratchI32));
              emit(OP.i32_sub);
            }
            return wt;
          }
          if (expr.op === '+') return emitExpr(expr.operand);
          if (expr.op === '!') {
            const wt = emitExpr(expr.operand);
            if (wt === VT_F64) { emit(OP.f64_const, ...f64Bytes(0)); emit(OP.f64_eq); }
            else { coerceType(wt, VT_I32); emit(OP.i32_eqz); }
            return VT_I32;
          }
          if (expr.op === '~') {
            emitExpr(expr.operand);
            emit(OP.i32_const, ...sleb(-1));
            emit(OP.i32_xor);
            return VT_I32;
          }
          return VT_I32;
        }

        case 'IndexExpr': {
          const elemTs = emitLValueAddr(expr);
          if (this._isAggregate(elemTs)) return VT_I32;
          const wt = this._wasmValType(elemTs);
          emitLoad(wt, this._sizeof(elemTs), this._isUnsignedType(elemTs));
          return wt;
        }

        case 'MemberExpr': {
          const fTs = emitLValueAddr(expr);
          if (this._isAggregate(fTs)) return VT_I32;
          const wt = this._wasmValType(fTs);
          emitLoad(wt, this._sizeof(fTs), this._isUnsignedType(fTs));
          return wt;
        }

        case 'AssignExpr': {
          const targetTs = emitLValueAddr(expr.target);
          emit(OP.local_set, ...uleb(assignAddrLocal));
          const wt = this._wasmValType(targetTs);
          const sz = this._sizeof(targetTs);

          // 構造体まるごと代入
          if (this._isAggregate(targetTs) && expr.op === '=') {
            const srcWt = emitExpr(expr.value);
            void srcWt;
            emit(OP.local_set, ...uleb(scratchI32B));
            emitCopyBytes(assignAddrLocal, scratchI32B, sz);
            emit(OP.local_get, ...uleb(assignAddrLocal));
            return VT_I32;
          }

          if (expr.op === '=') {
            const valWt = emitExpr(expr.value);
            coerceType(valWt, wt, this._isUnsignedType(inferType(expr.value)));
          } else {
            // 複合代入 (+= -= *= /= ...)
            emit(OP.local_get, ...uleb(assignAddrLocal));
            emitLoad(wt, sz, this._isUnsignedType(targetTs));
            const rWt = emitExpr(expr.value);
            if (targetTs.pointerDepth > 0 && (expr.op === '+=' || expr.op === '-=')) {
              coerceType(rWt, VT_I32);
              const step = this._sizeof({ ...targetTs, pointerDepth: targetTs.pointerDepth - 1 });
              if (step !== 1) { emit(OP.i32_const, ...sleb(step)); emit(OP.i32_mul); }
              emit(expr.op === '+=' ? OP.i32_add : OP.i32_sub);
            } else {
              coerceType(rWt, wt);
              const baseOp = expr.op.slice(0, -1);
              emitBinOp(baseOp, wt, this._isUnsignedType(targetTs));
            }
          }

          if (wt === VT_F64) {
            emit(OP.local_set, ...uleb(scratchF64));
            emit(OP.local_get, ...uleb(assignAddrLocal));
            emit(OP.local_get, ...uleb(scratchF64));
            emitStore(wt, sz);
            emit(OP.local_get, ...uleb(scratchF64));
          } else if (wt === VT_I64) {
            emit(OP.local_set, ...uleb(scratchI64));
            emit(OP.local_get, ...uleb(assignAddrLocal));
            emit(OP.local_get, ...uleb(scratchI64));
            emitStore(wt, sz);
            emit(OP.local_get, ...uleb(scratchI64));
          } else if (wt === VT_F32) {
            emit(OP.f64_promote_f32);
            emit(OP.local_set, ...uleb(scratchF64));
            emit(OP.local_get, ...uleb(assignAddrLocal));
            emit(OP.local_get, ...uleb(scratchF64));
            emit(OP.f32_demote_f64);
            emitStore(wt, sz);
            emit(OP.local_get, ...uleb(scratchF64));
            emit(OP.f32_demote_f64);
          } else {
            emit(OP.local_set, ...uleb(scratchI32B));
            emit(OP.local_get, ...uleb(assignAddrLocal));
            emit(OP.local_get, ...uleb(scratchI32B));
            emitStore(wt, sz);
            emit(OP.local_get, ...uleb(scratchI32B));
          }
          return wt;
        }

        case 'BinaryExpr': {
          if (expr.op === ',') {
            const lw = emitExpr(expr.left);
            if (lw !== VT_VOID) emit(OP.drop);
            return emitExpr(expr.right);
          }
          if (expr.op === '&&') {
            const lw = emitExpr(expr.left);
            coerceType(lw, VT_I32);
            emit(OP.if, VT_I32);
            const rw = emitExpr(expr.right);
            coerceType(rw, VT_I32);
            emit(OP.i32_const, 0);
            emit(OP.i32_ne);
            emit(OP.else);
            emit(OP.i32_const, 0);
            emit(OP.end);
            return VT_I32;
          }
          if (expr.op === '||') {
            const lw = emitExpr(expr.left);
            coerceType(lw, VT_I32);
            emit(OP.if, VT_I32);
            emit(OP.i32_const, 1);
            emit(OP.else);
            const rw = emitExpr(expr.right);
            coerceType(rw, VT_I32);
            emit(OP.i32_const, 0);
            emit(OP.i32_ne);
            emit(OP.end);
            return VT_I32;
          }

          const lt = this._resolveType(inferType(expr.left));
          const rt = this._resolveType(inferType(expr.right));
          const lPtr = (lt.pointerDepth || 0) > 0 || Boolean(lt.isArray);
          const rPtr = (rt.pointerDepth || 0) > 0 || Boolean(rt.isArray);

          if ((lPtr || rPtr) && (expr.op === '+' || expr.op === '-')) {
            if (lPtr && rPtr && expr.op === '-') {
              emitExpr(expr.left);
              emitExpr(expr.right);
              emit(OP.i32_sub);
              const elemSz = this._sizeof({ ...lt, pointerDepth: Math.max(0, (lt.pointerDepth || 1) - 1), isArray: false });
              if (elemSz > 1) { emit(OP.i32_const, ...sleb(elemSz)); emit(OP.i32_div_s); }
              return VT_I32;
            }
            const elemSz = this._sizeof({ ...(lPtr ? lt : rt), pointerDepth: Math.max(0, ((lPtr ? lt : rt).pointerDepth || 1) - 1), isArray: false });
            const lw = emitExpr(expr.left); coerceType(lw, VT_I32);
            if (!lPtr && elemSz > 1) { emit(OP.i32_const, ...sleb(elemSz)); emit(OP.i32_mul); }
            const rw = emitExpr(expr.right); coerceType(rw, VT_I32);
            if (!rPtr && elemSz > 1) { emit(OP.i32_const, ...sleb(elemSz)); emit(OP.i32_mul); }
            emit(expr.op === '+' ? OP.i32_add : OP.i32_sub);
            return VT_I32;
          }

          const common = this._isFloatType(lt) || this._isFloatType(rt)
            ? VT_F64
            : (lt.lengthMod === 'long long' || rt.lengthMod === 'long long')
              ? VT_I64
              : VT_I32;
          const unsigned = this._isUnsignedType(lt) && this._isUnsignedType(rt);

          const lw = emitExpr(expr.left); coerceType(lw, common, this._isUnsignedType(lt));
          const rw = emitExpr(expr.right); coerceType(rw, common, this._isUnsignedType(rt));
          const isCmp = ['==', '!=', '<', '<=', '>', '>='].includes(expr.op);
          emitBinOp(expr.op, common, unsigned);
          return isCmp ? VT_I32 : common;
        }

        case 'TernaryExpr': {
          const tw = emitExpr(expr.test);
          coerceType(tw, VT_I32);
          const ct = inferType(expr.consequent);
          const resWt = this._wasmValType(ct) === VT_VOID ? VT_I32 : this._wasmValType(ct);
          emit(OP.if, resWt);
          const cw = emitExpr(expr.consequent);
          coerceType(cw, resWt);
          emit(OP.else);
          const aw = emitExpr(expr.alternate);
          coerceType(aw, resWt);
          emit(OP.end);
          return resWt;
        }

        case 'CallExpr': {
          const calleeName = expr.callee?.kind === 'Identifier' ? expr.callee.name : null;

          // 可変長 printf / snprintf の特別低下
          if (calleeName === 'printf' || calleeName === 'snprintf') {
            const args = expr.args || [];
            const isSn = calleeName === 'snprintf';
            const fmtArgIdx = isSn ? 2 : 0;
            const fixedCount = isSn ? 3 : 1;
            const vargs = args.slice(fixedCount);

            // 可変長引数をフレームの varargsOffset に 8バイト整列で書き込む
            let vaOff = varargsOffset;
            for (const va of vargs) {
              const vt = inferType(va);
              const isFl = this._isFloatType(vt);
              emit(OP.local_get, ...uleb(frameBaseLocal));
              emit(OP.i32_const, ...sleb(vaOff));
              emit(OP.i32_add);
              const aw = emitExpr(va);
              if (isFl) {
                coerceType(aw, VT_F64);
                emit(OP.f64_store, 3, 0);
              } else {
                coerceType(aw, VT_I32);
                emit(OP.i32_store, 2, 0);
              }
              vaOff += 8;
            }

            if (isSn) {
              emitExpr(args[0]);
              emitExpr(args[1]);
              emitExpr(args[fmtArgIdx]);
              emit(OP.local_get, ...uleb(frameBaseLocal));
              emit(OP.i32_const, ...sleb(varargsOffset));
              emit(OP.i32_add);
              emit(OP.call, ...uleb(this.importFuncs.get('__cblocks_vsnprintf').funcIdx));
            } else {
              emitExpr(args[fmtArgIdx]);
              emit(OP.local_get, ...uleb(frameBaseLocal));
              emit(OP.i32_const, ...sleb(varargsOffset));
              emit(OP.i32_add);
              emit(OP.call, ...uleb(this.importFuncs.get('__cblocks_vprintf').funcIdx));
            }
            return VT_I32;
          }

          // 直接呼び出し (ユーザー関数 / ホストインポート)
          if (calleeName && (this.userFuncMap.has(calleeName) || this.importFuncs.has(calleeName))) {
            const target = this.userFuncMap.get(calleeName) || this.importFuncs.get(calleeName);
            const paramWts = target.paramWasmTypes || target.params;
            const args = expr.args || [];
            for (let ai = 0; ai < paramWts.length; ai++) {
              if (ai < args.length) {
                const aw = emitExpr(args[ai]);
                coerceType(aw, paramWts[ai], this._isUnsignedType(inferType(args[ai])));
              } else {
                emit(paramWts[ai] === VT_F64 ? OP.f64_const : OP.i32_const, ...(paramWts[ai] === VT_F64 ? f64Bytes(0) : [0]));
              }
            }
            emit(OP.call, ...uleb(target.funcIdx));
            return target.results.length ? target.results[0] : VT_VOID;
          }

          // 関数ポインタ間接呼び出し (call_indirect)
          const calleeTs = inferType(expr.callee);
          const args = expr.args || [];
          const argWts = [];
          for (const a of args) {
            const aw = emitExpr(a);
            argWts.push(aw);
          }
          emitExpr(expr.callee);
          emit(OP.i32_const, 1);
          emit(OP.i32_sub); // table slot + 1 を戻す
          const resWt = this._wasmValType(calleeTs.returnType || { base: 'int' });
          const results = resWt === VT_VOID ? [] : [resWt];
          const tIdx = this._internType(argWts, results);
          emit(OP.call_indirect, ...uleb(tIdx), 0x00);
          return resWt;
        }

        default:
          emit(OP.i32_const, 0);
          return VT_I32;
      }
    };

    const emitBinOp = (op, wt, unsigned) => {
      if (wt === VT_F64) {
        const m = {
          '+': OP.f64_add, '-': OP.f64_sub, '*': OP.f64_mul, '/': OP.f64_div,
          '==': OP.f64_eq, '!=': OP.f64_ne, '<': OP.f64_lt, '<=': OP.f64_le, '>': OP.f64_gt, '>=': OP.f64_ge,
        };
        if (m[op]) emit(m[op]);
        return;
      }
      if (wt === VT_I64) {
        const m = {
          '+': OP.i64_add, '-': OP.i64_sub, '*': OP.i64_mul,
          '/': unsigned ? OP.i64_div_u : OP.i64_div_s, '%': unsigned ? OP.i64_rem_u : OP.i64_rem_s,
          '&': OP.i64_and, '|': OP.i64_or, '^': OP.i64_xor, '<<': OP.i64_shl,
          '>>': unsigned ? OP.i64_shr_u : OP.i64_shr_s,
          '==': OP.i64_eq, '!=': OP.i64_ne,
          '<': unsigned ? OP.i64_lt_u : OP.i64_lt_s, '<=': unsigned ? OP.i64_le_u : OP.i64_le_s,
          '>': unsigned ? OP.i64_gt_u : OP.i64_gt_s, '>=': unsigned ? OP.i64_ge_u : OP.i64_ge_s,
        };
        if (m[op]) emit(m[op]);
        return;
      }
      const m = {
        '+': OP.i32_add, '-': OP.i32_sub, '*': OP.i32_mul,
        '/': unsigned ? OP.i32_div_u : OP.i32_div_s, '%': unsigned ? OP.i32_rem_u : OP.i32_rem_s,
        '&': OP.i32_and, '|': OP.i32_or, '^': OP.i32_xor, '<<': OP.i32_shl,
        '>>': unsigned ? OP.i32_shr_u : OP.i32_shr_s,
        '==': OP.i32_eq, '!=': OP.i32_ne,
        '<': unsigned ? OP.i32_lt_u : OP.i32_lt_s, '<=': unsigned ? OP.i32_le_u : OP.i32_le_s,
        '>': unsigned ? OP.i32_gt_u : OP.i32_gt_s, '>=': unsigned ? OP.i32_ge_u : OP.i32_ge_s,
      };
      if (m[op]) emit(m[op]);
    };

    // ===== 制御フロー (break / continue スタック) =====
    const controlStack = []; // [{ breakDepth, continueDepth }] (絶対ネスト深さ)
    let nestDepth = 0;

    const emitStmt = (st) => {
      if (!st) return;

      if (st.kind === 'Comment' || st.kind === 'EmptyStmt') return;

      if (st.kind === 'RawStmt' && st.isInlineAsm && this.opts.target === 'wasm') {
        this._err('Browser C / WASM ターゲットでは inline asm をコンパイルできません。', st);
        return;
      }

      if (st.kind === 'BlockStmt') {
        for (const s of st.statements || []) emitStmt(s);
        return;
      }

      if (st.kind === 'VarDecl') {
        const slot = varEnv.get(st.name);
        if (!slot) return;
        if (!st.init) return;
        if (st.init.kind === 'InitList' && slot.typeSpec.isArray) {
          const elemTs = { ...slot.typeSpec, isArray: false, arraySize: null };
          const elemSz = this._sizeof(elemTs);
          const elemWt = this._wasmValType(elemTs);
          (st.init.elements || []).forEach((el, idx) => {
            const target = el?.value || el;
            emit(OP.local_get, ...uleb(frameBaseLocal));
            emit(OP.i32_const, ...sleb(slot.offset + idx * elemSz));
            emit(OP.i32_add);
            const vw = emitExpr(target);
            coerceType(vw, elemWt);
            emitStore(elemWt, elemSz);
          });
          return;
        }
        if (st.init.kind === 'InitList' && this._isAggregate(slot.typeSpec)) {
          const sdef = this._getStructDef(slot.typeSpec);
          if (sdef) {
            const fieldEntries = [...sdef.fields.values()];
            (st.init.elements || []).forEach((el, idx) => {
              const field = fieldEntries[idx];
              if (!field) return;
              const target = el?.value || el;
              emit(OP.local_get, ...uleb(frameBaseLocal));
              emit(OP.i32_const, ...sleb(slot.offset + field.offset));
              emit(OP.i32_add);
              const fw = this._wasmValType(field.typeSpec);
              const vw = emitExpr(target);
              coerceType(vw, fw);
              emitStore(fw, field.size);
            });
          }
          return;
        }
        emit(OP.local_get, ...uleb(frameBaseLocal));
        emit(OP.i32_const, ...sleb(slot.offset));
        emit(OP.i32_add);
        const targetWt = this._wasmValType(slot.typeSpec);
        const valWt = emitExpr(st.init);
        coerceType(valWt, targetWt, this._isUnsignedType(inferType(st.init)));
        emitStore(targetWt, this._sizeof(slot.typeSpec));
        return;
      }

      if (st.kind === 'ExprStmt') {
        const wt = emitExpr(st.expr);
        if (wt !== VT_VOID) emit(OP.drop);
        return;
      }

      if (st.kind === 'FreeStmt') {
        const targetExpr = typeof st.target === 'string'
          ? { kind: 'Identifier', name: st.target }
          : st.target;
        emitExpr(targetExpr);
        emit(OP.call, ...uleb(this.importFuncs.get('free').funcIdx));
        if (st.setNullAfter && typeof st.target === 'string' && varEnv.has(st.target)) {
          const slot = varEnv.get(st.target);
          emit(OP.local_get, ...uleb(frameBaseLocal));
          emit(OP.i32_const, ...sleb(slot.offset));
          emit(OP.i32_add);
          emit(OP.i32_const, 0);
          emit(OP.i32_store, 2, 0);
        }
        return;
      }

      if (st.kind === 'ReallocStmt') {
        emitExpr({ kind: 'Identifier', name: st.varName });
        const sw = emitExpr(st.sizeExpr);
        coerceType(sw, VT_I32);
        emit(OP.call, ...uleb(this.importFuncs.get('realloc').funcIdx));
        emit(OP.local_tee, ...uleb(scratchI32));
        emit(OP.i32_eqz);
        emit(OP.i32_eqz); // != 0
        emit(OP.if, VT_VOID);
        emitLValueAddr({ kind: 'Identifier', name: st.varName });
        emit(OP.local_get, ...uleb(scratchI32));
        emit(OP.i32_store, 2, 0);
        emit(OP.end);
        return;
      }

      if (st.kind === 'ReturnStmt') {
        if (fn.retWasm !== VT_VOID) {
          const vw = st.value ? emitExpr(st.value) : (emit(OP.i32_const, 0), VT_I32);
          coerceType(vw, fn.retWasm);
        }
        emitEpilogue();
        emit(OP.return);
        return;
      }

      if (st.kind === 'IfStmt') {
        const tw = emitExpr(st.test);
        coerceType(tw, VT_I32);
        emit(OP.if, VT_VOID);
        nestDepth++;
        emitStmt(st.consequent);
        if (st.alternate) {
          emit(OP.else);
          emitStmt(st.alternate);
        }
        nestDepth--;
        emit(OP.end);
        return;
      }

      if (st.kind === 'WhileStmt') {
        const breakLevel = nestDepth + 1;
        const contLevel = nestDepth + 2;
        emit(OP.block, VT_VOID);
        emit(OP.loop, VT_VOID);
        nestDepth += 2;
        controlStack.push({ breakLevel, continueLevel: contLevel });
        const tw = emitExpr(st.test);
        coerceType(tw, VT_I32);
        emit(OP.i32_eqz);
        emit(OP.br_if, ...uleb(1));
        emitStmt(st.body);
        emit(OP.br, ...uleb(0));
        controlStack.pop();
        nestDepth -= 2;
        emit(OP.end);
        emit(OP.end);
        return;
      }

      if (st.kind === 'DoWhileStmt') {
        const breakLevel = nestDepth + 1;
        const contLevel = nestDepth + 2;
        emit(OP.block, VT_VOID);
        emit(OP.loop, VT_VOID);
        nestDepth += 2;
        controlStack.push({ breakLevel, continueLevel: contLevel });
        emitStmt(st.body);
        const tw = emitExpr(st.test);
        coerceType(tw, VT_I32);
        emit(OP.br_if, ...uleb(0));
        controlStack.pop();
        nestDepth -= 2;
        emit(OP.end);
        emit(OP.end);
        return;
      }

      if (st.kind === 'ForStmt') {
        if (st.init) {
          if (st.init.kind === 'VarDecl') emitStmt(st.init);
          else { const iw = emitExpr(st.init); if (iw !== VT_VOID) emit(OP.drop); }
        }
        const breakLevel = nestDepth + 1;
        const contLevel = nestDepth + 3;
        emit(OP.block, VT_VOID); // break
        emit(OP.loop, VT_VOID);  // loop head
        nestDepth += 2;
        if (st.test) {
          const tw = emitExpr(st.test);
          coerceType(tw, VT_I32);
          emit(OP.i32_eqz);
          emit(OP.br_if, ...uleb(1));
        }
        emit(OP.block, VT_VOID); // continue
        nestDepth += 1;
        controlStack.push({ breakLevel, continueLevel: contLevel });
        emitStmt(st.body);
        controlStack.pop();
        nestDepth -= 1;
        emit(OP.end);
        if (st.update) {
          const uw = emitExpr(st.update);
          if (uw !== VT_VOID) emit(OP.drop);
        }
        emit(OP.br, ...uleb(0));
        nestDepth -= 2;
        emit(OP.end);
        emit(OP.end);
        return;
      }

      if (st.kind === 'SwitchStmt') {
        const dw = emitExpr(st.discriminant);
        coerceType(dw, VT_I32);
        emit(OP.local_set, ...uleb(dispatchLocal));
        const matchedLocal = addTempLocal(VT_I32);
        emit(OP.i32_const, 0);
        emit(OP.local_set, ...uleb(matchedLocal));

        const breakLevel = nestDepth + 1;
        emit(OP.block, VT_VOID);
        nestDepth += 1;
        controlStack.push({ breakLevel, continueLevel: -1 });

        const cases = st.cases || [];
        const hasDefault = cases.some((c) => c.isDefault);
        const nonDefault = cases.filter((c) => !c.isDefault);

        // defaultは非defaultが全て不一致だった場合のみ後段で実行（直前からのfallthrough時のみここで実行）
        for (const c of cases) {
          if (c.isDefault) {
            if (!nonDefault.length) {
              for (const inner of c.statements || []) emitStmt(inner);
            } else {
              emit(OP.local_get, ...uleb(matchedLocal));
              emit(OP.if, VT_VOID);
              nestDepth++;
              for (const inner of c.statements || []) emitStmt(inner);
              nestDepth--;
              emit(OP.end);
            }
          } else {
            emit(OP.local_get, ...uleb(matchedLocal));
            emit(OP.local_get, ...uleb(dispatchLocal));
            const cv = emitExpr(c.test);
            coerceType(cv, VT_I32);
            emit(OP.i32_eq);
            emit(OP.i32_or);
            emit(OP.if, VT_VOID);
            nestDepth++;
            emit(OP.i32_const, 1);
            emit(OP.local_set, ...uleb(matchedLocal));
            for (const inner of c.statements || []) emitStmt(inner);
            nestDepth--;
            emit(OP.end);
          }
        }
        // default が未マッチだった場合の実行
        if (hasDefault && nonDefault.length > 0) {
          const defCase = cases.find((c) => c.isDefault);
          emit(OP.local_get, ...uleb(matchedLocal));
          emit(OP.i32_eqz);
          emit(OP.if, VT_VOID);
          nestDepth++;
          for (const inner of defCase.statements || []) emitStmt(inner);
          nestDepth--;
          emit(OP.end);
        }

        controlStack.pop();
        nestDepth -= 1;
        emit(OP.end);
        return;
      }

      if (st.kind === 'BreakStmt') {
        const top = controlStack[controlStack.length - 1];
        if (top) emit(OP.br, ...uleb(nestDepth - top.breakLevel));
        return;
      }

      if (st.kind === 'ContinueStmt') {
        for (let ci = controlStack.length - 1; ci >= 0; ci--) {
          if (controlStack[ci].continueLevel !== -1) {
            emit(OP.br, ...uleb(nestDepth - controlStack[ci].continueLevel));
            return;
          }
        }
      }
    };

    // goto/label を含む関数はフラットディスパッチャ方式で低下
    const containsGoto = (stmts) => {
      for (const s of stmts || []) {
        if (s.kind === 'GotoStmt' || s.kind === 'LabelStmt') return true;
        if (s.body?.statements && containsGoto(s.body.statements)) return true;
        if (s.consequent?.statements && containsGoto(s.consequent.statements)) return true;
        if (s.alternate?.statements && containsGoto(s.alternate.statements)) return true;
      }
      return false;
    };

    const topStmts = fn.node.body?.statements || [];
    if (containsGoto(topStmts)) {
      // ラベルIDマップ作成 & フラットステートマシン
      const labelPc = new Map();
      const flat = [];
      const flatten = (list) => {
        for (const s of list || []) {
          if (s.kind === 'LabelStmt') {
            labelPc.set(s.label, flat.length);
            continue;
          }
          flat.push(s);
        }
      };
      flatten(topStmts);

      emit(OP.i32_const, 0);
      emit(OP.local_set, ...uleb(dispatchLocal));
      emit(OP.block, VT_VOID);
      emit(OP.loop, VT_VOID);
      nestDepth += 2;
      flat.forEach((st, pc) => {
        emit(OP.local_get, ...uleb(dispatchLocal));
        emit(OP.i32_const, ...sleb(pc));
        emit(OP.i32_eq);
        emit(OP.if, VT_VOID);
        nestDepth++;
        if (st.kind === 'GotoStmt') {
          const targetPc = labelPc.get(st.label) ?? flat.length;
          emit(OP.i32_const, ...sleb(targetPc));
          emit(OP.local_set, ...uleb(dispatchLocal));
          emit(OP.br, ...uleb(1));
        } else {
          emitStmt(st);
          emit(OP.i32_const, ...sleb(pc + 1));
          emit(OP.local_set, ...uleb(dispatchLocal));
          emit(OP.br, ...uleb(1));
        }
        nestDepth--;
        emit(OP.end);
      });
      emit(OP.br, ...uleb(1));
      nestDepth -= 2;
      emit(OP.end);
      emit(OP.end);
    } else {
      for (const s of topStmts) emitStmt(s);
    }

    // 暗黙リターン
    if (fn.retWasm !== VT_VOID) {
      emit(fn.retWasm === VT_F64 ? OP.f64_const : fn.retWasm === VT_F32 ? OP.f32_const : fn.retWasm === VT_I64 ? OP.i64_const : OP.i32_const,
        ...(fn.retWasm === VT_F64 ? f64Bytes(0) : fn.retWasm === VT_F32 ? f32Bytes(0) : [0]));
    }
    emitEpilogue();
    emit(OP.end);

    // local 宣言をランレングス圧縮
    const localDecls = [];
    for (const vt of locals) {
      if (localDecls.length && localDecls[localDecls.length - 1].vt === vt) {
        localDecls[localDecls.length - 1].count++;
      } else {
        localDecls.push({ count: 1, vt });
      }
    }

    return [
      ...uleb(localDecls.length),
      ...localDecls.flatMap((d) => [...uleb(d.count), d.vt]),
      ...code,
    ];
  }
}
