// 画面確認用のにせサーバー。/dia/?mock=1 のときだけ app.js が読み込む。
(function () {
  var C = window.DiaCalc;
  var USER = { id: "1", name: "テスト駅長" };
  var now0 = Date.now();
  var jstNow = new Date(now0 + 9 * 3600e3);
  var today = jstNow.toISOString().slice(0, 10);
  var secNow = jstNow.getUTCHours() * 3600 + jstNow.getUTCMinutes() * 60 + jstNow.getUTCSeconds();
  var base = Math.floor(secNow / 60) * 60 - 8 * 60; // いまの8分前から

  var seq = 0;
  function mkTrain(no, line, type, dir, from, to, off) {
    var stops = C.computeStops(line, type, dir, from, to, base + off * 60);
    return { id: "t_mock" + (++seq), no: no, line: line, type: type, dir: dir, stops: stops, note: "" };
  }
  var trains = [
    mkTrain("101", "T", "普通", "down", "京堂", "桜ヶ丘", 0),
    mkTrain("103", "T", "急行", "down", "京堂", "桜ヶ丘", 6),
    mkTrain("105", "T", "特急", "down", "京堂", "桜ヶ丘", 12),
    mkTrain("102", "T", "普通", "up", "桜ヶ丘", "京堂", 2),
    mkTrain("104", "T", "急行", "up", "桜ヶ丘", "京堂", 9),
    mkTrain("106", "T", "普通", "up", "桜ヶ丘", "京堂", 30),
    mkTrain("107", "T", "普通", "down", "京堂", "高山", 24),
    mkTrain("201", "A", "普通", "down", "高山", "足洗", 4),
    mkTrain("202", "A", "普通", "up", "足洗", "高山", 3),
    mkTrain("203", "A", "急行", "down", "高山", "足洗", 20),
    mkTrain("204", "A", "急行", "up", "足洗", "高山", 20),
    mkTrain("301", "K", "普通", "down", "京堂", "平城山", 5),
    // 予定ではもう出ているのに、ゲームの位置が届いていない列車 (運転整理の「遅らせる」案の見本)
    mkTrain("108", "T", "普通", "down", "京堂", "桜ヶ丘", 2),
    mkTrain("109", "T", "普通", "up", "桜ヶ丘", "京堂", 22)
  ];
  // 備考の見本 (4番目の要素)
  function noteStop(no, station, text) {
    trains.forEach(function (t) { if (t.no === no) t.stops.forEach(function (s) { if (s[0] === station) s[3] = text; }); });
  }
  noteStop("101", "西京堂", "交代");
  noteStop("101", "高山", "退避 105");
  noteStop("101", "山丘", "交換 102");
  noteStop("101", "北桜ヶ丘", "京急");
  noteStop("101", "桜ヶ丘", "回送へ折り返し");
  noteStop("102", "高山", "待避");
  trains.forEach(function (t) { if (t.no === "101") t.note = "3〜6入換 担当 持切"; });
  function ids(nos) { return nos.map(function (n) { return trains.filter(function (t) { return t.no === n; })[0].id; }); }
  var dias = [{
    id: "d_mock1", name: "テストダイヤ", date: today, updatedAt: now0, updatedBy: "テスト駅長",
    trains: trains,
    unyo: [
      { id: "u_mock1", name: "A1", trainIds: ids(["101", "102"]), crew: [{ userId: "11", name: "やまだ", role: "運転士" }], staffKey: "mockstaffkey0001" },
      { id: "u_mock2", name: "A2", trainIds: ids(["103", "106"]), crew: [], staffKey: "mockstaffkey0002" },
      { id: "u_mock3", name: "A3", trainIds: ids(["108", "109"]), crew: [{ userId: "12", name: "さとう", role: "運転士" }], staffKey: "mockstaffkey0003" }
    ]
  }];
  var activeId = "d_mock1";
  var MEMBERS = [{ id: "11", name: "やまだ", avatar: "" }, { id: "12", name: "さとう", avatar: "" }, { id: "13", name: "すずき", avatar: "" }];

  function clone(x) { return JSON.parse(JSON.stringify(x)); }
  function summary(d) { return { id: d.id, name: d.name, date: d.date, updatedAt: d.updatedAt, updatedBy: d.updatedBy, trainCount: d.trains.length, unyoCount: d.unyo.length }; }
  function find(id) { return dias.filter(function (d) { return d.id === id; })[0]; }

  // 動く列車: 予定を基準に、遅れをつけてゲームの位置を作る
  // 101 は約3分遅れ。108 と 202 は一覧に入れない = 予定では出発しているのに位置が届いていない
  var delays = { "101": 180, "103": 95, "105": 240, "102": 20, "104": -30, "201": 130 };
  function liveTrains() {
    var d = find(activeId); if (!d) return [];
    var nowSec = C.secondsOfDia(d.date, Date.now());
    var out = [];
    d.trains.forEach(function (t) {
      var delay = delays[t.no];
      if (delay == null) return;
      var p = C.positionAt(t, nowSec - delay);
      if (!p) return;
      var line = C.getLine(t.line), up = C.dirOf(t) === "up";
      var seg = p.segIdx, fr = p.frac;
      var from = up ? line.st[seg + 1] : line.st[seg], to = up ? line.st[seg] : line.st[seg + 1];
      out.push({ key: "unit" + t.no, no: t.no, line: t.line, from: from, to: to, progress: up ? 1 - fr : fr, speed: p.stopped ? 0 : 40 + (seg * 7) % 50, driver: "ドライバー" + t.no, unit: "5000系 " + t.no, at: Date.now() - 1000, delaySec: delay,
        station: p.stopped ? p.station : null, track: p.stopped ? "1" : null, stopped: !!p.stopped });
    });
    // 見本の固定データ: 高山 2番線に停車中 / 寺沢 待避線に停車中
    out.push({ key: "unit107", no: "107", line: "T", from: "高山", to: "西高山", progress: 0, speed: 0, driver: "ドライバー107", unit: "5000系 107", at: Date.now() - 2000, delaySec: 15, station: "高山", track: "2", stopped: true });
    out.push({ key: "unit106", no: "106", line: "T", from: "寺沢", to: "山丘", progress: 0, speed: 0, driver: "ドライバー106", unit: "5000系 106", at: Date.now() - 3000, delaySec: 70, station: "寺沢", track: "待避線", stopped: true });
    return out;
  }

  function json(status, body) {
    return Promise.resolve(new Response(JSON.stringify(body), { status: status, headers: { "Content-Type": "application/json" } }));
  }
  var realFetch = window.fetch.bind(window);
  window.fetch = function (url, o) {
    if (typeof url !== "string" || url.indexOf("/api/dia/") !== 0) return realFetch(url, o);
    var path = url.slice("/api/dia/".length), method = (o && o.method) || "GET";
    var body = o && o.body ? JSON.parse(o.body) : {};
    var q = "", qi = path.indexOf("?");
    if (qi >= 0) { q = decodeURIComponent(path.slice(qi + 1).replace(/^q=/, "")); path = path.slice(0, qi); }
    var parts = path.split("/");
    if (path === "public/timetable") {
      var pd = find(activeId);
      if (!pd) return json(200, { ok: true, active: null });
      return json(200, { ok: true, active: { name: pd.name, date: pd.date, trains: pd.trains.map(function (t) {
        return { no: t.no, line: t.line, type: t.type, dir: t.dir, stops: t.stops.map(function (s) { return [s[0], s[1] || "", s[2] || "", s[4] || ""]; }) };
      }) } });
    }
    if (path === "login") return json(200, { ok: true, session: "mock", user: USER });
    if (path === "me") return json(200, { ok: true, user: USER });
    if (path === "dias" && method === "GET") return json(200, { ok: true, dias: dias.map(summary), activeId: activeId });
    if (path === "dias" && method === "POST") {
      var nd = { id: "d_m" + Math.random().toString(36).slice(2, 8), name: body.name, date: body.date, updatedAt: Date.now(), updatedBy: USER.name, trains: [], unyo: [] };
      if (body.copyFrom && find(body.copyFrom)) { var src = clone(find(body.copyFrom)); nd.trains = src.trains; nd.unyo = src.unyo.map(function (u) { u.crew = []; return u; }); }
      dias.push(nd); return json(200, { ok: true, dia: clone(nd) });
    }
    if (parts[0] === "dias" && parts[1]) {
      var d = find(decodeURIComponent(parts[1]));
      if (!d) return json(404, { ok: false, message: "ダイヤが見つかりません" });
      if (parts[2] === "activate") { activeId = d.id; return json(200, { ok: true }); }
      if (parts[2] === "send-staff") {
        var res = [];
        d.unyo.forEach(function (u) {
          if (body.unyoId && body.unyoId !== u.id) return;
          u.crew.forEach(function (m) { res.push({ unyo: u.name, user: m.name, ok: m.name !== "さとう", message: m.name === "さとう" ? "DMが閉じていて送れませんでした" : "" }); });
        });
        return json(200, { ok: true, results: res });
      }
      if (method === "GET") return json(200, { ok: true, dia: clone(d) });
      if (method === "PUT") {
        if (body.baseUpdatedAt !== d.updatedAt) return json(409, { ok: false, message: "ほかの人が先に保存しました", dia: clone(d) });
        var nx = body.dia; nx.updatedAt = Date.now() + 1; nx.updatedBy = USER.name;
        nx.unyo.forEach(function (u) { if (!u.staffKey) u.staffKey = "mockkey" + Math.random().toString(36).slice(2, 10); });
        dias[dias.indexOf(d)] = nx; return json(200, { ok: true, dia: clone(nx) });
      }
      if (method === "DELETE") { dias.splice(dias.indexOf(d), 1); if (activeId === d.id) activeId = null; return json(200, { ok: true }); }
    }
    if (path === "members") {
      return json(200, { ok: true, members: MEMBERS.filter(function (m) { return m.name.indexOf(q) >= 0; }) });
    }
    if (path === "live") {
      var ad = find(activeId);
      return json(200, { ok: true, now: Date.now(), active: ad ? { id: ad.id, name: ad.name, date: ad.date } : null, game: { connected: true, lastAt: Date.now() - 1000 }, trains: liveTrains() });
    }
    if (parts[0] === "staff") {
      var found = null;
      dias.forEach(function (dd) { dd.unyo.forEach(function (u) { if (u.staffKey === parts[1]) found = { dia: dd, unyo: u }; }); });
      if (!found) return json(404, { ok: false, message: "見つかりません" });
      var byId = {}; found.dia.trains.forEach(function (t) { byId[t.id] = t; });
      var mine = found.unyo.trainIds.map(function (i) { return byId[i]; }).filter(Boolean);
      var refs = {};
      mine.forEach(function (t) { t.stops.forEach(function (s) { var re = /(交換|退避)\s*([^\s・、,]+)/g, mm; while ((mm = re.exec(s[3] || ""))) refs[mm[2]] = 1; }); });
      if (parts[2] === "live") {
        var nos = {}; mine.forEach(function (t) { nos[t.no] = 1; }); Object.keys(refs).forEach(function (n) { nos[n] = 1; });
        return json(200, { ok: true, now: Date.now(), active: true, game: true, trains: liveTrains().filter(function (p) { return nos[p.no]; }) });
      }
      var others = found.dia.trains.filter(function (t) { return refs[t.no] && mine.indexOf(t) < 0; });
      return json(200, { ok: true, dia: { name: found.dia.name, date: found.dia.date }, unyo: { name: found.unyo.name, crew: found.unyo.crew }, trains: clone(mine), others: clone(others) });
    }
    return json(404, { ok: false, message: "mock: 未対応 " + path });
  };
})();
