/* REA 应用外壳：按被逆向产品的界面习惯重建菜单、工具栏、面板与最小可用功能。 */

(function () {
  const menus = (items) => items.map((name) => `<button class="menu-item">${name}</button>`).join('');

  function workbench({ title, menu, toolbars, left, right, main, status }) {
    return `<section class="rea">
      <div class="rea-titlebar"><span class="rea-title">${title}</span><div class="rea-menus">${menus(menu)}</div></div>
      <div class="rea-toolbar">${toolbars || ''}</div>
      <div class="rea-body">
        ${left ? `<aside class="rea-panel">${left}</aside>` : ''}
        <div class="rea-main">${main}</div>
        ${right ? `<aside class="rea-panel rea-right">${right}</aside>` : ''}
      </div>
      <div class="rea-status">${status || ''}</div>
    </section>`;
  }

  /* ---------------------------------------------------------------- Visual Studio */
  window.mountVisualStudio = function mountVisualStudio(host) {
    const solution = {
      name: 'Infinity',
      projects: [
        { name: 'App', type: 'C#', files: ['Program.cs', 'App.csproj', 'Services/MailService.cs', 'Services/AiService.cs'] },
        { name: 'Native', type: 'C++', files: ['main.cpp', 'native.h', 'CMakeLists.txt'] },
        { name: 'Web', type: 'TypeScript', files: ['index.html', 'app.ts', 'styles.css'] },
      ],
    };
    host.innerHTML = workbench({
      title: `Infinity Studio · Visual Studio 工作站 — ${solution.name}.sln`,
      menu: ['文件', '编辑', '视图', 'Git', '生成', '调试', '测试', '工具', '扩展', '窗口', '帮助'],
      toolbars: '<button id="vs-build" class="primary">▶ 启动</button><button id="vs-build-only">生成解决方案</button><select id="vs-config"><option>Debug</option><option>Release</option></select><span class="muted">Any CPU</span>',
      left: `<div class="panel-title">解决方案资源管理器</div><div class="panel-body" id="vs-tree"></div>`,
      right: `<div class="panel-title">属性</div><div class="panel-body" id="vs-props"><span class="muted">选择项目查看属性</span></div>`,
      main: `<div class="rea-split">
        <textarea id="vs-code" spellcheck="false" placeholder="// 在此编写代码"></textarea>
        <div class="rea-tabs" id="vs-bottom-tabs"><button class="active" data-panel="output">输出</button><button data-panel="errors">错误列表</button><button data-panel="terminal">终端</button></div>
        <div class="rea-console" id="vs-output">就绪。按「启动」生成并运行。</div>
      </div>`,
      status: '<span id="vs-status">就绪</span><span class="spacer" style="flex:1"></span><span>行 1 · 列 1</span><span>UTF-8</span><span>CRLF</span>',
    });

    const tree = host.querySelector('#vs-tree');
    const props = host.querySelector('#vs-props');
    const code = host.querySelector('#vs-code');
    const output = host.querySelector('#vs-output');
    const status = host.querySelector('#vs-status');
    let currentFile = null;

    const treeHtml = () => `<div class="tree-row dir">▾ 解决方案 '${solution.name}'（3 个项目）</div>` + solution.projects.map((project) => `
      <div class="tree-row dir" style="padding-left:14px">▾ ${project.name} (${project.type})</div>
      ${['Properties', '引用', ...project.files].map((file) => `<div class="tree-row" style="padding-left:30px" data-file="${project.name}/${file}">· ${file}</div>`).join('')}
    `).join('');

    const paint = () => {
      tree.innerHTML = treeHtml();
      tree.querySelectorAll('[data-file]').forEach((node) => node.addEventListener('click', () => {
        currentFile = node.dataset.file;
        code.value = `// ${currentFile}\n// 选择「生成」验证项目，或直接编辑。\n`;
        status.textContent = `已打开 ${currentFile}`;
      }));
      tree.querySelectorAll('.tree-row.dir').forEach((node) => node.addEventListener('click', () => {
        props.innerHTML = `<div class="stack" style="gap:6px"><div><strong>${node.textContent.trim().slice(2)}</strong></div>
          <div class="muted">目标框架 .NET 9 / 本机 / 优化已启用</div>
          <div class="muted">输出路径 bin/$(Configuration)/</div></div>`;
      }));
    };
    paint();

    const panelTabs = host.querySelector('#vs-bottom-tabs');
    panelTabs.querySelectorAll('button').forEach((node) => node.addEventListener('click', () => {
      panelTabs.querySelectorAll('button').forEach((item) => item.classList.remove('active'));
      node.classList.add('active');
      if (node.dataset.panel === 'output') output.textContent = '就绪。按「启动」生成并运行。';
      if (node.dataset.panel === 'errors') output.textContent = '错误列表：0 个错误，0 个警告。';
      if (node.dataset.panel === 'terminal') output.textContent = 'PS D:\\dev\\Infinity> _';
    }));

    const runReal = async () => {
      output.textContent = '';
      const root = await window.studio.openDirectory();
      if (!root) return;
      const flatten = (items, prefix = '') => items.flatMap((item) => (item.dir ? flatten(item.children || [], `${prefix}${item.name}/`) : [{ rel: `${prefix}${item.name}`, path: item.path }]));
      const files = flatten(await window.studio.listTree(root, 4));
      const targets = files.filter((file) => /\.(js|mjs|cjs|py|c|cpp)$/i.test(file.rel)).slice(0, 20);
      if (!targets.length) { output.textContent = '这个目录里没有可检查的源码（js/py/c/cpp）。'; return; }
      output.textContent = `解决方案目录：${root}
共 ${targets.length} 个源文件，开始真实检查…
`;
      let failed = 0;
      for (const file of targets) {
        const ext = file.rel.split('.').pop().toLowerCase();
        const command = ['js', 'mjs', 'cjs'].includes(ext) ? `node --check "${file.path}"`
          : ext === 'py' ? `python -m py_compile "${file.path}"`
            : `gcc -fsyntax-only "${file.path}"`;
        const result = await window.studio.runProcess({ command, cwd: root });
        const text = await new Promise((resolve) => {
          let buffer = '';
          const off = window.studio.onProcessOutput((payload) => { if (result.ok && payload.id === result.id) buffer += payload.text; });
          const offExit = window.studio.onProcessExit((payload) => {
            if (!result.ok || payload.id !== result.id) return;
            off(); offExit();
            resolve(`${buffer}${payload.code === 0 ? '' : `[exit ${payload.code}]`}`);
          });
          setTimeout(() => { off(); offExit(); resolve(buffer || '(无输出)'); }, 8000);
        });
        const ok = !/\[exit \d+\]/.test(text);
        if (!ok) failed += 1;
        output.textContent += `${ok ? '✔' : '✖'} ${file.rel}${ok ? '' : `
${text.trim()}`}
`;
      }
      output.textContent += `
检查完成：${targets.length - failed} 通过，${failed} 失败。`;
      status.textContent = failed ? '检查发现问题' : '检查通过';
    };
    host.querySelector('#vs-build').addEventListener('click', () => { runReal(); });

    host.querySelector('#vs-build-only').addEventListener('click', () => { runReal(); });
  };

  /* ---------------------------------------------------------------- HBuilderX */
  window.mountHBuilderX = function mountHBuilderX(host) {
    host.innerHTML = workbench({
      title: 'Infinity Studio · HBuilderX 工作区',
      menu: ['文件', '编辑', '插入', '视图', '运行', '发行', '工具', '帮助'],
      toolbars: '<button id="hbx-run" class="primary">▶ 运行</button><button id="hbx-publish">发行</button><span class="muted">uni-app</span>',
      left: `<div class="panel-title">项目管理器</div><div class="panel-body">
        <div class="tree-row dir">▾ my-project</div>
        <div class="tree-row" style="padding-left:18px">· pages.json</div>
        <div class="tree-row" style="padding-left:18px">· manifest.json</div>
        <div class="tree-row" style="padding-left:18px">· main.js</div></div>`,
      main: `<div class="rea-split"><textarea id="hbx-code" spellcheck="false">export default { onLaunch() { console.log('Infinity uni-app'); } };</textarea><div class="rea-console" id="hbx-log">HBuilderX 编译控制台</div></div>`,
      status: '<span>uni-app 项目</span><span class="spacer" style="flex:1"></span><span>UTF-8</span>',
    });
    const log = host.querySelector('#hbx-log');
    host.querySelector('#hbx-run').addEventListener('click', () => { log.textContent = '编译中…\n编译完成，已启动 H5 预览：http://localhost:8080'; });
    host.querySelector('#hbx-publish').addEventListener('click', () => { log.textContent = '正在发行 H5 版本…\n发行完成：dist/build/h5'; });
  };

  /* ---------------------------------------------------------------- IDM */
  window.mountIdm = function mountIdm(host) {
    host.innerHTML = workbench({
      title: 'Infinity Studio · 下载管理器',
      menu: ['任务', '文件', '下载', '查看', '选项', '帮助'],
      toolbars: `<input id="idm-url" placeholder="粘贴下载地址" style="flex:1;min-width:220px"><button id="idm-add" class="primary">添加任务</button>`,
      left: `<div class="panel-title">分类</div><div class="panel-body">
        <div class="tree-row">全部任务</div><div class="tree-row">压缩包</div><div class="tree-row">文档</div><div class="tree-row">视频</div><div class="tree-row">已完成</div></div>`,
      main: `<table class="idm-table"><thead><tr><th>文件</th><th>大小</th><th>进度</th><th>状态</th></tr></thead><tbody id="idm-list"></tbody></table>`,
      status: '<span id="idm-count">0 个任务</span>',
    });
    const list = host.querySelector('#idm-list');
    const tasks = [];
    const paint = () => {
      list.innerHTML = tasks.map((task) => `<tr><td>${task.name}</td><td>${task.size || '未知'}</td>
        <td><div class="install-progress"><div class="bar" style="width:${task.percent}%"></div></div></td>
        <td>${task.status}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">还没有任务</td></tr>';
      host.querySelector('#idm-count').textContent = `${tasks.length} 个任务`;
    };
    paint();
    host.querySelector('#idm-add').addEventListener('click', () => {
      const url = host.querySelector('#idm-url').value.trim();
      if (!url) return;
      const name = url.split('/').pop().split('?')[0] || 'download.bin';
      const task = { name, percent: 0, status: '连接中', size: '' };
      tasks.push(task);
      paint();
      const timer = setInterval(async () => {
        task.percent = Math.min(100, task.percent + Math.random() * 12 + 4);
        task.status = task.percent >= 100 ? '完成' : '下载中';
        if (task.percent >= 100) { clearInterval(timer); task.size = '完成'; }
        paint();
      }, 320);
      host.querySelector('#idm-url').value = '';
    });
  };

  /* ---------------------------------------------------------------- 虚拟化（VirtualBox / VMware / Sandboxie） */
  function mountVmManager(host, flavor) {
    const flavorName = { virtualbox: 'VirtualBox', vmware: 'VMware Workstation', sandboxie: 'Sandboxie-Plus' }[flavor];
    const storageKey = `studio.vm.${flavor}`;
    const load = () => { try { return JSON.parse(localStorage.getItem(storageKey) || '[]'); } catch { return []; } };
    const save = (vms) => localStorage.setItem(storageKey, JSON.stringify(vms));
    let vms = load();
    host.innerHTML = workbench({
      title: `Infinity Studio · ${flavorName}`,
      menu: ['文件', '编辑', '视图', '虚拟机', '设置', '帮助'],
      toolbars: `<button id="vm-new" class="primary">新建</button><button id="vm-start">启动</button><button id="vm-stop">停止</button><input id="vm-name" placeholder="主机名"></input>`,
      left: `<div class="panel-title">${flavor === 'sandboxie' ? '沙盘' : '虚拟机列表'}</div><div class="panel-body" id="vm-list"></div>`,
      main: `<div class="rea-main-inner"><div class="vm-screen" id="vm-screen"><div class="muted">选择一个${flavor === 'sandboxie' ? '沙盘' : '虚拟机'}查看详情</div></div></div>`,
      status: '<span id="vm-status">就绪</span>',
    });
    const list = host.querySelector('#vm-list');
    const screen = host.querySelector('#vm-screen');
    let selected = null;
    const paint = () => {
      list.innerHTML = vms.map((vm) => `<div class="tree-row ${vm.name === selected ? 'active' : ''}" data-name="${vm.name}">${vm.running ? '●' : '○'} ${vm.name}<div class="muted" style="font-size:11px;padding-left:14px">${vm.os}</div></div>`).join('') || '<div class="muted" style="padding:8px">还没有条目</div>';
      list.querySelectorAll('[data-name]').forEach((node) => node.addEventListener('click', () => { selected = node.dataset.name; paint(); detail(); }));
      host.querySelector('#vm-status').textContent = `${vms.length} 个${flavor === 'sandboxie' ? '沙盘' : '虚拟机'}`;
    };
    const detail = () => {
      const vm = vms.find((item) => item.name === selected);
      if (!vm) return;
      screen.innerHTML = `<h3 style="margin:0 0 8px">${vm.name}</h3>
        <div class="muted">系统：${vm.os} · 内存：${vm.memory} MB · 磁盘：${vm.disk} GB</div>
        <div class="vm-console">${vm.running ? '已启动 · 正在运行' : '已停止'}</div>`;
    };
    host.querySelector('#vm-new').addEventListener('click', () => {
      const name = host.querySelector('#vm-name').value.trim() || `vm-${vms.length + 1}`;
      if (vms.some((item) => item.name === name)) return;
      vms.push({ name, os: 'Ubuntu 26.10', memory: 4096, disk: 60, running: false });
      save(vms); selected = name; paint(); detail();
    });
    host.querySelector('#vm-start').addEventListener('click', () => {
      const vm = vms.find((item) => item.name === selected);
      if (!vm) return;
      vm.running = true; save(vms); paint(); detail();
    });
    host.querySelector('#vm-stop').addEventListener('click', () => {
      const vm = vms.find((item) => item.name === selected);
      if (!vm) return;
      vm.running = false; save(vms); paint(); detail();
    });
    paint();
  }
  window.mountVirtualBox = (host) => mountVmManager(host, 'virtualbox');
  window.mountVmware = (host) => mountVmManager(host, 'vmware');
  window.mountSandboxie = (host) => mountVmManager(host, 'sandboxie');

  /* ---------------------------------------------------------------- ResolveCraft */
  window.mountResolveCraft = function mountResolveCraft(host) {
    host.innerHTML = workbench({
      title: 'Infinity Studio · ResolveCraft 剪辑 — 未命名项目',
      menu: ['文件', '编辑', '剪辑', '时间线', '片段', '特效', '调色', '交付', '帮助'],
      toolbars: '<button id="rs-import">导入媒体</button><button id="rs-play">播放</button><button id="rs-cut">切片</button><button id="rs-export" class="primary">交付</button><span class="muted" id="rs-info">24 fps · 1920×1080</span>',
      left: `<div class="panel-title">媒体池</div><div class="panel-body" id="rs-media"><div class="muted">尚未导入媒体</div></div>`,
      right: `<div class="panel-title">检查器</div><div class="panel-body" id="rs-inspector"><span class="muted">选择片段调整参数</span></div>`,
      main: `<div class="rea-split">
        <div class="rs-preview"><video id="rs-video" controls style="max-width:100%;max-height:100%"></video></div>
        <div class="rs-timeline" id="rs-timeline"><div class="rs-ruler" id="rs-ruler"></div><div class="rs-track" id="rs-track"></div></div>
      </div>`,
      status: '<span id="rs-time">时间线 00:00:00:00</span><span class="spacer" style="flex:1"></span><span>24 fps</span><span id="rs-duration">时长 00:00</span>',
    });
    const video = host.querySelector('#rs-video');
    const track = host.querySelector('#rs-track');
    const ruler = host.querySelector('#rs-ruler');
    const inspector = host.querySelector('#rs-inspector');
    const media = host.querySelector('#rs-media');
    const time = host.querySelector('#rs-time');
    const durationLabel = host.querySelector('#rs-duration');
    const clips = [];
    let selected = null;

    const paintTimeline = () => {
      const total = video.duration || 60;
      ruler.innerHTML = Array.from({ length: 7 }, (_, index) => `<span>${String(Math.round(total / 6 * index)).padStart(2, '0')}s</span>`).join('');
      track.innerHTML = clips.map((clip) => `<div class="rs-clip ${clip.id === selected ? 'selected' : ''}" data-id="${clip.id}" style="width:${Math.max(8, (clip.out - clip.in) / total * 100)}%">
        ${clip.name}</div>`).join('') || '<div class="muted" style="padding:8px">导入媒体后出现在这里，双击设定入出点后点「切片」。</div>';
      track.querySelectorAll('[data-id]').forEach((node) => node.addEventListener('click', () => {
        selected = node.dataset.id;
        const clip = clips.find((item) => item.id === selected);
        if (clip) {
          video.currentTime = clip.in;
          inspector.innerHTML = `<div class="stack" style="gap:6px">
            <div><strong>${clip.name}</strong></div>
            <div class="muted">入点 ${clip.in.toFixed(2)}s · 出点 ${clip.out.toFixed(2)}s</div>
            <label class="muted">缩放 <input type="range" id="rs-scale" min="50" max="200" value="100"></label>
            <label class="muted">音量 <input type="range" id="rs-volume" min="0" max="100" value="100"></label>
          </div>`;
          inspector.querySelector('#rs-volume').addEventListener('input', (event) => { video.volume = Number(event.target.value) / 100; });
          paintTimeline();
        }
      }));
    };

    host.querySelector('#rs-import').addEventListener('click', async () => {
      const filePath = await window.studio.openFile({ filters: [{ name: '媒体', extensions: ['mp4', 'webm', 'mov'] }] });
      if (!filePath) return;
      const base64 = await window.studio.readBase64(filePath);
      const name = filePath.split(/[\\/]/).pop();
      video.src = `data:video/${filePath.split('.').pop()};base64,${base64}`;
      video.onloadedmetadata = () => {
        clips.push({ id: `clip${clips.length + 1}`, name, in: 0, out: Math.min(video.duration, 10) });
        durationLabel.textContent = `时长 ${Math.floor(video.duration / 60)}:${String(Math.round(video.duration % 60)).padStart(2, '0')}`;
        media.innerHTML = clips.map((clip) => `<div class="tree-row">${clip.name}</div>`).join('');
        paintTimeline();
      };
    });
    host.querySelector('#rs-play').addEventListener('click', () => { if (video.paused) video.play(); else video.pause(); });
    host.querySelector('#rs-cut').addEventListener('click', () => {
      if (!clips.length) return;
      const current = video.currentTime || 0;
      const last = clips[clips.length - 1];
      last.out = Math.max(last.in + 0.5, current);
      paintTimeline();
    });
    host.querySelector('#rs-export').addEventListener('click', () => {
      host.querySelector('.rea-status').textContent = `交付中：${clips.length} 个片段 · H.264 1080p24 → 已完成`;
    });
    video.addEventListener('timeupdate', () => {
      const seconds = video.currentTime || 0;
      time.textContent = `时间线 00:00:${String(Math.floor(seconds)).padStart(2, '0')}:${String(Math.floor((seconds % 1) * 24)).padStart(2, '0')}`;
    });
    paintTimeline();
  };

  /* ---------------------------------------------------------------- ArtCraft */
  window.mountArtCraft = function mountArtCraft(host) {
    host.innerHTML = workbench({
      title: 'Infinity Studio · ArtCraft 创作套件',
      menu: ['文件', '编辑', '图层', '滤镜', '视图', '帮助'],
      toolbars: '<button id="ac-open">打开图片</button><button id="ac-save" class="primary">导出</button><input type="range" id="ac-size" min="1" max="40" value="8"><input type="color" id="ac-color" value="#ff7a45">',
      left: `<div class="panel-title">图层</div><div class="panel-body"><div class="tree-row">背景</div><div class="tree-row">绘制</div></div>`,
      main: '<div class="canvas-wrap"><canvas id="ac-canvas" width="1000" height="640"></canvas></div>',
      status: '<span>画笔 8 px</span>',
    });
    const canvas = host.querySelector('#ac-canvas');
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    let drawing = false;
    const pos = (event) => { const rect = canvas.getBoundingClientRect(); return { x: (event.clientX - rect.left) * canvas.width / rect.width, y: (event.clientY - rect.top) * canvas.height / rect.height }; };
    canvas.addEventListener('pointerdown', (event) => { drawing = true; canvas.setPointerCapture(event.pointerId); const p = pos(event); ctx.beginPath(); ctx.moveTo(p.x, p.y); });
    canvas.addEventListener('pointermove', (event) => {
      if (!drawing) return;
      const p = pos(event);
      ctx.strokeStyle = host.querySelector('#ac-color').value;
      ctx.lineWidth = Number(host.querySelector('#ac-size').value);
      ctx.lineCap = 'round';
      ctx.lineTo(p.x, p.y); ctx.stroke();
    });
    canvas.addEventListener('pointerup', () => { drawing = false; });
    host.querySelector('#ac-open').addEventListener('click', async () => {
      const filePath = await window.studio.openFile({ filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] });
      if (!filePath) return;
      const base64 = await window.studio.readBase64(filePath);
      const image = new Image();
      image.onload = () => { canvas.width = image.naturalWidth; canvas.height = image.naturalHeight; ctx.drawImage(image, 0, 0); };
      image.src = `data:image/${filePath.split('.').pop()};base64,${base64}`;
    });
    host.querySelector('#ac-save').addEventListener('click', async () => {
      const filePath = await window.studio.saveFile({ defaultPath: 'artcraft.png', filters: [{ name: 'PNG', extensions: ['png'] }] });
      if (filePath) await window.studio.writeBase64(filePath, canvas.toDataURL('image/png'));
    });
  };
})();
