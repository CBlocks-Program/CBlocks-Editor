/**
 * Phase 6 テスト: ブラウザ内 C -> WebAssembly バイナリコンパイラ & 実行ランタイム検証
 * - 複数ファイル (.c + .h + #ifndef + #define)
 * - 再帰・ループ・switch・goto
 * - ポインタ・ポインタ演算・配列
 * - struct パディング・union ビット共有 (1.0f -> 0x3f800000)
 * - malloc/calloc/realloc/free と二重解放・リーク追跡
 * - 関数ポインタ (call_indirect)
 * - ABI sizeof 実測
 * - 画面描画 & 入力ホスト連携
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { compileCProjectToWasm, WASM_MEMORY_LAYOUT } from '../src/compiler/wasm-emitter.js';
import { createCBlocksWasmRuntime } from '../src/runtime/wasm-worker.js';
import { getStarterTemplates } from '../src/core/project-model.js';

async function compileAndRun(files, opts = {}) {
  const compiled = compileCProjectToWasm(files, opts);
  assert.equal(compiled.ok, true, `コンパイル失敗: ${JSON.stringify(compiled.diagnostics)}`);
  assert.equal(WebAssembly.validate(compiled.wasm), true, 'WASMバイナリ検証に失敗');

  const memory = new WebAssembly.Memory({ initial: WASM_MEMORY_LAYOUT.INITIAL_PAGES, maximum: 64 });
  let stdout = '';
  let stderr = '';
  const frames = [];
  const runtime = createCBlocksWasmRuntime(memory, {
    onStdout: (s) => { stdout += s; },
    onStderr: (s) => { stderr += s; },
    onFlushFrame: (cmds) => frames.push(cmds),
    getInputState: () => opts.input || { mx: 120, my: 240, mouseButtons: 1, keys: new Set([32]), lastKey: 32, charQueue: [] },
    onNextFrameWait: () => false,
  });
  const { instance } = await WebAssembly.instantiate(compiled.wasm, { env: runtime.env });
  runtime.setInstance(instance);
  const ret = instance.exports.main();
  const pending = runtime.getPendingFrame();
  if (pending.length) frames.push(pending);
  return { ret, stdout, stderr, frames, memory: runtime.getMemorySnapshot(), instance };
}

test('複数ファイル(.h/.c)＋struct＋malloc＋printf＋sizeofがWASMで実動作する', async () => {
  const res = await compileAndRun([
    {
      path: 'include/calc.h',
      kind: 'h',
      text: `#ifndef CALC_H
#define CALC_H
#define BONUS 10
typedef struct {
    char tag;
    int score;
} Player;
int add(int a, int b);
int total(Player *p);
#endif
`,
    },
    {
      path: 'src/calc.c',
      kind: 'c',
      text: `#include "calc.h"
int add(int a, int b) { return a + b; }
int total(Player *p) { return p->score + BONUS; }
`,
    },
    {
      path: 'src/main.c',
      kind: 'c',
      text: `#include <stdio.h>
#include <stdlib.h>
#include "calc.h"
int main(void) {
    Player pl;
    pl.tag = 'A';
    pl.score = add(15, 27);
    int *buf = (int *)malloc(sizeof(int) * 3);
    buf[0] = 10;
    buf[1] = 20;
    buf[2] = 30;
    int *p = buf;
    p = p + 2;
    printf("total=%d,last=%d,sz_int=%d,sz_dbl=%d,sz_ptr=%d,sz_player=%d\\n",
           total(&pl), *p, (int)sizeof(int), (int)sizeof(double), (int)sizeof(void *), (int)sizeof(Player));
    free(buf);
    return total(&pl);
}
`,
    },
  ]);

  assert.equal(res.ret, 52);
  assert.match(res.stdout, /total=52,last=30,sz_int=4,sz_dbl=8,sz_ptr=4,sz_player=8/);
  assert.equal(res.memory.leakedCount, 0);
  assert.equal(res.memory.runtimeIssues.length, 0);
});

test('再帰(factorial)・switch・goto・unionビット共有・関数ポインタが正確に実行される', async () => {
  const res = await compileAndRun([
    {
      path: 'src/main.c',
      kind: 'c',
      text: `#include <stdio.h>
typedef union {
    float f;
    unsigned int bits;
} FloatBits;

int fact(int n) {
    if (n <= 1) return 1;
    return n * fact(n - 1);
}

int mul2(int a, int b) { return a * b; }

int test_goto(void) {
    int x = 1;
    goto done;
    x = 999;
done:
    return x + 4;
}

int main(void) {
    int (*op)(int, int) = mul2;
    int sw = 0;
    switch (2) {
        case 1: sw = 10; break;
        case 2: sw = 20; break;
        default: sw = 30; break;
    }
    FloatBits fb;
    fb.f = 1.0f;
    printf("fact=%d,fp=%d,sw=%d,goto=%d,hex=0x%x\\n",
           fact(5), op(6, 7), sw, test_goto(), fb.bits);
    return 0;
}
`,
    },
  ]);

  assert.equal(res.ret, 0);
  assert.match(res.stdout, /fact=120,fp=42,sw=20,goto=5,hex=0x3f800000/);
});

test('実ヒープの二重解放とリークをランタイムが検出する', async () => {
  const res = await compileAndRun([
    {
      path: 'src/main.c',
      kind: 'c',
      text: `#include <stdlib.h>
int main(void) {
    int *a = (int *)malloc(16);
    free(a);
    free(a);
    int *leaked = (int *)calloc(4, sizeof(int));
    leaked[0] = 7;
    return leaked[0];
}
`,
    },
  ]);

  assert.equal(res.ret, 7);
  assert.equal(res.memory.leakedCount, 1);
  assert.ok(res.memory.runtimeIssues.some((i) => i.category === 'double_free'));
});

test('グラフィックス描画コマンドと入力座標(ポインタ引数)が動作する', async () => {
  const res = await compileAndRun([
    {
      path: 'src/main.c',
      kind: 'c',
      text: `#include <cblocks_gfx.h>
#include <cblocks_input.h>
int main(void) {
    int mx = 0;
    int my = 0;
    cblocks_mouse_pos(&mx, &my);
    cblocks_clear_rgba(10, 20, 30, 255);
    cblocks_draw_circle(mx, my, 25, 255, 0, 0, 255);
    cblocks_draw_image_stamp("ast_img_star", mx, my, 64, 64, 15, 90);
    cblocks_present();
    return mx + my + cblocks_key_down(32);
}
`,
    },
  ], {
    input: { mx: 120, my: 240, mouseButtons: 0, keys: new Set([32]), lastKey: 32, charQueue: [] },
  });

  assert.equal(res.ret, 361);
  assert.equal(res.frames.length, 1);
  assert.equal(res.frames[0][0].op, 'clear');
  assert.equal(res.frames[0][1].op, 'circle');
  assert.equal(res.frames[0][1].cx, 120);
  assert.equal(res.frames[0][2].op, 'stamp');
  assert.equal(res.frames[0][2].assetId, 'ast_img_star');
});

test('全スターターテンプレートがWASMでコンパイル・実行成功する', async () => {
  const templates = getStarterTemplates();
  assert.ok(templates.length >= 4);

  for (const tpl of templates) {
    const files = tpl.files.map((f) => ({
      path: f.path,
      kind: f.path.endsWith('.h') ? 'h' : 'c',
      text: f.text,
    }));
    const compiled = compileCProjectToWasm(files, {
      cStandard: tpl.cStandard,
      target: tpl.target,
      enabledExtensions: tpl.enabledExtensions,
    });
    assert.equal(compiled.ok, true, `${tpl.id} コンパイル失敗: ${JSON.stringify(compiled.diagnostics)}`);
    assert.equal(WebAssembly.validate(compiled.wasm), true, `${tpl.id} WASM検証失敗`);

    const memory = new WebAssembly.Memory({ initial: WASM_MEMORY_LAYOUT.INITIAL_PAGES, maximum: 64 });
    let stdout = '';
    const frames = [];
    const runtime = createCBlocksWasmRuntime(memory, {
      onStdout: (s) => { stdout += s; },
      onFlushFrame: (cmds) => frames.push(cmds),
      onNextFrameWait: () => frames.length < 2,
    });
    const { instance } = await WebAssembly.instantiate(compiled.wasm, { env: runtime.env });
    runtime.setInstance(instance);
    const code = instance.exports.main();
    assert.equal(code, 0, `${tpl.id} の終了コードが 0 でない: ${code}`);

    if (tpl.id === 'starter_multifile') {
      assert.match(stdout, /CBlocks へようこそ/);
      assert.match(stdout, /15 \+ 27 = 42/);
      assert.match(stdout, /プレイヤー合計スコア: 52/);
      assert.match(stdout, /nums\[3\] = 40/);
    } else if (tpl.id === 'starter_graphics') {
      assert.ok(frames.length >= 2, '描画フレームが出力されること');
      assert.ok(frames[0].some((c) => c.op === 'stamp' && c.assetId === 'ast_img_star'));
    } else if (tpl.id === 'starter_memory') {
      assert.match(stdout, /sq\[4\] = 25/);
      assert.match(stdout, /0x3f800000/);
    }
  }
});
