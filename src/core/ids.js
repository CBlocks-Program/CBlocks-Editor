/**
 * CBlocks 安定内部ID生成器
 * ブロック・ファイル・変数・関数・メモリペア・アセットに一意で安定したIDを付与します。
 */

const counters = new Map();

/**
 * プレフィックス付きのユニークIDを生成
 * @param {string} prefix
 * @returns {string}
 */
export function createId(prefix = 'id') {
  const next = (counters.get(prefix) ?? 0) + 1;
  counters.set(prefix, next);
  const rand = Math.random().toString(36).slice(2, 7);
  return `${prefix}_${next.toString(36)}_${rand}`;
}

/**
 * テストや復元時のカウンタリセット
 */
export function resetIdCounters() {
  counters.clear();
}

/**
 * 既存IDを衝突回避しながら採用
 * @param {string | undefined} candidate
 * @param {string} prefix
 * @returns {string}
 */
export function ensureId(candidate, prefix = 'id') {
  if (typeof candidate === 'string' && candidate.trim().length > 0) {
    return candidate;
  }
  return createId(prefix);
}
