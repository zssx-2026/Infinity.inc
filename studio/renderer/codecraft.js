/* CodeCraft：VS Code 式工作台（活动栏 / 资源管理器 / 标签页 / 高亮编辑区 / 命令面板 / 状态栏）。 */

(function () {
  const LANGUAGES = { c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', hpp: 'cpp', cs: 'csharp', java: 'java', py: 'python', rs: 'rust', fs: 'fsharp', js: 'javascript', mjs: 'javascript', cjs: 'javascript', ts: 'typescript', html: 'xml', css: 'css', go: 'go', md: 'markdown', json: 'json', xml: 'xml', yml: 'yaml', yaml: 'yaml', iss: 'ini', is: 'ini', sh: 'bash', ps1: 'powershell', sql: 'sql', txt: 'plaintext' };
  const LABELS = { c: 'C', cpp: 'C++', csharp: 'C#', java: 'Java', python: 'Python', rust: 'Rust', fsharp: 'F#', javascript: 'JavaScript', typescript: 'TypeScript', xml: 'XML/HTML', css: 'CSS', go: 'Go', markdown: 'Markdown', json: 'JSON', yaml: 'YAML', ini: 'Infinity Script', bash: 'Shell', powershell: 'PowerShell', sql: 'SQL', plaintext: '纯文本' };

  const esc = (text) => String(text).replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]));

  function languageFor(filePath) {
    const ext = String(filePath || '').split('.').pop().toLowerCase();
    return LANGUAGES[ext] || 'plaintext';
  }

  function iconFor(entry) {
    if (entry.dir) return '▸';
    const ext = String(entry.name).split('.').pop().toLowerCase();
    if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'].includes(ext)) return '🖼';
    if (['md'].includes(ext)) return '¶';
    if (['json', 'yml', 'yaml'].includes(ext)) return '{}';
    return '·';
  }

  function mountEditor(host) {
    host.innerHTML = `
      <div class="wb">
        <div class="activity">
          <button class="act active" data-view="explorer" title="资源管理器">🗂</button>
          <button class="act" data-view="search" title="搜索">🔍</button>
          <button class="act" data-view="scm" title="源代码管理">⑂</button>
          <button class="act" data-view="ext" title="扩展">◫</button>
          <div class="act-spacer"></div>
          <button class="act" data-view="settings" title="设置">⚙</button>
        </div>
        <aside class="side">
          <div class="side-head">
            <span id="side-title">资源管理器</span>
            <button class="mini" id="open-folder" title="打开文件夹">＋</button>
            <button class="mini" id="open-file" title="打开文件">↥</button>
          </div>
          <div class="side-body" id="side-body"><div class="side-empty">尚未打开文件夹</div></div>
        </aside>
        <section class="edit-col">
          <div class="tabs" id="tabs"></div>
          <div class="crumbs" id="crumbs"></div>
          <div class="edit-host" id="edit-host">
            <pre class="hl-pane" id="hl" aria-hidden="true"><code></code></pre>
            <textarea id="code" spellcheck="false" wrap="off" placeholder="打开文件后在此编辑 · Ctrl+Shift+P 打开命令面板"></textarea>
            <div class="welcome" id="welcome">
              <h2>CodeCraft</h2>
              <p class="muted">打开文件夹或文件开始；Ctrl+Shift+P 命令面板，Ctrl+P 快速打开，Ctrl+S 保存。</p>
            </div>
          </div>
          <div class="cc-panel">
            <div class="cc-panel-tabs">
              <button class="active" data-panel="terminal">终端</button>
              <button data-panel="output">输出</button>
              <button data-panel="problems">问题</button>
              <span class="spacer" style="flex:1"></span>
              <button id="cc-run" class="primary">▶ 运行当前文件</button>
            </div>
            <pre class="cc-panel-body" id="cc-terminal">$ 就绪（真实终端，命令在打开的项目目录执行）
</pre>
            <div class="cc-input-row"><span class="mono">$</span><input id="cc-cmd" placeholder="输入命令，回车执行；例如 node -v / dir / git status"></div>
          </div>
          <div class="statusbar">
            <span id="st-lang">纯文本</span>
            <span id="st-pos">行 1，列 1</span>
            <span class="st-spacer"></span>
            <span>UTF-8</span><span>LF</span><span>空格: 2</span>
            <span id="st-file">未打开文件</span>
          </div>
        </section>
      </div>`;

    const sideBody = host.querySelector('#side-body');
    const sideTitle = host.querySelector('#side-title');
    const tabsEl = host.querySelector('#tabs');
    const crumbsEl = host.querySelector('#crumbs');
    const code = host.querySelector('#code');
    const hl = host.querySelector('#hl');
    const hlCode = hl.querySelector('code');
    const welcome = host.querySelector('#welcome');

    const tabs = [];
    let activePath = null;
    let folderRoot = null;

    /* ---------------------------------------------------------- 编辑器 */

    const setLanguage = () => {
      host.querySelector('#st-lang').textContent = LABELS[languageFor(activePath)] || '纯文本';
      host.querySelector('#st-file').textContent = activePath ? activePath.split(/[\\/]/).pop() : '未打开文件';
    };

    const updatePos = () => {
      const upto = code.value.slice(0, code.selectionStart);
      const lines = upto.split('\n');
      host.querySelector('#st-pos').textContent = `行 ${lines.length}，列 ${lines[lines.length - 1].length + 1}`;
    };

    const paint = () => {
      const language = languageFor(activePath);
      const source = code.value;
      let html;
      try {
        html = window.hljs && language !== 'plaintext' && window.hljs.getLanguage(language)
          ? window.hljs.highlight(source, { language }).value
          : esc(source);
      } catch {
        html = esc(source);
      }
      hlCode.innerHTML = `${html}\n`;
      hl.scrollTop = code.scrollTop;
      hl.scrollLeft = code.scrollLeft;
    };

    const markDirty = () => {
      const tab = tabs.find((item) => item.path === activePath);
      if (!tab) return;
      tab.content = code.value;
      if (!tab.dirty) {
        tab.dirty = true;
        renderTabs();
      }
    };

    host.addEventListener('input', (event) => {
      if (event.target === code) {
        markDirty();
        paint();
        updatePos();
      }
    });
    code.addEventListener('scroll', () => {
      hl.scrollTop = code.scrollTop;
      hl.scrollLeft = code.scrollLeft;
    });
    code.addEventListener('click', updatePos);
    code.addEventListener('keyup', updatePos);
    code.addEventListener('keydown', (event) => {
      if (event.key === 'Tab') {
        event.preventDefault();
        const start = code.selectionStart;
        code.setRangeText('  ', start, code.selectionEnd, 'end');
        markDirty(); paint();
      }
    });

    /* ---------------------------------------------------------- 标签页 */

    const renderTabs = () => {
      tabsEl.innerHTML = tabs.map((tab) => `<div class="tab ${tab.path === activePath ? 'active' : ''}" data-path="${esc(tab.path)}">
        <span class="tab-name">${esc(tab.name)}${tab.dirty ? '<i class="dot"></i>' : ''}</span>
        <button class="tab-close" data-close="${esc(tab.path)}">×</button>
      </div>`).join('');
      tabsEl.querySelectorAll('.tab').forEach((node) => {
        node.addEventListener('click', (event) => {
          if (event.target.dataset.close) return;
          activate(node.dataset.path);
        });
      });
      tabsEl.querySelectorAll('[data-close]').forEach((node) => {
        node.addEventListener('click', (event) => {
          event.stopPropagation();
          closeTab(node.dataset.close);
        });
      });
    };

    const renderCrumbs = () => {
      if (!activePath) { crumbsEl.innerHTML = ''; return; }
      const parts = activePath.replace(/\\/g, '/').split('/');
      crumbsEl.innerHTML = parts.map((part, index) => `<span class="${index === parts.length - 1 ? 'last' : ''}">${esc(part)}</span>`).join('<span class="sep">›</span>');
    };

    const activate = (filePath) => {
      const tab = tabs.find((item) => item.path === filePath);
      if (!tab) return;
      activePath = filePath;
      code.value = tab.content;
      welcome.hidden = true;
      renderTabs();
      renderCrumbs();
      setLanguage();
      updatePos();
      paint();
      code.focus();
    };

    const closeTab = (filePath) => {
      const index = tabs.findIndex((item) => item.path === filePath);
      if (index < 0) return;
      tabs.splice(index, 1);
      if (activePath === filePath) {
        const next = tabs[index] || tabs[index - 1];
        if (next) activate(next.path);
        else {
          activePath = null;
          code.value = '';
          welcome.hidden = false;
          tabsEl.innerHTML = '';
          crumbsEl.innerHTML = '';
          hlCode.innerHTML = '';
          setLanguage();
        }
      } else {
        renderTabs();
      }
    };

    const openFile = async (filePath) => {
      const existing = tabs.find((item) => item.path === filePath);
      if (existing) { activate(filePath); return; }
      try {
        const content = await window.studio.readText(filePath);
        tabs.push({ path: filePath, name: filePath.split(/[\\/]/).pop(), content, dirty: false });
        activate(filePath);
      } catch (error) {
        alert(`无法打开：${error.message || error}`);
      }
    };

    /* ---------------------------------------------------------- 资源管理器 */

    const renderTree = (items, depth = 0) => items.map((item) => {
      const pad = 8 + depth * 12;
      if (item.dir) {
        return `<div class="tree-row dir" style="padding-left:${pad}px">${iconFor(item)} ${esc(item.name)}</div>${renderTree(item.children || [], depth + 1)}`;
      }
      return `<div class="tree-row" style="padding-left:${pad}px" data-path="${esc(item.path)}">${iconFor(item)} ${esc(item.name)}</div>`;
    }).join('');

    const showExplorer = async (root) => {
      folderRoot = root || folderRoot;
      sideTitle.textContent = '资源管理器';
      if (!folderRoot) { sideBody.innerHTML = '<div class="side-empty">尚未打开文件夹</div>'; return; }
      const items = await window.studio.listTree(folderRoot, 4);
      sideBody.innerHTML = `<div class="side-root">${esc(folderRoot.split(/[\\/]/).pop())}</div>${renderTree(items)}`;
      sideBody.querySelectorAll('[data-path]').forEach((node) => node.addEventListener('click', () => openFile(node.dataset.path)));
    };

    host.querySelector('#open-folder').addEventListener('click', async () => {
      const root = await window.studio.openDirectory();
      if (root) showExplorer(root);
    });
    host.querySelector('#open-file').addEventListener('click', async () => {
      const filePath = await window.studio.openFile({ filters: [{ name: '文本与代码', extensions: ['txt', 'md', 'json', 'js', 'mjs', 'cjs', 'ts', 'c', 'h', 'cpp', 'hpp', 'cs', 'java', 'py', 'rs', 'fs', 'go', 'html', 'css', 'yml', 'yaml', 'sh', 'ps1', 'sql', 'iss'] }] });
      if (filePath) openFile(filePath);
    });

    /* ---------------------------------------------------------- 活动栏视图 */

    host.querySelectorAll('.act[data-view]').forEach((button) => {
      button.addEventListener('click', () => {
        host.querySelectorAll('.act').forEach((node) => node.classList.remove('active'));
        button.classList.add('active');
        const view = button.dataset.view;
        if (view === 'explorer') { showExplorer(); return; }
        if (view === 'search') {
          sideTitle.textContent = '搜索';
          sideBody.innerHTML = `<input id="search-input" placeholder="在已打开文件中搜索" style="width:100%"><div id="search-result" class="side-empty">输入关键字</div>`;
          const input = sideBody.querySelector('#search-input');
          input.addEventListener('input', () => {
            const query = input.value.trim();
            const result = sideBody.querySelector('#search-result');
            if (!query) { result.textContent = '输入关键字'; return; }
            const hits = [];
            for (const tab of tabs) {
              tab.content.split('\n').forEach((line, index) => {
                if (line.includes(query)) hits.push(`${tab.name}:${index + 1} · ${line.trim().slice(0, 60)}`);
              });
            }
            result.className = hits.length ? '' : 'side-empty';
            result.innerHTML = hits.slice(0, 60).map((hit) => `<div class="tree-row">${esc(hit)}</div>`).join('') || '没有匹配';
          });
          return;
        }
        if (view === 'scm') {
          sideTitle.textContent = '源代码管理';
          sideBody.innerHTML = '<div class="side-empty">本地工作区没有启用 Git；提交与历史在站点仓库页查看。</div>';
          return;
        }
        if (view === 'ext') {
          sideTitle.textContent = '扩展';
          sideBody.innerHTML = '<div class="side-empty">语言支持包随安装器分发。</div>';
          return;
        }
        sideTitle.textContent = '设置';
        sideBody.innerHTML = `<div class="stack" style="padding:8px">
          <label class="row"><input type="checkbox" id="set-wrap"> 自动换行</label>
          <label class="row"><input type="checkbox" id="set-wrap2" checked> 显示缩略图</label>
        </div>`;
        sideBody.querySelector('#set-wrap').addEventListener('change', (event) => {
          code.wrap = event.target.checked ? 'soft' : 'off';
        });
      });
    });

    /* ---------------------------------------------------------- 命令面板 */

    const palette = document.createElement('div');
    palette.className = 'palette';
    palette.hidden = true;
    palette.innerHTML = `<input id="pal-input" placeholder="输入命令…"><div class="pal-list" id="pal-list"></div>`;
    host.appendChild(palette);

    const COMMANDS = [
      { id: 'open-folder', label: '打开文件夹', run: () => host.querySelector('#open-folder').click() },
      { id: 'open-file', label: '打开文件', run: () => host.querySelector('#open-file').click() },
      { id: 'save', label: '保存文件', run: () => save(false) },
      { id: 'save-as', label: '另存为', run: () => save(true) },
      { id: 'close-tab', label: '关闭当前标签页', run: () => activePath && closeTab(activePath) },
      { id: 'save-project', label: '保存项目 (.is-ccp)', run: () => saveProject() },
      { id: 'theme', label: '切换主题', run: () => document.getElementById('theme').click() },
      { id: 'back', label: '返回组件列表', run: () => document.getElementById('back').click() },
    ];

    const quickOpen = () => {
      palette.hidden = false;
      const input = palette.querySelector('#pal-input');
      const list = palette.querySelector('#pal-list');
      const render = (items, mode) => {
        list.innerHTML = items.map((item, index) => `<div class="pal-item ${index === 0 ? 'active' : ''}" data-index="${index}">${esc(item.label)}</div>`).join('') || '<div class="side-empty">没有匹配</div>';
        list.dataset.mode = mode;
        list._items = items;
      };
      const refresh = () => {
        const query = input.value.trim().toLowerCase();
        if (input.dataset.mode === 'files') {
          render(tabs.filter((tab) => tab.path.toLowerCase().includes(query)).map((tab) => ({ label: tab.path, run: () => activate(tab.path) })), 'files');
        } else {
          render(COMMANDS.filter((command) => command.label.includes(input.value.trim())), 'commands');
        }
      };
      input.dataset.mode = 'commands';
      input.value = '';
      input.placeholder = '输入命令…（> 前缀可切换）';
      refresh();
      input.focus();
      input.oninput = refresh;
      input.onkeydown = (event) => {
        if (event.key === 'Escape') { palette.hidden = true; return; }
        if (event.key === 'Enter') {
          const first = (list._items || [])[0];
          palette.hidden = true;
          if (first) first.run();
        }
      };
      list.onclick = (event) => {
        const node = event.target.closest('.pal-item');
        if (!node) return;
        const item = (list._items || [])[Number(node.dataset.index)];
        palette.hidden = true;
        if (item) item.run();
      };
    };

    const quickFiles = () => {
      palette.hidden = false;
      const input = palette.querySelector('#pal-input');
      const list = palette.querySelector('#pal-list');
      input.dataset.mode = 'files';
      input.value = '';
      input.placeholder = '快速打开文件…';
      const render = () => {
        const query = input.value.trim().toLowerCase();
        const items = tabs.filter((tab) => tab.path.toLowerCase().includes(query));
        list.innerHTML = items.map((tab, index) => `<div class="pal-item ${index === 0 ? 'active' : ''}" data-index="${index}">${esc(tab.path)}</div>`).join('') || '<div class="side-empty">没有匹配</div>';
        list._items = items.map((tab) => ({ label: tab.path, run: () => activate(tab.path) }));
      };
      render();
      input.focus();
      input.oninput = render;
      input.onkeydown = (event) => {
        if (event.key === 'Escape') { palette.hidden = true; return; }
        if (event.key === 'Enter') {
          const first = (list._items || [])[0];
          palette.hidden = true;
          if (first) first.run();
        }
      };
      list.onclick = (event) => {
        const node = event.target.closest('.pal-item');
        if (!node) return;
        const item = (list._items || [])[Number(node.dataset.index)];
        palette.hidden = true;
        if (item) item.run();
      };
    };

    /* ---------------------------------------------------------- 保存 */

    const save = async (asNew) => {
      if (!activePath) { toast('没有打开的文件', 'bad'); return; }
      let target = activePath;
      if (asNew) {
        target = await window.studio.saveFile({ defaultPath: activePath.split(/[\\/]/).pop() });
        if (!target) return;
      }
      await window.studio.writeText(target, code.value);
      const tab = tabs.find((item) => item.path === activePath);
      if (tab) {
        if (asNew) {
          tab.path = target;
          tab.name = target.split(/[\\/]/).pop();
          activePath = target;
        }
        tab.content = code.value;
        tab.dirty = false;
      }
      renderTabs(); renderCrumbs(); setLanguage();
      toast('已保存');
    };

    const saveProject = async () => {
      const payload = {
        app: 'infinity-studio',
        component: 'codecraft',
        savedAt: new Date().toISOString(),
        root: folderRoot,
        active: activePath,
        files: tabs.map((tab) => ({ path: tab.path, content: tab.content })),
      };
      const filePath = await window.studio.saveFile({ defaultPath: 'project.is-ccp', filters: [{ name: 'CodeCraft 项目', extensions: ['is-ccp', 'is-ccpx'] }] });
      if (!filePath) return;
      await window.studio.writeText(filePath, JSON.stringify(payload, null, 2));
      toast('项目已保存');
    };

    /* ---------------------------------------------------------- 快捷键 */

    host.tabIndex = 0;
    host.addEventListener('keydown', (event) => {
      const mod = event.ctrlKey || event.metaKey;
      if (!mod) return;
      if (event.key.toLowerCase() === 's' && event.shiftKey) { event.preventDefault(); save(true); return; }
      if (event.key.toLowerCase() === 's') { event.preventDefault(); save(false); return; }
      if (event.key.toLowerCase() === 'p' && event.shiftKey) { event.preventDefault(); quickOpen(); return; }
      if (event.key.toLowerCase() === 'p') { event.preventDefault(); quickFiles(); return; }
      if (event.key.toLowerCase() === 'w') { event.preventDefault(); if (activePath) closeTab(activePath); }
    });

    /* ---------------------------------------------------------- 真实终端 */

    const terminal = host.querySelector('#cc-terminal');
    const cmdInput = host.querySelector('#cc-cmd');
    let runningId = null;
    let unread = [];

    const appendTerminal = (text) => {
      terminal.textContent += text;
      terminal.scrollTop = terminal.scrollHeight;
    };

    window.studio.onProcessOutput((payload) => {
      if (!runningId || payload.id !== runningId) return;
      appendTerminal(payload.text.split(String.fromCharCode(13, 10)).join(String.fromCharCode(10)));
    });
    window.studio.onProcessExit((payload) => {
      if (!runningId || payload.id !== runningId) return;
      appendTerminal(`${String.fromCharCode(10)}[退出码 ${payload.code}]${String.fromCharCode(10)}`);
      runningId = null;
    });

    const runCommand = async (command) => {
      if (!command.trim()) return;
      appendTerminal(`${String.fromCharCode(10)}$ ${command}${String.fromCharCode(10)}`);
      const result = await window.studio.runProcess({ command, cwd: folderRoot || undefined });
      if (result && result.ok) runningId = result.id;
      else appendTerminal(`${(result && result.message) || '无法启动进程'}
`);
    };

    cmdInput.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      const command = cmdInput.value;
      cmdInput.value = '';
      runCommand(command);
    });

    host.querySelectorAll('.cc-panel-tabs [data-panel]').forEach((node) => node.addEventListener('click', () => {
      host.querySelectorAll('.cc-panel-tabs [data-panel]').forEach((item) => item.classList.remove('active'));
      node.classList.add('active');
      const panel = node.dataset.panel;
      let text = '';
      if (panel === 'terminal') text = terminal.textContent;
      else if (panel === 'output') text = unread.join('');
      else text = '问题面板：运行「运行当前文件」后会显示真实语法/编译结果。';
      terminal.textContent = text;
    }));

    host.querySelector('#cc-run').addEventListener('click', async () => {
      const target = activePath;
      if (!target) { toast('先打开一个文件', 'bad'); return; }
      const ext = target.split('.').pop().toLowerCase();
      const quoted = target.includes(' ') ? `"${target}"` : target;
      let command = '';
      if (['js', 'mjs', 'cjs'].includes(ext)) command = `node ${quoted}`;
      else if (ext === 'py') command = `python ${quoted}`;
      else if (['c', 'cpp', 'cc'].includes(ext)) command = `gcc ${quoted} -o "${target}.out.exe" && "${target}.out.exe"`;
      else if (ext === 'html') command = `start "" "${target}"`;
      else command = `type "${target}"`;
      host.querySelectorAll('.cc-panel-tabs [data-panel]').forEach((item) => item.classList.toggle('active', item.dataset.panel === 'output'));
      terminal.textContent = '';
      unread = [];
      const original = appendTerminal;
      const capture = (text) => { terminal.textContent += text; unread.push(text); terminal.scrollTop = terminal.scrollHeight; };
      window.__ccCapture = capture;
      await runCommand(command);
    });

    setLanguage();
    paint();
    showExplorer();
  };

  window.mountCodeCraft = function mountCodeCraft(host) {
    host.innerHTML = `<div class="mode-bar">
      <span class="muted">工作区</span>
      <select id="cc-mode">
        <option value="code">CodeCraft（VSCode）</option>
        <option value="vs">Visual Studio</option>
        <option value="hbx">HBuilderX</option>
      </select>
    </div><div class="mode-host" id="cc-host" style="flex:1;min-height:0;display:flex"></div>`;
    const modeHost = host.querySelector('#cc-host');
    const select = host.querySelector('#cc-mode');
    const stored = localStorage.getItem('studio.codecraft.mode');
    if (stored) select.value = stored;
    const paint = () => {
      localStorage.setItem('studio.codecraft.mode', select.value);
      modeHost.innerHTML = '';
      if (select.value === 'vs' && window.mountVisualStudio) window.mountVisualStudio(modeHost);
      else if (select.value === 'hbx' && window.mountHBuilderX) window.mountHBuilderX(modeHost);
      else mountEditor(modeHost);
    };
    select.addEventListener('change', paint);
    paint();
  };
})();
