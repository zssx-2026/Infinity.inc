/* 内嵌文件选择器：完全在应用内完成打开/保存/选目录，不调用系统对话框。 */

(function () {
  const LAST_KEY = 'studio.filedialog.last';

  const esc = (text) => String(text == null ? '' : text).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const icon = (name, size) => (window.icon ? window.icon(name, size) : '');

  const QUICK = [
    { label: '此电脑', path: '' },
    { label: '主目录', path: '%USERPROFILE%' },
    { label: '桌面', path: '%USERPROFILE%\\Desktop' },
    { label: '文档', path: '%USERPROFILE%\\Documents' },
    { label: '下载', path: '%USERPROFILE%\\Downloads' },
    { label: 'D 盘', path: 'D:\\' },
    { label: 'C 盘', path: 'C:\\' },
  ];

  const joinPath = (dir, name) => (dir.endsWith('\\') ? `${dir}${name}` : `${dir}\\${name}`);
  const parentPath = (dir) => {
    const trimmed = dir.replace(/[\\/]+$/, '');
    const index = Math.max(trimmed.lastIndexOf('\\'), trimmed.lastIndexOf('/'));
    if (index < 0) return '';
    const parent = trimmed.slice(0, index);
    return parent.length <= 2 ? `${parent}\\` : parent;
  };
  const extOf = (name) => String(name).split('.').pop().toLowerCase();

  function openPicker(options) {
    const mode = options.mode || 'open';
    const filters = (options.filters && options.filters[0] && options.filters[0].extensions) || [];
    const startDir = options.startDir || localStorage.getItem(LAST_KEY) || '%USERPROFILE%';

    return new Promise((resolve) => {
      const overlay = document.createElement('div');
      overlay.className = 'fd-overlay';
      overlay.innerHTML = `
        <div class="fd-card">
          <div class="fd-head">
            <span class="fd-title">${mode === 'save' ? '保存文件' : mode === 'dir' ? '选择文件夹' : '打开文件'}</span>
            <span class="fd-path" id="fd-path"></span>
            <button class="fd-btn" id="fd-up" title="上一级">↑</button>
            <button class="fd-btn" id="fd-close" title="关闭">×</button>
          </div>
          <div class="fd-body">
            <div class="fd-quick" id="fd-quick">
              ${QUICK.map((item, index) => `<button class="fd-quick-item" data-quick="${index}">${esc(item.label)}</button>`).join('')}
            </div>
            <div class="fd-list" id="fd-list"></div>
          </div>
          <div class="fd-foot">
            <input class="fd-name" id="fd-name" placeholder="文件名" spellcheck="false">
            <span class="fd-hint" id="fd-hint"></span>
            <button class="fd-btn primary" id="fd-confirm">${mode === 'save' ? '保存' : mode === 'dir' ? '选择此文件夹' : '打开'}</button>
          </div>
        </div>`;
      document.body.appendChild(overlay);

      const pathEl = overlay.querySelector('#fd-path');
      const listEl = overlay.querySelector('#fd-list');
      const nameEl = overlay.querySelector('#fd-name');
      const hintEl = overlay.querySelector('#fd-hint');
      let current = startDir;
      let selected = null;

      const finish = (value) => {
        try { localStorage.setItem(LAST_KEY, parentPath(current) || current); } catch { /* 忽略 */ }
        overlay.remove();
        resolve(value);
      };

      const matches = (name) => {
        if (!filters.length) return true;
        if (!name.includes('.')) return false;
        return filters.includes(extOf(name));
      };

      const render = async () => {
        pathEl.textContent = current;
        listEl.innerHTML = '<div class="fd-empty">读取中…</div>';
        let items = [];
        try {
          items = await window.studio.listTree(current, 1);
        } catch (error) {
          listEl.innerHTML = `<div class="fd-empty">无法读取：${esc(error.message || error)}</div>`;
          return;
        }
        const dirs = items.filter((item) => item.dir);
        const files = items.filter((item) => !item.dir && matches(item.name));
        const rows = [
          ...dirs.map((item) => ({ ...item, kind: 'dir' })),
          ...files.map((item) => ({ ...item, kind: 'file' })),
        ];
        hintEl.textContent = mode === 'dir' ? `${dirs.length} 个子文件夹` : `${files.length} 个可选项`;
        listEl.innerHTML = rows.length
          ? rows.map((item, index) => `<div class="fd-row ${item.kind}" data-index="${index}">
              <span class="fd-ico">${icon(item.kind === 'dir' ? 'folder' : 'file', 14)}</span>
              <span class="fd-name">${esc(item.name)}</span>
            </div>`).join('')
          : '<div class="fd-empty">这个文件夹是空的</div>';
        listEl.querySelectorAll('[data-index]').forEach((node) => node.addEventListener('click', () => {
          const item = rows[Number(node.dataset.index)];
          listEl.querySelectorAll('.fd-row').forEach((row) => row.classList.remove('active'));
          node.classList.add('active');
          if (item.kind === 'dir') {
            if (mode === 'dir') { selected = item.path; nameEl.value = item.name; }
            current = item.path;
            selected = null;
            if (mode !== 'dir') nameEl.value = '';
            render();
            return;
          }
          selected = item.path;
          nameEl.value = item.name;
        }));
        if (mode === 'dir') nameEl.value = current.split('\\').filter(Boolean).pop() || current;
      };

      overlay.querySelectorAll('[data-quick]').forEach((node) => node.addEventListener('click', () => {
        const quick = QUICK[Number(node.dataset.quick)];
        current = quick.path || '%USERPROFILE%';
        selected = null;
        nameEl.value = '';
        render();
      }));
      overlay.querySelector('#fd-up').addEventListener('click', () => {
        const parent = parentPath(current);
        if (!parent || parent === current) return;
        current = parent;
        selected = null;
        render();
      });
      overlay.querySelector('#fd-close').addEventListener('click', () => finish(null));
      nameEl.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') { event.preventDefault(); overlay.querySelector('#fd-confirm').click(); }
        if (event.key === 'Escape') finish(null);
      });
      overlay.querySelector('#fd-confirm').addEventListener('click', () => {
        if (mode === 'dir') { finish(selected || current); return; }
        if (mode === 'save') {
          const name = nameEl.value.trim();
          if (!name) { hintEl.textContent = '请输入文件名'; return; }
          finish(joinPath(current, name));
          return;
        }
        if (selected) finish(selected);
        else hintEl.textContent = '请选择一个文件';
      });
      render();
    });
  }

  window.openFileDialog = (spec) => openPicker({ mode: 'open', filters: (spec && spec.filters) || [], startDir: spec && spec.startDir });
  window.saveFileDialog = (spec) => openPicker({ mode: 'save', filters: (spec && spec.filters) || [], startDir: spec && spec.defaultPath ? parentPath(spec.defaultPath) : undefined });
  window.dirDialog = (startDir) => openPicker({ mode: 'dir', startDir });
})();
