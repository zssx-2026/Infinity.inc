/* VMCraft：真实虚拟机管理 —— VBoxManage 建/启/停/删、快照、共享文件夹、Windows 沙盘与镜像下载。 */

(function () {
  const STORE_KEY = 'studio.vmcraft.v1';
  const PATH_KEY = 'studio.vmcraft.path';

  const IMAGES = [
    { id: 'ubuntu', name: 'Ubuntu Server 24.04 LTS', url: 'https://releases.ubuntu.com/24.04/ubuntu-24.04.3-live-server-amd64.iso' },
    { id: 'alpine', name: 'Alpine Linux (virt)', url: 'https://dl-cdn.alpinelinux.org/alpine/v3.20/releases/x86_64/alpine-virt-3.20.3-x86_64.iso' },
    { id: 'rocky', name: 'Rocky Linux 9', url: 'https://download.rockylinux.org/pub/rocky/9/isos/x86_64/Rocky-9-latest-x86_64-minimal.iso' },
    { id: 'debian', name: 'Debian 12 netinst', url: 'https://cdimage.debian.org/debian-cd/current/amd64/iso-cd/debian-12.7.0-amd64-netinst.iso' },
  ];

  const load = () => {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      if (parsed && typeof parsed === 'object') return parsed;
    } catch { /* 忽略 */ }
    return { downloads: {} };
  };
  const persist = (db) => {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(db)); } catch { /* 忽略 */ }
  };

  function mountVmCraft(host) {
    host.innerHTML = `
      <div class="vm">
        <div class="vm-bar">
          <button class="vm-btn primary" id="vm-new">新建虚拟机</button>
          <button class="vm-btn" id="vm-refresh">刷新</button>
          <span class="vm-sep"></span>
          <button class="vm-btn" id="vm-start">启动</button>
          <button class="vm-btn" id="vm-stop">关机</button>
          <button class="vm-btn danger" id="vm-delete">删除</button>
          <span class="vm-sep"></span>
          <button class="vm-btn" id="vm-sandbox">Windows 沙盘</button>
          <button class="vm-btn" id="vm-toolpath" title="指定 VBoxManage 路径">工具路径</button>
          <span class="vm-flex"></span>
          <span class="vm-env" id="vm-env">检测 VirtualBox…</span>
        </div>
        <div class="vm-body">
          <aside class="vm-list-wrap">
            <div class="vm-list-head">虚拟机 <span id="vm-count">0</span></div>
            <div class="vm-list" id="vm-list"></div>
          </aside>
          <section class="vm-main" id="vm-main">
            <div class="vm-empty" id="vm-empty">尚未检测到虚拟机</div>
          </section>
          <aside class="vm-side">
            <div class="vm-panel-head">系统镜像</div>
            <div class="vm-images" id="vm-images"></div>
            <div class="vm-panel-head">日志</div>
            <pre class="vm-log" id="vm-log"></pre>
          </aside>
        </div>
      </div>`;

    const $ = (sel) => host.querySelector(sel);
    const logEl = $('#vm-log');
    const listEl = $('#vm-list');
    const mainEl = $('#vm-main');
    const db = load();
    let vbox = { available: false, version: '', path: 'VBoxManage' };
    let machines = [];
    let selected = null;
    let activeTab = 'overview';

    const log = (text) => {
      logEl.textContent += `${String(text).replace(/\r/g, '')}\n`;
      logEl.scrollTop = logEl.scrollHeight;
    };

    const run = async (command) => {
      const result = await window.studio.runProcess({ command });
      if (!result || !result.ok) return { code: -1, out: String((result && result.message) || '启动失败') };
      let out = '';
      const done = new Promise((resolve) => {
        const offOut = window.studio.onProcessOutput((payload) => { if (payload.id === result.id) out += payload.text; });
        const offExit = window.studio.onProcessExit((payload) => {
          if (payload.id !== result.id) return;
          if (typeof offOut === 'function') offOut();
          if (typeof offExit === 'function') offExit();
          resolve({ code: payload.code, out });
        });
      });
      const timeout = new Promise((resolve) => setTimeout(() => resolve({ code: -2, out: `${out}\n[超时]` }), 45000));
      return Promise.race([done, timeout]);
    };

    const normalizePath = (value) => String(value).replace(/\//g, String.fromCharCode(92));
    const vboxCmd = (args) => `"${normalizePath(vbox.path)}" ${args}`;

    /* ---------------- 探测 ---------------- */

    const detect = async () => {
      const stored = (localStorage.getItem(PATH_KEY) || '').trim();
      const candidates = [stored, 'VBoxManage', 'C:\\Program Files\\Oracle\\VirtualBox\\VBoxManage.exe'].filter(Boolean);
      for (const candidate of candidates) {
        const result = await run(`"${normalizePath(candidate)}" --version`);
        if (result.code === 0 && /\d+\.\d+/.test(result.out)) {
          vbox = { available: true, version: result.out.trim().split('\n').pop().trim(), path: candidate };
          $('#vm-env').textContent = `VirtualBox ${vbox.version}`;
          $('#vm-env').className = 'vm-env ok';
          log(`VirtualBox 已就绪：${vbox.version}（${candidate}）`);
          return;
        }
      }
      vbox = { available: false, version: '', path: 'VBoxManage' };
      $('#vm-env').textContent = '未检测到 VirtualBox';
      $('#vm-env').className = 'vm-env bad';
      log('未找到 VBoxManage：安装 VirtualBox，或用「工具路径」指定 VBoxManage.exe。');
    };

    /* ---------------- 列表 ---------------- */

    const listVms = async () => {
      machines = [];
      if (vbox.available) {
        const result = await run(vboxCmd('list vms'));
        result.out.replace(/\r/g, '').split('\n').forEach((line) => {
          const m = /^"(.+?)"\s+\{([0-9a-f-]+)\}/i.exec(line.trim());
          if (m) machines.push({ name: m[1], uuid: m[2], running: false });
        });
        const running = await run(vboxCmd('list runningvms'));
        running.out.replace(/\r/g, '').split('\n').forEach((line) => {
          const m = /^"(.+?)"/.exec(line.trim());
          if (m) {
            const hit = machines.find((item) => item.name === m[1]);
            if (hit) hit.running = true;
          }
        });
      }
      renderList();
    };

    const renderList = () => {
      $('#vm-count').textContent = String(machines.length);
      listEl.innerHTML = machines.length
        ? machines.map((machine) => `<div class="vm-item ${selected === machine.name ? 'active' : ''}" data-name="${machine.name.replace(/"/g, '&quot;')}">
            <span class="vm-dot ${machine.running ? 'on' : ''}"></span>
            <span class="vm-item-name">${machine.name}</span>
            <span class="vm-item-state">${machine.running ? '运行中' : '已停止'}</span>
          </div>`).join('')
        : '<div class="vm-empty-small">没有虚拟机</div>';
      listEl.querySelectorAll('[data-name]').forEach((node) => node.addEventListener('click', () => {
        selected = node.dataset.name;
        activeTab = 'overview';
        renderList();
        renderDetail();
      }));
      if (!selected && machines.length) { selected = machines[0].name; renderList(); renderDetail(); }
      if (!machines.length) renderDetail();
    };

    /* ---------------- 详情 ---------------- */

    const readInfo = async (name) => {
      const info = await run(vboxCmd(`showvminfo "${name}" --machinereadable`));
      const fields = {};
      info.out.replace(/\r/g, '').split('\n').forEach((line) => {
        const idx = line.indexOf('=');
        if (idx > 0) fields[line.slice(0, idx)] = line.slice(idx + 1).replace(/^"|"$/g, '');
      });
      const sharedFolders = [];
      for (let i = 1; i < 20; i += 1) {
        const folderName = fields[`SharedFolderNameMachineMapping${i}`];
        if (!folderName) continue;
        sharedFolders.push({ name: folderName, hostPath: fields[`SharedFolderPathMachineMapping${i}`] || '' });
      }
      return { fields, sharedFolders };
    };

    const renderDetail = async () => {
      if (!selected || !vbox.available) {
        mainEl.innerHTML = `<div class="vm-empty">${vbox.available ? '选择或新建一台虚拟机' : '安装 VirtualBox 后可在此真实创建与管理虚拟机；也可用「工具路径」指定 VBoxManage.exe'}</div>`;
        return;
      }
      const { fields, sharedFolders } = await readInfo(selected);
      const tabs = `
        <div class="vm-tabs">
          <button class="vm-tab ${activeTab === 'overview' ? 'active' : ''}" data-tab="overview">概览</button>
          <button class="vm-tab ${activeTab === 'snapshots' ? 'active' : ''}" data-tab="snapshots">快照</button>
          <button class="vm-tab ${activeTab === 'shared' ? 'active' : ''}" data-tab="shared">共享文件夹</button>
        </div>`;

      const overview = `
        <div class="vm-detail">
          <h2>${selected}</h2>
          <div class="vm-kv">
            <div><span>状态</span><b>${fields.VMState || 'unknown'}</b></div>
            <div><span>内存</span><b>${fields.memory ? `${fields.memory} MB` : '—'}</b></div>
            <div><span>CPU</span><b>${fields.cpus || '—'}</b></div>
            <div><span>系统</span><b>${fields.ostype || '—'}</b></div>
            <div><span>显卡</span><b>${fields.vram ? `${fields.vram} MB` : '—'}</b></div>
            <div><span>开机顺序</span><b>${fields.boot1 || '—'}</b></div>
            <div class="vm-kv-wide"><span>UUID</span><b>${fields.UUID || '—'}</b></div>
            <div class="vm-kv-wide"><span>配置目录</span><b>${fields.CfgFile || '—'}</b></div>
          </div>
          <div class="vm-actions">
            <button class="vm-btn" id="vm-detail-start">启动</button>
            <button class="vm-btn" id="vm-detail-stop">关机</button>
            <button class="vm-btn" id="vm-gui">打开控制台</button>
            <button class="vm-btn" id="vm-settings">修改内存</button>
          </div>
        </div>`;

      const snapshots = `
        <div class="vm-snap">
          <div class="vm-snap-bar">
            <input id="vm-snap-name" placeholder="快照名称">
            <button class="vm-btn primary" id="vm-snap-take">创建快照</button>
            <button class="vm-btn" id="vm-snap-refresh">刷新</button>
          </div>
          <div class="vm-snap-list" id="vm-snap-list"><div class="vm-empty-small">读取中…</div></div>
        </div>`;

      const shared = `
        <div class="vm-shared">
          <div class="vm-shared-bar">
            <input id="vm-share-name" placeholder="名称，如 work">
            <input id="vm-share-path" placeholder="宿主机目录">
            <button class="vm-btn" id="vm-share-browse">选择目录</button>
            <button class="vm-btn primary" id="vm-share-add">添加</button>
          </div>
          <div class="vm-shared-list" id="vm-shared-list">
            ${sharedFolders.length
              ? sharedFolders.map((folder) => `<div class="vm-shared-row">
                  <span class="vm-shared-name">${folder.name}</span>
                  <span class="vm-shared-path">${folder.hostPath || '—'}</span>
                  <button class="vm-mini" data-share-remove="${folder.name}">移除</button>
                </div>`).join('')
              : '<div class="vm-empty-small">还没有共享文件夹</div>'}
          </div>
        </div>`;

      mainEl.innerHTML = `<div class="vm-detail-wrap">${tabs}${activeTab === 'overview' ? overview : activeTab === 'snapshots' ? snapshots : shared}</div>`;
      mainEl.querySelectorAll('[data-tab]').forEach((node) => node.addEventListener('click', () => {
        activeTab = node.dataset.tab;
        renderDetail();
      }));

      if (activeTab === 'overview') {
        $('#vm-detail-start').addEventListener('click', () => startVm(selected));
        $('#vm-detail-stop').addEventListener('click', () => stopVm(selected));
        $('#vm-gui').addEventListener('click', async () => {
          const result = await run(vboxCmd(`startvm "${selected}" --type separate`));
          log(result.out.trim() || '控制台已请求');
          listVms();
        });
        $('#vm-settings').addEventListener('click', async () => {
          const memory = window.prompt('内存大小 (MB)', fields.memory || '2048');
          if (!memory) return;
          const result = await run(vboxCmd(`modifyvm "${selected}" --memory ${Number(memory) || 2048}`));
          log(result.out.trim() || `内存已设为 ${memory} MB`);
          renderDetail();
        });
        return;
      }

      if (activeTab === 'snapshots') {
        const paintSnapshots = async () => {
          const list = $('#vm-snap-list');
          const result = await run(vboxCmd(`snapshot "${selected}" list --machinereadable`));
          const names = [];
          result.out.replace(/\r/g, '').split('\n').forEach((line) => {
            const m = /^SnapshotName="?(.+?)"?$/.exec(line.trim());
            if (m) names.push(m[1]);
          });
          list.innerHTML = names.length
            ? names.map((name) => `<div class="vm-snap-row">
                <span class="vm-snap-name">${name}</span>
                <span class="vm-flex"></span>
                <button class="vm-mini" data-snap-restore="${name.replace(/"/g, '&quot;')}">恢复</button>
                <button class="vm-mini" data-snap-delete="${name.replace(/"/g, '&quot;')}">删除</button>
              </div>`).join('')
            : '<div class="vm-empty-small">还没有快照</div>';
          list.querySelectorAll('[data-snap-restore]').forEach((node) => node.addEventListener('click', async () => {
            if (!window.confirm(`恢复到快照 ${node.dataset.snapRestore}？当前状态会丢失。`)) return;
            const out = await run(vboxCmd(`snapshot "${selected}" restore "${node.dataset.snapRestore}"`));
            log(out.out.trim() || '已恢复快照');
            paintSnapshots();
          }));
          list.querySelectorAll('[data-snap-delete]').forEach((node) => node.addEventListener('click', async () => {
            if (!window.confirm(`删除快照 ${node.dataset.snapDelete}？`)) return;
            const out = await run(vboxCmd(`snapshot "${selected}" delete "${node.dataset.snapDelete}"`));
            log(out.out.trim() || '已删除快照');
            paintSnapshots();
          }));
        };
        $('#vm-snap-refresh').addEventListener('click', paintSnapshots);
        $('#vm-snap-take').addEventListener('click', async () => {
          const name = $('#vm-snap-name').value.trim() || `snap-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}`;
          const out = await run(vboxCmd(`snapshot "${selected}" take "${name}"`));
          log(out.out.trim() || `已创建快照 ${name}`);
          paintSnapshots();
        });
        paintSnapshots();
        return;
      }

      $('#vm-share-browse').addEventListener('click', async () => {
        const dir = await window.studio.saveDirectory('shared');
        if (dir) $('#vm-share-path').value = dir;
      });
      $('#vm-share-add').addEventListener('click', async () => {
        const name = $('#vm-share-name').value.trim();
        const hostPath = $('#vm-share-path').value.trim();
        if (!name || !hostPath) { log('共享目录需要名称与宿主机路径'); return; }
        const out = await run(vboxCmd(`sharedfolder add "${selected}" --name "${name}" --hostpath "${hostPath}" --automount`));
        log(out.out.trim() || `已添加共享目录 ${name}`);
        renderDetail();
      });
      mainEl.querySelectorAll('[data-share-remove]').forEach((node) => node.addEventListener('click', async () => {
        const out = await run(vboxCmd(`sharedfolder remove "${selected}" --name "${node.dataset.shareRemove}"`));
        log(out.out.trim() || '已移除共享目录');
        renderDetail();
      }));
    };

    /* ---------------- 操作 ---------------- */

    const startVm = async (name) => {
      if (!name) { log('先选择一台虚拟机'); return; }
      const result = await run(vboxCmd(`startvm "${name}" --type headless`));
      log(result.out.trim() || '启动命令已执行');
      await listVms();
      if (selected) renderDetail();
    };
    const stopVm = async (name) => {
      if (!name) return;
      const result = await run(vboxCmd(`controlvm "${name}" acpipowerbutton`));
      log(result.out.trim() || '已发送关机信号');
      await listVms();
      if (selected) renderDetail();
    };

    $('#vm-refresh').addEventListener('click', async () => {
      await detect();
      await listVms();
      if (selected) renderDetail();
    });
    $('#vm-start').addEventListener('click', () => startVm(selected));
    $('#vm-stop').addEventListener('click', () => stopVm(selected));
    $('#vm-delete').addEventListener('click', async () => {
      if (!selected) { log('先选择一台虚拟机'); return; }
      if (!window.confirm(`删除虚拟机 ${selected}？磁盘文件会一起删除。`)) return;
      const result = await run(vboxCmd(`unregistervm "${selected}" --delete`));
      log(result.out.trim() || `${selected} 已删除`);
      selected = null;
      await listVms();
    });
    $('#vm-toolpath').addEventListener('click', async () => {
      const picked = await window.studio.openFile({ filters: [{ name: 'VBoxManage', extensions: ['exe', 'cmd', 'bat'] }] });
      if (!picked) return;
      localStorage.setItem(PATH_KEY, picked);
      log(`工具路径已设为 ${picked}`);
      await detect();
      await listVms();
      if (selected) renderDetail();
    });

    $('#vm-new').addEventListener('click', async () => {
      if (!vbox.available) { log('未安装 VirtualBox，无法创建虚拟机'); return; }
      const name = window.prompt('虚拟机名称');
      if (!name) return;
      const memory = Number(window.prompt('内存 (MB)', '2048') || 2048);
      const diskMb = Number(window.prompt('磁盘大小 (MB)', '20480') || 20480);
      log(`创建 ${name}…`);
      const steps = [
        vboxCmd(`createvm --name "${name}" --register`),
        vboxCmd(`modifyvm "${name}" --memory ${memory} --cpus 2 --nic1 nat`),
        vboxCmd(`createmedium disk --filename "%USERPROFILE%\\VirtualBox VMs\\${name}\\${name}.vdi" --size ${diskMb}`),
        vboxCmd(`storagectl "${name}" --name SATA --add sata --controller IntelAhci`),
        vboxCmd(`storageattach "${name}" --storagectl SATA --port 0 --device 0 --type hdd --medium "%USERPROFILE%\\VirtualBox VMs\\${name}\\${name}.vdi"`),
        vboxCmd(`storagectl "${name}" --name IDE --add ide`),
      ];
      for (const step of steps) {
        const result = await run(step);
        if (result.code !== 0) { log(result.out.trim()); break; }
        log(result.out.trim() || 'ok');
      }
      await listVms();
    });

    $('#vm-sandbox').addEventListener('click', async () => {
      const wsb = { $schema: 'https://aka.ms/windows-sandbox/1.0', WindowsSandbox: { Networking: true, MappedFolders: [] } };
      const filePath = await window.studio.saveFile({ defaultPath: 'sandbox.wsb', filters: [{ name: 'Windows 沙盘配置', extensions: ['wsb'] }] });
      if (!filePath) return;
      await window.studio.writeText(filePath, JSON.stringify(wsb, null, 2));
      const result = await run(`start "" "${filePath}"`);
      log(result.code === 0 ? `已请求启动沙盘：${filePath}` : '启动沙盘失败（需要 Windows 专业版并启用「Windows 沙盒」功能）');
    });

    /* ---------------- 镜像 ---------------- */

    const renderImages = () => {
      $('#vm-images').innerHTML = IMAGES.map((image) => {
        const item = db.downloads[image.id];
        const status = item && item.state === 'done' ? `已下载(${item.size || ''})` : item && item.state === 'running' ? '下载中…' : '下载';
        return `<div class="vm-image">
          <div class="vm-image-name">${image.name}</div>
          <div class="vm-image-url">${image.url.split('/').slice(-1)[0]}</div>
          <button class="vm-btn" data-dl="${image.id}">${status}</button>
        </div>`;
      }).join('');
      $('#vm-images').querySelectorAll('[data-dl]').forEach((node) => node.addEventListener('click', () => download(node.dataset.dl)));
    };

    const download = async (id) => {
      const image = IMAGES.find((item) => item.id === id);
      if (!image) return;
      const target = await window.studio.saveFile({ defaultPath: image.url.split('/').slice(-1)[0], filters: [{ name: 'ISO 镜像', extensions: ['iso'] }] });
      if (!target) return;
      db.downloads[id] = { state: 'running' };
      persist(db);
      renderImages();
      log(`下载 ${image.name}…`);
      try {
        const response = await fetch(image.url);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const total = Number(response.headers.get('content-length') || 0);
        const chunks = [];
        const reader = response.body.getReader();
        let received = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(value);
          received += value.length;
          if (total) log(`下载中 ${Math.round((received / total) * 100)}% · ${(received / 1048576).toFixed(1)} MB / ${(total / 1048576).toFixed(1)} MB`);
        }
        const buffer = new Uint8Array(received);
        let offset = 0;
        for (const chunk of chunks) { buffer.set(chunk, offset); offset += chunk.length; }
        let binary = '';
        const step = 0x8000;
        for (let i = 0; i < buffer.length; i += step) binary += String.fromCharCode.apply(null, buffer.subarray(i, i + step));
        await window.studio.writeBase64(target, btoa(binary));
        db.downloads[id] = { state: 'done', size: `${(received / 1048576).toFixed(1)} MB`, path: target };
        log(`已保存 ${target}`);
      } catch (error) {
        db.downloads[id] = { state: 'failed' };
        log(`下载失败：${error.message}`);
      }
      persist(db);
      renderImages();
    };

    (async () => {
      renderImages();
      await detect();
      await listVms();
      if (selected) renderDetail();
    })();
  }

  window.mountVmCraft = function mountVmCraftEntry(host) { mountVmCraft(host); };
})();
