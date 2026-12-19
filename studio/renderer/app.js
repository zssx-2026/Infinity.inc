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
  host.querySelectorAll('.ptab').forEach((node) => on(node, 'dblclick', () => {
    const index = Number(node.dataset.index);
    const project = state.projects[index];
    if (!project) return;
    const label = node.querySelector('span');
    if (!label) return;
    label.contentEditable = 'true';
    label.focus();
    const range = document.createRange();
    range.selectNodeContents(label);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    const finish = (save) => {
      label.contentEditable = 'false';
      if (save) {
        const next = label.textContent.trim().slice(0, 40);
        project.name = next || project.name;
      }
      renderShell();
    };
    label.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); finish(true); }
      if (event.key === 'Escape') { event.preventDefault(); finish(false); }
    });
    label.addEventListener('blur', () => finish(true), { once: true });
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
      registerPaletteActions(tab.component, mountHost);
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

/* ------------------------------------------------------------------ 命令面板 */

const commandRegistry = new Map();
const registerCommand = (command) => {
  commandRegistry.set(command.id, command);
  return () => commandRegistry.delete(command.id);
};
window.registerStudioCommand = registerCommand;

const currentPane = () => {
  const project = state.projects[state.activeProject];
  return project ? project.panes[project.activePane] || project.panes[0] : null;
};

function openPalette() {
  const existing = view.querySelector('.palette');
  if (existing) { existing.remove(); return; }
  const pane = currentPane();
  const entries = [];
  for (const component of COMPONENTS) {
    if (!isAvailable(component.id)) continue;
    entries.push({
      title: `打开 ${component.name}`,
      hint: '组件',
      run: () => {
        if (pane) { addWorkTab(pane, component.id); renderShell(); }
        else createProject(component.id);
      },
    });
  }
  entries.push({ title: '新建项目', hint: '外壳', run: () => createProject() });
  entries.push({ title: '回到启动器', hint: '外壳', run: () => openLauncher() });
  entries.push({ title: '切换深色主题', hint: '外壳', run: () => {
    document.getElementById('theme').click();
  } });
  if (pane) {
    entries.push({ title: '切换分屏', hint: '外壳', run: () => {
      pane.split = !pane.split;
      pane.second = pane.split ? pane.tabs[0]?.id || null : null;
      renderShell();
    } });
  }
  for (const command of commandRegistry.values()) {
    entries.push({ title: command.title, hint: command.hint || '命令', run: command.run });
  }

  const overlay = el(`<div class="palette">
    <div class="palette-card">
      <input class="palette-input" placeholder="输入命令…" spellcheck="false">
      <div class="palette-list"></div>
    </div>
  </div>`);
  view.appendChild(overlay);
  const input = overlay.querySelector('.palette-input');
  const list = overlay.querySelector('.palette-list');
  let filtered = entries;
  let cursor = 0;

  const paint = () => {
    list.innerHTML = filtered.length
      ? filtered.map((entry, index) => `<div class="palette-row ${index === cursor ? 'active' : ''}" data-index="${index}">
          <span>${entry.title}</span><span class="palette-hint">${entry.hint}</span>
        </div>`).join('')
      : '<div class="palette-row muted">没有匹配的命令</div>';
    const active = list.querySelector('.palette-row.active');
    if (active) active.scrollIntoView({ block: 'nearest' });
  };
  const close = () => overlay.remove();
  const commit = () => {
    const entry = filtered[cursor];
    close();
    if (entry) entry.run();
  };

  input.addEventListener('input', () => {
    const query = input.value.trim().toLowerCase();
    filtered = query ? entries.filter((entry) => entry.title.toLowerCase().includes(query)) : entries;
    cursor = 0;
    paint();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.preventDefault(); close(); }
    else if (event.key === 'ArrowDown') { event.preventDefault(); cursor = Math.min(cursor + 1, filtered.length - 1); paint(); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); cursor = Math.max(cursor - 1, 0); paint(); }
    else if (event.key === 'Enter') { event.preventDefault(); commit(); }
  });
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) { close(); return; }
    const row = event.target.closest('.palette-row[data-index]');
    if (row) { cursor = Number(row.dataset.index); commit(); }
  });
  paint();
  input.focus();
}

document.addEventListener('keydown', (event) => {
  const mod = event.ctrlKey || event.metaKey;
  if (mod && event.shiftKey && event.key.toLowerCase() === 'p') { event.preventDefault(); openPalette(); }
  else if (mod && !event.shiftKey && event.key.toLowerCase() === 'k') { event.preventDefault(); openPalette(); }
});

/* ------------------------------------------------------------------ 组件挂载表 */

/* 组件中心使用同一份安装状态 */
window.studioInstalled = installed;
window.persistStudioInstalled = persistInstalled;
window.renderStudioShell = renderShell;
window.studioInstallComponent = install;

const PALETTE_ACTIONS = {
  codecraft: [['#cc-check', '对当前文件跑语法诊断', '代码'], ['#cc-run', '运行当前文件', '代码']],
  webviewer: [['#bv-back', '网页后退', '导航'], ['#bv-forward', '网页前进', '导航'], ['#bv-reload', '刷新网页', '导航'], ['#bv-find-open', '页内查找', '搜索'], ['#bv-downloads', '打开下载管理器', '浏览器']],
  mediacraft: [['#mc-export', '导出 WebM', '导出'], ['#mc-srt-export', '导出 SRT 字幕', '导出'], ['#mc-frame', '导出当前帧', '导出']],
  paintcraft: [['#pc-export', '导出 PNG', '导出'], ['#pc-undo', '撤销', '编辑'], ['#pc-redo', '重做', '编辑'], ['#pc-fit', '画布适应窗口', '视图']],
  office: [['#oc-save', '保存表格项目', '保存'], ['#oc-export', '导出表格', '导出'], ['#oc-open', '打开表格项目', '文件']],
  vmcraft: [['#vm-refresh', '刷新虚拟机列表', '虚拟机'], ['#vm-scan', '扫描本机虚拟机', '虚拟机']],
};

const registerPaletteActions = (componentId, host) => {
  for (const [selector, title, hint] of PALETTE_ACTIONS[componentId] || []) {
    registerCommand({
      id: `${componentId}.${selector}`,
      title,
      hint,
      run: () => {
        const target = host.querySelector(selector);
        if (target) target.click();
        else toast('当前界面没有这个操作', 'bad');
      },
    });
  }
};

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
  const filePath = await saveFileDialog({ defaultPath, filters });
  if (!filePath) return null;
  await window.studio.writeText(filePath, text);
  toast('已保存');
  return filePath;
}

async function saveBase64(defaultPath, filters, dataUrl) {
  const filePath = await saveFileDialog({ defaultPath, filters });
  if (!filePath) return null;
  await window.studio.writeBase64(filePath, dataUrl);
  toast('已保存');
  return filePath;
}

/* ------------------------------------------------------------------ 启动 */

backBtn.addEventListener('click', openLauncher);
document.getElementById('theme').addEventListener('click', () => {
  const root = document.documentElement;
  root.dataset.theme = root.dataset.theme === 'dark' ? '' : 'dark';
});
window.studio.info().then((info) => { document.getElementById('version').textContent = `v${info.version}`; }).catch(() => null);

window.studioDebug = { state, restoreSession, persistSession, renderShell, openLauncher, openPalette };
if (restoreSession()) renderShell();
else openLauncher();
