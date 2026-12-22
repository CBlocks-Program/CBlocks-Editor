/**
 * CBlocks メインタブビュー群
 * - 左パネル Files ツリー (追加 / フォルダ / 名前変更 / 複製 / 削除 / .c .h D&Dインポート)
 * - Assets タブ (画像/フォント/音声/動画 アップロード / プレビュー / リネーム / 削除)
 * - Extensions タブ (拡張機能有効化 / 詳細 / カスタム extension.json 導入)
 * - Build & Run タブ (ターゲット制約 / 最適化設定 / Makefile・CMake・linker.ld / GitHub Actions連携)
 */

import { ASSET_ACCEPT, addAssetFromFile, renameAsset, deleteAsset, formatBytes } from '../assets/asset-store.js';
import { TARGET_DEFINITIONS, generateMakefile, generateCMakeLists, generateLinkerScript } from '../build/targets.js';
import { generateGitHubWorkflowYaml, triggerGitHubWorkflow } from '../build/github-actions.js';
import { getStarterTemplates } from '../core/project-model.js';
import { C_STANDARDS } from '../core/ast.js';

export function renderFilesTree(container, project, callbacks) {
  container.innerHTML = '';

  const toolbar = document.createElement('div');
  toolbar.className = 'file-toolbar';
  toolbar.style.padding = '4px 6px';
  const makeBtn = (label, title, onClick) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn';
    b.style.cssText = 'padding:3px 6px;font-size:11px;';
    b.textContent = label;
    b.title = title;
    b.addEventListener('click', onClick);
    return b;
  };
  toolbar.append(
    makeBtn('＋ 追加', '.c / .h ファイルを追加', callbacks.onCreateFile),
    makeBtn('📁 フォルダ', 'フォルダを追加', callbacks.onCreateFolder),
    makeBtn('読込', '外部 .c / .h ファイルを読み込む', callbacks.onImportFiles),
  );
  if (callbacks.onOpenGitHub) {
    toolbar.append(makeBtn('🌐 引用', 'GitHubや名作Cコードを引用する', callbacks.onOpenGitHub));
  }

  const tplSel = document.createElement('select');
  tplSel.className = 'select-compact';
  tplSel.style.cssText = 'font-size:11px;padding:2px 4px;margin-inline-start:auto;max-inline-size:115px;';
  tplSel.ariaLabel = 'サンプルプロジェクトをえらぶ';
  const phOpt = document.createElement('option');
  phOpt.value = '';
  phOpt.textContent = 'サンプル ▾';
  tplSel.append(phOpt);
  for (const tpl of getStarterTemplates()) {
    const opt = document.createElement('option');
    opt.value = tpl.id;
    opt.textContent = tpl.name;
    tplSel.append(opt);
  }
  tplSel.addEventListener('change', () => {
    const found = getStarterTemplates().find((t) => t.id === tplSel.value);
    tplSel.value = '';
    if (found) callbacks.onLoadTemplate(found);
  });
  toolbar.append(tplSel);
  container.append(toolbar);

  const cardsWrap = document.createElement('div');
  cardsWrap.className = 'file-cards-grid';
  cardsWrap.addEventListener('dragover', (e) => {
    e.preventDefault();
    cardsWrap.classList.add('tree-drop-active');
  });
  cardsWrap.addEventListener('dragleave', () => cardsWrap.classList.remove('tree-drop-active'));
  cardsWrap.addEventListener('drop', (e) => {
    e.preventDefault();
    cardsWrap.classList.remove('tree-drop-active');
    if (e.dataTransfer?.files?.length) {
      callbacks.onDropExternalFiles(e.dataTransfer.files);
    }
  });

  for (const f of project.files) {
    const tile = document.createElement('div');
    tile.className = 'file-card-tile';
    if (project.activeFileId === f.id) tile.setAttribute('aria-current', 'true');
    tile.title = `${f.path}（クリックで開く）`;

    const badgeCls = f.kind === 'c' ? 'file-ext-c' : f.kind === 'h' ? 'file-ext-h' : 'file-ext-other';
    const labelBtn = document.createElement('button');
    labelBtn.type = 'button';
    labelBtn.style.cssText = 'border:none;background:transparent;padding:0;display:flex;align-items:center;gap:4px;cursor:pointer;color:inherit;font-weight:inherit;';
    labelBtn.innerHTML = `<span class="file-ext-badge ${badgeCls}">${f.kind === 'c' ? '.c' : f.kind === 'h' ? '.h' : 'f'}</span><span>${f.name}</span>${f.syncState === 'parse_error' ? '<span style="color:var(--err);font-weight:800;">!</span>' : ''}`;
    labelBtn.addEventListener('click', () => callbacks.onSelectFile(f.id));
    tile.append(labelBtn);

    if (project.activeFileId === f.id) {
      const ren = document.createElement('button');
      ren.type = 'button';
      ren.className = 'btn btn-ghost btn-icon';
      ren.style.cssText = 'min-inline-size:18px;min-block-size:18px;padding:0 2px;font-size:10px;';
      ren.textContent = '✎';
      ren.title = '名前変更';
      ren.addEventListener('click', (e) => { e.stopPropagation(); callbacks.onRenameFile(f); });

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'btn btn-ghost btn-icon';
      del.style.cssText = 'min-inline-size:18px;min-block-size:18px;padding:0 2px;font-size:10px;';
      del.textContent = '✕';
      del.title = '削除';
      del.addEventListener('click', (e) => { e.stopPropagation(); callbacks.onDeleteFile(f); });

      tile.append(ren, del);
    }

    cardsWrap.append(tile);
  }

  container.append(cardsWrap);
}

export function renderAssetsView(container, project, callbacks) {
  container.innerHTML = '';

  const head = document.createElement('div');
  head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;';
  head.innerHTML = `
    <div>
      <h2 style="margin:0;font-size:18px;">Assets（画像・フォント・音声・動画）</h2>
      <p style="margin:2px 0 0;color:var(--fg-secondary);font-size:12px;">
        すべての素材はファイル名ではなく一意の <code>Asset ID</code> で参照されます。名前を変更してもブロックは壊れません。
      </p>
    </div>
  `;
  const uploadLabel = document.createElement('label');
  uploadLabel.className = 'btn btn-primary';
  uploadLabel.textContent = '＋ 素材をアップロード';
  uploadLabel.style.cursor = 'pointer';
  const fileIn = document.createElement('input');
  fileIn.type = 'file';
  fileIn.multiple = true;
  fileIn.accept = ASSET_ACCEPT;
  fileIn.className = 'visually-hidden';
  fileIn.addEventListener('change', async () => {
    for (const f of fileIn.files || []) {
      try {
        await addAssetFromFile(project, f);
        callbacks.onLog?.(`[Assets] 追加しました: ${f.name}\n`, 'ok');
      } catch (err) {
        callbacks.onLog?.(`[Assets エラー] ${err.message}\n`, 'err');
      }
    }
    renderAssetsView(container, project, callbacks);
    callbacks.onAssetsChanged?.();
  });
  uploadLabel.append(fileIn);
  head.append(uploadLabel);
  container.append(head);

  const info = document.createElement('div');
  info.className = 'disclaimer-banner';
  info.textContent = '対応形式: PNG / JPG / SVG / WebP / TTF / OTF / WOFF2 / WAV / MP3 / OGG / MP4 / WebM（上限 15MB/ファイル）';
  container.append(info);

  const grid = document.createElement('div');
  grid.className = 'card-grid';

  for (const a of project.assets || []) {
    const card = document.createElement('div');
    card.className = 'card';

    const prev = document.createElement('div');
    prev.className = 'asset-preview';
    if (a.kind === 'image') {
      const img = document.createElement('img');
      img.src = a.dataUrl;
      img.alt = a.name;
      prev.append(img);
    } else if (a.kind === 'font') {
      prev.style.fontFamily = `"${a.id}", sans-serif`;
      prev.style.fontSize = '22px';
      prev.style.background = 'var(--bg-panel)';
      prev.textContent = 'あいう Abc 123';
    } else if (a.kind === 'audio') {
      const aud = document.createElement('audio');
      aud.controls = true;
      aud.src = a.dataUrl;
      aud.style.inlineSize = '92%';
      prev.append(aud);
    } else if (a.kind === 'video') {
      const vid = document.createElement('video');
      vid.controls = true;
      vid.src = a.dataUrl;
      prev.append(vid);
    }
    card.append(prev);

    const meta = document.createElement('div');
    meta.innerHTML = `
      <div style="font-weight:700;word-break:break-word;">${a.name}</div>
      <div style="font-size:10.5px;color:var(--fg-muted);font-family:var(--font-mono);">ID: ${a.id}</div>
      <div style="font-size:11px;color:var(--fg-secondary);">${a.kind} ・ ${formatBytes(a.size || 0)} ${a.builtin ? '・内蔵' : ''}</div>
    `;
    card.append(meta);

    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;gap:5px;flex-wrap:wrap;';
    const renBtn = document.createElement('button');
    renBtn.type = 'button';
    renBtn.className = 'btn';
    renBtn.textContent = '名前変更';
    renBtn.addEventListener('click', async () => {
      const nextName = await callbacks.onPrompt('アセット名の変更', '新しい表示名 (Asset ID は変わりません)', a.name);
      if (nextName) {
        renameAsset(project, a.id, nextName);
        renderAssetsView(container, project, callbacks);
        callbacks.onAssetsChanged?.();
      }
    });
    actions.append(renBtn);

    if (!a.builtin) {
      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn';
      delBtn.style.color = 'var(--err)';
      delBtn.textContent = '削除';
      delBtn.addEventListener('click', () => {
        deleteAsset(project, a.id);
        renderAssetsView(container, project, callbacks);
        callbacks.onAssetsChanged?.();
      });
      actions.append(delBtn);
    }
    card.append(actions);
    grid.append(card);
  }

  container.append(grid);
}

export function renderExtensionsView(container, project, extRegistry, callbacks) {
  container.innerHTML = '';

  const head = document.createElement('div');
  head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;';
  head.innerHTML = `
    <div>
      <h2 style="margin:0;font-size:18px;">Extensions（拡張機能パッケージ）</h2>
      <p style="margin:2px 0 0;color:var(--fg-secondary);font-size:12px;">
        C言語の基本構文とライブラリ機能を分離しています。導入するとブロック・ヘッダー・コンパイル設定が自動登録されます。
      </p>
    </div>
  `;

  const importLbl = document.createElement('label');
  importLbl.className = 'btn';
  importLbl.textContent = '＋ extension.json を導入';
  importLbl.style.cursor = 'pointer';
  const extFileIn = document.createElement('input');
  extFileIn.type = 'file';
  extFileIn.accept = '.json';
  extFileIn.className = 'visually-hidden';
  extFileIn.addEventListener('change', async () => {
    const f = extFileIn.files?.[0];
    if (!f) return;
    try {
      const manifest = JSON.parse(await f.text());
      const res = extRegistry.registerCustomManifest(manifest);
      if (!res.ok) {
        callbacks.onLog?.(`[拡張機能エラー] ${res.errors.join(' / ')}\n`, 'err');
      } else {
        extRegistry.toggle(project, res.extension.id, true);
        callbacks.onLog?.(`[拡張機能] 登録しました: ${res.extension.name} (${res.extension.version})\n`, 'ok');
        callbacks.onExtensionsChanged?.();
        renderExtensionsView(container, project, extRegistry, callbacks);
      }
    } catch (err) {
      callbacks.onLog?.(`[拡張機能エラー] JSONの解析に失敗しました: ${err.message}\n`, 'err');
    }
  });
  importLbl.append(extFileIn);
  head.append(importLbl);
  container.append(head);

  const grid = document.createElement('div');
  grid.className = 'card-grid';
  for (const ext of extRegistry.getAll()) {
    const enabled = extRegistry.isEnabled(project, ext.id);
    const card = document.createElement('div');
    card.className = `ext-card${enabled ? ' enabled' : ''}`;
    card.innerHTML = `
      <div class="card-title">
        <span>${ext.name}</span>
        <span class="tag">v${ext.version}</span>
      </div>
      <div style="font-size:10.5px;color:var(--fg-muted);font-family:var(--font-mono);">${ext.id}</div>
      <p style="margin:2px 0;font-size:12px;color:var(--fg-secondary);">${ext.description}</p>
      <div style="font-size:11px;">
        <strong>ヘッダー:</strong> ${ext.headers.map((h) => `<code>${h}</code>`).join(', ') || 'なし'}<br>
        <strong>対応ターゲット:</strong> ${ext.targets.map((t) => `<span class="tag">${t}</span>`).join('')}<br>
        <strong>権限:</strong> ${ext.permissions.map((p) => `<span class="tag">${p}</span>`).join('') || 'なし'}
        ${ext.dependencies.length ? `<br><strong>依存:</strong> ${ext.dependencies.join(', ')}` : ''}
      </div>
    `;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = enabled ? 'btn' : 'btn btn-primary';
    btn.textContent = enabled ? '有効（クリックで無効化）' : '導入・有効化する';
    btn.addEventListener('click', () => {
      extRegistry.toggle(project, ext.id, !enabled);
      callbacks.onExtensionsChanged?.();
      renderExtensionsView(container, project, extRegistry, callbacks);
    });
    card.append(btn);
    grid.append(card);
  }
  container.append(grid);
}

export function renderBuildView(container, project, extRegistry, callbacks) {
  container.innerHTML = '';

  const tdef = TARGET_DEFINITIONS[project.target] || TARGET_DEFINITIONS.wasm;
  const stdDef = C_STANDARDS[project.cStandard] || C_STANDARDS.c17;

  const head = document.createElement('div');
  head.innerHTML = `<h2 style="margin:0;font-size:18px;">Build &amp; Run（ターゲット・ビルド設定・GitHub Actions）</h2>`;
  container.append(head);

  // ターゲット選択カード
  const targetCard = document.createElement('div');
  targetCard.className = 'card';
  targetCard.innerHTML = `
    <div class="card-title">
      <span>現在のターゲット: ${tdef.name}</span>
      <span class="tag">${stdDef.short}</span>
    </div>
    <p style="margin:0;font-size:12px;">${tdef.summary}</p>
    <div style="font-size:11.5px;color:var(--fg-secondary);">
      <strong>ABI:</strong> <code>${tdef.abi}</code><br>
      <strong>入力方式:</strong> ${tdef.inputBackend}
    </div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px;">
      <div>
        <strong style="color:var(--ok);font-size:12px;">利用可能な機能</strong>
        <ul style="margin:4px 0 0;padding-inline-start:18px;font-size:11.5px;">${tdef.available.map((x) => `<li>${x}</li>`).join('')}</ul>
      </div>
      <div>
        <strong style="color:var(--warn);font-size:12px;">制約・注意点</strong>
        <ul style="margin:4px 0 0;padding-inline-start:18px;font-size:11.5px;">${tdef.limitations.map((x) => `<li>${x}</li>`).join('')}</ul>
      </div>
    </div>
    <div style="font-size:11.5px;color:var(--fg-secondary);">
      <strong>${stdDef.label}:</strong> ${stdDef.notes}<br>
      <strong>主な機能:</strong> ${stdDef.features.map((f) => `<span class="tag">${f}</span>`).join('')}
    </div>
  `;
  const runRow = document.createElement('div');
  runRow.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;';
  const runBtn = document.createElement('button');
  runBtn.type = 'button';
  runBtn.className = 'btn btn-run';
  runBtn.textContent = '▶ ブラウザ内 WASM でコンパイル＆実行';
  runBtn.addEventListener('click', callbacks.onRun);
  const buildBtn = document.createElement('button');
  buildBtn.type = 'button';
  buildBtn.className = 'btn';
  buildBtn.textContent = '⚙ ビルド検査のみ';
  buildBtn.addEventListener('click', callbacks.onBuild);
  runRow.append(runBtn, buildBtn);
  targetCard.append(runRow);
  container.append(targetCard);

  // Makefile / CMakeLists / linker.ld プレビュー
  const mkCard = document.createElement('div');
  mkCard.className = 'card';
  mkCard.innerHTML = `<div class="card-title">自動生成ビルドファイル (ZIP保存に同梱されます)</div>`;
  const mkPre = document.createElement('pre');
  mkPre.className = 'code-preview';
  mkPre.textContent = generateMakefile(project, extRegistry);
  mkCard.append(mkPre);
  if (project.target === 'freestanding') {
    const ldTitle = document.createElement('div');
    ldTitle.style.cssText = 'font-weight:700;font-size:12px;';
    ldTitle.textContent = 'build/linker.ld';
    const ldPre = document.createElement('pre');
    ldPre.className = 'code-preview';
    ldPre.textContent = generateLinkerScript();
    mkCard.append(ldTitle, ldPre);
  }
  const cmTitle = document.createElement('div');
  cmTitle.style.cssText = 'font-weight:700;font-size:12px;';
  cmTitle.textContent = 'build/CMakeLists.txt';
  const cmPre = document.createElement('pre');
  cmPre.className = 'code-preview';
  cmPre.textContent = generateCMakeLists(project, extRegistry);
  mkCard.append(cmTitle, cmPre);
  container.append(mkCard);

  // GitHub Actions 連携 (任意機能・トークン非保存)
  const ghCard = document.createElement('div');
  ghCard.className = 'card';
  ghCard.innerHTML = `
    <div class="card-title">
      <span>GitHub Actions ネイティブビルド連携（任意）</span>
      <span class="tag">トークン非保存</span>
    </div>
    <p style="margin:0;font-size:12px;color:var(--fg-secondary);">
      通常の編集・実行は GitHub なしで完結します。Windows (.exe) や Linux (ELF) 向けネイティブビルドが必要な場合、下のワークフローをリポジトリに配置して利用できます。
    </p>
  `;
  const repoRow = document.createElement('div');
  repoRow.style.cssText = 'display:grid;grid-template-columns:1fr 120px 1fr auto;gap:6px;align-items:end;';
  repoRow.innerHTML = `
    <div class="field-row"><label>リポジトリ (owner/repo)</label><input id="gh-repo" type="text" placeholder="username/my-c-app" value="${project.buildConfig?.githubRepo || ''}"></div>
    <div class="field-row"><label>ブランチ</label><input id="gh-branch" type="text" value="${project.buildConfig?.githubBranch || 'main'}"></div>
    <div class="field-row"><label>セッション限定トークン (保存しません)</label><input id="gh-token" type="password" placeholder="ghp_... (actions:write)" autocomplete="off"></div>
  `;
  const dispatchBtn = document.createElement('button');
  dispatchBtn.type = 'button';
  dispatchBtn.className = 'btn';
  dispatchBtn.textContent = 'ワークフロー実行';
  dispatchBtn.addEventListener('click', async () => {
    const repo = ghCard.querySelector('#gh-repo').value.trim();
    const branch = ghCard.querySelector('#gh-branch').value.trim() || 'main';
    const token = ghCard.querySelector('#gh-token').value;
    project.buildConfig.githubRepo = repo;
    project.buildConfig.githubBranch = branch;
    try {
      await triggerGitHubWorkflow({ repo, branch, sessionToken: token });
      callbacks.onLog?.(`[GitHub Actions] ビルド要求を送信しました: ${repo} (${branch})\n`, 'ok');
    } catch (err) {
      callbacks.onLog?.(`[GitHub Actions] ${err.message}\n`, 'err');
    }
  });
  repoRow.append(dispatchBtn);
  ghCard.append(repoRow);

  const yamlPre = document.createElement('pre');
  yamlPre.className = 'code-preview';
  yamlPre.textContent = generateGitHubWorkflowYaml(project);
  ghCard.append(yamlPre);
  container.append(ghCard);
}
