/**
 * CBlocks ブロックカタログ（Scratch 3.0 フレンドリー表現 + 本格Cモード切替対応）
 * - デフォルト「🌱 やさしい表示 (easy)」では「箱 📦」「箱を指さす矢印 👉」「箱を借りる/返す 🎒🧹」を使い、
 *   小学生高学年・中学生でも直感的に組み立てられます（アドレス・間接参照などの専門用語を表面から排除）。
 * - ステップアップ詳細欄や「⚙️ C言語モード (pro)」で、いつでも本物のC言語の仕組みを確認できます。
 */

import { node, createTypeSpec, parseTypeString } from '../core/ast.js';
import { parseC } from '../parser/c-parser.js';

export const BLOCK_CATEGORIES = [
  { id: 'basic',    icon: '📦', label: 'データの箱',   proLabel: '基本',       color: 'var(--cat-basic)' },
  { id: 'expr',     icon: '🧮', label: '計算・くらべる', proLabel: '演算・式',   color: 'var(--cat-expr)' },
  { id: 'control',  icon: '🔁', label: '制御',         proLabel: '制御',       color: 'var(--cat-control)' },
  { id: 'graphics', icon: '🎨', label: '画面・スタンプ', proLabel: '画面描画',   color: 'var(--cat-graphics)', extensionId: 'ext.graphics' },
  { id: 'input',    icon: '🖱', label: 'マウス・キー',  proLabel: '入力',       color: 'var(--cat-input)', extensionId: 'ext.input' },
  { id: 'stdio',    icon: '💬', label: '文字を表示',    proLabel: '入出力',     color: 'var(--cat-stdio)', extensionId: 'ext.stdio' },
  { id: 'audio',    icon: '🔊', label: '音',           proLabel: '音声',       color: 'var(--cat-audio)', extensionId: 'ext.audio' },
  { id: 'func',     icon: '🚩', label: 'はじまり・命令', proLabel: '関数',       color: 'var(--cat-func)' },
  { id: 'pointer',  icon: '👉', label: '矢印と並び箱',  proLabel: 'ポインタ',   color: 'var(--cat-pointer)' },
  { id: 'memory',   icon: '🎒', label: '箱を借りる',    proLabel: 'メモリ',     color: 'var(--cat-memory)' },
  { id: 'type',     icon: '🗂', label: 'カードと型',    proLabel: '型・構造体', color: 'var(--cat-type)' },
  { id: 'preproc',  icon: '📚', label: '道具箱・準備',  proLabel: '前処理',     color: 'var(--cat-preproc)' },
  { id: 'raw',      icon: '💻', label: 'Cコード直接',   proLabel: 'Raw C',      color: 'var(--cat-raw)' },
];

/**
 * 簡易式テキストを AST Expr に変換
 */
export function parseExprText(text, fallbackRaw = '0') {
  const s = (text ?? '').trim() || fallbackRaw;
  const wrapped = `int __x = (${s});`;
  const res = parseC(wrapped, { fileName: '<expr>' });
  if (res.diagnostics.filter((d) => d.severity === 'error').length === 0) {
    const init = res.ast.items[0]?.init;
    if (init) return init;
  }
  return node('RawExpr', { code: s });
}

/**
 * 全ブロックテンプレート定義
 */
export const BLOCK_CATALOG = [
  // ===== 基本（データの箱） =====
  {
    id: 'var_int',
    category: 'basic',
    title: '数の箱を作って 0 を入れる',
    proTitle: '整数型の変数を作る',
    shortC: 'int x = 0;',
    description: '数をしまっておくための「名前つきの箱」を用意します。',
    detail: 'C言語では「int 型の変数宣言」と言います。右の設定から小数(float/double)や文字(char)の箱にも変えられます。',
    result: '箱 x が使えるようになります。',
    std: 'C11+',
    create: () => node('VarDecl', {
      name: 'x',
      typeSpec: createTypeSpec('int'),
      init: node('Literal', { litType: 'int', raw: '0', value: 0 }),
    }),
  },
  {
    id: 'const_var',
    category: 'basic',
    title: '中身を変えられない箱を作る',
    proTitle: '書き換え不可の定数を作る',
    shortC: 'const int LIMIT = 100;',
    description: '一度入れたら、あとから書きかえられない安全な箱（定数）を作ります。',
    detail: 'C言語では const 修飾子を付けた宣言と言います。うっかり書きかえてしまうミスを防げます。',
    result: '変更できない定数の箱が作られます。',
    std: 'C11+',
    create: () => node('VarDecl', {
      name: 'LIMIT',
      typeSpec: createTypeSpec('int', { qualifiers: ['const'] }),
      init: node('Literal', { litType: 'int', raw: '100', value: 100 }),
    }),
  },
  {
    id: 'var_assign',
    category: 'basic',
    title: '箱に新しい値を入れる',
    proTitle: '変数に値を入れる',
    shortC: 'x = 10;',
    description: 'もう作ってある箱に、あたらしい数や計算結果を入れます。',
    detail: 'C言語の代入文です。= のほか +=, -=, *=, /= なども使えます。',
    result: '箱の中身が新しくなります。',
    std: 'C11+',
    create: () => node('ExprStmt', {
      expr: node('AssignExpr', {
        op: '=',
        target: node('Identifier', { name: 'x' }),
        value: node('Literal', { litType: 'int', raw: '10', value: 10 }),
      }),
    }),
  },
  {
    id: 'var_inc',
    category: 'basic',
    title: '箱の数を 1 ふやす',
    proTitle: '変数を1増やす',
    shortC: 'x++;',
    description: '箱に入っている数を 1 だけ増やします。スコアや回数カウントに便利！',
    detail: 'C言語ではインクリメント演算子 ++ と呼びます。',
    result: 'x が x + 1 になります。',
    std: 'C11+',
    create: () => node('ExprStmt', {
      expr: node('UnaryExpr', { op: '++', operand: node('Identifier', { name: 'x' }), postfix: true }),
    }),
  },
  {
    id: 'scope_block',
    category: 'basic',
    title: '小さなへや（区切り）を作る',
    proTitle: 'スコープ（区切り）を作る',
    shortC: '{ ... }',
    description: '中に入れた箱が、外へもれないように区切る枠を作ります。',
    detail: 'C言語の複合文 (スコープ) です。波括弧 { } の中で作ったローカル変数は外からは見えません。',
    result: '新しい区切り範囲が作られます。',
    std: 'C11+',
    create: () => node('BlockStmt', { statements: [] }),
  },
  {
    id: 'comment',
    category: 'basic',
    title: 'メモ（コメント）を書く',
    proTitle: 'コメントを書く',
    shortC: '// メモ',
    description: '動きには影響しない「自分や友だちへの説明メモ」を書きます。',
    detail: 'C言語の行コメント // または複数行コメント /* */ を生成します。',
    result: '読みやすいメモが残ります。',
    std: 'C11+',
    create: () => node('Comment', { text: 'ここに説明を書きます', multiline: false }),
  },

  // ===== 計算・くらべる =====
  {
    id: 'expr_stmt',
    category: 'expr',
    title: 'けいさんして箱に入れる',
    proTitle: '計算・式を実行する',
    shortC: 'y = (a + b) * 2;',
    description: 'たし算・ひき算・かけ算・わり算や、くらべる計算を自由に実行します。',
    detail: 'C言語の全15段階の演算子優先順位に対応した任意の式文を記述できます。',
    result: '式が計算されて実行されます。',
    std: 'C11+',
    create: () => node('ExprStmt', { expr: parseExprText('x = (a + b) * 2') }),
  },
  {
    id: 'expr_cast',
    category: 'expr',
    title: '数の種類をかえて箱に入れる',
    proTitle: '型変換（キャスト）代入',
    shortC: 'x = (int)val;',
    description: '小数を整数にするなど、値の種類（型）を切りかえて入れます。',
    detail: 'C言語の明示的キャスト (Type)expr です。',
    result: '変換した値が箱に入ります。',
    std: 'C11+',
    create: () => node('ExprStmt', {
      expr: node('AssignExpr', {
        op: '=',
        target: node('Identifier', { name: 'x' }),
        value: node('CastExpr', { typeSpec: parseTypeString('int'), expr: node('Literal', { litType: 'float', raw: '3.14', value: 3.14 }) }),
      }),
    }),
  },
  {
    id: 'expr_ternary',
    category: 'expr',
    title: '条件で2つから値を選ぶ',
    proTitle: '三項演算子 (?:)',
    shortC: 'm = (a > b) ? a : b;',
    description: '条件に合っていれば左の値、ちがえば右の値をえらびます。',
    detail: 'C言語の三項演算子 cond ? expr1 : expr2 を生成します。',
    result: 'えらばれた値が箱に入ります。',
    std: 'C11+',
    create: () => node('ExprStmt', {
      expr: node('AssignExpr', {
        op: '=',
        target: node('Identifier', { name: 'x' }),
        value: node('TernaryExpr', {
          test: parseExprText('a > b'),
          consequent: node('Identifier', { name: 'a' }),
          alternate: node('Identifier', { name: 'b' }),
        }),
      }),
    }),
  },

  // ===== 制御 =====
  {
    id: 'if_stmt',
    category: 'control',
    title: 'もし 〜 なら',
    proTitle: 'if 文',
    shortC: 'if (cond) { ... }',
    description: '条件が「ほんとう」のときだけ、中のブロックを実行します。',
    detail: 'C言語の if 文です。0 以外が「真」、0 が「偽」になります。',
    result: '条件にあったときだけ動きます。',
    std: 'C11+',
    create: () => node('IfStmt', {
      test: parseExprText('x > 0'),
      consequent: node('BlockStmt', { statements: [] }),
      alternate: null,
    }),
  },
  {
    id: 'if_else_stmt',
    category: 'control',
    title: 'もし 〜 なら / でなければ',
    proTitle: 'if / else 文',
    shortC: 'if (cond) { ... } else { ... }',
    description: '条件に合ったときと、合わなかったときで動きを切りかえます。',
    detail: 'C言語の if / else 文です。else if もつなげられます。',
    result: '2つのうち片方だけ動きます。',
    std: 'C11+',
    create: () => node('IfStmt', {
      test: parseExprText('x > 0'),
      consequent: node('BlockStmt', { statements: [] }),
      alternate: node('BlockStmt', { statements: [] }),
    }),
  },
  {
    id: 'for_repeat',
    category: 'control',
    title: '決まった回数くり返す',
    proTitle: 'for ループ',
    shortC: 'for (int i = 0; i < 10; i++) { ... }',
    description: '決めた回数だけ、中のブロックをくり返します。',
    detail: 'C言語の for 文です。数え役の箱 i が 0 から 9 まで増えながらくり返します。',
    result: '指定した回数だけくり返します。',
    std: 'C11+',
    create: () => node('ForStmt', {
      init: node('VarDecl', {
        name: 'i',
        typeSpec: createTypeSpec('int'),
        init: node('Literal', { litType: 'int', raw: '0', value: 0 }),
      }),
      test: parseExprText('i < 10'),
      update: parseExprText('i++'),
      body: node('BlockStmt', { statements: [] }),
    }),
  },
  {
    id: 'while_stmt',
    category: 'control',
    title: '条件に合う間、ずっとくり返す',
    proTitle: 'while ループ',
    shortC: 'while (cond) { ... }',
    description: '条件がほんとうの間、中のブロックをくり返します。',
    detail: 'C言語の while ループです。最初からちがっていたら1回も動きません。',
    result: '条件に合う間くり返します。',
    std: 'C11+',
    create: () => node('WhileStmt', {
      test: parseExprText('x < 5'),
      body: node('BlockStmt', { statements: [] }),
    }),
  },
  {
    id: 'dowhile_stmt',
    category: 'control',
    title: '1回やってから条件の間くり返す',
    proTitle: 'do-while ループ',
    shortC: 'do { ... } while (cond);',
    description: 'かならず1回は動かしてから、続けるかどうかを調べます。',
    detail: 'C言語の do-while ループです。',
    result: '最低1回は必ず動きます。',
    std: 'C11+',
    create: () => node('DoWhileStmt', {
      body: node('BlockStmt', { statements: [] }),
      test: parseExprText('x < 5'),
    }),
  },
  {
    id: 'switch_stmt',
    category: 'control',
    title: '数によって分かれ道えらぶ',
    proTitle: 'switch 文',
    shortC: 'switch (x) { case 0: ... }',
    description: '箱の中の数を見て、いくつかのコースから1つをえらびます。',
    detail: 'C言語の switch / case / default です。各コースの終わりに break を入れます。',
    result: '数に合うコースを実行します。',
    std: 'C11+',
    create: () => node('SwitchStmt', {
      discriminant: node('Identifier', { name: 'x' }),
      cases: [
        node('CaseClause', { test: node('Literal', { litType: 'int', raw: '0', value: 0 }), isDefault: false, statements: [node('BreakStmt')] }),
        node('CaseClause', { test: null, isDefault: true, statements: [node('BreakStmt')] }),
      ],
    }),
  },
  {
    id: 'break_stmt',
    category: 'control',
    title: 'くり返し・分かれ道をぬける',
    proTitle: 'break;',
    shortC: 'break;',
    description: '今のくり返しや分かれ道から、すぐに外へ出ます。',
    detail: 'C言語の break 文です。',
    result: '内側のループ/switchが終わります。',
    std: 'C11+',
    create: () => node('BreakStmt'),
  },
  {
    id: 'continue_stmt',
    category: 'control',
    title: '次の回へジャンプする',
    proTitle: 'continue;',
    shortC: 'continue;',
    description: 'この回の残りのブロックをとばして、次のくり返しに進みます。',
    detail: 'C言語の continue 文です。',
    result: '次の反復へ進みます。',
    std: 'C11+',
    create: () => node('ContinueStmt'),
  },
  {
    id: 'return_stmt',
    category: 'control',
    title: '答えを返して終わる',
    proTitle: 'return 文',
    shortC: 'return 0;',
    description: 'この命令（関数）を終えて、答えを呼び出し元へ返します。',
    detail: 'C言語の return 文です。自動お片づけモードなら、借りた箱も返す前に片づけます。',
    result: '命令が終了します。',
    std: 'C11+',
    create: () => node('ReturnStmt', { value: node('Literal', { litType: 'int', raw: '0', value: 0 }) }),
  },
  {
    id: 'label_stmt',
    category: 'control',
    title: '目じるし（ラベル）を置く',
    proTitle: 'ラベル定義',
    shortC: 'cleanup:',
    description: 'あとでジャンプしてこられる「目じるし」を置きます。',
    detail: 'C言語のラベル文です。goto 文から飛び先にできます。',
    result: '目じるしが置かれます。',
    std: 'C11+',
    create: () => node('LabelStmt', { label: 'cleanup' }),
  },
  {
    id: 'goto_stmt',
    category: 'control',
    title: '目じるしの場所へジャンプする',
    proTitle: 'goto 文',
    shortC: 'goto cleanup;',
    description: '同じ命令の中にある目じるし（ラベル）へ一気に移動します。',
    detail: 'C言語の goto 文です。CBlocksのWASM実行でも動きます。',
    result: '指定の目じるしへジャンプします。',
    std: 'C11+',
    create: () => node('GotoStmt', { label: 'cleanup' }),
  },

  // ===== 型・カード =====
  {
    id: 'struct_decl',
    category: 'type',
    title: 'まとまりカードを作る',
    proTitle: '構造体を作る (struct)',
    shortC: 'typedef struct { ... } Point;',
    description: 'x と y など、いくつかの箱を1枚のカードにまとめた新しい型を作ります。',
    detail: 'C言語では「構造体 (typedef struct)」と呼びます。ゲームのプレイヤー情報などに超便利です！',
    result: '新しいカード型が使えるようになります。',
    std: 'C11+',
    create: () => node('StructDecl', {
      tag: '',
      isTypedef: true,
      typedefName: 'Point',
      fields: [
        node('VarDecl', { name: 'x', typeSpec: createTypeSpec('int') }),
        node('VarDecl', { name: 'y', typeSpec: createTypeSpec('int') }),
      ],
    }),
  },
  {
    id: 'union_decl',
    category: 'type',
    title: '変身ボックスを作る',
    proTitle: '共用体を作る (union)',
    shortC: 'typedef union { ... } Data;',
    description: '同じ1つのスペースを、別の種類（型）として見かたを変えられる箱を作ります。',
    detail: 'C言語では「共用体 (union)」と呼びます。すべての項目が同じ先頭位置を共有します。',
    result: '変身ボックス型が作られます。',
    std: 'C11+',
    create: () => node('UnionDecl', {
      tag: '',
      isTypedef: true,
      typedefName: 'FloatBits',
      fields: [
        node('VarDecl', { name: 'f', typeSpec: createTypeSpec('float') }),
        node('VarDecl', { name: 'bits', typeSpec: createTypeSpec('int', { signedness: 'unsigned' }) }),
      ],
    }),
  },
  {
    id: 'enum_decl',
    category: 'type',
    title: '状態の名前リストを作る',
    proTitle: '列挙型を作る (enum)',
    shortC: 'typedef enum { ... } State;',
    description: '0=待機、1=走る のように、数にわかりやすい名前をつけた一覧を作ります。',
    detail: 'C言語では「列挙型 (enum)」と呼びます。',
    result: '名前つきの状態定数が使えます。',
    std: 'C11+',
    create: () => node('EnumDecl', {
      tag: '',
      isTypedef: true,
      typedefName: 'State',
      members: [
        node('EnumMember', { name: 'STATE_IDLE', value: node('Literal', { litType: 'int', raw: '0', value: 0 }) }),
        node('EnumMember', { name: 'STATE_RUN', value: node('Literal', { litType: 'int', raw: '1', value: 1 }) }),
      ],
    }),
  },
  {
    id: 'typedef_decl',
    category: 'type',
    title: '型のニックネームをつける',
    proTitle: '型の別名を作る (typedef)',
    shortC: 'typedef unsigned int u32;',
    description: '長い型の名前に、短くて呼びやすいニックネームをつけます。',
    detail: 'C言語の typedef 宣言です。別ファイルからも自動で認識されます。',
    result: '新しいニックネームで宣言できます。',
    std: 'C11+',
    create: () => node('TypedefDecl', {
      name: 'u32',
      typeSpec: createTypeSpec('int', { signedness: 'unsigned' }),
    }),
  },
  {
    id: 'var_qualified',
    category: 'type',
    title: '特別ルールつきの箱を作る',
    proTitle: '修飾子付きの変数を作る',
    shortC: 'volatile _Atomic int flag = 0;',
    description: 'OSや高度なプログラムで使う特別なルール（volatile / _Atomic など）付きの箱を作ります。',
    detail: 'C11/C17/C23 の型修飾子 (const / volatile / restrict / _Atomic) をそのまま使えます。',
    result: '特別ルール付きの箱が作られます。',
    std: 'C11+',
    create: () => node('VarDecl', {
      name: 'flag',
      typeSpec: createTypeSpec('int', { qualifiers: ['volatile'] }),
      init: node('Literal', { litType: 'int', raw: '0', value: 0 }),
    }),
  },

  // ===== 関数 =====
  {
    id: 'func_def',
    category: 'func',
    title: 'あたらしい命令（関数）を作る',
    proTitle: '関数を作る',
    shortC: 'int my_func(int a) { ... }',
    description: 'よく使う手順に名前をつけてまとめ、何度でも呼べるブロックを作ります。',
    detail: 'C言語の関数定義です。自分自身を呼ぶ再帰や、引数の数を変えられる可変長引数にも対応します。',
    result: '新しい命令が使えるようになります。',
    std: 'C11+',
    create: () => node('FunctionDef', {
      name: 'my_func',
      returnType: createTypeSpec('int'),
      params: [node('ParamDecl', { name: 'a', typeSpec: createTypeSpec('int') })],
      emptyParams: false,
      body: node('BlockStmt', {
        statements: [node('ReturnStmt', { value: node('Identifier', { name: 'a' }) })],
      }),
    }),
  },
  {
    id: 'func_decl',
    category: 'func',
    title: '別のファイルの命令を先に知らせる',
    proTitle: '関数を宣言する (プロトタイプ)',
    shortC: 'int my_func(int a);',
    description: '別の .c ファイルにある命令の形を、先に .h ファイルなどで教えておきます。',
    detail: 'C言語では「関数プロトタイプ宣言」と呼びます。',
    result: '別ファイルから呼び出せるようになります。',
    std: 'C11+',
    create: () => node('FunctionDecl', {
      name: 'my_func',
      returnType: createTypeSpec('int'),
      params: [node('ParamDecl', { name: 'a', typeSpec: createTypeSpec('int') })],
      emptyParams: false,
    }),
  },
  {
    id: 'func_call',
    category: 'func',
    title: '作った命令を呼び出す',
    proTitle: '関数を呼び出す',
    shortC: 'my_func(10);',
    description: '名前をつけてまとめた命令を実行します。',
    detail: 'C言語の関数呼び出しです。カンマ区切りで引数を渡せます。',
    result: '命令の中身が実行されます。',
    std: 'C11+',
    create: () => node('ExprStmt', {
      expr: node('CallExpr', {
        callee: node('Identifier', { name: 'my_func' }),
        args: [node('Literal', { litType: 'int', raw: '10', value: 10 })],
      }),
    }),
  },
  {
    id: 'func_ptr',
    category: 'func',
    title: '命令を指さす矢印を作る',
    proTitle: '関数ポインタを作る',
    shortC: 'int (*fp)(int, int) = add;',
    description: '「どの命令を動かすか」を切り替えられる矢印を作ります。',
    detail: 'C言語では「関数ポインタ」と呼びます。コールバック処理やWASMの call_indirect でも動きます。',
    result: '動かす命令を後から差し替えられます。',
    std: 'C11+',
    create: () => node('VarDecl', {
      name: 'fp',
      isFuncPointer: true,
      returnType: createTypeSpec('int'),
      paramTypes: ['int', 'int'],
      init: node('Identifier', { name: 'add_numbers' }),
      typeSpec: createTypeSpec('int (*)(int, int)', { raw: 'int (*)(int, int)', pointerDepth: 1 }),
    }),
  },
  {
    id: 'variadic_func',
    category: 'func',
    title: 'いくつでも受け取れる命令を作る',
    proTitle: '可変長引数の関数を作る',
    shortC: 'int sum_all(int n, ...) { ... }',
    description: '呼ぶたびに、渡す数の個数を自由に変えられる命令を作ります。',
    detail: 'C言語の可変長引数関数 (<stdarg.h> の va_list / va_start / va_arg / va_end) です。',
    result: '好きな個数の値を受け取れます。',
    std: 'C11+',
    create: () => node('FunctionDef', {
      name: 'sum_all',
      returnType: createTypeSpec('int'),
      params: [
        node('ParamDecl', { name: 'n', typeSpec: createTypeSpec('int') }),
        node('Ellipsis', { name: '...' }),
      ],
      emptyParams: false,
      body: node('BlockStmt', {
        statements: [
          node('RawStmt', { code: 'va_list ap;\nva_start(ap, n);\nint total = 0;\nfor (int i = 0; i < n; i++) total += va_arg(ap, int);\nva_end(ap);' }),
          node('ReturnStmt', { value: node('Identifier', { name: 'total' }) }),
        ],
      }),
    }),
  },

  // ===== 矢印と並び箱（ポインタ・配列） =====
  {
    id: 'ptr_decl',
    category: 'pointer',
    title: '箱 x を指さす矢印を作る',
    proTitle: 'ポインタ変数を作る',
    shortC: 'int *p = &x;',
    description: '別の箱「x」を直接指さす「矢印 👉」の変数を作ります。',
    detail: 'C言語ではこれを「ポインタ」と呼びます。&x で箱 x の場所を矢印 p に入れ、*p でその箱の中身を直接さわれます。',
    result: '箱 x を指す矢印 p ができます。',
    std: 'C11+',
    create: () => node('VarDecl', {
      name: 'p',
      typeSpec: createTypeSpec('int', { pointerDepth: 1 }),
      init: node('UnaryExpr', { op: '&', operand: node('Identifier', { name: 'x' }), postfix: false }),
    }),
  },
  {
    id: 'ptr_deref_read',
    category: 'pointer',
    title: '矢印の先の箱の中身を取り出す',
    proTitle: 'ポインタが指す値を取得する',
    shortC: 'val = *p;',
    description: '矢印 p が指さしている「ほんものの箱」をのぞいて、中の数を val に入れます。',
    detail: 'C言語では *p（間接参照 / デリファレンス）と呼びます。矢印が何も指していない(NULL)とエラーになります。',
    result: '矢印の先の値が val にコピーされます。',
    std: 'C11+',
    create: () => node('VarDecl', {
      name: 'val',
      typeSpec: createTypeSpec('int'),
      init: node('UnaryExpr', { op: '*', operand: node('Identifier', { name: 'p' }), postfix: false }),
    }),
  },
  {
    id: 'ptr_deref_write',
    category: 'pointer',
    title: '矢印の先の箱の中身を書きかえる',
    proTitle: 'ポインタが指す先へ値を入れる',
    shortC: '*p = 42;',
    description: '矢印 p が指さしている「ほんものの箱」に、直接 42 を書き込みます。',
    detail: 'C言語の *p = 42; です。別の命令（関数）の中から元の箱の数を変えたいときに大活躍します！',
    result: '矢印の先の箱の中身が変わります。',
    std: 'C11+',
    create: () => node('ExprStmt', {
      expr: node('AssignExpr', {
        op: '=',
        target: node('UnaryExpr', { op: '*', operand: node('Identifier', { name: 'p' }), postfix: false }),
        value: node('Literal', { litType: 'int', raw: '42', value: 42 }),
      }),
    }),
  },
  {
    id: 'ptr_addr',
    category: 'pointer',
    title: '矢印の向き先を箱 x にする',
    proTitle: '変数のアドレスを取得する (&)',
    shortC: 'p = &x;',
    description: '矢印 p が「箱 x」を指すように向き先をつけかえます。',
    detail: 'C言語では &x（アドレス取得演算子）と呼びます。',
    result: '矢印 p が箱 x を指すようになります。',
    std: 'C11+',
    create: () => node('ExprStmt', {
      expr: node('AssignExpr', {
        op: '=',
        target: node('Identifier', { name: 'p' }),
        value: node('UnaryExpr', { op: '&', operand: node('Identifier', { name: 'x' }), postfix: false }),
      }),
    }),
  },
  {
    id: 'ptr_arith',
    category: 'pointer',
    title: '矢印を 1 つ隣の箱へずらす',
    proTitle: 'ポインタ演算 (p = p + 1)',
    shortC: 'p = p + 1;',
    description: '並び箱を指している矢印を、1つとなりの箱へ動かします。',
    detail: 'C言語のポインタ演算です。int *p なら自動的に次の int 1個分 (4バイト) 進みます。',
    result: '矢印がとなりの箱を指します。',
    std: 'C11+',
    create: () => node('ExprStmt', {
      expr: node('AssignExpr', {
        op: '=',
        target: node('Identifier', { name: 'p' }),
        value: node('BinaryExpr', { op: '+', left: node('Identifier', { name: 'p' }), right: node('Literal', { litType: 'int', raw: '1', value: 1 }) }),
      }),
    }),
  },
  {
    id: 'array_decl',
    category: 'pointer',
    title: '並んだ箱（並び箱）を作る',
    proTitle: '配列を作る (固定長 / VLA)',
    shortC: 'int arr[4] = { 1, 2, 3, 4 };',
    description: '同じ種類の箱を、きれいに一列に並べてまとめて用意します。',
    detail: 'C言語では「配列」と呼びます。番号は 0 番目から数え始めます。',
    result: '4個並んだ箱 arr が作られます。',
    std: 'C11+',
    create: () => node('VarDecl', {
      name: 'arr',
      typeSpec: createTypeSpec('int', { isArray: true, arraySize: node('Literal', { litType: 'int', raw: '4', value: 4 }) }),
      init: node('InitList', {
        elements: [1, 2, 3, 4].map((v) => node('Literal', { litType: 'int', raw: String(v), value: v })),
      }),
    }),
  },
  {
    id: 'array_set',
    category: 'pointer',
    title: '並び箱の [0] 番目に値を入れる',
    proTitle: '配列の要素に値を入れる',
    shortC: 'arr[0] = 99;',
    description: '一列に並んだ箱の、好きな番号（0からスタート）に数を書き込みます。',
    detail: '範囲外の番号を使うと危険なため、安全性チェックが見守ります。',
    result: '指定した番号の箱の中身が変わります。',
    std: 'C11+',
    create: () => node('ExprStmt', {
      expr: node('AssignExpr', {
        op: '=',
        target: node('IndexExpr', { array: node('Identifier', { name: 'arr' }), index: node('Literal', { litType: 'int', raw: '0', value: 0 }) }),
        value: node('Literal', { litType: 'int', raw: '99', value: 99 }),
      }),
    }),
  },

  // ===== 箱を借りる（メモリ管理） =====
  {
    id: 'mem_malloc',
    category: 'memory',
    title: '新しい箱を借りて矢印で指す',
    proTitle: 'メモリを確保する (malloc)',
    shortC: 'int *buf = (int *)malloc(sizeof(int) * 4);',
    description: 'プログラム実行中に、必要な分だけ「あたらしい並び箱」を借りてきます。自動でお片づけブロックもペアで作ります！',
    detail: 'C言語では malloc（動的メモリ確保）と呼びます。使い終わったら free で返す必要がありますが、CBlocksの自動管理が手伝います。',
    result: '借りた箱を指す矢印 buf ができます。',
    std: 'C11+',
    requiredHeader: 'stdlib.h',
    isMemoryAlloc: 'malloc',
    create: () => node('VarDecl', {
      name: 'buf',
      typeSpec: createTypeSpec('int', { pointerDepth: 1 }),
      init: node('CastExpr', {
        typeSpec: createTypeSpec('int', { pointerDepth: 1 }),
        expr: node('CallExpr', {
          callee: node('Identifier', { name: 'malloc' }),
          args: [node('BinaryExpr', {
            op: '*',
            left: node('SizeofExpr', { typeSpec: createTypeSpec('int'), expr: null }),
            right: node('Literal', { litType: 'int', raw: '4', value: 4 }),
          })],
        }),
      }),
    }),
  },
  {
    id: 'mem_calloc',
    category: 'memory',
    title: '0が入ったきれいな箱を借りる',
    proTitle: '0初期化でメモリを確保する (calloc)',
    shortC: 'int *buf = (int *)calloc(4, sizeof(int));',
    description: '最初から全部 0 が入った安心な並び箱を借りてきます。お片づけも自動ペアになります！',
    detail: 'C言語では calloc と呼びます。malloc と違って中身を 0 でリセットしてくれます。',
    result: '0入りの借りた箱を指す矢印 buf ができます。',
    std: 'C11+',
    requiredHeader: 'stdlib.h',
    isMemoryAlloc: 'calloc',
    create: () => node('VarDecl', {
      name: 'buf',
      typeSpec: createTypeSpec('int', { pointerDepth: 1 }),
      init: node('CastExpr', {
        typeSpec: createTypeSpec('int', { pointerDepth: 1 }),
        expr: node('CallExpr', {
          callee: node('Identifier', { name: 'calloc' }),
          args: [
            node('Literal', { litType: 'int', raw: '4', value: 4 }),
            node('SizeofExpr', { typeSpec: createTypeSpec('int'), expr: null }),
          ],
        }),
      }),
    }),
  },
  {
    id: 'mem_realloc',
    category: 'memory',
    title: '借りた箱の大きさを変える',
    proTitle: 'メモリサイズを変更する (realloc)',
    shortC: 'void *_tmp_buf = realloc(buf, ...);',
    description: '借りている箱が狭くなったときに、中身を守りながら大きな箱へ入れかえます。',
    detail: 'C言語の realloc を安全な一時ポインタ経由で展開します。',
    result: '成功したときだけ新しい箱を指すようになります。',
    std: 'C11+',
    requiredHeader: 'stdlib.h',
    create: () => node('ReallocStmt', {
      varName: 'buf',
      sizeExpr: node('BinaryExpr', {
        op: '*',
        left: node('SizeofExpr', { typeSpec: createTypeSpec('int'), expr: null }),
        right: node('Literal', { litType: 'int', raw: '8', value: 8 }),
      }),
    }),
  },
  {
    id: 'mem_free',
    category: 'memory',
    title: '借りた箱をお片づけして返す',
    proTitle: 'メモリを解放する (free)',
    shortC: 'free(buf);',
    description: '使い終わった「借りた箱」をきちんとお片づけして返します。',
    detail: 'C言語では free（メモリ解放）と呼びます。返し忘れ（メモリリーク）を防ぎます。',
    result: '借りていた箱が返却されます。',
    std: 'C11+',
    requiredHeader: 'stdlib.h',
    hideInEasyAuto: true,
    create: () => node('FreeStmt', { target: 'buf', setNullAfter: true }),
  },
  {
    id: 'mem_sizeof',
    category: 'memory',
    title: '箱の大きさを調べる',
    proTitle: '型のサイズを調べる (sizeof)',
    shortC: 'size_t sz = sizeof(int);',
    description: '箱（型）がコンピュータの中で何バイト分のスペースを使うか調べます。',
    detail: 'C言語の sizeof 演算子です。環境によって箱の大きさが違うため、決まり文句として使います。',
    result: '箱のサイズが分かります。',
    std: 'C11+',
    create: () => node('VarDecl', {
      name: 'sz',
      typeSpec: createTypeSpec('size_t'),
      init: node('SizeofExpr', { typeSpec: createTypeSpec('int'), expr: null }),
    }),
  },
  {
    id: 'mem_alignof',
    category: 'memory',
    title: '箱の並べ方ルールを調べる',
    proTitle: 'アラインメントを調べる (_Alignof)',
    shortC: 'size_t al = _Alignof(double);',
    description: '高速に読み書きするために、箱を何バイトおきに並べるかを調べます。',
    detail: 'C11以降の _Alignof / C23 の alignof です。OS開発などで役立ちます。',
    result: '配置ルール(バイト数)が分かります。',
    std: 'C11+',
    create: () => node('VarDecl', {
      name: 'al',
      typeSpec: createTypeSpec('size_t'),
      init: node('AlignofExpr', { typeSpec: createTypeSpec('double') }),
    }),
  },

  // ===== 道具箱・準備 =====
  {
    id: 'pp_include',
    category: 'preproc',
    title: '道具箱（ヘッダー）を使う',
    proTitle: 'ヘッダーを読み込む (#include)',
    shortC: '#include <stdio.h>',
    description: '画面表示や計算などの便利な道具が入ったファイルを読み込みます。',
    detail: 'C言語の #include 指令です。標準は <...>、自分のファイルは "..." で書きます。',
    result: '便利な命令が使えるようになります。',
    std: 'C11+',
    create: () => node('IncludeDirective', { header: 'stdio.h', isSystem: true }),
  },
  {
    id: 'pp_define',
    category: 'preproc',
    title: 'あだ名定数を作る (#define)',
    proTitle: 'マクロを定義する (#define)',
    shortC: '#define MAX_SIZE 100',
    description: 'よく使う数や文字に、あとから一括で変えられる「あだ名」をつけます。',
    detail: 'C言語の #define マクロです。',
    result: '動かす前に自動で値へ置きかわります。',
    std: 'C11+',
    create: () => node('DefineDirective', { name: 'MAX_SIZE', params: null, value: '100' }),
  },
  {
    id: 'pp_ifdef',
    category: 'preproc',
    title: '条件しだいでコードを使う',
    proTitle: '条件コンパイル (#ifdef)',
    shortC: '#ifdef DEBUG ... #endif',
    description: '目じるし（マクロ）があるときだけ、中のブロックを使うようにします。',
    detail: 'C言語の #ifdef / #ifndef / #elif / #endif です。',
    result: 'テスト用と本番用の切り替えができます。',
    std: 'C11+',
    create: () => node('IfDefBlock', {
      directive: 'ifdef',
      condition: 'DEBUG',
      thenItems: [],
      elifBranches: [],
      elseItems: [],
    }),
  },
  {
    id: 'pp_pragma',
    category: 'preproc',
    title: 'コンパイラへのおねがい (#pragma)',
    proTitle: 'コンパイラ指示 (#pragma)',
    shortC: '#pragma once',
    description: '「同じファイルを2回読まないで」などの特別な指示を出します。',
    detail: 'C言語の #pragma 指令です。',
    result: 'コンパイラ設定を伝えます。',
    std: 'C11+',
    create: () => node('PragmaDirective', { value: 'once' }),
  },

  // ===== 文字を表示 (ext.stdio) =====
  {
    id: 'io_printf',
    category: 'stdio',
    extensionId: 'ext.stdio',
    title: '文字を表示する',
    proTitle: '文字を表示する (printf)',
    shortC: 'printf("こんにちは\\n");',
    description: '下のコンソール画面にメッセージを書き出します。',
    detail: 'C言語の printf です。%d (整数), %f (小数), %s (文字) を混ぜて表示できます。',
    result: '下のコンソールに文字が出ます。',
    std: 'C11+',
    requiredHeader: 'stdio.h',
    create: () => node('ExprStmt', {
      expr: node('CallExpr', {
        callee: node('Identifier', { name: 'printf' }),
        args: [node('Literal', { litType: 'string', raw: '"こんにちは、CBlocks！\\n"', value: 'こんにちは、CBlocks！\n' })],
      }),
    }),
  },
  {
    id: 'io_printf_val',
    category: 'stdio',
    extensionId: 'ext.stdio',
    title: '箱の中の数を表示する',
    proTitle: '変数の値を表示 (printf %d)',
    shortC: 'printf("x = %d\\n", x);',
    description: '箱 x に入っている数を画面に表示して確認できます。',
    detail: 'C言語の printf("...%d...", x); です。',
    result: '箱の中身がコンソールに出ます。',
    std: 'C11+',
    requiredHeader: 'stdio.h',
    create: () => node('ExprStmt', {
      expr: node('CallExpr', {
        callee: node('Identifier', { name: 'printf' }),
        args: [
          node('Literal', { litType: 'string', raw: '"x = %d\\n"', value: 'x = %d\n' }),
          node('Identifier', { name: 'x' }),
        ],
      }),
    }),
  },

  // ===== 画面・スタンプ (ext.graphics) =====
  {
    id: 'gfx_open',
    category: 'graphics',
    extensionId: 'ext.graphics',
    title: 'ステージ画面を開く',
    proTitle: '画面を開く',
    shortC: 'cblocks_window_open(640, 400, "App");',
    description: '絵やキャラクターを動かすステージ画面を開きます。',
    detail: '拡張機能 ext.graphics (<cblocks_gfx.h>) の関数です。',
    result: '指定した大きさの画面が開きます。',
    std: 'C11+',
    requiredHeader: 'cblocks_gfx.h',
    create: () => node('ExprStmt', {
      expr: node('CallExpr', {
        callee: node('Identifier', { name: 'cblocks_window_open' }),
        args: [
          node('Literal', { litType: 'int', raw: '640', value: 640 }),
          node('Literal', { litType: 'int', raw: '400', value: 400 }),
          node('Literal', { litType: 'string', raw: '"CBlocks App"', value: 'CBlocks App' }),
        ],
      }),
    }),
  },
  {
    id: 'gfx_close',
    category: 'graphics',
    extensionId: 'ext.graphics',
    title: 'ステージ画面を閉じる',
    proTitle: '画面を閉じる',
    shortC: 'cblocks_window_close();',
    description: '開いているステージ画面を閉じます。',
    detail: 'cblocks_window_close(); を呼び出します。',
    result: '画面が閉じます。',
    std: 'C11+',
    requiredHeader: 'cblocks_gfx.h',
    create: () => node('ExprStmt', {
      expr: node('CallExpr', { callee: node('Identifier', { name: 'cblocks_window_close' }), args: [] }),
    }),
  },
  {
    id: 'gfx_frame_loop',
    category: 'graphics',
    extensionId: 'ext.graphics',
    title: '画面が動く間、ずっとくり返す',
    proTitle: '毎フレームループ',
    shortC: 'while (cblocks_next_frame()) { ... }',
    description: 'アニメーションやゲームをなめらかに動かし続けるループです。',
    detail: '🛑 とめる ボタンを押すまで、毎フレーム中のブロックを実行します。',
    result: 'リアルタイムに絵が動きます。',
    std: 'C11+',
    requiredHeader: 'cblocks_gfx.h',
    create: () => node('WhileStmt', {
      test: node('CallExpr', { callee: node('Identifier', { name: 'cblocks_next_frame' }), args: [] }),
      body: node('BlockStmt', { statements: [] }),
    }),
  },
  {
    id: 'gfx_clear',
    category: 'graphics',
    extensionId: 'ext.graphics',
    title: '背景を色でぬりつぶす',
    proTitle: '画面を塗りつぶす',
    shortC: 'cblocks_clear_rgba(18, 24, 42, 255);',
    description: 'カラーパレットでえらんだ色でステージ全体をきれいに塗ります。',
    detail: 'RGBA (赤・緑・青・こさ 0〜255) で指定します。',
    result: '背景全体が指定の色になります。',
    std: 'C11+',
    requiredHeader: 'cblocks_gfx.h',
    create: () => node('ExprStmt', {
      expr: node('CallExpr', {
        callee: node('Identifier', { name: 'cblocks_clear_rgba' }),
        args: [18, 24, 42, 255].map((v) => node('Literal', { litType: 'int', raw: String(v), value: v })),
      }),
    }),
  },
  {
    id: 'gfx_rect',
    category: 'graphics',
    extensionId: 'ext.graphics',
    title: '四角形を描く',
    proTitle: '四角形を描く',
    shortC: 'cblocks_draw_rect(x, y, w, h, r, g, b, a);',
    description: '場所・大きさ・色をえらんで四角を描きます。',
    detail: '引数は (x, y, 幅, 高さ, R, G, B, A) です。',
    result: 'ステージに四角形が描かれます。',
    std: 'C11+',
    requiredHeader: 'cblocks_gfx.h',
    create: () => node('ExprStmt', {
      expr: node('CallExpr', {
        callee: node('Identifier', { name: 'cblocks_draw_rect' }),
        args: [60, 60, 140, 90, 76, 151, 255, 255].map((v) => node('Literal', { litType: 'int', raw: String(v), value: v })),
      }),
    }),
  },
  {
    id: 'gfx_circle',
    category: 'graphics',
    extensionId: 'ext.graphics',
    title: '円を描く',
    proTitle: '円を描く',
    shortC: 'cblocks_draw_circle(cx, cy, r, r, g, b, a);',
    description: 'まんなかの場所・半径・色をえらんで丸を描きます。',
    detail: '引数は (中心X, 中心Y, 半径, R, G, B, A) です。',
    result: 'ステージに丸が描かれます。',
    std: 'C11+',
    requiredHeader: 'cblocks_gfx.h',
    create: () => node('ExprStmt', {
      expr: node('CallExpr', {
        callee: node('Identifier', { name: 'cblocks_draw_circle' }),
        args: [320, 200, 50, 255, 102, 128, 255].map((v) => node('Literal', { litType: 'int', raw: String(v), value: v })),
      }),
    }),
  },
  {
    id: 'gfx_line',
    category: 'graphics',
    extensionId: 'ext.graphics',
    title: '線を引く',
    proTitle: '線を描く',
    shortC: 'cblocks_draw_line(x1, y1, x2, y2, r, g, b, a, w);',
    description: 'はじめの場所からおわりの場所まで、まっすぐな線を引きます。',
    detail: '引数は (x1, y1, x2, y2, R, G, B, A, 太さ) です。',
    result: 'ステージに線が引かれます。',
    std: 'C11+',
    requiredHeader: 'cblocks_gfx.h',
    create: () => node('ExprStmt', {
      expr: node('CallExpr', {
        callee: node('Identifier', { name: 'cblocks_draw_line' }),
        args: [40, 320, 600, 320, 226, 232, 240, 255, 4].map((v) => node('Literal', { litType: 'int', raw: String(v), value: v })),
      }),
    }),
  },
  {
    id: 'gfx_text',
    category: 'graphics',
    extensionId: 'ext.graphics',
    title: 'ステージに文字を描く',
    proTitle: '文字を画面に表示する',
    shortC: 'cblocks_draw_text_ex(text, fontId, size, bold, italic, r, g, b, a, x, y);',
    description: '好きなフォント・大きさ・色で、ステージの上にメッセージを描きます。',
    detail: 'フォントはAssetsで追加したものから選べ、名前変更しても壊れません。',
    result: 'ステージに文字が出ます。',
    std: 'C11+',
    requiredHeader: 'cblocks_gfx.h',
    create: () => node('ExprStmt', {
      expr: node('CallExpr', {
        callee: node('Identifier', { name: 'cblocks_draw_text_ex' }),
        args: [
          node('Literal', { litType: 'string', raw: '"こんにちは CBlocks!"', value: 'こんにちは CBlocks!' }),
          node('Literal', { litType: 'string', raw: '"default"', value: 'default' }),
          node('Literal', { litType: 'int', raw: '24', value: 24 }),
          node('Literal', { litType: 'int', raw: '1', value: 1 }),
          node('Literal', { litType: 'int', raw: '0', value: 0 }),
          node('Literal', { litType: 'int', raw: '255', value: 255 }),
          node('Literal', { litType: 'int', raw: '255', value: 255 }),
          node('Literal', { litType: 'int', raw: '255', value: 255 }),
          node('Literal', { litType: 'int', raw: '255', value: 255 }),
          node('Literal', { litType: 'int', raw: '40', value: 40 }),
          node('Literal', { litType: 'int', raw: '80', value: 80 }),
        ],
      }),
    }),
  },
  {
    id: 'gfx_stamp',
    category: 'graphics',
    extensionId: 'ext.graphics',
    title: '画像スタンプをペタッと押す',
    proTitle: '画像スタンプを表示する',
    shortC: 'cblocks_draw_image_stamp(assetId, x, y, w, h, rot, alpha);',
    description: 'Assetsの画像を、場所・大きさ・かたむき・すき通り具合つきで表示します。',
    detail: '画像はIDで管理されるので、ファイル名を変えてもブロックは壊れません。',
    result: 'ステージに画像がスタンプされます。',
    std: 'C11+',
    requiredHeader: 'cblocks_gfx.h',
    create: () => node('ExprStmt', {
      expr: node('CallExpr', {
        callee: node('Identifier', { name: 'cblocks_draw_image_stamp' }),
        args: [
          node('Literal', { litType: 'string', raw: '"ast_img_star"', value: 'ast_img_star' }),
          node('Literal', { litType: 'int', raw: '320', value: 320 }),
          node('Literal', { litType: 'int', raw: '200', value: 200 }),
          node('Literal', { litType: 'int', raw: '96', value: 96 }),
          node('Literal', { litType: 'int', raw: '96', value: 96 }),
          node('Literal', { litType: 'int', raw: '0', value: 0 }),
          node('Literal', { litType: 'int', raw: '100', value: 100 }),
        ],
      }),
    }),
  },
  {
    id: 'gfx_present',
    category: 'graphics',
    extensionId: 'ext.graphics',
    title: '描いた絵を画面に出す',
    proTitle: '画面を更新する',
    shortC: 'cblocks_present();',
    description: 'これまでの描画ブロックの結果を、ステージへ一気に映し出します。',
    detail: 'ちらつきを防ぐダブルバッファリング更新です。',
    result: '最新フレームが画面に表示されます。',
    std: 'C11+',
    requiredHeader: 'cblocks_gfx.h',
    create: () => node('ExprStmt', {
      expr: node('CallExpr', { callee: node('Identifier', { name: 'cblocks_present' }), args: [] }),
    }),
  },

  // ===== マウス・キー (ext.input) =====
  {
    id: 'evt_mouse_move',
    category: 'input',
    extensionId: 'ext.input',
    title: 'マウスがうごいたとき',
    proTitle: 'on_mouse_move イベント',
    shortC: 'void on_mouse_move(int mouse_x, int mouse_y) { ... }',
    description: 'ステージの上でマウスがうごいたときに、中のブロックが自動で動きます！',
    detail: 'C言語では void on_mouse_move(int mouse_x, int mouse_y) というイベント関数として作られます。',
    result: 'マウスの動きに合わせて反応します。',
    std: 'C11+',
    requiredHeader: 'cblocks_input.h',
    create: () => node('FunctionDef', {
      name: 'on_mouse_move',
      returnType: createTypeSpec('void'),
      params: [
        node('ParamDecl', { name: 'mouse_x', typeSpec: createTypeSpec('int') }),
        node('ParamDecl', { name: 'mouse_y', typeSpec: createTypeSpec('int') }),
      ],
      emptyParams: false,
      body: node('BlockStmt', { statements: [] }),
    }),
  },
  {
    id: 'evt_mouse_down',
    category: 'input',
    extensionId: 'ext.input',
    title: 'クリックされたとき',
    proTitle: 'on_mouse_down イベント',
    shortC: 'void on_mouse_down(int button, int mx, int my) { ... }',
    description: 'ステージがクリックされたしゅんかんに、中のブロックが動きます！',
    detail: 'button は 0:左, 1:中, 2:右 を表します。',
    result: 'クリックに反応して動きます。',
    std: 'C11+',
    requiredHeader: 'cblocks_input.h',
    create: () => node('FunctionDef', {
      name: 'on_mouse_down',
      returnType: createTypeSpec('void'),
      params: [
        node('ParamDecl', { name: 'button', typeSpec: createTypeSpec('int') }),
        node('ParamDecl', { name: 'mx', typeSpec: createTypeSpec('int') }),
        node('ParamDecl', { name: 'my', typeSpec: createTypeSpec('int') }),
      ],
      emptyParams: false,
      body: node('BlockStmt', { statements: [] }),
    }),
  },
  {
    id: 'evt_mouse_up',
    category: 'input',
    extensionId: 'ext.input',
    title: 'マウスボタンがはなされたとき',
    proTitle: 'on_mouse_up イベント',
    shortC: 'void on_mouse_up(int button, int mx, int my) { ... }',
    description: '押していたマウスボタンをはなしたときに動きます。',
    detail: 'ドラッグ終了などに使えます。',
    result: 'ボタン解放に反応します。',
    std: 'C11+',
    requiredHeader: 'cblocks_input.h',
    create: () => node('FunctionDef', {
      name: 'on_mouse_up',
      returnType: createTypeSpec('void'),
      params: [
        node('ParamDecl', { name: 'button', typeSpec: createTypeSpec('int') }),
        node('ParamDecl', { name: 'mx', typeSpec: createTypeSpec('int') }),
        node('ParamDecl', { name: 'my', typeSpec: createTypeSpec('int') }),
      ],
      emptyParams: false,
      body: node('BlockStmt', { statements: [] }),
    }),
  },
  {
    id: 'evt_key_down',
    category: 'input',
    extensionId: 'ext.input',
    title: 'キーが押されたとき',
    proTitle: 'on_key_down イベント',
    shortC: 'void on_key_down(int key_code) { ... }',
    description: 'ステージをクリックしたあと、キーボードのキーが押されたら動きます！',
    detail: '矢印キー(37=←, 38=↑, 39=→, 40=↓)やスペース(32)などが key_code に入ります。',
    result: 'キーボード操作でキャラを動かせます。',
    std: 'C11+',
    requiredHeader: 'cblocks_input.h',
    create: () => node('FunctionDef', {
      name: 'on_key_down',
      returnType: createTypeSpec('void'),
      params: [node('ParamDecl', { name: 'key_code', typeSpec: createTypeSpec('int') })],
      emptyParams: false,
      body: node('BlockStmt', { statements: [] }),
    }),
  },
  {
    id: 'evt_key_up',
    category: 'input',
    extensionId: 'ext.input',
    title: 'キーがはなされたとき',
    proTitle: 'on_key_up イベント',
    shortC: 'void on_key_up(int key_code) { ... }',
    description: '押していたキーをはなしたときに動きます。',
    detail: '移動を止めるときなどに使えます。',
    result: 'キー解放に反応します。',
    std: 'C11+',
    requiredHeader: 'cblocks_input.h',
    create: () => node('FunctionDef', {
      name: 'on_key_up',
      returnType: createTypeSpec('void'),
      params: [node('ParamDecl', { name: 'key_code', typeSpec: createTypeSpec('int') })],
      emptyParams: false,
      body: node('BlockStmt', { statements: [] }),
    }),
  },
  {
    id: 'in_mouse_xy',
    category: 'input',
    extensionId: 'ext.input',
    title: 'マウスの場所を箱にしまおう',
    proTitle: 'マウスの位置を取得 (cblocks_mouse_pos)',
    shortC: 'cblocks_mouse_pos(&mx, &my);',
    description: '今のマウスの横(mx)と縦(my)の場所を、矢印を使って2つの箱に同時に入れてもらいます。',
    detail: 'C言語のポインタ引数パターン cblocks_mouse_pos(&mx, &my); の実例です！',
    result: 'mx と my の箱に今の座標が入ります。',
    std: 'C11+',
    requiredHeader: 'cblocks_input.h',
    create: () => node('ExprStmt', {
      expr: node('CallExpr', {
        callee: node('Identifier', { name: 'cblocks_mouse_pos' }),
        args: [
          node('UnaryExpr', { op: '&', operand: node('Identifier', { name: 'mx' }), postfix: false }),
          node('UnaryExpr', { op: '&', operand: node('Identifier', { name: 'my' }), postfix: false }),
        ],
      }),
    }),
  },
  {
    id: 'in_key_check',
    category: 'input',
    extensionId: 'ext.input',
    title: 'もし [キー] が押されていたら',
    proTitle: 'キー状態チェック',
    shortC: 'if (cblocks_key_down(32)) { ... }',
    description: 'スペースや矢印キーなどが今まさに押されているかを調べて、中のブロックを動かします。',
    detail: '押されていれば 1、離されていれば 0 を返します。',
    result: 'キー入力に応じて反応します。',
    std: 'C11+',
    requiredHeader: 'cblocks_input.h',
    create: () => node('IfStmt', {
      test: node('CallExpr', {
        callee: node('Identifier', { name: 'cblocks_key_down' }),
        args: [node('Literal', { litType: 'int', raw: '32', value: 32 })],
      }),
      consequent: node('BlockStmt', { statements: [] }),
      alternate: null,
    }),
  },

  // ===== 音 (ext.audio) =====
  {
    id: 'aud_play',
    category: 'audio',
    extensionId: 'ext.audio',
    title: '音を鳴らす',
    proTitle: '音声アセットを再生する',
    shortC: 'cblocks_play_audio("beep");',
    description: 'Assetsに追加した音や内蔵のピコッ音を鳴らします。',
    detail: 'ブラウザのルール上、ボタンを押して実行したあとに音が鳴ります。',
    result: 'サウンドが再生されます。',
    std: 'C11+',
    requiredHeader: 'cblocks_audio.h',
    create: () => node('ExprStmt', {
      expr: node('CallExpr', {
        callee: node('Identifier', { name: 'cblocks_play_audio' }),
        args: [node('Literal', { litType: 'string', raw: '"beep"', value: 'beep' })],
      }),
    }),
  },

  // ===== Raw C =====
  {
    id: 'raw_stmt',
    category: 'raw',
    title: 'Cコードをそのまま書く',
    proTitle: 'Raw C (直接記述)',
    shortC: '/* 任意のCコード */',
    description: 'ブロックにない特別なCコードも、そのまま書いて動かせます。',
    detail: 'Raw C はCBlocksが勝手に書きかえません。安全性チェックでは「未検査」と表示されます。',
    result: '書いたコードがそのまま残ります。',
    std: 'C11+',
    create: () => node('RawStmt', { code: '/* 好きなCコードを直接書けます */' }),
  },
  {
    id: 'raw_asm',
    category: 'raw',
    title: 'CPU専用の命令 (asm)',
    proTitle: 'インラインアセンブリ (asm)',
    shortC: '__asm__ volatile("nop");',
    description: 'OSづくりなどで使う、コンピュータ本体への直接命令を書きます（上級者向け）。',
    detail: 'Native / Freestanding ターゲット向けです。ブラウザ実行ではエラー表示されますがコードは守られます。',
    result: 'アセンブリ命令がそのまま残ります。',
    std: 'GNU/Clang',
    create: () => node('RawStmt', { code: '__asm__ volatile("nop");', isInlineAsm: true }),
  },
];

/**
 * ASTノードから表示ラベル・色・形・説明を導出
 * @param {object} n
 * @param {'easy'|'pro'} [uiLevel]
 */
export function describeAstBlock(n, uiLevel = 'easy') {
  const easy = uiLevel !== 'pro';
  if (!n) return { title: '空', color: 'var(--cat-basic)', shape: 'stack', description: '', detail: '' };

  switch (n.kind) {
    case 'IncludeDirective':
      return {
        title: easy ? `📚 道具箱を使う: ${n.header}` : `ヘッダー読込: ${n.isSystem ? `<${n.header}>` : `"${n.header}"`}`,
        color: 'var(--cat-preproc)',
        shape: 'stack',
        description: easy
          ? '画面表示や計算などの便利な道具が入ったファイルを準備します。'
          : '別のヘッダーファイルに書かれた宣言やマクロを使えるようにします。',
        detail: '#include 指令はコンパイル前のプリプロセス段階で指定ファイルを展開します。',
      };
    case 'DefineDirective':
      return {
        title: easy ? `🏷 あだ名をつける: ${n.name}` : `マクロ定義: ${n.name}`,
        color: 'var(--cat-preproc)',
        shape: 'stack',
        description: easy
          ? `${n.name} と書いたら ${n.value || '(空)'} の意味になるようにします。`
          : `コンパイル前に ${n.name} を ${n.value || '(空)'} へ置き換えます。`,
        detail: '#define による定数マクロまたは関数風マクロです。',
      };
    case 'PragmaDirective':
      return {
        title: easy ? `⚙ おねがい指示: #pragma ${n.value}` : `コンパイラ指示: #pragma ${n.value}`,
        color: 'var(--cat-preproc)',
        shape: 'stack',
        description: 'コンパイラに特別な動作ルールを伝えます。',
        detail: '例: #pragma once でヘッダーの二重インクルードを防止します。',
      };
    case 'IncludeGuard':
      return {
        title: easy ? `🛡 2回よみこみ防止 (${n.macro})` : `二重読込防止ガード (${n.macro})`,
        color: 'var(--cat-preproc)',
        shape: 'hat',
        description: 'このファイルが何回呼ばれても、中身が1回だけ使われるように守ります。',
        detail: '#ifndef / #define / #endif による標準的なC言語インクルードガードです。',
      };
    case 'IfDefBlock':
      return {
        title: easy ? `🔎 目じるしがあれば使う (${n.condition})` : `条件コンパイル (#${n.directive} ${n.condition})`,
        color: 'var(--cat-preproc)',
        shape: 'c',
        description: '決めた目じるしがあるときだけ、中のブロックを使います。',
        detail: 'OS別やデバッグビルド別の切り替えに使います。',
      };
    case 'StructDecl':
      return {
        title: easy ? `🗂 まとまりカード: ${n.typedefName || n.tag || '(なまえなし)'}` : `構造体: ${n.typedefName || n.tag || '(無名)'}`,
        color: 'var(--cat-type)',
        shape: 'hat',
        description: easy
          ? 'いくつかの箱を1枚のカードにまとめた新しい型です。'
          : '関連するデータをひとまとめにした新しい型です。',
        detail: 'C言語では「構造体 (struct)」と呼びます。各メンバはABIルールで並びます。',
      };
    case 'UnionDecl':
      return {
        title: easy ? `🔄 変身ボックス: ${n.typedefName || n.tag || '(なまえなし)'}` : `共用体: ${n.typedefName || n.tag || '(無名)'}`,
        color: 'var(--cat-type)',
        shape: 'hat',
        description: easy
          ? '同じ1つのスペースを、別の見かたでも使える特別な箱です。'
          : '同じメモリ領域を複数の型で共有する定義です。',
        detail: 'C言語では「共用体 (union)」と呼びます。全メンバがオフセット0を共有します。',
      };
    case 'EnumDecl':
      return {
        title: easy ? `🏷 状態の名前リスト: ${n.typedefName || n.tag || '(なまえなし)'}` : `列挙型: ${n.typedefName || n.tag || '(無名)'}`,
        color: 'var(--cat-type)',
        shape: 'hat',
        description: '数にわかりやすい名前をつけたリストです。',
        detail: 'C言語の enum です。switch と組み合わせると読みやすくなります。',
      };
    case 'TypedefDecl':
      return {
        title: easy ? `✨ 型のニックネーム: ${n.name || '(複雑)'}` : `型の別名: ${n.name || '(複雑宣言)'}`,
        color: 'var(--cat-type)',
        shape: 'stack',
        description: '長い型の名前に呼びやすいニックネームをつけます。',
        detail: 'C言語の typedef 宣言です。',
      };
    case 'FunctionDecl':
      return {
        title: easy ? `📢 命令の予告: ${n.name}` : `関数宣言: ${n.name}`,
        color: 'var(--cat-func)',
        shape: 'stack',
        description: easy
          ? `「${n.name}」という命令の形を先に知らせておきます。`
          : `関数 ${n.name} の引数と戻り値の形を先に宣言します。`,
        detail: 'C言語では「関数プロトタイプ宣言」と呼び、.h ファイルに書きます。',
      };
    case 'FunctionDef': {
      const evtMap = {
        on_mouse_move: { easy: '🖱 マウスがうごいたとき', pro: 'on_mouse_move', color: 'var(--cat-input)' },
        on_mouse_down: { easy: '🖱 クリックされたとき', pro: 'on_mouse_down', color: 'var(--cat-input)' },
        on_mouse_up: { easy: '🖱 マウスボタンがはなされたとき', pro: 'on_mouse_up', color: 'var(--cat-input)' },
        on_key_down: { easy: '⌨ キーが押されたとき', pro: 'on_key_down', color: 'var(--cat-input)' },
        on_key_up: { easy: '⌨ キーがはなされたとき', pro: 'on_key_up', color: 'var(--cat-input)' },
      };
      if (evtMap[n.name]) {
        return {
          title: easy ? evtMap[n.name].easy : evtMap[n.name].pro,
          color: evtMap[n.name].color,
          shape: 'hat',
          description: `このできごとが起きたときに、中のブロックが自動で動きます (${n.name})。`,
          detail: 'Browser / WASM では実行ステージのDOMイベントから呼ばれます。',
        };
      }
      return {
        title: n.name === 'main'
          ? (easy ? '🚩 プログラムがはじまったとき' : 'プログラム開始 (main関数)')
          : (easy ? `🧩 命令「${n.name}」のなかみ` : `関数を作る: ${n.name}`),
        color: 'var(--cat-func)',
        shape: 'hat',
        description: n.name === 'main'
          ? '「🚩 うごかす」を押したとき、ここから順番にブロックが実行されます！'
          : `命令「${n.name}」が呼ばれたときに動く手順です。`,
        detail: n.name === 'main'
          ? 'C言語のすべてのプログラムは main() 関数から始まります。'
          : `関数 ${n.name} の定義です。中のローカル変数は終了時に自動で片づきます。`,
      };
    }
    case 'VarDecl': {
      const isPtr = (n.typeSpec?.pointerDepth ?? 0) > 0;
      const isArr = Boolean(n.typeSpec?.isArray);
      const isAlloc = Boolean(n.init && JSON.stringify(n.init).match(/malloc|calloc/));
      return {
        title: n.isFuncPointer
          ? (easy ? `👉 命令を指す矢印` : `関数ポインタ: ${n.name}`)
          : isAlloc
            ? (easy ? `🎒 新しい箱を借りて矢印へ` : `メモリを確保して変数へ: ${n.name}`)
            : isArr
              ? (easy ? `📚 並び箱を作る` : `配列を作る: ${n.name}`)
              : isPtr
                ? (easy ? `👉 箱を指さす矢印` : `ポインタ変数を作る: ${n.name}`)
                : (easy ? `📦 箱を作って入れる` : `変数を作る: ${n.name}`),
        color: isAlloc ? 'var(--cat-memory)' : (isPtr || isArr) ? 'var(--cat-pointer)' : 'var(--cat-basic)',
        shape: 'stack',
        description: isAlloc
          ? (easy ? '必要な分の並び箱を借りてきて、矢印で指しておきます。' : 'ヒープメモリを確保して先頭アドレスを保存します。')
          : isPtr
            ? (easy ? '別の箱を直接指さす「矢印 👉」を用意します。' : 'メモリアドレスを保存するポインタ変数です。')
            : isArr
              ? (easy ? '同じ種類の箱を一列に並べて用意します。' : '連続領域に並ぶ配列変数です。')
              : (easy ? '値を入れておくための「名前つきの箱」を用意します。' : '値を記憶する変数宣言です。'),
        detail: isAlloc
          ? 'C言語では malloc / calloc による動的メモリ確保と言います。'
          : isPtr
            ? 'C言語ではこれを「ポインタ」と呼びます。& で向き先をセットし、* で中身を読み書きします。'
            : '右の「詳細設定」から型や初期値を自由に変更できます。',
      };
    }
    case 'ReallocStmt':
      return {
        title: easy ? `🎒 借りた箱の大きさを変える: ${n.varName}` : `安全な realloc: ${n.varName}`,
        color: 'var(--cat-memory)',
        shape: 'stack',
        description: easy ? '中身を守りながら、借りた箱の大きさを変えます。' : '一時ポインタ経由で失敗時に元メモリを保護します。',
        detail: 'void *_tmp = realloc(p, size); if (_tmp != NULL) p = _tmp; に展開されます。',
      };
    case 'FreeStmt':
      return {
        title: easy ? `🧹 借りた箱をお片づけして返す` : `メモリを解放する (free)`,
        color: 'var(--cat-memory)',
        shape: 'stack',
        description: easy ? '使い終わった箱をきちんとお片づけして返します。' : '確保したヒープメモリを返却します。',
        detail: 'C言語の free() です。MemoryPair と紐付いていれば名前変更や削除が連動します。',
      };
    case 'IfStmt':
      return {
        title: easy ? (n.alternate ? 'もし' : 'もし') : (n.alternate ? 'if / else' : 'if'),
        color: 'var(--cat-control)',
        shape: 'c',
        description: '条件に当てはまったときだけ、中のブロックを実行します。',
        detail: 'C言語の if / else 制御文です。',
      };
    case 'WhileStmt':
      return {
        title: easy ? '🔄 ずっとくり返す' : 'while',
        color: 'var(--cat-control)',
        shape: 'c',
        description: '条件が成り立っている間、中のブロックをくり返します。',
        detail: 'C言語の while ループです。',
      };
    case 'DoWhileStmt':
      return {
        title: easy ? '🔁 1回やってくり返す' : 'do-while',
        color: 'var(--cat-control)',
        shape: 'c',
        description: 'まず1回動かしてから、続ける条件を調べます。',
        detail: 'C言語の do-while ループです。',
      };
    case 'ForStmt':
      return {
        title: easy ? '🔁 くり返す' : 'for',
        color: 'var(--cat-control)',
        shape: 'c',
        description: '決まった回数やルールでくり返します。',
        detail: 'C言語の for ループです。右の設定で初期化・条件・更新を自由に変更できます。',
      };
    case 'SwitchStmt':
      return {
        title: easy ? '🔀 数で分かれ道' : 'switch',
        color: 'var(--cat-control)',
        shape: 'c',
        description: '箱の数を見て、ぴったり合うコースへ進みます。',
        detail: 'C言語の switch 文です。',
      };
    case 'CaseClause':
      return {
        title: n.isDefault ? (easy ? 'それ以外のとき' : 'default:') : (easy ? 'もしこの数なら' : 'case:'),
        color: 'var(--cat-control)',
        shape: 'c',
        description: '分かれ道の中の1つのコースです。',
        detail: 'break を置かないと次のケースへそのまま進みます。',
      };
    case 'BreakStmt':
      return { title: easy ? '🛑 くり返しをぬける' : 'break;', color: 'var(--cat-control)', shape: 'cap', description: '今のループや分かれ道から抜けます。', detail: 'break;' };
    case 'ContinueStmt':
      return { title: easy ? '⏭ 次の回へジャンプ' : 'continue;', color: 'var(--cat-control)', shape: 'cap', description: '残りをとばして次のくり返しへ進みます。', detail: 'continue;' };
    case 'ReturnStmt':
      return { title: easy ? '🏁 答えを返しておわる' : 'return', color: 'var(--cat-control)', shape: 'cap', description: '命令を終えて、答えを呼び出し元へ返します。', detail: 'C言語の return 文です。' };
    case 'GotoStmt':
      return { title: easy ? `↪ 目じるしへジャンプ: ${n.label}` : `goto ${n.label};`, color: 'var(--cat-control)', shape: 'cap', description: '同じ命令の中の目じるしへ移動します。', detail: 'goto 文です。' };
    case 'LabelStmt':
      return { title: easy ? `📍 目じるし: ${n.label}` : `ラベル: ${n.label}`, color: 'var(--cat-control)', shape: 'stack', description: 'ジャンプ先の目じるしになります。', detail: 'ラベル定義です。' };
    case 'BlockStmt':
      return { title: easy ? '📦 小さなへや { }' : 'スコープ { ... }', color: 'var(--cat-basic)', shape: 'c', description: '中の箱を外へもれないようにまとめる枠です。', detail: 'C言語の複合文です。' };
    case 'Comment':
      return { title: easy ? '📝 メモ' : 'コメント', color: '#8592A6', shape: 'stack', description: '動きには影響しない説明書きです。', detail: 'コンパイル時には無視されます。' };
    case 'RawStmt':
    case 'RawDecl':
      return {
        title: n.isInlineAsm ? (easy ? '⚡ CPU専用命令 (asm)' : 'インラインアセンブリ (Raw)') : (easy ? '💻 Cコード直接' : 'Raw C (直接記述)'),
        color: 'var(--cat-raw)',
        shape: 'stack',
        description: easy ? 'ブロックにない特別なCコードをそのまま大切に守って動かします。' : 'そのまま保持される任意のCコードです。',
        detail: '安全性検査では「未検査」として明示されます。',
      };
    case 'ExprStmt': {
      const e = n.expr;
      if (e?.kind === 'CallExpr' && e.callee?.kind === 'Identifier') {
        const name = e.callee.name;
        const map = {
          printf:                  ['💬 表示する',              '文字を表示する (printf)', 'var(--cat-stdio)'],
          puts:                    ['💬 1行表示する',           '1行表示する (puts)',      'var(--cat-stdio)'],
          cblocks_window_open:     ['🖥 ステージを開く',        '画面を開く',              'var(--cat-graphics)'],
          cblocks_window_close:    ['🖥 ステージを閉じる',      '画面を閉じる',            'var(--cat-graphics)'],
          cblocks_clear_rgba:      ['🎨 背景をぬる',            '画面を塗りつぶす',        'var(--cat-graphics)'],
          cblocks_draw_rect:       ['🟩 四角を描く',            '四角形を描く',            'var(--cat-graphics)'],
          cblocks_draw_rect_outline: ['⬜ 四角の枠を描く',      '四角形の枠を描く',        'var(--cat-graphics)'],
          cblocks_draw_circle:     ['⭕ 丸を描く',              '円を描く',                'var(--cat-graphics)'],
          cblocks_draw_line:       ['📏 線を引く',              '線を描く',                'var(--cat-graphics)'],
          cblocks_draw_text_ex:    ['🔤 文字を描く',            '文字を画面に表示する',    'var(--cat-graphics)'],
          cblocks_draw_image_stamp:['⭐ スタンプを押す',        '画像スタンプを表示する',  'var(--cat-graphics)'],
          cblocks_present:         ['✨ 画面に出す',            '画面を更新する',          'var(--cat-graphics)'],
          cblocks_mouse_pos:       ['🖱 マウスの場所を入れる',  'マウスの位置を取得',      'var(--cat-input)'],
          cblocks_play_audio:      ['🔊 音を鳴らす',            '音声を再生する',          'var(--cat-audio)'],
        };
        if (map[name]) {
          return {
            title: easy ? map[name][0] : map[name][1],
            color: map[name][2],
            shape: 'stack',
            description: easy ? 'ステージやコンソールに働きかけるブロックです。' : `${name} を呼び出します。`,
            detail: `Cコード: ${name}(...)`,
          };
        }
        return {
          title: easy ? `▶ 命令を呼ぶ: ${name}` : `関数を呼ぶ: ${name}`,
          color: 'var(--cat-func)',
          shape: 'stack',
          description: `命令「${name}」を実行します。`,
          detail: '式文としての関数呼び出しです。',
        };
      }
      if (e?.kind === 'AssignExpr') {
        const isDeref = e.target?.kind === 'UnaryExpr' && e.target.op === '*';
        if (isDeref) {
          return {
            title: easy ? '👉 矢印の先を書きかえる' : 'ポインタが指す先へ値を入れる',
            color: 'var(--cat-pointer)',
            shape: 'stack',
            description: easy ? '矢印が指している「ほんものの箱」の中身を書きかえます。' : '間接参照 (*) を通して指し先に代入します。',
            detail: 'C言語の *ptr = value; です。',
          };
        }
        return {
          title: easy ? '📦 箱に入れる' : '変数に値を入れる',
          color: 'var(--cat-basic)',
          shape: 'stack',
          description: easy ? '箱の中身を新しく変えます。' : '代入演算を行います。',
          detail: '右辺の評価結果を左辺へ格納します。',
        };
      }
      return {
        title: easy ? '🧮 計算する' : '式を実行する',
        color: 'var(--cat-expr)',
        shape: 'stack',
        description: '式を計算して実行します。',
        detail: '演算・代入・関数呼び出しを自由に記述できます。',
      };
    }
    default:
      return {
        title: n.kind,
        color: 'var(--cat-raw)',
        shape: 'stack',
        description: '',
        detail: '',
      };
  }
}

export const KEY_OPTIONS = [
  { code: 32, label: 'スペース' },
  { code: 13, label: 'Enter' },
  { code: 27, label: 'Esc' },
  { code: 37, label: '左矢印 (←)' },
  { code: 38, label: '上矢印 (↑)' },
  { code: 39, label: '右矢印 (→)' },
  { code: 40, label: '下矢印 (↓)' },
  { code: 65, label: 'A' }, { code: 68, label: 'D' }, { code: 83, label: 'S' }, { code: 87, label: 'W' },
  { code: 88, label: 'X' }, { code: 90, label: 'Z' },
];
