"use strict";
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
const KEY = "msfs-landing-v2", OLD_KEY = "msfs-italy-v1"; // OLD_KEY はイタリアだけだったころの記録
const CTY = Object.fromEntries(COUNTRIES.map((c) => [c.id, c]));

/* ---------- 保存 ---------- */
// G.c[国].runs[離陸空港のid].L[空港のid] = {on: 着陸済みか, d: 日付, ac: 機体, m: メモ, t: チェックした時刻}
// G.hide = 地図に出さない空港の種類 (KINDS の番号)
// G.air = {fav: よく使う機体の名前, add: 自分で登録した [名前, 種類]}。着陸の記録には機体の名前をそのまま入れる
// G.c[国].sum = 国別の画面に出す集計。空港データを読み込んでいない国でも出せるように、保存のたびに控えておく
const blank = (c) => ({ dep: null, tiers: CTY[c].on.slice(), ex: {}, custom: [], runs: {}, sum: null });
const isObj = (o) => !!o && typeof o === "object" && !Array.isArray(o);
function cleanCountry(c, x) {
  const s = blank(c);
  s.custom = (Array.isArray(x.custom) ? x.custom : []).filter((a) => isObj(a) && typeof a.id === "string" && isFinite(a.lat) && isFinite(a.lon))
    .map((a) => ({ id: a.id, code: String(a.code), name: String(a.name), reg: String(a.reg), lat: +a.lat, lon: +a.lon }));
  if (Array.isArray(x.tiers)) s.tiers = x.tiers.filter((t) => CTY[c].tiers.some((d) => d[0] === t));
  if (isObj(x.ex)) for (const k in x.ex) if (x.ex[k]) s.ex[k] = 1;
  if (isObj(x.runs)) for (const k in x.runs) {
    const L = {};
    const src = isObj(x.runs[k]) && isObj(x.runs[k].L) ? x.runs[k].L : {};
    for (const id in src) if (isObj(src[id])) {
      const r = src[id];
      L[id] = { on: !!r.on, d: /^\d{4}-\d\d-\d\d$/.test(r.d) ? r.d : "", ac: String(r.ac ?? ""), m: String(r.m ?? ""), t: +r.t || 0 };
    }
    s.runs[k] = { L };
  }
  if (typeof x.dep === "string") s.dep = x.dep;
  const u = x.sum;
  if (isObj(u)) s.sum = { dep: String(u.dep ?? ""), done: +u.done || 0, all: +u.all || 0, rd: +u.rd || 0, ra: +u.ra || 0, d: String(u.d ?? ""),
    deps: (Array.isArray(u.deps) ? u.deps : []).filter(isObj).map((p) => ({ dep: String(p.dep ?? ""), done: +p.done || 0 })) };
  return s;
}
const cleanAir = (x) => {
  const uniq = (A, f) => A.filter((v, i) => A.findIndex((w) => f(w) === f(v)) === i);
  const add = (Array.isArray(x?.add) ? x.add : []).filter((a) => Array.isArray(a) && typeof a[0] === "string" && a[0].trim()).map((a) => [a[0].trim().slice(0, 80), String(a[1] ?? "")]);
  return { fav: uniq((Array.isArray(x?.fav) ? x.fav : []).filter((n) => typeof n === "string" && n), (n) => n), add: uniq(add, (a) => a[0]) };
};
function clean(x) {
  if (isObj(x) && x.v === 1 && isObj(x.runs)) x = { v: 2, cur: "IT", c: { IT: x } };
  if (!isObj(x) || x.v !== 2 || !isObj(x.c)) return null;
  const g = { v: 2, cur: CTY[x.cur] ? x.cur : null, hide: (Array.isArray(x.hide) ? x.hide : []).filter((k) => [0, 1, 2].includes(k)), air: cleanAir(x.air), c: {} };
  for (const c in x.c) if (CTY[c] && isObj(x.c[c])) g.c[c] = cleanCountry(c, x.c[c]);
  return g;
}
function load() {
  for (const k of [KEY, OLD_KEY]) try { const g = clean(JSON.parse(localStorage.getItem(k))); if (g) return g; } catch (e) { /* 次を試す */ }
  return { v: 2, cur: null, hide: [], air: cleanAir(), c: {} };
}
function save() {
  if (S?.dep) S.sum = summary();
  try { localStorage.setItem(KEY, JSON.stringify(G)); } catch (e) { toast("保存できませんでした。ブラウザの設定や空き容量を確認してください"); }
}

/* ---------- 国と空港 ---------- */
// G=全体の記録 cur=いまの国 S=その国の記録 C=国の設定 D=地図と空港
let G, cur = null, S, C, D, REG, ALL, BY;
const BASES = {}; // 国 → 空港の配列 (コードのない飛行場は読み込んだら足す)
const toAp = ([id, code, iata, tier, ja, name, city, reg, lat, lon, x, y, rwy, sf, elev]) =>
  ({ id, code, iata, tier, ja, name, city, reg, lat, lon, x, y, rwy, sf, elev });
const lastTier = (c) => c.tiers[c.tiers.length - 1][0];
const loading = {};
function script(src) {
  return (loading[src] ||= new Promise((ok, ng) => {
    const e = document.createElement("script");
    e.src = src; e.onload = ok;
    e.onerror = () => { delete loading[src]; e.remove(); ng(new Error(src)); };
    document.head.append(e);
  }));
}
async function loadBase(c) {
  await script(`data/${c}.js`);
  BASES[c] ||= DATA[c].airports.map(toAp);
}
async function loadMore(c) {
  await loadBase(c);
  await script(`data/${c}-more.js`);
  if (!BASES[c].more) { BASES[c] = BASES[c].concat(MORE[c].map(toAp)); BASES[c].more = true; }
}
function rebuild() {
  const B = BASES[cur];
  ALL = B.concat(S.custom.map((a) => ({ iata: "", tier: 0, ja: "", city: "", rwy: 0, sf: "", elev: null, ...a, reg: REG[a.reg] ? a.reg : D.regions[0].id, ...toMap(a.lat, a.lon) })));
  BY = Object.fromEntries(ALL.map((a) => [a.id, a]));
}
// 国を開く。読み込めなかったときは false
let opening = 0;
async function openCountry(c) {
  const n = ++opening, s = G.c[c] || blank(c);
  show("busy"); $("busyMsg").textContent = `${CTY[c].ja}の空港を読み込んでいます…`; $("failB").hidden = true;
  try {
    await loadBase(c);
    const has = (id) => BASES[c].some((a) => a.id === id) || s.custom.some((a) => a.id === id);
    if (s.tiers.includes(lastTier(CTY[c])) || [s.dep, ...Object.keys(s.runs).filter((k) => Object.values(s.runs[k].L).some((r) => r.on))].some((k) => k && !has(k))) await loadMore(c);
  } catch (e) {
    if (n !== opening) return false;
    $("busyMsg").textContent = `${CTY[c].ja}の空港データを読み込めませんでした。通信の状態を確認してください。`;
    $("failB").hidden = false; $("retry").onclick = () => openCountry(c);
    return false;
  }
  if (n !== opening) return false;
  cur = c; C = CTY[c]; D = DATA[c]; S = G.c[c] ||= s;
  REG = Object.fromEntries(D.regions.map((r) => [r.id, r]));
  rebuild();
  if (!BY[S.dep]) S.dep = null;
  open = sel = picked = view = null; limit = 60; $("stC").value = "";
  const ro = D.regions.map((r) => `<option value="${r.id}">${esc(r.ja)}</option>`).join("");
  $("mReg").innerHTML = `<option value="">${C.ja}全体</option>` + ro;
  $("fReg").innerHTML = `<option value="">すべての${C.unit}</option>` + ro;
  $("aR").innerHTML = ro; $("aRL").textContent = C.unit;
  $("q").value = $("fSt").value = "";
  $("svg").innerHTML = D.regions.map((r) => `<path class="land" d="${r.d}"/>`).join("") + "<g></g>";
  $("credit").textContent = C.credit;
  $("mReg").hidden = $("fReg").hidden = D.regions.length < 2;
  if (S.dep) { G.cur = c; save(); }
  render();
  return true;
}
// 追加した空港の地図の位置。近くの空港の緯度経度と座標から1次式を当てはめて求める
function toMap(lat, lon) {
  const w = Math.cos(lat * Math.PI / 180), B = BASES[cur];
  const N = B.map((a) => ({ a, u: (a.lon - lon) * w, v: a.lat - lat })).sort((p, q) => Math.hypot(p.u, p.v) - Math.hypot(q.u, q.v)).slice(0, 12);
  const m = (f) => N.reduce((s, p) => s + f(p), 0) / N.length;
  const mu = m((p) => p.u), mv = m((p) => p.v), uu = m((p) => (p.u - mu) ** 2), vv = m((p) => (p.v - mv) ** 2), uv = m((p) => (p.u - mu) * (p.v - mv));
  const det = uu * vv - uv * uv, [x0, y0, x1, y1] = D.view;
  const at = (k, lo, hi) => {
    const mk = m((p) => p.a[k]), ku = m((p) => (p.u - mu) * (p.a[k] - mk)), kv = m((p) => (p.v - mv) * (p.a[k] - mk));
    const z = det > 1e-9 ? mk - ((ku * vv - kv * uv) * mu + (kv * uu - ku * uv) * mv) / det : N[0].a[k];
    return Math.min(hi - 8, Math.max(lo + 8, z));
  };
  return { x: at("x", x0, x1), y: at("y", y0, y1) };
}

const L = () => (S.runs[S.dep] ||= { L: {} }).L;
const landed = (a) => !!L()[a.id]?.on;
const inTier = (a) => a.tier === 0 || S.tiers.includes(a.tier);
const targets = () => ALL.filter((a) => inTier(a) && !S.ex[a.id]);
const title = (a) => a.ja || a.name;
const label = (a) => `${a.code} ${title(a)}`;
// 離陸空港ごとの集計。着陸が1つもない離陸空港は、いま使っているものだけ入れる
const runStats = (T) => Object.keys(S.runs).filter((k) => BY[k]).map((k) => {
  const l = S.runs[k].L, A = T.filter((a) => l[a.id]?.on), on = Object.values(l).filter((r) => r.on);
  return { id: k, any: on.length, done: A.length, nm: A.reduce((s, a) => s + nav(a, BY[k]).nm, 0), d: on.reduce((m, r) => (r.d > m ? r.d : m), "") };
}).filter((r) => r.any || r.id === S.dep).sort((p, q) => q.done - p.done || p.id.localeCompare(q.id));
const summary = () => {
  const T = targets(), R = {};
  let done = 0;
  for (const a of T) { const on = landed(a), r = (R[a.reg] ||= [0, 0]); r[1]++; if (on) { done++; r[0]++; } }
  const V = Object.values(R);
  return { dep: label(BY[S.dep]), done, all: T.length, rd: V.filter((r) => r[0] === r[1]).length, ra: V.length, d: Object.values(L()).filter((r) => r.on).reduce((m, r) => (r.d > m ? r.d : m), ""),
    deps: runStats(T).filter((r) => r.id !== S.dep).map((r) => ({ dep: label(BY[r.id]), done: r.done })) };
};
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
// ひらがなでもカタカナの名前を探せるようにする
const norm = (s) => s.normalize("NFKD").replace(/[\u0300-\u036f\u30fb・\s'’\-–]/g, "").replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60)).toLowerCase();
const hay = new WeakMap();
const match = (a, q) => {
  if (!hay.has(a)) hay.set(a, norm([a.code, a.iata, a.ja, a.name, a.city, REG[a.reg].ja, REG[a.reg].name].join("|")));
  return hay.get(a).includes(norm(q));
};

/* ---------- 距離と方位 ---------- */
function nav(a, o = BY[S.dep]) {
  const r = Math.PI / 180, p1 = o.lat * r, p2 = a.lat * r, dl = (a.lon - o.lon) * r;
  const h = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  const nm = 2 * 3440.065 * Math.asin(Math.sqrt(h));
  const brg = Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)) / r;
  return { nm, brg: String(Math.round((brg + 360) % 360) || 360).padStart(3, "0") };
}
const nmTxt = (n) => Math.round(n).toLocaleString() + " nm";
const kmTxt = (n) => Math.round(n * 1.852).toLocaleString() + " km";

/* ---------- 機体 ---------- */
const OWN = "自分で登録した機体", EDITION = { S: "スタンダード版", D: "デラックス版", P: "プレミアムデラックス版", A: "アビエーター版", M: "発売後の追加機体" };
const MASTER = AIRCRAFT.flatMap(([kind, E]) => Object.entries(E).flatMap(([e, A]) => A.map((name) => ({ name, kind, ed: EDITION[e] }))));
const byName = (a, b) => a.name.localeCompare(b.name, "en", { numeric: true });
const planes = () => [...G.air.add.map(([name, kind]) => ({ name, kind, ed: OWN, own: true })), ...MASTER];
// 最近の着陸で使った機体を新しい順に
function recentPlanes(n) {
  const t = {};
  for (const s of Object.values(G.c)) for (const k in s.runs) for (const r of Object.values(s.runs[k].L)) if (r.on && r.ac) t[r.ac] = Math.max(t[r.ac] || 0, r.t);
  return Object.keys(t).sort((a, b) => t[b] - t[a]).slice(0, n);
}
function planeOptions(now) {
  const P = planes(), known = new Set(P.map((p) => p.name)), fav = G.air.fav.filter((n) => known.has(n));
  let hit = !now;
  const opt = (n) => { const on = !hit && n === now; if (on) hit = true; return `<option value="${esc(n)}"${on ? " selected" : ""}>${esc(n)}</option>`; };
  const part = (label, A) => (A.length ? `<optgroup label="${esc(label)}">${A.map(opt).join("")}</optgroup>` : "");
  const recent = recentPlanes(5).filter((n) => !fav.includes(n));
  return `<option value="">選んでいません</option>${now && !known.has(now) && !recent.includes(now) ? opt(now) : ""}<option value="+">＋ 一覧に無い機体を登録…</option>`
    + part("よく使う機体", fav) + part("最近使った機体", recent) + part(OWN, P.filter((p) => p.own).sort(byName).map((p) => p.name))
    + AIRCRAFT.map(([k]) => part(k, P.filter((p) => !p.own && p.kind === k).sort(byName).map((p) => p.name))).join("");
}
function renderPlanes() {
  const q = norm($("acQ").value), F = planes().filter((p) => !q || norm(p.name + "|" + p.kind + "|" + p.ed).includes(q));
  const line = (p) => `<div class="acr"><span>${esc(p.name)}<small>${esc(p.own ? p.kind : p.ed)}</small></span>${p.own ? `<button class="del" data-acdel="${esc(p.name)}" aria-label="${esc(p.name)} を削除">削除</button>` : ""}<button data-fav="${esc(p.name)}" aria-pressed="${G.air.fav.includes(p.name)}" aria-label="${esc(p.name)} をよく使う機体にする">${G.air.fav.includes(p.name) ? "★" : "☆"}</button></div>`;
  $("acL").innerHTML = [[OWN, F.filter((p) => p.own)], ...AIRCRAFT.map(([k]) => [k, F.filter((p) => !p.own && p.kind === k)])]
    .filter((g) => g[1].length).map(([k, A]) => `<h3>${esc(k)}（${A.length}）</h3>${A.sort(byName).map(line).join("")}`).join("") || `<div class="none">見つかりません。「機体を登録する」で追加できます</div>`;
}
// 機体を登録するダイアログ。登録した (またはすでにある) 名前を返す。やめたら null
function askPlane() {
  const d = $("ad"); let got = null;
  $("adN").value = $("adE").textContent = "";
  $("adK").innerHTML = [...AIRCRAFT.map((a) => a[0]), "そのほか"].map((k) => `<option>${esc(k)}</option>`).join("");
  $("adX").onclick = () => d.close();
  $("adF").onsubmit = (e) => {
    e.preventDefault();
    const name = $("adN").value.trim().replace(/\s+/g, " "), same = planes().find((p) => norm(p.name) === norm(name));
    if (!name || name === "+") { $("adE").textContent = "機体の名前を入れてください"; return; }
    if (!same) { G.air.add.push([name, $("adK").value]); save(); }
    got = same ? same.name : name;
    toast(same ? `${got} はすでに登録されています` : `${got} を登録しました`);
    d.close();
  };
  d.showModal();
  return new Promise((ok) => d.addEventListener("close", () => ok(got), { once: true }));
}

/* ---------- 空港の行 ---------- */
let open = null; // 開いている行 "場所:id"
function row(a, where) {
  const r = L()[a.id] || {}, on = !!r.on, n = nav(a), k = where + ":" + a.id, isDep = a.id === S.dep, i = esc(a.id);
  const rw = a.rwy ? a.rwy.toLocaleString() + " m" + ({ p: "（舗装）", u: "（未舗装）" }[a.sf] || "") : "不明";
  let h = `<div class="ap${on ? " done" : ""}"><div class="hd"><button class="ck" data-ck="${i}" aria-pressed="${on}" aria-label="${esc(label(a))} に着陸済み"><i>✓</i></button>
<button class="op" data-op="${esc(k)}" aria-expanded="${open === k}"><span class="n"><b><span class="code">${esc(a.code)}</span>${esc(title(a))}</b><small>${esc(REG[a.reg].ja)}${!a.ja && a.city ? "・" + esc(a.city) : ""}${on && r.d ? "・" + esc(r.d.replace(/-/g, "/")) + " 着陸" : ""}${isDep ? "・離陸空港" : ""}</small></span>
<span class="d">${isDep ? "—" : nmTxt(n.nm)}<small>${isDep ? "" : n.brg + "°"}</small></span></button></div>`;
  if (open === k) h += `<div class="body"><dl class="kv"><dt>名前</dt><dd>${esc(a.name)}${a.iata ? "（" + esc(a.iata) + "）" : ""}</dd>${a.city ? `<dt>所在地</dt><dd>${esc(a.city)}</dd>` : ""}<dt>最長滑走路</dt><dd>${rw}</dd>${a.elev != null ? `<dt>標高</dt><dd>${a.elev.toLocaleString()} ft</dd>` : ""}<dt>緯度・経度</dt><dd>${a.lat}, ${a.lon}</dd></dl>
<div class="fields"><label>着陸日<input type="date" data-f="d" data-id="${i}" value="${esc(r.d)}"></label><label>機体<select data-f="ac" data-id="${i}">${planeOptions(r.ac)}</select></label><label>メモ<input data-f="m" data-id="${i}" value="${esc(r.m)}" maxlength="500"></label></div>
<div class="btns">${where === "map" ? "" : `<button class="btn" data-map="${i}">地図で見る</button>`}${a.tier === 0 ? `<button class="btn" data-del="${i}">追加した空港を削除</button>` : `<button class="btn" data-ex="${i}">対象から外す</button>`}</div></div>`;
  return h + "</div>";
}

/* ---------- 画面 ---------- */
let tab = "prog", limit = 60, picked = null, sel = null;
const per = (a, b) => (b ? (a / b) * 100 : 0);
// 達成していないのに 100% と出ないように切り捨てる
const pctTxt = (a, b) => (Math.floor(per(a, b) * 10) / 10).toFixed(a === b ? 0 : 1) + "%";
const bar = (a, b) => `<i style="width:${per(a, b)}%"></i>`;

function renderProg() {
  const T = targets(), done = T.filter(landed), todo = T.filter((a) => !landed(a));
  $("pct").textContent = pctTxt(done.length, T.length);
  $("cnt").textContent = !T.length ? "対象の空港がありません。設定で選んでください" : todo.length ? `${done.length} / ${T.length} 空港に着陸（残り ${todo.length}）` : `${T.length} 空港すべてに着陸しました。制覇です`;
  $("mainBar").innerHTML = bar(done.length, T.length);
  const far = done.map((a) => [nav(a).nm, a]).sort((p, q) => q[0] - p[0]), total = far.reduce((s, f) => s + f[0], 0);
  const per1 = Object.fromEntries(D.regions.map((r) => [r.id, [r, 0, 0]]));
  for (const a of T) { per1[a.reg][2]++; if (landed(a)) per1[a.reg][1]++; }
  const rs = Object.values(per1).filter((r) => r[2]);
  $("facts").innerHTML = [...(D.regions.length > 1 ? [[`制覇した${C.unit}`, rs.filter((r) => r[1] === r[2]).length + " / " + rs.length]] : []),
    ["総飛行距離（片道の合計）", `${nmTxt(total)}<br>${kmTxt(total)}`],
    ["いちばん遠い着陸", far.length ? `${esc(far[0][1].code)}（${nmTxt(far[0][0])}）` : "—"]].map((f) => `<div>${f[0]}<b>${f[1]}</b></div>`).join("");
  if (picked && !todo.some((a) => a.id === picked)) picked = null;
  const nx = picked ? [BY[picked]] : todo.map((a) => [a.id === S.dep ? 1e9 : nav(a).nm, a]).sort((a, b) => a[0] - b[0]).slice(0, 3).map((p) => p[1]);
  $("next").innerHTML = nx.map((a) => row(a, "next")).join("") || `<div class="empty">行き先は残っていません</div>`;
  $("near").hidden = !picked; $("rnd").hidden = !todo.length;
  $("deps").innerHTML = runStats(T).map((r) => `<button data-dep="${esc(r.id)}" aria-current="${r.id === S.dep}"><span><b>${esc(label(BY[r.id]))}</b><b>${pctTxt(r.done, T.length)}</b></span>
<div class="bar">${bar(r.done, T.length)}</div>
<small>${r.done.toLocaleString()} / ${T.length.toLocaleString()} 空港${r.d ? "・最後の着陸 " + esc(r.d.replace(/-/g, "/")) : ""}</small>
<small>総飛行距離 ${nmTxt(r.nm)}（${kmTxt(r.nm)}）</small>${r.id === S.dep ? "<small>いま表示中</small>" : ""}</button>`).join("");
  $("regH").textContent = `${C.unit}ごとの進捗`;
  $("regs").closest(".card").hidden = D.regions.length < 2;
  $("regs").innerHTML = rs.map(([r, a, b]) => `<button class="reg" data-reg="${r.id}"><span>${esc(r.ja)}<b>${a} / ${b}</b></span><div class="bar">${bar(a, b)}</div></button>`).join("");
  const rec = ALL.filter(landed).sort((a, b) => { const p = L()[a.id], q = L()[b.id]; return q.d.localeCompare(p.d) || q.t - p.t; }).slice(0, 5);
  $("recent").innerHTML = rec.map((a) => row(a, "rec")).join("") || `<div class="empty">着陸した空港にチェックをつけると、ここに並びます</div>`;
}

// 点は線の長さ0の丸い端で描く。空港が1万を超えても1本の path で済む
const dots = (A, k, col, cap) => (A.length ? `<path data-k="${k}" d="${A.map((a) => `M${a.x},${a.y}h0`).join("")}" fill="none" stroke="${col}" stroke-linecap="${cap}"/>` : "");
// 地図で分けて見せる空港の種類。大きい丸・四角・小さい丸で描く
const KINDS_S = ["主要", "ICAO小型", "そのほか"]; // ボタン用の短い名前
const KINDS = ["主要な空港", "ICAOコードのある小さな飛行場", "そのほかの飛行場"];
const kindOf = (t) => { const last = lastTier(C); return t === last ? 2 : t === last - 1 ? 1 : 0; };
const shown = () => targets().filter((a) => !G.hide.includes(kindOf(a.tier)));
function renderKinds() {
  const n = [0, 0, 0], d = [0, 0, 0];
  for (const a of targets()) { const k = kindOf(a.tier); n[k]++; if (landed(a)) d[k]++; }
  $("kinds").innerHTML = KINDS.map((name, k) => {
    const all = C.tiers.filter((t) => kindOf(t[0]) === k).reduce((m, t) => m + t[3], 0);
    if (!all && !n[k]) return "";
    return `<button data-kind="${k}" title="${name}" aria-label="${name}" aria-pressed="${!!n[k] && !G.hide.includes(k)}"${n[k] ? "" : ` class="off"`}><i class="k${k}"></i><span>${KINDS_S[k]}</span><small>${n[k] ? `${d[k].toLocaleString()}/${n[k].toLocaleString()}` : `対象外 ${all.toLocaleString()}`}</small></button>`;
  }).join("");
}
// 種類の表示を切り替える。着陸の対象に入っていない種類は、対象に加えるかを聞く
async function toggleKind(k) {
  if (targets().some((a) => kindOf(a.tier) === k)) G.hide = G.hide.includes(k) ? G.hide.filter((x) => x !== k) : [...G.hide, k];
  else {
    const add = C.tiers.filter((t) => kindOf(t[0]) === k && !S.tiers.includes(t[0])), n = add.reduce((m, t) => m + t[3], 0), c = cur;
    if (!add.length) return toast("この種類の空港は、すべて対象から外しています。設定から戻せます");
    if (!await ask(`「${KINDS[k]}」は着陸の対象に入っていません。対象に加えて地図に出しますか？ 目標が ${n.toLocaleString()} 空港増えます（設定で元に戻せます）。`, "加える")) return;
    if (add.some((t) => t[0] === lastTier(C)) && !await needMore()) return;
    if (c !== cur) return;
    S.tiers = [...S.tiers, ...add.map((t) => t[0])].sort(); G.hide = G.hide.filter((x) => x !== k);
    toast(`対象は ${targets().length.toLocaleString()} 空港です`);
  }
  if (sel && !shown().some((a) => a.id === sel)) sel = null;
  save(); render();
  $("kinds").querySelector(`[data-kind="${k}"]`)?.focus({ preventScroll: true });
}
const MAX_ZOOM = 60;
let view = null; // いま映している範囲 {x, y, w, h}。null なら選んだ地域に合わせる
// 範囲 [x0, y0, x1, y1] が入る、地図の枠と同じ縦横比の四角
function fit([x0, y0, x1, y1], pad = 0) {
  const b = $("svg").getBoundingClientRect(), W = x1 - x0 + 2 * pad, H = y1 - y0 + 2 * pad, u = Math.max(W / b.width, H / b.height);
  const w = b.width * u, h = b.height * u;
  return { x: (x0 + x1 - w) / 2, y: (y0 + y1 - h) / 2, w, h };
}
const whole = () => fit(D.view);
// (x, y) の画面上の位置を保ったまま、横幅を w にする
function zoomTo(w, x, y) {
  const F = whole(), k = Math.min(F.w, Math.max(F.w / MAX_ZOOM, w)) / view.w;
  view = { x: x - (x - view.x) * k, y: y - (y - view.y) * k, w: view.w * k, h: view.h * k };
  applyView();
}
const zoomBy = (k) => zoomTo(view.w / k, view.x + view.w / 2, view.y + view.h / 2);
// 映す範囲を反映する。点や線は拡大しても画面上の太さがほぼ変わらないように、太さだけ直す
function applyView() {
  const F = whole(), svg = $("svg"), z = F.w / view.w, u = view.w / svg.getBoundingClientRect().width;
  view.x = Math.min(F.x + F.w - view.w, Math.max(F.x, view.x));
  view.y = Math.min(F.y + F.h - view.h, Math.max(F.y, view.y));
  svg.setAttribute("viewBox", [view.x, view.y, view.w, view.h].join(" "));
  // data-k は「種類 + 層」。層は t=未着陸の枠 u=その内側 e=着陸済みの縁 d=着陸済み
  const nums = (svg.lastChild.dataset.n || "0,0,0").split(","), size = {};
  nums.forEach((n, k) => {
    const R = Math.min([6.5, 5.2, 3.6][k], (n > 3000 ? 1.5 : n > 1200 ? 2 : n > 400 ? 2.8 : n > 160 ? 3.8 : 5) * [1.1, 0.9, 0.75][k] * Math.sqrt(z)), g = Math.max(R, [3.6, 3.1, 2.6][k]);
    size[k + "t"] = R; size[k + "u"] = R - Math.min(2, R * 0.45); size[k + "e"] = g + 1; size[k + "d"] = g;
  });
  svg.querySelectorAll("[data-k]").forEach((e) => e.setAttribute("stroke-width", 2 * size[e.dataset.k] * u));
  svg.querySelectorAll("[data-at]").forEach((e) => e.setAttribute("transform", `translate(${e.dataset.at}) scale(${u})`));
  const l = svg.querySelector("line");
  if (l) { l.setAttribute("stroke-width", 2 * u); l.setAttribute("stroke-dasharray", `${6 * u} ${4 * u}`); }
  const on = z > 1.01;
  svg.classList.toggle("zoomed", on);
  $("zOut").disabled = $("zAll").disabled = !on; $("zIn").disabled = z > MAX_ZOOM * 0.99;
}
function renderMap() {
  const g = $("mReg").value, svg = $("svg"), dep = BY[S.dep], s = sel && BY[sel];
  const K = [[], [], []];
  for (const a of shown()) K[kindOf(a.tier)].push(a);
  renderKinds();
  let h = "";
  if (s && s !== dep) h += `<line x1="${dep.x}" y1="${dep.y}" x2="${s.x}" y2="${s.y}" stroke="var(--acc)"/>`;
  const cap = ["round", "square", "round"], todo = K.map((A) => A.filter((a) => !landed(a))), done = K.map((A) => A.filter(landed));
  // 数の多い小さな飛行場を下に、主要な空港を上に重ねる。着陸済みはいちばん上
  for (const k of [2, 1, 0]) h += dots(todo[k], k + "t", `var(--g${k})`, cap[k]) + dots(todo[k], k + "u", "var(--panel)", cap[k]);
  for (const k of [2, 1, 0]) h += dots(done[k], k + "e", "var(--panel)", cap[k]) + dots(done[k], k + "d", "var(--ok)", cap[k]);
  h += `<g data-at="${dep.x},${dep.y}"><rect x="-7" y="-7" width="14" height="14" transform="rotate(45)" fill="var(--acc)" stroke="var(--panel)" stroke-width="1.5"/></g>`;
  if (s) h += `<g data-at="${s.x},${s.y}"><circle r="11" fill="none" stroke="var(--ink)" stroke-width="2"/></g>`;
  svg.lastChild.innerHTML = h; svg.lastChild.dataset.n = K.map((A) => A.length).join();
  if (!view) { const b = g && REG[g].b; view = b ? fit(b, Math.max(b[2] - b[0], b[3] - b[1]) * 0.06 + 2) : whole(); const F = whole(); if (view.w > F.w) view = F; }
  applyView();
  $("mSel").innerHTML = s ? row(s, "map") : "";
}

/* 指・マウスでの拡大と移動 */
{
  const svg = $("svg"), P = new Map(); // 触れている指
  let moved = false, raf = 0;
  const at = (x, y) => { const b = svg.getBoundingClientRect(); return [view.x + ((x - b.left) / b.width) * view.w, view.y + ((y - b.top) / b.height) * view.h]; };
  const mid = () => { const [a, b] = [...P.values()]; return b ? [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.hypot(a[0] - b[0], a[1] - b[1])] : [a[0], a[1], 0]; };
  let grab = null; // つかんだときの {地図の点, 指の間隔, 横幅}
  const regrab = () => { const m = P.size && mid(); grab = m ? { p: at(m[0], m[1]), d: m[2], w: view.w, x: m[0], y: m[1] } : null; };
  const follow = () => {
    raf = 0; if (!grab || !P.size) return;
    const m = mid(), b = svg.getBoundingClientRect(), F = whole();
    const w = grab.d > 0 ? Math.min(F.w, Math.max(F.w / MAX_ZOOM, (grab.w * grab.d) / Math.max(m[2], 1))) : view.w, h = (w * b.height) / b.width;
    view = { x: grab.p[0] - ((m[0] - b.left) / b.width) * w, y: grab.p[1] - ((m[1] - b.top) / b.height) * h, w, h };
    applyView();
  };
  svg.addEventListener("pointerdown", (e) => {
    if (e.button || P.size > 1) return;
    if (!P.size) moved = false;
    P.set(e.pointerId, [e.clientX, e.clientY]); regrab();
    if (P.size === 2) { moved = true; for (const id of P.keys()) svg.setPointerCapture(id); }
  });
  svg.addEventListener("pointermove", (e) => {
    if (!P.has(e.pointerId)) return;
    P.set(e.pointerId, [e.clientX, e.clientY]);
    if (!moved) {
      if (Math.hypot(e.clientX - grab.x, e.clientY - grab.y) < 6 || !svg.classList.contains("zoomed")) return;
      moved = true; svg.setPointerCapture(e.pointerId); svg.classList.add("drag");
    }
    raf ||= requestAnimationFrame(follow);
  });
  const up = (e) => { if (P.delete(e.pointerId)) { if (raf) { cancelAnimationFrame(raf); raf = 0; } regrab(); if (!P.size) svg.classList.remove("drag"); } };
  svg.addEventListener("pointerup", (e) => { if (raf) { cancelAnimationFrame(raf); follow(); } up(e); });
  svg.addEventListener("pointercancel", up);
  svg.addEventListener("pointerleave", (e) => { if (!svg.hasPointerCapture(e.pointerId)) up(e); });
  // 動かしたあとの click で空港を選ばない
  svg.addEventListener("click", (e) => { if (moved) { e.stopImmediatePropagation(); moved = false; } }, true);
  svg.addEventListener("wheel", (e) => {
    if (e.deltaY > 0 && !svg.classList.contains("zoomed")) return; // 全体が見えているときの下方向はページを動かす
    e.preventDefault();
    const px = e.deltaY * (e.deltaMode === 1 ? 30 : e.deltaMode === 2 ? 300 : 1);
    zoomTo(view.w * Math.exp(Math.max(-150, Math.min(150, px)) * (e.ctrlKey ? 0.01 : 0.003)), ...at(e.clientX, e.clientY));
  }, { passive: false });
  $("zIn").onclick = () => zoomBy(1.8);
  $("zOut").onclick = () => zoomBy(1 / 1.8);
  $("zAll").onclick = () => { $("mReg").value = ""; view = null; renderMap(); };
}

function renderList() {
  const T = targets(), q = $("q").value.trim(), g = $("fReg").value, st = $("fSt").value;
  const F = T.filter((a) => (!q || match(a, q)) && (!g || a.reg === g) && (!st || landed(a) === (st === "done")));
  const by = { near: (a) => nav(a).nm, far: (a) => -nav(a).nm, rwyL: (a) => -a.rwy, rwyS: (a) => a.rwy || 1e9 }[$("sort").value];
  const K = new Map(F.map((a) => [a, by ? by(a) : 0]));
  F.sort((a, b) => K.get(a) - K.get(b) || a.code.localeCompare(b.code));
  $("lCnt").textContent = `${F.length} 空港（着陸済み ${F.filter(landed).length}）`;
  $("lst").innerHTML = F.slice(0, limit).map((a) => row(a, "list")).join("") || `<div class="empty">条件に合う空港がありません</div>`;
  $("more").hidden = F.length <= limit;
}

/* ---------- 国別 ---------- */
const AREAS = ["東アジア", "東南アジア", "南アジア", "中央アジア", "中東・コーカサス", "ヨーロッパ", "北アフリカ", "西アフリカ", "中部アフリカ", "東アフリカ", "南部アフリカ", "北米", "中米・カリブ海", "南米", "オセアニア"];
function cards(q) {
  const hit = COUNTRIES.filter((c) => !q || norm(c.ja + "|" + c.id + "|" + c.area).includes(norm(q)));
  const on = hit.filter((c) => G.c[c.id]?.dep && G.c[c.id].sum), rest = hit.filter((c) => !on.includes(c));
  const big = (c) => {
    const u = G.c[c.id].sum;
    return `<button data-c="${c.id}" aria-current="${c.id === cur && !!S?.dep}"><span><b>${c.ja}</b><b>${pctTxt(u.done, u.all)}</b></span>
<div class="bar">${bar(u.done, u.all)}</div>
<small>${u.done.toLocaleString()} / ${u.all.toLocaleString()} 空港${u.ra > 1 ? `・制覇した${c.unit} ${u.rd} / ${u.ra}` : ""}</small>
<small>離陸空港 ${esc(u.dep)}${u.d ? "・最後の着陸 " + esc(u.d.replace(/-/g, "/")) : ""}</small>${u.deps.length ? `<small>ほかの離陸空港: ${u.deps.slice(0, 5).map((p) => `${esc(p.dep)} ${pctTxt(p.done, u.all)}`).join("、")}${u.deps.length > 5 ? ` ほか${u.deps.length - 5}か所` : ""}</small>` : ""}</button>`;
  };
  const small = (c) => `<button data-c="${c.id}"><b>${c.ja}</b><small>${c.tiers.filter((t) => c.on.includes(t[0])).reduce((n, t) => n + t[3], 0).toLocaleString()} 空港</small></button>`;
  const part = (name, A, f, cls) => (A.length ? `<h3 class="grp"${cls && ` data-a="${A[0].area}"`}>${name}</h3><div class="cty${cls}">${A.map(f).join("")}</div>` : "");
  const jump = q ? "" : `<div class="btns jump" aria-label="地域へ移動">${AREAS.filter((a) => rest.some((c) => c.area === a)).map((a) => `<button class="btn" data-jump="${a}">${a}</button>`).join("")}</div>`;
  return jump + part("挑戦中", on, big, "") + AREAS.map((a) => part(on.length ? a + "（まだ始めていない国）" : a, rest.filter((c) => c.area === a).sort((x, y) => x.ja.localeCompare(y.ja, "ja")), small, " sm")).join("")
    || `<div class="empty">見つかりません</div>`;
}
function renderWorld() {
  const U = COUNTRIES.map((c) => G.c[c.id]?.dep && G.c[c.id].sum).filter(Boolean), t = (k) => U.reduce((n, u) => n + u[k], 0);
  $("wN").textContent = t("done").toLocaleString();
  $("wT").textContent = "空港に着陸（全部の国の合計）";
  $("wF").innerHTML = [["挑戦中の国", `${U.length} / ${COUNTRIES.length}`], ["制覇した国", U.filter((u) => u.all && u.done === u.all).length], ["始めた国の達成率", pctTxt(t("done"), t("all"))]].map((f) => `<div>${f[0]}<b>${f[1]}</b></div>`).join("");
  $("wList").innerHTML = cards($("wQ").value.trim());
}
/* ---------- 統計 ---------- */
// 国の全ての飛行場のうち、着陸した数。離陸空港が違っても同じ飛行場は1つと数える。
// 空港データを読み込まなくても出せるように、飛行場の数は国の一覧の数を使う
function landStats(c) {
  const s = G.c[c.id] || blank(c.id), land = new Set();
  const all = c.tiers.reduce((m, t) => m + t[3], 0) + s.custom.length - Object.keys(s.ex).length;
  for (const r of Object.values(s.runs)) for (const id in r.L) if (r.L[id].on && !s.ex[id]) land.add(id);
  return { c, all, done: land.size };
}
// 飛行場の多い国でも、小さい割合が 0% にならないように、0 でない桁から2桁まで出す (切り捨て)
function finePct(a, b) {
  if (!a || !b) return "0%";
  if (a >= b) return "100%";
  const p = (a / b) * 100, k = Math.max(1, 1 - Math.floor(Math.log10(p)));
  return (Math.floor(p * 10 ** k + 1e-9) / 10 ** k).toFixed(k) + "%";
}
function renderStat() {
  const A = COUNTRIES.map(landStats), sum = (k) => A.reduce((m, r) => m + r[k], 0), num = (x) => x.toLocaleString();
  const put = (id, r, facts) => {
    $(id + "P").textContent = finePct(r.done, r.all);
    $(id + "N").textContent = `${num(r.done)} / ${num(r.all)} 飛行場に着陸`;
    $(id + "B").innerHTML = bar(r.done, r.all);
    $(id + "F").innerHTML = facts.map((f) => `<div>${f[0]}<b>${f[1]}</b></div>`).join("");
  };
  const now = CTY[$("stC").value] ? $("stC").value : cur;
  $("stC").innerHTML = AREAS.map((a) => `<optgroup label="${a}">${COUNTRIES.filter((c) => c.area === a).sort((x, y) => x.ja.localeCompare(y.ja, "ja")).map((c) => `<option value="${c.id}"${c.id === now ? " selected" : ""}>${c.ja}</option>`).join("")}</optgroup>`).join("");
  const r = A.find((x) => x.c.id === now), t = { done: sum("done"), all: sum("all") };
  put("st", r, [["残り", `${num(r.all - r.done)} 飛行場`]]);
  put("sa", t, [["残り", `${num(t.all - t.done)} 飛行場`], ["着陸した国", `${A.filter((x) => x.done).length} / ${A.length}`]]);
  $("stL").innerHTML = A.filter((x) => x.done).sort((x, y) => y.done - x.done).map((x) => `<button data-stat="${x.c.id}" aria-current="${x.c.id === now}"><span><b>${x.c.ja}</b><b>${finePct(x.done, x.all)}</b></span>
<div class="bar">${bar(x.done, x.all)}</div><small>${num(x.done)} / ${num(x.all)} 飛行場</small></button>`).join("") || `<div class="empty">着陸を記録すると、ここに並びます</div>`;
}
$("stC").onchange = renderStat;
function showPick() { opening++; show("pick"); $("pickQ").value = ""; $("pickList").innerHTML = cards(); }
$("pickQ").oninput = () => { $("pickList").innerHTML = cards($("pickQ").value.trim()); };
$("wQ").oninput = () => { $("wList").innerHTML = cards($("wQ").value.trim()); };

function renderSet() {
  $("setC").textContent = `${C.ja}の設定です。国を切り替えるには「国別」を開いてください。`;
  $("setDep").textContent = label(BY[S.dep]);
  $("tiers").innerHTML = C.tiers.filter((t) => t[3]).map(([t, n, d, num]) => `<label class="opt"><input type="checkbox" data-tier="${t}"${S.tiers.includes(t) ? " checked" : ""}><span>${n}（${num.toLocaleString()}）<small>${d}</small></span></label>`).join("");
  renderPlanes();
  const ex = ALL.filter((a) => S.ex[a.id]);
  $("exList").innerHTML = ex.map((a) => `<div class="btns" style="justify-content:space-between;flex-wrap:nowrap;margin-bottom:6px"><span>${esc(label(a))}</span><button class="btn" data-unex="${esc(a.id)}">戻す</button></div>`).join("") || `<span class="note">ありません</span>`;
}

function show(id) {
  ["pick", "busy", "start", "app"].forEach((k) => { $(k).hidden = k !== id; });
  const on = id === "app" || (id === "start" && !!C);
  $("h1").textContent = on ? `${C.ja}全空港 着陸記録` : "全空港 着陸記録";
  $("depLine").textContent = "Microsoft Flight Simulator 2024" + (id === "app" ? `・離陸空港 ${label(BY[S.dep])}` : "");
}
function render() {
  if (!cur) return showPick();
  if (!S.dep) return showStart(false);
  show("app");
  document.querySelectorAll("nav button").forEach((b) => b.setAttribute("aria-selected", b.dataset.t === tab));
  ["prog", "map", "list", "world", "stat", "set"].forEach((t) => { $(t).hidden = t !== tab; });
  ({ prog: renderProg, map: renderMap, list: renderList, world: renderWorld, stat: renderStat, set: renderSet })[tab]();
}
function go(t) { tab = t; render(); window.scrollTo(0, 0); }

/* ---------- 離陸空港を選ぶ ---------- */
function showStart(cancel) {
  show("start"); $("stH").textContent = `${C.ja}の離陸空港を選ぶ`;
  $("depCancel").hidden = !cancel; $("depBack").hidden = cancel;
  $("depQ").value = ""; fillDep(S.dep || C.dep);
}
function fillDep(want) {
  const q = $("depQ").value.trim(), keep = want || $("depSel").value;
  let F = ALL.filter((a) => (q ? match(a, q) : a.tier < 2 || ALL.length <= 60 || a.id === keep)).sort((a, b) => a.tier - b.tier || a.code.localeCompare(b.code));
  const n = F.length; F = F.slice(0, 300);
  $("depSel").innerHTML = F.map((a) => { const k = Object.values(S.runs[a.id]?.L || {}).filter((r) => r.on).length;
    return `<option value="${esc(a.id)}">${esc(label(a))}${k ? `（記録あり: ${k} 空港）` : ""}</option>`; }).join("") || `<option value="">見つかりません</option>`;
  if (n) $("depSel").value = F.some((a) => a.id === keep) ? keep : F[0].id;
  $("depGo").disabled = !n; $("depMore").hidden = !!BASES[cur].more || !C.tiers[C.tiers.length - 1][3];
}
// コードのない飛行場を読み込む。読み込めたら true
async function needMore() {
  const c = cur;
  try { toast("飛行場を読み込んでいます…"); await loadMore(c); } catch (e) { toast("読み込めませんでした。通信の状態を確認してください"); return false; }
  if (c !== cur) return false;
  rebuild(); return true;
}
$("depQ").oninput = () => fillDep();
$("depMore").onclick = async () => { if (await needMore() && !$("start").hidden) { fillDep(); toast("候補に入れました。名前で検索してください"); } };
$("depGo").onclick = () => { S.dep = $("depSel").value; L(); G.cur = cur; save(); open = sel = picked = null; go("prog"); };
$("depCancel").onclick = () => render();
$("depBack").onclick = $("failBack").onclick = showPick;
$("chDep").onclick = $("addDep").onclick = () => { showStart(true); window.scrollTo(0, 0); };

/* ---------- 操作 ---------- */
let toastT;
function toast(m) { $("toast").textContent = m; $("toast").classList.add("show"); clearTimeout(toastT); toastT = setTimeout(() => $("toast").classList.remove("show"), 2600); }
// 確認のダイアログ。はいを押したときだけ true
function ask(msg, yes) {
  const d = $("dlg"); $("dlgMsg").textContent = msg; $("dlgYes").textContent = yes; d.returnValue = ""; d.showModal();
  return new Promise((ok) => d.addEventListener("close", () => ok(d.returnValue === "yes"), { once: true }));
}
const rec = (id) => (L()[id] ||= { on: false, d: "", ac: "", m: "", t: 0 });

// 描き直しても、押していたボタンにキーボードのフォーカスを戻す
function rerender() {
  const e = document.activeElement, sc = e?.closest?.(".list"), at = ["ck", "op"].find((k) => e?.dataset?.[k]);
  const v = at && e.dataset[at];
  render();
  if (sc && at) [...sc.querySelectorAll(`[data-${at}]`)].find((b) => b.dataset[at] === v)?.focus({ preventScroll: true });
}

document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("button"); if (!b) return;
  const d = b.dataset;
  if (d.t) return go(d.t);
  if (d.kind) return toggleKind(+d.kind);
  if (d.c) { tab = "prog"; $("wQ").value = ""; window.scrollTo(0, 0); return openCountry(d.c); }
  if (d.jump) return b.parentNode.parentNode.querySelector(`h3[data-a="${d.jump}"]`).scrollIntoView();
  if (d.stat) { $("stC").value = d.stat; renderStat(); return window.scrollTo(0, 0); }
  if (d.fav) {
    G.air.fav = G.air.fav.includes(d.fav) ? G.air.fav.filter((n) => n !== d.fav) : [...G.air.fav, d.fav];
    const y = $("acL").scrollTop; save(); renderPlanes(); $("acL").scrollTop = y;
    return [...$("acL").querySelectorAll("[data-fav]")].find((e) => e.dataset.fav === d.fav)?.focus({ preventScroll: true });
  }
  if (d.acdel) {
    if (!await ask(`${d.acdel} を機体の一覧から削除しますか？ この機体で飛んだ着陸の記録は残ります。`, "削除する")) return;
    G.air.add = G.air.add.filter((a) => a[0] !== d.acdel); G.air.fav = G.air.fav.filter((n) => n !== d.acdel);
    save(); return renderPlanes();
  }
  if (d.dep) {
    if (d.dep !== S.dep) { S.dep = d.dep; open = sel = picked = null; save(); toast(`${label(BY[S.dep])} 発の記録に切り替えました`); }
    return go("prog");
  }
  if (d.ck) {
    const r = rec(d.ck), a = BY[d.ck];
    r.on = !r.on;
    // 外しても日付・機体・メモは残し、押し間違いで消えないようにする
    if (r.on) { r.d ||= today(); r.t = Date.now(); }
    save(); rerender();
    const T = targets(), n = T.filter(landed).length;
    toast(r.on ? `${a.code} に着陸（${n} / ${T.length}）` : `${a.code} のチェックを外しました`);
  } else if (d.op) { open = open === d.op ? null : d.op; rerender(); }
  else if (d.map) { sel = d.map; G.hide = G.hide.filter((k) => k !== kindOf(BY[sel].tier)); open = "map:" + d.map; $("mReg").value = ""; view = null; go("map"); }
  else if (d.reg) { $("fReg").value = d.reg; $("q").value = $("fSt").value = ""; limit = 60; go("list"); }
  else if (d.ex) { S.ex[d.ex] = 1; if (sel === d.ex) sel = null; save(); render(); toast("対象から外しました。設定から戻せます"); }
  else if (d.unex) { delete S.ex[d.unex]; save(); render(); }
  else if (d.del) {
    if (S.runs[d.del]) return toast("離陸空港として使った空港は削除できません");
    if (!await ask(`${BY[d.del].code} を削除しますか？ この空港の着陸記録も消えます。`, "削除する")) return;
    S.custom = S.custom.filter((a) => a.id !== d.del);
    for (const k in S.runs) delete S.runs[k].L[d.del];
    if (sel === d.del) sel = null;
    rebuild(); save(); render();
  }
});
document.addEventListener("change", async (ev) => {
  const e = ev.target, d = e.dataset;
  if (d.f === "ac" && e.value === "+") {
    const L0 = L(), name = await askPlane();
    if (L0 !== L()) return;
    if (name) { rec(d.id).ac = name; save(); }
    e.innerHTML = planeOptions(L0[d.id]?.ac || ""); e.focus();
  } else if (d.f) { rec(d.id)[d.f] = e.value; save(); if (d.f === "d" && tab !== "prog") rerender(); }
  else if (d.tier) {
    const t = +d.tier;
    if (e.checked && t === lastTier(C) && !await needMore()) { e.checked = false; return; }
    S.tiers = e.checked ? [...S.tiers, t].sort() : S.tiers.filter((x) => x !== t);
    save(); toast(`対象は ${targets().length.toLocaleString()} 空港です`);
  }
});
$("q").oninput = $("fReg").onchange = $("fSt").onchange = $("sort").onchange = () => { limit = 60; renderList(); };
$("more").onclick = () => { limit += 100; renderList(); };
$("rnd").onclick = () => { const t = targets().filter((a) => !landed(a) && a.id !== S.dep && a.id !== picked); if (t.length) picked = t[Math.floor(Math.random() * t.length)].id; renderProg(); };
$("near").onclick = () => { picked = null; renderProg(); };
$("mReg").onchange = () => { sel = view = null; renderMap(); };
$("svg").onclick = (ev) => {
  const p = new DOMPoint(ev.clientX, ev.clientY).matrixTransform($("svg").getScreenCTM().inverse()), k = $("svg").getScreenCTM().a;
  const c = shown().map((a) => [Math.hypot(a.x - p.x, a.y - p.y) * k, a]).sort((a, b) => a[0] - b[0])[0];
  sel = c && c[0] < 24 ? c[1].id : null;
  open = sel && "map:" + sel;
  renderMap();
  if (sel) $("mSel").scrollIntoView({ block: "nearest" });
};
let rsT; window.addEventListener("resize", () => { clearTimeout(rsT); rsT = setTimeout(() => { if (tab !== "map" || $("app").hidden) { view = null; return; }
  // 枠の形が変わっても、真ん中と倍率を保つ
  const c = [view.x + view.w / 2, view.y + view.h / 2], w = view.w, F = whole(); view = { x: c[0] - w / 2, y: c[1] - (w * F.h) / F.w / 2, w, h: (w * F.h) / F.w };
  if (w > F.w) view = F;
  renderMap(); }, 150); });

$("addF").onsubmit = (ev) => {
  ev.preventDefault();
  const code = $("aC").value.trim().toUpperCase(), name = $("aN").value.trim();
  if (!code || !name) return toast("コードと名前を入れてください");
  const dup = ALL.find((a) => a.code.toUpperCase() === code);
  if (dup) return toast(`${code} はすでにあります${S.ex[dup.id] ? "（対象から外した空港）" : inTier(dup) ? "" : "（対象の区分を増やすと出ます）"}`);
  S.custom.push({ id: "c" + Date.now(), code, name, reg: $("aR").value, lat: +$("aLa").value, lon: +$("aLo").value });
  rebuild(); save(); ev.target.reset(); render(); toast(`${code} を追加しました`);
};
$("exp").onclick = () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(G, null, 1)], { type: "application/json" }));
  a.download = `msfs-landing-${today()}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};
$("impB").onclick = () => $("imp").click();
$("imp").onchange = async () => {
  const f = $("imp").files[0]; if (!f) return;
  let x = null; try { x = clean(JSON.parse(await f.text())); } catch (e) { /* 下で知らせる */ }
  $("imp").value = "";
  if (!x) return toast("このファイルは読み込めません");
  if (!await ask("すべての国の記録を、ファイルの内容で置き換えますか？", "置き換える")) return;
  G = x; S = null; save(); tab = "prog"; cur = null;
  if (!G.cur) showPick(); else if (await openCountry(G.cur)) toast("読み込みました");
};
/* ---------- 文字で移す ---------- */
const landings = (g) => Object.values(g.c).reduce((n, s) => n + Object.values(s.runs).reduce((m, r) => m + Object.values(r.L).filter((x) => x.on).length, 0), 0);
// g の記録を G に合わせる。どちらかで着陸済みなら着陸済みにし、両方にある内容は G のほうを残す。合わさった国を返す
function mergeIn(g) {
  const both = [];
  G.air = cleanAir({ fav: [...G.air.fav, ...g.air.fav], add: [...G.air.add, ...g.air.add] });
  const has = (c) => !!G.c[c] && landings({ c: { c: G.c[c] } }) > 0;
  if (!has(G.cur)) G.cur = g.cur || G.cur;
  for (const c in g.c) {
    const a = G.c[c], b = g.c[c];
    if (!has(c) && !a?.custom.length) { G.c[c] = b; continue; }
    both.push(c);
    a.dep ||= b.dep;
    for (const x of b.custom) if (!a.custom.some((y) => y.id === x.id)) a.custom.push(x);
    Object.assign(a.ex, b.ex);
    for (const k in b.runs) {
      const L = (a.runs[k] ||= { L: {} }).L;
      for (const id in b.runs[k].L) {
        const q = b.runs[k].L[id], p = L[id], [m, n] = !p || (q.on && !p.on) ? [q, p] : [p, q];
        L[id] = { on: m.on, d: m.d || n?.d || "", ac: m.ac || n?.ac || "", m: m.m || n?.m || "", t: m.t || n?.t || 0 };
      }
    }
  }
  return both;
}
function openMv(copy) {
  $("mvH").textContent = copy ? "記録を文字でコピー" : "記録を取り込む";
  $("mvN").textContent = copy ? "すべての国の記録です。コピーしたら、移す先のページの「文字を貼り付けて取り込む」に貼り付けてください。" : "移す元のページの設定にある「記録を文字でコピー」でコピーした文字を、全部貼り付けてください。今ある記録は消えません。";
  $("mvGo").textContent = copy ? "コピーする" : "取り込む"; $("mvE").textContent = "";
  $("mvT").readOnly = copy; $("mvT").value = copy ? JSON.stringify(G) : "";
  $("mvGo").onclick = copy ? copyMv : pasteMv;
  $("mv").showModal();
}
async function copyMv() {
  const t = $("mvT"); let ok = false;
  try { await navigator.clipboard.writeText(t.value); ok = true; } catch (e) {
    t.focus(); t.select(); t.setSelectionRange(0, t.value.length);
    try { ok = document.execCommand("copy"); } catch (e2) { /* 下で知らせる */ }
  }
  $("mvE").textContent = ok ? "コピーしました" : "自動でコピーできませんでした。上の文字をすべて選んでコピーしてください";
}
async function pasteMv() {
  let x = null; try { x = clean(JSON.parse($("mvT").value.trim())); } catch (e) { /* 下で知らせる */ }
  if (!x) { $("mvE").textContent = "読み取れませんでした。文字が途中で切れていないか確認してください"; return; }
  $("mv").close();
  G = load(); const n = landings(G), both = mergeIn(x), to = G.cur;
  S = null; cur = null; tab = "prog"; save();
  // 両方にあった国は、開き直して国別の集計を作り直す
  for (const c of both) if (c !== to) await openCountry(c);
  G.cur = to; S = null; save();
  if (!to) showPick(); else if (!await openCountry(to)) return;
  toast(`取り込みました。着陸の記録が ${(landings(G) - n).toLocaleString()} 件増えました`);
}
$("acQ").oninput = renderPlanes;
$("acAdd").onclick = async () => { const n = await askPlane(); if (n) { $("acQ").value = n; renderPlanes(); } };
$("copy").onclick = () => openMv(true);
$("paste").onclick = $("pasteP").onclick = () => openMv(false);
$("reset").onclick = async () => {
  const n = Object.values(L()).filter((r) => r.on).length;
  if (!await ask(`${label(BY[S.dep])} 発の着陸記録（${n} 空港）を消しますか？ 元に戻せません。`, "消す")) return;
  S.runs[S.dep] = { L: {} }; save(); render(); toast("記録を消しました");
};
// 別のタブで変えたときに、古い内容で上書きしないようにする。見ている国はそのまま
window.addEventListener("storage", (e) => { if (e.key === KEY) { G = load(); S = null; if (cur) openCountry(cur); else showPick(); } });

G = load();
if (G.cur) openCountry(G.cur); else showPick();
