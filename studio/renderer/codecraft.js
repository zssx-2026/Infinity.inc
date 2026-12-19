/* CodeCraft：VS Code 级工作台 —— 多光标、查找替换、大纲、真实编译诊断、行号槽、行操作、真实 Git 状态。 */

(function () {
  const LANGUAGES = { c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', hpp: 'cpp', cs: 'csharp', java: 'java', py: 'python', rs: 'rust', fs: 'fsharp', js: 'javascript', mjs: 'javascript', cjs: 'javascript', ts: 'typescript', html: 'xml', css: 'css', go: 'go', md: 'markdown', json: 'json', xml: 'xml', yml: 'yaml', yaml: 'yaml', iss: 'ini', is: 'ini', sh: 'bash', ps1: 'powershell', sql: 'sql', txt: 'plaintext' };
  const LABELS = { c: 'C', cpp: 'C++', csharp: 'C#', java: 'Java', python: 'Python', rust: 'Rust', fsharp: 'F#', javascript: 'JavaScript', typescript: 'TypeScript', xml: 'XML/HTML', css: 'CSS', go: 'Go', markdown: 'Markdown', json: 'JSON', yaml: 'YAML', ini: 'Infinity Script', bash: 'Shell', powershell: 'PowerShell', sql: 'SQL', plaintext: '纯文本' };
  const LINE_H = 20;
  const FONT = '12.5px/20px ui-monospace, Consolas, monospace';
  const PAD_X = 12;
  const PAD_Y = 10;
  const MAX_HL = 240000;

  const esc = (text) => String(text).replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]));
  const escAttr = (text) => esc(text).replace(/"/g, '&quot;');
  const languageFor = (filePath) => LANGUAGES[String(filePath || '').split('.').pop().toLowerCase()] || 'plaintext';
  const baseName = (filePath) => String(filePath || '').split(/[\\/]/).pop();
  const extOf = (filePath) => String(filePath || '').split('.').pop().toLowerCase();

  function iconFor(entry) {
    if (entry.dir) return '▸';
    const ext = String(entry.name).split('.').pop().toLowerCase();
    if (['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'].includes(ext)) return '🖼';
    if (ext === 'md') return '¶';
    if (['json', 'yml', 'yaml'].includes(ext)) return '{}';
    return '·';
  }

  /* 单例进程桥：一个监听，多个挂载点各自消费。 */
  const SINKS = new Set();
  const ORPHANS = new Map();
  if (window.studio && window.studio.onProcessOutput) {
    window.studio.onProcessOutput((payload) => {
      ORPHANS.set(payload.id, (ORPHANS.get(payload.id) || '') + payload.text);
      SINKS.forEach((sink) => sink('out', payload));
    });
    window.studio.onProcessExit((payload) => {
      SINKS.forEach((sink) => sink('exit', payload));
    });
  }

  function mountEditor(host) {
    host.innerHTML = `
      <div class="wb">
        <div class="activity">
          <button class="act active" data-view="explorer" title="资源管理器">${icon('files')}</button>
          <button class="act" data-view="search" title="全局搜索">${icon('search')}</button>
          <button class="act" data-view="outline" title="大纲">${icon('outline')}</button>
          <button class="act" data-view="scm" title="源代码管理">${icon('branch')}</button>
          <button class="act" data-view="ext" title="扩展与语言">${icon('extensions')}</button>
          <div class="act-spacer"></div>
          <button class="act" data-view="settings" title="设置">${icon('settings')}</button>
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
          <div class="cc-debugbar" id="cc-debugbar" hidden>
            <span class="cc-debug-state" id="cc-debug-state">未启动</span>
            <button class="mini" id="dbg-continue" title="继续 F5">继续</button>
            <button class="mini" id="dbg-over" title="单步跳过 F10">单步</button>
            <button class="mini" id="dbg-into" title="单步进入 F11">步入</button>
            <button class="mini" id="dbg-out" title="跳出 Shift+F11">跳出</button>
            <button class="mini" id="dbg-stop" title="停止调试">停止</button>
            <span class="cc-debug-stack" id="cc-debug-stack"></span>
          </div>
          <div class="cc-edit">
            <div class="cc-gutter" id="cc-gutter"></div>
            <div class="edit-host" id="edit-host">
              <div class="cc-deco" id="cc-deco"></div>
              <pre class="hl-pane" id="hl" aria-hidden="true"><code></code></pre>
              <textarea id="code" spellcheck="false" wrap="off" placeholder="打开文件后在此编辑 · Ctrl+Shift+P 命令面板"></textarea>
              <div class="cc-deco" id="cc-carets"></div>
              <div class="cc-empty" id="cc-empty">
                <div class="cc-empty-icon">${icon('code', 22)}</div>
                <div class="cc-empty-title">打开文件开始编辑</div>
                <div class="cc-empty-keys"><span>Ctrl+Shift+P 命令面板</span><span>Ctrl+P 快速打开</span><span>Ctrl+Shift+F 工作区搜索</span><span>F12 跳转定义</span><span>Shift+F12 查找引用</span></div>
              </div>
              <div class="cc-find" id="cc-find" hidden>
                <input id="find-q" placeholder="查找" spellcheck="false">
                <span class="cc-count" id="find-count">0/0</span>
                <button class="mini" id="find-prev" title="上一个 (Shift+Enter)">↑</button>
                <button class="mini" id="find-next" title="下一个 (Enter)">↓</button>
                <button class="mini" id="find-case" title="区分大小写">Aa</button>
                <button class="mini" id="find-regex" title="正则表达式">.*</button>
                <input id="find-r" placeholder="替换为" spellcheck="false">
                <button class="mini" id="find-one" title="替换">↻</button>
                <button class="mini" id="find-all" title="全部替换">⇉</button>
                <button class="mini" id="find-close" title="关闭 (Esc)">${icon('close', 12)}</button>
              </div>
            </div>
          </div>
          <div class="cc-panel">
            <div class="cc-panel-tabs">
              <button class="active" data-panel="terminal">终端</button>
              <button data-panel="output">输出</button>
              <button data-panel="problems">问题 <span id="cc-problems-badge" class="badge-dot" hidden></span></button>
              <span style="flex:1"></span>
              <button id="cc-check" title="对当前文件跑真实编译器/解释器语法检查">${icon('check', 13)} 诊断</button>
              <button id="cc-run" class="primary" title="运行当前文件">${icon('play', 13)} 运行</button>
            </div>
            <pre class="cc-panel-body" id="cc-terminal">$ 就绪（真实终端，命令在打开的项目目录执行）
</pre>
            <div class="cc-problems-body" id="cc-problems" hidden></div>
            <div class="cc-input-row"><span class="mono">$</span><input id="cc-cmd" placeholder="输入命令，回车执行；例如 node -v / dir / git status"></div>
          </div>
          <div class="statusbar">
            <span id="st-lang">纯文本</span>
            <span id="st-pos">行 1，列 1</span>
            <span id="st-sel" hidden></span>
            <span id="st-cur" hidden></span>
            <span id="st-diag" hidden></span>
            <span class="st-spacer"></span>
            <span id="st-indent">空格: 2</span><span>UTF-8</span><span>LF</span>
            <span id="st-file">未打开文件</span>
          </div>
        </section>
      </div>`;

    const $ = (sel) => host.querySelector(sel);
    const sideBody = $('#side-body');
    const sideTitle = $('#side-title');
    const tabsEl = $('#tabs');
    const crumbsEl = $('#crumbs');
    const code = $('#code');
    const hl = $('#hl');
    const hlCode = hl.querySelector('code');
    const gutter = $('#cc-gutter');
    const deco = $('#cc-deco');
    const caretLayer = $('#cc-carets');
    const emptyState = $('#cc-empty');
    const setEmptyState = () => { if (emptyState) emptyState.hidden = Boolean(activePath); };

    const bpKey = (filePath) => `studio.cc.bp:${filePath}`;
    const loadBreakpoints = (filePath) => {
      try { return new Set(JSON.parse(localStorage.getItem(bpKey(filePath)) || '[]')); } catch { return new Set(); }
    };
    const saveBreakpoints = (filePath, lines) => {
      try { localStorage.setItem(bpKey(filePath), JSON.stringify([...lines])); } catch { /* 忽略 */ }
    };
    const breakpoints = new Map();
    const findBar = $('#cc-find');
    const findQ = $('#find-q');
    const findR = $('#find-r');
    const findCount = $('#find-count');
    const panelPre = $('#cc-terminal');
    const panelProblems = $('#cc-problems');
    const processInput = $('#cc-cmd');

    const tabs = [];
    const treeState = { collapsed: new Set() };
    const diags = new Map();
    const history = [];
    const redoStack = [];
    let cursors = [{ anchor: 0, head: 0 }];
    let activePath = null;
    let folderRoot = null;
    let initialValue = '';
    let charW = 7.5;
    let searchMatches = [];
    let searchIndex = 0;
    let searchCfg = { case: false, regex: false };
    let panelMode = 'terminal';
    let liveId = null;
    let lastPaint = 0;

    /* ---------- 字体度量 ---------- */
    const probe = document.createElement('span');
    probe.style.cssText = `position:absolute;left:-9999px;top:0;white-space:pre;visibility:hidden;font:${FONT}`;
    probe.textContent = '0'.repeat(64);
    host.appendChild(probe);
    charW = probe.getBoundingClientRect().width / 64 || 7.5;

    /* ---------- 行号与坐标 ---------- */
    const lineStartsOf = (value) => {
      const starts = [0];
      for (let i = 0; i < value.length; i += 1) if (value.charCodeAt(i) === 10) starts.push(i + 1);
      return starts;
    };
    const pointOf = (offset, starts) => {
      let lo = 0;
      let hi = starts.length - 1;
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1;
        if (starts[mid] <= offset) lo = mid; else hi = mid - 1;
      }
      return { line: lo, col: offset - starts[lo] };
    };
    const lineStart = (line) => lineStartsOf(code.value)[Math.max(0, line)] || 0;
    const offsetOfLineCol = (line, col) => lineStart(line) + Math.max(0, col);

    const renderGutter = () => {
      const total = code.value.split('\n').length;
      const badLines = new Set();
      for (const item of diags.get(activePath) || []) if (item.line) badLines.add(item.line - 1);
      const caret = pointOf(code.selectionStart, lineStartsOf(code.value)).line;
      let html = '';
      const marks = activePath ? breakpoints.get(activePath) || new Set() : new Set();
      for (let i = 0; i < total; i += 1) {
        html += `<div class="cc-ln${badLines.has(i) ? ' err' : ''}${i === caret ? ' cur' : ''}${marks.has(i) ? ' bp' : ''}" data-line="${i}">${i + 1}</div>`;
      }
      gutter.innerHTML = html;
      gutter.scrollTop = code.scrollTop;
    };

    /* ---------- 语法高亮 + 装饰 ---------- */
    const paintHighlight = () => {
      const language = languageFor(activePath);
      const source = code.value;
      let html;
      if (source.length > MAX_HL) html = esc(source);
      else {
        try {
          html = window.hljs && language !== 'plaintext' && window.hljs.getLanguage(language)
            ? window.hljs.highlight(source, { language }).value
            : esc(source);
        } catch { html = esc(source); }
      }
      hlCode.innerHTML = `${html}\n`;
      hl.scrollTop = code.scrollTop;
      hl.scrollLeft = code.scrollLeft;
    };

    const paintDeco = () => {
      if (!activePath) { deco.innerHTML = ''; caretLayer.innerHTML = ''; return; }
      const value = code.value;
      const seen = new Set();
      cursors = cursors.filter((cur) => {
        cur.anchor = Math.max(0, Math.min(value.length, cur.anchor));
        cur.head = Math.max(0, Math.min(value.length, cur.head));
        const key = `${Math.min(cur.anchor, cur.head)}:${Math.max(cur.anchor, cur.head)}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      if (!cursors.length) cursors = [{ anchor: 0, head: 0 }];
      const starts = lineStartsOf(value);
      const sx = code.scrollLeft;
      const sy = code.scrollTop;
      const w = code.clientWidth;
      const h = code.clientHeight;
      const xOf = (col) => PAD_X + col * charW - sx;
      const yOf = (line) => PAD_Y + line * LINE_H - sy;
      const pieces = [];
      const carets = [];
      const visible = (y) => y > -LINE_H * 2 && y < h + LINE_H * 2;

      const rect = (start, end, cls, extra) => {
        const a = pointOf(start, starts);
        const b = pointOf(end, starts);
        for (let line = a.line; line <= b.line; line += 1) {
          const y = yOf(line);
          if (!visible(y)) continue;
          const c0 = line === a.line ? a.col : 0;
          const c1 = line === b.line ? b.col : (line < starts.length - 1 ? starts[line + 1] - starts[line] - 1 : value.length - starts[line]);
          if (c1 <= c0 && cls !== 'cc-caret') continue;
          const left = xOf(c0);
          const width = Math.max(2, (c1 - c0) * charW);
          if (left > w || left + width < 0) continue;
          pieces.push(`<div class="${cls}" style="left:${left}px;top:${y}px;width:${width}px;height:${LINE_H}px${extra || ''}"></div>`);
        }
      };

      searchMatches.forEach((match, index) => {
        rect(match.start, match.end, index === searchIndex ? 'cc-hit on' : 'cc-hit');
      });
      for (let i = 1; i < cursors.length; i += 1) {
        const cur = cursors[i];
        if (cur.anchor !== cur.head) rect(Math.min(cur.anchor, cur.head), Math.max(cur.anchor, cur.head), 'cc-sel');
      }
      pieces.push(...carets);
      deco.innerHTML = pieces.join('');

      const caretHtml = [];
      for (let i = 1; i < cursors.length; i += 1) {
        const cur = cursors[i];
        const p = pointOf(cur.head, starts);
        const y = yOf(p.line);
        if (!visible(y)) continue;
        const digits = String(i + 1);
        caretHtml.push(`<div class="cc-caret" style="left:${xOf(p.col)}px;top:${y}px"></div><div class="cc-caret-tag" style="left:${xOf(p.col) + 3}px;top:${y - 13}px">${digits}</div>`);
      }
      caretLayer.innerHTML = caretHtml.join('');

      const selLen = Math.abs(code.selectionEnd - code.selectionStart);
      $('#st-sel').hidden = !selLen;
      if (selLen) $('#st-sel').textContent = `已选 ${selLen}`;
      $('#st-cur').hidden = cursors.length < 2;
      if (cursors.length > 1) $('#st-cur').textContent = `${cursors.length} 个光标`;
    };

    /* ---------- 状态栏 ---------- */
    const setLanguage = () => {
      $('#st-lang').textContent = LABELS[languageFor(activePath)] || '纯文本';
      $('#st-file').textContent = activePath ? baseName(activePath) : '未打开文件';
    };

    const updatePos = () => {
      const starts = lineStartsOf(code.value);
      const p = pointOf(code.selectionStart, starts);
      $('#st-pos').textContent = `行 ${p.line + 1}，列 ${p.col + 1}`;
      cursors[0] = { anchor: code.selectionStart, head: code.selectionEnd };
    };

    const refreshDiagStatus = () => {
      const list = diags.get(activePath) || [];
      const errs = list.filter((d) => d.severity === 'error').length;
      const warns = list.length - errs;
      const el = $('#st-diag');
      el.hidden = !list.length;
      if (list.length) el.textContent = `⨯ ${errs} ⚠ ${warns}`;
      $('#cc-problems-badge').hidden = !list.length;
    };

    /* ---------- 历史（多光标编辑需要自定义撤销栈） ---------- */
    let lastPush = 0;
    const pushHistory = (force) => {
      const now = Date.now();
      if (!force && now - lastPush < 450 && history.length) { lastPush = now; return; }
      lastPush = now;
      history.push({ value: code.value, sel: [code.selectionStart, code.selectionEnd], path: activePath });
      if (history.length > 200) history.shift();
      redoStack.length = 0;
    };

    const restore = (snapshot) => {
      if (!snapshot) return;
      code.value = snapshot.value;
      code.setSelectionRange(snapshot.sel[0], snapshot.sel[1]);
      cursors = [{ anchor: snapshot.sel[1], head: snapshot.sel[1] }];
      initialValue = snapshot.value;
      markDirty();
      fullRepaint();
    };

    const undo = () => {
      if (!history.length) return;
      redoStack.push({ value: code.value, sel: [code.selectionStart, code.selectionEnd], path: activePath });
      restore(history.pop());
    };
    const redo = () => {
      if (!redoStack.length) return;
      history.push({ value: code.value, sel: [code.selectionStart, code.selectionEnd], path: activePath });
      restore(redoStack.pop());
    };

    /* ---------- 多光标批量编辑 ---------- */
    const applyMultiEdit = (edits) => {
      const base = code.value;
      const ordered0 = edits.slice().sort((a, b) => a.start - b.start || a.end - b.end);
      const sorted = [];
      for (const edit of ordered0) {
        if (sorted.length && edit.start < sorted[sorted.length - 1].end) continue;
        sorted.push(edit);
      }
      let out = '';
      let pos = 0;
      let shift = 0;
      const placed = [];
      for (const edit of sorted) {
        out += base.slice(pos, edit.start) + edit.text;
        pos = edit.end;
        const head = edit.start + edit.text.length + shift;
        shift += edit.text.length - (edit.end - edit.start);
        placed.push({ head, primary: !!edit.primary });
      }
      out += base.slice(pos);
      code.value = out;
      initialValue = out;
      const primaryIndex = Math.max(0, placed.findIndex((item) => item.primary));
      const ordered = [placed[primaryIndex], ...placed.filter((_, index) => index !== primaryIndex)];
      cursors = ordered.map((item) => ({ anchor: item.head, head: item.head }));
      const primary = cursors[0] ? cursors[0].head : out.length;
      code.setSelectionRange(primary, primary);
      markDirty();
      fullRepaint();
    };

    const insertAtCursors = (text) => {
      const edits = cursors.map((cur) => ({
        start: Math.min(cur.anchor, cur.head),
        end: Math.max(cur.anchor, cur.head),
        text,
      }));
      applyMultiEdit(edits);
    };

    const deleteAtCursors = (backward) => {
      const value = code.value;
      const edits = cursors.map((cur) => {
        const a = Math.min(cur.anchor, cur.head);
        const b = Math.max(cur.anchor, cur.head);
        if (a !== b) return { start: a, end: b, text: '' };
        if (backward) {
          const start = a > 0 ? a - 1 : 0;
          return { start, end: a, text: '' };
        }
        const end = Math.min(value.length, b + 1);
        return { start: b, end, text: '' };
      }).filter((e) => e.start !== e.end);
      if (!edits.length) return;
      applyMultiEdit(edits);
    };

    const fullRepaint = () => {
      paintHighlight();
      renderGutter();
      paintDeco();
      updatePos();
      refreshDiagStatus();
      scheduleOutline();
    };

    /* ---------- 变更检测（原生 input 同步到多光标模型） ---------- */
    const diffEdit = (before, after) => {
      let start = 0;
      const max = Math.min(before.length, after.length);
      while (start < max && before.charCodeAt(start) === after.charCodeAt(start)) start += 1;
      let endBefore = before.length;
      let endAfter = after.length;
      while (endBefore > start && endAfter > start && before.charCodeAt(endBefore - 1) === after.charCodeAt(endAfter - 1)) {
        endBefore -= 1;
        endAfter -= 1;
      }
      return { start, end: endBefore, text: after.slice(start, endAfter) };
    };

    code.addEventListener('beforeinput', () => { pushHistory(false); });

    code.addEventListener('input', () => {
      const edit = diffEdit(initialValue, code.value);
      let others = cursors.slice(1);
      if (others.length && (edit.end - edit.start > 64 || edit.text.indexOf(String.fromCharCode(10)) >= 0)) {
        cursors = [{ anchor: code.selectionStart, head: code.selectionEnd }];
        others = [];
      }
      if (others.length && (edit.start !== edit.end || edit.text)) {
        const removed = edit.end - edit.start;
        const edits = [{ start: edit.start, end: edit.end, text: edit.text, primary: true }];
        for (const cur of others) {
          const a = Math.min(cur.anchor, cur.head);
          const b = Math.max(cur.anchor, cur.head);
          if (a !== b) edits.push({ start: a, end: b, text: edit.text });
          else if (removed > 0) edits.push({ start: Math.max(0, a - removed), end: a, text: edit.text });
          else edits.push({ start: a, end: a, text: edit.text });
        }
        code.value = initialValue;
        applyMultiEdit(edits);
        return;
      }
      initialValue = code.value;
      markDirty();
      fullRepaint();
      updateFindMatches(true);
      scheduleLint();
    });

    code.addEventListener('scroll', () => {
      hl.scrollTop = code.scrollTop;
      hl.scrollLeft = code.scrollLeft;
      gutter.scrollTop = code.scrollTop;
      paintDeco();
    });
    code.addEventListener('click', (event) => {
      if (!event.altKey) cursors = [{ anchor: code.selectionStart, head: code.selectionEnd }];
      else addCursorAtOffset(code.selectionStart);
      updatePos();
      paintDeco();
      renderGutter();
    });
    code.addEventListener('select', () => { updatePos(); paintDeco(); });
    code.addEventListener('keyup', () => { updatePos(); paintDeco(); renderGutter(); });

    const addCursorAtOffset = (offset) => {
      if (cursors.some((cur) => Math.min(cur.anchor, cur.head) === offset)) return;
      cursors.push({ anchor: offset, head: offset });
      paintDeco();
    };

    const wordRangeAt = (offset) => {
      const value = code.value;
      const isWord = (ch) => /[A-Za-z0-9_$]/.test(ch || '');
      let a = offset;
      let b = offset;
      while (a > 0 && isWord(value[a - 1])) a -= 1;
      while (b < value.length && isWord(value[b])) b += 1;
      return a === b ? null : { start: a, end: b };
    };

    const addNextOccurrence = () => {
      let range = null;
      if (code.selectionStart !== code.selectionEnd) range = { start: code.selectionStart, end: code.selectionEnd };
      else range = wordRangeAt(code.selectionStart);
      if (!range) return;
      const needle = code.value.slice(range.start, range.end);
      if (!needle) return;
      if (cursors.length === 1 && (cursors[0].anchor !== cursors[0].head || range.start !== cursors[0].anchor)) {
        cursors = [{ anchor: range.start, head: range.end }];
      }
      const from = Math.max(...cursors.map((cur) => Math.max(cur.anchor, cur.head)));
      let found = code.value.indexOf(needle, from);
      if (found < 0) return;
      const exists = cursors.some((cur) => Math.min(cur.anchor, cur.head) === found);
      if (exists) return;
      cursors = [{ anchor: found, head: found + needle.length }, ...cursors];
      code.setSelectionRange(found, found + needle.length);
      initialValue = code.value;
      paintDeco();
      updatePos();
      renderGutter();
    };

    const selectAllOccurrences = () => {
      let range = null;
      if (code.selectionStart !== code.selectionEnd) range = { start: code.selectionStart, end: code.selectionEnd };
      else range = wordRangeAt(code.selectionStart);
      if (!range) { toast("把光标放在一个词上", "bad"); return; }
      const needle = code.value.slice(range.start, range.end);
      if (!needle) return;
      const matches = [];
      let index = code.value.indexOf(needle);
      while (index >= 0) {
        matches.push({ anchor: index, head: index + needle.length });
        index = code.value.indexOf(needle, index + needle.length);
      }
      if (!matches.length) return;
      cursors = matches;
      code.setSelectionRange(range.start, range.end);
      paintDeco();
      updatePos();
      renderGutter();
      toast(`已选中 ${matches.length} 处 ${needle}`);
    };

    /* ---------- 键处理：自动缩进 / 括号配对 / 行操作 ---------- */
    const COMMENT = { javascript: '//', typescript: '//', c: '//', cpp: '//', csharp: '//', java: '//', go: '//', rust: '//', python: '#', bash: '#', powershell: '#', yaml: '#', sql: '--', ini: ';' };

    const currentIndent = () => {
      const starts = lineStartsOf(code.value);
      const p = pointOf(code.selectionStart, starts);
      const lineText = code.value.slice(starts[p.line], code.selectionStart);
      return (lineText.match(/^[ \t]*/) || [''])[0];
    };

    code.addEventListener('keydown', (event) => {
      const mod = event.ctrlKey || event.metaKey;
      const lower = event.key.toLowerCase();

      if (mod && lower === 'z' && !event.shiftKey) { event.preventDefault(); undo(); return; }
      if ((mod && lower === 'y') || (mod && event.shiftKey && lower === 'z')) { event.preventDefault(); redo(); return; }
      if (mod && lower === 'd') { event.preventDefault(); addNextOccurrence(); return; }
      if (mod && lower === 'f') { event.preventDefault(); openFind(false); return; }
      if (mod && lower === 'h') { event.preventDefault(); openFind(true); return; }
      if (mod && lower === '/') { event.preventDefault(); toggleComment(); return; }
      if (mod && event.shiftKey && lower === 'k') { event.preventDefault(); deleteLines(); return; }
      if (mod && lower === 'g') { event.preventDefault(); gotoLine(); return; }
      if (event.key === 'F12' && event.shiftKey) { event.preventDefault(); showReferences(); return; }
      if (event.key === 'F12') { event.preventDefault(); gotoDefinition(); return; }
      if (event.key === 'F5') { event.preventDefault(); startDebug(); return; }
      if (event.key === 'F10' && debug.session) { event.preventDefault(); sendDebug('Debugger.stepOver').catch(() => null); return; }
      if (event.key === 'F11' && debug.session) { event.preventDefault(); event.shiftKey ? sendDebug('Debugger.stepOut').catch(() => null) : sendDebug('Debugger.stepInto').catch(() => null); return; }
      if (event.key === 'F2') { event.preventDefault(); renameSymbol(); return; }

      if (event.altKey && event.shiftKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        event.preventDefault();
        duplicateLines();
        return;
      }
      if (event.altKey && !mod && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
        event.preventDefault();
        moveLines(event.key === 'ArrowUp' ? -1 : 1);
        return;
      }
      if (event.key === 'Escape' && cursors.length > 1) {
        cursors = [{ anchor: code.selectionStart, head: code.selectionEnd }];
        paintDeco();
        return;
      }

      if (event.key === 'Enter') {
        event.preventDefault();
        pushHistory(true);
        const indent = currentIndent();
        const before = code.value.slice(0, code.selectionStart);
        const opensBlock = /[{([]\s*$/.test(before);
        const step = '  ';
        const extra = opensBlock ? step : '';
        if (cursors.length > 1) { insertAtCursors(`\n${indent}${extra}`); return; }
        const insert = `\n${indent}${extra}`;
        const start = code.selectionStart;
        code.setRangeText(insert, start, code.selectionEnd, 'end');
        initialValue = code.value;
        markDirty();
        fullRepaint();
        return;
      }

      if (event.key === 'Tab') {
        event.preventDefault();
        pushHistory(true);
        const multiLine = code.value.slice(code.selectionStart, code.selectionEnd).includes('\n');
        if (multiLine) { indentSelection(event.shiftKey ? -1 : 1); return; }
        if (event.shiftKey) { outdentLine(); return; }
        if (cursors.length > 1) { insertAtCursors('  '); return; }
        code.setRangeText('  ', code.selectionStart, code.selectionEnd, 'end');
        initialValue = code.value;
        markDirty();
        fullRepaint();
        return;
      }

      if (event.key === 'Backspace' && cursors.length > 1) {
        event.preventDefault();
        pushHistory(true);
        deleteAtCursors(true);
        return;
      }
      if (event.key === 'Delete' && cursors.length > 1) {
        event.preventDefault();
        pushHistory(true);
        deleteAtCursors(false);
        return;
      }

      const pairs = { '(': ')', '[': ']', '{': '}', '"': '"', "'": "'", '`': '`' };
      if (pairs[event.key] && !mod) {
        const a = code.selectionStart;
        const b = code.selectionEnd;
        if (a === b) {
          const nextChar = code.value[a];
          if (nextChar === pairs[event.key]) {
            event.preventDefault();
            code.setSelectionRange(a + 1, a + 1);
            initialValue = code.value;
            fullRepaint();
            return;
          }
          event.preventDefault();
          pushHistory(true);
          const sel = code.value.slice(a, b);
          if (cursors.length > 1) { insertAtCursors(event.key + sel + pairs[event.key]); return; }
          code.setRangeText(`${event.key}${sel}${pairs[event.key]}`, a, b, 'end');
          code.setSelectionRange(a + 1, a + 1 + sel.length);
          initialValue = code.value;
          markDirty();
          fullRepaint();
          return;
        }
      }

      if (event.key.length === 1 && !mod && !event.altKey && cursors.length > 1) {
        event.preventDefault();
        pushHistory(true);
        insertAtCursors(event.key);
        return;
      }
    });

    const indentSelection = (dir) => {
      const starts = lineStartsOf(code.value);
      const a = pointOf(code.selectionStart, starts).line;
      const b = pointOf(code.selectionEnd, starts).line;
      const lines = code.value.split('\n');
      for (let i = a; i <= b; i += 1) {
        if (dir > 0) lines[i] = `  ${lines[i]}`;
        else lines[i] = lines[i].replace(/^ {1,2}|^\t/, '');
      }
      code.value = lines.join('\n');
      initialValue = code.value;
      code.setSelectionRange(starts[a], starts[a] + lines.slice(a, b + 1).join('\n').length);
      markDirty();
      fullRepaint();
    };

    const outdentLine = () => {
      const starts = lineStartsOf(code.value);
      const line = pointOf(code.selectionStart, starts).line;
      const from = starts[line];
      const text = code.value.slice(from, from + 2);
      const remove = text.startsWith('  ') ? 2 : (text.startsWith('\t') || text.startsWith(' ') ? 1 : 0);
      if (!remove) return;
      code.setRangeText('', from, from + remove, 'end');
      initialValue = code.value;
      markDirty();
      fullRepaint();
    };

    const toggleComment = () => {
      const token = COMMENT[languageFor(activePath)] || '//';
      const starts = lineStartsOf(code.value);
      const a = pointOf(code.selectionStart, starts).line;
      const b = pointOf(code.selectionEnd, starts).line;
      const lines = code.value.split('\n');
      const allCommented = lines.slice(a, b + 1).every((line) => !line.trim() || line.trimStart().startsWith(token));
      for (let i = a; i <= b; i += 1) {
        if (!lines[i].trim()) continue;
        if (allCommented) lines[i] = lines[i].replace(new RegExp(`(\\s*)${token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s?`), '$1');
        else {
          const indent = (lines[i].match(/^[ \t]*/) || [''])[0];
          lines[i] = `${indent}${token} ${lines[i].slice(indent.length)}`;
        }
      }
      pushHistory(true);
      code.value = lines.join('\n');
      initialValue = code.value;
      code.setSelectionRange(starts[a], starts[a] + lines.slice(a, b + 1).join('\n').length);
      markDirty();
      fullRepaint();
    };

    const deleteLines = () => {
      const starts = lineStartsOf(code.value);
      const a = pointOf(code.selectionStart, starts).line;
      const b = pointOf(code.selectionEnd, starts).line;
      const lines = code.value.split('\n');
      pushHistory(true);
      lines.splice(a, b - a + 1);
      code.value = lines.join('\n');
      initialValue = code.value;
      const caret = Math.min(starts[a] || 0, code.value.length);
      code.setSelectionRange(caret, caret);
      markDirty();
      fullRepaint();
    };

    const moveLines = (dir) => {
      const starts = lineStartsOf(code.value);
      const a = pointOf(code.selectionStart, starts).line;
      const b = pointOf(code.selectionEnd, starts).line;
      const lines = code.value.split('\n');
      const target = dir < 0 ? a - 1 : b + 1;
      if (target < 0 || target >= lines.length) return;
      pushHistory(true);
      const block = lines.splice(a, b - a + 1);
      lines.splice(dir < 0 ? a - 1 : a + 1, 0, ...block);
      code.value = lines.join('\n');
      initialValue = code.value;
      const newStarts = lineStartsOf(code.value);
      const shift = dir < 0 ? a - 1 : a + 1;
      code.setSelectionRange(newStarts[shift], newStarts[shift] + block.join('\n').length);
      markDirty();
      fullRepaint();
    };

    const duplicateLines = () => {
      const starts = lineStartsOf(code.value);
      const a = pointOf(code.selectionStart, starts).line;
      const b = pointOf(code.selectionEnd, starts).line;
      const lines = code.value.split('\n');
      const block = lines.slice(a, b + 1);
      pushHistory(true);
      lines.splice(b + 1, 0, ...block);
      code.value = lines.join('\n');
      initialValue = code.value;
      const newStarts = lineStartsOf(code.value);
      code.setSelectionRange(newStarts[b + 1], newStarts[b + 1] + block.join('\n').length);
      markDirty();
      fullRepaint();
    };

    const gotoLine = () => {
      const current = pointOf(code.selectionStart, lineStartsOf(code.value)).line + 1;
      askInput('跳转到行（可写 行:列）', String(current), (raw) => {
        if (!raw) return;
        const [lineText, colText] = raw.split(':');
        const line = Math.max(1, Number(lineText) || 1) - 1;
        const col = Math.max(0, (Number(colText) || 1) - 1);
        const offset = offsetOfLineCol(line, col);
        code.focus();
        code.setSelectionRange(offset, offset);
        code.scrollTop = Math.max(0, (line * LINE_H) - code.clientHeight / 2);
        updatePos();
        paintDeco();
        renderGutter();
      });
    };

    /* ---------- 查找 / 替换 ---------- */
    const buildMatcher = (query) => {
      if (!query) return null;
      try {
        if (searchCfg.regex) return new RegExp(query, searchCfg.case ? 'g' : 'gi');
        const body = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(body, searchCfg.case ? 'g' : 'gi');
      } catch { return null; }
    };

    let findDirty = false;
    const updateFindMatches = (keepIndex) => {
      const query = findQ.value;
      const matcher = buildMatcher(query);
      searchMatches = [];
      if (matcher) {
        const value = code.value;
        let guard = 0;
        let m = matcher.exec(value);
        while (m && guard < 20000) {
          if (m[0].length === 0) { matcher.lastIndex += 1; m = matcher.exec(value); guard += 1; continue; }
          searchMatches.push({ start: m.index, end: m.index + m[0].length });
          m = matcher.exec(value);
          guard += 1;
        }
      }
      if (!keepIndex) searchIndex = 0;
      searchIndex = Math.min(searchIndex, Math.max(0, searchMatches.length - 1));
      findCount.textContent = `${searchMatches.length ? searchIndex + 1 : 0}/${searchMatches.length}`;
      findDirty = false;
      paintDeco();
    };

    const searchStep = (dir) => {
      if (!searchMatches.length) return;
      searchIndex = (searchIndex + dir + searchMatches.length) % searchMatches.length;
      const match = searchMatches[searchIndex];
      code.focus();
      code.setSelectionRange(match.start, match.end);
      const line = pointOf(match.start, lineStartsOf(code.value)).line;
      if (line * LINE_H < code.scrollTop || line * LINE_H > code.scrollTop + code.clientHeight - LINE_H * 2) {
        code.scrollTop = Math.max(0, line * LINE_H - code.clientHeight / 2);
      }
      findCount.textContent = `${searchIndex + 1}/${searchMatches.length}`;
      updatePos();
      paintDeco();
      renderGutter();
      hl.scrollTop = code.scrollTop;
      hl.scrollLeft = code.scrollLeft;
      gutter.scrollTop = code.scrollTop;
    };

    const openFind = (withReplace) => {
      findBar.hidden = false;
      findR.style.display = withReplace ? '' : 'none';
      $('#find-one').style.display = withReplace ? '' : 'none';
      $('#find-all').style.display = withReplace ? '' : 'none';
      const sel = code.value.slice(code.selectionStart, code.selectionEnd);
      if (sel && !sel.includes('\n')) findQ.value = sel;
      findQ.focus();
      findQ.select();
      updateFindMatches(false);
      if (searchMatches.length) searchStep(0);
    };
    const closeFind = () => { findBar.hidden = true; searchMatches = []; paintDeco(); code.focus(); };

    findQ.addEventListener('input', () => { updateFindMatches(false); if (searchMatches.length) searchStep(0); });
    findQ.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); searchStep(event.shiftKey ? -1 : 1); }
      if (event.key === 'Escape') { event.preventDefault(); closeFind(); }
    });
    findR.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); replaceOne(); }
      if (event.key === 'Escape') { event.preventDefault(); closeFind(); }
    });
    $('#find-prev').addEventListener('click', () => searchStep(-1));
    $('#find-next').addEventListener('click', () => searchStep(1));
    $('#find-close').addEventListener('click', closeFind);
    $('#find-case').addEventListener('click', (event) => {
      searchCfg.case = !searchCfg.case;
      event.currentTarget.classList.toggle('on', searchCfg.case);
      updateFindMatches(false);
    });
    $('#find-regex').addEventListener('click', (event) => {
      searchCfg.regex = !searchCfg.regex;
      event.currentTarget.classList.toggle('on', searchCfg.regex);
      updateFindMatches(false);
    });

    const replaceOne = () => {
      if (!searchMatches.length) return;
      const match = searchMatches[searchIndex];
      pushHistory(true);
      const replacement = findR.value;
      code.setRangeText(replacement, match.start, match.end, 'select');
      initialValue = code.value;
      markDirty();
      fullRepaint();
      updateFindMatches(true);
      searchStep(0);
    };

    const replaceAll = () => {
      if (!searchMatches.length) return;
      pushHistory(true);
      const value = code.value;
      let out = '';
      let pos = 0;
      for (const match of searchMatches) {
        out += value.slice(pos, match.start) + findR.value;
        pos = match.end;
      }
      out += value.slice(pos);
      code.value = out;
      initialValue = out;
      code.setSelectionRange(0, 0);
      markDirty();
      fullRepaint();
      updateFindMatches(false);
      toast(`已替换 ${searchMatches.length} 处`);
    };

    $('#find-one').addEventListener('click', replaceOne);
    $('#find-all').addEventListener('click', replaceAll);

    /* 全局 Ctrl+F 也能唤起（宿主捕获） */
    host.addEventListener('keydown', (event) => {
      const mod = event.ctrlKey || event.metaKey;
      if (!mod) return;
      const lower = event.key.toLowerCase();
      if (lower === 'l' && event.shiftKey) {
        event.preventDefault();
        selectAllOccurrences();
        return;
      }
      if (lower === 'g' && !event.shiftKey) {
        event.preventDefault();
        askInput("跳转到行", String(code.value.slice(0, code.selectionStart).split('\n').length), (value) => {
          const line = Math.max(1, Math.min(code.value.split('\n').length, Number(value) || 1));
          const offset = offsetOfLineCol(line - 1, 0);
          code.focus();
          code.setSelectionRange(offset, offset);
          code.scrollTop = Math.max(0, (line - 1) * LINE_H - code.clientHeight / 2);
          hl.scrollTop = code.scrollTop;
          gutter.scrollTop = code.scrollTop;
          updatePos();
          paintDeco();
          renderGutter();
        });
        return;
      }
      if (lower === 's' && event.shiftKey && event.altKey) { event.preventDefault(); saveAll(); return; }
      if (lower === 's' && event.shiftKey) { event.preventDefault(); save(true); return; }
      if (lower === 's') { event.preventDefault(); save(false); return; }
      if (lower === 'p' && event.shiftKey) { event.preventDefault(); quickOpen(); return; }
      if (lower === 'p') { event.preventDefault(); quickFiles(); return; }
      if (lower === 'f') { event.preventDefault(); openFind(false); return; }
      if (lower === 'w') { event.preventDefault(); if (activePath) closeTab(activePath); }
    });

    /* ---------- 标签页 / 面包屑 ---------- */
    const renderTabs = () => {
      tabsEl.innerHTML = tabs.map((tab) => `<div class="tab ${tab.path === activePath ? 'active' : ''}" data-path="${escAttr(tab.path)}">
        <span class="tab-name">${esc(tab.name)}${tab.dirty ? '<i class="dot"></i>' : ''}</span>
        <button class="tab-close" data-close="${escAttr(tab.path)}">×</button>
      </div>`).join('');
      tabsEl.querySelectorAll('.tab').forEach((node) => {
        node.addEventListener('contextmenu', (event) => {
          event.preventDefault();
          openTabMenu(event, node.dataset.path);
        });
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
      const symbol = symbolAtLine(pointOf(code.selectionStart, lineStartsOf(code.value)).line);
      const html = parts.map((part, index) => `<span class="${index === parts.length - 1 ? 'last' : ''}">${esc(part)}</span>`).join('<span class="sep">›</span>');
      crumbsEl.innerHTML = symbol ? `${html}<span class="sep">›</span><span class="cc-sym">${esc(symbol.name)}</span>` : html;
      crumbsEl.style.cursor = 'pointer';
      crumbsEl.title = '点击列出文件符号';
    };

    crumbsEl.addEventListener('click', () => {
      if (!activePath) return;
      const symbols = symbolsOf();
      if (!symbols.length) { toast('当前文件没有解析到符号', 'bad'); return; }
      const menu = document.createElement('div');
      menu.className = 'cc-sym-menu';
      menu.innerHTML = symbols.map((symbol, index) => `<div class="cc-sym-item" data-index="${index}">
        <span class="cc-kind">${symbol.kind === 'fn' ? 'ƒ' : symbol.kind === 'cls' ? 'C' : 'v'}</span>
        <span>${esc(symbol.name)}</span>
        <span class="cc-sym-line">${symbol.line + 1}</span>
      </div>`).join('');
      const rect = crumbsEl.getBoundingClientRect();
      menu.style.left = `${Math.max(8, rect.left)}px`;
      menu.style.top = `${rect.bottom + 4}px`;
      document.body.appendChild(menu);
      const close = () => menu.remove();
      menu.querySelectorAll('[data-index]').forEach((node) => node.addEventListener('click', () => {
        const symbol = symbols[Number(node.dataset.index)];
        close();
        jumpTo(activePath, symbol.line, 0);
      }));
      setTimeout(() => document.addEventListener('click', close, { once: true }), 0);
    });

    const markDirty = () => {
      const tab = tabs.find((item) => item.path === activePath);
      if (!tab) return;
      tab.content = code.value;
      if (!tab.dirty) { tab.dirty = true; renderTabs(); }
    };

    const activate = (filePath) => {
      const tab = tabs.find((item) => item.path === filePath);
      if (!tab) return;
      activePath = filePath;
      code.value = tab.content;
      initialValue = tab.content;
      cursors = [{ anchor: 0, head: 0 }];
      code.setSelectionRange(0, 0);
      history.length = 0;
      redoStack.length = 0;
      renderTabs();
      setLanguage();
      fullRepaint();
      renderCrumbs();
      setEmptyState();
      if (treeState.view === 'outline') showOutline();
      code.focus();
    };

    const closeTab = (filePath) => {
      const index = tabs.findIndex((item) => item.path === filePath);
      if (index < 0) return;
      tabs.splice(index, 1);
      diags.delete(filePath);
      if (activePath === filePath) {
        const next = tabs[index] || tabs[index - 1];
        if (next) activate(next.path);
        else {
          activePath = null;
          code.value = '';
          initialValue = '';
          tabsEl.innerHTML = '';
          crumbsEl.innerHTML = '';
          hlCode.innerHTML = '';
          gutter.innerHTML = '';
          deco.innerHTML = '';
          caretLayer.innerHTML = '';
          setLanguage();
          refreshDiagStatus();
          setEmptyState();
        }
      } else renderTabs();
    };

    const openFile = async (filePath) => {
      const existing = tabs.find((item) => item.path === filePath);
      if (existing) { activate(filePath); return; }
      try {
        const content = await window.studio.readText(filePath);
        tabs.push({ path: filePath, name: baseName(filePath), content, dirty: false });
        activate(filePath);
      } catch (error) {
        toast(`无法打开：${error.message || error}`, 'bad');
      }
    };

    /* ---------- 标签右键菜单 ---------- */
    const openTabMenu = (event, tabPath) => {
      host.querySelectorAll('.cc-ctx').forEach((node) => node.remove());
      const menu = document.createElement('div');
      menu.className = 'cc-ctx';
      menu.style.left = event.clientX + 'px';
      menu.style.top = event.clientY + 'px';
      menu.innerHTML = `
        <div class="cc-ctx-item" data-act="close">关闭</div>
        <div class="cc-ctx-item" data-act="close-others">关闭其他</div>
        <div class="cc-ctx-item" data-act="close-right">关闭右侧</div>
        <div class="cc-ctx-item" data-act="copy-path">复制路径</div>
        <div class="cc-ctx-item" data-act="reveal">在资源管理器中显示</div>`;
      document.body.appendChild(menu);
      const close = () => menu.remove();
      setTimeout(() => document.addEventListener('mousedown', close, { once: true }), 0);
      menu.querySelectorAll('[data-act]').forEach((node) => node.addEventListener('click', async () => {
        const act = node.dataset.act;
        menu.remove();
        if (act === 'close') { closeTab(tabPath); return; }
        if (act === 'close-others') {
          for (const tab of [...tabs]) if (tab.path !== tabPath) closeTab(tab.path);
          return;
        }
        if (act === 'close-right') {
          const index = tabs.findIndex((tab) => tab.path === tabPath);
          for (const tab of tabs.slice(index + 1)) closeTab(tab.path);
          return;
        }
        if (act === 'copy-path') {
          try { await navigator.clipboard.writeText(tabPath); toast('已复制路径'); } catch { toast('复制失败', 'bad'); }
          return;
        }
        if (act === 'reveal') {
          const result = await runCapture(`explorer /select,"${tabPath}"`);
          if (result.code !== 0) toast('打开资源管理器失败', 'bad');
        }
      }));
    };

    /* ---------- 资源管理器 ---------- */
    const renderTree = (items, depth = 0) => items.map((item) => {
      const pad = 8 + depth * 12;
      if (item.dir) {
        const collapsed = treeState.collapsed.has(item.path);
        const head = `<div class="tree-row dir" data-dir="${escAttr(item.path)}" style="padding-left:${pad}px">${collapsed ? '▸' : '▾'} ${esc(item.name)}</div>`;
        return collapsed ? head : head + renderTree(item.children || [], depth + 1);
      }
      return `<div class="tree-row" style="padding-left:${pad}px" data-path="${escAttr(item.path)}">${iconFor(item)} ${esc(item.name)}</div>`;
    }).join('');

    let treeCache = [];
    const showExplorer = async (root) => {
      treeState.view = 'explorer';
      folderRoot = root || folderRoot;
      sideTitle.textContent = '资源管理器';
      if (!folderRoot) { sideBody.innerHTML = '<div class="side-empty">尚未打开文件夹</div>'; return; }
      if (root || !treeCache.length) treeCache = await window.studio.listTree(folderRoot, 5);
      sideBody.innerHTML = `<div class="side-root"><span>${esc(baseName(folderRoot))}</span>
          <span class="side-actions">
            <button class="mini" id="tree-new-file" title="新建文件">＋文件</button>
            <button class="mini" id="tree-new-dir" title="新建文件夹">＋目录</button>
            <button class="mini" id="tree-refresh" title="刷新">⟳</button>
          </span>
        </div>${renderTree(treeCache)}`;
      sideBody.querySelectorAll('[data-path]').forEach((node) => node.addEventListener('click', () => openFile(node.dataset.path)));
      sideBody.querySelectorAll('[data-dir]').forEach((node) => node.addEventListener('click', () => {
        const dir = node.dataset.dir;
        if (treeState.collapsed.has(dir)) treeState.collapsed.delete(dir);
        else treeState.collapsed.add(dir);
        showExplorer();
      }));
      sideBody.querySelectorAll('[data-path], [data-dir]').forEach((node) => node.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        openTreeMenu(event, node.dataset.path || node.dataset.dir, Boolean(node.dataset.dir));
      }));
      sideBody.querySelector('#tree-refresh').addEventListener('click', () => { treeCache = []; showExplorer(); });
      sideBody.querySelector('#tree-new-file').addEventListener('click', () => {
        askInput('新建文件名', 'untitled.js', async (name) => {
          if (!name) return;
          const target = `${folderRoot}\\${name}`;
          try {
            await window.studio.writeText(target, '');
            treeCache = [];
            showExplorer();
            await openFile(target);
            toast(`已新建 ${name}`);
          } catch (error) { toast(`新建失败：${error.message || error}`, 'bad'); }
        });
      });
      sideBody.querySelector('#tree-new-dir').addEventListener('click', () => {
        askInput('新建文件夹名', 'new-folder', async (name) => {
          if (!name) return;
          const result = await runCapture(`mkdir "${folderRoot}\\${name}"`, folderRoot);
          if (result.code !== 0 && !/exists/i.test(result.out)) toast('创建目录失败', 'bad');
          treeCache = [];
          showExplorer();
        });
      });
    };

    const openTreeMenu = (event, target, isDir) => {
      host.querySelectorAll('.cc-ctx').forEach((node) => node.remove());
      const menu = document.createElement('div');
      menu.className = 'cc-ctx';
      menu.style.left = `${event.clientX}px`;
      menu.style.top = `${event.clientY}px`;
      menu.innerHTML = `
        <div class="cc-ctx-item" data-act="rename">重命名</div>
        ${isDir ? '' : '<div class="cc-ctx-item" data-act="copy">复制路径</div>'}
        <div class="cc-ctx-item danger" data-act="delete">删除</div>`;
      document.body.appendChild(menu);
      const close = () => menu.remove();
      setTimeout(() => document.addEventListener('mousedown', close, { once: true }), 0);
      menu.querySelectorAll('[data-act]').forEach((node) => node.addEventListener('click', async () => {
        const action = node.dataset.act;
        menu.remove();
        if (action === 'copy') {
          try { await navigator.clipboard.writeText(target); toast('已复制路径'); } catch { toast('复制失败', 'bad'); }
          return;
        }
        if (action === 'rename') {
          askInput('新名字', baseName(target), async (name) => {
            if (!name || name === baseName(target)) return;
            const dir = String(target).replace(/[\\/][^\\/]*$/, '');
            const result = await runCapture(`move "${target}" "${dir}\\${name}"`, folderRoot);
            if (result.code !== 0) { toast('重命名失败', 'bad'); return; }
            treeCache = [];
            showExplorer();
            toast('已重命名');
          });
          return;
        }
        if (action === 'delete') {
          const command = isDir ? `rmdir /s /q "${target}"` : `del /f /q "${target}"`;
          const result = await runCapture(command, folderRoot);
          if (result.code !== 0) { toast('删除失败', 'bad'); return; }
          if (!isDir && activePath === target) closeTab(target);
          treeCache = [];
          showExplorer();
          toast('已删除');
        }
      }));
    };

    $('#open-folder').addEventListener('click', async () => {
      const root = await dirDialog();
      if (root) { treeCache = []; treeState.collapsed.clear(); showExplorer(root); }
    });
    $('#open-file').addEventListener('click', async () => {
      const filePath = await openFileDialog({ filters: [{ name: '文本与代码', extensions: ['txt', 'md', 'json', 'js', 'mjs', 'cjs', 'ts', 'c', 'h', 'cpp', 'hpp', 'cs', 'java', 'py', 'rs', 'fs', 'go', 'html', 'css', 'yml', 'yaml', 'sh', 'ps1', 'sql', 'iss'] }] });
      if (filePath) openFile(filePath);
    });

    /* ---------- 符号解析（大纲 / 面包屑） ---------- */
    const SYMBOL_RULES = {
      javascript: [
        [/^\s*(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s*\*?\s*([A-Za-z_$][\w$]*)/, 'fn'],
        [/^\s*(?:export\s+)?class\s+([A-Za-z_$][\w$]*)/, 'cls'],
        [/^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\(|function|[A-Za-z_$][\w$]*\s*=>)/, 'fn'],
        [/^\s*(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)/, 'var'],
        [/^\s{2,}([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/, 'method'],
      ],
      typescript: [
        [/^\s*(?:export\s+)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)/, 'cls'],
        [/^\s*(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)/, 'iface'],
        [/^\s*(?:export\s+)?(?:async\s+)?function\s*([A-Za-z_$][\w$]*)/, 'fn'],
        [/^\s*(?:export\s+)?type\s+([A-Za-z_$][\w$]*)/, 'type'],
      ],
      python: [[/^\s*class\s+(\w+)/, 'cls'], [/^\s*(?:async\s+)?def\s+(\w+)/, 'fn']],
      c: [[/^\s*(?:static\s+|inline\s+|extern\s+)*[A-Za-z_][\w\s\*]*?\b(\w+)\s*\([^;]*\)\s*\{/, 'fn'], [/^\s*#define\s+(\w+)/, 'macro'], [/^\s*(?:typedef\s+)?struct\s+(\w+)/, 'struct']],
      cpp: [[/^\s*(?:class|struct)\s+(\w+)/, 'cls'], [/^\s*(?:static\s+|inline\s+)*[A-Za-z_][\w:<>,\s\*&]*?\b(\w+)\s*\([^;]*\)\s*(?:const\s*)?\{/, 'fn'], [/^\s*namespace\s+(\w+)/, 'ns']],
      csharp: [[/^\s*(?:public|internal|private)?\s*(?:static\s+)?(?:class|struct|interface)\s+(\w+)/, 'cls'], [/^\s*(?:public|internal|private|protected)?\s*(?:static\s+)?(?:async\s+)?[\w<>\[\]]+\s+(\w+)\s*\(/, 'fn']],
      java: [[/^\s*(?:public|protected|private)?\s*(?:static\s+)?(?:final\s+)?class\s+(\w+)/, 'cls'], [/^\s*(?:public|protected|private)?\s*(?:static\s+)?[\w<>\[\]]+\s+(\w+)\s*\(/, 'fn']],
      go: [[/^\s*func\s+(?:\([^)]*\)\s*)?(\w+)/, 'fn'], [/^\s*type\s+(\w+)\s+struct/, 'struct']],
      rust: [[/^\s*(?:pub\s+)?fn\s+(\w+)/, 'fn'], [/^\s*(?:pub\s+)?struct\s+(\w+)/, 'struct'], [/^\s*(?:pub\s+)?impl\s+(\w+)/, 'impl']],
      markdown: [[/^(#{1,6})\s+(.+)$/, 'md']],
      css: [[/^([.#][\w-]+[^{,]*)\{/, 'rule']],
    };

    const symbolsOf = () => {
      const language = languageFor(activePath);
      const rules = SYMBOL_RULES[language] || (language === 'xml' ? [] : []);
      const out = [];
      code.value.split('\n').forEach((line, index) => {
        for (const [re, kind] of rules) {
          const m = line.match(re);
          if (!m) continue;
          const name = kind === 'md' ? (m[2] || '').trim() : m[1];
          if (!name || name.length > 80) continue;
          out.push({ name, kind, line: index, level: kind === 'md' ? (m[1] || '').length : 0 });
          break;
        }
      });
      return out;
    };

    const symbolAtLine = (line) => {
      const symbols = symbolsOf();
      let best = null;
      for (const symbol of symbols) if (symbol.line <= line) best = symbol;
      return best;
    };

    let outlineTimer = null;
    const scheduleOutline = () => {
      if (treeState.view !== 'outline') return;
      clearTimeout(outlineTimer);
      outlineTimer = setTimeout(showOutline, 220);
    };

    const showOutline = () => {
      treeState.view = 'outline';
      sideTitle.textContent = '大纲';
      if (!activePath) { sideBody.innerHTML = '<div class="side-empty">没有打开的文件</div>'; return; }
      const symbols = symbolsOf();
      const current = symbolAtLine(code.value.slice(0, code.selectionStart).split('\n').length - 1);
      const currentLine = code.value.slice(0, code.selectionStart).split('\n').length - 1;
      const kindBadge = (kind) => (kind === 'fn' ? 'ƒ' : kind === 'cls' ? 'C' : kind === 'var' ? 'v' : kind === 'md' ? '§' : kind === 'iface' ? 'I' : kind === 'struct' ? 'S' : '◦');
      sideBody.innerHTML = `
        <div class="cc-outline-head">
          <input id="outline-filter" placeholder="过滤符号" spellcheck="false">
          <span class="cc-outline-count" id="outline-count">${symbols.length}</span>
        </div>
        <div class="cc-outline-list" id="outline-list"></div>`;
      const listEl = sideBody.querySelector('#outline-list');
      const filterEl = sideBody.querySelector('#outline-filter');
      const countEl = sideBody.querySelector('#outline-count');
      const paintOutline = () => {
        const query = filterEl.value.trim().toLowerCase();
        const visible = query ? symbols.filter((symbol) => symbol.name.toLowerCase().includes(query)) : symbols;
        countEl.textContent = String(visible.length);
        listEl.innerHTML = visible.length
          ? visible.map((symbol) => {
            const active = symbol === current || (current && symbol.line === current.line);
            return `<div class="tree-row cc-outline ${active ? 'active' : ''}" data-line="${symbol.line}" style="padding-left:${8 + (symbol.level ? (symbol.level - 1) * 12 : 0)}px">
              <span class="cc-kind ${symbol.kind}">${kindBadge(symbol.kind)}</span>
              <span class="cc-outline-name">${esc(symbol.name)}</span>
              <span class="cc-outline-line">${symbol.line + 1}</span>
            </div>`;
          }).join('')
          : `<div class="side-empty">${symbols.length ? '没有匹配的符号' : '未解析到符号'}</div>`;
        listEl.querySelectorAll('[data-line]').forEach((node) => node.addEventListener('click', () => {
          jumpToLine(Number(node.dataset.line));
        }));
      };
      filterEl.addEventListener('input', paintOutline);
      filterEl.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          const first = listEl.querySelector('[data-line]');
          if (first) jumpToLine(Number(first.dataset.line));
        }
      });
      paintOutline();
      scrollToActiveOutline();

      function jumpToLine(lineIndex) {
        const offset = offsetOfLineCol(lineIndex, 0);
        code.focus();
        code.setSelectionRange(offset, offset);
        code.scrollTop = Math.max(0, lineIndex * LINE_H - code.clientHeight / 2);
        hl.scrollTop = code.scrollTop;
        gutter.scrollTop = code.scrollTop;
        updatePos();
        paintDeco();
        renderGutter();
        renderCrumbs();
      }

      function scrollToActiveOutline() {
        const active = listEl.querySelector('.cc-outline.active');
        if (active) active.scrollIntoView({ block: 'nearest' });
      }

    };

    /* ---------- 进程工具 ---------- */
    const capture = new Map();

    SINKS.add((kind, payload) => {
      if (kind === 'out') {
        const entry = capture.get(payload.id);
        if (entry) entry.text += payload.text;
        if (payload.id === liveId) appendPanel(payload.text);
        return;
      }
      const entry = capture.get(payload.id);
      if (entry) { entry.resolve({ code: payload.code, out: entry.text }); capture.delete(payload.id); }
      if (payload.id === liveId) { appendPanel(`\n[退出码 ${payload.code}]\n`); liveId = null; }
    });

    const runCapture = async (command, cwd, timeoutMs) => {
      const result = await window.studio.runProcess({ command, cwd: cwd || folderRoot || undefined });
      if (!result || !result.ok) return { code: -1, out: String((result && result.message) || '无法启动进程') };
      let out = ORPHANS.get(result.id) || '';
      ORPHANS.delete(result.id);
      return new Promise((resolve) => {
        capture.set(result.id, { text: out, resolve });
        setTimeout(() => {
          if (!capture.has(result.id)) return;
          capture.delete(result.id);
          resolve({ code: -2, out: '超时' });
        }, timeoutMs || 40000);
      });
    };

    /* ---------- 真实诊断 ---------- */
    const TOOL_HINT = { gcc: '未找到 gcc，可安装 MSYS2/MinGW 后在终端执行 gcc --version 验证。', python: '未找到 python 命令。' };

    const parseDiag = (filePath, ext, codeValue, out) => {
      const list = [];
      const clean = out.replace(/\r/g, '');
      if (['js', 'mjs', 'cjs'].includes(ext)) {
        const lines = clean.split('\n');
        for (let i = 0; i < lines.length; i += 1) {
          const m = lines[i].match(/^(.*?):(\d+)$/);
          if (m && lines[i].includes(baseName(filePath))) {
            const line = Number(m[2]);
            let col = 1;
            if (lines[i + 2] && /^\s*\^/.test(lines[i + 2])) col = lines[i + 2].indexOf('^') + 1;
            const msgLine = lines.find((l) => /^[A-Za-z]*Error:|^SyntaxError/.test(l.trim()));
            list.push({ line, col, severity: 'error', message: (msgLine || '语法错误').trim(), source: 'node --check' });
            break;
          }
          const direct = lines[i].match(/(?:SyntaxError|ReferenceError|TypeError):\s*(.+)/);
          if (direct && !list.length) list.push({ line: 1, col: 1, severity: 'error', message: direct[1].trim(), source: 'node' });
        }
      } else if (ext === 'py') {
        const fileHit = clean.match(/File "(.+?)", line (\d+)/);
        const msg = clean.split('\n').find((l) => /^[A-Za-z]+Error:/.test(l.trim()));
        if (fileHit) list.push({ line: Number(fileHit[2]), col: 1, severity: 'error', message: (msg || '语法错误').trim(), source: 'py_compile' });
      } else if (['c', 'cpp', 'cc', 'h', 'hpp'].includes(ext)) {
        clean.split('\n').forEach((line) => {
          const m = line.match(/^(.*?):(\d+):(\d+):\s*(error|warning|fatal error):\s*(.+)$/);
          if (m) list.push({ line: Number(m[2]), col: Number(m[3]), severity: m[4] === 'warning' ? 'warning' : 'error', message: `${m[5].trim()}`, source: 'gcc' });
        });
      }
      if (!list.length && /not recognized|不是内部或外部命令|command not found/i.test(clean)) {
        const tool = ['py'].includes(ext) ? 'python' : 'gcc';
        list.push({ line: 0, col: 0, severity: 'info', message: TOOL_HINT[tool] || '编译器不可用', source: 'tool' });
      }
      if (!list.length && codeValue.trim() && !/(error|Traceback|not recognized)/i.test(clean)) {
        list.push({ line: 0, col: 0, severity: 'ok', message: '语法检查通过', source: 'compiler' });
      }
      return list;
    };

    const runDiagnostics = async (silent) => {
      if (!activePath) return;
      const ext = extOf(activePath);
      const tab = tabs.find((item) => item.path === activePath);
      const onDisk = !tab || !tab.dirty;
      if (!onDisk) {
        diags.set(activePath, [{ line: 0, col: 0, severity: 'info', message: '有未保存修改：先保存后诊断（Ctrl+S）', source: 'codecraft' }]);
        renderProblems();
        refreshDiagStatus();
        renderGutter();
        return;
      }
      const quoted = activePath.includes(' ') ? `"${activePath}"` : activePath;
      let command = '';
      if (['js', 'mjs', 'cjs'].includes(ext)) command = `node --check ${quoted}`;
      else if (ext === 'py') command = `python -m py_compile ${quoted}`;
      else if (['c', 'cpp', 'cc', 'h', 'hpp'].includes(ext)) command = `gcc -fsyntax-only ${quoted}`;
      else if (ext === 'json') {
        try {
          JSON.parse(code.value);
          diags.set(activePath, [{ line: 0, col: 0, severity: 'ok', message: 'JSON 解析通过', source: 'json' }]);
        } catch (error) {
          const m = String(error.message).match(/position (\d+)/);
          const pos = m ? Number(m[1]) : 0;
          const point = pointOf(pos, lineStartsOf(code.value));
          diags.set(activePath, [{ line: point.line + 1, col: point.col + 1, severity: 'error', message: String(error.message).slice(0, 200), source: 'json' }]);
        }
        renderProblems();
        refreshDiagStatus();
        renderGutter();
        return;
      } else {
        diags.set(activePath, [{ line: 0, col: 0, severity: 'info', message: `${LABELS[languageFor(activePath)] || '该类型'} 无编译器诊断通道`, source: 'codecraft' }]);
        renderProblems();
        refreshDiagStatus();
        return;
      }
      if (!silent) setPanel('problems');
      appendPanel(`\n$ ${command}\n`);
      const result = await runCapture(command);
      const list = parseDiag(activePath, ext, code.value, result.out);
      diags.set(activePath, list);
      appendPanel(result.out.trim() ? `${result.out.trim()}\n` : '');
      renderProblems();
      refreshDiagStatus();
      renderGutter();
      paintDeco();
    };

    const renderProblems = () => {
      const list = diags.get(activePath) || [];
      if (!list.length) { panelProblems.innerHTML = '<div class="side-empty">没有问题。运行「诊断」可调用真实编译器检查当前文件。</div>'; return; }
      panelProblems.innerHTML = list.map((item, index) => `<div class="cc-problem ${item.severity}" data-index="${index}">
        <span class="cc-sev">${item.severity === 'error' ? '⨯' : item.severity === 'warning' ? '⚠' : item.severity === 'ok' ? '✓' : 'ℹ'}</span>
        <span class="cc-msg">${esc(item.message)}</span>
        <span class="cc-where">${item.line ? `${baseName(activePath)}:${item.line}:${item.col || 1}` : ''} · ${esc(item.source)}</span>
      </div>`).join('');
      panelProblems.querySelectorAll('[data-index]').forEach((node) => node.addEventListener('click', () => {
        const item = list[Number(node.dataset.index)];
        if (!item || !item.line) return;
        const offset = offsetOfLineCol(item.line - 1, (item.col || 1) - 1);
        code.focus();
        code.setSelectionRange(offset, offset);
        code.scrollTop = Math.max(0, (item.line - 1) * LINE_H - code.clientHeight / 2);
        hl.scrollTop = code.scrollTop;
        gutter.scrollTop = code.scrollTop;
        updatePos();
        paintDeco();
        renderGutter();
      }));
    };

    /* ---------- 底部面板 / 终端 ---------- */
    const panelBuffers = { terminal: '', output: '' };
    let activeBuffer = 'terminal';

    const appendPanel = (text) => {
      panelBuffers[activeBuffer] += text;
      if (panelMode !== 'problems') {
        panelPre.textContent = panelBuffers[activeBuffer];
        panelPre.scrollTop = panelPre.scrollHeight;
      }
    };

    const setPanel = (mode) => {
      panelMode = mode;
      host.querySelectorAll('.cc-panel-tabs [data-panel]').forEach((node) => node.classList.toggle('active', node.dataset.panel === mode));
      panelPre.hidden = mode === 'problems';
      panelProblems.hidden = mode !== 'problems';
      if (mode === 'problems') renderProblems();
      else {
        activeBuffer = mode === 'output' ? 'output' : 'terminal';
        panelPre.textContent = panelBuffers[activeBuffer];
        panelPre.scrollTop = panelPre.scrollHeight;
      }
    };

    host.querySelectorAll('.cc-panel-tabs [data-panel]').forEach((node) => node.addEventListener('click', () => setPanel(node.dataset.panel)));

    const runCommand = async (command, live) => {
      if (!command.trim()) return;
      appendPanel(`\n$ ${command}\n`);
      const result = await window.studio.runProcess({ command, cwd: folderRoot || undefined });
      if (result && result.ok) {
        if (live) liveId = result.id;
        else {
          const entry = { text: ORPHANS.get(result.id) || '', resolve: null };
          ORPHANS.delete(result.id);
          capture.set(result.id, entry);
        }
      } else appendPanel(`${(result && result.message) || '无法启动进程'}\n`);
    };

    const commandHistory = [];
    let commandCursor = 0;
    processInput.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowUp' && commandHistory.length) {
        event.preventDefault();
        commandCursor = Math.max(0, commandCursor - 1);
        processInput.value = commandHistory[commandCursor] || '';
        return;
      }
      if (event.key === 'ArrowDown' && commandHistory.length) {
        event.preventDefault();
        commandCursor = Math.min(commandHistory.length, commandCursor + 1);
        processInput.value = commandHistory[commandCursor] || '';
        return;
      }
      if (event.key.toLowerCase() === 'l' && (event.ctrlKey || event.metaKey)) {
        event.preventDefault();
        const panel = $('#cc-terminal');
        if (panel) panel.textContent = '';
        return;
      }
      if (event.key !== 'Enter') return;
      event.preventDefault();
      const command = processInput.value.trim();
      if (!command) return;
      processInput.value = '';
      if (commandHistory[commandHistory.length - 1] !== command) commandHistory.push(command);
      if (commandHistory.length > 200) commandHistory.shift();
      commandCursor = commandHistory.length;
      appendPanel(`${command}\n`);
      runCommand(command, true);
    });

    $('#cc-run').addEventListener('click', async () => {
      if (!activePath) { toast('先打开一个文件', 'bad'); return; }
      const tab = tabs.find((item) => item.path === activePath);
      if (tab && tab.dirty) await save(false);
      const ext = extOf(activePath);
      const quoted = activePath.includes(' ') ? `"${activePath}"` : activePath;
      let command = '';
      if (['js', 'mjs', 'cjs'].includes(ext)) command = `node ${quoted}`;
      else if (ext === 'py') command = `python ${quoted}`;
      else if (['c', 'cpp', 'cc'].includes(ext)) command = `gcc ${quoted} -o "${activePath}.out.exe" && "${activePath}.out.exe"`;
      else if (ext === 'html') command = `start "" "${quoted}"`;
      else if (ext === 'ps1') command = `powershell -ExecutionPolicy Bypass -File ${quoted}`;
      else command = `type ${quoted}`;
      setPanel('output');
      await runCommand(command, true);
    });

    $('#cc-check').addEventListener('click', () => runDiagnostics(false));

    /* ---------- 保存 ---------- */
    const save = async (asNew) => {
      if (!activePath) { toast('没有打开的文件', 'bad'); return; }
      let target = activePath;
      if (asNew) {
        target = await saveFileDialog({ defaultPath: baseName(activePath) });
        if (!target) return;
      }
      await window.studio.writeText(target, code.value);
      const tab = tabs.find((item) => item.path === activePath);
      if (tab) {
        if (asNew) { tab.path = target; tab.name = baseName(target); activePath = target; }
        tab.content = code.value;
        tab.dirty = false;
      }
      renderTabs(); renderCrumbs(); setLanguage();
      saveTabSession();
      if (folderRoot) treeCache = await window.studio.listTree(folderRoot, 5);
      toast('已保存');
      runDiagnostics(true);
    };

    const saveAll = async () => {
      const dirty = tabs.filter((tab) => tab.dirty);
      if (!dirty.length) { toast('没有未保存的文件'); return; }
      for (const tab of dirty) {
        await window.studio.writeText(tab.path, tab.content);
        tab.dirty = false;
      }
      renderTabs();
      saveTabSession();
      toast(`已保存 ${dirty.length} 个文件`);
    };

    const saveProject = async () => {
      const payload = {
        app: 'infinity-studio',
        component: 'codecraft',
        savedAt: new Date().toISOString(),
        root: folderRoot,
        active: activePath,
        cursors,
        files: tabs.map((tab) => ({ path: tab.path, content: tab.content, dirty: tab.dirty })),
      };
      const filePath = await saveFileDialog({ defaultPath: 'project.is-ccp', filters: [{ name: 'CodeCraft 项目', extensions: ['is-ccp', 'is-ccpx'] }] });
      if (!filePath) return;
      await window.studio.writeText(filePath, JSON.stringify(payload, null, 2));
      toast('项目已保存');
    };

    /* ---------- 调试（Node Inspector） ---------- */

    const debug = { session: null, seq: 0, pending: new Map(), paused: false };

    const debugLog = (text) => {
      appendPanel(`${text}\n`);
    };

    const debugState = (text) => {
      const el = host.querySelector('#cc-debug-state');
      if (el) el.textContent = text;
    };

    const sendDebug = (method, params) => new Promise((resolve, reject) => {
      const session = debug.session;
      if (!session) { reject(new Error('没有调试会话')); return; }
      const messageId = ++debug.seq;
      debug.pending.set(messageId, { resolve, reject });
      session.ws.send(JSON.stringify({ id: messageId, method, params: params || {} }));
      setTimeout(() => {
        if (debug.pending.has(messageId)) {
          debug.pending.delete(messageId);
          reject(new Error('调试请求超时'));
        }
      }, 8000);
    });

    const highlightDebugLine = (lineNumber) => {
      const line = Math.max(0, (lineNumber || 1) - 1);
      const offset = offsetOfLineCol(line, 0);
      code.focus();
      code.setSelectionRange(offset, offset);
      code.scrollTop = Math.max(0, line * LINE_H - code.clientHeight / 2);
      hl.scrollTop = code.scrollTop;
      gutter.scrollTop = code.scrollTop;
      updatePos();
      paintDeco();
      renderGutter();
    };

    const stopDebug = async (silent) => {
      if (debug.session) {
        try { debug.session.ws.close(); } catch { /* 忽略 */ }
        const { procId } = debug.session;
        debug.session = null;
        if (procId) window.studio.stopProcess(procId).catch(() => null);
      }
      debug.paused = false;
      host.querySelector('#cc-debugbar').hidden = true;
      host.querySelector('#cc-debug-stack').textContent = '';
      if (!silent) debugLog('[调试] 已停止');
    };

    const connectInspector = async (url) => {
      const ws = new WebSocket(url);
      await new Promise((resolve, reject) => {
        ws.onopen = resolve;
        ws.onerror = () => reject(new Error('无法连接调试器'));
      });
      debug.session = { ws, procId: debug.session ? debug.session.procId : null };
      ws.onmessage = (event) => {
        const message = JSON.parse(event.data);
        if (message.id && debug.pending.has(message.id)) {
          const entry = debug.pending.get(message.id);
          debug.pending.delete(message.id);
          if (message.error) entry.reject(new Error(message.error.message));
          else entry.resolve(message.result);
          return;
        }
        if (message.method === 'Debugger.paused') {
          debug.paused = true;
          const frame = message.params.callFrames[0];
          const location = frame && frame.location ? frame.location : { lineNumber: 0 };
          debugState(`已暂停 ${(frame && frame.functionName) || '(anonymous)'} · 行 ${(location.lineNumber || 0) + 1}`);
          const stack = message.params.callFrames.slice(0, 6).map((item) => `${item.functionName || '(anonymous)'}:${item.location.lineNumber + 1}`).join(' ← ');
          host.querySelector('#cc-debug-stack').textContent = stack;
          debugLog(`[调试] 断在 ${baseName(activePath)}:${(location.lineNumber || 0) + 1}${stack ? ` · ${stack}` : ''}`);
          if (activePath && location.lineNumber >= 0) highlightDebugLine(location.lineNumber + 1);
        }
        if (message.method === 'Debugger.resumed') {
          debug.paused = false;
          debugState('运行中');
        }
      };
      await sendDebug('Runtime.enable');
      await sendDebug('Debugger.enable');
      const fileUrl = `file:///${String(activePath).replace(/\\/g, '/')}`;
      const marks = breakpoints.get(activePath) || loadBreakpoints(activePath);
      breakpoints.set(activePath, marks);
      for (const line of marks) {
        try { await sendDebug('Debugger.setBreakpointByUrl', { lineNumber: line, url: fileUrl }); } catch { /* 忽略 */ }
      }
      host.querySelector('#cc-debugbar').hidden = false;
      debugState('已连接');
      debugLog('[调试] 已连接 Node Inspector');
      await sendDebug('Runtime.runIfWaitingForDebugger');
    };

    const startDebug = async () => {
      if (!activePath) { toast('先打开一个 JavaScript 文件', 'bad'); return; }
      if (!/\.(js|mjs|cjs)$/i.test(activePath)) { toast('调试目前支持 JavaScript', 'bad'); return; }
      await stopDebug(true);
      const tab = tabs.find((item) => item.path === activePath);
      if (tab && tab.dirty) await save(false);
      const port = 9230 + Math.floor(Math.random() * 200);
      host.querySelector('#cc-debugbar').hidden = false;
      debugState(`启动 node --inspect-brk=:${port}`);
      setPanel('output');
      debugLog(`[调试] node --inspect-brk=${port} ${baseName(activePath)}`);
      const quoted = activePath.includes(' ') ? `"${activePath}"` : activePath;
      const result = await window.studio.runProcess({ command: `node --inspect-brk=${port} ${quoted}`, cwd: folderRoot || undefined });
      if (!result || !result.ok) { debugState('启动失败'); return; }
      debug.session = { ws: null, procId: result.id };
      for (let attempt = 0; attempt < 60; attempt += 1) {
        const info = await window.studio.debugList({ port });
        if (info && info.ok && info.list && info.list.length && info.list[0].webSocketDebuggerUrl) {
          try {
            await connectInspector(info.list[0].webSocketDebuggerUrl);
          } catch (error) {
            debugState(`连接失败：${error.message}`);
          }
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 200));
      }
      debugState('调试端口未就绪');
      toast('调试端口未就绪', 'bad');
    };

    host.querySelector('#dbg-continue').addEventListener('click', () => sendDebug('Debugger.resume').catch(() => null));
    host.querySelector('#dbg-over').addEventListener('click', () => sendDebug('Debugger.stepOver').catch(() => null));
    host.querySelector('#dbg-into').addEventListener('click', () => sendDebug('Debugger.stepInto').catch(() => null));
    host.querySelector('#dbg-out').addEventListener('click', () => sendDebug('Debugger.stepOut').catch(() => null));
    host.querySelector('#dbg-stop').addEventListener('click', () => stopDebug(false));

    /* ---------- 命令面板 ---------- */
    const palette = document.createElement('div');
    palette.className = 'palette';
    palette.hidden = true;
    palette.innerHTML = '<input id="pal-input" placeholder="输入命令…"><div class="pal-list" id="pal-list"></div>';
    host.appendChild(palette);
    const palInput = palette.querySelector('#pal-input');
    const palList = palette.querySelector('#pal-list');
    let palItems = [];
    let palActive = 0;

    const COMMANDS = [
      { label: '打开文件夹', run: () => $('#open-folder').click() },
      { label: '打开文件', run: () => $('#open-file').click() },
      { label: '保存文件', run: () => save(false) },
      { label: '保存全部文件 (Ctrl+Alt+S)', run: () => saveAll() },
      { label: '另存为', run: () => save(true) },
      { label: '关闭当前标签页', run: () => activePath && closeTab(activePath) },
      { label: '保存项目 (.is-ccp)', run: () => saveProject() },
      { label: '查找', run: () => openFind(false) },
      { label: '替换', run: () => openFind(true) },
      { label: '跳转到行', run: () => gotoLine() },
      { label: '切换注释', run: () => toggleComment() },
      { label: '删除行', run: () => deleteLines() },
      { label: '复制行', run: () => duplicateLines() },
      { label: '运行当前文件', run: () => $('#cc-run').click() },
      { label: '调试当前文件 (F5)', run: () => startDebug() },
      { label: '诊断当前文件', run: () => runDiagnostics(false) },
      { label: '查看问题面板', run: () => setPanel('problems') },
      { label: '大纲', run: () => showOutline() },
      { label: '跳转到定义 (F12)', run: () => gotoDefinition() },
      { label: '查找所有引用 (Shift+F12)', run: () => showReferences() },
      { label: '重命名符号 (F2)', run: () => renameSymbol() },
      { label: '工作区搜索 (Ctrl+Shift+F)', run: () => showSearch() },
      { label: '源代码管理状态', run: () => showScm() },
      { label: '格式化（去行尾空格）', run: () => trimTrailing() },
      { label: '切换主题', run: () => document.getElementById('theme').click() },
      { label: '返回组件列表', run: () => document.getElementById('back').click() },
    ];

    const trimTrailing = () => {
      pushHistory(true);
      const next = code.value.split('\n').map((line) => line.replace(/[ \t]+$/, '')).join('\n');
      code.value = next;
      initialValue = next;
      markDirty();
      fullRepaint();
      toast('已去除行尾空白');
    };

    const renderPalette = () => {
      palList.innerHTML = palItems.map((item, index) => `<div class="pal-item ${index === palActive ? 'active' : ''}" data-index="${index}">${esc(item.label)}${item.hint ? `<span class="pal-hint">${esc(item.hint)}</span>` : ''}</div>`).join('') || '<div class="side-empty">没有匹配</div>';
    };

    const openPalette = (mode) => {
      palette.hidden = false;
      palInput.value = '';
      palInput.placeholder = mode === 'files' ? '快速打开文件…' : '输入命令…';
      const refresh = () => {
        const query = palInput.value.trim().toLowerCase();
        if (mode === 'files') {
          palItems = tabs.filter((tab) => tab.path.toLowerCase().includes(query)).map((tab) => ({ label: baseName(tab.path), hint: tab.path, run: () => activate(tab.path) }));
        } else {
          palItems = COMMANDS.filter((command) => command.label.includes(query) || !query).map((command) => ({ label: command.label, run: command.run }));
        }
        palActive = 0;
        renderPalette();
      };
      palInput.oninput = refresh;
      palInput.onkeydown = (event) => {
        if (event.key === 'Escape') { palette.hidden = true; return; }
        if (event.key === 'ArrowDown') { event.preventDefault(); palActive = Math.min(palItems.length - 1, palActive + 1); renderPalette(); return; }
        if (event.key === 'ArrowUp') { event.preventDefault(); palActive = Math.max(0, palActive - 1); renderPalette(); return; }
        if (event.key === 'Enter') {
          event.preventDefault();
          const item = palItems[palActive];
          palette.hidden = true;
          if (item) item.run();
        }
      };
      palList.onclick = (event) => {
        const node = event.target.closest('.pal-item');
        if (!node) return;
        const item = palItems[Number(node.dataset.index)];
        palette.hidden = true;
        if (item) item.run();
      };
      refresh();
      palInput.focus();
    };

    const askInput = (placeholder, value, onSubmit) => {
      palette.hidden = false;
      palInput.value = value || '';
      palInput.placeholder = placeholder;
      palList.innerHTML = '';
      palInput.oninput = null;
      palInput.onkeydown = (event) => {
        if (event.key === 'Escape') { palette.hidden = true; return; }
        if (event.key === 'Enter') {
          event.preventDefault();
          const text = palInput.value;
          palette.hidden = true;
          if (onSubmit) onSubmit(text);
        }
      };
      palList.onclick = null;
      palInput.focus();
      palInput.select();
    };

    const quickOpen = () => openPalette('commands');
    const quickFiles = () => openPalette('files');

    /* ---------- 活动栏视图 ---------- */
    host.querySelectorAll('.act[data-view]').forEach((button) => {
      button.addEventListener('click', () => {
        host.querySelectorAll('.act').forEach((node) => node.classList.remove('active'));
        button.classList.add('active');
        const view = button.dataset.view;
        treeState.view = view;
        if (view === 'explorer') { showExplorer(); return; }
        if (view === 'outline') { showOutline(); return; }
        if (view === 'search') { showSearch(); return; }
        if (view === 'scm') { showScm(); return; }
        if (view === 'ext') { showExtensions(); return; }
        sideTitle.textContent = '设置';
        sideBody.innerHTML = `<div class="stack" style="padding:8px;gap:8px">
          <label class="row"><input type="checkbox" id="set-wrap"> 自动换行</label>
          <label class="row"><input type="checkbox" id="set-gutter" checked> 显示行号</label>
          <label class="row"><input type="checkbox" id="set-diag" checked> 保存时诊断</label>
          <label class="row">缩进 <select id="set-indent"><option>2</option><option>4</option><option>8</option></select></label>
        </div>`;
        sideBody.querySelector('#set-wrap').addEventListener('change', (event) => {
          code.wrap = event.target.checked ? 'soft' : 'off';
          paintDeco();
        });
        sideBody.querySelector('#set-gutter').addEventListener('change', (event) => {
          gutter.style.display = event.target.checked ? '' : 'none';
          paintDeco();
        });
      });
    });

    /* ---------- 实时轻量诊断 ---------- */

    const lintSource = (text) => {
      const problems = [];
      const pairs = { '(': ')', '[': ']', '{': '}' };
      const closing = { ')': '(', ']': '[', '}': '{' };
      const stack = [];
      let line = 1;
      let inString = null;
      let inLineComment = false;
      let inBlockComment = false;
      const NL = String.fromCharCode(10);
      const BS = String.fromCharCode(92);
      const starts = lineStartsOf(text);
      const pointAt = (offset) => {
        let lo = 0;
        let hi = starts.length - 1;
        while (lo < hi) {
          const mid = (lo + hi + 1) >> 1;
          if (starts[mid] <= offset) lo = mid; else hi = mid - 1;
        }
        return { line: lo + 1, col: offset - starts[lo] + 1 };
      };
      for (let i = 0; i < text.length; i += 1) {
        const ch = text[i];
        const next = text[i + 1];
        if (ch === NL) { inLineComment = false; line += 1; continue; }
        if (inLineComment) continue;
        if (inBlockComment) {
          if (ch === '*' && next === '/') { inBlockComment = false; i += 1; }
          continue;
        }
        if (inString) {
          if (ch === BS) { i += 1; continue; }
          if (ch === inString) inString = null;
          continue;
        }
        if (ch === '/' && next === '/') { inLineComment = true; i += 1; continue; }
        if (ch === '/' && next === '*') { inBlockComment = true; i += 1; continue; }
        if (ch === '"' || ch === "'" || ch === '`') { inString = ch; continue; }
        if (pairs[ch]) { stack.push({ ch, index: i }); continue; }
        if (closing[ch]) {
          const top = stack.pop();
          if (!top || top.ch !== closing[ch]) {
            const point = pointAt(i);
            problems.push({ line: point.line, col: point.col, severity: 'error', message: `多余的 ${ch}`, source: 'lint' });
          }
        }
      }
      for (const open of stack.slice(-3)) {
        const point = pointAt(open.index);
        problems.push({ line: point.line, col: point.col, severity: 'warning', message: `${open.ch} 未闭合`, source: 'lint' });
      }
      if (inString) {
        problems.push({ line: text.split('\n').length, col: 1, severity: 'warning', message: `${inString} 字符串未闭合`, source: 'lint' });
      }
      return problems.slice(0, 20);
    };

    let lintTimer = 0;
    const scheduleLint = () => {
      clearTimeout(lintTimer);
      lintTimer = setTimeout(() => {
        if (!activePath) return;
        const compilerDiags = (diags.get(activePath) || []).filter((item) => item.source !== 'lint');
        const live = lintSource(code.value);
        const merged = [...live, ...compilerDiags.filter((item) => item.line)];
        diags.set(activePath, merged);
        renderGutter();
        refreshDiagStatus();
        if (panelMode === 'problems') renderProblems();
      }, 420);
    };

    /* ---------- 工作区索引：跨文件搜索 / 跳转定义 / 重命名 ---------- */

    const TEXT_EXT = new Set(['txt', 'md', 'json', 'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'c', 'h', 'cpp', 'hpp', 'cc', 'cs', 'java', 'py', 'rs', 'go', 'html', 'htm', 'css', 'yml', 'yaml', 'sh', 'ps1', 'sql', 'iss', 'xml', 'ini', 'toml']);
    let workspaceIndex = null;

    const flattenTree = (items, out) => {
      for (const item of items) {
        if (item.dir) flattenTree(item.children || [], out);
        else if (TEXT_EXT.has(extOf(item.path))) out.push(item.path);
      }
      return out;
    };

    const searchRoot = () => folderRoot || (activePath ? activePath.replace(/[\/][^\/]*$/, '') : null);

    const buildIndex = async (force) => {
      if (workspaceIndex && !force) return workspaceIndex;
      const root = searchRoot();
      if (!root) { workspaceIndex = []; return workspaceIndex; }
      const tree = await window.studio.listTree(root, 8);
      const paths = flattenTree(tree, []).slice(0, 3000);
      const files = [];
      for (const filePath of paths) {
        try {
          const content = await window.studio.readText(filePath);
          if (content.length > 900000) continue;
          files.push({ path: filePath, content });
        } catch { /* 跳过不可读文件 */ }
      }
      workspaceIndex = files;
      return files;
    };

    const queryMatcher = (query, opts) => {
      if (!query) return null;
      try {
        if (opts.regex) return new RegExp(query, opts.case ? 'g' : 'gi');
        const body = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(opts.word ? `\\b${body}\\b` : body, opts.case ? 'g' : 'gi');
      } catch { return null; }
    };

    const searchWorkspace = async (query, opts) => {
      const matcher = queryMatcher(query, opts);
      if (!matcher) return [];
      const files = await buildIndex(false);
      const results = [];
      for (const file of files) {
        const lines = file.content.split('\n');
        const hits = [];
        for (let i = 0; i < lines.length && hits.length <= 200; i += 1) {
          matcher.lastIndex = 0;
          let match = matcher.exec(lines[i]);
          while (match && hits.length <= 200) {
            hits.push({ line: i, col: match.index, text: lines[i] });
            if (match[0].length === 0) matcher.lastIndex += 1;
            match = matcher.exec(lines[i]);
          }
        }
        if (hits.length) results.push({ path: file.path, hits });
        if (results.length > 60) break;
      }
      return results;
    };

    const jumpTo = async (filePath, line, col) => {
      await openFile(filePath);
      const offset = offsetOfLineCol(line, col || 0);
      code.focus();
      code.setSelectionRange(offset, offset);
      code.scrollTop = Math.max(0, line * LINE_H - code.clientHeight / 2);
      hl.scrollTop = code.scrollTop;
      gutter.scrollTop = code.scrollTop;
      updatePos();
      paintDeco();
      renderGutter();
      renderCrumbs();
    };

    const showSearch = () => {
      treeState.view = 'search';
      sideTitle.textContent = '搜索';
      sideBody.innerHTML = `
        <div class="cc-search">
          <input id="search-input" placeholder="在工作区搜索" spellcheck="false">
          <input id="search-replace" placeholder="替换为（留空只搜索）" spellcheck="false">
          <div class="cc-search-opts">
            <button class="mini" id="o-case" title="区分大小写">Aa</button>
            <button class="mini" id="o-word" title="整词匹配">ab</button>
            <button class="mini" id="o-regex" title="正则表达式">.*</button>
            <span class="cc-search-count" id="search-count"></span>
            <span style="flex:1"></span>
            <button class="mini" id="search-refresh" title="重建索引">⟳</button>
            <button class="mini primary" id="search-replace-all" title="全部替换">全部替换</button>
          </div>
        </div>
        <div id="search-result" class="side-empty">输入关键字开始搜索</div>`;
      const input = sideBody.querySelector('#search-input');
      const replaceInput = sideBody.querySelector('#search-replace');
      const result = sideBody.querySelector('#search-result');
      const countEl = sideBody.querySelector('#search-count');
      const opts = { case: false, word: false, regex: false };
      let current = [];

      const paint = (results, query) => {
        current = results;
        const total = results.reduce((sum, item) => sum + item.hits.length, 0);
        countEl.textContent = query ? `${total}` : '';
        if (!query) { result.className = 'side-empty'; result.textContent = '输入关键字开始搜索'; return; }
        if (!results.length) { result.className = 'side-empty'; result.textContent = '没有匹配'; return; }
        result.className = 'cc-search-results';
        result.innerHTML = results.map((file, fileIndex) => `
          <div class="cc-search-file">
            <span class="cc-search-file-name">${esc(baseName(file.path))}<i>${file.hits.length}</i></span>
            <span class="cc-search-file-dir">${esc(String(file.path).replace(folderRoot || '', '').replace(/^[\\/]/, ''))}</span>
          </div>
          ${file.hits.slice(0, 40).map((hit, hitIndex) => `<div class="cc-search-hit" data-f="${fileIndex}" data-h="${hitIndex}">
            <span class="cc-search-line">${hit.line + 1}</span>
            <span class="cc-search-text">${esc(hit.text.trim().slice(0, 120))}</span>
          </div>`).join('')}`).join('');
        result.querySelectorAll('[data-f]').forEach((node) => node.addEventListener('click', () => {
          const hit = current[Number(node.dataset.f)].hits[Number(node.dataset.h)];
          jumpTo(current[Number(node.dataset.f)].path, hit.line, hit.col);
        }));
      };

      let timer = 0;
      const run = () => {
        clearTimeout(timer);
        timer = setTimeout(async () => {
          const query = input.value;
          if (!query) { paint([], ''); return; }
          const results = await searchWorkspace(query, opts);
          paint(results, query);
        }, 160);
      };

      input.addEventListener('input', run);
      input.addEventListener('keydown', (event) => { if (event.key === 'Enter') { event.preventDefault(); run(); } });
      sideBody.querySelector('#o-case').addEventListener('click', (event) => {
        opts.case = !opts.case;
        event.currentTarget.classList.toggle('on', opts.case);
        run();
      });
      sideBody.querySelector('#o-word').addEventListener('click', (event) => {
        opts.word = !opts.word;
        event.currentTarget.classList.toggle('on', opts.word);
        run();
      });
      sideBody.querySelector('#o-regex').addEventListener('click', (event) => {
        opts.regex = !opts.regex;
        event.currentTarget.classList.toggle('on', opts.regex);
        run();
      });
      sideBody.querySelector('#search-refresh').addEventListener('click', async () => {
        workspaceIndex = null;
        await buildIndex(true);
        toast(`已索引 ${(workspaceIndex || []).length} 个文件`);
        run();
      });
      sideBody.querySelector('#search-replace-all').addEventListener('click', async () => {
        const query = input.value;
        const replacement = replaceInput.value;
        if (!query) { toast('先输入要搜索的内容', 'bad'); return; }
        if (!current.length) { toast('没有可替换的匹配', 'bad'); return; }
        const matcher = queryMatcher(query, opts);
        if (!matcher) { toast('表达式无效', 'bad'); return; }
        let changedFiles = 0;
        let changedHits = 0;
        for (const file of current) {
          const tab = tabs.find((item) => item.path === file.path);
          const source = tab ? tab.content : await window.studio.readText(file.path);
          matcher.lastIndex = 0;
          const next = source.replace(matcher, () => { changedHits += 1; return replacement; });
          if (next !== source) {
            await window.studio.writeText(file.path, next);
            changedFiles += 1;
            if (tab && file.path === activePath) {
              code.value = next;
              initialValue = next;
              fullRepaint();
            }
            if (tab) tab.content = next;
          }
        }
        workspaceIndex = null;
        toast(`已替换 ${changedHits} 处 / ${changedFiles} 个文件`);
        run();
      });
      input.focus();
    };

    /* ---------- 跳转定义 / 重命名 ---------- */

    const identifyAt = () => {
      const offset = code.selectionStart;
      const range = wordRangeAt(offset);
      if (range) return { word: code.value.slice(range.start, range.end) };
      const before = code.value.slice(Math.max(0, offset - 40), offset);
      const m = /([A-Za-z_$][\w$]*)$/.exec(before);
      return m ? { word: m[1] } : null;
    };

    const gotoDefinition = async () => {
      const target = identifyAt();
      if (!target) { toast('光标位置没有可跳转的符号', 'bad'); return; }
      const word = target.word;
      const escaped = word.replace(/[$]/g, '\\$');
      const pattern = new RegExp(`(?:function|class|const|let|var|def|struct|interface|type|enum|fn|func)\\s+${escaped}\\b|${escaped}\\s*=\\s*(?:async\\s*)?(?:function|\\()`);
      const files = await buildIndex(false);
      const ordered = activePath
        ? [activePath, ...files.map((file) => file.path).filter((item) => item !== activePath)]
        : files.map((file) => file.path);
      for (const filePath of ordered) {
        const content = filePath === activePath ? code.value : (files.find((file) => file.path === filePath) || {}).content;
        if (!content) continue;
        const lines = content.split('\n');
        for (let i = 0; i < lines.length; i += 1) {
          if (pattern.test(lines[i])) {
            await jumpTo(filePath, i, Math.max(0, lines[i].indexOf(word)));
            toast(`定义：${baseName(filePath)}:${i + 1}`);
            return;
          }
        }
      }
      toast(`没有找到 ${word} 的定义`, 'bad');
    };

    const renameSymbol = async () => {
      const target = identifyAt();
      if (!target) { toast('光标位置没有符号', 'bad'); return; }
      askInput(`重命名 ${target.word} 为`, target.word, (next) => {
        if (!next || next === target.word) return;
        if (!/^[A-Za-z_$][\w$]*$/.test(next)) { toast('名称不合法', 'bad'); return; }
        const matcher = new RegExp(`\b${target.word.replace(/[$]/g, '\$')}\b`, 'g');
        let count = 0;
        pushHistory(true);
        const updated = code.value.replace(matcher, () => { count += 1; return next; });
        code.value = updated;
        initialValue = updated;
        markDirty();
        fullRepaint();
        toast(`已重命名 ${count} 处`);
      });
    };

    const showReferences = async () => {
      const target = identifyAt();
      if (!target) { toast('光标位置没有符号', 'bad'); return; }
      treeState.view = 'references';
      sideTitle.textContent = '引用';
      const word = target.word;
      const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const matcher = new RegExp(`(?<![\\w$])${escaped}(?![\\w$])`, 'g');
      sideBody.innerHTML = `<div class="cc-refs-head">
          <span class="cc-refs-word">${esc(word)}</span>
          <span class="cc-refs-count" id="refs-count">搜索中…</span>
          <span style="flex:1"></span>
          <button class="mini" id="refs-refresh" title="重新搜索">⟳</button>
        </div>
        <div class="cc-refs-list" id="refs-list"><div class="side-empty">正在扫描工作区…</div></div>`;
      const listEl = sideBody.querySelector('#refs-list');
      const countEl = sideBody.querySelector('#refs-count');

      const scan = async () => {
        const files = await buildIndex(false);
        const groups = [];
        const ordered = activePath
          ? [activePath, ...files.map((file) => file.path).filter((item) => item !== activePath)]
          : files.map((file) => file.path);
        for (const filePath of ordered) {
          const content = filePath === activePath
            ? code.value
            : (files.find((file) => file.path === filePath) || {}).content;
          if (!content || !content.includes(word)) continue;
          const hits = [];
          content.split('\n').forEach((line, index) => {
            matcher.lastIndex = 0;
            if (!matcher.test(line)) return;
            hits.push({ line: index, text: line.trim().slice(0, 160) });
          });
          if (hits.length) groups.push({ path: filePath, hits });
        }
        const total = groups.reduce((sum, group) => sum + group.hits.length, 0);
        countEl.textContent = `${total} 处 / ${groups.length} 个文件`;
        listEl.innerHTML = groups.length
          ? groups.map((group, fileIndex) => `
            <div class="cc-refs-file">
              <span class="cc-refs-file-name">${esc(baseName(group.path))}</span>
              <span class="cc-refs-file-dir">${esc(String(group.path).replace(folderRoot || '', '').replace(/^[\\/]/, ''))}</span>
              <i>${group.hits.length}</i>
            </div>
            ${group.hits.slice(0, 60).map((hit, hitIndex) => `<div class="cc-refs-hit" data-f="${fileIndex}" data-h="${hitIndex}">
              <span class="cc-refs-line">${hit.line + 1}</span>
              <span class="cc-refs-text">${esc(hit.text)}</span>
            </div>`).join('')}`).join('')
          : `<div class="side-empty">没有找到 ${esc(word)} 的其他引用</div>`;
        listEl.querySelectorAll('[data-f]').forEach((node) => node.addEventListener('click', () => {
          const hit = groups[Number(node.dataset.f)].hits[Number(node.dataset.h)];
          jumpTo(groups[Number(node.dataset.f)].path, hit.line, Math.max(0, hit.text.indexOf(word)));
        }));
      };
      sideBody.querySelector('#refs-refresh').addEventListener('click', () => { listEl.innerHTML = '<div class="side-empty">正在扫描工作区…</div>'; scan(); });
      await scan();
    };

    const showScm = async () => {
      treeState.view = 'scm';
      sideTitle.textContent = '源代码管理';
      if (!folderRoot) { sideBody.innerHTML = '<div class="side-empty">先打开一个文件夹</div>'; return; }
      sideBody.innerHTML = '<div class="side-empty">读取 git 状态…</div>';
      const status = await runCapture('git status --porcelain=v1', folderRoot);
      if (status.code !== 0) {
        sideBody.innerHTML = `<div class="side-empty">${esc((status.out || 'git 不可用').trim().split('\n')[0])}<br>该目录可能不是 Git 仓库。</div>`;
        return;
      }
      const rows = status.out.replace(/\r/g, '').split('\n').filter(Boolean).map((line) => ({
        code: line.slice(0, 2),
        path: line.slice(3).trim().replace(/^"|"$/g, ''),
      }));
      const staged = rows.filter((row) => row.code[0] !== ' ' && row.code[0] !== '?');
      const unstaged = rows.filter((row) => row.code[1] !== ' ' || row.code[0] === '?');
      const log = await runCapture('git log --oneline -6', folderRoot);
      const paintScm = () => {
        sideBody.innerHTML = `
          <div class="cc-scm-group">已暂存 (${staged.length})</div>
          ${staged.length ? staged.map((row, index) => `<div class="tree-row cc-scm-row" data-staged="${index}"><span class="cc-scm-code staged">${esc(row.code.trim() || 'M')}</span>${esc(baseName(row.path))}<span class="cc-scm-act" data-unstage="${esc(row.path)}" title="取消暂存">−</span></div>`).join('') : '<div class="side-empty">没有已暂存更改</div>'}
          <div class="cc-scm-group">更改 (${unstaged.length})</div>
          ${unstaged.length ? unstaged.map((row, index) => `<div class="tree-row cc-scm-row" data-idx="${index}"><span class="cc-scm-code">${esc(row.code.trim() || 'M')}</span>${esc(baseName(row.path))}<span class="cc-scm-act" data-stage="${esc(row.path)}" title="暂存">＋</span></div>`).join('') : '<div class="side-empty">工作区干净</div>'}
          <div class="cc-scm-group">最近提交</div>
          <div class="cc-scm-log">${esc((log.out || '').trim())}</div>
          <div class="cc-scm-commit">
            <input id="scm-msg" placeholder="提交信息">
            <button id="scm-commit">提交</button>
            <button id="scm-push" title="推送到远端">推送</button>
          </div>`;

        const openDiff = async (row) => {
          const full = `${folderRoot}\\${row.path.replace(/\//g, '\\')}`;
          await openFile(full);
          const stagedDiff = await runCapture(`git diff --cached -- "${row.path}"`, folderRoot);
          const workDiff = await runCapture(`git diff -- "${row.path}"`, folderRoot);
          setPanel('output');
          appendPanel(`\n$ git diff --cached -- ${row.path}\n`);
          if (stagedDiff.out.trim()) {
            stagedDiff.out.replace(/\r/g, '').split('\n').forEach((line) => {
              if ((line.startsWith('+') && !line.startsWith('+++')) || (line.startsWith('-') && !line.startsWith('---'))) appendPanel(`${line}\n`);
            });
          } else appendPanel('（无已暂存差异）\n');
          appendPanel(`\n$ git diff -- ${row.path}\n`);
          if (workDiff.out.trim()) {
            workDiff.out.replace(/\r/g, '').split('\n').forEach((line) => {
              if ((line.startsWith('+') && !line.startsWith('+++')) || (line.startsWith('-') && !line.startsWith('---'))) appendPanel(`${line}\n`);
            });
          } else appendPanel('（无未暂存差异）\n');
        };

        sideBody.querySelectorAll('[data-idx]').forEach((node) => node.addEventListener('click', (event) => {
          if (event.target.dataset.stage !== undefined) return;
          openDiff(unstaged[Number(node.dataset.idx)]);
        }));
        sideBody.querySelectorAll('[data-staged]').forEach((node) => node.addEventListener('click', (event) => {
          if (event.target.dataset.unstage !== undefined) return;
          openDiff(staged[Number(node.dataset.staged)]);
        }));
        sideBody.querySelectorAll('[data-stage]').forEach((node) => node.addEventListener('click', async (event) => {
          event.stopPropagation();
          const result = await runCapture(`git add -- "${node.dataset.stage}"`, folderRoot);
          if (result.code !== 0) toast('暂存失败', 'bad');
          showScm();
        }));
        sideBody.querySelectorAll('[data-unstage]').forEach((node) => node.addEventListener('click', async (event) => {
          event.stopPropagation();
          const result = await runCapture(`git restore --staged -- "${node.dataset.unstage}"`, folderRoot);
          if (result.code !== 0) toast('取消暂存失败', 'bad');
          showScm();
        }));
        sideBody.querySelector('#scm-commit').addEventListener('click', async () => {
          const msg = sideBody.querySelector('#scm-msg').value.trim();
          if (!msg) { toast('先写提交信息', 'bad'); return; }
          const safe = msg.replace(/"/g, "'");
          const hasStaged = (await runCapture('git diff --cached --name-only', folderRoot)).out.trim().length > 0;
          const command = hasStaged ? `git commit -m "${safe}"` : `git add -A && git commit -m "${safe}"`;
          const result = await runCapture(command, folderRoot);
          toast(result.code === 0 ? '已提交' : '提交失败', result.code === 0 ? '' : 'bad');
          if (result.code !== 0) { setPanel('output'); appendPanel(`\n$ ${command}\n${result.out.trim()}\n`); }
          showScm();
        });
        sideBody.querySelector('#scm-push').addEventListener('click', async () => {
          setPanel('output');
          appendPanel('\n$ git push\n');
          const result = await runCapture('git push', folderRoot, 120000);
          appendPanel(`${result.out.trim() || `（退出码 ${result.code}）`}\n`);
          toast(result.code === 0 ? '已推送' : '推送失败', result.code === 0 ? '' : 'bad');
        });
      };
      paintScm();
    };

    const showExtensions = () => {
      treeState.view = 'ext';
      sideTitle.textContent = '语言';
      const langs = Object.keys(LABELS).sort();
      sideBody.innerHTML = langs.map((lang) => `<div class="tree-row"><span class="cc-kind">◫</span>${esc(LABELS[lang])}</div>`).join('');
    };

    gutter.addEventListener('click', (event) => {
      const lineEl = event.target.closest('.cc-ln');
      if (!lineEl || !activePath) return;
      const line = Number(lineEl.dataset.line);
      const marks = breakpoints.get(activePath) || loadBreakpoints(activePath);
      if (marks.has(line)) marks.delete(line); else marks.add(line);
      breakpoints.set(activePath, marks);
      saveBreakpoints(activePath, marks);
      renderGutter();
      if (debug.session) {
        const fileUrl = `file:///${activePath.replace(/\\/g, '/')}`;
        if (marks.has(line)) {
          sendDebug('Debugger.setBreakpointByUrl', { lineNumber: line, url: fileUrl }).catch(() => null);
        } else {
          sendDebug('Debugger.setBreakpointByUrl', { lineNumber: line, url: fileUrl, condition: 'false' }).catch(() => null);
        }
      }
      toast(marks.has(line) ? `断点 line ${line + 1}` : `取消断点 line ${line + 1}`);
    });

    const TABS_KEY = 'studio.cc.tabs';
    const saveTabSession = () => {
      if (!activePath) return;
      const dir = activePath.replace(/[\\/][^\\/]*$/, '');
      try {
        localStorage.setItem(TABS_KEY, JSON.stringify({ dir, paths: tabs.map((tab) => tab.path).slice(0, 20) }));
      } catch { /* 忽略 */ }
    };
    const restoreTabSession = async () => {
      let data = null;
      try { data = JSON.parse(localStorage.getItem(TABS_KEY) || 'null'); } catch { data = null; }
      if (!data || !Array.isArray(data.paths) || !data.paths.length) return;
      setPanel('output');
      appendPanel(`[session] 恢复 ${data.paths.length} 个标签页…\n`);
      for (const filePath of data.paths) {
        try { await openFile(filePath); } catch { /* 跳过已不存在的文件 */ }
      }
      if (tabs.length) activate(tabs[0].path);
    };
    window.addEventListener('beforeunload', saveTabSession);

    /* ---------- 拖放打开 ---------- */
    host.addEventListener('dragover', (event) => event.preventDefault());
    host.addEventListener('drop', async (event) => {
      event.preventDefault();
      const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
      if (file && file.path) openFile(file.path);
    });

    /* ---------- 启动 ---------- */
    setLanguage();
    renderGutter();
    fullRepaint();
    setEmptyState();
    setPanel('terminal');
    restoreTabSession();
    renderProblems();
    showExplorer();
    if (window.studio && window.studio.onOpenPath) {
      window.studio.onOpenPath((filePath) => { if (filePath) openFile(filePath); });
    }
  }

  window.mountCodeCraft = function mountCodeCraft(host) {
    mountEditor(host);
  };
})();
