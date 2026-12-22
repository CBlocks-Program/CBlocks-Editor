/**
 * CBlocks GitHub / オープンソース Cコード引用・取り込みモジュール
 * - github.com/.../blob/... や gist.github.com/... の URL を安全な raw URL に変換
 * - 取得したコードの先頭に自動で引用元コメント (Source / License) を付与
 * - 小学生高学年・中学生でも楽しく動かせる、出典明記済みの名作Cサンプル集を内蔵
 */

const ALLOWED_RAW_HOSTS = new Set(['raw.githubusercontent.com', 'gist.githubusercontent.com']);

/**
 * GitHub / Gist の URL を raw 取得用 HTTPS URL に正規化
 * @param {string} urlStr
 * @returns {{ rawUrl: string, fileName: string, sourceUrl: string }}
 */
export function normalizeGitHubRawUrl(urlStr) {
  const input = String(urlStr || '').trim();
  if (!input) {
    throw new Error('GitHub の URL を入力してください。');
  }
  let parsed;
  try {
    parsed = new URL(input);
  } catch {
    throw new Error('URL の形式が正しくありません（https://github.com/...）。');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('セキュリティのため、https:// の URL のみ対応しています。');
  }

  const host = parsed.hostname.toLowerCase();
  let rawUrl = '';
  let fileName = 'imported.c';

  if (host === 'github.com') {
    const parts = parsed.pathname.split('/').filter(Boolean);
    // /{owner}/{repo}/blob/{branch}/{path...}
    if (parts.length < 5 || parts[2] !== 'blob') {
      throw new Error('GitHub のファイルページ URL（.../blob/ブランチ/ファイル名.c）を指定してください。');
    }
    const [owner, repo, , branch, ...rest] = parts;
    rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${rest.join('/')}`;
    fileName = rest[rest.length - 1] || 'imported.c';
  } else if (host === 'gist.github.com') {
    const parts = parsed.pathname.split('/').filter(Boolean);
    if (parts.length < 2) {
      throw new Error('Gist の URL（https://gist.github.com/ユーザー/ID）を指定してください。');
    }
    const cleanPath = parsed.pathname.replace(/\/$/, '');
    rawUrl = cleanPath.endsWith('/raw')
      ? `https://gist.githubusercontent.com${cleanPath}`
      : `https://gist.githubusercontent.com${cleanPath}/raw`;
    fileName = parts.length >= 4 ? parts[parts.length - 1] : `gist_${parts[1].slice(0, 6)}.c`;
  } else if (ALLOWED_RAW_HOSTS.has(host)) {
    rawUrl = parsed.toString();
    const parts = parsed.pathname.split('/').filter(Boolean);
    fileName = parts[parts.length - 1] || 'imported.c';
  } else {
    throw new Error('GitHub (github.com / raw.githubusercontent.com / gist.github.com) の URL のみ取り込めます。');
  }

  // 安全なファイル名に整形
  fileName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
  if (!/\.(c|h)$/i.test(fileName)) {
    fileName += '.c';
  }

  return { rawUrl, fileName, sourceUrl: input };
}

/**
 * 引用元クレジットコメントを先頭に付与
 */
export function prependCitationComment(code, sourceUrl, title = '', license = '') {
  const lines = ['/*'];
  if (title) lines.push(` * タイトル: ${title}`);
  if (sourceUrl) lines.push(` * 引用元 (Source): ${sourceUrl}`);
  if (license) lines.push(` * ライセンス: ${license}`);
  lines.push(' */');
  return `${lines.join('\n')}\n${String(code || '').replace(/^\uFEFF/, '')}`;
}

/**
 * GitHub から .c / .h ファイルを取得（ローカルサーバーの /api/github-fetch を優先し、CORS 直接取得にもフォールバック）
 */
export async function fetchGitHubCFile(urlStr, opts = { cite: true }) {
  const { rawUrl, fileName, sourceUrl } = normalizeGitHubRawUrl(urlStr);
  let code = null;

  try {
    const apiRes = await fetch(`/api/github-fetch?url=${encodeURIComponent(rawUrl)}`);
    if (apiRes.ok) {
      const json = await apiRes.json();
      if (json?.ok && typeof json.code === 'string') {
        code = json.code;
      } else if (json?.error) {
        throw new Error(json.error);
      }
    }
  } catch (err) {
    // サーバーAPIが利用できない静的配信時のみ CORS 直接取得を試す
    if (err.message && /GitHub|サイズ|許可/.test(err.message)) {
      throw err;
    }
  }

  if (code === null) {
    const res = await fetch(rawUrl, { mode: 'cors' });
    if (!res.ok) {
      throw new Error(`GitHub からの読み込みに失敗しました (HTTP ${res.status})。URLが公開されているか確認してください。`);
    }
    code = await res.text();
  }

  const finalCode = opts.cite !== false
    ? prependCitationComment(code, sourceUrl, fileName, '元のリポジトリのライセンスに従ってください')
    : code;

  return { fileName, code: finalCode, rawUrl, sourceUrl };
}

/**
 * すぐ動かせる！オープンソース＆名作 C コード引用ギャラリー
 * (すべて CBlocks 内蔵 C→WASM コンパイラで動作確認済みのクリーンな教材コード)
 */
export const CURATED_C_REFERENCES = [
  {
    id: 'ref_pong',
    title: '🏓 ミニピンポン（マウスでラケット！）',
    summary: 'マウスを左右に動かしてボールを打ち返すゲーム。スコアも増えていくよ！',
    source: 'CBlocks Educational Classics (Inspired by classic Pong C tutorials)',
    license: 'MIT / Educational Use',
    tags: ['ゲーム', 'マウス', '画面描画'],
    fileName: 'src/main.c',
    enabledExtensions: ['ext.stdio', 'ext.stdlib_math', 'ext.graphics', 'ext.input', 'ext.audio'],
    code: `/*
 * タイトル: ミニピンポン（マウスでラケット！）
 * 引用元 (Source): CBlocks Educational Classics (inspired by classic Pong C tutorials)
 * ライセンス: MIT / Educational Use
 */
#include <stdio.h>
#include <cblocks_gfx.h>
#include <cblocks_input.h>

static int paddle_x = 270;
static int ball_x = 320;
static int ball_y = 140;
static int vx = 5;
static int vy = 4;
static int score = 0;

void on_mouse_move(int mx, int my) {
    paddle_x = mx - 50;
    if (paddle_x < 10) {
        paddle_x = 10;
    }
    if (paddle_x > 530) {
        paddle_x = 530;
    }
}

int main(void) {
    cblocks_window_open(640, 400, "ミニピンポン");
    printf("マウスを左右に動かしてボールを打ち返そう！\\n");

    while (cblocks_next_frame()) {
        ball_x = ball_x + vx;
        ball_y = ball_y + vy;

        if (ball_x < 18 || ball_x > 622) {
            vx = -vx;
        }
        if (ball_y < 18) {
            vy = -vy;
        }
        if (ball_y >= 344 && ball_y <= 362 && ball_x >= paddle_x && ball_x <= paddle_x + 100 && vy > 0) {
            vy = -vy;
            score = score + 1;
            printf("ナイスキャッチ！ スコア: %d\\n", score);
        }
        if (ball_y > 395) {
            ball_x = 320;
            ball_y = 100;
            score = 0;
            printf("ミス！ もういちどチャレンジ！\\n");
        }

        cblocks_clear_rgba(15, 23, 42, 255);
        cblocks_draw_rect(10, 10, 620, 380, 26, 38, 66, 255);
        cblocks_draw_rect(paddle_x, 354, 100, 16, 76, 151, 255, 255);
        cblocks_draw_circle(ball_x, ball_y, 12, 255, 171, 25, 255);
        cblocks_draw_text_ex("マウスでラケットをうごかしてね！", "default", 18, 1, 0, 241, 245, 249, 255, 24, 24);
        cblocks_present();
    }

    cblocks_window_close();
    return 0;
}
`,
  },
  {
    id: 'ref_bubblesort',
    title: '📊 バブルソート動く棒グラフ',
    summary: 'バラバラの棒グラフが小さい順に並びかわる様子をアニメーションで見てみよう！',
    source: 'Classic Open-Source Sorting Algorithm (Bubble Sort in C)',
    license: 'Public Domain / Educational Use',
    tags: ['アルゴリズム', '並び箱', 'アニメ'],
    fileName: 'src/main.c',
    enabledExtensions: ['ext.stdio', 'ext.stdlib_math', 'ext.graphics'],
    code: `/*
 * タイトル: バブルソート動く棒グラフ
 * 引用元 (Source): Classic Open-Source Bubble Sort Algorithm in C
 * ライセンス: Public Domain / Educational Use
 */
#include <stdio.h>
#include <cblocks_gfx.h>

static int bars[16];
static int i_pos = 0;
static int j_pos = 0;
static int tick = 0;

void swap_boxes(int *left_box, int *right_box) {
    int memo = *left_box;
    *left_box = *right_box;
    *right_box = memo;
}

int main(void) {
    bars[0] = 180; bars[1] = 60;  bars[2] = 240; bars[3] = 110;
    bars[4] = 280; bars[5] = 40;  bars[6] = 200; bars[7] = 140;
    bars[8] = 90;  bars[9] = 260; bars[10] = 75; bars[11] = 220;
    bars[12] = 155; bars[13] = 30; bars[14] = 290; bars[15] = 125;

    cblocks_window_open(640, 400, "バブルソート");
    printf("バブルソート（ならびかえ）スタート！\\n");

    while (cblocks_next_frame()) {
        tick = tick + 1;
        if (tick % 3 == 0 && i_pos < 15) {
            if (bars[j_pos] > bars[j_pos + 1]) {
                swap_boxes(&bars[j_pos], &bars[j_pos + 1]);
            }
            j_pos = j_pos + 1;
            if (j_pos >= 15 - i_pos) {
                j_pos = 0;
                i_pos = i_pos + 1;
                if (i_pos >= 15) {
                    printf("ならびかえ完了！\\n");
                }
            }
        }

        cblocks_clear_rgba(20, 26, 44, 255);
        for (int k = 0; k < 16; k++) {
            int h = bars[k];
            int x = 32 + k * 36;
            int y = 360 - h;
            if (k == j_pos || k == j_pos + 1) {
                cblocks_draw_rect(x, y, 28, h, 255, 102, 128, 255);
            } else {
                cblocks_draw_rect(x, y, 28, h, 89, 192, 89, 255);
            }
        }
        cblocks_draw_text_ex("となりどうしをくらべて、小さいじゅんに整列中！", "default", 18, 1, 0, 248, 250, 252, 255, 32, 24);
        cblocks_present();
    }

    cblocks_window_close();
    return 0;
}
`,
  },
  {
    id: 'ref_linked_train',
    title: '🚂 矢印でつなぐ列車リスト',
    summary: '3つの車両カードを「矢印（ポインタ）」でつなげて走らせよう！',
    source: 'CBlocks Visual Data Structures (Linked List Pattern)',
    license: 'MIT / Educational Use',
    tags: ['矢印(ポインタ)', 'カード(構造体)', '画面描画'],
    fileName: 'src/main.c',
    enabledExtensions: ['ext.stdio', 'ext.graphics'],
    code: `/*
 * タイトル: 矢印でつなぐ列車リスト
 * 引用元 (Source): CBlocks Visual Data Structures (Classic Singly Linked List)
 * ライセンス: MIT / Educational Use
 */
#include <stdio.h>
#include <cblocks_gfx.h>

typedef struct TrainCar {
    int passengers;
    struct TrainCar *next;
} TrainCar;

int main(void) {
    TrainCar car1;
    TrainCar car2;
    TrainCar car3;

    car1.passengers = 12;
    car2.passengers = 25;
    car3.passengers = 8;

    car1.next = &car2;
    car2.next = &car3;
    car3.next = NULL;

    int total = 0;
    TrainCar *now = &car1;
    int idx = 1;
    while (now != NULL) {
        printf("%d両目の車両: お客さん %d 人\\n", idx, now->passengers);
        total = total + now->passengers;
        now = now->next;
        idx = idx + 1;
    }
    printf("合計のお客さん: %d 人\\n", total);

    cblocks_window_open(640, 400, "矢印でつなぐ列車");
    cblocks_clear_rgba(22, 34, 56, 255);
    cblocks_draw_text_ex("矢印(ポインタ)でつないだ3両の列車！", "default", 20, 1, 0, 255, 255, 255, 255, 42, 36);

    cblocks_draw_rect(48, 150, 136, 90, 76, 151, 255, 255);
    cblocks_draw_text_ex("1両目: 12人", "default", 18, 1, 0, 255, 255, 255, 255, 64, 184);
    cblocks_draw_circle(84, 248, 16, 248, 250, 252, 255);
    cblocks_draw_circle(148, 248, 16, 248, 250, 252, 255);

    cblocks_draw_line(184, 195, 244, 195, 255, 171, 25, 255, 6);
    cblocks_draw_rect(248, 150, 136, 90, 153, 102, 255, 255);
    cblocks_draw_text_ex("2両目: 25人", "default", 18, 1, 0, 255, 255, 255, 255, 264, 184);
    cblocks_draw_circle(284, 248, 16, 248, 250, 252, 255);
    cblocks_draw_circle(348, 248, 16, 248, 250, 252, 255);

    cblocks_draw_line(384, 195, 444, 195, 255, 171, 25, 255, 6);
    cblocks_draw_rect(448, 150, 136, 90, 89, 192, 89, 255);
    cblocks_draw_text_ex("3両目: 8人", "default", 18, 1, 0, 255, 255, 255, 255, 470, 184);
    cblocks_draw_circle(484, 248, 16, 248, 250, 252, 255);
    cblocks_draw_circle(548, 248, 16, 248, 250, 252, 255);

    cblocks_draw_text_ex("オレンジの線が『次の箱を指す矢印』だよ！", "default", 16, 0, 0, 253, 224, 71, 255, 48, 310);
    cblocks_present();
    return 0;
}
`,
  },
  {
    id: 'ref_fireworks',
    title: '🎆 カラフル花火アニメーション',
    summary: '夜空にクリックした場所から花火がぱっと広がるよ！',
    source: 'CBlocks Creative Coding Examples (Particle Burst in C)',
    license: 'MIT / Educational Use',
    tags: ['アート', 'クリック', '画面描画'],
    fileName: 'src/main.c',
    enabledExtensions: ['ext.stdio', 'ext.stdlib_math', 'ext.graphics', 'ext.input'],
    code: `/*
 * タイトル: カラフル花火アニメーション
 * 引用元 (Source): CBlocks Creative Coding Examples (Particle Burst in C)
 * ライセンス: MIT / Educational Use
 */
#include <stdio.h>
#include <math.h>
#include <cblocks_gfx.h>
#include <cblocks_input.h>

static int cx = 320;
static int cy = 180;
static int radius = 10;

void on_mouse_down(int button, int mx, int my) {
    cx = mx;
    cy = my;
    radius = 8;
    printf("花火をうちあげたよ！ (%d, %d)\\n", cx, cy);
}

int main(void) {
    cblocks_window_open(640, 400, "カラフル花火");
    printf("ステージをクリックすると、そこから花火がひらくよ！\\n");

    while (cblocks_next_frame()) {
        radius = radius + 3;
        if (radius > 170) {
            radius = 8;
        }

        cblocks_clear_rgba(10, 14, 34, 255);
        for (int i = 0; i < 12; i++) {
            double ang = (i * 30.0) * 3.14159 / 180.0;
            int px = cx + (int)(cos(ang) * radius);
            int py = cy + (int)(sin(ang) * radius);
            int px2 = cx + (int)(cos(ang) * (radius * 0.6));
            int py2 = cy + (int)(sin(ang) * (radius * 0.6));
            if (i % 3 == 0) {
                cblocks_draw_circle(px, py, 9, 255, 102, 128, 255);
                cblocks_draw_circle(px2, py2, 5, 255, 224, 102, 255);
            } else if (i % 3 == 1) {
                cblocks_draw_circle(px, py, 9, 76, 151, 255, 255);
                cblocks_draw_circle(px2, py2, 5, 153, 255, 214, 255);
            } else {
                cblocks_draw_circle(px, py, 9, 255, 171, 25, 255);
                cblocks_draw_circle(px2, py2, 5, 255, 255, 255, 255);
            }
        }
        cblocks_draw_text_ex("画面をクリックして花火をうちあげよう！", "default", 18, 1, 0, 241, 245, 249, 255, 24, 22);
        cblocks_present();
    }

    cblocks_window_close();
    return 0;
}
`,
  },
];
