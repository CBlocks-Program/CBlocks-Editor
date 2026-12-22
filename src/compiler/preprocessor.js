/**
 * CBlocks 複数ファイル対応Cプリプロセッサ
 * - #include "..." (プロジェクト内 include/ src/ 相対パス解決)
 * - #include <...> (仮想標準ヘッダー & 拡張機能ヘッダー解決)
 * - #pragma once / インクルードガードによる二重展開防止
 * - #define オブジェクトマクロ & 関数風マクロ / #undef
 * - #ifdef / #ifndef / #if / #elif / #else / #endif
 * - 循環インクルード検出 & 日本語診断出力
 */

import { VIRTUAL_HEADERS } from '../extensions/extension-registry.js';

function evalIfExpression(expr, macros) {
  // defined(NAME) と defined NAME を置換
  let replaced = String(expr || '0').replace(/\bdefined\s*\(\s*([a-zA-Z_]\w*)\s*\)/g, (_, name) => (macros.has(name) ? '1' : '0'));
  replaced = replaced.replace(/\bdefined\s+([a-zA-Z_]\w*)/g, (_, name) => (macros.has(name) ? '1' : '0'));

  // 定義済みマクロ値を展開
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    replaced = replaced.replace(/\b([a-zA-Z_]\w*)\b/g, (id) => {
      if (macros.has(id)) {
        const m = macros.get(id);
        if (!m.params) {
          changed = true;
          return m.body || '0';
        }
      }
      return '0';
    });
    if (!changed) break;
  }

  // 安全な整数条件式評価 (許可トークンのみ)
  if (!/^[0-9xXa-fA-F\s+\-*/%()<>!=&|^~]+$/.test(replaced)) return false;
  try {
    // eslint-disable-next-line no-new-func
    const val = Function(`"use strict"; return (${replaced});`)();
    return Boolean(val);
  } catch {
    return false;
  }
}

function expandMacrosInLine(line, macros) {
  if (!line || macros.size === 0) return line;
  // 文字列リテラル・文字リテラル・行コメントを保護しながら識別子を置換
  const parts = line.match(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/.*|[a-zA-Z_]\w*|[^a-zA-Z_"'/]+|\/)/g);
  if (!parts) return line;

  for (let pass = 0; pass < 5; pass++) {
    let changed = false;
    const out = [];
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      if (!p || p[0] === '"' || p[0] === "'" || p.startsWith('//')) {
        out.push(p);
        continue;
      }
      if (/^[a-zA-Z_]\w*$/.test(p) && macros.has(p)) {
        const def = macros.get(p);
        if (!def.params) {
          out.push(def.body);
          changed = true;
          continue;
        }
        // 関数風マクロ: 直後が ( か確認
        let j = i + 1;
        while (j < parts.length && /^\s+$/.test(parts[j])) j++;
        if (parts[j] === '(' || (parts[j] && parts[j].trimStart().startsWith('('))) {
          const restJoined = parts.slice(j).join('');
          const openIdx = restJoined.indexOf('(');
          let depth = 0;
          let closeIdx = -1;
          for (let k = openIdx; k < restJoined.length; k++) {
            if (restJoined[k] === '(') depth++;
            else if (restJoined[k] === ')') {
              depth--;
              if (depth === 0) { closeIdx = k; break; }
            }
          }
          if (closeIdx !== -1) {
            const argStr = restJoined.slice(openIdx + 1, closeIdx);
            const args = [];
            let cur = '';
            let d = 0;
            for (const ch of argStr) {
              if (ch === ',' && d === 0) { args.push(cur.trim()); cur = ''; continue; }
              if (ch === '(') d++;
              else if (ch === ')') d--;
              cur += ch;
            }
            if (cur.trim() || def.params.length > 0) args.push(cur.trim());
            let expanded = def.body;
            def.params.forEach((param, pi) => {
              const val = args[pi] ?? '';
              expanded = expanded.replace(new RegExp(`\\b${param}\\b`, 'g'), val);
            });
            out.push(expanded);
            const tail = restJoined.slice(closeIdx + 1);
            const tailParts = tail.match(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/.*|[a-zA-Z_]\w*|[^a-zA-Z_"'/]+|\/)/g) || [];
            parts.splice(i, parts.length - i, expanded, ...tailParts);
            changed = true;
            continue;
          }
        }
      }
      out.push(p);
    }
    if (!changed) return out.join('');
    const joined = out.join('');
    const reparsed = joined.match(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\/\/.*|[a-zA-Z_]\w*|[^a-zA-Z_"'/]+|\/)/g);
    if (!reparsed) return joined;
    parts.splice(0, parts.length, ...reparsed);
  }
  return parts.join('');
}

/**
 * プロジェクト内の複数 .c / .h ファイルをプリプロセスして統合ソースを生成
 * @param {Array<{ path: string, kind: string, text: string }>} files
 * @param {{ cStandard?: string, target?: string, enabledExtensions?: string[] }} [opts]
 */
export function preprocessProject(files, opts = {}) {
  const diagnostics = [];
  const macros = new Map();
  const pragmaOnce = new Set();
  const fileMap = new Map();
  for (const f of files) {
    fileMap.set(f.path.replace(/\\/g, '/'), f);
  }

  // 組み込みマクロ
  const stdMap = { c11: '201112L', c17: '201710L', c23: '202311L' };
  macros.set('__STDC__', { params: null, body: '1' });
  macros.set('__STDC_VERSION__', { params: null, body: stdMap[opts.cStandard || 'c17'] || '201710L' });
  macros.set('__CBLOCKS__', { params: null, body: '1' });
  if ((opts.target || 'wasm') === 'wasm') {
    macros.set('__wasm__', { params: null, body: '1' });
    macros.set('__wasm32__', { params: null, body: '1' });
  }
  for (const extId of opts.enabledExtensions || []) {
    if (extId === 'ext.graphics') macros.set('CBLOCKS_ENABLE_GFX', { params: null, body: '1' });
    if (extId === 'ext.input') macros.set('CBLOCKS_ENABLE_INPUT', { params: null, body: '1' });
    if (extId === 'ext.audio') macros.set('CBLOCKS_ENABLE_AUDIO', { params: null, body: '1' });
  }

  const resolveHeader = (header, isSystem, fromPath) => {
    const clean = header.replace(/\\/g, '/');
    if (isSystem && VIRTUAL_HEADERS[clean]) {
      return { id: `<${clean}>`, text: VIRTUAL_HEADERS[clean], virtual: true };
    }
    // プロジェクト内を探索
    const candidates = [clean, `include/${clean}`, `src/${clean}`];
    if (fromPath.includes('/')) {
      const dir = fromPath.slice(0, fromPath.lastIndexOf('/'));
      candidates.unshift(`${dir}/${clean}`);
    }
    for (const c of candidates) {
      if (fileMap.has(c)) {
        return { id: c, text: fileMap.get(c).text, virtual: false };
      }
    }
    if (VIRTUAL_HEADERS[clean]) {
      return { id: `<${clean}>`, text: VIRTUAL_HEADERS[clean], virtual: true };
    }
    return null;
  };

  const emittedLines = [];
  const includedVirtually = new Set();

  const processText = (sourceText, filePath, stack = []) => {
    if (stack.includes(filePath)) {
      diagnostics.push({
        fileName: filePath,
        line: 1,
        column: 1,
        severity: 'error',
        message: `循環インクルードが検出されました: ${[...stack, filePath].join(' -> ')}`,
        hint: '#pragma once または #ifndef インクルードガードを追加してください。',
      });
      return;
    }
    if (pragmaOnce.has(filePath)) return;

    const lines = String(sourceText || '').replace(/\r\n/g, '\n').split('\n');
    const condStack = []; // [{ parentActive, active, matched }]
    const isActive = () => condStack.every((s) => s.active);

    for (let li = 0; li < lines.length; li++) {
      let line = lines[li];
      // バックスラッシュ継続行を結合
      while (line.endsWith('\\') && li + 1 < lines.length) {
        line = line.slice(0, -1) + lines[++li];
      }
      const trimmed = line.trim();

      if (trimmed.startsWith('#')) {
        const mDirective = trimmed.match(/^#\s*([a-zA-Z_]\w*)(?:\s+([\s\S]*))?$/);
        const dir = mDirective?.[1] || '';
        const arg = (mDirective?.[2] || '').trim();

        if (dir === 'ifdef' || dir === 'ifndef' || dir === 'if') {
          const parentActive = isActive();
          const cond = !parentActive
            ? false
            : dir === 'ifdef'
              ? macros.has(arg.split(/\s+/)[0])
              : dir === 'ifndef'
                ? !macros.has(arg.split(/\s+/)[0])
                : evalIfExpression(arg, macros);
          condStack.push({ parentActive, active: cond, matched: cond });
          continue;
        }
        if (dir === 'elif') {
          const top = condStack[condStack.length - 1];
          if (top) {
            const cond = top.parentActive && !top.matched && evalIfExpression(arg, macros);
            top.active = cond;
            if (cond) top.matched = true;
          }
          continue;
        }
        if (dir === 'else') {
          const top = condStack[condStack.length - 1];
          if (top) {
            top.active = top.parentActive && !top.matched;
            top.matched = true;
          }
          continue;
        }
        if (dir === 'endif') {
          condStack.pop();
          continue;
        }

        if (!isActive()) continue;

        if (dir === 'pragma' && arg === 'once') {
          pragmaOnce.add(filePath);
          continue;
        }
        if (dir === 'undef') {
          macros.delete(arg.split(/\s+/)[0]);
          continue;
        }
        if (dir === 'define') {
          const fm = arg.match(/^([a-zA-Z_]\w*)\(([^)]*)\)(?:\s+([\s\S]*))?$/);
          if (fm) {
            macros.set(fm[1], {
              params: fm[2].split(',').map((s) => s.trim()).filter(Boolean),
              body: (fm[3] || '').trim(),
            });
          } else {
            const om = arg.match(/^([a-zA-Z_]\w*)(?:\s+([\s\S]*))?$/);
            if (om) {
              macros.set(om[1], { params: null, body: (om[2] || '').trim() });
            }
          }
          continue;
        }
        if (dir === 'include') {
          const im = arg.match(/^([<"])([^>"]+)[>"]/);
          if (im) {
            const isSys = im[1] === '<';
            const hdr = im[2];
            const resolved = resolveHeader(hdr, isSys, filePath);
            if (!resolved) {
              diagnostics.push({
                fileName: filePath,
                line: li + 1,
                column: 1,
                severity: 'warning',
                message: `ヘッダーファイル '${hdr}' が見つかりません。`,
                hint: 'ファイル名またはインクルードパス、有効な拡張機能を確認してください。',
              });
              continue;
            }
            if (resolved.virtual) {
              if (includedVirtually.has(resolved.id)) continue;
              includedVirtually.add(resolved.id);
            }
            processText(resolved.text, resolved.id, [...stack, filePath]);
          }
          continue;
        }
        continue;
      }

      if (!isActive()) continue;
      emittedLines.push(expandMacrosInLine(line, macros));
    }

    if (condStack.length > 0) {
      diagnostics.push({
        fileName: filePath,
        line: lines.length,
        column: 1,
        severity: 'error',
        message: '#if / #ifdef / #ifndef に対応する #endif が不足しています。',
        hint: '#endif を追加してください。',
      });
    }
  };

  // 全 .c ファイルをリンク順に処理
  const cFiles = files.filter((f) => f.kind === 'c');
  // main.c を最後に配置して他ファイルの定義が先に解決されるようにする
  cFiles.sort((a, b) => {
    const am = a.path.endsWith('main.c') ? 1 : 0;
    const bm = b.path.endsWith('main.c') ? 1 : 0;
    return am - bm;
  });

  for (const cf of cFiles) {
    processText(cf.text, cf.path, []);
  }

  return {
    source: emittedLines.join('\n') + '\n',
    diagnostics,
    macros,
  };
}
