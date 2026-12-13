/* 组件安装中心：在线安装、进度、卸载，安装后才能在主界面使用。 */

(function () {
  const SIZE_UNIT = (bytes) => (bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`);

  const CATALOG = [
    { id: 'codecraft', group: '开发', name: 'CodeCraft（REA: VSCode）', size: 620 * 1024 ** 2, source: 'https://update.code.visualstudio.com/latest/win32-x64/stable' },
    { id: 'visualstudio', group: '开发', name: 'Visual Studio 工作站（REA: Visual Studio）', size: 4.2 * 1024 ** 3, source: 'https://aka.ms/vs/17/release/vs_community.exe' },
    { id: 'hbuilderx', group: '开发', name: 'HBuilderX 工作区（REA: HBuilderX）', size: 780 * 1024 ** 2, source: 'https://download1.dcloud.net.cn/download/HBuilderX.4.24.2024041715.zip' },
    { id: 'webviewer', group: '网络', name: 'WebViewer 浏览器（REA: Edge / Chrome）', size: 540 * 1024 ** 2, source: 'https://www.microsoft.com/edge' },
    { id: 'idm', group: '网络', name: '下载管理器（REA: IDM）', size: 520 * 1024 ** 2, source: 'https://www.internetdownloadmanager.com/download.html' },
    { id: 'office', group: '办公', name: 'Infinity Office（REA: WPS / Microsoft 365 / LibreOffice）', size: 1.6 * 1024 ** 3, source: 'https://www.wps.com/download/' },
    { id: 'resolvecraft', group: '影音', name: 'ResolveCraft（REA: DaVinci Resolve 21）', size: 3.1 * 1024 ** 3, source: 'https://www.blackmagicdesign.com/products/davinciresolve' },
    { id: 'artcraft', group: '创作', name: 'ArtCraft 套件（REA: ArtCraft）', size: 2.4 * 1024 ** 3, source: 'https://github.com/Infinity-Studio-craft' },
    { id: 'virtualbox', group: '虚拟化', name: '虚拟化管理器（REA: VirtualBox）', size: 620 * 1024 ** 2, source: 'https://download.virtualbox.org/virtualbox/LATEST.TXT' },
    { id: 'vmware', group: '虚拟化', name: '虚拟机工作站（REA: VMware Workstation）', size: 780 * 1024 ** 2, source: 'https://www.vmware.com/products/workstation-pro.html' },
    { id: 'sandboxie', group: '虚拟化', name: '沙盘隔离器（REA: Sandboxie-Plus）', size: 510 * 1024 ** 2, source: 'https://github.com/sandboxie-plus/Sandboxie' },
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
