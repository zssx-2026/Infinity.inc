/* MediaCraft：图片 / 视频 / 音频统一的时间线编辑器（ArtCraft + Resolve 融合，删除旧的单功能组件）。 */

(function () {
  const STORE_KEY = 'studio.mediacraft.v1';

  const state = {
    clips: [],
    selected: null,
    media: null,
    playhead: 0,
    playing: false,
    zoom: 1,
  };

  const fmt = (seconds) => {
    const s = Math.max(0, seconds || 0);
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}:${String(Math.floor((s % 1) * 25)).padStart(2, '0')}`;
  };

  window.mountMediaCraft = function mountMediaCraft(host) {
    host.innerHTML = `
      <section class="mc">
        <header class="mc-bar">
          <button id="mc-import" class="primary">导入媒体</button>
          <button id="mc-cut">切割</button>
          <button id="mc-delete">删除片段</button>
          <span class="mc-sep"></span>
          <button id="mc-undo">撤销</button>
          <span class="mc-spacer"></span>
          <span class="mc-meta" id="mc-meta">25 fps · 1920×1080</span>
          <button id="mc-export" class="primary">导出</button>
        </header>
        <div class="mc-body">
          <aside class="mc-pool">
            <div class="mc-title">媒体池</div>
            <div class="mc-pool-list" id="mc-pool"><div class="mc-empty">导入图片、视频或音频</div></div>
          </aside>
          <div class="mc-viewer">
            <div class="mc-stage" id="mc-stage"><div class="mc-empty">选择媒体后在这里预览</div></div>
            <div class="mc-transport">
              <button id="mc-play">▶</button>
              <span class="mc-time" id="mc-time">00:00:00</span>
              <input type="range" id="mc-seek" min="0" max="1000" value="0">
              <span class="mc-time" id="mc-duration">00:00:00</span>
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
          <div class="mc-tracks" id="mc-tracks"><div class="mc-empty">时间线为空</div></div>
        </div>
      </section>`;

    const pool = host.querySelector('#mc-pool');
    const stage = host.querySelector('#mc-stage');
    const tracks = host.querySelector('#mc-tracks');
    const ruler = host.querySelector('#mc-ruler');
    const inspector = host.querySelector('#mc-inspector-body');
    const seek = host.querySelector('#mc-seek');
    const timeLabel = host.querySelector('#mc-time');
    const durationLabel = host.querySelector('#mc-duration');
    const meta = host.querySelector('#mc-meta');

    let video = null;
    let image = null;
    let audio = null;
    let audioContext = null;
    let audioBuffer = null;

    const totalDuration = () => state.clips.reduce((sum, clip) => sum + (clip.out - clip.in), 0) || 0;

    const paintTimeline = () => {
      const total = Math.max(totalDuration(), 1);
      ruler.innerHTML = Array.from({ length: 9 }, (_, index) => `<span>${fmt((total / 8) * index)}</span>`).join('');
      tracks.innerHTML = state.clips.map((clip, index) => `<div class="mc-clip ${clip.id === state.selected ? 'selected' : ''}" data-id="${clip.id}"
        style="left:${(state.clips.slice(0, index).reduce((sum, item) => sum + (item.out - item.in), 0) / total) * 100}%;width:${Math.max(4, ((clip.out - clip.in) / total) * 100)}%">
        <span class="mc-clip-name">${clip.name}</span><span class="mc-clip-kind">${clip.kind}</span></div>`).join('') || '<div class="mc-empty">时间线为空</div>';
      tracks.querySelectorAll('[data-id]').forEach((node) => node.addEventListener('click', () => {
        state.selected = node.dataset.id;
        paintTimeline();
        paintInspector();
      }));
      durationLabel.textContent = fmt(total);
    };

    const paintPool = () => {
      pool.innerHTML = state.media ? `<div class="mc-pool-item" data-media="1">
        <span class="mc-pool-kind">${state.media.kind}</span><span>${state.media.name}</span></div>` : '<div class="mc-empty">导入图片、视频或音频</div>';
      const item = pool.querySelector('[data-media]');
      if (item) item.addEventListener('click', addClip);
    };

    const paintInspector = () => {
      const clip = state.clips.find((item) => item.id === state.selected);
      if (!clip) { inspector.innerHTML = '<div class="mc-empty">选择片段</div>'; return; }
      inspector.innerHTML = `<div class="stack" style="gap:10px">
        <div><strong>${clip.name}</strong><div class="muted">${clip.kind} · 入点 ${clip.in.toFixed(2)}s · 出点 ${clip.out.toFixed(2)}s</div></div>
        <label class="field"><span>入点</span><input type="number" step="0.05" id="mc-in" value="${clip.in}"></label>
        <label class="field"><span>出点</span><input type="number" step="0.05" id="mc-out" value="${clip.out}"></label>
        <label class="field"><span>不透明度</span><input type="range" id="mc-opacity" min="0" max="100" value="${clip.opacity}"></label>
        <label class="field"><span>音量</span><input type="range" id="mc-volume" min="0" max="100" value="${clip.volume}"></label>
      </div>`;
      inspector.querySelector('#mc-in').addEventListener('change', (event) => { clip.in = Math.max(0, Number(event.target.value) || 0); paintTimeline(); });
      inspector.querySelector('#mc-out').addEventListener('change', (event) => { clip.out = Math.max(clip.in + 0.05, Number(event.target.value) || 0); paintTimeline(); });
      inspector.querySelector('#mc-opacity').addEventListener('input', (event) => {
        clip.opacity = Number(event.target.value);
        if (video) video.style.opacity = String(clip.opacity / 100);
        if (image) image.style.opacity = String(clip.opacity / 100);
      });
      inspector.querySelector('#mc-volume').addEventListener('input', (event) => {
        clip.volume = Number(event.target.value);
        if (video) video.volume = clip.volume / 100;
        if (audio) audio.volume = clip.volume / 100;
      });
    };

    const showMedia = () => {
      if (!state.media) return;
      stage.innerHTML = '';
      video = null; image = null; audio = null;
      if (state.media.kind === 'video') {
        video = document.createElement('video');
        video.src = state.media.url;
        video.controls = false;
        video.style.maxWidth = '100%';
        video.style.maxHeight = '100%';
        stage.appendChild(video);
        video.addEventListener('timeupdate', () => {
          timeLabel.textContent = fmt(video.currentTime);
          seek.value = String(video.duration ? (video.currentTime / video.duration) * 1000 : 0);
        });
      } else if (state.media.kind === 'image') {
        image = document.createElement('img');
        image.src = state.media.url;
        image.style.maxWidth = '100%';
        image.style.maxHeight = '100%';
        stage.appendChild(image);
      } else {
        audio = document.createElement('audio');
        audio.src = state.media.url;
        audio.style.width = '80%';
        stage.appendChild(audio);
        audio.addEventListener('timeupdate', () => { timeLabel.textContent = fmt(audio.currentTime); });
      }
    };

    const addClip = () => {
      if (!state.media) return;
      const duration = state.media.duration || 5;
      state.clips.push({
        id: `clip${Date.now()}`,
        name: state.media.name,
        kind: state.media.kind,
        in: 0,
        out: Math.min(duration, 10),
        opacity: 100,
        volume: 100,
      });
      state.selected = state.clips[state.clips.length - 1].id;
      paintTimeline();
      paintInspector();
    };

    host.querySelector('#mc-import').addEventListener('click', async () => {
      const filePath = await window.studio.openFile({ filters: [{ name: '媒体', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'mp4', 'webm', 'mov', 'mp3', 'wav', 'ogg', 'm4a'] }] });
      if (!filePath) return;
      const base64 = await window.studio.readBase64(filePath);
      const ext = filePath.split('.').pop().toLowerCase();
      const kind = ['mp4', 'webm', 'mov'].includes(ext) ? 'video'
        : ['mp3', 'wav', 'ogg', 'm4a'].includes(ext) ? 'audio' : 'image';
      const mime = kind === 'video' ? `video/${ext === 'mov' ? 'mp4' : ext}`
        : kind === 'audio' ? `audio/${ext === 'm4a' ? 'mp4' : ext}` : `image/${ext === 'jpg' ? 'jpeg' : ext}`;
      state.media = { name: filePath.split(/[\\/]/).pop(), kind, url: `data:${mime};base64,${base64}`, duration: 5 };
      if (kind === 'video') {
        const probe = document.createElement('video');
        probe.src = state.media.url;
        probe.onloadedmetadata = () => { state.media.duration = probe.duration; meta.textContent = `25 fps · ${probe.videoWidth}×${probe.videoHeight}`; };
      }
      if (kind === 'audio') {
        audioContext = audioContext || new AudioContext();
        try {
          const buffer = await (await fetch(state.media.url)).arrayBuffer();
          audioBuffer = await audioContext.decodeAudioData(buffer);
          state.media.duration = audioBuffer.duration;
        } catch { /* 保留默认时长 */ }
      }
      paintPool();
      showMedia();
    });

    host.querySelector('#mc-play').addEventListener('click', () => {
      state.playing = !state.playing;
      if (video) { if (state.playing) video.play(); else video.pause(); }
      else if (audio) { if (state.playing) audio.play(); else audio.pause(); }
    });

    seek.addEventListener('input', () => {
      const ratio = Number(seek.value) / 1000;
      if (video && video.duration) video.currentTime = ratio * video.duration;
      else if (audio && audio.duration) audio.currentTime = ratio * audio.duration;
    });

    host.querySelector('#mc-frame').addEventListener('click', async () => {
      const target = video || image;
      if (!target) { window.alert('先导入视频或图片'); return; }
      const canvas = document.createElement('canvas');
      canvas.width = video ? video.videoWidth : image.naturalWidth;
      canvas.height = video ? video.videoHeight : image.naturalHeight;
      if (!canvas.width || !canvas.height) return;
      canvas.getContext('2d').drawImage(target, 0, 0);
      const filePath = await window.studio.saveFile({ defaultPath: 'frame.png', filters: [{ name: 'PNG', extensions: ['png'] }] });
      if (filePath) await window.studio.writeBase64(filePath, canvas.toDataURL('image/png'));
    });

    host.querySelector('#mc-cut').addEventListener('click', () => {
      const clip = state.clips.find((item) => item.id === state.selected);
      if (!clip) return;
      const current = video ? video.currentTime : (audio ? audio.currentTime : 0);
      clip.out = Math.max(clip.in + 0.05, current || clip.out);
      paintTimeline();
      paintInspector();
    });

    host.querySelector('#mc-delete').addEventListener('click', () => {
      state.clips = state.clips.filter((item) => item.id !== state.selected);
      state.selected = state.clips.length ? state.clips[state.clips.length - 1].id : null;
      paintTimeline();
      paintInspector();
    });

    host.querySelector('#mc-export').addEventListener('click', async () => {
      if (!state.clips.length) { window.alert('时间线为空'); return; }
      const payload = {
        app: 'infinity-studio',
        component: 'mediacraft',
        savedAt: new Date().toISOString(),
        clips: state.clips,
      };
      const filePath = await window.studio.saveFile({ defaultPath: 'project.is-mcp', filters: [{ name: 'MediaCraft 项目', extensions: ['is-mcp', 'is-mcpx'] }] });
      if (filePath) await window.studio.writeText(filePath, JSON.stringify(payload, null, 2));
    });

    paintTimeline();
    paintPool();
  };
})();
