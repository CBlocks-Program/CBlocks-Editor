/**
 * Phase 1 テスト: プロジェクトモデル・複数ファイル(.c/.h)・フォルダ管理・ID安定性・Undo/Redo
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { ProjectModel, getStarterTemplates } from '../src/core/project-model.js';
import { createTranslationUnit, node, findNodeById, cloneAst } from '../src/core/ast.js';

test('スタータープロジェクトは複数ファイル(.c / .h)を持つ', () => {
  const model = new ProjectModel();
  assert.ok(model.files.length >= 3);
  assert.ok(model.getFileByPath('include/calc.h'));
  assert.ok(model.getFileByPath('src/calc.c'));
  assert.ok(model.getFileByPath('src/main.c'));
  assert.equal(model.getFileByPath('include/calc.h').kind, 'h');
  assert.equal(model.getFileByPath('src/main.c').kind, 'c');
});

test('ファイル追加・フォルダ追加・リネーム・複製・削除とUndo/Redoが動作する', () => {
  const model = new ProjectModel();
  const initialCount = model.files.length;

  model.addFolder('src/engine');
  assert.ok(model.folders.includes('src/engine'));

  const added = model.addFile('src/engine/physics.c', 'int gravity(void) { return 10; }\n');
  assert.equal(model.files.length, initialCount + 1);
  assert.equal(added.folder, 'src/engine');
  assert.equal(added.name, 'physics.c');

  const originalId = added.id;
  model.renameFile(added.id, 'src/engine/motion.c');
  assert.equal(model.getFileById(originalId).path, 'src/engine/motion.c');

  const copy = model.duplicateFile(originalId);
  assert.notEqual(copy.id, originalId);
  assert.match(copy.name, /motion_copy\.c/);
  assert.equal(model.files.length, initialCount + 2);

  model.deleteFile(copy.id);
  assert.equal(model.files.length, initialCount + 1);

  assert.equal(model.undo(), true);
  assert.equal(model.files.length, initialCount + 2);

  assert.equal(model.redo(), true);
  assert.equal(model.files.length, initialCount + 1);
});

test('重複パスでのファイル作成は拒否される', () => {
  const model = new ProjectModel();
  assert.throws(() => model.addFile('src/main.c', ''), /既に存在/);
});

test('ASTノードのIDは安定保持・複製時再発番できる', () => {
  const fn = node('FunctionDef', {
    name: 'demo',
    body: node('BlockStmt', { statements: [node('ReturnStmt', { value: node('Literal', { raw: '0', value: 0 }) })] }),
  });
  const tu = createTranslationUnit([fn]);
  assert.ok(findNodeById(tu, fn.id));

  const kept = cloneAst(tu, false);
  assert.equal(kept.items[0].id, fn.id);

  const regen = cloneAst(tu, true);
  assert.notEqual(regen.items[0].id, fn.id);
});

test('テンプレートが全3種類以上読み込める', () => {
  const templates = getStarterTemplates();
  assert.ok(templates.length >= 3);
  const model = new ProjectModel();
  model.applyTemplate(templates[1]);
  assert.equal(model.name, templates[1].name);
  assert.ok(model.getActiveFile().text.includes('cblocks_window_open'));
});
