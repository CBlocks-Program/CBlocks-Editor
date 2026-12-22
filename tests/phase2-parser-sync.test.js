/**
 * Phase 2 テスト: AST <-> C 双方向同期・.h解析・Raw C保持・構文エラー診断・ID維持
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { parseC } from '../src/parser/c-parser.js';
import { generateC } from '../src/codegen/c-generator.js';
import { ProjectModel } from '../src/core/project-model.js';
import { parseAllProjectFiles, syncFromText, syncFromAst } from '../src/sync/bidirectional-sync.js';

test('ヘッダーファイルのインクルードガード・typedef struct・関数プロトタイプを解析し往復できる', () => {
  const header = `#ifndef PLAYER_H
#define PLAYER_H

#define MAX_HP 100

typedef struct {
    int x;
    int y;
    int hp;
} Player;

void move_player(Player *p, int dx, int dy);

#endif
`;
  const parsed = parseC(header, { fileName: 'include/player.h' });
  assert.equal(parsed.diagnostics.filter((d) => d.severity === 'error').length, 0);
  assert.equal(parsed.ast.items[0].kind, 'IncludeGuard');
  assert.equal(parsed.ast.items[0].macro, 'PLAYER_H');
  assert.ok(parsed.typedefs.has('Player'));

  const gen = generateC(parsed.ast);
  assert.match(gen.code, /#ifndef PLAYER_H/);
  assert.match(gen.code, /typedef struct/);
  assert.match(gen.code, /void move_player\(Player \*p, int dx, int dy\);/);
  assert.ok(gen.lineToBlockId.size > 0);
});

test('inline assembly など未対応構文は Raw C として無損失保持される', () => {
  const code = `int main(void) {
    __asm__ volatile("nop");
    return 0;
}
`;
  const parsed = parseC(code, { fileName: 'src/low.c' });
  assert.equal(parsed.diagnostics.length, 0);
  const stmts = parsed.ast.items[0].body.statements;
  assert.equal(stmts[0].kind, 'RawStmt');
  assert.equal(stmts[0].isInlineAsm, true);
  assert.match(stmts[0].code, /__asm__ volatile\("nop"\)/);

  const regen = generateC(parsed.ast);
  assert.match(regen.code, /__asm__ volatile\("nop"\);/);
});

test('構文エラー時はファイル名・行・列・ヒント付き診断を返し入力テキストを破壊しない', () => {
  const project = new ProjectModel();
  parseAllProjectFiles(project);
  const main = project.getFileByPath('src/main.c');
  const prevFnId = main.ast.items.find((n) => n.kind === 'FunctionDef')?.id;
  assert.ok(prevFnId);

  const broken = `int main(void) {\n    int x = 10\n    return x;\n}\n`;
  const res = syncFromText(project, main.id, broken);
  assert.equal(res.ok, false);
  assert.equal(main.syncState, 'parse_error');
  assert.equal(main.text, broken, '入力中のコードを保持すること');
  assert.ok(res.diagnostics.length >= 1);
  assert.equal(res.diagnostics[0].fileName, 'src/main.c');
  assert.ok(res.diagnostics[0].line >= 2);
  assert.ok(res.diagnostics[0].column >= 1);
  assert.ok(res.diagnostics[0].hint.length > 0);

  // 修正後は正常同期し、main関数の内部IDも維持される
  const fixed = `int main(void) {\n    int x = 10;\n    return x;\n}\n`;
  const res2 = syncFromText(project, main.id, fixed);
  assert.equal(res2.ok, true);
  assert.equal(main.syncState, 'synced');
  const afterFnId = main.ast.items.find((n) => n.kind === 'FunctionDef')?.id;
  assert.equal(afterFnId, prevFnId, '双方向同期後もFunctionDef IDを維持すること');
});

test('複数ファイル(.h -> .c)の typedef と AST -> C 同期が連携する', () => {
  const project = new ProjectModel();
  const sym = parseAllProjectFiles(project);
  assert.ok(sym.typedefs.has('Player'));
  assert.ok(sym.functions.has('add_numbers'));
  assert.ok(sym.functions.has('calc_total_score'));

  const calc = project.getFileByPath('src/calc.c');
  const out = syncFromAst(project, calc.id);
  assert.equal(out.ok, true);
  assert.match(out.code, /Player \*p/);
});

test('safe realloc ノードは失敗時に元ポインタを保護する一時ポインタ展開になる', () => {
  const ast = {
    kind: 'TranslationUnit',
    items: [
      {
        kind: 'FunctionDef',
        id: 'fn_1',
        name: 'main',
        returnType: { base: 'int', pointerDepth: 0 },
        params: [],
        body: {
          kind: 'BlockStmt',
          id: 'blk_b',
          statements: [
            { kind: 'ReallocStmt', id: 'blk_r', varName: 'buf', sizeExpr: { kind: 'Literal', raw: '64', value: 64 } },
          ],
        },
      },
    ],
  };
  const { code } = generateC(ast);
  assert.match(code, /void \*_tmp_buf = realloc\(buf, 64\);/);
  assert.match(code, /if \(_tmp_buf != NULL\)/);
  assert.match(code, /buf = _tmp_buf;/);
});
