/**
 * CBlocks 双方向同期エンジン & プロジェクト全体シンボルインデクサ
 * Block Editor ⇔ Internal AST ⇔ Text Editor
 * - 構文エラー時は入力中のCコードを絶対に破壊しない
 * - テキスト再パース時に既存の blockId / variableId / functionId / MemoryPair を可能な限り維持
 * - プロジェクト全体(.c / .h)の型・関数・マクロ・依存関係を解析
 */

import { parseC, scanTypedefNames } from '../parser/c-parser.js';
import { generateC } from '../codegen/c-generator.js';
import { walkAst, formatTypeSpec } from '../core/ast.js';
import { discoverMemoryPairsInProject } from '../memory/memory-manager.js';

/**
 * 既存ASTのノードキー -> id マップを構築（ID安定保持用）
 */
function nodeSignature(n) {
  switch (n.kind) {
    case 'FunctionDef': return `fnDef:${n.name}`;
    case 'FunctionDecl': return `fnDecl:${n.name}`;
    case 'StructDecl': return `struct:${n.tag || n.typedefName || ''}`;
    case 'UnionDecl': return `union:${n.tag || n.typedefName || ''}`;
    case 'EnumDecl': return `enum:${n.tag || n.typedefName || ''}`;
    case 'TypedefDecl': return `typedef:${n.name}`;
    case 'VarDecl': return `var:${n.name}`;
    case 'IncludeDirective': return `inc:${n.header}`;
    case 'DefineDirective': return `def:${n.name}`;
    case 'IncludeGuard': return `guard:${n.macro}`;
    case 'FreeStmt': return `free:${typeof n.target === 'string' ? n.target : ''}`;
    default: return null;
  }
}

/**
 * 旧ASTのIDを新ASTに引き継ぐリコンサイル処理
 */
export function reconcileAstIds(oldAst, newAst, memoryPairs = []) {
  if (!oldAst || !newAst) return newAst;

  const oldIds = new Map();
  const pushOld = (key, id) => {
    if (!key || !id) return;
    const list = oldIds.get(key) || [];
    list.push(id);
    oldIds.set(key, list);
  };

  walkAst(oldAst, (n) => {
    const sig = nodeSignature(n);
    if (sig) pushOld(sig, n.id);
  });

  const idRemap = new Map();
  const takeOld = (key) => {
    const list = oldIds.get(key);
    if (list && list.length > 0) return list.shift();
    return null;
  };

  walkAst(newAst, (n) => {
    const sig = nodeSignature(n);
    if (sig) {
      const matched = takeOld(sig);
      if (matched) {
        idRemap.set(n.id, matched);
        n.id = matched;
      }
    }
  });

  // MemoryPair 参照IDも同期
  for (const mp of memoryPairs) {
    if (idRemap.has(mp.allocationBlockId)) {
      mp.allocationBlockId = idRemap.get(mp.allocationBlockId);
    }
    if (mp.freeBlockId && idRemap.has(mp.freeBlockId)) {
      mp.freeBlockId = idRemap.get(mp.freeBlockId);
    }
    if (Array.isArray(mp.freeBlockIds)) {
      mp.freeBlockIds = mp.freeBlockIds.map((fid) => idRemap.get(fid) || fid);
    }
  }

  return newAst;
}

/**
 * プロジェクト全体の typedef・関数・構造体・マクロ・#include 依存関係を解析
 */
export function buildProjectSymbolIndex(project) {
  const typedefs = new Set();
  const functions = new Map();
  const structs = new Map();
  const enums = new Map();
  const macros = new Map();
  const includes = new Map();

  // 先に typedef を全ファイルから収集
  for (const f of project.files) {
    if (f.kind !== 'c' && f.kind !== 'h') continue;
    for (const t of scanTypedefNames(f.text)) typedefs.add(t);
  }

  for (const f of project.files) {
    if (!f.ast) continue;
    const fileIncludes = [];
    walkAst(f.ast, (n) => {
      if (n.kind === 'IncludeDirective') {
        fileIncludes.push({ header: n.header, isSystem: Boolean(n.isSystem) });
      } else if (n.kind === 'DefineDirective') {
        macros.set(n.name, { name: n.name, params: n.params, value: n.value, file: f.path });
      } else if (n.kind === 'FunctionDef' || n.kind === 'FunctionDecl') {
        const existing = functions.get(n.name);
        // 定義を宣言より優先して保持
        if (!existing || n.kind === 'FunctionDef') {
          functions.set(n.name, {
            id: n.id,
            name: n.name,
            returnType: formatTypeSpec(n.returnType),
            params: (n.params || []).map((p) => ({ name: p.name, type: formatTypeSpec(p.typeSpec) })),
            isVariadic: (n.params || []).some((p) => p.kind === 'Ellipsis'),
            file: f.path,
            defined: n.kind === 'FunctionDef',
          });
        }
      } else if (n.kind === 'StructDecl' || n.kind === 'UnionDecl') {
        const key = n.typedefName || n.tag;
        if (key) {
          if (n.isTypedef && n.typedefName) typedefs.add(n.typedefName);
          structs.set(key, {
            kind: n.kind === 'StructDecl' ? 'struct' : 'union',
            tag: n.tag,
            typedefName: n.typedefName,
            fields: (n.fields || []).filter((fl) => fl.name).map((fl) => ({
              name: fl.name,
              type: formatTypeSpec(fl.typeSpec),
            })),
            file: f.path,
          });
        }
      } else if (n.kind === 'EnumDecl') {
        const key = n.typedefName || n.tag;
        if (key) {
          if (n.isTypedef && n.typedefName) typedefs.add(n.typedefName);
          enums.set(key, {
            tag: n.tag,
            typedefName: n.typedefName,
            members: (n.members || []).map((m) => m.name),
            file: f.path,
          });
        }
      } else if (n.kind === 'TypedefDecl' && n.name) {
        typedefs.add(n.name);
      }
    });
    includes.set(f.path, fileIncludes);
  }

  return { typedefs, functions, structs, enums, macros, includes };
}

/**
 * プロジェクト内の全 .c / .h ファイルを再パースして AST を初期化・同期
 */
export function parseAllProjectFiles(project) {
  const knownTypedefs = new Set();
  for (const f of project.files) {
    if (f.kind === 'c' || f.kind === 'h') {
      for (const t of scanTypedefNames(f.text)) knownTypedefs.add(t);
    }
  }

  for (const f of project.files) {
    if (f.kind !== 'c' && f.kind !== 'h') continue;
    const res = parseC(f.text, {
      fileName: f.path,
      cStandard: project.cStandard,
      knownTypedefs,
    });
    f.parseDiagnostics = res.diagnostics;
    const hasError = res.diagnostics.some((d) => d.severity === 'error');
    if (!hasError) {
      f.ast = reconcileAstIds(f.ast, res.ast, project.memoryPairs);
      f.lastValidText = f.text;
      f.syncState = 'synced';
    } else {
      // 解析失敗時も元のテキストを破壊せず保持
      f.syncState = 'parse_error';
    }
  }

  discoverMemoryPairsInProject(project);
  return buildProjectSymbolIndex(project);
}

/**
 * Text Editor -> Internal AST 同期
 * 構文エラー時はテキストをそのまま保持し、ブロックを壊さない
 */
export function syncFromText(project, fileId, newText) {
  const file = project.getFileById(fileId);
  if (!file) return { ok: false, diagnostics: [] };

  file.text = newText;
  file.dirty = true;

  const knownTypedefs = new Set();
  for (const f of project.files) {
    if (f.kind === 'c' || f.kind === 'h') {
      for (const t of scanTypedefNames(f.text)) knownTypedefs.add(t);
    }
  }

  const res = parseC(newText, {
    fileName: file.path,
    cStandard: project.cStandard,
    knownTypedefs,
  });

  file.parseDiagnostics = res.diagnostics;
  const hasError = res.diagnostics.some((d) => d.severity === 'error');
  if (hasError) {
    file.syncState = 'parse_error';
    project.emit('sync:updated', { origin: 'text', fileId, syncState: 'parse_error', diagnostics: res.diagnostics });
    return { ok: false, diagnostics: res.diagnostics };
  }

  file.ast = reconcileAstIds(file.ast, res.ast, project.memoryPairs);
  file.lastValidText = newText;
  file.syncState = 'synced';

  const gen = generateC(file.ast);
  project.emit('sync:updated', {
    origin: 'text',
    fileId,
    syncState: 'synced',
    diagnostics: [],
    sourceMap: gen,
  });
  return { ok: true, diagnostics: [], ast: file.ast, sourceMap: gen };
}

/**
 * Block Editor / Internal AST -> Text Editor 同期
 */
export function syncFromAst(project, fileId) {
  const file = project.getFileById(fileId);
  if (!file) return { ok: false };

  const gen = generateC(file.ast);
  file.text = gen.code;
  file.lastValidText = gen.code;
  file.parseDiagnostics = [];
  file.syncState = 'synced';
  file.dirty = true;

  project.emit('sync:updated', {
    origin: 'blocks',
    fileId,
    syncState: 'synced',
    code: gen.code,
    sourceMap: gen,
  });
  return { ok: true, code: gen.code, sourceMap: gen };
}
