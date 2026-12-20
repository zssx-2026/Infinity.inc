/* =====================================================================
 * InfinityViewer shell part: anim
 *
 * Split out of assets/js/shell.js so the window can paint without
 * parsing every feature at startup. shell.js publishes window.__InfinityShellCore
 * before any part loads; the bindings below give the moved code the same
 * local names it had inside the core closure, so its body is unchanged.
 * ===================================================================== */
(function () {
  "use strict";
  var api = window.__InfinityShellCore;
  if (!api || !api.parts) { throw new Error("shell part 'anim' loaded before the core"); }
  var $ = api.$;
  var $all = api.$all;
  var esc = api.esc;
  var state = api.state;
  var els = api.els;
  var newTab = api.newTab;
  var closeTab = api.closeTab;
  var showTab = api.showTab;
  var TabAnim = api.TabAnim;
  var renderTabs = api.renderTabs;
  var boot = api.boot;
  /* ------------------------------------------------------------------ *
   * ?anim-demo=1 - automatic loop over the tab animations
   *   phases: newtab -> close -> switch -> drag  (repeats)
   *   ?anim-demo=1&freeze=1&phase=newtab&at=120   freeze mid-animation
   *   #animProbe (hidden <pre>) carries the computed-state JSON evidence
   * ------------------------------------------------------------------ */
  var ANIM_PHASES = ["newtab", "close", "switch", "drag"];
  var ANIM_PHASE_MS = { newtab: 1600, close: 1400, switch: 1300, drag: 1700 };
  var ANIM_PHASE_LABEL = {
    newtab: "enter  260ms cubic-bezier(.16,1,.3,1)   width expand + fade-in",
    close: "exit   200ms cubic-bezier(.55,.06,.68,.19) collapse + fade-out (.tab.flip 240ms)",
    switch: "switch 220ms cubic-bezier(.2,.9,.3,1)   sliding indicator + highlight",
    drag: "drag   380ms cubic-bezier(.18,1.42,.42,1) lift + reorder FLIP 240ms + rebound"
  };
  var ANIM_SEED = ["about:home", "inc://cloud", "inc://toolbox", "inc://files"];
  var animDemo = { on: false, cycle: 0, index: 0, timer: null, frozen: false };

  function animHud() {
    var hud = document.getElementById("animHud");
    if (!hud) {
      hud = document.createElement("div");
      hud.id = "animHud";
      hud.className = "anim-hud";
      document.body.appendChild(hud);
    }
    return hud;
  }
  function updateAnimHud(phase) {
    var hud = animHud();
    var frozen = document.documentElement.getAttribute("data-anim-frozen");
    var idx = state.tabs.findIndex(function (x) { return x.id === state.activeTab; }) + 1;
    hud.innerHTML =
      '<span class="hud-title">ANIM DEMO &middot; ?anim-demo=1</span>' +
      '<span class="hud-sub">phase ' + esc(phase) + ' &middot; loop #' + (animDemo.cycle + 1) +
        ' &middot; active tab ' + idx + "/" + state.tabs.length + "</span>" +
      '<span class="hud-sub">' + esc(ANIM_PHASE_LABEL[phase] || "") + "</span>" +
      (frozen ? '<span class="hud-frozen">FROZEN @ ' + esc(frozen) + 'ms &middot; animations paused (WAAPI)</span>' : "");
  }

  function demoSeed() {
    state.tabs.slice().forEach(function (tb) { if (tb.view && tb.view.parentNode) { tb.view.parentNode.removeChild(tb.view); } });
    state.tabs = [];
    $all(".tab", els.tabs).forEach(function (n) { if (n.parentNode) { n.parentNode.removeChild(n); } });
    ANIM_SEED.forEach(function (u) { newTab(u, { activate: false, instant: true }); });
    state.activeTab = state.tabs[1] ? state.tabs[1].id : state.tabs[0].id;
    showTab(state.activeTab);
    renderTabs({ instant: true });
  }

  function demoDrag() {
    if (state.tabs.length < 4) { newTab("inc://files", { activate: false, instant: true }); }
    var from = Math.min(1, state.tabs.length - 2);
    var moving = state.tabs[from];
    var node = moving ? TabAnim.nodeFor(moving.id) : null;
    if (!node) { return; }
    var prevRects = TabAnim.measure();
    var arr = state.tabs.filter(function (x) { return x.id !== moving.id; });
    arr.splice(Math.min(from + 2, arr.length), 0, moving);
    state.tabs = arr;
    node.classList.add("dragging");
    els.tabs.classList.add("tab-dragging");
    node.style.transition = "none";
    node.style.transform = "translate3d(26px,-5px,0) scale(1.03)";
    renderTabs({ prevRects: prevRects });
    window.setTimeout(function () {
      node.style.transition = "";
      node.style.transform = "";
      node.classList.remove("dragging");
      els.tabs.classList.remove("tab-dragging");
      node.classList.add("settle");
      window.setTimeout(function () { node.classList.remove("settle"); }, 430);
      TabAnim.updateIndicator(state.activeTab);
    }, 320);
  }

  function demoPhase(name) {
    if (ANIM_PHASES.indexOf(name) < 0) { return; }
    document.documentElement.dataset.animPhase = name;
    document.documentElement.dataset.animCycle = String(animDemo.cycle);
    updateAnimHud(name);
    if (name === "newtab") {
      var pool = ["about:home", "inc://toolbox", "inc://cloud", "inc://files"];
      newTab(pool[animDemo.index % pool.length]);
    } else if (name === "close") {
      if (state.tabs.length < 3) { newTab("inc://cloud", { activate: false, instant: true }); }
      var victim = null;
      for (var i = 0; i < state.tabs.length && !victim; i++) {
        if (state.tabs[i].id !== state.activeTab) { victim = state.tabs[i]; }
      }
      if (victim) { closeTab(victim.id); }
    } else if (name === "switch") {
      var cur = state.tabs.findIndex(function (x) { return x.id === state.activeTab; });
      var next = state.tabs[(cur + 1) % state.tabs.length];
      if (next && next.id !== state.activeTab) { showTab(next.id); }
    } else if (name === "drag") {
      demoDrag();
    }
  }

  function animStep() {
    var name = ANIM_PHASES[animDemo.index % ANIM_PHASES.length];
    animDemo.index += 1;
    if (animDemo.index % ANIM_PHASES.length === 1 && animDemo.index > 1) { animDemo.cycle += 1; }
    demoPhase(name);
    animDemo.timer = window.setTimeout(animStep, ANIM_PHASE_MS[name]);
  }

  /* Machine-readable state dump: #animProbe stays hidden, --dump-dom reads it. */
  function writeAnimProbe() {
    var probe = document.getElementById("animProbe");
    if (!probe) {
      probe = document.createElement("pre");
      probe.id = "animProbe";
      probe.hidden = true;
      document.body.appendChild(probe);
    }
    var tabs = $all(".tab", els.tabs).map(function (n) {
      var rect = n.getBoundingClientRect();
      var cs = window.getComputedStyle(n);
      return {
        id: n.dataset.tabId, title: (n.querySelector(".tab-title") || {}).textContent || "",
        cls: n.className, active: n.classList.contains("active"),
        x: Math.round(rect.left), w: Math.round(rect.width), h: Math.round(rect.height),
        opacity: cs.opacity, transform: cs.transform,
        animation: cs.animationName + " " + cs.animationDuration + " " + cs.animationTimingFunction,
        transition: cs.transitionProperty + " " + cs.transitionDuration
      };
    });
    var ind = document.getElementById("tabIndicator");
    var ics = ind ? window.getComputedStyle(ind) : null;
    var anims = [];
    try {
      anims = document.getAnimations().map(function (a) {
        var d = 0;
        try { d = Math.round(a.effect.getComputedTiming().duration || 0); } catch (e) { /* ignore */ }
        return (a.animationName || a.transitionProperty || "?") + " " + Math.round(a.currentTime || 0) + "/" + d + " " + a.playState;
      });
    } catch (e) { anims = [String(e)]; }
    probe.textContent = JSON.stringify({
      phase: document.documentElement.dataset.animPhase || null,
      cycle: document.documentElement.dataset.animCycle || null,
      frozenAt: document.documentElement.getAttribute("data-anim-frozen"),
      pausedAnimations: document.documentElement.getAttribute("data-anim-count"),
      animations: anims,
      indicator: ind ? { x: ind.dataset.x, width: ics.width, transform: ics.transform, transitionDuration: ics.transitionDuration } : null,
      tabs: tabs,
      bootError: document.documentElement.getAttribute("data-boot-error") || null,
      jsError: document.documentElement.getAttribute("data-js-error") || null
    });
  }

  function freezeAnim(at) {
    animDemo.frozen = true;
    var apply = function () {
      var n = 0;
      try {
        document.getAnimations().forEach(function (a) {
          try {
            a.pause();
            var d = 1e6;
            try { d = a.effect.getComputedTiming().duration || 1e6; } catch (e2) { /* ignore */ }
            a.currentTime = Math.min(at, d);
            n += 1;
          } catch (e3) { /* ignore */ }
        });
      } catch (e) { /* ignore */ }
      document.documentElement.setAttribute("data-anim-frozen", String(at));
      document.documentElement.setAttribute("data-anim-count", String(n));
      updateAnimHud(document.documentElement.dataset.animPhase);
      window.setTimeout(writeAnimProbe, 40);
    };
    window.requestAnimationFrame(function () { window.requestAnimationFrame(apply); });
  }

  function startAnimDemo(q) {
    animDemo.on = true;
    demoSeed();
    var phase = q.get("phase");
    var valid = phase && ANIM_PHASES.indexOf(phase) >= 0;
    if (valid) { demoPhase(phase); animDemo.index = ANIM_PHASES.indexOf(phase) + 1; }
    else { demoPhase(ANIM_PHASES[0]); animDemo.index = 1; }
    if (q.get("freeze") === "1") { freezeAnim(parseInt(q.get("at") || "130", 10) || 130); return; }
    animDemo.timer = window.setTimeout(animStep, ANIM_PHASE_MS[ANIM_PHASES[(animDemo.index - 1 + ANIM_PHASES.length) % ANIM_PHASES.length]]);
  }

  api.parts.anim = { ANIM_PHASES: ANIM_PHASES, animDemo: animDemo, demoPhase: demoPhase, animStep: animStep,
    startAnimDemo: startAnimDemo, writeAnimProbe: writeAnimProbe, freezeAnim: freezeAnim };
})();
