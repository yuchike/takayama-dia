// スタフ表示。ログイン不要、URLの合言葉 (staff.html?k=<合言葉>) で見る。
// 文字は必ず textContent / テキストノードで入れる (innerHTML は使わない)。
(function () {
  "use strict";
  var LINES = window.DIA_LINES, C = window.DiaCalc;
  var root = document.getElementById("root");
  var data = null;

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

  function load() {
    // staff.html?k=<合言葉> (古い形 /dia/staff/<合言葉> にも対応)
    var k = new URLSearchParams(location.search).get("k");
    var old = /\/dia\/staff\/([^\/?#]+)/.exec(location.pathname);
    var key = k || (old && old[1]);
    if (!key || !/^[A-Za-z0-9_-]{10,64}$/.test(key)) { msg("スタフのリンクが正しくありません。"); return; }
    fetch((window.DIA_API || "") + "/api/dia/staff/" + key).then(function (r) { return r.json(); }).then(function (j) {
      if (!j.ok) { msg(j.message || "スタフが見つかりません。リンクを確かめてください。"); return; }
      data = j; staffKey = key; render();
      pollLive();
      setInterval(pollLive, 10000);
    }).catch(function () { msg("読み込めませんでした。通信を確かめて、もう一度開いてください。"); });
  }

  // 自分と、退避・交換の相手の列車の今の遅れ (10秒ごと)
  var staffKey = null, live = {}, liveOk = false;
  function pollLive() {
    fetch((window.DIA_API || "") + "/api/dia/staff/" + staffKey + "/live").then(function (r) { return r.json(); }).then(function (j) {
      live = {}; liveOk = !!(j && j.ok && j.active);
      if (j && j.ok) (j.trains || []).forEach(function (p) { live[p.no] = p; });
      render();
    }).catch(function () { liveOk = false; render(); });
  }

  function fmt(sec) {
    sec = Math.round(sec);
    var hh = Math.floor(sec / 3600) % 24, mm = Math.floor((sec % 3600) / 60), ss = sec % 60;
    return hh + ":" + pad2(mm) + ":" + pad2(ss);
  }
  function delayText(d) {
    if (Math.abs(d) < 30) return "定時";
    var m = Math.round(Math.abs(d) / 60);
    return (d > 0 ? "+" : "-") + (m || 1) + "分";
  }
  // 駅の備考から「退避 105」「交換 102」を拾って、相手がその駅に来るおおよその時刻を出す
  function waitEvents(t, nowSec) {
    var out = [];
    var others = ((data && data.others) || []).concat((data && data.trains) || []);
    (t.stops || []).forEach(function (s) {
      var re = /(交換|退避)\s*([^\s・、,]+)/g, mm;
      while ((mm = re.exec(s[3] || ""))) {
        var kind = mm[1], no = mm[2].replace(/列車$/, "");
        var o = others.filter(function (x) { return x.no === no; })[0];
        var os = o && o.stops.filter(function (x) { return x[0] === s[0]; })[0];
        var pass = os && os[1] === "レ";
        var sched = os ? C.parseTime(pass ? os[2] : (os[1] || os[2])) : null;
        var lp = live[no];
        var est = sched != null && lp && typeof lp.delaySec === "number" ? sched + lp.delaySec : null;
        var myDep = C.parseTime(s[2]);
        out.push({ station: s[0], kind: kind, no: no, type: o ? o.type : "", verb: pass ? "通過" : "到着", sched: sched, est: est, live: lp, myDep: myDep,
          done: (est != null ? est : sched) != null && (est != null ? est : sched) < nowSec - 30 });
      }
    });
    return out;
  }
  function memoBox(t, nowSec) {
    var ev = waitEvents(t, nowSec);
    if (!ev.length) return null;
    return h("div", { class: "sc-memo" },
      h("div", { class: "memo-h", text: "備考" }),
      ev.map(function (e) {
        var head = e.station + " で" + e.kind + " — " + e.no + "列車" + (e.type ? "(" + e.type + ")" : "") + " " + e.verb;
        var line2;
        if (e.sched == null) line2 = h("span", { class: "memo-s", text: "相手の時刻が見つかりません" });
        else if (e.done) line2 = h("span", { class: "memo-s", text: "予定 " + fmt(e.sched) + " ・ " + e.verb + "済み" });
        else if (e.est != null) line2 = [
          h("span", { class: "memo-s", text: "予定 " + fmt(e.sched) + " → " }),
          h("b", { class: "memo-est", text: "いまの見込み " + fmt(e.est) + "ごろ" }),
          h("span", { class: "memo-d" + (e.live.delaySec >= 30 ? " late" : ""), text: " (" + delayText(e.live.delaySec) + ")" })];
        else line2 = [h("span", { class: "memo-s", text: "予定 " + fmt(e.sched) + "ごろ" }), h("span", { class: "memo-d", text: liveOk ? " (位置情報なし)" : "" })];
        return h("div", { class: "memo-row" + (e.done ? " done" : "") },
          h("div", { class: "memo-t", text: head }),
          h("div", null, line2),
          e.myDep != null ? h("div", { class: "memo-s", text: "そのあと自分は " + fmt(e.myDep) + " 発車 (相手が" + e.verb + "してから)" }) : null);
      }));
  }

  // 各行の代表時刻 (秒)
  function rowTime(s) {
    return C.parseTime(s[1] === "レ" ? s[2] : (s[2] || s[1]));
  }

  // 時刻1本分: 時(小さく、変わったときだけ) 分(大きく斜め) 秒(小さく斜め、下線)
  function timeLine(sec, st, pass) {
    var hh = Math.floor(sec / 3600), mm = Math.floor((sec % 3600) / 60), ss = Math.round(sec) % 60;
    var showH = hh !== st.hour;
    st.hour = hh;
    return h("div", { class: "tl" + (pass ? " pass" : "") },
      pass ? h("span", { class: "tre", text: "レ" }) : null,
      h("span", { class: "th", text: showH ? String(hh % 24) : "" }),
      h("span", { class: "tmm", text: pad2(mm) }),
      h("span", { class: "tss", text: pad2(ss) }));
  }
  function noteCell(text) {
    if (!text) return h("td", { class: "cn" });
    var t = String(text);
    // 「退避 105」「交換 102」はハンコに種類だけ (相手と時刻は下の備考欄)
    var w = /^(退避|交換)\s*[^\s・、,]+$/.exec(t);
    if (w) t = w[1];
    return h("td", { class: "cn" }, t.length <= 3 ? h("span", { class: "stamp", text: t }) : h("span", { class: "note-long", text: t }));
  }
  function trainCard(t, ti, unyoName, nowRowRef, nowSec) {
    var stops = t.stops || [];
    var typeCol = t.type === "普通" ? "#000" : safeColor(LINES.types[t.type]);
    var last = stops.length ? stops[stops.length - 1][0] : "";
    var first = stops.length ? stops[0][0] : "";
    var st = { hour: null };
    var rows = stops.map(function (s, si) {
      var pass = s[1] === "レ", isFirst = si === 0, isLast = si === stops.length - 1;
      var arr = pass ? null : C.parseTime(s[1]), dep = C.parseTime(s[2]);
      var cell = h("td", { class: "ct" });
      if (pass) { if (dep != null) cell.appendChild(timeLine(dep, st, true)); else cell.appendChild(h("div", { class: "tl pass" }, h("span", { class: "tre", text: "レ" }))); }
      else if (isFirst) { if (dep != null) cell.appendChild(timeLine(dep, st, false)); }
      else if (isLast) { if (arr != null) cell.appendChild(timeLine(arr, st, false)); }
      else if (arr != null && dep != null && dep - arr > 20) { cell.appendChild(timeLine(arr, st, false)); cell.appendChild(timeLine(dep, st, false)); }
      else if (dep != null || arr != null) cell.appendChild(timeLine(dep != null ? dep : arr, st, false));
      var tr = h("tr", { class: "srow" + (pass ? " pass" : "") },
        h("td", { class: "cs" }, h("span", { class: "sn", text: s[0] })), noteCell(s[3]), cell);
      var tm = rowTime(s);
      if (tm != null && !nowRowRef.row && tm >= nowSec) nowRowRef.row = tr;
      if (tm != null) nowRowRef.lastRow = tr;
      return tr;
    });
    return h("div", { class: "sc" },
      h("div", { class: "sc-top" },
        h("div", { class: "sc-tiny" }, h("span", { text: "位置" }), h("span", { text: "道" })),
        h("div", { class: "sc-box sc-unyo", text: unyoName }),
        h("div", { class: "sc-tiny sc-nolabel", text: "No" }),
        h("div", { class: "sc-box sc-no", text: String(ti + 1) })),
      h("div", { class: "sc-type", style: "color:" + typeCol, text: t.type }),
      h("table", { class: "sc-tbl" },
        h("colgroup", null, h("col", { style: "width:38%" }), h("col", { style: "width:20%" }), h("col", { style: "width:42%" })),
        h("tr", { class: "hd" },
          h("td", { class: "hd-dest", colspan: "2" }, h("span", { class: "dest", text: last }), h("span", { class: "yuki", text: "行" })),
          h("td", { class: "hd-no" }, h("span", { class: "dai", text: "第" }), h("span", { class: "tno", text: t.no }), h("span", { class: "dai", text: "列車" }))),
        h("tr", { class: "orig" }, h("td", { class: "cs" }, h("span", { class: "osn", text: first })), h("td", { class: "cn" }), h("td", { class: "ct" })),
        rows,
        h("tr", { class: "ft" }, h("td", { colspan: "3", text: t.note || "" }))),
      memoBox(t, nowSec));
  }

  function render() {
    var d = data;
    var keepY = window.scrollY || 0;
    var firstTime = !render.done;
    var nowSec = C.secondsOfDia(d.dia.date, Date.now());
    var frag = document.createDocumentFragment();
    var crew = d.unyo.crew && d.unyo.crew.length ? d.unyo.crew.map(function (c) { return c.name + "(" + c.role + ")"; }).join("、") : "未定";
    frag.appendChild(h("div", { class: "staff-head noprint" },
      h("div", { class: "sh-main" },
        h("h1", { text: "運用 " + d.unyo.name + " スタフ" }),
        h("div", { class: "sh-sub", text: d.dia.name + " / " + d.dia.date }),
        h("div", { class: "sh-sub", text: "担当: " + crew })),
      h("div", { class: "sh-clock" }, h("span", { text: "いま" }), h("b", { text: C.formatShort(nowSec) }))));
    var ref = { row: null, lastRow: null };
    d.trains.forEach(function (t, ti) { frag.appendChild(trainCard(t, ti, d.unyo.name, ref, nowSec)); });
    if (!d.trains.length) frag.appendChild(h("p", { class: "muted", text: "この運用にはまだ列車がありません。" }));
    var target = ref.row || ref.lastRow;
    if (ref.row) ref.row.className += " now";
    else if (ref.lastRow) ref.lastRow.className += " now";
    while (root.firstChild) root.removeChild(root.firstChild);
    root.appendChild(frag);
    render.done = true;
    if (firstTime && target) setTimeout(function () { target.scrollIntoView({ block: "center" }); }, 50);
    else window.scrollTo(0, keepY);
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
