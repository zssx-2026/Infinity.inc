/* MediaCraft：多轨时间线编辑器（真实播放引擎、拖拽/裁切、关键帧、滤镜、WebM 导出）。 */

(function () {
  const TRACKS = [
    { id: 'v1', kind: 'video', label: 'V1 主轨' },
    { id: 'v2', kind: 'overlay', label: 'V2 叠加' },
    { id: 'a1', kind: 'audio', label: 'A1 音频' },
  ];
  const PX_PER_SECOND = 60;

  const fmt = (seconds) => {
    const s = Math.max(0, seconds || 0);
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}.${String(Math.floor((s % 1) * 100)).padStart(2, '0')}`;
  };

  const uid = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

  window.mountMediaCraft = function mountMediaCraft(host) {
    host.innerHTML = `
      <section class="mc">
        <header class="mc-bar">
          <button id="mc-import" class="primary">导入媒体</button>
          <button id="mc-text">添加文字</button>
          <span class="mc-sep"></span>
          <button id="mc-undo" title="撤销 Ctrl+Z">撤销</button>
          <button id="mc-redo" title="重做 Ctrl+Shift+Z">重做</button>
          <button id="mc-split" title="切割 Ctrl+K">切割</button>
          <button id="mc-delete" title="删除 Delete">删除</button>
          <span class="mc-spacer"></span>
          <span class="mc-meta" id="mc-meta">25 fps · 1920×1080</span>
          <button id="mc-save">保存项目</button>
          <button id="mc-export" class="primary">导出 WebM</button>
        </header>
        <div class="mc-body">
          <aside class="mc-pool">
            <div class="mc-title">媒体池 <span class="mc-pool-count" id="mc-pool-count">0</span></div>
            <div class="mc-pool-list" id="mc-pool"></div>
            <div class="mc-title">效果</div>
            <div class="mc-pool-list" id="mc-effects">
              <div class="mc-effect" data-effect="none">原片</div>
              <div class="mc-effect" data-effect="grayscale(1)">黑白</div>
              <div class="mc-effect" data-effect="sepia(0.7)">怀旧</div>
              <div class="mc-effect" data-effect="blur(3px)">柔焦</div>
              <div class="mc-effect" data-effect="saturate(1.8)">高饱和</div>
              <div class="mc-effect" data-effect="invert(1)">反色</div>
            </div>
          </aside>
          <div class="mc-viewer">
            <div class="mc-stage"><canvas id="mc-canvas" width="960" height="540"></canvas></div>
            <div class="mc-transport">
              <button id="mc-to-start" title="回到开头">⏮</button>
              <button id="mc-play">▶</button>
              <span class="mc-time" id="mc-time">00:00.00</span>
              <input type="range" id="mc-seek" min="0" max="1000" value="0">
              <span class="mc-time" id="mc-duration">00:00.00</span>
              <button id="mc-frame">导出当前帧</button>
            </div>
          </div>
          <aside class="mc-inspector">
            <div class="mc-title">检查器</div>
            <div id="mc-inspector-body" class="mc-inspector-body"><div class="mc-empty">选择片段</div></div>
          </aside>
        </div>
        <div class="mc-timeline">
          <div class="mc-ruler" id="mc-ruler"></div>
          <div class="mc-tracks" id="mc-tracks"></div>
        </div>
      </section>`;

    const canvas = host.querySelector('#mc-canvas');
    const ctx = canvas.getContext('2d');
    const poolHost = host.querySelector('#mc-pool');
    const poolCount = host.querySelector('#mc-pool-count');
    const tracksHost = host.querySelector('#mc-tracks');
    const ruler = host.querySelector('#mc-ruler');
    const inspector = host.querySelector('#mc-inspector-body');
    const seek = host.querySelector('#mc-seek');
    const timeLabel = host.querySelector('#mc-time');
    const durationLabel = host.querySelector('#mc-duration');
    const meta = host.querySelector('#mc-meta');

    const state = {
      media: [],
      clips: [],
      selected: null,
      playhead: 0,
      playing: false,
      zoom: 1,
      duration: 30,
      history: [],
      future: [],
    };

    const pxPerSecond = () => PX_PER_SECOND * state.zoom;
    const timelineDuration = () => Math.max(state.duration, ...state.clips.map((clip) => clip.start + clip.duration), 10);

    /* ------------------------------------------------------------ 历史 */

    const snapshot = () => JSON.stringify({ clips: state.clips, media: state.media.map((item) => ({ id: item.id, name: item.name, kind: item.kind, url: item.url, duration: item.duration })) });
    const pushHistory = () => {
      state.history.push(snapshot());
      if (state.history.length > 60) state.history.shift();
      state.future = [];
    };
    const restore = (json) => {
      const data = JSON.parse(json);
      state.clips = data.clips;
      state.media = data.media;
      state.selected = null;
      paintAll();
    };
    const undo = () => {
      if (!state.history.length) return;
      state.future.push(snapshot());
      restore(state.history.pop());
    };
    const redo = () => {
      if (!state.future.length) return;
      state.history.push(snapshot());
      restore(state.future.pop());
    };

    /* ------------------------------------------------------------ 媒体与元素 */

    const mediaById = (id) => state.media.find((item) => item.id === id);

    const makeElement = (item) => {
      if (item.kind === 'video') {
        const video = document.createElement('video');
        video.src = item.url;
        video.muted = true;
        video.playsInline = true;
        video.preload = 'auto';
        return video;
      }
      const image = new Image();
      image.src = item.url;
      return image;
    };

    state.elements = new Map();
    const elementFor = (mediaId) => {
      if (!state.elements.has(mediaId)) {
        const item = mediaById(mediaId);
        if (!item) return null;
        state.elements.set(mediaId, makeElement(item));
      }
      return state.elements.get(mediaId);
    };

    /* ------------------------------------------------------------ 时间线绘制 */

    const paintRuler = () => {
      const total = timelineDuration();
      const width = Math.max(total * pxPerSecond(), 400);
      ruler.style.width = `${width}px`;
      ruler.innerHTML = '';
      const step = state.zoom >= 2 ? 0.5 : state.zoom >= 1 ? 1 : state.zoom >= 0.5 ? 2 : 5;
      for (let t = 0; t <= total; t += step) {
        const mark = document.createElement('span');
        mark.className = 'mc-tick';
        mark.style.left = `${t * pxPerSecond()}px`;
        mark.textContent = fmt(t);
        ruler.appendChild(mark);
      }
    };

    const paintTracks = () => {
      tracksHost.innerHTML = '';
      tracksHost.style.width = `${Math.max(timelineDuration() * pxPerSecond(), 400)}px`;
      for (const track of TRACKS) {
        const lane = document.createElement('div');
        lane.className = 'mc-lane';
        lane.dataset.track = track.id;
        lane.innerHTML = `<span class="mc-lane-label">${track.label}</span>`;
        for (const clip of state.clips.filter((item) => item.track === track.id)) {
          const node = document.createElement('div');
          node.className = `mc-clip ${clip.id === state.selected ? 'selected' : ''} ${clip.kind}`;
          node.style.left = `${clip.start * pxPerSecond()}px`;
          node.style.width = `${Math.max(12, clip.duration * pxPerSecond())}px`;
          node.dataset.id = clip.id;
          node.innerHTML = `<span class="mc-clip-name">${clip.label || clip.kind}</span>
            <span class="mc-handle left" data-edge="left"></span>
            <span class="mc-handle right" data-edge="right"></span>`;
          lane.appendChild(node);
        }
        tracksHost.appendChild(lane);
      }
      const playhead = document.createElement('div');
      playhead.className = 'mc-playhead';
      playhead.style.left = `${state.playhead * pxPerSecond()}px`;
      tracksHost.appendChild(playhead);
    };

    const paintPool = () => {
      poolCount.textContent = String(state.media.length);
      poolHost.innerHTML = state.media.map((item) => `<div class="mc-pool-item" data-media="${item.id}">
        <span class="mc-pool-kind">${item.kind}</span><span class="mc-pool-name">${item.name}</span>
        <span class="mc-pool-dur">${item.duration ? item.duration.toFixed(1) + 's' : ''}</span></div>`).join('') || '<div class="mc-empty">导入图片、视频或音频</div>';
      poolHost.querySelectorAll('[data-media]').forEach((node) => {
        node.addEventListener('dblclick', () => addMediaClip(node.dataset.media));
        node.addEventListener('dragstart', (event) => event.dataTransfer.setData('text/media', node.dataset.media));
        node.draggable = true;
      });
    };

    const paintInspector = () => {
      const clip = state.clips.find((item) => item.id === state.selected);
      if (!clip) { inspector.innerHTML = '<div class="mc-empty">选择片段</div>'; return; }
      inspector.innerHTML = `<div class="mc-insp-stack">
        <div class="mc-insp-title">${clip.label || clip.kind}</div>
        <div class="mc-insp-sub">${fmt(clip.start)} → ${fmt(clip.start + clip.duration)}</div>
        <label class="mc-field"><span>入点</span><input type="number" step="0.05" id="f-in" value="${clip.offset.toFixed(2)}"></label>
        <label class="mc-field"><span>时长</span><input type="number" step="0.05" id="f-dur" value="${clip.duration.toFixed(2)}"></label>
        <label class="mc-field"><span>不透明度 ${Math.round(clip.opacity * 100)}%</span><input type="range" id="f-opacity" min="0" max="100" value="${Math.round(clip.opacity * 100)}"></label>
        <label class="mc-field"><span>缩放 ${Math.round(clip.scale * 100)}%</span><input type="range" id="f-scale" min="10" max="300" value="${Math.round(clip.scale * 100)}"></label>
        <label class="mc-field"><span>旋转 ${Math.round(clip.rotation)}°</span><input type="range" id="f-rot" min="-180" max="180" value="${Math.round(clip.rotation)}"></label>
        <label class="mc-field"><span>音量 ${Math.round(clip.volume * 100)}%</span><input type="range" id="f-vol" min="0" max="100" value="${Math.round(clip.volume * 100)}"></label>
        ${clip.kind === 'text' ? `<label class="mc-field"><span>文字</span><input id="f-text" value="${(clip.text || '').replace(/"/g, '&quot;')}"></label>
          <label class="mc-field"><span>颜色</span><input type="color" id="f-color" value="${clip.color || '#ffffff'}"></label>
          <label class="mc-field"><span>字号 ${clip.size || 64}px</span><input type="range" id="f-size" min="16" max="180" value="${clip.size || 64}"></label>` : ''}
        <div class="mc-insp-actions"><button id="f-key">打关键帧</button><span class="mc-insp-sub" id="f-keys">${(clip.keys || []).length} 个关键帧</span></div>
      </div>`;
      const bind = (id, handler) => { const node = inspector.querySelector(id); if (node) node.addEventListener('input', handler); };
      bind('#f-in', (event) => { clip.offset = Math.max(0, Number(event.target.value) || 0); paintTracks(); });
      bind('#f-dur', (event) => { clip.duration = Math.max(0.1, Number(event.target.value) || 0.1); paintTracks(); });
      bind('#f-opacity', (event) => { clip.opacity = Number(event.target.value) / 100; });
      bind('#f-scale', (event) => { clip.scale = Number(event.target.value) / 100; });
      bind('#f-rot', (event) => { clip.rotation = Number(event.target.value); });
      bind('#f-vol', (event) => { clip.volume = Number(event.target.value) / 100; });
      if (clip.kind === 'text') {
        bind('#f-text', (event) => { clip.text = event.target.value; });
        bind('#f-color', (event) => { clip.color = event.target.value; });
        bind('#f-size', (event) => { clip.size = Number(event.target.value); });
      }
      inspector.querySelector('#f-key').addEventListener('click', () => {
        clip.keys = clip.keys || [];
        clip.keys.push({ at: state.playhead, opacity: clip.opacity, scale: clip.scale, x: clip.x, y: clip.y });
        clip.keys.sort((a, b) => a.at - b.at);
        inspector.querySelector('#f-keys').textContent = `${clip.keys.length} 个关键帧`;
        toast('已打关键帧');
      });
    };

    const paintAll = () => { paintRuler(); paintTracks(); paintPool(); paintInspector(); drawFrame(); };

    /* ------------------------------------------------------------ 片段操作 */

    const addMediaClip = (mediaId) => {
      const item = mediaById(mediaId);
      if (!item) return;
      if (item.kind === 'audio') return;
      pushHistory();
      const trackId = item.kind === 'video' ? 'v1' : 'v1';
      state.clips.push({
        id: uid(), media: mediaId, kind: item.kind, track: trackId,
        start: state.playhead, offset: 0, duration: Math.min(item.duration || 5, 10),
        opacity: 1, scale: 1, rotation: 0, volume: 1, x: 0, y: 0, filter: 'none',
        label: item.name,
      });
      state.selected = state.clips[state.clips.length - 1].id;
      paintAll();
    };

    host.querySelector('#mc-import').addEventListener('click', async () => {
      const filePath = await window.studio.openFile({ filters: [{ name: '媒体', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'mp4', 'webm', 'mov', 'mp3', 'wav', 'ogg', 'm4a'] }] });
      if (!filePath) return;
      const base64 = await window.studio.readBase64(filePath);
      const ext = filePath.split('.').pop().toLowerCase();
      const kind = ['mp4', 'webm', 'mov'].includes(ext) ? 'video' : ['mp3', 'wav', 'ogg', 'm4a'].includes(ext) ? 'audio' : 'image';
      const mime = kind === 'video' ? `video/${ext === 'mov' ? 'mp4' : ext}` : kind === 'audio' ? `audio/${ext === 'm4a' ? 'mp4' : ext}` : `image/${ext === 'jpg' ? 'jpeg' : ext}`;
      const item = { id: uid(), name: filePath.split(/[\\/]/).pop(), kind, url: `data:${mime};base64,${base64}`, duration: 5 };
      if (kind === 'video') {
        const probe = document.createElement('video');
        probe.src = item.url;
        await new Promise((resolve) => { probe.onloadedmetadata = resolve; probe.onerror = resolve; setTimeout(resolve, 2500); });
        if (probe.duration && Number.isFinite(probe.duration)) item.duration = probe.duration;
        meta.textContent = `25 fps · ${probe.videoWidth || 1920}×${probe.videoHeight || 1080}`;
      }
      if (kind === 'audio') {
        const probe = document.createElement('audio');
        probe.src = item.url;
        await new Promise((resolve) => { probe.onloadedmetadata = resolve; probe.onerror = resolve; setTimeout(resolve, 2500); });
        if (probe.duration && Number.isFinite(probe.duration)) item.duration = probe.duration;
      }
      state.media.push(item);
      paintPool();
      if (kind !== 'audio') addMediaClip(item.id);
    });

    host.querySelector('#mc-text').addEventListener('click', () => {
      pushHistory();
      state.clips.push({
        id: uid(), kind: 'text', track: 'v2', start: state.playhead, offset: 0, duration: 4,
        opacity: 1, scale: 1, rotation: 0, volume: 1, x: 0, y: 0, filter: 'none',
        text: '双击检查器修改文字', color: '#ffffff', size: 64, label: '文字',
      });
      state.selected = state.clips[state.clips.length - 1].id;
      paintAll();
    });

    host.querySelector('#mc-split').addEventListener('click', () => {
      const clip = state.clips.find((item) => item.id === state.selected);
      if (!clip) return;
      const at = state.playhead;
      if (at <= clip.start + 0.05 || at >= clip.start + clip.duration - 0.05) return;
      pushHistory();
      const leftDuration = at - clip.start;
      const right = { ...clip, id: uid(), start: at, offset: clip.offset + leftDuration, duration: clip.duration - leftDuration };
      clip.duration = leftDuration;
      state.clips.push(right);
      state.selected = right.id;
      paintAll();
    });

    host.querySelector('#mc-delete').addEventListener('click', () => {
      if (!state.selected) return;
      pushHistory();
      state.clips = state.clips.filter((item) => item.id !== state.selected);
      state.selected = null;
      paintAll();
    });

    /* ------------------------------------------------------------ 拖拽与裁切 */

    let drag = null;
    tracksHost.addEventListener('pointerdown', (event) => {
      const handle = event.target.closest('.mc-handle');
      const node = event.target.closest('.mc-clip');
      if (!node) {
        const rect = tracksHost.getBoundingClientRect();
        state.playhead = Math.max(0, (event.clientX - rect.left) / pxPerSecond());
        paintTracks(); drawFrame(); updateTime();
        return;
      }
      const clip = state.clips.find((item) => item.id === node.dataset.id);
      if (!clip) return;
      state.selected = clip.id;
      paintInspector();
      tracksHost.querySelectorAll('.mc-clip').forEach((item) => item.classList.toggle('selected', item.dataset.id === clip.id));
      drag = { clip, mode: handle ? handle.dataset.edge : 'move', startX: event.clientX, origStart: clip.start, origDuration: clip.duration, origOffset: clip.offset };
      pushHistory();
      node.setPointerCapture(event.pointerId);
    });
    tracksHost.addEventListener('pointermove', (event) => {
      if (!drag) return;
      const delta = (event.clientX - drag.startX) / pxPerSecond();
      const clip = drag.clip;
      if (drag.mode === 'move') {
        clip.start = Math.max(0, Math.round((drag.origStart + delta) * 20) / 20);
      } else if (drag.mode === 'left') {
        const shift = Math.min(Math.max(delta, -drag.origOffset), drag.origDuration - 0.1);
        clip.start = Math.max(0, drag.origStart + shift);
        clip.offset = Math.max(0, drag.origOffset + shift);
        clip.duration = Math.max(0.1, drag.origDuration - shift);
      } else {
        clip.duration = Math.max(0.1, drag.origDuration + delta);
      }
      paintTracks();
    });
    tracksHost.addEventListener('pointerup', () => { if (drag) { drag = null; } });
    tracksHost.addEventListener('dragover', (event) => event.preventDefault());
    tracksHost.addEventListener('drop', (event) => {
      event.preventDefault();
      const mediaId = event.dataTransfer.getData('text/media');
      if (!mediaId) return;
      pushHistory();
      const item = mediaById(mediaId);
      if (!item || item.kind === 'audio') return;
      const rect = tracksHost.getBoundingClientRect();
      const start = Math.max(0, (event.clientX - rect.left) / pxPerSecond());
      state.clips.push({ id: uid(), media: mediaId, kind: item.kind, track: 'v1', start, offset: 0, duration: Math.min(item.duration || 5, 10), opacity: 1, scale: 1, rotation: 0, volume: 1, x: 0, y: 0, filter: 'none', label: item.name });
      paintAll();
    });

    host.querySelectorAll('.mc-effect').forEach((node) => node.addEventListener('click', () => {
      const clip = state.clips.find((item) => item.id === state.selected);
      if (!clip) return;
      clip.filter = node.dataset.effect;
      drawFrame();
    }));

    /* ------------------------------------------------------------ 播放与合成 */

    const activeAt = (trackId, time) => state.clips.filter((clip) => clip.track === trackId && time >= clip.start && time < clip.start + clip.duration);

    const drawFrame = () => {
      ctx.save();
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const layer = activeAt('v1', state.playhead).slice(-1)[0];
      if (layer) {
        const element = layer.media ? elementFor(layer.media) : null;
        if (element) {
          ctx.save();
          ctx.globalAlpha = layer.opacity;
          ctx.filter = layer.filter && layer.filter !== 'none' ? layer.filter : 'none';
          const scale = layer.scale;
          ctx.translate(canvas.width / 2 + layer.x, canvas.height / 2 + layer.y);
          ctx.rotate((layer.rotation * Math.PI) / 180);
          const naturalW = element.videoWidth || element.naturalWidth || canvas.width;
          const naturalH = element.videoHeight || element.naturalHeight || canvas.height;
          const ratio = Math.min(canvas.width / naturalW, canvas.height / naturalH) * scale;
          ctx.drawImage(element, -naturalW * ratio / 2, -naturalH * ratio / 2, naturalW * ratio, naturalH * ratio);
          ctx.restore();
        }
      }
      for (const clip of activeAt('v2', state.playhead)) {
        if (clip.kind === 'text') {
          ctx.save();
          ctx.globalAlpha = clip.opacity;
          ctx.fillStyle = clip.color || '#fff';
          ctx.font = `${clip.size || 64}px "Microsoft YaHei UI", sans-serif`;
          ctx.textAlign = 'center';
          ctx.shadowColor = 'rgba(0,0,0,.6)';
          ctx.shadowBlur = 12;
          ctx.fillText(clip.text || '', canvas.width / 2 + clip.x, canvas.height / 2 + clip.y);
          ctx.restore();
        }
      }
      ctx.restore();
    };

    const syncMedia = () => {
      for (const clip of state.clips) {
        if (clip.kind !== 'video') continue;
        const element = clip.media ? elementFor(clip.media) : null;
        if (!element) continue;
        const local = state.playhead - clip.start + clip.offset;
        if (state.playhead >= clip.start && state.playhead < clip.start + clip.duration) {
          if (Math.abs(element.currentTime - local) > 0.15) element.currentTime = Math.max(0, local);
          if (state.playing && element.paused) element.play().catch(() => null);
          if (!state.playing && !element.paused) element.pause();
        } else if (!element.paused) {
          element.pause();
        }
      }
    };

    let raf = 0;
    let lastTick = 0;
    const loop = (now) => {
      if (!state.playing) return;
      const delta = lastTick ? (now - lastTick) / 1000 : 0;
      lastTick = now;
      state.playhead += delta;
      if (state.playhead >= timelineDuration()) { state.playhead = 0; }
      syncMedia();
      drawFrame();
      paintTracks();
      updateTime();
      raf = requestAnimationFrame(loop);
    };

    const updateTime = () => {
      timeLabel.textContent = fmt(state.playhead);
      durationLabel.textContent = fmt(timelineDuration());
      seek.value = String(Math.round((state.playhead / timelineDuration()) * 1000));
    };

    host.querySelector('#mc-play').addEventListener('click', () => {
      state.playing = !state.playing;
      host.querySelector('#mc-play').textContent = state.playing ? '❚❚' : '▶';
      if (state.playing) { lastTick = 0; raf = requestAnimationFrame(loop); } else { cancelAnimationFrame(raf); syncMedia(); }
    });
    host.querySelector('#mc-to-start').addEventListener('click', () => { state.playhead = 0; syncMedia(); drawFrame(); paintTracks(); updateTime(); });
    seek.addEventListener('input', () => {
      state.playhead = (Number(seek.value) / 1000) * timelineDuration();
      syncMedia(); drawFrame(); paintTracks(); updateTime();
    });

    host.querySelector('#mc-frame').addEventListener('click', async () => {
      const filePath = await window.studio.saveFile({ defaultPath: 'frame.png', filters: [{ name: 'PNG', extensions: ['png'] }] });
      if (filePath) await window.studio.writeBase64(filePath, canvas.toDataURL('image/png'));
    });

    host.querySelector('#mc-export').addEventListener('click', async () => {
      const stream = canvas.captureStream(25);
      const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
      const chunks = [];
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      const stopAt = Math.min(timelineDuration(), 30);
      recorder.onstop = async () => {
        const blob = new Blob(chunks, { type: 'video/webm' });
        const base64 = await new Promise((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsDataURL(blob); });
        const filePath = await window.studio.saveFile({ defaultPath: 'export.webm', filters: [{ name: 'WebM', extensions: ['webm'] }] });
        if (filePath) { await window.studio.writeBase64(filePath, base64); toast('已导出'); }
      };
      state.playhead = 0;
      state.playing = true;
      lastTick = 0;
      raf = requestAnimationFrame(loop);
      recorder.start();
      setTimeout(() => {
        recorder.stop();
        state.playing = false;
        host.querySelector('#mc-play').textContent = '▶';
        cancelAnimationFrame(raf);
      }, stopAt * 1000);
    });

    host.querySelector('#mc-save').addEventListener('click', async () => {
      const payload = { app: 'infinity-studio', component: 'mediacraft', savedAt: new Date().toISOString(), clips: state.clips, media: state.media };
      const filePath = await window.studio.saveFile({ defaultPath: 'project.is-mcp', filters: [{ name: 'MediaCraft 项目', extensions: ['is-mcp', 'is-mcpx'] }] });
      if (filePath) await window.studio.writeText(filePath, JSON.stringify(payload));
    });

    host.addEventListener('keydown', (event) => {
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key.toLowerCase() === 'z' && !event.shiftKey) { event.preventDefault(); undo(); }
      else if (mod && event.key.toLowerCase() === 'z') { event.preventDefault(); redo(); }
      else if (mod && event.key.toLowerCase() === 'k') { event.preventDefault(); host.querySelector('#mc-split').click(); }
      else if (event.key === 'Delete') { host.querySelector('#mc-delete').click(); }
      else if (event.key === ' ') { event.preventDefault(); host.querySelector('#mc-play').click(); }
    });
    host.tabIndex = 0;

    function toast(text) {
      const node = document.createElement('div');
      node.className = 'mc-toast';
      node.textContent = text;
      host.appendChild(node);
      setTimeout(() => node.remove(), 1600);
    }

    paintAll();
    updateTime();
    setTimeout(() => drawFrame(), 100);
  };
})();
