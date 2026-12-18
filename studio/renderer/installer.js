/* 组件中心：内置组件的启用/停用（真实状态），以及运行环境的真实探测（版本来自命令行，下载走系统浏览器）。 */

(function () {
  const INTERNAL = [
    { id: 'codecraft', group: '开发', name: 'CodeCraft', desc: '编辑器与调试台：多光标、查找替换、大纲、真实编译诊断、终端与 Git' },
    { id: 'webviewer', group: '网络', name: 'WebViewer', desc: 'Chromium 内核浏览器：多标签、页内查找、缩放、下载管理、开发者工具' },
    { id: 'mediacraft', group: '媒体', name: 'MediaCraft', desc: '多轨时间线：视频/音频/字幕、波形、关键帧、滤镜、WebM 导出' },
    { id: 'paintcraft', group: '创作', name: 'PaintCraft', desc: '分层绘图：笔刷、油漆桶、选区、文字、滤镜、PNG 导出' },
    { id: 'office', group: '办公', name: 'OfficeCraft', desc: '文档 / 表格 / 演示：公式引擎、函数库、放映' },
    { id: 'vmcraft', group: '虚拟化', name: 'VMCraft', desc: '虚拟机与沙盘：VBoxManage 建启停删、Windows 沙盘、镜像下载' },
  ];

  const RUNTIMES = [
    {
      id: 'edge', group: '运行环境', name: 'Microsoft Edge',
      probe: 'powershell -NoProfile -Command "(Get-Item \'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe\' -ErrorAction SilentlyContinue).VersionInfo.ProductVersion"',
      url: 'https://www.microsoft.com/edge', hint: 'WebViewer 使用系统 Chromium 内核；缺失时页面可能无法渲染。',
    },
    {
      id: 'webview2', group: '运行环境', name: 'WebView2 运行时',
      probe: 'reg query "HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\EdgeUpdate\\Clients\\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}" /v pv',
      url: 'https://developer.microsoft.com/microsoft-edge/webview2/', hint: 'Electron 之外的嵌入网页能力依赖它。',
    },
    {
      id: 'node', group: '运行环境', name: 'Node.js',
      probe: 'node -v',
      url: 'https://nodejs.org/', hint: 'CodeCraft 运行 JavaScript 与诊断语法需要它。',
    },
    {
      id: 'python', group: '运行环境', name: 'Python',
      probe: 'python -V',
      url: 'https://www.python.org/downloads/', hint: 'CodeCraft 运行 Python 与 py_compile 诊断需要它。',
    },
    {
      id: 'gcc', group: '运行环境', name: 'GCC (MinGW)',
      probe: 'gcc --version',
      url: 'https://www.msys2.org/', hint: '编译 C/C++ 并使用 gcc -fsyntax-only 诊断。',
    },
    {
      id: 'git', group: '运行环境', name: 'Git for Windows',
      probe: 'git --version',
      url: 'https://git-scm.com/download/win', hint: 'CodeCraft 的源代码管理面板与工作区提交需要它。',
    },
    {
      id: 'vmware', group: '运行环境', name: 'VMware Workstation',
      probe: 'vmrun -T ws list',
      url: 'https://www.vmware.com/products/desktop-hypervisor/workstation-and-fusion', hint: 'VMCraft 本地虚拟机管理通过 vmrun 驱动 Workstation。',
    },
    {
      id: 'esx', group: '运行环境', name: 'ESXi / vCenter',
      probe: 'ping -n 1 -w 800 127.0.0.1',
      url: 'https://www.vmware.com/products/cloud-infrastructure/vsphere', hint: 'ESXi/vCenter 为远程主机：在 VMCraft 里填主机、账号、密码即可通过 vSphere API 直连。',
    },
  ];

  window.mountInstaller = function mountInstaller(host) {
    const state = { probes: new Map(), busy: false };

    const shell = () => {
      host.innerHTML = `
        <div class="ic">
          <div class="ic-bar">
            <strong>组件中心</strong>
            <span class="ic-sub" id="ic-summary"></span>
            <span class="ic-flex"></span>
            <button class="ic-btn" id="ic-rescan">重新检测</button>
          </div>
          <div class="ic-body">
            <div class="ic-section">
              <div class="ic-section-head">内置组件 <span class="ic-hint">随应用分发，启用后出现在主界面</span></div>
              <div class="ic-list" id="ic-internal"></div>
            </div>
            <div class="ic-section">
              <div class="ic-section-head">运行环境 <span class="ic-hint">版本来自本机命令行实时探测</span></div>
              <div class="ic-list" id="ic-runtime"></div>
            </div>
          </div>
        </div>`;

      host.querySelector('#ic-rescan').addEventListener('click', () => scanAll());
      paintInternal();
      paintRuntimes();
      scanAll();
    };

    const paintInternal = () => {
      const listHost = host.querySelector('#ic-internal');
      const groups = [...new Set(INTERNAL.map((item) => item.group))];
      listHost.innerHTML = groups.map((group) => `
        <div class="ic-group">${group}</div>
        ${INTERNAL.filter((item) => item.group === group).map((item) => {
          const on = window.studioInstalled.has(item.id);
          return `<div class="ic-row">
            <div class="ic-row-main"><div class="ic-name">${item.name}</div><div class="ic-desc">${item.desc}</div></div>
            <button class="ic-btn ${on ? '' : 'primary'}" data-toggle="${item.id}">${on ? '停用' : '启用'}</button>
          </div>`;
        }).join('')}`).join('');
      listHost.querySelectorAll('[data-toggle]').forEach((node) => node.addEventListener('click', () => {
        const id = node.dataset.toggle;
        if (window.studioInstalled.has(id)) window.studioInstalled.delete(id);
        else window.studioInstalled.add(id);
        window.persistStudioInstalled();
        window.renderStudioShell();
        paintInternal();
        paintSummary();
      }));
      paintSummary();
    };

    const paintRuntimes = () => {
      const listHost = host.querySelector('#ic-runtime');
      listHost.innerHTML = RUNTIMES.map((runtime) => {
        const probe = state.probes.get(runtime.id);
        const status = probe === undefined ? '检测中…' : probe.ok ? probe.version : '未检测到';
        const cls = probe === undefined ? '' : probe.ok ? 'ok' : 'bad';
        return `<div class="ic-row">
          <div class="ic-row-main">
            <div class="ic-name">${runtime.name} <span class="ic-status ${cls}">${status}</span></div>
            <div class="ic-desc">${runtime.hint}</div>
          </div>
          <button class="ic-btn" data-open="${runtime.id}">${probe && probe.ok ? '官网' : '下载'}</button>
        </div>`;
      }).join('');
      listHost.querySelectorAll('[data-open]').forEach((node) => node.addEventListener('click', () => {
        const runtime = RUNTIMES.find((item) => item.id === node.dataset.open);
        if (runtime) window.studio.runProcess({ command: `start "" "${runtime.url}"` });
      }));
    };

    const paintSummary = () => {
      const enabled = INTERNAL.filter((item) => window.studioInstalled.has(item.id)).length;
      const ready = [...state.probes.values()].filter((probe) => probe.ok).length;
      host.querySelector('#ic-summary').textContent = `${enabled}/${INTERNAL.length} 个组件启用 · ${ready}/${RUNTIMES.length} 项运行环境就绪`;
    };

    const probeOne = (runtime) => new Promise((resolve) => {
      const finish = (ok, version) => {
        state.probes.set(runtime.id, { ok, version });
        resolve();
      };
      const timer = setTimeout(() => finish(false, ''), 8000);
      window.studio.runProcess({ command: runtime.probe }).then((result) => {
        if (!result || !result.ok) { clearTimeout(timer); finish(false, ''); return; }
        let output = '';
        const offOut = window.studio.onProcessOutput((payload) => { if (payload.id === result.id) output += payload.text; });
        const offExit = window.studio.onProcessExit((payload) => {
          if (payload.id !== result.id) return;
          clearTimeout(timer);
          if (typeof offOut === 'function') offOut();
          if (typeof offExit === 'function') offExit();
          const text = output.replace(/\r/g, '').trim();
          const version = (/(\d+\.\d+(\.\d+)*)/.exec(text) || [])[1] || '';
          finish(Boolean(text && version && payload.code === 0), version ? `v${version}` : '');
        });
      }).catch(() => { clearTimeout(timer); finish(false, ''); });
    });

    const scanAll = async () => {
      if (state.busy) return;
      state.busy = true;
      state.probes.clear();
      paintRuntimes();
      for (const runtime of RUNTIMES) {
        await probeOne(runtime);
        paintRuntimes();
        paintSummary();
      }
      state.busy = false;
    };

    shell();
  };
})();
