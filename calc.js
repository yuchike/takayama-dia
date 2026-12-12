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

  if (typeof window !== "undefined") window.DiaCalc = DiaCalc;
  if (typeof module !== "undefined" && module.exports) module.exports = DiaCalc;
})();
