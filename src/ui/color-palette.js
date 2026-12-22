/**
 * CBlocks ビジュアルカラーパレット ([popover])
 * - 2D 彩度/明度ピッカー + 色相スライダー + 透明度(Alpha)スライダー
 * - RGB / RGBA / HEX 完全同期
 * - スポイト (EyeDropper API + Stage Canvas ピクセル抽出フォールバック)
 * - カスタムカラー保存 & プロジェクト共通パレット
 */

export function clampByte(v) {
  return Math.max(0, Math.min(255, Math.round(Number(v) || 0)));
}

export function rgbaToHex({ r, g, b, a = 255 }, includeAlpha = false) {
  const h = (n) => clampByte(n).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}${includeAlpha ? h(a) : ''}`;
}

export function parseColorString(str) {
  const s = String(str || '#38bdf8').trim();
  const hexM = s.match(/^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
  if (hexM) {
    let hex = hexM[1];
    if (hex.length === 3 || hex.length === 4) {
      hex = [...hex].map((c) => c + c).join('');
    }
    return {
      r: parseInt(hex.slice(0, 2), 16),
      g: parseInt(hex.slice(2, 4), 16),
      b: parseInt(hex.slice(4, 6), 16),
      a: hex.length === 8 ? parseInt(hex.slice(6, 8), 16) : 255,
    };
  }
  const rgbaM = s.match(/^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/i);
  if (rgbaM) {
    const aRaw = rgbaM[4] === undefined ? 1 : Number(rgbaM[4]);
    return {
      r: clampByte(rgbaM[1]),
      g: clampByte(rgbaM[2]),
      b: clampByte(rgbaM[3]),
      a: clampByte(aRaw <= 1 ? aRaw * 255 : aRaw),
    };
  }
  return { r: 56, g: 189, b: 248, a: 255 };
}

export function rgbToHsv({ r, g, b }) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === rn) h = ((gn - bn) / d + (gn < bn ? 6 : 0)) / 6;
    else if (max === gn) h = ((bn - rn) / d + 2) / 6;
    else h = ((rn - gn) / d + 4) / 6;
  }
  return { h: h * 360, s: max === 0 ? 0 : d / max, v: max };
}

export function hsvToRgb({ h, s, v }) {
  const hh = ((h % 360) + 360) % 360;
  const c = v * s;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = v - c;
  let r1 = 0, g1 = 0, b1 = 0;
  if (hh < 60) [r1, g1, b1] = [c, x, 0];
  else if (hh < 120) [r1, g1, b1] = [x, c, 0];
  else if (hh < 180) [r1, g1, b1] = [0, c, x];
  else if (hh < 240) [r1, g1, b1] = [0, x, c];
  else if (hh < 300) [r1, g1, b1] = [x, 0, c];
  else [r1, g1, b1] = [c, 0, x];
  return {
    r: clampByte((r1 + m) * 255),
    g: clampByte((g1 + m) * 255),
    b: clampByte((b1 + m) * 255),
  };
}

export class ColorPaletteController {
  constructor(popoverEl, project, stageCanvasGetter = () => null) {
    this.popover = popoverEl;
    this.project = project;
    this.getStageCanvas = stageCanvasGetter;
    this.current = { r: 56, g: 189, b: 248, a: 255 };
    this.hsv = rgbToHsv(this.current);
    this.onChange = null;
  }

  open(anchorEl, initialRgba, onChange) {
    this.current = {
      r: clampByte(initialRgba.r),
      g: clampByte(initialRgba.g),
      b: clampByte(initialRgba.b),
      a: clampByte(initialRgba.a ?? 255),
    };
    this.hsv = rgbToHsv(this.current);
    this.onChange = onChange;
    this.render();

    if (typeof this.popover.showPopover === 'function') {
      try {
        this.popover.showPopover();
      } catch {
        this.popover.setAttribute('open', '');
      }
    }

    const rect = anchorEl.getBoundingClientRect();
    const popRect = this.popover.getBoundingClientRect();
    const popW = popRect.width || 318;
    const popH = Math.min(popRect.height || 440, window.innerHeight - 16);
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - popW - 8));
    const preferredTop = rect.bottom + 6;
    const top = preferredTop + popH <= window.innerHeight - 8
      ? preferredTop
      : Math.max(8, window.innerHeight - popH - 8);
    this.popover.style.left = `${left}px`;
    this.popover.style.top = `${top}px`;
  }

  close() {
    if (typeof this.popover.hidePopover === 'function') {
      try { this.popover.hidePopover(); } catch { /* ignore */ }
    }
  }

  _emit() {
    if (this.onChange) this.onChange({ ...this.current });
  }

  _drawSvCanvas(canvas) {
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const base = hsvToRgb({ h: this.hsv.h, s: 1, v: 1 });
    ctx.fillStyle = `rgb(${base.r},${base.g},${base.b})`;
    ctx.fillRect(0, 0, w, h);

    const gWhite = ctx.createLinearGradient(0, 0, w, 0);
    gWhite.addColorStop(0, 'rgba(255,255,255,1)');
    gWhite.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = gWhite;
    ctx.fillRect(0, 0, w, h);

    const gBlack = ctx.createLinearGradient(0, 0, 0, h);
    gBlack.addColorStop(0, 'rgba(0,0,0,0)');
    gBlack.addColorStop(1, 'rgba(0,0,0,1)');
    ctx.fillStyle = gBlack;
    ctx.fillRect(0, 0, w, h);

    // 選択カーソル
    const cx = this.hsv.s * w;
    const cy = (1 - this.hsv.v) * h;
    ctx.beginPath();
    ctx.arc(cx, cy, 6, 0, Math.PI * 2);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, 7, 0, Math.PI * 2);
    ctx.strokeStyle = '#000000';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  render() {
    const pop = this.popover;
    pop.innerHTML = '';

    const wrap = document.createElement('div');
    wrap.className = 'color-popover-body';

    // ヘッダー
    const head = document.createElement('div');
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:6px;';
    const title = document.createElement('strong');
    title.textContent = 'カラーパレット';
    const preview = document.createElement('span');
    preview.style.cssText = `inline-size:38px;block-size:20px;border-radius:4px;border:1px solid var(--border);background:rgba(${this.current.r},${this.current.g},${this.current.b},${(this.current.a / 255).toFixed(2)});`;
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'btn btn-icon';
    closeBtn.textContent = '✕';
    closeBtn.ariaLabel = 'パレットを閉じる';
    closeBtn.addEventListener('click', () => this.close());
    head.append(title, preview, closeBtn);
    wrap.append(head);

    // 2D SV Canvas
    const svCanvas = document.createElement('canvas');
    svCanvas.width = 266;
    svCanvas.height = 140;
    svCanvas.className = 'color-sv-canvas';
    this._drawSvCanvas(svCanvas);

    const pickSv = (e) => {
      const rect = svCanvas.getBoundingClientRect();
      this.hsv.s = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      this.hsv.v = Math.max(0, Math.min(1, 1 - (e.clientY - rect.top) / rect.height));
      const rgb = hsvToRgb(this.hsv);
      this.current.r = rgb.r;
      this.current.g = rgb.g;
      this.current.b = rgb.b;
      syncFields();
      this._drawSvCanvas(svCanvas);
      this._emit();
    };
    svCanvas.addEventListener('pointerdown', (e) => {
      svCanvas.setPointerCapture(e.pointerId);
      pickSv(e);
    });
    svCanvas.addEventListener('pointermove', (e) => {
      if (svCanvas.hasPointerCapture(e.pointerId)) pickSv(e);
    });
    wrap.append(svCanvas);

    // 色相・透明度スライダー
    const hueInput = document.createElement('input');
    hueInput.type = 'range';
    hueInput.min = '0';
    hueInput.max = '360';
    hueInput.value = String(Math.round(this.hsv.h));
    hueInput.ariaLabel = '色相';
    hueInput.style.cssText = 'inline-size:100%;';
    hueInput.addEventListener('input', () => {
      this.hsv.h = Number(hueInput.value);
      const rgb = hsvToRgb(this.hsv);
      this.current.r = rgb.r;
      this.current.g = rgb.g;
      this.current.b = rgb.b;
      syncFields();
      this._drawSvCanvas(svCanvas);
      this._emit();
    });

    const alphaLabel = document.createElement('div');
    alphaLabel.style.cssText = 'display:flex;justify-content:space-between;font-size:11px;color:var(--fg-secondary);';
    alphaLabel.innerHTML = `<span>透明度 (Alpha)</span><span id="cp-alpha-val">${Math.round((this.current.a / 255) * 100)}%</span>`;
    const alphaInput = document.createElement('input');
    alphaInput.type = 'range';
    alphaInput.min = '0';
    alphaInput.max = '255';
    alphaInput.value = String(this.current.a);
    alphaInput.ariaLabel = '透明度';
    alphaInput.addEventListener('input', () => {
      this.current.a = Number(alphaInput.value);
      alphaLabel.querySelector('#cp-alpha-val').textContent = `${Math.round((this.current.a / 255) * 100)}%`;
      syncFields();
      this._emit();
    });
    wrap.append(hueInput, alphaLabel, alphaInput);

    // RGB / A 入力
    const rgbaGrid = document.createElement('div');
    rgbaGrid.className = 'color-inputs-grid';
    const makeNum = (label, key) => {
      const lbl = document.createElement('label');
      lbl.textContent = label;
      const inp = document.createElement('input');
      inp.type = 'number';
      inp.min = '0';
      inp.max = '255';
      inp.value = String(this.current[key]);
      inp.addEventListener('input', () => {
        this.current[key] = clampByte(inp.value);
        this.hsv = rgbToHsv(this.current);
        hueInput.value = String(Math.round(this.hsv.h));
        alphaInput.value = String(this.current.a);
        this._drawSvCanvas(svCanvas);
        hexInput.value = rgbaToHex(this.current, this.current.a < 255);
        preview.style.background = `rgba(${this.current.r},${this.current.g},${this.current.b},${(this.current.a / 255).toFixed(2)})`;
        this._emit();
      });
      lbl.append(inp);
      rgbaGrid.append(lbl);
      return inp;
    };
    const rIn = makeNum('R', 'r');
    const gIn = makeNum('G', 'g');
    const bIn = makeNum('B', 'b');
    const aIn = makeNum('A', 'a');
    wrap.append(rgbaGrid);

    // HEX + スポイト + カスタム保存
    const hexRow = document.createElement('div');
    hexRow.style.cssText = 'display:flex;gap:5px;align-items:center;';
    const hexInput = document.createElement('input');
    hexInput.type = 'text';
    hexInput.value = rgbaToHex(this.current, this.current.a < 255);
    hexInput.ariaLabel = 'HEXカラーコード';
    hexInput.style.cssText = 'flex:1;min-inline-size:0;padding:4px 6px;border:1px solid var(--border);border-radius:4px;background:var(--bg-input);font-family:var(--font-mono);font-size:12px;';
    hexInput.addEventListener('change', () => {
      const parsed = parseColorString(hexInput.value);
      this.current = parsed;
      this.hsv = rgbToHsv(this.current);
      syncFields();
      this._drawSvCanvas(svCanvas);
      this._emit();
    });

    const eyeBtn = document.createElement('button');
    eyeBtn.type = 'button';
    eyeBtn.className = 'btn';
    eyeBtn.style.flex = 'none';
    eyeBtn.textContent = 'スポイト';
    eyeBtn.title = '画面や実行キャンバスから色を取得';
    eyeBtn.addEventListener('click', async () => {
      if (typeof globalThis.EyeDropper === 'function') {
        try {
          const res = await new globalThis.EyeDropper().open();
          this.current = { ...parseColorString(res.sRGBHex), a: 255 };
          this.hsv = rgbToHsv(this.current);
          syncFields();
          this._drawSvCanvas(svCanvas);
          this._emit();
          return;
        } catch { /* user cancelled */ }
      }
      // Stage Canvas フォールバック
      const stage = this.getStageCanvas();
      if (!stage) return;
      eyeBtn.textContent = '画面をクリック';
      const pick = (ev) => {
        const rect = stage.getBoundingClientRect();
        const x = Math.floor(((ev.clientX - rect.left) / rect.width) * stage.width);
        const y = Math.floor(((ev.clientY - rect.top) / rect.height) * stage.height);
        const px = stage.getContext('2d').getImageData(x, y, 1, 1).data;
        this.current = { r: px[0], g: px[1], b: px[2], a: px[3] };
        this.hsv = rgbToHsv(this.current);
        eyeBtn.textContent = 'スポイト';
        stage.removeEventListener('click', pick, true);
        syncFields();
        this._drawSvCanvas(svCanvas);
        this._emit();
      };
      stage.addEventListener('click', pick, true);
    });

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.className = 'btn';
    saveBtn.style.flex = 'none';
    saveBtn.textContent = '保存';
    saveBtn.title = 'カスタムカラーに保存';
    saveBtn.addEventListener('click', () => {
      const hex = this.current.a < 255
        ? `rgba(${this.current.r},${this.current.g},${this.current.b},${(this.current.a / 255).toFixed(2)})`
        : rgbaToHex(this.current, false);
      if (!this.project.palette.customSwatches.includes(hex)) {
        this.project.palette.customSwatches.unshift(hex);
        if (this.project.palette.customSwatches.length > 16) this.project.palette.customSwatches.pop();
        this.project.emit('palette:changed');
        this.render();
      }
    });

    hexRow.append(hexInput, eyeBtn, saveBtn);
    wrap.append(hexRow);

    const makeSwatchSection = (label, list) => {
      const t = document.createElement('div');
      t.style.cssText = 'font-size:10.5px;font-weight:700;color:var(--fg-secondary);';
      t.textContent = label;
      const grid = document.createElement('div');
      grid.className = 'swatch-grid';
      for (const col of list) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'swatch-btn';
        b.style.background = col;
        b.title = col;
        b.ariaLabel = `色 ${col}`;
        b.addEventListener('click', () => {
          this.current = parseColorString(col);
          this.hsv = rgbToHsv(this.current);
          syncFields();
          this._drawSvCanvas(svCanvas);
          this._emit();
        });
        grid.append(b);
      }
      wrap.append(t, grid);
    };

    if (this.project.palette?.customSwatches?.length) {
      makeSwatchSection('カスタムカラー', this.project.palette.customSwatches);
    }
    makeSwatchSection('プロジェクト共通パレット', this.project.palette?.sharedSwatches || []);

    const syncFields = () => {
      rIn.value = String(this.current.r);
      gIn.value = String(this.current.g);
      bIn.value = String(this.current.b);
      aIn.value = String(this.current.a);
      hueInput.value = String(Math.round(this.hsv.h));
      alphaInput.value = String(this.current.a);
      hexInput.value = rgbaToHex(this.current, this.current.a < 255);
      preview.style.background = `rgba(${this.current.r},${this.current.g},${this.current.b},${(this.current.a / 255).toFixed(2)})`;
    };

    pop.append(wrap);
  }
}
