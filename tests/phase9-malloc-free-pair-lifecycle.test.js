/**
 * Phase 9 テスト: malloc/calloc と free の自動ペア生成・相互連動削除・スコープ配置・
 * ユニーク命名・安全複製・Cテキスト同期削除・既存ペア検出
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { ProjectModel, getStarterTemplates } from '../src/core/project-model.js';
import { BLOCK_CATALOG } from '../src/blocks/catalog.js';
import { parseC } from '../src/parser/c-parser.js';
import { generateC } from '../src/codegen/c-generator.js';
import { parseAllProjectFiles, syncFromText, syncFromAst } from '../src/sync/bidirectional-sync.js';
import { findNodeById, findNodeLocation } from '../src/core/ast.js';
import {
  chooseUniqueMemoryVarName,
  setAllocVarName,
  registerMemoryPairForAlloc,
  reconcileAllMemoryPairsInFile,
  enforceMemoryPairIntegrity,
  discoverMemoryPairsInProject,
  renameMemoryPairVariable,
  duplicateMemoryPair,
  checkMemoryPairRemovalImpact,
  removeMemoryPair,
  getPairFreeIds,
} from '../src/memory/memory-manager.js';
import { analyzeProjectSafety } from '../src/analyzer/static-analyzer.js';
import { compileCProjectToWasm, WASM_MEMORY_LAYOUT } from '../src/compiler/wasm-emitter.js';
import { createCBlocksWasmRuntime } from '../src/runtime/wasm-worker.js';

function addAlloc(project, file, fn, tplId, targetList = fn.body.statements, idx = 0) {
  const tpl = BLOCK_CATALOG.find((b) => b.id === tplId);
  const n = tpl.create();
  const uniqueName = chooseUniqueMemoryVarName(fn, file.ast, n.name || 'buf', project);
  setAllocVarName(n, uniqueName);
  targetList.splice(idx, 0, n);
  const pair = registerMemoryPairForAlloc(project, fn, n, tpl.isMemoryAlloc, { file, forceSpawnFree: true });
  return { node: n, pair };
}

test('auto/assisted どちらのモードでも malloc/calloc 追加時にユニーク名＋free が自動ペア生成され WASM でリーク0実行できる', async () => {
  for (const mode of ['auto', 'assisted']) {
    const project = new ProjectModel();
    project.files = [];
    project.memoryMode = mode;
    const baseCode = `#include <stdlib.h>
int main(void) {
    return 0;
}
`;
    const file = project.addFile('src/main.c', baseCode);
    parseAllProjectFiles(project);
    const fn = file.ast.items.find((it) => it.kind === 'FunctionDef');

    const a1 = addAlloc(project, file, fn, 'mem_malloc', fn.body.statements, 0);
    const a2 = addAlloc(project, file, fn, 'mem_calloc', fn.body.statements, 1);
    const a3 = addAlloc(project, file, fn, 'mem_malloc', fn.body.statements, 2);

    assert.equal(a1.pair.variableName, 'buf');
    assert.equal(a2.pair.variableName, 'buf2');
    assert.equal(a3.pair.variableName, 'buf3');
    assert.equal(a1.pair.freeBlockIds.length, 1);
    assert.equal(a2.pair.freeBlockIds.length, 1);
    assert.equal(a3.pair.freeBlockIds.length, 1);

    const out = syncFromAst(project, file.id).code;
    assert.match(out, /free\(buf\);/);
    assert.match(out, /free\(buf2\);/);
    assert.match(out, /free\(buf3\);/);

    const compiled = compileCProjectToWasm([{ path: file.path, kind: 'c', text: out }], {
      cStandard: 'c17',
      target: 'wasm',
      enabledExtensions: ['ext.stdio', 'ext.stdlib_math'],
    });
    assert.equal(compiled.ok, true, `${mode} コンパイル失敗: ${JSON.stringify(compiled.diagnostics)}`);
    assert.equal(WebAssembly.validate(compiled.wasm), true);

    const memory = new WebAssembly.Memory({ initial: WASM_MEMORY_LAYOUT.INITIAL_PAGES, maximum: 64 });
    const rt = createCBlocksWasmRuntime(memory, {});
    const { instance } = await WebAssembly.instantiate(compiled.wasm, { env: rt.env });
    rt.setInstance(instance);
    assert.equal(instance.exports.main(), 0);
    const snap = rt.getMemorySnapshot();
    assert.equal(snap.leakedCount, 0, `${mode} で未解放リーク0件`);
  }
});

test('ネストした if / for(break,continue) / switch case / {} スコープの出口に free が正確に配置される', () => {
  const code = `#include <stdlib.h>
int demo(int x) {
    if (x > 0) {
        int a = 1;
    }
    for (int i = 0; i < 3; i++) {
        if (i == 1) {
            continue;
        }
        if (i == 2) {
            break;
        }
    }
    switch (x) {
        case 1:
            break;
        default:
            break;
    }
    {
        int b = 2;
    }
    return 0;
}
`;
  const project = new ProjectModel();
  project.files = [];
  project.memoryMode = 'auto';
  const file = project.addFile('src/scopes.c', code);
  parseAllProjectFiles(project);
  const fn = file.ast.items.find((it) => it.kind === 'FunctionDef');

  const ifStmt = fn.body.statements.find((s) => s.kind === 'IfStmt');
  const forStmt = fn.body.statements.find((s) => s.kind === 'ForStmt');
  const swStmt = fn.body.statements.find((s) => s.kind === 'SwitchStmt');
  const blkStmt = fn.body.statements.find((s) => s.kind === 'BlockStmt');

  const pIf = addAlloc(project, file, fn, 'mem_malloc', ifStmt.consequent.statements, 0);
  const pFor = addAlloc(project, file, fn, 'mem_malloc', forStmt.body.statements, 0);
  const pCase = addAlloc(project, file, fn, 'mem_malloc', swStmt.cases[0].statements, 0);
  const pBlk = addAlloc(project, file, fn, 'mem_malloc', blkStmt.statements, 0);

  assert.equal(pIf.pair.freeBlockIds.length, 1, 'if スコープ末尾に free 1個');
  assert.equal(pFor.pair.freeBlockIds.length, 3, 'for の continue / break / 末尾に free 3個');
  assert.equal(pCase.pair.freeBlockIds.length, 1, 'switch case の break 前に free 1個');
  assert.equal(pBlk.pair.freeBlockIds.length, 1, '{} スコープ末尾に free 1個');

  const out = generateC(file.ast).code;
  assert.equal((out.match(/free\(buf2\);/g) || []).length, 3);
  assert.equal((out.match(/free\(buf3\);/g) || []).length, 1);
  assert.equal((out.match(/free\(buf4\);/g) || []).length, 1);
});

test('free または malloc の片方削除・親コンテナ削除・非malloc書き換え・Cコード編集削除で相方も必ず削除される', () => {
  // 1) free を1個削除 -> malloc と残り free が全部削除される (multi-return)
  const multiRet = `#include <stdlib.h>
int check(int flag) {
    if (flag) {
        return 1;
    }
    return 0;
}
`;
  const p1 = new ProjectModel();
  p1.files = [];
  p1.memoryMode = 'auto';
  const f1 = p1.addFile('src/m1.c', multiRet);
  parseAllProjectFiles(p1);
  const fn1 = f1.ast.items.find((it) => it.kind === 'FunctionDef');
  const { pair: pair1 } = addAlloc(p1, f1, fn1, 'mem_malloc', fn1.body.statements, 0);
  assert.equal(pair1.freeBlockIds.length, 2);

  // 片方の free だけ手動で AST から削除して enforceMemoryPairIntegrity を呼ぶ
  const freeLoc = findNodeLocation(f1.ast, pair1.freeBlockIds[0]);
  freeLoc.list.splice(freeLoc.index, 1);
  const r1 = enforceMemoryPairIntegrity(p1, f1);
  reconcileAllMemoryPairsInFile(p1, f1);
  assert.equal(r1.removedPairs.length, 1);
  assert.equal(p1.memoryPairs.length, 0);
  assert.doesNotMatch(generateC(f1.ast).code, /malloc|free/);

  // 2) 親コンテナ (if) を削除 -> 中の malloc と、そのペア free がまとめて削除される
  const p2 = new ProjectModel();
  p2.files = [];
  p2.memoryMode = 'auto';
  const f2 = p2.addFile('src/m2.c', `#include <stdlib.h>\nint g(int c) { if (c) { int x = 1; } return 0; }\n`);
  parseAllProjectFiles(p2);
  const fn2 = f2.ast.items.find((it) => it.kind === 'FunctionDef');
  const ifNode = fn2.body.statements.find((s) => s.kind === 'IfStmt');
  addAlloc(p2, f2, fn2, 'mem_malloc', ifNode.consequent.statements, 0);

  const impact = checkMemoryPairRemovalImpact(p2, f2, ifNode.id);
  assert.equal(impact.isPair, true);
  assert.equal(impact.pairs.length, 1);
  const ifLoc = findNodeLocation(f2.ast, ifNode.id);
  ifLoc.list.splice(ifLoc.index, 1);
  enforceMemoryPairIntegrity(p2, f2);
  assert.equal(p2.memoryPairs.length, 0);
  assert.doesNotMatch(generateC(f2.ast).code, /malloc|free/);

  // 3) VarDecl.init を malloc 以外に変更 -> 対応 free が自動削除される
  const p3 = new ProjectModel();
  p3.files = [];
  p3.memoryMode = 'auto';
  const f3 = p3.addFile('src/m3.c', `#include <stdlib.h>\nint h(void) { return 0; }\n`);
  parseAllProjectFiles(p3);
  const fn3 = f3.ast.items.find((it) => it.kind === 'FunctionDef');
  const { node: alloc3 } = addAlloc(p3, f3, fn3, 'mem_malloc', fn3.body.statements, 0);
  alloc3.init = { id: 'lit_null', kind: 'Identifier', name: 'NULL' };
  enforceMemoryPairIntegrity(p3, f3);
  assert.equal(p3.memoryPairs.length, 0);
  assert.doesNotMatch(generateC(f3.ast).code, /free\(/);

  // 4) Cテキスト編集で free(buf); を消す -> syncFromText + enforceMemoryPairIntegrity で malloc も消える
  const p4 = new ProjectModel();
  p4.files = [];
  p4.memoryMode = 'auto';
  const f4 = p4.addFile('src/m4.c', `#include <stdlib.h>\nint k(void) { return 0; }\n`);
  parseAllProjectFiles(p4);
  const fn4 = f4.ast.items.find((it) => it.kind === 'FunctionDef');
  addAlloc(p4, f4, fn4, 'mem_malloc', fn4.body.statements, 0);
  const withPair = syncFromAst(p4, f4.id).code;
  const withoutFree = withPair.replace(/^\s*free\(buf\);\s*$/m, '');
  const syncRes = syncFromText(p4, f4.id, withoutFree);
  assert.equal(syncRes.ok, true);
  enforceMemoryPairIntegrity(p4, f4);
  assert.equal(p4.memoryPairs.length, 0);
  assert.doesNotMatch(generateC(f4.ast).code, /malloc|free/);

  // 5) Cテキスト編集で int *buf = malloc(...); を消す -> free(buf); も消える
  const p5 = new ProjectModel();
  p5.files = [];
  p5.memoryMode = 'auto';
  const f5 = p5.addFile('src/m5.c', `#include <stdlib.h>\nint q(void) { return 0; }\n`);
  parseAllProjectFiles(p5);
  const fn5 = f5.ast.items.find((it) => it.kind === 'FunctionDef');
  addAlloc(p5, f5, fn5, 'mem_malloc', fn5.body.statements, 0);
  const withPair5 = syncFromAst(p5, f5.id).code;
  const withoutMalloc = withPair5.replace(/^\s*int \*buf = .*;\s*$/m, '');
  const syncRes5 = syncFromText(p5, f5.id, withoutMalloc);
  assert.equal(syncRes5.ok, true);
  enforceMemoryPairIntegrity(p5, f5);
  assert.equal(p5.memoryPairs.length, 0);
  assert.doesNotMatch(generateC(f5.ast).code, /malloc|free/);
});

test('renameMemoryPairVariable と duplicateMemoryPair がリーク・二重解放ゼロで動作する', () => {
  const project = new ProjectModel();
  project.files = [];
  project.memoryMode = 'auto';
  const file = project.addFile('src/dup.c', `#include <stdlib.h>\nint main(void) { return 0; }\n`);
  parseAllProjectFiles(project);
  const fn = file.ast.items.find((it) => it.kind === 'FunctionDef');
  const { pair } = addAlloc(project, file, fn, 'mem_malloc', fn.body.statements, 0);

  renameMemoryPairVariable(project, file, pair.id, 'items');
  assert.equal(pair.variableName, 'items');
  const copied = duplicateMemoryPair(project, file, pair.id);
  assert.ok(copied);
  assert.equal(copied.variableName, 'items2');
  assert.equal(project.memoryPairs.length, 2);

  reconcileAllMemoryPairsInFile(project, file);
  const code = syncFromAst(project, file.id).code;
  assert.match(code, /free\(items\);/);
  assert.match(code, /free\(items2\);/);
  const diags = analyzeProjectSafety(project);
  assert.equal(diags.filter((d) => d.category === 'double_free' || d.category === 'leak').length, 0);

  // 片方のペア削除は他方へ影響しない
  removeMemoryPair(project, file, copied.id);
  assert.equal(project.memoryPairs.length, 1);
  assert.match(generateC(file.ast).code, /free\(items\);/);
  assert.doesNotMatch(generateC(file.ast).code, /items2/);
});

test('starter_multifile の既存 malloc/free が AST 無改変で自動ペア検出される', () => {
  const project = new ProjectModel();
  project.applyTemplate(getStarterTemplates()[0], { silent: true });
  parseAllProjectFiles(project);

  const numsPair = project.memoryPairs.find((mp) => mp.variableName === 'nums');
  assert.ok(numsPair, 'nums の malloc/free ペアが自動検出されること');
  assert.equal(numsPair.autoManaged, false, '既存コードの free 位置を勝手に動かさない');
  assert.equal(getPairFreeIds(numsPair).length, 1);
});
