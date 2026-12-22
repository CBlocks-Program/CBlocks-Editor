/**
 * CBlocks プロジェクトモデル
 * 複数ファイル（.c / .h / フォルダ階層）、MemoryPair、Assets、カラーパレット、
 * 拡張機能、Undo/Redo、テンプレートを統合管理します。
 */

import { createId } from './ids.js';
import { cloneAst, createTranslationUnit } from './ast.js';

export const DEFAULT_SHARED_PALETTE = [
  '#ef4444', '#f97316', '#f59e0b', '#eab308', '#84cc16', '#22c55e',
  '#10b981', '#06b6d4', '#0ea5e9', '#3b82f6', '#6366f1', '#8b5cf6',
  '#a855f7', '#d946ef', '#ec4899', '#f43f5e', '#ffffff', '#e2e8f0',
  '#94a3b8', '#475569', '#1e293b', '#0f172a', '#020617', 'rgba(59,130,246,0.5)',
];

/**
 * ファイル拡張子から種別を判定
 * @param {string} path
 * @returns {'c' | 'h' | 'ld' | 'other'}
 */
export function detectFileKind(path) {
  const lower = (path || '').toLowerCase();
  if (lower.endsWith('.c')) return 'c';
  if (lower.endsWith('.h')) return 'h';
  if (lower.endsWith('.ld')) return 'ld';
  return 'other';
}

/**
 * パスを正規化（バックスラッシュ統一・先頭スラッシュ除去）
 */
export function normalizeProjectPath(path) {
  const clean = (path || '')
    .replace(/\\/g, '/')
    .replace(/\/+/g, '/')
    .replace(/^\//, '')
    .replace(/\/$/, '')
    .trim();
  return clean;
}

export function splitFolderAndName(path) {
  const norm = normalizeProjectPath(path);
  const idx = norm.lastIndexOf('/');
  if (idx === -1) return { folder: '', name: norm };
  return {
    folder: norm.slice(0, idx),
    name: norm.slice(idx + 1),
  };
}

/**
 * デフォルトスターターテンプレート群
 */
export function getStarterTemplates() {
  return [
    {
      id: 'starter_multifile',
      name: '複数ファイル計算＆基本C',
      description: 'main.c / calc.c / calc.h で構成された本格的なCプロジェクト',
      target: 'wasm',
      cStandard: 'c17',
      memoryMode: 'auto',
      enabledExtensions: ['ext.stdio', 'ext.stdlib_math', 'ext.graphics', 'ext.input', 'ext.audio'],
      files: [
        {
          path: 'include/calc.h',
          text: `#ifndef CALC_H
#define CALC_H

#define APP_TITLE "CBlocks"
#define BONUS_SCORE 10

typedef struct {
    int x;
    int y;
    int score;
} Player;

int add_numbers(int a, int b);
int calc_total_score(Player *p);

#endif
`,
        },
        {
          path: 'src/calc.c',
          text: `#include "calc.h"

int add_numbers(int a, int b) {
    return a + b;
}

int calc_total_score(Player *p) {
    if (p == NULL) {
        return 0;
    }
    return p->score + BONUS_SCORE;
}
`,
        },
        {
          path: 'src/main.c',
          text: `#include <stdio.h>
#include <stdlib.h>
#include "calc.h"

int main(void) {
    printf("=== %s へようこそ！ ===\\n", APP_TITLE);

    int sum = add_numbers(15, 27);
    printf("15 + 27 = %d\\n", sum);

    Player hero;
    hero.x = 100;
    hero.y = 80;
    hero.score = sum;
    printf("プレイヤー合計スコア: %d\\n", calc_total_score(&hero));

    int *nums = (int *)malloc(sizeof(int) * 4);
    if (nums != NULL) {
        for (int i = 0; i < 4; i++) {
            nums[i] = (i + 1) * 10;
            printf("nums[%d] = %d\\n", i, nums[i]);
        }
        free(nums);
    }

    printf("型のサイズ(現在のWASM ABI): int=%d, double=%d, void*=%d\\n",
           (int)sizeof(int), (int)sizeof(double), (int)sizeof(void *));
    return 0;
}
`,
        },
      ],
    },
    {
      id: 'starter_graphics',
      name: '画面描画・画像スタンプ・入力デモ',
      description: '図形描画、カスタムフォント、画像スタンプ、マウス＆キーボード操作のサンプル',
      target: 'wasm',
      cStandard: 'c17',
      memoryMode: 'auto',
      enabledExtensions: ['ext.stdio', 'ext.stdlib_math', 'ext.graphics', 'ext.input', 'ext.audio'],
      files: [
        {
          path: 'src/main.c',
          text: `#include <stdio.h>
#include <cblocks_gfx.h>
#include <cblocks_input.h>

static int star_x = 320;
static int star_y = 200;
static int angle = 0;

void on_mouse_move(int mx, int my) {
    star_x = mx;
    star_y = my;
}

void on_key_down(int key) {
    if (key == 37) {
        star_x -= 16;
    }
    if (key == 39) {
        star_x += 16;
    }
    if (key == 38) {
        star_y -= 16;
    }
    if (key == 40) {
        star_y += 16;
    }
}

int main(void) {
    cblocks_window_open(640, 400, "CBlocks 描画デモ");
    printf("描画画面を開きました。マウス移動や矢印キーで星を動かせます！\\n");

    while (cblocks_next_frame()) {
        if (cblocks_mouse_button(0)) {
            angle += 6;
        } else {
            angle += 2;
        }

        cblocks_clear_rgba(18, 24, 42, 255);
        cblocks_draw_rect(36, 36, 568, 328, 30, 41, 68, 255);
        cblocks_draw_circle(160, 120, 48, 56, 189, 248, 220);
        cblocks_draw_line(60, 320, 580, 320, 148, 163, 184, 255, 2);

        cblocks_draw_image_stamp("ast_img_star", star_x, star_y, 88, 88, angle, 100);
        cblocks_draw_text_ex("CBlocks: Simple Interface. Full C Power.", "default", 20, 1, 0, 248, 250, 252, 255, 48, 66);
        cblocks_draw_text_ex("マウス移動 / クリック / 矢印キーで操作できます", "default", 15, 0, 0, 148, 163, 184, 255, 48, 344);

        cblocks_present();
    }

    cblocks_window_close();
    return 0;
}
`,
        },
      ],
    },
    {
      id: 'starter_pointer_arrow',
      name: '👉 矢印で箱の中身を変身させよう',
      description: '「アドレス」のむずかしい言葉なしで、矢印（ポインタ）のしくみがすぐわかるサンプル！',
      target: 'wasm',
      cStandard: 'c17',
      memoryMode: 'auto',
      enabledExtensions: ['ext.stdio', 'ext.stdlib_math', 'ext.graphics'],
      files: [
        {
          path: 'src/main.c',
          text: `#include <stdio.h>
#include <cblocks_gfx.h>

void power_up(int *target_box) {
    *target_box = *target_box + 50;
}

int main(void) {
    int hp = 30;
    printf("へんしん前: hp の箱 = %d\\n", hp);

    int *arrow = &hp;
    power_up(arrow);
    printf("矢印で +50 したあと: hp の箱 = %d\\n", hp);

    cblocks_window_open(640, 400, "矢印で箱を変身！");
    cblocks_clear_rgba(24, 34, 58, 255);
    cblocks_draw_text_ex("矢印(ポインタ)で『hpの箱』を直接パワーアップ！", "default", 20, 1, 0, 255, 255, 255, 255, 36, 36);

    cblocks_draw_text_ex("へんしん前: hp = 30", "default", 18, 1, 0, 148, 163, 184, 255, 48, 110);
    cblocks_draw_rect(48, 142, 120, 44, 76, 151, 255, 255);

    cblocks_draw_text_ex("矢印で +50 したあと: hp = 80 !!", "default", 18, 1, 0, 253, 224, 71, 255, 48, 222);
    cblocks_draw_rect(48, 254, 320, 44, 89, 192, 89, 255);

    cblocks_draw_text_ex("コピーじゃなくて、矢印の先の『ほんものの箱』を書きかえたよ！", "default", 15, 0, 0, 226, 232, 240, 255, 48, 336);
    cblocks_present();
    return 0;
}
`,
        },
      ],
    },
    {
      id: 'starter_memory',
      name: 'メモリ管理・ポインタ・構造体デモ',
      description: 'malloc/calloc/realloc/free とポインタ・共有体・安全性検査を体験するサンプル',
      target: 'wasm',
      cStandard: 'c17',
      memoryMode: 'auto',
      enabledExtensions: ['ext.stdio', 'ext.stdlib_math'],
      files: [
        {
          path: 'src/main.c',
          text: `#include <stdio.h>
#include <stdlib.h>

typedef union {
    float f;
    unsigned int bits;
} FloatBits;

int *make_sequence(int count) {
    int *arr = (int *)malloc(sizeof(int) * count);
    if (arr == NULL) {
        return NULL;
    }
    for (int i = 0; i < count; i++) {
        arr[i] = (i + 1) * (i + 1);
    }
    return arr;
}

int main(void) {
    int *sq = make_sequence(5);
    if (sq != NULL) {
        for (int i = 0; i < 5; i++) {
            printf("sq[%d] = %d (offset %d)\\n", i, sq[i], i * (int)sizeof(int));
        }
        free(sq);
    }

    FloatBits fb;
    fb.f = 1.0f;
    printf("union float 1.0f -> hex 0x%x\\n", fb.bits);
    return 0;
}
`,
        },
      ],
    },
  ];
}

/**
 * ProjectModel クラス
 */
export class ProjectModel {
  constructor(initialData = null) {
    this.listeners = new Set();
    this.undoStack = [];
    this.redoStack = [];
    this.maxUndo = 60;

    if (initialData) {
      this.loadSnapshot(initialData, { silent: true });
    } else {
      const tpl = getStarterTemplates()[0];
      this.applyTemplate(tpl, { silent: true });
    }
  }

  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  emit(eventType, detail = {}) {
    for (const listener of this.listeners) {
      try {
        listener(eventType, detail, this);
      } catch (err) {
        console.error('[ProjectModel listener error]', err);
      }
    }
  }

  applyTemplate(template, opts = {}) {
    this.id = createId('proj');
    this.name = template.name || 'MyCProject';
    this.cStandard = template.cStandard || 'c17';
    this.target = template.target || 'wasm';
    this.memoryMode = template.memoryMode || 'auto';
    this.uiLevel = template.uiLevel || 'easy';
    this.enabledExtensions = [...(template.enabledExtensions || ['ext.stdio', 'ext.stdlib_math'])];
    this.folders = ['src', 'include'];
    this.files = (template.files || []).map((f) => this._createFileRecord(f.path, f.text || ''));
    this.memoryPairs = [];
    this.assets = [];
    this.palette = {
      sharedSwatches: [...DEFAULT_SHARED_PALETTE],
      customSwatches: ['#22d3ee', '#f472b6', '#a3e635'],
    };
    this.buildConfig = {
      optLevel: '-O2',
      warnings: ['-Wall', '-Wextra'],
      extraFlags: [],
      outputName: 'app',
      githubRepo: '',
      githubBranch: 'main',
      githubWorkflowPath: '.github/workflows/cblocks-build.yml',
    };
    this.activeFileId = this.files.find((f) => f.path.endsWith('main.c'))?.id || this.files[0]?.id || null;
    this.undoStack = [];
    this.redoStack = [];
    if (!opts.silent) {
      this.emit('project:replaced', { reason: 'template' });
    }
  }

  _createFileRecord(path, text = '', existingId = undefined) {
    const norm = normalizeProjectPath(path);
    const { folder, name } = splitFolderAndName(norm);
    if (folder && this.folders && !this.folders.includes(folder)) {
      this.folders.push(folder);
    }
    return {
      id: existingId || createId('file'),
      path: norm,
      folder,
      name,
      kind: detectFileKind(norm),
      text,
      ast: createTranslationUnit([]),
      parseDiagnostics: [],
      dirty: false,
      lastValidText: text,
      syncState: 'synced', // 'synced' | 'parse_error' | 'editing'
    };
  }

  /**
   * 現在のプロジェクト状態をシリアライズ可能なスナップショットに変換
   */
  toSnapshot() {
    return {
      version: 1,
      id: this.id,
      name: this.name,
      cStandard: this.cStandard,
      target: this.target,
      memoryMode: this.memoryMode,
      uiLevel: this.uiLevel || 'easy',
      enabledExtensions: [...this.enabledExtensions],
      folders: [...this.folders],
      files: this.files.map((f) => ({
        id: f.id,
        path: f.path,
        folder: f.folder,
        name: f.name,
        kind: f.kind,
        text: f.text,
        ast: cloneAst(f.ast, false),
        parseDiagnostics: [...(f.parseDiagnostics || [])],
        dirty: Boolean(f.dirty),
        syncState: f.syncState || 'synced',
      })),
      memoryPairs: this.memoryPairs.map((mp) => ({
        ...mp,
        freeBlockIds: [...(mp.freeBlockIds || (mp.freeBlockId ? [mp.freeBlockId] : []))],
      })),
      assets: this.assets.map((a) => ({
        id: a.id,
        name: a.name,
        kind: a.kind,
        mimeType: a.mimeType,
        size: a.size,
        dataUrl: a.dataUrl,
        builtin: Boolean(a.builtin),
      })),
      palette: {
        sharedSwatches: [...(this.palette?.sharedSwatches || DEFAULT_SHARED_PALETTE)],
        customSwatches: [...(this.palette?.customSwatches || [])],
      },
      buildConfig: { ...(this.buildConfig || {}) },
      activeFileId: this.activeFileId,
    };
  }

  loadSnapshot(snap, opts = {}) {
    this.id = snap.id || createId('proj');
    this.name = snap.name || 'MyCProject';
    this.cStandard = snap.cStandard || 'c17';
    this.target = snap.target || 'wasm';
    this.memoryMode = snap.memoryMode || 'auto';
    this.uiLevel = snap.uiLevel === 'pro' ? 'pro' : 'easy';
    this.enabledExtensions = [...(snap.enabledExtensions || ['ext.stdio', 'ext.stdlib_math'])];
    this.folders = [...new Set(snap.folders || ['src', 'include'])];
    this.files = (snap.files || []).map((f) => ({
      id: f.id || createId('file'),
      path: normalizeProjectPath(f.path),
      folder: f.folder ?? splitFolderAndName(f.path).folder,
      name: f.name ?? splitFolderAndName(f.path).name,
      kind: f.kind || detectFileKind(f.path),
      text: typeof f.text === 'string' ? f.text : '',
      ast: f.ast ? cloneAst(f.ast, false) : createTranslationUnit([]),
      parseDiagnostics: [...(f.parseDiagnostics || [])],
      dirty: Boolean(f.dirty),
      lastValidText: typeof f.text === 'string' ? f.text : '',
      syncState: f.syncState || 'synced',
    }));
    this.memoryPairs = (snap.memoryPairs || []).map((mp) => ({
      ...mp,
      freeBlockIds: [...(mp.freeBlockIds || (mp.freeBlockId ? [mp.freeBlockId] : []))],
    }));
    this.assets = (snap.assets || []).map((a) => ({ ...a }));
    this.palette = {
      sharedSwatches: [...(snap.palette?.sharedSwatches || DEFAULT_SHARED_PALETTE)],
      customSwatches: [...(snap.palette?.customSwatches || [])],
    };
    this.buildConfig = {
      optLevel: '-O2',
      warnings: ['-Wall', '-Wextra'],
      extraFlags: [],
      outputName: 'app',
      githubRepo: '',
      githubBranch: 'main',
      githubWorkflowPath: '.github/workflows/cblocks-build.yml',
      ...(snap.buildConfig || {}),
    };
    this.activeFileId = this.files.some((f) => f.id === snap.activeFileId)
      ? snap.activeFileId
      : (this.files[0]?.id || null);

    if (!opts.silent) {
      this.emit('project:replaced', { reason: opts.reason || 'snapshot' });
    }
  }

  pushUndoSnapshot(label = '編集') {
    const snap = {
      label,
      data: this.toSnapshot(),
    };
    this.undoStack.push(snap);
    if (this.undoStack.length > this.maxUndo) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0;
    this.emit('history:changed', { canUndo: this.canUndo(), canRedo: this.canRedo() });
  }

  canUndo() {
    return this.undoStack.length > 0;
  }

  canRedo() {
    return this.redoStack.length > 0;
  }

  undo() {
    if (!this.canUndo()) return false;
    const current = { label: '元に戻す前', data: this.toSnapshot() };
    const prev = this.undoStack.pop();
    this.redoStack.push(current);
    this.loadSnapshot(prev.data, { silent: true });
    this.emit('history:restored', { direction: 'undo', label: prev.label });
    this.emit('history:changed', { canUndo: this.canUndo(), canRedo: this.canRedo() });
    return true;
  }

  redo() {
    if (!this.canRedo()) return false;
    const current = { label: 'やり直し前', data: this.toSnapshot() };
    const next = this.redoStack.pop();
    this.undoStack.push(current);
    this.loadSnapshot(next.data, { silent: true });
    this.emit('history:restored', { direction: 'redo', label: next.label });
    this.emit('history:changed', { canUndo: this.canUndo(), canRedo: this.canRedo() });
    return true;
  }

  getActiveFile() {
    return this.files.find((f) => f.id === this.activeFileId) || this.files[0] || null;
  }

  getFileById(fileId) {
    return this.files.find((f) => f.id === fileId) || null;
  }

  getFileByPath(path) {
    const norm = normalizeProjectPath(path);
    return this.files.find((f) => f.path === norm) || null;
  }

  setActiveFile(fileId) {
    const file = this.getFileById(fileId);
    if (!file) return null;
    this.activeFileId = file.id;
    this.emit('file:selected', { fileId: file.id, file });
    return file;
  }

  addFolder(folderPath) {
    const norm = normalizeProjectPath(folderPath);
    if (!norm) throw new Error('フォルダ名を入力してください。');
    if (this.folders.includes(norm)) return norm;
    this.pushUndoSnapshot('フォルダ作成');
    this.folders.push(norm);
    this.folders.sort();
    this.emit('folder:created', { folder: norm });
    return norm;
  }

  addFile(path, text = '') {
    const norm = normalizeProjectPath(path);
    if (!norm) throw new Error('ファイル名を入力してください。');
    if (this.files.some((f) => f.path === norm)) {
      throw new Error(`同名のファイルが既に存在します: ${norm}`);
    }
    this.pushUndoSnapshot('ファイル追加');
    const file = this._createFileRecord(norm, text);
    this.files.push(file);
    this.activeFileId = file.id;
    this.emit('file:created', { file });
    return file;
  }

  renameFile(fileId, newPath) {
    const file = this.getFileById(fileId);
    if (!file) throw new Error('対象のファイルが見つかりません。');
    const norm = normalizeProjectPath(newPath);
    if (!norm) throw new Error('新しいファイル名を入力してください。');
    if (this.files.some((f) => f.id !== fileId && f.path === norm)) {
      throw new Error(`同名のファイルが既に存在します: ${norm}`);
    }
    this.pushUndoSnapshot('ファイル名変更');
    const oldPath = file.path;
    const { folder, name } = splitFolderAndName(norm);
    file.path = norm;
    file.folder = folder;
    file.name = name;
    file.kind = detectFileKind(norm);
    if (folder && !this.folders.includes(folder)) {
      this.folders.push(folder);
    }
    this.emit('file:renamed', { file, oldPath, newPath: norm });
    return file;
  }

  duplicateFile(fileId) {
    const file = this.getFileById(fileId);
    if (!file) throw new Error('対象のファイルが見つかりません。');
    const dotIdx = file.name.lastIndexOf('.');
    const stem = dotIdx === -1 ? file.name : file.name.slice(0, dotIdx);
    const ext = dotIdx === -1 ? '' : file.name.slice(dotIdx);
    let n = 2;
    let candidate = file.folder ? `${file.folder}/${stem}_copy${ext}` : `${stem}_copy${ext}`;
    while (this.files.some((f) => f.path === candidate)) {
      candidate = file.folder ? `${file.folder}/${stem}_copy${n}${ext}` : `${stem}_copy${n}${ext}`;
      n++;
    }
    this.pushUndoSnapshot('ファイル複製');
    const copy = this._createFileRecord(candidate, file.text);
    copy.ast = cloneAst(file.ast, true);
    this.files.push(copy);
    this.activeFileId = copy.id;
    this.emit('file:duplicated', { source: file, copy });
    return copy;
  }

  deleteFile(fileId) {
    const idx = this.files.findIndex((f) => f.id === fileId);
    if (idx === -1) return false;
    this.pushUndoSnapshot('ファイル削除');
    const [removed] = this.files.splice(idx, 1);
    this.memoryPairs = (this.memoryPairs || []).filter((mp) => mp.fileId !== fileId);
    if (this.activeFileId === fileId) {
      this.activeFileId = this.files[Math.max(0, idx - 1)]?.id || null;
    }
    this.emit('file:deleted', { file: removed });
    return true;
  }

  setProjectMeta(patch) {
    let changed = false;
    for (const key of ['name', 'cStandard', 'target', 'memoryMode', 'uiLevel']) {
      if (patch[key] !== undefined && this[key] !== patch[key]) {
        this[key] = patch[key];
        changed = true;
      }
    }
    if (changed) {
      this.emit('project:meta', { patch });
    }
  }

  saveToStorage(storage = globalThis.localStorage) {
    if (!storage) return false;
    try {
      const payload = JSON.stringify(this.toSnapshot());
      // 4.5MBを超える巨大アセットは警告ログのみ出してクラッシュ回避
      if (payload.length > 4_500_000) {
        return false;
      }
      storage.setItem('cblocks.project.v1', payload);
      return true;
    } catch {
      return false;
    }
  }

  static loadFromStorage(storage = globalThis.localStorage) {
    if (!storage) return null;
    try {
      const raw = storage.getItem('cblocks.project.v1');
      if (!raw) return null;
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
}
