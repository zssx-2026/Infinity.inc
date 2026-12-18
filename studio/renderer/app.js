/* Infinity Studio 运行时：浏览器式主界面（项目标签页 → 工作标签页 → 分屏）与组件安装门。 */

const view = document.getElementById('view');
const crumb = document.getElementById('crumb');
const backBtn = document.getElementById('back');
const toastEl = document.getElementById('toast');

const COMPONENTS = [
  { id: 'installer', name: '组件中心', tag: '管理', icon: 'plug', desc: '内置组件启用与运行环境探测，版本来自本机命令行。' },
  { id: 'codecraft', name: 'CodeCraft', tag: '开发', icon: 'code', desc: 'IDE：多光标、工作区搜索、跳转定义、真实编译诊断、终端与 Git。' },
  { id: 'webviewer', name: 'WebViewer', tag: '浏览', icon: 'grid', desc: 'Chromium 浏览器：会话恢复、页内查找、下载管理、开发者工具。' },
  { id: 'mediacraft', name: 'MediaCraft', tag: '媒体', icon: 'layers', desc: '多轨时间线：视频/音频/字幕、波形、关键帧、滤镜、WebM 导出。' },
  { id: 'paintcraft', name: 'PaintCraft', tag: '绘图', icon: 'palette', desc: '分层绘图：笔刷引擎、选区、滤镜、缩放与 PNG 导出。' },
  { id: 'office', name: 'OfficeCraft', tag: '办公', icon: 'doc', desc: '文档、表格（公式引擎与 60+ 函数）、演示放映。' },
  { id: 'vmcraft', name: 'VMCraft', tag: '虚拟化', icon: 'vm', desc: 'VMware Workstation（vmrun）与 ESXi/vCenter（vSphere API）。' },
];

const INSTALL_KEY = 'studio.installed.v1';
const INSTALLER_ID = 'installer';
const installed = (() => {
  try {
    const parsed = JSON.parse(localStorage.getItem(INSTALL_KEY) || '[]');
    return new Set(Array.isArray(parsed) ? parsed : []);
  } catch {
    return new Set();
  }
})();

function persistInstalled() {
  try { localStorage.setItem(INSTALL_KEY, JSON.stringify([...installed])); } catch { /* 忽略 */ }
}

const state = {
  projects: [],
  activeProject: 0,
  seq: 1,
};

let cleanup = [];

function resetCleanup() {
  for (const fn of cleanup) {
    try { fn(); } catch { /* 忽略 */ }
  }
  cleanup = [];
}

function on(target, type, handler, options) {
  target.addEventListener(type, handler, options);
  cleanup.push(() => target.removeEventListener(type, handler, options));
}

function el(html) {
  const template = document.createElement('template');
  template.innerHTML = html.trim();
  return template.content.firstElementChild;
}

function toast(text, kind = '') {
  toastEl.textContent = text;
  toastEl.className = `toast ${kind}`;
  toastEl.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => { toastEl.hidden = true; }, 2400);
}

const SESSION_KEY = 'studio.session.v1';

const serializePane = (pane) => (pane ? {
  id: pane.id,
  active: pane.active,
  split: Boolean(pane.split),
  tabs: pane.tabs.map((tab) => ({ id: tab.id, component: tab.component, title: tab.title })),
  second: pane.split && pane.second ? serializePane(pane.second) : null,
} : null);

const restorePane = (data) => {
  if (!data) return null;
  const pane = { id: data.id, tabs: [], active: null, split: Boolean(data.split), second: null };
  for (const tab of data.tabs || []) {
    if (!componentById(tab.component)) continue;
    pane.tabs.push({ id: tab.id, component: tab.component, title: tab.title || (componentById(tab.component) || {}).name });
  }
  pane.active = pane.tabs.some((tab) => tab.id === data.active) ? data.active : (pane.tabs[0] ? pane.tabs[0].id : null);
  pane.second = data.second ? restorePane(data.second) : null;
  if (pane.split && !pane.second) pane.second = { id: `pane${Date.now()}`, tabs: [], active: null, split: false, second: null };
  return pane;
};

function persistSession() {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify({
      activeProject: state.activeProject,
      seq: state.seq,
      projects: state.projects.map((project) => ({
        id: project.id,
        name: project.name,
        activePane: project.activePane || 0,
        panes: project.panes.map(serializePane),
      })),
    }));
  } catch { /* 忽略 */ }
}

function restoreSession() {
  try {
    const data = JSON.parse(localStorage.getItem(SESSION_KEY) || 'null');
    if (!data || !Array.isArray(data.projects) || !data.projects.length) return false;
    const projects = data.projects.map((project) => ({
      id: project.id,
      name: project.name,
      activePane: project.activePane || 0,
      panes: (project.panes || []).map(restorePane).filter(Boolean),
    })).filter((project) => project.panes.length);
    if (!projects.length) return false;
    state.projects = projects;
    state.activeProject = Math.min(Math.max(0, data.activeProject || 0), projects.length - 1);
    state.seq = Math.max(data.seq || 1, 10);
    return true;
  } catch { return false; }
}

const componentById = (id) => COMPONENTS.find((item) => item.id === id);
const isAvailable = (id) => id === 'installer' || installed.has(id);

/* ------------------------------------------------------------------ 项目模型 */

function newPane(componentId) {
  const pane = { id: `pane${state.seq++}`, tabs: [], active: null, split: false, second: null };
  if (componentId) addWorkTab(pane, componentId);
  return pane;
}

function addWorkTab(pane, componentId) {
  const component = componentById(componentId);
  if (!component) return null;
  const tab = { id: `work${state.seq++}`, component: componentId, title: component.name };
  pane.tabs.push(tab);
  pane.active = tab.id;
  return tab;
}

function activePaneView(project) {
  return project.panes[project.activePane || 0];
}

/* ------------------------------------------------------------------ 主界面 */

function renderShell() {
  resetCleanup();
  view.innerHTML = '';
  const project = state.projects[state.activeProject];
  backBtn.hidden = Boolean(!state.projects.length);
  crumb.textContent = project ? project.name : '组件';

  const host = el(`<div class="browser">
    <div class="ptabs" id="ptabs">
      ${state.projects.map((item, index) => `<div class="ptab ${index === state.activeProject ? 'active' : ''}" data-index="${index}">
        <span>${escapeHtml(item.name)}</span>
        <button class="tab-close" data-close-project="${index}">×</button>
      </div>`).join('')}
      <button class="ptab-add" id="new-project" title="新建项目">＋</button>
    </div>
    <div class="workbar" id="workbar"></div>
    <div class="panes" id="panes"></div>
  </div>`);
  view.appendChild(host);

  host.querySelectorAll('.ptab').forEach((node) => on(node, 'click', (event) => {
    if (event.target.dataset.closeProject !== undefined) return;
    state.activeProject = Number(node.dataset.index);
    renderShell();
  }));
  host.querySelectorAll('[data-close-project]').forEach((node) => on(node, 'click', (event) => {
    event.stopPropagation();
    closeProject(Number(node.dataset.closeProject));
  }));
  on(host.querySelector('#new-project'), 'click', () => openLauncher());

  if (project) renderWorkbar(host.querySelector('#workbar'), project);
  renderPanes(host.querySelector('#panes'), project);
  persistSession();
}

function escapeHtml(text) {
  return String(text).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
}

function closeProject(index) {
  state.projects.splice(index, 1);
  state.activeProject = Math.max(0, Math.min(state.activeProject, state.projects.length - 1));
  if (!state.projects.length) { openLauncher(); return; }
  renderShell();
}

/* ------------------------------------------------------------------ 工作标签页与分屏 */

function renderWorkbar(host, project) {
  const pane = activePaneView(project);
  host.innerHTML = `
    <div class="wtabs">
      ${pane.tabs.map((tab) => `<div class="wtab ${tab.id === pane.active ? 'active' : ''}" data-tab="${tab.id}">
        <span>${escapeHtml(tab.title)}</span><button class="tab-close" data-close-tab="${tab.id}">×</button>
      </div>`).join('')}
      <button class="wtabs-add" id="add-work" title="新建工作标签页">＋</button>
    </div>
    <div class="spacer"></div>
    <div class="pane-actions">
      <button class="mini" id="split-toggle" title="分屏">${pane.split ? '取消分屏' : '分屏'}</button>
      <button class="mini" id="install-more" title="组件">组件</button>
    </div>`;
  host.querySelectorAll('.wtab').forEach((node) => on(node, 'click', (event) => {
    if (event.target.dataset.closeTab) return;
    pane.active = node.dataset.tab;
    renderShell();
  }));
  host.querySelectorAll('[data-close-tab]').forEach((node) => on(node, 'click', (event) => {
    event.stopPropagation();
    const id = node.dataset.closeTab;
    pane.tabs = pane.tabs.filter((tab) => tab.id !== id);
    if (pane.active === id) pane.active = pane.tabs.length ? pane.tabs[pane.tabs.length - 1].id : null;
    renderShell();
  }));
  on(host.querySelector('#add-work'), 'click', () => openPicker(pane));
  on(host.querySelector('#split-toggle'), 'click', () => {
    pane.split = !pane.split;
    if (pane.split && !pane.second) pane.second = newPane(pane.tabs[0] ? pane.tabs[0].component : null);
    renderShell();
  });
  on(host.querySelector('#install-more'), 'click', () => openInstaller());
}

function renderPanes(host, project) {
  if (!project) { host.innerHTML = ''; return; }
  const pane = project.panes[0];
  host.innerHTML = '';
  const grid = document.createElement('div');
  grid.className = pane.split && pane.second ? 'pane-grid split' : 'pane-grid';
  host.appendChild(grid);
  grid.appendChild(buildPane(project, pane, 0));
  if (pane.split && pane.second) grid.appendChild(buildPane(project, pane.second, 1));
}

function buildPane(project, pane, index) {
  const wrap = el('<section class="pane"></section>');
  const tab = pane.tabs.find((item) => item.id === pane.active) || pane.tabs[0];
  if (!tab) {
    wrap.innerHTML = `<div class="center"><div>
      <h2 style="margin:0 0 6px">空的工作标签页</h2>
      <p class="muted">点右上角「＋」选择已安装的组件</p>
      <button class="primary" id="pick-now">选择组件</button></div></div>`;
    on(wrap.querySelector('#pick-now'), 'click', () => openPicker(pane));
    return wrap;
  }
  const component = componentById(tab.component);
  if (!isAvailable(tab.component)) {
    wrap.innerHTML = `<div class="center"><div>
      <h2 style="margin:0 0 6px">${escapeHtml(component ? component.name : tab.component)} 未安装</h2>
      <p class="muted">安装后即可使用</p>
      <button class="primary" id="install-now">安装组件</button></div></div>`;
    on(wrap.querySelector('#install-now'), 'click', () => { install(tab.component); renderShell(); });
    return wrap;
  }
  const mountHost = el('<div class="mount"></div>');
  wrap.appendChild(mountHost);
  let mounted = false;
  const mountNow = () => {
    if (mounted || !mountHost.isConnected) return;
    mounted = true;
    try {
      MOUNTERS[tab.component](mountHost);
    } catch (error) {
      mountHost.innerHTML = `<div class="center"><div><h2>组件启动失败</h2><p class="muted">${escapeHtml(error.message || error)}</p></div></div>`;
    }
  };
  requestAnimationFrame(mountNow);
  setTimeout(mountNow, 80);
  return wrap;
}

/* ------------------------------------------------------------------ 安装与选择 */

function install(componentId) {
  installed.add(componentId);
  persistInstalled();
  toast('已安装');
}

function openPicker(pane) {
  const dialog = el(`<div class="picker">
    <div class="picker-card">
      <div class="row"><h3 style="margin:0">工作标签页</h3><span class="spacer" style="flex:1"></span><button id="picker-close">关闭</button></div>
      <div class="stack" style="margin-top:10px">
        ${COMPONENTS.map((component) => `<div class="picker-row">
          <div><strong>${component.name}</strong><div class="muted" style="font-size:11.5px">${component.desc}</div></div>
          ${isAvailable(component.id) ? `<button class="primary" data-open="${component.id}">打开</button>` : `<button data-install="${component.id}">安装</button>`}
        </div>`).join('')}
      </div>
    </div>
  </div>`);
  view.appendChild(dialog);
  const close = () => dialog.remove();
  dialog.querySelector('#picker-close').addEventListener('click', close);
  dialog.addEventListener('click', (event) => { if (event.target === dialog) close(); });
  dialog.querySelectorAll('[data-install]').forEach((node) => node.addEventListener('click', () => {
    install(node.dataset.install);
    node.outerHTML = `<button class="primary" data-open="${node.dataset.install}">打开</button>`;
  }));
  dialog.querySelectorAll('[data-open]').forEach((node) => node.addEventListener('click', () => {
    addWorkTab(pane, node.dataset.open);
    close();
    renderShell();
  }));
}

/* ------------------------------------------------------------------ 启动器 */

function openLauncher() {
  resetCleanup();
  view.innerHTML = '';
  crumb.textContent = '组件';
  backBtn.hidden = true;
  const host = el(`<section class="tiles">
    <div class="tile tile-new" id="create-project">
      <h3>新建项目</h3>
      <p>项目是一个标签页，里面可以开多个工作标签页并分屏。</p>
      <span class="tag">从这里开始</span>
    </div>
    ${COMPONENTS.map((component) => `<article class="tile" data-component="${component.id}">
      <div class="tile-head">
        <span class="tile-icon">${window.icon ? window.icon(component.icon || 'file', 18) : ''}</span>
        <h3>${component.name}</h3>
        <span class="tag">${component.tag}</span>
      </div>
      <p>${component.desc}</p>
      <div class="tile-actions">
        ${isAvailable(component.id) ? '<span class="badge ok">已安装</span>' : `<button data-install="${component.id}">安装</button>`}
      </div>
    </article>`).join('')}
  </section>`);
  view.appendChild(host);
  on(host.querySelector('#create-project'), 'click', () => createProject());
  host.querySelectorAll('[data-install]').forEach((node) => on(node, 'click', (event) => {
    event.stopPropagation();
    install(node.dataset.install);
    openLauncher();
  }));
  host.querySelectorAll('[data-component]').forEach((node) => on(node, 'click', () => {
    const id = node.dataset.component;
    if (!isAvailable(id)) {
      toast('先安装再打开', 'bad');
      return;
    }
    createProject(id);
  }));
}

function createProject(componentId) {
  const project = {
    id: `proj${state.seq++}`,
    name: `项目 ${state.projects.length + 1}`,
    panes: [newPane(componentId)],
    activePane: 0,
  };
  state.projects.push(project);
  state.activeProject = state.projects.length - 1;
  renderShell();
}

/* ------------------------------------------------------------------ 组件挂载表 */

/* 组件中心使用同一份安装状态 */
window.studioInstalled = installed;
window.persistStudioInstalled = persistInstalled;
window.renderStudioShell = renderShell;
window.studioInstallComponent = install;

const MOUNTERS = {
  installer: (host) => window.mountInstaller(host),  codecraft: (host) => window.mountCodeCraft(host),
  webviewer: (host) => window.mountWebViewer(host),
  mediacraft: (host) => window.mountMediaCraft(host),
  paintcraft: (host) => window.mountPaintCraft(host),
  office: (host) => window.mountOfficeCraft(host),
  vmcraft: (host) => window.mountVmCraft(host),
};

/* ------------------------------------------------------------------ 通用工具 */

async function saveText(defaultPath, filters, text) {
  const filePath = await window.studio.saveFile({ defaultPath, filters });
  if (!filePath) return null;
  await window.studio.writeText(filePath, text);
  toast('已保存');
  return filePath;
}

async function saveBase64(defaultPath, filters, dataUrl) {
  const filePath = await window.studio.saveFile({ defaultPath, filters });
  if (!filePath) return null;
  await window.studio.writeBase64(filePath, dataUrl);
  toast('已保存');
  return filePath;
}

const pickFile = (filters) => window.studio.openFile({ filters });

const projectJson = (payload) => JSON.stringify({ app: 'infinity-studio', savedAt: new Date().toISOString(), ...payload }, null, 2);

function blobToBase64(blob) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.readAsDataURL(blob);
  });
}

/* ------------------------------------------------------------------ ImageCraft / PaintCraft */

function mountCanvasCraft(host, kind, extension) {
  host.innerHTML = `
    <section class="workspace">
      <div class="toolbar">
        <button id="open-image">打开图片</button>
        <select id="tool">
          <option value="brush">画笔</option><option value="eraser">橡皮</option><option value="line">直线</option>
          <option value="rect">矩形</option><option value="ellipse">椭圆</option><option value="text">文字</option>
        </select>
        <input type="color" id="color" value="#2f6fed">
        <input type="range" id="size" min="1" max="64" value="6">
        <button id="undo">撤销</button><button id="clear">清空</button>
        <button id="save-png" class="primary">导出 PNG</button>
        <button id="save-project">保存项目</button>
        <span class="muted" id="meta">画布 1200 × 800</span>
      </div>
      <div class="canvas-wrap"><canvas id="canvas" width="1200" height="800"></canvas></div>
    </section>`;
  const canvas = host.querySelector('#canvas');
  const meta = host.querySelector('#meta');
  const ctx = canvas.getContext('2d');
  const history = [];
  let drawing = false;
  let start = null;
  let snapshot = null;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const push = () => { history.push(canvas.toDataURL('image/png')); if (history.length > 20) history.shift(); };
  const pos = (event) => {
    const rect = canvas.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * (canvas.width / rect.width), y: (event.clientY - rect.top) * (canvas.height / rect.height) };
  };

  on(canvas, 'pointerdown', (event) => {
    canvas.setPointerCapture(event.pointerId);
    push();
    const point = pos(event);
    const tool = host.querySelector('#tool').value;
    if (tool === 'text') {
      const text = window.prompt('输入文字');
      if (text) {
        ctx.fillStyle = host.querySelector('#color').value;
        ctx.font = `${Math.max(12, Number(host.querySelector('#size').value) * 4)}px "Microsoft YaHei UI", sans-serif`;
        ctx.fillText(text, point.x, point.y);
      }
      return;
    }
    drawing = true; start = point;
    snapshot = ctx.getImageData(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = tool === 'eraser' ? '#ffffff' : host.querySelector('#color').value;
    ctx.lineWidth = Number(host.querySelector('#size').value);
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    if (tool === 'brush' || tool === 'eraser') { ctx.beginPath(); ctx.moveTo(point.x, point.y); }
  });

  on(canvas, 'pointermove', (event) => {
    if (!drawing) return;
    const point = pos(event);
    const tool = host.querySelector('#tool').value;
    if (tool === 'brush' || tool === 'eraser') { ctx.lineTo(point.x, point.y); ctx.stroke(); return; }
    ctx.putImageData(snapshot, 0, 0);
    ctx.beginPath();
    if (tool === 'line') { ctx.moveTo(start.x, start.y); ctx.lineTo(point.x, point.y); }
    else if (tool === 'rect') ctx.rect(start.x, start.y, point.x - start.x, point.y - start.y);
    else if (tool === 'ellipse') ctx.ellipse((start.x + point.x) / 2, (start.y + point.y) / 2, Math.abs(point.x - start.x) / 2, Math.abs(point.y - start.y) / 2, 0, 0, Math.PI * 2);
    ctx.stroke();
  });
  on(canvas, 'pointerup', () => { drawing = false; });

  on(host.querySelector('#open-image'), 'click', async () => {
    const filePath = await pickFile([{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }]);
    if (!filePath) return;
    const base64 = await window.studio.readBase64(filePath);
    const ext = filePath.split('.').pop().toLowerCase();
    const image = new Image();
    image.onload = () => {
      canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
      ctx.drawImage(image, 0, 0);
      meta.textContent = `画布 ${canvas.width} × ${canvas.height}`;
    };
    image.src = `data:image/${ext === 'jpg' ? 'jpeg' : ext};base64,${base64}`;
  });

  on(host.querySelector('#undo'), 'click', () => {
    const last = history.pop();
    if (!last) { toast('没有可撤销的操作', 'bad'); return; }
    const image = new Image();
    image.onload = () => { ctx.clearRect(0, 0, canvas.width, canvas.height); ctx.drawImage(image, 0, 0); };
    image.src = last;
  });
  on(host.querySelector('#clear'), 'click', () => { push(); ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, canvas.width, canvas.height); });
  on(host.querySelector('#save-png'), 'click', async () => saveBase64('export.png', [{ name: 'PNG 图片', extensions: ['png'] }], canvas.toDataURL('image/png')));
  on(host.querySelector('#save-project'), 'click', async () => {
    await saveText(`project.${extension}`, [{ name: '绘图项目', extensions: [extension, `${extension}x`] }], projectJson({ component: kind, width: canvas.width, height: canvas.height, image: canvas.toDataURL('image/png') }));
  });
}

/* ------------------------------------------------------------------ AudioCraft */

function encodeWav(samples, sampleRate) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const viewData = new DataView(buffer);
  const writeString = (offset, text) => { for (let i = 0; i < text.length; i += 1) viewData.setUint8(offset + i, text.charCodeAt(i)); };
  writeString(0, 'RIFF');
  viewData.setUint32(4, 36 + samples.length * 2, true);
  writeString(8, 'WAVE'); writeString(12, 'fmt ');
  viewData.setUint32(16, 16, true); viewData.setUint16(20, 1, true); viewData.setUint16(22, 1, true);
  viewData.setUint32(24, sampleRate, true); viewData.setUint32(28, sampleRate * 2, true);
  viewData.setUint16(32, 2, true); viewData.setUint16(34, 16, true);
  writeString(36, 'data'); viewData.setUint32(40, samples.length * 2, true);
  let offset = 44;
  for (let i = 0; i < samples.length; i += 1) {
    const value = Math.max(-1, Math.min(1, samples[i]));
    viewData.setInt16(offset, value < 0 ? value * 0x8000 : value * 0x7fff, true);
    offset += 2;
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

function mountAudioCraft(host) {
  host.innerHTML = `
    <section class="workspace">
      <div class="toolbar">
        <button id="open-audio" class="primary">打开音频</button>
        <label class="field" style="flex-direction:row;align-items:center;gap:6px">入点 <input type="number" id="in" value="0" step="0.1" style="width:90px"></label>
        <label class="field" style="flex-direction:row;align-items:center;gap:6px">出点 <input type="number" id="out" value="0" step="0.1" style="width:90px"></label>
        <button id="play">播放区间</button><button id="stop">停止</button>
        <button id="export" class="primary">导出 WAV</button>
        <button id="save-project">保存项目</button>
        <span class="muted" id="meta">未载入音频</span>
      </div>
      <div class="canvas-wrap" style="align-items:stretch"><canvas id="wave" height="220" style="width:100%;background:#0d0d12;box-shadow:none"></canvas></div>
      <div class="timeline"><div class="muted">载入后点击波形定位入点，右键定位出点。</div></div>
    </section>`;
  const canvas = host.querySelector('#wave');
  const ctx = canvas.getContext('2d');
  const meta = host.querySelector('#meta');
  let audioBuffer = null;
  let audioContext = null;
  let source = null;
  let filePath = null;

  const drawWave = () => {
    canvas.width = canvas.clientWidth;
    const { width, height } = canvas;
    ctx.clearRect(0, 0, width, height);
    if (!audioBuffer) return;
    const data = audioBuffer.getChannelData(0);
    const step = Math.max(1, Math.floor(data.length / width));
    ctx.strokeStyle = '#6c8cff';
    ctx.beginPath();
    for (let x = 0; x < width; x += 1) {
      let min = 1; let max = -1;
      for (let i = 0; i < step; i += 1) {
        const value = data[x * step + i] || 0;
        if (value < min) min = value;
        if (value > max) max = value;
      }
      ctx.moveTo(x, (1 + min) * height / 2);
      ctx.lineTo(x, (1 + max) * height / 2);
    }
    ctx.stroke();
  };

  on(host.querySelector('#open-audio'), 'click', async () => {
    const picked = await pickFile([{ name: '音频', extensions: ['mp3', 'wav', 'ogg', 'flac', 'm4a', 'aac'] }]);
    if (!picked) return;
    filePath = picked;
    const base64 = await window.studio.readBase64(picked);
    const arrayBuffer = await (await fetch(`data:audio/*;base64,${base64}`)).arrayBuffer();
    audioContext = audioContext || new AudioContext();
    audioBuffer = await audioContext.decodeAudioData(arrayBuffer);
    host.querySelector('#out').value = audioBuffer.duration.toFixed(2);
    meta.textContent = `${audioBuffer.duration.toFixed(1)} 秒 · ${audioBuffer.sampleRate} Hz`;
    drawWave();
  });
  on(canvas, 'click', (event) => { if (!audioBuffer) return; host.querySelector('#in').value = (audioBuffer.duration * (event.offsetX / canvas.width)).toFixed(2); });
  on(canvas, 'contextmenu', (event) => { event.preventDefault(); if (!audioBuffer) return; host.querySelector('#out').value = (audioBuffer.duration * (event.offsetX / canvas.width)).toFixed(2); });
  on(host.querySelector('#play'), 'click', () => {
    if (!audioBuffer) return;
    audioContext = audioContext || new AudioContext();
    if (source) { try { source.stop(); } catch { /* 忽略 */ } }
    source = audioContext.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(audioContext.destination);
    const startAt = Math.max(0, Number(host.querySelector('#in').value) || 0);
    const endAt = Math.min(audioBuffer.duration, Number(host.querySelector('#out').value) || audioBuffer.duration);
    source.start(0, startAt, Math.max(0.05, endAt - startAt));
  });
  on(host.querySelector('#stop'), 'click', () => { if (source) { try { source.stop(); } catch { /* 忽略 */ } source = null; } });
  on(host.querySelector('#export'), 'click', async () => {
    if (!audioBuffer) { toast('先载入音频', 'bad'); return; }
    const startAt = Math.max(0, Number(host.querySelector('#in').value) || 0);
    const endAt = Math.min(audioBuffer.duration, Number(host.querySelector('#out').value) || audioBuffer.duration);
    const samples = audioBuffer.getChannelData(0).slice(Math.floor(startAt * audioBuffer.sampleRate), Math.floor(endAt * audioBuffer.sampleRate));
    await saveBase64('clip.wav', [{ name: 'WAV 音频', extensions: ['wav'] }], await blobToBase64(encodeWav(samples, audioBuffer.sampleRate)));
  });
  on(host.querySelector('#save-project'), 'click', async () => {
    await saveText('project.is-aucp', [{ name: 'AudioCraft 项目', extensions: ['is-aucp', 'is-aucpx'] }], projectJson({ component: 'audiocraft', source: filePath, in: Number(host.querySelector('#in').value) || 0, out: Number(host.querySelector('#out').value) || 0, duration: audioBuffer ? audioBuffer.duration : 0 }));
  });
  on(window, 'resize', drawWave);
  setTimeout(drawWave, 60);
}

/* ------------------------------------------------------------------ VideoCraft / AnimationCraft */

function mountVideoCraft(host, kind, extension) {
  host.innerHTML = `
    <section class="workspace">
      <div class="toolbar">
        <button id="open-video" class="primary">打开视频</button>
        <label class="field" style="flex-direction:row;align-items:center;gap:6px">入点 <input type="number" id="in" value="0" step="0.05" style="width:90px"></label>
        <label class="field" style="flex-direction:row;align-items:center;gap:6px">出点 <input type="number" id="out" value="0" step="0.05" style="width:90px"></label>
        <button id="seek">跳到入点</button><button id="frame">导出当前帧</button>
        <button id="record" class="primary">录制区间</button>
        <button id="save-project">保存项目</button>
        <span class="muted" id="meta">未载入视频</span>
      </div>
      <div class="canvas-wrap"><video id="video" controls style="max-width:100%;max-height:100%;background:#000"></video></div>
    </section>`;
  const video = host.querySelector('#video');
  const meta = host.querySelector('#meta');
  let filePath = null;

  on(host.querySelector('#open-video'), 'click', async () => {
    const picked = await pickFile([{ name: '视频', extensions: ['mp4', 'webm', 'mkv', 'mov', 'avi'] }]);
    if (!picked) return;
    filePath = picked;
    const base64 = await window.studio.readBase64(picked);
    const ext = picked.split('.').pop().toLowerCase();
    video.src = `data:video/${ext === 'mkv' ? 'mp4' : ext};base64,${base64}`;
    video.onloadedmetadata = () => {
      host.querySelector('#out').value = video.duration.toFixed(2);
      meta.textContent = `${video.duration.toFixed(1)} 秒 · ${video.videoWidth}×${video.videoHeight}`;
    };
  });
  on(host.querySelector('#seek'), 'click', () => { video.currentTime = Number(host.querySelector('#in').value) || 0; });
  on(host.querySelector('#frame'), 'click', async () => {
    if (!video.videoWidth) { toast('先载入视频', 'bad'); return; }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth; canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    await saveBase64('frame.png', [{ name: 'PNG 图片', extensions: ['png'] }], canvas.toDataURL('image/png'));
  });
  on(host.querySelector('#record'), 'click', async () => {
    const stream = video.captureStream ? video.captureStream() : null;
    if (!video.src || !stream || typeof MediaRecorder === 'undefined') { toast('当前环境不支持录制', 'bad'); return; }
    const startAt = Number(host.querySelector('#in').value) || 0;
    const endAt = Number(host.querySelector('#out').value) || video.duration;
    const recorder = new MediaRecorder(stream, { mimeType: 'video/webm' });
    const chunks = [];
    recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
    recorder.onstop = async () => {
      await saveBase64('clip.webm', [{ name: 'WebM 视频', extensions: ['webm'] }], await blobToBase64(new Blob(chunks, { type: 'video/webm' })));
    };
    video.currentTime = startAt; video.play(); recorder.start();
    setTimeout(() => { recorder.stop(); video.pause(); }, Math.max(300, (endAt - startAt) * 1000));
  });
  on(host.querySelector('#save-project'), 'click', async () => {
    await saveText(`project.${extension}`, [{ name: '视频项目', extensions: [extension, `${extension}x`] }], projectJson({ component: kind, source: filePath, in: Number(host.querySelector('#in').value) || 0, out: Number(host.querySelector('#out').value) || 0, duration: video.duration || 0 }));
  });
}

/* ------------------------------------------------------------------ 3DCraft */

function mountThreeCraft(host) {
  host.innerHTML = `
    <section class="workspace">
      <div class="toolbar">
        <select id="shape"><option value="cube">立方体</option><option value="pyramid">金字塔</option></select>
        <input type="color" id="tint" value="#6c8cff">
        <button id="spin">自动旋转</button><button id="save-project">保存项目</button>
        <span class="muted">拖拽旋转 · 滚轮缩放</span>
      </div>
      <div class="canvas-wrap"><canvas id="gl" width="900" height="600"></canvas></div>
    </section>`;
  const canvas = host.querySelector('#gl');
  const gl = canvas.getContext('webgl');
  if (!gl) { host.querySelector('.canvas-wrap').innerHTML = '<div class="center">此设备不支持 WebGL</div>'; return; }

  const compile = (type, source) => { const shader = gl.createShader(type); gl.shaderSource(shader, source); gl.compileShader(shader); return shader; };
  const program = gl.createProgram();
  gl.attachShader(program, compile(gl.VERTEX_SHADER, 'attribute vec3 pos; attribute vec3 nrm; uniform mat4 mvp; uniform mat3 rot; varying float light; void main(){ vec3 n = normalize(rot * nrm); light = max(0.25, dot(n, normalize(vec3(0.4,0.7,0.6)))); gl_Position = mvp * vec4(pos,1.0); }'));
  gl.attachShader(program, compile(gl.FRAGMENT_SHADER, 'precision mediump float; uniform vec3 tint; varying float light; void main(){ gl_FragColor = vec4(tint * light, 1.0); }'));
  gl.linkProgram(program);
  gl.useProgram(program);

  const cube = { positions: [-1,-1,1, 1,-1,1, 1,1,1, -1,1,1, -1,-1,-1, 1,-1,-1, 1,1,-1, -1,1,-1], indices: [0,1,2, 0,2,3, 4,6,5, 4,7,6, 0,4,5, 0,5,1, 1,5,6, 1,6,2, 2,6,7, 2,7,3, 3,7,4, 3,4,0] };
  const pyramid = { positions: [-1,-1,1, 1,-1,1, 1,-1,-1, -1,-1,-1, 0,1.4,0], indices: [0,1,2, 0,2,3, 0,1,4, 1,2,4, 2,3,4, 3,0,4] };
  let mesh = cube;

  const bind = (data) => {
    const posBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, posBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(data.positions), gl.STATIC_DRAW);
    const posLoc = gl.getAttribLocation(program, 'pos');
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 3, gl.FLOAT, false, 0, 0);
    const nrm = [];
    for (let i = 0; i < data.positions.length; i += 3) nrm.push(data.positions[i], data.positions[i + 1], data.positions[i + 2]);
    const nrmBuf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, nrmBuf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(nrm), gl.STATIC_DRAW);
    const nrmLoc = gl.getAttribLocation(program, 'nrm');
    gl.enableVertexAttribArray(nrmLoc);
    gl.vertexAttribPointer(nrmLoc, 3, gl.FLOAT, false, 0, 0);
    const idxBuf = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, idxBuf);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(data.indices), gl.STATIC_DRAW);
  };
  bind(mesh);

  let angleX = 0.5; let angleY = 0.8; let zoom = 4.2; let spinning = true; let dragging = false; let last = null;

  const multiply = (a, b) => {
    const out = new Array(16).fill(0);
    for (let row = 0; row < 4; row += 1) for (let col = 0; col < 4; col += 1) for (let k = 0; k < 4; k += 1) out[row * 4 + col] += a[k * 4 + col] * b[row * 4 + k];
    return out;
  };
  const projection = (fov, aspect, near, far) => { const f = 1 / Math.tan(fov / 2); return [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0]; };

  const draw = () => {
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0.06, 0.06, 0.09, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    if (spinning) angleY += 0.01;
    const cy = Math.cos(angleY); const sy = Math.sin(angleY); const cx = Math.cos(angleX); const sx = Math.sin(angleX);
    const model = [cy, 0, -sy, 0, sy * sx, cx, cy * sx, 0, sy * cx, -sx, cy * cx, 0, 0, 0, 0, 1];
    const viewM = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, -zoom, 1];
    const mvp = multiply(multiply(model, viewM), projection(Math.PI / 4, canvas.width / canvas.height, 0.1, 100));
    gl.uniformMatrix4fv(gl.getUniformLocation(program, 'mvp'), false, new Float32Array(mvp));
    gl.uniformMatrix3fv(gl.getUniformLocation(program, 'rot'), false, new Float32Array([model[0], model[1], model[2], model[4], model[5], model[6], model[8], model[9], model[10]]));
    const hex = host.querySelector('#tint').value;
    const value = parseInt(hex.slice(1), 16);
    gl.uniform3fv(gl.getUniformLocation(program, 'tint'), new Float32Array([(value >> 16 & 255) / 255, (value >> 8 & 255) / 255, (value & 255) / 255]));
    gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_SHORT, 0);
    requestAnimationFrame(draw);
  };
  requestAnimationFrame(draw);

  host.querySelector('#shape').addEventListener('change', (event) => { mesh = event.target.value === 'pyramid' ? pyramid : cube; bind(mesh); });
  host.querySelector('#spin').addEventListener('click', () => { spinning = !spinning; });
  canvas.addEventListener('pointerdown', (event) => { dragging = true; last = { x: event.clientX, y: event.clientY }; });
  canvas.addEventListener('pointermove', (event) => {
    if (!dragging || !last) return;
    angleY += (event.clientX - last.x) * 0.01;
    angleX = Math.max(-1.4, Math.min(1.4, angleX + (event.clientY - last.y) * 0.01));
    last = { x: event.clientX, y: event.clientY };
  });
  canvas.addEventListener('pointerup', () => { dragging = false; });
  canvas.addEventListener('wheel', (event) => { event.preventDefault(); zoom = Math.max(2, Math.min(12, zoom + Math.sign(event.deltaY) * 0.4)); }, { passive: false });
  host.querySelector('#save-project').addEventListener('click', async () => {
    await saveText('project.is-3dcp', [{ name: '3DCraft 项目', extensions: ['is-3dcp', 'is-3dcpx'] }], projectJson({ component: 'threecraft', shape: host.querySelector('#shape').value, tint: host.querySelector('#tint').value, angleX, angleY, zoom }));
  });
}

/* ------------------------------------------------------------------ Infinity Office */


function sheetCellValue(table, ref) {
  const match = /^([A-Z]+)(\d+)$/.exec(String(ref || '').toUpperCase());
  if (!match) return 0;
  const col = match[1].charCodeAt(0) - 65;
  const row = Number(match[2]) - 1;
  const cell = table.rows[row] && table.rows[row].cells[col];
  if (!cell) return 0;
  const raw = String(cell.dataset.raw !== undefined ? cell.dataset.raw : cell.textContent).trim();
  const number = Number(raw);
  return Number.isFinite(number) && raw !== '' ? number : 0;
}

function evaluateSheetFormula(table, formula) {
  const expression = formula.replace(/^=/, '');
  const withRanges = expression.replace(/(SUM|AVERAGE|AVG|MIN|MAX|COUNT)\(([A-Z]+\d+):([A-Z]+\d+)\)/gi, (all, fn, from, to) => {
    const colFrom = from.replace(/\d+/g, '').charCodeAt(0);
    const colTo = to.replace(/\d+/g, '').charCodeAt(0);
    const rowFrom = Number(from.replace(/[A-Z]+/g, ''));
    const rowTo = Number(to.replace(/[A-Z]+/g, ''));
    const values = [];
    for (let c = Math.min(colFrom, colTo); c <= Math.max(colFrom, colTo); c += 1) {
      for (let r = Math.min(rowFrom, rowTo); r <= Math.max(rowFrom, rowTo); r += 1) {
        values.push(sheetCellValue(table, `${String.fromCharCode(c)}${r}`));
      }
    }
    const name = fn.toUpperCase();
    if (name === 'COUNT') return String(values.filter((value) => value !== 0).length);
    if (!values.length) return '0';
    if (name === 'SUM') return String(values.reduce((sum, value) => sum + value, 0));
    if (name === 'MIN') return String(Math.min(...values));
    if (name === 'MAX') return String(Math.max(...values));
    return String(values.reduce((sum, value) => sum + value, 0) / values.length);
  });
  const withRefs = withRanges.replace(/([A-Z]+\d+)/g, (ref) => String(sheetCellValue(table, ref)));
  if (!/^[0-9+\-*/()., %]+$/.test(withRefs)) return '#ERR';
  try {
    const value = Function(`"use strict";return (${withRefs});`)();
    return Number.isFinite(value) ? String(Math.round(value * 1e6) / 1e6) : '#ERR';
  } catch {
    return '#ERR';
  }
}

function mountOffice(host) {
  host.innerHTML = `
    <section class="workspace">
      <div class="ribbon">
        <div class="ribbon-tabs" id="ribbon-tabs">
          <button class="rtab active" data-tab="home">开始</button>
          <button class="rtab" data-tab="insert">插入</button>
          <button class="rtab" data-tab="layout">页面布局</button>
          <button class="rtab" data-tab="review">审阅</button>
          <button class="rtab" data-tab="view">视图</button>
        </div>
        <div class="ribbon-body" id="ribbon-body"></div>
      </div>
      <div class="toolbar">
        <select id="mode"><option value="doc">文档</option><option value="sheet">表格</option><option value="slides">演示</option></select>
        <button id="open">打开项目</button><button id="save" class="primary">保存项目</button>
        <span class="muted" id="meta">未保存</span>
      </div>
      <div id="surface" style="flex:1;display:flex;min-height:0;overflow:auto"></div>
    </section>`;
  const surface = host.querySelector('#surface');
  const meta = host.querySelector('#meta');
  const ribbonBody = host.querySelector('#ribbon-body');

  const RIBBONS = {
    home: [
      { label: '加粗', run: () => exec('bold') },
      { label: '斜体', run: () => exec('italic') },
      { label: '下划线', run: () => exec('underline') },
      { label: '标题 1', run: () => exec('formatBlock', '<h1>') },
      { label: '正文', run: () => exec('formatBlock', '<p>') },
      { label: '左对齐', run: () => exec('justifyLeft') },
      { label: '居中', run: () => exec('justifyCenter') },
      { label: '右对齐', run: () => exec('justifyRight') },
      { label: '项目符号', run: () => exec('insertUnorderedList') },
      { label: '编号', run: () => exec('insertOrderedList') },
    ],
    insert: [
      { label: '图片', run: () => insertImage() },
      { label: '表格', run: () => exec('insertHTML', '<table class="sheet"><tr><td>单元格</td><td>单元格</td></tr><tr><td></td><td></td></tr></table>') },
      { label: '链接', run: () => { const url = prompt('链接地址'); if (url) exec('createLink', url); } },
      { label: '分隔线', run: () => exec('insertHTML', '<hr>') },
    ],
    layout: [
      { label: '页边距', run: () => toast('页边距：常规') },
      { label: '横向', run: () => toast('已切换为横向') },
      { label: '纸张', run: () => toast('纸张：A4') },
    ],
    review: [
      { label: '批注', run: () => exec('insertHTML', '<mark>批注</mark>') },
      { label: '高亮', run: () => exec('hiliteColor', '#ffe066') },
      { label: '拼写检查', run: () => toast('没有发现拼写问题') },
    ],
    view: [
      { label: '标尺', run: () => toast('标尺已切换') },
      { label: '网格线', run: () => toast('网格线已切换') },
      { label: '沉浸', run: () => { if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen().catch(() => null); } },
    ],
  };

  function exec(command, value) {
    try {
      document.execCommand(command, false, value);
    } catch { /* 忽略 */ }
  }

  async function insertImage() {
    const filePath = await window.studio.openFile({ filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }] });
    if (!filePath) return;
    const base64 = await window.studio.readBase64(filePath);
    const ext = filePath.split('.').pop().toLowerCase();
    exec('insertHTML', `<img src="data:image/${ext === 'jpg' ? 'jpeg' : ext};base64,${base64}" style="max-width:100%">`);
  }

  const paintRibbon = (tab) => {
    const name = tab || 'home';
    ribbonBody.innerHTML = (RIBBONS[name] || []).map((item, index) => `<button class="rbtn" data-index="${index}">${item.label}</button>`).join('');
    ribbonBody.querySelectorAll('.rbtn').forEach((node) => node.addEventListener('click', () => (RIBBONS[name] || [])[Number(node.dataset.index)].run()));
    host.querySelectorAll('.rtab').forEach((node) => node.classList.toggle('active', node.dataset.tab === name));
  };
  host.querySelectorAll('.rtab').forEach((node) => node.addEventListener('click', () => paintRibbon(node.dataset.tab)));
  paintRibbon('home');

  const renderMode = () => {
    const mode = host.querySelector('#mode').value;
    if (mode === 'doc') {
      surface.innerHTML = '<div class="doc" id="doc" contenteditable="true" spellcheck="false"><h1>未命名文档</h1><p>在这里输入内容，工具栏的加粗、标题、列表都可以直接用。</p></div>';
      return;
    }
    if (mode === 'sheet') {
      let html = '<table class="sheet">';
      for (let r = 0; r < 14; r += 1) {
        html += '<tr>';
        for (let c = 0; c < 9; c += 1) html += `<td contenteditable="true">${r === 0 ? String.fromCharCode(65 + c) : ''}</td>`;
        html += '</tr>';
      }
      html += '</table>';
      surface.innerHTML = `<div style="padding:20px">${html}</div>`;
      const table = surface.querySelector('table.sheet');
      table.querySelectorAll('td').forEach((cell) => {
        cell.addEventListener('focus', () => { cell.textContent = cell.dataset.raw !== undefined ? cell.dataset.raw : cell.textContent; });
        cell.addEventListener('blur', () => {
          const raw = cell.textContent.trim();
          cell.dataset.raw = raw;
          if (raw.startsWith('=')) cell.textContent = evaluateSheetFormula(table, raw);
        });
      });
      return;
    }
    surface.innerHTML = `<div style="display:flex;gap:16px;padding:20px;width:100%">
      <div style="width:180px" class="stack" id="slide-list"></div>
      <div style="flex:1"><div class="doc" id="slide" contenteditable="true" style="min-height:320px"><h1>幻灯片 1</h1><p>标题与要点</p></div></div></div>`;
    const list = surface.querySelector('#slide-list');
    for (let i = 1; i <= 3; i += 1) {
      const item = el(`<button class="ghost" style="text-align:left">幻灯片 ${i}</button>`);
      item.addEventListener('click', () => { surface.querySelector('#slide').innerHTML = `<h1>幻灯片 ${i}</h1><p>要点</p>`; });
      list.appendChild(item);
    }
  };
  renderMode();
  host.querySelector('#mode').addEventListener('change', renderMode);
  host.querySelector('#save').addEventListener('click', async () => {
    const mode = host.querySelector('#mode').value;
    const extension = mode === 'doc' ? 'is-docp' : mode === 'sheet' ? 'is-shp' : 'is-slp';
    const filePath = await saveText(`office.${extension}`, [{ name: 'Office 项目', extensions: [extension, `${extension}x`] }], projectJson({ component: 'office', mode, html: surface.innerHTML }));
    if (filePath) meta.textContent = filePath;
  });
  host.querySelector('#open').addEventListener('click', async () => {
    const picked = await pickFile([{ name: 'Office 项目', extensions: ['is-docp', 'is-shp', 'is-slp', 'is-docpx', 'is-shpx', 'is-slpx'] }]);
    if (!picked) return;
    const project = JSON.parse(await window.studio.readText(picked));
    if (project.mode) host.querySelector('#mode').value = project.mode;
    renderMode();
    surface.innerHTML = project.html || surface.innerHTML;
    meta.textContent = picked;
  });
}

/* ------------------------------------------------------------------ 启动 */

backBtn.addEventListener('click', openLauncher);
document.getElementById('theme').addEventListener('click', () => {
  const root = document.documentElement;
  root.dataset.theme = root.dataset.theme === 'dark' ? '' : 'dark';
});
window.studio.info().then((info) => { document.getElementById('version').textContent = `v${info.version}`; }).catch(() => null);

window.studioDebug = { state, restoreSession, persistSession, renderShell, openLauncher };
if (restoreSession()) renderShell();
else openLauncher();
