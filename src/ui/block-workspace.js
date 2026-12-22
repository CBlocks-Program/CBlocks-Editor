/**
 * CBlocks Scratch 3.0 スタイル ブロックエディタ & パレットUI
 * - 常時表示カテゴリレール（丸アイコン + Scratch 3.0 配色）
 * - ヘッダー全体からドラッグ＆ドロップ可能
 * - 自然な日本語文章型ブロック（🔁 (N) 回くり返す / もし <...> なら / 📦 [x] を (10) にする 等）
 * - 六角形条件スロット & 太い左背骨＋下部バー付き C型コンテナ
 * - 🌱 やさしい表示 (easy) / ⚙️ C言語モード (pro) 連動
 */

import { BLOCK_CATEGORIES, BLOCK_CATALOG, describeAstBlock, parseExprText } from '../blocks/catalog.js';
import { formatTypeSpec, exprToBriefText, parseTypeString } from '../core/ast.js';

export const VAR_TYPE_OPTIONS = [
  ['int', '整数 (int)'], ['unsigned int', 'マイナスなし整数 (unsigned int)'],
  ['short', '小さい整数 (short)'], ['unsigned short', 'unsigned short'],
  ['long', '大きい整数 (long)'], ['unsigned long', 'unsigned long'],
  ['long long', 'とても大きい整数 (long long)'], ['unsigned long long', 'unsigned long long'],
  ['char', '文字 (char)'], ['signed char', 'signed char'], ['unsigned char', 'unsigned char'],
  ['float', '小数 (float)'], ['double', '細かい小数 (double)'], ['long double', 'long double'],
  ['_Bool', 'はい/いいえ (_Bool)'], ['size_t', 'サイズ (size_t)'],
  ['int8_t', 'int8_t'], ['int16_t', 'int16_t'], ['int32_t', 'int32_t'], ['int64_t', 'int64_t'],
  ['uint8_t', 'uint8_t'], ['uint16_t', 'uint16_t'], ['uint32_t', 'uint32_t'], ['uint64_t', 'uint64_t'],
  ['void', 'なし (void)'],
];

function typeBaseString(ts) {
  if (!ts) return 'int';
  return [ts.signedness, ts.lengthMod, ts.base].filter(Boolean).join(' ').trim() || 'int';
}
import { generateExpr } from '../codegen/c-generator.js';
import { isAllocNode, getPairFreeIds } from '../memory/memory-manager.js';

export class BlockWorkspaceController {
  constructor(opts = {}) {
    this.project = opts.project;
    this.toolboxEl = opts.toolboxEl;
    this.canvasInnerEl = opts.canvasInnerEl;
    this.ctxMenuEl = opts.ctxMenuEl;
    this.colorPalette = opts.colorPalette;
    this.onSelectBlock = opts.onSelectBlock || (() => {});
    this.onAstMutated = opts.onAstMutated || (() => {});
    this.onAddTemplateBlock = opts.onAddTemplateBlock || (() => {});
    this.onDeleteBlock = opts.onDeleteBlock || (() => {});
    this.onMoveBlock = opts.onMoveBlock || (() => {});
    this.onDuplicateBlock = opts.onDuplicateBlock || (() => {});
    this.onToggleMemoryMode = opts.onToggleMemoryMode || (() => {});
    this.onRenameMemoryPair = opts.onRenameMemoryPair || (() => {});
    this.announce = opts.announce || (() => {});

    this.activeCategory = 'basic';
    this.searchQuery = '';
    this.selectedBlockId = null;
    this.diagnosticsByBlock = new Map();
    this.zoom = 1;
    this.dragPayload = null;
    this.ctxTargetBlockId = null;

    this._initContextMenu();
    this._initToolboxTrashDrop();
  }

  _initToolboxTrashDrop() {
    if (!this.toolboxEl) return;
    this.toolboxEl.addEventListener('dragover', (e) => {
      if (this.dragPayload?.kind !== 'node') return;
      e.preventDefault();
      this.toolboxEl.classList.add('toolbox-trash-active');
    });
    this.toolboxEl.addEventListener('dragleave', (e) => {
      if (!this.toolboxEl.contains(e.relatedTarget)) {
        this.toolboxEl.classList.remove('toolbox-trash-active');
      }
    });
    this.toolboxEl.addEventListener('drop', (e) => {
      if (this.dragPayload?.kind !== 'node') return;
      e.preventDefault();
      e.stopPropagation();
      const nodeId = this.dragPayload.nodeId;
      this.dragPayload = null;
      this.toolboxEl.classList.remove('toolbox-trash-active');
      this._clearDropHighlights();
      if (nodeId) this.onDeleteBlock(nodeId);
    });
  }

  _easy() {
    return (this.project.uiLevel || 'easy') !== 'pro';
  }

  _initContextMenu() {
    if (!this.ctxMenuEl) return;
    this.ctxMenuEl.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-ctx-action]');
      if (!btn || !this.ctxTargetBlockId) return;
      const action = btn.dataset.ctxAction;
      const id = this.ctxTargetBlockId;
      this.ctxMenuEl.hidePopover?.();
      if (action === 'move-up') this.onMoveBlock(id, -1);
      else if (action === 'move-down') this.onMoveBlock(id, 1);
      else if (action === 'duplicate') this.onDuplicateBlock(id);
      else if (action === 'toggle-memory-mode') this.onToggleMemoryMode(id);
      else if (action === 'delete') this.onDeleteBlock(id);
    });
  }

  setDiagnostics(diagnostics = []) {
    this.diagnosticsByBlock.clear();
    for (const d of diagnostics) {
      if (!d.blockId) continue;
      const cur = this.diagnosticsByBlock.get(d.blockId);
      if (!cur || (d.severity === 'error' && cur !== 'error')) {
        this.diagnosticsByBlock.set(d.blockId, d.severity);
      }
    }
  }

  setSelectedBlock(blockId) {
    this.selectedBlockId = blockId;
    this.renderWorkspace();
  }

  setZoom(nextZoom) {
    this.zoom = Math.max(0.6, Math.min(1.5, Math.round(nextZoom * 100) / 100));
    this.canvasInnerEl.style.transform = `scale(${this.zoom})`;
    return this.zoom;
  }

  renderToolbox() {
    if (!this.toolboxEl) return;
    const easy = this._easy();
    this.toolboxEl.innerHTML = '';

    const searchWrap = document.createElement('div');
    searchWrap.className = 'toolbox-search-wrap';
    const searchInput = document.createElement('input');
    searchInput.type = 'search';
    searchInput.className = 'toolbox-search';
    searchInput.placeholder = easy
      ? '🔍 ブロックをさがす（例: 矢印, 箱, 円）'
      : 'ブロックを検索（例: ポインタ, malloc, 円）';
    searchInput.ariaLabel = 'ブロックを検索';
    searchInput.value = this.searchQuery;
    searchInput.addEventListener('input', () => {
      this.searchQuery = searchInput.value.trim().toLowerCase();
      renderItems();
    });
    searchWrap.append(searchInput);

    const grid = document.createElement('div');
    grid.className = 'toolbox-grid';

    const rail = document.createElement('div');
    rail.className = 'category-rail';
    rail.setAttribute('role', 'group');
    rail.setAttribute('aria-label', 'ブロックカテゴリ');

    const enabledExts = new Set(this.project.enabledExtensions || []);
    for (const cat of BLOCK_CATEGORIES) {
      if (cat.extensionId && !enabledExts.has(cat.extensionId)) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cat-btn';
      btn.setAttribute('aria-pressed', String(this.activeCategory === cat.id && !this.searchQuery));
      btn.innerHTML = `<span class="cat-dot" style="background:${cat.color};"></span><span>${easy ? cat.label : cat.proLabel}</span>`;
      btn.addEventListener('click', () => {
        this.activeCategory = cat.id;
        this.searchQuery = '';
        searchInput.value = '';
        this.renderToolbox();
      });
      rail.append(btn);
    }

    const itemsWrap = document.createElement('div');
    itemsWrap.className = 'palette-items';

    const renderItems = () => {
      itemsWrap.innerHTML = '';
      const q = this.searchQuery;
      const filtered = BLOCK_CATALOG.filter((b) => {
        if (b.extensionId && !enabledExts.has(b.extensionId)) return false;
        if (b.hideInEasyAuto && easy && this.project.memoryMode !== 'manual') return false;
        if (q) {
          return (
            b.title.toLowerCase().includes(q) ||
            (b.proTitle || '').toLowerCase().includes(q) ||
            b.shortC.toLowerCase().includes(q) ||
            b.description.toLowerCase().includes(q) ||
            b.category.toLowerCase().includes(q)
          );
        }
        return b.category === this.activeCategory;
      });

      if (this.activeCategory === 'memory' && !q && easy) {
        const tip = document.createElement('div');
        tip.className = 'palette-pair-tip';
        tip.textContent = '💡「箱を借りる」ブロックを出すと、「お片づけ」ブロックも自動でセットで出てくるよ！どちらか片方を消すと、もう片方もいっしょに消えます。';
        itemsWrap.append(tip);
      }

      if (!filtered.length) {
        const empty = document.createElement('div');
        empty.style.cssText = 'font-size:11.5px;color:var(--fg-muted);padding:12px;text-align:center;';
        empty.textContent = 'ぴったり合うブロックが見つかりませんでした';
        itemsWrap.append(empty);
        return;
      }

      for (const tpl of filtered) {
        const cat = BLOCK_CATEGORIES.find((c) => c.id === tpl.category);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'palette-item';
        btn.style.background = cat?.color || 'var(--cat-basic)';
        btn.draggable = true;
        btn.title = `${tpl.description}\nクリックですぐ追加 / ドラッグで好きな場所へ`;
        const label = easy ? tpl.title : (tpl.proTitle || tpl.title);
        btn.innerHTML = `
          <span class="palette-item-title">${label}${!easy ? `<span class="palette-item-std">${tpl.std}</span>` : ''}</span>
          ${!easy ? `<span class="palette-item-sub">${tpl.shortC}</span>` : ''}
        `;
        btn.addEventListener('click', () => {
          this.onAddTemplateBlock(tpl, null);
          this.announce(`${label} を追加しました`);
        });
        btn.addEventListener('dragstart', (e) => {
          this.dragPayload = { kind: 'template', templateId: tpl.id };
          e.dataTransfer?.setData('text/plain', `template:${tpl.id}`);
        });
        btn.addEventListener('dragend', () => {
          this.dragPayload = null;
          this._clearDropHighlights();
        });
        itemsWrap.append(btn);
      }
    };

    renderItems();
    grid.append(rail, itemsWrap);
    this.toolboxEl.append(searchWrap, grid);
  }

  _clearDropHighlights() {
    this.canvasInnerEl.querySelectorAll('.drop-active').forEach((el) => el.classList.remove('drop-active'));
  }

  _makeDropZone(containerEl, targetContainerId, insertIndex = null) {
    containerEl.addEventListener('dragover', (e) => {
      if (!this.dragPayload) return;
      e.preventDefault();
      e.stopPropagation();
      containerEl.classList.add('drop-active');
    });
    containerEl.addEventListener('dragleave', () => containerEl.classList.remove('drop-active'));
    containerEl.addEventListener('drop', (e) => {
      if (!this.dragPayload) return;
      e.preventDefault();
      e.stopPropagation();
      this._clearDropHighlights();
      const payload = this.dragPayload;
      this.dragPayload = null;
      if (payload.kind === 'template') {
        const tpl = BLOCK_CATALOG.find((b) => b.id === payload.templateId);
        if (tpl) this.onAddTemplateBlock(tpl, { containerId: targetContainerId, index: insertIndex });
      } else if (payload.kind === 'node') {
        this.onMoveBlock(payload.nodeId, 0, { containerId: targetContainerId, index: insertIndex });
      }
    });
  }

  _findMemoryPairForBlock(blockId) {
    return (this.project.memoryPairs || []).find(
      (mp) => mp.allocationBlockId === blockId ||
        mp.freeBlockId === blockId ||
        (mp.freeBlockIds || []).includes(blockId)
    ) || null;
  }

  renderWorkspace() {
    if (!this.canvasInnerEl) return;
    const easy = this._easy();
    this.canvasInnerEl.innerHTML = '';

    const file = this.project.getActiveFile();
    if (!file) {
      this.canvasInnerEl.innerHTML = '<div class="block-empty-state">左のファイル一覧から .c または .h ファイルをえらんでください。</div>';
      return;
    }

    const items = file.ast?.items || [];
    if (file.syncState === 'parse_error') {
      const warn = document.createElement('div');
      warn.className = 'disclaimer-banner';
      warn.style.marginBlockEnd = '8px';
      warn.innerHTML = easy
        ? '<strong>ちょっと書きかたにミスがあるよ：</strong> 入力中のCコードは消さずにそのまま守っています。直すとブロックが元に戻ります。'
        : '<strong>構文エラーがあります：</strong> 入力中のCコードは破壊せずそのまま保持しています。修正するとブロックが自動同期されます。';
      this.canvasInnerEl.append(warn);
    }

    if (!items.length) {
      const empty = document.createElement('div');
      empty.className = 'block-empty-state';
      empty.innerHTML = `<strong>${file.path}</strong> にはまだブロックがありません。<br>左のパレットからクリックまたはドラッグして入れてみよう！`;
      this.canvasInnerEl.append(empty);
    }

    items.forEach((item, idx) => {
      const dropLine = document.createElement('div');
      dropLine.className = 'drop-line-root';
      this._makeDropZone(dropLine, file.ast.id, idx);
      this.canvasInnerEl.append(dropLine, this._renderNode(item));
    });

    const tailDrop = document.createElement('div');
    tailDrop.className = 'root-drop-zone';
    tailDrop.textContent = '🧩 ここにブロックを落としてつなげる';
    this._makeDropZone(tailDrop, file.ast.id, items.length);
    this.canvasInnerEl.append(tailDrop);
  }

  _renderNode(n) {
    const easy = this._easy();
    const wrap = document.createElement('div');
    wrap.className = 'cblock-wrap';

    const info = describeAstBlock(n, easy ? 'easy' : 'pro');
    const card = document.createElement('div');
    card.className = 'cblock';
    card.dataset.blockId = n.id;
    card.dataset.shape = info.shape || 'stack';
    card.style.setProperty('--blk-color', info.color);
    if (this.selectedBlockId === n.id) card.dataset.selected = 'true';

    const diagSev = this.diagnosticsByBlock.get(n.id);
    if (diagSev === 'error' || diagSev === 'warning') card.dataset.hasDiag = diagSev;

    const head = document.createElement('div');
    head.className = 'cblock-head';
    head.draggable = true;

    head.addEventListener('dragstart', (e) => {
      if (e.target.closest('input, select, textarea, .cblock-color-btn, .cblock-mini-btn')) {
        e.preventDefault();
        return;
      }
      e.stopPropagation();
      this.dragPayload = { kind: 'node', nodeId: n.id };
      card.classList.add('dragging');
      e.dataTransfer?.setData('text/plain', `node:${n.id}`);
    });
    head.addEventListener('dragend', () => {
      this.dragPayload = null;
      card.classList.remove('dragging');
      this.toolboxEl?.classList.remove('toolbox-trash-active');
      this._clearDropHighlights();
    });

    head.addEventListener('click', (e) => {
      if (e.target.closest('input, select, button')) return;
      this.selectedBlockId = n.id;
      this.onSelectBlock(n);
      this.canvasInnerEl.querySelectorAll('.cblock[data-selected="true"]').forEach((el) => delete el.dataset.selected);
      card.dataset.selected = 'true';
    });

    head.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      this._openContextMenu(e, n.id);
    });

    // 自然な文章型インラインレイアウト（Scratch 3.0 風）
    const handledInline = this._renderSentenceHead(head, n, info, easy);
    if (!handledInline) {
      const title = document.createElement('span');
      title.className = 'cblock-label';
      title.textContent = info.title;
      head.append(title);
      this._appendInlineControls(head, n, easy);
    }

    // MemoryPair バッジ & パートナー強調ハイライト
    const pair = this._findMemoryPairForBlock(n.id);
    if (pair) {
      const pairIndex = (this.project.memoryPairs || []).indexOf(pair) + 1;
      const isAllocSide = n.id === pair.allocationBlockId;
      card.dataset.pairId = pair.id;
      card.addEventListener('mouseenter', () => {
        this.canvasInnerEl.querySelectorAll(`.cblock[data-pair-id="${pair.id}"]`).forEach((el) => el.classList.add('is-pair-partner'));
      });
      card.addEventListener('mouseleave', () => {
        this.canvasInnerEl.querySelectorAll(`.cblock[data-pair-id="${pair.id}"]`).forEach((el) => el.classList.remove('is-pair-partner'));
      });

      const badge = document.createElement('button');
      badge.type = 'button';
      badge.className = 'cblock-chip cblock-chip-pair';
      badge.textContent = pair.ownership === 'transferred'
        ? (easy ? '↗ ほかへわたした箱' : 'ペア: 所有権移動')
        : isAllocSide
          ? (easy ? `🔗 ペア#${pairIndex}（お片づけセット）` : `🔗 ペア#${pairIndex} (${pair.autoManaged ? '自動' : '手動'}:${pair.allocationType})`)
          : (easy ? `🔗 ペア#${pairIndex}（借りた箱とセット）` : `🔗 ペア#${pairIndex} (free:${pair.variableName})`);
      badge.title = `MemoryPair ID: ${pair.id} / 変数: ${pair.variableName}（クリックで相方ブロックへ移動）`;
      badge.addEventListener('click', (ev) => {
        ev.stopPropagation();
        const partnerId = isAllocSide ? (getPairFreeIds(pair)[0] || '') : pair.allocationBlockId;
        if (!partnerId) return;
        const partnerEl = this.canvasInnerEl.querySelector(`.cblock[data-block-id="${partnerId}"]`);
        if (partnerEl) {
          partnerEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
          partnerEl.classList.add('is-pair-partner');
          setTimeout(() => partnerEl.classList.remove('is-pair-partner'), 1200);
        }
      });
      head.append(badge);
    }

    // Raw C バッジ
    if (n.kind === 'RawStmt' || n.kind === 'RawDecl') {
      const rawBadge = document.createElement('span');
      rawBadge.className = 'cblock-chip cblock-chip-raw';
      rawBadge.textContent = easy ? '未チェック' : '未検査 Raw';
      head.append(rawBadge);
    }

    // 診断バッジ
    if (diagSev === 'error') {
      const db = document.createElement('span');
      db.className = 'cblock-chip cblock-chip-diag-err';
      db.textContent = easy ? 'ミス!' : 'エラー';
      head.append(db);
    } else if (diagSev === 'warning') {
      const db = document.createElement('span');
      db.className = 'cblock-chip cblock-chip-diag-warn';
      db.textContent = easy ? 'ちゅうい' : '注意';
      head.append(db);
    }

    // 右端ミニ操作ボタン
    const actions = document.createElement('div');
    actions.className = 'cblock-head-actions';
    if (pair) {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'cblock-mini-btn cblock-mini-del';
      delBtn.textContent = '✕';
      delBtn.title = 'このペア（借りる＋お片づけ）をセットで削除';
      delBtn.ariaLabel = 'このメモリペアをセットで削除';
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.onDeleteBlock(n.id);
      });
      actions.append(delBtn);
    }
    const menuBtn = document.createElement('button');
    menuBtn.type = 'button';
    menuBtn.className = 'cblock-mini-btn';
    menuBtn.textContent = '⋯';
    menuBtn.ariaLabel = `${info.title} の操作メニュー`;
    menuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this._openContextMenu(e, n.id);
    });
    actions.append(menuBtn);
    head.append(actions);

    card.append(head);

    // Raw C プレビュー
    if (n.kind === 'RawStmt' || n.kind === 'RawDecl') {
      const pre = document.createElement('pre');
      pre.className = 'cblock-raw-preview';
      pre.textContent = n.code || '';
      card.append(pre);
    }

    // C型コンテナの口 + 下部キャップバー
    const appendCFoot = () => {
      const foot = document.createElement('div');
      foot.className = 'cblock-c-foot';
      card.append(foot);
    };

    if (n.kind === 'FunctionDef' && n.body) {
      card.append(this._renderBodySlot(n.body.id, n.body.statements || [], 'この中につなげよう'));
      appendCFoot();
    } else if (n.kind === 'BlockStmt') {
      card.append(this._renderBodySlot(n.id, n.statements || [], 'このへやの中身'));
      appendCFoot();
    } else if (n.kind === 'IfStmt') {
      card.append(this._renderBodySlot(n.consequent.id, n.consequent.statements || [], '当てはまるとき'));
      if (n.alternate) {
        const lbl = document.createElement('div');
        lbl.className = 'cblock-body-label';
        lbl.textContent = easy ? 'でなければ' : 'そうでなければ (else)';
        card.append(lbl);
        if (n.alternate.kind === 'BlockStmt') {
          card.append(this._renderBodySlot(n.alternate.id, n.alternate.statements || [], 'ちがうとき'));
        } else {
          const wrapAlt = document.createElement('div');
          wrapAlt.className = 'cblock-body';
          wrapAlt.append(this._renderNode(n.alternate));
          card.append(wrapAlt);
        }
      }
      appendCFoot();
    } else if (n.kind === 'WhileStmt' || n.kind === 'DoWhileStmt' || n.kind === 'ForStmt') {
      card.append(this._renderBodySlot(n.body.id, n.body.statements || [], 'くり返すブロック'));
      appendCFoot();
    } else if (n.kind === 'SwitchStmt') {
      const swBody = document.createElement('div');
      swBody.className = 'cblock-body';
      for (const c of n.cases || []) swBody.append(this._renderNode(c));
      card.append(swBody);
      appendCFoot();
    } else if (n.kind === 'CaseClause') {
      card.append(this._renderBodySlot(n.id, n.statements || [], 'このコースの処理'));
      appendCFoot();
    } else if (n.kind === 'IncludeGuard') {
      card.append(this._renderBodySlot(n.id, n.items || [], 'ヘッダーの中身'));
      appendCFoot();
    } else if (n.kind === 'IfDefBlock') {
      card.append(this._renderBodySlot(n.id, n.thenItems || [], '条件に合うときのコード'));
      appendCFoot();
    } else if (n.kind === 'StructDecl' || n.kind === 'UnionDecl') {
      const body = document.createElement('div');
      body.className = 'cblock-body';
      for (const f of n.fields || []) {
        const chip = document.createElement('div');
        chip.className = 'cblock-slot-placeholder';
        chip.style.cssText = 'text-align:start;font-family:var(--font-mono);color:var(--fg-primary);background:var(--bg-panel);border-style:solid;';
        chip.textContent = f.kind === 'RawDecl' ? f.code : (easy ? `📦 ${f.name} (${formatTypeSpec(f.typeSpec)})` : `${formatTypeSpec(f.typeSpec)} ${f.name};`);
        body.append(chip);
      }
      card.append(body);
      appendCFoot();
    } else if (n.kind === 'EnumDecl') {
      const body = document.createElement('div');
      body.className = 'cblock-body';
      const line = (n.members || []).map((m) => m.value ? `${m.name}=${exprToBriefText(m.value)}` : m.name).join(', ');
      const chip = document.createElement('div');
      chip.className = 'cblock-slot-placeholder';
      chip.style.cssText = 'text-align:start;font-family:var(--font-mono);color:var(--fg-primary);background:var(--bg-panel);border-style:solid;';
      chip.textContent = line || '(空)';
      body.append(chip);
      card.append(body);
      appendCFoot();
    }

    wrap.append(card);
    return wrap;
  }

  _span(text, cls = 'cblock-phrase') {
    const s = document.createElement('span');
    s.className = cls;
    s.textContent = text;
    return s;
  }

  _typeSelect(n) {
    const sel = document.createElement('select');
    sel.className = 'cblock-input cblock-type-select';
    sel.ariaLabel = '変数の型';
    const cur = typeBaseString(n.typeSpec);
    const known = new Set(VAR_TYPE_OPTIONS.map(([v]) => v));
    const opts = known.has(cur) ? VAR_TYPE_OPTIONS : [[cur, cur], ...VAR_TYPE_OPTIONS];
    for (const [v, label] of opts) {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = label;
      if (v === cur) o.selected = true;
      sel.append(o);
    }
    sel.addEventListener('change', () => {
      const parsed = parseTypeString(sel.value);
      const old = n.typeSpec || {};
      n.typeSpec = {
        ...parsed,
        pointerDepth: old.pointerDepth ?? 0,
        pointerQualifiers: old.pointerQualifiers || [],
        qualifiers: old.qualifiers || [],
        storage: old.storage || [],
        isArray: old.isArray,
        arraySize: old.arraySize,
        raw: null,
      };
      this.onAstMutated('変数の型変更');
    });
    return sel;
  }

  _boolSocket(exprStr, onCommit, ariaLabel = '条件') {
    const sock = document.createElement('span');
    sock.className = 'cblock-bool-socket';
    sock.append(this._makeInlineInput(exprStr, onCommit, Math.max(8, Math.min(20, exprStr.length + 2)), ariaLabel));
    return sock;
  }

  /**
   * やさしい表示用の自然な文章型 Scratch ブロック描画
   */
  _renderSentenceHead(head, n, info, easy) {
    if (!easy) return false;

    if (n.kind === 'IfStmt') {
      head.append(
        this._span('❓ もし', 'cblock-label'),
        this._boolSocket(generateExpr(n.test), (v) => { n.test = parseExprText(v, '1'); this.onAstMutated('条件変更'); }),
        this._span('なら')
      );
      return true;
    }

    if (n.kind === 'WhileStmt' || n.kind === 'DoWhileStmt') {
      head.append(
        this._span(n.kind === 'WhileStmt' ? '🔄' : '🔁 まず1回やって', 'cblock-label'),
        this._boolSocket(generateExpr(n.test), (v) => { n.test = parseExprText(v, '1'); this.onAstMutated('条件変更'); }),
        this._span('の間ずっと')
      );
      return true;
    }

    // 単純な for (int i = 0; i < N; i++) を「( N ) 回くり返す」表示にする
    if (n.kind === 'ForStmt' && n.init?.kind === 'VarDecl' && n.test?.kind === 'BinaryExpr' && n.test.op === '<') {
      head.append(
        this._span('🔁', 'cblock-label'),
        this._makeInlineInput(generateExpr(n.test.right), (v) => { n.test.right = parseExprText(v, '4'); this.onAstMutated('回数変更'); }, 5, '回数'),
        this._span('回くり返す'),
        this._span(`数え役:${n.init.name}`, 'cblock-chip')
      );
      return true;
    }

    if (n.kind === 'VarDecl' && !n.isFuncPointer) {
      const isPtr = (n.typeSpec?.pointerDepth ?? 0) > 0;
      const isAlloc = Boolean(isAllocNode(n));
      if (isAlloc) {
        const pair = this._findMemoryPairForBlock(n.id);
        head.append(
          this._span('🎒 新しい箱を借りて矢印', 'cblock-label'),
          this._makeInlineInput(n.name, (v) => {
            const next = v.trim();
            if (!next) return;
            if (pair) this.onRenameMemoryPair(pair.id, next);
            else { n.name = next; this.onAstMutated('名前変更'); }
          }, 8, '矢印名'),
          this._span('で指す')
        );
        return true;
      }
      if (isPtr) {
        head.append(
          this._span('👉 矢印', 'cblock-label'),
          this._makeInlineInput(n.name, (v) => { n.name = v.trim() || n.name; this.onAstMutated('矢印名変更'); }, 8, '矢印名'),
          this._span('を作って'),
          this._makeInlineInput(n.init ? generateExpr(n.init) : 'NULL', (v) => { n.init = parseExprText(v); this.onAstMutated('向き先変更'); }, 12, '向き先'),
          this._span('を指す')
        );
        return true;
      }
      head.append(
        this._span(n.typeSpec?.isArray ? '📚 並び箱' : '📦 箱', 'cblock-label'),
        this._typeSelect(n),
        this._makeInlineInput(n.name, (v) => { n.name = v.trim() || n.name; this.onAstMutated('箱名変更'); }, 8, '箱の名前')
      );
      if (n.init !== null && n.init !== undefined) {
        head.append(
          this._span('を作って'),
          this._makeInlineInput(generateExpr(n.init), (v) => { n.init = parseExprText(v); this.onAstMutated('中身変更'); }, 13, 'はじめの値'),
          this._span('を入れる')
        );
      } else {
        head.append(this._span('を用意する'));
      }
      return true;
    }

    if (n.kind === 'FreeStmt') {
      const tStr = typeof n.target === 'string' ? n.target : generateExpr(n.target);
      const pair = this._findMemoryPairForBlock(n.id);
      head.append(
        this._span('🧹 借りた箱', 'cblock-label'),
        this._makeInlineInput(tStr, (v) => {
          const next = v.trim();
          if (!next) return;
          if (pair) this.onRenameMemoryPair(pair.id, next);
          else { n.target = next; this.onAstMutated('返す箱変更'); }
        }, 8, '返す箱'),
        this._span('をお片づけして返す')
      );
      return true;
    }

    if (n.kind === 'ReturnStmt') {
      head.append(this._span('🏁 答え', 'cblock-label'));
      if (n.value !== null && n.value !== undefined) {
        head.append(this._makeInlineInput(generateExpr(n.value), (v) => { n.value = v.trim() ? parseExprText(v) : null; this.onAstMutated('答え変更'); }, 10, '答え'));
      }
      head.append(this._span('を返しておわる'));
      return true;
    }

    if (n.kind === 'ExprStmt' && n.expr?.kind === 'AssignExpr') {
      const e = n.expr;
      const isDeref = e.target?.kind === 'UnaryExpr' && e.target.op === '*';
      if (e.op === '=' && isDeref) {
        head.append(
          this._span('👉 矢印の先', 'cblock-label'),
          this._span(generateExpr(e.target.operand), 'cblock-chip'),
          this._span('の箱を'),
          this._makeInlineInput(generateExpr(e.value), (v) => { e.value = parseExprText(v); this.onAstMutated('書きかえ'); }, 12, '新しい値'),
          this._span('に書きかえる')
        );
        return true;
      }
      if (e.op === '+=') {
        head.append(
          this._span('📦', 'cblock-label'),
          this._span(generateExpr(e.target), 'cblock-chip'),
          this._span('を'),
          this._makeInlineInput(generateExpr(e.value), (v) => { e.value = parseExprText(v); this.onAstMutated('ふやす量変更'); }, 6, 'ふやす量'),
          this._span('ずつ増やす')
        );
        return true;
      }
      if (e.op === '-=') {
        head.append(
          this._span('📦', 'cblock-label'),
          this._span(generateExpr(e.target), 'cblock-chip'),
          this._span('を'),
          this._makeInlineInput(generateExpr(e.value), (v) => { e.value = parseExprText(v); this.onAstMutated('へらす量変更'); }, 6, 'へらす量'),
          this._span('ずつ減らす')
        );
        return true;
      }
      if (e.op === '=') {
        head.append(
          this._span('📦', 'cblock-label'),
          this._span(generateExpr(e.target), 'cblock-chip'),
          this._span('を'),
          this._makeInlineInput(generateExpr(e.value), (v) => { e.value = parseExprText(v); this.onAstMutated('代入変更'); }, 14, '入れる値'),
          this._span('にする')
        );
        return true;
      }
    }

    return false;
  }

  _renderBodySlot(containerId, list, emptyLabel) {
    const body = document.createElement('div');
    body.className = 'cblock-body';
    this._makeDropZone(body, containerId, list.length);

    if (!list.length) {
      const ph = document.createElement('div');
      ph.className = 'cblock-slot-placeholder';
      ph.textContent = `＋ ここにドロップ（${emptyLabel}）`;
      body.append(ph);
      return body;
    }

    list.forEach((child, idx) => {
      const dl = document.createElement('div');
      dl.className = 'drop-line-root';
      this._makeDropZone(dl, containerId, idx);
      body.append(dl, this._renderNode(child));
    });
    return body;
  }

  _makeInlineInput(val, onCommit, widthCh = null, ariaLabel = '値') {
    const inp = document.createElement('input');
    inp.type = 'text';
    inp.className = 'cblock-input';
    inp.value = val ?? '';
    inp.ariaLabel = ariaLabel;
    if (widthCh) inp.style.inlineSize = `${widthCh}ch`;
    inp.addEventListener('change', () => onCommit(inp.value));
    inp.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') inp.blur();
    });
    return inp;
  }

  _appendInlineControls(head, n, easy) {
    if (n.kind === 'VarDecl') {
      const pair = this._findMemoryPairForBlock(n.id);
      const typeChip = n.typeSpec?.raw ? this._span(formatTypeSpec(n.typeSpec), 'cblock-chip') : this._typeSelect(n);
      head.append(typeChip, this._makeInlineInput(n.name, (v) => {
        const next = v.trim();
        if (!next) return;
        if (pair) this.onRenameMemoryPair(pair.id, next);
        else { n.name = next; this.onAstMutated('変数名変更'); }
      }, 10, '変数名'));
      if (n.init !== null && n.init !== undefined) {
        head.append(this._span('='), this._makeInlineInput(generateExpr(n.init), (v) => { n.init = parseExprText(v); this.onAstMutated('初期値変更'); }, 16, '初期値'));
      }
      return;
    }

    if (n.kind === 'IfStmt' || n.kind === 'WhileStmt' || n.kind === 'DoWhileStmt') {
      head.append(this._boolSocket(generateExpr(n.test), (v) => { n.test = parseExprText(v, '1'); this.onAstMutated('条件変更'); }));
      return;
    }

    if (n.kind === 'ForStmt') {
      const initStr = n.init?.kind === 'VarDecl'
        ? `${formatTypeSpec(n.init.typeSpec)} ${n.init.name} = ${generateExpr(n.init.init)}`
        : generateExpr(n.init);
      const chip = document.createElement('span');
      chip.className = 'cblock-chip';
      chip.textContent = `${initStr}; ${generateExpr(n.test)}; ${generateExpr(n.update)}`;
      head.append(chip);
      return;
    }

    if (n.kind === 'ReturnStmt' && n.value !== null && n.value !== undefined) {
      head.append(this._makeInlineInput(generateExpr(n.value), (v) => { n.value = v.trim() ? parseExprText(v) : null; this.onAstMutated('戻り値変更'); }, 12, '戻り値'));
      return;
    }

    if (n.kind === 'FreeStmt') {
      const tStr = typeof n.target === 'string' ? n.target : generateExpr(n.target);
      const pair = this._findMemoryPairForBlock(n.id);
      head.append(this._makeInlineInput(tStr, (v) => {
        const next = v.trim();
        if (!next) return;
        if (pair) this.onRenameMemoryPair(pair.id, next);
        else { n.target = next; this.onAstMutated('free対象変更'); }
      }, 10, '解放する変数'));
      return;
    }

    if (n.kind === 'Comment') {
      head.append(this._makeInlineInput(n.text, (v) => { n.text = v; this.onAstMutated('コメント編集'); }, 22, 'コメント内容'));
      return;
    }

    if (n.kind === 'DefineDirective') {
      const chip = document.createElement('span');
      chip.className = 'cblock-chip';
      chip.textContent = n.value || '';
      head.append(chip);
      return;
    }

    if (n.kind === 'CaseClause' && !n.isDefault) {
      head.append(this._makeInlineInput(generateExpr(n.test), (v) => { n.test = parseExprText(v, '0'); this.onAstMutated('case値変更'); }, 8, 'case値'));
      return;
    }

    if (n.kind === 'FunctionDef' || n.kind === 'FunctionDecl') {
      if (!easy || n.name !== 'main') {
        const sig = document.createElement('span');
        sig.className = 'cblock-chip';
        const pList = (n.params || []).map((p) => p.kind === 'Ellipsis' ? '...' : `${formatTypeSpec(p.typeSpec)} ${p.name}`).join(', ');
        sig.textContent = easy ? `うけとる箱: ${pList || 'なし'}` : `${formatTypeSpec(n.returnType)} (${pList || 'void'})`;
        head.append(sig);
      }
      return;
    }

    if (n.kind === 'ExprStmt' && n.expr) {
      const e = n.expr;
      if (e.kind === 'CallExpr' && e.callee?.kind === 'Identifier') {
        const fn = e.callee.name;
        const rgbaOffset = fn === 'cblocks_clear_rgba' ? 0
          : fn === 'cblocks_draw_rect' || fn === 'cblocks_draw_rect_outline' || fn === 'cblocks_draw_line' ? 4
            : fn === 'cblocks_draw_circle' ? 3
              : fn === 'cblocks_draw_text_ex' ? 5 : -1;

        if (rgbaOffset >= 0 && (e.args || []).length >= rgbaOffset + 4 && this.colorPalette) {
          const getByte = (i) => {
            const a = e.args[i];
            return a?.kind === 'Literal' ? Math.max(0, Math.min(255, Number(a.value) || 0)) : 255;
          };
          const col = { r: getByte(rgbaOffset), g: getByte(rgbaOffset + 1), b: getByte(rgbaOffset + 2), a: getByte(rgbaOffset + 3) };
          const colBtn = document.createElement('button');
          colBtn.type = 'button';
          colBtn.className = 'cblock-color-btn';
          const sw = document.createElement('span');
          sw.className = 'cblock-color-swatch';
          sw.style.background = `rgba(${col.r},${col.g},${col.b},${(col.a / 255).toFixed(2)})`;
          colBtn.append(sw, document.createTextNode('🎨 色'));
          colBtn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            this.colorPalette.open(colBtn, col, (nextRgba) => {
              ['r', 'g', 'b', 'a'].forEach((k, off) => {
                e.args[rgbaOffset + off] = { id: e.args[rgbaOffset + off]?.id || `lit_${off}`, kind: 'Literal', litType: 'int', raw: String(nextRgba[k]), value: nextRgba[k] };
              });
              sw.style.background = `rgba(${nextRgba.r},${nextRgba.g},${nextRgba.b},${(nextRgba.a / 255).toFixed(2)})`;
              this.onAstMutated('色変更');
            });
          });
          head.append(colBtn);
        }

        // 図形座標の見やすいピル表示
        if (fn === 'cblocks_draw_rect' && e.args?.length >= 4) {
          head.append(this._span(`X:${generateExpr(e.args[0])} Y:${generateExpr(e.args[1])} 幅:${generateExpr(e.args[2])} 高:${generateExpr(e.args[3])}`, 'cblock-chip'));
          return;
        }
        if (fn === 'cblocks_draw_circle' && e.args?.length >= 3) {
          head.append(this._span(`X:${generateExpr(e.args[0])} Y:${generateExpr(e.args[1])} 半径:${generateExpr(e.args[2])}`, 'cblock-chip'));
          return;
        }

        if (fn === 'cblocks_draw_image_stamp' && e.args?.length >= 1) {
          const sel = document.createElement('select');
          sel.className = 'cblock-input';
          sel.ariaLabel = '画像アセット';
          const curId = e.args[0]?.value ?? '';
          const imgs = (this.project.assets || []).filter((a) => a.kind === 'image');
          if (!imgs.some((a) => a.id === curId)) {
            const opt = document.createElement('option');
            opt.value = curId;
            opt.textContent = curId || '(未選択)';
            sel.append(opt);
          }
          for (const a of imgs) {
            const opt = document.createElement('option');
            opt.value = a.id;
            opt.textContent = a.name;
            if (a.id === curId) opt.selected = true;
            sel.append(opt);
          }
          sel.addEventListener('change', () => {
            e.args[0] = { id: e.args[0]?.id || 'lit_img', kind: 'Literal', litType: 'string', raw: JSON.stringify(sel.value), value: sel.value };
            this.onAstMutated('スタンプ画像変更');
          });
          head.append(sel);
          if (e.args.length >= 6) {
            head.append(this._span(`X:${generateExpr(e.args[1])} Y:${generateExpr(e.args[2])} 回転:${generateExpr(e.args[5])}°`, 'cblock-chip'));
          }
          return;
        }

        if (fn === 'cblocks_draw_text_ex' && e.args?.length >= 2) {
          head.append(this._makeInlineInput(e.args[0]?.value ?? '', (v) => {
            e.args[0] = { id: e.args[0]?.id || 'lit_txt', kind: 'Literal', litType: 'string', raw: JSON.stringify(v), value: v };
            this.onAstMutated('表示文字変更');
          }, 16, '表示文字'));

          const fsel = document.createElement('select');
          fsel.className = 'cblock-input';
          fsel.ariaLabel = 'フォント選択';
          const defOpt = document.createElement('option');
          defOpt.value = 'default';
          defOpt.textContent = '標準フォント';
          fsel.append(defOpt);
          const curFont = e.args[1]?.value ?? 'default';
          for (const a of (this.project.assets || []).filter((a) => a.kind === 'font')) {
            const opt = document.createElement('option');
            opt.value = a.id;
            opt.textContent = a.name;
            if (a.id === curFont) opt.selected = true;
            fsel.append(opt);
          }
          fsel.addEventListener('change', () => {
            e.args[1] = { id: e.args[1]?.id || 'lit_fnt', kind: 'Literal', litType: 'string', raw: JSON.stringify(fsel.value), value: fsel.value };
            this.onAstMutated('フォント変更');
          });
          head.append(fsel);
          return;
        }

        if (fn === 'printf' && e.args?.length >= 1) {
          const arg0 = e.args[0];
          const strVal = arg0?.litType === 'string' ? (arg0.value ?? '').replace(/\n/g, '\\n') : generateExpr(arg0);
          head.append(this._makeInlineInput(strVal, (v) => {
            e.args[0] = { id: arg0?.id || 'lit_fmt', kind: 'Literal', litType: 'string', raw: `"${v.replace(/"/g, '\\"')}"`, value: v.replace(/\\n/g, '\n') };
            this.onAstMutated('表示文字変更');
          }, 22, 'printf書式'));
          return;
        }
      }

      const summary = document.createElement('span');
      summary.className = 'cblock-chip';
      const txt = generateExpr(e);
      summary.textContent = txt.length > 44 ? txt.slice(0, 44) + '…' : txt;
      head.append(summary);
    }
  }

  _openContextMenu(e, blockId) {
    if (!this.ctxMenuEl) return;
    this.ctxTargetBlockId = blockId;
    const pair = this._findMemoryPairForBlock(blockId);
    const toggleBtn = this.ctxMenuEl.querySelector('#ctx-toggle-mem');
    if (toggleBtn) {
      toggleBtn.hidden = !pair;
      if (pair) {
        toggleBtn.textContent = pair.autoManaged ? '手動お片づけへ切替' : '自動お片づけへ切替';
      }
    }
    const delBtn = this.ctxMenuEl.querySelector('button[data-ctx-action="delete"]');
    if (delBtn) {
      delBtn.textContent = pair ? '🗑 ペアごと削除（借りる＋お片づけ）' : '削除';
    }
    const x = Math.max(8, Math.min(e.clientX, window.innerWidth - 190));
    const y = Math.max(8, Math.min(e.clientY, window.innerHeight - 190));
    this.ctxMenuEl.style.left = `${x}px`;
    this.ctxMenuEl.style.top = `${y}px`;
    this.ctxMenuEl.showPopover?.();
  }
}
