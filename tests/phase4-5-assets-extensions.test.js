/**
 * Phase 4 & 5 テスト: Assets ID安定性・カラー変換・拡張機能マニフェスト検証・描画＆入力コード生成
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { ProjectModel } from '../src/core/project-model.js';
import { ensureStarterAssets, renameAsset, detectAssetKind } from '../src/assets/asset-store.js';
import { ExtensionRegistry, validateExtensionManifest } from '../src/extensions/extension-registry.js';
import { parseColorString, rgbaToHex, rgbToHsv, hsvToRgb } from '../src/ui/color-palette.js';
import { BLOCK_CATALOG } from '../src/blocks/catalog.js';
import { generateC } from '../src/codegen/c-generator.js';
import { createTranslationUnit } from '../src/core/ast.js';

test('アセットは名前変更しても内部IDが維持されブロック参照が壊れない', () => {
  const project = new ProjectModel();
  ensureStarterAssets(project);
  const star = project.assets.find((a) => a.id === 'ast_img_star');
  assert.ok(star);
  assert.equal(detectAssetKind('hero.png'), 'image');
  assert.equal(detectAssetKind('myfont.woff2'), 'font');
  assert.equal(detectAssetKind('bgm.ogg'), 'audio');
  assert.equal(detectAssetKind('intro.webm'), 'video');

  renameAsset(project, 'ast_img_star', 'プレイヤーの星.svg');
  const after = project.assets.find((a) => a.id === 'ast_img_star');
  assert.equal(after.name, 'プレイヤーの星.svg');
  assert.equal(after.id, 'ast_img_star');
});

test('カラーパレットのHEX/RGBA/HSV相互変換が正確', () => {
  const c = parseColorString('#38bdf8');
  assert.deepEqual(c, { r: 56, g: 189, b: 248, a: 255 });
  assert.equal(rgbaToHex(c), '#38bdf8');
  const hsv = rgbToHsv(c);
  const back = hsvToRgb(hsv);
  assert.ok(Math.abs(back.r - c.r) <= 1);
  assert.ok(Math.abs(back.g - c.g) <= 1);
  assert.ok(Math.abs(back.b - c.b) <= 1);

  const cAlpha = parseColorString('rgba(10, 20, 30, 0.5)');
  assert.equal(cAlpha.r, 10);
  assert.equal(cAlpha.a, 128);
});

test('拡張機能レジストリが依存関係を解決し危険なマニフェストを拒否する', () => {
  const reg = new ExtensionRegistry();
  const project = new ProjectModel();
  project.enabledExtensions = [];

  reg.toggle(project, 'ext.input', true);
  assert.ok(project.enabledExtensions.includes('ext.input'));
  assert.ok(project.enabledExtensions.includes('ext.graphics'), 'ext.input の依存先 ext.graphics が自動有効化される');

  const bad1 = validateExtensionManifest({ id: 'bad.ext', name: 'Bad', version: '1.0.0', script: 'alert(1)' });
  assert.equal(bad1.valid, false);
  const bad2 = validateExtensionManifest({ id: 'bad2', name: 'Bad2', version: '1.0.0', compilerFlags: ['-fplugin=evil.so'] });
  assert.equal(bad2.valid, false);

  const ok = validateExtensionManifest({ id: 'my.custom', name: 'Custom', version: '1.0.0', targets: ['wasm'], headers: ['custom.h'] });
  assert.equal(ok.valid, true);
});

test('画像スタンプ・カスタムフォント文字・マウス/キーボードイベントブロックがCコードへ展開される', () => {
  const stamp = BLOCK_CATALOG.find((b) => b.id === 'gfx_stamp').create();
  const text = BLOCK_CATALOG.find((b) => b.id === 'gfx_text').create();
  const mmove = BLOCK_CATALOG.find((b) => b.id === 'evt_mouse_move').create();
  const kdown = BLOCK_CATALOG.find((b) => b.id === 'evt_key_down').create();
  const tu = createTranslationUnit([mmove, kdown, { kind: 'FunctionDef', id: 'fn_m', name: 'main', returnType: { base: 'int' }, params: [], body: { kind: 'BlockStmt', id: 'b', statements: [stamp, text] } }]);

  const { code } = generateC(tu);
  assert.match(code, /void on_mouse_move\(int mouse_x, int mouse_y\)/);
  assert.match(code, /void on_key_down\(int key_code\)/);
  assert.match(code, /cblocks_draw_image_stamp\("ast_img_star"/);
  assert.match(code, /cblocks_draw_text_ex\("こんにちは CBlocks!"/);
});
