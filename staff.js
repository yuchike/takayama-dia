// スタフ表示。ログイン不要、URLの合言葉 (/dia/staff/<staffKey>) で見る。
(function () {
  "use strict";
  var LINES = window.DIA_LINES, C = window.DiaCalc;
  var root = document.getElementById("root");
  var data = null, offset = 0;

  function h(tag, props) {
    var e = document.createElement(tag);
    if (props) Object.keys(props).forEach(function (k) {
      if (props[k] == null || props[k] === false) return;
      if (k === "class") e.className = props[k];
      else if (k === "text") e.textContent = props[k];
      else if (k === "style") e.setAttribute("style", props[k]);
      else e.setAttribute(k, props[k]);
    });
    for (var i = 2; i < arguments.length; i++) kid(e, arguments[i]);
    return e;
  }
  function kid(e, k) {
    if (k == null || k === false) return;
    if (Array.isArray(k)) { k.forEach(function (x) { kid(e, x); }); return; }
    e.appendChild(typeof k === "string" || typeof k === "number" ? document.createTextNode(String(k)) : k);
  }
  function safeColor(c) { return /^#[0-9a-fA-F]{3,8}$/.test(c) ? c : "#666"; }

  function msg(t) { while (root.firstChild) root.removeChild(root.firstChild); root.appendChild(h("p", { text: t })); }

  function load() {
    // staff.html?k=<合言葉> (古い形 /dia/staff/<合言葉> にも対応)
    var k = new URLSearchParams(location.search).get("k");
    var old = /\/dia\/staff\/([^\/?#]+)/.exec(location.pathname);
    var key = k || (old && old[1]);
    if (!key || !/^[A-Za-z0-9_-]{10,64}$/.test(key)) { msg("スタフのリンクが正しくありません。"); return; }
    fetch((window.DIA_API || "") + "/api/dia/staff/" + key).then(function (r) { return r.json(); }).then(function (j) {
      if (!j.ok) { msg(j.message || "スタフが見つかりません。リンクを確かめてください。"); return; }
      data = j; render();
      setInterval(render, 60000);
    }).catch(function () { msg("読み込めませんでした。通信を確かめて、もう一度開いてください。"); });
  }

  // 各行の代表時刻 (秒)
  function rowTime(s) {
    var t = C.parseTime(s[1] === "レ" ? s[2] : (s[2] || s[1]));
    return t;
  }
  function render() {
    var d = data;
    while (root.firstChild) root.removeChild(root.firstChild);
    var nowSec = C.secondsOfDia(d.dia.date, Date.now());
    root.appendChild(h("div", { class: "staff-head" },
      h("h1", { text: "運用 " + d.unyo.name + " スタフ" }),
      h("div", { text: d.dia.name + " / " + d.dia.date }),
      h("div", { text: "担当: " + (d.unyo.crew && d.unyo.crew.length ? d.unyo.crew.map(function (c) { return c.name + "(" + c.role + ")"; }).join("、") : "未定") }),
      h("div", { class: "muted", text: "いま " + C.formatTime(nowSec) })));
    // 一番近い行
    var best = null, bestDiff = Infinity;
    d.trains.forEach(function (t, ti) {
      t.stops.forEach(function (s, si) {
        var tm = rowTime(s); if (tm == null) return;
        var diff = Math.abs(tm - nowSec);
        if (diff < bestDiff) { bestDiff = diff; best = ti + ":" + si; }
      });
    });
    var nowRow = null;
    d.trains.forEach(function (t, ti) {
      var line = C.getLine(t.line);
      var col = safeColor(LINES.types[t.type]);
      root.appendChild(h("div", { class: "train-title" }, h("span", { class: "chip", style: "background:" + col, text: t.type }),
        "列車 " + t.no, h("span", { class: "muted", style: "font-size:1rem", text: line ? line.name : "" })));
      var rows = t.stops.map(function (s, si) {
        var pass = s[1] === "レ";
        var tr = h("tr", { class: (pass ? "pass " : "") + (best === ti + ":" + si ? "now" : "") },
          h("td", { class: "name", text: s[0] }),
          h("td", { text: pass ? "レ" : s[1] }),
          h("td", { text: s[2] }));
        if (best === ti + ":" + si) nowRow = tr;
        return tr;
      });
      root.appendChild(h("table", { class: "staff" }, h("tr", null, h("th", { text: "駅" }), h("th", { text: "着" }), h("th", { text: "発 / 通過" })), rows));
      if (t.note) root.appendChild(h("p", { text: "メモ: " + t.note }));
    });
    if (!d.trains.length) root.appendChild(h("p", { text: "この運用にはまだ列車がありません。" }));
    if (nowRow && !render.scrolled) { render.scrolled = true; setTimeout(function () { nowRow.scrollIntoView({ block: "center" }); }, 50); }
  }
  load();
})();
