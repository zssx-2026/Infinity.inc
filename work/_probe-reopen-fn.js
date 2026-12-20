/* INFINITY_SHELL_PROBE_REOPEN answers the promise Ctrl+Shift+T makes: the tab
 * you just closed comes back with its URL and title, and an empty stack says so
 * instead of doing nothing. Every close goes through the strip's own close
 * button, and every reopen through the advertised key (or the menu row), so
 * what is measured is the user's path - not the probe calling closeTab/reopen. */
function probeReopen(done) {
  const http = require('node:http');
  const pages = { '/alpha.html': 'Alpha Report', '/beta.html': 'Beta Notes', '/gamma.html': 'Gamma Sheet' };
  const srv = http.createServer(function (req, res) {
    const name = pages[req.url.split('?')[0]] || 'Untitled';
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
    res.end('<!doctype html><meta charset="utf-8"><title>' + name + '</title><h1>' + name + '</h1>');
  });
  const out = { steps: {} };
  const fail = function (e) {
    try { srv.close(); } catch (err) { }
    out.error = String((e && e.message) || e);
    done(out);
  };
  const run = function (js) { return win.webContents.executeJavaScript(js); };
  const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  /* read the shell's own state and the strip it painted */
  const snap = '(function(){var s=window.__InfinityShell;var st=s.state||{};' +
    'var tabs=(st.tabs||[]).map(function(t){return {id:t.id,url:t.url,title:t.title,kind:t.kind};});' +
    'var nodes=document.querySelectorAll("#tabs .tab");' +
    'var closeBtns=document.querySelectorAll("#tabs .tab .tab-close");' +
    'var toastEl=document.querySelector(".toast");' +
    'return {tabs:tabs,count:tabs.length,nodes:nodes.length,closeBtns:closeBtns.length,' +
    'activeId:st.activeTab||"",closed:(s.closed.list()||[]).map(function(c){return c.url;}),' +
    'closedMax:s.closed.max,toast:toastEl?String(toastEl.textContent||"").trim():""};})()';
  /* press the strip's close button on the tab whose URL contains the given path */
  const closeByUrl = function (suffix) {
    return '(function(){var s=window.__InfinityShell;var st=s.state||{};' +
      'var t=(st.tabs||[]).filter(function(x){return String(x.url||"").indexOf(' + JSON.stringify(suffix) + ') >= 0;})[0];' +
      'if(!t){return "no-such-tab";}' +
      'var el=document.querySelector("#tabs .tab[data-tab-id=\\"" + t.id + "\\"]");' +
      'if(!el){return "no-tab-node";}' +
      'var b=el.querySelector(".tab-close");if(!b){return "no-close-button";}' +
      'b.click();return "ok";})()';
  };
  const pressReopenKey = '(function(){var ev=new KeyboardEvent("keydown",{key:"T",ctrlKey:true,shiftKey:true,bubbles:true,cancelable:true});' +
    'document.dispatchEvent(ev);return ev.defaultPrevented;})()';
  const clickMenuRow = '(function(){var b=document.querySelector("[data-action=\\"reopen-tab\\"]");' +
    'if(!b){return "no-menu-row";}' +
    'var m=document.getElementById("btn-menu");if(m){m.click();}' +
    'b.click();return "ok";})()';
  srv.on('error', fail);
  srv.listen(0, '127.0.0.1', function () {
    const base = 'http://127.0.0.1:' + srv.address().port;
    out.base = base;
    run(snap)
      .then(function (v) { out.steps.initial = { count: v.count, closed: v.closed, max: v.closedMax }; return run('window.__InfinityShell.open(' + JSON.stringify(base + '/alpha.html') + ',"newTab"); true'); })
      .then(function () { return sleep(900); })
      .then(function () { return run('window.__InfinityShell.open(' + JSON.stringify(base + '/beta.html') + ',"newTab"); true'); })
      .then(function () { return sleep(900); })
      .then(function () { return run('window.__InfinityShell.open(' + JSON.stringify(base + '/gamma.html') + ',"newTab"); true'); })
      .then(function () { return sleep(900); })
      .then(function () { return run(snap); })
      .then(function (v) { out.steps.opened = { count: v.count, nodes: v.nodes, urls: v.tabs.map(function (t) { return t.url; }) };
        return run(closeByUrl('/gamma.html')); })
      .then(function (r) { out.steps.closedGamma = r; return sleep(500); })
      .then(function () { return run(snap); })
      .then(function (v) { out.steps.afterFirstClose = { count: v.count, nodes: v.nodes, closed: v.closed };
        return run(closeByUrl('/beta.html')); })
      .then(function (r) { out.steps.closedBeta = r; return sleep(500); })
      .then(function () { return run(snap); })
      .then(function (v) { out.steps.afterSecondClose = { count: v.count, closed: v.closed };
        return run(pressReopenKey); })
      .then(function (prevented) { out.steps.keyPrevented = prevented; return sleep(1000); })
      .then(function () { return run(snap); })
      .then(function (v) { out.steps.reopenedFirst = { count: v.count, nodes: v.nodes, urls: v.tabs.map(function (t) { return t.url; }),
        activeUrl: (v.tabs.filter(function (t) { return t.id === v.activeId; })[0] || {}).url || '',
        activeTitle: (v.tabs.filter(function (t) { return t.id === v.activeId; })[0] || {}).title || '',
        closed: v.closed, toast: v.toast };
        return run(pressReopenKey); })
      .then(function () { return sleep(1000); })
      .then(function () { return run(snap); })
      .then(function (v) { out.steps.reopenedSecond = { count: v.count, urls: v.tabs.map(function (t) { return t.url; }), closed: v.closed, toast: v.toast };
        return run(closeByUrl('/alpha.html')); })
      .then(function (r) { out.steps.closedAlpha = r; return sleep(500); })
      .then(function () { return run(snap); })
      .then(function (v) { out.steps.beforeMenu = { count: v.count, closed: v.closed }; return run(clickMenuRow); })
      .then(function (r) { out.steps.menuClicked = r; return sleep(1000); })
      .then(function () { return run(snap); })
      .then(function (v) { out.steps.reopenedByMenu = { count: v.count, urls: v.tabs.map(function (t) { return t.url; }), closed: v.closed };
        return run(pressReopenKey); })
      .then(function () { return sleep(600); })
      .then(function () { return run(snap); })
      .then(function (v) { out.steps.emptyStack = { count: v.count, closed: v.closed, toast: v.toast };
        /* cap: thirteen cheap internal tabs, closed one by one, must leave 12 */
        return run('(function(){var s=window.__InfinityShell;for(var i=0;i<13;i++){s.open("about:home","newTab");}return s.state.tabs.length;})()'); })
      .then(function () { return sleep(1200); })
      .then(function () { return run('(function(){var s=window.__InfinityShell;var ids=s.state.tabs.filter(function(t){return t.url==="about:home";}).map(function(t){return t.id;});' +
        'var n=0;for(var i=0;i<ids.length;i++){var el=document.querySelector("#tabs .tab[data-tab-id=\\"" + ids[i] + "\\"]");' +
        'if(!el){continue;}var b=el.querySelector(".tab-close");if(!b){continue;}b.click();n++;}return {clicked:n,ids:ids.length};})()'); })
      .then(function (r) { out.steps.capClosed = r; return sleep(900); })
      .then(function () { return run(snap); })
      .then(function (v) { out.steps.capped = { closed: v.closed.length, max: v.closedMax, count: v.count }; try { srv.close(); } catch (e) { } done(out); })
      .catch(fail);
  });
}

