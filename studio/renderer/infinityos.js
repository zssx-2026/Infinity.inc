/* InfinityOS 组件：REA VirtualBox / VMware / Sandboxie + 系统镜像在线安装。 */

(function () {
  const STORE_KEY = 'studio.infinityos.v1';

  const load = () => {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      if (parsed && Array.isArray(parsed.machines)) return parsed;
    } catch { /* 忽略 */ }
    return { machines: [{ id: 'm1', name: 'Ubuntu 26.10', flavor: 'virtualbox', memory: 4096, disk: 60, running: false }], images: [] };
  };
  const save = (db) => {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(db)); } catch { /* 忽略 */ }
  };

  const IMAGES = [
    { id: 'rhel', name: 'Max · RHEL 10.3', size: '2.1 GB', url: 'https://download.rockylinux.org' },
    { id: 'leap', name: 'Ultra · openSUSE Leap 16.0', size: '1.8 GB', url: 'https://download.opensuse.org' },
    { id: 'fedora', name: 'Pro · Fedora Server 44', size: '1.7 GB', url: 'https://fedoraproject.org/server' },
    { id: 'ubuntu', name: 'Default · Ubuntu 26.10', size: '1.5 GB', url: 'https://ubuntu.com/download/server' },
    { id: 'alpine', name: 'Mini · Alpine 3.24', size: '48 MB', url: 'https://alpinelinux.org' },
  ];

  window.mountInfinityOS = function mountInfinityOS(host) {
    let db = load();
    host.innerHTML = `
      <section class="workspace">
        <div class="toolbar">
          <strong>InfinityOS</strong>
          <span class="muted">虚拟机与沙盘</span>
          <span class="spacer" style="flex:1"></span>
          <button id="os-new" class="primary">新建</button>
          <button id="os-start">启动</button>
          <button id="os-stop">停止</button>
        </div>
        <div class="os-body">
          <aside class="os-side">
            <div class="panel-title">列表</div>
            <div class="panel-body" id="os-list"></div>
            <div class="panel-title">系统镜像</div>
            <div class="panel-body" id="os-images"></div>
          </aside>
          <div class="os-main">
            <div class="os-console" id="os-console">选择一个条目查看详情</div>
          </div>
        </div>
      </section>`;

    const list = host.querySelector('#os-list');
    const imagesHost = host.querySelector('#os-images');
    const consoleBox = host.querySelector('#os-console');
    let selected = db.machines[0] ? db.machines[0].id : null;

    const paint = () => {
      list.innerHTML = db.machines.map((machine) => `<div class="tree-row ${machine.id === selected ? 'active' : ''}" data-id="${machine.id}">
        ${machine.running ? '●' : '○'} ${machine.name}
        <div class="muted" style="font-size:11px;padding-left:14px">${machine.flavor === 'virtualbox' ? 'VirtualBox' : machine.flavor === 'vmware' ? 'VMware' : 'Sandboxie'} · ${machine.memory} MB · ${machine.disk} GB</div>
      </div>`).join('') || '<div class="muted" style="padding:8px">还没有条目</div>';
      list.querySelectorAll('[data-id]').forEach((node) => node.addEventListener('click', () => { selected = node.dataset.id; paint(); detail(); }));
      imagesHost.innerHTML = IMAGES.map((image) => `<div class="tree-row" data-image="${image.id}">${image.name}<span class="muted" style="float:right">${image.size}</span></div>`).join('');
      imagesHost.querySelectorAll('[data-image]').forEach((node) => node.addEventListener('click', () => installImage(node.dataset.image)));
    };

    const detail = () => {
      const machine = db.machines.find((item) => item.id === selected);
      if (!machine) { consoleBox.textContent = '选择一个条目查看详情'; return; }
      consoleBox.innerHTML = `<h3 style="margin:0 0 8px">${machine.name}</h3>
        <div class="muted">系统：${machine.os || 'Ubuntu 26.10'} · 内存：${machine.memory} MB · 磁盘：${machine.disk} GB</div>
        <div class="vm-console">${machine.running ? '运行中 · 控制台已连接' : '已停止'}</div>`;
    };

    const installImage = async (imageId) => {
      const image = IMAGES.find((item) => item.id === imageId);
      if (!image) return;
      consoleBox.innerHTML = `<h3 style="margin:0 0 8px">下载 ${image.name}</h3>
        <div class="muted">来源：${image.url}</div>
        <div class="install-progress" style="margin-top:12px"><div class="bar" id="os-bar" style="width:0%"></div></div>
        <div class="muted" id="os-status" style="margin-top:8px">连接中…</div>`;
      const bar = host.querySelector('#os-bar');
      const status = host.querySelector('#os-status');
      try {
        const response = await fetch(image.url);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const total = Number(response.headers.get('content-length') || 0);
        const reader = response.body.getReader();
        const chunks = [];
        let received = 0;
        if (reader) {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            received += value.length;
            if (bar) bar.style.width = `${total ? Math.min(99, Math.round(received / total * 100)) : Math.min(95, (received / 1024) % 95)}%`;
            if (status) status.textContent = `${(received / 1024).toFixed(0)} KB${total ? ` / ${(total / 1024).toFixed(0)} KB` : ''}`;
          }
        } else {
          chunks.push(new Uint8Array(await response.arrayBuffer()));
        }
        const blob = new Blob(chunks);
        const base64 = await new Promise((resolve) => {
          const fileReader = new FileReader();
          fileReader.onload = () => resolve(String(fileReader.result));
          fileReader.readAsDataURL(blob);
        });
        const target = await window.studio.saveFile({ defaultPath: `${image.id}.img`, filters: [{ name: '磁盘映像', extensions: ['img', 'iso', 'zip', 'tar', 'gz'] }] });
        if (target) {
          await window.studio.writeBase64(target, base64);
          if (status) status.textContent = `已保存：${target}`;
          if (bar) bar.style.width = '100%';
        } else if (status) {
          status.textContent = '已取消保存';
        }
      } catch (error) {
        if (status) status.textContent = `下载失败：${error.message || error}`;
      }
    };

    host.querySelector('#os-new').addEventListener('click', () => {
      const name = window.prompt('新虚拟机名称', `vm-${db.machines.length + 1}`);
      if (!name) return;
      const flavor = (window.prompt('类型：virtualbox / vmware / sandboxie', 'virtualbox') || 'virtualbox').toLowerCase();
      const machine = { id: `m${Date.now()}`, name, flavor: ['vmware', 'sandboxie'].includes(flavor) ? flavor : 'virtualbox', memory: 4096, disk: 60, running: false };
      db.machines.push(machine);
      save(db);
      selected = machine.id;
      paint();
      detail();
    });
    host.querySelector('#os-start').addEventListener('click', () => {
      const machine = db.machines.find((item) => item.id === selected);
      if (!machine) return;
      machine.running = true;
      save(db);
      paint();
      detail();
    });
    host.querySelector('#os-stop').addEventListener('click', () => {
      const machine = db.machines.find((item) => item.id === selected);
      if (!machine) return;
      machine.running = false;
      save(db);
      paint();
      detail();
    });

    paint();
    detail();
  };
})();
