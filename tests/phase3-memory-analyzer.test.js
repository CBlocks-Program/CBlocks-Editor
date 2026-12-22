/**
 * Phase 3 テスト: MemoryPair自動ペア・複数return自動解放・所有権移動・変数名連動・静的安全性解析
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { ProjectModel } from '../src/core/project-model.js';
import { parseC } from '../src/parser/c-parser.js';
import { generateC } from '../src/codegen/c-generator.js';
import {
  registerMemoryPairForAlloc,
  renameMemoryPairVariable,
  checkMemoryPairRemovalImpact,
  removeMemoryPair,
  reconcileMemoryPairPlacement,
} from '../src/memory/memory-manager.js';
import { analyzeProjectSafety } from '../src/analyzer/static-analyzer.js';
import { parseAllProjectFiles } from '../src/sync/bidirectional-sync.js';

test('malloc追加時にearly returnを含めた全終了経路へfreeを自動配置する', () => {
  const code = `int test_fn(int flag) {
    int *p = (int *)malloc(sizeof(int) * 4);
    if (flag) {
        return 1;
    }
    return 0;
}
`;
  const project = new ProjectModel();
  project.memoryMode = 'auto';
  const file = project.getActiveFile();
  file.text = code;
  file.ast = parseC(code, { fileName: file.path }).ast;

  const fn = file.ast.items[0];
  const alloc = fn.body.statements[0];
  const pair = registerMemoryPairForAlloc(project, fn, alloc, 'malloc');

  assert.equal(pair.ownership, 'local');
  assert.equal(pair.freeBlockIds.length, 2, 'early return と末尾 return の2箇所に free が入る');

  const out = generateC(file.ast).code;
  const freeMatches = out.match(/free\(p\);/g) || [];
  assert.equal(freeMatches.length, 2);
});

test('return ptr; による所有権移動時は自動freeを配置しない', () => {
  const code = `int *make_buf(void) {
    int *buf = (int *)malloc(sizeof(int) * 8);
    return buf;
}
`;
  const project = new ProjectModel();
  const file = project.getActiveFile();
  file.ast = parseC(code, { fileName: file.path }).ast;
  const fn = file.ast.items[0];
  const alloc = fn.body.statements[0];
  const pair = registerMemoryPairForAlloc(project, fn, alloc, 'malloc');

  assert.equal(pair.ownership, 'transferred');
  assert.equal(pair.freeBlockIds.length, 0);
  const out = generateC(file.ast).code;
  assert.doesNotMatch(out, /free\(buf\);/);
});

test('MemoryPair変数名変更連動・参照残存チェック・ペア削除が動作する', () => {
  const code = `int f(void) {
    int *a = (int *)malloc(16);
    a[0] = 7;
    return 0;
}
`;
  const project = new ProjectModel();
  const file = project.getActiveFile();
  file.ast = parseC(code, { fileName: file.path }).ast;
  const fn = file.ast.items[0];
  const alloc = fn.body.statements[0];
  const pair = registerMemoryPairForAlloc(project, fn, alloc, 'malloc');

  renameMemoryPairVariable(project, file, pair.id, 'data');
  reconcileMemoryPairPlacement(project, fn, pair);
  const out = generateC(file.ast).code;
  assert.match(out, /int \*data = /);
  assert.match(out, /data\[0\] = 7;/);
  assert.match(out, /free\(data\);/);

  const impact = checkMemoryPairRemovalImpact(project, file, alloc.id);
  assert.equal(impact.isPair, true);
  assert.ok(impact.references.length >= 1, 'data[0] の残存参照を検出すること');

  removeMemoryPair(project, file, pair.id);
  assert.equal(project.memoryPairs.length, 0);
  assert.doesNotMatch(generateC(file.ast).code, /malloc|free/);
});

test('静的安全性解析がリーク・二重解放・UAF・バッファオーバーフロー・未検査Raw Cを検出する', () => {
  const code = `int bad(void) {
    int uninit;
    int arr[3] = { 1, 2, 3 };
    arr[5] = uninit;
    int *p = (int *)malloc(sizeof(int) * 2);
    p[0] = 1;
    free(p);
    free(p);
    int v = p[0];
    int *leaked = (int *)malloc(8);
    __asm__ volatile("nop");
    return v;
}
`;
  const project = new ProjectModel();
  project.files = [];
  const f = project.addFile('src/bad.c', code);
  parseAllProjectFiles(project);
  const diags = analyzeProjectSafety(project);
  const cats = new Set(diags.map((d) => d.category));

  assert.ok(cats.has('uninit'), '未初期化変数を検出');
  assert.ok(cats.has('buffer_overflow'), '配列範囲外を検出');
  assert.ok(cats.has('null_deref'), 'NULLチェックなし参照を検出');
  assert.ok(cats.has('double_free'), '二重解放を検出');
  assert.ok(cats.has('uaf'), 'Use-After-Freeを検出');
  assert.ok(cats.has('leak'), 'メモリリークを検出');
  assert.ok(cats.has('unverified'), 'Raw C / asm の未検査を明示');
});
