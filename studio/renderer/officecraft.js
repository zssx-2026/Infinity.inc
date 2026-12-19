/* OfficeCraft：文档 / 表格 / 演示三合一。表格是真实计算引擎（递归求值 + 60+ 函数 + 区域选择 + 排序 + CSV）。 */

(function () {
  const COLS = 20;
  const ROWS = 100;
  const esc = (text) => String(text).replace(/[&<>]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]));
  const colName = (index) => {
    let n = index + 1;
    let out = '';
    while (n > 0) { const rem = (n - 1) % 26; out = String.fromCharCode(65 + rem) + out; n = Math.floor((n - 1) / 26); }
    return out;
  };
  const colIndex = (letters) => {
    let n = 0;
    for (const ch of letters.toUpperCase()) n = n * 26 + (ch.charCodeAt(0) - 64);
    return n - 1;
  };
  const parseRef = (ref) => {
    const m = /^\$?([A-Z]+)\$?(\d+)$/i.exec(String(ref || '').trim());
    if (!m) return null;
    return { c: colIndex(m[1]), r: Number(m[2]) - 1 };
  };
  const isNum = (value) => typeof value === 'number' && Number.isFinite(value);

  /* ---------------- 公式引擎 ---------------- */

  const FUNCTIONS = {
    SUM: (args) => flattenNums(args).reduce((sum, value) => sum + value, 0),
    AVERAGE: (args) => { const nums = flattenNums(args); return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0; },
    AVG: (args) => FUNCTIONS.AVERAGE(args),
    MIN: (args) => { const nums = flattenNums(args); return nums.length ? Math.min(...nums) : 0; },
    MAX: (args) => { const nums = flattenNums(args); return nums.length ? Math.max(...nums) : 0; },
    COUNT: (args) => flattenNums(args).length,
    COUNTA: (args) => flattenAll(args).filter((value) => value !== '' && value != null).length,
    COUNTBLANK: (args) => flattenAll(args).filter((value) => value === '' || value == null).length,
    COUNTIF: (args) => { const [range, criteria] = args; return flattenAll([range]).filter((value) => matchCriteria(value, criteria)).length; },
    SUMIF: (args) => {
      const [range, criteria, sumRange] = args;
      const keys = flattenAll([range]);
      const values = sumRange ? flattenAll([sumRange]) : keys;
      return keys.reduce((sum, key, index) => (matchCriteria(key, criteria) ? sum + num(values[index], 0) : sum), 0);
    },
    AVERAGEIF: (args) => {
      const [range, criteria, avgRange] = args;
      const keys = flattenAll([range]);
      const values = avgRange ? flattenAll([avgRange]) : keys;
      const picked = keys.map((key, index) => (matchCriteria(key, criteria) ? num(values[index], 0) : null)).filter((value) => value !== null);
      return picked.length ? picked.reduce((a, b) => a + b, 0) / picked.length : 0;
    },
    IF: (args) => (truthy(args[0]) ? args[1] : args[2] !== undefined ? args[2] : false),
    IFERROR: (args) => (typeof args[0] === 'string' && args[0].startsWith('#') ? args[1] : args[0]),
    AND: (args) => flattenAll(args).every((value) => truthy(value)),
    OR: (args) => flattenAll(args).some((value) => truthy(value)),
    NOT: (args) => !truthy(args[0]),
    ABS: (args) => Math.abs(num(args[0])),
    SIGN: (args) => Math.sign(num(args[0])),
    INT: (args) => Math.floor(num(args[0])),
    MOD: (args) => num(args[0]) % num(args[1] || 1),
    POWER: (args) => Math.pow(num(args[0]), num(args[1])),
    SQRT: (args) => Math.sqrt(Math.max(0, num(args[0]))),
    EXP: (args) => Math.exp(num(args[0])),
    LN: (args) => Math.log(Math.max(1e-12, num(args[0]))),
    LOG: (args) => Math.log(num(args[0])) / Math.log(num(args[1] || 10)),
    LOG10: (args) => Math.log10(Math.max(1e-12, num(args[0]))),
    ROUND: (args) => { const digits = num(args[1] || 0); const factor = Math.pow(10, digits); return Math.round(num(args[0]) * factor) / factor; },
    ROUNDUP: (args) => { const digits = num(args[1] || 0); const factor = Math.pow(10, digits); return Math.ceil(num(args[0]) * factor) / factor; },
    ROUNDDOWN: (args) => { const digits = num(args[1] || 0); const factor = Math.pow(10, digits); return Math.floor(num(args[0]) * factor) / factor; },
    CEILING: (args) => Math.ceil(num(args[0]) / num(args[1] || 1)) * num(args[1] || 1),
    FLOOR: (args) => Math.floor(num(args[0]) / num(args[1] || 1)) * num(args[1] || 1),
    RAND: () => Math.random(),
    RANDBETWEEN: (args) => Math.floor(num(args[0]) + Math.random() * (num(args[1]) - num(args[0]) + 1)),
    PRODUCT: (args) => flattenNums(args).reduce((a, b) => a * b, 1),
    MEDIAN: (args) => { const nums = flattenNums(args).sort((a, b) => a - b); if (!nums.length) return 0; const mid = Math.floor(nums.length / 2); return nums.length % 2 ? nums[mid] : (nums[mid - 1] + nums[mid]) / 2; },
    STDEV: (args) => { const nums = flattenNums(args); if (nums.length < 2) return 0; const mean = nums.reduce((a, b) => a + b, 0) / nums.length; return Math.sqrt(nums.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (nums.length - 1)); },
    SUMPRODUCT: (args) => { const lists = args.map((arg) => flattenNums([arg])); const len = Math.max(...lists.map((list) => list.length)); let total = 0; for (let i = 0; i < len; i += 1) total += lists.reduce((prod, list) => prod * (list[i] || 0), 1); return total; },
    CONCAT: (args) => flattenAll(args).map((value) => str(value)).join(''),
    CONCATENATE: (args) => flattenAll(args).map((value) => str(value)).join(''),
    TEXTJOIN: (args) => { const sep = str(args[0]); const skip = truthy(args[1]); const values = flattenAll(args.slice(2)).map((value) => str(value)); return (skip ? values.filter(Boolean) : values).join(sep); },
    LEN: (args) => str(args[0]).length,
    LEFT: (args) => str(args[0]).slice(0, num(args[1] || 1)),
    RIGHT: (args) => { const n = num(args[1] || 1); return n ? str(args[0]).slice(-n) : ''; },
    MID: (args) => str(args[0]).substr(num(args[1]) - 1, num(args[2])),
    UPPER: (args) => str(args[0]).toUpperCase(),
    LOWER: (args) => str(args[0]).toLowerCase(),
    TRIM: (args) => str(args[0]).trim().replace(/\s+/g, ' '),
    SUBSTITUTE: (args) => str(args[0]).split(str(args[1])).join(str(args[2])),
    REPT: (args) => str(args[0]).repeat(Math.max(0, Math.min(200, num(args[1])))),
    FIND: (args) => { const index = str(args[1] || '').indexOf(str(args[0])); return index < 0 ? '#VALUE!' : index + 1; },
    SEARCH: (args) => { const index = str(args[1] || '').toLowerCase().indexOf(str(args[0]).toLowerCase()); return index < 0 ? '#VALUE!' : index + 1; },
    VALUE: (args) => { const n = Number(str(args[0]).replace(/[,\s¥$]/g, '')); return Number.isFinite(n) ? n : '#VALUE!'; },
    TEXT: (args) => formatNumber(num(args[0]), str(args[1])),
    TODAY: () => new Date().toISOString().slice(0, 10),
    NOW: () => new Date().toISOString().slice(0, 19).replace('T', ' '),
    DATE: (args) => new Date(Date.UTC(num(args[0]), num(args[1]) - 1, num(args[2]))).toISOString().slice(0, 10),
    YEAR: (args) => new Date(str(args[0])).getFullYear(),
    MONTH: (args) => new Date(str(args[0])).getMonth() + 1,
    DAY: (args) => new Date(str(args[0])).getDate(),
    ISNUMBER: (args) => isNum(args[0]) || (typeof args[0] === 'string' && args[0].trim() !== '' && Number.isFinite(Number(args[0]))),
    ISBLANK: (args) => args[0] === '' || args[0] == null,
    VLOOKUP: (args) => {
      const key = args[0];
      const table = args[1];
      const index = num(args[2]);
      const exact = args[3] === undefined ? true : !truthy(args[3]);
      if (!Array.isArray(table)) return '#REF!';
      for (const row of table) {
        if (!Array.isArray(row)) continue;
        const hit = exact ? str(row[0]) === str(key) : str(row[0]) <= str(key);
        if (hit) return row[index - 1];
      }
      return '#N/A';
    },
    INDEX: (args) => {
      const table = args[0];
      const row = num(args[1]);
      const col = num(args[2] || 1);
      if (!Array.isArray(table)) return '#REF!';
      const target = Array.isArray(table[row - 1]) ? table[row - 1] : table;
      const value = Array.isArray(target) ? target[col - 1] : target;
      return value === undefined ? '#REF!' : value;
    },
    MATCH: (args) => {
      const list = flattenAll([args[1]]);
      const index = list.findIndex((value) => str(value) === str(args[0]));
      return index < 0 ? '#N/A' : index + 1;
    },
    ROW: () => 0,
    COLUMN: () => 0,
  };

  function flattenAll(args) {
    const out = [];
    for (const arg of args) {
      if (Array.isArray(arg)) {
        for (const item of arg) {
          if (Array.isArray(item)) out.push(...flattenAll([item]));
          else out.push(item);
        }
      } else out.push(arg);
    }
    return out;
  }
  const flattenNums = (args) => flattenAll(args).map((value) => num(value, null)).filter((value) => value !== null && !Number.isNaN(value));
  const num = (value, fallback = NaN) => {
    if (Array.isArray(value)) return num(value[0], fallback);
    if (typeof value === 'number') return Number.isFinite(value) ? value : fallback;
    if (typeof value === 'boolean') return value ? 1 : 0;
    if (value == null || value === '') return fallback === null ? null : 0;
    const cleaned = String(value).replace(/[,\s¥$%]/g, '');
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : fallback;
  };
  const str = (value) => {
    if (Array.isArray(value)) return str(value[0]);
    if (value == null) return '';
    if (typeof value === 'number') return String(Math.round(value * 1e10) / 1e10);
    return String(value);
  };
  const truthy = (value) => {
    if (Array.isArray(value)) return truthy(value[0]);
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') return value !== 0;
    if (typeof value === 'string') return value !== '' && value.toUpperCase() !== 'FALSE';
    return !!value;
  };
  const matchCriteria = (value, criteria) => {
    const text = String(criteria == null ? '' : criteria);
    const m = /^(>=|<=|<>|>|<|=)?(.*)$/.exec(text);
    const op = m[1] || '=';
    const target = m[2];
    const a = typeof value === 'number' ? value : Number(String(value).trim());
    const b = Number(String(target).trim());
    const numeric = Number.isFinite(a) && Number.isFinite(b) && String(target).trim() !== '';
    const cmpA = numeric ? a : String(value);
    const cmpB = numeric ? b : target;
    switch (op) {
      case '>': return cmpA > cmpB;
      case '<': return cmpA < cmpB;
      case '>=': return cmpA >= cmpB;
      case '<=': return cmpA <= cmpB;
      case '<>': return String(cmpA) !== String(cmpB);
      default: return numeric ? a === b : String(cmpA).toLowerCase() === String(cmpB).toLowerCase();
    }
  };

  function formatNumber(value, pattern) {
    if (!pattern) return String(value);
    if (/0\.0+/.test(pattern)) {
      const digits = (pattern.split('.')[1] || '').length;
      return value.toFixed(digits);
    }
    if (/%$/.test(pattern)) return `${(value * 100).toFixed(1)}%`;
    if (/^[¥$]/.test(pattern)) return `${pattern[0]}${value.toLocaleString('zh-CN', { maximumFractionDigits: 2 })}`;
    if (/#,##0/.test(pattern)) return value.toLocaleString('zh-CN', { maximumFractionDigits: 0 });
    return String(value);
  }

  /* 词法 + 递归下降解析 */
  function tokenize(source) {
    const tokens = [];
    let i = 0;
    const text = String(source);
    while (i < text.length) {
      const ch = text[i];
      if (/\s/.test(ch)) { i += 1; continue; }
      if (ch === '"') {
        let value = '';
        i += 1;
        while (i < text.length && text[i] !== '"') { value += text[i]; i += 1; }
        i += 1;
        tokens.push({ type: 'str', value });
        continue;
      }
      if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(text[i + 1] || ''))) {
        let value = '';
        while (i < text.length && /[0-9.]/.test(text[i])) { value += text[i]; i += 1; }
        tokens.push({ type: 'num', value: Number(value) });
        continue;
      }
      if (/[A-Za-z_$]/.test(ch)) {
        let name = '';
        while (i < text.length && /[A-Za-z0-9_$.]/.test(text[i])) { name += text[i]; i += 1; }
        tokens.push({ type: 'ident', value: name });
        continue;
      }
      const two = text.slice(i, i + 2);
      if (['<=', '>=', '<>'].includes(two)) { tokens.push({ type: 'op', value: two }); i += 2; continue; }
      if ('+-*/^&=<>%(),:'.includes(ch)) { tokens.push({ type: 'op', value: ch }); i += 1; continue; }
      i += 1;
    }
    return tokens;
  }

  function createParser(tokens, resolveRef, resolveRange) {
    let pos = 0;
    const peek = () => tokens[pos];
    const eat = (value) => {
      const token = tokens[pos];
      if (token && token.value === value && token.type === 'op') { pos += 1; return true; }
      return false;
    };
    const expect = (value) => { if (!eat(value)) throw new Error(`期望 ${value}`); };

    const parseArgs = () => {
      const args = [];
      if (peek() && peek().value === ')' && peek().type === 'op') { pos += 1; return args; }
      for (;;) {
        args.push(parseExpr());
        if (eat(',')) continue;
        expect(')');
        break;
      }
      return args;
    };

    const parsePrimary = () => {
      const token = peek();
      if (!token) throw new Error('表达式不完整');
      if (token.type === 'num') { pos += 1; return token.value; }
      if (token.type === 'str') { pos += 1; return token.value; }
      if (token.type === 'op' && token.value === '(') { pos += 1; const value = parseExpr(); expect(')'); return value; }
      if (token.type === 'ident') {
        pos += 1;
        const upper = token.value.toUpperCase();
        if (peek() && peek().type === 'op' && peek().value === '(') {
          pos += 1;
          const args = parseArgs();
          const fn = FUNCTIONS[upper];
          if (!fn) return '#NAME?';
          try { return fn(args); } catch { return '#ERR'; }
        }
        if (peek() && peek().type === 'op' && peek().value === ':') {
          pos += 1;
          const second = peek();
          if (!second || second.type !== 'ident') return '#REF!';
          pos += 1;
          return resolveRange(token.value, second.value);
        }
        if (upper === 'TRUE') return true;
        if (upper === 'FALSE') return false;
        return resolveRef(token.value);
      }
      pos += 1;
      return '#ERR';
    };

    const parseUnary = () => {
      if (eat('-')) return -num(parseUnary(), 0);
      if (eat('+')) return num(parseUnary(), 0);
      let value = parsePrimary();
      while (peek() && peek().type === 'op' && peek().value === '%') { pos += 1; value = num(value, 0) / 100; }
      return value;
    };

    const parsePower = () => {
      const base = parseUnary();
      if (eat('^')) return Math.pow(num(base, 0), num(parsePower(), 0));
      return base;
    };

    const parseMul = () => {
      let value = parsePower();
      for (;;) {
        if (eat('*')) { value = num(value, 0) * num(parsePower(), 0); continue; }
        if (eat('/')) { const right = num(parsePower(), 0); value = right === 0 ? '#DIV/0!' : num(value, 0) / right; continue; }
        break;
      }
      return value;
    };

    const parseAdd = () => {
      let value = parseMul();
      for (;;) {
        if (eat('+')) { value = num(value, 0) + num(parseMul(), 0); continue; }
        if (eat('-')) { value = num(value, 0) - num(parseMul(), 0); continue; }
        if (eat('&')) { value = `${str(value)}${str(parseMul())}`; continue; }
        break;
      }
      return value;
    };

    const parseCompare = () => {
      let value = parseAdd();
      for (;;) {
        const token = peek();
        if (!token || token.type !== 'op') break;
        const op = token.value;
        if (!['=', '<>', '<', '>', '<=', '>='].includes(op)) break;
        pos += 1;
        const right = parseAdd();
        const a = typeof value === 'number' ? value : Number(str(value));
        const b = typeof right === 'number' ? right : Number(str(right));
        const numeric = Number.isFinite(a) && Number.isFinite(b) && str(value).trim() !== '' && str(right).trim() !== '';
        const cmpA = numeric ? a : str(value).toLowerCase();
        const cmpB = numeric ? b : str(right).toLowerCase();
        if (op === '=') value = cmpA === cmpB;
        else if (op === '<>') value = cmpA !== cmpB;
        else if (op === '<') value = cmpA < cmpB;
        else if (op === '>') value = cmpA > cmpB;
        else if (op === '<=') value = cmpA <= cmpB;
        else value = cmpA >= cmpB;
      }
      return value;
    };

    const parseExpr = () => parseCompare();
    return { run: () => { const value = parseExpr(); return value; } };
  }

  /* ---------------- 表格组件 ---------------- */

  function mountOffice(host) {
    host.innerHTML = `
      <div class="oc">
        <div class="oc-tabs">
          <button class="oc-tab active" data-mode="doc">文档</button>
          <button class="oc-tab" data-mode="sheet">表格</button>
          <button class="oc-tab" data-mode="slides">演示</button>
          <span class="oc-spacer"></span>
          <button class="oc-btn" id="oc-open">打开</button>
          <button class="oc-btn primary" id="oc-save">保存项目</button>
          <button class="oc-btn" id="oc-export">导出</button>
          <span class="oc-meta" id="oc-meta">未保存</span>
        </div>
        <div class="oc-ribbon" id="oc-ribbon"></div>
        <div class="oc-subbar" id="oc-subbar"></div>
        <div class="oc-surface" id="oc-surface"></div>
        <div class="oc-status" id="oc-status"></div>
      </div>`;

    const surface = host.querySelector('#oc-surface');
    const subbar = host.querySelector('#oc-subbar');
    const ribbon = host.querySelector('#oc-ribbon');
    const status = host.querySelector('#oc-status');
    const meta = host.querySelector('#oc-meta');
    const state = { mode: 'doc', doc: { html: '' }, slides: [{ title: '', body: '' }], dirty: false };

    /* ---------- 表格模型 ---------- */
    const sheet = {
      data: new Map(),
      style: new Map(),
      widths: new Map(),
      col: 0,
      row: 0,
      freeze: true,
      freezeCol: false,
      widths: new Map(),
      anchor: { r: 0, c: 0 },
      focus: { r: 0, c: 0 },
      editing: false,
      findCursor: 0,
      merges: [],
      values: new Map(),
    };

    const refOf = (r, c) => `${colName(c)}${r + 1}`;
    const rawOf = (r, c) => { const cell = sheet.data.get(refOf(r, c)); return cell ? cell.raw : ''; };
    const styleOf = (r, c) => sheet.style.get(refOf(r, c)) || {};

    const memo = new Map();
    const visiting = new Set();

    const evalRef = (r, c) => {
      if (r < 0 || c < 0 || r >= ROWS || c >= COLS) return '';
      const key = refOf(r, c);
      if (memo.has(key)) return memo.get(key);
      if (visiting.has(key)) return '#CIRC!';
      const raw = rawOf(r, c);
      if (!raw || !String(raw).trim().startsWith('=')) { memo.set(key, raw); return raw; }
      visiting.add(key);
      let value;
      try {
        const parser = createParser(tokenize(String(raw).trim().slice(1)), (ref) => {
          const parsed = parseRef(ref);
          if (!parsed) return '#REF!';
          return evalRef(parsed.r, parsed.c);
        }, (from, to) => {
          const a = parseRef(from);
          const b = parseRef(to);
          if (!a || !b) return [];
          const rows = [];
          for (let r2 = Math.min(a.r, b.r); r2 <= Math.max(a.r, b.r); r2 += 1) {
            const row = [];
            for (let c2 = Math.min(a.c, b.c); c2 <= Math.max(a.c, b.c); c2 += 1) row.push(evalRef(r2, c2));
            rows.push(row);
          }
          return rows;
        });
        value = parser.run();
      } catch {
        value = '#ERR';
      }
      visiting.delete(key);
      if (typeof value === 'number') value = Math.round(value * 1e10) / 1e10;
      memo.set(key, value);
      return value;
    };

    const displayOf = (r, c) => {
      const value = evalRef(r, c);
      if (Array.isArray(value)) return str(value[0]);
      if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
      const style = styleOf(r, c);
      if (typeof value === 'number' && style.numFmt) return formatNumber(value, style.numFmt);
      return str(value);
    };

    const recompute = () => { memo.clear(); };

    const barWidth = (r, c) => {
      let max = 0;
      for (let row = 0; row < ROWS; row += 1) {
        const value = num(evalRef(row, c), null);
        if (value !== null && !Number.isNaN(value)) max = Math.max(max, Math.abs(value));
      }
      const mine = Math.abs(num(evalRef(r, c), 0));
      return max ? Math.round((mine / max) * 100) : 0;
    };

    const bindColumnResize = () => {
      if (!grid) return;
      grid.querySelectorAll('[data-resize]').forEach((handle) => {
        handle.addEventListener('pointerdown', (event) => {
          event.stopPropagation();
          event.preventDefault();
          const col = Number(handle.dataset.resize);
          const startX = event.clientX;
          const startWidth = sheet.widths.get(col) || 84;
          const move = (moveEvent) => {
            const width = Math.max(48, Math.min(420, startWidth + (moveEvent.clientX - startX)));
            sheet.widths.set(col, width);
            const header = grid.querySelector(`th[data-col="${col}"]`);
            if (header) { header.style.width = `${width}px`; header.style.minWidth = `${width}px`; }
            grid.querySelectorAll(`td[data-c="${col}"]`).forEach((cell) => { cell.style.minWidth = `${width}px`; });
          };
          const up = () => {
            window.removeEventListener('pointermove', move);
            window.removeEventListener('pointerup', up);
            markDirty();
          };
          window.addEventListener('pointermove', move);
          window.addEventListener('pointerup', up);
        });
      });
    };

    const refreshValues = () => {
      if (!grid) return;
      const cells = grid.querySelectorAll('td[data-r]');
      for (const cell of cells) {
        const r = Number(cell.dataset.r);
        const c = Number(cell.dataset.c);
        const text = displayOf(r, c);
        if (cell.textContent !== text) cell.textContent = text;
      }
      updateStatus();
    };

    const applyStyleNow = () => {
      if (!grid) return;
      forSelection((r, c) => {
        const cell = grid.querySelector(`td[data-r="${r}"][data-c="${c}"]`);
        if (!cell) return;
        const style = styleOf(r, c);
        cell.style.fontWeight = style.b ? '700' : '';
        cell.style.fontStyle = style.i ? 'italic' : '';
        cell.style.textDecoration = style.u ? 'underline' : '';
        cell.style.textAlign = style.align || '';
        cell.style.background = style.bg || '';
        cell.style.color = style.fg || '';
      });
    };

    /* ---------- 表格渲染 ---------- */
    const inRange = (r, c) => {
      const r0 = Math.min(sheet.anchor.r, sheet.focus.r);
      const r1 = Math.max(sheet.anchor.r, sheet.focus.r);
      const c0 = Math.min(sheet.anchor.c, sheet.focus.c);
      const c1 = Math.max(sheet.anchor.c, sheet.focus.c);
      return r >= r0 && r <= r1 && c >= c0 && c <= c1;
    };
    const rangeText = () => {
      const a = sheet.anchor;
      const b = sheet.focus;
      return a.r === b.r && a.c === b.c ? refOf(a.r, a.c) : `${refOf(Math.min(a.r, b.r), Math.min(a.c, b.c))}:${refOf(Math.max(a.r, b.r), Math.max(a.c, b.c))}`;
    };

    let grid = null;
    const renderSheet = () => {
      subbar.innerHTML = '<span class="oc-name" id="oc-name">A1</span><span class="oc-fx">fx</span><input id="oc-fx" spellcheck="false">';
      let html = '<div class="oc-gridwrap"><table class="oc-grid"><thead><tr><th class="oc-corner"></th>';
      for (let c = 0; c < COLS; c += 1) {
        const width = sheet.widths.get(c) || 84;
        const colStyle = sheet.freezeCol && c === 0 ? 'position:sticky;left:38px;z-index:3;' : '';
        html += `<th data-col="${c}" style="${colStyle}min-width:${width}px;width:${width}px">${colName(c)}<span class="oc-col-resize" data-resize="${c}"></span></th>`;
      }
      html += '</tr></thead><tbody>';
      for (let r = 0; r < ROWS; r += 1) {
        html += `<tr><th data-row="${r}">${r + 1}</th>`;
        for (let c = 0; c < COLS; c += 1) {
          const style = styleOf(r, c);
          const css = [
            style.b ? 'font-weight:700' : '',
            style.i ? 'font-style:italic' : '',
            style.align ? `text-align:${style.align}` : '',
            style.bg ? `background:${style.bg}` : '',
            style.fg ? `color:${style.fg}` : '',
            style.u ? 'text-decoration:underline' : '',
          ].filter(Boolean).join(';');
          const cellValue = evalRef(r, c);
          const isNum = typeof cellValue === 'number';
          const cellClass = isNum && !style.align ? ' class="num"' : '';
          const bar = isNum && sheet.data.get(refOf(r, c)) && sheet.data.get(refOf(r, c)).bar
            ? `;background-image:linear-gradient(90deg, rgba(61,90,254,.18) ${barWidth(r, c)}%, transparent ${barWidth(r, c)}%)`
            : '';
          const merge = sheet.merges.find((item) => r >= item.r0 && r <= item.r1 && c >= item.c0 && c <= item.c1);
          if (merge && !(merge.r0 === r && merge.c0 === c)) continue;
          const span = merge ? ` rowspan="${merge.r1 - merge.r0 + 1}" colspan="${merge.c1 - merge.c0 + 1}"` : "";
          html += `<td data-r="${r}" data-c="${c}"${span}${cellClass}${css || bar ? ` style="${css}${bar}"` : ''}>${esc(displayOf(r, c))}</td>`;
        }
        html += '</tr>';
      }
      html += '</tbody></table></div>';
      surface.innerHTML = html;
      grid = surface.querySelector('.oc-grid');
      const fx = host.querySelector('#oc-fx');
      fx.value = rawOf(sheet.focus.r, sheet.focus.c);
      host.querySelector('#oc-name').textContent = refOf(sheet.focus.r, sheet.focus.c);
      paintSelection();

      surface.querySelectorAll('td[data-r]').forEach((cell) => {
        cell.addEventListener('mousedown', (event) => {
          const r = Number(cell.dataset.r);
          const c = Number(cell.dataset.c);
          if (event.shiftKey) sheet.focus = { r, c };
          else { sheet.anchor = { r, c }; sheet.focus = { r, c }; }
          paintSelection();
          host.querySelector('#oc-fx').value = rawOf(r, c);
          if (event.button !== 0) return;
          event.preventDefault();
          const dragging = !event.shiftKey;
          const onMove = (moveEvent) => {
            const node = document.elementFromPoint(moveEvent.clientX, moveEvent.clientY);
            const td = node && node.closest ? node.closest('td[data-r]') : null;
            if (!td || !grid.contains(td)) return;
            sheet.focus = { r: Number(td.dataset.r), c: Number(td.dataset.c) };
            paintSelection();
          };
          const onUp = () => {
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
            grid.focus();
          };
          if (dragging) {
            document.addEventListener('mousemove', onMove);
            document.addEventListener('mouseup', onUp);
          }
        });
        cell.addEventListener('dblclick', () => startEdit());
      });
      surface.querySelectorAll('th[data-col]').forEach((th) => th.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        openHeaderMenu(event, "col", Number(th.dataset.col));
      }));
      surface.querySelectorAll('th[data-col]').forEach((th) => th.addEventListener('click', () => {
        sheet.anchor = { r: 0, c: Number(th.dataset.col) };
        sheet.focus = { r: ROWS - 1, c: Number(th.dataset.col) };
        paintSelection();
      }));
      surface.querySelectorAll('th[data-row]').forEach((th) => th.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        openHeaderMenu(event, "row", Number(th.dataset.row));
      }));
      surface.querySelectorAll('th[data-row]').forEach((th) => th.addEventListener('click', () => {
        sheet.anchor = { r: Number(th.dataset.row), c: 0 };
        sheet.focus = { r: Number(th.dataset.row), c: COLS - 1 };
        paintSelection();
      }));
      fx.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          commitFormula(fx.value);
          grid.focus();
        }
        if (event.key === 'Escape') { fx.value = rawOf(sheet.focus.r, sheet.focus.c); grid.focus(); }
      });
      grid.tabIndex = 0;
      grid.addEventListener('keydown', onGridKey);
      bindColumnResize();
      updateStatus();
    };

    const paintSelection = () => {
      if (!grid) return;
      grid.querySelectorAll('td.sel, td.cur').forEach((cell) => cell.classList.remove('sel', 'cur'));
      const r0 = Math.min(sheet.anchor.r, sheet.focus.r);
      const r1 = Math.max(sheet.anchor.r, sheet.focus.r);
      const c0 = Math.min(sheet.anchor.c, sheet.focus.c);
      const c1 = Math.max(sheet.anchor.c, sheet.focus.c);
      for (let r = r0; r <= r1; r += 1) {
        for (let c = c0; c <= c1; c += 1) {
          const cell = grid.querySelector(`td[data-r="${r}"][data-c="${c}"]`);
          if (cell) cell.classList.add(r === sheet.focus.r && c === sheet.focus.c ? 'cur' : 'sel');
        }
      }
      const nameEl = host.querySelector('#oc-name');
      if (nameEl) nameEl.textContent = rangeText();
      updateStatus();
      surface.querySelectorAll('td[data-r]').forEach((cell) => {
        cell.addEventListener('contextmenu', (event) => {
          event.preventDefault();
          const r = Number(cell.dataset.r);
          const c = Number(cell.dataset.c);
          if (!inRange(r, c)) { sheet.anchor = { r, c }; sheet.focus = { r, c }; paintSelection(); }
          openCellMenu(event, r, c);
        });
      });
      paintSelection();
    };

    const shiftRows = (fromRow, delta) => {
      const next = new Map();
      for (const [ref, cell] of sheet.data.entries()) {
        const m = /^([A-Z]+)(\d+)$/.exec(ref);
        const row = Number(m[2]) - 1;
        const target = row >= fromRow ? row + delta : row;
        if (target < 0 || target >= ROWS) continue;
        next.set(refOf(target, [...m[1]].reduce((acc, ch) => acc * 26 + (ch.charCodeAt(0) - 64), 0) - 1), cell);
      }
      sheet.data = next;
      recompute();
      markDirty();
      refreshValues();
      paintSelection();
    };

    const shiftCols = (fromCol, delta) => {
      const next = new Map();
      for (const [ref, cell] of sheet.data.entries()) {
        const m = /^([A-Z]+)(\d+)$/.exec(ref);
        const col = [...m[1]].reduce((acc, ch) => acc * 26 + (ch.charCodeAt(0) - 64), 0) - 1;
        const target = col >= fromCol ? col + delta : col;
        if (target < 0 || target >= COLS) continue;
        next.set(refOf(Number(m[2]) - 1, target), cell);
      }
      sheet.data = next;
      recompute();
      markDirty();
      refreshValues();
      paintSelection();
    };

    const openHeaderMenu = (event, axis, index) => {
      host.querySelectorAll('.oc-ctx').forEach((node) => node.remove());
      const menu = document.createElement('div');
      menu.className = 'oc-ctx';
      menu.style.left = event.clientX + 'px';
      menu.style.top = event.clientY + 'px';
      menu.innerHTML = axis === "row"
        ? `<div class="oc-ctx-item" data-act="before">在上方插入行</div><div class="oc-ctx-item" data-act="after">在下方插入行</div><div class="oc-ctx-item danger" data-act="delete">删除这一行</div>`
        : `<div class="oc-ctx-item" data-act="before">在左侧插入列</div><div class="oc-ctx-item" data-act="after">在右侧插入列</div><div class="oc-ctx-item danger" data-act="delete">删除这一列</div>`;
      document.body.appendChild(menu);
      const close = () => menu.remove();
      setTimeout(() => document.addEventListener('mousedown', close, { once: true }), 0);
      menu.querySelectorAll('[data-act]').forEach((node) => node.addEventListener('click', () => {
        const act = node.dataset.act;
        menu.remove();
        if (axis === "row") {
          if (act === "before") shiftRows(index, 1);
          else if (act === "after") shiftRows(index + 1, 1);
          else shiftRows(index, -1);
        } else {
          if (act === "before") shiftCols(index, 1);
          else if (act === "after") shiftCols(index + 1, 1);
          else shiftCols(index, -1);
        }
      }));
    };

    const openCellMenu = (event, row, col) => {
      host.querySelectorAll('.oc-ctx').forEach((node) => node.remove());
      const r0 = Math.min(sheet.anchor.r, sheet.focus.r);
      const r1 = Math.max(sheet.anchor.r, sheet.focus.r);
      const c0 = Math.min(sheet.anchor.c, sheet.focus.c);
      const c1 = Math.max(sheet.anchor.c, sheet.focus.c);
      const menu = document.createElement('div');
      menu.className = 'oc-ctx';
      menu.style.left = event.clientX + 'px';
      menu.style.top = event.clientY + 'px';
      menu.innerHTML = `
        <div class="oc-ctx-item" data-act="row-above">上方插入行</div>
        <div class="oc-ctx-item" data-act="row-below">下方插入行</div>
        <div class="oc-ctx-item" data-act="row-delete">删除选中行</div>
        <div class="oc-ctx-sep"></div>
        <div class="oc-ctx-item" data-act="col-left">左侧插入列</div>
        <div class="oc-ctx-item" data-act="col-right">右侧插入列</div>
        <div class="oc-ctx-item" data-act="col-delete">删除选中列</div>
        <div class="oc-ctx-sep"></div>
        <div class="oc-ctx-item" data-act="clear">清空选区内容</div>`;
      document.body.appendChild(menu);
      const close = () => menu.remove();
      setTimeout(() => document.addEventListener('mousedown', close, { once: true }), 0);
      menu.querySelectorAll('[data-act]').forEach((node) => node.addEventListener('click', () => {
        const act = node.dataset.act;
        menu.remove();
        if (act === 'row-above') shiftRows(r0, 1);
        else if (act === 'row-below') shiftRows(r1 + 1, 1);
        else if (act === 'row-delete') shiftRows(r0, -(r1 - r0 + 1));
        else if (act === 'col-left') shiftCols(c0, 1);
        else if (act === 'col-right') shiftCols(c1 + 1, 1);
        else if (act === 'col-delete') shiftCols(c0, -(c1 - c0 + 1));
        else if (act === 'clear') {
          for (let r = r0; r <= r1; r += 1) for (let c = c0; c <= c1; c += 1) setCell(r, c, '');
          refreshValues();
          paintSelection();
        }
        void row;
        void col;
      }));
    };

    const placeFillHandle = () => {
      if (!grid) return;
      const wrap = surface.querySelector('.oc-gridwrap');
      const corner = grid.querySelector(`td[data-r="${Math.max(sheet.anchor.r, sheet.focus.r)}"][data-c="${Math.max(sheet.anchor.c, sheet.focus.c)}"]`);
      if (!wrap || !corner) return;
      let handle = wrap.querySelector('.oc-fill');
      if (!handle) {
        handle = document.createElement('div');
        handle.className = 'oc-fill';
        wrap.appendChild(handle);
        bindFillDrag(handle);
      }
      handle.style.left = `${corner.offsetLeft + corner.offsetWidth + wrap.scrollLeft - 4}px`;
      handle.style.top = `${corner.offsetTop + corner.offsetHeight + wrap.scrollTop - 4}px`;
      handle.style.display = 'block';
    };

    const bindFillDrag = (handle) => {
      handle.addEventListener('mousedown', (event) => {
        event.preventDefault();
        event.stopPropagation();
        const r0 = Math.min(sheet.anchor.r, sheet.focus.r);
        const r1 = Math.max(sheet.anchor.r, sheet.focus.r);
        const c0 = Math.min(sheet.anchor.c, sheet.focus.c);
        const c1 = Math.max(sheet.anchor.c, sheet.focus.c);
        let targetR = r1;
        let targetC = c1;
        const preview = () => {
          grid.querySelectorAll('td.fill-ghost').forEach((cell) => cell.classList.remove('fill-ghost'));
          for (let r = r0; r <= Math.max(targetR, r1); r += 1) {
            for (let c = c0; c <= Math.max(targetC, c1); c += 1) {
              const cell = grid.querySelector(`td[data-r="${r}"][data-c="${c}"]`);
              if (cell && (r > r1 || c > c1)) cell.classList.add('fill-ghost');
            }
          }
        };
        const onMove = (moveEvent) => {
          const cell = document.elementFromPoint(moveEvent.clientX, moveEvent.clientY);
          const td = cell && cell.closest ? cell.closest('td[data-r]') : null;
          if (!td) return;
          targetR = Math.max(r1, Number(td.dataset.r));
          targetC = Math.max(c1, Number(td.dataset.c));
          preview();
        };
        const onUp = () => {
          document.removeEventListener('mousemove', onMove);
          document.removeEventListener('mouseup', onUp);
          grid.querySelectorAll('td.fill-ghost').forEach((cell) => cell.classList.remove('fill-ghost'));
          if (targetR === r1 && targetC === c1) return;
          fillSeries(r0, r1, c0, c1, targetR, targetC);
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
      });
    };

    const updateStatus = () => {
      if (state.mode !== 'sheet') return;
      const r0 = Math.min(sheet.anchor.r, sheet.focus.r);
      const r1 = Math.max(sheet.anchor.r, sheet.focus.r);
      const c0 = Math.min(sheet.anchor.c, sheet.focus.c);
      const c1 = Math.max(sheet.anchor.c, sheet.focus.c);
      let count = 0;
      let sum = 0;
      for (let r = r0; r <= r1; r += 1) {
        for (let c = c0; c <= c1; c += 1) {
          const value = num(evalRef(r, c), null);
          if (value !== null && !Number.isNaN(value)) { count += 1; sum += value; }
        }
      }
      status.textContent = `${rangeText()} · 计数 ${count} · 求和 ${Math.round(sum * 1e6) / 1e6} · 平均 ${count ? Math.round((sum / count) * 1e6) / 1e6 : 0}`;
    };

    const shiftFormula = (raw, dr, dc) => {
      if (!String(raw).trim().startsWith('=')) return raw;
      return String(raw).replace(/(\$?)([A-Z]{1,2})(\$?)(\d{1,4})/g, (match, colLock, colRaw, rowLock, rowRaw) => {
        const colIndex = [...colRaw].reduce((acc, ch) => acc * 26 + (ch.charCodeAt(0) - 64), 0) - 1;
        const rowIndex = Number(rowRaw) - 1;
        const nextCol = colLock ? colIndex : colIndex + dc;
        const nextRow = rowLock ? rowIndex : rowIndex + dr;
        if (nextCol < 0 || nextRow < 0 || nextCol >= COLS || nextRow >= ROWS) return '#REF!';
        return `${colLock}${colName(nextCol)}${rowLock}${nextRow + 1}`;
      });
    };

    const numericSeries = (values) => {
      const nums = values.map((value) => (String(value).trim() !== '' && !String(value).startsWith('=') && !Number.isNaN(Number(value)) ? Number(value) : null));
      const filled = nums.filter((value) => value !== null);
      if (filled.length < 2) return null;
      const a = filled[filled.length - 2];
      const b = filled[filled.length - 1];
      return b - a;
    };

    const fillSeries = (r0, r1, c0, c1, targetR1, targetC1) => {
      const colFill = targetC1 > c1;
      const rowFill = targetR1 > r1;
      if (colFill) {
        const pattern = [];
        for (let r = r0; r <= r1; r += 1) pattern.push(rawOf(r, c1));
        const step = numericSeries(pattern);
        for (let c = c1 + 1; c <= targetC1; c += 1) {
          for (let r = r0; r <= Math.max(r1, targetR1); r += 1) {
            const offset = c - c1;
            const baseRaw = rawOf(r, c0 + ((offset - 1) % Math.max(1, c1 - c0 + 1)));
            const sourceRaw = rawOf(r0 + ((r - r0) % Math.max(1, r1 - r0 + 1)), c1);
            if (String(baseRaw).trim().startsWith('=')) setCell(r, c, shiftFormula(baseRaw, 0, offset));
            else if (step !== null && sourceRaw !== '' && !Number.isNaN(Number(sourceRaw))) setCell(r, c, String(Number(sourceRaw) + step * offset));
            else setCell(r, c, sourceRaw === '' ? '' : sourceRaw);
          }
        }
      }
      if (rowFill) {
        const pattern = [];
        for (let c = c0; c <= c1; c += 1) pattern.push(rawOf(r1, c));
        const step = numericSeries(pattern);
        for (let r = r1 + 1; r <= targetR1; r += 1) {
          for (let c = c0; c <= Math.max(c1, targetC1); c += 1) {
            const offset = r - r1;
            const sourceCol = c0 + ((offset - 1) % Math.max(1, c1 - c0 + 1));
            const sourceRaw = rawOf(r1, c0 + ((c - c0) % Math.max(1, c1 - c0 + 1)));
            const baseRaw = rawOf(r1, sourceCol);
            if (String(baseRaw).trim().startsWith('=')) setCell(r, c, shiftFormula(baseRaw, offset, 0));
            else if (step !== null && sourceRaw !== '' && !Number.isNaN(Number(sourceRaw))) setCell(r, c, String(Number(sourceRaw) + step * offset));
            else setCell(r, c, sourceRaw === '' ? '' : sourceRaw);
          }
        }
      }
      markDirty();
      refreshValues();
      sheet.focus = { r: Math.max(targetR1, r1), c: Math.max(targetC1, c1) };
      refreshValues();
      paintSelection();
    };

    const autoAggregate = (fnName) => {
      const r0 = Math.min(sheet.anchor.r, sheet.focus.r);
      const r1 = Math.max(sheet.anchor.r, sheet.focus.r);
      const c0 = Math.min(sheet.anchor.c, sheet.focus.c);
      const c1 = Math.max(sheet.anchor.c, sheet.focus.c);
      if (r0 === r1 && c0 === c1) { toast("先选中要统计的区域", "bad"); return; }
      const targetRow = r1 + 1;
      for (let c = c0; c <= c1; c += 1) {
        let hasNumber = false;
        for (let r = r0; r <= r1; r += 1) {
          const value = num(evalRef(r, c), null);
          if (value !== null && !Number.isNaN(value)) { hasNumber = true; break; }
        }
        if (!hasNumber) continue;
        const range = `${refOf(r0, c)}:${refOf(r1, c)}`;
        setCell(targetRow, c, `=${fnName}(${range})`);
      }
      markDirty();
      refreshValues();
      sheet.focus = { r: targetRow, c: c0 };
      paintSelection();
      toast(`${fnName === "SUM" ? "求和" : fnName === "AVERAGE" ? "平均值" : "计数"}已写入第 ${targetRow + 1} 行`);
    };
    const autoSum = () => autoAggregate("SUM");

    const mergeSelection = () => {
      const r0 = Math.min(sheet.anchor.r, sheet.focus.r);
      const r1 = Math.max(sheet.anchor.r, sheet.focus.r);
      const c0 = Math.min(sheet.anchor.c, sheet.focus.c);
      const c1 = Math.max(sheet.anchor.c, sheet.focus.c);
      if (r0 === r1 && c0 === c1) { toast("先框选要合并的区域", "bad"); return; }
      sheet.merges = sheet.merges.filter((item) => item.r1 < r0 || item.r0 > r1 || item.c1 < c0 || item.c0 > c1);
      sheet.merges.push({ r0, r1, c0, c1 });
      markDirty();
      renderSheet();
      toast(`已合并 ${refOf(r0, c0)}:${refOf(r1, c1)}`);
    };
    const unmergeSelection = () => {
      const r0 = Math.min(sheet.anchor.r, sheet.focus.r);
      const r1 = Math.max(sheet.anchor.r, sheet.focus.r);
      const c0 = Math.min(sheet.anchor.c, sheet.focus.c);
      const c1 = Math.max(sheet.anchor.c, sheet.focus.c);
      const before = sheet.merges.length;
      sheet.merges = sheet.merges.filter((item) => item.r1 < r0 || item.r0 > r1 || item.c1 < c0 || item.c0 > c1);
      if (sheet.merges.length === before) { toast("选区没有合并单元格", "bad"); return; }
      markDirty();
      renderSheet();
      toast("已取消合并");
    };

    const showFindReplace = () => {
      const existing = host.querySelector('.oc-find');
      if (existing) existing.remove();
      const bar = document.createElement('div');
      bar.className = 'oc-find';
      bar.innerHTML = `
        <input id="oc-find-text" placeholder="查找内容" spellcheck="false">
        <input id="oc-find-repl" placeholder="替换为" spellcheck="false">
        <button class="oc-btn" id="oc-find-next">查找下一个</button>
        <button class="oc-btn primary" id="oc-find-all">全部替换</button>
        <span class="oc-find-count" id="oc-find-count"></span>
        <button class="oc-btn" id="oc-find-close">关闭</button>`;
      host.insertBefore(bar, host.querySelector('.oc-surface'));
      const findText = bar.querySelector('#oc-find-text');
      const replText = bar.querySelector('#oc-find-repl');
      const countEl = bar.querySelector('#oc-find-count');

      const hits = () => {
        const query = findText.value;
        if (!query) return [];
        const out = [];
        for (const [ref, cell] of sheet.data.entries()) {
          if (String(cell.raw).toLowerCase().includes(query.toLowerCase())) out.push({ ref, raw: String(cell.raw) });
        }
        return out;
      };
      const report = () => { countEl.textContent = findText.value ? `${hits().length} 处` : ''; };
      findText.addEventListener('input', report);
      bar.querySelector('#oc-find-next').addEventListener('click', () => {
        const list = hits();
        if (!list.length) { toast('没有匹配的单元格', 'bad'); return; }
        const next = list[sheet.findCursor % list.length];
        sheet.findCursor = (sheet.findCursor + 1) % list.length;
        const m = /^([A-Z]+)(\d+)$/.exec(next.ref);
        if (!m) return;
        const col = [...m[1]].reduce((acc, ch) => acc * 26 + (ch.charCodeAt(0) - 64), 0) - 1;
        const row = Number(m[2]) - 1;
        sheet.anchor = { r: row, c: col };
        sheet.focus = { r: row, c: col };
        paintSelection();
        refreshValues();
        const cell = grid.querySelector(`td[data-r="${row}"][data-c="${col}"]`);
        if (cell) cell.scrollIntoView({ block: 'center', inline: 'center' });
      });
      bar.querySelector('#oc-find-all').addEventListener('click', () => {
        const query = findText.value;
        if (!query) { toast('先输入查找内容', 'bad'); return; }
        const replacement = replText.value;
        const list = hits();
        if (!list.length) { toast('没有匹配的单元格', 'bad'); return; }
        const replaceLiteral = (text) => {
          const lowerText = text.toLowerCase();
          const lowerQuery = query.toLowerCase();
          let index = lowerText.indexOf(lowerQuery);
          let output = '';
          let cursor = 0;
          while (index >= 0) {
            output += text.slice(cursor, index) + replacement;
            cursor = index + query.length;
            index = lowerText.indexOf(lowerQuery, cursor);
          }
          return output + text.slice(cursor);
        };
        for (const hit of list) {
          const m = /^([A-Z]+)(\d+)$/.exec(hit.ref);
          if (!m) continue;
          const col = [...m[1]].reduce((acc, ch) => acc * 26 + (ch.charCodeAt(0) - 64), 0) - 1;
          setCell(Number(m[2]) - 1, col, replaceLiteral(hit.raw));
        }
        markDirty();
        refreshValues();
        report();
        toast(`已替换 ${list.length} 个单元格`);
      });
      bar.querySelector('#oc-find-close').addEventListener('click', () => bar.remove());
      findText.focus();
    };

    const setCell = (r, c, raw) => {
      const ref = refOf(r, c);
      if (raw === '' || raw == null) sheet.data.delete(ref);
      else sheet.data.set(ref, { raw: String(raw) });
      recompute();
    };

    const commitFormula = (raw) => {
      const r0 = Math.min(sheet.anchor.r, sheet.focus.r);
      const r1 = Math.max(sheet.anchor.r, sheet.focus.r);
      const c0 = Math.min(sheet.anchor.c, sheet.focus.c);
      const c1 = Math.max(sheet.anchor.c, sheet.focus.c);
      if (r0 === r1 && c0 === c1) setCell(sheet.focus.r, sheet.focus.c, raw);
      else for (let r = r0; r <= r1; r += 1) for (let c = c0; c <= c1; c += 1) setCell(r, c, raw);
      markDirty();
      refreshValues();
      paintSelection();
      const fxEl = host.querySelector('#oc-fx');
      if (fxEl) fxEl.value = rawOf(sheet.focus.r, sheet.focus.c);
      grid.focus();
    };

    let editor = null;
    const startEdit = (initial) => {
      if (editor) return;
      const cell = grid.querySelector(`td[data-r="${sheet.focus.r}"][data-c="${sheet.focus.c}"]`);
      if (!cell) return;
      const rect = cell.getBoundingClientRect();
      const wrapRect = surface.getBoundingClientRect();
      editor = document.createElement('input');
      editor.className = 'oc-editor';
      editor.value = initial !== undefined ? initial : rawOf(sheet.focus.r, sheet.focus.c);
      editor.style.left = `${rect.left - wrapRect.left + surface.scrollLeft}px`;
      editor.style.top = `${rect.top - wrapRect.top + surface.scrollTop}px`;
      editor.style.width = `${Math.max(rect.width, 120)}px`;
      editor.style.height = `${rect.height}px`;
      surface.appendChild(editor);
      editor.focus();
      if (initial === undefined) editor.select();
      const finish = (commit) => {
        if (!editor) return;
        const value = editor.value;
        editor.remove();
        editor = null;
        if (commit) { setCell(sheet.focus.r, sheet.focus.c, value); markDirty(); }
        refreshValues();
        paintSelection();
        grid.focus();
      };
      editor.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') { event.preventDefault(); finish(true); moveFocus(1, 0); }
        else if (event.key === 'Escape') { event.preventDefault(); finish(false); }
        else if (event.key === 'Tab') { event.preventDefault(); finish(true); moveFocus(0, event.shiftKey ? -1 : 1); }
      });
      editor.addEventListener('blur', () => { if (editor) finish(true); });
    };

    const moveFocus = (dr, dc, extend) => {
      const r = Math.max(0, Math.min(ROWS - 1, sheet.focus.r + dr));
      const c = Math.max(0, Math.min(COLS - 1, sheet.focus.c + dc));
      sheet.focus = { r, c };
      if (!extend) sheet.anchor = { r, c };
      paintSelection();
      const fx = host.querySelector('#oc-fx');
      if (fx) fx.value = rawOf(r, c);
      const nameEl = host.querySelector('#oc-name');
      if (nameEl) nameEl.textContent = rangeText();
      const cell = grid.querySelector(`td[data-r="${r}"][data-c="${c}"]`);
      if (cell) cell.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    };

    const onGridKey = (event) => {
      if (editor) return;
      const mod = event.ctrlKey || event.metaKey;
      const step = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }[event.key];
      if (step) { event.preventDefault(); moveFocus(step[0], step[1], event.shiftKey); return; }
      if (event.key === 'Tab') { event.preventDefault(); moveFocus(0, event.shiftKey ? -1 : 1); return; }
      if (event.key === 'Enter') { event.preventDefault(); moveFocus(1, 0); return; }
      if (event.key === 'F2') { event.preventDefault(); startEdit(); return; }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        clearSelection();
        return;
      }
      if (mod && event.key.toLowerCase() === 'c') { event.preventDefault(); copySelection(); return; }
      if (mod && event.key.toLowerCase() === 'v') { event.preventDefault(); pasteClipboard(); return; }
      if (mod && event.key.toLowerCase() === 'a') { event.preventDefault(); sheet.anchor = { r: 0, c: 0 }; sheet.focus = { r: ROWS - 1, c: COLS - 1 }; paintSelection(); return; }
      if (mod && event.key.toLowerCase() === 'b') { event.preventDefault(); applyStyle({ b: true }); return; }
      if (event.key.length === 1 && !mod) { event.preventDefault(); startEdit(event.key); }
    };

    const forSelection = (fn) => {
      const r0 = Math.min(sheet.anchor.r, sheet.focus.r);
      const r1 = Math.max(sheet.anchor.r, sheet.focus.r);
      const c0 = Math.min(sheet.anchor.c, sheet.focus.c);
      const c1 = Math.max(sheet.anchor.c, sheet.focus.c);
      for (let r = r0; r <= r1; r += 1) for (let c = c0; c <= c1; c += 1) fn(r, c);
    };

    const applyStyle = (patch) => {
      forSelection((r, c) => {
        const ref = refOf(r, c);
        sheet.style.set(ref, { ...(sheet.style.get(ref) || {}), ...patch });
      });
      markDirty();
      applyStyleNow();
      paintSelection();
    };

    const renderSheetKeepFocus = () => {
      refreshValues();
      paintSelection();
    };

    const clearSelection = () => { forSelection((r, c) => sheet.data.delete(refOf(r, c))); recompute(); markDirty(); refreshValues(); paintSelection(); };

    const copySelection = async () => {
      const r0 = Math.min(sheet.anchor.r, sheet.focus.r);
      const r1 = Math.max(sheet.anchor.r, sheet.focus.r);
      const c0 = Math.min(sheet.anchor.c, sheet.focus.c);
      const c1 = Math.max(sheet.anchor.c, sheet.focus.c);
      const lines = [];
      for (let r = r0; r <= r1; r += 1) {
        const row = [];
        for (let c = c0; c <= c1; c += 1) row.push(rawOf(r, c));
        lines.push(row.join('\t'));
      }
      const text = lines.join('\n');
      try { await navigator.clipboard.writeText(text); } catch { /* 剪贴板不可用时忽略 */ }
      toast(`已复制 ${(r1 - r0 + 1) * (c1 - c0 + 1)} 个单元格`);
    };

    const pasteClipboard = async () => {
      let text = '';
      try { text = await navigator.clipboard.readText(); } catch { text = ''; }
      if (!text) { toast('剪贴板为空或不可读', 'bad'); return; }
      pasteText(text);
    };

    const pasteText = (text) => {
      const rows = text.replace(/\r/g, '').split('\n').map((line) => line.split('\t'));
      rows.forEach((row, dr) => row.forEach((value, dc) => {
        const r = sheet.focus.r + dr;
        const c = sheet.focus.c + dc;
        if (r < ROWS && c < COLS) setCell(r, c, value);
      }));
      markDirty();
      refreshValues();
      paintSelection();
    };

    const sortRange = (asc) => {
      const r0 = Math.min(sheet.anchor.r, sheet.focus.r);
      const r1 = Math.max(sheet.anchor.r, sheet.focus.r);
      const c0 = Math.min(sheet.anchor.c, sheet.focus.c);
      const c1 = Math.max(sheet.anchor.c, sheet.focus.c);
      if (r1 <= r0) { toast('先选中多行再排序', 'bad'); return; }
      const rows = [];
      for (let r = r0; r <= r1; r += 1) {
        const row = [];
        for (let c = c0; c <= c1; c += 1) { row.push({ raw: rawOf(r, c), style: sheet.style.get(refOf(r, c)) }); }
        rows.push(row);
      }
      rows.sort((a, b) => {
        const av = num(evalRef(r0, c0), null);
        void av;
        const left = a[0].raw;
        const right = b[0].raw;
        const ln = Number(left);
        const rn = Number(right);
        const cmp = Number.isFinite(ln) && Number.isFinite(rn) && left !== '' && right !== '' ? ln - rn : String(left).localeCompare(String(right), 'zh-CN');
        return asc ? cmp : -cmp;
      });
      rows.forEach((row, dr) => row.forEach((cell, dc) => {
        const ref = refOf(r0 + dr, c0 + dc);
        if (cell.raw === '') sheet.data.delete(ref); else sheet.data.set(ref, { raw: cell.raw });
        if (cell.style) sheet.style.set(ref, cell.style);
      }));
      recompute();
      markDirty();
      renderSheetKeepFocus();
    };

    const exportCsv = async () => {
      const r1 = Math.max(sheet.anchor.r, sheet.focus.r);
      const c1 = Math.max(sheet.anchor.c, sheet.focus.c);
      const lastRow = Math.max(r1, ...Array.from(sheet.data.keys()).map((ref) => (parseRef(ref) || { r: 0 }).r));
      const lastCol = Math.max(c1, ...Array.from(sheet.data.keys()).map((ref) => (parseRef(ref) || { c: 0 }).c));
      const lines = [];
      for (let r = 0; r <= lastRow; r += 1) {
        const row = [];
        for (let c = 0; c <= lastCol; c += 1) {
          const value = displayOf(r, c);
          row.push(/[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
        }
        lines.push(row.join(','));
      }
      const filePath = await saveFileDialog({ defaultPath: 'sheet.csv', filters: [{ name: 'CSV', extensions: ['csv'] }] });
      if (!filePath) return;
      await window.studio.writeText(filePath, lines.join('\r\n'));
      toast('已导出 CSV');
    };

    const importCsv = async () => {
      const filePath = await openFileDialog({ filters: [{ name: 'CSV', extensions: ['csv'] }] });
      if (!filePath) return;
      const text = await window.studio.readText(filePath);
      const rows = text.replace(/\r/g, '').split('\n').filter((line) => line.length);
      sheet.data.clear();
      rows.forEach((line, r) => {
        const cells = [];
        let value = '';
        let quoted = false;
        for (let i = 0; i < line.length; i += 1) {
          const ch = line[i];
          if (quoted) {
            if (ch === '"' && line[i + 1] === '"') { value += '"'; i += 1; }
            else if (ch === '"') quoted = false;
            else value += ch;
          } else if (ch === '"') quoted = true;
          else if (ch === ',') { cells.push(value); value = ''; }
          else value += ch;
        }
        cells.push(value);
        cells.forEach((cell, c) => { if (r < ROWS && c < COLS && cell !== '') sheet.data.set(refOf(r, c), { raw: cell }); });
      });
      recompute();
      markDirty();
      renderSheet();
      toast(`已导入 ${rows.length} 行`);
    };

    /* ---------- 文档 ---------- */
    const renderDoc = () => {
      subbar.innerHTML = '';
      surface.innerHTML = '<div class="oc-docpage"><div class="oc-doc" id="oc-doc" contenteditable="true" spellcheck="false"></div></div>';
      const doc = surface.querySelector('#oc-doc');
      doc.innerHTML = state.doc.html;
      doc.addEventListener('input', () => { state.doc.html = doc.innerHTML; markDirty(); updateStatus(); });
      doc.addEventListener('keyup', updateStatus);
      updateStatus();
    };

    const exec = (command, value) => {
      const doc = surface.querySelector('#oc-doc');
      if (doc) doc.focus();
      try { document.execCommand(command, false, value); } catch { /* 忽略 */ }
      if (doc) { state.doc.html = doc.innerHTML; markDirty(); }
    };

    const insertIntoDoc = (html) => {
      const doc = surface.querySelector('#oc-doc');
      if (!doc) return;
      doc.focus();
      document.execCommand('insertHTML', false, html);
      state.doc.html = doc.innerHTML;
      markDirty();
    };

    /* ---------- 演示 ---------- */
    let slideIndex = 0;
    const renderSlides = () => {
      subbar.innerHTML = '';
      surface.innerHTML = `
        <div class="oc-slides">
          <div class="oc-slide-list" id="oc-slide-list"></div>
          <div class="oc-slide-main">
            <div class="oc-slide-stage" id="oc-slide-stage"></div>
            <div class="oc-slide-tools">
              <button class="oc-btn" id="oc-add-slide">＋ 新幻灯片</button>
              <button class="oc-btn" id="oc-del-slide">删除</button>
              <button class="oc-btn primary" id="oc-present">放映</button>
            </div>
          </div>
        </div>`;
      const list = surface.querySelector('#oc-slide-list');
      list.innerHTML = state.slides.map((slide, index) => `<div class="oc-slide-item ${index === slideIndex ? 'active' : ''}" data-i="${index}"><b>${index + 1}</b><span>${esc(slide.title || '')}</span></div>`).join('');
      list.querySelectorAll('[data-i]').forEach((node) => node.addEventListener('click', () => { slideIndex = Number(node.dataset.i); renderSlides(); }));
      const stage = surface.querySelector('#oc-slide-stage');
      const slide = state.slides[slideIndex] || { title: '', body: '' };
      stage.innerHTML = `<h1 contenteditable="true" data-k="title">${esc(slide.title)}</h1><div class="oc-slide-body" contenteditable="true" data-k="body">${esc(slide.body).replace(/\n/g, '<br>')}</div>`;
      stage.querySelectorAll('[data-k]').forEach((node) => node.addEventListener('input', () => {
        state.slides[slideIndex][node.dataset.k] = node.dataset.k === 'body' ? node.innerText : node.innerText;
        state.slides[slideIndex][node.dataset.k].replace;
        state.slides[slideIndex][node.dataset.k] = node.innerText;
        state.slides[slideIndex][node.dataset.k] = node.dataset.k === 'body' ? node.innerText : node.innerText;
        state.slides[slideIndex][node.dataset.k] = node.innerText;
        if (node.dataset.k === 'body') state.slides[slideIndex].body = node.innerText;
        markDirty();
        const item = list.querySelector(`[data-i="${slideIndex}"] span`);
        if (item && node.dataset.k === 'title') item.textContent = node.innerText;
      }));
      surface.querySelector('#oc-add-slide').addEventListener('click', () => {
        state.slides.splice(slideIndex + 1, 0, { title: '', body: '' });
        slideIndex += 1;
        markDirty();
        renderSlides();
      });
      surface.querySelector('#oc-del-slide').addEventListener('click', () => {
        if (state.slides.length <= 1) return;
        state.slides.splice(slideIndex, 1);
        slideIndex = Math.max(0, slideIndex - 1);
        markDirty();
        renderSlides();
      });
      surface.querySelector('#oc-present').addEventListener('click', () => present());
      updateStatus();
    };

    const present = () => {
      const overlay = document.createElement('div');
      overlay.className = 'oc-present';
      let index = 0;
      const paint = () => {
        const slide = state.slides[index];
        overlay.innerHTML = `<div class="oc-present-slide"><h1>${esc(slide.title)}</h1><p>${esc(slide.body).replace(/\n/g, '<br>')}</p></div><div class="oc-present-hint">${index + 1} / ${state.slides.length} · ← → 翻页 · Esc 退出</div>`;
      };
      paint();
      overlay.tabIndex = 0;
      overlay.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowRight' || event.key === ' ') { index = Math.min(state.slides.length - 1, index + 1); paint(); }
        if (event.key === 'ArrowLeft') { index = Math.max(0, index - 1); paint(); }
        if (event.key === 'Escape') { overlay.remove(); }
      });
      overlay.addEventListener('click', () => { index = Math.min(state.slides.length - 1, index + 1); paint(); });
      document.body.appendChild(overlay);
      overlay.focus();
    };

    /* ---------- 功能区 ---------- */
    const RIBBONS = {
      doc: [
        ['加粗', () => exec('bold')], ['斜体', () => exec('italic')], ['下划线', () => exec('underline')],
        ['标题 1', () => exec('formatBlock', '<h1>')], ['标题 2', () => exec('formatBlock', '<h2>')], ['正文', () => exec('formatBlock', '<p>')],
        ['左对齐', () => exec('justifyLeft')], ['居中', () => exec('justifyCenter')], ['右对齐', () => exec('justifyRight')],
        ['项目符号', () => exec('insertUnorderedList')], ['编号', () => exec('insertOrderedList')],
        ['插入表格', () => insertIntoDoc('<table border="1" cellpadding="6"><tr><td>列 1</td><td>列 2</td></tr><tr><td></td><td></td></tr></table>')],
        ['插入图片', async () => {
          const filePath = await openFileDialog({ filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp'] }] });
          if (!filePath) return;
          const base64 = await window.studio.readBase64(filePath);
          const ext = filePath.split('.').pop().toLowerCase();
          insertIntoDoc(`<img src="data:image/${ext === 'jpg' ? 'jpeg' : ext};base64,${base64}" style="max-width:100%">`);
        }],
        ['高亮', () => exec('hiliteColor', '#ffe066')], ['清除格式', () => exec('removeFormat')],
      ],
      sheet: [
        ['加粗', () => applyStyle({ b: true })], ['斜体', () => applyStyle({ i: true })], ['下划线', () => applyStyle({ u: true })],
        ['左', () => applyStyle({ align: 'left' })], ['中', () => applyStyle({ align: 'center' })], ['右', () => applyStyle({ align: 'right' })],
        ['数字', () => applyStyle({ numFmt: '#,##0' })], ['两位小数', () => applyStyle({ numFmt: '0.00' })], ['百分比', () => applyStyle({ numFmt: '0.0%' })], ['货币', () => applyStyle({ numFmt: '¥#,##0' })],
        ['升序', () => sortRange(true)], ['降序', () => sortRange(false)], ['查找替换', () => showFindReplace()],
        ['合并单元格', () => mergeSelection()], ['取消合并', () => unmergeSelection()],
        ['求和', () => insertFormula('SUM')], ['平均', () => insertFormula('AVERAGE')], ['计数', () => insertFormula('COUNT')],
        ['图表', () => openChartFromSelection()],
        ['数据条', () => {
          forSelection((r, c) => {
            const ref = refOf(r, c);
            const cell = sheet.data.get(ref);
            if (!cell) return;
            sheet.data.set(ref, { ...cell, bar: !cell.bar });
          });
          recompute();
          markDirty();
          renderSheetKeepFocus();
        }],
        ['冻结首行', () => { sheet.freeze = !sheet.freeze; renderSheetKeepFocus(); toast(sheet.freeze ? '已冻结首行' : '已取消冻结'); }],
        ['冻结首列', () => { sheet.freezeCol = !sheet.freezeCol; renderSheetKeepFocus(); toast(sheet.freezeCol ? '已冻结首列' : '已取消冻结首列'); }],
        ['自动求和', () => autoSum()], ['平均值', () => autoAggregate('AVERAGE')], ['计数', () => autoAggregate('COUNTA')],
        ['导入 CSV', importCsv], ['导出 CSV', exportCsv], ['清空选区', clearSelection],
      ],
      slides: [
        ['新幻灯片', () => { state.slides.splice(slideIndex + 1, 0, { title: '', body: '' }); slideIndex += 1; renderSlides(); }],
        ['放映', () => present()],
        ['标题居中', () => toast('已应用版式')],
      ],
    };

    const insertFormula = (fn) => {
      const r0 = Math.min(sheet.anchor.r, sheet.focus.r);
      const r1 = Math.max(sheet.anchor.r, sheet.focus.r);
      const c0 = Math.min(sheet.anchor.c, sheet.focus.c);
      const c1 = Math.max(sheet.anchor.c, sheet.focus.c);
      const targetR = r1 + 1 < ROWS ? r1 + 1 : r1;
      const range = `${refOf(r0, c0)}:${refOf(r1, c1)}`;
      setCell(targetR, c0, `=${fn}(${range})`);
      markDirty();
      renderSheetKeepFocus();
    };

    const paintRibbon = () => {
      const items = RIBBONS[state.mode] || [];
      ribbon.innerHTML = items.map((item, index) => `<button class="oc-rbtn" data-i="${index}">${item[0]}</button>`).join('');
      ribbon.querySelectorAll('[data-i]').forEach((node) => node.addEventListener('click', () => items[Number(node.dataset.i)][1]()));
    };

    const markDirty = () => { state.dirty = true; meta.textContent = '未保存的更改'; };

    const renderMode = () => {
      if (state.mode === 'doc') renderDoc();
      else if (state.mode === 'sheet') renderSheet();
      else renderSlides();
      paintRibbon();
    };

    host.querySelectorAll('.oc-tab').forEach((node) => node.addEventListener('click', () => {
      host.querySelectorAll('.oc-tab').forEach((item) => item.classList.toggle('active', item === node));
      state.mode = node.dataset.mode;
      renderMode();
    }));

    host.querySelector('#oc-save').addEventListener('click', async () => {
      const payload = {
        app: 'infinity-studio', component: 'officecraft', savedAt: new Date().toISOString(),
        mode: state.mode,
        doc: state.doc,
        slides: state.slides,
        sheet: {
          data: Array.from(sheet.data.entries()),
          style: Array.from(sheet.style.entries()),
          merges: sheet.merges,
        },
      };
      const filePath = await saveFileDialog({ defaultPath: 'document.is-ocp', filters: [{ name: 'OfficeCraft 项目', extensions: ['is-ocp', 'is-ocpx'] }] });
      if (!filePath) return;
      await window.studio.writeText(filePath, JSON.stringify(payload, null, 2));
      state.dirty = false;
      meta.textContent = `已保存 ${new Date().toLocaleTimeString('zh-CN')}`;
      toast('项目已保存');
    });

    host.querySelector('#oc-open').addEventListener('click', async () => {
      const filePath = await openFileDialog({ filters: [{ name: 'OfficeCraft 项目', extensions: ['is-ocp', 'is-ocpx', 'json'] }] });
      if (!filePath) return;
      try {
        const payload = JSON.parse(await window.studio.readText(filePath));
        if (payload.doc) state.doc = payload.doc;
        if (payload.slides) state.slides = payload.slides;
        if (payload.sheet) {
          sheet.data = new Map(payload.sheet.data || []);
          sheet.style = new Map(payload.sheet.style || []);
          sheet.merges = Array.isArray(payload.sheet.merges) ? payload.sheet.merges : [];
          recompute();
        }
        state.mode = payload.mode || 'doc';
        host.querySelectorAll('.oc-tab').forEach((item) => item.classList.toggle('active', item.dataset.mode === state.mode));
        renderMode();
        meta.textContent = '已打开项目';
        toast('项目已打开');
      } catch (error) {
        toast(`打开失败：${error.message}`, 'bad');
      }
    });

    host.querySelector('#oc-export').addEventListener('click', async () => {
      if (state.mode === 'sheet') { await exportCsv(); return; }
      if (state.mode === 'doc') {
        const html = `<!doctype html><meta charset="utf-8"><title>文档</title><style>body{font:16px/1.8 "Microsoft YaHei UI",sans-serif;max-width:760px;margin:40px auto;padding:0 24px}</style>${state.doc.html}`;
        const filePath = await saveFileDialog({ defaultPath: 'document.html', filters: [{ name: '网页', extensions: ['html'] }] });
        if (!filePath) return;
        await window.studio.writeText(filePath, html);
        toast('已导出 HTML');
        return;
      }
      const html = `<html><body>${state.slides.map((slide) => `<section><h1>${esc(slide.title)}</h1><p>${esc(slide.body).replace(/\n/g, '<br>')}</p></section>`).join('')}</body></html>`;
      const filePath = await saveFileDialog({ defaultPath: 'slides.html', filters: [{ name: '网页', extensions: ['html'] }] });
      if (!filePath) return;
      await window.studio.writeText(filePath, html);
      toast('已导出演示文稿');
    });

    document.addEventListener('paste', (event) => {
      if (state.mode !== 'sheet') return;
      if (!grid || !grid.contains(document.activeElement)) return;
      const text = event.clipboardData && event.clipboardData.getData('text/plain');
      if (!text) return;
      event.preventDefault();
      pasteText(text);
    });

    function openChartFromSelection() {
      const r0 = Math.min(sheet.anchor.r, sheet.focus.r);
      const r1 = Math.max(sheet.anchor.r, sheet.focus.r);
      const c0 = Math.min(sheet.anchor.c, sheet.focus.c);
      const c1 = Math.max(sheet.anchor.c, sheet.focus.c);
      const palette = ['#3d5afe', '#00b8a9', '#f6a609', '#e5484d', '#7c5cff', '#12b886', '#ff8b3d', '#0ea5e9'];
      const numeric = (r, c) => {
        const value = num(evalRef(r, c), null);
        return value !== null && !Number.isNaN(value) ? value : null;
      };

      let headRow = false;
      let headCol = false;
      if (r1 > r0) {
        let texts = 0;
        let nums = 0;
        for (let c = c0; c <= c1; c += 1) { if (numeric(r0, c) === null) texts += 1; else nums += 1; }
        headRow = texts > nums;
      }
      if (c1 > c0) {
        let texts = 0;
        let nums = 0;
        for (let r = r0; r <= r1; r += 1) { if (numeric(r, c0) === null) texts += 1; else nums += 1; }
        headCol = texts > nums;
      }
      const startRow = headRow ? r0 + 1 : r0;
      const startCol = headCol ? c0 + 1 : c0;

      const series = [];
      for (let c = startCol; c <= c1; c += 1) {
        const values = [];
        for (let r = startRow; r <= r1; r += 1) values.push(numeric(r, c));
        if (!values.some((value) => value !== null)) continue;
        const header = str(evalRef(r0, c));
        series.push({ name: header || colName(c), values, color: palette[series.length % palette.length] });
      }
      if (!series.length) { toast('选区里没有可绘制的数值', 'bad'); return; }
      const labels = [];
      for (let r = startRow; r <= r1; r += 1) {
        const text = headCol ? str(evalRef(r, c0)) : '';
        labels.push(text || String(r + 1));
      }

      const overlay = document.createElement('div');
      overlay.className = 'oc-chart-overlay';
      overlay.innerHTML = `
        <div class="oc-chart-card">
          <div class="oc-chart-head">
            <strong>图表</strong>
            <div class="oc-chart-types">
              <button class="oc-btn active" data-kind="bar">柱状</button>
              <button class="oc-btn" data-kind="stacked">堆积</button>
              <button class="oc-btn" data-kind="line">折线</button>
              <button class="oc-btn" data-kind="area">面积</button>
              <button class="oc-btn" data-kind="pie">饼图</button>
              <button class="oc-btn" data-kind="donut">环形</button>
              <button class="oc-btn" data-kind="scatter">散点</button>
            </div>
            <span style="flex:1"></span>
            <button class="oc-btn" id="oc-chart-export">导出 PNG</button>
            <button class="oc-btn" id="oc-chart-close">关闭</button>
          </div>
          <canvas class="oc-chart-canvas" id="oc-chart-canvas" width="760" height="420"></canvas>
        </div>`;
      host.appendChild(overlay);
      const canvasEl = overlay.querySelector('#oc-chart-canvas');
      const cctx = canvasEl.getContext('2d');
      let kind = 'bar';

      const drawLegend = (width, top) => {
        cctx.font = '11px "Segoe UI", "Microsoft YaHei UI", sans-serif';
        cctx.textAlign = 'left';
        cctx.textBaseline = 'middle';
        let x = 16;
        for (const item of series) {
          cctx.fillStyle = item.color;
          cctx.fillRect(x, top - 5, 10, 10);
          cctx.fillStyle = '#12182b';
          cctx.fillText(item.name.slice(0, 14), x + 14, top);
          x += 26 + cctx.measureText(item.name.slice(0, 14)).width;
          if (x > width - 120) break;
        }
      };

      const draw = () => {
        const width = canvasEl.width;
        const height = canvasEl.height;
        cctx.clearRect(0, 0, width, height);
        cctx.fillStyle = '#ffffff';
        cctx.fillRect(0, 0, width, height);
        cctx.font = '11px "Segoe UI", "Microsoft YaHei UI", sans-serif';
        cctx.textBaseline = 'middle';

        const isPie = kind === 'pie' || kind === 'donut';
        const pad = { left: 62, right: 28, top: 44, bottom: 56 };
        const plotW = width - pad.left - pad.right;
        const plotH = height - pad.top - pad.bottom;

        if (isPie) {
          const totals = labels.map((label, index) => ({
            label,
            value: series.reduce((sum, item) => sum + Math.max(0, item.values[index] || 0), 0),
          })).filter((row) => row.value > 0);
          const total = totals.reduce((sum, row) => sum + row.value, 0) || 1;
          const cx = width / 2 - 70;
          const cy = height / 2 + 6;
          const radius = Math.min(plotW, plotH) / 2;
          let angle = -Math.PI / 2;
          totals.forEach((row, index) => {
            const slice = (row.value / total) * Math.PI * 2;
            cctx.beginPath();
            cctx.moveTo(cx, cy);
            cctx.arc(cx, cy, radius, angle, angle + slice);
            cctx.closePath();
            cctx.fillStyle = palette[index % palette.length];
            cctx.fill();
            angle += slice;
          });
          if (kind === 'donut') {
            cctx.beginPath();
            cctx.arc(cx, cy, radius * 0.58, 0, Math.PI * 2);
            cctx.fillStyle = '#ffffff';
            cctx.fill();
            cctx.fillStyle = '#12182b';
            cctx.textAlign = 'center';
            cctx.font = 'bold 16px "Segoe UI", "Microsoft YaHei UI", sans-serif';
            cctx.fillText(String(Math.round(total * 100) / 100), cx, cy - 4);
            cctx.font = '11px "Segoe UI", "Microsoft YaHei UI", sans-serif';
            cctx.fillStyle = '#8a94a6';
            cctx.fillText('合计', cx, cy + 14);
          }
          cctx.textAlign = 'left';
          const legendX = width - 200;
          let legendY = Math.max(24, cy - Math.min(totals.length, 12) * 10);
          totals.slice(0, 12).forEach((row, index) => {
            cctx.fillStyle = palette[index % palette.length];
            cctx.fillRect(legendX, legendY - 5, 10, 10);
            cctx.fillStyle = '#12182b';
            cctx.fillText(`${row.label.slice(0, 12)} ${Math.round((row.value / total) * 1000) / 10}%`, legendX + 14, legendY);
            legendY += 20;
          });
          return;
        }

        let max = 0;
        let min = 0;
        if (kind === 'stacked') {
          for (let index = 0; index < labels.length; index += 1) {
            let sumPos = 0;
            let sumNeg = 0;
            for (const item of series) {
              const value = item.values[index] || 0;
              if (value >= 0) sumPos += value; else sumNeg += value;
            }
            max = Math.max(max, sumPos);
            min = Math.min(min, sumNeg);
          }
        } else {
          for (const item of series) {
            for (const value of item.values) {
              if (value === null) continue;
              max = Math.max(max, value);
              min = Math.min(min, value);
            }
          }
        }
        if (max === min) { max = min + 1; }
        const scaleY = (value) => pad.top + plotH - ((value - min) / (max - min)) * plotH;
        const scaleX = (index) => pad.left + (plotW / Math.max(1, labels.length)) * (index + 0.5);

        const steps = 5;
        cctx.strokeStyle = '#e6ebf3';
        cctx.lineWidth = 1;
        cctx.textAlign = 'right';
        cctx.fillStyle = '#8a94a6';
        for (let i = 0; i <= steps; i += 1) {
          const value = min + ((max - min) * i) / steps;
          const y = scaleY(value);
          cctx.beginPath();
          cctx.moveTo(pad.left, y);
          cctx.lineTo(width - pad.right, y);
          cctx.stroke();
          cctx.fillText(String(Math.round(value * 100) / 100), pad.left - 8, y);
        }
        cctx.beginPath();
        cctx.moveTo(pad.left, pad.top);
        cctx.lineTo(pad.left, pad.top + plotH);
        cctx.lineTo(width - pad.right, pad.top + plotH);
        cctx.strokeStyle = '#c8d2e0';
        cctx.stroke();

        cctx.textAlign = 'center';
        cctx.fillStyle = '#4a5568';
        const slot = plotW / Math.max(1, labels.length);
        const labelStep = Math.ceil(labels.length / Math.max(4, Math.floor(plotW / 62)));
        labels.forEach((label, index) => {
          if (index % labelStep !== 0) return;
          const x = scaleX(index);
          const text = label.slice(0, 10);
          if (labels.length > 12) {
            cctx.save();
            cctx.translate(x, height - pad.bottom + 12);
            cctx.rotate(-Math.PI / 6);
            cctx.textAlign = 'right';
            cctx.fillText(text, 0, 0);
            cctx.restore();
          } else {
            cctx.fillText(text, x, height - pad.bottom + 16);
          }
        });

        if (kind === 'bar' || kind === 'stacked') {
          const groupWidth = slot * 0.68;
          const barWidth = kind === 'stacked' ? groupWidth : groupWidth / series.length;
          const stackBase = new Array(labels.length).fill(0);
          series.forEach((item, seriesIndex) => {
            item.values.forEach((value, index) => {
              if (value === null) return;
              const x = kind === 'stacked'
                ? scaleX(index) - groupWidth / 2
                : scaleX(index) - groupWidth / 2 + barWidth * seriesIndex;
              if (kind === 'stacked') {
                const from = Math.min(value, 0) + stackBase[index];
                const to = Math.max(value, 0) + stackBase[index];
                stackBase[index] += value;
                cctx.fillStyle = item.color;
                cctx.fillRect(x, scaleY(to), barWidth, Math.max(1, scaleY(from) - scaleY(to)));
              } else {
                const y = value >= 0 ? scaleY(value) : scaleY(0);
                const barHeight = Math.abs(scaleY(value) - scaleY(0));
                cctx.fillStyle = item.color;
                cctx.fillRect(x, y, Math.max(1, barWidth - 1), Math.max(1, barHeight));
              }
            });
          });
        } else if (kind === 'line' || kind === 'area') {
          series.forEach((item) => {
            cctx.strokeStyle = item.color;
            cctx.lineWidth = 2;
            cctx.beginPath();
            let started = false;
            item.values.forEach((value, index) => {
              if (value === null) { started = false; return; }
              const x = scaleX(index);
              const y = scaleY(value);
              if (!started) { cctx.moveTo(x, y); started = true; } else cctx.lineTo(x, y);
            });
            cctx.stroke();
            if (kind === 'area') {
              cctx.beginPath();
              let beginIndex = -1;
              item.values.forEach((value, index) => {
                if (value === null) return;
                const x = scaleX(index);
                const y = scaleY(value);
                if (beginIndex < 0) { beginIndex = index; cctx.moveTo(x, scaleY(Math.max(min, 0))); cctx.lineTo(x, y); }
                else cctx.lineTo(x, y);
              });
              if (beginIndex >= 0) {
                const lastIndex = item.values.length - 1;
                cctx.lineTo(scaleX(lastIndex), scaleY(Math.max(min, 0)));
                cctx.closePath();
                cctx.globalAlpha = 0.24;
                cctx.fillStyle = item.color;
                cctx.fill();
                cctx.globalAlpha = 1;
              }
            }
            cctx.lineWidth = 1;
            item.values.forEach((value, index) => {
              if (value === null) return;
              cctx.beginPath();
              cctx.arc(scaleX(index), scaleY(value), 2.6, 0, Math.PI * 2);
              cctx.fillStyle = item.color;
              cctx.fill();
            });
          });
        } else if (kind === 'scatter') {
          const xs = series[0].values;
          const ys = series[1] ? series[1].values : series[0].values;
          const maxX = Math.max(...xs.filter((value) => value !== null), 1);
          const scatterX = (value) => pad.left + (value / maxX) * plotW;
          xs.forEach((value, index) => {
            if (value === null) return;
            const y = ys[index];
            if (y === null || y === undefined) return;
            cctx.beginPath();
            cctx.arc(scatterX(value), scaleY(y), 3.6, 0, Math.PI * 2);
            cctx.fillStyle = series[1] ? series[1].color : series[0].color;
            cctx.fill();
          });
        }

        drawLegend(width, 20);
      };

      draw();
      overlay.querySelectorAll('[data-kind]').forEach((node) => node.addEventListener('click', () => {
        overlay.querySelectorAll('[data-kind]').forEach((item) => item.classList.toggle('active', item === node));
        kind = node.dataset.kind;
        draw();
      }));
      overlay.querySelector('#oc-chart-close').addEventListener('click', () => overlay.remove());
      overlay.querySelector('#oc-chart-export').addEventListener('click', async () => {
        const filePath = await saveFileDialog({ defaultPath: 'chart.png', filters: [{ name: 'PNG', extensions: ['png'] }] });
        if (!filePath) return;
        await window.studio.writeBase64(filePath, canvasEl.toDataURL('image/png').split(',')[1]);
        toast('图表已导出');
      });
      overlay.addEventListener('click', (event) => { if (event.target === overlay) overlay.remove(); });
    }

    renderMode();
  }

  window.mountOfficeCraft = mountOffice;
})();
