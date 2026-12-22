/**
 * CBlocks Web Worker 実行エンジン
 * コンパイルと WebAssembly 実行を UI スレッドから完全に分離し、
 * 無限ループや重い計算でもエディタを固まらせません。
 * 実ヒープ管理 (malloc/calloc/realloc/free + 二重解放・カナリア・リーク検出) と
 * 描画コマンドバッチング / 入力状態同期 (SharedArrayBuffer + Atomics) を提供します。
 */

import { compileCProjectToWasm, WASM_MEMORY_LAYOUT } from '../compiler/wasm-emitter.js';

const CANARY_MAGIC = 0xC0B10C5A;

/**
 * 独立した WASM ホストランタイム（Worker内とNodeテストの両方から再利用可能）
 */
export function createCBlocksWasmRuntime(memory, handlers = {}) {
  const decoder = new TextDecoder('utf-8');
  const encoder = new TextEncoder();

  const onStdout = handlers.onStdout || (() => {});
  const onStderr = handlers.onStderr || (() => {});
  const onFlushFrame = handlers.onFlushFrame || (() => {});
  const onWindowOpen = handlers.onWindowOpen || (() => {});
  const onWindowClose = handlers.onWindowClose || (() => {});
  const onAudioPlay = handlers.onAudioPlay || (() => {});
  const getInputState = handlers.getInputState || (() => ({
    mx: 0, my: 0, mouseButtons: 0, keys: new Set(), lastKey: 0, charQueue: [],
  }));
  const onNextFrameWait = handlers.onNextFrameWait || (() => false);

  let heapCursor = WASM_MEMORY_LAYOUT.HEAP_START;
  const allocs = new Map(); // ptr -> { ptr, size, userEnd, freed, canaryOk }
  const runtimeIssues = [];
  let frameCommands = [];
  let exitCode = 0;
  let halted = false;
  let rngState = 123456789;
  let instance = null;

  const ensureBytes = (needEnd) => {
    const cur = memory.buffer.byteLength;
    if (needEnd <= cur) return;
    const addPages = Math.ceil((needEnd - cur) / 65536) + 1;
    memory.grow(addPages);
  };

  const readCString = (ptr) => {
    if (!ptr || ptr < WASM_MEMORY_LAYOUT.NULL_GUARD_END) return '';
    const u8 = new Uint8Array(memory.buffer);
    let end = ptr;
    while (end < u8.length && u8[end] !== 0) end++;
    return decoder.decode(u8.subarray(ptr, end));
  };

  const writeCString = (ptr, str, maxBytes = Infinity) => {
    const bytes = encoder.encode(str);
    const len = Math.min(bytes.length, Math.max(0, maxBytes - 1));
    const u8 = new Uint8Array(memory.buffer);
    u8.set(bytes.subarray(0, len), ptr);
    u8[ptr + len] = 0;
    return len;
  };

  const formatVPrintf = (fmtPtr, vaPtr) => {
    const fmt = readCString(fmtPtr);
    const dv = new DataView(memory.buffer);
    let argOff = 0;
    const out = fmt.replace(/%(-?\d*(?:\.\d+)?)?(l{0,2})([diuoxXfFeEcsp%])/g, (m, spec, lenMod, conv) => {
      if (conv === '%') return '%';
      const curPtr = vaPtr + argOff;
      argOff += 8;
      if (curPtr + 8 > memory.buffer.byteLength) return m;
      switch (conv) {
        case 'd':
        case 'i':
          return String(dv.getInt32(curPtr, true));
        case 'u':
          return String(dv.getUint32(curPtr, true));
        case 'x':
          return dv.getUint32(curPtr, true).toString(16);
        case 'X':
          return dv.getUint32(curPtr, true).toString(16).toUpperCase();
        case 'o':
          return dv.getUint32(curPtr, true).toString(8);
        case 'p':
          return '0x' + dv.getUint32(curPtr, true).toString(16);
        case 'c':
          return String.fromCharCode(dv.getInt32(curPtr, true) & 0xff);
        case 's':
          return readCString(dv.getInt32(curPtr, true));
        case 'f':
        case 'F': {
          const val = dv.getFloat64(curPtr, true);
          const precMatch = spec?.match(/\.(\d+)/);
          return precMatch ? val.toFixed(Number(precMatch[1])) : val.toFixed(6);
        }
        default:
          return m;
      }
    });
    return out;
  };

  const allocHeap = (size, zero = false) => {
    const req = Math.max(1, size >>> 0);
    const aligned = Math.ceil(req / 8) * 8;
    const ptr = heapCursor;
    const total = aligned + 8; // 末尾カナリア用8バイト
    ensureBytes(ptr + total + 16);
    const u8 = new Uint8Array(memory.buffer);
    if (zero) u8.fill(0, ptr, ptr + aligned);
    const dv = new DataView(memory.buffer);
    dv.setUint32(ptr + aligned, CANARY_MAGIC, true);
    allocs.set(ptr, { ptr, size: req, aligned, freed: false, canaryOk: true });
    heapCursor = ptr + total;
    return ptr;
  };

  const freeHeap = (ptr) => {
    if (ptr === 0) return;
    if (!allocs.has(ptr)) {
      runtimeIssues.push({
        severity: 'error',
        category: 'invalid_free',
        message: `不正なアドレス 0x${ptr.toString(16)} に対する free() を検出しました。`,
      });
      return;
    }
    const rec = allocs.get(ptr);
    if (rec.freed) {
      runtimeIssues.push({
        severity: 'error',
        category: 'double_free',
        message: `アドレス 0x${ptr.toString(16)} (${rec.size}B) の二重解放 (Double Free) を検出しました。`,
      });
      return;
    }
    const dv = new DataView(memory.buffer);
    const magic = dv.getUint32(ptr + rec.aligned, true);
    if (magic !== CANARY_MAGIC) {
      rec.canaryOk = false;
      runtimeIssues.push({
        severity: 'error',
        category: 'heap_overflow',
        message: `アドレス 0x${ptr.toString(16)} (${rec.size}B) の末尾カナリア破壊を検出しました（バッファオーバーフローの可能性）。`,
      });
    }
    rec.freed = true;
  };

  const env = {
    memory,
    __cblocks_vprintf: (fmtPtr, vaPtr) => {
      const s = formatVPrintf(fmtPtr, vaPtr);
      onStdout(s);
      return s.length;
    },
    __cblocks_vsnprintf: (bufPtr, maxN, fmtPtr, vaPtr) => {
      const s = formatVPrintf(fmtPtr, vaPtr);
      return writeCString(bufPtr, s, maxN);
    },
    puts: (ptr) => {
      const s = readCString(ptr) + '\n';
      onStdout(s);
      return s.length;
    },
    putchar: (c) => {
      onStdout(String.fromCharCode(c & 0xff));
      return c;
    },
    malloc: (sz) => allocHeap(sz, false),
    calloc: (n, sz) => allocHeap((n >>> 0) * (sz >>> 0), true),
    realloc: (ptr, newSize) => {
      if (ptr === 0) return allocHeap(newSize, false);
      if (newSize === 0) { freeHeap(ptr); return 0; }
      const old = allocs.get(ptr);
      const next = allocHeap(newSize, false);
      if (old && !old.freed) {
        const copyLen = Math.min(old.size, newSize >>> 0);
        const u8 = new Uint8Array(memory.buffer);
        u8.copyWithin(next, ptr, ptr + copyLen);
        freeHeap(ptr);
      }
      return next;
    },
    free: (ptr) => freeHeap(ptr),
    abs: (x) => Math.abs(x | 0),
    rand: () => {
      rngState = (Math.imul(rngState, 1103515245) + 12345) & 0x7fffffff;
      return rngState;
    },
    srand: (seed) => { rngState = (seed >>> 0) || 1; },
    exit: (code) => { exitCode = code | 0; halted = true; },
    strlen: (ptr) => readCString(ptr).length,
    strcmp: (a, b) => {
      const sa = readCString(a);
      const sb = readCString(b);
      return sa === sb ? 0 : (sa < sb ? -1 : 1);
    },
    strncmp: (a, b, n) => {
      const sa = readCString(a).slice(0, n);
      const sb = readCString(b).slice(0, n);
      return sa === sb ? 0 : (sa < sb ? -1 : 1);
    },
    strcpy: (dst, src) => { writeCString(dst, readCString(src)); return dst; },
    strncpy: (dst, src, n) => { writeCString(dst, readCString(src), n + 1); return dst; },
    memcpy: (dst, src, n) => {
      const u8 = new Uint8Array(memory.buffer);
      u8.copyWithin(dst, src, src + (n >>> 0));
      return dst;
    },
    memset: (dst, c, n) => {
      const u8 = new Uint8Array(memory.buffer);
      u8.fill(c & 0xff, dst, dst + (n >>> 0));
      return dst;
    },
    sin: Math.sin,
    cos: Math.cos,
    tan: Math.tan,
    sqrt: Math.sqrt,
    pow: Math.pow,
    fabs: Math.abs,
    floor: Math.floor,
    ceil: Math.ceil,
    atan2: Math.atan2,
    isdigit: (c) => (c >= 48 && c <= 57 ? 1 : 0),
    isalpha: (c) => ((c >= 65 && c <= 90) || (c >= 97 && c <= 122) ? 1 : 0),
    isspace: (c) => (c === 32 || c === 9 || c === 10 || c === 13 ? 1 : 0),
    toupper: (c) => (c >= 97 && c <= 122 ? c - 32 : c),
    tolower: (c) => (c >= 65 && c <= 90 ? c + 32 : c),
    // Graphics
    cblocks_window_open: (w, h, titlePtr) => onWindowOpen(w, h, readCString(titlePtr)),
    cblocks_window_close: () => onWindowClose(),
    cblocks_next_frame: () => {
      if (halted) return 0;
      const keep = onNextFrameWait();
      return keep && !halted ? 1 : 0;
    },
    cblocks_clear_rgba: (r, g, b, a) => frameCommands.push({ op: 'clear', r, g, b, a }),
    cblocks_draw_rect: (x, y, w, h, r, g, b, a) => frameCommands.push({ op: 'rect', x, y, w, h, r, g, b, a }),
    cblocks_draw_rect_outline: (x, y, w, h, r, g, b, a, lw) => frameCommands.push({ op: 'rect_outline', x, y, w, h, r, g, b, a, lw }),
    cblocks_draw_circle: (cx, cy, radius, r, g, b, a) => frameCommands.push({ op: 'circle', cx, cy, radius, r, g, b, a }),
    cblocks_draw_line: (x1, y1, x2, y2, r, g, b, a, lw) => frameCommands.push({ op: 'line', x1, y1, x2, y2, r, g, b, a, lw }),
    cblocks_draw_text_ex: (txtPtr, fontPtr, size, bold, italic, r, g, b, a, x, y) => {
      frameCommands.push({
        op: 'text',
        text: readCString(txtPtr),
        fontId: readCString(fontPtr),
        size, bold, italic, r, g, b, a, x, y,
      });
    },
    cblocks_draw_image_stamp: (assetPtr, x, y, w, h, rot, alpha) => {
      frameCommands.push({
        op: 'stamp',
        assetId: readCString(assetPtr),
        x, y, w, h, rot, alpha,
      });
    },
    cblocks_present: () => {
      const batch = frameCommands;
      frameCommands = [];
      onFlushFrame(batch);
    },
    // Input
    cblocks_mouse_x: () => getInputState().mx | 0,
    cblocks_mouse_y: () => getInputState().my | 0,
    cblocks_mouse_pos: (outX, outY) => {
      const st = getInputState();
      const dv = new DataView(memory.buffer);
      if (outX >= WASM_MEMORY_LAYOUT.NULL_GUARD_END) dv.setInt32(outX, st.mx | 0, true);
      if (outY >= WASM_MEMORY_LAYOUT.NULL_GUARD_END) dv.setInt32(outY, st.my | 0, true);
    },
    cblocks_mouse_button: (btn) => ((getInputState().mouseButtons & (1 << (btn | 0))) ? 1 : 0),
    cblocks_key_down: (key) => (getInputState().keys.has(key | 0) ? 1 : 0),
    cblocks_last_key: () => getInputState().lastKey | 0,
    cblocks_pop_char: () => {
      const q = getInputState().charQueue;
      return q.length ? q.shift() : 0;
    },
    // Audio
    cblocks_play_audio: (assetPtr) => onAudioPlay(readCString(assetPtr)),
    // Trap
    __cblocks_trap: (code) => {
      const msg = code === 1
        ? 'NULLポインタ参照（または保護領域 0x00000..0x003FF への不正アクセス）を検出して停止しました。'
        : `実行時トラップが発生しました (code=${code})。`;
      runtimeIssues.push({ severity: 'error', category: 'null_trap', message: msg });
      onStderr(msg + '\n');
    },
  };

  const getMemorySnapshot = () => {
    const sp = instance?.exports?.__stack_pointer?.value ?? WASM_MEMORY_LAYOUT.STACK_TOP;
    const heapBlocks = [...allocs.values()].map((a) => ({
      addr: `0x${a.ptr.toString(16)}`,
      size: a.size,
      freed: a.freed,
      canaryOk: a.canaryOk,
    }));
    const leaked = heapBlocks.filter((b) => !b.freed);
    return {
      stackTop: `0x${WASM_MEMORY_LAYOUT.STACK_TOP.toString(16)}`,
      stackPointer: `0x${(sp >>> 0).toString(16)}`,
      stackUsedBytes: Math.max(0, WASM_MEMORY_LAYOUT.STACK_TOP - (sp >>> 0)),
      heapStart: `0x${WASM_MEMORY_LAYOUT.HEAP_START.toString(16)}`,
      heapEnd: `0x${heapCursor.toString(16)}`,
      totalMemoryBytes: memory.buffer.byteLength,
      heapBlocks,
      leakedCount: leaked.length,
      runtimeIssues: [...runtimeIssues],
      exitCode,
    };
  };

  return {
    env,
    setInstance: (inst) => { instance = inst; },
    stop: () => { halted = true; },
    getMemorySnapshot,
    getPendingFrame: () => {
      const batch = frameCommands;
      frameCommands = [];
      return batch;
    },
    getRuntimeIssues: () => [...runtimeIssues],
  };
}

// ===== Web Worker エントリポイント =====
const isWorkerScope = typeof self !== 'undefined' && typeof WorkerGlobalScope !== 'undefined' && self instanceof WorkerGlobalScope;

if (isWorkerScope) {
  let sharedInputI32 = null;
  let activeRuntime = null;
  let activeInstance = null;
  let stopRequested = false;

  const readInput = () => {
    if (!sharedInputI32) {
      return { mx: 0, my: 0, mouseButtons: 0, keys: new Set(), lastKey: 0, charQueue: [] };
    }
    const mx = Atomics.load(sharedInputI32, 0);
    const my = Atomics.load(sharedInputI32, 1);
    const mouseButtons = Atomics.load(sharedInputI32, 2);
    const lastKey = Atomics.load(sharedInputI32, 3);
    const keys = new Set();
    for (let i = 0; i < 8; i++) {
      const word = Atomics.load(sharedInputI32, 8 + i);
      if (word) {
        for (let b = 0; b < 32; b++) {
          if (word & (1 << b)) keys.add(i * 32 + b);
        }
      }
    }
    return { mx, my, mouseButtons, keys, lastKey, charQueue: [] };
  };

  self.addEventListener('message', async (ev) => {
    const msg = ev.data || {};
    if (msg.type === 'stop') {
      stopRequested = true;
      activeRuntime?.stop();
      return;
    }

    if (msg.type === 'compile_only' || msg.type === 'compile_and_run') {
      stopRequested = false;
      sharedInputI32 = msg.inputSab ? new Int32Array(msg.inputSab) : null;

      const t0 = performance.now();
      const compiled = compileCProjectToWasm(msg.files, msg.options || {});
      const compileMs = Math.round(performance.now() - t0);

      self.postMessage({
        type: 'compile_result',
        ok: compiled.ok,
        compileMs,
        byteLength: compiled.wasm?.byteLength || 0,
        diagnostics: compiled.diagnostics,
        abi: compiled.abi,
        exports: compiled.exports || [],
      });

      if (!compiled.ok || msg.type === 'compile_only') {
        self.postMessage({ type: 'done', ok: compiled.ok });
        return;
      }

      try {
        const memory = new WebAssembly.Memory({ initial: WASM_MEMORY_LAYOUT.INITIAL_PAGES, maximum: 512 });
        let frameCount = 0;
        const maxFrames = sharedInputI32 ? 3600 : 1; // SABがない環境では1フレームだけ描画してUI非ブロック
        let lastMx = sharedInputI32 ? Atomics.load(sharedInputI32, 0) : 0;
        let lastMy = sharedInputI32 ? Atomics.load(sharedInputI32, 1) : 0;
        let lastButtons = sharedInputI32 ? Atomics.load(sharedInputI32, 2) : 0;
        const lastKeyWords = new Int32Array(8);
        if (sharedInputI32) {
          for (let wi = 0; wi < 8; wi++) {
            lastKeyWords[wi] = Atomics.load(sharedInputI32, 8 + wi);
          }
        }

        const runtime = createCBlocksWasmRuntime(memory, {
          onStdout: (text) => self.postMessage({ type: 'stdout', text }),
          onStderr: (text) => self.postMessage({ type: 'stderr', text }),
          onWindowOpen: (w, h, title) => self.postMessage({ type: 'window_open', width: w, height: h, title }),
          onWindowClose: () => self.postMessage({ type: 'window_close' }),
          onAudioPlay: (assetId) => self.postMessage({ type: 'audio_play', assetId }),
          onFlushFrame: (commands) => self.postMessage({ type: 'frame', commands }),
          getInputState: readInput,
          onNextFrameWait: () => {
            if (stopRequested) return false;
            frameCount++;
            if (frameCount > maxFrames) return false;
            if (sharedInputI32) {
              if (Atomics.load(sharedInputI32, 4) === 1) return false;
              // 33ms 待機 (~30fps, Atomics.wait) しながら入力変化・停止フラグをチェック
              Atomics.wait(sharedInputI32, 4, 0, 33);
              if (Atomics.load(sharedInputI32, 4) === 1) return false;

              const curMx = Atomics.load(sharedInputI32, 0);
              const curMy = Atomics.load(sharedInputI32, 1);
              if (curMx !== lastMx || curMy !== lastMy) {
                lastMx = curMx;
                lastMy = curMy;
                activeInstance?.exports?.on_mouse_move?.(curMx, curMy);
              }

              const curButtons = Atomics.load(sharedInputI32, 2);
              if (curButtons !== lastButtons) {
                for (let btn = 0; btn <= 2; btn++) {
                  const mask = 1 << btn;
                  const wasDown = (lastButtons & mask) !== 0;
                  const isDown = (curButtons & mask) !== 0;
                  if (!wasDown && isDown) activeInstance?.exports?.on_mouse_down?.(btn, curMx, curMy);
                  else if (wasDown && !isDown) activeInstance?.exports?.on_mouse_up?.(btn, curMx, curMy);
                }
                lastButtons = curButtons;
              }

              for (let wi = 0; wi < 8; wi++) {
                const curWord = Atomics.load(sharedInputI32, 8 + wi);
                const diff = curWord ^ lastKeyWords[wi];
                if (diff) {
                  for (let b = 0; b < 32; b++) {
                    const bit = 1 << b;
                    if (diff & bit) {
                      const keyCode = wi * 32 + b;
                      if (curWord & bit) activeInstance?.exports?.on_key_down?.(keyCode);
                      else activeInstance?.exports?.on_key_up?.(keyCode);
                    }
                  }
                  lastKeyWords[wi] = curWord;
                }
              }
            }
            return true;
          },
        });

        activeRuntime = runtime;
        const { instance } = await WebAssembly.instantiate(compiled.wasm, { env: runtime.env });
        activeInstance = instance;
        runtime.setInstance(instance);

        const r0 = performance.now();
        let retVal = 0;
        if (typeof instance.exports.main === 'function') {
          retVal = instance.exports.main();
        } else {
          self.postMessage({ type: 'stderr', text: '警告: main() 関数が見つかりません。\n' });
        }
        const runMs = Math.round(performance.now() - r0);
        const pending = runtime.getPendingFrame();
        if (pending.length) self.postMessage({ type: 'frame', commands: pending });
        const snap = runtime.getMemorySnapshot();

        self.postMessage({
          type: 'run_finished',
          exitCode: retVal ?? snap.exitCode ?? 0,
          runMs,
          memory: snap,
        });
      } catch (err) {
        self.postMessage({
          type: 'stderr',
          text: `実行エラー: ${err?.message || String(err)}\n`,
        });
        self.postMessage({
          type: 'run_finished',
          exitCode: -1,
          runMs: 0,
          memory: activeRuntime?.getMemorySnapshot() || null,
        });
      }
    }
  });
}
