/* PaintCraft：分层位图编辑器 —— 笔刷引擎（硬度/不透明度）、油漆桶、渐变、选区、文字、滤镜、缩放平移、导出。 */

(function () {
  const W = 1280;
  const H = 800;
  const BASE = 16;

  const brushSprite = (color, size, hardness) => {
    const canvas = document.createElement('canvas');
    const diameter = Math.max(1, Math.round(size));
    canvas.width = diameter;
    canvas.height = diameter;
    const ctx = canvas.getContext('2d');
    const radius = diameter / 2;
    const inner = Math.max(0, radius * hardness);
    const gradient = ctx.createRadialGradient(radius, radius, inner, radius, radius, radius);
    gradient.addColorStop(0, color);
    gradient.addColorStop(1, `${color}00`);
    ctx.fillStyle = gradient;
    ctx.beginPath();
    ctx.arc(radius, radius, radius, 0, Math.PI * 2);
    ctx.fill();
    return canvas;
  };

  const hexToRgba = (hex) => {
    const value = hex.replace('#', '');
    const full = value.length === 3 ? value.split('').map((ch) => ch + ch).join('') : value;
    const n = parseInt(full, 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  };

  function mountPaintCraft(host) {
    host.innerHTML = `
      <div class="pc">
        <div class="pc-bar">
          <div class="pc-group">
            <button class="pc-icon" data-tool="brush" title="画笔 (B)">${icon('brush')}</button>
            <button class="pc-icon" data-tool="eraser" title="橡皮 (E)">${icon('eraser')}</button>
            <button class="pc-icon" data-tool="spray" title="喷枪 (A)">${icon('spray', 16)}</button>
            <button class="pc-icon" data-tool="fill" title="油漆桶 (G)">${icon('bucket')}</button>
            <button class="pc-icon" data-tool="gradient" title="渐变">${icon('gradient')}</button>
            <button class="pc-icon" data-tool="line" title="直线">${icon('line')}</button>
            <button class="pc-icon" data-tool="rect" title="矩形">${icon('square')}</button>
            <button class="pc-icon" data-tool="ellipse" title="椭圆">${icon('circle')}</button>
            <button class="pc-icon" data-tool="text" title="文字 (T)">${icon('text')}</button>
            <button class="pc-icon" data-tool="picker" title="取色 (I)">${icon('picker')}</button>
            <button class="pc-icon" data-tool="marquee" title="选区 (M)">${icon('marquee')}</button>
            <button class="pc-icon" data-tool="move" title="移动 (V)">${icon('move')}</button>
          </div>
          <div class="pc-group pc-colors">
            <label class="pc-color"><input type="color" id="pc-fg" value="#1f6feb"><span>前景</span></label>
            <label class="pc-color"><input type="color" id="pc-bg" value="#ffffff"><span>背景</span></label>
            <button class="pc-icon" id="pc-swap" title="交换颜色">${icon('refresh')}</button>
          </div>
          <div class="pc-group pc-textopts">
            <label>字体 <select id="pc-font">
              <option value="Microsoft YaHei UI">微软雅黑</option>
              <option value="SimSun">宋体</option>
              <option value="SimHei">黑体</option>
              <option value="KaiTi">楷体</option>
              <option value="Consolas">Consolas</option>
              <option value="Arial">Arial</option>
            </select></label>
            <label>字号 <input type="range" id="pc-fontsize" min="8" max="240" value="48"><b id="pc-fontsize-val">48</b></label>
          </div>
          <div class="pc-group pc-sliders">
            <label>粗细 <input type="range" id="pc-size" min="1" max="200" value="18"><b id="pc-size-val">18</b></label>
            <label>硬度 <input type="range" id="pc-hard" min="0" max="100" value="70"><b id="pc-hard-val">70</b></label>
            <label>不透明 <input type="range" id="pc-alpha" min="1" max="100" value="100"><b id="pc-alpha-val">100</b></label>
          </div>
          <div class="pc-group">
            <button class="pc-icon" id="pc-undo" title="撤销 (Ctrl+Z)">${icon('undo')}</button>
            <button class="pc-icon" id="pc-redo" title="重做 (Ctrl+Y)">${icon('redo')}</button>
            <button class="pc-icon" id="pc-zoom-out" title="缩小">${icon('zoomOut')}</button>
            <b id="pc-zoom-val" class="pc-zoom">100%</b>
            <button class="pc-icon" id="pc-zoom-in" title="放大">${icon('zoomIn')}</button>
            <button class="pc-icon" id="pc-fit" title="适应窗口">${icon('fit')}</button>
          </div>
          <div class="pc-group pc-right">
            <button class="pc-btn" id="pc-open">打开图片</button>
            <button class="pc-btn" id="pc-export">导出 PNG</button>
            <button class="pc-btn primary" id="pc-save">保存项目</button>
          </div>
        </div>
        <div class="pc-body">
          <div class="pc-stage" id="pc-stage">
            <div class="pc-doc" id="pc-doc">
              <canvas id="pc-canvas"></canvas>
              <canvas id="pc-overlay" class="pc-overlay"></canvas>
              <div class="pc-textinput" id="pc-textinput" hidden><textarea id="pc-text" spellcheck="false"></textarea></div>
            </div>
          </div>
          <aside class="pc-side">
            <div class="pc-panel">
              <div class="pc-panel-head">图层 <span class="pc-mini-group"><button class="pc-mini" id="pc-add-layer" title="新建图层">＋</button><button class="pc-mini" id="pc-dup-layer" title="复制图层">⧉</button><button class="pc-mini" id="pc-del-layer" title="删除图层">🗑</button></span></div>
              <div class="pc-layers" id="pc-layers"></div>
              <div class="pc-layer-props">
                <label>不透明度 <input type="range" id="pc-layer-alpha" min="0" max="100" value="100"></label>
                <label>混合 <select id="pc-blend">
                  <option value="source-over">正常</option>
                  <option value="multiply">正片叠底</option>
                  <option value="screen">滤色</option>
                  <option value="overlay">叠加</option>
                  <option value="darken">变暗</option>
                  <option value="lighten">变亮</option>
                </select></label>
              </div>
            </div>
            <div class="pc-panel">
              <div class="pc-panel-head">滤镜</div>
              <div class="pc-filters" id="pc-filters">
                <button class="pc-mini-btn" data-filter="grayscale">黑白</button>
                <button class="pc-mini-btn" data-filter="sepia">怀旧</button>
                <button class="pc-mini-btn" data-filter="invert">反色</button>
                <button class="pc-mini-btn" data-filter="brightness">提亮</button>
                <button class="pc-mini-btn" data-filter="contrast">加强对比</button>
                <button class="pc-mini-btn" data-filter="saturate">增饱和</button>
                <button class="pc-mini-btn" data-filter="blur">模糊</button>
                <button class="pc-mini-btn" data-filter="reset">还原</button>
              </div>
            </div>
            <div class="pc-panel">
              <div class="pc-panel-head">画布</div>
              <div class="pc-canvas-info">
                <label>宽 <input type="number" id="pc-w" value="${W}" min="16" max="4096"></label>
                <label>高 <input type="number" id="pc-h" value="${H}" min="16" max="4096"></label>
                <button class="pc-mini-btn" id="pc-resize">应用尺寸</button>
                <button class="pc-mini-btn" id="pc-clear">清空图层</button>
                <button class="pc-mini-btn" id="pc-copy">复制选区</button>
                <button class="pc-mini-btn" id="pc-paste">粘贴为新层</button>
                <button class="pc-mini-btn" id="pc-crop">裁剪到选区</button>
                <button class="pc-mini-btn" id="pc-deselect">取消选区</button>
              </div>
              <div class="pc-panel-head">变换</div>
              <div class="pc-canvas-info">
                <button class="pc-mini-btn" id="pc-flip-h">水平翻转</button>
                <button class="pc-mini-btn" id="pc-flip-v">垂直翻转</button>
                <button class="pc-mini-btn" id="pc-rotate-cw">顺时针 90°</button>
                <button class="pc-mini-btn" id="pc-rotate-ccw">逆时针 90°</button>
              </div>
              <div class="pc-panel-head">图像调整</div>
              <div class="pc-adjust">
                <label>亮度 <input type="range" id="pc-adj-bright" min="20" max="200" value="100"><b id="pc-adj-bright-val">100</b></label>
                <label>对比度 <input type="range" id="pc-adj-contrast" min="20" max="200" value="100"><b id="pc-adj-contrast-val">100</b></label>
                <label>饱和度 <input type="range" id="pc-adj-sat" min="0" max="200" value="100"><b id="pc-adj-sat-val">100</b></label>
                <label>色相 <input type="range" id="pc-adj-hue" min="-180" max="180" value="0"><b id="pc-adj-hue-val">0</b></label>
                <div class="pc-adjust-actions">
                  <button class="pc-mini-btn primary" id="pc-adj-apply">应用到图层</button>
                  <button class="pc-mini-btn" id="pc-adj-reset">复位</button>
                </div>
              </div>
            </div>
            <div class="pc-panel pc-hint" id="pc-hint"></div>
          </aside>
        </div>
      </div>`;

    const $ = (sel) => host.querySelector(sel);
    const stage = $('#pc-stage');
    const docEl = $('#pc-doc');
    const view = $('#pc-canvas');
    const overlay = $('#pc-overlay');
    const vctx = view.getContext('2d');
    const octx = overlay.getContext('2d');
    const layersEl = $('#pc-layers');
    const textBox = $('#pc-textinput');
    const textArea = $('#pc-text');

    const state = {
      tool: 'brush',
      fg: '#1f6feb',
      bg: '#ffffff',
      size: 18,
      hardness: 0.7,
      alpha: 1,
      zoom: 1,
      panX: 0,
      panY: 0,
      width: W,
      height: H,
      layers: [],
      active: 0,
      selection: null,
      locked: new Set(),
      font: 'Microsoft YaHei UI',
      fontSize: 48,
      drawing: false,
      last: null,
      snapshot: null,
      history: [],
      future: [],
      spaceDown: false,
    };

    const makeLayer = (name) => {
      const canvas = document.createElement('canvas');
      canvas.width = state.width;
      canvas.height = state.height;
      return { id: `l${Date.now()}${Math.random().toString(16).slice(2, 6)}`, name, canvas, visible: true, opacity: 1, blend: 'source-over' };
    };

    state.layers = [makeLayer('图层 1')];
    state.active = 0;

    const layerLocked = (layer) => Boolean(layer && state.locked && state.locked.has(layer.id));
    const activeLayer = () => state.layers[state.active];

    const composite = () => {
      vctx.clearRect(0, 0, view.width, view.height);
      vctx.save();
      vctx.scale(state.zoom, state.zoom);
      vctx.translate(state.panX, state.panY);
      const checker = vctx.createPattern(checkerPattern(), 'repeat');
      if (checker) { vctx.fillStyle = checker; vctx.fillRect(0, 0, state.width, state.height); }
      vctx.fillStyle = '#ffffff';
      vctx.fillRect(0, 0, state.width, state.height);
      for (const layer of state.layers) {
        if (!layer.visible) continue;
        vctx.globalAlpha = layer.opacity;
        vctx.globalCompositeOperation = layer.blend;
        vctx.drawImage(layer.canvas, 0, 0);
      }
      vctx.globalAlpha = 1;
      vctx.globalCompositeOperation = 'source-over';
      vctx.restore();
      paintOverlay();
    };

    let checkerCache = null;
    const checkerPattern = () => {
      if (checkerCache) return checkerCache;
      const canvas = document.createElement('canvas');
      canvas.width = BASE;
      canvas.height = BASE;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, BASE, BASE);
      ctx.fillStyle = '#e8ecf5';
      ctx.fillRect(0, 0, BASE / 2, BASE / 2);
      ctx.fillRect(BASE / 2, BASE / 2, BASE / 2, BASE / 2);
      checkerCache = canvas;
      return checkerCache;
    };

    const paintOverlay = () => {
      octx.setTransform(1, 0, 0, 1, 0, 0);
      octx.clearRect(0, 0, overlay.width, overlay.height);
      octx.save();
      octx.scale(state.zoom, state.zoom);
      octx.translate(state.panX, state.panY);
      if (state.selection) {
        const { x, y, w, h } = state.selection;
        octx.setLineDash([6 / state.zoom, 4 / state.zoom]);
        octx.lineWidth = 1 / state.zoom;
        octx.strokeStyle = '#1f6feb';
        octx.strokeRect(x, y, w, h);
        octx.setLineDash([]);
      }
      octx.restore();
    };

    const renderLayers = () => {
      layersEl.innerHTML = state.layers.slice().reverse().map((layer, index) => {
        const realIndex = state.layers.length - 1 - index;
        return `<div class="pc-layer ${realIndex === state.active ? 'active' : ''}" data-i="${realIndex}" draggable="true">
          <button class="pc-eye" data-eye="${realIndex}" title="显示/隐藏">${layer.visible ? '◉' : '○'}</button>
          <canvas class="pc-thumb" data-thumb="${realIndex}" width="48" height="32"></canvas>
          <span class="pc-layer-name">${layer.name}</span>
          <span class="pc-layer-alpha">${Math.round(layer.opacity * 100)}%</span>
          <button class="pc-lock" data-lock="${realIndex}" title="${layer.locked ? '解锁图层' : '锁定图层'}">${layer.locked ? '🔒' : '🔓'}</button>
        </div>`;
      }).join('');
      layersEl.querySelectorAll('[data-i]').forEach((node) => node.addEventListener('click', (event) => {
        if (event.target.dataset.eye !== undefined) return;
        state.active = Number(node.dataset.i);
        renderLayers();
        syncLayerProps();
      }));
      layersEl.querySelectorAll('[data-lock]').forEach((node) => node.addEventListener('click', (event) => {
        event.stopPropagation();
        const index = Number(node.dataset.lock);
        const layer = state.layers[index];
        layer.locked = !layer.locked;
        toast(layer.locked ? '图层已锁定' : '图层已解锁');
        renderLayers();
      }));
      layersEl.querySelectorAll('[data-eye]').forEach((node) => node.addEventListener('click', (event) => {
        event.stopPropagation();
        const index = Number(node.dataset.eye);
        state.layers[index].visible = !state.layers[index].visible;
        renderLayers();
        composite();
        markDirty();
      }));
      let dragFrom = null;
      layersEl.querySelectorAll('.pc-layer').forEach((node) => {
        node.addEventListener('dragstart', (event) => {
          if (event.target.dataset.eye !== undefined) { event.preventDefault(); return; }
          dragFrom = Number(node.dataset.i);
          try { event.dataTransfer.setData('text/plain', String(dragFrom)); } catch { /* 忽略 */ }
        });
        node.addEventListener('dragover', (event) => { if (dragFrom !== null) event.preventDefault(); });
        node.addEventListener('drop', (event) => {
          if (dragFrom === null) return;
          event.preventDefault();
          const to = Number(node.dataset.i);
          if (to === dragFrom) return;
          pushHistory();
          const [moved] = state.layers.splice(dragFrom, 1);
          state.layers.splice(to, 0, moved);
          state.active = to;
          dragFrom = null;
          renderLayers();
          composite();
          markDirty();
        });
        node.addEventListener('dblclick', () => {
          const index = Number(node.dataset.i);
          const label = node.querySelector('.pc-layer-name');
          if (!label) return;
          label.setAttribute('contenteditable', 'true');
          label.focus();
          const finish = () => {
            label.removeAttribute('contenteditable');
            const name = label.textContent.trim().slice(0, 40);
            if (name) state.layers[index].name = name;
            renderLayers();
            markDirty();
          };
          label.addEventListener('blur', finish, { once: true });
          label.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') { event.preventDefault(); label.blur(); }
          });
        });
      });
      layersEl.querySelectorAll('[data-thumb]').forEach((node) => {
        const index = Number(node.dataset.thumb);
        const ctx = node.getContext('2d');
        ctx.clearRect(0, 0, node.width, node.height);
        ctx.drawImage(state.layers[index].canvas, 0, 0, node.width, node.height);
      });
      const alphaEl = $('#pc-layer-alpha');
      const blendEl = $('#pc-blend');
      if (alphaEl) alphaEl.value = String(Math.round((activeLayer()?.opacity ?? 1) * 100));
      if (blendEl && activeLayer()) blendEl.value = activeLayer().blend;
    };

    const syncLayerProps = () => {
      const layer = activeLayer();
      if (!layer) return;
      $('#pc-layer-alpha').value = String(Math.round(layer.opacity * 100));
      $('#pc-blend').value = layer.blend;
      renderLayers();
    };

    $('#pc-layer-alpha').addEventListener('input', (event) => {
      const layer = activeLayer();
      if (!layer) return;
      layer.opacity = Number(event.target.value) / 100;
      composite();
      renderLayers();
      markDirty();
    });
    $('#pc-blend').addEventListener('change', (event) => {
      const layer = activeLayer();
      if (!layer) return;
      layer.blend = event.target.value;
      composite();
      markDirty();
    });

    /* ---------------- 历史 ---------------- */
    let dirty = false;
    const markDirty = () => { dirty = true; };

    const snapshotLayers = () => state.layers.map((layer) => ({
      id: layer.id,
      name: layer.name,
      visible: layer.visible,
      opacity: layer.opacity,
      blend: layer.blend,
      data: layer.canvas.toDataURL('image/png'),
    }));

    const restoreLayers = async (snapshot) => {
      const restored = [];
      for (const item of snapshot) {
        const canvas = document.createElement('canvas');
        canvas.width = state.width;
        canvas.height = state.height;
        const ctx = canvas.getContext('2d');
        await new Promise((resolve) => {
          const image = new Image();
          image.onload = () => { ctx.drawImage(image, 0, 0); resolve(); };
          image.onerror = () => resolve();
          image.src = item.data;
        });
        restored.push({ id: item.id, name: item.name, visible: item.visible, opacity: item.opacity, blend: item.blend, canvas });
      }
      state.layers = restored;
      state.active = Math.min(state.active, restored.length - 1);
      renderLayers();
      composite();
    };

    const pushHistory = () => {
      state.history.push(snapshotLayers());
      if (state.history.length > 14) state.history.shift();
      state.future.length = 0;
    };

    const undo = async () => {
      if (!state.history.length) { toast('没有可撤销的操作', 'bad'); return; }
      state.future.push(snapshotLayers());
      await restoreLayers(state.history.pop());
      markDirty();
    };
    const redo = async () => {
      if (!state.future.length) { toast('没有可重做的操作', 'bad'); return; }
      state.history.push(snapshotLayers());
      await restoreLayers(state.future.pop());
      markDirty();
    };

    /* ---------------- 图层操作 ---------------- */
    $('#pc-add-layer').addEventListener('click', () => {
      pushHistory();
      state.layers.push(makeLayer(`图层 ${state.layers.length + 1}`));
      state.active = state.layers.length - 1;
      renderLayers();
      composite();
      markDirty();
    });
    $('#pc-dup-layer').addEventListener('click', () => {
      const layer = activeLayer();
      if (!layer) return;
      pushHistory();
      const copy = makeLayer(`${layer.name} 副本`);
      copy.canvas.getContext('2d').drawImage(layer.canvas, 0, 0);
      copy.opacity = layer.opacity;
      copy.blend = layer.blend;
      state.layers.splice(state.active + 1, 0, copy);
      state.active += 1;
      renderLayers();
      composite();
      markDirty();
    });
    $('#pc-del-layer').addEventListener('click', () => {
      if (state.layers.length <= 1) { toast('至少保留一个图层', 'bad'); return; }
      pushHistory();
      state.layers.splice(state.active, 1);
      state.active = Math.max(0, state.active - 1);
      renderLayers();
      composite();
      markDirty();
    });

    /* ---------------- 工具 ---------------- */
    const setTool = (tool) => {
      state.tool = tool;
      host.querySelectorAll('[data-tool]').forEach((node) => node.classList.toggle('active', node.dataset.tool === tool));
      docEl.dataset.tool = tool;
      $('#pc-hint').textContent = {
        brush: '画笔：按住拖动绘制，[ ] 调大小', eraser: '橡皮：擦除当前图层', fill: '油漆桶：按颜色相似度填充',
        gradient: '渐变：拖动定义方向', line: '直线：拖动绘制', rect: '矩形：拖动绘制', ellipse: '椭圆：拖动绘制',
        text: '文字：点击位置输入', picker: '取色：点击画布拾取颜色', marquee: '选区：拖出矩形，绘制被限制在选区内', move: '移动：拖动整层内容',
      }[tool] || '';
    };
    host.querySelectorAll('[data-tool]').forEach((node) => node.addEventListener('click', () => setTool(node.dataset.tool)));

    const updateBrush = () => {
      $('#pc-size-val').textContent = state.size;
      $('#pc-hard-val').textContent = Math.round(state.hardness * 100);
      $('#pc-alpha-val').textContent = Math.round(state.alpha * 100);
    };
    $('#pc-size').addEventListener('input', (event) => { state.size = Number(event.target.value); updateBrush(); });
    $('#pc-hard').addEventListener('input', (event) => { state.hardness = Number(event.target.value) / 100; updateBrush(); });
    $('#pc-alpha').addEventListener('input', (event) => { state.alpha = Number(event.target.value) / 100; updateBrush(); });
    $('#pc-fg').addEventListener('input', (event) => { state.fg = event.target.value; });
    $('#pc-bg').addEventListener('input', (event) => { state.bg = event.target.value; });
    const fontEl = $('#pc-font');
    const fontsizeEl = $('#pc-fontsize');
    fontEl.addEventListener('change', () => { state.font = fontEl.value; });
    fontsizeEl.addEventListener('input', () => {
      state.fontSize = Number(fontsizeEl.value);
      $('#pc-fontsize-val').textContent = fontsizeEl.value;
    });

    $('#pc-swap').addEventListener('click', () => {
      const fg = state.fg;
      state.fg = state.bg;
      state.bg = fg;
      $('#pc-fg').value = state.fg;
      $('#pc-bg').value = state.bg;
    });

    /* 坐标换算 */
    const toDoc = (event) => {
      const rect = view.getBoundingClientRect();
      return {
        x: (event.clientX - rect.left) / state.zoom - state.panX,
        y: (event.clientY - rect.top) / state.zoom - state.panY,
      };
    };

    const clipToSelection = (ctx) => {
      if (!state.selection) return false;
      const { x, y, w, h } = state.selection;
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
      return true;
    };

    const stamp = (ctx, from, to, color) => {
      const sprite = brushSprite(color, state.size, state.hardness);
      const distance = Math.hypot(to.x - from.x, to.y - from.y);
      const step = Math.max(1, state.size * 0.18);
      const count = Math.max(1, Math.ceil(distance / step));
      ctx.globalAlpha = state.alpha;
      for (let i = 0; i <= count; i += 1) {
        const t = count === 0 ? 0 : i / count;
        const x = from.x + (to.x - from.x) * t;
        const y = from.y + (to.y - from.y) * t;
        ctx.drawImage(sprite, x - sprite.width / 2, y - sprite.height / 2);
      }
      ctx.globalAlpha = 1;
    };

    const floodFill = (ctx, x, y, color) => {
      const width = state.width;
      const height = state.height;
      const image = ctx.getImageData(0, 0, width, height);
      const data = image.data;
      const index = (Math.floor(y) * width + Math.floor(x)) * 4;
      const target = [data[index], data[index + 1], data[index + 2], data[index + 3]];
      const rgba = hexToRgba(color);
      const fill = [rgba.r, rgba.g, rgba.b, 255];
      if (target[0] === fill[0] && target[1] === fill[1] && target[2] === fill[2] && target[3] === fill[3]) return;
      const tolerance = 28;
      const match = (offset) => Math.abs(data[offset] - target[0]) <= tolerance
        && Math.abs(data[offset + 1] - target[1]) <= tolerance
        && Math.abs(data[offset + 2] - target[2]) <= tolerance
        && Math.abs(data[offset + 3] - target[3]) <= tolerance;
      const stack = [[Math.floor(x), Math.floor(y)]];
      const visited = new Uint8Array(width * height);
      while (stack.length) {
        const [cx, cy] = stack.pop();
        if (cx < 0 || cy < 0 || cx >= width || cy >= height) continue;
        const key = cy * width + cx;
        if (visited[key]) continue;
        visited[key] = 1;
        const offset = key * 4;
        if (!match(offset)) continue;
        data[offset] = fill[0];
        data[offset + 1] = fill[1];
        data[offset + 2] = fill[2];
        data[offset + 3] = 255;
        stack.push([cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]);
      }
      ctx.putImageData(image, 0, 0);
    };

    const pickColor = (x, y) => {
      const data = vctx.getImageData(Math.floor(x * state.zoom), Math.floor(y * state.zoom), 1, 1).data;
      const hex = `#${[data[0], data[1], data[2]].map((value) => value.toString(16).padStart(2, '0')).join('')}`;
      state.fg = hex;
      $('#pc-fg').value = hex;
      toast(`已取色 ${hex}`);
    };

    /* 喷枪：在半径内随机撒点，密度跟随粗细与不透明度 */
    const sprayDots = (ctx, point) => {
      const radius = Math.max(4, state.size / 2);
      const dots = Math.max(6, Math.round(radius * 0.9));
      ctx.save();
      ctx.globalAlpha = Math.max(0.04, state.alpha * 0.35);
      ctx.fillStyle = state.fg;
      for (let index = 0; index < dots; index += 1) {
        const angle = Math.random() * Math.PI * 2;
        const distance = Math.sqrt(Math.random()) * radius;
        const x = point.x + Math.cos(angle) * distance;
        const y = point.y + Math.sin(angle) * distance;
        ctx.beginPath();
        ctx.arc(x, y, Math.max(0.6, radius * 0.05), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    };
    view.addEventListener('pointerdown', (event) => {
      if (window.__pcProbe) window.__pcProbe.push({ stage: "down", target: event.target && event.target.id, x: event.clientX, y: event.clientY });
      const lockedLayer = activeLayer();
      if (lockedLayer && lockedLayer.locked) {
        toast('这个图层已锁定，先解锁再编辑', 'bad');
        return;
      }
      if (state.spaceDown) return;
      const point = toDoc(event);
      const layer = activeLayer();
      if (!layer) return;
      const ctx = layer.canvas.getContext('2d');
      try { view.setPointerCapture(event.pointerId); } catch { /* 合成事件无捕获 */ }
      state.drawing = true;
      state.last = point;
      pushHistory();
      if (state.tool === 'picker') { pickColor(point.x, point.y); state.drawing = false; return; }
      if (state.tool === 'fill') {
        ctx.save();
        clipToSelection(ctx);
        floodFill(ctx, point.x, point.y, state.fg);
        ctx.restore();
        state.drawing = false;
        composite();
        renderLayers();
        markDirty();
        return;
      }
      if (state.tool === 'text') {
        openTextEditor(point);
        state.drawing = false;
        return;
      }
      if (state.tool === 'marquee') {
        state.selection = { x: point.x, y: point.y, w: 0, h: 0 };
        state.marqueeStart = point;
        return;
      }
      if (state.tool === 'move') {
        state.moveStart = point;
        state.moveSnapshot = document.createElement('canvas');
        state.moveSnapshot.width = state.width;
        state.moveSnapshot.height = state.height;
        state.moveSnapshot.getContext('2d').drawImage(layer.canvas, 0, 0);
        return;
      }
      state.shapeSnapshot = ctx.getImageData(0, 0, state.width, state.height);
      if (state.tool === 'spray') {
        ctx.save();
        clipToSelection(ctx);
        sprayDots(ctx, point);
        ctx.restore();
        composite();
        return;
      }
      if (state.tool === 'brush' || state.tool === 'eraser') {
        ctx.save();
        clipToSelection(ctx);
        stamp(ctx, point, point, state.tool === 'eraser' ? '#ffffff' : state.fg);
        ctx.restore();
      }
      composite();
    });

    view.addEventListener('pointermove', (event) => {
      const point = toDoc(event);
      if (!state.drawing) return;
      const layer = activeLayer();
      if (!layer) return;
      const ctx = layer.canvas.getContext('2d');
      if (state.tool === 'marquee') {
        const sx = state.marqueeStart || point;
        state.selection = {
          x: Math.min(sx.x, point.x), y: Math.min(sx.y, point.y),
          w: Math.abs(point.x - sx.x), h: Math.abs(point.y - sx.y),
        };
        paintOverlay();
        return;
      }
      if (state.tool === 'move') {
        ctx.clearRect(0, 0, state.width, state.height);
        ctx.drawImage(state.moveSnapshot, point.x - state.moveStart.x, point.y - state.moveStart.y);
        composite();
        return;
      }
      if (state.tool === 'spray') {
        ctx.save();
        clipToSelection(ctx);
        sprayDots(ctx, point);
        ctx.restore();
        composite();
        return;
      }
      if (state.tool === 'brush' || state.tool === 'eraser') {
        ctx.save();
        clipToSelection(ctx);
        stamp(ctx, state.last || point, point, state.tool === 'eraser' ? '#ffffff' : state.fg);
        ctx.restore();
        state.last = point;
        composite();
        return;
      }
      ctx.putImageData(state.shapeSnapshot, 0, 0);
      ctx.save();
      clipToSelection(ctx);
      ctx.strokeStyle = state.fg;
      ctx.globalAlpha = state.alpha;
      ctx.lineWidth = state.size;
      ctx.lineCap = 'round';
      ctx.beginPath();
      if (state.tool === 'line') { ctx.moveTo(state.last.x, state.last.y); ctx.lineTo(point.x, point.y); }
      else if (state.tool === 'rect') ctx.rect(state.last.x, state.last.y, point.x - state.last.x, point.y - state.last.y);
      else if (state.tool === 'ellipse') {
        const rx = Math.abs(point.x - state.last.x) / 2;
        const ry = Math.abs(point.y - state.last.y) / 2;
        ctx.ellipse((state.last.x + point.x) / 2, (state.last.y + point.y) / 2, rx, ry, 0, 0, Math.PI * 2);
      } else if (state.tool === 'gradient') {
        ctx.restore();
        ctx.save();
        clipToSelection(ctx);
        const gradient = ctx.createLinearGradient(state.last.x, state.last.y, point.x, point.y);
        gradient.addColorStop(0, state.fg);
        gradient.addColorStop(1, state.bg);
        ctx.fillStyle = gradient;
        ctx.globalAlpha = state.alpha;
        ctx.fillRect(0, 0, state.width, state.height);
      }
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.restore();
      composite();
    });

    const endStroke = () => {
      if (!state.drawing) return;
      state.drawing = false;
      if (state.tool === 'marquee' && state.selection && (state.selection.w < 2 || state.selection.h < 2)) state.selection = null;
      composite();
      renderLayers();
      markDirty();
    };
    view.addEventListener('pointerup', endStroke);
    view.addEventListener('pointerleave', endStroke);

    /* 文字工具 */
    let textAnchor = null;
    const openTextEditor = (point) => {
      textAnchor = point;
      textBox.hidden = false;
      textBox.style.left = `${(point.x + state.panX) * state.zoom}px`;
      textBox.style.top = `${(point.y + state.panY) * state.zoom}px`;
      textArea.value = '';
      textArea.focus();
    };
    const commitText = () => {
      if (!textAnchor) return;
      const text = textArea.value.trim();
      if (text) {
        const layer = activeLayer();
        const ctx = layer.canvas.getContext('2d');
        ctx.save();
        clipToSelection(ctx);
        ctx.fillStyle = state.fg;
        const fontPx = Math.max(10, state.fontSize || state.size * 2);
        ctx.font = `${fontPx}px "${state.font || 'Microsoft YaHei UI'}", "PingFang SC", sans-serif`;
        text.split('\n').forEach((line, index) => {
          ctx.fillText(line, textAnchor.x, textAnchor.y + index * Math.max(14, fontPx * 1.25));
        });
        ctx.restore();
        composite();
        renderLayers();
        markDirty();
      }
      textBox.hidden = true;
      textAnchor = null;
      textArea.value = '';
    };
    textArea.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') { textBox.hidden = true; textAnchor = null; textArea.value = ''; }
      if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); commitText(); }
    });
    textArea.addEventListener('blur', () => { if (textAnchor) commitText(); });

    /* 缩放 / 平移 */
    const applyZoom = () => {
      docEl.style.transform = `scale(${state.zoom})`;
      docEl.style.transformOrigin = '0 0';
      docEl.style.marginLeft = `${state.panX * state.zoom}px`;
      docEl.style.marginTop = `${state.panY * state.zoom}px`;
      $('#pc-zoom-val').textContent = `${Math.round(state.zoom * 100)}%`;
      composite();
    };
    stage.addEventListener('wheel', (event) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      const factor = event.deltaY > 0 ? 0.9 : 1.1;
      state.zoom = Math.max(0.1, Math.min(8, state.zoom * factor));
      applyZoom();
    }, { passive: false });
    $('#pc-zoom-in').addEventListener('click', () => { state.zoom = Math.min(8, state.zoom * 1.2); applyZoom(); });
    $('#pc-zoom-out').addEventListener('click', () => { state.zoom = Math.max(0.1, state.zoom / 1.2); applyZoom(); });
    $('#pc-fit').addEventListener('click', () => {
      const rect = stage.getBoundingClientRect();
      state.zoom = Math.min((rect.width - 48) / state.width, (rect.height - 48) / state.height, 1);
      state.panX = 0;
      state.panY = 0;
      applyZoom();
    });

    /* 工具栏撤销/重做按钮（此前只有快捷键，按钮没接线） */

    /* 工具栏撤销/重做按钮 */
    $('#pc-undo').addEventListener('click', () => { undo(); });
    $('#pc-redo').addEventListener('click', () => { redo(); });

    /* 滤镜：真实像素运算 */
    $('#pc-filters').addEventListener('click', (event) => {
      const filter = event.target.dataset.filter;
      if (!filter) return;
      const layer = activeLayer();
      if (!layer) return;
      const ctx = layer.canvas.getContext('2d');
      pushHistory();
      ctx.save();
      if (filter === 'reset') {
        ctx.clearRect(0, 0, state.width, state.height);
      } else if (filter === 'blur') {
        const copy = document.createElement('canvas');
        copy.width = state.width;
        copy.height = state.height;
        copy.getContext('2d').drawImage(layer.canvas, 0, 0);
        ctx.clearRect(0, 0, state.width, state.height);
        ctx.filter = 'blur(4px)';
        ctx.drawImage(copy, 0, 0);
      } else {
        const copy = document.createElement('canvas');
        copy.width = state.width;
        copy.height = state.height;
        copy.getContext('2d').drawImage(layer.canvas, 0, 0);
        ctx.clearRect(0, 0, state.width, state.height);
        ctx.filter = {
          grayscale: 'grayscale(1)',
          sepia: 'sepia(0.85)',
          invert: 'invert(1)',
          brightness: 'brightness(1.25)',
          contrast: 'contrast(1.35)',
          saturate: 'saturate(1.6)',
        }[filter] || 'none';
        ctx.drawImage(copy, 0, 0);
      }
      ctx.restore();
      composite();
      renderLayers();
      markDirty();
    });

    /* 画布 / 图层变换 */
    const transformActive = (mode) => {
      const layer = activeLayer();
      if (!layer) return;
      pushHistory();
      const rotate = mode === 'rotate-cw' || mode === 'rotate-ccw';
      if (rotate) {
        const oldWidth = state.width;
        const oldHeight = state.height;
        const snapshots = state.layers.map((item) => {
          const copy = document.createElement('canvas');
          copy.width = oldWidth;
          copy.height = oldHeight;
          copy.getContext('2d').drawImage(item.canvas, 0, 0);
          return copy;
        });
        state.width = oldHeight;
        state.height = oldWidth;
        state.layers.forEach((item, index) => {
          const next = document.createElement('canvas');
          next.width = state.width;
          next.height = state.height;
          const nctx = next.getContext('2d');
          if (item === layer) {
            nctx.save();
            if (mode === 'rotate-cw') {
              nctx.translate(state.width, 0);
              nctx.rotate(Math.PI / 2);
            } else {
              nctx.translate(0, state.height);
              nctx.rotate(-Math.PI / 2);
            }
            nctx.drawImage(snapshots[index], 0, 0);
            nctx.restore();
          } else {
            nctx.drawImage(snapshots[index], 0, 0);
          }
          item.canvas = next;
        });
        $('#pc-w').value = String(state.width);
        $('#pc-h').value = String(state.height);
      } else {
        const snapshot = document.createElement('canvas');
        snapshot.width = state.width;
        snapshot.height = state.height;
        snapshot.getContext('2d').drawImage(layer.canvas, 0, 0);
        const ctx = layer.canvas.getContext('2d');
        ctx.save();
        ctx.clearRect(0, 0, state.width, state.height);
        ctx.translate(mode === 'flip-h' ? state.width : 0, mode === 'flip-v' ? state.height : 0);
        ctx.scale(mode === 'flip-h' ? -1 : 1, mode === 'flip-v' ? -1 : 1);
        ctx.drawImage(snapshot, 0, 0);
        ctx.restore();
      }
      state.selection = null;
      composite();
      renderLayers();
      applyZoom();
      markDirty();
      toast(mode === 'flip-h' ? '已水平翻转当前图层' : mode === 'flip-v' ? '已垂直翻转当前图层' : mode === 'rotate-cw' ? '已顺时针旋转 90°' : '已逆时针旋转 90°');
    };
    $('#pc-flip-h').addEventListener('click', () => transformActive('flip-h'));
    $('#pc-flip-v').addEventListener('click', () => transformActive('flip-v'));
    $('#pc-rotate-cw').addEventListener('click', () => transformActive('rotate-cw'));
    $('#pc-rotate-ccw').addEventListener('click', () => transformActive('rotate-ccw'));

    const adjustState = { bright: 100, contrast: 100, sat: 100, hue: 0 };
    const adjustFilter = () => `brightness(${adjustState.bright}%) contrast(${adjustState.contrast}%) saturate(${adjustState.sat}%) hue-rotate(${adjustState.hue}deg)`;
    const previewAdjust = () => {
      const layer = activeLayer();
      if (!layer) return;
      const ctx = layer.canvas.getContext('2d');
      if (!layer.__adjustSource) {
        const source = document.createElement('canvas');
        source.width = state.width;
        source.height = state.height;
        source.getContext('2d').drawImage(layer.canvas, 0, 0);
        layer.__adjustSource = source;
      }
      ctx.save();
      ctx.clearRect(0, 0, state.width, state.height);
      ctx.filter = adjustFilter();
      ctx.drawImage(layer.__adjustSource, 0, 0);
      ctx.restore();
      composite();
    };
    ['bright', 'contrast', 'sat', 'hue'].forEach((key) => {
      const input = $(`#pc-adj-${key}`);
      input.addEventListener('input', () => {
        adjustState[key] = Number(input.value);
        $(`#pc-adj-${key}-val`).textContent = String(adjustState[key]);
        previewAdjust();
      });
    });
    $('#pc-adj-apply').addEventListener('click', () => {
      const layer = activeLayer();
      if (!layer) return;
      previewAdjust();
      pushHistory();
      layer.__adjustSource = null;
      Object.assign(adjustState, { bright: 100, contrast: 100, sat: 100, hue: 0 });
      $('#pc-adj-bright').value = '100';
      $('#pc-adj-contrast').value = '100';
      $('#pc-adj-sat').value = '100';
      $('#pc-adj-hue').value = '0';
      $('#pc-adj-bright-val').textContent = '100';
      $('#pc-adj-contrast-val').textContent = '100';
      $('#pc-adj-sat-val').textContent = '100';
      $('#pc-adj-hue-val').textContent = '0';
      renderLayers();
      markDirty();
      toast('已应用到当前图层');
    });
    $('#pc-adj-reset').addEventListener('click', () => {
      const layer = activeLayer();
      Object.assign(adjustState, { bright: 100, contrast: 100, sat: 100, hue: 0 });
      ['bright', 'contrast', 'sat', 'hue'].forEach((key) => {
        $(`#pc-adj-${key}`).value = key === 'hue' ? '0' : '100';
        $(`#pc-adj-${key}-val`).textContent = $(`#pc-adj-${key}`).value;
      });
      if (layer && layer.__adjustSource) {
        const ctx = layer.canvas.getContext('2d');
        ctx.clearRect(0, 0, state.width, state.height);
        ctx.drawImage(layer.__adjustSource, 0, 0);
        layer.__adjustSource = null;
        composite();
      }
    });

    /* 画布尺寸 / 清空 */
    $('#pc-resize').addEventListener('click', () => {
      const width = Math.max(16, Math.min(4096, Number($('#pc-w').value) || state.width));
      const height = Math.max(16, Math.min(4096, Number($('#pc-h').value) || state.height));
      const copies = state.layers.map((layer) => {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d').drawImage(layer.canvas, 0, 0);
        return canvas;
      });
      state.width = width;
      state.height = height;
      state.layers.forEach((layer, index) => {
        layer.canvas.width = width;
        layer.canvas.height = height;
        layer.canvas.getContext('2d').drawImage(copies[index], 0, 0);
      });
      view.width = width;
      view.height = height;
      overlay.width = width;
      overlay.height = height;
      state.selection = null;
      applyZoom();
      markDirty();
    });
    $('#pc-clear').addEventListener('click', () => {
      const layer = activeLayer();
      if (!layer) return;
      pushHistory();
      layer.canvas.getContext('2d').clearRect(0, 0, state.width, state.height);
      composite();
      renderLayers();
      markDirty();
    });

    /* ---------- 选区操作 ---------- */

    const copySelection = () => {
      if (!state.selection) { toast('先框选区域', 'bad'); return; }
      const layer = activeLayer();
      if (!layer) return;
      const { x, y, w, h } = state.selection;
      const width = Math.max(1, Math.round(w));
      const height = Math.max(1, Math.round(h));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      canvas.getContext('2d').drawImage(layer.canvas, Math.round(x), Math.round(y), width, height, 0, 0, width, height);
      state.clipboard = { canvas, x: Math.round(x), y: Math.round(y) };
      toast(`已复制选区 ${width}×${height}`);
    };

    const pasteSelection = () => {
      if (!state.clipboard) { toast('剪贴板里没有选区', 'bad'); return; }
      pushHistory();
      const layer = makeLayer(`粘贴 ${state.layers.length + 1}`);
      layer.canvas.getContext('2d').drawImage(state.clipboard.canvas, state.clipboard.x, state.clipboard.y);
      state.layers.push(layer);
      state.active = state.layers.length - 1;
      state.selection = null;
      renderLayers();
      composite();
      markDirty();
      toast('已粘贴为新图层');
    };

    const cropToSelection = () => {
      if (!state.selection) { toast('先框选区域', 'bad'); return; }
      const { x, y, w, h } = state.selection;
      const width = Math.max(1, Math.round(w));
      const height = Math.max(1, Math.round(h));
      pushHistory();
      const copies = state.layers.map((layer) => {
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d').drawImage(layer.canvas, Math.round(x), Math.round(y), width, height, 0, 0, width, height);
        return canvas;
      });
      state.width = width;
      state.height = height;
      state.layers.forEach((layer, index) => {
        layer.canvas.width = width;
        layer.canvas.height = height;
        layer.canvas.getContext('2d').drawImage(copies[index], 0, 0);
      });
      view.width = width;
      view.height = height;
      overlay.width = width;
      overlay.height = height;
      $('#pc-w').value = String(width);
      $('#pc-h').value = String(height);
      state.selection = null;
      applyZoom();
      renderLayers();
      markDirty();
      toast(`已裁剪为 ${width}×${height}`);
    };

    $('#pc-copy').addEventListener('click', copySelection);
    $('#pc-paste').addEventListener('click', pasteSelection);
    $('#pc-crop').addEventListener('click', cropToSelection);
    $('#pc-deselect').addEventListener('click', () => { state.selection = null; paintOverlay(); });

    /* 打开 / 导出 / 项目 */
    $('#pc-open').addEventListener('click', async () => {
      const filePath = await openFileDialog({ filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp'] }] });
      if (!filePath) return;
      const base64 = await window.studio.readBase64(filePath);
      const ext = filePath.split('.').pop().toLowerCase();
      const image = new Image();
      image.onload = () => {
        state.width = image.naturalWidth;
        state.height = image.naturalHeight;
        view.width = state.width;
        view.height = state.height;
        overlay.width = state.width;
        overlay.height = state.height;
        $('#pc-w').value = String(state.width);
        $('#pc-h').value = String(state.height);
        state.layers = [makeLayer(filePath.split(/[\\/]/).pop())];
        state.active = 0;
        state.layers[0].canvas.getContext('2d').drawImage(image, 0, 0);
        renderLayers();
        applyZoom();
        markDirty();
      };
      image.src = `data:image/${ext === 'jpg' ? 'jpeg' : ext};base64,${base64}`;
    });

    $('#pc-export').addEventListener('click', async () => {
      const flat = document.createElement('canvas');
      flat.width = state.width;
      flat.height = state.height;
      const ctx = flat.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, state.width, state.height);
      for (const layer of state.layers) {
        if (!layer.visible) continue;
        ctx.globalAlpha = layer.opacity;
        ctx.globalCompositeOperation = layer.blend;
        ctx.drawImage(layer.canvas, 0, 0);
      }
      const dataUrl = flat.toDataURL('image/png');
      const filePath = await saveFileDialog({ defaultPath: 'paint.png', filters: [{ name: 'PNG', extensions: ['png'] }] });
      if (!filePath) return;
      await window.studio.writeBase64(filePath, dataUrl.split(',')[1]);
      toast('已导出 PNG');
    });

    $('#pc-save').addEventListener('click', async () => {
      const payload = {
        app: 'infinity-studio', component: 'paintcraft', savedAt: new Date().toISOString(),
        width: state.width, height: state.height, active: state.active,
        layers: snapshotLayers().map((layer) => ({ ...layer, data: layer.data })),
      };
      const filePath = await saveFileDialog({ defaultPath: 'paint.is-pcp', filters: [{ name: 'PaintCraft 项目', extensions: ['is-pcp', 'is-pcpx'] }] });
      if (!filePath) return;
      await window.studio.writeText(filePath, JSON.stringify(payload));
      dirty = false;
      toast('项目已保存');
    });

    /* 快捷键 */
    const KEYMAP = { b: 'brush', e: 'eraser', g: 'fill', t: 'text', i: 'picker', m: 'marquee', v: 'move' };
    host.tabIndex = 0;
    host.addEventListener('keydown', (event) => {
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (mod && key === 'z') { event.preventDefault(); undo(); return; }
      if (mod && key === 'c') { event.preventDefault(); copySelection(); return; }
      if (mod && key === 'v') { event.preventDefault(); pasteSelection(); return; }
      if (mod && key === 'x') { event.preventDefault(); copySelection(); const layer = activeLayer(); if (layer && state.selection) { const { x, y, w, h } = state.selection; pushHistory(); layer.canvas.getContext('2d').clearRect(x, y, w, h); composite(); renderLayers(); markDirty(); } return; }
      if (mod && key === 'd') { event.preventDefault(); state.selection = null; paintOverlay(); return; }
      if (mod && key === 'j') { event.preventDefault(); cropToSelection(); return; }
      if ((mod && key === 'y') || (mod && event.shiftKey && key === 'z')) { event.preventDefault(); redo(); return; }
      if (KEYMAP[key] && !mod) { setTool(KEYMAP[key]); return; }
      if (event.key === '[') { state.size = Math.max(1, state.size - 2); $('#pc-size').value = String(state.size); updateBrush(); return; }
      if (event.key === ']') { state.size = Math.min(200, state.size + 2); $('#pc-size').value = String(state.size); updateBrush(); return; }
      if (event.key === 'Delete' && state.selection) {
        const layer = activeLayer();
        const ctx = layer.canvas.getContext('2d');
        pushHistory();
        ctx.clearRect(state.selection.x, state.selection.y, state.selection.w, state.selection.h);
        composite();
        renderLayers();
        markDirty();
      }
      if (event.code === 'Space' && !state.spaceDown) { state.spaceDown = true; docEl.style.cursor = 'grab'; }
    });
    host.addEventListener('keyup', (event) => {
      if (event.code === 'Space') { state.spaceDown = false; docEl.style.cursor = ''; }
    });

    view.addEventListener('pointerdown', (event) => {
      if (!state.spaceDown) return;
      state.panning = true;
      state.panStart = { x: event.clientX, y: event.clientY, panX: state.panX, panY: state.panY };
      try { view.setPointerCapture(event.pointerId); } catch { /* 合成事件无捕获 */ }
    });
    view.addEventListener('pointermove', (event) => {
      if (!state.panning) return;
      state.panX = state.panStart.panX + (event.clientX - state.panStart.x) / state.zoom;
      state.panY = state.panStart.panY + (event.clientY - state.panStart.y) / state.zoom;
      applyZoom();
    });
    view.addEventListener('pointerup', () => { state.panning = false; });

    view.width = state.width;
    view.height = state.height;
    overlay.width = state.width;
    overlay.height = state.height;
    applyZoom();
    updateBrush();
    setTool('brush');
    renderLayers();
    composite();
  }

  window.mountPaintCraft = function mountPaintCraftEntry(host) { mountPaintCraft(host); };
})();
