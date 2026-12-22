/**
 * Phase 7 テスト: セキュアZIP保存・復元、Python zipfile 互換性、
 * 危険パス/スクリプト拒否、ターゲット別ビルドファイル生成、GitHub Actions YAML
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';

import { ProjectModel } from '../src/core/project-model.js';
import { ensureStarterAssets } from '../src/assets/asset-store.js';
import { parseAllProjectFiles } from '../src/sync/bidirectional-sync.js';
import { registerMemoryPairForAlloc } from '../src/memory/memory-manager.js';
import { ExtensionRegistry } from '../src/extensions/extension-registry.js';
import {
  buildZipArchive,
  exportProjectToZip,
  importProjectFromZip,
  readZipArchiveSecure,
} from '../src/zip/project-zip.js';
import {
  generateMakefile,
  generateCMakeLists,
  generateLinkerScript,
} from '../src/build/targets.js';
import { generateGitHubWorkflowYaml } from '../src/build/github-actions.js';

test('プロジェクトのZIPエクスポート→インポート往復でファイル・AST・MemoryPair・Assets・設定が完全復元される', async () => {
  const project = new ProjectModel();
  project.name = 'RoundTripTest';
  project.cStandard = 'c23';
  project.target = 'native';
  project.memoryMode = 'auto';
  project.palette.customSwatches.push('#123456');
  ensureStarterAssets(project);
  parseAllProjectFiles(project);

  // MemoryPair を1件作成
  const mainFile = project.getFileByPath('src/main.c');
  const mainFn = mainFile.ast.items.find((n) => n.kind === 'FunctionDef' && n.name === 'main');
  const allocNode = mainFn.body.statements.find((s) => s.kind === 'VarDecl' && s.name === 'nums');
  assert.ok(allocNode);
  const pair = registerMemoryPairForAlloc(project, mainFn, allocNode, 'malloc');
  assert.ok(pair);

  const extReg = new ExtensionRegistry();
  const zipBytes = await exportProjectToZip(project, extReg);
  assert.ok(zipBytes.byteLength > 200);

  // Python 標準 zipfile で CRC / 構造互換性を検証
  const pyOut = execFileSync(
    'python',
    ['-c', 'import sys, io, zipfile; z = zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())); assert z.testzip() is None; print("\\n".join(z.namelist()))'],
    { input: Buffer.from(zipBytes), encoding: 'utf-8' }
  );
  assert.match(pyOut, /project\.cblocks/);
  assert.match(pyOut, /src\/main\.c/);
  assert.match(pyOut, /include\/calc\.h/);
  assert.match(pyOut, /build\/Makefile/);
  assert.match(pyOut, /\.github\/workflows\/cblocks-build\.yml/);

  // 復元
  const { snapshot, quarantined } = await importProjectFromZip(zipBytes);
  assert.equal(quarantined.length, 0);
  assert.equal(snapshot.name, 'RoundTripTest');
  assert.equal(snapshot.cStandard, 'c23');
  assert.equal(snapshot.target, 'native');
  assert.equal(snapshot.memoryMode, 'auto');
  assert.equal(snapshot.files.length, project.files.length);
  assert.equal(snapshot.files.find((f) => f.path === 'src/main.c').ast.items[0].id, mainFile.ast.items[0].id);
  assert.equal(snapshot.memoryPairs.length, 1);
  assert.equal(snapshot.memoryPairs[0].id, pair.id);
  assert.ok(snapshot.assets.some((a) => a.id === 'ast_img_star'));
  assert.ok(snapshot.palette.customSwatches.includes('#123456'));
});

test('パストラバーサルを含む悪意あるZIPは拒否される', async () => {
  for (const badPath of ['../../evil.c', '/etc/passwd', 'C:\\evil.c', 'src/ok\0.c']) {
    const zip = await buildZipArchive([{ path: badPath, bytes: 'int x;' }]);
    await assert.rejects(() => readZipArchiveSecure(zip), /危険なパス/);
  }
});

test('ZIP内の危険なスクリプトや実行ファイルは隔離され読み込まれない', async () => {
  const zip = await buildZipArchive([
    { path: 'proj/src/main.c', bytes: 'int main(void){return 0;}' },
    { path: 'proj/evil.js', bytes: 'console.log("pwn")' },
    { path: 'proj/run.bat', bytes: '@echo off' },
    { path: 'proj/payload.ps1', bytes: 'Write-Host hi' },
  ]);
  const res = await readZipArchiveSecure(zip);
  assert.equal(res.entries.length, 1);
  assert.equal(res.entries[0].path, 'proj/src/main.c');
  assert.deepEqual(res.quarantined.sort(), ['proj/evil.js', 'proj/payload.ps1', 'proj/run.bat']);
});

test('ターゲット別ビルドファイル (Makefile / CMake / linker.ld / GitHub Actions YAML) が生成される', () => {
  const project = new ProjectModel();
  const extReg = new ExtensionRegistry();

  project.target = 'native';
  project.cStandard = 'c17';
  const mkNative = generateMakefile(project, extReg);
  assert.match(mkNative, /-std=c17/);
  assert.match(mkNative, /src\/main\.c/);
  assert.match(mkNative, /-lm/);

  const cmake = generateCMakeLists(project, extReg);
  assert.match(cmake, /set\(CMAKE_C_STANDARD 17\)/);

  project.target = 'freestanding';
  const mkFree = generateMakefile(project, extReg);
  assert.match(mkFree, /-ffreestanding -nostdlib/);
  assert.match(generateLinkerScript(), /ENTRY\(kmain\)/);

  const yaml = generateGitHubWorkflowYaml(project);
  assert.match(yaml, /workflow_dispatch/);
  assert.match(yaml, /build-linux:/);
  assert.match(yaml, /build-windows:/);
  assert.doesNotMatch(yaml, /ghp_|github_pat_/);
});
