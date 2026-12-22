/**
 * CBlocks インタラクティブ・ガイド機能（小5〜中学生にもやさしい図解付き！）
 * - 「箱 📦」と「箱を指さす矢印 👉」でポインタを直感的に理解（難しい用語をステップアップ欄に分離）
 * - 現在のターゲット・ABI に基づく WASM 実測 sizeof() テーブル
 * - 「机の上の箱」vs「レンタル倉庫の箱」メモリ図解
 */

import { compileCProjectToWasm, WASM32_ABI_SIZES, WASM_MEMORY_LAYOUT } from '../compiler/wasm-emitter.js';
import { createCBlocksWasmRuntime } from '../runtime/wasm-worker.js';
import { getStarterTemplates } from '../core/project-model.js';

let cachedLiveAbi = null;

async function probeLiveWasmAbi() {
  if (cachedLiveAbi) return cachedLiveAbi;
  const probeSource = `
#include <stddef.h>
int sz_char(void) { return (int)sizeof(char); }
int sz_bool(void) { return (int)sizeof(_Bool); }
int sz_short(void) { return (int)sizeof(short); }
int sz_int(void) { return (int)sizeof(int); }
int sz_long(void) { return (int)sizeof(long); }
int sz_llong(void) { return (int)sizeof(long long); }
int sz_float(void) { return (int)sizeof(float); }
int sz_double(void) { return (int)sizeof(double); }
int sz_ptr(void) { return (int)sizeof(void *); }
int sz_size_t(void) { return (int)sizeof(size_t); }
int al_char(void) { return (int)_Alignof(char); }
int al_bool(void) { return (int)_Alignof(_Bool); }
int al_short(void) { return (int)_Alignof(short); }
int al_int(void) { return (int)_Alignof(int); }
int al_long(void) { return (int)_Alignof(long); }
int al_llong(void) { return (int)_Alignof(long long); }
int al_float(void) { return (int)_Alignof(float); }
int al_double(void) { return (int)_Alignof(double); }
int al_ptr(void) { return (int)_Alignof(void *); }
int al_size_t(void) { return (int)_Alignof(size_t); }
`;
  const compiled = compileCProjectToWasm(
    [{ path: 'src/abi_probe.c', kind: 'c', text: probeSource }],
    { cStandard: 'c17', target: 'wasm' }
  );
  if (!compiled.ok) return null;
  const memory = new WebAssembly.Memory({ initial: WASM_MEMORY_LAYOUT.INITIAL_PAGES, maximum: 8 });
  const runtime = createCBlocksWasmRuntime(memory);
  const { instance } = await WebAssembly.instantiate(compiled.wasm, { env: runtime.env });
  const ex = instance.exports;
  cachedLiveAbi = [
    { type: 'char / unsigned char', size: ex.sz_char(), align: ex.al_char(), note: '1文字の小さな箱' },
    { type: '_Bool / bool', size: ex.sz_bool(), align: ex.al_bool(), note: 'はい / いいえ の箱' },
    { type: 'short', size: ex.sz_short(), align: ex.al_short(), note: '小さめの整数の箱' },
    { type: 'int', size: ex.sz_int(), align: ex.al_int(), note: 'ふつうの整数の箱 (ILP32)' },
    { type: 'long', size: ex.sz_long(), align: ex.al_long(), note: 'wasm32 では int と同じ' },
    { type: 'long long', size: ex.sz_llong(), align: ex.al_llong(), note: 'とても大きな整数の箱' },
    { type: 'float', size: ex.sz_float(), align: ex.al_float(), note: '小数の箱（かるい）' },
    { type: 'double', size: ex.sz_double(), align: ex.al_double(), note: '小数の箱（くわしい）' },
    { type: 'void * / T * (矢印)', size: ex.sz_ptr(), align: ex.al_ptr(), note: '箱を指さす矢印のサイズ' },
    { type: 'size_t', size: ex.sz_size_t(), align: ex.al_size_t(), note: '箱の大きさを表す数' },
  ];
  return cachedLiveAbi;
}

const POINTER_SVG = `
<svg viewBox="0 0 600 185" xmlns="http://www.w3.org/2000/svg" style="inline-size:100%;max-inline-size:600px;block-size:auto;display:block;border-radius:10px;background:#0f172a;">
  <defs>
    <marker id="arrHead" markerWidth="12" markerHeight="12" refX="10" refY="6" orient="auto">
      <path d="M0,1 L11,6 L0,11 Z" fill="#facc15"/>
    </marker>
  </defs>
  <text x="24" y="30" fill="#e2e8f0" font-size="14" font-weight="bold">「箱」と「矢印（ポインタ）」のカンタンなイメージ</text>

  <!-- 矢印の箱 p -->
  <rect x="44" y="64" width="160" height="82" rx="12" fill="#e64d4d" stroke="#fecaca" stroke-width="2.5"/>
  <text x="124" y="92" text-anchor="middle" fill="#fff" font-size="13" font-weight="bold">👉 矢印 p</text>
  <text x="124" y="118" text-anchor="middle" fill="#fef08a" font-size="12" font-weight="bold">「xの箱」を指してるよ</text>
  <text x="124" y="136" text-anchor="middle" fill="#fee2e2" font-size="10">int *p = &amp;x;</text>

  <!-- 繋がる矢印 -->
  <path d="M206 105 C265 105, 300 105, 366 105" stroke="#facc15" stroke-width="6" fill="none" marker-end="url(#arrHead)"/>
  <text x="288" y="88" text-anchor="middle" fill="#facc15" font-size="12" font-weight="bold">*p = 42; で</text>
  <text x="288" y="130" text-anchor="middle" fill="#93c5fd" font-size="11">矢印の先の箱を書きかえ！</text>

  <!-- ほんものの箱 x -->
  <rect x="378" y="54" width="180" height="102" rx="14" fill="#ff8c1a" stroke="#fde68a" stroke-width="3"/>
  <text x="468" y="82" text-anchor="middle" fill="#fff" font-size="14" font-weight="bold">📦 箱 x</text>
  <rect x="418" y="96" width="100" height="44" rx="22" fill="#fff"/>
  <text x="468" y="125" text-anchor="middle" fill="#1e293b" font-size="22" font-weight="bold">10 → 42</text>
</svg>
`;

const GUIDES = [
  {
    id: 'basics',
    title: '1. C言語ってなに？',
    simple: 'ブロックは上から順番に動きます。「🚩 プログラムがはじまったとき」の中に入れたブロックからスタートします！',
    detail: 'C言語はゲーム機・ロボット・OSなどを作る本物のプログラミング言語です。すべての文はセミコロン ; で終わり、{ } でまとまりを作ります。',
    code: `#include <stdio.h>\n\nint main(void) {\n    printf("こんにちは、CBlocks！\\n");\n    return 0;\n}`,
  },
  {
    id: 'variables',
    title: '2. データの箱（変数）',
    simple: 'スコアやキャラクターの場所など、数をしまっておくのが「箱」です。一度作れば何度でも中身を入れかえられます。',
    detail: 'C言語では「変数」と呼びます。const を付けると書きかえできない安全な箱（定数）になります。',
    code: `int score = 100;\nconst int MAX_HP = 500;\nscore = score + 50;`,
  },
  {
    id: 'types',
    title: '3. 箱の種類とサイズ (ABI)',
    simple: '「整数」「小数」「1文字」など、入れるものにぴったり合った箱の種類があります。大きさは環境によって変わるよ。',
    detail: 'C言語では箱の大きさを決めつけず、sizeof(型) で調べます。下の表は、いまブラウザの中の WASM コンパイラで実際に測ったサイズです！',
    showAbiTable: true,
    code: `printf("int=%d, double=%d, void*=%d\\n",\n       (int)sizeof(int), (int)sizeof(double), (int)sizeof(void *));`,
  },
  {
    id: 'pointers',
    title: '4. 矢印（ポインタ）のひみつ',
    simple: '「アドレス」なんてむずかしい言葉は覚えなくてOK！ポインタは「別の箱を直接指さす矢印 👉」のこと。矢印の先を書きかえると、ほんものの箱の中身が変身します！',
    detail: 'C言語では「箱を指さす矢印」のことを『ポインタ』と呼びます。&x は「xの箱を指す矢印を作る」、*p は「矢印 p の先にある箱をのぞく/書きかえる」という意味です。',
    showPointerSvg: true,
    templateId: 'starter_pointer_arrow',
    code: `int x = 10;\nint *p = &x;   // xの箱を指す矢印を作る\n*p = 42;       // 矢印の先を書きかえる -> x が 42 になる！`,
  },
  {
    id: 'memory',
    title: '5. 箱を借りる・お片づけ',
    simple: 'ふつうの箱は「机の上」に置かれ、終わると自動で片づきます。実行中に数がふえるときは「レンタル倉庫」から箱を借りて、使い終わったら必ずお片づけして返します！',
    detail: 'C言語では「机の上」をスタック、「レンタル倉庫」をヒープ (malloc / calloc / realloc / free) と呼びます。CBlocksは「自動お片づけペア」で返し忘れを防ぎます。',
    showMemoryDiagram: true,
    templateId: 'starter_memory',
    code: `int *buf = (int *)malloc(sizeof(int) * 4);\nif (buf != NULL) {\n    buf[0] = 100;\n    free(buf);\n    buf = NULL;\n}`,
  },
  {
    id: 'functions',
    title: '6. あたらしい命令（関数）',
    simple: 'よく使うブロックのまとまりに名前をつけて、オリジナル命令にできます。同じことを何度も書かなくてすみます！',
    detail: 'C言語では「関数」と呼びます。ファイルを分けるときは .h ヘッダーファイルに命令の形を先に知らせます。',
    code: `int add(int a, int b) {\n    return a + b;\n}`,
  },
  {
    id: 'arrays',
    title: '7. 並び箱（配列）',
    simple: '同じ種類の箱を、一列にズラッと並べてまとめられるのが「並び箱」です。番号は 0 番目から数えるよ！',
    detail: 'C言語では「配列」と呼びます。範囲外の番号をさわると危険なので、CBlocksのチェック機能が見守ってくれます。',
    code: `int arr[4] = { 10, 20, 30, 40 };\narr[2] = 99; // 0〜3 番目が使える`,
  },
  {
    id: 'structs',
    title: '8. まとまりカード（構造体）',
    simple: '勇者の「x座標・y座標・HP」のように、関係の深い箱を1枚のカードにひとまとめにできます。',
    detail: 'C言語では struct（構造体）、同じスペースを別解釈で使えるものを union（共用体）と呼びます。',
    code: `typedef struct {\n    int x;\n    int y;\n} Point;\n\nPoint p = { 10, 20 };`,
  },
  {
    id: 'compile',
    title: '9. 動かすしくみ（コンパイル）',
    simple: '「🚩 うごかす」を押すと、ブロックが本物のC言語になり、ブラウザで超高速に動く形へ変換されます！',
    detail: '流れ: ブロック/Cコード → 内部AST → Cコード → プリプロセッサ → 構文解析 → WebAssembly生成 → Web Worker実行。',
    code: `// Browser / WASM: ブラウザの中でそのまま動く\n// Native C: Windows / Linux のアプリにする\n// Freestanding: OSづくり向け`,
  },
  {
    id: 'graphics',
    title: '10. 画面描画・ゲーム作り',
    simple: '丸・四角・文字・画像スタンプと「マウスがうごいたとき」を組み合わせるだけで、本格的なゲームが作れるよ！',
    detail: '「🌐 GitHub引用」からミニピンポンやバブルソート棒グラフを読み込んで改造してみるのもおすすめです。',
    templateId: 'starter_graphics',
    code: `cblocks_window_open(640, 400, "Demo");\ncblocks_clear_rgba(18, 24, 42, 255);\ncblocks_draw_image_stamp("ast_img_star", 320, 200, 96, 96, 0, 100);\ncblocks_present();`,
  },
];

export function renderGuidesView(container, project, callbacks = {}) {
  container.innerHTML = '';

  const nav = document.createElement('div');
  nav.className = 'guides-nav';
  const content = document.createElement('div');
  content.className = 'page-scroll';

  let activeId = GUIDES[3].id; // 最初にわかりやすい矢印(ポインタ)を見つけてもらいやすく

  const drawContent = () => {
    const g = GUIDES.find((x) => x.id === activeId) || GUIDES[0];
    nav.querySelectorAll('button').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.guideId === g.id));
    });

    content.innerHTML = '';
    const head = document.createElement('div');
    head.innerHTML = `<h2 style="margin:0;font-size:20px;">${g.title}</h2>`;
    content.append(head);

    const simpleCard = document.createElement('div');
    simpleCard.className = 'card';
    simpleCard.innerHTML = `
      <div class="card-title">🌱 かんたんせつめい</div>
      <p style="margin:0;font-size:13.5px;line-height:1.6;">${g.simple}</p>
    `;
    content.append(simpleCard);

    if (g.showPointerSvg) {
      const svgCard = document.createElement('div');
      svgCard.className = 'card';
      svgCard.innerHTML = `<div class="card-title">👉 ひと目でわかる「箱と矢印」図解</div>${POINTER_SVG}`;
      content.append(svgCard);
    }

    const detailCard = document.createElement('div');
    detailCard.className = 'card';
    detailCard.innerHTML = `
      <details>
        <summary style="cursor:pointer;font-weight:700;color:var(--accent);">🔍 C言語ではどう呼ぶの？（ステップアップ）</summary>
        <p style="margin:8px 0 0;font-size:12.5px;color:var(--fg-secondary);">${g.detail}</p>
      </details>
    `;
    content.append(detailCard);

    if (g.showAbiTable) {
      const abiCard = document.createElement('div');
      abiCard.className = 'card';
      const targetNote = project.target === 'native'
        ? '※ Native C はOS依存（Windows x64: long=4, void*=8 / Linux x64: long=8, void*=8）。下表は現在のブラウザ内WASM実測値です。'
        : project.target === 'freestanding'
          ? '※ Freestanding は対象CPU依存です。下表は現在のブラウザ内WASM実測値です。'
          : '下表はブラウザ内 C→WASM コンパイラで sizeof() / _Alignof() を実際に実行して測ったサイズです。';

      const renderRows = (rows) => rows.map((row) => `
        <tr>
          <td><code>${row.type}</code></td>
          <td><strong>${row.size}</strong></td>
          <td>${row.align}</td>
          <td>${row.note}</td>
        </tr>
      `).join('');

      abiCard.innerHTML = `
        <div class="card-title">
          <span>ABI 型サイズ表 (${project.target})</span>
          <span class="tag" id="abi-probe-badge">WASM実測中...</span>
        </div>
        <p style="margin:0;font-size:11.5px;color:var(--fg-secondary);">${targetNote}</p>
        <table class="abi-table">
          <thead><tr><th>箱の種類（型）</th><th>サイズ (byte)</th><th>ならべ方</th><th>メモ</th></tr></thead>
          <tbody id="abi-table-body">${renderRows(cachedLiveAbi || WASM32_ABI_SIZES)}</tbody>
        </table>
      `;
      content.append(abiCard);

      probeLiveWasmAbi().then((liveRows) => {
        const tbody = abiCard.querySelector('#abi-table-body');
        const badge = abiCard.querySelector('#abi-probe-badge');
        if (liveRows && tbody && badge) {
          tbody.innerHTML = renderRows(liveRows);
          badge.textContent = 'WASMコンパイラ実測値';
        }
      }).catch(() => {});
    }

    if (g.showMemoryDiagram) {
      const memCard = document.createElement('div');
      memCard.className = 'card';
      memCard.innerHTML = `
        <div class="card-title">🎒 机の上 vs レンタル倉庫（スペースの使い分け）</div>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(175px,1fr));gap:8px;font-size:12px;">
          <div style="padding:10px;border-radius:8px;background:rgba(255,140,26,0.14);border:1.5px solid #FF8C1A;">
            <strong>📦 机の上（スタック）</strong><br>ふつうの箱が置かれる場所。<br><small>命令が終わると自動で片づくよ！</small>
          </div>
          <div style="padding:10px;border-radius:8px;background:rgba(153,102,255,0.14);border:1.5px solid #9966FF;">
            <strong>🎒 レンタル倉庫（ヒープ）</strong><br>「新しい箱を借りる」で使う場所。<br><small>終わったら必ずお片づけして返すよ！</small>
          </div>
          <div style="padding:10px;border-radius:8px;background:rgba(230,77,77,0.14);border:1.5px solid #E64D4D;">
            <strong>🚧 立ち入り禁止ゾーン</strong><br>空っぽの矢印 (NULL) ガード。<br><small>うっかりさわったら安全にストップ！</small>
          </div>
        </div>
      `;
      content.append(memCard);
    }

    const codeCard = document.createElement('div');
    codeCard.className = 'card';
    codeCard.innerHTML = `<div class="card-title">本物のCコードで書くとこうなるよ</div>`;
    const pre = document.createElement('pre');
    pre.className = 'code-preview';
    pre.textContent = g.code;
    codeCard.append(pre);

    const tplMatch = g.templateId ? getStarterTemplates().find((t) => t.id === g.templateId) : null;
    if (tplMatch && callbacks.onLoadTemplate) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-primary';
      btn.style.alignSelf = 'flex-start';
      btn.textContent = `「${tplMatch.name}」を開いて動かす！`;
      btn.addEventListener('click', () => callbacks.onLoadTemplate(tplMatch));
      codeCard.append(btn);
    }
    content.append(codeCard);
  };

  for (const g of GUIDES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'guide-nav-btn';
    btn.dataset.guideId = g.id;
    btn.textContent = g.title;
    btn.addEventListener('click', () => {
      activeId = g.id;
      drawContent();
    });
    nav.append(btn);
  }

  container.append(nav, content);
  drawContent();
}
