/**
 * CBlocks Assets マネージャー
 * 画像 (PNG/JPG/SVG/WebP)、フォント (TTF/OTF/WOFF2)、音声 (WAV/MP3/OGG)、動画 (MP4/WebM) を
 * ファイル名ではなく不変の Asset ID で参照管理します。
 */

import { createId } from '../core/ids.js';

export const ASSET_ACCEPT = '.png,.jpg,.jpeg,.svg,.webp,.ttf,.otf,.woff2,.wav,.mp3,.ogg,.mp4,.webm';

const STARTER_STAR_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#fde047"/>
      <stop offset="55%" stop-color="#f59e0b"/>
      <stop offset="100%" stop-color="#ef4444"/>
    </linearGradient>
  </defs>
  <path d="M64 8 L80 44 L120 48 L90 74 L98 114 L64 94 L30 114 L38 74 L8 48 L48 44 Z" fill="url(#g)" stroke="#ffffff" stroke-width="5" stroke-linejoin="round"/>
  <circle cx="51" cy="64" r="5" fill="#1e293b"/>
  <circle cx="77" cy="64" r="5" fill="#1e293b"/>
  <path d="M52 79 Q64 89 76 79" fill="none" stroke="#1e293b" stroke-width="4" stroke-linecap="round"/>
</svg>`;

const STARTER_CHIP_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <rect x="24" y="24" width="80" height="80" rx="14" fill="#1e293b" stroke="#38bdf8" stroke-width="6"/>
  <rect x="42" y="42" width="44" height="44" rx="6" fill="#0ea5e9"/>
  <text x="64" y="72" text-anchor="middle" fill="#fff" font-family="monospace" font-size="28" font-weight="bold">C</text>
</svg>`;

function svgToDataUrl(svg) {
  const bytes = new TextEncoder().encode(svg);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return `data:image/svg+xml;base64,${btoa(bin)}`;
}

export function detectAssetKind(fileName = '', mimeType = '') {
  const lower = fileName.toLowerCase();
  const mime = (mimeType || '').toLowerCase();
  if (mime.startsWith('image/') || /\.(png|jpe?g|svg|webp)$/.test(lower)) return 'image';
  if (mime.includes('font') || /\.(ttf|otf|woff2)$/.test(lower)) return 'font';
  if (mime.startsWith('audio/') || /\.(wav|mp3|ogg)$/.test(lower)) return 'audio';
  if (mime.startsWith('video/') || /\.(mp4|webm)$/.test(lower)) return 'video';
  return 'other';
}

export function getBuiltinStarterAssets() {
  return [
    {
      id: 'ast_img_star',
      name: 'スター（内蔵スタンプ）',
      kind: 'image',
      mimeType: 'image/svg+xml',
      size: STARTER_STAR_SVG.length,
      dataUrl: svgToDataUrl(STARTER_STAR_SVG),
      builtin: true,
    },
    {
      id: 'ast_img_chip',
      name: 'Cチップ（内蔵スタンプ）',
      kind: 'image',
      mimeType: 'image/svg+xml',
      size: STARTER_CHIP_SVG.length,
      dataUrl: svgToDataUrl(STARTER_CHIP_SVG),
      builtin: true,
    },
  ];
}

/**
 * 不足していれば内蔵スターターアセットをプロジェクトへ追加
 */
export function ensureStarterAssets(project) {
  if (!Array.isArray(project.assets)) project.assets = [];
  for (const starter of getBuiltinStarterAssets()) {
    if (!project.assets.some((a) => a.id === starter.id)) {
      project.assets.push({ ...starter });
    }
  }
}

/**
 * DataURL -> ArrayBuffer 変換（FontFace登録・ZIP出力用）
 */
export function dataUrlToBytes(dataUrl) {
  if (!dataUrl || typeof dataUrl !== 'string') return new Uint8Array(0);
  const comma = dataUrl.indexOf(',');
  if (comma === -1) return new Uint8Array(0);
  const meta = dataUrl.slice(0, comma);
  const body = dataUrl.slice(comma + 1);
  if (meta.includes(';base64')) {
    const bin = atob(body);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  return new TextEncoder().encode(decodeURIComponent(body));
}

export function bytesToDataUrl(bytes, mimeType = 'application/octet-stream') {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${mimeType};base64,${btoa(bin)}`;
}

/**
 * Fileオブジェクトからプロジェクトにアセットを追加
 */
export async function addAssetFromFile(project, file) {
  const kind = detectAssetKind(file.name, file.type);
  if (kind === 'other') {
    throw new Error(`未対応のアセット形式です: ${file.name}`);
  }
  const MAX_ASSET_BYTES = 15 * 1024 * 1024;
  if (file.size > MAX_ASSET_BYTES) {
    throw new Error(`アセットサイズが大きすぎます (上限 15MB): ${file.name}`);
  }

  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  const extMimeMap = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', svg: 'image/svg+xml', webp: 'image/webp',
    ttf: 'font/ttf', otf: 'font/otf', woff2: 'font/woff2',
    wav: 'audio/wav', mp3: 'audio/mpeg', ogg: 'audio/ogg',
    mp4: 'video/mp4', webm: 'video/webm',
  };
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const mimeType = file.type || extMimeMap[ext] || 'application/octet-stream';
  const idPrefix = kind === 'image' ? 'ast_img' : kind === 'font' ? 'ast_fnt' : kind === 'audio' ? 'ast_aud' : 'ast_vid';
  const asset = {
    id: createId(idPrefix),
    name: file.name,
    kind,
    mimeType,
    size: file.size,
    dataUrl: bytesToDataUrl(bytes, mimeType),
    builtin: false,
  };

  project.pushUndoSnapshot('アセット追加');
  project.assets.push(asset);

  if (kind === 'font') {
    await registerFontAsset(asset);
  }
  project.emit('assets:changed', { action: 'add', asset });
  return asset;
}

/**
 * ブラウザの document.fonts にカスタムフォントを Asset ID 名で登録
 */
export async function registerFontAsset(asset) {
  if (!asset || asset.kind !== 'font') return false;
  if (typeof globalThis.FontFace !== 'function' || !globalThis.document?.fonts) return false;
  try {
    const bytes = dataUrlToBytes(asset.dataUrl);
    const face = new FontFace(asset.id, bytes.buffer);
    await face.load();
    globalThis.document.fonts.add(face);
    return true;
  } catch (err) {
    console.warn('[CBlocks] カスタムフォント読込に失敗:', asset.name, err);
    return false;
  }
}

export async function registerAllFontAssets(project) {
  for (const asset of project.assets || []) {
    if (asset.kind === 'font') {
      await registerFontAsset(asset);
    }
  }
}

export function renameAsset(project, assetId, newName) {
  const asset = (project.assets || []).find((a) => a.id === assetId);
  if (!asset || !newName?.trim()) return null;
  project.pushUndoSnapshot('アセット名変更');
  asset.name = newName.trim();
  // ID は変更しないため、参照しているブロックは一切壊れない
  project.emit('assets:changed', { action: 'rename', asset });
  return asset;
}

export function deleteAsset(project, assetId) {
  const idx = (project.assets || []).findIndex((a) => a.id === assetId);
  if (idx === -1) return false;
  project.pushUndoSnapshot('アセット削除');
  const [removed] = project.assets.splice(idx, 1);
  project.emit('assets:changed', { action: 'delete', asset: removed });
  return true;
}

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}
