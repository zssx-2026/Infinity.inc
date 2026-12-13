/* WebViewer：浏览器组件（地址栏、前进后退、主页/搜索、PDF 与网页）。 */

(function () {
  window.mountWebViewer = function mountWebViewer(host) {
    host.innerHTML = `
      <section class="workspace">
        <div class="toolbar browser-bar">
          <button id="go-back" title="后退">←</button>
          <button id="go-forward" title="前进">→</button>
          <button id="go-reload" title="刷新">⟳</button>
          <input id="address" placeholder="输入网址、搜索词或本地文件路径" />
          <button id="go" class="primary">打开</button>
          <button id="open-local" title="打开本地文件">打开文件</button>
          <span class="muted" id="status">about:blank</span>
        </div>
        <div class="webview-wrap" id="stage">
          <div class="center"><div>
            <h2 style="margin:0 0 6px">WebViewer</h2>
            <p class="muted">输入网址开始，或打开本地 HTML / PDF / 图片。</p>
          </div></div>
        </div>
      </section>`;
    const stage = host.querySelector('#stage');
    const address = host.querySelector('#address');
    const status = host.querySelector('#status');
    let webview = null;

    const ensure = () => {
      if (webview) return webview;
      stage.innerHTML = '';
      webview = document.createElement('webview');
      webview.setAttribute('src', 'about:blank');
      webview.setAttribute('allowpopups', 'true');
      webview.style.width = '100%';
      webview.style.height = '100%';
      webview.style.display = 'flex';
      stage.appendChild(webview);
      const update = () => {
        try {
          if (webview.getURL()) {
            address.value = webview.getURL();
            status.textContent = webview.getURL();
          }
        } catch { /* 页面还没加载 */ }
      };
      webview.addEventListener('did-navigate', update);
      webview.addEventListener('did-navigate-in-page', update);
      webview.addEventListener('page-title-updated', (event) => { status.textContent = event.title || status.textContent; });
      webview.addEventListener('did-fail-load', (event) => { status.textContent = `加载失败：${event.errorDescription || event.errorCode}`; });
      return webview;
    };

    const normalize = (input) => {
      const text = String(input || '').trim();
      if (!text) return '';
      if (/^[a-zA-Z]:[\\/]/.test(text) || text.startsWith('/')) return `file:///${text.replace(/\\/g, '/').replace(/^\//, '')}`;
      if (/^(https?|file|about):/i.test(text)) return text;
      if (/^[\w-]+(\.[\w-]+)+(\/.*)?$/.test(text) && !text.includes(' ')) return `https://${text}`;
      return `https://www.bing.com/search?q=${encodeURIComponent(text)}`;
    };

    const navigate = (url) => {
      const target = normalize(url);
      if (!target) return;
      const view = ensure();
      view.setAttribute('src', target);
      address.value = target;
      status.textContent = target;
    };

    host.querySelector('#go').addEventListener('click', () => navigate(address.value));
    address.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); navigate(address.value); }
    });
    host.querySelector('#go-back').addEventListener('click', () => { if (webview && webview.canGoBack()) webview.goBack(); });
    host.querySelector('#go-forward').addEventListener('click', () => { if (webview && webview.canGoForward()) webview.goForward(); });
    host.querySelector('#go-reload').addEventListener('click', () => { if (webview) webview.reload(); });
    host.querySelector('#open-local').addEventListener('click', async () => {
      const filePath = await window.studio.openFile({ filters: [{ name: '网页与文档', extensions: ['html', 'htm', 'pdf', 'png', 'jpg', 'jpeg', 'svg', 'txt', 'md'] }] });
      if (!filePath) return;
      navigate(filePath);
    });
    setTimeout(() => address.focus(), 60);
  };
})();
