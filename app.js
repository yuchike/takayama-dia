// 高山鐵道 ダイヤ 本体。文字は必ず textContent / テキストノードで入れる (innerHTML は使わない)。
(function () {
  "use strict";
  var LINES = window.DIA_LINES, C = window.DiaCalc;
  var NS = "http://www.w3.org/2000/svg";

  // ---------- 小道具 ----------
  function h(tag, props) {
    var e = document.createElement(tag);
    applyProps(e, props);
    for (var i = 2; i < arguments.length; i++) addKids(e, arguments[i]);
    return e;
  }
  function sv(tag, props) {
    var e = document.createElementNS(NS, tag);
    if (props) Object.keys(props).forEach(function (k) {
      if (k === "text") e.textContent = props[k];
      else if (k.slice(0, 2) === "on") e.addEventListener(k.slice(2), props[k]);
      else if (k === "class") e.setAttribute("class", props[k]);
      else e.setAttribute(k, props[k]);
    });
    for (var i = 2; i < arguments.length; i++) addKids(e, arguments[i]);
    return e;
  }
  function applyProps(e, props) {
    if (!props) return;
    Object.keys(props).forEach(function (k) {
      var v = props[k];
      if (v == null || v === false) return;
      if (k === "class") e.className = v;
      else if (k === "text") e.textContent = v;
      else if (k === "style") e.setAttribute("style", v);
      else if (k.slice(0, 2) === "on") e.addEventListener(k.slice(2), v);
      else if (k === "value" || k === "checked" || k === "disabled" || k === "selected") e[k] = v;
      else e.setAttribute(k, v === true ? "" : v);
    });
  }
  function addKids(e, k) {
    if (k == null || k === false) return;
    if (Array.isArray(k)) { k.forEach(function (x) { addKids(e, x); }); return; }
    if (typeof k === "string" || typeof k === "number") e.appendChild(document.createTextNode(String(k)));
    else e.appendChild(k);
  }
  function clear(e) { while (e.firstChild) e.removeChild(e.firstChild); }
  function rid(p) { return p + "_" + Math.random().toString(36).slice(2, 10); }
  function todayJst() { return new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10); }
  function toast(msg) {
    var t = h("div", { class: "toast", text: msg });
    document.body.appendChild(t);
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 3200);
  }
  function typeChip(type) {
    return h("span", { class: "chip", style: "background:" + (LINES.types[type] || "#666"), text: type });
  }
  function dirLabel(line, dir) {
    var a = line.st[0], b = line.st[line.st.length - 1];
    return dir === "up" ? b + "→" + a : a + "→" + b;
  }
  function option(value, label, sel) { return h("option", { value: value, text: label, selected: sel }); }
  function opts(list, cur) { return list.map(function (v) { return option(v, v, v === cur); }); }
  function fixColor(c) { return /^#[0-9a-fA-F]{3,8}$/.test(c) ? c : "#666"; }

  // ---------- 状態 ----------
  var state = {
    session: localStorage.getItem("diaSession") || "",
    user: null, tab: "list", dias: [], activeId: null,
    dia: null, baseUpdatedAt: null, dirty: false,
    editId: null, shiftAfter: true, conflictMsg: null,
    graph: { line: "T", pph: null, sel: null },
    sendResults: null, needLogin: false, mock: false, fix: null
  };
  var view, tabsEl, saveBar;
  var liveTimer = null;

  // ---------- API ----------
  function api(path, o) {
    o = o || {};
    var headers = { "Content-Type": "application/json" };
    if (state.session) headers["Authorization"] = "Bearer " + state.session;
    return fetch((window.DIA_API || "") + "/api/dia/" + path, {
      method: o.method || "GET", headers: headers,
      body: o.body ? JSON.stringify(o.body) : undefined
    }).then(function (r) {
      return r.json().catch(function () { return { ok: false, message: "サーバーの返事が読めませんでした" }; })
        .then(function (j) { j._status = r.status; if (r.status === 401) { state.needLogin = true; } return j; });
    });
  }

  // ---------- 起動 ----------
  function boot() {
    view = document.getElementById("view");
    tabsEl = document.getElementById("tabs");
    saveBar = document.getElementById("savebar");
    document.getElementById("saveBtn").addEventListener("click", save);
    window.addEventListener("beforeunload", function (e) { if (state.dirty) { e.preventDefault(); e.returnValue = ""; } });
    document.addEventListener("keydown", function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key === "s") { e.preventDefault(); if (state.dirty) save(); }
      // 元に戻す / やり直す (文字を打っている欄の中では、その欄のふつうの動きに任せる)
      var tg = e.target && e.target.tagName;
      if (tg === "INPUT" || tg === "TEXTAREA" || tg === "SELECT") return;
      var k = (e.key || "").toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === "z" && !e.shiftKey) { e.preventDefault(); undoRedo(-1); }
      else if ((e.ctrlKey || e.metaKey) && (k === "y" || (k === "z" && e.shiftKey))) { e.preventDefault(); undoRedo(1); }
    });
    var q = new URLSearchParams(location.search);
    var p = Promise.resolve();
    if (q.get("code")) {
      p = api("login", { method: "POST", body: { code: q.get("code") } }).then(function (r) {
        if (r.ok) { state.session = r.session; localStorage.setItem("diaSession", r.session); state.needLogin = false; }
        history.replaceState(null, "", location.pathname);
      });
    }
    p.then(function () { return api("me"); }).then(function (r) {
      if (!r.ok) { state.needLogin = true; renderTabs(); renderLogin(); return; }
      state.user = r.user;
      document.getElementById("who").textContent = r.user.name + " でログイン中";
      return loadList().then(function () { setTab("list"); });
    });
  }
  function renderLogin() {
    clear(view);
    view.appendChild(h("div", { class: "panel" },
      h("h2", { text: "ログインが必要です" }),
      h("p", { text: "Discordで /dia と打って、出たリンクから開き直してください。" })));
  }
  function loadList() {
    return api("dias").then(function (r) {
      if (r.ok) { state.dias = r.dias; state.activeId = r.activeId; }
      return r;
    });
  }

  // ---------- タブ ----------
  var TABS = [["list", "ダイヤ一覧"], ["trains", "列車"], ["graph", "ダイヤグラム"], ["unyo", "運用"], ["live", "運輸司令"]];
  function renderTabs() {
    clear(tabsEl);
    TABS.forEach(function (t) {
      tabsEl.appendChild(h("button", {
        class: "tabbtn" + (state.tab === t[0] ? " on" : ""), type: "button", text: t[1],
        onclick: function () { setTab(t[0]); }
      }));
    });
    if (state.dia && (hist.undo.length || hist.redo.length)) {
      tabsEl.appendChild(h("button", { class: "tabbtn undo", type: "button", text: "↶ 元に戻す", title: "Ctrl+Z", disabled: !hist.undo.length, onclick: function () { undoRedo(-1); } }));
      tabsEl.appendChild(h("button", { class: "tabbtn undo", type: "button", text: "↷ やり直す", title: "Ctrl+Y", disabled: !hist.redo.length, onclick: function () { undoRedo(1); } }));
    }
    saveBar.className = state.dirty ? "on" : "";
    document.title = (state.dirty ? "● " : "") + "高山鐵道 ダイヤ";
  }
  function setTab(t) {
    if (liveTimer) { clearInterval(liveTimer); liveTimer = null; }
    state.tab = t;
    rerender();
  }
  function rerender() {
    renderTabs();
    if (state.needLogin) { renderLogin(); return; }
    clear(view);
    if (state.conflictMsg) view.appendChild(conflictBanner());
    var f = { list: renderList, trains: renderTrains, graph: renderGraph, unyo: renderUnyo, live: renderLive }[state.tab];
    if (state.tab !== "list" && state.tab !== "live" && !state.dia) {
      view.appendChild(h("div", { class: "panel" }, h("p", { text: "まず「ダイヤ一覧」でダイヤを開いてください。" }),
        h("button", { class: "primary", type: "button", text: "ダイヤ一覧へ", onclick: function () { setTab("list"); } })));
      return;
    }
    f();
  }
  // ---- 元に戻す / やり直す ----
  // 変更のたびに、変える前のダイヤを覚えておく (50回分)。保存したら、そこより前には戻らない
  // (保存でスタフの鍵などが決まるので、保存前の形に戻すと送ったスタフが開けなくなるため)
  var hist = { undo: [], redo: [], snap: null };
  function resetHist() { hist.undo = []; hist.redo = []; hist.snap = state.dia ? JSON.stringify(state.dia) : null; }
  function markDirty() {
    var cur = state.dia ? JSON.stringify(state.dia) : null;
    if (hist.snap != null && cur !== hist.snap) {
      hist.undo.push(hist.snap);
      if (hist.undo.length > 50) hist.undo.shift();
      hist.redo = [];
    }
    hist.snap = cur;
    state.dirty = true; state.fix = null; renderTabs();
  }
  function undoRedo(dir) {
    var from = dir < 0 ? hist.undo : hist.redo, to = dir < 0 ? hist.redo : hist.undo;
    if (!state.dia || !from.length) return;
    to.push(JSON.stringify(state.dia));
    var s = from.pop();
    state.dia = JSON.parse(s); hist.snap = s;
    state.dirty = true; state.fix = null; state.graph.sel = null;
    if (state.editId && !trainById(state.editId)) state.editId = null;
    toast(dir < 0 ? "元に戻しました" : "やり直しました");
    rerender();
  }
  function conflictBanner() {
    return h("div", { class: "notice bad" },
      h("div", { text: state.conflictMsg.message }),
      h("button", { type: "button", class: "small", text: "最新を読み込み直す (自分の変更は消えます)", onclick: function () {
        if (!confirm("自分の未保存の変更は消えます。いいですか?")) return;
        state.dia = state.conflictMsg.dia; state.baseUpdatedAt = state.dia.updatedAt;
        state.dirty = false; state.conflictMsg = null; resetHist(); rerender();
      } }));
  }
  function save() {
    if (!state.dia) return Promise.resolve(false);
    return api("dias/" + encodeURIComponent(state.dia.id), { method: "PUT", body: { dia: state.dia, baseUpdatedAt: state.baseUpdatedAt } }).then(function (r) {
      if (r.ok) {
        state.dia = r.dia; state.baseUpdatedAt = r.dia.updatedAt; state.dirty = false; state.conflictMsg = null; resetHist();
        toast("保存しました"); loadList().then(function () { if (state.tab === "list") rerender(); });
        rerender(); return true;
      }
      if (r._status === 409 && r.dia) { state.conflictMsg = { message: r.message || "ほかの人が先に保存しました", dia: r.dia }; rerender(); return false; }
      toast("保存できませんでした: " + (r.message || "")); return false;
    });
  }
  function openDia(id, then) {
    if (state.dirty && state.dia && state.dia.id !== id && !confirm("保存していない変更があります。捨てて開きますか?")) return;
    api("dias/" + encodeURIComponent(id)).then(function (r) {
      if (!r.ok) { toast(r.message || "開けませんでした"); return; }
      state.dia = r.dia; state.baseUpdatedAt = r.dia.updatedAt; state.dirty = false;
      state.editId = null; state.conflictMsg = null; state.graph.sel = null; state.sendResults = null; state.fix = null; if (auto) auto.result = null;
      resetHist(); shiftUi = null;
      setTab(then || "trains");
    });
  }

  // ---------- 1. ダイヤ一覧 ----------
  function renderList() {
    var nameIn = h("input", { type: "text", placeholder: "例: 12/13 夜の運行", size: 22 });
    var dateIn = h("input", { type: "date", value: todayJst() });
    var copySel = h("select", null, option("", "(空から作る)", true), state.dias.map(function (d) { return option(d.id, d.name + " をコピー"); }));
    view.appendChild(h("div", { class: "panel" }, h("h2", { text: "新しいダイヤを作る" }),
      h("label", { class: "f" }, "名前", nameIn), h("label", { class: "f" }, "日付", dateIn), h("label", { class: "f" }, "もとにする", copySel),
      h("div", null, h("button", { class: "primary", type: "button", text: "作る", onclick: function () {
        if (!nameIn.value.trim()) { toast("名前を入れてください"); return; }
        var body = { name: nameIn.value.trim(), date: dateIn.value };
        if (copySel.value) body.copyFrom = copySel.value;
        api("dias", { method: "POST", body: body }).then(function (r) {
          if (!r.ok) { toast(r.message || "作れませんでした"); return; }
          loadList().then(function () { openDia(r.dia.id); });
        });
      } }))));
    var rows = state.dias.map(function (d) {
      var isActive = d.id === state.activeId;
      return h("tr", null,
        h("td", null, d.name, isActive ? h("span", { class: "active-mark", text: "今の運行" }) : null),
        h("td", { text: d.date }), h("td", { text: d.trainCount + "本" }), h("td", { text: d.unyoCount + "運用" }),
        h("td", { class: "muted", text: (d.updatedBy || "") }),
        h("td", null, h("div", { class: "row" },
          h("button", { class: "small primary", type: "button", text: "開く", onclick: function () { openDia(d.id); } }),
          h("button", { class: "small", type: "button", text: "今の運行にする", disabled: isActive, onclick: function () {
            var warnTxt = "";
            if (state.dia && state.dia.id === d.id) {
              var issues = diaChecks(state.dia);
              if (issues.length) warnTxt = "\n\n⚠ 運行前チェックで気になる所があります:\n" + issues.map(function (x) { return "・" + x.text; }).join("\n") + "\n";
            }
            if (!confirm("「" + d.name + "」を今の運行にします。司令画面とゲームがこのダイヤを見ます。" + warnTxt)) return;
            api("dias/" + encodeURIComponent(d.id) + "/activate", { method: "POST", body: {} }).then(function (r) {
              if (r.ok) { state.activeId = d.id; toast("今の運行にしました"); rerender(); } else toast(r.message || "できませんでした");
            });
          } }),
          h("button", { class: "small", type: "button", text: "複製", onclick: function () {
            var nm = prompt("新しいダイヤの名前", d.name + " のコピー"); if (!nm) return;
            api("dias", { method: "POST", body: { name: nm, date: d.date, copyFrom: d.id } }).then(function (r) {
              if (!r.ok) { toast(r.message || "できませんでした"); return; }
              loadList().then(rerender);
            });
          } }),
          h("button", { class: "small danger", type: "button", text: "削除", onclick: function () {
            if (!confirm("「" + d.name + "」を削除します。元に戻せません。いいですか?")) return;
            api("dias/" + encodeURIComponent(d.id), { method: "DELETE" }).then(function (r) {
              if (!r.ok) { toast(r.message || "削除できませんでした"); return; }
              if (state.dia && state.dia.id === d.id) { state.dia = null; state.dirty = false; resetHist(); }
              loadList().then(rerender);
            });
          } }))));
    });
    view.appendChild(h("div", { class: "panel" }, h("h2", { text: "ダイヤ一覧" }),
      state.dias.length ? h("div", { class: "table-wrap" }, h("table", { class: "t" },
        h("tr", null, ["名前", "日付", "列車", "運用", "最後に保存した人", ""].map(function (x) { return h("th", { text: x }); })), rows))
        : h("p", { class: "muted", text: "まだダイヤがありません。上で作ってください。" }),
      state.dia ? h("p", { class: "muted", text: "いま開いている: " + state.dia.name }) : null));
  }

  // ---------- 2. 列車 ----------
  var form = null;
  function newForm() {
    return { no: "", line: "T", type: "普通", dir: "down", from: "", to: "", dep: "21:00:00", count: 3, interval: 10, step: 2, batch: false, open: false };
  }
  function fixForm(f) {
    var line = C.getLine(f.line);
    if (!line.types[f.type]) f.type = "普通";
    var stops = C.typeStops(f.line, f.type, f.dir);
    if (stops.indexOf(f.from) < 0 || stops.indexOf(f.from) === stops.length - 1) f.from = stops[0];
    var fi = stops.indexOf(f.from);
    if (stops.indexOf(f.to) <= fi) f.to = stops[stops.length - 1];
    return stops;
  }
  function trainsOfLine(lineId) {
    return state.dia.trains.filter(function (t) { return t.line === lineId; }).sort(function (a, b) {
      return (C.trainTimes(a).dep || 0) - (C.trainTimes(b).dep || 0);
    });
  }
  function trainById(id) { for (var i = 0; i < state.dia.trains.length; i++) if (state.dia.trains[i].id === id) return state.dia.trains[i]; return null; }
  function renderTrains() {
    if (!form) form = newForm();
    var box = h("div");
    view.appendChild(h("div", { class: "panel" }, h("h2", { text: "列車 (" + state.dia.name + " / " + state.dia.date + ")" }),
      h("div", { class: "row" },
        h("button", { class: "primary", type: "button", text: "列車を追加", onclick: function () { form.open = !(form.open && !form.batch); form.batch = false; rerender(); } }),
        h("button", { type: "button", text: "まとめて追加", onclick: function () { form.open = !(form.open && form.batch); form.batch = true; rerender(); } }),
        h("button", { type: "button", text: "自動で作る", onclick: function () { if (!auto) auto = newAuto(); auto.open = !auto.open; rerender(); } }),
        h("button", { type: "button", text: "時刻をまとめてずらす", disabled: !state.dia.trains.length, onclick: function () { shiftUi = shiftUi ? null : { line: "", after: "", min: 5 }; rerender(); } })),
      form.open ? buildForm() : null));
    if (shiftUi) view.appendChild(shiftPanel());
    if (auto && auto.open) view.appendChild(autoPanel());
    view.appendChild(fixPanel());
    LINES.lines.forEach(function (line) {
      var trs = trainsOfLine(line.id);
      if (!trs.length) return;
      view.appendChild(h("div", { class: "panel" }, h("h3", null, h("span", { class: "dot", style: "background:" + fixColor(line.color) }), line.name + " (" + trs.length + "本)"),
        h("div", { class: "table-wrap" }, h("table", { class: "t" },
          h("tr", null, ["番号", "種別", "向き", "始発→終着", "発", "着", ""].map(function (x) { return h("th", { text: x }); })),
          trs.map(function (t) {
            var tt = C.trainTimes(t);
            return h("tr", { class: "click", onclick: function () { state.editId = t.id; rerender(); } },
              h("td", { text: t.no }), h("td", null, typeChip(t.type)), h("td", { text: dirLabel(line, t.dir) }),
              h("td", { text: tt.from + "→" + tt.to }), h("td", { text: tt.dep != null ? C.formatTime(tt.dep) : "" }),
              h("td", { text: tt.arr != null ? C.formatTime(tt.arr) : "" }),
              h("td", null, h("button", { class: "small", type: "button", text: "開く" })));
          })))));
    });
    if (!state.dia.trains.length) view.appendChild(h("p", { class: "muted", text: "まだ列車がありません。「列車を追加」から入れてください。" }));
    if (state.editId && trainById(state.editId)) view.appendChild(buildEditor(trainById(state.editId)));
    void box;
  }
  // ---- 時刻をまとめてずらす (始まりが遅れた・早めたいとき) ----
  var shiftUi = null;
  // 対象の列車を選ぶ。直通の相手も一緒に動かさないとつながりが切れるので、入れる
  function shiftTargets(lineId, afterSec) {
    var all = state.dia.trains, sel = {};
    all.forEach(function (t) {
      if (lineId && t.line !== lineId) return;
      var dep = C.trainTimes(t).dep;
      if (afterSec != null && (dep == null || dep < afterSec)) return;
      sel[t.id] = true;
    });
    var more = true;
    while (more) {
      more = false;
      all.forEach(function (t) {
        if (sel[t.id]) return;
        if (all.some(function (s) { return sel[s.id] && (isThroughPair(s, t) || isThroughPair(t, s)); })) { sel[t.id] = true; more = true; }
      });
    }
    return all.filter(function (t) { return sel[t.id]; });
  }
  function shiftTrains(list, sec) {
    // まず全部計算して、0時〜23:59:59 からはみ出すなら何もしない
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var ns = [];
      for (var j = 0; j < list[i].stops.length; j++) {
        var s = list[i].stops[j].slice();
        for (var k = 1; k <= 2; k++) {
          var v = C.parseTime(s[k]);
          if (v == null) continue;      // 空欄・通過(レ)はそのまま
          v += sec;
          if (v < 0 || v > 86399) return { ok: false, train: list[i] };
          s[k] = C.formatTime(v);
        }
        ns.push(s);
      }
      out.push(ns);
    }
    list.forEach(function (t, i) { t.stops = out[i]; });
    return { ok: true };
  }
  function shiftPanel() {
    var u = shiftUi;
    var afterSec = u.after ? C.parseTime(u.after) : null;
    var targets = shiftTargets(u.line, afterSec);
    var min = Number(u.min) || 0;
    var lineSel = h("select", { onchange: function (e) { u.line = e.target.value; rerender(); } },
      option("", "すべての路線", !u.line), LINES.lines.map(function (l) { return option(l.id, l.name, u.line === l.id); }));
    var afterIn = h("input", { type: "time", step: 60, value: u.after ? hm(u.after) : "", onchange: function (e) { u.after = e.target.value ? e.target.value + ":00" : ""; rerender(); } });
    var minIn = h("input", { type: "number", value: String(u.min), step: 1, style: "width:6em", onchange: function (e) { u.min = e.target.value; rerender(); } });
    var through = targets.filter(function (t) { return u.line && t.line !== u.line; }).length;
    return h("div", { class: "panel" }, h("h3", { text: "時刻をまとめてずらす" }),
      h("p", { class: "muted", text: "始まりが遅れたときなどに、列車の時刻を同じだけ後ろ(または前)へ動かします。運用のつながりや交換の関係はそのまま残ります。" }),
      h("div", { class: "row" },
        h("label", { class: "f" }, "路線", lineSel),
        h("label", { class: "f" }, "この時刻より後に出る列車だけ (空なら全部)", h("span", { class: "row", style: "flex-wrap:nowrap" }, afterIn,
          u.after ? h("button", { class: "small", type: "button", text: "×", title: "時刻の指定を消す", onclick: function (e) { e.preventDefault(); u.after = ""; rerender(); } }) : null)),
        h("label", { class: "f" }, "何分ずらす (前へは -5 のようにマイナス)", minIn)),
      h("p", null, targets.length + "本の列車を " + (min > 0 ? min + "分おそく" : min < 0 ? (-min) + "分はやく" : "動かさない") + " します" +
        (through ? " (直通でつながっている" + through + "本も一緒に動かします)" : "")),
      h("div", { class: "row" },
        h("button", { class: "primary", type: "button", text: "ずらす", disabled: !targets.length || !min, onclick: function () {
          var r = shiftTrains(targets, Math.round(min * 60));
          if (!r.ok) { toast(r.train.no + "列車が 0時〜23時59分 からはみ出すので、ずらせません"); return; }
          markDirty(); shiftUi = null; toast(targets.length + "本ずらしました。保存すると確定します"); rerender();
        } }),
        h("button", { type: "button", text: "やめる", onclick: function () { shiftUi = null; rerender(); } })));
  }

  function buildForm() {
    var f = form, stops = fixForm(f), line = C.getLine(f.line);
    var preview = h("div");
    function reb() { rerender(); }
    function upd() { updatePreview(); }
    var fi = stops.indexOf(f.from);
    var el = h("div", { style: "margin-top:12px" },
      h("label", { class: "f" }, "列車番号", h("input", { type: "text", value: f.no, size: 8, oninput: function (e) { f.no = e.target.value; upd(); } })),
      h("label", { class: "f" }, "路線", h("select", { onchange: function (e) { f.line = e.target.value; reb(); } }, LINES.lines.map(function (l) { return option(l.id, l.name, l.id === f.line); }))),
      h("label", { class: "f" }, "種別", h("select", { onchange: function (e) { f.type = e.target.value; reb(); } }, opts(Object.keys(line.types), f.type))),
      h("label", { class: "f" }, "向き", h("select", { onchange: function (e) { f.dir = e.target.value; reb(); } }, option("down", dirLabel(line, "down"), f.dir === "down"), option("up", dirLabel(line, "up"), f.dir === "up"))),
      h("label", { class: "f" }, "始発駅", h("select", { onchange: function (e) { f.from = e.target.value; reb(); } }, opts(stops.slice(0, stops.length - 1), f.from))),
      h("label", { class: "f" }, "終着駅", h("select", { onchange: function (e) { f.to = e.target.value; upd(); } }, opts(stops.slice(fi + 1), f.to))),
      h("label", { class: "f" }, "始発の発車時刻", h("input", { class: "time", type: "text", value: f.dep, placeholder: "21:00:00", oninput: function (e) { f.dep = e.target.value; upd(); } })),
      f.batch ? h("span", null,
        h("label", { class: "f" }, "本数", h("input", { type: "number", min: 1, max: 100, value: f.count, style: "width:5em", oninput: function (e) { f.count = +e.target.value; upd(); } })),
        h("label", { class: "f" }, "間隔(分)", h("input", { type: "number", min: 1, value: f.interval, style: "width:5em", oninput: function (e) { f.interval = +e.target.value; upd(); } })),
        h("label", { class: "f" }, "番号の増え方", h("input", { type: "number", value: f.step, style: "width:5em", oninput: function (e) { f.step = +e.target.value; upd(); } }))) : null,
      preview,
      h("div", { class: "row" }, h("button", { class: "primary", type: "button", text: f.batch ? "まとめて追加する" : "追加する", onclick: doAdd }),
        h("button", { type: "button", text: "閉じる", onclick: function () { f.open = false; rerender(); } })));
    function plan() {
      var depS = C.parseTime(f.dep);
      if (depS == null) return { error: "発車時刻を 21:00:00 の形で入れてください" };
      var n = f.batch ? Math.max(1, Math.min(100, Math.floor(f.count) || 1)) : 1;
      var existing = {}; state.dia.trains.forEach(function (t) { existing[t.no] = true; });
      var out = [], no = f.no.trim();
      for (var k = 0; k < n; k++) {
        if (k > 0) { no = C.nextNumber(no, f.step); if (no == null) return { error: "番号の最後が数字でないと、まとめて作れません" }; }
        if (!no) return { error: "列車番号を入れてください" };
        if (existing[no]) return { error: "番号 " + no + " は、もうあります" };
        existing[no] = true;
        var s = C.computeStops(f.line, f.type, f.dir, f.from, f.to, depS + k * (f.interval || 0) * 60);
        if (!s) return { error: "この区間は計算できません" };
        out.push({ id: rid("t"), no: no, line: f.line, type: f.type, dir: f.dir, stops: s, note: "" });
      }
      return { trains: out };
    }
    function updatePreview() {
      clear(preview);
      var p = plan();
      if (p.error) { preview.appendChild(h("p", { class: "bad", text: p.error })); return; }
      var first = p.trains[0], last = p.trains[p.trains.length - 1];
      preview.appendChild(h("p", { class: "muted", text: "プレビュー: " + p.trains.length + "本 (" + first.no + (p.trains.length > 1 ? " 〜 " + last.no : "") + ")" }));
      preview.appendChild(stopsTable(first, true));
    }
    function doAdd() {
      var p = plan();
      if (p.error) { toast(p.error); return; }
      p.trains.forEach(function (t) { state.dia.trains.push(t); });
      state.editId = p.trains[0].id;
      markDirty(); toast(p.trains.length + "本 追加しました"); rerender();
    }
    setTimeout(updatePreview, 0);
    return h("div", null, el);
  }
  // ---------- 直通運転 ----------
  // 同じ列車番号で、終点の駅から別の路線へ続く列車 (足洗線・空港線との直通)
  function lastSt(t) { return t.stops[t.stops.length - 1][0]; }
  function isThroughPair(a, b) {
    return a.line !== b.line && a.no === b.no && lastSt(a) === b.stops[0][0];
  }
  function throughNext(t) {
    return state.dia.trains.filter(function (x) { return isThroughPair(t, x); })[0] || null;
  }
  function throughOptions(t) {
    var L = lastSt(t), out = [];
    LINES.lines.forEach(function (ln) {
      if (ln.id === t.line) return;
      var i = ln.st.indexOf(L);
      if (i < 0) return;
      var type = ln.types[t.type] ? t.type : "普通";
      if (i < ln.st.length - 1) out.push({ line: ln.id, dir: "down", to: ln.st[ln.st.length - 1], type: type, label: ln.name + "へ直通 (" + ln.st[ln.st.length - 1] + "行)" });
      if (i > 0) out.push({ line: ln.id, dir: "up", to: ln.st[0], type: type, label: ln.name + "へ直通 (" + ln.st[0] + "行)" });
    });
    return out;
  }
  function addThrough(t, o) {
    var last = t.stops[t.stops.length - 1];
    var arr = C.parseTime(last[1] || last[2]);
    if (arr == null) { toast("終点の着時刻がありません"); return; }
    var stops = C.computeStops(o.line, o.type, o.dir, lastSt(t), o.to, arr + LINES.dwell);
    if (!stops) { toast("この直通は作れませんでした"); return; }
    var nt = { id: "t_" + Math.random().toString(36).slice(2, 12), no: t.no, line: o.line, type: o.type, dir: o.dir, stops: stops, note: t.note || "" };
    state.dia.trains.push(nt);
    // 同じ運用の、この列車のすぐ後ろに入れる
    state.dia.unyo.forEach(function (u) {
      var k = u.trainIds.indexOf(t.id);
      if (k >= 0) u.trainIds.splice(k + 1, 0, nt.id);
    });
    markDirty(); toast("直通の列車を足しました (" + o.to + "行)"); rerender();
  }
  // 読み取り用の時刻表
  function stopsTable(t, compact) {
    var hasNote = t.stops.some(function (s) { return s[3]; });
    return h("div", { class: "table-wrap" }, h("table", { class: "t" },
      h("tr", null, (hasNote ? ["駅", "着", "発", "備考"] : ["駅", "着", "発"]).map(function (x) { return h("th", { text: x }); })),
      t.stops.map(function (s) {
        var pass = s[1] === "レ";
        return h("tr", { class: pass ? "pass" : "" }, h("td", { text: s[0] }), h("td", { class: "num", text: s[1] }), h("td", { class: "num", text: s[2] }),
          hasNote ? h("td", { text: s[3] || "" }) : null);
      })));
    void compact;
  }
  function buildEditor(t) {
    var line = C.getLine(t.line);
    var panel = h("div", { class: "panel", id: "editor" });
    panel.appendChild(h("h2", null, "列車 " + t.no + " を直す ", typeChip(t.type)));
    panel.appendChild(h("label", { class: "f" }, "列車番号", h("input", { type: "text", value: t.no, size: 8, onchange: function (e) {
      var v = e.target.value.trim();
      if (!v || state.dia.trains.some(function (x) { return x !== t && x.no === v && !isThroughPair(t, x) && !isThroughPair(x, t); })) { toast("番号が空か、もうあります"); e.target.value = t.no; return; }
      // 直通している列車も同じ番号に
      var nx = throughNext(t);
      t.no = v; if (nx) nx.no = v;
      markDirty(); rerender();
    } })));
    panel.appendChild(h("label", { class: "f" }, "メモ", h("input", { type: "text", value: t.note || "", size: 30, onchange: function (e) { t.note = e.target.value; markDirty(); } })));
    panel.appendChild(h("div", { class: "row", style: "margin-bottom:8px" },
      h("label", null, h("input", { type: "checkbox", checked: state.shiftAfter, onchange: function (e) { state.shiftAfter = e.target.checked; } }), " 後ろの駅も同じだけずらす")));
    var rows = t.stops.map(function (s, i) {
      var pass = s[1] === "レ", first = i === 0, last = i === t.stops.length - 1;
      var arrCell, depCell, dwellCell = h("td");
      function timeInput(col, field) {
        return h("input", { class: "time", type: "text", value: s[col], onchange: function (e) {
          var v = C.parseTime(e.target.value);
          if (v == null) { toast("時刻は 21:00:00 の形で入れてください"); e.target.value = s[col]; return; }
          t.stops = C.editStopTime(t.stops, i, field, v, state.shiftAfter);
          markDirty(); rerender();
        } });
      }
      arrCell = h("td", null, first ? "" : pass ? "レ" : timeInput(1, "arr"));
      depCell = h("td", null, last ? "" : timeInput(2, pass ? "dep" : "dep"));
      if (!first && !last && !pass) {
        var dw = C.parseTime(s[2]) - C.parseTime(s[1]);
        dwellCell = h("td", null, h("input", { type: "number", min: 0, value: dw, style: "width:5em", onchange: function (e) {
          var v = Math.max(0, Math.round(+e.target.value) || 0);
          t.stops = C.setDwell(t.stops, i, v); markDirty(); rerender();
        } }), " 秒");
      }
      var noteCell = h("td", null, h("input", { type: "text", class: "notein", maxlength: 30, size: 10, value: s[3] || "", placeholder: "京急・交代・待避など", onchange: function (e) {
        var v = e.target.value.trim().slice(0, 30);
        e.target.value = v;
        if (v) s[3] = v; else if (s[4]) s[3] = ""; else if (s.length > 3) s.length = 3;
        markDirty();
      } }));
      // 着く番線 (ゲームの自動進路がこの番線に分岐を切り替える)。空 = ゲームにおまかせ
      var nTr = LINES.tracks[s[0]] || 0;
      var trSel = h("select", { onchange: function (e) {
        var v = e.target.value;
        if (v) { if (s[3] == null) s[3] = ""; s[4] = v; }
        else if (s.length > 4) { s.length = 4; if (!s[3]) s.length = 3; }
        markDirty();
      } }, h("option", { value: "", text: "おまかせ" }));
      for (var k = 1; k <= nTr; k++) trSel.appendChild(h("option", { value: String(k), text: k + "番", selected: s[4] === String(k) }));
      var trackCell = h("td", null, nTr >= 2 ? trSel : h("span", { class: "muted", text: nTr === 1 ? "1番" : "—" }));
      return h("tr", { class: pass ? "pass" : "" }, h("td", { text: s[0] }), arrCell, depCell, dwellCell, trackCell, noteCell);
    });
    panel.appendChild(h("div", { class: "table-wrap" }, h("table", { class: "t" },
      h("tr", null, ["駅", "着", "発 / 通過", "停車時間", "番線", "備考"].map(function (x) { return h("th", { text: x }); })), rows)));
    panel.appendChild(h("p", { class: "muted", text: dirLabel(line, t.dir) + "。着や発を直すと、上のチェックしだいで後ろの駅もずれます。停車時間を変えると、その駅の発と後ろがずれます。" }));
    // 直通運転: 終点から別の路線へ、同じ列車番号のまま続ける
    var thr = throughOptions(t);
    var thrNext = throughNext(t);
    if (thrNext) panel.appendChild(h("p", { class: "muted", text: "この列車は " + thrNext.stops[0][0] + " から " + C.getLine(thrNext.line).name + " へ直通します (" + thrNext.stops[thrNext.stops.length - 1][0] + "行)。" }));
    else if (thr.length) panel.appendChild(h("div", { class: "row", style: "margin:6px 0" },
      h("span", { class: "muted", text: "直通運転: " }),
      thr.map(function (o) {
        return h("button", { type: "button", text: o.label, onclick: function () { addThrough(t, o); } });
      })));
    panel.appendChild(h("div", { class: "row" },
      h("button", { type: "button", text: "ダイヤグラムで見る", onclick: function () { state.graph.line = t.line; state.graph.sel = t.id; setTab("graph"); } }),
      h("button", { type: "button", text: "閉じる", onclick: function () { state.editId = null; rerender(); } }),
      h("button", { class: "danger", type: "button", text: "この列車を消す", onclick: function () {
        if (!confirm("列車 " + t.no + " を消します。運用からも外れます。")) return;
        state.dia.trains = state.dia.trains.filter(function (x) { return x !== t; });
        state.dia.unyo.forEach(function (u) { u.trainIds = u.trainIds.filter(function (id) { return id !== t.id; }); });
        state.editId = null; markDirty(); rerender();
      } })));
    setTimeout(function () { panel.scrollIntoView({ block: "nearest" }); }, 0);
    return panel;
  }

  // ---------- 自動で作る / 交換・退避を自動で入れる ----------
  var auto = null;
  function newAuto() {
    var shares = {}, pats = {}, use = {}, via = {};
    LINES.lines.forEach(function (l) {
      shares[l.id] = ""; pats[l.id] = {}; use[l.id] = true; via[l.id] = false;
      Object.keys(l.types).forEach(function (t) { pats[l.id][t] = t === "普通" || (l.id === "T" && t === "急行"); });
    });
    // 開始は、いまの日本時間の次の30分きざみ (16:42 → 17:00)。終了はその1時間30分後
    var nowJ = Math.floor((Date.now() / 1000 + 9 * 3600) % 86400);
    var st0 = Math.ceil(nowJ / 1800) * 1800 % 86400, en0 = Math.min(st0 + 5400, 86399);
    return { open: false, start: C.formatTime(st0), end: C.formatTime(en0), people: 6, shares: shares, pats: pats, use: use, via: via, mode: "replace", result: null };
  }
  // "17:00:00" ⇔ <input type="time"> の "17:00"
  function hm(t) { var s = C.parseTime(t); return s == null ? "" : C.formatTime(s).slice(0, 5); }
  function autoPanel() {
    var a = auto, resBox = h("div");
    var stS = C.parseTime(a.start), enS = C.parseTime(a.end), durMin = stS != null && enS != null ? Math.round((enS - stS) / 60) : null;
    function setDur(min) { var s = C.parseTime(a.start); if (s == null) return; a.end = C.formatTime(Math.min(s + min * 60, 86399)); a.result = null; rerender(); }
    function durText(m) { return m == null || m <= 0 ? "—" : (m >= 60 ? Math.floor(m / 60) + "時間" : "") + (m % 60 ? (m % 60) + "分" : ""); }
    var box = h("div", { class: "panel ag" },
      h("div", { class: "ag-head" }, h("h2", { text: "自動で作る" }),
        h("button", { class: "small", type: "button", text: "閉じる", onclick: function () { a.open = false; rerender(); } })),
      h("p", { class: "muted", text: "時間と人数を決めると、列車と運用を作ります。どの運用も車庫のある京堂から出て、最後は京堂へ帰ります。単線でぶつかる所には交換・退避を入れます。" }));

    // ① いつ・何人で
    var when = h("div", { class: "ag-sec" }, h("div", { class: "ag-step" }, h("span", { class: "ag-num", text: "1" }), "いつ・何人で"));
    when.appendChild(h("div", { class: "ag-when" },
      h("label", { class: "ag-field" }, h("span", { text: "開始" }),
        h("input", { type: "time", value: hm(a.start), onchange: function (e) {
          var keep = durMin > 0 ? durMin : 90;
          if (!e.target.value) return;
          a.start = e.target.value + ":00"; a.result = null; setDur(keep);
        } })),
      h("span", { class: "ag-arrow", text: "→" }),
      h("label", { class: "ag-field" }, h("span", { text: "終了" }),
        h("input", { type: "time", value: hm(a.end), onchange: function (e) { if (!e.target.value) return; a.end = e.target.value + ":00"; a.result = null; rerender(); } })),
      h("div", { class: "ag-dur" }, h("span", { class: "muted", text: "運行" }), h("b", { text: durText(durMin) })),
      h("label", { class: "ag-field" }, h("span", { text: "人数" }),
        h("div", { class: "stepper" },
          h("button", { type: "button", text: "−", onclick: function () { a.people = Math.max(1, (a.people | 0) - 1); a.result = null; rerender(); } }),
          h("input", { type: "number", min: 1, max: 60, value: a.people, onchange: function (e) { a.people = Math.max(1, Math.min(60, +e.target.value || 1)); a.result = null; rerender(); } }),
          h("button", { type: "button", text: "＋", onclick: function () { a.people = Math.min(60, (a.people | 0) + 1); a.result = null; rerender(); } })))));
    when.appendChild(h("div", { class: "ag-quick" },
      h("button", { type: "button", class: "pill", text: "今から", onclick: function () {
        var n = Math.floor((Date.now() / 1000 + 9 * 3600) % 86400), s = Math.ceil(n / 1800) * 1800 % 86400;
        a.start = C.formatTime(s); setDur(durMin > 0 ? durMin : 90);
      } }),
      [60, 90, 120, 180].map(function (m) {
        return h("button", { type: "button", class: "pill" + (durMin === m ? " on" : ""), text: durText(m), onclick: function () { setDur(m); } });
      })));
    box.appendChild(when);

    // ② 走らせる路線
    var linesSec = h("div", { class: "ag-sec" }, h("div", { class: "ag-step" }, h("span", { class: "ag-num", text: "2" }), "走らせる路線"));
    var grid = h("div", { class: "ag-lines" });
    LINES.lines.forEach(function (l) {
      var main = l.id === "T", on = !!a.use[l.id];
      var card = h("div", { class: "ag-line" + (on ? "" : " off"), style: "--lc:" + l.color });
      card.appendChild(h("div", { class: "ag-line-top" },
        h("span", { class: "ag-line-name", text: l.name }),
        h("span", { class: "muted ag-line-st", text: l.st[0] + " 〜 " + l.st[l.st.length - 1] }),
        main ? h("span", { class: "ag-always", text: "いつも走る" }) :
          h("label", { class: "switch" }, h("input", { type: "checkbox", checked: on, onchange: function (e) { a.use[l.id] = e.target.checked; a.result = null; rerender(); } }), h("span", { class: "sw" }))));
      if (on) {
        var types = h("div", { class: "ag-types" });
        Object.keys(l.types).forEach(function (t) {
          var sel = !!a.pats[l.id][t];
          types.appendChild(h("button", { type: "button", class: "tchip" + (sel ? " on" : ""), style: "--tc:" + (LINES.types[t] || "#888"), text: t,
            onclick: function () { a.pats[l.id][t] = !sel; a.result = null; rerender(); } }));
        });
        card.appendChild(types);
        card.appendChild(h("label", { class: "ag-share" }, "運用の数",
          h("input", { type: "number", min: 1, max: 60, placeholder: "自動", value: a.shares[l.id], onchange: function (e) { a.shares[l.id] = e.target.value; a.result = null; } })));
        // 足洗線・空港線は、高山本線と直通するかを選べる
        var viaText = {
          K: ["どの運用も 桜ヶ丘〜空港整備場 を通しで走ります", "空港線の中だけを往復します"],
          A: ["どの運用も 京堂〜足洗 を通しで走ります", "足洗線の中を往復します (最初と最後は 京堂〜高山 を本線で行き来)"]
        }[l.id];
        if (!main && viaText) card.appendChild(h("label", { class: "ag-via" },
          h("span", { class: "switch" }, h("input", { type: "checkbox", checked: !!a.via[l.id], onchange: function (e) { a.via[l.id] = e.target.checked; a.result = null; rerender(); } }), h("span", { class: "sw" })),
          h("span", null, h("b", { text: "高山本線と直通" }), h("br"), h("span", { class: "muted", text: viaText[a.via[l.id] ? 0 : 1] }))));
      } else card.appendChild(h("p", { class: "muted", style: "margin:6px 0 0", text: "走らせません" }));
      grid.appendChild(card);
    });
    linesSec.appendChild(grid);
    box.appendChild(linesSec);

    box.appendChild(h("div", { class: "ag-go" },
      h("button", { class: "primary big", type: "button", text: a.result ? "もう一度作る" : "プレビューを作る", onclick: function () {
        var lines = [], i, any = false;
        for (i = 0; i < LINES.lines.length; i++) {
          var l = LINES.lines[i];
          if (!a.use[l.id]) continue;
          var pat = Object.keys(l.types).filter(function (t) { return a.pats[l.id][t]; });
          if (!pat.length) { toast(l.name + " は種別を1つ以上選んでください"); return; }
          var sh = Math.floor(+a.shares[l.id]) || 0;
          lines.push({ id: l.id, share: sh > 0 ? sh : undefined, pattern: pat, via: a.via[l.id] ? "T" : undefined });
        }
        // 空港線と直通するときは、本線の運用も京堂から空港整備場まで行く
        if (a.use.K && a.via.K) lines.forEach(function (x) { if (x.id === "T") x.via = "K"; });
        if (C.parseTime(a.start) == null || C.parseTime(a.end) == null) { toast("開始と終了の時刻を入れてください"); return; }
        if (C.parseTime(a.end) <= C.parseTime(a.start)) { toast("終了は開始より後にしてください (日をまたぐダイヤは作れません)"); return; }
        if (!(a.people >= 1)) { toast("人数を入れてください"); return; }
        var numbering = {};
        lines.forEach(function (l, k) { var b = ({ T: 101, A: 201, K: 301 })[l.id] || (k + 1) * 100 + 1; numbering[l.id] = { down: b, up: b + 1, step: 2 }; });
        try { a.result = C.autoGenerate({ date: state.dia.date, start: a.start, end: a.end, people: Math.floor(a.people), lines: lines, numbering: numbering }); }
        catch (e) { a.result = null; toast("作れませんでした"); }
        rerender();
      } }),
      h("span", { class: "muted", text: (hm(a.start) || "—") + " 〜 " + (hm(a.end) || "—") + " ・ " + a.people + "人" })));
    if (a.result) {
      var s = a.result.summary;
      box.appendChild(h("div", { class: "ag-step" }, h("span", { class: "ag-num", text: "3" }), "プレビュー"));
      box.appendChild(h("div", { class: "ag-stats" },
        [["運用", s.total.unyo + ""], ["列車", s.total.trains + "本"], ["交換", s.total.exchange + "回"], ["退避", s.total.evade + "回"]].map(function (x) {
          return h("div", { class: "ag-stat" }, h("span", { class: "muted", text: x[0] }), h("b", { text: x[1] }));
        })));
      box.appendChild(h("div", { class: "table-wrap" }, h("table", { class: "t" },
        h("tr", null, ["路線", "運用", "列車", "間隔(分)", "交換", "退避"].map(function (x) { return h("th", { text: x }); })),
        s.lines.map(function (x) {
          return h("tr", null, h("td", { text: x.name }), h("td", { text: x.unyo + "" }), h("td", { text: x.trains + "本" }), h("td", { text: x.intervalMin + "" }), h("td", { text: x.exchange + "回" }), h("td", { text: x.evade + "回" }));
        }),
        h("tr", null, h("td", { text: "合計" }), h("td", { text: s.total.unyo + "" }), h("td", { text: s.total.trains + "本" }), h("td", { text: "" }), h("td", { text: s.total.exchange + "回" }), h("td", { text: s.total.evade + "回" })))));
      if (a.result.unresolved.length) box.appendChild(h("div", { class: "notice warn" }, h("b", { text: "直しきれなかった所があります" }),
        h("ul", null, a.result.unresolved.slice(0, 8).map(function (u) { return h("li", { text: u.message }); }))));
      box.appendChild(h("div", { class: "ag-insert" },
        h("div", { class: "seg" },
          h("button", { type: "button", class: a.mode === "replace" ? "on" : "", text: "今の列車と置き換える", onclick: function () { a.mode = "replace"; rerender(); } }),
          h("button", { type: "button", class: a.mode === "append" ? "on" : "", text: "今のダイヤに足す", onclick: function () { a.mode = "append"; rerender(); } })),
        h("button", { class: "primary big", type: "button", text: "このダイヤに入れる", onclick: insertAuto })));
    }
    box.appendChild(resBox);
    return box;
  }
  function insertAuto() {
    var a = auto, dia = state.dia;
    if (!a || !a.result) return;
    var gen = JSON.parse(JSON.stringify(a.result.dia));
    if (a.mode === "replace") {
      if (!confirm("今の列車 " + dia.trains.length + "本 と運用 " + dia.unyo.length + "個 をすべて消して置き換えます。担当者の設定も消えます。いいですか?")) return;
      dia.trains = gen.trains; dia.unyo = gen.unyo;
    } else {
      var nos = {}, names = {};
      dia.trains.forEach(function (t) { nos[t.no] = true; });
      dia.unyo.forEach(function (u) { names[u.name] = true; });
      if (gen.trains.some(function (t) { return nos[t.no]; })) { toast("列車番号が今のダイヤと重なります。置き換えにするか、番号を変えてください"); return; }
      gen.unyo.forEach(function (u) { while (names[u.name]) u.name += "'"; names[u.name] = true; });
      dia.trains = dia.trains.concat(gen.trains); dia.unyo = dia.unyo.concat(gen.unyo);
    }
    state.editId = null; a.result = null; a.open = false;
    markDirty(); toast("ダイヤに入れました。保存すると反映されます"); rerender();
  }
  function fixPanel() {
    var f = state.fix, box = h("div", { class: "panel" }, h("h3", { text: "交換・退避を自動で入れる" }));
    box.appendChild(h("div", { class: "row" }, h("button", { type: "button", text: "調べる", onclick: function () {
      var r = C.resolveConflicts(state.dia);
      state.fix = { res: r }; rerender();
    } }), h("span", { class: "muted", text: "単線でぶつかる所に、交換や退避の待ち時間を入れます。" })));
    if (f) {
      var r = f.res;
      if (!r.changes.length && !r.unresolved.length) box.appendChild(h("p", { class: "ok", text: "直す所はありません。" }));
      if (r.changes.length) box.appendChild(h("ul", null, r.changes.map(function (c) {
        return h("li", { text: c.trainNo + "列車: " + c.station + " で " + C.formatDuration(c.addSec) + " 待つ (" + c.reason + ")" });
      })));
      if (r.unresolved.length) box.appendChild(h("div", { class: "notice warn" }, h("b", { text: "直しきれない所" }),
        h("ul", null, r.unresolved.slice(0, 10).map(function (u) { return h("li", { text: u.message }); }))));
      box.appendChild(h("div", { class: "row" },
        h("button", { class: "primary", type: "button", text: "反映", disabled: !r.changes.length, onclick: function () {
          state.dia = r.dia; markDirty(); toast("反映しました。保存すると確定します"); rerender();
        } }),
        h("button", { type: "button", text: "やめる", onclick: function () { state.fix = null; rerender(); } })));
    }
    return box;
  }

  // ---------- 3. ダイヤグラム ----------
  function renderGraph() {
    var g = state.graph;
    var line = C.getLine(g.line) || LINES.lines[0];
    g.line = line.id;
    var trains = state.dia.trains.filter(function (t) { return t.line === line.id; });
    var sel = h("select", { onchange: function (e) { g.line = e.target.value; g.sel = null; rerender(); } }, LINES.lines.map(function (l) { return option(l.id, l.name, l.id === line.id); }));
    var wrap = h("div", { class: "graph-wrap", id: "gwrap" });
    var info = h("div", { class: "panel", style: "margin-top:12px" }, h("span", { class: "muted", text: "線をクリックすると、その列車の時刻が出ます。" }));
    view.appendChild(h("div", { class: "panel" }, h("h2", { text: "ダイヤグラム" }),
      h("div", { class: "row" }, h("label", { class: "f" }, "路線", sel),
        h("button", { type: "button", text: "拡大 +", onclick: function () { zoom(1.25); } }),
        h("button", { type: "button", text: "縮小 −", onclick: function () { zoom(0.8); } }),
        h("span", { class: "muted", text: "Ctrl を押しながらマウスのホイールでも拡大縮小できます。" })),
      h("p", { class: "muted", text: "太い横線 = 交換(交)・退避(退)で止まっている所。" }),
      h("p", { class: "muted" }, "薄い灰色 = 単線の駅間。 ", h("span", { class: "bad", text: "赤 = 単線で反対向きの列車が同時に入る(ぶつかる)" }), "。 ", h("span", { class: "warn", text: "黄 = 同じ向きで1分未満に続く" }))));
    view.appendChild(fixPanel());
    view.appendChild(wrap);
    var conf = C.detectConflicts(trains, line.id);
    view.appendChild(info);
    var listBox = h("div", { class: "panel" });
    view.appendChild(listBox);
    drawConflictList(listBox, conf);
    var spans = trains.map(C.trainSpan).filter(Boolean);
    if (!trains.length || !spans.length) { wrap.appendChild(h("p", { class: "muted", style: "padding:14px", text: "この路線の列車はまだありません。" })); return; }
    var minT = Math.min.apply(null, spans.map(function (s) { return s.start; }));
    var maxT = Math.max.apply(null, spans.map(function (s) { return s.end; }));
    var t0 = Math.floor(minT / 3600) * 3600, t1 = Math.ceil(maxT / 3600) * 3600;
    if (t1 - t0 < 3600) t1 = t0 + 3600;
    var cum = C.cumDist(line), total = cum[cum.length - 1];
    var padL = 84, padR = 84, padT = 30, H = Math.max(380, Math.min(720, line.st.length * 70)), padB = 16;
    // 最初は画面の幅いっぱいに収まる倍率にする(列車は十数分なので、1時間=160pxだと細すぎる)
    if (!g.pph) {
      var avail = Math.max(320, (view.clientWidth || 800) - padL - padR - 4);
      g.pph = Math.max(40, Math.min(3000, avail / ((t1 - t0) / 3600)));
    }
    function xOf(t) { return padL + (t - t0) / 3600 * g.pph; }
    function yOf(d) { return padT + d / total * H; }
    var W = padL + padR + (t1 - t0) / 3600 * g.pph;
    var svg = sv("svg", { width: W, height: padT + H + padB, viewBox: "0 0 " + W + " " + (padT + H + padB) });
    // 単線の塗り
    line.single.forEach(function (isSingle, i) {
      if (!isSingle) return;
      svg.appendChild(sv("rect", { x: padL, y: yOf(cum[i]), width: W - padL - padR, height: yOf(cum[i + 1]) - yOf(cum[i]), fill: "var(--single)" }));
    });
    // 目盛り
    for (var tt = t0; tt <= t1; tt += 3600) {
      svg.appendChild(sv("line", { class: "grid", x1: xOf(tt), x2: xOf(tt), y1: padT, y2: padT + H }));
      svg.appendChild(sv("text", { x: xOf(tt) + 3, y: 14, text: Math.floor(tt / 3600) + "時" }));
      // 細かい目盛り: 広げるほど細かく (30分 → 10分 → 5分 → 1分)
      var step = g.pph >= 3000 ? 60 : g.pph >= 1200 ? 300 : g.pph >= 480 ? 600 : g.pph >= 240 ? 1800 : 0;
      if (step && tt < t1) for (var m = step; m < 3600; m += step) {
        svg.appendChild(sv("line", { class: "grid", x1: xOf(tt + m), x2: xOf(tt + m), y1: padT, y2: padT + H, "stroke-dasharray": "2 4" }));
        if (step <= 600 && (m % 600 === 0 || g.pph >= 1200)) svg.appendChild(sv("text", { x: xOf(tt + m) + 2, y: 26, style: "font-size:10px;opacity:.7", text: ":" + String(m / 60).padStart(2, "0") }));
      }
    }
    line.st.forEach(function (name, i) {
      var y = yOf(cum[i]);
      svg.appendChild(sv("line", { class: "grid", x1: padL, x2: W - padR, y1: y, y2: y }));
      svg.appendChild(sv("text", { x: padL - 6, y: y + 4, "text-anchor": "end", text: name }));
      svg.appendChild(sv("text", { x: W - padR + 6, y: y + 4, text: name }));
    });
    // 衝突の帯
    conf.forEach(function (c) {
      var bad = c.kind === "conflict";
      svg.appendChild(sv("rect", { x: xOf(c.t0), y: yOf(cum[c.seg]), width: Math.max(4, xOf(c.t1) - xOf(c.t0)), height: yOf(cum[c.seg + 1]) - yOf(cum[c.seg]), fill: bad ? "rgba(220,40,40,.38)" : "rgba(235,190,0,.38)", stroke: bad ? "#d12c2c" : "#c9a200", "stroke-width": 1 }));
    });
    // 列車
    trains.forEach(function (tr) {
      var p = C.trainPath(tr);
      if (p.length < 2) return;
      var pts = [];
      p.forEach(function (e) {
        pts.push(xOf(e.arr).toFixed(1) + "," + yOf(cum[e.idx]).toFixed(1));
        if (e.dep !== e.arr) pts.push(xOf(e.dep).toFixed(1) + "," + yOf(cum[e.idx]).toFixed(1));
      });
      var col = fixColor(LINES.types[tr.type]);
      var g2 = sv("g");
      var pl = sv("polyline", { class: "trainline" + (g.sel === tr.id ? " sel" : ""), points: pts.join(" "), stroke: col });
      g2.appendChild(pl);
      var hit = sv("polyline", { class: "hit", points: pts.join(" "), onclick: function () { g.sel = tr.id; showInfo(tr); rerenderGraphKeepScroll(); } });
      g2.appendChild(hit);
      var mid = p[Math.floor((p.length - 1) / 2)], nxt = p[Math.floor((p.length - 1) / 2) + 1];
      g2.appendChild(sv("text", { x: xOf((mid.dep + nxt.arr) / 2) + 2, y: (yOf(cum[mid.idx]) + yOf(cum[nxt.idx])) / 2 - 3, "font-size": 10, text: tr.no, style: "font-size:10px;fill:" + col }));
      tr.stops.forEach(function (s) {
        var mkc = C.waitMark(s), ix = line.st.indexOf(s[0]);
        if (!mkc || ix < 0) return;
        var dp = C.parseTime(s[2]), ar = (s[1] === "レ" || s[1] === "") ? dp : C.parseTime(s[1]);
        if (dp == null || ar == null || dp <= ar) return;
        var wy = yOf(cum[ix]);
        g2.appendChild(sv("line", { x1: xOf(ar), x2: xOf(dp), y1: wy, y2: wy, stroke: col, "stroke-width": 6, "stroke-linecap": "butt" }));
        g2.appendChild(sv("text", { x: xOf(ar) + 1, y: wy - 5, style: "font-size:10px;font-weight:bold;fill:" + col, text: mkc }));
      });
      svg.appendChild(g2);
    });
    wrap.appendChild(svg);
    // ふつうのホイールはページのスクロール。Ctrl(Macは⌘)を押しながらで拡大縮小
    wrap.addEventListener("wheel", function (e) { if (!e.ctrlKey && !e.metaKey) return; e.preventDefault(); zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15, e); }, { passive: false });
    if (g.scroll != null) wrap.scrollLeft = g.scroll;
    wrap.addEventListener("scroll", function () { g.scroll = wrap.scrollLeft; });
    function zoom(f, ev) {
      var old = g.pph; g.pph = Math.max(40, Math.min(6000, g.pph * f));
      var rect = wrap.getBoundingClientRect();
      var cx = ev ? ev.clientX - rect.left : rect.width / 2;
      var anchor = (wrap.scrollLeft + cx - padL) / old;
      g.scroll = Math.max(0, anchor * g.pph + padL - cx);
      rerender();
    }
    function rerenderGraphKeepScroll() { g.scroll = wrap.scrollLeft; rerender(); }
    function showInfo(tr) {
      clear(info);
      info.appendChild(h("div", { class: "row" }, h("b", { text: "列車 " + tr.no }), typeChip(tr.type), h("span", { text: dirLabel(line, tr.dir) }),
        h("button", { class: "small primary", type: "button", text: "編集", onclick: function () { state.editId = tr.id; setTab("trains"); } })));
      info.appendChild(stopsTable(tr));
    }
    if (g.sel) { var st = trainById(g.sel); if (st && st.line === line.id) showInfo(st); }
  }
  function drawConflictList(box, conf) {
    clear(box);
    var bad = conf.filter(function (c) { return c.kind === "conflict"; }), close = conf.filter(function (c) { return c.kind === "close"; });
    box.appendChild(h("h3", { text: "注意が要る所" }));
    if (!conf.length) { box.appendChild(h("p", { class: "ok", text: "単線区間のぶつかりは見つかりませんでした。" })); return; }
    function item(c) {
      return h("li", { class: c.kind === "conflict" ? "bad" : "warn", text: (c.kind === "conflict" ? "ぶつかる: " : "続きすぎ: ") + c.from + "〜" + c.to + " / 列車 " + c.aNo + " と " + c.bNo + " / " + C.formatTime(c.t0) + " 〜 " + C.formatTime(c.t1) });
    }
    if (bad.length) box.appendChild(h("ul", null, bad.map(item)));
    if (close.length) box.appendChild(h("ul", null, close.map(item)));
  }

  // ---------- 4. 運用 ----------
  var memberTimer = null;
  function renderUnyo() {
    var dia = state.dia;
    var nameIn = h("input", { type: "text", placeholder: "例: A1", size: 8 });
    view.appendChild(h("div", { class: "panel" }, h("h2", { text: "運用" }),
      h("div", { class: "row" }, h("label", { class: "f" }, "運用番号", nameIn),
        h("button", { class: "primary", type: "button", text: "運用を作る", onclick: function () {
          var n = nameIn.value.trim();
          if (!n) { toast("運用番号を入れてください"); return; }
          if (dia.unyo.some(function (u) { return u.name === n; })) { toast("その番号はもうあります"); return; }
          dia.unyo.push({ id: rid("u"), name: n, trainIds: [], crew: [] }); markDirty(); rerender();
        } }),
        h("button", { type: "button", text: "スタフを全部送る", onclick: function () { sendStaff(null); } }))));
    if (state.sendResults) view.appendChild(sendResultsPanel());
    view.appendChild(checkPanel());
    if (!dia.unyo.length) view.appendChild(h("p", { class: "muted", text: "まだ運用がありません。" }));
    dia.unyo.forEach(function (u) { view.appendChild(unyoCard(u)); });
  }
  // ---- 運行前チェック ----
  // 「今の運行にする」前に見落としやすい所を集める。level: bad (直した方がいい) / warn (確かめて)
  function diaChecks(dia) {
    var out = [];
    function names(list, max) { return list.slice(0, max || 6).join("、") + (list.length > (max || 6) ? " ほか" + (list.length - (max || 6)) : ""); }
    if (!dia.trains.length) { out.push({ level: "bad", text: "列車が1本もありません" }); return out; }
    if (dia.date && dia.date !== todayJst()) out.push({ level: "warn", text: "日付が今日ではありません (" + dia.date + ")" });
    var conf = 0; try { conf = C.countConflicts(dia); } catch (e) { conf = 0; }
    if (conf) out.push({ level: "bad", text: "単線でぶつかる所が " + conf + " か所あります (列車タブの「交換・退避を自動で入れる」で直せます)" });
    var asg = {}; dia.unyo.forEach(function (u) { u.trainIds.forEach(function (id) { asg[id] = true; }); });
    var free = dia.trains.filter(function (t) { return !asg[t.id]; }).sort(function (a, b) { return (C.trainTimes(a).dep || 0) - (C.trainTimes(b).dep || 0); });
    if (free.length) out.push({ level: "warn", text: "運用に入っていない列車が " + free.length + " 本あります (" + names(free.map(function (t) { return t.no; })) + ")" });
    var broken = dia.unyo.filter(function (u) { return u.trainIds.length && !C.checkUnyo(u, dia.trains).every(function (c) { return c.ok; }); });
    if (broken.length) out.push({ level: "bad", text: "つながらない所がある運用: " + names(broken.map(function (u) { return u.name; })) });
    var empty = dia.unyo.filter(function (u) { return !u.trainIds.length; });
    if (empty.length) out.push({ level: "warn", text: "列車が入っていない運用: " + names(empty.map(function (u) { return u.name; })) });
    var noCrew = dia.unyo.filter(function (u) { return u.trainIds.length && !u.crew.length; });
    if (noCrew.length) out.push({ level: "warn", text: "担当者がいない運用: " + names(noCrew.map(function (u) { return u.name; })) });
    // 同じ人が、時間の重なる2つの運用に入っていないか
    var span = {};
    dia.unyo.forEach(function (u) {
      var a = null, b = null;
      u.trainIds.forEach(function (id) {
        var t = dia.trains.filter(function (x) { return x.id === id; })[0]; if (!t) return;
        var tt = C.trainTimes(t);
        if (tt.dep != null && (a == null || tt.dep < a)) a = tt.dep;
        if (tt.arr != null && (b == null || tt.arr > b)) b = tt.arr;
      });
      span[u.id] = a != null && b != null ? [a, b] : null;
    });
    var seen = {};
    dia.unyo.forEach(function (u, i) {
      dia.unyo.slice(i + 1).forEach(function (v) {
        var p = span[u.id], q = span[v.id]; if (!p || !q || p[0] >= q[1] || q[0] >= p[1]) return;
        u.crew.forEach(function (m) {
          if (!v.crew.some(function (c) { return c.userId === m.userId; })) return;
          var key = m.userId + u.id + v.id; if (seen[key]) return; seen[key] = true;
          out.push({ level: "bad", text: m.name + " さんが " + u.name + " と " + v.name + " に入っていて、時間が重なっています" });
        });
      });
    });
    // 同じ路線で同じ列車番号
    var nos = {}, dup = [];
    dia.trains.forEach(function (t) { var k = t.line + "/" + t.no; if (nos[k]) { if (dup.indexOf(t.no) < 0) dup.push(t.no); } nos[k] = true; });
    if (dup.length) out.push({ level: "warn", text: "同じ路線に同じ列車番号があります: " + names(dup) });
    return out;
  }
  function checkPanel() {
    var list = diaChecks(state.dia);
    var bad = list.filter(function (x) { return x.level === "bad"; }).length;
    var box = h("div", { class: "panel check " + (list.length ? (bad ? "has-bad" : "has-warn") : "all-ok") },
      h("h3", { text: "運行前チェック" + (list.length ? " — 気になる所 " + list.length + " 件" : "") }));
    if (!list.length) { box.appendChild(h("p", { class: "ok", text: "✓ 見落としはありません。このまま運行できます。" })); return box; }
    box.appendChild(h("ul", { class: "checks" }, list.map(function (x) {
      return h("li", { class: x.level }, h("span", { class: "ck-ic", text: x.level === "bad" ? "✕" : "!" }), x.text);
    })));
    return box;
  }

  function assignedIds() {
    var s = {}; state.dia.unyo.forEach(function (u) { u.trainIds.forEach(function (id) { s[id] = u.name; }); }); return s;
  }
  function trainLabel(t) {
    var tt = C.trainTimes(t);
    return t.no + " " + t.type + " " + tt.from + "→" + tt.to + " " + (tt.dep != null ? C.formatShort(tt.dep) : "");
  }
  function unyoCard(u) {
    var dia = state.dia;
    var checks = C.checkUnyo(u, dia.trains);
    var card = h("div", { class: "panel unyo" });
    var allOk = checks.every(function (c) { return c.ok; });
    card.appendChild(h("div", { class: "row" }, h("h3", { style: "margin:0", text: "運用 " + u.name }),
      u.trainIds.length ? h("span", { class: allOk ? "ok" : "bad", text: allOk ? "つながっています" : "つながらない所があります" }) : null,
      h("button", { class: "small danger", type: "button", text: "この運用を消す", onclick: function () {
        if (!confirm("運用 " + u.name + " を消します。")) return;
        dia.unyo = dia.unyo.filter(function (x) { return x !== u; }); markDirty(); rerender();
      } })));
    // 列車
    var rows = u.trainIds.map(function (id, i) {
      var tr = trainById(id), ck = checks[i];
      return h("tr", null,
        h("td", { text: String(i + 1) }),
        h("td", { text: tr ? trainLabel(tr) : "(見つかりません)" }),
        h("td", { class: ck && !ck.ok ? "bad" : "ok", text: ck ? (ck.ok ? "OK" : ck.message) : "" }),
        h("td", null, h("div", { class: "row" },
          h("button", { class: "small", type: "button", text: "↑", disabled: i === 0, onclick: function () { swap(u.trainIds, i, i - 1); markDirty(); rerender(); } }),
          h("button", { class: "small", type: "button", text: "↓", disabled: i === u.trainIds.length - 1, onclick: function () { swap(u.trainIds, i, i + 1); markDirty(); rerender(); } }),
          h("button", { class: "small danger", type: "button", text: "外す", onclick: function () { u.trainIds.splice(i, 1); markDirty(); rerender(); } }))));
    });
    if (rows.length) card.appendChild(h("div", { class: "table-wrap" }, h("table", { class: "t" }, h("tr", null, ["順", "列車", "つながり", ""].map(function (x) { return h("th", { text: x }); })), rows)));
    var asg = assignedIds();
    var free = dia.trains.filter(function (t) { return !asg[t.id]; }).sort(function (a, b) { return (C.trainTimes(a).dep || 0) - (C.trainTimes(b).dep || 0); });
    var pick = h("select", null, option("", free.length ? "(列車を選ぶ)" : "(未割当の列車なし)", true), free.map(function (t) { return option(t.id, trainLabel(t)); }));
    card.appendChild(h("div", { class: "row", style: "margin:10px 0" }, pick,
      h("button", { type: "button", text: "追加", onclick: function () { if (!pick.value) return; u.trainIds.push(pick.value); markDirty(); rerender(); } })));
    // 担当者
    card.appendChild(h("h3", { text: "担当者" }));
    var crewBox = h("div");
    u.crew.forEach(function (m, i) {
      var role = h("input", { type: "text", value: m.role || "", size: 8, setAttr: null, list: "roles", onchange: function (e) { m.role = e.target.value; markDirty(); } });
      crewBox.appendChild(h("span", { class: "crew-chip" }, m.name, role, h("button", { class: "small", type: "button", text: "×", onclick: function () { u.crew.splice(i, 1); markDirty(); rerender(); } })));
    });
    card.appendChild(crewBox);
    card.appendChild(h("datalist", { id: "roles" }, ["運転士", "車掌", "見習い"].map(function (r) { return h("option", { value: r }); })));
    var results = h("div", { class: "member-list" });
    var search = h("input", { type: "search", placeholder: "名前で探す", oninput: function (e) {
      clearTimeout(memberTimer); var q = e.target.value.trim();
      if (!q) { clear(results); return; }
      memberTimer = setTimeout(function () {
        api("members?q=" + encodeURIComponent(q)).then(function (r) {
          clear(results);
          if (!r.ok) { results.appendChild(h("span", { class: "bad", text: r.message || "探せませんでした" })); return; }
          if (!r.members.length) results.appendChild(h("span", { class: "muted", text: "見つかりません" }));
          r.members.forEach(function (m) {
            results.appendChild(h("button", { class: "small", type: "button", text: m.name + " を追加", onclick: function () {
              if (u.crew.some(function (c) { return c.userId === m.id; })) { toast("もう入っています"); return; }
              u.crew.push({ userId: m.id, name: m.name, role: "運転士" }); markDirty(); rerender();
            } }));
          });
        });
      }, 300);
    } });
    card.appendChild(h("div", null, search, results));
    // スタフ
    card.appendChild(h("div", { class: "row", style: "margin-top:12px" },
      h("button", { class: "primary", type: "button", text: "この運用のスタフを送る", disabled: !u.crew.length, onclick: function () { sendStaff(u.id); } }),
      u.staffKey ? h("a", { class: "btn", href: "staff.html?k=" + encodeURIComponent(u.staffKey), target: "_blank", rel: "noopener", text: "スタフを見る" })
        : h("span", { class: "muted", text: "(保存するとスタフを見られます)" })));
    return card;
  }
  function swap(a, i, j) { var x = a[i]; a[i] = a[j]; a[j] = x; }
  function sendStaff(unyoId) {
    var go = state.dirty ? save() : Promise.resolve(true);
    go.then(function (ok) {
      if (!ok) return;
      if (!confirm(unyoId ? "この運用のスタフをDMで送ります。" : "担当者のいる運用すべてにスタフをDMで送ります。")) return;
      api("dias/" + encodeURIComponent(state.dia.id) + "/send-staff", { method: "POST", body: unyoId ? { unyoId: unyoId } : {} }).then(function (r) {
        state.sendResults = r.ok ? r.results : [{ unyo: "", user: "", ok: false, message: r.message || "送れませんでした" }];
        rerender();
      });
    });
  }
  function sendResultsPanel() {
    return h("div", { class: "panel" }, h("h3", { text: "スタフを送った結果" }),
      h("ul", null, state.sendResults.map(function (r) {
        return h("li", { class: r.ok ? "ok" : "bad", text: (r.unyo ? r.unyo + " / " : "") + (r.user ? r.user + ": " : "") + (r.ok ? "送れました" : (r.message || "送れませんでした")) });
      })),
      h("button", { class: "small", type: "button", text: "閉じる", onclick: function () { state.sendResults = null; rerender(); } }));
  }

  // ---------- 5. 運輸司令 ----------
  var live = { dia: null, diaId: null, conflicts: {}, data: null, offset: 0, autoApply: false, resend: false, lastPlan: 0, plan: null, log: [], applying: false, planning: false, planBox: null };
  function renderLive() {
    var top = h("div"), strips = h("div"), list = h("div", { class: "panel" });
    view.appendChild(h("div", { class: "panel" }, h("h2", { text: "運輸司令" }), top));
    var planBox = h("div", { class: "panel" });
    live.planBox = planBox; live.lastPlan = 0; live.plan = null;
    view.appendChild(planBox);
    drawPlan();
    var cmd = h("div", { class: "cmd wide" }, h("div", null, strips), list);
    view.appendChild(cmd);
    var busy = false;
    function tick() {
      if (state.tab !== "live" || busy) return;
      busy = true;
      api("live").then(function (r) {
        busy = false;
        if (state.tab !== "live") return;
        if (!r.ok) { clear(top); top.appendChild(h("p", { class: "bad", text: r.message || "状況を読めませんでした" })); return; }
        live.data = r; live.offset = (r.now || Date.now()) - Date.now();
        if (r.active && r.active.id !== live.diaId) {
          live.diaId = r.active.id; live.dia = null;
          api("dias/" + encodeURIComponent(r.active.id)).then(function (d) {
            if (d.ok) { live.dia = d.dia; live.conflicts = {}; LINES.lines.forEach(function (l) { live.conflicts[l.id] = C.detectConflicts(d.dia.trains, l.id); }); }
            drawLive(top, strips, list);
            maybePlan();
          });
        } else if (!r.active) { live.diaId = null; live.dia = null; }
        drawLive(top, strips, list);
        maybePlan();
      }).catch(function () { busy = false; clear(top); top.appendChild(h("p", { class: "bad", text: "通信できませんでした。もう一度試しています…" })); });
    }
    tick();
    liveTimer = setInterval(tick, 3000);
  }
  // ---- 運転整理 ----
  function setLiveDia(d) {
    live.dia = d; live.conflicts = {};
    LINES.lines.forEach(function (l) { live.conflicts[l.id] = C.detectConflicts(d.trains, l.id); });
  }
  function liveNowSec() { return C.secondsOfDia(live.dia.date, Date.now() + live.offset); }
  function planLog(msg) {
    live.log.unshift((live.dia ? C.formatTime(liveNowSec()) : "") + " " + msg);
    if (live.log.length > 40) live.log.length = 40;
  }
  function maybePlan() {
    if (state.tab !== "live" || !live.dia || !live.data || live.applying || live.planning) return;
    if (Date.now() - live.lastPlan < 29500) return;
    runPlan();
  }
  function runPlan() {
    live.planning = true; live.lastPlan = Date.now();
    api("dias/" + encodeURIComponent(live.diaId)).then(function (d) {
      live.planning = false;
      if (state.tab !== "live" || !live.dia) return;
      if (d.ok) setLiveDia(d.dia);
      var r;
      try { r = C.replan(live.dia, (live.data && live.data.trains) || [], liveNowSec(), {}); }
      catch (e) { live.plan = { at: Date.now(), proposals: [], error: "計算できませんでした" }; drawPlan(); return; }
      live.plan = { at: Date.now(), proposals: r.proposals, unresolved: r.unresolved };
      drawPlan();
      if (live.autoApply && r.proposals.length) applyProposals(r.proposals, true);
    }).catch(function () { live.planning = false; });
  }
  function syncEditor(nd) {
    if (state.dia && state.dia.id === nd.id && !state.dirty) {
      state.dia = JSON.parse(JSON.stringify(nd)); state.baseUpdatedAt = nd.updatedAt; resetHist();
    }
  }
  function resendStaff(ids, done) {
    var i = 0;
    (function next() {
      if (i >= ids.length) { done(); return; }
      api("dias/" + encodeURIComponent(live.diaId) + "/send-staff", { method: "POST", body: { unyoId: ids[i++] } }).then(function (r) {
        if (r.ok) (r.results || []).forEach(function (x) { planLog("スタフ " + x.unyo + " / " + x.user + ": " + (x.ok ? "送れました" : (x.message || "送れませんでした"))); });
        else planLog("スタフを送れませんでした: " + (r.message || ""));
        next();
      });
    })();
  }
  function applyProposals(list, isAuto) {
    if (live.applying || !live.dia) return;
    live.applying = true;
    var orig = live.dia, d = orig, affected = [];
    list.forEach(function (p) {
      C.affectedUnyo(d, p).forEach(function (id) { if (affected.indexOf(id) < 0) affected.push(id); });
      d = C.applyProposal(d, p);
    });
    var resend = !isAuto && live.resend;
    api("dias/" + encodeURIComponent(orig.id), { method: "PUT", body: { dia: d, baseUpdatedAt: orig.updatedAt } }).then(function (r) {
      function finish() { live.applying = false; live.plan = null; live.lastPlan = 0; drawPlan(); }
      if (r.ok) {
        setLiveDia(r.dia); syncEditor(r.dia);
        list.forEach(function (p) { planLog((isAuto ? "自動で直しました: " : "直しました: ") + p.text); });
        if (resend && affected.length) resendStaff(affected, finish); else finish();
        return;
      }
      if (r._status === 409 && r.dia) { setLiveDia(r.dia); planLog("ほかの人が先に保存したので、最新のダイヤで案を作り直します"); finish(); return; }
      planLog("保存できませんでした: " + (r.message || "")); finish();
    }).catch(function () { live.applying = false; planLog("通信できませんでした"); drawPlan(); });
    drawPlan();
  }
  function drawPlan() {
    var box = live.planBox; if (!box) return;
    clear(box);
    box.appendChild(h("h3", { text: "運転整理" }));
    if (!live.dia) { box.appendChild(h("p", { class: "muted", text: "今の運行が決まると、遅れに合わせた案を出します。" })); return; }
    box.appendChild(h("div", { class: "row", style: "margin-bottom:8px" },
      h("label", null, h("input", { type: "checkbox", checked: live.autoApply, onchange: function (e) {
        live.autoApply = e.target.checked;
        if (live.autoApply && live.plan && live.plan.proposals.length) applyProposals(live.plan.proposals, true);
      } }), " 自動で反映する (スタフは送り直しません)"),
      h("label", null, h("input", { type: "checkbox", checked: live.resend, onchange: function (e) { live.resend = e.target.checked; } }), " 担当者にスタフを送り直す"),
      h("button", { class: "small", type: "button", text: "いま計算し直す", disabled: live.applying || live.planning, onclick: function () { live.lastPlan = 0; maybePlan(); } })));
    var p = live.plan;
    if (!p) box.appendChild(h("p", { class: "muted", text: live.applying ? "反映しています…" : "計算しています…" }));
    else if (p.error) box.appendChild(h("p", { class: "bad", text: p.error }));
    else {
      box.appendChild(h("p", { class: "muted", text: "30秒ごとに計算します (この画面を開いている間だけ動きます)。" }));
      if (!p.proposals.length) box.appendChild(h("p", { class: "ok", text: "いまのところ、直す案はありません。" }));
      else box.appendChild(h("ul", { class: "plan-list" }, p.proposals.map(function (pr) {
        var kindText = { wait: "待たせる", swap: "運用を入れ替え", late: "遅らせる" }[pr.kind] || pr.kind;
        return h("li", null, h("span", { class: "chip", style: "background:#6e7076", text: kindText }), " " + pr.text + " ",
          h("button", { class: "small primary", type: "button", text: "反映", disabled: live.applying, onclick: function () { applyProposals([pr], false); } }));
      })));
      if (p.unresolved && p.unresolved.length) box.appendChild(h("div", { class: "notice warn", text: "予測では、直しきれない所が " + p.unresolved.length + " 件あります。" }));
    }
    if (live.log.length) {
      box.appendChild(h("h3", { text: "記録" }));
      box.appendChild(h("ul", { class: "plan-log" }, live.log.slice(0, 12).map(function (m) { return h("li", { text: m }); })));
    }
  }

  function drawLive(top, strips, list) {
    var r = live.data; if (!r) return;
    clear(top); clear(strips); clear(list);
    if (!r.active) {
      top.appendChild(h("p", { text: "今の運行がまだ決まっていません。「ダイヤ一覧」で「今の運行にする」を押してください。" }));
    } else {
      top.appendChild(h("p", null, h("b", { text: r.active.name }), " (" + r.active.date + ") が今の運行です。"));
    }
    if (!r.game || !r.game.connected) top.appendChild(h("div", { class: "notice warn", text: "ゲームからの位置情報が届いていません。予定の位置だけ表示しています。" }));
    var dia = live.dia;
    var nowMs = Date.now() + live.offset;
    var nowSec = dia ? C.secondsOfDia(dia.date, nowMs) : 0;
    top.appendChild(h("p", { class: "muted", text: "いま " + (dia ? C.formatTime(nowSec) : "") + " (3秒ごとに更新)" }));
    if (dia) {
      var warns = [];
      LINES.lines.forEach(function (l) { warns = warns.concat(C.upcomingConflicts(live.conflicts[l.id] || [], nowSec, 600)); });
      if (warns.length) top.appendChild(h("div", { class: "notice bad" }, h("b", { text: "この先、単線でぶつかりそうです" }),
        h("ul", null, warns.map(function (c) { return h("li", { text: c.from + "〜" + c.to + " 列車 " + c.aNo + " と " + c.bNo + " (" + C.formatTime(c.t0) + " ごろ)" }); }))));
    }
    var gt = r.trains || [];
    LINES.lines.forEach(function (line) {
      strips.appendChild(stripFor(line, gt, dia, nowSec));
    });
    var typeOf = {};
    if (dia) dia.trains.forEach(function (t) { typeOf[t.no] = t; });
    // 車両基地 (車庫・留置にいる列車がいるときだけ)
    var depotBox = depotPanel(gt, typeOf);
    if (depotBox) strips.appendChild(depotBox);
    list.appendChild(h("h3", { text: "走っている列車" }));
    if (!gt.length) { list.appendChild(h("p", { class: "muted", text: "いま位置の届いている列車はありません。" })); return; }
    var hasSpeed = gt.some(function (g) { return typeof g.speed === "number"; });
    list.appendChild(h("div", { class: "table-wrap" }, h("table", { class: "t" },
      h("tr", null, ["番号", "種別", "いまどこ", hasSpeed ? "速度" : null, "運転士", "遅れ", "受信"].filter(Boolean).map(function (x) { return h("th", { text: x }); })),
      gt.map(function (g) {
        var tr = g.no ? typeOf[g.no] : null;
        var ago = g.at ? Math.max(0, Math.round((nowMs - g.at) / 1000)) : null;
        return h("tr", null, h("td", { text: g.no || g.unit || g.key }), h("td", null, tr ? typeChip(tr.type) : ""), h("td", { text: whereText(g) }),
          hasSpeed ? h("td", { class: "num", text: typeof g.speed === "number" ? String(Math.round(g.speed)) : "" }) : null,
          h("td", { text: g.driver || "" }), h("td", null, delayText(g.delaySec)), h("td", { class: "muted", text: ago == null ? "" : ago + "秒前" }));
      }))));
  }
  // ---- 番線 ----
  // "2" "2番線" "2番" -> 2。数字でなければ null
  function trackNum(tk) {
    if (tk == null) return null;
    var m = /^\s*(\d+)\s*(番線|番)?\s*$/.exec(String(tk));
    return m ? +m[1] : null;
  }
  function trackText(tk) {
    if (tk == null || tk === "") return "";
    var n = trackNum(tk);
    return n != null ? n + "番線" : String(tk);
  }
  function trackShort(tk) {
    var n = trackNum(tk);
    return n != null ? n + "番" : (tk ? String(tk) : "");
  }
  function isDepotTrain(g) {
    var dp = LINES.depot;
    return (dp && g.station === dp.name) || /車庫|留置/.test(String(g.track || ""));
  }
  function whereText(g) {
    if (g.stopped || g.station) {
      var tk = trackText(g.track);
      return (g.station || "") + (tk ? " " + tk : "") + (g.stopped ? " 停車中" : "");
    }
    return g.from + "→" + g.to + " 走行中 " + Math.round((g.progress || 0) * 100) + "%";
  }
  // 駅1つ分の番線の枠。nTracks 本 + 数字でない / 範囲外の番線は追加の枠
  function slotsFor(nTracks, trainsHere, typeOf) {
    var fills = {}, extras = {};
    trainsHere.forEach(function (g) {
      var n = trackNum(g.track);
      var label = n != null ? (n >= 1 && n <= nTracks ? null : n + "番線") : (g.track ? String(g.track) : "番線不明");
      var tr = g.no ? typeOf[g.no] : null;
      var item = { no: g.no || g.unit || g.key || "", col: fixColor(tr ? LINES.types[tr.type] : "#444") };
      var bucket = label == null ? fills : extras, key = label == null ? n : label;
      (bucket[key] = bucket[key] || []).push(item);
    });
    var out = [];
    function slot(label, items, extra) {
      var filled = items && items.length;
      var s = h("span", { class: "tk-slot" + (filled ? " fill" : "") + (extra ? " extra" : ""), title: label + (filled ? " " + items.map(function (x) { return x.no; }).join(" ") : "") },
        h("span", { class: "tk-l", text: label }),
        filled ? h("span", { class: "tk-t", text: items.map(function (x) { return x.no; }).join(" ") }) : null);
      if (filled) s.style.background = items[0].col;
      return s;
    }
    for (var i = 1; i <= nTracks; i++) out.push(slot(i + "番", fills[i], false));
    Object.keys(extras).forEach(function (k) { out.push(slot(k, extras[k], true)); });
    return out;
  }
  function tracksRow(line, gt, typeOf) {
    var tracks = LINES.tracks || {};
    var blocks = line.st.map(function (name) {
      var n = tracks[name] == null ? 1 : tracks[name];
      var here = gt.filter(function (g) { return g.station === name && !isDepotTrain(g); });
      var slots = slotsFor(n, here, typeOf);
      return h("div", { class: "tk-st" }, h("div", { class: "tk-name", text: name }),
        h("div", { class: "tk-slots" }, slots.length ? slots : h("span", { class: "muted tk-none", text: "未開業" })));
    });
    return h("div", { class: "tracks-row" }, h("div", { class: "tk-title", text: "駅の番線" }), h("div", { class: "tk-blocks" }, blocks));
  }
  function depotPanel(gt, typeOf) {
    var dp = LINES.depot; if (!dp) return null;
    var here = gt.filter(isDepotTrain);
    if (!here.length) return null;
    return h("div", { class: "panel" }, h("h3", { text: dp.name + " (" + dp.station + ")" }),
      h("div", { class: "tk-slots depot" }, slotsFor(dp.tracks, here, typeOf)));
  }
  function delayText(d) {
    if (d == null) return h("span", { class: "muted", text: "—" });
    if (d >= 180) return h("span", { class: "badge-delay delay-bad", text: "+" + Math.round(d / 60) + "分" });
    if (d >= 60) return h("span", { class: "badge-delay delay-warn", text: "+" + Math.round(d / 60) + "分" });
    if (d <= -60) return h("span", { class: "ok", text: "早 " + Math.round(-d / 60) + "分" });
    return h("span", { class: "ok", text: "定時" });
  }
  function stripFor(line, gt, dia, nowSec) {
    var cum = C.cumDist(line), total = cum[cum.length - 1];
    var W = 1000, x0 = 60, x1 = 940, yTrack = 80;
    function xOf(d) { return x0 + d / total * (x1 - x0); }
    var svg = sv("svg", { viewBox: "0 0 " + W + " 150" });
    line.st.forEach(function (n, i) {
      svg.appendChild(sv("line", { class: "tick", x1: xOf(cum[i]), x2: xOf(cum[i]), y1: yTrack - 12, y2: yTrack + 12 }));
      svg.appendChild(sv("text", { x: xOf(cum[i]), y: 14, "text-anchor": "middle", text: n }));
    });
    line.single.forEach(function (isSingle, i) {
      svg.appendChild(sv("line", { x1: xOf(cum[i]), x2: xOf(cum[i + 1]), y1: yTrack, y2: yTrack, stroke: fixColor(line.color), "stroke-width": isSingle ? 3 : 10, "stroke-linecap": "butt", opacity: isSingle ? 0.7 : 1 }));
    });
    var yDown = 52, yUp = 110;
    svg.appendChild(sv("text", { x: 4, y: yDown + 4, text: "→", style: "opacity:.6" }));
    svg.appendChild(sv("text", { x: 4, y: yUp + 4, text: "←", style: "opacity:.6" }));
    var typeOf = {};
    if (dia) dia.trains.forEach(function (t) { typeOf[t.no] = t; });
    // 予定の位置
    if (dia) dia.trains.forEach(function (t) {
      if (t.line !== line.id) return;
      var p = C.positionAt(t, nowSec); if (!p) return;
      var dir = C.dirOf(t);
      svg.appendChild(sv("circle", { cx: xOf(p.dist), cy: dir === "up" ? yUp : yDown, r: 8, fill: "none", stroke: fixColor(LINES.types[t.type]), "stroke-width": 2, "stroke-dasharray": "3 3", opacity: 0.75 }));
      svg.appendChild(sv("text", { x: xOf(p.dist), y: (dir === "up" ? yUp + 22 : yDown - 12), "text-anchor": "middle", style: "opacity:.55;font-size:10px", text: t.no }));
    });
    // ゲームの位置
    gt.forEach(function (g) {
      if (g.line !== line.id) return;
      var a = line.st.indexOf(g.from), b = line.st.indexOf(g.to);
      if (a < 0) return;
      if (b < 0) b = a;
      var d = cum[a] + (cum[b] - cum[a]) * (g.progress || 0);
      var up = b < a;
      // 駅に停まっているときは、駅の位置にぴったり置く
      var si = g.station ? line.st.indexOf(g.station) : -1;
      if (g.stopped && si >= 0) d = cum[si];
      var tr = g.no ? typeOf[g.no] : null;
      var col = fixColor(tr ? LINES.types[tr.type] : "#444");
      var cy = up ? yUp : yDown, cx = xOf(d);
      svg.appendChild(sv("circle", { class: "mk", cx: cx, cy: cy, r: 9, fill: col, "stroke-width": 2 }));
      var tkLabel = g.stopped && g.track ? " " + trackShort(g.track) : "";
      svg.appendChild(sv("text", { x: cx, y: up ? cy + 24 : cy - 14, "text-anchor": "middle", style: "font-weight:bold", text: (g.no || "") + tkLabel + (g.driver ? " " + g.driver : "") }));
      if (g.delaySec != null && g.delaySec >= 60) {
        var bad = g.delaySec >= 180, label = "+" + Math.round(g.delaySec / 60) + "分";
        var by = up ? cy + 30 : cy - 46;
        svg.appendChild(sv("rect", { x: cx - 18, y: by - 1, width: 36, height: 15, rx: 7, fill: bad ? "#d12c2c" : "#e07b00" }));
        svg.appendChild(sv("text", { x: cx, y: by + 10, "text-anchor": "middle", style: "fill:#fff;font-weight:bold", text: label }));
      }
    });
    return h("div", { class: "panel strip" }, h("h3", null, h("span", { class: "dot", style: "background:" + fixColor(line.color) }), line.name),
      h("div", { class: "strip-svg" }, svg), tracksRow(line, gt, typeOf));
  }

  // ---------- 起動 ----------
  function start() {
    var q = new URLSearchParams(location.search);
    if (q.get("mock") === "1") {
      state.mock = true;
      state.session = "mock";
      var s = document.createElement("script");
      window.DIA_API = ""; // 見本モードは、にせサーバー(mock.js)に答えさせる
      s.src = "mock.js";
      s.onload = boot;
      s.onerror = function () { document.getElementById("view").textContent = "mock.js を読み込めませんでした"; };
      document.head.appendChild(s);
    } else boot();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
