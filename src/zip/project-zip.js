/**
 * CBlocks セキュア ZIP 保存・復元モジュール
 * - 外部ライブラリ不要（標準 PKZIP 形式 + CRC32 + CompressionStream / DecompressionStream deflate-raw）
 * - 小さいエントリ (<= 64B) は互換性・安定性のため method 0 (STORE) を使用
 * - インポート時のセキュリティ検査:
 *   1. パストラバーサル (.. / 先頭スラッシュ / ドライブ文字 / ヌルバイト) 拒否
 *   2. ファイル数上限 (500)・単体サイズ上限 (25MB)・総展開サイズ上限 (64MB) で Zip Bomb 遮断
 *   3. 任意スクリプト・実行ファイル (.js/.bat/.ps1/.sh/.exe/.dll/.html) を検出し隔離（絶対に実行しない）
 */

import { dataUrlToBytes, bytesToDataUrl, detectAssetKind } from '../assets/asset-store.js';
import { generateMakefile, generateCMakeLists, generateLinkerScript } from '../build/targets.js';
import { generateGitHubWorkflowYaml } from '../build/github-actions.js';

const ZIP_LIMITS = {
  MAX_ENTRIES: 500,
  MAX_ENTRY_BYTES: 25 * 1024 * 1024,
  MAX_TOTAL_BYTES: 64 * 1024 * 1024,
};

const DANGEROUS_EXTS = new Set(['.js', '.mjs', '.cjs', '.bat', '.cmd', '.ps1', '.sh', '.exe', '.dll', '.so', '.dylib', '.html', '.htm', '.vbs', '.scr']);

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function isUnsafeZipPath(path) {
  if (!path || typeof path !== 'string') return true;
  if (path.includes('\0')) return true;
  if (path.startsWith('/') || path.startsWith('\\')) return true;
  if (/^[a-zA-Z]:/.test(path)) return true;
  const parts = path.replace(/\\/g, '/').split('/');
  return parts.some((p) => p === '..');
}

function hasDangerousExt(path) {
  const lower = path.toLowerCase();
  const dot = lower.lastIndexOf('.');
  if (dot === -1) return false;
  return DANGEROUS_EXTS.has(lower.slice(dot));
}

async function deflateRaw(bytes) {
  if (typeof CompressionStream !== 'function') return null;
  const cs = new CompressionStream('deflate-raw');
  const writer = cs.writable.getWriter();
  writer.write(bytes);
  writer.close();
  const buf = await new Response(cs.readable).arrayBuffer();
  return new Uint8Array(buf);
}

async function inflateRawWithLimit(compBytes, maxBytes) {
  if (typeof DecompressionStream !== 'function') {
    throw new Error('この実行環境は DecompressionStream をサポートしていません。');
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  writer.write(compBytes);
  writer.close();

  const reader = ds.readable.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error('展開後のサイズが上限を超過しました（Zip Bomb の可能性）。');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const ch of chunks) {
    out.set(ch, off);
    off += ch.byteLength;
  }
  return out;
}

/**
 * エントリ配列 [{ path, bytes }] から PKZIP バイト列を作成
 */
export async function buildZipArchive(entries) {
  const enc = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = enc.encode(entry.path.replace(/\\/g, '/'));
    const data = entry.bytes instanceof Uint8Array ? entry.bytes : enc.encode(String(entry.bytes));
    const crc = crc32(data);

    let method = 0;
    let payload = data;
    if (data.length > 64) {
      const deflated = await deflateRaw(data);
      if (deflated && deflated.length < data.length) {
        method = 8;
        payload = deflated;
      }
    }

    // Local File Header (30 bytes + name)
    const lfh = new Uint8Array(30 + nameBytes.length);
    const ldv = new DataView(lfh.buffer);
    ldv.setUint32(0, 0x04034b50, true);
    ldv.setUint16(4, 20, true); // version needed
    ldv.setUint16(6, 0x0800, true); // UTF-8 flag
    ldv.setUint16(8, method, true);
    ldv.setUint16(10, 0, true);
    ldv.setUint16(12, 0x5421, true);
    ldv.setUint32(14, crc, true);
    ldv.setUint32(18, payload.length, true);
    ldv.setUint32(22, data.length, true);
    ldv.setUint16(26, nameBytes.length, true);
    ldv.setUint16(28, 0, true);
    lfh.set(nameBytes, 30);

    // Central Directory File Header (46 bytes + name)
    const cdh = new Uint8Array(46 + nameBytes.length);
    const cdv = new DataView(cdh.buffer);
    cdv.setUint32(0, 0x02014b50, true);
    cdv.setUint16(4, 20, true);
    cdv.setUint16(6, 20, true);
    cdv.setUint16(8, 0x0800, true);
    cdv.setUint16(10, method, true);
    cdv.setUint16(12, 0, true);
    cdv.setUint16(14, 0x5421, true);
    cdv.setUint32(16, crc, true);
    cdv.setUint32(20, payload.length, true);
    cdv.setUint32(24, data.length, true);
    cdv.setUint16(28, nameBytes.length, true);
    cdv.setUint16(30, 0, true);
    cdv.setUint16(32, 0, true);
    cdv.setUint16(34, 0, true);
    cdv.setUint16(36, 0, true);
    cdv.setUint32(38, 0, true);
    cdv.setUint32(42, offset, true);
    cdh.set(nameBytes, 46);

    localParts.push(lfh, payload);
    centralParts.push(cdh);
    offset += lfh.length + payload.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const edv = new DataView(eocd.buffer);
  edv.setUint32(0, 0x06054b50, true);
  edv.setUint16(4, 0, true);
  edv.setUint16(6, 0, true);
  edv.setUint16(8, entries.length, true);
  edv.setUint16(10, entries.length, true);
  edv.setUint32(12, centralSize, true);
  edv.setUint32(16, offset, true);
  edv.setUint16(20, 0, true);

  const totalLen = offset + centralSize + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

/**
 * PKZIP バイト列をセキュリティ検査付きで展開
 */
export async function readZipArchiveSecure(zipBytes) {
  const bytes = zipBytes instanceof Uint8Array ? zipBytes : new Uint8Array(zipBytes);
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dec = new TextDecoder('utf-8');

  // EOCD 検索
  let eocdPos = -1;
  const minPos = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= minPos; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      eocdPos = i;
      break;
    }
  }
  if (eocdPos === -1) {
    throw new Error('有効なZIPファイルではありません (EOCDが見つかりません)。');
  }

  const entryCount = dv.getUint16(eocdPos + 10, true);
  if (entryCount > ZIP_LIMITS.MAX_ENTRIES) {
    throw new Error(`ZIP内のファイル数が上限 (${ZIP_LIMITS.MAX_ENTRIES}) を超えています。`);
  }
  let cdPos = dv.getUint32(eocdPos + 16, true);
  const entries = [];
  const quarantined = [];
  let totalUncompressed = 0;

  for (let i = 0; i < entryCount; i++) {
    if (cdPos + 46 > bytes.length || dv.getUint32(cdPos, true) !== 0x02014b50) {
      throw new Error('ZIPのセントラルディレクトリが破損しています。');
    }
    const method = dv.getUint16(cdPos + 10, true);
    const compSize = dv.getUint32(cdPos + 20, true);
    const uncompSize = dv.getUint32(cdPos + 24, true);
    const nameLen = dv.getUint16(cdPos + 28, true);
    const extraLen = dv.getUint16(cdPos + 30, true);
    const commentLen = dv.getUint16(cdPos + 32, true);
    const localOffset = dv.getUint32(cdPos + 42, true);

    const rawName = dec.decode(bytes.subarray(cdPos + 46, cdPos + 46 + nameLen));
    cdPos += 46 + nameLen + extraLen + commentLen;

    if (rawName.endsWith('/')) continue;

    // パストラバーサル拒否
    if (isUnsafeZipPath(rawName)) {
      throw new Error(`危険なパスを含むZIPエントリを拒否しました: ${rawName}`);
    }

    // 実行可能スクリプトは隔離（展開せずスキップ記録）
    if (hasDangerousExt(rawName)) {
      quarantined.push(rawName);
      continue;
    }

    if (uncompSize > ZIP_LIMITS.MAX_ENTRY_BYTES) {
      throw new Error(`単一ファイルサイズが上限 (25MB) を超過しています: ${rawName}`);
    }
    totalUncompressed += uncompSize;
    if (totalUncompressed > ZIP_LIMITS.MAX_TOTAL_BYTES) {
      throw new Error('ZIPの総展開サイズが上限 (64MB) を超過しています。');
    }

    if (localOffset + 30 > bytes.length || dv.getUint32(localOffset, true) !== 0x04034b50) {
      throw new Error(`ローカルヘッダーが破損しています: ${rawName}`);
    }
    const lNameLen = dv.getUint16(localOffset + 26, true);
    const lExtraLen = dv.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const compData = bytes.subarray(dataStart, dataStart + compSize);

    let data;
    if (method === 0) {
      if (compData.length > ZIP_LIMITS.MAX_ENTRY_BYTES) {
        throw new Error(`サイズ上限超過: ${rawName}`);
      }
      data = compData.slice();
    } else if (method === 8) {
      data = await inflateRawWithLimit(compData, Math.min(ZIP_LIMITS.MAX_ENTRY_BYTES, ZIP_LIMITS.MAX_TOTAL_BYTES));
    } else {
      throw new Error(`未対応のZIP圧縮方式です (method=${method}): ${rawName}`);
    }

    entries.push({ path: rawName.replace(/\\/g, '/'), bytes: data });
  }

  return { entries, quarantined };
}

/**
 * CBlocks プロジェクトを ZIP バイナリとしてエクスポート
 */
export async function exportProjectToZip(project, extRegistry = null) {
  const enc = new TextEncoder();
  const rootName = (project.name || 'MyCProject').replace(/[^a-zA-Z0-9_\-\u3000-\u9fff]/g, '_') || 'MyCProject';
  const snap = project.toSnapshot();
  const entries = [];

  // プロジェクト本体メタデータ (CBlocks専用)
  const assetRefs = (project.assets || []).map((a) => {
    const folder = a.kind === 'image' ? 'images' : a.kind === 'font' ? 'fonts' : a.kind === 'audio' ? 'audio' : 'video';
    const ext = (a.name.includes('.') ? a.name.split('.').pop() : (a.mimeType.split('/')[1] || 'bin')).replace(/[^a-z0-9]/gi, '');
    const filePath = `assets/${folder}/${a.id}.${ext}`;
    return { id: a.id, name: a.name, kind: a.kind, mimeType: a.mimeType, size: a.size, builtin: a.builtin, filePath };
  });

  const cblocksMeta = {
    format: 'cblocks-project',
    version: 1,
    name: project.name,
    cStandard: project.cStandard,
    target: project.target,
    memoryMode: project.memoryMode,
    enabledExtensions: project.enabledExtensions,
    palette: project.palette,
    memoryPairs: snap.memoryPairs,
    files: snap.files.map((f) => ({ id: f.id, path: f.path, kind: f.kind, ast: f.ast })),
    assets: assetRefs,
  };

  entries.push({ path: `${rootName}/project.cblocks`, bytes: enc.encode(JSON.stringify(cblocksMeta, null, 2)) });
  entries.push({
    path: `${rootName}/project.json`,
    bytes: enc.encode(JSON.stringify({
      name: project.name,
      cStandard: project.cStandard,
      target: project.target,
      memoryMode: project.memoryMode,
      extensions: project.enabledExtensions,
      fileCount: project.files.length,
    }, null, 2)),
  });

  // ソース・ヘッダーファイル
  for (const f of project.files) {
    entries.push({ path: `${rootName}/${f.path}`, bytes: enc.encode(f.text || '') });
  }

  // 使用中アセット
  for (const ref of assetRefs) {
    const asset = project.assets.find((a) => a.id === ref.id);
    if (!asset) continue;
    entries.push({ path: `${rootName}/${ref.filePath}`, bytes: dataUrlToBytes(asset.dataUrl) });
  }

  // 拡張機能設定
  entries.push({
    path: `${rootName}/extensions/enabled.json`,
    bytes: enc.encode(JSON.stringify({
      enabled: project.enabledExtensions,
      details: extRegistry ? extRegistry.getCompilerFlagsForProject(project) : {},
    }, null, 2)),
  });

  // ビルド設定 & Makefile / CMake / linker.ld / GitHub Actions
  entries.push({
    path: `${rootName}/build/config.json`,
    bytes: enc.encode(JSON.stringify({ target: project.target, cStandard: project.cStandard, ...project.buildConfig }, null, 2)),
  });
  entries.push({ path: `${rootName}/build/Makefile`, bytes: enc.encode(generateMakefile(project, extRegistry)) });
  entries.push({ path: `${rootName}/build/CMakeLists.txt`, bytes: enc.encode(generateCMakeLists(project, extRegistry)) });
  if (project.target === 'freestanding') {
    entries.push({ path: `${rootName}/build/linker.ld`, bytes: enc.encode(generateLinkerScript()) });
  }
  entries.push({ path: `${rootName}/.github/workflows/cblocks-build.yml`, bytes: enc.encode(generateGitHubWorkflowYaml(project)) });

  return buildZipArchive(entries);
}

/**
 * ZIP バイナリからプロジェクトスナップショットを安全に復元
 */
export async function importProjectFromZip(zipBytes) {
  const { entries, quarantined } = await readZipArchiveSecure(zipBytes);
  const dec = new TextDecoder('utf-8');

  // 共通のルートプレフィックスを剥がす
  const stripRoot = (p) => {
    const idx = p.indexOf('/');
    return idx === -1 ? p : p.slice(idx + 1);
  };
  const relMap = new Map();
  for (const e of entries) {
    relMap.set(e.path, e.bytes);
    relMap.set(stripRoot(e.path), e.bytes);
  }

  const cblocksEntry = entries.find((e) => e.path.endsWith('project.cblocks'));
  if (cblocksEntry) {
    const meta = JSON.parse(dec.decode(cblocksEntry.bytes));
    const files = [];
    for (const fmeta of meta.files || []) {
      const fBytes = relMap.get(fmeta.path);
      files.push({
        id: fmeta.id,
        path: fmeta.path,
        kind: fmeta.kind,
        text: fBytes ? dec.decode(fBytes) : '',
        ast: fmeta.ast,
      });
    }
    const assets = [];
    for (const ameta of meta.assets || []) {
      const aBytes = relMap.get(ameta.filePath);
      if (!aBytes) continue;
      assets.push({
        id: ameta.id,
        name: ameta.name,
        kind: ameta.kind || detectAssetKind(ameta.name, ameta.mimeType),
        mimeType: ameta.mimeType,
        size: aBytes.length,
        dataUrl: bytesToDataUrl(aBytes, ameta.mimeType),
        builtin: Boolean(ameta.builtin),
      });
    }
    return {
      snapshot: {
        name: meta.name || 'ImportedProject',
        cStandard: meta.cStandard || 'c17',
        target: meta.target || 'wasm',
        memoryMode: meta.memoryMode || 'auto',
        enabledExtensions: meta.enabledExtensions || ['ext.stdio', 'ext.stdlib_math'],
        files,
        memoryPairs: meta.memoryPairs || [],
        assets,
        palette: meta.palette,
      },
      quarantined,
    };
  }

  // 生の C プロジェクト ZIP フォールバック (.c / .h を収集)
  const files = [];
  for (const e of entries) {
    const rel = stripRoot(e.path);
    if (rel.endsWith('.c') || rel.endsWith('.h')) {
      files.push({ path: rel, text: dec.decode(e.bytes) });
    }
  }
  if (!files.length) {
    throw new Error('ZIP内に project.cblocks または .c / .h ファイルが見つかりません。');
  }
  return {
    snapshot: {
      name: 'ImportedCProject',
      cStandard: 'c17',
      target: 'wasm',
      memoryMode: 'auto',
      enabledExtensions: ['ext.stdio', 'ext.stdlib_math'],
      files,
      assets: [],
    },
    quarantined,
  };
}
