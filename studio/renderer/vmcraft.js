/* VMCraft：VMware Workstation（vmrun）与 VMware ESXi / vCenter（REST + vim25 SOAP）真实管理。 */

(function () {
  const STORE_KEY = 'studio.vmcraft.v2';
  const VMRUN_CANDIDATES = [
    'C:\\Program Files (x86)\\VMware\\VMware Workstation\\vmrun.exe',
    'C:\\Program Files\\VMware\\VMware Workstation\\vmrun.exe',
    'vmrun',
  ];

  const load = () => {
    try {
      const parsed = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      if (parsed && typeof parsed === 'object') return parsed;
    } catch { /* 忽略 */ }
    return { inventory: [], esx: null };
  };
  const persist = (db) => { try { localStorage.setItem(STORE_KEY, JSON.stringify(db)); } catch { /* 忽略 */ } };
  const unquote = (value) => String(value || '').replace(/^"|"$/g, '');

  function mountVmCraft(host) {
    host.innerHTML = `
      <div class="vm">
        <div class="vm-bar">
          <div class="vm-providers">
            <button class="vm-provider active" data-provider="ws">VMware Workstation</button>
            <button class="vm-provider" data-provider="esx">VMware ESXi / vCenter</button>
          </div>
          <span class="vm-flex"></span>
          <span class="vm-env" id="vm-env">检测 vmrun…</span>
          <button class="vm-btn" id="vm-refresh">刷新</button>
        </div>
        <div class="vm-body">
          <aside class="vm-list-wrap">
            <div class="vm-list-head"><span id="vm-list-title">本地虚拟机</span> <span id="vm-count">0</span></div>
            <div class="vm-list" id="vm-list"></div>
            <div class="vm-list-foot">
              <button class="vm-btn" id="vm-new">新建虚拟机</button>
              <button class="vm-btn" id="vm-add-vmx">添加 .vmx</button>
              <button class="vm-btn" id="vm-scan">扫描</button>
              <button class="vm-btn" id="vm-toolpath" title="指定 vmrun.exe">工具</button>
            </div>
          </aside>
          <section class="vm-main" id="vm-main"><div class="vm-empty">选择一台虚拟机</div></section>
          <aside class="vm-side">
            <div class="vm-panel-head">控制台输出</div>
            <pre class="vm-log" id="vm-log"></pre>
          </aside>
        </div>
      </div>`;

    const $ = (sel) => host.querySelector(sel);
    const logEl = $('#vm-log');
    const listEl = $('#vm-list');
    const mainEl = $('#vm-main');
    const db = load();
    const state = { provider: 'ws', vmrun: null, vms: [], selected: null, tab: 'overview', esx: db.esx || null, sessionId: null, soapCookie: null };

    const log = (text) => {
      logEl.textContent += `${String(text).replace(/\r/g, '')}\n`;
      logEl.scrollTop = logEl.scrollHeight;
    };

    /* ------------------------------ 进程执行 ------------------------------ */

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
      const timeout = new Promise((resolve) => setTimeout(() => resolve({ code: -2, out: `${out}\n[超时]` }), 60000));
      return Promise.race([done, timeout]);
    };

    /* ------------------------------ Workstation ------------------------------ */

    const detectVmrun = async () => {
      const custom = (localStorage.getItem('studio.vmcraft.vmrunPath') || '').trim();
      for (const candidate of [custom, ...VMRUN_CANDIDATES].filter(Boolean)) {
        const result = await run(`"${candidate}" -T ws list`);
        if (result.code === 0) {
          state.vmrun = candidate;
          $('#vm-env').textContent = 'Workstation 已就绪';
          $('#vm-env').className = 'vm-env ok';
          log(`vmrun 可用：${candidate}`);
          return true;
        }
      }
      state.vmrun = null;
      $('#vm-env').textContent = '未检测到 vmrun';
      $('#vm-env').className = 'vm-env bad';
      log('未找到 vmrun.exe：安装 VMware Workstation，或把 vmrun.exe 加入 PATH。');
      return false;
    };

    const vmrun = (args) => `"${state.vmrun}" -T ws ${args}`;

    const scanInventory = async () => {
      const found = new Set(db.inventory.map((item) => item.path.toLowerCase()));
      const roots = [`%USERPROFILE%\\Documents\\Virtual Machines`, `%USERPROFILE%\\Documents`];
      for (const root of roots) {
        const result = await run(`dir /s /b "${root}\\*.vmx" 2>nul`);
        result.out.replace(/\r/g, '').split('\n').forEach((line) => {
          const filePath = line.trim();
          if (!filePath.toLowerCase().endsWith('.vmx')) return;
          if (found.has(filePath.toLowerCase())) return;
          found.add(filePath.toLowerCase());
          db.inventory.push({ path: filePath, name: filePath.split('\\').pop().replace(/\.vmx$/i, '') });
        });
      }
      persist(db);
      log(`扫描完成，共 ${db.inventory.length} 台虚拟机`);
    };

    const listWorkstation = async () => {
      state.vms = db.inventory.map((item) => ({ id: item.path, name: item.name, path: item.path, power: 'unknown', provider: 'ws' }));
      if (state.vmrun) {
        const running = await run(vmrun('list'));
        running.out.replace(/\r/g, '').split('\n').forEach((line) => {
          const filePath = line.trim();
          if (!/\.vmx$/i.test(filePath)) return;
          const hit = state.vms.find((item) => item.path.toLowerCase() === filePath.toLowerCase());
          if (hit) hit.power = 'poweredOn';
          else state.vms.push({ id: filePath, name: filePath.split('\\').pop().replace(/\.vmx$/i, ''), path: filePath, power: 'poweredOn', provider: 'ws' });
        });
        for (const vm of state.vms) {
          if (vm.power === 'poweredOn') continue;
          const probe = await run(vmrun(`listSnapshots "${vm.path}"`));
          vm.snapCount = Math.max(0, probe.out.replace(/\r/g, '').split('\n').filter((line) => line.trim() && !/^Total snapshots/i.test(line)).length);
        }
      }
      renderList();
    };

    const wsAction = async (action) => {
      const vm = state.vms.find((item) => item.id === state.selected);
      if (!vm) { log('先选择一台虚拟机'); return; }
      const quoted = `"${vm.path}"`;
      const commands = {
        start: vmrun(`start ${quoted} nogui`),
        stop: vmrun(`stop ${quoted} soft`),
        hard: vmrun(`stop ${quoted} hard`),
        suspend: vmrun(`suspend ${quoted}`),
        reset: vmrun(`reset ${quoted} soft`),
        gui: vmrun(`start ${quoted} gui`),
      };
      const result = await run(commands[action]);
      log(result.out.trim() || `${action} 已执行（退出码 ${result.code}）`);
      await listWorkstation();
      if (state.selected) renderDetail();
    };

    /* ------------------------------ ESXi / vCenter ------------------------------ */

    const esxRequest = async (spec) => window.studio.esxRequest(spec);

    const esxLogin = async () => {
      const cfg = state.esx;
      if (!cfg) return false;
      const auth = btoa(`${cfg.user}:${cfg.password}`);
      const modern = await esxRequest({ url: `https://${cfg.host}/api/session`, method: 'POST', headers: { Authorization: `Basic ${auth}` } });
      if (modern.ok && modern.status === 200) {
        state.sessionId = unquote(modern.body.trim());
        state.soapCookie = null;
        log(`已连接 ${cfg.host}（vSphere API）`);
        return true;
      }
      const classic = await esxRequest({ url: `https://${cfg.host}/rest/com/vmware/cis/session`, method: 'POST', headers: { Authorization: `Basic ${auth}` } });
      if (classic.ok && classic.status === 200) {
        try { state.sessionId = JSON.parse(classic.body).value; } catch { state.sessionId = null; }
        if (state.sessionId) { log(`已连接 ${cfg.host}（vSphere REST）`); return true; }
      }
      log(`连接失败：${modern.body.slice(0, 120) || classic.body.slice(0, 120)}`);
      return false;
    };

    const esxCall = async (path) => {
      const result = await esxRequest({
        url: `https://${state.esx.host}${path}`,
        headers: { 'vmware-api-session-id': state.sessionId || '' },
      });
      if (!result.ok) return null;
      if (result.status === 401) { if (await esxLogin()) return esxCall(path); return null; }
      try { return JSON.parse(result.body); } catch { return null; }
    };

    const esxPower = async (vmId, action) => {
      const result = await esxRequest({
        url: `https://${state.esx.host}/api/vcenter/vm/${vmId}/power?action=${action}`,
        method: 'POST',
        headers: { 'vmware-api-session-id': state.sessionId || '' },
      });
      log(result.status === 200 ? `${action} 已下发` : `操作失败：${String(result.body).slice(0, 120)}`);
      await listEsx();
    };

    const listEsx = async () => {
      if (!state.sessionId && !(await esxLogin())) { state.vms = []; renderList(); return; }
      const data = await esxCall('/api/vcenter/vm');
      if (!Array.isArray(data)) { log('获取虚拟机列表失败'); state.vms = []; renderList(); return; }
      state.vms = data.map((item) => ({
        id: item.vm, name: item.name, path: item.vm, power: item.power_state, provider: 'esx',
        cpu: item.cpu_count, memory: item.memory_size_MiB,
      }));
      renderList();
    };

    const soapEnvelope = (bodyXml) => `<?xml version="1.0" encoding="UTF-8"?>
<soapenv:Envelope xmlns:soapenv="http://schemas.xmlsoap.org/soap/envelope/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema">
  <soapenv:Body>${bodyXml}</soapenv:Body>
</soapenv:Envelope>`;

    const soapLogin = async () => {
      if (state.soapCookie) return true;
      const body = soapEnvelope(`<Login xmlns="urn:vim25"><_this type="SessionManager">SessionManager</_this><userName>${state.esx.user}</userName><password>${state.esx.password}</password></Login>`);
      const result = await esxRequest({
        url: `https://${state.esx.host}/sdk`,
        method: 'POST',
        headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: 'urn:vim25/6.0' },
        body,
      });
      const cookie = result.headers && (result.headers['set-cookie'] || []);
      const list = Array.isArray(cookie) ? cookie : [cookie];
      const hit = list.find((item) => String(item).startsWith('vmware_soap_session'));
      if (hit) {
        state.soapCookie = String(hit).split(';')[0];
        return true;
      }
      const keyMatch = /<key>([^<]+)<\/key>/.exec(String(result.body || ''));
      if (keyMatch) {
        state.soapCookie = `vmware_soap_session="${keyMatch[1]}"`;
        return true;
      }
      log(`SOAP 登录失败：${String(result.body).slice(0, 140)}`);
      return false;
    };

    const soapCall = async (bodyXml) => {
      if (!(await soapLogin())) return null;
      const result = await esxRequest({
        url: `https://${state.esx.host}/sdk`,
        method: 'POST',
        headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: 'urn:vim25/6.0', Cookie: state.soapCookie },
        body: soapEnvelope(bodyXml),
      });
      return result.body || '';
    };

    /* ------------------------------ 渲染 ------------------------------ */

    const renderList = () => {
      $('#vm-list-title').textContent = state.provider === 'ws' ? '本地虚拟机' : `ESXi 虚拟机${state.esx ? ` · ${state.esx.host}` : ''}`;
      $('#vm-count').textContent = String(state.vms.length);
      listEl.innerHTML = state.vms.length
        ? state.vms.map((vm) => `<div class="vm-item ${state.selected === vm.id ? 'active' : ''}" data-id="${String(vm.id).replace(/"/g, '&quot;')}">
            <span class="vm-dot ${/on$/i.test(vm.power) ? 'on' : ''}"></span>
            <span class="vm-item-name">${vm.name}</span>
            <span class="vm-item-state">${vm.power === 'poweredOn' || vm.power === 'POWERED_ON' ? '运行中' : vm.power === 'poweredOff' || vm.power === 'POWERED_OFF' ? '已关机' : vm.power === 'suspended' || vm.power === 'SUSPENDED' ? '已挂起' : vm.power === 'unknown' ? '未运行' : vm.power}</span>
          </div>`).join('')
        : `<div class="vm-empty-small">${state.provider === 'ws' ? '还没有虚拟机，点「添加 .vmx」或「扫描」' : '请先填写 ESXi 连接信息'}</div>`;
      listEl.querySelectorAll('[data-id]').forEach((node) => node.addEventListener('click', () => {
        state.selected = node.dataset.id;
        state.tab = 'overview';
        renderList();
        renderDetail();
      }));
      if (!state.selected && state.vms.length) { state.selected = state.vms[0].id; renderList(); renderDetail(); }
    };

    const renderDetail = async () => {
      const vm = state.vms.find((item) => item.id === state.selected);
      if (!vm) { mainEl.innerHTML = '<div class="vm-empty">选择一台虚拟机</div>'; return; }
      const isEsx = vm.provider === 'esx';
      const on = /poweredOn$/i.test(vm.power) || vm.power === 'POWERED_ON';
      mainEl.innerHTML = `
        <div class="vm-detail-wrap">
          <div class="vm-tabs">
            <button class="vm-tab ${state.tab === 'overview' ? 'active' : ''}" data-tab="overview">概览</button>
            <button class="vm-tab ${state.tab === 'snapshots' ? 'active' : ''}" data-tab="snapshots">快照</button>
            ${isEsx ? '' : '<button class="vm-tab ' + (state.tab === 'shared' ? 'active' : '') + '" data-tab="shared">共享文件夹</button>'}
          </div>
          ${state.tab === 'overview' ? `
            <h2>${vm.name}</h2>
            <div class="vm-kv">
              <div><span>电源</span><b>${on ? '运行中' : vm.power === 'suspended' || vm.power === 'SUSPENDED' ? '已挂起' : '已关机'}</b></div>
              <div><span>平台</span><b>${isEsx ? 'ESXi / vCenter' : 'Workstation'}</b></div>
              ${isEsx ? `<div><span>CPU</span><b>${vm.cpu || '—'}</b></div><div><span>内存</span><b>${vm.memory ? `${vm.memory} MB` : '—'}</b></div>` : ''}
              <div class="vm-kv-wide"><span>${isEsx ? 'MoId' : '路径'}</span><b>${vm.path}</b></div>
            </div>
            <div class="vm-actions">
              ${isEsx ? '<button class="vm-btn" id="vm-create-toggle">新建虚拟机</button>' : ''}
              <button class="vm-btn primary" id="vm-on">启动</button>
              <button class="vm-btn" id="vm-off">关机</button>
              <button class="vm-btn" id="vm-suspend">挂起</button>
              <button class="vm-btn" id="vm-reset">重启</button>
              ${isEsx ? '' : '<button class="vm-btn" id="vm-clone">克隆</button><button class="vm-btn" id="vm-edit">编辑配置</button><button class="vm-btn" id="vm-gui">控制台窗口</button><button class="vm-btn danger" id="vm-remove">移出列表</button>'}
            </div>` : state.tab === 'snapshots' ? `
            <div class="vm-snap">
              <div class="vm-snap-bar">
                <input id="vm-snap-name" placeholder="快照名称">
                <button class="vm-btn primary" id="vm-snap-take">创建快照</button>
                <button class="vm-btn" id="vm-snap-refresh">刷新</button>
              </div>
              <div class="vm-snap-list" id="vm-snap-list"><div class="vm-empty-small">读取中…</div></div>
            </div>` : `
            <div class="vm-shared">
              <div class="vm-shared-bar">
                <input id="vm-share-name" placeholder="共享名，如 work">
                <input id="vm-share-path" placeholder="宿主机目录">
                <button class="vm-btn" id="vm-share-browse">选择目录</button>
                <button class="vm-btn primary" id="vm-share-add">添加</button>
              </div>
              <div class="vm-shared-list" id="vm-shared-list"><div class="vm-empty-small">读取中…</div></div>
            </div>`}
        </div>`;

      mainEl.querySelectorAll('[data-tab]').forEach((node) => node.addEventListener('click', () => {
        state.tab = node.dataset.tab;
        renderDetail();
      }));

      if (state.tab === 'overview') {
        const createToggle = $('#vm-create-toggle');
        if (createToggle) createToggle.addEventListener('click', () => renderCreateForm());
        $('#vm-on').addEventListener('click', () => (isEsx ? esxPower(vm.id, 'start') : wsAction('start')));
        $('#vm-off').addEventListener('click', () => (isEsx ? esxPower(vm.id, 'stop') : wsAction('stop')));
        $('#vm-suspend').addEventListener('click', () => (isEsx ? esxPower(vm.id, 'suspend') : wsAction('suspend')));
        $('#vm-reset').addEventListener('click', () => (isEsx ? esxPower(vm.id, 'reset') : wsAction('reset')));
        const gui = $('#vm-gui');
        if (gui) gui.addEventListener('click', () => wsAction('gui'));
        const clone = $('#vm-clone');
        if (clone) clone.addEventListener('click', () => renderCloneForm(vm));
        const edit = $('#vm-edit');
        if (edit) edit.addEventListener('click', () => renderEditForm(vm));
        const remove = $('#vm-remove');
        if (remove) remove.addEventListener('click', () => {
          db.inventory = db.inventory.filter((item) => item.path !== vm.path);
          persist(db);
          state.selected = null;
          listWorkstation();
        });
        return;
      }

      if (state.tab === 'snapshots') {
        const paintSnapshots = async () => {
          const list = $('#vm-snap-list');
          if (!list) return;
          if (isEsx) {
            const xml = await soapCall(`<RetrievePropertiesEx xmlns="urn:vim25"><_this type="PropertyCollector">propertyCollector</_this><specSet><propSet><type>VirtualMachine</type><all>false</all><pathSet>snapshot</pathSet></propSet><objectSet><obj type="VirtualMachine">${vm.id}</obj></objectSet></specSet><options /></RetrievePropertiesEx>`);
            const snaps = [...String(xml || '').matchAll(/<snapshot[^>]*>([^<]+)<\/snapshot>\s*<name>([^<]*)<\/name>/g)].map((m) => ({ id: m[1], name: m[2] }));
            list.innerHTML = snaps.length
              ? snaps.map((snap) => `<div class="vm-snap-row">
                  <span class="vm-snap-name">${snap.name}</span>
                  <span class="vm-flex"></span>
                  <button class="vm-mini" data-esx-revert="${snap.id}">恢复</button>
                  <button class="vm-mini" data-esx-remove="${snap.id}">删除</button>
                </div>`).join('')
              : '<div class="vm-empty-small">该虚拟机没有快照</div>';
            list.querySelectorAll('[data-esx-revert]').forEach((node) => node.addEventListener('click', async () => {
              const out = await soapCall(`<RevertToSnapshot_Task xmlns="urn:vim25"><_this type="VirtualMachine">${vm.id}</_this><host type="VirtualMachineSnapshot">${node.dataset.esxRevert}</host><suppressPowerOn>false</suppressPowerOn></RevertToSnapshot_Task>`);
              log(/<returnval/.test(String(out)) ? '已恢复快照' : `恢复失败：${String(out).slice(0, 140)}`);
            }));
            list.querySelectorAll('[data-esx-remove]').forEach((node) => node.addEventListener('click', async () => {
              const out = await soapCall(`<RemoveSnapshot_Task xmlns="urn:vim25"><_this type="VirtualMachineSnapshot">${node.dataset.esxRemove}</_this><removeChildren>false</removeChildren></RemoveSnapshot_Task>`);
              log(/<returnval/.test(String(out)) ? '已删除快照' : `删除失败：${String(out).slice(0, 140)}`);
              paintSnapshots();
            }));
            return;
          }
          const result = await run(vmrun(`listSnapshots "${vm.path}"`));
          const names = result.out.replace(/\r/g, '').split('\n').map((line) => line.trim()).filter((line) => line && !/^Total snapshots/i.test(line));
          list.innerHTML = names.length
            ? names.map((name) => `<div class="vm-snap-row">
                <span class="vm-snap-name">${name}</span>
                <span class="vm-flex"></span>
                <button class="vm-mini" data-snap-revert="${name.replace(/"/g, '&quot;')}">恢复</button>
                <button class="vm-mini" data-snap-delete="${name.replace(/"/g, '&quot;')}">删除</button>
              </div>`).join('')
            : '<div class="vm-empty-small">还没有快照</div>';
          list.querySelectorAll('[data-snap-revert]').forEach((node) => node.addEventListener('click', async () => {
            const out = await run(vmrun(`revertToSnapshot "${vm.path}" "${node.dataset.snapRevert}"`));
            log(out.out.trim() || '已恢复快照');
            paintSnapshots();
          }));
          list.querySelectorAll('[data-snap-delete]').forEach((node) => node.addEventListener('click', async () => {
            const out = await run(vmrun(`deleteSnapshot "${vm.path}" "${node.dataset.snapDelete}"`));
            log(out.out.trim() || '已删除快照');
            paintSnapshots();
          }));
        };
        $('#vm-snap-refresh').addEventListener('click', paintSnapshots);
        $('#vm-snap-take').addEventListener('click', async () => {
          const name = $('#vm-snap-name').value.trim() || `snap-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}`;
          if (isEsx) {
            const xml = await soapCall(`<CreateSnapshot_Task xmlns="urn:vim25"><_this type="VirtualMachine">${vm.id}</_this><name>${name}</name><description>Infinity Studio</description><memory>false</memory><quiesce>false</quiesce></CreateSnapshot_Task>`);
            log(/<returnval/.test(String(xml)) ? `已创建快照 ${name}` : `创建失败：${String(xml).slice(0, 140)}`);
          } else {
            const out = await run(vmrun(`snapshot "${vm.path}" "${name}"`));
            log(out.out.trim() || `已创建快照 ${name}`);
          }
          paintSnapshots();
        });
        paintSnapshots();
        return;
      }

      const paintShared = async () => {
        const list = $('#vm-shared-list');
        if (!list) return;
        const result = await run(vmrun(`listSharedFolders "${vm.path}"`));
        const rows = result.out.replace(/\r/g, '').split('\n').map((line) => line.trim()).filter((line) => line && !/^Shared folders:/i.test(line));
        list.innerHTML = rows.length
          ? rows.map((row) => {
            const shareName = row.split(/\s+/)[0].replace(/^\/shared\//, '').replace(/^\//, '');
            return `<div class="vm-shared-row"><span class="vm-shared-name">${shareName}</span><span class="vm-shared-path">${row.split(/\s+/).slice(1).join(' ')}</span><button class="vm-mini" data-share-del="${shareName}">移除</button></div>`;
          }).join('')
          : '<div class="vm-empty-small">还没有共享文件夹（需要虚拟机正在运行）</div>';
        list.querySelectorAll('[data-share-del]').forEach((node) => node.addEventListener('click', async () => {
          const out = await run(vmrun(`removeSharedFolder "${vm.path}" "${node.dataset.shareDel}"`));
          log(out.out.trim() || `已移除共享 ${node.dataset.shareDel}`);
          paintShared();
        }));
      };
      $('#vm-share-browse').addEventListener('click', async () => {
        const dir = await dirDialog('shared');
        if (dir) $('#vm-share-path').value = dir;
      });
      $('#vm-share-add').addEventListener('click', async () => {
        const name = $('#vm-share-name').value.trim() || 'work';
        const hostPath = $('#vm-share-path').value.trim();
        if (!hostPath) { log('请填写宿主机目录'); return; }
        const out = await run(vmrun(`addSharedFolder "${vm.path}" "${name}" "${hostPath}"`));
        log(out.out.trim() || `已添加共享目录 ${name}`);
        paintShared();
      });
      paintShared();
    };

    /* ------------------------------ ESXi 新建虚拟机 ------------------------------ */

    const renderCreateForm = () => {
      mainEl.innerHTML = `
        <div class="vm-esx">
          <h2>新建虚拟机</h2>
          <label class="vm-field"><span>名称</span><input id="create-name" placeholder="vm-name"></label>
          <label class="vm-field"><span>CPU</span><input id="create-cpu" type="number" min="1" max="64" value="2"></label>
          <label class="vm-field"><span>内存</span><input id="create-mem" type="number" min="256" max="262144" value="2048"></label>
          <label class="vm-field"><span>系统</span><select id="create-os">
            <option value="UBUNTU_64">Ubuntu 64 位</option>
            <option value="RHEL_8_64">RHEL 8 64 位</option>
            <option value="OTHER_LINUX_64">其他 Linux 64 位</option>
            <option value="WINDOWS_9_64">Windows 10/11 64 位</option>
            <option value="OTHER_64">其他 64 位</option>
          </select></label>
          <div class="vm-actions">
            <button class="vm-btn primary" id="create-submit">创建</button>
            <button class="vm-btn" id="create-cancel">返回</button>
          </div>
          <p class="vm-hint">调用 vSphere REST <code>POST /api/vcenter/vm</code>，自动挑选第一个虚拟机文件夹与主机作为放置位置。</p>
        </div>`;
      $('#create-cancel').addEventListener('click', () => renderDetail());
      $('#create-submit').addEventListener('click', async () => {
        const name = $('#create-name').value.trim();
        if (!name) { log('请填写虚拟机名称'); return; }
        const cpu = Number($('#create-cpu').value) || 2;
        const memory = Number($('#create-mem').value) || 2048;
        const guestOs = $('#create-os').value;

        const folders = await esxCall('/api/vcenter/folder?filter_type=VIRTUAL_MACHINE');
        const hosts = await esxCall('/api/vcenter/host');
        const folderId = Array.isArray(folders) && folders[0] ? folders[0].folder : null;
        const hostId = Array.isArray(hosts) && hosts[0] ? hosts[0].host : null;
        const placement = {};
        if (folderId) placement.folder = folderId;
        if (hostId) placement.host = hostId;

        const body = JSON.stringify({
          name,
          guest_os: guestOs,
          placement,
          hardware: { cpu: { count: cpu }, memory: { size_MiB: memory } },
          power_on: false,
        });
        const result = await window.studio.esxRequest({
          url: `https://${state.esx.host}/api/vcenter/vm`,
          method: 'POST',
          headers: { 'vmware-api-session-id': state.sessionId || '', 'Content-Type': 'application/json' },
          body,
        });
        if (result.status === 200 || result.status === 201) {
          log(`已创建虚拟机 ${name}${result.body ? ` · ${unquote(result.body)}` : ''}`);
          await listEsx();
        } else {
          log(`创建失败（${result.status}）：${String(result.body).slice(0, 160)}`);
        }
      });
    };

    /* ------------------------------ Workstation 克隆 ------------------------------ */
    const renderCloneForm = (vm) => {
      const baseName = vm.name.replace(/[\\/:*?"<>|]/g, "_");
      mainEl.innerHTML = `
        <div class="vm-esx">
          <h2>克隆虚拟机</h2>
          <label class="vm-field"><span>源</span><input value="${vm.path}" readonly></label>
          <label class="vm-field"><span>新名称</span><input id="clone-name" value="${baseName}-clone"></label>
          <label class="vm-field"><span>存放目录</span><span class="vm-dir-row"><input id="clone-dir" placeholder="留空则与源同目录"><button class="vm-btn" id="clone-pick">选择</button></span></label>
          <label class="vm-field"><span>类型</span><select id="clone-type">
            <option value="full">完整克隆（独立磁盘）</option>
            <option value="linked">链接克隆（依赖快照，省空间）</option>
          </select></label>
          <div class="vm-actions">
            <button class="vm-btn primary" id="clone-go">开始克隆</button>
            <button class="vm-btn" id="clone-cancel">返回</button>
          </div>
          <p class="vm-hint">调用 <code>vmrun -T ws clone &lt;源.vmx&gt; &lt;目标.vmx&gt; full|linked</code>，要求源虚拟机处于关机状态。</p>
        </div>`;
      $('#clone-cancel').addEventListener('click', () => renderDetail());
      $('#clone-pick').addEventListener('click', async () => {
        const dir = await dirDialog('clone');
        if (dir) $('#clone-dir').value = dir;
      });
      $('#clone-go').addEventListener('click', async () => {
        const name = ($('#clone-name').value.trim() || baseName + '-clone').replace(/[\\/:*?"<>|]/g, '_');
        const dir = $('#clone-dir').value.trim() || vm.path.replace(/[\\/][^\\/]*$/, '');
        const type = $("#clone-type").value;
        const target = `${dir}\\${name}\\${name}.vmx`;
        log(`克隆到 ${target}（${type}）…`);
        const result = await run(vmrun(`clone "${vm.path}" "${target}" ${type}`));
        log(result.out.trim() || `退出码 ${result.code}`);
        if (result.code === 0) {
          db.inventory.push({ path: target, name });
          persist(db);
          state.selected = target;
          await listWorkstation();
        }
        renderDetail();
      });
    };

    /* ------------------------------ Workstation 编辑配置 ------------------------------ */

    const renderEditForm = async (vm) => {
      let text = '';
      try { text = await window.studio.readText(vm.path); } catch (error) { log(`读取 ${vm.path} 失败：${error.message || error}`); return; }
      const readKey = (key) => {
        const m = new RegExp('^\\s*' + key + '\\s*=\\s*"?([^"\\n]*)"?', 'm').exec(text);
        return m ? m[1].trim() : '';
      };
      mainEl.innerHTML = `
        <div class="vm-esx">
          <h2>编辑虚拟机配置</h2>
          <label class="vm-field"><span>显示名称</span><input id="edit-name" value="${readKey('displayName').replace(/"/g, '&quot;')}"></label>
          <label class="vm-field"><span>内存 MB</span><input id="edit-mem" type="number" min="256" max="131072" step="256" value="${readKey('memsize') || 2048}"></label>
          <label class="vm-field"><span>CPU 核数</span><input id="edit-cpu" type="number" min="1" max="32" value="${readKey('numvcpus') || 2}"></label>
          <label class="vm-field"><span>固件</span><select id="edit-firmware">
            <option value="efi"${readKey('firmware') === 'efi' ? ' selected' : ''}>EFI</option>
            <option value="bios"${readKey('firmware') === 'bios' ? ' selected' : ''}>BIOS</option>
          </select></label>
          <label class="vm-field"><span>网络</span><select id="edit-net">
            ${['nat', 'bridged', 'hostonly'].map((mode) => `<option value="${mode}"${readKey('ethernet0.connectionType') === mode ? ' selected' : ''}>${mode === 'nat' ? 'NAT' : mode === 'bridged' ? '桥接' : '仅主机'}</option>`).join('')}
          </select></label>
          <div class="vm-actions">
            <button class="vm-btn primary" id="edit-save">保存到 .vmx</button>
            <button class="vm-btn" id="edit-cancel">返回</button>
          </div>
          <p class="vm-hint">直接改写 <code>${vm.path}</code>。虚拟机需要处于关机状态，改动才会在下次启动生效。</p>
        </div>`;
      $('#edit-cancel').addEventListener('click', () => renderDetail());
      $('#edit-save').addEventListener('click', async () => {
        const setKey = (source, key, value) => {
          const pattern = new RegExp('^\\s*' + key + '\\s*=\\s*.*$', 'm');
          const line = key + ' = "' + value + '"';
          if (pattern.test(source)) return source.replace(pattern, line);
          return source.replace(/\n?$/, '\n') + line + '\n';
        };
        let next = text;
        next = setKey(next, 'displayName', $('#edit-name').value.trim() || vm.name);
        next = setKey(next, 'memsize', String(Math.max(256, Number($('#edit-mem').value) || 2048)));
        next = setKey(next, 'numvcpus', String(Math.max(1, Number($('#edit-cpu').value) || 2)));
        next = setKey(next, 'firmware', $('#edit-firmware').value);
        next = setKey(next, 'ethernet0.connectionType', $('#edit-net').value);
        await window.studio.writeText(vm.path, next);
        const item = db.inventory.find((entry) => entry.path === vm.path);
        if (item) item.name = $('#edit-name').value.trim() || item.name;
        persist(db);
        log(`已更新 ${vm.path}`);
        await listWorkstation();
        renderDetail();
      });
    };

    /* ------------------------------ Workstation 新建虚拟机 ------------------------------ */

    const vdiskManagerPath = () => {
      if (!state.vmrun) return null;
      const dir = state.vmrun.replace(/[\\/][^\\/]*$/, '');
      return `${dir}\\vmware-vdiskmanager.exe`;
    };

    const vmwareGuestOptions = [
      ['windows11-64', 'Windows 11 64 位'],
      ['windows10-64', 'Windows 10 64 位'],
      ['windows9-64', 'Windows 8/8.1 64 位'],
      ['ubuntu-64', 'Ubuntu 64 位'],
      ['debian10-64', 'Debian 10/11/12 64 位'],
      ['centos8-64', 'CentOS / Rocky 8 64 位'],
      ['rhel8-64', 'RHEL 8/9 64 位'],
      ['other5xlinux-64', '其他 Linux 5.x 64 位'],
      ['freebsd13-64', 'FreeBSD 64 位'],
      ['other-64', '其他 64 位系统'],
    ];

    const buildVmx = (config, withDisk) => {
      const lines = [
        '.encoding = "UTF-8"',
        'config.version = "8"',
        'virtualHW.version = "20"',
        `displayName = "${config.name}"`,
        `guestOS = "${config.guestOs}"`,
        `memsize = "${config.memory}"`,
        `numvcpus = "${config.cpu}"`,
        'cpuid.coresPerSocket = "1"',
        'firmware = "efi"',
        'pciBridge0.present = "TRUE"',
        'pciBridge4.present = "TRUE"',
        'pciBridge4.virtualDev = "pcieRootPort"',
        'pciBridge4.functions = "8"',
        'pciBridge5.present = "TRUE"',
        'pciBridge5.virtualDev = "pcieRootPort"',
        'pciBridge5.functions = "8"',
        'ethernet0.present = "TRUE"',
        'ethernet0.connectionType = "nat"',
        'ethernet0.virtualDev = "e1000e"',
        'ethernet0.addressType = "generated"',
        'ethernet0.startConnected = "TRUE"',
        'ide1:0.present = "TRUE"',
        'ide1:0.deviceType = "cdrom-raw"',
        'ide1:0.autodetect = "TRUE"',
        'ide1:0.startConnected = "FALSE"',
        'floppy0.present = "FALSE"',
        'tools.syncTime = "TRUE"',
        'tools.upgrade.policy = "useGlobal"',
        'isolation.tools.hgfs.disable = "FALSE"',
        'sharedFolder.maxNum = "8"',
        'powerType.powerOff = "soft"',
        'powerType.powerOn = "soft"',
        'powerType.suspend = "soft"',
        'powerType.reset = "soft"',
      ];
      if (withDisk) {
        lines.push(
          'scsi0.present = "TRUE"',
          'scsi0.virtualDev = "lsilogic"',
          'scsi0:0.present = "TRUE"',
          'scsi0:0.fileName = "disk.vmdk"',
          'scsi0:0.deviceType = "scsi-hardDisk"',
          'scsi0:0.mode = "persistent"',
        );
      } else {
        lines.push('scsi0.present = "TRUE"', 'scsi0.virtualDev = "lsilogic"');
      }
      return `${lines.join('\n')}\n`;
    };

    const renderWsCreateForm = () => {
      const defaultDir = localStorage.getItem('studio.vmcraft.vmDir') || '';
      mainEl.innerHTML = `
        <div class="vm-esx">
          <h2>新建 Workstation 虚拟机</h2>
          <label class="vm-field"><span>名称</span><input id="ws-name" placeholder="ubuntu-lab"></label>
          <label class="vm-field"><span>存放目录</span><span class="vm-dir-row"><input id="ws-dir" value="${defaultDir.replace(/"/g, '&quot;')}" placeholder="C:\\Users\\你\\Documents\\Virtual Machines"><button class="vm-btn" id="ws-dir-pick">选择</button></span></label>
          <label class="vm-field"><span>系统</span><select id="ws-os">
            ${vmwareGuestOptions.map(([value, label]) => `<option value="${value}">${label}</option>`).join('')}
          </select></label>
          <label class="vm-field"><span>CPU 核数</span><input id="ws-cpu" type="number" min="1" max="32" value="2"></label>
          <label class="vm-field"><span>内存 MB</span><input id="ws-mem" type="number" min="512" max="131072" step="512" value="4096"></label>
          <label class="vm-field"><span>磁盘 GB</span><input id="ws-disk" type="number" min="1" max="8000" value="40"></label>
          <div class="vm-actions">
            <button class="vm-btn primary" id="ws-create">创建并加入列表</button>
            <button class="vm-btn" id="ws-cancel">取消</button>
          </div>
          <p class="vm-hint">真实流程：mkvm 目录 → <code>vmware-vdiskmanager -c -t 0</code> 建虚拟磁盘 → 写入 <code>.vmx</code> 配置 → 加入本机列表，随后可直接启动。</p>
        </div>`;
      $('#ws-cancel').addEventListener('click', () => { if (state.vms.length) renderDetail(); else mainEl.innerHTML = '<div class="vm-empty">选择一台虚拟机</div>'; });
      $('#ws-dir-pick').addEventListener('click', async () => {
        const dir = await dirDialog('vm');
        if (dir) $('#ws-dir').value = dir;
      });
      $('#ws-create').addEventListener('click', async () => {
        const name = $('#ws-name').value.trim() || `vm-${Date.now().toString().slice(-6)}`;
        const parent = $('#ws-dir').value.trim();
        if (!parent) { log('请选择存放目录'); return; }
        if (!state.vmrun) { const ok = await detectVmrun(); if (!ok) return; }
        const cpu = Math.max(1, Number($('#ws-cpu').value) || 2);
        const memory = Math.max(512, Number($('#ws-mem').value) || 4096);
        const diskGb = Math.max(1, Number($('#ws-disk').value) || 40);
        const guestOs = $('#ws-os').value;
        const safeName = name.replace(/[\\/:*?"<>|]/g, '_');
        const folder = `${parent.replace(/[\\/]$/, '')}\\${safeName}`;

        localStorage.setItem('studio.vmcraft.vmDir', parent);
        log(`创建虚拟机 ${name} → ${folder}`);
        const mk = await run(`mkdir "${folder}"`);
        if (mk.code !== 0 && !/already exists|已存在/i.test(mk.out)) { log(`目录创建失败：${mk.out.trim()}`); return; }

        let withDisk = false;
        const vdisk = vdiskManagerPath();
        if (vdisk) {
          const probe = await run(`if exist "${vdisk}" (echo FOUND) else (echo MISSING)`);
          if (/FOUND/.test(probe.out)) {
            const created = await run(`"${vdisk}" -c -s ${diskGb}GB -a lsilogic -t 0 "${folder}\\disk.vmdk"`);
            withDisk = created.code === 0 && /Create|成功|created/i.test(created.out);
            log(created.out.trim() || `虚拟磁盘创建退出码 ${created.code}`);
            if (!withDisk) log('虚拟磁盘创建失败，将创建无磁盘虚拟机');
          } else {
            log('未找到 vmware-vdiskmanager.exe，将创建无磁盘虚拟机（可在 Workstation 里补盘）');
          }
        } else {
          log('vmrun 未就绪，跳过磁盘创建');
        }

        const vmxPath = `${folder}\\${safeName}.vmx`;
        await window.studio.writeText(vmxPath, buildVmx({ name: safeName, guestOs, cpu, memory }, withDisk));
        db.inventory = db.inventory.filter((item) => item.path.toLowerCase() !== vmxPath.toLowerCase());
        db.inventory.push({ path: vmxPath, name: safeName });
        persist(db);
        log(`已写入 ${vmxPath}（${withDisk ? `${diskGb} GB 磁盘` : '无磁盘'}）`);
        state.selected = vmxPath;
        await listWorkstation();
        renderDetail();
      });
    };

    /* ------------------------------ 交互 ------------------------------ */

    const newVmBtn = host.querySelector('#vm-new');
    if (newVmBtn) newVmBtn.addEventListener('click', () => {
      if (state.provider === 'esx') { renderCreateForm(); return; }
      renderWsCreateForm();
    });

    host.querySelectorAll('.vm-provider').forEach((node) => node.addEventListener('click', async () => {
      host.querySelectorAll('.vm-provider').forEach((item) => item.classList.toggle('active', item === node));
      state.provider = node.dataset.provider;
      state.selected = null;
      if (state.provider === 'ws') {
        if (!state.vmrun) await detectVmrun();
        await listWorkstation();
        renderList();
      } else {
        if (!state.esx) { renderEsxForm(); return; }
        $('#vm-env').textContent = state.esx.host;
        $('#vm-env').className = 'vm-env ok';
        await listEsx();
      }
    }));

    const renderEsxForm = () => {
      mainEl.innerHTML = `
        <div class="vm-esx">
          <h2>连接 ESXi / vCenter</h2>
          <label class="vm-field"><span>主机</span><input id="esx-host" placeholder="192.168.1.10 或 vcenter.example.com"></label>
          <label class="vm-field"><span>账号</span><input id="esx-user" placeholder="root"></label>
          <label class="vm-field"><span>密码</span><input id="esx-pass" type="password"></label>
          <div class="vm-actions">
            <button class="vm-btn primary" id="esx-connect">连接</button>
            ${state.esx ? '<button class="vm-btn" id="esx-disconnect">断开</button>' : ''}
          </div>
          <p class="vm-hint">使用 vSphere REST（/api/session、/api/vcenter/vm）与 vim25 SOAP（/sdk）直连，不需要安装额外的 SDK。</p>
        </div>`;
      if (state.esx) {
        $('#esx-host').value = state.esx.host || '';
        $('#esx-user').value = state.esx.user || '';
      }
      $('#esx-connect').addEventListener('click', async () => {
        const esx = { host: $('#esx-host').value.trim().replace(/^https?:\/\//, ''), user: $('#esx-user').value.trim(), password: $('#esx-pass').value };
        if (!esx.host || !esx.user) { log('主机与账号必填'); return; }
        state.esx = esx;
        state.sessionId = null;
        state.soapCookie = null;
        if (await esxLogin()) {
          db.esx = { host: esx.host, user: esx.user };
          persist(db);
          $('#vm-env').textContent = esx.host;
          $('#vm-env').className = 'vm-env ok';
          await listEsx();
        }
      });
      const off = $('#esx-disconnect');
      if (off) off.addEventListener('click', () => {
        state.esx = null;
        state.sessionId = null;
        state.soapCookie = null;
        db.esx = null;
        persist(db);
        state.vms = [];
        renderList();
        renderEsxForm();
      });
    };

    $('#vm-refresh').addEventListener('click', async () => {
      if (state.provider === 'ws') {
        await detectVmrun();
        await listWorkstation();
      } else if (state.esx) {
        state.sessionId = null;
        await listEsx();
      }
    });
    $('#vm-scan').addEventListener('click', async () => {
      if (state.provider !== 'ws') { log('ESXi 模式下不需要本地扫描'); return; }
      if (!state.vmrun) await detectVmrun();
      await scanInventory();
      await listWorkstation();
    });
    $('#vm-toolpath').addEventListener('click', async () => {
      const picked = await openFileDialog({ filters: [{ name: 'vmrun', extensions: ['exe', 'cmd', 'bat'] }] });
      if (!picked) return;
      localStorage.setItem('studio.vmcraft.vmrunPath', picked);
      log(`vmrun 路径已设为 ${picked}`);
      await detectVmrun();
      await listWorkstation();
    });
    $('#vm-add-vmx').addEventListener('click', async () => {
      const picked = await openFileDialog({ filters: [{ name: 'VMware 虚拟机', extensions: ['vmx'] }] });
      if (!picked) return;
      if (!db.inventory.some((item) => item.path === picked)) {
        db.inventory.push({ path: picked, name: picked.split('\\').pop().replace(/\.vmx$/i, '') });
        persist(db);
      }
      await listWorkstation();
    });

    (async () => {
      await detectVmrun();
      const hasInventory = db.inventory.length > 0;
      await listWorkstation();
      if (!hasInventory && state.vmrun) await scanInventory();
      if (!hasInventory) await listWorkstation();
    })();
  }

  window.mountVmCraft = function mountVmCraftEntry(host) { mountVmCraft(host); };
})();
