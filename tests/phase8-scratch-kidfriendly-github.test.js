/**
 * Phase 8 テスト: やさしい表示(箱と矢印)用語チェック、C言語モード切替、
 * GitHub URL正規化・引用コメント生成、新スターター & 名作引用ギャラリー4作品のWASM実行検証
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { BLOCK_CATALOG, describeAstBlock } from '../src/blocks/catalog.js';
import { getStarterTemplates } from '../src/core/project-model.js';
import { normalizeGitHubRawUrl, prependCitationComment, CURATED_C_REFERENCES } from '../src/github/code-importer.js';
import { compileCProjectToWasm, WASM_MEMORY_LAYOUT } from '../src/compiler/wasm-emitter.js';
import { createCBlocksWasmRuntime } from '../src/runtime/wasm-worker.js';

test('やさしい表示モードのポインタ・メモリブロックは「アドレス」等の専門用語を表面に出さない', () => {
  const ids = ['ptr_decl', 'ptr_deref_read', 'ptr_deref_write', 'ptr_addr', 'ptr_arith', 'mem_malloc', 'mem_free'];
  for (const id of ids) {
    const tpl = BLOCK_CATALOG.find((b) => b.id === id);
    assert.ok(tpl, `${id} が見つかりません`);
    assert.doesNotMatch(tpl.title, /アドレス|間接参照|デリファレンス|ヒープ|アロケーション|プロトタイプ/, `${id} title`);
    assert.doesNotMatch(tpl.description, /アドレス|間接参照|デリファレンス|ヒープ|アロケーション|プロトタイプ/, `${id} description`);

    const easyInfo = describeAstBlock(tpl.create(), 'easy');
    assert.doesNotMatch(easyInfo.title, /アドレス|間接参照|デリファレンス|ヒープ/, `${id} easy AST title`);
    assert.doesNotMatch(easyInfo.description, /アドレス|間接参照|デリファレンス|ヒープ/, `${id} easy AST desc`);

    const proInfo = describeAstBlock(tpl.create(), 'pro');
    assert.ok(proInfo.title.length > 0);
  }

  const ptrDeclNode = BLOCK_CATALOG.find((b) => b.id === 'ptr_decl').create();
  assert.match(describeAstBlock(ptrDeclNode, 'easy').title, /矢印/);
  assert.match(describeAstBlock(ptrDeclNode, 'pro').title, /ポインタ/);
});

test('GitHub URL正規化と引用コメント付与・不正ホスト拒否が動作する', () => {
  const r1 = normalizeGitHubRawUrl('https://github.com/torvalds/linux/blob/master/kernel/sched/core.c');
  assert.equal(r1.rawUrl, 'https://raw.githubusercontent.com/torvalds/linux/master/kernel/sched/core.c');
  assert.equal(r1.fileName, 'core.c');

  const r2 = normalizeGitHubRawUrl('https://gist.github.com/alice/1234567890abcdef');
  assert.equal(r2.rawUrl, 'https://gist.githubusercontent.com/alice/1234567890abcdef/raw');

  assert.throws(() => normalizeGitHubRawUrl('http://github.com/a/b/blob/main/x.c'), /https/);
  assert.throws(() => normalizeGitHubRawUrl('https://evil.example.com/a/b/x.c'), /GitHub/);

  const cited = prependCitationComment('int main(void){return 0;}', r1.sourceUrl, 'Demo', 'MIT');
  assert.match(cited, /引用元 \(Source\): https:\/\/github\.com\/torvalds\/linux/);
  assert.match(cited, /ライセンス: MIT/);
});

test('矢印テンプレート(starter_pointer_arrow)がWASMで実動作する', async () => {
  const tpl = getStarterTemplates().find((t) => t.id === 'starter_pointer_arrow');
  assert.ok(tpl);
  const files = tpl.files.map((f) => ({ path: f.path, kind: 'c', text: f.text }));
  const compiled = compileCProjectToWasm(files, { cStandard: 'c17', target: 'wasm', enabledExtensions: tpl.enabledExtensions });
  assert.equal(compiled.ok, true, JSON.stringify(compiled.diagnostics));
  assert.equal(WebAssembly.validate(compiled.wasm), true);

  let stdout = '';
  const frames = [];
  const memory = new WebAssembly.Memory({ initial: WASM_MEMORY_LAYOUT.INITIAL_PAGES, maximum: 64 });
  const rt = createCBlocksWasmRuntime(memory, {
    onStdout: (s) => { stdout += s; },
    onFlushFrame: (c) => frames.push(c),
  });
  const { instance } = await WebAssembly.instantiate(compiled.wasm, { env: rt.env });
  rt.setInstance(instance);
  assert.equal(instance.exports.main(), 0);
  assert.match(stdout, /へんしん前: hp の箱 = 30/);
  assert.match(stdout, /矢印で \+50 したあと: hp の箱 = 80/);
  assert.ok(frames.length >= 1);
});

test('GitHub引用ギャラリーの全4作品がWASMでコンパイル・実行成功する', async () => {
  assert.equal(CURATED_C_REFERENCES.length, 4);
  for (const ref of CURATED_C_REFERENCES) {
    const compiled = compileCProjectToWasm(
      [{ path: ref.fileName, kind: 'c', text: ref.code }],
      { cStandard: 'c17', target: 'wasm', enabledExtensions: ref.enabledExtensions }
    );
    assert.equal(compiled.ok, true, `${ref.id} コンパイル失敗: ${JSON.stringify(compiled.diagnostics)}`);
    assert.equal(WebAssembly.validate(compiled.wasm), true, `${ref.id} WASM検証失敗`);

    let stdout = '';
    const frames = [];
    const memory = new WebAssembly.Memory({ initial: WASM_MEMORY_LAYOUT.INITIAL_PAGES, maximum: 64 });
    const rt = createCBlocksWasmRuntime(memory, {
      onStdout: (s) => { stdout += s; },
      onFlushFrame: (c) => frames.push(c),
      onNextFrameWait: () => frames.length < 3,
    });
    const { instance } = await WebAssembly.instantiate(compiled.wasm, { env: rt.env });
    rt.setInstance(instance);
    assert.equal(instance.exports.main(), 0, `${ref.id} 終了コードエラー`);
    assert.ok(frames.length >= 1, `${ref.id} フレーム描画なし`);
    if (ref.id === 'ref_linked_train') {
      assert.match(stdout, /1両目の車両: お客さん 12 人/);
      assert.match(stdout, /合計のお客さん: 45 人/);
    }
  }
});
