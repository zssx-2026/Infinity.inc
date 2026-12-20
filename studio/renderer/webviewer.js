/* WebViewer：Chromium 内核浏览器 —— 多标签与会话恢复、页内查找、缩放、开发者工具、可暂停续传的下载管理器、历史与书签。 */

(function () {
  const HOME = 'about:blank';
  const HISTORY_KEY = 'studio.browser.history';
  const BOOKMARK_KEY = 'studio.browser.bookmarks';
  const SESSION_KEY = 'studio.browser.session';
  const DOWNLOAD_KEY = 'studio.browser.downloads';

  const readList = (key) => {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch { return []; }
  };
  const writeList = (key, list) => {
    try { localStorage.setItem(key, JSON.stringify(list.slice(0, 300))); } catch { /* 忽略 */ }
  };
  const escapeHtml = (text) => String(text == null ? '' : text).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));

  window.mountWebViewer = function mountWebViewer(host) {
    host.innerHTML = `
      <div class="bv">
        <div class="bv-tabstrip" id="bv-tabstrip"></div>
        <div class="bv-toolbar">
          <button class="bv-icon" id="bv-back" title="后退 (Alt+←)">${icon('back')}</button>
          <button class="bv-icon" id="bv-forward" title="前进 (Alt+→)">${icon('forward')}</button>
          <button class="bv-icon" id="bv-reload" title="刷新 (F5)">${icon('reload')}</button>
          <button class="bv-icon" id="bv-home" title="主页">${icon('home')}</button>
          <div class="bv-address">
            <span class="bv-lock" id="bv-lock">🔒</span>
            <input id="bv-url" placeholder="输入网址、搜索词或本地文件路径" spellcheck="false" autocomplete="off">
            <button class="bv-inline" id="bv-find-open" title="页内查找 (Ctrl+F)">${icon('search', 13)}</button>
            <button class="bv-inline" id="bv-zoom-label" title="重置缩放">100%</button>
            <button class="bv-inline" id="bv-star" title="收藏本页">${icon('star', 13)}</button>
          </div>
          <button class="bv-icon" id="bv-downloads" title="下载">${icon('download')}</button>
          <button class="bv-icon" id="bv-menu" title="菜单">${icon('menu')}</button>
        </div>
        <div class="bv-progress" id="bv-progress" hidden><div class="bv-progress-inner" id="bv-progress-inner"></div></div>
        <div class="bv-findbar" id="bv-findbar" hidden>
          <input id="bv-find" placeholder="页内查找" spellcheck="false">
          <span class="bv-find-count" id="bv-find-count">0/0</span>
          <button class="bv-icon" id="bv-find-prev" title="上一个 (Shift+Enter)">↑</button>
          <button class="bv-icon" id="bv-find-next" title="下一个 (Enter)">↓</button>
          <button class="bv-icon" id="bv-find-close" title="关闭 (Esc)">${icon('close', 13)}</button>
        </div>
        <div class="bv-bookbar" id="bv-bookbar"></div>
        <div class="bv-stage" id="bv-stage"></div>
        <div class="bv-shelf" id="bv-shelf" hidden>
          <div class="bv-shelf-head"><strong>下载</strong><span class="bv-flex"></span><button class="bv-mini" id="bv-shelf-close">收起</button></div>
          <div class="bv-shelf-body" id="bv-shelf-body"></div>
        </div>
        <div class="bv-overlay" id="bv-overlay" hidden>
          <div class="bv-overlay-card">
            <div class="bv-overlay-head"><strong id="bv-overlay-title">历史记录</strong><span class="bv-flex"></span><button class="bv-mini" id="bv-overlay-close">关闭</button></div>
            <div class="bv-overlay-body" id="bv-overlay-body"></div>
          </div>
        </div>
      </div>`;

    const $ = (sel) => host.querySelector(sel);
    const tabstrip = $('#bv-tabstrip');
    const stage = $('#bv-stage');
    const urlInput = $('#bv-url');
    const progress = $('#bv-progress');
    const progressInner = $('#bv-progress-inner');
    const findbar = $('#bv-findbar');
    const findInput = $('#bv-find');
    const findCount = $('#bv-find-count');
    const overlay = $('#bv-overlay');
    const overlayBody = $('#bv-overlay-body');
    const overlayTitle = $('#bv-overlay-title');
    const shelf = $('#bv-shelf');
    const shelfBody = $('#bv-shelf-body');

    const tabs = [];
    let activeId = null;
    let seq = 1;
    let findTotal = 0;
    let findIndex = 0;
    const downloads = readList(DOWNLOAD_KEY).slice(0, 40);

    /* ---------------- 标签页 ---------------- */

    const activeTab = () => tabs.find((tab) => tab.id === activeId) || null;

    const persistSession = () => {
      try {
        localStorage.setItem(SESSION_KEY, JSON.stringify({
          urls: tabs.map((tab) => tab.url).filter((url) => url && url !== HOME),
          active: activeTab() ? activeTab().url : '',
        }));
      } catch { /* 忽略 */ }
    };

    const paintTabs = () => {
      tabstrip.innerHTML = tabs.map((tab) => `<div class="bv-tab ${tab.id === activeId ? 'active' : ''}" data-tab="${tab.id}" draggable="true">
          ${tab.loading ? '<span class="bv-spinner"></span>' : ''}
          <span class="bv-tab-title">${escapeHtml(tab.title || '新建标签页')}</span>
          <button class="bv-tab-close" data-close="${tab.id}">×</button>
        </div>`).join('') + '<button class="bv-tab-add" id="bv-tab-add" title="新建标签页 (Ctrl+T)">' + icon('plus', 14) + '</button>';
      tabstrip.querySelectorAll('[data-tab]').forEach((node) => node.addEventListener('click', (event) => {
        if (event.target.dataset.close) return;
        activate(node.dataset.tab);
      }));
      tabstrip.querySelectorAll('[data-close]').forEach((node) => node.addEventListener('click', (event) => {
        event.stopPropagation();
        closeTab(node.dataset.close);
      }));
      const add = tabstrip.querySelector('#bv-tab-add');
      if (add) add.addEventListener('click', () => createTab(HOME));
      let dragId = null;
      tabstrip.querySelectorAll('[data-tab]').forEach((node) => {
        node.addEventListener('dragstart', (event) => {
          dragId = node.dataset.tab;
          event.dataTransfer.effectAllowed = 'move';
          try { event.dataTransfer.setData('text/plain', dragId); } catch { /* 忽略 */ }
          node.classList.add('dragging');
        });
        node.addEventListener('dragend', () => { node.classList.remove('dragging'); dragId = null; });
        node.addEventListener('dragover', (event) => { if (dragId) event.preventDefault(); });
        node.addEventListener('drop', (event) => {
          if (!dragId || dragId === node.dataset.tab) return;
          event.preventDefault();
          const from = tabs.findIndex((tab) => tab.id === dragId);
          const to = tabs.findIndex((tab) => tab.id === node.dataset.tab);
          if (from < 0 || to < 0) return;
          const [moved] = tabs.splice(from, 1);
          tabs.splice(to, 0, moved);
          paintTabs();
          persistSession();
        });
      });
    };

    const paintStage = () => {
      const tab = activeTab();
      stage.innerHTML = '';
      if (!tab) { urlInput.value = ''; return; }
      stage.appendChild(tab.view);
      urlInput.value = tab.url === HOME ? '' : tab.url;
      $('#bv-star').textContent = readList(BOOKMARK_KEY).some((item) => item.url === tab.url) ? '★' : '☆';
      updateZoomLabel();
    };

    const updateZoomLabel = () => {
      const tab = activeTab();
      const factor = tab ? tab.zoom : 1;
      $('#bv-zoom-label').textContent = `${Math.round(factor * 100)}%`;
    };

    const setLoading = (tab, loading) => {
      tab.loading = loading;
      paintTabs();
      progress.hidden = !loading;
      if (loading) { progressInner.style.width = '12%'; }
      else { progressInner.style.width = '100%'; setTimeout(() => { progressInner.style.width = '0'; }, 220); }
      $('#bv-reload').textContent = loading ? '×' : '⟳';
      $('#bv-reload').title = loading ? '停止加载 (Esc)' : '刷新 (F5)';
    };

    const createTab = (url) => {
      const id = `t${seq++}`;
      const view = document.createElement('webview');
      view.setAttribute('src', url || HOME);
      view.setAttribute('allowpopups', 'true');
      view.setAttribute('webpreferences', 'disableDialogs=yes');
      view.style.width = '100%';
      view.style.height = '100%';
      view.style.background = '#fff';
      const tab = { id, url: url || HOME, title: '新建标签页', view, zoom: 1, loading: false };
      view.addEventListener('did-start-loading', () => setLoading(tab, true));
      view.addEventListener('did-stop-loading', () => {
        setLoading(tab, false);
        try { tab.url = view.getURL() || tab.url; tab.title = view.getTitle() || tab.title; } catch { /* 忽略 */ }
        if (tab.id === activeId) urlInput.value = tab.url === HOME ? '' : tab.url;
        paintTabs();
        persistSession();
      });
      view.addEventListener('did-navigate', (event) => {
        tab.url = event.url || tab.url;
        const remembered = zoomMap[hostOf(tab.url)];
        if (remembered && remembered !== tab.zoom) {
          tab.zoom = remembered;
          try { view.setZoomFactor(remembered); } catch { /* 忽略 */ }
          if (tab.id === activeId) updateZoomLabel();
        }
        if (tab.id === activeId) urlInput.value = tab.url === HOME ? '' : tab.url;
        $('#bv-lock').textContent = /^https:/i.test(tab.url) ? '🔒' : (tab.url === HOME ? '⌂' : '⚠');
        paintTabs();
        persistSession();
      });
      view.addEventListener('did-navigate-in-page', (event) => {
        tab.url = event.url || tab.url;
        if (tab.id === activeId) urlInput.value = tab.url;
        persistSession();
      });
      view.addEventListener('page-title-updated', (event) => {
        tab.title = event.title || tab.title;
        paintTabs();
      });
      view.addEventListener('did-fail-load', (event) => {
        if (event.errorCode === -3) return;
        tab.title = `加载失败 (${event.errorCode})`;
        paintTabs();
      });
      view.addEventListener('found-in-page', (event) => {
        findTotal = event.result.matches || 0;
        findIndex = (event.result.activeMatchOrdinal || 0);
        findCount.textContent = `${findIndex}/${findTotal}`;
      });
      view.addEventListener('new-window', (event) => { createTab(event.url); });
      tabs.push(tab);
      activeId = id;
      paintTabs();
      paintStage();
      persistSession();
      return tab;
    };

    const activate = (id) => {
      if (!tabs.some((tab) => tab.id === id)) return;
      activeId = id;
      paintTabs();
      paintStage();
      persistSession();
    };

    const closeTab = (id) => {
      const index = tabs.findIndex((tab) => tab.id === id);
      if (index < 0) return;
      const [removed] = tabs.splice(index, 1);
      try { removed.view.remove(); } catch { /* 忽略 */ }
      if (activeId === id) {
        const next = tabs[index] || tabs[index - 1];
        activeId = next ? next.id : null;
      }
      if (!tabs.length) createTab(HOME);
      paintTabs();
      paintStage();
      persistSession();
    };

    /* ---------------- 导航 ---------------- */

    const normalize = (input) => {
      const text = String(input || '').trim();
      if (!text) return '';
      if (/^[a-zA-Z]:[\\/]/.test(text) || text.startsWith('/')) return `file:///${text.replace(/\\/g, '/').replace(/^\//, '')}`;
      if (/^(https?|file|about):/i.test(text)) return text;
      if (/^[\w-]+(\.[\w-]+)+(\/.*)?$/.test(text) && !text.includes(' ')) return `https://${text}`;
      return `https://www.bing.com/search?q=${encodeURIComponent(text)}`;
    };

    const navigate = (input) => {
      const url = normalize(input);
      if (!url) return;
      const tab = activeTab();
      if (!tab) { createTab(url); return; }
      tab.url = url;
      tab.view.loadURL(url).catch(() => null);
      urlInput.value = url;
      const history = readList(HISTORY_KEY).filter((item) => item.url !== url);
      history.unshift({ url, title: tab.title || url, at: Date.now() });
      writeList(HISTORY_KEY, history);
      persistSession();
    };

    urlInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); navigate(urlInput.value); urlInput.blur(); }
      if (event.key === 'Escape') { event.preventDefault(); urlInput.value = activeTab() ? activeTab().url : ''; urlInput.blur(); }
    });
    $('#bv-back').addEventListener('click', () => { const tab = activeTab(); if (tab && tab.view.canGoBack()) tab.view.goBack(); });
    $('#bv-forward').addEventListener('click', () => { const tab = activeTab(); if (tab && tab.view.canGoForward()) tab.view.goForward(); });
    $('#bv-reload').addEventListener('click', () => {
      const tab = activeTab();
      if (!tab) return;
      if (tab.loading) { tab.view.stop(); setLoading(tab, false); return; }
      tab.view.reload();
    });
    $('#bv-home').addEventListener('click', () => navigate(localStorage.getItem('studio.browser.home') || HOME));
    const paintBookmarkBar = () => {
      const barEl = $('#bv-bookbar');
      if (!barEl) return;
      const items = readList(BOOKMARK_KEY).slice(0, 24);
      barEl.innerHTML = items.length
        ? items.map((item) => `<button class="bv-book" data-url="${escapeHtml(item.url)}" title="${escapeHtml(item.url)}">${escapeHtml((item.title || item.url).slice(0, 18))}</button>`).join("")
        : '<span class="bv-book-empty">收藏页面后会出现在这里</span>';
      barEl.querySelectorAll('[data-url]').forEach((node) => node.addEventListener('click', () => navigate(node.dataset.url)));
    };
    paintBookmarkBar();

    $('#bv-star').addEventListener('click', () => {
      const tab = activeTab();
      if (!tab || tab.url === HOME) { toast('当前页面不能收藏', 'bad'); return; }
      const bookmarks = readList(BOOKMARK_KEY);
      const index = bookmarks.findIndex((item) => item.url === tab.url);
      if (index >= 0) bookmarks.splice(index, 1);
      else bookmarks.unshift({ url: tab.url, title: tab.title || tab.url, at: Date.now() });
      writeList(BOOKMARK_KEY, bookmarks);
      paintStage();
      toast(index >= 0 ? '已取消收藏' : '已加入书签');
    });

    /* ---------------- 缩放 ---------------- */
    const ZOOM_KEY = 'studio.browser.zoom';
    const zoomMap = (() => {
      try { return JSON.parse(localStorage.getItem(ZOOM_KEY) || '{}'); } catch { return {}; }
    })();
    const hostOf = (url) => {
      try { return new URL(url).hostname || 'local'; } catch { return 'local'; }
    };

    const applyZoom = (factor, persist) => {
      const tab = activeTab();
      if (!tab) return;
      tab.zoom = Math.max(0.25, Math.min(5, Math.round(factor * 100) / 100));
      try { tab.view.setZoomFactor(tab.zoom); } catch { /* 忽略 */ }
      updateZoomLabel();
      if (persist !== false) {
        zoomMap[hostOf(tab.url)] = tab.zoom;
        try { localStorage.setItem(ZOOM_KEY, JSON.stringify(zoomMap)); } catch { /* 忽略 */ }
      }
    };
    $('#bv-zoom-label').addEventListener('click', () => applyZoom(1));

    /* ---------------- 页内查找 ---------------- */
    const openFind = () => {
      findbar.hidden = false;
      findInput.focus();
      findInput.select();
      if (findInput.value) doFind(true);
    };
    const closeFind = () => {
      findbar.hidden = true;
      const tab = activeTab();
      if (tab) { try { tab.view.stopFindInPage('clearSelection'); } catch { /* 忽略 */ } }
    };
    const doFind = (forward) => {
      const tab = activeTab();
      if (!tab || !findInput.value) return;
      try { tab.view.findInPage(findInput.value, { forward, findNext: true }); } catch { /* 忽略 */ }
    };
    findInput.addEventListener('input', () => { findTotal = 0; findIndex = 0; findCount.textContent = '0/0'; doFind(true); });
    findInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); doFind(!event.shiftKey); }
      if (event.key === 'Escape') { event.preventDefault(); closeFind(); }
    });
    $('#bv-find-open').addEventListener('click', openFind);
    $('#bv-find-next').addEventListener('click', () => doFind(true));
    $('#bv-find-prev').addEventListener('click', () => doFind(false));
    $('#bv-findbar').addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); doFind(!event.shiftKey); }
      if (event.key === 'Escape') { event.preventDefault(); closeFind(); }
    });
    $('#bv-find-close').addEventListener('click', closeFind);

    /* ---------------- 下载管理器 ---------------- */

    const paintShelf = () => {
      shelf.hidden = false;
      shelfBody.innerHTML = `<div class="bv-dl-new">
        <input id="bv-dl-url" placeholder="粘贴下载地址后回车" spellcheck="false">
        <button class="bv-mini" id="bv-dl-go">下载</button>
      </div>` + (downloads.length ? downloads.map((task, index) => `
        <div class="bv-dl">
          <div class="bv-dl-main">
            <div class="bv-dl-name">${escapeHtml(task.name)}</div>
            <div class="bv-dl-meta">${escapeHtml(task.status || '')}${task.total ? ` · ${(task.received / 1048576).toFixed(1)} / ${(task.total / 1048576).toFixed(1)} MB` : ''}${task.speed ? ` · ${task.speed}` : ''}</div>
            <div class="bv-dl-bar"><div style="width:${task.percent || 0}%"></div></div>
          </div>
          <div class="bv-dl-actions">
            ${task.state === 'running' ? `<button class="bv-mini" data-pause="${index}">暂停</button>` : ''}
            ${task.state === 'paused' ? `<button class="bv-mini" data-resume="${index}">继续</button>` : ''}
            ${task.state === 'running' || task.state === 'paused' ? `<button class="bv-mini" data-cancel="${index}">取消</button>` : ''}
            ${task.path ? `<button class="bv-mini" data-open="${index}">打开目录</button>` : ''}
          </div>
        </div>`).join('') : '<div class="bv-empty">还没有下载</div>');
      const urlInput = shelfBody.querySelector('#bv-dl-url');
      const goBtn = shelfBody.querySelector('#bv-dl-go');
      const submit = () => {
        const value = urlInput.value.trim();
        if (!value) return;
        urlInput.value = '';
        startDownload(value);
      };
      if (goBtn) goBtn.addEventListener('click', submit);
      if (urlInput) urlInput.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); submit(); } });
      shelfBody.querySelectorAll('[data-pause]').forEach((node) => node.addEventListener('click', () => {
        const task = downloads[Number(node.dataset.pause)];
        if (task && task.controller) { task.state = 'paused'; task.controller.abort(); }
        paintShelf();
      }));
      shelfBody.querySelectorAll('[data-resume]').forEach((node) => node.addEventListener('click', () => {
        const task = downloads[Number(node.dataset.resume)];
        if (task) { task.state = 'running'; runDownload(task); }
        paintShelf();
      }));
      shelfBody.querySelectorAll('[data-cancel]').forEach((node) => node.addEventListener('click', () => {
        const task = downloads[Number(node.dataset.cancel)];
        if (task && task.controller) task.controller.abort();
        if (task) { task.state = 'cancelled'; task.status = '已取消'; }
        paintShelf();
      }));
      shelfBody.querySelectorAll('[data-open]').forEach((node) => node.addEventListener('click', () => {
        const task = downloads[Number(node.dataset.open)];
        if (task && task.path) window.studio.runProcess({ command: `explorer /select,"${task.path}"` });
      }));
    };

    const runDownload = async (task) => {
      task.controller = new AbortController();
      try {
        const buffer = await window.DownloadEngine.transfer(task, {
          onProgress: () => paintShelf(),
        });
        let binary = '';
        const step = 0x8000;
        for (let i = 0; i < buffer.length; i += step) binary += String.fromCharCode.apply(null, buffer.subarray(i, i + step));
        const base64 = btoa(binary);
        if (!task.path) {
          const dir = localStorage.getItem('studio.browser.downloadDir');
          if (dir) {
            const separator = dir.includes('\\') ? '\\' : '/';
            task.path = `${dir.replace(/[\\/]$/, '')}${separator}${task.name.replace(/[\\/:*?"<>|]/g, '_')}`;
          } else {
            const filePath = await saveFileDialog({ defaultPath: task.name });
            if (!filePath) { task.state = 'cancelled'; task.status = '已取消保存'; paintShelf(); return; }
            task.path = filePath;
          }
        }
        await window.studio.writeBase64(task.path, base64);
        task.state = 'done';
        task.percent = 100;
        const sizeOk = !task.total || task.received === task.total;
        task.status = sizeOk ? `已保存 · 校验通过（${(task.received / 1048576).toFixed(1)} MB）` : `已保存 · 大小不符（${task.received}/${task.total} 字节）`;
        task.chunks = null;
        writeList(DOWNLOAD_KEY, downloads.map((item) => ({ ...item, chunks: null, controller: null })));
      } catch (error) {
        if (task.state === 'paused') { task.status = '已暂停'; }
        else if (task.state === 'cancelled') { task.status = '已取消'; }
        else { task.state = 'failed'; task.status = `失败：${error.message || error}`; }
      }
      paintShelf();
    };

    /* 网页内触发的下载：主进程落盘后把任务同步进面板 */
    const pathToTask = new Map();
    if (window.studio && window.studio.onDownload) {
      window.studio.onDownload((payload) => {
        if (!payload || !payload.path) return;
        let task = pathToTask.get(payload.path);
        if (!task) {
          task = window.DownloadEngine.createTask(payload.path, payload.name || '下载文件');
          task.path = payload.path;
          task.status = '正在保存';
          downloads.unshift(task);
          pathToTask.set(payload.path, task);
        }
        task.total = payload.total || task.total;
        task.received = payload.received || task.received;
        task.percent = task.total ? Math.min(100, Math.round((task.received / task.total) * 100)) : task.percent;
        if (payload.status === 'completed') { task.state = 'done'; task.percent = 100; task.status = '已保存'; }
        else if (payload.status === 'interrupted' || payload.status === 'cancelled') { task.state = 'failed'; task.status = '已中断'; }
        else { task.state = 'running'; task.status = '保存中'; }
        writeList(DOWNLOAD_KEY, downloads.map((item) => ({ ...item, chunks: null, controller: null })));
        paintShelf();
      });
    }

    const fileNameFor = (url) => {
      try {
        const parsed = new URL(url);
        const last = parsed.pathname.split('/').filter(Boolean).pop();
        if (last) return decodeURIComponent(last.split('?')[0]);
        return `${parsed.hostname.replace(/[^\w.-]/g, '_')}.html`;
      } catch {
        return 'download.bin';
      }
    };

    const startDownload = (url) => {
      const name = fileNameFor(url);
      const task = window.DownloadEngine.createTask(url, name);
      downloads.unshift(task);
      paintShelf();
      runDownload(task);
    };

    const syncDownloadDir = () => {
      const dir = localStorage.getItem('studio.browser.downloadDir');
      if (dir && window.studio && window.studio.setDownloadDir) window.studio.setDownloadDir(dir);
    };
    syncDownloadDir();

    $('#bv-downloads').addEventListener('click', () => { paintShelf(); });
    $('#bv-shelf-close').addEventListener('click', () => { shelf.hidden = true; });

    /* ---------------- 覆盖面板：历史 / 书签 / 设置 ---------------- */

    const openOverlay = (kind) => {
      overlay.hidden = false;
      const titles = { history: '历史记录', bookmarks: '书签', settings: '设置' };
      overlayTitle.textContent = titles[kind] || '';
      if (kind === 'settings') {
        overlayBody.innerHTML = `
          <div class="bv-setting"><label>主页</label><input id="bv-set-home" value="${escapeHtml(localStorage.getItem('studio.browser.home') || '')}" placeholder="about:blank"></div>
          <div class="bv-setting"><label>启动时恢复上次会话</label><input type="checkbox" id="bv-set-restore" ${localStorage.getItem('studio.browser.restore') !== '0' ? 'checked' : ''}></div>
          <div class="bv-setting"><label>下载目录</label><span class="bv-dir"><input id="bv-set-dir" value="${escapeHtml(localStorage.getItem('studio.browser.downloadDir') || '')}" placeholder="未设置时每次询问"><button class="bv-mini" id="bv-pick-dir">选择…</button></span></div>
          <div class="bv-setting"><label>清除浏览数据</label><button class="bv-mini" id="bv-clear">清除历史与下载记录</button></div>`;
        overlayBody.querySelector('#bv-pick-dir').addEventListener('click', async () => {
          const dir = await dirDialog('downloads');
          if (!dir) return;
          localStorage.setItem('studio.browser.downloadDir', dir);
      syncDownloadDir();
          overlayBody.querySelector('#bv-set-dir').value = dir;
          toast('下载目录已设置');
        });
        overlayBody.querySelector('#bv-set-dir').addEventListener('change', (event) => {
          localStorage.setItem('studio.browser.downloadDir', event.target.value.trim());
        });
        overlayBody.querySelector('#bv-set-home').addEventListener('change', (event) => localStorage.setItem('studio.browser.home', event.target.value.trim()));
        overlayBody.querySelector('#bv-set-restore').addEventListener('change', (event) => localStorage.setItem('studio.browser.restore', event.target.checked ? '1' : '0'));
        overlayBody.querySelector('#bv-clear').addEventListener('click', () => {
          localStorage.removeItem(HISTORY_KEY);
          localStorage.removeItem(DOWNLOAD_KEY);
          downloads.length = 0;
          toast('已清除');
          openOverlay('history');
        });
        return;
      }
      const items = readList(kind === 'history' ? HISTORY_KEY : BOOKMARK_KEY);
      const dayKey = (time) => {
        const date = new Date(time || Date.now());
        const today = new Date();
        const sameDay = date.toDateString() === today.toDateString();
        const yesterday = new Date(today.getTime() - 86400000).toDateString();
        if (sameDay) return '今天';
        if (date.toDateString() === yesterday) return '昨天';
        return `${date.getMonth() + 1} 月 ${date.getDate()} 日`;
      };
      let filter = '';
      const paintRows = () => {
        const visible = items
          .map((item, index) => ({ item, index }))
          .filter(({ item }) => !filter || `${item.title || ''} ${item.url}`.toLowerCase().includes(filter.toLowerCase()));
        let lastGroup = '';
        overlayBody.innerHTML = visible.length
          ? visible.map(({ item, index }) => {
            const group = kind === 'history' ? dayKey(item.at) : '';
            const header = group && group !== lastGroup ? `<div class="bv-group">${group}</div>` : '';
            lastGroup = group || lastGroup;
            return `${header}<div class="bv-row" data-url="${escapeHtml(item.url)}">
              <div class="bv-row-main"><div class="bv-row-title">${escapeHtml(item.title || item.url)}</div><div class="bv-row-url">${escapeHtml(item.url)}</div></div>
              <button class="bv-mini" data-del="${index}">删除</button>
            </div>`;
          }).join('')
          : '<div class="bv-empty">没有匹配的记录</div>';
        overlayBody.querySelectorAll('[data-url]').forEach((node) => node.addEventListener('click', (event) => {
          if (event.target.dataset.del !== undefined) return;
          overlay.hidden = true;
          navigate(node.dataset.url);
        }));
        overlayBody.querySelectorAll('[data-del]').forEach((node) => node.addEventListener('click', (event) => {
          event.stopPropagation();
          items.splice(Number(node.dataset.del), 1);
          writeList(kind === 'history' ? HISTORY_KEY : BOOKMARK_KEY, items);
          openOverlay(kind);
        }));
      };
      if (kind === 'history') {
        const search = document.createElement('input');
        search.className = 'bv-overlay-search';
        search.placeholder = '筛选历史记录';
        search.addEventListener('input', () => { filter = search.value; paintRows(); });
        overlayBody.appendChild(search);
      }
      paintRows();
      overlayBody.querySelectorAll('[data-url]').forEach((node) => node.addEventListener('click', (event) => {
        if (event.target.dataset.del !== undefined) return;
        overlay.hidden = true;
        navigate(node.dataset.url);
      }));
      overlayBody.querySelectorAll('[data-del]').forEach((node) => node.addEventListener('click', (event) => {
        event.stopPropagation();
        items.splice(Number(node.dataset.del), 1);
        writeList(kind === 'history' ? HISTORY_KEY : BOOKMARK_KEY, items);
        openOverlay(kind);
      }));
    };
    $('#bv-overlay-close').addEventListener('click', () => { overlay.hidden = true; });
    overlay.addEventListener('click', (event) => { if (event.target === overlay) overlay.hidden = true; });

    /* ---------------- 菜单 ---------------- */
    const menu = document.createElement('div');
    menu.className = 'bv-menu';
    menu.hidden = true;
    menu.innerHTML = `
      <button data-act="new-tab">新建标签页 <span>Ctrl+T</span></button>
      <button data-act="history">历史记录 <span>Ctrl+H</span></button>
      <button data-act="bookmarks">书签 <span>Ctrl+B</span></button>
      <button data-act="downloads">下载 <span>Ctrl+J</span></button>
      <button data-act="download-url">从地址下载…</button>
      <button data-act="save-page">页面另存为 HTML</button>
      <button data-act="copy-url">复制当前地址</button>
      <button data-act="open-external">用系统浏览器打开</button>
      <div class="bv-menu-sep"></div>
      <button data-act="zoom-in">放大 <span>Ctrl+=</span></button>
      <button data-act="zoom-out">缩小 <span>Ctrl+-</span></button>
      <button data-act="zoom-reset">重置缩放 <span>Ctrl+0</span></button>
      <div class="bv-menu-sep"></div>
      <button data-act="devtools">开发者工具 <span>F12</span></button>
      <button data-act="print">打印 <span>Ctrl+P</span></button>
      <button data-act="settings">设置</button>`;
    host.appendChild(menu);
    $('#bv-menu').addEventListener('click', () => { menu.hidden = !menu.hidden; });
    menu.addEventListener('click', async (event) => {
      const act = event.target.closest('[data-act]');
      if (!act) return;
      menu.hidden = true;
      const action = act.dataset.act;
      const tab = activeTab();
      if (action === 'new-tab') createTab(HOME);
      if (action === 'history' || action === 'bookmarks' || action === 'settings') openOverlay(action);
      if (action === 'downloads') paintShelf();
      if (action === 'save-page') {
        const current = (tab && tab.url) || HOME;
        const name = fileNameFor(current).replace(/[\\/:*?"<>|]/g, '_') || 'page.html';
        const filePath = await saveFileDialog({ defaultPath: name, filters: [{ name: '网页', extensions: ['html'] }] });
        if (!filePath) return;
        try {
          const response = await fetch(current);
          const text = await response.text();
          await window.studio.writeText(filePath, text);
          toast('页面已保存');
        } catch (error) { toast('保存失败：' + (error.message || error), 'bad'); }
      }
      if (action === 'copy-url') {
        const current = (tab && tab.url) || HOME;
        try { await navigator.clipboard.writeText(current); toast('已复制地址'); } catch { toast('复制失败', 'bad'); }
      }
      if (action === 'open-external') {
        const current = (tab && tab.url) || HOME;
        window.studio.openExternal ? window.studio.openExternal(current) : null;
      }
      if (action === 'download-url') {
        paintShelf();
        const input = host.querySelector('#bv-dl-url');
        if (input) { input.focus(); input.select(); }
      }
      if (action === 'zoom-in' && tab) applyZoom(tab.zoom + 0.1);
      if (action === 'zoom-out' && tab) applyZoom(tab.zoom - 0.1);
      if (action === 'zoom-reset') applyZoom(1);
      if (action === 'devtools' && tab) {
        try { if (tab.view.isDevToolsOpened()) tab.view.closeDevTools(); else tab.view.openDevTools(); } catch { toast('开发者工具不可用', 'bad'); }
      }
      if (action === 'print' && tab) { try { tab.view.print(); } catch { toast('打印不可用', 'bad'); } }
    });

    /* ---------------- 快捷键 ---------------- */
    const onKey = (event) => {
      if (!host.isConnected) { document.removeEventListener('keydown', onKey); return; }
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (event.key === 'F12') { event.preventDefault(); const tab = activeTab(); if (tab) { try { if (tab.view.isDevToolsOpened()) tab.view.closeDevTools(); else tab.view.openDevTools(); } catch { /* 忽略 */ } } return; }
      if (event.key === 'F5') { event.preventDefault(); const tab = activeTab(); if (tab) tab.view.reload(); return; }
      if (event.altKey && event.key === 'ArrowLeft') { const tab = activeTab(); if (tab && tab.view.canGoBack()) tab.view.goBack(); return; }
      if (event.altKey && event.key === 'ArrowRight') { const tab = activeTab(); if (tab && tab.view.canGoForward()) tab.view.goForward(); return; }
      if (!mod) return;
      if (key === 't') { event.preventDefault(); createTab(HOME); }
      else if (key === 'w') { event.preventDefault(); if (activeId) closeTab(activeId); }
      else if (key === 'l') { event.preventDefault(); urlInput.focus(); urlInput.select(); }
      else if (key === 'f') { event.preventDefault(); openFind(); }
      else if (key === 'h') { event.preventDefault(); openOverlay('history'); }
      else if (key === 'b') { event.preventDefault(); openOverlay('bookmarks'); }
      else if (key === 'j') { event.preventDefault(); paintShelf(); }
      else if (event.key === '=' || key === '+') { event.preventDefault(); const tab = activeTab(); if (tab) applyZoom(tab.zoom + 0.1); }
      else if (event.key === '-') { event.preventDefault(); const tab = activeTab(); if (tab) applyZoom(tab.zoom - 0.1); }
      else if (event.key === '0') { event.preventDefault(); applyZoom(1); }
      else if (key === 'r') { event.preventDefault(); const tab = activeTab(); if (tab) tab.view.reload(); }
      else if (key === 'p') { event.preventDefault(); const tab = activeTab(); if (tab) { try { tab.view.print(); } catch { /* 忽略 */ } } }
    };
    document.addEventListener('keydown', onKey);

    /* ---------------- 启动：恢复会话 ---------------- */
    const customHome = localStorage.getItem('studio.browser.home') || HOME;
    const session = (() => {
      try { return JSON.parse(localStorage.getItem(SESSION_KEY) || 'null'); } catch { return null; }
    })();
    const restore = localStorage.getItem('studio.browser.restore') !== '0';
    const sessionUrls = restore && session && Array.isArray(session.urls) ? session.urls.filter(Boolean).slice(0, 12) : [];
    if (sessionUrls.length) {
      sessionUrls.forEach((url) => createTab(url));
      const wanted = session && session.active ? tabs.find((tab) => tab.url === session.active) : null;
      if (wanted) activate(wanted.id);
    } else {
      createTab(customHome);
    }
    setTimeout(() => urlInput.focus(), 80);
  };
})();
