/**
 * CBlocks 拡張機能レジストリ
 * C言語の基本構文とライブラリ機能を分離し、拡張機能ごとの
 * ヘッダー・ライブラリ・コンパイル設定・権限・対応ターゲットを一元管理します。
 */

export const BUILTIN_EXTENSIONS = [
  {
    id: 'ext.stdio',
    name: '標準入出力 (stdio)',
    version: '1.0.0',
    description: 'printf / puts / putchar / snprintf などコンソール入出力ブロックを提供します。',
    dependencies: [],
    targets: ['wasm', 'native'],
    headers: ['stdio.h'],
    libraries: [],
    compilerFlags: [],
    permissions: ['console:write'],
    builtin: true,
    category: 'stdio',
  },
  {
    id: 'ext.stdlib_math',
    name: '標準ライブラリ・数学 (stdlib / math / string)',
    version: '1.0.0',
    description: 'malloc / free / 文字列操作 / sin, cos, sqrt などの数学関数を提供します。',
    dependencies: [],
    targets: ['wasm', 'native'],
    headers: ['stdlib.h', 'string.h', 'math.h'],
    libraries: ['m'],
    compilerFlags: [],
    permissions: ['memory:heap'],
    builtin: true,
    category: 'memory',
  },
  {
    id: 'ext.graphics',
    name: '画面描画・画像スタンプ (CBlocks GFX)',
    version: '1.0.0',
    description: 'ウィンドウ、図形、色塗りつぶし、カスタムフォント文字、画像スタンプ描画ブロックを追加します。',
    dependencies: ['ext.stdio'],
    targets: ['wasm', 'native'],
    headers: ['cblocks_gfx.h'],
    libraries: ['cblocks_gfx'],
    compilerFlags: ['-DCBLOCKS_ENABLE_GFX'],
    permissions: ['canvas:render', 'assets:read'],
    builtin: true,
    category: 'graphics',
  },
  {
    id: 'ext.input',
    name: 'マウス・キーボード入力 (CBlocks Input)',
    version: '1.0.0',
    description: 'マウス移動/クリック、キー押下/解放イベントおよび入力状態取得ブロックを追加します。',
    dependencies: ['ext.graphics'],
    targets: ['wasm', 'native'],
    headers: ['cblocks_input.h'],
    libraries: ['cblocks_input'],
    compilerFlags: ['-DCBLOCKS_ENABLE_INPUT'],
    permissions: ['input:canvas_focus'],
    builtin: true,
    category: 'input',
  },
  {
    id: 'ext.audio',
    name: '音声再生 (CBlocks Audio)',
    version: '1.0.0',
    description: 'Assetsに追加した音声ファイルや内蔵ビープ音を再生するブロックを追加します。',
    dependencies: [],
    targets: ['wasm', 'native'],
    headers: ['cblocks_audio.h'],
    libraries: ['cblocks_audio'],
    compilerFlags: ['-DCBLOCKS_ENABLE_AUDIO'],
    permissions: ['audio:play', 'assets:read'],
    builtin: true,
    category: 'audio',
  },
];

/**
 * 仮想標準ヘッダー & 拡張機能ヘッダー定義
 * (プリプロセッサやNative出力時の同梱ヘッダーとして利用)
 */
export const VIRTUAL_HEADERS = {
  'stdio.h': `
#ifndef _CBLOCKS_STDIO_H
#define _CBLOCKS_STDIO_H
#ifndef NULL
#define NULL ((void *)0)
#endif
#define EOF (-1)
int printf(const char *fmt, ...);
int puts(const char *s);
int putchar(int c);
int snprintf(char *buf, unsigned int n, const char *fmt, ...);
#endif
`,
  'stdlib.h': `
#ifndef _CBLOCKS_STDLIB_H
#define _CBLOCKS_STDLIB_H
#ifndef NULL
#define NULL ((void *)0)
#endif
typedef unsigned int size_t;
void *malloc(size_t size);
void *calloc(size_t nmemb, size_t size);
void *realloc(void *ptr, size_t size);
void free(void *ptr);
int abs(int x);
int rand(void);
void srand(unsigned int seed);
void exit(int code);
#endif
`,
  'stdint.h': `
#ifndef _CBLOCKS_STDINT_H
#define _CBLOCKS_STDINT_H
typedef signed char int8_t;
typedef short int16_t;
typedef int int32_t;
typedef long long int64_t;
typedef unsigned char uint8_t;
typedef unsigned short uint16_t;
typedef unsigned int uint32_t;
typedef unsigned long long uint64_t;
typedef int intptr_t;
typedef unsigned int uintptr_t;
#endif
`,
  'stddef.h': `
#ifndef _CBLOCKS_STDDEF_H
#define _CBLOCKS_STDDEF_H
#ifndef NULL
#define NULL ((void *)0)
#endif
typedef unsigned int size_t;
typedef int ptrdiff_t;
#endif
`,
  'stdbool.h': `
#ifndef _CBLOCKS_STDBOOL_H
#define _CBLOCKS_STDBOOL_H
#define bool _Bool
#define true 1
#define false 0
#endif
`,
  'string.h': `
#ifndef _CBLOCKS_STRING_H
#define _CBLOCKS_STRING_H
typedef unsigned int size_t;
size_t strlen(const char *s);
int strcmp(const char *a, const char *b);
int strncmp(const char *a, const char *b, size_t n);
char *strcpy(char *dst, const char *src);
char *strncpy(char *dst, const char *src, size_t n);
void *memcpy(void *dst, const void *src, size_t n);
void *memset(void *dst, int c, size_t n);
#endif
`,
  'math.h': `
#ifndef _CBLOCKS_MATH_H
#define _CBLOCKS_MATH_H
#define M_PI 3.14159265358979323846
double sin(double x);
double cos(double x);
double tan(double x);
double sqrt(double x);
double pow(double x, double y);
double fabs(double x);
double floor(double x);
double ceil(double x);
double atan2(double y, double x);
#endif
`,
  'ctype.h': `
#ifndef _CBLOCKS_CTYPE_H
#define _CBLOCKS_CTYPE_H
int isdigit(int c);
int isalpha(int c);
int isspace(int c);
int toupper(int c);
int tolower(int c);
#endif
`,
  'stdarg.h': `
#ifndef _CBLOCKS_STDARG_H
#define _CBLOCKS_STDARG_H
typedef void *va_list;
#endif
`,
  'cblocks_gfx.h': `
#ifndef _CBLOCKS_GFX_H
#define _CBLOCKS_GFX_H
void cblocks_window_open(int width, int height, const char *title);
void cblocks_window_close(void);
int cblocks_next_frame(void);
void cblocks_clear_rgba(int r, int g, int b, int a);
void cblocks_draw_rect(int x, int y, int w, int h, int r, int g, int b, int a);
void cblocks_draw_rect_outline(int x, int y, int w, int h, int r, int g, int b, int a, int line_w);
void cblocks_draw_circle(int cx, int cy, int radius, int r, int g, int b, int a);
void cblocks_draw_line(int x1, int y1, int x2, int y2, int r, int g, int b, int a, int line_w);
void cblocks_draw_text_ex(const char *text, const char *font_id, int size, int bold, int italic, int r, int g, int b, int a, int x, int y);
void cblocks_draw_image_stamp(const char *asset_id, int x, int y, int w, int h, int rotation_deg, int opacity_pct);
void cblocks_present(void);
#endif
`,
  'cblocks_input.h': `
#ifndef _CBLOCKS_INPUT_H
#define _CBLOCKS_INPUT_H
#define KEY_SPACE 32
#define KEY_ENTER 13
#define KEY_ESC   27
#define KEY_LEFT  37
#define KEY_UP    38
#define KEY_RIGHT 39
#define KEY_DOWN  40
int cblocks_mouse_x(void);
int cblocks_mouse_y(void);
void cblocks_mouse_pos(int *out_x, int *out_y);
int cblocks_mouse_button(int button);
int cblocks_key_down(int key_code);
int cblocks_last_key(void);
int cblocks_pop_char(void);
#endif
`,
  'cblocks_audio.h': `
#ifndef _CBLOCKS_AUDIO_H
#define _CBLOCKS_AUDIO_H
void cblocks_play_audio(const char *asset_id);
#endif
`,
};

/**
 * 拡張機能マニフェスト検証（任意コード実行や不正権限をブロック）
 */
export function validateExtensionManifest(manifest) {
  const errors = [];
  if (!manifest || typeof manifest !== 'object') {
    return { valid: false, errors: ['extension.json はJSONオブジェクトである必要があります。'] };
  }
  for (const key of ['id', 'name', 'version']) {
    if (typeof manifest[key] !== 'string' || !manifest[key].trim()) {
      errors.push(`必須項目 '${key}' が不足しています。`);
    }
  }
  if (manifest.id && !/^[a-z0-9._-]+$/i.test(manifest.id)) {
    errors.push('id は英数字と . _ - のみ使用できます。');
  }
  const allowedTargets = new Set(['wasm', 'native', 'freestanding']);
  const targets = Array.isArray(manifest.targets) ? manifest.targets : ['wasm'];
  for (const t of targets) {
    if (!allowedTargets.has(t)) errors.push(`未対応ターゲット '${t}' が含まれています。`);
  }
  const dangerousFlags = ['-shared', '-fplugin=', '--exec'];
  for (const fl of manifest.compilerFlags || []) {
    if (typeof fl === 'string' && dangerousFlags.some((df) => fl.includes(df))) {
      errors.push(`セキュリティ上制限されているコンパイルフラグ '${fl}' が含まれています。`);
    }
  }
  if (manifest.script || manifest.exec) {
    errors.push('任意スクリプト実行フィールド (script/exec) はサンドボックス規定により許可されません。');
  }
  return { valid: errors.length === 0, errors };
}

export class ExtensionRegistry {
  constructor() {
    this.extensions = new Map();
    for (const ext of BUILTIN_EXTENSIONS) {
      this.extensions.set(ext.id, ext);
    }
  }

  getAll() {
    return [...this.extensions.values()];
  }

  get(id) {
    return this.extensions.get(id) || null;
  }

  isEnabled(project, id) {
    return (project.enabledExtensions || []).includes(id);
  }

  toggle(project, id, enabled) {
    const ext = this.get(id);
    if (!ext) return { ok: false, reason: '拡張機能が見つかりません。' };
    const list = new Set(project.enabledExtensions || []);
    if (enabled) {
      for (const dep of ext.dependencies || []) list.add(dep);
      list.add(id);
    } else {
      // 他に依存している拡張機能があれば通知付きで解除
      list.delete(id);
    }
    project.enabledExtensions = [...list];
    project.emit('extensions:changed', { id, enabled, enabledExtensions: project.enabledExtensions });
    return { ok: true, enabledExtensions: project.enabledExtensions };
  }

  registerCustomManifest(manifest) {
    const check = validateExtensionManifest(manifest);
    if (!check.valid) return { ok: false, errors: check.errors };
    const ext = {
      id: manifest.id,
      name: manifest.name,
      version: manifest.version,
      description: manifest.description || 'カスタム拡張機能パッケージ',
      dependencies: Array.isArray(manifest.dependencies) ? manifest.dependencies : [],
      targets: Array.isArray(manifest.targets) ? manifest.targets : ['wasm'],
      headers: Array.isArray(manifest.headers) ? manifest.headers : [],
      libraries: Array.isArray(manifest.libraries) ? manifest.libraries : [],
      compilerFlags: Array.isArray(manifest.compilerFlags) ? manifest.compilerFlags : [],
      permissions: Array.isArray(manifest.permissions) ? manifest.permissions : [],
      builtin: false,
      category: manifest.category || 'raw',
    };
    this.extensions.set(ext.id, ext);
    return { ok: true, extension: ext };
  }

  getCompilerFlagsForProject(project) {
    const flags = [];
    const libs = [];
    const headers = [];
    for (const id of project.enabledExtensions || []) {
      const ext = this.get(id);
      if (!ext) continue;
      if (!ext.targets.includes(project.target)) continue;
      flags.push(...(ext.compilerFlags || []));
      libs.push(...(ext.libraries || []));
      headers.push(...(ext.headers || []));
    }
    return {
      flags: [...new Set(flags)],
      libs: [...new Set(libs)],
      headers: [...new Set(headers)],
    };
  }
}
