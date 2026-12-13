/* WebViewer：浏览器组件（多标签、地址栏、前进后退、下载、书签）。 */

(function () {
  const HOME = 'about:blank';
  const HISTORY_KEY = 'studio.browser.history';
  const BOOKMARK_KEY = 'studio.browser.bookmarks';

  const readList = (key) => {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || '[]');
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  };
  const writeList = (key, list) => {
    try { localStorage.setItem(key, JSON.stringify(list.slice(0, 200))); } catch { /* 忽略 */ }
  };

  window.mountWebViewer = function mountWebViewer(host) {
    host.innerHTML = `
      <section class="workspace">
        <div class="browser-chrome">
          <div class="browser-tabs" id="browser-tabs"></div>
          <div class="toolbar browser-bar">
            <button id="go-back" title="后退">←</button>
            <button id="go-forward" title="前进">→</button>
            <button id="go-reload" title="刷新">⟳</button>
            <input id="address" placeholder="输入网址、搜索词或本地文件路径" />
            <button id="go" class="primary">打开</button>
            <button id="bookmark" title="收藏">☆</button>
            <button id="menu" title="菜单">☰</button>
            <button id="open-local" title="打开本地文件">打开文件</button>
          </div>
          <div class="browser-menu" id="browser-menu" hidden>
            <button data-act="history">历史记录</button>
            <button data-act="bookmarks">书签</button>
            <button data-act="downloads">下载</button>
            <button data-act="newtab">新建标签页</button>
            <button data-act="clear">清除浏览数据</button>
          </div>
        </div>
        <div class="webview-wrap" id="stage"></div>
        <div class="download-bar" id="download-bar" hidden></div>
      </section>`;

    const tabsHost = host.querySelector('#browser-tabs');
    const stage = host.querySelector('#stage');
    const address = host.querySelector('#address');
    const menu = host.querySelector('#browser-menu');
    const downloadBar = host.querySelector('#download-bar');

    const tabs = [];
    let activeId = null;
    let seq = 1;

    const normalize = (input) => {
      const text = String(input || '').trim();
      if (!text) return '';
      if (/^[a-zA-Z]:[\\/]/.test(text) || text.startsWith('/')) return `file:///${text.replace(/\\/g, '/').replace(/^\//, '')}`;
      if (/^(https?|file|about):/i.test(text)) return text;
      if (/^[\w-]+(\.[\w-]+)+(\/.*)?$/.test(text) && !text.includes(' ')) return `https://${text}`;
      return `https://www.bing.com/search?q=${encodeURIComponent(text)}`;
    };

    const activeTab = () => tabs.find((tab) => tab.id === activeId) || null;

    const paintTabs = () => {
      tabsHost.innerHTML = tabs.map((tab) => `<div class="btab ${tab.id === activeId ? 'active' : ''}" data-id="${tab.id}">
        <span class="btab-title">${escapeHtml(tab.title || '新建标签页')}</span>
        <button class="btab-close" data-close="${tab.id}">×</button>
      </div>`).join('') + '<button class="btab-add" id="btab-add" title="新建标签页">＋</button>';
      tabsHost.querySelectorAll('.btab').forEach((node) => node.addEventListener('click', (event) => {
        if (event.target.dataset.close) return;
        activate(node.dataset.id);
      }));
      tabsHost.querySelectorAll('[data-close]').forEach((node) => node.addEventListener('click', (event) => {
        event.stopPropagation();
        closeTab(node.dataset.close);
      }));
      const add = tabsHost.querySelector('#btab-add');
      if (add) add.addEventListener('click', () => createTab(HOME));
    };

    const paintStage = () => {
      stage.innerHTML = '';
      const tab = activeTab();
      if (!tab) {
        stage.innerHTML = `<div class="center"><div><h2 style="margin:0 0 6px">WebViewer</h2><p class="muted">输入网址开始，或打开本地 HTML / PDF / 图片。</p></div></div>`;
        address.value = '';
        return;
      }
      stage.appendChild(tab.view);
      address.value = tab.url === HOME ? '' : tab.url;
    };

    const createTab = (url) => {
      const id = `bt${seq++}`;
      const view = document.createElement('webview');
      view.setAttribute('src', url || HOME);
      view.setAttribute('allowpopups', 'true');
      view.style.width = '100%';
      view.style.height = '100%';
      view.style.background = '#fff';
      const tab = { id, url: url || HOME, title: '新建标签页', view };
      view.addEventListener('did-navigate', () => {
        try {
          tab.url = view.getURL();
          tab.title = view.getTitle() || tab.url;
          if (tab.id === activeId) address.value = tab.url;
          paintTabs();
        } catch { /* 忽略 */ }
      });
      view.addEventListener('page-title-updated', (event) => {
        tab.title = event.title || tab.title;
        paintTabs();
        if (tab.id === activeId) document.getElementById('crumb').textContent = tab.title;
      });
      view.addEventListener('did-fail-load', (event) => {
        tab.title = '加载失败';
        paintTabs();
        if (tab.id === activeId) stage.dataset.error = String(event.errorDescription || event.errorCode);
      });
      view.addEventListener('did-start-navigation', () => {
        if (tab.id === activeId) document.getElementById('crumb').textContent = tab.url;
      });
      tabs.push(tab);
      activeId = id;
      paintTabs();
      paintStage();
      return tab;
    };

    const activate = (id) => {
      const tab = tabs.find((item) => item.id === id);
      if (!tab) return;
      activeId = id;
      paintTabs();
      paintStage();
    };

    const closeTab = (id) => {
      const index = tabs.findIndex((item) => item.id === id);
      if (index < 0) return;
      const [removed] = tabs.splice(index, 1);
      try { removed.view.remove(); } catch { /* 忽略 */ }
      if (activeId === id) {
        const next = tabs[index] || tabs[index - 1];
        activeId = next ? next.id : null;
      }
      paintTabs();
      paintStage();
    };

    const navigate = (input) => {
      const url = normalize(input);
      if (!url) return;
      const tab = activeTab() || createTab(url);
      tab.url = url;
      tab.view.setAttribute('src', url);
      address.value = url;
      const history = readList(HISTORY_KEY);
      history.unshift({ url, at: Date.now() });
      writeList(HISTORY_KEY, history);
    };

    host.querySelector('#go').addEventListener('click', () => navigate(address.value));
    address.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); navigate(address.value); }
    });
    host.querySelector('#go-back').addEventListener('click', () => {
      const tab = activeTab();
      if (tab && tab.view.canGoBack()) tab.view.goBack();
    });
    host.querySelector('#go-forward').addEventListener('click', () => {
      const tab = activeTab();
      if (tab && tab.view.canGoForward()) tab.view.goForward();
    });
    host.querySelector('#go-reload').addEventListener('click', () => {
      const tab = activeTab();
      if (tab) tab.view.reload();
    });
    host.querySelector('#bookmark').addEventListener('click', () => {
      const tab = activeTab();
      if (!tab || tab.url === HOME) { window.alert('当前页面不能收藏'); return; }
      const bookmarks = readList(BOOKMARK_KEY);
      if (!bookmarks.some((item) => item.url === tab.url)) bookmarks.unshift({ url: tab.url, title: tab.title, at: Date.now() });
      writeList(BOOKMARK_KEY, bookmarks);
      host.querySelector('#bookmark').textContent = '★';
    });
    host.querySelector('#menu').addEventListener('click', () => { menu.hidden = !menu.hidden; });
    menu.addEventListener('click', (event) => {
      const act = event.target.dataset.act;
      if (!act) return;
      menu.hidden = true;
      if (act === 'newtab') createTab(HOME);
      if (act === 'history' || act === 'bookmarks' || act === 'downloads') showPanel(act);
      if (act === 'clear') {
        localStorage.removeItem(HISTORY_KEY);
        window.alert('浏览数据已清除');
      }
    });
    host.querySelector('#open-local').addEventListener('click', async () => {
      const filePath = await window.studio.openFile({ filters: [{ name: '网页与文档', extensions: ['html', 'htm', 'pdf', 'png', 'jpg', 'jpeg', 'svg', 'txt', 'md'] }] });
      if (filePath) navigate(filePath);
    });

    const showPanel = (kind) => {
      const items = kind === 'downloads' ? [] : readList(kind === 'history' ? HISTORY_KEY : BOOKMARK_KEY);
      const title = { history: '历史记录', bookmarks: '书签', downloads: '下载' }[kind];
      downloadBar.hidden = false;
      downloadBar.innerHTML = `<div class="row" style="justify-content:space-between"><strong>${title}</strong><button id="panel-close">关闭</button></div>
        <div class="panel-body">${items.length ? items.map((item) => `<div class="tree-row" data-url="${escapeHtml(item.url)}">${escapeHtml(item.title || item.url)}</div>`).join('') : '<div class="muted">暂无记录</div>'}</div>`;
      downloadBar.querySelector('#panel-close').addEventListener('click', () => { downloadBar.hidden = true; });
      downloadBar.querySelectorAll('[data-url]').forEach((node) => node.addEventListener('click', () => navigate(node.dataset.url)));
    };

    document.addEventListener('keydown', function onKey(event) {
      if (!host.isConnected) return;
      if (!(event.ctrlKey || event.metaKey)) return;
      if (event.key.toLowerCase() === 't') { event.preventDefault(); createTab(HOME); }
      if (event.key.toLowerCase() === 'w') { event.preventDefault(); if (activeId) closeTab(activeId); }
      if (event.key.toLowerCase() === 'l') { event.preventDefault(); address.focus(); address.select(); }
    });

    createTab(HOME);
    setTimeout(() => address.focus(), 60);
  };

  function escapeHtml(text) {
    return String(text).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  }
})();
