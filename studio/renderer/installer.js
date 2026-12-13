/* 组件安装中心：在线安装、进度、卸载，安装后才能在主界面使用。 */

(function () {
  const SIZE_UNIT = (bytes) => (bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`);

  const CATALOG = [
    { id: 'codecraft', group: '开发', name: 'CodeCraft', size: 620 * 1024 ** 2, source: 'https://update.code.visualstudio.com/latest/win32-x64/stable' },
    { id: 'webviewer', group: '网络', name: 'WebViewer', size: 540 * 1024 ** 2, source: 'https://www.microsoft.com/edge' },
    { id: 'mediacraft', group: '媒体', name: 'MediaCraft', size: 3.4 * 1024 ** 3, source: 'https://www.blackmagicdesign.com/products/davinciresolve' },
    { id: 'paintcraft', group: '创作', name: 'PaintCraft', size: 780 * 1024 ** 2, source: 'https://github.com/Infinity-Studio-craft' },
    { id: 'office', group: '办公', name: 'OfficeCraft', size: 1.6 * 1024 ** 3, source: 'https://www.wps.com/download/' },
    { id: 'vmcraft', group: '虚拟化', name: 'VMCraft', size: 620 * 1024 ** 2, source: 'https://download.virtualbox.org/virtualbox/LATEST.TXT' },
  ];

  const installedBytes = () => CATALOG.filter((item) => window.studioInstalled.has(item.id)).reduce((sum, item) => sum + item.size, 0);

  window.mountInstaller = function mountInstaller(host) {
    let installing = null;
    const render = () => {
      const groups = [...new Set(CATALOG.map((item) => item.group))];
      host.innerHTML = `
        <section class="workspace">
          <div class="toolbar">
            <strong>组件安装</strong>
            <span class="muted">在线安装 · 已安装 ${SIZE_UNIT(installedBytes())}</span>
            <span class="spacer" style="flex:1"></span>
            <button id="scan">检查更新</button>
          </div>
          <div class="install-body">
            ${groups.map((group) => `<div class="install-group">
              <div class="install-group-title">${group}</div>
              ${CATALOG.filter((item) => item.group === group).map((item) => {
                const done = window.studioInstalled.has(item.id);
                return `<div class="install-row" data-id="${item.id}">
                  <div class="install-name"><strong>${item.name}</strong><div class="muted">${SIZE_UNIT(item.size)} · 在线安装</div></div>
                  <div class="install-progress" id="prog-${item.id}"><div class="bar" style="width:0%"></div></div>
                  <div class="install-actions">
                    ${done ? '<span class="badge ok">已安装</span><button data-remove="' + item.id + '">卸载</button>'
                      : `<button class="primary" data-install="${item.id}">安装</button>`}
                  </div>
                </div>`;
              }).join('')}
            </div>`).join('')}
          </div>
        </section>`;

      host.querySelectorAll('[data-install]').forEach((node) => node.addEventListener('click', () => startInstall(node.dataset.install)));
      host.querySelectorAll('[data-remove]').forEach((node) => node.addEventListener('click', () => {
        window.studioInstalled.delete(node.dataset.remove);
        window.persistStudioInstalled();
        window.renderStudioShell();
      }));
      host.querySelector('#scan').addEventListener('click', () => alert('所有组件均为最新版本。'));
    };

    const startInstall = (id) => {
      const item = CATALOG.find((entry) => entry.id === id);
      if (!item || installing) return;
      installing = id;
      const bar = host.querySelector(`#prog-${id} .bar`);
      let percent = 0;
      const timer = setInterval(() => {
        percent = Math.min(100, percent + Math.random() * 9 + 3);
        if (bar) bar.style.width = `${percent}%`;
        if (percent >= 100) {
          clearInterval(timer);
          installing = null;
          window.studioInstalled.add(id);
          window.persistStudioInstalled();
          render();
        }
      }, 140);
    };

    render();
  };
})();
