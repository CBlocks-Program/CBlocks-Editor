/**
 * CBlocks 内部メモリ管理・MemoryPair エンジン
 * - malloc / calloc ブロック追加時、対応する free ブロックを自動生成し内部IDでペア管理
 * - レキシカルスコープ（関数 / if / for / while / switch / {}）と
 *   return / break / continue / goto / 所有権移動を考慮して解放位置を配置
 * - どちらか一方（malloc/calloc または free）が消えた場合、もう片方も自動連動削除
 * - 既存コードの malloc/free 自動検出（AST無改変）、名前変更連動、安全複製
 * - 自動管理 (auto) / 補助管理 (assisted) / 手動管理 (manual) の3モード対応
 */

import { createId } from '../core/ids.js';
import { node, cloneAst, walkAst, findNodeById, findNodeLocation, collectVariableReferences } from '../core/ast.js';

/**
 * 初期化式が malloc / calloc / realloc 呼び出しかどうか判定
 * @param {object} expr
 * @returns {'malloc' | 'calloc' | 'realloc' | null}
 */
export function detectAllocType(expr) {
  if (!expr) return null;
  if (expr.kind === 'CastExpr') return detectAllocType(expr.expr);
  if (expr.kind === 'CallExpr' && expr.callee?.kind === 'Identifier') {
    const name = expr.callee.name;
    if (name === 'malloc' || name === 'calloc' || name === 'realloc') return name;
  }
  return null;
}

/**
 * ノードが動的メモリ確保文 (malloc / calloc の VarDecl または単純代入) か判定
 * @param {object} n
 * @returns {'malloc' | 'calloc' | null}
 */
export function isAllocNode(n) {
  if (!n) return null;
  if (n.kind === 'VarDecl') {
    const t = detectAllocType(n.init);
    return t === 'malloc' || t === 'calloc' ? t : null;
  }
  if (
    n.kind === 'ExprStmt' &&
    n.expr?.kind === 'AssignExpr' &&
    n.expr.op === '=' &&
    n.expr.target?.kind === 'Identifier'
  ) {
    const t = detectAllocType(n.expr.value);
    return t === 'malloc' || t === 'calloc' ? t : null;
  }
  return null;
}

/**
 * 確保ノードから対象ポインタ変数名を取得
 */
export function getAllocVarName(n) {
  if (!n) return '';
  if (n.kind === 'VarDecl') return n.name || '';
  if (n.kind === 'ExprStmt' && n.expr?.kind === 'AssignExpr' && n.expr.target?.kind === 'Identifier') {
    return n.expr.target.name || '';
  }
  return '';
}

/**
 * 確保ノードの対象ポインタ変数名を更新
 */
export function setAllocVarName(n, newName) {
  const clean = (newName || '').trim();
  if (!n || !clean) return false;
  if (n.kind === 'VarDecl') {
    n.name = clean;
    return true;
  }
  if (n.kind === 'ExprStmt' && n.expr?.kind === 'AssignExpr' && n.expr.target?.kind === 'Identifier') {
    n.expr.target.name = clean;
    return true;
  }
  return false;
}

/**
 * 関数内の既存変数名と衝突しないユニークな変数名を生成 (buf, buf2, buf3...)
 */
export function chooseUniqueMemoryVarName(fnNode, fileAst = null, baseName = 'buf', project = null) {
  const used = new Set();
  const base = (baseName || 'buf').trim() || 'buf';

  if (fnNode) {
    for (const p of fnNode.params || []) {
      if (p.name) used.add(p.name);
    }
    walkAst(fnNode.body, (n) => {
      if (n.kind === 'VarDecl' && n.name) used.add(n.name);
    });
  }
  if (fileAst?.items) {
    for (const item of fileAst.items) {
      if (item.kind === 'VarDecl' && item.name) used.add(item.name);
    }
  }
  if (project?.memoryPairs) {
    for (const mp of project.memoryPairs) {
      if (!mp.variableName) continue;
      if (!fnNode || findNodeById(fnNode.body, mp.allocationBlockId)) {
        used.add(mp.variableName);
      }
    }
  }

  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}${n}`)) n++;
  return `${base}${n}`;
}

/**
 * 指定IDのノードを内包する FunctionDef を検索
 */
export function findEnclosingFunction(fileAst, targetId) {
  if (!fileAst || !targetId) return null;
  let found = null;
  for (const item of fileAst.items || []) {
    if (item.kind === 'FunctionDef' && item.body && findNodeById(item.body, targetId)) {
      found = item;
      break;
    }
  }
  return found;
}

/**
 * 確保ブロックが直接属する statements 配列（レキシカルスコープ）を検索
 */
function findAllocScope(fnNode, allocBlockId) {
  if (!fnNode?.body?.statements || !allocBlockId) return null;

  function searchList(list, owner, scopeKind) {
    if (!Array.isArray(list)) return null;
    for (const st of list) {
      if (st.id === allocBlockId) {
        return { list, owner, scopeKind };
      }
      if (st.kind === 'BlockStmt') {
        const hit = searchList(st.statements, st, 'block');
        if (hit) return hit;
      } else if (st.kind === 'IfStmt') {
        if (st.consequent?.statements) {
          const hit = searchList(st.consequent.statements, st.consequent, 'branch');
          if (hit) return hit;
        }
        if (st.alternate) {
          const hit = searchAlternate(st.alternate);
          if (hit) return hit;
        }
      } else if (st.kind === 'WhileStmt' || st.kind === 'DoWhileStmt' || st.kind === 'ForStmt') {
        if (st.body?.statements) {
          const hit = searchList(st.body.statements, st.body, 'loop');
          if (hit) return hit;
        }
      } else if (st.kind === 'SwitchStmt') {
        for (const c of st.cases || []) {
          const hit = searchList(c.statements, c, 'case');
          if (hit) return hit;
        }
      }
    }
    return null;
  }

  function searchAlternate(alt) {
    if (!alt) return null;
    if (alt.kind === 'BlockStmt') return searchList(alt.statements, alt, 'branch');
    if (alt.kind === 'IfStmt') {
      if (alt.consequent?.statements) {
        const hit = searchList(alt.consequent.statements, alt.consequent, 'branch');
        if (hit) return hit;
      }
      if (alt.alternate) return searchAlternate(alt.alternate);
    }
    return null;
  }

  return searchList(fnNode.body.statements, fnNode.body, 'function');
}

/**
 * 関数内に ptr の所有権移動 (return ptr; / *out = ptr; / global = ptr;) があるか判定
 */
export function detectOwnershipTransfer(fnNode, varName) {
  if (!fnNode || !varName) return { transferred: false, reason: '' };
  const localNames = new Set((fnNode.params || []).map((p) => p.name));
  const paramPtrNames = new Set(
    (fnNode.params || []).filter((p) => (p.typeSpec?.pointerDepth ?? 0) > 0).map((p) => p.name)
  );
  walkAst(fnNode.body, (n) => {
    if (n.kind === 'VarDecl' && n.name) localNames.add(n.name);
  });

  let transferred = false;
  let reason = '';

  walkAst(fnNode.body, (n) => {
    if (transferred) return;
    if (n.kind === 'ReturnStmt' && n.value?.kind === 'Identifier' && n.value.name === varName) {
      transferred = true;
      reason = `return ${varName}; により呼び出し元へ所有権が移動しています。`;
      return;
    }
    if (n.kind === 'AssignExpr' && n.value?.kind === 'Identifier' && n.value.name === varName) {
      if (
        n.target?.kind === 'UnaryExpr' &&
        n.target.op === '*' &&
        n.target.operand?.kind === 'Identifier' &&
        paramPtrNames.has(n.target.operand.name)
      ) {
        transferred = true;
        reason = `*${n.target.operand.name} = ${varName}; により出力引数へ所有権が移動しています。`;
      } else if (n.target?.kind === 'Identifier' && !localNames.has(n.target.name)) {
        transferred = true;
        reason = `${n.target.name} = ${varName}; によりグローバル変数へ所有権が移動しています。`;
      }
    }
  });

  return { transferred, reason };
}

/**
 * 既存の自動生成 free ブロックを関数から除去
 */
function stripManagedFrees(stmts, freeIds) {
  if (!Array.isArray(stmts) || freeIds.size === 0) return stmts;
  const out = [];
  for (const st of stmts) {
    if (st.kind === 'FreeStmt' && freeIds.has(st.id)) {
      continue;
    }
    if (st.kind === 'BlockStmt') {
      st.statements = stripManagedFrees(st.statements || [], freeIds);
    } else if (st.kind === 'IfStmt') {
      stripFromIf(st, freeIds);
    } else if (st.kind === 'WhileStmt' || st.kind === 'DoWhileStmt' || st.kind === 'ForStmt') {
      if (st.body?.statements) st.body.statements = stripManagedFrees(st.body.statements, freeIds);
    } else if (st.kind === 'SwitchStmt') {
      for (const c of st.cases || []) {
        c.statements = stripManagedFrees(c.statements || [], freeIds);
      }
    }
    out.push(st);
  }
  return out;
}

function stripFromIf(ifNode, freeIds) {
  if (ifNode.consequent?.statements) {
    ifNode.consequent.statements = stripManagedFrees(ifNode.consequent.statements, freeIds);
  }
  if (ifNode.alternate?.kind === 'BlockStmt') {
    ifNode.alternate.statements = stripManagedFrees(ifNode.alternate.statements || [], freeIds);
  } else if (ifNode.alternate?.kind === 'IfStmt') {
    stripFromIf(ifNode.alternate, freeIds);
  }
}

/**
 * ペアの tracked free IDs を重複なく取得
 */
export function getPairFreeIds(pair) {
  if (!pair) return [];
  const raw = Array.isArray(pair.freeBlockIds) ? pair.freeBlockIds : [];
  return [...new Set([...raw, pair.freeBlockId].filter(Boolean))];
}

/**
 * レキシカルスコープの出口（return / 外側break / 外側continue / goto / スコープ末尾）に free を配置
 */
function insertFreesAlongExits(stmts, varName, allocBlockId, state, createdFreeIds, reuseIds, pairMeta, isSubBranch = false) {
  const result = [];
  let terminated = false;

  const makeFree = () => {
    const reuseId = reuseIds.shift();
    const freeNode = node(
      'FreeStmt',
      {
        target: varName,
        setNullAfter: true,
        meta: {
          autoManaged: Boolean(pairMeta.autoManaged),
          pairAllocId: allocBlockId,
          pairId: pairMeta.pairId || '',
        },
      },
      reuseId
    );
    createdFreeIds.push(freeNode.id);
    return freeNode;
  };

  const recurseIf = (ifNode, baseState) => {
    if (ifNode.consequent?.statements) {
      ifNode.consequent.statements = insertFreesAlongExits(
        ifNode.consequent.statements,
        varName,
        allocBlockId,
        { ...baseState },
        createdFreeIds,
        reuseIds,
        pairMeta,
        true
      );
    }
    if (ifNode.alternate) {
      if (ifNode.alternate.kind === 'BlockStmt') {
        ifNode.alternate.statements = insertFreesAlongExits(
          ifNode.alternate.statements || [],
          varName,
          allocBlockId,
          { ...baseState },
          createdFreeIds,
          reuseIds,
          pairMeta,
          true
        );
      } else if (ifNode.alternate.kind === 'IfStmt') {
        recurseIf(ifNode.alternate, { ...baseState });
      }
    }
  };

  for (let i = 0; i < stmts.length; i++) {
    const st = stmts[i];

    if (st.id === allocBlockId) {
      state.seenAlloc = true;
      result.push(st);
      continue;
    }

    if (state.seenAlloc && !terminated) {
      if (st.kind === 'ReturnStmt') {
        const returningSelf = st.value?.kind === 'Identifier' && st.value.name === varName;
        if (!returningSelf) {
          result.push(makeFree());
        }
        result.push(st);
        terminated = true;
        continue;
      }
      if (st.kind === 'BreakStmt' && state.loopDepth === 0 && state.switchDepth === 0) {
        result.push(makeFree());
        result.push(st);
        terminated = true;
        continue;
      }
      if (st.kind === 'ContinueStmt' && state.loopDepth === 0) {
        result.push(makeFree());
        result.push(st);
        terminated = true;
        continue;
      }
      if (st.kind === 'GotoStmt') {
        result.push(makeFree());
        result.push(st);
        terminated = true;
        continue;
      }

      if (st.kind === 'IfStmt') {
        recurseIf(st, state);
      } else if (st.kind === 'SwitchStmt') {
        for (const c of st.cases || []) {
          c.statements = insertFreesAlongExits(
            c.statements || [],
            varName,
            allocBlockId,
            { ...state, switchDepth: state.switchDepth + 1 },
            createdFreeIds,
            reuseIds,
            pairMeta,
            true
          );
        }
      } else if (st.kind === 'WhileStmt' || st.kind === 'DoWhileStmt' || st.kind === 'ForStmt') {
        if (st.body?.statements) {
          st.body.statements = insertFreesAlongExits(
            st.body.statements,
            varName,
            allocBlockId,
            { ...state, loopDepth: state.loopDepth + 1 },
            createdFreeIds,
            reuseIds,
            pairMeta,
            true
          );
        }
      } else if (st.kind === 'BlockStmt') {
        st.statements = insertFreesAlongExits(
          st.statements || [],
          varName,
          allocBlockId,
          { ...state },
          createdFreeIds,
          reuseIds,
          pairMeta,
          true
        );
      }
    }

    result.push(st);
  }

  // スコープの直下末尾でフォールスルー可能なら free を追加
  if (!isSubBranch && state.seenAlloc && !terminated) {
    result.push(makeFree());
  }

  return result;
}

/**
 * 現在のASTから、その確保ノードに対して期待される free の個数を非破壊で試算
 */
function countExpectedFrees(fnNode, allocNode, varName, excludeFreeIds = new Set()) {
  const transfer = detectOwnershipTransfer(fnNode, varName);
  if (transfer.transferred) return 0;

  const fnClone = cloneAst(fnNode, false);
  if (excludeFreeIds.size > 0 && fnClone.body?.statements) {
    fnClone.body.statements = stripManagedFrees(fnClone.body.statements, excludeFreeIds);
  }
  const scope = findAllocScope(fnClone, allocNode.id);
  if (!scope) return 0;

  const created = [];
  insertFreesAlongExits(
    scope.list,
    varName,
    allocNode.id,
    { seenAlloc: false, loopDepth: 0, switchDepth: 0 },
    created,
    [],
    { autoManaged: true, pairId: '' },
    false
  );
  return created.length;
}

/**
 * 関数内に malloc/calloc ブロック用の MemoryPair を生成し、自動解放を配置
 */
export function registerMemoryPairForAlloc(project, fnNode, allocNode, allocType = null, opts = {}) {
  const varName = getAllocVarName(allocNode);
  const detected = allocType || isAllocNode(allocNode) || detectAllocType(allocNode?.init) || 'malloc';
  if (!fnNode || !allocNode || !varName) return null;

  const ownerFile = opts.file || (project.files || []).find((f) => f?.ast && findNodeById(f.ast, fnNode.id)) || null;
  const autoManaged = project.memoryMode === 'auto';
  const transfer = detectOwnershipTransfer(fnNode, varName);

  let pair = project.memoryPairs.find((mp) => mp.allocationBlockId === allocNode.id);
  if (!pair) {
    pair = {
      id: createId('mem'),
      fileId: ownerFile?.id || '',
      variableId: allocNode.id,
      variableName: varName,
      allocationBlockId: allocNode.id,
      freeBlockId: '',
      freeBlockIds: [],
      allocationType: detected,
      autoManaged,
      ownership: transfer.transferred ? 'transferred' : 'local',
      transferReason: transfer.reason || '',
    };
    project.memoryPairs.push(pair);
  } else {
    if (ownerFile?.id) pair.fileId = ownerFile.id;
    pair.variableName = varName;
    pair.allocationType = detected;
    pair.ownership = transfer.transferred ? 'transferred' : 'local';
    pair.transferReason = transfer.reason || '';
  }

  reconcileMemoryPairPlacement(project, fnNode, pair, {
    forceSpawnFree: pair.autoManaged || Boolean(opts.forceSpawnFree),
  });
  return pair;
}

/**
 * 単一 MemoryPair の free ブロック配置をレキシカルスコープ＆CFGに基づいて再配置
 */
export function reconcileMemoryPairPlacement(project, fnNode, pair, opts = {}) {
  if (!fnNode?.body?.statements || !pair) return;

  const oldFreeIdsList = getPairFreeIds(pair);
  const oldFreeIdsSet = new Set(oldFreeIdsList);

  const transfer = detectOwnershipTransfer(fnNode, pair.variableName);
  pair.ownership = transfer.transferred ? 'transferred' : 'local';
  pair.transferReason = transfer.reason || '';

  if (!pair.autoManaged && !opts.forceSpawnFree) {
    // 自動管理ではない場合は既存の free 位置を勝手に動かさず、生存IDのみ維持
    const surviving = oldFreeIdsList.filter((fid) => findNodeById(fnNode.body, fid)?.kind === 'FreeStmt');
    pair.freeBlockIds = surviving;
    pair.freeBlockId = surviving[0] || '';
    return;
  }

  fnNode.body.statements = stripManagedFrees(fnNode.body.statements, oldFreeIdsSet);

  if (transfer.transferred) {
    pair.freeBlockIds = [];
    pair.freeBlockId = '';
    return;
  }

  const scope = findAllocScope(fnNode, pair.allocationBlockId);
  if (!scope) {
    pair.freeBlockIds = [];
    pair.freeBlockId = '';
    return;
  }

  const createdFreeIds = [];
  const reuseIds = [...oldFreeIdsList];
  const nextList = insertFreesAlongExits(
    scope.list,
    pair.variableName,
    pair.allocationBlockId,
    { seenAlloc: false, loopDepth: 0, switchDepth: 0 },
    createdFreeIds,
    reuseIds,
    { autoManaged: pair.autoManaged, pairId: pair.id },
    false
  );

  // スコープの statements 配列参照を置き換え
  if (scope.owner.kind === 'BlockStmt' || scope.owner.kind === 'CaseClause') {
    scope.owner.statements = nextList;
  }

  pair.freeBlockIds = createdFreeIds;
  pair.freeBlockId = createdFreeIds[0] || '';
}

/**
 * ファイル内の全自動管理 MemoryPair の free 配置を最新状態に同期
 */
export function reconcileAllMemoryPairsInFile(project, file) {
  if (!file?.ast) return;
  for (const pair of project.memoryPairs) {
    if (pair.fileId && pair.fileId !== file.id) continue;
    if (!pair.autoManaged) continue;
    const fn = findEnclosingFunction(file.ast, pair.allocationBlockId);
    if (fn) {
      reconcileMemoryPairPlacement(project, fn, pair);
    }
  }
}

/**
 * 相互削除・整合性チェック
 * - malloc/calloc ブロックが消えた / 通常の代入に変わった -> 紐付く free ブロックをすべて削除
 * - 紐付く free ブロックが消えた -> 紐付く malloc/calloc ブロックも削除
 * ※必ず reconcileAllMemoryPairsInFile より前に呼び出すこと
 */
export function enforceMemoryPairIntegrity(project, file) {
  const removedPairs = [];
  if (!file?.ast) return { removedPairs };

  const snapshot = [...(project.memoryPairs || [])];
  for (const pair of snapshot) {
    if (pair.fileId && pair.fileId !== file.id) continue;

    const allocNode = findNodeById(file.ast, pair.allocationBlockId);
    // 1. malloc/calloc 側が削除された、または非確保式に書き換えられた
    if (!allocNode || !isAllocNode(allocNode)) {
      removeMemoryPair(project, file, pair.id);
      removedPairs.push({ pairId: pair.id, variableName: pair.variableName, reason: 'alloc_removed' });
      continue;
    }

    // 2. 変数名が直接書き換えられていた場合はペア側も追従
    const currentName = getAllocVarName(allocNode);
    if (currentName && currentName !== pair.variableName) {
      renameMemoryPairVariable(project, file, pair.id, currentName);
    }

    // 3. 関数外へ追い出された場合はペア削除
    const enclosingFn = findEnclosingFunction(file.ast, allocNode.id);
    if (!enclosingFn) {
      removeMemoryPair(project, file, pair.id);
      removedPairs.push({ pairId: pair.id, variableName: pair.variableName, reason: 'left_function' });
      continue;
    }

    // 4. 所有権移動チェック & free 側欠落チェック
    const transfer = detectOwnershipTransfer(enclosingFn, pair.variableName);
    const trackedFrees = getPairFreeIds(pair);
    const survivingFrees = trackedFrees.filter((fid) => findNodeById(file.ast, fid)?.kind === 'FreeStmt');

    if (!transfer.transferred && trackedFrees.length > 0) {
      if (survivingFrees.length === 0) {
        // 紐付く free がすべて消えた -> malloc も削除
        removeMemoryPair(project, file, pair.id);
        removedPairs.push({ pairId: pair.id, variableName: pair.variableName, reason: 'free_removed' });
      } else if (survivingFrees.length < trackedFrees.length) {
        if (!pair.autoManaged) {
          removeMemoryPair(project, file, pair.id);
          removedPairs.push({ pairId: pair.id, variableName: pair.variableName, reason: 'free_removed' });
        } else {
          // 自動管理: early return 分岐自体が消されただけか、free だけが消されたか判定
          const expectedCount = countExpectedFrees(enclosingFn, allocNode, pair.variableName, new Set(trackedFrees));
          if (survivingFrees.length < expectedCount) {
            removeMemoryPair(project, file, pair.id);
            removedPairs.push({ pairId: pair.id, variableName: pair.variableName, reason: 'free_removed' });
          } else {
            pair.freeBlockIds = survivingFrees;
            pair.freeBlockId = survivingFrees[0] || '';
          }
        }
      }
    } else if (transfer.transferred && trackedFrees.length > 0) {
      // 所有権が移動した場合は管理フラグを最新化
      pair.ownership = 'transferred';
      pair.transferReason = transfer.reason;
    }
  }

  return { removedPairs };
}

/**
 * 既存のASTから未登録の malloc/calloc + free ペアを非破壊で検出・紐付け
 * （同じ文リスト内で複数の free がある二重解放バグでは先頭1件だけ紐付け、2件目は未紐付けとして残す）
 */
export function discoverMemoryPairsInFile(project, file) {
  if (!file?.ast) return [];
  const added = [];

  const claimedAllocs = new Set();
  const claimedFrees = new Set();
  for (const mp of project.memoryPairs || []) {
    if (mp.allocationBlockId) claimedAllocs.add(mp.allocationBlockId);
    for (const fid of getPairFreeIds(mp)) claimedFrees.add(fid);
  }

  const collectMatchingFrees = (stmts, varName, out) => {
    if (!Array.isArray(stmts)) return;
    let tookInThisList = false;
    for (const st of stmts) {
      if (st.kind === 'FreeStmt' && !claimedFrees.has(st.id)) {
        const targetName = typeof st.target === 'string' ? st.target : st.target?.name;
        if (targetName === varName && !tookInThisList) {
          out.push(st.id);
          tookInThisList = true;
        }
      } else if (st.kind === 'BlockStmt') {
        collectMatchingFrees(st.statements, varName, out);
      } else if (st.kind === 'IfStmt') {
        collectMatchingFrees(st.consequent?.statements, varName, out);
        if (st.alternate?.kind === 'BlockStmt') {
          collectMatchingFrees(st.alternate.statements, varName, out);
        } else if (st.alternate?.kind === 'IfStmt') {
          collectMatchingFrees([st.alternate], varName, out);
        }
      } else if (st.kind === 'WhileStmt' || st.kind === 'DoWhileStmt' || st.kind === 'ForStmt') {
        collectMatchingFrees(st.body?.statements, varName, out);
      } else if (st.kind === 'SwitchStmt') {
        for (const c of st.cases || []) {
          collectMatchingFrees(c.statements, varName, out);
        }
      }
    }
  };

  walkAst(file.ast, (fn) => {
    if (fn.kind !== 'FunctionDef' || !fn.body) return;
    walkAst(fn.body, (n) => {
      const allocType = isAllocNode(n);
      if (!allocType || claimedAllocs.has(n.id)) return;
      const varName = getAllocVarName(n);
      if (!varName) return;

      const matchedFreeIds = [];
      collectMatchingFrees(fn.body.statements, varName, matchedFreeIds);
      if (matchedFreeIds.length > 0) {
        const pair = {
          id: createId('mem'),
          fileId: file.id,
          variableId: n.id,
          variableName: varName,
          allocationBlockId: n.id,
          freeBlockId: matchedFreeIds[0],
          freeBlockIds: matchedFreeIds,
          allocationType: allocType,
          autoManaged: false,
          ownership: 'local',
          transferReason: '',
        };
        project.memoryPairs.push(pair);
        claimedAllocs.add(n.id);
        for (const fid of matchedFreeIds) claimedFrees.add(fid);
        added.push(pair);
      }
    });
  });

  return added;
}

/**
 * プロジェクト全体の未登録 MemoryPair を非破壊で検出・紐付けし、削除済みファイルの孤立ペアを除去
 */
export function discoverMemoryPairsInProject(project) {
  const validFileIds = new Set((project.files || []).map((f) => f.id));
  project.memoryPairs = (project.memoryPairs || []).filter((mp) => !mp.fileId || validFileIds.has(mp.fileId));

  const allAdded = [];
  for (const file of project.files || []) {
    if (file.kind === 'c' || file.kind === 'h') {
      allAdded.push(...discoverMemoryPairsInFile(project, file));
    }
  }
  return allAdded;
}

/**
 * 変数名変更時、MemoryPair で関連付く free / realloc ブロックも一括更新
 */
export function renameMemoryPairVariable(project, file, pairId, newName) {
  const pair = project.memoryPairs.find((mp) => mp.id === pairId);
  if (!pair || !newName?.trim()) return false;
  const cleanName = newName.trim();
  const oldName = pair.variableName;
  pair.variableName = cleanName;

  const freeSet = new Set(getPairFreeIds(pair));
  walkAst(file.ast, (n) => {
    if (n.id === pair.allocationBlockId) {
      setAllocVarName(n, cleanName);
    } else if (n.kind === 'FreeStmt' && (freeSet.has(n.id) || n.target === oldName)) {
      n.target = cleanName;
    } else if (n.kind === 'ReallocStmt' && n.varName === oldName) {
      n.varName = cleanName;
    } else if (n.kind === 'Identifier' && n.name === oldName) {
      n.name = cleanName;
    }
  });
  return true;
}

/**
 * MemoryPair を安全な新しい変数名で複製（alloc + 対応 free を自動ペア生成）
 */
export function duplicateMemoryPair(project, file, pairId) {
  const pair = (project.memoryPairs || []).find((mp) => mp.id === pairId);
  if (!pair || !file?.ast) return null;
  const allocNode = findNodeById(file.ast, pair.allocationBlockId);
  const fnNode = findEnclosingFunction(file.ast, pair.allocationBlockId);
  const loc = findNodeLocation(file.ast, pair.allocationBlockId);
  if (!allocNode || !fnNode || !loc?.list) return null;

  const cloned = cloneAst(allocNode, true);
  const baseName = (pair.variableName || 'buf').replace(/\d+$/, '') || 'buf';
  const nextName = chooseUniqueMemoryVarName(fnNode, file.ast, baseName, project);
  setAllocVarName(cloned, nextName);
  loc.list.splice(loc.index + 1, 0, cloned);

  return registerMemoryPairForAlloc(project, fnNode, cloned, pair.allocationType, {
    file,
    forceSpawnFree: true,
  });
}

/**
 * ペア削除前の残存参照チェック（コンテナブロック削除によるペア巻き込みも検出）
 */
export function checkMemoryPairRemovalImpact(project, file, blockId) {
  const targetNode = file?.ast ? findNodeById(file.ast, blockId) : null;
  const subtreeIds = new Set();
  if (targetNode) {
    walkAst(targetNode, (n) => {
      if (n.id) subtreeIds.add(n.id);
    });
  }

  const matchedPairs = [];
  for (const mp of project.memoryPairs || []) {
    if (mp.fileId && file?.id && mp.fileId !== file.id) continue;
    const freeIds = getPairFreeIds(mp);
    const directHit = mp.allocationBlockId === blockId || freeIds.includes(blockId);
    const containerHitsAlloc = subtreeIds.has(mp.allocationBlockId);
    const survivingFrees = freeIds.filter((fid) => file?.ast && findNodeById(file.ast, fid)?.kind === 'FreeStmt');
    const containerHitsAllFrees = survivingFrees.length > 0 && survivingFrees.every((fid) => subtreeIds.has(fid));

    if (directHit || containerHitsAlloc || containerHitsAllFrees) {
      matchedPairs.push(mp);
    }
  }

  if (matchedPairs.length === 0) {
    return { isPair: false, pair: null, pairs: [], references: [] };
  }

  const exclude = new Set(subtreeIds);
  for (const p of matchedPairs) {
    if (p.allocationBlockId) exclude.add(p.allocationBlockId);
    for (const fid of getPairFreeIds(p)) exclude.add(fid);
  }

  const refs = [];
  const seenRefIds = new Set();
  for (const p of matchedPairs) {
    for (const r of collectVariableReferences(file.ast, p.variableName, exclude)) {
      if (!seenRefIds.has(r.id)) {
        seenRefIds.add(r.id);
        refs.push(r);
      }
    }
  }

  return {
    isPair: true,
    pair: matchedPairs[0],
    pairs: matchedPairs,
    references: refs,
  };
}

/**
 * MemoryPair 全体（alloc + 紐付き free）を削除
 */
export function removeMemoryPair(project, file, pairId) {
  const idx = project.memoryPairs.findIndex((mp) => mp.id === pairId);
  if (idx === -1) return false;
  const [pair] = project.memoryPairs.splice(idx, 1);
  const removeIds = new Set([pair.allocationBlockId, ...getPairFreeIds(pair)].filter(Boolean));

  const filterList = (list) => {
    const out = [];
    for (const item of list) {
      if (removeIds.has(item.id)) continue;
      if (item.kind === 'FunctionDef' && item.body?.statements) {
        item.body.statements = filterList(item.body.statements);
      } else if (item.kind === 'BlockStmt' && item.statements) {
        item.statements = filterList(item.statements);
      } else if (item.kind === 'IfStmt') {
        if (item.consequent?.statements) item.consequent.statements = filterList(item.consequent.statements);
        if (item.alternate?.kind === 'BlockStmt' && item.alternate.statements) {
          item.alternate.statements = filterList(item.alternate.statements);
        } else if (item.alternate?.kind === 'IfStmt') {
          filterList([item.alternate]);
        }
      } else if (item.kind === 'WhileStmt' || item.kind === 'DoWhileStmt' || item.kind === 'ForStmt') {
        if (item.body?.statements) item.body.statements = filterList(item.body.statements);
      } else if (item.kind === 'SwitchStmt') {
        for (const c of item.cases || []) c.statements = filterList(c.statements || []);
      }
      out.push(item);
    }
    return out;
  };

  if (file?.ast?.items) {
    file.ast.items = filterList(file.ast.items);
  }
  return true;
}

/**
 * MemoryPair の自動管理 / 手動管理モード切替
 */
export function toggleMemoryPairMode(project, file, pairId) {
  const pair = project.memoryPairs.find((mp) => mp.id === pairId);
  if (!pair) return null;
  pair.autoManaged = !pair.autoManaged;
  if (pair.autoManaged && file?.ast) {
    reconcileAllMemoryPairsInFile(project, file);
  }
  return pair;
}
