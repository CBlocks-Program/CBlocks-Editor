/**
 * CBlocks 静的安全性解析エンジン
 * 検出項目:
 * - メモリリーク (未解放ローカル確保)
 * - 二重解放 (double-free)
 * - 解放後使用 (use-after-free)
 * - NULLポインタ参照 / malloc戻り値未検査参照
 * - バッファオーバーフローの可能性 (定数添字・危険関数)
 * - 不正なポインタ操作 (スタック変数のfree / ローカル変数アドレスのreturn)
 * - 未初期化変数の読み取り
 * - C11/C17/C23 互換性・引数個数の不一致
 * - Raw C / インラインアセンブリ領域の「未検査」明示
 * ※ 安全性100%保証とは絶対に表示しません。
 */

import { walkAst } from '../core/ast.js';
import { detectAllocType } from '../memory/memory-manager.js';

export const SAFETY_DISCLAIMER =
  'この安全性検査は静的ヒューリスティック解析です。Raw C・関数ポインタ・複雑な分岐を含むコードでは完全な安全性を100%保証することはできません。';

const UNSAFE_FUNCS = new Map([
  ['gets', 'バッファサイズを指定できないため重大な脆弱性になります。fgets() を使用してください。'],
  ['strcpy', '長さ制限がないためバッファオーバーフローの恐れがあります。strncpy() または snprintf() を検討してください。'],
  ['strcat', '長さ制限がないためバッファオーバーフローの恐れがあります。strncat() または snprintf() を検討してください。'],
  ['sprintf', '出力先のサイズを超過する恐れがあります。snprintf() を使用してください。'],
]);

function getConstInt(expr) {
  if (!expr) return null;
  if (expr.kind === 'Literal' && expr.litType === 'int' && Number.isFinite(expr.value)) return expr.value;
  if (expr.kind === 'UnaryExpr' && expr.op === '-') {
    const v = getConstInt(expr.operand);
    return v !== null ? -v : null;
  }
  return null;
}

/**
 * プロジェクト全体の静的解析を実行
 * @param {object} project
 * @param {object} [symbolIndex]
 * @returns {Array<object>} diagnostics
 */
export function analyzeProjectSafety(project, symbolIndex = null) {
  const diagnostics = [];
  const easy = (project.uiLevel || 'easy') !== 'pro';

  const push = (diag) => {
    diagnostics.push({
      severity: diag.severity || 'warning',
      category: diag.category || 'general',
      fileName: diag.fileName || '',
      line: diag.line ?? 1,
      column: diag.column ?? 1,
      blockId: diag.blockId || null,
      message: diag.message,
      hint: diag.hint || '',
    });
  };

  for (const file of project.files) {
    // パースエラーはそのまま含める
    for (const pd of file.parseDiagnostics || []) {
      push({ ...pd, category: 'syntax' });
    }
    if (!file.ast || (file.kind !== 'c' && file.kind !== 'h')) continue;

    // ターゲットとC標準互換性チェック
    walkAst(file.ast, (n) => {
      if (n.kind === 'RawStmt' || n.kind === 'RawDecl') {
        push({
          severity: 'unverified',
          category: 'unverified',
          fileName: file.path,
          line: n.span?.line ?? 1,
          column: n.span?.col ?? 1,
          blockId: n.id,
          message: n.isInlineAsm
            ? 'インラインアセンブリ領域は静的解析の未検査対象です。'
            : 'Raw C 領域は静的解析で完全に検査できません（未検査）。',
          hint: n.isInlineAsm && project.target === 'wasm'
            ? 'Browser C / WASM ターゲットではネイティブ inline asm は実行できません。'
            : '必要に応じてコードとメモリ操作を目視またはサニタイザで確認してください。',
        });
      }

      if (n.kind === 'Identifier' && n.name === 'nullptr' && project.cStandard !== 'c23') {
        push({
          severity: 'warning',
          category: 'standard',
          fileName: file.path,
          line: n.span?.line ?? 1,
          blockId: n.id,
          message: `nullptr は C23 キーワードです（現在の設定: ${project.cStandard.toUpperCase()}）。`,
          hint: 'C11/C17 では NULL を使うか、C標準を C23 に切り替えてください。',
        });
      }
    });

    // 関数ごとのフロー解析
    walkAst(file.ast, (fn) => {
      if (fn.kind !== 'FunctionDef') return;

      const vars = new Map(); // name -> { isPtr, isArray, arrayLen, isHeap, state, nullChecked, initialized, allocBlockId, line, isParam }
      for (const p of fn.params || []) {
        if (!p.name) continue;
        vars.set(p.name, {
          name: p.name,
          isPtr: (p.typeSpec?.pointerDepth ?? 0) > 0 || Boolean(p.typeSpec?.isArray),
          isArray: Boolean(p.typeSpec?.isArray),
          arrayLen: getConstInt(p.typeSpec?.arraySize),
          isHeap: false,
          state: 'live',
          nullChecked: true,
          initialized: true,
          isParam: true,
          line: fn.span?.line ?? 1,
          blockId: p.id,
        });
      }

      const checkExpr = (expr, blockId, line, opts = {}) => {
        if (!expr || typeof expr !== 'object') return;

        switch (expr.kind) {
          case 'Identifier': {
            const v = vars.get(expr.name);
            if (!v || opts.isWriteTarget || opts.isAddrOf) return;
            if (!v.initialized) {
              push({
                severity: 'warning',
                category: 'uninit',
                fileName: file.path,
                line,
                blockId,
                message: `未初期化の変数 '${expr.name}' を読み取っている可能性があります。`,
                hint: '宣言時に初期値を代入してください。',
              });
            }
            if (v.state === 'freed' && !opts.allowFreed) {
              push({
                severity: 'error',
                category: 'uaf',
                fileName: file.path,
                line,
                blockId,
                message: `解放済みのメモリ '${expr.name}' を使用しています (Use-After-Free)。`,
                hint: 'free() の後ではそのポインタにアクセスしないでください。',
              });
            }
            break;
          }

          case 'UnaryExpr': {
            if (expr.op === '&') {
              checkExpr(expr.operand, blockId, line, { isAddrOf: true });
              return;
            }
            if (expr.op === '*') {
              if (expr.operand?.kind === 'Identifier' && (expr.operand.name === 'NULL' || expr.operand.name === 'nullptr')) {
                push({
                  severity: 'error',
                  category: 'null_deref',
                  fileName: file.path,
                  line,
                  blockId,
                  message: easy
                    ? '何の箱も指していない「空っぽの矢印」の中を見ようとしています！'
                    : 'NULLポインタを直接参照しています。',
                  hint: easy
                    ? '先に矢印の向き先を「ほんものの箱」に向けてね。'
                    : '有効なメモリアドレスを指していることを確認してください。',
                });
                return;
              }
              if (expr.operand?.kind === 'Identifier') {
                const v = vars.get(expr.operand.name);
                if (v && !v.isPtr) {
                  push({
                    severity: 'error',
                    category: 'invalid_ptr',
                    fileName: file.path,
                    line,
                    blockId,
                    message: easy
                      ? `「${v.name}」は矢印ではなくふつうの箱なので、* をつけて先の箱をのぞけません。`
                      : `ポインタではない変数 '${v.name}' を間接参照 (*) しています。`,
                    hint: easy ? '矢印（*つき）の箱か確かめてみよう。' : '型がポインタ (*) かどうか確認してください。',
                  });
                } else if (v && v.isHeap && !v.nullChecked && v.state !== 'freed') {
                  push({
                    severity: 'warning',
                    category: 'null_deref',
                    fileName: file.path,
                    line,
                    blockId,
                    message: `'${v.name}' は NULL チェックなしで参照されています。`,
                    hint: `if (${v.name} != NULL) { ... } で確認してから使用してください。`,
                  });
                }
              }
              checkExpr(expr.operand, blockId, line);
              return;
            }
            checkExpr(expr.operand, blockId, line);
            break;
          }

          case 'IndexExpr': {
            if (expr.array?.kind === 'Identifier') {
              const v = vars.get(expr.array.name);
              const idx = getConstInt(expr.index);
              if (v && v.isArray && v.arrayLen !== null && idx !== null && (idx < 0 || idx >= v.arrayLen)) {
                push({
                  severity: 'error',
                  category: 'buffer_overflow',
                  fileName: file.path,
                  line,
                  blockId,
                  message: `配列 '${v.name}[${v.arrayLen}]' に対して範囲外の添字 [${idx}] にアクセスしています。`,
                  hint: `有効な範囲は 0 〜 ${v.arrayLen - 1} です。`,
                });
              }
              if (v && v.isHeap && !v.nullChecked && v.state !== 'freed') {
                push({
                  severity: 'warning',
                  category: 'null_deref',
                  fileName: file.path,
                  line,
                  blockId,
                  message: `確保したメモリ '${v.name}' を NULL チェックなしで添字アクセスしています。`,
                  hint: `if (${v.name} != NULL) の内側で使用してください。`,
                });
              }
            }
            checkExpr(expr.array, blockId, line);
            checkExpr(expr.index, blockId, line);
            break;
          }

          case 'MemberExpr':
            if (expr.op === '->' && expr.object?.kind === 'Identifier') {
              const v = vars.get(expr.object.name);
              if (v && v.isHeap && !v.nullChecked && v.state !== 'freed') {
                push({
                  severity: 'warning',
                  category: 'null_deref',
                  fileName: file.path,
                  line,
                  blockId,
                  message: `ポインタ '${v.name}' を NULL チェックなしで '->' 参照しています。`,
                  hint: `if (${v.name} != NULL) で検査してください。`,
                });
              }
            }
            checkExpr(expr.object, blockId, line);
            break;

          case 'AssignExpr': {
            checkExpr(expr.value, blockId, line);
            if (expr.target?.kind === 'Identifier') {
              const v = vars.get(expr.target.name);
              if (v) {
                if (v.isHeap && v.state === 'allocated' && expr.op === '=' && expr.value?.kind !== 'Identifier') {
                  // 別のアドレスで上書きすると元メモリがリークする可能性
                  const allocType = detectAllocType(expr.value);
                  if (allocType || (expr.value?.name === 'NULL')) {
                    push({
                      severity: 'warning',
                      category: 'leak',
                      fileName: file.path,
                      line,
                      blockId,
                      message: `未解放のポインタ '${v.name}' を上書きするとメモリリークになる可能性があります。`,
                      hint: '上書き前に free() するか、別変数へ受け取ってください。',
                    });
                  }
                }
                v.initialized = true;
                if (expr.value?.kind === 'Identifier' && (expr.value.name === 'NULL' || expr.value.name === 'nullptr')) {
                  v.state = 'null';
                  v.nullChecked = false;
                }
              }
            } else {
              checkExpr(expr.target, blockId, line, { isWriteTarget: true });
            }
            break;
          }

          case 'CallExpr': {
            if (expr.callee?.kind === 'Identifier') {
              const fnName = expr.callee.name;
              if (UNSAFE_FUNCS.has(fnName)) {
                push({
                  severity: 'warning',
                  category: 'buffer_overflow',
                  fileName: file.path,
                  line,
                  blockId,
                  message: `安全でない可能性がある関数 '${fnName}()' が呼ばれています。`,
                  hint: UNSAFE_FUNCS.get(fnName),
                });
              }
              // プロジェクト内関数の引数数チェック
              const sig = symbolIndex?.functions?.get(fnName);
              if (sig && !sig.isVariadic) {
                const expected = sig.params.length;
                const actual = (expr.args || []).length;
                if (expected !== actual) {
                  push({
                    severity: 'error',
                    category: 'type_mismatch',
                    fileName: file.path,
                    line,
                    blockId,
                    message: `関数 '${fnName}' の引数個数が一致しません（期待: ${expected}個 / 実際: ${actual}個）。`,
                    hint: `${sig.file} の関数シグネチャを確認してください。`,
                  });
                }
              }
            }
            for (const arg of expr.args || []) {
              checkExpr(arg, blockId, line);
            }
            break;
          }

          case 'BinaryExpr':
            checkExpr(expr.left, blockId, line);
            checkExpr(expr.right, blockId, line);
            break;
          case 'CastExpr':
            checkExpr(expr.expr, blockId, line);
            break;
          case 'TernaryExpr':
            checkExpr(expr.test, blockId, line);
            checkExpr(expr.consequent, blockId, line);
            checkExpr(expr.alternate, blockId, line);
            break;
          default:
            break;
        }
      };

      const checkStmt = (st, inNullGuardFor = null) => {
        if (!st) return;
        const line = st.span?.line ?? fn.span?.line ?? 1;

        if (st.kind === 'VarDecl') {
          if (st.init) checkExpr(st.init, st.id, line);
          const allocType = detectAllocType(st.init);
          const isPtr = (st.typeSpec?.pointerDepth ?? 0) > 0 || Boolean(st.typeSpec?.isArray);
          const isArr = Boolean(st.typeSpec?.isArray);
          vars.set(st.name, {
            name: st.name,
            isPtr,
            isArray: isArr,
            arrayLen: getConstInt(st.typeSpec?.arraySize),
            isHeap: allocType === 'malloc' || allocType === 'calloc',
            state: (allocType === 'malloc' || allocType === 'calloc') ? 'allocated' : 'live',
            nullChecked: !(allocType === 'malloc' || allocType === 'calloc'),
            initialized: st.init !== null && st.init !== undefined || isArr,
            isParam: false,
            line,
            blockId: st.id,
          });
          return;
        }

        if (st.kind === 'FreeStmt') {
          if (st.target && typeof st.target === 'object' && st.target.kind === 'UnaryExpr' && st.target.op === '&') {
            push({
              severity: 'error',
              category: 'invalid_ptr',
              fileName: file.path,
              line,
              blockId: st.id,
              message: easy
                ? 'ふつうの箱は自動で片づくので、free() で返せません。'
                : `スタック変数のアドレスを free() しようとしています。`,
              hint: easy
                ? '「新しい箱を借りる」ブロックで借りた箱だけを返してね。'
                : 'free() できるのは malloc / calloc / realloc で確保したヒープメモリだけです。',
            });
            return;
          }
          const tName = typeof st.target === 'string' ? st.target : st.target?.name;
          if (tName && vars.has(tName)) {
            const v = vars.get(tName);
            if (!v.isPtr) {
              push({
                severity: 'error',
                category: 'invalid_ptr',
                fileName: file.path,
                line,
                blockId: st.id,
                message: `ポインタではない変数 '${tName}' に free() を呼んでいます。`,
                hint: 'malloc/calloc で確保したポインタのみ解放できます。',
              });
            } else if (v.state === 'freed') {
              push({
                severity: 'error',
                category: 'double_free',
                fileName: file.path,
                line,
                blockId: st.id,
                message: easy
                  ? `借りた箱「${tName}」をもう1回返そうとしています（2回お片づけ）。`
                  : `'${tName}' はすでに解放されています (Double Free)。`,
                hint: easy ? '返すのは1回だけにしよう！自動管理モードなら安心だよ。' : '同じメモリを2回 free() しないようにするか、自動管理モードを使用してください。',
              });
            } else if (v.isArray) {
              push({
                severity: 'error',
                category: 'invalid_ptr',
                fileName: file.path,
                line,
                blockId: st.id,
                message: `配列変数 '${tName}' はスタック領域のため free() できません。`,
                hint: '配列は関数終了時に自動解放されます。',
              });
            } else {
              v.state = 'freed';
            }
          }
          return;
        }

        if (st.kind === 'ReallocStmt') {
          checkExpr(st.sizeExpr, st.id, line);
          const v = vars.get(st.varName);
          if (v && v.state === 'freed') {
            push({
              severity: 'error',
              category: 'uaf',
              fileName: file.path,
              line,
              blockId: st.id,
              message: `解放済みの '${st.varName}' に対して realloc() を呼んでいます。`,
              hint: 'realloc は有効なヒープポインタか NULL に対して呼んでください。',
            });
          }
          return;
        }

        if (st.kind === 'ExprStmt') {
          checkExpr(st.expr, st.id, line);
          return;
        }

        if (st.kind === 'ReturnStmt') {
          if (st.value?.kind === 'UnaryExpr' && st.value.op === '&' && st.value.operand?.kind === 'Identifier') {
            const targetVar = vars.get(st.value.operand.name);
            if (targetVar && !targetVar.isParam) {
              push({
                severity: 'error',
                category: 'invalid_ptr',
                fileName: file.path,
                line,
                blockId: st.id,
                message: easy
                  ? `命令が終わると消える箱「${targetVar.name}」を指した矢印を返しています！`
                  : `ローカル変数 '${targetVar.name}' のアドレスを return しています（ダングリングポインタ）。`,
                hint: easy
                  ? '数そのものを返すか、「新しい箱を借りる」で用意した箱を返してね。'
                  : '関数終了後に無効になります。値そのものを返すか malloc でヒープ確保してください。',
              });
            }
          }
          const returningName = st.value?.kind === 'Identifier' ? st.value.name : null;
          if (st.value) checkExpr(st.value, st.id, line);

          for (const v of vars.values()) {
            if (v.isHeap && v.state === 'allocated' && v.name !== returningName) {
              push({
                severity: 'warning',
                category: 'leak',
                fileName: file.path,
                line,
                blockId: st.id,
                message: easy
                  ? `おわる前に、借りた箱「${v.name}」をまだ返していないかもしれません。`
                  : `return 前に '${v.name}' が解放されていない可能性があります (メモリリーク)。`,
                hint: easy
                  ? `「借りた箱をお片づけして返す」(${v.name}) を置くか、自動管理にしてね。`
                  : `free(${v.name}); を return の前に追加するか、自動管理モードを使用してください。`,
              });
            }
          }
          return;
        }

        if (st.kind === 'IfStmt') {
          checkExpr(st.test, st.id, line);
          // if (p != NULL) / if (p) パターンの簡易NULLガード認識
          let guardedVar = null;
          if (st.test?.kind === 'BinaryExpr' && st.test.op === '!=') {
            if (st.test.left?.kind === 'Identifier' && (st.test.right?.name === 'NULL' || st.test.right?.name === 'nullptr')) {
              guardedVar = st.test.left.name;
            }
          } else if (st.test?.kind === 'Identifier' && vars.get(st.test.name)?.isHeap) {
            guardedVar = st.test.name;
          }
          const prevChecked = guardedVar ? vars.get(guardedVar)?.nullChecked : undefined;
          if (guardedVar && vars.has(guardedVar)) vars.get(guardedVar).nullChecked = true;
          for (const inner of st.consequent?.statements || []) checkStmt(inner, guardedVar);
          if (guardedVar && vars.has(guardedVar)) vars.get(guardedVar).nullChecked = prevChecked;

          if (st.alternate) {
            if (st.alternate.kind === 'BlockStmt') {
              for (const inner of st.alternate.statements || []) checkStmt(inner, inNullGuardFor);
            } else {
              checkStmt(st.alternate, inNullGuardFor);
            }
          }
          return;
        }

        if (st.kind === 'WhileStmt' || st.kind === 'DoWhileStmt' || st.kind === 'ForStmt') {
          if (st.init?.kind === 'VarDecl') checkStmt(st.init);
          else if (st.init) checkExpr(st.init, st.id, line);
          if (st.test) checkExpr(st.test, st.id, line);
          if (st.update) checkExpr(st.update, st.id, line);
          for (const inner of st.body?.statements || []) checkStmt(inner, inNullGuardFor);
          return;
        }

        if (st.kind === 'SwitchStmt') {
          checkExpr(st.discriminant, st.id, line);
          for (const c of st.cases || []) {
            for (const inner of c.statements || []) checkStmt(inner, inNullGuardFor);
          }
          return;
        }

        if (st.kind === 'BlockStmt') {
          for (const inner of st.statements || []) checkStmt(inner, inNullGuardFor);
        }
      };

      const bodyStmts = fn.body?.statements || [];
      for (const st of bodyStmts) checkStmt(st);

      // 関数末尾の未解放チェック (return で終わらない void 関数など)
      const last = bodyStmts[bodyStmts.length - 1];
      if (!last || last.kind !== 'ReturnStmt') {
        for (const v of vars.values()) {
          if (v.isHeap && v.state === 'allocated') {
            push({
              severity: 'warning',
              category: 'leak',
              fileName: file.path,
              line: v.line,
              blockId: v.blockId,
              message: `関数 '${fn.name}' の終了時点で '${v.name}' が解放されていない可能性があります (メモリリーク)。`,
              hint: `free(${v.name}); を追加するか、所有権移動として return してください。`,
            });
          }
        }
      }
    });
  }

  return diagnostics;
}
