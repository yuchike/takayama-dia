// 駅の時刻表 (公開、ログイン不要)。今日のダイヤの列車から、駅ごとの発車時刻を出す。
// 文字は必ず textContent / テキストノードで入れる (innerHTML は使わない)。
(function () {
  "use strict";
  var LINES = window.DIA_LINES, C = window.DiaCalc;
  var root = document.getElementById("root");
  var data = null;      // { name, date, trains } か null (ダイヤなし)
  var loadFailed = false;
  var sel = { line: null, station: null };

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
  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  function msg(t) { while (root.firstChild) root.removeChild(root.firstChild); root.appendChild(h("p", { class: "muted", text: t })); }

  function lineById(id) {
    for (var i = 0; i < LINES.lines.length; i++) if (LINES.lines[i].id === id) return LINES.lines[i];
    return null;
  }

  // 行き先の1文字略称 (西京堂・北桜ヶ丘・西高山は2文字)
  function abbr(name) {
    if (!name) return "";
    if (name.length <= 2) return name;
    if (name.charAt(0) === "西" || name.charAt(0) === "北") return name.slice(0, 2);
    return name.charAt(0);
  }

  // 選んだ路線・駅の発車を、向きごとに集める
  function departures(line, station) {
    var out = { down: [], up: [] };
    if (!data) return out;
    data.trains.forEach(function (t) {
      if (t.line !== line.id || (t.dir !== "down" && t.dir !== "up")) return;
      var stops = t.stops || [];
      for (var i = 0; i < stops.length; i++) {
        var s = stops[i];
        if (s[0] !== station) continue;
        if (s[1] === "レ") return;                 // 通過
        if (i === stops.length - 1) return;       // 当駅止まり (到着のみ)
        var sec = C.parseTime(s[2]);
        if (sec == null) sec = C.parseTime(s[1]);
        if (sec == null) return;
        out[t.dir].push({ sec: sec, type: t.type, no: t.no, dest: stops[stops.length - 1][0], track: s[3] || "" });
        return;
      }
    });
    out.down.sort(function (a, b) { return a.sec - b.sec; });
    out.up.sort(function (a, b) { return a.sec - b.sec; });
    return out;
  }
  // 当駅止まりの本数 (向きごと、案内用)
  function terminating(line, station) {
    var n = { down: 0, up: 0 };
    if (!data) return n;
    data.trains.forEach(function (t) {
      if (t.line !== line.id || (t.dir !== "down" && t.dir !== "up")) return;
      var stops = t.stops || [];
      if (stops.length && stops[stops.length - 1][0] === station && stops.length > 1) n[t.dir]++;
    });
    return n;
  }

  function minuteCell(d, usualDest, isNext, usedDests) {
    var mm = Math.floor((d.sec % 3600) / 60);
    var isSpecial = d.type !== "普通" && LINES.types[d.type];
    var cls = "tt-m" + (isSpecial ? " tt-sp" : "") + (d.type === "特急" ? " tt-ltd" : "") + (isNext ? " tt-next" : "");
    var style = isSpecial ? "color:" + safeColor(LINES.types[d.type]) : null;
    var title = d.type + " " + d.no + "列車 " + d.dest + "行" + (d.track ? " (" + d.track + "番線)" : "");
    var kids = [h("span", { class: "tt-mm", text: pad2(mm) })];
    if (d.dest !== usualDest) {
      usedDests[d.dest] = 1;
      kids.push(h("span", { class: "tt-dest", text: abbr(d.dest) }));
    }
    return h("span", { class: cls, style: style, title: title }, kids);
  }

  function dirTable(list, usualDest, nowSec, usedDests, headText) {
    var wrap = h("section", { class: "tt-dir" });
    wrap.appendChild(h("h2", { class: "tt-dirh", text: headText }));
    if (!list.length) {
      wrap.appendChild(h("p", { class: "muted tt-empty", text: "この向きの発車はありません。" }));
      return wrap;
    }
    var next = null;
    for (var i = 0; i < list.length; i++) if (list[i].sec >= nowSec) { next = list[i]; break; }
    var byHour = {}, hours = [];
    list.forEach(function (d) {
      var hh = Math.floor(d.sec / 3600);
      if (!byHour[hh]) { byHour[hh] = []; hours.push(hh); }
      byHour[hh].push(d);
    });
    var nowHour = Math.floor(nowSec / 3600);
    var tbl = h("table", { class: "tt-tbl" });
    tbl.appendChild(h("tr", null, h("th", { class: "tt-hh", text: "時" }), h("th", { class: "tt-hd", text: "発車する分" })));
    hours.forEach(function (hh) {
      var cells = byHour[hh].map(function (d) { return minuteCell(d, usualDest, d === next, usedDests); });
      tbl.appendChild(h("tr", { class: hh === nowHour ? "tt-nowrow" : null },
        h("th", { class: "tt-hh", text: String(hh % 24) }),
        h("td", { class: "tt-mins" }, cells)));
    });
    wrap.appendChild(tbl);
    if (next) {
      var diff = Math.max(0, Math.round((next.sec - nowSec) / 60));
      wrap.appendChild(h("p", { class: "tt-nextinfo" },
        "次は ", h("b", { text: C.formatShort(next.sec) }), " 発 " + next.type + " " + next.dest + "行" + (diff > 0 ? " (あと約" + diff + "分)" : " (まもなく)")));
    } else {
      wrap.appendChild(h("p", { class: "muted tt-nextinfo", text: "今日の発車はもうありません。" }));
    }
    return wrap;
  }

  function chips(items, current, onPick, label) {
    return h("div", { class: "tt-chips", role: "group", "aria-label": label },
      items.map(function (it) {
        var b = h("button", { type: "button", class: "tt-chip" + (it.id === current ? " on" : ""), text: it.name, "aria-pressed": it.id === current ? "true" : "false" });
        if (it.color && it.id === current) b.setAttribute("style", "background:" + safeColor(it.color) + ";border-color:" + safeColor(it.color));
        b.addEventListener("click", function () { onPick(it.id); });
        return b;
      }));
  }

  function remember() {
    try {
      var u = new URL(location.href);
      u.searchParams.set("line", sel.line);
      u.searchParams.set("st", sel.station);
      history.replaceState(null, "", u.toString());
    } catch (e) { /* 何もしない */ }
  }

  function render() {
    var keepY = window.scrollY || 0;
    var frag = document.createDocumentFragment();
    frag.appendChild(h("div", { class: "tt-head" },
      h("h1", { text: "駅の時刻表" }),
      data ? h("div", { class: "tt-sub", text: data.name + " / " + data.date }) : null));

    if (!data) {
      frag.appendChild(h("p", { class: loadFailed ? "notice warn" : "notice", text: loadFailed ? "読み込めませんでした。通信を確かめて、しばらくしてからもう一度開いてください。" : "今日のダイヤはまだありません。" }));
    } else {
      if (loadFailed) frag.appendChild(h("p", { class: "notice warn", text: "更新できませんでした。前に読み込んだ内容を出しています。" }));
      var line = lineById(sel.line) || LINES.lines[0];
      if (line.st.indexOf(sel.station) < 0) sel.station = line.st[0];
      frag.appendChild(h("div", { class: "tt-pick" },
        h("div", { class: "tt-pl", text: "路線" }),
        chips(LINES.lines.map(function (l) { return { id: l.id, name: l.name, color: l.color }; }), line.id, function (id) {
          sel.line = id; var nl = lineById(id);
          if (nl.st.indexOf(sel.station) < 0) sel.station = nl.st.indexOf("高山") >= 0 ? "高山" : nl.st[0];
          remember(); render();
        }, "路線"),
        h("div", { class: "tt-pl", text: "駅" }),
        chips(line.st.map(function (s) { return { id: s, name: s }; }), sel.station, function (id) { sel.station = id; remember(); render(); }, "駅")));

      var nowSec = C.secondsOfDia(data.date, Date.now());
      var dep = departures(line, sel.station);
      var term = terminating(line, sel.station);
      var usedDests = {};
      var lastSt = line.st[line.st.length - 1], firstSt = line.st[0];
      frag.appendChild(h("h2", { class: "tt-station", text: sel.station + "駅 (" + line.name + ")" }));
      var grid = h("div", { class: "tt-grid" });
      // 下りは路線の終点、上りは起点の方向
      if (sel.station !== lastSt) grid.appendChild(dirTable(dep.down, lastSt, nowSec, usedDests, lastSt + "方面"));
      if (sel.station !== firstSt) grid.appendChild(dirTable(dep.up, firstSt, nowSec, usedDests, firstSt + "方面"));
      frag.appendChild(grid);
      var tn = term.down + term.up;
      if (tn > 0) frag.appendChild(h("p", { class: "muted tt-term", text: "当駅止まりの列車が " + tn + " 本あります (到着のみのため、上の表には出していません)。" }));

      // 凡例
      var legend = h("div", { class: "tt-legend" }, h("span", { class: "tt-lt", text: "見かた" }));
      Object.keys(LINES.types).forEach(function (ty) {
        var special = ty !== "普通";
        legend.appendChild(h("span", { class: "tt-li" },
          h("span", { class: "tt-m" + (special ? " tt-sp" : "") + (ty === "特急" ? " tt-ltd" : ""), style: special ? "color:" + safeColor(LINES.types[ty]) : null }, h("span", { class: "tt-mm", text: "00" })),
          " " + ty));
      });
      legend.appendChild(h("span", { class: "tt-li" }, h("span", { class: "tt-m tt-next" }, h("span", { class: "tt-mm", text: "00" })), " 次の発車"));
      var names = Object.keys(usedDests);
      if (names.length) {
        legend.appendChild(h("span", { class: "tt-li tt-dl" }, "小さい文字は行き先: " + names.map(function (n) { return abbr(n) + "=" + n + "行"; }).join("、") +
          " (書いていないものは、その方面の終点行き)"));
      }
      frag.appendChild(legend);
      frag.appendChild(h("p", { class: "muted tt-foot", text: "通過する列車は出していません。60秒ごとに自動で更新します。" }));
    }
    while (root.firstChild) root.removeChild(root.firstChild);
    root.appendChild(frag);
    window.scrollTo(0, keepY);
  }

  function initSel() {
    var q = new URLSearchParams(location.search);
    var l = lineById(q.get("line")) || LINES.lines[0];
    var s = q.get("st");
    sel.line = l.id;
    sel.station = l.st.indexOf(s) >= 0 ? s : (l.st.indexOf("高山") >= 0 ? "高山" : l.st[0]);
  }

  function fetchData() {
    return fetch((window.DIA_API || "") + "/api/dia/public/timetable").then(function (r) { return r.json(); }).then(function (j) {
      if (!j || !j.ok) throw new Error("bad");
      loadFailed = false;
      data = j.active && Array.isArray(j.active.trains) ? j.active : null;
    }).catch(function () { loadFailed = true; });
  }
  function refresh() { fetchData().then(render); }

  function load() {
    initSel();
    fetchData().then(function () {
      render();
      setInterval(refresh, 60000);
    });
  }

  // ?mock=1 のときは、にせサーバー (mock.js) に答えさせる (画面確認用)
  function start() {
    if (new URLSearchParams(location.search).get("mock") === "1") {
      window.DIA_API = "";
      var s = document.createElement("script");
      s.src = "mock.js";
      s.onload = load;
      s.onerror = function () { msg("mock.js を読み込めませんでした"); };
      document.head.appendChild(s);
    } else load();
  }
  start();
})();
