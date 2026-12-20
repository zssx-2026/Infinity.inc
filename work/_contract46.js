/* --- 46. a closed tab can be reopened, in the order it was closed ---
 * Ctrl+Shift+T used to do nothing: the close button threw the URL away. The
 * shell now keeps a bounded stack, the shortcut and the menu row both drain it,
 * and an empty stack says so instead of silently doing nothing. work/probe-reopen.ps1
 * closes through the strip's own button and reopens through the key, so what is
 * pinned here is the wiring the user actually touches. */
const reopenPs1 = read('work/probe-reopen.ps1');
ok(uiJs.indexOf('var closedStack = [];') >= 0, 'the shell keeps a stack of closed tabs');
ok(uiJs.indexOf('var CLOSED_MAX = 12;') >= 0, 'the stack is bounded');
ok(uiJs.indexOf('closedStack.push({ url: tab.url, title: tab.title });') >= 0, 'closing a tab remembers where it pointed');
ok(uiJs.indexOf('if (closedStack.length > CLOSED_MAX) { closedStack.shift(); }') >= 0, 'the oldest entry falls off the stack');
ok(uiJs.indexOf('if (tab.kind !== "doc") {') >= 0, 'a document tab is not remembered as a web tab');
ok(uiJs.indexOf('function reopenClosedTab() {') >= 0, 'there is one function that reopens');
ok(uiJs.indexOf('var last = closedStack.pop();') >= 0, 'reopening takes the most recently closed tab');
ok(uiJs.indexOf('if (!last) { toast(t("tab.noClosed")); return null; }') >= 0, 'an empty stack says so');
ok(uiJs.indexOf('var tb = openUrl(last.url, "newTab");') >= 0, 'the tab comes back through the normal open path');
ok(uiJs.indexOf('if (last.title) { tb.title = last.title; }') >= 0, 'the restored tab keeps its title');
ok(uiJs.indexOf('toast(t("tab.reopened", { title: last.title || last.url }));') >= 0, 'reopening confirms which tab came back');
ok(uiJs.indexOf('if (ctrl && e.shiftKey && (key === "T" || key === "t")) { e.preventDefault(); reopenClosedTab(); return; }') >= 0, 'the advertised key is wired');
ok(uiJs.indexOf('case "reopen-tab": toggleMenu(false); reopenClosedTab(); break;') >= 0, 'the menu row is wired');
ok(uiJs.indexOf('reopen: reopenClosedTab,') >= 0, 'the probe can reach the same function the key calls');
ok(uiJs.indexOf('closed: { list: function () { return closedStack.slice(); }, max: CLOSED_MAX },') >= 0, 'the probe reads the stack without mutating it');
ok(read('work/webview2/ui/index.html').indexOf('data-action="reopen-tab"') >= 0, 'the menu shows the row');
ok(i18n.indexOf('"menu.reopenTab": "重新打开关闭的标签页"') >= 0 && i18n.indexOf('"menu.reopenTab": "Reopen closed tab"') >= 0, 'the menu row is labelled in both languages');
ok(i18n.indexOf('"tab.reopened": "已重新打开：{title}"') >= 0 && i18n.indexOf('"tab.reopened": "Reopened: {title}"') >= 0, 'the confirmation is translated');
ok(i18n.indexOf('"tab.noClosed": "没有可重新打开的标签页"') >= 0 && i18n.indexOf('"tab.noClosed": "No closed tab to reopen"') >= 0, 'the empty-stack message is translated');
ok(main.indexOf('function probeReopen(done)') >= 0, 'the probe exists');
ok(main.indexOf('process.env.INFINITY_SHELL_PROBE_REOPEN') >= 0, 'the probe is opt-in');
ok(main.indexOf('info.reopenProbe = state;') >= 0, 'the probe reports under its own key');
ok(main.indexOf('"#tabs .tab[data-tab-id=') >= 0, 'the probe finds the tab node the strip painted');
ok(main.indexOf('var b=el.querySelector(".tab-close");if(!b){return "no-close-button";}') >= 0, 'the probe presses the strip close button');
ok(main.indexOf('new KeyboardEvent("keydown",{key:"T",ctrlKey:true,shiftKey:true') >= 0, 'the probe presses the advertised key');
ok(main.indexOf('const clickMenuRow') >= 0, 'the probe also walks the menu row');
ok(main.indexOf('for(var i=0;i<13;i++){s.open("about:home","newTab");}') >= 0, 'the probe overfills the stack to test the cap');
ok(reopenPs1.indexOf('REOPEN-PASS') >= 0, 'the script has a PASS verdict line');
ok(reopenPs1.indexOf('most-recent-closed-first') >= 0, 'the script asserts the most recently closed tab comes back first');
ok(reopenPs1.indexOf('empty-stack-says-empty') >= 0, 'the script asserts the empty-stack message');
ok(reopenPs1.indexOf('($cd.closed -eq 12 -and $cd.max -eq 12)') >= 0, 'the script asserts the cap holds at twelve');
ok(reopenPs1.indexOf('probe-reopen-profile') >= 0, 'the script runs on a clean profile');

