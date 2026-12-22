/**
 * CBlocks メインスレッド実行コントローラー
 * Web Worker との通信、Stage Canvas 2D 描画、カスタムフォント・画像スタンプ描画、
 * マウス/キーボード入力イベントの SharedArrayBuffer 同期、音声再生を担当します。
 */

export class RuntimeController {
  constructor(opts = {}) {
    this.project = opts.project;
    this.canvas = opts.canvas;
    this.onLog = opts.onLog || (() => {});
    this.onBuildLog = opts.onBuildLog || (() => {});
    this.onMemorySnapshot = opts.onMemorySnapshot || (() => {});
    this.onDiagnostics = opts.onDiagnostics || (() => {});
    this.onStateChange = opts.onStateChange || (() => {});
    this.onInputStatus = opts.onInputStatus || (() => {});

    this.worker = null;
    this.running = false;
    this.inputSab = null;
    this.inputI32 = null;
    this.imageCache = new Map(); // assetId -> HTMLImageElement
    this.virtualW = 640;
    this.virtualH = 400;
    this.hasFocus = false;

    this._initInputBridge();
  }

  _initInputBridge() {
    if (typeof SharedArrayBuffer === 'function' && globalThis.crossOriginIsolated) {
      // [0]=mx, [1]=my, [2]=buttons, [3]=lastKey, [4]=stopFlag, [8..15]=key bitmap (256 keys)
      this.inputSab = new SharedArrayBuffer(64);
      this.inputI32 = new Int32Array(this.inputSab);
    }

    if (!this.canvas) return;

    const toVirtual = (e) => {
      const rect = this.canvas.getBoundingClientRect();
      const x = Math.round(((e.clientX - rect.left) / Math.max(1, rect.width)) * this.virtualW);
      const y = Math.round(((e.clientY - rect.top) / Math.max(1, rect.height)) * this.virtualH);
      return { x: Math.max(0, Math.min(this.virtualW, x)), y: Math.max(0, Math.min(this.virtualH, y)) };
    };

    const report = () => {
      const mx = this.inputI32 ? Atomics.load(this.inputI32, 0) : 0;
      const my = this.inputI32 ? Atomics.load(this.inputI32, 1) : 0;
      this.onInputStatus({ mx, my, hasFocus: this.hasFocus, isolated: Boolean(this.inputSab) });
    };

    this.canvas.addEventListener('pointermove', (e) => {
      const { x, y } = toVirtual(e);
      if (this.inputI32) {
        Atomics.store(this.inputI32, 0, x);
        Atomics.store(this.inputI32, 1, y);
      }
      report();
    });

    this.canvas.addEventListener('pointerdown', (e) => {
      this.canvas.focus();
      const { x, y } = toVirtual(e);
      if (this.inputI32) {
        Atomics.store(this.inputI32, 0, x);
        Atomics.store(this.inputI32, 1, y);
        const mask = Atomics.load(this.inputI32, 2) | (1 << e.button);
        Atomics.store(this.inputI32, 2, mask);
      }
      report();
    });

    this.canvas.addEventListener('pointerup', (e) => {
      if (this.inputI32) {
        const mask = Atomics.load(this.inputI32, 2) & ~(1 << e.button);
        Atomics.store(this.inputI32, 2, mask);
      }
    });

    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());

    this.canvas.addEventListener('focus', () => { this.hasFocus = true; report(); });
    this.canvas.addEventListener('blur', () => {
      this.hasFocus = false;
      if (this.inputI32) {
        Atomics.store(this.inputI32, 2, 0);
        for (let i = 8; i < 16; i++) Atomics.store(this.inputI32, i, 0);
      }
      report();
    });

    this.canvas.addEventListener('keydown', (e) => {
      const code = e.keyCode || 0;
      if (code >= 37 && code <= 40 || code === 32) e.preventDefault();
      if (this.inputI32 && code >= 0 && code < 256) {
        Atomics.store(this.inputI32, 3, code);
        const wordIdx = 8 + (code >> 5);
        Atomics.or(this.inputI32, wordIdx, 1 << (code & 31));
      }
      report();
    });

    this.canvas.addEventListener('keyup', (e) => {
      const code = e.keyCode || 0;
      if (this.inputI32 && code >= 0 && code < 256) {
        const wordIdx = 8 + (code >> 5);
        Atomics.and(this.inputI32, wordIdx, ~(1 << (code & 31)));
      }
    });
  }

  _getImageForAsset(assetId) {
    if (this.imageCache.has(assetId)) return this.imageCache.get(assetId);
    const asset = (this.project.assets || []).find((a) => a.id === assetId && a.kind === 'image');
    if (!asset) return null;
    const img = new Image();
    img.src = asset.dataUrl;
    this.imageCache.set(assetId, img);
    return img;
  }

  _renderFrame(commands) {
    if (!this.canvas || !commands?.length) return;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;

    for (const cmd of commands) {
      switch (cmd.op) {
        case 'clear':
          ctx.fillStyle = `rgba(${cmd.r},${cmd.g},${cmd.b},${(cmd.a / 255).toFixed(3)})`;
          ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
          break;
        case 'rect':
          ctx.fillStyle = `rgba(${cmd.r},${cmd.g},${cmd.b},${(cmd.a / 255).toFixed(3)})`;
          ctx.fillRect(cmd.x, cmd.y, cmd.w, cmd.h);
          break;
        case 'rect_outline':
          ctx.strokeStyle = `rgba(${cmd.r},${cmd.g},${cmd.b},${(cmd.a / 255).toFixed(3)})`;
          ctx.lineWidth = Math.max(1, cmd.lw || 1);
          ctx.strokeRect(cmd.x, cmd.y, cmd.w, cmd.h);
          break;
        case 'circle':
          ctx.beginPath();
          ctx.arc(cmd.cx, cmd.cy, Math.max(0, cmd.radius), 0, Math.PI * 2);
          ctx.fillStyle = `rgba(${cmd.r},${cmd.g},${cmd.b},${(cmd.a / 255).toFixed(3)})`;
          ctx.fill();
          break;
        case 'line':
          ctx.beginPath();
          ctx.moveTo(cmd.x1, cmd.y1);
          ctx.lineTo(cmd.x2, cmd.y2);
          ctx.strokeStyle = `rgba(${cmd.r},${cmd.g},${cmd.b},${(cmd.a / 255).toFixed(3)})`;
          ctx.lineWidth = Math.max(1, cmd.lw || 1);
          ctx.stroke();
          break;
        case 'text': {
          const fontName = cmd.fontId && cmd.fontId !== 'default'
            ? `"${cmd.fontId}", sans-serif`
            : '"Hiragino Kaku Gothic ProN", "Yu Gothic UI", system-ui, sans-serif';
          const weight = cmd.bold ? 'bold' : 'normal';
          const style = cmd.italic ? 'italic' : 'normal';
          ctx.font = `${style} ${weight} ${Math.max(8, cmd.size || 16)}px ${fontName}`;
          ctx.fillStyle = `rgba(${cmd.r},${cmd.g},${cmd.b},${(cmd.a / 255).toFixed(3)})`;
          ctx.textBaseline = 'top';
          ctx.fillText(cmd.text || '', cmd.x, cmd.y);
          break;
        }
        case 'stamp': {
          const img = this._getImageForAsset(cmd.assetId);
          if (img && img.complete && img.naturalWidth > 0) {
            ctx.save();
            ctx.globalAlpha = Math.max(0, Math.min(1, (cmd.alpha ?? 100) / 100));
            ctx.translate(cmd.x, cmd.y);
            ctx.rotate(((cmd.rot || 0) * Math.PI) / 180);
            const w = cmd.w || img.naturalWidth;
            const h = cmd.h || img.naturalHeight;
            ctx.drawImage(img, -w / 2, -h / 2, w, h);
            ctx.restore();
          } else {
            // 画像読み込み待ちのプレースホルダ
            ctx.save();
            ctx.strokeStyle = '#fde047';
            ctx.strokeRect(cmd.x - (cmd.w || 40) / 2, cmd.y - (cmd.h || 40) / 2, cmd.w || 40, cmd.h || 40);
            ctx.restore();
          }
          break;
        }
      }
    }
  }

  _playAudio(assetId) {
    const asset = (this.project.assets || []).find((a) => a.id === assetId && a.kind === 'audio');
    if (asset) {
      const audio = new Audio(asset.dataUrl);
      audio.play().catch(() => {});
      return;
    }
    // 内蔵簡易ビープ音
    if (typeof AudioContext === 'function') {
      try {
        const ctx = new AudioContext();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = 523.25;
        gain.gain.value = 0.08;
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.12);
      } catch { /* ignore */ }
    }
  }

  async _launch(mode) {
    this.stop();
    if (this.inputI32) Atomics.store(this.inputI32, 4, 0);

    // 画像アセットを事前プリロード
    for (const a of this.project.assets || []) {
      if (a.kind === 'image') this._getImageForAsset(a.id);
    }

    const activeWorker = new Worker(new URL('./wasm-worker.js', import.meta.url), { type: 'module' });
    this.worker = activeWorker;
    this.running = true;
    this.onStateChange(true);

    activeWorker.addEventListener('message', (ev) => {
      if (this.worker !== activeWorker) return;
      const msg = ev.data || {};
      switch (msg.type) {
        case 'compile_result':
          this.onDiagnostics(msg.diagnostics || []);
          if (msg.ok) {
            this.onBuildLog(`[ビルド成功] WASM生成: ${msg.byteLength} bytes (${msg.compileMs}ms) | エクスポート: ${(msg.exports || []).join(', ')}\n`, 'ok');
          } else {
            this.onBuildLog(`[ビルド失敗] ${(msg.diagnostics || []).length} 件の診断を確認してください。\n`, 'err');
            for (const d of msg.diagnostics || []) {
              this.onBuildLog(`  ${d.fileName}:${d.line}:${d.column} [${d.severity}] ${d.message}\n`, d.severity === 'error' ? 'err' : 'warn');
            }
            this._finish();
          }
          break;
        case 'stdout':
          this.onLog(msg.text, 'normal');
          break;
        case 'stderr':
          this.onLog(msg.text, 'err');
          break;
        case 'window_open':
          this.virtualW = Math.max(64, Math.min(1280, msg.width || 640));
          this.virtualH = Math.max(64, Math.min(960, msg.height || 400));
          if (this.canvas) {
            this.canvas.width = this.virtualW;
            this.canvas.height = this.virtualH;
          }
          this.onLog(`[画面オープン] ${this.virtualW}x${this.virtualH} "${msg.title}"\n`, 'info');
          break;
        case 'window_close':
          this.onLog('[画面クローズ]\n', 'info');
          break;
        case 'frame':
          this._renderFrame(msg.commands);
          break;
        case 'audio_play':
          this._playAudio(msg.assetId);
          break;
        case 'run_finished':
          if (msg.memory) this.onMemorySnapshot(msg.memory);
          this.onLog(`\n[終了コード: ${msg.exitCode}] (${msg.runMs}ms)\n`, msg.exitCode === 0 ? 'ok' : 'warn');
          if (msg.memory?.leakedCount > 0) {
            this.onLog(`[メモリ警告] 終了時に未解放のヒープブロックが ${msg.memory.leakedCount} 件残っています。\n`, 'warn');
          }
          this._finish();
          break;
        case 'done':
          this._finish();
          break;
      }
    });

    activeWorker.addEventListener('error', (err) => {
      if (this.worker !== activeWorker) return;
      this.onLog(`Workerエラー: ${err.message}\n`, 'err');
      this._finish();
    });

    this.worker.postMessage({
      type: mode,
      files: this.project.files.map((f) => ({ path: f.path, kind: f.kind, text: f.text })),
      options: {
        cStandard: this.project.cStandard,
        target: this.project.target,
        enabledExtensions: [...this.project.enabledExtensions],
      },
      inputSab: this.inputSab,
    });
  }

  _finish() {
    if (this.worker) {
      this.worker.terminate();
      this.worker = null;
    }
    this.running = false;
    this.onStateChange(false);
  }

  build() {
    return this._launch('compile_only');
  }

  run() {
    return this._launch('compile_and_run');
  }

  stop() {
    const wasRunning = this.running || Boolean(this.worker);
    if (this.inputI32) {
      Atomics.store(this.inputI32, 4, 1);
      Atomics.notify(this.inputI32, 4);
    }
    if (this.worker) {
      const w = this.worker;
      this.worker = null;
      try { w.postMessage({ type: 'stop' }); } catch { /* ignore */ }
      try { w.terminate(); } catch { /* ignore */ }
    }
    this.running = false;
    this.onStateChange(false);
    if (wasRunning) {
      this.onLog('\n[実行を停止しました]\n', 'warn');
    }
  }
}
