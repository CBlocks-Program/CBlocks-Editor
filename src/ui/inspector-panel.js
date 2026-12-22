/**
 * CBlocks 右パネル: ブロック設定・ガイド・詳細情報 & MemoryPair管理パネル
 */

import { describeAstBlock, parseExprText, KEY_OPTIONS } from '../blocks/catalog.js';
import { formatTypeSpec, parseTypeString } from '../core/ast.js';
import { generateC, generateExpr } from '../codegen/c-generator.js';
import { SAFETY_DISCLAIMER } from '../analyzer/static-analyzer.js';

export class InspectorPanelController {
  constructor(opts = {}) {
    this.project = opts.project;
    this.inspectorEl = opts.inspectorEl;
    this.memoryEl = opts.memoryEl;
    this.onAstMutated = opts.onAstMutated || (() => {});
    this.onTogglePairMode = opts.onTogglePairMode || (() => {});
    this.onRenamePair = opts.onRenamePair || (() => {});
    this.onRenamePairDirect = opts.onRenamePairDirect || (() => {});
    this.onRemovePair = opts.onRemovePair || (() => {});
    this.selectedNode = null;
  }

  _findPairForNode(n) {
    if (!n?.id) return null;
    return (this.project.memoryPairs || []).find(
      (mp) => mp.allocationBlockId === n.id ||
        mp.freeBlockId === n.id ||
        (mp.freeBlockIds || []).includes(n.id)
    ) || null;
  }

  setSelectedNode(n) {
    this.selectedNode = n;
    this.renderInspector();
  }

  renderInspector() {
    if (!this.inspectorEl) return;
    this.inspectorEl.innerHTML = '';

    const n = this.selectedNode;
    if (!n) {
      const card = document.createElement('div');
      card.className = 'card';
      card.innerHTML = `
        <div class="card-title">ブロックを選択してください</div>
        <p style="margin:0;color:var(--fg-secondary);font-size:12px;">
          ブロックをクリックすると、ここにかんたんな説明・詳細設定・対応するC言語コードが表示されます。
        </p>
        <div style="font-size:11px;color:var(--fg-muted);">
          ショートカット: <span class="kbd">F5</span> 実行 / <span class="kbd">Ctrl+Z</span> 元に戻す / <span class="kbd">Ctrl+Y</span> やり直す
        </div>
      `;
      this.inspectorEl.append(card);
      return;
    }

    const info = describeAstBlock(n, (this.project.uiLevel || 'easy') === 'pro' ? 'pro' : 'easy');

    // 1. 概要カード（初心者向け）
    const infoCard = document.createElement('div');
    infoCard.className = 'card';
    infoCard.innerHTML = `
      <div class="card-title">
        <span>${info.title}</span>
        <span class="tag">${n.kind}</span>
      </div>
      <p style="margin:0;font-size:12px;color:var(--fg-primary);">${info.description || ''}</p>
      <details>
        <summary style="cursor:pointer;font-size:11.5px;color:var(--accent);font-weight:600;">🔍 C言語ではどう書くの？（ステップアップ）</summary>
        <p style="margin:6px 0 0;font-size:11.5px;color:var(--fg-secondary);">${info.detail || ''}</p>
        <div style="margin-top:5px;font-size:10.5px;color:var(--fg-muted);font-family:var(--font-mono);">内部ID: ${n.id}</div>
      </details>
    `;
    this.inspectorEl.append(infoCard);

    // 2. パラメータ詳細編集カード
    const editCard = document.createElement('div');
    editCard.className = 'card';
    const editTitle = document.createElement('div');
    editTitle.className = 'card-title';
    editTitle.textContent = '詳細設定';
    editCard.append(editTitle);

    const addTextField = (label, value, onChange, multiline = false) => {
      const row = document.createElement('div');
      row.className = 'field-row';
      const lbl = document.createElement('label');
      lbl.textContent = label;
      const inp = document.createElement(multiline ? 'textarea' : 'input');
      if (!multiline) inp.type = 'text';
      inp.value = value ?? '';
      inp.addEventListener('change', () => {
        onChange(inp.value);
        this.onAstMutated('設定変更');
        this.renderInspector();
      });
      row.append(lbl, inp);
      editCard.append(row);
    };

    const selectedPair = this._findPairForNode(n);
    if (n.kind === 'VarDecl') {
      addTextField('変数名', n.name, (v) => {
        const clean = v.trim() || n.name;
        if (selectedPair) this.onRenamePairDirect(selectedPair.id, clean);
        else n.name = clean;
      });
      addTextField('型 (const / volatile / _Atomic / * 等も可)', formatTypeSpec(n.typeSpec), (v) => {
        const parsed = parseTypeString(v);
        n.typeSpec = { ...parsed, isArray: n.typeSpec?.isArray, arraySize: n.typeSpec?.arraySize };
      });
      addTextField('初期値式', n.init ? generateExpr(n.init) : '', (v) => {
        n.init = v.trim() ? parseExprText(v) : null;
      });
    } else if (n.kind === 'FunctionDef' || n.kind === 'FunctionDecl') {
      addTextField('関数名', n.name, (v) => { n.name = v.trim() || n.name; });
      addTextField('戻り値の型', formatTypeSpec(n.returnType), (v) => { n.returnType = parseTypeString(v); });
    } else if (n.kind === 'IfStmt' || n.kind === 'WhileStmt' || n.kind === 'DoWhileStmt') {
      addTextField('条件式', generateExpr(n.test), (v) => { n.test = parseExprText(v, '1'); });
    } else if (n.kind === 'ForStmt') {
      addTextField('条件式', generateExpr(n.test), (v) => { n.test = v.trim() ? parseExprText(v) : null; });
      addTextField('更新式', generateExpr(n.update), (v) => { n.update = v.trim() ? parseExprText(v) : null; });
    } else if (n.kind === 'ReturnStmt') {
      addTextField('戻り値式 (voidの場合は空)', n.value ? generateExpr(n.value) : '', (v) => {
        n.value = v.trim() ? parseExprText(v) : null;
      });
    } else if (n.kind === 'ReallocStmt') {
      addTextField('対象ポインタ変数', n.varName, (v) => { n.varName = v.trim() || n.varName; });
      addTextField('新しいバイトサイズ式', generateExpr(n.sizeExpr), (v) => { n.sizeExpr = parseExprText(v, '64'); });
    } else if (n.kind === 'FreeStmt') {
      addTextField('解放するポインタ', typeof n.target === 'string' ? n.target : generateExpr(n.target), (v) => {
        const clean = v.trim();
        if (!clean) return;
        if (selectedPair) this.onRenamePairDirect(selectedPair.id, clean);
        else n.target = clean;
      });
      const cbRow = document.createElement('label');
      cbRow.style.cssText = 'display:flex;align-items:center;gap:6px;font-size:12px;cursor:pointer;';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = Boolean(n.setNullAfter);
      cb.addEventListener('change', () => {
        n.setNullAfter = cb.checked;
        this.onAstMutated('NULLクリア切替');
        this.renderInspector();
      });
      cbRow.append(cb, document.createTextNode('解放後に NULL を代入して安全化'));
      editCard.append(cbRow);
    } else if (n.kind === 'RawStmt' || n.kind === 'RawDecl') {
      addTextField('Raw C コード（そのまま保持されます）', n.code || '', (v) => { n.code = v; }, true);
    } else if (n.kind === 'ExprStmt') {
      addTextField('C式', generateExpr(n.expr), (v) => { n.expr = parseExprText(v); });
      if (n.expr?.callee?.name === 'cblocks_key_down') {
        const row = document.createElement('div');
        row.className = 'field-row';
        const lbl = document.createElement('label');
        lbl.textContent = 'キー選択プリセット';
        const sel = document.createElement('select');
        for (const k of KEY_OPTIONS) {
          const opt = document.createElement('option');
          opt.value = String(k.code);
          opt.textContent = `${k.label} (${k.code})`;
          sel.append(opt);
        }
        sel.addEventListener('change', () => {
          n.expr.args[0] = { id: n.expr.args[0]?.id || 'lit_key', kind: 'Literal', litType: 'int', raw: sel.value, value: Number(sel.value) };
          this.onAstMutated('キー変更');
          this.renderInspector();
        });
        row.append(lbl, sel);
        editCard.append(row);
      }
    } else if (n.kind === 'Comment') {
      addTextField('コメント文', n.text || '', (v) => { n.text = v; }, true);
    } else if (n.kind === 'IncludeDirective') {
      addTextField('ヘッダー名', n.header || '', (v) => { n.header = v.trim(); });
    } else if (n.kind === 'DefineDirective') {
      addTextField('マクロ名', n.name || '', (v) => { n.name = v.trim(); });
      addTextField('置換後の値', n.value || '', (v) => { n.value = v; });
    } else {
      const p = document.createElement('div');
      p.style.cssText = 'font-size:11.5px;color:var(--fg-muted);';
      p.textContent = 'このブロックはCコードエディタで直接詳細編集できます。';
      editCard.append(p);
    }

    this.inspectorEl.append(editCard);

    if (selectedPair) {
      const pairCard = document.createElement('div');
      pairCard.className = 'card';
      pairCard.innerHTML = `
        <div class="card-title">
          <span>🔗 ペア管理（セットで連動）</span>
          <span class="tag">${selectedPair.autoManaged ? '自動' : '手動'}</span>
        </div>
        <p style="margin:0;font-size:11.5px;color:var(--fg-secondary);">
          「<code>${selectedPair.variableName}</code>」を借りるブロックとお片づけブロックはセットでつながっています。どちらか片方を消すと、もう片方も自動で削除されます。
        </p>
      `;
      const pairDelBtn = document.createElement('button');
      pairDelBtn.type = 'button';
      pairDelBtn.className = 'btn';
      pairDelBtn.style.color = 'var(--err)';
      pairDelBtn.textContent = '🗑 ペアをセットで削除';
      pairDelBtn.addEventListener('click', () => this.onRemovePair(selectedPair.id));
      pairCard.append(pairDelBtn);
      this.inspectorEl.append(pairCard);
    }

    // 3. 対応するCコードプレビュー
    const codeCard = document.createElement('div');
    codeCard.className = 'card';
    const previewTitle = document.createElement('div');
    previewTitle.className = 'card-title';
    previewTitle.textContent = '対応するCコード';
    const pre = document.createElement('pre');
    pre.className = 'code-preview';
    const generated = generateC({ kind: 'TranslationUnit', items: [n] });
    pre.textContent = generated.code.trim() || '// (空)';
    codeCard.append(previewTitle, pre);
    this.inspectorEl.append(codeCard);
  }

  renderMemoryPairs() {
    if (!this.memoryEl) return;
    this.memoryEl.innerHTML = '';

    const note = document.createElement('div');
    note.className = 'disclaimer-banner';
    note.textContent = `現在の管理モード: ${this.project.memoryMode === 'auto' ? '自動管理' : this.project.memoryMode === 'assisted' ? '補助管理' : '手動管理'}。${SAFETY_DISCLAIMER}`;
    this.memoryEl.append(note);

    const pairs = this.project.memoryPairs || [];
    if (!pairs.length) {
      const empty = document.createElement('div');
      empty.className = 'card';
      empty.innerHTML = '<div class="card-title">MemoryPair はありません</div><p style="margin:0;font-size:12px;color:var(--fg-secondary);">「メモリ」カテゴリの malloc / calloc ブロックを追加すると、対応する free ブロックとペア管理情報がここに表示されます。</p>';
      this.memoryEl.append(empty);
      return;
    }

    for (const pair of pairs) {
      const card = document.createElement('div');
      card.className = 'card';
      card.innerHTML = `
        <div class="card-title">
          <span>${pair.allocationType}: <code>${pair.variableName}</code></span>
          <span class="tag">${pair.autoManaged ? '自動管理' : '手動管理'}</span>
        </div>
        <div style="font-size:11.5px;color:var(--fg-secondary);">
          所有権: <strong>${pair.ownership === 'transferred' ? '移動済み (関数外で解放)' : 'ローカル'}</strong><br>
          紐付き free 数: ${(pair.freeBlockIds || []).length} 件
          ${pair.transferReason ? `<div style="color:var(--info);margin-top:3px;">${pair.transferReason}</div>` : ''}
        </div>
      `;
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:5px;flex-wrap:wrap;';
      const toggleBtn = document.createElement('button');
      toggleBtn.type = 'button';
      toggleBtn.className = 'btn';
      toggleBtn.textContent = pair.autoManaged ? '手動管理へ' : '自動管理へ';
      toggleBtn.addEventListener('click', () => this.onTogglePairMode(pair.id));

      const renameBtn = document.createElement('button');
      renameBtn.type = 'button';
      renameBtn.className = 'btn';
      renameBtn.textContent = '名前変更';
      renameBtn.addEventListener('click', () => this.onRenamePair(pair.id, pair.variableName));

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn';
      delBtn.style.color = 'var(--err)';
      delBtn.textContent = 'ペア削除';
      delBtn.addEventListener('click', () => this.onRemovePair(pair.id));

      row.append(toggleBtn, renameBtn, delBtn);
      card.append(row);
      this.memoryEl.append(card);
    }
  }
}
