// ダイヤの計算だけをまとめたファイル (画面には触らない)。Node でもブラウザでも動く。
(function () {
  var LINES = (typeof window !== "undefined" && window.DIA_LINES) ? window.DIA_LINES : require("./lines.js");

  var DiaCalc = {};

  DiaCalc.setLines = function (l) { LINES = l; };
  DiaCalc.getLines = function () { return LINES; };

  // ---- 時刻 ----
  // "21:03:00" / "24:10" -> 秒。読めなければ null
  DiaCalc.parseTime = function (s) {
    if (typeof s !== "string") return null;
    // 全角の数字・コロン (日本語入力のまま打ったとき) も読めるようにする
    s = s.replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); }).replace(/[：∶]/g, ":").replace(/[　​﻿]/g, " ");
    var m = /^\s*(\d{1,2}):(\d{2})(?::(\d{2}))?\s*$/.exec(s);
    if (!m) return null;
    var h = +m[1], mi = +m[2], se = m[3] ? +m[3] : 0;
    if (mi > 59 || se > 59) return null;
    return h * 3600 + mi * 60 + se;
  };
  // 秒 -> "HH:MM:SS" (24時以降もそのまま 24:10:00 のように出す)
  DiaCalc.formatTime = function (sec) {
    sec = Math.round(sec);
    var neg = sec < 0;
    if (neg) sec = 0;
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    var p = function (n) { return (n < 10 ? "0" : "") + n; };
    return p(h) + ":" + p(m) + ":" + p(s);
  };
  DiaCalc.formatShort = function (sec) { return DiaCalc.formatTime(sec).slice(0, 5); };
  // 秒数の差を「1分05秒」のように
  DiaCalc.formatDuration = function (sec) {
    sec = Math.round(Math.abs(sec));
    var m = Math.floor(sec / 60), s = sec % 60;
    return m + "分" + (s < 10 ? "0" : "") + s + "秒";
  };
  // 日付 "2026-12-13" の日本時間0時 (ms)
  DiaCalc.dayStartMs = function (dateStr) {
    return Date.parse(dateStr + "T00:00:00+09:00");
  };
  // 現在時刻(ms)をダイヤの日付からの経過秒にする
  DiaCalc.secondsOfDia = function (dateStr, nowMs) {
    return (nowMs - DiaCalc.dayStartMs(dateStr)) / 1000;
  };

  // ---- 路線 ----
  DiaCalc.getLine = function (id) {
    for (var i = 0; i < LINES.lines.length; i++) if (LINES.lines[i].id === id) return LINES.lines[i];
    return null;
  };
  // 累積距離 (st の順)
  DiaCalc.cumDist = function (line) {
    var c = [0];
    for (var i = 0; i < line.adj.length; i++) c.push(c[i] + line.adj[i][1]);
    return c;
  };
  DiaCalc.stationIndex = function (line, name) { return line.st.indexOf(name); };
  // 種別の停車駅 (向きに合わせた順)
  DiaCalc.typeStops = function (lineId, type, dir) {
    var line = DiaCalc.getLine(lineId);
    if (!line || !line.types[type]) return [];
    var s = line.types[type].stops.slice();
    return dir === "up" ? s.reverse() : s;
  };

  // ---- 時刻の自動計算 ----
  // 戻り値: [[駅,着,発], ...] (全駅。通過駅は着が"レ")。失敗したら null
  DiaCalc.computeStops = function (lineId, type, dir, from, to, depSec, opts) {
    opts = opts || {};
    var dwell = opts.dwell != null ? opts.dwell : LINES.dwell;
    var line = DiaCalc.getLine(lineId);
    if (!line || !line.types[type]) return null;
    var def = line.types[type];
    var seq = def.stops.slice(), legs = def.legs.slice();
    if (dir === "up") { seq.reverse(); legs.reverse(); }
    var a = seq.indexOf(from), b = seq.indexOf(to);
    if (a < 0 || b < 0 || a >= b) return null;
    var order = dir === "up" ? line.st.slice().reverse() : line.st.slice();
    // adj も向きに合わせる (所要秒)
    var adjT = line.adj.map(function (x) { return x[0]; });
    if (dir === "up") adjT.reverse();
    var out = [];
    var t = depSec;
    for (var i = a; i <= b; i++) {
      var name = seq[i];
      var idx = order.indexOf(name);
      if (i === a) {
        out.push([name, "", DiaCalc.formatTime(t)]);
      } else {
        var prevIdx = order.indexOf(seq[i - 1]);
        var tStart = t; // 前の停車駅の発
        var leg = legs[i - 1];
        var total = 0, k;
        for (k = prevIdx; k < idx; k++) total += adjT[k];
        var acc = 0;
        for (k = prevIdx + 1; k < idx; k++) {
          acc += adjT[k - 1];
          var tp = tStart + leg * (total > 0 ? acc / total : 0);
          out.push([order[k], "レ", DiaCalc.formatTime(tp)]);
        }
        var tArr = tStart + leg;
        if (i === b) {
          out.push([name, DiaCalc.formatTime(tArr), ""]);
        } else {
          var tDep = tArr + dwell;
          out.push([name, DiaCalc.formatTime(tArr), DiaCalc.formatTime(tDep)]);
          t = tDep;
        }
      }
      // 次の区間の起点は t (発)
    }
    // 起点の t は各停車駅の発なので、上のループで更新済み
    return out;
  };

  // ---- 列車の読み取り ----
  DiaCalc.trainTimes = function (train) {
    var s = train.stops || [];
    if (!s.length) return { from: "", to: "", dep: null, arr: null };
    var first = s[0], last = s[s.length - 1];
    return {
      from: first[0], to: last[0],
      dep: DiaCalc.parseTime(first[2]),
      arr: DiaCalc.parseTime(last[1])
    };
  };
  // 経路: [{name, idx(路線のst番号), arr, dep, pass}] 秒
  DiaCalc.trainPath = function (train) {
    var line = DiaCalc.getLine(train.line);
    if (!line) return [];
    var out = [];
    (train.stops || []).forEach(function (s, i) {
      var idx = line.st.indexOf(s[0]);
      if (idx < 0) return;
      var pass = s[1] === "レ";
      var dep = DiaCalc.parseTime(s[2]);
      var arr = pass ? dep : DiaCalc.parseTime(s[1]);
      if (arr == null) arr = dep;
      if (dep == null) dep = arr;
      if (arr == null) return;
      out.push({ name: s[0], idx: idx, arr: arr, dep: dep, pass: pass });
    });
    return out;
  };
  DiaCalc.trainSpan = function (train) {
    var p = DiaCalc.trainPath(train);
    if (!p.length) return null;
    return { start: p[0].dep, end: p[p.length - 1].arr };
  };

  // 時刻 t にどこにいるか。いなければ null
  // 戻り値 { dist, segIdx(小さい方の駅番号), frac(下り向きの割合0-1), stopped, station }
  DiaCalc.positionAt = function (train, t) {
    var line = DiaCalc.getLine(train.line);
    var p = DiaCalc.trainPath(train);
    if (!line || p.length < 2) return null;
    if (t < p[0].dep || t > p[p.length - 1].arr) return null;
    var cum = DiaCalc.cumDist(line);
    for (var i = 0; i < p.length; i++) {
      if (t >= p[i].arr && t <= p[i].dep && !p[i].pass) {
        return { dist: cum[p[i].idx], segIdx: Math.min(p[i].idx, line.st.length - 2), frac: p[i].idx >= line.st.length - 1 ? 1 : 0, stopped: true, station: p[i].name };
      }
      if (i < p.length - 1 && t >= p[i].dep && t <= p[i + 1].arr) {
        var a = p[i], b = p[i + 1];
        var span = b.arr - a.dep;
        var f = span > 0 ? (t - a.dep) / span : 0;
        var d = cum[a.idx] + (cum[b.idx] - cum[a.idx]) * f;
        // 駅間の位置 (通過駅をまたいでも区間番号は距離から決める)
        var seg = 0;
        for (var k = 0; k < cum.length - 1; k++) { if (d >= cum[k]) seg = k; }
        var fr = (d - cum[seg]) / (cum[seg + 1] - cum[seg]);
        return { dist: d, segIdx: seg, frac: Math.max(0, Math.min(1, fr)), stopped: false, station: null };
      }
    }
    return null;
  };

  // 向き ("down"/"up") を駅の並びから判断 (train.dir があればそれ)
  DiaCalc.dirOf = function (train) {
    if (train.dir === "up" || train.dir === "down") return train.dir;
    var p = DiaCalc.trainPath(train);
    return p.length > 1 && p[p.length - 1].idx < p[0].idx ? "up" : "down";
  };

  // ---- 単線区間の占有 / 衝突 ----
  // 列車が駅間 (番号 seg = 小さい方) を走っている時間
  DiaCalc.occupancies = function (train) {
    var p = DiaCalc.trainPath(train), out = [];
    var dir = DiaCalc.dirOf(train);
    for (var i = 0; i < p.length - 1; i++) {
      var a = p[i], b = p[i + 1];
      var lo = Math.min(a.idx, b.idx), hi = Math.max(a.idx, b.idx);
      for (var s = lo; s < hi; s++) {
        // 駅をまたいで通過する場合は時間を距離按分せず、同じ区間全体で扱う
        out.push({ seg: s, start: a.dep, end: b.arr, dir: dir, trainNo: train.no, trainId: train.id });
      }
    }
    return out;
  };

  // 衝突検出。
  // kind "conflict": 単線の同じ駅間に反対向きが同時にいる。 "close": 同じ向きで60秒未満
  DiaCalc.detectConflicts = function (trains, lineId, opts) {
    opts = opts || {};
    var gap = opts.closeGap != null ? opts.closeGap : 60;
    var line = DiaCalc.getLine(lineId);
    if (!line) return [];
    var bySeg = {};
    trains.forEach(function (tr) {
      if (tr.line !== lineId) return;
      DiaCalc.occupancies(tr).forEach(function (o) {
        if (!line.single[o.seg]) return;
        (bySeg[o.seg] = bySeg[o.seg] || []).push(o);
      });
    });
    var res = [];
    Object.keys(bySeg).forEach(function (k) {
      var arr = bySeg[k], seg = +k;
      for (var i = 0; i < arr.length; i++) {
        for (var j = i + 1; j < arr.length; j++) {
          var a = arr[i], b = arr[j];
          if (a.trainId === b.trainId) continue;
          if (a.dir !== b.dir) {
            var t0 = Math.max(a.start, b.start), t1 = Math.min(a.end, b.end);
            if (t0 < t1) res.push({ kind: "conflict", line: lineId, seg: seg, from: line.st[seg], to: line.st[seg + 1], a: a.trainId, b: b.trainId, aNo: a.trainNo, bNo: b.trainNo, t0: t0, t1: t1 });
          } else {
            var d1 = Math.abs(a.start - b.start), d2 = Math.abs(a.end - b.end);
            if (d1 < gap || d2 < gap) {
              var s0 = Math.min(a.start, b.start);
              res.push({ kind: "close", line: lineId, seg: seg, from: line.st[seg], to: line.st[seg + 1], a: a.trainId, b: b.trainId, aNo: a.trainNo, bNo: b.trainNo, t0: s0, t1: Math.max(a.end, b.end) });
            }
          }
        }
      }
    });
    res.sort(function (x, y) { return x.t0 - y.t0; });
    return res;
  };
  // 今から windowSec 以内に始まる/続いているもの (予定ベースの警告)
  DiaCalc.upcomingConflicts = function (conflicts, nowSec, windowSec) {
    return conflicts.filter(function (c) {
      return c.kind === "conflict" && c.t1 >= nowSec && c.t0 <= nowSec + windowSec;
    });
  };

  // ---- 運用のつながり ----
  // 戻り値 [{ ok, message }] 列車1本ごと (最初の列車は欠落チェックのみ)
  DiaCalc.checkUnyo = function (unyo, trains, opts) {
    opts = opts || {};
    var turn = opts.turnaround != null ? opts.turnaround : LINES.turnaround;
    var byId = {};
    trains.forEach(function (t) { byId[t.id] = t; });
    var res = [];
    var prev = null;
    (unyo.trainIds || []).forEach(function (id, i) {
      var tr = byId[id];
      if (!tr) { res.push({ ok: false, message: "列車が見つかりません(消された?)" }); prev = null; return; }
      var tt = DiaCalc.trainTimes(tr);
      var r = { ok: true, message: "" };
      if (prev) {
        var pt = DiaCalc.trainTimes(prev);
        if (pt.to !== tt.from) {
          r.ok = false;
          r.message = "前の列車は「" + pt.to + "」で終わるのに、この列車は「" + tt.from + "」から出ます";
        } else if (pt.arr == null || tt.dep == null) {
          r.ok = false; r.message = "時刻が読めません";
        } else if (prev.line !== tr.line && prev.no === tr.no) {
          // 直通運転 (同じ列車番号で別の路線へ続く): 折り返しはいらない
          if (pt.arr > tt.dep) { r.ok = false; r.message = "直通先の発車が、着くより前になっています"; }
        } else if (pt.arr + turn > tt.dep) {
          r.ok = false;
          var wait = tt.dep - pt.arr;
          r.message = "折り返しの時間が足りません(間 " + DiaCalc.formatDuration(wait) + "、必要 " + DiaCalc.formatDuration(turn) + ")";
        }
      }
      res.push(r);
      prev = tr;
    });
    return res;
  };
  DiaCalc.unyoOk = function (unyo, trains, opts) {
    return DiaCalc.checkUnyo(unyo, trains, opts).every(function (r) { return r.ok; });
  };

  // ---- 手で直したときのずらし ----
  // stops の idx 番目の field("arr"|"dep") を newSec にする。shiftAfter なら後ろも同じだけずらす。
  // 新しい stops を返す (元は変えない)
  DiaCalc.editStopTime = function (stops, idx, field, newSec, shiftAfter) {
    var out = stops.map(function (s) { return s.slice(); });
    var col = field === "arr" ? 1 : 2;
    var old = DiaCalc.parseTime(out[idx][col]);
    if (old == null) return out;
    var delta = newSec - old;
    out[idx][col] = DiaCalc.formatTime(newSec);
    if (field === "arr" && out[idx][1] !== "レ") {
      // 着を直すと発は変えない (停車時間が変わる)。ただし後ろをずらすなら発もずらす
      if (shiftAfter && out[idx][2] !== "") out[idx][2] = DiaCalc.formatTime(DiaCalc.parseTime(out[idx][2]) + delta);
    }
    if (field === "dep" && out[idx][1] === "レ") {
      // 通過時刻
    }
    if (shiftAfter) {
      for (var i = idx + 1; i < out.length; i++) {
        if (out[i][1] !== "" && out[i][1] !== "レ") out[i][1] = DiaCalc.formatTime(DiaCalc.parseTime(out[i][1]) + delta);
        if (out[i][2] !== "") out[i][2] = DiaCalc.formatTime(DiaCalc.parseTime(out[i][2]) + delta);
        if (out[i][1] === "レ") { /* 通過時刻は発に入っている */ }
      }
    }
    return out;
  };
  // その駅の停車時間を変える (発を変えて、後ろをずらす)
  DiaCalc.setDwell = function (stops, idx, dwellSec) {
    var arr = DiaCalc.parseTime(stops[idx][1]);
    var dep = DiaCalc.parseTime(stops[idx][2]);
    if (arr == null || dep == null || stops[idx][1] === "レ") return stops.map(function (s) { return s.slice(); });
    return DiaCalc.editStopTime(stops, idx, "dep", arr + dwellSec, true);
  };

  // ---- 列車番号 ----
  // "101" + 2 -> "103"。数字でなければ null
  DiaCalc.nextNumber = function (no, step) {
    var m = /^(.*?)(\d+)$/.exec(no);
    if (!m) return null;
    var n = String(+m[2] + step);
    while (n.length < m[2].length) n = "0" + n;
    return m[1] + n;
  };

  // ================= 交換・退避 / 自動ダイヤ / 運転整理 =================
  var HW = 60;
  function clone(x) { return JSON.parse(JSON.stringify(x)); }
  function rnd(p) { return p + "_" + Math.random().toString(36).slice(2, 10); }
  function typeRank(t) { var i = Object.keys(LINES.types).indexOf(t); return i < 0 ? 0 : i; }
  function tracksOf(line, idx) { var t = (LINES.tracks || {})[line.st[idx]]; return t == null ? 1 : t; }
  // 駅に同時にいてよい列車の数 (始発・終着の端駅は折り返せるので無制限)
  function capOf(line, idx) {
    if (idx === 0 || idx === line.st.length - 1) return Infinity;
    return Math.max(1, tracksOf(line, idx));
  }

  // ---- 備考 ----
  DiaCalc.mergeNote = function (old, adds) {
    var parts = old ? String(old).split("・").filter(Boolean) : [];
    (adds || []).forEach(function (a) { if (a && parts.indexOf(a) < 0) parts.push(a); });
    return parts.join("・");
  };
  // 備考から「交」「退」の印を出す (ダイヤグラム用)。なければ ""
  DiaCalc.waitMark = function (stop) {
    var n = stop && stop[3] ? String(stop[3]) : "";
    return (/交換/.test(n) ? "交" : "") + (/退避|待避/.test(n) ? "退" : "");
  };
  // その駅の停車を addSec 延ばす (通過駅なら運転停車にする)。後ろもずらす。新しい stops を返す
  DiaCalc.extendWait = function (stops, idx, addSec, notes) {
    var s0 = stops[idx], dep = DiaCalc.parseTime(s0 && s0[2]);
    var out = stops.map(function (s) { return s.slice(); });
    if (dep == null || !addSec) return out;
    var wasPass = s0[1] === "レ";
    if (wasPass) out[idx][1] = DiaCalc.formatTime(dep);
    out = DiaCalc.editStopTime(out, idx, "dep", dep + addSec, true);
    var add = (notes || []).slice();
    if (wasPass) add.push("運転停車");
    if (add.length) out[idx][3] = DiaCalc.mergeNote(out[idx][3], add);
    return out;
  };
  // 列車全体を delta 秒ずらした stops
  DiaCalc.shiftStops = function (stops, delta) {
    if (!delta) return stops.map(function (s) { return s.slice(); });
    var d0 = DiaCalc.parseTime(stops[0][2]);
    return DiaCalc.editStopTime(stops, 0, "dep", d0 + delta, true);
  };
  // 時刻が cutoff より後の着・発だけ d 秒ずらす (遅れの予測用)
  function shiftEventsAfter(stops, cutoff, d) {
    return stops.map(function (s) {
      var o = s.slice();
      if (o[1] !== "" && o[1] !== "レ") { var a = DiaCalc.parseTime(o[1]); if (a != null && a > cutoff) o[1] = DiaCalc.formatTime(a + d); }
      if (o[2] !== "") { var b = DiaCalc.parseTime(o[2]); if (b != null && b > cutoff) o[2] = DiaCalc.formatTime(b + d); }
      return o;
    });
  }

  // ---- 列車の節点 ----
  function buildNodes(stops, line) {
    var out = [];
    for (var i = 0; i < stops.length; i++) {
      var s = stops[i], idx = line.st.indexOf(s[0]);
      if (idx < 0) return null;
      var pass = s[1] === "レ", dep = DiaCalc.parseTime(s[2]), arr;
      if (i === 0) { if (dep == null) return null; arr = dep; pass = false; }
      else if (i === stops.length - 1) { arr = pass ? dep : DiaCalc.parseTime(s[1]); if (arr == null) return null; dep = arr; }
      else { arr = pass ? dep : DiaCalc.parseTime(s[1]); if (arr == null || dep == null) return null; }
      out.push({ idx: idx, name: s[0], arr: arr, dep: dep, pass: pass });
    }
    return out.length >= 2 ? out : null;
  }
  function addToCtx(ctx, N, arrs, deps) {
    var m = N.nodes.length, j, sg;
    for (j = 0; j < m - 1; j++) {
      var lo = Math.min(N.nodes[j].idx, N.nodes[j + 1].idx), hi = Math.max(N.nodes[j].idx, N.nodes[j + 1].idx);
      for (sg = lo; sg < hi; sg++) (ctx.occ[sg] = ctx.occ[sg] || []).push({ s: deps[j], e: arrs[j + 1], dir: N.dir, id: N.id, no: N.no });
    }
    for (j = 0; j < m; j++) {
      var a = j === 0 ? deps[0] : arrs[j], d = j === 0 ? deps[0] : (j === m - 1 ? arrs[j] : deps[j]);
      (ctx.pres[N.nodes[j].idx] = ctx.pres[N.nodes[j].idx] || []).push({ a: a, d: d, id: N.id, no: N.no, dir: N.dir });
    }
  }
  function covers(p, t) { return p.d > p.a ? (p.a <= t && t < p.d) : p.a === t; }

  // 節 (a 〜 b) を、a で w 秒待って走れるか。collect なら邪魔な列車の一覧、でなければ true=だめ
  function checkSection(ctx, line, N, a, b, offIn, w, hw, collect) {
    var nodes = N.nodes, bl = [], bad = false;
    function arrT(j) { return nodes[j].arr + offIn + (j > a ? w : 0); }
    function depT(j) { return nodes[j].dep + offIn + w; }
    function hit(q, opp, ahead) {
      bad = true;
      if (collect) bl.push({ id: q.id, no: q.no, opp: opp, ahead: ahead });
      return !collect;
    }
    var j, sg, k;
    for (j = a; j < b; j++) {
      var s = depT(j), e = arrT(j + 1);
      var lo = Math.min(nodes[j].idx, nodes[j + 1].idx), hi = Math.max(nodes[j].idx, nodes[j + 1].idx);
      for (sg = lo; sg < hi; sg++) {
        var list = ctx.occ[sg] || [];
        for (k = 0; k < list.length; k++) {
          var q = list[k];
          if (q.id === N.id) continue;
          if (q.dir !== N.dir) {
            if (line.single[sg] && s < q.e && q.s < e) { if (hit(q, true, false)) return true; }
          } else if (!((s >= q.s + hw && e >= q.e + hw) || (s + hw <= q.s && e + hw <= q.e))) {
            if (hit(q, false, q.s < s - w)) return true;
          }
        }
      }
    }
    function presTest(idx, aT, dT) {
      var cap = capOf(line, idx);
      if (cap === Infinity) return false;
      var list = ctx.pres[idx] || [], tests = [aT], i, t, cnt, found;
      for (i = 0; i < list.length; i++) if (list[i].a > aT && list[i].a < dT) tests.push(list[i].a);
      for (var ti = 0; ti < tests.length; ti++) {
        t = tests[ti]; cnt = 1; found = [];
        for (i = 0; i < list.length; i++) if (list[i].id !== N.id && covers(list[i], t)) { cnt++; found.push(list[i]); }
        if (cnt > cap) {
          for (i = 0; i < found.length; i++) if (hit(found[i], found[i].dir !== N.dir, found[i].a < aT)) return true;
          if (!collect) return true;
        }
      }
      return false;
    }
    for (j = a; j <= b; j++) {
      var aT, dT;
      if (j === a) {
        if (a === 0) { aT = dT = depT(0); } else { aT = arrT(a); dT = depT(a); }
      } else if (j === b) { aT = dT = arrT(b); }
      else { aT = arrT(j); dT = depT(j); }
      if (presTest(nodes[j].idx, aT, dT)) return true;
    }
    return collect ? bl : bad;
  }
  function candidatesFor(ctx, N, a, b, offIn, hw, maxW) {
    var nodes = N.nodes, nt = [nodes[a].dep + offIn], pt = [], j, k, set = {}, out = [];
    for (j = a + 1; j <= b; j++) { nt.push(nodes[j].arr + offIn); if (j < b) nt.push(nodes[j].dep + offIn); }
    for (j = a; j <= b; j++) {
      var pl = ctx.pres[nodes[j].idx] || [];
      for (k = 0; k < pl.length; k++) { pt.push(pl[k].a); pt.push(pl[k].d); }
      if (j < b) {
        var lo = Math.min(nodes[j].idx, nodes[j + 1].idx), hi = Math.max(nodes[j].idx, nodes[j + 1].idx);
        for (var sg = lo; sg < hi; sg++) {
          var ol = ctx.occ[sg] || [];
          for (k = 0; k < ol.length; k++) { pt.push(ol[k].s); pt.push(ol[k].e); }
        }
      }
    }
    var cs = [0, hw, -hw];
    for (var x = 0; x < nt.length; x++) for (var y = 0; y < pt.length; y++) for (var c = 0; c < 3; c++) {
      var w = pt[y] - nt[x] + cs[c];
      if (w > 0 && w <= maxW && !set[w]) { set[w] = 1; out.push(w); }
    }
    out.sort(function (p, q) { return p - q; });
    return out;
  }
  // 1本を、置かれた列車をよけて入れる。待ちは始発と tracks>=2 の駅だけ
  function solveTrain(ctx, line, N, o) {
    var nodes = N.nodes, m = nodes.length, W = [0], j;
    for (j = 1; j < m - 1; j++) if (capOf(line, nodes[j].idx) !== Infinity && tracksOf(line, nodes[j].idx) >= 2) W.push(j);
    var waits = [], offs = [], budget = o.budget;
    function rec(k, offIn) {
      if (k === W.length) return true;
      var a = W[k], b = k + 1 < W.length ? W[k + 1] : m - 1;
      offs[k] = offIn;
      var canW = o.now == null || nodes[a].dep + offIn >= o.now;
      var w = 0, cands = null, i = 0;
      for (;;) {
        if (--budget < 0) return false;
        if (!checkSection(ctx, line, N, a, b, offIn, w, o.hw, false)) {
          waits[k] = w;
          if (rec(k + 1, offIn + w)) return true;
        }
        if (!canW) return false;
        if (!cands) cands = candidatesFor(ctx, N, a, b, offIn, o.hw, o.maxW);
        if (i >= cands.length) return false;
        w = cands[i++];
      }
    }
    var ok = rec(0, N.off0);
    return { ok: ok, W: W, waits: waits, offs: offs,
      blockers: function (k, w) {
        var a = W[k], b = k + 1 < W.length ? W[k + 1] : m - 1;
        return checkSection(ctx, line, N, a, b, offs[k], w, o.hw, true);
      } };
  }
  function noteFor(bl) {
    var notes = [], kinds = [], others = [], seen = {};
    bl.forEach(function (x) {
      var key = (x.opp ? "o" : x.ahead ? "a" : "p") + x.no;
      if (seen[key]) return; seen[key] = 1;
      if (x.opp) { notes.push("交換 " + x.no); kinds.push("交換"); others.push(x.no); }
      else if (x.ahead) { if (notes.indexOf("間隔調整") < 0) { notes.push("間隔調整"); kinds.push("間隔"); } }
      else { notes.push("退避 " + x.no); kinds.push("退避"); others.push(x.no); }
    });
    return { notes: notes, kinds: kinds, others: others };
  }
  function countConflicts(dia) {
    var n = 0;
    LINES.lines.forEach(function (l) {
      DiaCalc.detectConflicts(dia.trains, l.id).forEach(function (c) { if (c.kind === "conflict") n++; });
    });
    return n;
  }
  DiaCalc.countConflicts = countConflicts;

  // ---- 1. 衝突をなくす ----
  // 優先: すでに走っている列車 > 速い種別 > 早い列車。あとから入れる列車が、手前の待てる駅で待つ
  DiaCalc.resolveConflicts = function (dia, opts) {
    opts = opts || {};
    var hw = opts.headway != null ? opts.headway : HW;
    var turn = opts.turnaround != null ? opts.turnaround : LINES.turnaround;
    var maxIter = opts.maxIter || 2000, now = opts.now != null ? opts.now : null, maxW = opts.maxWait || 5400;
    var work = clone(dia), trains = work.trains || [];
    var nomStops = {}, info = {}, ids = [];
    trains.forEach(function (t) {
      nomStops[t.id] = t.stops.map(function (s) { return s.slice(); });
      var line = DiaCalc.getLine(t.line); if (!line) return;
      var nodes = buildNodes(t.stops || [], line); if (!nodes) return;
      info[t.id] = { t: t, line: line, nodes: nodes, dir: DiaCalc.dirOf(t), nomDep: nodes[0].dep, nomArr: nodes[nodes.length - 1].arr, rank: typeRank(t.type) };
      ids.push(t.id);
    });
    var prevOf = {};
    (work.unyo || []).forEach(function (u) { (u.trainIds || []).forEach(function (id, i) { if (i > 0) prevOf[id] = u.trainIds[i - 1]; }); });
    var minDep = {}, prio = {}, res = null, again = true, round = 0;
    var maxRounds = Math.min(maxIter, 60);

    function runRound() {
      var order = ids.slice().sort(function (x, y) {
        var a = info[x], b = info[y];
        var pa = prio[x] || 0, pb = prio[y] || 0; if (pa !== pb) return pb - pa;
        var sa = now != null && a.nomDep < now ? 1 : 0, sb = now != null && b.nomDep < now ? 1 : 0; if (sa !== sb) return sb - sa;
        if (a.rank !== b.rank) return b.rank - a.rank;
        if (a.nomDep !== b.nomDep) return a.nomDep - b.nomDep;
        return String(a.t.no) < String(b.t.no) ? -1 : 1;
      });
      var ctxs = {}, out = {}, failed = [];
      order.forEach(function (id) {
        var I = info[id], ctx = ctxs[I.line.id] = ctxs[I.line.id] || { occ: {}, pres: {} };
        var N = { id: id, no: I.t.no, dir: I.dir, nodes: I.nodes, off0: Math.max(0, (minDep[id] || 0) - I.nodes[0].dep) };
        var sol = solveTrain(ctx, I.line, N, { budget: Math.max(20000, maxIter * 100), hw: hw, maxW: maxW, now: now });
        var m = I.nodes.length, arrs = [], deps = [], off = N.off0, wl = [], k, j;
        var wmap = {};
        if (sol.ok) sol.W.forEach(function (j2, kk) { if (sol.waits[kk] > 0) wmap[j2] = kk; });
        else failed.push(id);
        for (j = 0; j < m; j++) {
          var w = (sol.ok && wmap[j] != null) ? sol.waits[wmap[j]] : 0;
          arrs[j] = j === 0 ? I.nodes[0].dep + off + w : I.nodes[j].arr + off;
          deps[j] = j === m - 1 ? arrs[j] : I.nodes[j].dep + off + w;
          if (w > 0) {
            var bl = sol.blockers(wmap[j], w - 1);
            var nf = Array.isArray(bl) && bl.length ? noteFor(bl) : { notes: ["待機"], kinds: ["待機"], others: [] };
            wl.push({ j: j, w: w, notes: nf.notes, kinds: nf.kinds, others: nf.others });
          }
          off += w;
        }
        addToCtx(ctx, N, arrs, deps);
        out[id] = { waits: wl, off0: N.off0, finalDep: deps[0], finalArr: arrs[m - 1], failed: !sol.ok };
      });
      return { out: out, failed: failed };
    }

    while (again && round < maxRounds) {
      round++;
      res = runRound(); again = false;
      res.failed.forEach(function (id) { if ((prio[id] || 0) < 3) { prio[id] = (prio[id] || 0) + 1; again = true; } });
      ids.forEach(function (n) {
        var p = prevOf[n]; if (!p || !info[p] || !res.out[n] || !res.out[p]) return;
        var D = res.out[p].finalArr - info[p].nomArr;
        var slack = Math.max(0, info[n].nomDep - info[p].nomArr - turn);
        var target = info[n].nomDep + Math.max(0, D - slack);
        if (res.out[n].finalDep < target) { minDep[n] = Math.max(minDep[n] || 0, target); again = true; }
      });
    }
    var changes = [], unresolved = [];
    trains.forEach(function (t) {
      var r = res && res.out[t.id]; if (!r) return;
      var stops = nomStops[t.id];
      if (r.off0 > 0) stops = DiaCalc.shiftStops(stops, r.off0);
      r.waits.forEach(function (wt) {
        var notes = wt.notes.filter(function (x) { return x !== "待機"; });
        stops = DiaCalc.extendWait(stops, wt.j, wt.w, notes);
        changes.push({ trainNo: t.no, trainId: t.id, station: stops[wt.j][0], addSec: wt.w, reason: wt.notes.join("・"), kinds: wt.kinds, others: wt.others, notes: notes });
      });
      t.stops = stops;
      if (r.failed) unresolved.push({ type: "placement", trainNo: t.no, message: "列車 " + t.no + " は、ぶつからない時刻を見つけられませんでした" });
    });
    if (again) unresolved.push({ type: "iter", message: "くり返しの上限に達しました" });
    LINES.lines.forEach(function (l) {
      DiaCalc.detectConflicts(trains, l.id).forEach(function (c) {
        if (c.kind !== "conflict") return;
        if (now != null && c.t1 < now) return;
        unresolved.push({ type: "conflict", line: l.id, trainNo: c.aNo, message: c.from + "〜" + c.to + " で 列車 " + c.aNo + " と " + c.bNo + " がぶつかります" });
      });
    });
    (work.unyo || []).forEach(function (u) {
      DiaCalc.checkUnyo(u, trains, { turnaround: turn }).forEach(function (r, i) { if (!r.ok && i > 0 && prevOf[u.trainIds[i]] && minDep[u.trainIds[i]]) unresolved.push({ type: "unyo", message: "運用 " + u.name + ": " + r.message }); });
    });
    return { dia: work, changes: changes, unresolved: unresolved, rounds: round };
  };

  // ---- 2. 自動でダイヤを作る ----
  DiaCalc.autoGenerate = function (params) {
    params = params || {};
    var start = DiaCalc.parseTime(params.start || "21:00:00"), end = DiaCalc.parseTime(params.end || "22:30:00");
    if (start == null) start = 75600; if (end == null) end = start + 5400;
    var turn = params.turnaround != null ? params.turnaround : LINES.turnaround;
    var defs = (params.lines && params.lines.length ? params.lines : LINES.lines.map(function (l) { return { id: l.id }; }))
      .filter(function (d) { return DiaCalc.getLine(d.id); }).map(function (d) {
        var line = DiaCalc.getLine(d.id);
        // via: 直通する先の路線 (例: 空港線 → 高山本線)。分かれる駅から先は via の路線を端まで走る
        var via = d.via && d.via !== d.id ? DiaCalc.getLine(d.via) : null;
        var jn = via ? junctionOf(line, via) : null;
        if (!jn) via = null;
        // 直通先にない種別 (空港線の急行など) は、直通先では普通で走る
        var pat = (d.pattern || []).filter(function (t) { return line.types[t]; });
        return { id: d.id, line: line, via: via, jn: jn, share: d.share > 0 ? Math.floor(d.share) : 0, pattern: pat.length ? pat : ["普通"] };
      });
    // 2つの路線がおたがいに直通 (同じ道を走る) なら、1つにまとめて等間隔にする
    defs = defs.filter(function (d) {
      if (!d.via) return true;
      var other = defs.filter(function (x) { return x !== d && x.line === d.via && x.via === d.line; })[0];
      if (!other || defs.indexOf(other) > defs.indexOf(d)) return true;
      if (d.share > 0 || other.share > 0) other.share = (other.share || 0) + (d.share || 0);
      return false;
    });
    var people = Math.max(1, Math.floor(params.people) || defs.length);
    // 2つの路線がつながる駅 (片方の端の駅)
    function junctionOf(a, b) {
      var ends = [a.st[0], a.st[a.st.length - 1]];
      for (var i = 0; i < ends.length; i++) if (b.st.indexOf(ends[i]) >= 0) return ends[i];
      return null;
    }
    function endsOf(line) { return [line.st[0], line.st[line.st.length - 1]]; }
    // 1本の列車の区間: [{line, dir, from, to}, ...]。直通なら2区間 (同じ列車番号)
    // run 0 = 自分の路線の下り側の端へ向かう、run 1 = 反対
    function runsOf(d) {
      var line = d.line, e = endsOf(line);
      if (!d.via) return [[{ line: line, dir: "down", from: e[0], to: e[1] }], [{ line: line, dir: "up", from: e[1], to: e[0] }]];
      var via = d.via, jn = d.jn, ve = endsOf(via);
      var far = e[0] === jn ? e[1] : e[0];                       // 自分の路線の、分かれる駅でない端
      var viaFar = via.st.indexOf(jn) === 0 ? ve[1] : ve[0];      // 直通先の、遠い端
      function seg(l, from, to) { return { line: l, dir: l.st.indexOf(from) < l.st.indexOf(to) ? "down" : "up", from: from, to: to }; }
      var toFar = [seg(via, viaFar, jn), seg(line, jn, far)];     // 直通先から来て、自分の路線の端へ
      var toVia = [seg(line, far, jn), seg(via, jn, viaFar)];     // 自分の路線の端から、直通先へ
      return toFar[1].dir === "down" ? [toFar, toVia] : [toVia, toFar];
    }
    function stopTypeOf(l, type) { return l.types[type] ? type : "普通"; }
    // run を depSec から走らせた列車の stops の配列 (区間ごと)。作れなければ null
    function buildRun(run, type, depSec) {
      var out = [], t = depSec;
      for (var i = 0; i < run.length; i++) {
        var sg = run[i], s = DiaCalc.computeStops(sg.line.id, stopTypeOf(sg.line, type), sg.dir, sg.from, sg.to, Math.round(t));
        if (!s) return null;
        out.push(s);
        t = DiaCalc.parseTime(s[s.length - 1][1]) + LINES.dwell;
      }
      return out;
    }
    function runLen(run, type) {
      var b = buildRun(run, type, 0); if (!b) return 0;
      var last = b[b.length - 1];
      return DiaCalc.parseTime(last[last.length - 1][1]);
    }
    function fullRun(d, type) {
      var r = runsOf(d);
      return (runLen(r[0], type) + runLen(r[1], type)) / 2;
    }
    // 運用の数
    if (!defs.every(function (d) { return d.share > 0; })) {
      var len = defs.map(function (d) { return fullRun(d, d.line.types["普通"] ? "普通" : d.pattern[0]); });
      var tot = len.reduce(function (a, b) { return a + b; }, 0);
      defs.forEach(function (d) { d.share = 0; });
      var left = people;
      var byLen = defs.map(function (d, i) { return i; }).sort(function (a, b) { return len[b] - len[a]; });
      byLen.forEach(function (i) { if (left > 0) { defs[i].share = 1; left--; } });
      if (left > 0) {
        var quota = defs.map(function (d, i) { return left * len[i] / tot; });
        defs.forEach(function (d, i) { var f = Math.floor(quota[i]); d.share += f; left -= f; });
        defs.map(function (d, i) { return i; }).sort(function (a, b) { return (quota[b] - Math.floor(quota[b])) - (quota[a] - Math.floor(quota[a])); })
          .forEach(function (i) { if (left > 0) { defs[i].share++; left--; } });
      }
    }
    var numbering = params.numbering || {}, trains = [], unyo = [], info = [];
    // 直通する運用は、直通先の列車が決まってから置く (直通先の列車の間に入れるため)
    var order = defs.map(function (d, i) { return i; }).sort(function (a, b) { return (defs[a].via ? 1 : 0) - (defs[b].via ? 1 : 0) || a - b; });
    // 1つの運用を (at, next) から走らせたときの、路線ごと・向きごとの始発駅の発車時刻
    function simDeps(runs, pattern, at, next, skip) {
      var out = [], n = 0;
      while (next <= end && n < 200) {
        var rr0 = runs[at].slice(n === 0 ? (skip || 0) : 0);
        var built = buildRun(rr0, pattern[n % pattern.length], next);
        if (!built) break;
        rr0.forEach(function (sg, si) { out.push({ line: sg.line.id, dir: sg.dir, t: DiaCalc.parseTime(built[si][0][2]) }); });
        var ls = built[built.length - 1];
        next = DiaCalc.parseTime(ls[ls.length - 1][1]) + turn; at = 1 - at; n++;
      }
      return out;
    }
    function depsOfTrains(list) {
      return list.map(function (t) { return { line: t.line, dir: t.dir, t: DiaCalc.parseTime(t.stops[0][2]) }; });
    }
    // いちばん近い同じ向きの列車との間 (の最小) が大きいほど良い
    function spreadScore(mine, others) {
      var worst = Infinity, sum = 0;
      mine.forEach(function (m) {
        var best = Infinity;
        others.forEach(function (o) { if (o.line === m.line && o.dir === m.dir) best = Math.min(best, Math.abs(o.t - m.t)); });
        if (best < Infinity) { worst = Math.min(worst, best); sum += Math.min(best, 1800); }
      });
      return worst === Infinity ? 0 : worst * 1000 + sum;
    }
    order.forEach(function (di) {
      var d = defs[di];
      var line = d.line, k = d.share, runs = runsOf(d);
      var base = ({ T: 101, A: 201, K: 301 })[d.id] || (di + 1) * 100 + 1;
      var nb = numbering[d.id] || {}, step = nb.step || 2;
      var no = { down: nb.down != null ? +nb.down : base, up: nb.up != null ? +nb.up : base + 1 };
      var avg = d.pattern.reduce(function (a, t) { return a + fullRun(d, t); }, 0) / d.pattern.length;
      var C = 2 * avg + 2 * turn;
      var units = [], j, half = C / 2, lastDep = {}, minGap = 0.6 * C / Math.max(1, k);
      function placeAt(phi) { return { at: phi < half ? 0 : 1, next: start + (phi < half ? phi : phi - half) }; }
      var others0 = d.via ? depsOfTrains(trains).filter(function (o) { return o.line === d.via.id; }) : [];
      // 車庫 (京堂) から出る: 最初の列車は車庫の駅から出す。[{at, skip}] = runs[at] の skip 番目の区間が車庫の駅から始まる
      var depot = (LINES.depot || {}).station, dOpts = [];
      // 車庫の駅を通らない路線 (足洗線) は、最初に車庫の路線を 京堂→高山 と走ってから入り、最後は 高山→京堂 と帰る (同じ列車番号のまま直通)
      var preSeg = null, postSeg = null, jnHome = null;
      if (depot && !runs[0].concat(runs[1]).some(function (sg) { return sg.from === depot || sg.to === depot; })) {
        var homeL = LINES.lines.filter(function (l) { return l !== line && l.st.indexOf(depot) >= 0 && junctionOf(line, l); })[0];
        if (homeL) {
          jnHome = junctionOf(line, homeL);
          var dirTo = homeL.st.indexOf(depot) < homeL.st.indexOf(jnHome) ? "down" : "up";
          preSeg = { line: homeL, dir: dirTo, from: depot, to: jnHome };
          postSeg = { line: homeL, dir: dirTo === "down" ? "up" : "down", from: jnHome, to: depot };
          [0, 1].forEach(function (a) { if (runs[a][0].from === jnHome) dOpts.push({ at: a, skip: 0, pre: true }); });
        }
      }
      [0, 1].forEach(function (a) { runs[a].forEach(function (sg, si) { if (sg.from === depot) dOpts.push({ at: a, skip: si }); }); });
      if (dOpts.length && !others0.length) {
        // 車庫から 1周の時間を運用の数で割った間隔で、順に出ていく
        for (j = 0; j < k; j++) units.push({ at: dOpts[0].at, skip: dOpts[0].skip, pre: !!dOpts[0].pre, next: start + Math.round(j * C / k), ids: [], name: d.id + (j + 1) });
      } else if (dOpts.length) {
        // 直通: すでにある列車 (本線の運用など) となるべく重ならない時刻と向きを探す (車庫から出る)
        var othersD = depsOfTrains(trains);
        for (j = 0; j < k; j++) {
          var bestD = null, bestSD = -1;
          dOpts.forEach(function (op) {
            for (var off = 0; off < C; off += 30) {
              var mineD = simDeps(runs, d.pattern, op.at, start + off, op.skip);
              var scD = spreadScore(mineD, othersD);
              if (scD > bestSD) { bestSD = scD; bestD = { op: op, off: off, mine: mineD }; }
            }
          });
          units.push({ at: bestD.op.at, skip: bestD.op.skip, pre: !!bestD.op.pre, next: start + bestD.off, ids: [], name: d.id + (j + 1) });
          othersD = othersD.concat(bestD.mine);
        }
      } else if (!others0.length) {
        for (j = 0; j < k; j++) {
          var p0 = placeAt(j * C / k);
          units.push({ at: p0.at, next: p0.next, ids: [], name: d.id + (j + 1) });
        }
      } else {
        // 直通: すでにある列車 (本線の運用など) となるべく同じ時間に重ならない所を探す
        var others = depsOfTrains(trains);
        for (j = 0; j < k; j++) {
          var bestP = null, bestS = -1, phi;
          for (phi = 0; phi < C; phi += 30) {
            var p = placeAt(phi), mine = simDeps(runs, d.pattern, p.at, p.next);
            var sc = spreadScore(mine, others);
            if (sc > bestS) { bestS = sc; bestP = { p: p, mine: mine }; }
          }
          units.push({ at: bestP.p.at, next: bestP.p.next, ids: [], name: d.id + (j + 1) });
          others = others.concat(bestP.mine);
        }
      }
      var cnt = 0, nTr = 0;
      for (;;) {
        var u = null;
        units.forEach(function (x) { if (!x.done && x.next <= end && (!u || x.next < u.next)) u = x; });
        if (!u) break;
        var type = d.pattern[cnt % d.pattern.length]; cnt++;
        var dir = u.at === 0 ? "down" : "up";
        // 同じ向きの前の列車と近すぎるときは、少し待ってから出す (速さのちがう種別で運用が固まるのを防ぐ)
        if (!others0.length && k > 1 && lastDep[dir] != null && u.next < lastDep[dir] + minGap) {
          u.next = lastDep[dir] + minGap;
          if (u.next > end) { u.done = true; continue; }
        }
        lastDep[dir] = u.next;
        var run = runs[u.at].slice(u.skip || 0);
        if (u.pre && preSeg) run = [preSeg].concat(run);
        var built = buildRun(run, type, u.next);
        u.skip = 0; u.pre = false;
        if (!built) break;
        pushRun(u, run, built, type, dir);
      }
      function pushRun(u, run, built, type, dir) {
        var num = String(no[dir]), lastStops = null;
        run.forEach(function (sg, si) {
          var tr = { id: rnd("t"), no: num, line: sg.line.id, type: stopTypeOf(sg.line, type), dir: sg.dir, stops: built[si], note: "" };
          trains.push(tr); u.ids.push(tr.id);
          lastStops = built[si];
        });
        no[dir] += step; nTr += run.length;
        u.next = DiaCalc.parseTime(lastStops[lastStops.length - 1][1]) + turn;
        u.at = 1 - u.at;
        u.lastSt = lastStops[lastStops.length - 1][0];
      }
      // 終わりは車庫 (京堂) へ帰す: 最後の列車が車庫の駅で終わらない運用は、車庫の駅まで1本足す
      if (dOpts.length) units.forEach(function (u) {
        if (!u.ids.length || u.lastSt === depot) return;
        if (postSeg) {
          // 足洗線など: 分かれる駅 (高山) まで戻ってから、本線で京堂へ
          var runP = (u.lastSt === jnHome ? [] : runs[u.at]).concat([postSeg]), bP = buildRun(runP, "普通", u.next);
          if (bP) pushRun(u, runP, bP, "普通", u.at === 0 ? "down" : "up");
          return;
        }
        var run0 = runs[u.at], cut = -1;
        run0.forEach(function (sg, si) { if (cut < 0 && sg.to === depot) cut = si; });
        if (cut < 0) return;
        var run1 = run0.slice(0, cut + 1), b1 = buildRun(run1, "普通", u.next);
        if (b1) pushRun(u, run1, b1, "普通", u.at === 0 ? "down" : "up");
      });
      units.forEach(function (x) { unyo.push({ id: rnd("u"), name: x.name, trainIds: x.ids, crew: [] }); });
      info.push({ id: d.id, name: d.via ? line.name + "・" + d.via.name + " 直通" : line.name, unyo: k, trains: nTr, intervalMin: Math.round(C / k / 60 * 10) / 10 });
    });
    var rr = DiaCalc.resolveConflicts({ trains: trains, unyo: unyo }, { turnaround: turn });
    var perLine = info.map(function (x) {
      var ex = 0, ev = 0;
      rr.changes.forEach(function (c) {
        var t = rr.dia.trains.filter(function (tt) { return tt.id === c.trainId; })[0];
        if (!t || t.line !== x.id) return;
        if (c.kinds.indexOf("交換") >= 0) ex++;
        if (c.kinds.indexOf("退避") >= 0) ev++;
      });
      x.exchange = ex; x.evade = ev; return x;
    });
    var summary = { lines: perLine, total: {
      unyo: unyo.length, trains: trains.length,
      exchange: perLine.reduce(function (a, x) { return a + x.exchange; }, 0),
      evade: perLine.reduce(function (a, x) { return a + x.evade; }, 0) }, unresolved: rr.unresolved.length };
    return { dia: { trains: rr.dia.trains, unyo: rr.dia.unyo }, summary: summary, changes: rr.changes, unresolved: rr.unresolved };
  };

  // ---- 3. 運転整理 ----
  function byIdMap(list) { var m = {}; (list || []).forEach(function (x) { m[x.id] = x; }); return m; }
  // trainId の到着が oldArr から遅れたぶんを、運用の次の列車へ伝える (dia を直接変える)
  function propagateAfter(dia, trainId, oldArr, turn) {
    var tm = byIdMap(dia.trains), cur = trainId, oldA = oldArr, guard = 0;
    while (guard++ < 200) {
      var u = null, i = -1;
      (dia.unyo || []).forEach(function (x) { var k = (x.trainIds || []).indexOf(cur); if (k >= 0) { u = x; i = k; } });
      if (!u || i + 1 >= u.trainIds.length) return;
      var c = tm[cur], n = tm[u.trainIds[i + 1]]; if (!c || !n) return;
      var D = DiaCalc.trainTimes(c).arr - oldA; if (!(D > 0)) return;
      var nt = DiaCalc.trainTimes(n);
      var need = Math.max(0, D - Math.max(0, nt.dep - oldA - turn));
      if (!need) return;
      n.stops = DiaCalc.shiftStops(n.stops, need);
      cur = n.id; oldA = nt.arr;
    }
  }
  function fmtD(sec) { return DiaCalc.formatDuration(sec); }

  DiaCalc.replan = function (dia, live, nowSec, opts) {
    opts = opts || {};
    var turn = opts.turnaround != null ? opts.turnaround : LINES.turnaround;
    live = live || [];
    var fc = clone(dia), planById = byIdMap(dia.trains), liveBy = {};
    live.forEach(function (l) { if (l && l.no != null) liveBy[l.no] = l; });
    var haveLive = live.length > 0;
    fc.trains.forEach(function (t) {
      var tt = DiaCalc.trainTimes(t); if (tt.dep == null) return;
      var e = liveBy[t.no];
      if (e) { if (e.delaySec > 0) t.stops = shiftEventsAfter(t.stops, nowSec - e.delaySec, e.delaySec); }
      else if (haveLive && tt.dep < nowSec - 60 && tt.arr != null && tt.arr > nowSec) t.stops = DiaCalc.shiftStops(t.stops, nowSec - tt.dep);
    });
    var fcById = byIdMap(fc.trains);
    fc.unyo.forEach(function (u) {
      for (var i = 1; i < u.trainIds.length; i++) {
        var p = fcById[u.trainIds[i - 1]], n = fcById[u.trainIds[i]], pp = planById[u.trainIds[i - 1]], pn = planById[u.trainIds[i]];
        if (!p || !n || !pp || !pn || liveBy[n.no]) continue;
        var pt = DiaCalc.trainTimes(p), ppt = DiaCalc.trainTimes(pp), pnt = DiaCalc.trainTimes(pn), nt = DiaCalc.trainTimes(n);
        var D = pt.arr - ppt.arr; if (!(D > 0)) continue;
        var target = pnt.dep + Math.max(0, D - Math.max(0, pnt.dep - ppt.arr - turn));
        if (nt.dep < target) n.stops = DiaCalc.shiftStops(n.stops, target - nt.dep);
      }
    });
    var rr = DiaCalc.resolveConflicts(fc, { now: nowSec, turnaround: turn, headway: opts.headway });
    var proposals = [];
    // 遅らせる (まだ出ていない列車)
    fc.trains.forEach(function (t) {
      if (liveBy[t.no]) return;
      var pt = planById[t.id]; if (!pt) return;
      var sh = DiaCalc.trainTimes(t).dep - DiaCalc.trainTimes(pt).dep;
      if (sh >= 30) proposals.push({ kind: "late", trainId: t.id, trainNo: t.no, addSec: sh,
        text: t.no + "列車の発車を " + fmtD(sh) + " 遅らせる (前の列車の遅れ、または出発していないため)" });
    });
    // 待たせる
    rr.changes.forEach(function (c) {
      var parts = [];
      if (c.kinds.indexOf("交換") >= 0) parts.push(c.others.filter(function (_, i) { return true; }).length ? "" : "");
      var ex = [], ev = [];
      (c.notes || []).forEach(function (n) { var m = /^(交換|退避) (.+)$/.exec(n); if (m) (m[1] === "交換" ? ex : ev).push(m[2]); });
      var tail = [];
      if (ex.length) tail.push(ex.join("・") + "列車と交換");
      if (ev.length) tail.push(ev.join("・") + "列車を先に通す");
      if (!tail.length) tail.push("間隔をあける");
      proposals.push({ kind: "wait", trainId: c.trainId, trainNo: c.trainNo, station: c.station, addSec: c.addSec, notes: c.notes,
        text: c.trainNo + "列車を " + c.station + " で " + fmtD(c.addSec) + " 待たせて " + tail.join("、") });
      void parts;
    });
    // 運用の差し替え
    var plU = dia.unyo || [];
    fc.unyo.forEach(function (UA) {
      for (var i = 0; i + 1 < UA.trainIds.length; i++) {
        var L = fcById[UA.trainIds[i]], N = fcById[UA.trainIds[i + 1]], Np = planById[N && N.id];
        if (!L || !N || !Np || liveBy[N.no]) continue;
        var Lt = DiaCalc.trainTimes(L), Nplan = DiaCalc.trainTimes(Np).dep, delayN = DiaCalc.trainTimes(N).dep - Nplan;
        if (delayN < 180 || Lt.arr == null) continue;
        var best = null;
        fc.unyo.forEach(function (UB) {
          if (UB === UA) return;
          for (var k = 0; k + 1 < UB.trainIds.length; k++) {
            var M = fcById[UB.trainIds[k]], Mn = fcById[UB.trainIds[k + 1]], Mnp = planById[Mn && Mn.id];
            if (!M || !Mn || !Mnp || liveBy[Mn.no]) continue;
            var mt = DiaCalc.trainTimes(M), mnt = DiaCalc.trainTimes(Mn);
            if (mt.to !== Lt.to || mnt.from !== Lt.to || mt.arr == null || !(mt.arr < Lt.arr)) continue;
            if (mt.arr + turn > Nplan || mnt.dep < nowSec + 30) continue;
            var mnPlan = DiaCalc.trainTimes(Mnp).dep;
            var before = delayN + Math.max(0, mnt.dep - mnPlan);
            var after = Math.max(0, Lt.arr + turn - mnPlan) + Math.max(0, mt.arr + turn - Nplan);
            if (after < before && (!best || after < best.after)) best = { UB: UB, Mn: Mn, after: after, before: before };
          }
        });
        if (best) proposals.push({ kind: "swap", unyoA: UA.id, unyoB: best.UB.id, fromTrainId: N.id, toTrainId: best.Mn.id,
          text: UA.name + " の " + N.no + "列車から後ろと、" + best.UB.name + " の " + best.Mn.no + "列車から後ろを入れ替える (遅れの合計 " + fmtD(best.before) + " → " + fmtD(best.after) + ")" });
      }
    });
    void plU;
    return { proposals: proposals, forecastDia: rr.dia, changes: rr.changes, unresolved: rr.unresolved };
  };

  // 案が関係する運用の id
  DiaCalc.affectedUnyo = function (dia, p) {
    if (p.kind === "swap") return [p.unyoA, p.unyoB];
    var out = [];
    (dia.unyo || []).forEach(function (u) { if ((u.trainIds || []).indexOf(p.trainId) >= 0) out.push(u.id); });
    return out;
  };
  // 案をダイヤに反映した新しいダイヤ (元は変えない)。反映でぶつかりが増えたら自動で直す
  DiaCalc.applyProposal = function (dia, p, opts) {
    opts = opts || {};
    var turn = opts.turnaround != null ? opts.turnaround : LINES.turnaround;
    var d = clone(dia), before = countConflicts(d);
    var t = null;
    d.trains.forEach(function (x) { if (x.id === p.trainId) t = x; });
    if (p.kind === "wait" && t) {
      var idx = -1; t.stops.forEach(function (s, i) { if (s[0] === p.station && i < t.stops.length - 1) idx = i; });
      if (idx >= 0) {
        var old = DiaCalc.trainTimes(t).arr;
        t.stops = DiaCalc.extendWait(t.stops, idx, p.addSec, p.notes || []);
        propagateAfter(d, t.id, old, turn);
      }
    } else if (p.kind === "late" && t) {
      var old2 = DiaCalc.trainTimes(t).arr;
      t.stops = DiaCalc.shiftStops(t.stops, p.addSec);
      propagateAfter(d, t.id, old2, turn);
    } else if (p.kind === "swap") {
      var A = null, B = null;
      d.unyo.forEach(function (u) { if (u.id === p.unyoA) A = u; if (u.id === p.unyoB) B = u; });
      if (A && B) {
        var ia = A.trainIds.indexOf(p.fromTrainId), ib = B.trainIds.indexOf(p.toTrainId);
        if (ia >= 0 && ib >= 0) {
          var ta = A.trainIds.slice(ia), tb = B.trainIds.slice(ib);
          A.trainIds = A.trainIds.slice(0, ia).concat(tb);
          B.trainIds = B.trainIds.slice(0, ib).concat(ta);
        }
      }
    }
    if (countConflicts(d) > before) d = DiaCalc.resolveConflicts(d, { turnaround: turn }).dia;
    return d;
  };

  if (typeof window !== "undefined") window.DiaCalc = DiaCalc;
  if (typeof module !== "undefined" && module.exports) module.exports = DiaCalc;
})();

