/**
 * CBlocks IDE アプリケーション エントリポイント
 * すべてのモジュール（ProjectModel, 双方向同期, MemoryPair, 静的解析, Assets,
 * Extensions, ColorPalette, BlockWorkspace, CodeEditor, Inspector, Runtime, ZIP, Guides）を統合します。
 */

import { ProjectModel, getStarterTemplates } from './core/project-model.js';
import { cloneAst, findNodeById, findNodeLocation, walkAst, node as astNode, createTypeSpec } from './core/ast.js';
import { parseAllProjectFiles, syncFromText, syncFromAst, buildProjectSymbolIndex } from './sync/bidirectional-sync.js';
import { generateC } from './codegen/c-generator.js';
import {
  registerMemoryPairForAlloc,
  reconcileAllMemoryPairsInFile,
  enforceMemoryPairIntegrity,
  discoverMemoryPairsInFile,
  chooseUniqueMemoryVarName,
  duplicateMemoryPair,
  isAllocNode,
  setAllocVarName,
  getPairFreeIds,
  findEnclosingFunction,
  checkMemoryPairRemovalImpact,
  removeMemoryPair,
  renameMemoryPairVariable,
  toggleMemoryPairMode,
} from './memory/memory-manager.js';
import { analyzeProjectSafety, SAFETY_DISCLAIMER } from './analyzer/static-analyzer.js';
import { ensureStarterAssets, registerAllFontAssets } from './assets/asset-store.js';
import { ExtensionRegistry } from './extensions/extension-registry.js';
import { ColorPaletteController } from './ui/color-palette.js';
import { BlockWorkspaceController } from './ui/block-workspace.js';
import { CodeEditorController } from './ui/code-editor.js';
import { InspectorPanelController } from './ui/inspector-panel.js';
import { renderFilesTree, renderAssetsView, renderExtensionsView, renderBuildView } from './ui/tabs-views.js';
import { renderGuidesView } from './ui/guides-panel.js';
import { RuntimeController } from './runtime/runtime-controller.js';
import { exportProjectToZip, importProjectFromZip } from './zip/project-zip.js';
import { CURATED_C_REFERENCES, fetchGitHubCFile } from './github/code-importer.js';

// ===== 初期化 =====
const savedSnap = ProjectModel.loadFromStorage();
const project = new ProjectModel(savedSnap);
ensureStarterAssets(project);
registerAllFontAssets(project);

const extRegistry = new ExtensionRegistry();
let symbolIndex = parseAllProjectFiles(project);
let currentSourceMap = null;
let currentDiagnostics = [];
let runtimeDiagnostics = [];

// ===== DOM 参照 =====
const shell = document.getElementById('ide-shell');
const announcer = document.getElementById('a11y-announcer');
const projectNameInput = document.getElementById('project-name-input');
const targetSelect = document.getElementById('select-target');
const cstdSelect = document.getElementById('select-cstd');
const memModeSelect = document.getElementById('select-mem-mode');
const uiLevelSelect = document.getElementById('select-ui-level');
const themeSelect = document.getElementById('select-theme');
const btnRun = document.getElementById('btn-run');
const btnStop = document.getElementById('btn-stop');
const btnStageRun = document.getElementById('btn-stage-run');
const btnStageStop = document.getElementById('btn-stage-stop');
const btnBuild = document.getElementById('btn-build');
const btnGithubImport = document.getElementById('btn-github-import');
const ghDialog = document.getElementById('github-import-dialog');
const btnSaveZip = document.getElementById('btn-save-zip');
const btnImportTrigger = document.getElementById('btn-import-trigger');
const fileImportInput = document.getElementById('file-import-input');
const btnUndo = document.getElementById('btn-undo');
const btnRedo = document.getElementById('btn-redo');
const btnZoomIn = document.getElementById('btn-zoom-in');
const btnZoomOut = document.getElementById('btn-zoom-out');
const zoomLabel = document.getElementById('zoom-label');
const activeFileLabel = document.getElementById('active-file-label');
const syncStatusPill = document.getElementById('sync-status-pill');
const diagBadge = document.getElementById('diag-badge');
const consoleOut = document.getElementById('console-output');
const buildLogOut = document.getElementById('buildlog-output');
const diagPanel = document.getElementById('bottom-diag-panel');
const memViewPanel = document.getElementById('bottom-memview-panel');
const stageCanvas = document.getElementById('stage-canvas');
const stageResLabel = document.getElementById('stage-resolution');
const stageInputStatus = document.getElementById('stage-input-status');

// Dialog helpers (Modern Web Guidance準拠: returnValue リセット)
const appDialog = document.getElementById('app-dialog');
const promptDialog = document.getElementById('prompt-dialog');

function announce(msg) {
  if (!announcer) return;
  announcer.textContent = '';
  setTimeout(() => { announcer.textContent = msg; }, 20);
}

function showConfirmDialog(title, bodyHtml, confirmLabel = 'OK') {
  return new Promise((resolve) => {
    document.getElementById('app-dialog-title').textContent = title;
    document.getElementById('app-dialog-body').innerHTML = bodyHtml;
    document.getElementById('app-dialog-confirm-btn').textContent = confirmLabel;
    appDialog.returnValue = '';
    const onClose = () => {
      const ok = appDialog.returnValue === 'confirm';
      appDialog.returnValue = '';
      appDialog.removeEventListener('close', onClose);
      resolve(ok);
    };
    appDialog.addEventListener('close', onClose);
    appDialog.showModal();
  });
}

function showPromptDialog(title, label, defaultValue = '') {
  return new Promise((resolve) => {
    document.getElementById('prompt-dialog-title').textContent = title;
    document.getElementById('prompt-dialog-label').textContent = label;
    const input = document.getElementById('prompt-dialog-input');
    input.value = defaultValue;
    promptDialog.returnValue = '';
    const cancelBtn = document.getElementById('prompt-dialog-cancel');
    const onCancel = () => promptDialog.close('cancel');
    cancelBtn.addEventListener('click', onCancel, { once: true });
    const onClose = () => {
      const val = promptDialog.returnValue === 'ok' ? input.value.trim() : null;
      promptDialog.returnValue = '';
      cancelBtn.removeEventListener('click', onCancel);
      promptDialog.removeEventListener('close', onClose);
      resolve(val);
    };
    promptDialog.addEventListener('close', onClose);
    promptDialog.showModal();
  });
}

// ===== ログユーティリティ =====
function appendLog(el, text, kind = 'normal') {
  const span = document.createElement('span');
  if (kind === 'err') span.className = 'log-err';
  else if (kind === 'warn') span.className = 'log-warn';
  else if (kind === 'ok') span.className = 'log-ok';
  else if (kind === 'info') span.className = 'log-info';
  span.textContent = text;
  el.append(span);
  el.parentElement.scrollTop = el.parentElement.scrollHeight;
}

const logConsole = (text, kind = 'normal') => appendLog(consoleOut, text, kind);
const logBuild = (text, kind = 'normal') => appendLog(buildLogOut, text, kind);

// ===== コントローラー初期化 =====
const colorPalette = new ColorPaletteController(
  document.getElementById('color-palette-popover'),
  project,
  () => stageCanvas
);

const inspector = new InspectorPanelController({
  project,
  inspectorEl: document.getElementById('right-inspector-panel'),
  memoryEl: document.getElementById('right-memory-panel'),
  onAstMutated: (label) => commitAstChange(label),
  onTogglePairMode: (pairId) => {
    const pair = project.memoryPairs.find((mp) => mp.id === pairId);
    const file = project.getFileById(pair?.fileId) || project.getActiveFile();
    toggleMemoryPairMode(project, file, pairId);
    commitAstChange('メモリ管理モード切替');
  },
  onRenamePair: async (pairId, oldName) => {
    const next = await showPromptDialog('借りた箱の名前変更', '新しい矢印・変数名（借りる／お片づけ両方更新されます）', oldName);
    if (!next) return;
    const pair = project.memoryPairs.find((mp) => mp.id === pairId);
    const file = project.getFileById(pair?.fileId) || project.getActiveFile();
    renameMemoryPairVariable(project, file, pairId, next);
    commitAstChange('メモリ変数名変更');
  },
  onRenamePairDirect: (pairId, nextName) => {
    const pair = project.memoryPairs.find((mp) => mp.id === pairId);
    const file = project.getFileById(pair?.fileId) || project.getActiveFile();
    if (pair && file && nextName) renameMemoryPairVariable(project, file, pairId, nextName);
  },
  onRemovePair: async (pairId) => {
    const pair = project.memoryPairs.find((mp) => mp.id === pairId);
    if (!pair) return;
    const file = project.getFileById(pair.fileId) || project.getActiveFile();
    const easy = (project.uiLevel || 'easy') !== 'pro';
    const impact = checkMemoryPairRemovalImpact(project, file, pair.allocationBlockId);
    if (impact.references.length > 0) {
      const ok = await showConfirmDialog(
        easy ? '🎒 借りた箱のペアを削除しますか？' : 'MemoryPair 削除の確認',
        easy
          ? `<p>「<code>${pair.variableName}</code>」を使っているブロックが <strong>${impact.references.length} 個</strong> あります。</p><p>「箱を借りるブロック」と「お片づけブロック」をセットで削除してもいいですか？</p>`
          : `<p>変数 <code>${pair.variableName}</code> を参照している箇所が <strong>${impact.references.length} 件</strong> 残っています。malloc と free のペア全体を削除してもよろしいですか？</p>`,
        'ペア全体を削除'
      );
      if (!ok) return;
    }
    project.pushUndoSnapshot('MemoryPair削除');
    removeMemoryPair(project, file, pairId);
    logConsole(`[ペア削除] 「${pair.variableName}」の借りるブロックとお片づけブロックをセットで削除しました\n`, 'info');
    commitAstChange('MemoryPair削除', false);
    inspector.setSelectedNode(null);
  },
});

const blockWs = new BlockWorkspaceController({
  project,
  toolboxEl: document.getElementById('left-blocks-panel'),
  canvasInnerEl: document.getElementById('block-canvas-inner'),
  ctxMenuEl: document.getElementById('block-ctx-menu'),
  colorPalette,
  announce,
  onSelectBlock: (n) => {
    inspector.setSelectedNode(n);
    if (currentSourceMap?.blockIdToLineRange?.has(n.id)) {
      const range = currentSourceMap.blockIdToLineRange.get(n.id);
      codeEditor.setHighlightRange(range);
    }
    switchRightTab('inspector');
  },
  onAstMutated: (label) => commitAstChange(label),
  onAddTemplateBlock: (tpl, dropTarget) => addTemplateBlockToActiveFile(tpl, dropTarget),
  onDeleteBlock: (blockId) => handleDeleteBlock(blockId),
  onMoveBlock: (blockId, delta, dropTarget = null) => handleMoveBlock(blockId, delta, dropTarget),
  onDuplicateBlock: (blockId) => handleDuplicateBlock(blockId),
  onToggleMemoryMode: (blockId) => {
    const pair = project.memoryPairs.find(
      (mp) => mp.allocationBlockId === blockId || mp.freeBlockId === blockId || getPairFreeIds(mp).includes(blockId)
    );
    if (pair) {
      const file = project.getFileById(pair.fileId) || project.getActiveFile();
      toggleMemoryPairMode(project, file, pair.id);
      commitAstChange('メモリ管理モード切替');
    }
  },
  onRenameMemoryPair: (pairId, nextName) => {
    const pair = project.memoryPairs.find((mp) => mp.id === pairId);
    const file = project.getFileById(pair?.fileId) || project.getActiveFile();
    if (pair && file && nextName) {
      renameMemoryPairVariable(project, file, pairId, nextName);
      commitAstChange('ペア変数名変更');
    }
  },
});

const codeEditor = new CodeEditorController({
  textarea: document.getElementById('code-textarea'),
  highlightEl: document.getElementById('code-highlight'),
  gutterEl: document.getElementById('code-gutter'),
  stackEl: document.getElementById('code-stack'),
  errorBannerEl: document.getElementById('code-error-banner'),
  onChange: (newText) => {
    const file = project.getActiveFile();
    if (!file) return;
    const res = syncFromText(project, file.id, newText);
    currentSourceMap = res.sourceMap || currentSourceMap;
    updateSyncStatus(file.syncState);
    codeEditor.setDiagnostics(res.diagnostics || []);
    if (res.ok) {
      symbolIndex = buildProjectSymbolIndex(project);
      refreshDiagnostics();
      blockWs.renderWorkspace();
      inspector.renderMemoryPairs();
      project.saveToStorage();
    } else {
      refreshDiagnostics();
    }
  },
  onCursorLine: (line) => {
    const blockId = currentSourceMap?.lineToBlockId?.get(line);
    if (blockId) {
      const file = project.getActiveFile();
      const found = findNodeById(file?.ast, blockId);
      if (found) {
        blockWs.setSelectedBlock(blockId);
        inspector.setSelectedNode(found);
      }
    }
  },
});

const runtime = new RuntimeController({
  project,
  canvas: stageCanvas,
  onLog: (t, k) => logConsole(t, k),
  onBuildLog: (t, k) => logBuild(t, k),
  onDiagnostics: (diags) => {
    runtimeDiagnostics = diags;
    refreshDiagnostics();
  },
  onMemorySnapshot: (snap) => renderMemorySnapshot(snap),
  onStateChange: (running) => {
    btnRun.disabled = running;
    btnStop.disabled = !running;
    if (btnStageRun) btnStageRun.disabled = running;
    if (btnStageStop) btnStageStop.disabled = !running;
  },
  onInputStatus: ({ mx, my, hasFocus, isolated }) => {
    stageInputStatus.textContent = `マウス: (${mx}, ${my}) | フォーカス: ${hasFocus ? '内' : '外'}${isolated ? ' | SAB同期' : ''}`;
  },
});

// ===== ブロック操作ヘルパー =====
function findContainerList(ast, containerId) {
  if (!ast || ast.id === containerId) return ast?.items || null;
  let found = null;
  walkAst(ast, (n) => {
    if (found) return;
    if (n.id === containerId) {
      if (n.kind === 'BlockStmt') found = n.statements;
      else if (n.kind === 'IncludeGuard') found = n.items;
      else if (n.kind === 'IfDefBlock') found = n.thenItems;
      else if (n.kind === 'CaseClause') found = n.statements;
    }
  });
  return found;
}

function addTemplateBlockToActiveFile(tpl, dropTarget = null) {
  const file = project.getActiveFile();
  if (!file) return;
  project.pushUndoSnapshot(`${tpl.title} を追加`);
  const newNode = tpl.create();

  // 拡張機能ヘッダーが未登録なら先頭へ自動追加
  if (tpl.requiredHeader) {
    const hasInc = (file.ast.items || []).some((it) => it.kind === 'IncludeDirective' && it.header === tpl.requiredHeader);
    if (!hasInc) {
      file.ast.items.unshift({
        id: `inc_${tpl.requiredHeader.replace(/\W/g, '_')}`,
        kind: 'IncludeDirective',
        header: tpl.requiredHeader,
        isSystem: true,
      });
    }
  }

  let targetList = null;
  let insertIdx = null;
  if (dropTarget?.containerId) {
    targetList = findContainerList(file.ast, dropTarget.containerId);
    insertIdx = dropTarget.index;
  }

  const isAllocTpl = Boolean(tpl.isMemoryAlloc || isAllocNode(newNode));
  const isTopLevelKind = ['IncludeDirective', 'DefineDirective', 'PragmaDirective', 'FunctionDef', 'FunctionDecl', 'StructDecl', 'UnionDecl', 'EnumDecl', 'TypedefDecl', 'IncludeGuard'].includes(newNode.kind);
  const mustLiveInFunction = isAllocTpl || [
    'IfStmt', 'ForStmt', 'WhileStmt', 'DoWhileStmt', 'SwitchStmt',
    'ReturnStmt', 'FreeStmt', 'ReallocStmt', 'ExprStmt', 'BlockStmt',
    'BreakStmt', 'ContinueStmt', 'GotoStmt', 'LabelStmt',
  ].includes(newNode.kind);

  let enclosingFn = null;
  const routeToFunction = !targetList || (dropTarget?.containerId === file.ast.id && mustLiveInFunction && file.kind === 'c');
  if (routeToFunction) {
    if (isTopLevelKind && !isAllocTpl) {
      targetList = file.ast.items;
    } else {
      let mainFn = file.ast.items.find((it) => it.kind === 'FunctionDef' && it.name === 'main')
        || [...file.ast.items].reverse().find((it) => it.kind === 'FunctionDef');
      if (!mainFn && isAllocTpl && file.kind === 'c') {
        mainFn = astNode('FunctionDef', {
          name: 'main',
          returnType: createTypeSpec('int'),
          params: [],
          emptyParams: true,
          body: astNode('BlockStmt', {
            statements: [astNode('ReturnStmt', { value: astNode('Literal', { litType: 'int', raw: '0', value: 0 }) })],
          }),
        });
        file.ast.items.push(mainFn);
      }
      if (mainFn?.body?.statements) {
        targetList = mainFn.body.statements;
        enclosingFn = mainFn;
        // 末尾の return / 末尾の free / cblocks_window_close() より手前に挿入
        let tailIdx = targetList.length;
        while (tailIdx > 0) {
          const s = targetList[tailIdx - 1];
          const isWindowClose = s.kind === 'ExprStmt' && s.expr?.kind === 'CallExpr' && s.expr.callee?.name === 'cblocks_window_close';
          if (s.kind === 'ReturnStmt' || s.kind === 'FreeStmt' || isWindowClose) {
            tailIdx--;
          } else {
            break;
          }
        }
        insertIdx = tailIdx;
      } else {
        targetList = file.ast.items;
      }
    }
  }

  const pos = (insertIdx !== null && insertIdx !== undefined) ? Math.max(0, Math.min(targetList.length, insertIdx)) : targetList.length;
  targetList.splice(pos, 0, newNode);

  // malloc / calloc ブロック追加時はユニーク変数名を付与し、MemoryPair + free を自動生成
  if (isAllocTpl) {
    const fn = enclosingFn || findEnclosingFunction(file.ast, newNode.id);
    if (fn) {
      const uniqueName = chooseUniqueMemoryVarName(fn, file.ast, newNode.name || 'buf', project);
      setAllocVarName(newNode, uniqueName);
      registerMemoryPairForAlloc(project, fn, newNode, tpl.isMemoryAlloc || isAllocNode(newNode), {
        file,
        forceSpawnFree: true,
      });
      logConsole(`[ペア自動作成] 「${uniqueName}」の箱を借りるブロックとお片づけブロックをセットで追加しました\n`, 'ok');
    }
  }

  commitAstChange(`${tpl.title} を追加`, false);
  blockWs.setSelectedBlock(newNode.id);
  inspector.setSelectedNode(newNode);
}

async function handleDeleteBlock(blockId) {
  const file = project.getActiveFile();
  if (!file) return;

  const impact = checkMemoryPairRemovalImpact(project, file, blockId);
  if (impact.isPair) {
    const easy = (project.uiLevel || 'easy') !== 'pro';
    const names = impact.pairs.map((p) => p.variableName).join('、');
    if (impact.references.length > 0) {
      const ok = await showConfirmDialog(
        easy ? '🎒 借りた箱のペアを削除しますか？' : 'MemoryPair 削除の警告',
        easy
          ? `<p>「<code>${names}</code>」を使っているブロックが <strong>${impact.references.length} 個</strong> あります。</p>
             <p>「箱を借りるブロック」と「お片づけブロック」をセットで削除しますか？（どちらか片方だけは消せません）</p>`
          : `<p>このブロックはメモリペア (<code>${names}</code>) の一部です。</p>
             <p>残存参照が <strong>${impact.references.length} 件</strong> あります。malloc / free のペア全体を削除しますか？</p>`,
        'ペア全体を削除'
      );
      if (!ok) return;
    }
    project.pushUndoSnapshot('MemoryPair削除');
    const pairNodeIds = new Set();
    for (const p of impact.pairs) {
      if (p.allocationBlockId) pairNodeIds.add(p.allocationBlockId);
      for (const fid of getPairFreeIds(p)) pairNodeIds.add(fid);
    }
    if (!pairNodeIds.has(blockId)) {
      const loc = findNodeLocation(file.ast, blockId);
      if (loc?.list) loc.list.splice(loc.index, 1);
    }
    for (const p of impact.pairs) {
      removeMemoryPair(project, file, p.id);
    }
    const msg = `「${names}」の箱を借りるブロックとお片づけブロックをセットで削除しました`;
    announce(msg);
    logConsole(`[ペア削除] ${msg}\n`, 'info');
    commitAstChange('MemoryPair削除', false);
    inspector.setSelectedNode(null);
    return;
  }

  const loc = findNodeLocation(file.ast, blockId);
  if (!loc?.list) return;
  project.pushUndoSnapshot('ブロック削除');
  loc.list.splice(loc.index, 1);
  commitAstChange('ブロック削除', false);
  inspector.setSelectedNode(null);
}

function handleMoveBlock(blockId, delta, dropTarget = null) {
  const file = project.getActiveFile();
  if (!file) return;
  const loc = findNodeLocation(file.ast, blockId);
  if (!loc?.list) return;

  const pair = (project.memoryPairs || []).find(
    (mp) => mp.allocationBlockId === blockId || getPairFreeIds(mp).includes(blockId)
  );
  if (pair && dropTarget?.containerId === file.ast.id && isAllocNode(loc.node)) {
    const msg = '「箱を借りる」ブロックは関数の中だけで使えます。';
    announce(msg);
    logConsole(`[移動ガード] ${msg}\n`, 'warn');
    return;
  }
  if (pair && loc.node.kind === 'FreeStmt') {
    if (pair.autoManaged) {
      const msg = '🧹 自動お片づけペアなので、使い終わった一番最後で安全にお片づけします（場所を自由に変えるには右クリック→手動お片づけへ切替）';
      announce(msg);
      logConsole(`[移動ガード] ${msg}\n`, 'info');
      return;
    }
    const allocIdx = loc.list.findIndex((it) => it.id === pair.allocationBlockId);
    const destList = dropTarget?.containerId ? findContainerList(file.ast, dropTarget.containerId) : loc.list;
    if (destList === loc.list && allocIdx !== -1) {
      const targetIdx = dropTarget?.containerId
        ? Math.max(0, Math.min(destList.length, dropTarget.index ?? destList.length))
        : Math.max(0, Math.min(loc.list.length - 1, loc.index + delta));
      if (targetIdx <= allocIdx) {
        const msg = 'お片づけブロックは「箱を借りる」ブロックより後ろに置いてください。';
        announce(msg);
        logConsole(`[移動ガード] ${msg}\n`, 'warn');
        return;
      }
    }
  }

  project.pushUndoSnapshot('ブロック移動');

  if (dropTarget?.containerId) {
    const dest = findContainerList(file.ast, dropTarget.containerId);
    if (!dest) return;
    const [moved] = loc.list.splice(loc.index, 1);
    const idx = Math.max(0, Math.min(dest.length, dropTarget.index ?? dest.length));
    dest.splice(idx, 0, moved);
  } else {
    const nextIdx = Math.max(0, Math.min(loc.list.length - 1, loc.index + delta));
    if (nextIdx === loc.index) return;
    const [moved] = loc.list.splice(loc.index, 1);
    loc.list.splice(nextIdx, 0, moved);
  }
  commitAstChange('ブロック移動', false);
}

function handleDuplicateBlock(blockId) {
  const file = project.getActiveFile();
  if (!file) return;
  const pair = (project.memoryPairs || []).find(
    (mp) => mp.allocationBlockId === blockId || getPairFreeIds(mp).includes(blockId)
  );
  if (pair) {
    project.pushUndoSnapshot('メモリペア複製');
    const created = duplicateMemoryPair(project, file, pair.id);
    if (created) {
      const msg = `「${created.variableName}」を新しいペアとして複製しました`;
      announce(msg);
      logConsole(`[ペア複製] ${msg}\n`, 'ok');
      commitAstChange('メモリペア複製', false);
    }
    return;
  }

  const loc = findNodeLocation(file.ast, blockId);
  if (!loc?.list) return;
  project.pushUndoSnapshot('ブロック複製');
  const copy = cloneAst(loc.node, true);
  loc.list.splice(loc.index + 1, 0, copy);
  commitAstChange('ブロック複製', false);
}

function commitAstChange(label = '編集', recordUndo = true) {
  const file = project.getActiveFile();
  if (!file) return;
  if (recordUndo) project.pushUndoSnapshot(label);
  // 必ず enforceMemoryPairIntegrity を reconcileAllMemoryPairsInFile より先に呼ぶ
  const { removedPairs } = enforceMemoryPairIntegrity(project, file);
  if (removedPairs.length > 0) {
    const names = removedPairs.map((r) => r.variableName).join(', ');
    logConsole(`[ペア連動削除] ${names} の片方が消えたため、もう片方も削除しました\n`, 'info');
  }
  reconcileAllMemoryPairsInFile(project, file);
  const res = syncFromAst(project, file.id);
  currentSourceMap = res.sourceMap;
  symbolIndex = buildProjectSymbolIndex(project);
  codeEditor.setValue(res.code, { keepCursor: true });
  codeEditor.setDiagnostics([]);
  updateSyncStatus('synced');
  blockWs.renderWorkspace();
  inspector.renderMemoryPairs();
  refreshDiagnostics();
  updateHistoryButtons();
  project.saveToStorage();
}

function reconcileTextEditedPairs() {
  const file = project.getActiveFile();
  if (!file || file.syncState !== 'synced') return;
  if (project.memoryMode !== 'manual') {
    const { removedPairs } = enforceMemoryPairIntegrity(project, file);
    if (removedPairs.length > 0) {
      const names = removedPairs.map((r) => r.variableName).join(', ');
      logConsole(`[ペア連動削除] Cコード上で ${names} の片方が削除されたため、もう片方も削除しました\n`, 'info');
      reconcileAllMemoryPairsInFile(project, file);
      const res = syncFromAst(project, file.id);
      currentSourceMap = res.sourceMap;
      symbolIndex = buildProjectSymbolIndex(project);
      codeEditor.setValue(res.code, { keepCursor: true });
      refreshDiagnostics();
      project.saveToStorage();
    }
  }
  discoverMemoryPairsInFile(project, file);
  blockWs.renderWorkspace();
  inspector.renderMemoryPairs();
}

function updateSyncStatus(state) {
  syncStatusPill.dataset.state = state;
  if (state === 'synced') syncStatusPill.textContent = '● 同期済み';
  else if (state === 'parse_error') syncStatusPill.textContent = '▲ 構文エラー（コード保持中）';
  else syncStatusPill.textContent = '● 編集中';
}

function updateHistoryButtons() {
  btnUndo.disabled = !project.canUndo();
  btnRedo.disabled = !project.canRedo();
}

function refreshDiagnostics() {
  const staticDiags = analyzeProjectSafety(project, symbolIndex);
  currentDiagnostics = [...staticDiags];
  for (const rd of runtimeDiagnostics) {
    if (!currentDiagnostics.some((d) => d.message === rd.message)) currentDiagnostics.push(rd);
  }

  const errCount = currentDiagnostics.filter((d) => d.severity === 'error').length;
  const warnCount = currentDiagnostics.filter((d) => d.severity === 'warning').length;
  diagBadge.textContent = String(currentDiagnostics.length);
  diagBadge.className = 'badge-count' + (errCount ? ' has-error' : warnCount ? ' has-warn' : '');

  blockWs.setDiagnostics(currentDiagnostics);
  blockWs.renderWorkspace();

  // 下部問題リスト描画
  diagPanel.innerHTML = '';
  const disclaimer = document.createElement('div');
  disclaimer.className = 'disclaimer-banner';
  disclaimer.style.margin = '8px 8px 0';
  disclaimer.textContent = SAFETY_DISCLAIMER;
  diagPanel.append(disclaimer);

  const list = document.createElement('div');
  list.className = 'diag-list';
  if (!currentDiagnostics.length) {
    list.innerHTML = '<div style="padding:10px;color:var(--ok);font-size:12px;">現在、検出されたエラーや警告はありません。</div>';
  } else {
    for (const d of currentDiagnostics) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'diag-item';
      const sevLabel = d.severity === 'error' ? 'エラー' : d.severity === 'warning' ? '警告' : d.severity === 'unverified' ? '未検査' : '情報';
      btn.innerHTML = `
        <span class="diag-sev sev-${d.severity}">${sevLabel}</span>
        <div style="flex:1;min-inline-size:0;">
          <div style="font-weight:600;font-size:12px;">${d.message}</div>
          <div style="font-size:11px;color:var(--fg-secondary);">${d.fileName}:${d.line}:${d.column}${d.hint ? ` — ${d.hint}` : ''}</div>
        </div>
      `;
      btn.addEventListener('click', () => {
        const target = project.getFileByPath(d.fileName);
        if (target) {
          project.setActiveFile(target.id);
          switchMainTab('files');
          renderActiveFile();
          codeEditor.jumpToLine(d.line);
          if (d.blockId) {
            blockWs.setSelectedBlock(d.blockId);
            inspector.setSelectedNode(findNodeById(target.ast, d.blockId));
          }
        }
      });
      list.append(btn);
    }
  }
  diagPanel.append(list);
}

function renderMemorySnapshot(snap) {
  memViewPanel.innerHTML = '';
  const easy = (project.uiLevel || 'easy') !== 'pro';
  const summary = document.createElement('div');
  summary.style.cssText = 'padding:8px 10px;font-size:12px;border-block-end:1px solid var(--border);display:flex;gap:14px;flex-wrap:wrap;';
  summary.innerHTML = easy
    ? `<span>📦 机の上のスペース: <strong>${snap.stackUsedBytes} バイト使用</strong></span>
       <span>🎒 借りた箱の残り（返し忘れ）: <strong style="color:${snap.leakedCount ? 'var(--warn)' : 'var(--ok)'};">${snap.leakedCount} 個</strong></span>
       <details style="font-size:11px;color:var(--fg-muted);"><summary style="cursor:pointer;">くわしい数値</summary>stack=${snap.stackPointer}/${snap.stackTop} heap=${snap.heapStart}→${snap.heapEnd} total=${Math.round(snap.totalMemoryBytes / 1024)}KB</details>`
    : `<span>スタック: <code>${snap.stackPointer}</code> / <code>${snap.stackTop}</code> (${snap.stackUsedBytes} B使用)</span>
       <span>ヒープ: <code>${snap.heapStart}</code> → <code>${snap.heapEnd}</code></span>
       <span>総WASMメモリ: ${Math.round(snap.totalMemoryBytes / 1024)} KB</span>
       <span style="color:${snap.leakedCount ? 'var(--warn)' : 'var(--ok)'};font-weight:700;">未解放リーク: ${snap.leakedCount} 件</span>`;
  memViewPanel.append(summary);

  const grid = document.createElement('div');
  grid.className = 'mem-grid';
  if (!snap.heapBlocks?.length) {
    grid.innerHTML = easy
      ? '<div style="padding:8px;color:var(--fg-muted);font-size:12px;">今回は「借りた箱」は使わなかったよ（全部ふつうの箱でした）。</div>'
      : '<div style="padding:8px;color:var(--fg-muted);font-size:12px;">この実行では動的ヒープ確保 (malloc/calloc) は行われませんでした。</div>';
  } else {
    snap.heapBlocks.forEach((b, idx) => {
      const div = document.createElement('div');
      div.className = `mem-block ${!b.canaryOk ? 'is-error' : b.freed ? 'is-freed' : 'is-leaked'}`;
      div.innerHTML = easy
        ? `<strong>🎒 借りた箱 #${idx + 1} (${b.size} bytes)</strong><span>${!b.canaryOk ? '⚠ はみだしあり！' : b.freed ? '✅ ちゃんとお片づけ済み' : '⚠ まだ借りっぱなしだよ'}</span>`
        : `<strong>${b.addr} (${b.size} bytes)</strong><span>状態: ${!b.canaryOk ? 'カナリア破壊!' : b.freed ? '解放済み (free済)' : '未解放 (リーク注意)'}</span>`;
      grid.append(div);
    });
  }
  for (const iss of snap.runtimeIssues || []) {
    const div = document.createElement('div');
    div.className = 'mem-block is-error';
    div.innerHTML = `<strong>実行時検出 (${iss.category})</strong><span>${iss.message}</span>`;
    grid.append(div);
  }
  memViewPanel.append(grid);
}

function renderActiveFile() {
  const file = project.getActiveFile();
  if (!file) return;
  activeFileLabel.textContent = file.path;
  currentSourceMap = generateC(file.ast);
  codeEditor.setValue(file.text);
  codeEditor.setDiagnostics(file.parseDiagnostics || []);
  updateSyncStatus(file.syncState || 'synced');
  blockWs.renderWorkspace();
  inspector.setSelectedNode(null);
  inspector.renderMemoryPairs();
  renderLeftFiles();
}

function renderLeftFiles() {
  renderFilesTree(document.getElementById('left-files-panel'), project, {
    onSelectFile: (id) => {
      project.setActiveFile(id);
      renderActiveFile();
    },
    onCreateFile: async () => {
      const p = await showPromptDialog('新しいファイルを作成', 'パス (例: src/enemy.c または include/enemy.h)', 'src/helper.c');
      if (!p) return;
      try {
        const isH = p.endsWith('.h');
        const guard = p.split('/').pop().replace(/[^a-zA-Z0-9]/g, '_').toUpperCase();
        const stub = isH
          ? `#ifndef ${guard}\n#define ${guard}\n\n#endif\n`
          : `#include <stdio.h>\n\n`;
        const f = project.addFile(p, stub);
        parseAllProjectFiles(project);
        renderActiveFile();
        project.saveToStorage();
        logConsole(`[ファイル作成] ${f.path}\n`, 'ok');
      } catch (err) {
        logConsole(`[エラー] ${err.message}\n`, 'err');
      }
    },
    onCreateFolder: async () => {
      const p = await showPromptDialog('新しいフォルダを作成', 'フォルダパス (例: src/game)', 'src/game');
      if (!p) return;
      try {
        project.addFolder(p);
        renderLeftFiles();
      } catch (err) {
        logConsole(`[エラー] ${err.message}\n`, 'err');
      }
    },
    onRenameFile: async (f) => {
      const p = await showPromptDialog('ファイル名の変更', '新しいパス', f.path);
      if (!p || p === f.path) return;
      try {
        project.renameFile(f.id, p);
        renderActiveFile();
        project.saveToStorage();
      } catch (err) {
        logConsole(`[エラー] ${err.message}\n`, 'err');
      }
    },
    onDuplicateFile: (f) => {
      project.duplicateFile(f.id);
      parseAllProjectFiles(project);
      renderActiveFile();
      project.saveToStorage();
    },
    onDeleteFile: async (f) => {
      const ok = await showConfirmDialog('ファイルの削除', `<p><code>${f.path}</code> をプロジェクトから削除しますか？</p>`, '削除');
      if (!ok) return;
      project.deleteFile(f.id);
      renderActiveFile();
      project.saveToStorage();
    },
    onImportFiles: () => fileImportInput.click(),
    onOpenGitHub: () => openGitHubDialog(),
    onDropExternalFiles: (fileList) => handleExternalImport(fileList),
    onLoadTemplate: async (tpl) => {
      const ok = await showConfirmDialog('サンプルの読み込み', `<p>現在のプロジェクトを「${tpl.name}」に切り替えますか？</p>`, '切り替える');
      if (!ok) return;
      loadTemplateNow(tpl);
    },
  });
}

function loadTemplateNow(tpl) {
  runtime.stop();
  project.applyTemplate(tpl);
  ensureStarterAssets(project);
  symbolIndex = parseAllProjectFiles(project);
  syncHeaderControls();
  blockWs.renderToolbox();
  renderActiveFile();
  refreshDiagnostics();
  refreshOpenMainTab();
  project.saveToStorage();
  logConsole(`[テンプレート読込] ${tpl.name}\n`, 'info');
}

async function handleExternalImport(fileList) {
  const files = [...fileList];
  for (const f of files) {
    try {
      if (f.name.toLowerCase().endsWith('.zip')) {
        const buf = await f.arrayBuffer();
        const { snapshot, quarantined } = await importProjectFromZip(buf);
        project.loadSnapshot(snapshot);
        ensureStarterAssets(project);
        await registerAllFontAssets(project);
        symbolIndex = parseAllProjectFiles(project);
        syncHeaderControls();
        renderActiveFile();
        refreshDiagnostics();
        refreshOpenMainTab();
        logConsole(`[ZIP復元完了] ${f.name} (${project.files.length} ファイル)\n`, 'ok');
        if (quarantined.length) {
          logConsole(`[セキュリティ隔離] 危険な実行可能ファイル/スクリプトをスキップしました: ${quarantined.join(', ')}\n`, 'warn');
        }
      } else if (/\.(c|h)$/i.test(f.name)) {
        const text = await f.text();
        const folder = f.name.toLowerCase().endsWith('.h') ? 'include' : 'src';
        let targetPath = `${folder}/${f.name}`;
        let suffix = 2;
        while (project.getFileByPath(targetPath)) {
          const dot = f.name.lastIndexOf('.');
          targetPath = `${folder}/${f.name.slice(0, dot)}_${suffix++}${f.name.slice(dot)}`;
        }
        const added = project.addFile(targetPath, text);
        symbolIndex = parseAllProjectFiles(project);
        project.setActiveFile(added.id);
        renderActiveFile();
        refreshDiagnostics();
        logConsole(`[インポート完了] ${added.path} (Raw C保持・元ファイル無変更)\n`, 'ok');
        if (added.parseDiagnostics?.length) {
          logConsole(`  構文診断が ${added.parseDiagnostics.length} 件あります。「問題・安全性検査」タブを確認してください。\n`, 'warn');
        }
      }
    } catch (err) {
      logConsole(`[インポート失敗] ${f.name}: ${err.message}\n`, 'err');
    }
  }
  project.saveToStorage();
}

// ===== タブ切り替え =====
let activeMainTab = 'files';

function switchMainTab(tab) {
  activeMainTab = tab;
  document.querySelectorAll('[data-main-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.mainTab === tab)));
  ['files', 'assets', 'extensions', 'build', 'guides'].forEach((t) => {
    document.getElementById(`view-${t}`).hidden = t !== tab;
  });
  refreshOpenMainTab();
}

function refreshOpenMainTab() {
  if (activeMainTab === 'assets') {
    renderAssetsView(document.getElementById('assets-view-root'), project, {
      onLog: logConsole,
      onPrompt: showPromptDialog,
      onAssetsChanged: () => { blockWs.renderWorkspace(); project.saveToStorage(); },
    });
  } else if (activeMainTab === 'extensions') {
    renderExtensionsView(document.getElementById('extensions-view-root'), project, extRegistry, {
      onLog: logConsole,
      onExtensionsChanged: () => { blockWs.renderToolbox(); project.saveToStorage(); },
    });
  } else if (activeMainTab === 'build') {
    renderBuildView(document.getElementById('build-view-root'), project, extRegistry, {
      onRun: () => btnRun.click(),
      onBuild: () => btnBuild.click(),
      onLog: logConsole,
    });
  } else if (activeMainTab === 'guides') {
    renderGuidesView(document.getElementById('guides-view-root'), project, {
      onLoadTemplate: (tpl) => loadTemplateNow(tpl),
    });
  }
}

function switchLeftTab(tab) {
  document.querySelectorAll('[data-left-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.leftTab === tab)));
  document.getElementById('left-files-panel').hidden = tab !== 'files';
  document.getElementById('left-blocks-panel').hidden = tab !== 'blocks';
}

function switchRightTab(tab) {
  const resolved = tab === 'stage' ? 'inspector' : tab;
  document.querySelectorAll('[data-right-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.rightTab === resolved)));
  document.getElementById('right-inspector-panel').hidden = resolved !== 'inspector';
  document.getElementById('right-memory-panel').hidden = resolved !== 'memory';
}

function switchBottomTab(tab) {
  document.querySelectorAll('[data-bottom-tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.bottomTab === tab)));
  document.getElementById('bottom-console-panel').hidden = tab !== 'console';
  document.getElementById('bottom-diag-panel').hidden = tab !== 'diag';
  document.getElementById('bottom-buildlog-panel').hidden = tab !== 'buildlog';
  document.getElementById('bottom-memview-panel').hidden = tab !== 'memview';
}

function syncHeaderControls() {
  projectNameInput.value = project.name;
  targetSelect.value = project.target;
  cstdSelect.value = project.cStandard;
  memModeSelect.value = project.memoryMode;
  if (uiLevelSelect) uiLevelSelect.value = project.uiLevel || 'easy';
}

function openGitHubDialog() {
  if (!ghDialog) return;
  const gallery = document.getElementById('gh-gallery-root');
  const statusEl = document.getElementById('gh-import-status');
  statusEl.textContent = '';
  gallery.innerHTML = '';

  for (const ref of CURATED_C_REFERENCES) {
    const card = document.createElement('div');
    card.className = 'gh-ref-card';
    card.innerHTML = `
      <strong style="font-size:13px;">${ref.title}</strong>
      <p style="margin:0;font-size:11.5px;color:var(--fg-secondary);">${ref.summary}</p>
      <div style="font-size:10px;color:var(--fg-muted);">出典: ${ref.source} (${ref.license})</div>
      <div>${ref.tags.map((t) => `<span class="tag">${t}</span>`).join('')}</div>
    `;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-primary';
    btn.textContent = 'このコードを引用して開く';
    btn.addEventListener('click', () => {
      loadTemplateNow({
        id: ref.id,
        name: ref.title,
        description: ref.summary,
        target: 'wasm',
        cStandard: 'c17',
        memoryMode: 'auto',
        uiLevel: project.uiLevel || 'easy',
        enabledExtensions: ref.enabledExtensions,
        files: [{ path: ref.fileName, text: ref.code }],
      });
      ghDialog.close('close');
      switchMainTab('files');
      logConsole(`[引用完了] ${ref.title}（出典: ${ref.source}）\n`, 'ok');
    });
    card.append(btn);
    gallery.append(card);
  }
  ghDialog.showModal();
}

// ===== イベント登録 =====
document.querySelectorAll('[data-main-tab]').forEach((b) => b.addEventListener('click', () => switchMainTab(b.dataset.mainTab)));
document.querySelectorAll('[data-left-tab]').forEach((b) => b.addEventListener('click', () => switchLeftTab(b.dataset.leftTab)));
document.querySelectorAll('[data-right-tab]').forEach((b) => b.addEventListener('click', () => switchRightTab(b.dataset.rightTab)));
document.querySelectorAll('[data-bottom-tab]').forEach((b) => b.addEventListener('click', () => switchBottomTab(b.dataset.bottomTab)));

document.querySelectorAll('[data-editor-mode]').forEach((b) => {
  b.addEventListener('click', () => {
    reconcileTextEditedPairs();
    const mode = b.dataset.editorMode;
    document.getElementById('editor-split').dataset.mode = mode;
    document.querySelectorAll('[data-editor-mode]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  });
});

document.getElementById('code-textarea')?.addEventListener('blur', () => {
  reconcileTextEditedPairs();
});

projectNameInput.addEventListener('change', () => {
  project.setProjectMeta({ name: projectNameInput.value.trim() || 'MyCProject' });
  project.saveToStorage();
});
targetSelect.addEventListener('change', () => {
  project.setProjectMeta({ target: targetSelect.value });
  refreshDiagnostics();
  refreshOpenMainTab();
  project.saveToStorage();
});
cstdSelect.addEventListener('change', () => {
  project.setProjectMeta({ cStandard: cstdSelect.value });
  symbolIndex = parseAllProjectFiles(project);
  refreshDiagnostics();
  refreshOpenMainTab();
  project.saveToStorage();
});
memModeSelect.addEventListener('change', () => {
  project.setProjectMeta({ memoryMode: memModeSelect.value });
  blockWs.renderToolbox();
  inspector.renderMemoryPairs();
  project.saveToStorage();
});
uiLevelSelect?.addEventListener('change', () => {
  project.setProjectMeta({ uiLevel: uiLevelSelect.value });
  blockWs.renderToolbox();
  blockWs.renderWorkspace();
  inspector.renderInspector();
  inspector.renderMemoryPairs();
  refreshDiagnostics();
  project.saveToStorage();
});
themeSelect.addEventListener('change', () => {
  const val = themeSelect.value;
  if (val === 'system') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = val;
});

btnRun.addEventListener('click', () => {
  reconcileTextEditedPairs();
  consoleOut.textContent = '';
  buildLogOut.textContent = '';
  runtimeDiagnostics = [];
  switchBottomTab('console');
  logConsole(`[うごかし開始] ${project.target} / ${project.cStandard.toUpperCase()}\n`, 'info');
  runtime.run();
});
btnStageRun?.addEventListener('click', () => { if (!btnRun.disabled) btnRun.click(); });

// 停止ボタンはアニメーション中でも0msで確実に反応するよう pointerdown + click の両方で即時停止
const bindInstantStop = (btn) => {
  if (!btn) return;
  btn.addEventListener('pointerdown', (e) => {
    if (e.button === 0 && !btn.disabled) {
      e.preventDefault();
      runtime.stop();
    }
  });
  btn.addEventListener('click', () => runtime.stop());
};
bindInstantStop(btnStop);
bindInstantStop(btnStageStop);

btnGithubImport?.addEventListener('click', () => openGitHubDialog());
document.getElementById('btn-gh-fetch')?.addEventListener('click', async () => {
  const urlInput = document.getElementById('gh-import-url');
  const citeCb = document.getElementById('gh-import-cite');
  const statusEl = document.getElementById('gh-import-status');
  statusEl.textContent = '読み込み中...';
  statusEl.style.color = 'var(--info)';
  try {
    const res = await fetchGitHubCFile(urlInput.value, { cite: citeCb.checked });
    const folder = res.fileName.toLowerCase().endsWith('.h') ? 'include' : 'src';
    let targetPath = `${folder}/${res.fileName}`;
    let n = 2;
    while (project.getFileByPath(targetPath)) {
      const dot = res.fileName.lastIndexOf('.');
      targetPath = `${folder}/${res.fileName.slice(0, dot)}_${n++}${res.fileName.slice(dot)}`;
    }
    const added = project.addFile(targetPath, res.code);
    symbolIndex = parseAllProjectFiles(project);
    project.setActiveFile(added.id);
    renderActiveFile();
    refreshDiagnostics();
    project.saveToStorage();
    ghDialog.close('close');
    switchMainTab('files');
    logConsole(`[GitHub引用完了] ${added.path} (引用元: ${res.sourceUrl})\n`, 'ok');
  } catch (err) {
    statusEl.textContent = err.message;
    statusEl.style.color = 'var(--err)';
  }
});
btnBuild.addEventListener('click', () => {
  reconcileTextEditedPairs();
  buildLogOut.textContent = '';
  switchBottomTab('buildlog');
  runtime.build();
});

btnSaveZip.addEventListener('click', async () => {
  try {
    const zipBytes = await exportProjectToZip(project, extRegistry);
    const blob = new Blob([zipBytes], { type: 'application/zip' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(project.name || 'MyCProject').replace(/[^a-zA-Z0-9_\-]/g, '_')}.zip`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    logConsole(`[ZIP保存完了] ${a.download} (${Math.round(zipBytes.length / 1024)} KB)\n`, 'ok');
  } catch (err) {
    logConsole(`[ZIP保存失敗] ${err.message}\n`, 'err');
  }
});

btnImportTrigger.addEventListener('click', () => fileImportInput.click());
fileImportInput.addEventListener('change', async () => {
  if (fileImportInput.files?.length) {
    await handleExternalImport(fileImportInput.files);
    fileImportInput.value = '';
  }
});

btnUndo.addEventListener('click', () => { if (project.undo()) { renderActiveFile(); refreshDiagnostics(); updateHistoryButtons(); } });
btnRedo.addEventListener('click', () => { if (project.redo()) { renderActiveFile(); refreshDiagnostics(); updateHistoryButtons(); } });
btnZoomIn.addEventListener('click', () => { zoomLabel.textContent = `${Math.round(blockWs.setZoom(blockWs.zoom + 0.1) * 100)}%`; });
btnZoomOut.addEventListener('click', () => { zoomLabel.textContent = `${Math.round(blockWs.setZoom(blockWs.zoom - 0.1) * 100)}%`; });
document.getElementById('btn-clear-console').addEventListener('click', () => { consoleOut.textContent = ''; buildLogOut.textContent = ''; });

// パネル開閉
document.getElementById('btn-toggle-left').addEventListener('click', () => {
  shell.dataset.leftCollapsed = shell.dataset.leftCollapsed === 'true' ? 'false' : 'true';
});
document.getElementById('btn-toggle-right').addEventListener('click', () => {
  shell.dataset.rightCollapsed = shell.dataset.rightCollapsed === 'true' ? 'false' : 'true';
});
document.getElementById('btn-toggle-bottom').addEventListener('click', () => {
  shell.dataset.bottomCollapsed = shell.dataset.bottomCollapsed === 'true' ? 'false' : 'true';
});

// スプリッターリサイズ
function setupSplitter(el, axis, cssVar, sign, min, max) {
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    el.setPointerCapture(e.pointerId);
    el.classList.add('dragging');
    const startPos = axis === 'x' ? e.clientX : e.clientY;
    const startVal = parseInt(getComputedStyle(document.documentElement).getPropertyValue(cssVar), 10) || 260;
    const onMove = (ev) => {
      if (!el.hasPointerCapture(ev.pointerId)) return;
      const cur = axis === 'x' ? ev.clientX : ev.clientY;
      const next = Math.max(min, Math.min(max, startVal + (cur - startPos) * sign));
      document.documentElement.style.setProperty(cssVar, `${next}px`);
    };
    const onEnd = () => {
      el.classList.remove('dragging');
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('lostpointercapture', onEnd);
    };
    el.addEventListener('pointermove', onMove);
    el.addEventListener('lostpointercapture', onEnd);
  });
}
setupSplitter(document.getElementById('splitter-left'), 'x', '--left-w', 1, 180, 500);
setupSplitter(document.getElementById('splitter-right'), 'x', '--right-w', -1, 220, 640);
setupSplitter(document.getElementById('splitter-bottom'), 'y', '--bottom-h', -1, 110, 480);

// キーボードショートカット
window.addEventListener('keydown', (e) => {
  if (e.key === 'F5' || ((e.ctrlKey || e.metaKey) && e.key === 'Enter')) {
    e.preventDefault();
    if (!btnRun.disabled) btnRun.click();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    project.saveToStorage();
    logConsole('[保存完了] ブラウザに自動保存しました。\n', 'ok');
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.target.matches('textarea, input')) {
    e.preventDefault();
    btnUndo.click();
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !e.target.matches('textarea, input')) {
    e.preventDefault();
    btnRedo.click();
  } else if (
    (e.key === 'Delete' || e.key === 'Backspace') &&
    blockWs.selectedBlockId &&
    !e.target.matches('textarea, input, select, [contenteditable]') &&
    !appDialog.open &&
    !promptDialog.open &&
    !ghDialog?.open
  ) {
    e.preventDefault();
    handleDeleteBlock(blockWs.selectedBlockId);
  }
});

// ===== 初回描画 =====
syncHeaderControls();
blockWs.renderToolbox();
renderActiveFile();
refreshDiagnostics();
updateHistoryButtons();
stageResLabel.textContent = `${stageCanvas.width} × ${stageCanvas.height}`;
logConsole('CBlocks IDE が起動しました。「▶ 実行」で現在のCプロジェクトをブラウザ内 WebAssembly で実行できます。\n', 'info');
logConsole('Simple Interface. Full C Power.\n', 'ok');
