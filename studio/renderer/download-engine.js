/*
 * download-engine.js - 真实的分块下载引擎：Range 续传、暂停/恢复、进度回调。
 *
 * 浏览器（WebViewer）与 Node 测试共用同一份逻辑：渲染层挂到
 * window.DownloadEngine，Node 侧 require 即可直接跑单元测试，这样"续传"不是
 * 界面里的一句文案，而是被测试验证过的行为。
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DownloadEngine = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const createTask = (url, name) => ({
    name: name || 'download.bin',
    url,
    received: 0,
    total: 0,
    percent: 0,
    speed: '',
    status: '等待中',
    state: 'idle',
    chunks: [],
    path: null,
  });

  const assemble = (task) => {
    const buffer = new Uint8Array(task.received);
    let offset = 0;
    for (const chunk of task.chunks || []) {
      buffer.set(chunk.subarray(0, Math.min(chunk.length, buffer.length - offset)), offset);
      offset += chunk.length;
      if (offset >= buffer.length) break;
    }
    return buffer;
  };

  const formatSpeed = (bytesPerSecond) => {
    if (!Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) return '';
    return bytesPerSecond > 1048576
      ? `${(bytesPerSecond / 1048576).toFixed(1)} MB/s`
      : `${Math.max(1, Math.round(bytesPerSecond / 1024))} KB/s`;
  };

  /*
   * 把一个任务传输到底（或到暂停为止）。返回最终的 Uint8Array。
   * options: { fetchImpl, onProgress(task), throttleMs }
   */
  const transfer = async (task, options = {}) => {
    const fetchImpl = options.fetchImpl || (typeof fetch === 'function' ? fetch : null);
    if (!fetchImpl) throw new Error('当前环境没有 fetch');
    const onProgress = options.onProgress || (() => {});
    const throttleMs = options.throttleMs === undefined ? 90 : options.throttleMs;

    task.controller = task.controller || new AbortController();
    const signal = task.controller.signal;
    task.state = 'running';
    task.status = '连接中';
    onProgress(task);

    const resuming = task.received > 0;
    const headers = resuming ? { Range: `bytes=${task.received}-` } : {};
    const response = await fetchImpl(task.url, { headers, signal });
    if (!response.ok && response.status !== 206) throw new Error(`HTTP ${response.status}`);
    if (resuming && response.status !== 206) {
      /* 服务器不支持 Range，只能从头来一遍，已收字节必须清零，否则文件会错位。 */
      task.received = 0;
      task.chunks = [];
    }
    task.total = Number(response.headers.get('content-length') || 0) + (response.status === 206 ? task.received : 0);

    const reader = response.body.getReader();
    const startedAt = Date.now();
    const bytesAtStart = task.received;
    let lastPaint = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      task.chunks.push(value);
      task.received += value.length;
      const elapsed = (Date.now() - startedAt) / 1000;
      task.speed = formatSpeed(elapsed > 0 ? (task.received - bytesAtStart) / elapsed : 0);
      task.percent = task.total ? Math.min(99, Math.round((task.received / task.total) * 100)) : Math.min(95, (task.percent || 0) + 2);
      task.status = '下载中';
      const now = Date.now();
      if (now - lastPaint >= throttleMs) {
        lastPaint = now;
        onProgress(task);
      }
    }
    onProgress(task);
    task.state = 'done';
    task.percent = 100;
    task.status = '已下载';
    return assemble(task);
  };

  return { createTask, transfer, assemble, formatSpeed };
});
