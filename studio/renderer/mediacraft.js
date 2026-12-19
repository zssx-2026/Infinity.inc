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
          <span class="mc-sep"></span>
          <button id="mc-srt-import" title="导入 SRT 字幕">导入字幕</button>
          <button id="mc-srt-export" title="导出 SRT 字幕">导出字幕</button>
          <span class="mc-spacer"></span>
          <label class="mc-res">导出分辨率 <select id="mc-res">
            <option value="640x360">640×360</option>
            <option value="960x540" selected>960×540</option>
            <option value="1280x720">1280×720</option>
            <option value="1920x1080">1920×1080</option>
          </select></label>
          <span class="mc-meta" id="mc-meta">25 fps · 1920×1080</span>
          <button id="mc-open">打开项目</button>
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
              <select id="mc-speed" title="播放速度">
                <option value="0.5">0.5×</option>
                <option value="1" selected>1×</option>
                <option value="1.5">1.5×</option>
                <option value="2">2×</option>
              </select>
              <input type="range" id="mc-seek" min="0" max="1000" value="0">
              <span class="mc-time" id="mc-duration">00:00.00</span>
              <button id="mc-frame">导出当前帧</button>
              <label class="mc-snap-toggle"><input type="checkbox" id="mc-snap" checked> 吸附</label>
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
      selectedIds: [],
      clipboard: [],
      playhead: 0,
      playing: false,
      zoom: 1,
      snap: true,
      speed: 1,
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
        video.muted = false;
        video.volume = 1;
        video.playsInline = true;
        video.preload = 'auto';
        return video;
      }
      if (item.kind === 'audio') {
        const audio = document.createElement('audio');
        audio.src = item.url;
        audio.preload = 'auto';
        return audio;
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
      const pps = pxPerSecond();
      const candidates = [0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120];
      const step = candidates.find((value) => value * pps >= 78) || 120;
      const label = (time) => (step >= 1
        ? `${String(Math.floor(time / 60)).padStart(2, '0')}:${String(Math.floor(time % 60)).padStart(2, '0')}`
        : fmt(time));
      for (let t = 0; t <= total; t += step) {
        const mark = document.createElement('span');
        mark.className = 'mc-tick';
        mark.style.left = `${t * pps}px`;
        mark.textContent = label(t);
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
        const muted = trackMuted().has(track.id);
        lane.innerHTML = `<span class="mc-lane-label">${track.label}</span><button class="mc-lane-mute${muted ? ' on' : ''}" data-track-mute="${track.id}" title="${muted ? '取消静音' : '静音轨道'}">${muted ? '🔇' : '🔊'}</button>`;
        for (const clip of state.clips.filter((item) => item.track === track.id)) {
          const node = document.createElement('div');
          node.className = `mc-clip ${(state.selectedIds || []).includes(clip.id) ? 'selected' : ''} ${clip.kind}`;
          node.style.left = `${clip.start * pxPerSecond()}px`;
          node.style.width = `${Math.max(12, clip.duration * pxPerSecond())}px`;
          node.dataset.id = clip.id;
          node.innerHTML = `${clip.kind === 'audio' ? '<canvas class="mc-wave" data-wave="' + clip.id + '"></canvas>' : ''}
            <span class="mc-clip-name">${clip.label || clip.kind}</span>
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
      tracksHost.querySelectorAll('[data-wave]').forEach((canvasEl) => {
        const clip = state.clips.find((item) => item.id === canvasEl.dataset.wave);
        if (!clip) return;
        const media = mediaById(clip.media);
        if (!media || !media.peaks) return;
        const width = Math.max(12, Math.round(clip.duration * pxPerSecond()));
        const height = 34;
        canvasEl.width = width;
        canvasEl.height = height;
        const wctx = canvasEl.getContext('2d');
        const total = media.peaks.length;
        const perSecond = total / Math.max(0.01, media.duration || 1);
        const startIndex = Math.floor((clip.offset || 0) * perSecond);
        const span = Math.max(1, Math.round(clip.duration * perSecond));
        wctx.clearRect(0, 0, width, height);
        wctx.fillStyle = 'rgba(143,163,255,.85)';
        for (let x = 0; x < width; x += 1) {
          const index = startIndex + Math.round((x / width) * span);
          const peak = media.peaks[Math.min(total - 1, Math.max(0, index))] || 0;
          const bar = Math.max(1, peak * (height - 4));
          wctx.fillRect(x, (height - bar) / 2, 1, bar);
        }
      });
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
        ${clip.kind === 'audio' ? `<label class="mc-field"><span>音频淡入 ${(clip.audioFadeIn || 0).toFixed(2)}s</span><input type="range" id="f-audio-in" min="0" max="300" value="${Math.round((clip.audioFadeIn || 0) * 100)}"></label>
        <label class="mc-field"><span>音频淡出 ${(clip.audioFadeOut || 0).toFixed(2)}s</span><input type="range" id="f-audio-out" min="0" max="300" value="${Math.round((clip.audioFadeOut || 0) * 100)}"></label>` : ''}
        ${clip.kind === 'text' ? `<label class="mc-field"><span>文字</span><input id="f-text" value="${(clip.text || '').replace(/"/g, '&quot;')}"></label>
          <label class="mc-field"><span>颜色</span><input type="color" id="f-color" value="${clip.color || '#ffffff'}"></label>
          <label class="mc-field"><span>字号 ${clip.size || 64}px</span><input type="range" id="f-size" min="16" max="180" value="${clip.size || 64}"></label>` : ''}
        <label class="mc-field"><span>转场类型</span><select id="f-transition">
          <option value="none">无</option>
          <option value="fade">淡化</option>
          <option value="dissolve">溶解</option>
          <option value="wipe-left">从左擦除</option>
          <option value="wipe-right">从右擦除</option>
          <option value="wipe-up">从下擦除</option>
          <option value="wipe-down">从上擦除</option>
          <option value="slide-left">左滑入</option>
          <option value="slide-right">右滑入</option>
          <option value="zoom-in">放大进入</option>
          <option value="zoom-out">缩小进入</option>
          <option value="blinds">百叶窗</option>
        </select></label>
        <label class="mc-field"><span>转场时长 ${(clip.transitionDur || 0.4).toFixed(2)}s</span><input type="range" id="f-transition-dur" min="3" max="200" value="${Math.round((clip.transitionDur || 0.4) * 100)}"></label>
        <label class="mc-field"><span>淡入 ${(clip.fadeIn || 0).toFixed(2)}s</span><input type="range" id="f-fade-in" min="0" max="300" value="${Math.round((clip.fadeIn || 0) * 100)}"></label>
        <label class="mc-field"><span>淡出 ${(clip.fadeOut || 0).toFixed(2)}s</span><input type="range" id="f-fade-out" min="0" max="300" value="${Math.round((clip.fadeOut || 0) * 100)}"></label>
        <label class="mc-field"><span>关键帧插值</span><select id="f-easing">
          <option value="linear">线性</option>
          <option value="easeIn">缓入</option>
          <option value="easeOut">缓出</option>
          <option value="easeInOut">缓入缓出</option>
          <option value="hold">保持（跳变）</option>
        </select></label>
        <div class="mc-insp-actions"><button id="f-key">打关键帧</button><button id="f-key-clear">清除</button><span class="mc-insp-sub" id="f-keys">${(clip.keys || []).length} 个关键帧</span></div>
        <div class="mc-keys" id="f-key-list">${(clip.keys || []).map((key, index) => `<span class="mc-key-chip" data-key="${index}">${fmt(key.at)}</span>`).join('')}</div>
      </div>`;
      const bind = (id, handler) => { const node = inspector.querySelector(id); if (node) node.addEventListener('input', handler); };
      bind('#f-in', (event) => { clip.offset = Math.max(0, Number(event.target.value) || 0); paintTracks(); });
      bind('#f-dur', (event) => { clip.duration = Math.max(0.1, Number(event.target.value) || 0.1); paintTracks(); });
      bind('#f-opacity', (event) => { clip.opacity = Number(event.target.value) / 100; });
      bind('#f-scale', (event) => { clip.scale = Number(event.target.value) / 100; });
      bind('#f-rot', (event) => { clip.rotation = Number(event.target.value); });
      bind('#f-vol', (event) => { clip.volume = Number(event.target.value) / 100; });
      bind('#f-audio-in', (event) => {
        clip.audioFadeIn = Number(event.target.value) / 100;
        event.target.parentElement.querySelector('span').textContent = '音频淡入 ' + clip.audioFadeIn.toFixed(2) + 's';
        syncMedia();
      });
      bind('#f-audio-out', (event) => {
        clip.audioFadeOut = Number(event.target.value) / 100;
        event.target.parentElement.querySelector('span').textContent = '音频淡出 ' + clip.audioFadeOut.toFixed(2) + 's';
        syncMedia();
      });
      const easingEl = inspector.querySelector('#f-easing');
      if (easingEl) {
        easingEl.value = clip.easing || 'linear';
        easingEl.addEventListener('change', (event) => {
          clip.easing = event.target.value;
          drawFrame();
          toast(`关键帧插值：${event.target.selectedOptions[0].textContent}`);
        });
      }
      const transitionEl = inspector.querySelector('#f-transition');
      if (transitionEl) {
        transitionEl.value = clip.transition || 'none';
        transitionEl.addEventListener('change', (event) => {
          clip.transition = event.target.value;
          if (clip.transition !== 'none' && !clip.transitionDur) clip.transitionDur = 0.4;
          if (clip.transition !== 'none' && !clip.fadeIn) { clip.fadeIn = clip.transitionDur; clip.fadeOut = clip.transitionDur; }
          drawFrame();
          toast(clip.transition === 'none' ? '已移除转场' : `已应用${transitionLabel(clip.transition)} · ${clip.transitionDur.toFixed(2)}s`);
        });
      }
      bind('#f-transition-dur', (event) => {
        clip.transitionDur = Number(event.target.value) / 100;
        event.target.parentElement.querySelector('span').textContent = `转场时长 ${clip.transitionDur.toFixed(2)}s`;
        drawFrame();
      });
      bind('#f-fade-in', (event) => {
        clip.fadeIn = Number(event.target.value) / 100;
        event.target.parentElement.querySelector('span').textContent = `淡入 ${clip.fadeIn.toFixed(2)}s`;
        drawFrame();
      });
      bind('#f-fade-out', (event) => {
        clip.fadeOut = Number(event.target.value) / 100;
        event.target.parentElement.querySelector('span').textContent = `淡出 ${clip.fadeOut.toFixed(2)}s`;
        drawFrame();
      });
      if (clip.kind === 'text') {
        bind('#f-text', (event) => { clip.text = event.target.value; });
        bind('#f-color', (event) => { clip.color = event.target.value; });
        bind('#f-size', (event) => { clip.size = Number(event.target.value); });
      }
      inspector.querySelector('#f-key').addEventListener('click', () => {
        clip.keys = clip.keys || [];
        clip.keys.push({ at: Math.round(state.playhead * 100) / 100, opacity: clip.opacity, scale: clip.scale, x: clip.x, y: clip.y });
        clip.keys.sort((a, b) => a.at - b.at);
        paintInspector();
        drawFrame();
        toast('已打关键帧');
      });
      const clearKeys = inspector.querySelector('#f-key-clear');
      if (clearKeys) clearKeys.addEventListener('click', () => {
        clip.keys = [];
        paintInspector();
        drawFrame();
        toast('已清除关键帧');
      });
      inspector.querySelectorAll('[data-key]').forEach((node) => node.addEventListener('click', () => {
        const key = (clip.keys || [])[Number(node.dataset.key)];
        if (!key) return;
        state.playhead = key.at;
        drawFrame();
        paintTracks();
        updateTime();
      }));
    };

    const paintAll = () => { paintRuler(); paintTracks(); paintPool(); paintInspector(); drawFrame(); };

    /* ------------------------------------------------------------ 片段操作 */

    const addMediaClip = (mediaId) => {
      const item = mediaById(mediaId);
      if (!item) return;
      pushHistory();
      const trackId = item.kind === 'audio' ? 'a1' : 'v1';
      state.clips.push({
        id: uid(), media: mediaId, kind: item.kind, track: trackId,
        start: state.playhead, offset: 0, duration: Math.min(item.duration || 5, 10),
        opacity: 1, scale: 1, rotation: 0, volume: 1, x: 0, y: 0, filter: 'none',
        fadeIn: 0, fadeOut: 0, label: item.name,
      });
      state.selected = state.clips[state.clips.length - 1].id;
      state.selectedIds = [state.selected];
      paintAll();
    };

    const importMedia = async (filePath) => {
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
      if (kind === 'audio' || kind === 'video') {
        const element = elementFor(item.id);
        element.addEventListener('loadedmetadata', () => {
          drawFrame();
        }, { once: true });
        if (kind === 'audio') {
          try {
            const binary = atob(base64);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
            const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
            audioCtx.decodeAudioData(bytes.buffer.slice(0)).then((buffer) => {
              const channel = buffer.getChannelData(0);
              const buckets = 1200;
              const step = Math.max(1, Math.floor(channel.length / buckets));
              const peaks = new Array(buckets).fill(0);
              for (let b = 0; b < buckets; b += 1) {
                let max = 0;
                for (let i = b * step; i < Math.min(channel.length, (b + 1) * step); i += 1) {
                  const value = Math.abs(channel[i]);
                  if (value > max) max = value;
                }
                peaks[b] = max;
              }
              item.peaks = peaks;
              item.duration = buffer.duration;
              paintAll();
            }).catch(() => null);
          } catch { /* 忽略解码失败 */ }
        }
      }
      paintPool();
      if (kind !== 'audio') addMediaClip(item.id);
    };

    host.querySelector('#mc-import').addEventListener('click', async () => {
      const filePath = await openFileDialog({ filters: [{ name: '媒体', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'mp4', 'webm', 'mov', 'mp3', 'wav', 'ogg', 'm4a'] }] });
      await importMedia(filePath);
    });

    const dropMedia = async (event) => {
      const files = Array.from((event.dataTransfer && event.dataTransfer.files) || []);
      const paths = files.map((file) => file.path).filter(Boolean);
      if (!paths.length) return;
      event.preventDefault();
      let media = 0;
      let captions = 0;
      for (const filePath of paths) {
        if (/\.(srt|vtt)$/i.test(filePath)) { await importSrt(filePath); captions += 1; }
        else { await importMedia(filePath); media += 1; }
      }
      if (media && captions) toast(`已导入 ${media} 个媒体文件与 ${captions} 份字幕`);
      else if (captions) toast(`已导入 ${captions} 份字幕`);
      else toast(`已导入 ${media} 个文件`);
    };
    poolHost.addEventListener('dragover', (event) => event.preventDefault());
    poolHost.addEventListener('drop', dropMedia);
    const stageHost = host.querySelector('.mc-stage');
    if (stageHost) {
      stageHost.addEventListener('dragover', (event) => event.preventDefault());
      stageHost.addEventListener('drop', dropMedia);
    }

    host.querySelector('#mc-text').addEventListener('click', () => {
      pushHistory();
      state.clips.push({
        id: uid(), kind: 'text', track: 'v2', start: state.playhead, offset: 0, duration: 4,
        opacity: 1, scale: 1, rotation: 0, volume: 1, x: 0, y: 0, filter: 'none',
        text: '双击检查器修改文字', color: '#ffffff', size: 64, label: '文字',
      });
      state.selected = state.clips[state.clips.length - 1].id;
      state.selectedIds = [state.selected];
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
      state.selectedIds = [right.id];
      paintAll();
    });

    host.querySelector('#mc-delete').addEventListener('click', () => {
      const ids = (state.selectedIds && state.selectedIds.length) ? state.selectedIds : (state.selected ? [state.selected] : []);
      if (!ids.length) return;
      pushHistory();
      state.clips = state.clips.filter((item) => !ids.includes(item.id));
      state.selected = null;
      state.selectedIds = [];
      paintAll();
    });

    /* ------------------------------------------------------------ 复制粘贴与多选 */

    const selectOnly = (id) => {
      state.selected = id;
      state.selectedIds = id ? [id] : [];
    };

    const copyClips = () => {
      const ids = state.selectedIds && state.selectedIds.length ? state.selectedIds : (state.selected ? [state.selected] : []);
      if (!ids.length) return;
      const picked = state.clips.filter((clip) => ids.includes(clip.id)).sort((a, b) => a.start - b.start);
      const base = Math.min(...picked.map((clip) => clip.start));
      state.clipboard = picked.map((clip) => ({ ...clip, start: clip.start - base }));
      toast(`已复制 ${picked.length} 个片段`);
    };

    const pasteClips = () => {
      if (!state.clipboard.length) return;
      pushHistory();
      const created = state.clipboard.map((clip) => ({ ...clip, id: uid(), start: state.playhead + clip.start }));
      state.clips.push(...created);
      state.selectedIds = created.map((clip) => clip.id);
      state.selected = created[0].id;
      paintAll();
      toast(`已粘贴 ${created.length} 个片段`);
    };

    const selectAllClips = () => {
      state.selectedIds = state.clips.map((clip) => clip.id);
      state.selected = state.selectedIds[0] || null;
      paintTracks();
      paintInspector();
    };

    const duplicateSelection = () => {
      copyClips();
      state.playhead = state.playhead + 0.5;
      pasteClips();
    };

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
      if (event.shiftKey) {
        const set = new Set(state.selectedIds || []);
        if (set.has(clip.id)) set.delete(clip.id); else set.add(clip.id);
        state.selectedIds = [...set];
        state.selected = state.selectedIds[state.selectedIds.length - 1] || null;
      } else if (!(state.selectedIds || []).includes(clip.id)) {
        selectOnly(clip.id);
      }
      paintInspector();
      tracksHost.querySelectorAll('.mc-clip').forEach((item) => item.classList.toggle('selected', (state.selectedIds || []).includes(item.dataset.id)));
      drag = { clip, mode: handle ? handle.dataset.edge : 'move', startX: event.clientX, origStart: clip.start, origDuration: clip.duration, origOffset: clip.offset };
      pushHistory();
      try { tracksHost.setPointerCapture(event.pointerId); } catch { /* 合成事件无捕获 */ }
    });
    const snapTargets = (clip) => {
      const values = [0, state.playhead];
      for (const other of state.clips) {
        if (other.id === clip.id) continue;
        values.push(other.start, other.start + other.duration);
      }
      return values;
    };

    const snapValue = (value, clip, tolerance) => {
      if (state.snap === false) return value;
      let best = value;
      let bestDistance = tolerance;
      for (const target of snapTargets(clip)) {
        const distance = Math.abs(value - target);
        if (distance < bestDistance) { bestDistance = distance; best = target; }
      }
      return best;
    };

    tracksHost.addEventListener('pointermove', (event) => {
      if (!drag) return;
      const delta = (event.clientX - drag.startX) / pxPerSecond();
      const clip = drag.clip;
      const tolerance = 8 / pxPerSecond();
      if (drag.mode === 'move') {
        const raw = drag.origStart + delta;
        const snappedStart = snapValue(raw, clip, tolerance);
        const snappedEnd = snapValue(raw + drag.origDuration, clip, tolerance) - drag.origDuration;
        clip.start = Math.max(0, Math.round((Math.abs(snappedStart - raw) <= Math.abs(snappedEnd - raw) ? snappedStart : snappedEnd) * 20) / 20);
      } else if (drag.mode === 'left') {
        const shift = Math.min(Math.max(delta, -drag.origOffset), drag.origDuration - 0.1);
        clip.start = Math.max(0, drag.origStart + shift);
        clip.offset = Math.max(0, drag.origOffset + shift);
        clip.duration = Math.max(0.1, drag.origDuration - shift);
      } else {
        const rawEnd = drag.origStart + drag.origDuration + delta;
        const snapped = snapValue(rawEnd, clip, tolerance);
        clip.duration = Math.max(0.1, snapped - clip.start);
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
      if (!item) return;
      const rect = tracksHost.getBoundingClientRect();
      const start = Math.max(0, (event.clientX - rect.left) / pxPerSecond());
      state.clips.push({ id: uid(), media: mediaId, kind: item.kind, track: item.kind === 'audio' ? 'a1' : 'v1', start, offset: 0, duration: Math.min(item.duration || 5, 10), opacity: 1, scale: 1, rotation: 0, volume: 1, x: 0, y: 0, filter: 'none', fadeIn: 0, fadeOut: 0, label: item.name });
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

    const EASINGS = {
      linear: (t) => t,
      easeIn: (t) => t * t,
      easeOut: (t) => 1 - (1 - t) * (1 - t),
      easeInOut: (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
      hold: () => 0,
    };
    const easingOf = (clip) => EASINGS[clip.easing] || EASINGS.linear;

    const keysAt = (clip, time) => {
      const keys = (clip.keys || []).filter((key) => Number.isFinite(key.at)).sort((a, b) => a.at - b.at);
      if (!keys.length) return null;
      if (time <= keys[0].at) return keys[0];
      if (time >= keys[keys.length - 1].at) return keys[keys.length - 1];
      for (let i = 1; i < keys.length; i += 1) {
        if (time > keys[i].at) continue;
        const a = keys[i - 1];
        const b = keys[i];
        const span = Math.max(0.0001, b.at - a.at);
        const t = easingOf(clip)(Math.max(0, Math.min(1, (time - a.at) / span)));
        return {
          opacity: a.opacity + (b.opacity - a.opacity) * t,
          scale: a.scale + (b.scale - a.scale) * t,
          x: a.x + (b.x - a.x) * t,
          y: a.y + (b.y - a.y) * t,
        };
      }
      return keys[keys.length - 1];
    };

    const TRANSITION_LABELS = {
      none: '无', fade: '淡化', dissolve: '溶解', 'wipe-left': '左擦除', 'wipe-right': '右擦除',
      'wipe-up': '下擦除', 'wipe-down': '上擦除', 'slide-left': '左滑入', 'slide-right': '右滑入',
      'zoom-in': '放大进入', 'zoom-out': '缩小进入', blinds: '百叶窗',
    };
    const transitionLabel = (kind) => TRANSITION_LABELS[kind] || kind;

    const transitionProgress = (layer, local) => {
      const kind = layer.transition && layer.transition !== 'none' ? layer.transition : null;
      if (!kind) return { kind: null, progress: 1, exit: false };
      const dur = Math.max(0.05, layer.transitionDur || 0.4);
      if (local < dur) return { kind, progress: Math.max(0, local / dur), exit: false };
      const remaining = layer.duration - local;
      if (remaining < dur) return { kind, progress: Math.max(0, remaining / dur), exit: true };
      return { kind: null, progress: 1, exit: false };
    };

    const applyTransition = (context, kind, progress, width, height) => {
      const p = Math.max(0, Math.min(1, progress));
      if (kind === 'fade' || kind === 'dissolve') {
        context.globalAlpha *= p;
        return;
      }
      if (kind === 'wipe-left') { context.beginPath(); context.rect(0, 0, width * p, height); context.clip(); return; }
      if (kind === 'wipe-right') { context.beginPath(); context.rect(width * (1 - p), 0, width * p, height); context.clip(); return; }
      if (kind === 'wipe-down') { context.beginPath(); context.rect(0, 0, width, height * p); context.clip(); return; }
      if (kind === 'wipe-up') { context.beginPath(); context.rect(0, height * (1 - p), width, height * p); context.clip(); return; }
      if (kind === 'slide-left') { context.translate(-width * (1 - p), 0); return; }
      if (kind === 'slide-right') { context.translate(width * (1 - p), 0); return; }
      if (kind === 'zoom-in') { context.globalAlpha *= p; const factor = 0.7 + 0.3 * p; context.translate(width / 2, height / 2); context.scale(factor, factor); context.translate(-width / 2, -height / 2); return; }
      if (kind === 'zoom-out') { context.globalAlpha *= p; const factor = 1.3 - 0.3 * p; context.translate(width / 2, height / 2); context.scale(factor, factor); context.translate(-width / 2, -height / 2); return; }
      if (kind === 'blinds') {
        context.beginPath();
        const bands = 10;
        const bandHeight = height / bands;
        for (let index = 0; index < bands; index += 1) {
          context.rect(0, index * bandHeight, width, bandHeight * p);
        }
        context.clip();
      }
    };

    const drawFrame = () => {
      ctx.save();
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const v1Layers = activeAt('v1', state.playhead);
      for (const layer of v1Layers) {
        const element = layer.media ? elementFor(layer.media) : null;
        if (element) {
          const local = state.playhead - layer.start;
          const fadeIn = layer.fadeIn ? Math.min(1, local / layer.fadeIn) : 1;
          const fadeOut = layer.fadeOut ? Math.min(1, (layer.duration - local) / layer.fadeOut) : 1;
          const keyed = keysAt(layer, state.playhead);
          const opacity = keyed ? keyed.opacity : layer.opacity;
          const scaleValue = keyed ? keyed.scale : layer.scale;
          const offsetX = keyed ? keyed.x : layer.x;
          const offsetY = keyed ? keyed.y : layer.y;
          const transition = transitionProgress(layer, local);
          ctx.save();
          ctx.globalAlpha = opacity * Math.max(0, Math.min(1, fadeIn, fadeOut));
          applyTransition(ctx, transition.kind, transition.progress, canvas.width, canvas.height);
          ctx.filter = layer.filter && layer.filter !== 'none' ? layer.filter : 'none';
          const scale = scaleValue;
          ctx.translate(canvas.width / 2 + offsetX, canvas.height / 2 + offsetY);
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
          const localText = state.playhead - clip.start;
          const fi = clip.fadeIn ? Math.min(1, localText / clip.fadeIn) : 1;
          const fo = clip.fadeOut ? Math.min(1, (clip.duration - localText) / clip.fadeOut) : 1;
          const keyedText = keysAt(clip, state.playhead);
          const textTransition = transitionProgress(clip, localText);
          ctx.save();
          ctx.globalAlpha = (keyedText ? keyedText.opacity : clip.opacity) * Math.max(0, Math.min(1, fi, fo));
          applyTransition(ctx, textTransition.kind, textTransition.progress, canvas.width, canvas.height);
          ctx.fillStyle = clip.color || '#fff';
          ctx.font = `${Math.max(8, (clip.size || 64) * (keyedText ? keyedText.scale : clip.scale || 1))}px "Microsoft YaHei UI", sans-serif`;
          ctx.textAlign = 'center';
          ctx.shadowColor = 'rgba(0,0,0,.6)';
          ctx.shadowBlur = 12;
          ctx.fillText(clip.text || '', canvas.width / 2 + (keyedText ? keyedText.x : clip.x), canvas.height / 2 + (keyedText ? keyedText.y : clip.y));
          ctx.restore();
        }
      }
      ctx.restore();
    };

    /* 音频淡入淡出：把片段的入点/出点包络算成 0..1 增益，播放与导出共用。 */
    const audioGain = (clip, time) => {
      const base = Math.max(0, Math.min(1, clip.volume == null ? 1 : clip.volume));
      if (!clip.audioFadeIn && !clip.audioFadeOut) return base;
      const local = time - clip.start;
      const fadeIn = clip.audioFadeIn ? Math.min(1, Math.max(0, local / clip.audioFadeIn)) : 1;
      const remaining = clip.duration - local;
      const fadeOut = clip.audioFadeOut ? Math.min(1, Math.max(0, remaining / clip.audioFadeOut)) : 1;
      return base * Math.min(fadeIn, fadeOut);
    };

    const syncMedia = () => {
      for (const clip of state.clips) {
        if (clip.kind !== 'video' && clip.kind !== 'audio') continue;
        const element = clip.media ? elementFor(clip.media) : null;
        if (!element) continue;
        const local = state.playhead - clip.start + clip.offset;
        const inside = state.playhead >= clip.start && state.playhead < clip.start + clip.duration;
        if (inside) {
          if (Math.abs(element.currentTime - local) > 0.15) element.currentTime = Math.max(0, local);
          element.volume = audioGain(clip, state.playhead);
          if (state.playing && element.paused) element.play().catch(() => null);
          if (!state.playing && !element.paused) element.pause();
        } else if (!element.paused) {
          element.pause();
        }
      }
    };

    const openClipMenu = (event, clip) => {
      host.querySelectorAll('.mc-ctx').forEach((node) => node.remove());
      const menu = document.createElement('div');
      menu.className = 'mc-ctx';
      menu.style.left = event.clientX + 'px';
      menu.style.top = event.clientY + 'px';
      menu.innerHTML = `
        <div class="mc-ctx-item" data-act="split">在播放头分割</div>
        <div class="mc-ctx-item" data-act="duplicate">复制片段</div>
        <div class="mc-ctx-item" data-act="mute">${clip.muted ? '取消静音' : '静音'}</div>
        <div class="mc-ctx-item danger" data-act="delete">删除片段</div>`;
      document.body.appendChild(menu);
      const close = () => menu.remove();
      setTimeout(() => document.addEventListener('mousedown', close, { once: true }), 0);
      menu.querySelectorAll('[data-act]').forEach((node) => node.addEventListener('click', () => {
        const act = node.dataset.act;
        menu.remove();
        if (act === 'split') {
          splitAtPlayhead(clip);
          return;
        }
        if (act === 'duplicate') {
          const copy = { ...clip, id: uid(), start: clip.start + clip.duration, keys: (clip.keys || []).map((key) => ({ ...key, at: key.at + clip.duration })) };
          state.clips.push(copy);
          state.selected = [copy.id];
          paintTracks();
          toast('已复制片段');
          return;
        }
        if (act === 'mute') {
          clip.muted = !clip.muted;
          const element = clip.media ? elementFor(clip.media) : null;
          if (element) element.muted = Boolean(clip.muted);
          drawFrame();
          paintTracks();
          toast(clip.muted ? '已静音' : '已取消静音');
          return;
        }
        if (act === 'delete') {
          state.clips = state.clips.filter((item) => item.id !== clip.id);
          state.selected = [];
          paintTracks();
          drawFrame();
          toast('已删除片段');
        }
      }));
    };

    const splitAtPlayhead = (clip) => {
      const local = state.playhead;
      if (local <= clip.start + 0.05 || local >= clip.start + clip.duration - 0.05) { toast('播放头不在片段内部', 'bad'); return; }
      const leftDuration = local - clip.start;
      const right = {
        ...clip,
        id: uid(),
        start: local,
        duration: clip.duration - leftDuration,
        offset: (clip.offset || 0) + leftDuration * (clip.speed || 1),
        keys: (clip.keys || []).filter((key) => key.at >= local).map((key) => ({ ...key, at: key.at - local })),
      };
      clip.duration = leftDuration;
      clip.keys = (clip.keys || []).filter((key) => key.at < local);
      state.clips.push(right);
      state.selected = [clip.id, right.id];
      paintTracks();
      drawFrame();
      toast('已在播放头分割');
    };

    let raf = 0;
    let lastTick = 0;
    const loop = (now) => {
      if (!state.playing) return;
      const delta = (lastTick ? (now - lastTick) / 1000 : 0) * (state.speed || 1);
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

    host.querySelector('#mc-snap').addEventListener('change', (event) => {
      state.snap = event.target.checked;
    });

    const timelineEl = host.querySelector('.mc-timeline');
      const trackMuted = () => {
      const muted = localStorage.getItem('studio.mc.mutedTracks');
      return new Set(muted ? muted.split(',') : []);
    };
    const setTrackMuted = (track, muted) => {
      const set = trackMuted();
      if (muted) set.add(track); else set.delete(track);
      localStorage.setItem('studio.mc.mutedTracks', [...set].join(','));
      for (const clip of state.clips) {
        if (clip.track !== track) continue;
        const element = clip.media ? elementFor(clip.media) : null;
        if (element) element.muted = muted || Boolean(clip.muted);
      }
      drawFrame();
      paintTracks();
      toast(muted ? `已静音 ${track.toUpperCase()} 轨` : `已取消静音 ${track.toUpperCase()} 轨`);
    };
    host.querySelectorAll('[data-track-mute]').forEach((node) => node.addEventListener('click', (event) => {
      event.stopPropagation();
      const track = node.dataset.trackMute;
      setTrackMuted(track, !trackMuted().has(track));
    }));

    /* 预览画面里直接拖动选中片段，改变它的位置偏移 */
    canvas.addEventListener('pointerdown', (event) => {
      const selectedId = (state.selected || [])[0] || (state.selectedIds || [])[0];
      const clip = state.clips.find((item) => item.id === selectedId);
      if (!clip || (clip.kind === 'text' && !clip.kind)) return;
      const bounds = canvas.getBoundingClientRect();
      const start = { x: event.clientX, y: event.clientY };
      const origin = { x: clip.x || 0, y: clip.y || 0 };
      canvas.setPointerCapture(event.pointerId);
      const onMove = (moveEvent) => {
        const scaleX = canvas.width / bounds.width;
        const scaleY = canvas.height / bounds.height;
        clip.x = origin.x + (moveEvent.clientX - start.x) * scaleX;
        clip.y = origin.y + (moveEvent.clientY - start.y) * scaleY;
        drawFrame();
      };
      const onUp = () => {
        canvas.removeEventListener('pointermove', onMove);
        canvas.removeEventListener('pointerup', onUp);
        toast('位置已更新');
      };
      canvas.addEventListener('pointermove', onMove);
      canvas.addEventListener('pointerup', onUp, { once: true });
    });

    timelineEl.addEventListener('contextmenu', (event) => {
        const clipEl = event.target.closest ? event.target.closest('[data-clip]') : null;
        if (!clipEl) return;
        event.preventDefault();
        const clip = state.clips.find((item) => item.id === clipEl.dataset.clip);
        if (!clip) return;
        state.selected = [clip.id];
        paintTracks();
        openClipMenu(event, clip);
      });

      timelineEl.addEventListener('wheel', (event) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      state.zoom = Math.max(0.25, Math.min(8, state.zoom * (event.deltaY > 0 ? 0.9 : 1.1)));
      paintRuler();
      paintTracks();
    }, { passive: false });

    host.querySelector('#mc-speed').addEventListener('change', (event) => {
      state.speed = Number(event.target.value) || 1;
    });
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
      const filePath = await saveFileDialog({ defaultPath: 'frame.png', filters: [{ name: 'PNG', extensions: ['png'] }] });
      if (filePath) await window.studio.writeBase64(filePath, canvas.toDataURL('image/png'));
    });

    host.querySelector('#mc-res').addEventListener('change', (event) => {
      const [width, height] = event.target.value.split('x').map(Number);
      canvas.width = width;
      canvas.height = height;
      host.querySelector('#mc-meta').textContent = `25 fps · ${width}×${height}`;
      drawFrame();
    });

    host.querySelector('#mc-export').addEventListener('click', async () => {
      const videoStream = canvas.captureStream(25);
      let mixed = videoStream;
      try {
        const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
        const destination = audioCtx.createMediaStreamDestination();
        let hasAudio = false;
        for (const clip of state.clips) {
          if (clip.kind !== 'audio' && clip.kind !== 'video') continue;
          const element = clip.media ? elementFor(clip.media) : null;
          if (!element) continue;
          if (!element.__mcSource) {
            element.__mcSource = audioCtx.createMediaElementSource(element);
            element.__mcSource.connect(audioCtx.destination);
          }
          element.__mcSource.connect(destination);
          hasAudio = true;
        }
        if (hasAudio) mixed = new MediaStream([...videoStream.getVideoTracks(), ...destination.stream.getAudioTracks()]);
      } catch { /* 无音频时仅录画面 */ }
      const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus') ? 'video/webm;codecs=vp9,opus' : 'video/webm';
      const recorder = new MediaRecorder(mixed, { mimeType: mime });
      const chunks = [];
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      const stopAt = Math.min(timelineDuration(), 30);
      recorder.onstop = async () => {
        const blob = new Blob(chunks, { type: 'video/webm' });
        const base64 = await new Promise((resolve) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.readAsDataURL(blob); });
        const filePath = await saveFileDialog({ defaultPath: 'export.webm', filters: [{ name: 'WebM', extensions: ['webm'] }] });
        if (filePath) { await window.studio.writeBase64(filePath, base64); toast('已导出'); }
      };
      state.playhead = 0;
      state.playing = true;
      lastTick = 0;
      raf = requestAnimationFrame(loop);
      recorder.start();
      const exportTarget = Math.min(timelineDuration(), 30);
      const exportLabel = host.querySelector('#mc-export');
      const originalLabel = exportLabel.textContent;
      const progressTimer = setInterval(() => {
        const percent = Math.min(100, Math.round((state.playhead / Math.max(0.1, exportTarget)) * 100));
        exportLabel.textContent = `导出中 ${percent}%`;
      }, 200);
      setTimeout(() => {
        clearInterval(progressTimer);
        exportLabel.textContent = originalLabel;
        recorder.stop();
        state.playing = false;
        host.querySelector('#mc-play').textContent = '▶';
        cancelAnimationFrame(raf);
      }, stopAt * 1000);
    });

    const srtTime = (seconds) => {
      const total = Math.max(0, seconds);
      const hh = String(Math.floor(total / 3600)).padStart(2, '0');
      const mm = String(Math.floor((total % 3600) / 60)).padStart(2, '0');
      const ss = String(Math.floor(total % 60)).padStart(2, '0');
      const ms = String(Math.round((total % 1) * 1000)).padStart(3, '0');
      return `${hh}:${mm}:${ss},${ms}`;
    };
    const parseSrtTime = (text) => {
      const m = /(\d+):(\d+):(\d+)[,.](\d+)/.exec(text.trim());
      if (!m) return 0;
      return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / (m[4].length === 3 ? 1000 : 100);
    };

    const importSrt = async (filePath) => {
      if (!filePath) return;
      const text = await window.studio.readText(filePath);
      const blocks = text.replace(/\r/g, '').split(/\n{2,}/).filter((block) => block.includes('-->'));
      if (!blocks.length) { toast('没有解析到字幕', 'bad'); return; }
      pushHistory();
      for (const block of blocks) {
        const lines = block.split('\n').filter(Boolean);
        const timeLine = lines.find((line) => line.includes('-->'));
        if (!timeLine) continue;
        const [fromText, toText] = timeLine.split('-->');
        const from = parseSrtTime(fromText);
        const to = parseSrtTime(toText);
        const body = lines.slice(lines.indexOf(timeLine) + 1).join('\n');
        if (!body) continue;
        state.clips.push({
          id: uid(), kind: 'text', track: 'v2', start: from, duration: Math.max(0.2, to - from),
          offset: 0, opacity: 1, scale: 1, rotation: 0, volume: 1, x: 0, y: 150,
          filter: 'none', text: body, color: '#ffffff', size: 48, label: body.slice(0, 16), fadeIn: 0, fadeOut: 0,
        });
      }
      paintAll();
      toast(`已导入 ${blocks.length} 条字幕`);
    };

    host.querySelector('#mc-srt-import').addEventListener('click', async () => {
      const filePath = await openFileDialog({ filters: [{ name: '字幕', extensions: ['srt', 'vtt', 'txt'] }] });
      await importSrt(filePath);
    });

    host.querySelector('#mc-srt-export').addEventListener('click', async () => {
      const captions = state.clips.filter((clip) => clip.kind === 'text').sort((a, b) => a.start - b.start);
      if (!captions.length) { toast('时间线里没有字幕片段', 'bad'); return; }
      const body = captions.map((clip, index) => `${index + 1}\n${srtTime(clip.start)} --> ${srtTime(clip.start + clip.duration)}\n${clip.text || ''}\n`).join('\n');
      const filePath = await saveFileDialog({ defaultPath: 'subtitles.srt', filters: [{ name: 'SRT 字幕', extensions: ['srt'] }] });
      if (!filePath) return;
      await window.studio.writeText(filePath, body);
      toast(`已导出 ${captions.length} 条字幕`);
    });

    host.querySelector('#mc-open').addEventListener('click', async () => {
      const filePath = await openFileDialog({ filters: [{ name: 'MediaCraft 项目', extensions: ['is-mcp', 'is-mcpx', 'json'] }] });
      if (!filePath) return;
      try {
        const payload = JSON.parse(await window.studio.readText(filePath));
        state.clips = (payload.clips || []).map((clip) => ({ ...clip }));
        state.media = (payload.media || []).map((item) => ({ ...item }));
        state.elements = new Map();
        state.selected = null;
        state.playhead = 0;
        pushHistory();
        paintAll();
        updateTime();
        toast('项目已打开');
      } catch (error) {
        toast(`打开失败：${error.message}`, 'bad');
      }
    });

    host.querySelector('#mc-save').addEventListener('click', async () => {
      const payload = { app: 'infinity-studio', component: 'mediacraft', savedAt: new Date().toISOString(), clips: state.clips, media: state.media };
      const filePath = await saveFileDialog({ defaultPath: 'project.is-mcp', filters: [{ name: 'MediaCraft 项目', extensions: ['is-mcp', 'is-mcpx'] }] });
      if (filePath) await window.studio.writeText(filePath, JSON.stringify(payload));
    });

    host.addEventListener('keydown', (event) => {
      const mod = event.ctrlKey || event.metaKey;
      if (mod && event.key.toLowerCase() === 'z' && !event.shiftKey) { event.preventDefault(); undo(); }
      else if (mod && event.key.toLowerCase() === 'z') { event.preventDefault(); redo(); }
      else if (mod && event.key.toLowerCase() === 'k') { event.preventDefault(); host.querySelector('#mc-split').click(); }
      else if (mod && event.key.toLowerCase() === 'c') { event.preventDefault(); copyClips(); }
      else if (mod && event.key.toLowerCase() === 'v') { event.preventDefault(); pasteClips(); }
      else if (mod && event.key.toLowerCase() === 'd') { event.preventDefault(); duplicateSelection(); }
      else if (mod && event.key.toLowerCase() === 'a') { event.preventDefault(); selectAllClips(); }
      else if (event.key === 'Escape') { state.selectedIds = []; state.selected = null; paintTracks(); paintInspector(); }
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
