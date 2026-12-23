"use strict";
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");
const KEY = "msfs-italy-v1";
const MAP_BOTTOM = 1345; // 州の地図 (MAP_H) の下にあるランペドゥーザ島まで入れる
const TIERS = [
  [1, "主な空港", "旅客空港・空軍基地など"],
  [2, "ICAOコードのある小さな飛行場", "LI で始まるコードの飛行場"],
  [3, "コードのない飛行場", "草地の滑走路・ウルトラライト用など。ゲームに無いものも多く含みます"],
];

/* ---------- 空港 ---------- */
const BASE = AIRPORTS.map(([id, code, iata, tier, ja, name, city, reg, lat, lon, x, y, rwy, sf, elev]) =>
  ({ id, code, iata, tier, ja, name, city, reg, lat, lon, x, y, rwy, sf, elev }));
const REG = Object.fromEntries(REGIONS.map((r) => [r.id, r]));

/* ---------- 保存 ---------- */
// runs[離陸空港のid].L[空港のid] = {on: 着陸済みか, d: 日付, ac: 機体, m: メモ, t: チェックした時刻}
const blank = () => ({ v: 1, dep: null, tiers: [1, 2], ex: {}, custom: [], runs: {} });
const isObj = (o) => !!o && typeof o === "object" && !Array.isArray(o);
function clean(x) {
  if (!isObj(x) || x.v !== 1 || !isObj(x.runs)) return null;
  const s = blank();
  s.custom = (Array.isArray(x.custom) ? x.custom : []).filter((a) => isObj(a) && typeof a.id === "string" && isFinite(a.lat) && isFinite(a.lon) && REG[a.reg])
    .map((a) => ({ id: a.id, code: String(a.code), name: String(a.name), reg: a.reg, lat: +a.lat, lon: +a.lon }));
  if (Array.isArray(x.tiers)) s.tiers = x.tiers.filter((t) => TIERS.some((d) => d[0] === t));
  if (isObj(x.ex)) for (const k in x.ex) if (x.ex[k]) s.ex[k] = 1;
  for (const k in x.runs) {
    const L = {};
    const src = isObj(x.runs[k]) && isObj(x.runs[k].L) ? x.runs[k].L : {};
    for (const id in src) if (isObj(src[id])) {
      const r = src[id];
      L[id] = { on: !!r.on, d: /^\d{4}-\d\d-\d\d$/.test(r.d) ? r.d : "", ac: String(r.ac ?? ""), m: String(r.m ?? ""), t: +r.t || 0 };
    }
    s.runs[k] = { L };
  }
  if (typeof x.dep === "string") s.dep = x.dep;
  return s;
}
function load() {
  try { return clean(JSON.parse(localStorage.getItem(KEY))) || blank(); } catch (e) { return blank(); }
}
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { toast("保存できませんでした。ブラウザの設定や空き容量を確認してください"); }
}
let S, ALL, BY;
function rebuild() {
  ALL = BASE.concat(S.custom.map((a) => ({ iata: "", tier: 0, ja: "", city: "", rwy: 0, sf: "", elev: null, ...a, ...toMap(a.lat, a.lon) })));
  BY = Object.fromEntries(ALL.map((a) => [a.id, a]));
  if (!BY[S.dep]) S.dep = null;
}
// 追加した空港の地図の位置。いちばん近い空港からのずれを、横メルカトルの近似で足す
function toMap(lat, lon) {
  const near = BASE.map((a) => ({ a, d: (a.lat - lat) ** 2 + ((a.lon - lon) * 0.74) ** 2 })).sort((p, q) => p.d - q.d)[0].a;
  const e = (la, lo) => { // UTM 33N の近似 (球面の横メルカトル)
    const r = Math.PI / 180, p = la * r, l = (lo - 15) * r, b = Math.cos(p) * Math.sin(l);
    return [Math.atanh(b), Math.atan2(Math.tan(p), Math.cos(l))];
  };
  const [u, v] = e(lat, lon), [u0, v0] = e(near.lat, near.lon);
  return { x: near.x + (u - u0) * MAP_K, y: near.y - (v - v0) * MAP_K };
}
const MAP_K = (() => { // 地図の1ラジアンあたりの長さ。南北に離れた2空港から求める
  const s = BASE.filter((a) => Math.abs(a.lon - 15) < 0.5).sort((a, b) => a.lat - b.lat), a = s[0], b = s[s.length - 1];
  return (a.y - b.y) / ((b.lat - a.lat) * Math.PI / 180);
})();

const L = () => (S.runs[S.dep] ||= { L: {} }).L;
const landed = (a) => !!L()[a.id]?.on;
const inTier = (a) => a.tier === 0 || S.tiers.includes(a.tier);
const targets = () => ALL.filter((a) => inTier(a) && !S.ex[a.id]);
const title = (a) => a.ja || a.name;
const label = (a) => `${a.code} ${title(a)}`;
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
// ひらがなでもカタカナの名前を探せるようにする
const norm = (s) => s.normalize("NFKD").replace(/[\u0300-\u036f\u30fb・\s'’\-–]/g, "").replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60)).toLowerCase();
const hay = new Map();
const match = (a, q) => {
  if (!hay.has(a)) hay.set(a, norm([a.code, a.iata, a.ja, a.name, a.city, REG[a.reg].ja, REG[a.reg].it].join("|")));
  return hay.get(a).includes(norm(q));
};

/* ---------- 距離と方位 ---------- */
function nav(a) {
  const o = BY[S.dep], r = Math.PI / 180, p1 = o.lat * r, p2 = a.lat * r, dl = (a.lon - o.lon) * r;
  const h = Math.sin((p2 - p1) / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  const nm = 2 * 3440.065 * Math.asin(Math.sqrt(h));
  const brg = Math.atan2(Math.sin(dl) * Math.cos(p2), Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl)) / r;
  return { nm, brg: String(Math.round((brg + 360) % 360) || 360).padStart(3, "0") };
}
const nmTxt = (n) => Math.round(n).toLocaleString() + " nm";

/* ---------- 空港の行 ---------- */
let open = null; // 開いている行 "場所:id"
function row(a, where) {
  const r = L()[a.id] || {}, on = !!r.on, n = nav(a), k = where + ":" + a.id, isDep = a.id === S.dep, i = esc(a.id);
  const rw = a.rwy ? a.rwy.toLocaleString() + " m" + ({ p: "（舗装）", u: "（未舗装）" }[a.sf] || "") : "不明";
  let h = `<div class="ap${on ? " done" : ""}"><div class="hd"><button class="ck" data-ck="${i}" aria-pressed="${on}" aria-label="${esc(label(a))} に着陸済み"><i>✓</i></button>
<button class="op" data-op="${esc(k)}" aria-expanded="${open === k}"><span class="n"><b><span class="code">${esc(a.code)}</span>${esc(title(a))}</b><small>${esc(REG[a.reg].ja)}${on && r.d ? "・" + esc(r.d.replace(/-/g, "/")) + " 着陸" : ""}${isDep ? "・離陸空港" : ""}</small></span>
<span class="d">${isDep ? "—" : nmTxt(n.nm)}<small>${isDep ? "" : n.brg + "°"}</small></span></button></div>`;
  if (open === k) h += `<div class="body"><dl class="kv"><dt>名前</dt><dd>${esc(a.name)}${a.iata ? "（" + esc(a.iata) + "）" : ""}</dd>${a.city ? `<dt>所在地</dt><dd>${esc(a.city)}</dd>` : ""}<dt>最長滑走路</dt><dd>${rw}</dd>${a.elev != null ? `<dt>標高</dt><dd>${a.elev.toLocaleString()} ft</dd>` : ""}<dt>緯度・経度</dt><dd>${a.lat}, ${a.lon}</dd></dl>
<div class="fields"><label>着陸日<input type="date" data-f="d" data-id="${i}" value="${esc(r.d)}"></label><label>機体<input data-f="ac" data-id="${i}" value="${esc(r.ac)}" maxlength="80" list="acs"></label><label>メモ<input data-f="m" data-id="${i}" value="${esc(r.m)}" maxlength="500"></label></div>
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
  const T = targets(), D = T.filter(landed), todo = T.filter((a) => !landed(a));
  $("pct").textContent = pctTxt(D.length, T.length);
  $("cnt").textContent = !T.length ? "対象の空港がありません。設定で選んでください" : todo.length ? `${D.length} / ${T.length} 空港に着陸（残り ${todo.length}）` : `${T.length} 空港すべてに着陸しました`;
  $("mainBar").innerHTML = bar(D.length, T.length);
  const far = D.map((a) => [nav(a).nm, a]).sort((p, q) => q[0] - p[0]);
  const rs = REGIONS.map((r) => { const t = T.filter((a) => a.reg === r.id); return [r, t.filter(landed).length, t.length]; }).filter((r) => r[2]);
  $("facts").innerHTML = [["制覇した州", rs.filter((r) => r[1] === r[2]).length + " / " + rs.length],
    ["着陸した空港までの距離の合計", nmTxt(far.reduce((s, f) => s + f[0], 0))],
    ["いちばん遠い着陸", far.length ? `${esc(far[0][1].code)}（${nmTxt(far[0][0])}）` : "—"]].map((f) => `<div>${f[0]}<b>${f[1]}</b></div>`).join("");
  if (picked && !todo.some((a) => a.id === picked)) picked = null;
  const nx = picked ? [BY[picked]] : todo.sort((a, b) => (a.id === S.dep) - (b.id === S.dep) || nav(a).nm - nav(b).nm).slice(0, 3);
  $("next").innerHTML = nx.map((a) => row(a, "next")).join("") || `<div class="empty">行き先は残っていません</div>`;
  $("near").hidden = !picked; $("rnd").hidden = !todo.length;
  $("regs").innerHTML = rs.map(([r, a, b]) => `<button class="reg" data-reg="${r.id}"><span>${r.ja}<b>${a} / ${b}</b></span><div class="bar">${bar(a, b)}</div></button>`).join("");
  const rec = ALL.filter(landed).sort((a, b) => { const p = L()[a.id], q = L()[b.id]; return q.d.localeCompare(p.d) || q.t - p.t; }).slice(0, 5);
  $("recent").innerHTML = rec.map((a) => row(a, "rec")).join("") || `<div class="empty">着陸した空港にチェックをつけると、ここに並びます</div>`;
}

let boxes = {};
function renderMap() {
  const T = targets(), g = $("mReg").value, svg = $("svg"), dep = BY[S.dep];
  if (!svg.firstChild) {
    svg.innerHTML = REGIONS.map((r) => `<path d="${r.d}" data-r="${r.id}"/>`).join("") + "<g></g>";
  }
  let vb = [0, 0, MAP_W, MAP_BOTTOM];
  if (g) {
    const b = (boxes[g] ||= svg.querySelector(`[data-r="${g}"]`).getBBox());
    const ps = T.filter((a) => a.reg === g), xs = ps.map((a) => a.x).concat(b.x, b.x + b.width), ys = ps.map((a) => a.y).concat(b.y, b.y + b.height);
    const x = Math.min(...xs) - 12, y = Math.min(...ys) - 12;
    vb = [x, y, Math.max(...xs) + 12 - x, Math.max(...ys) + 12 - y];
  }
  svg.setAttribute("viewBox", vb.join(" "));
  // 1px が地図のいくつ分か。拡大しても点の大きさを画面上で一定にする
  const box = svg.getBoundingClientRect(), u = Math.max(vb[2] / box.width, vb[3] / box.height) || 1;
  const small = T.length > 200 && !g, R = (small ? 3 : 5) * u;
  let h = "";
  const s = sel && BY[sel];
  if (s && s !== dep) h += `<line x1="${dep.x}" y1="${dep.y}" x2="${s.x}" y2="${s.y}" stroke="var(--acc)" stroke-width="${2 * u}" stroke-dasharray="${6 * u} ${4 * u}"/>`;
  for (const a of T.slice().sort((p, q) => landed(p) - landed(q)))
    h += `<circle cx="${a.x}" cy="${a.y}" r="${R}" fill="${landed(a) ? "var(--ok)" : "var(--panel)"}" stroke="${landed(a) ? "var(--panel)" : "var(--warn)"}" stroke-width="${(landed(a) ? 1 : small ? 1.4 : 2) * u}"/>`;
  const q = 7 * u;
  h += `<rect x="${dep.x - q}" y="${dep.y - q}" width="${2 * q}" height="${2 * q}" transform="rotate(45 ${dep.x} ${dep.y})" fill="var(--acc)" stroke="var(--panel)" stroke-width="${1.5 * u}"/>`;
  if (s) h += `<circle cx="${s.x}" cy="${s.y}" r="${11 * u}" fill="none" stroke="var(--ink)" stroke-width="${2 * u}"/>`;
  svg.lastChild.innerHTML = h;
  $("mSel").innerHTML = s ? row(s, "map") : "";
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

function renderSet() {
  $("setDep").textContent = label(BY[S.dep]);
  $("tiers").innerHTML = TIERS.map(([t, n, d]) => `<label class="opt"><input type="checkbox" data-tier="${t}"${S.tiers.includes(t) ? " checked" : ""}><span>${n}（${BASE.filter((a) => a.tier === t).length}）<small>${d}</small></span></label>`).join("");
  const ex = ALL.filter((a) => S.ex[a.id]);
  $("exList").innerHTML = ex.map((a) => `<div class="btns" style="justify-content:space-between;flex-wrap:nowrap;margin-bottom:6px"><span>${esc(label(a))}</span><button class="btn" data-unex="${esc(a.id)}">戻す</button></div>`).join("") || `<span class="note">ありません</span>`;
}

function render() {
  const started = !!S.dep;
  $("app").hidden = !started;
  if (!started) return showStart(false);
  $("start").hidden = true;
  $("depLine").textContent = `Microsoft Flight Simulator 2024・離陸空港 ${label(BY[S.dep])}`;
  document.querySelectorAll("nav button").forEach((b) => b.setAttribute("aria-selected", b.dataset.t === tab));
  ["prog", "map", "list", "set"].forEach((t) => { $(t).hidden = t !== tab; });
  ({ prog: renderProg, map: renderMap, list: renderList, set: renderSet })[tab]();
  const acs = [...new Set(Object.values(L()).map((r) => r.ac).filter(Boolean))];
  if (!$("acs")) document.body.insertAdjacentHTML("beforeend", `<datalist id="acs"></datalist>`);
  $("acs").innerHTML = acs.map((x) => `<option value="${esc(x)}">`).join("");
}
function go(t) { tab = t; render(); window.scrollTo(0, 0); }

/* ---------- 離陸空港を選ぶ ---------- */
function showStart(cancel) {
  $("app").hidden = true; $("start").hidden = false; $("depCancel").hidden = !cancel;
  $("depQ").value = ""; fillDep(S.dep || "LIRF");
}
function fillDep(want) {
  const q = $("depQ").value.trim(), keep = want || $("depSel").value;
  const F = ALL.filter((a) => (q ? match(a, q) : a.tier < 2)).sort((a, b) => a.tier - b.tier || a.code.localeCompare(b.code));
  $("depSel").innerHTML = F.map((a) => { const n = Object.values(S.runs[a.id]?.L || {}).filter((r) => r.on).length;
    return `<option value="${esc(a.id)}">${esc(label(a))}${n ? `（記録あり: ${n} 空港）` : ""}</option>`; }).join("");
  if (F.length) $("depSel").value = F.some((a) => a.id === keep) ? keep : F[0].id;
  $("depGo").disabled = !F.length;
}
$("depQ").oninput = () => fillDep();
$("depGo").onclick = () => { S.dep = $("depSel").value; L(); save(); open = sel = picked = null; go("prog"); };
$("depCancel").onclick = render;
$("chDep").onclick = () => { showStart(true); window.scrollTo(0, 0); };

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
  if (d.ck) {
    const r = rec(d.ck), a = BY[d.ck];
    r.on = !r.on;
    // 外しても日付・機体・メモは残し、押し間違いで消えないようにする
    if (r.on) { r.d ||= today(); r.t = Date.now(); }
    save(); rerender();
    const T = targets(), n = T.filter(landed).length;
    toast(r.on ? `${a.code} に着陸（${n} / ${T.length}）` : `${a.code} のチェックを外しました`);
  } else if (d.op) { open = open === d.op ? null : d.op; rerender(); }
  else if (d.map) { sel = d.map; open = "map:" + d.map; $("mReg").value = ""; go("map"); }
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
document.addEventListener("change", (ev) => {
  const e = ev.target, d = e.dataset;
  if (d.f) { rec(d.id)[d.f] = e.value; save(); if (d.f === "d" && tab !== "prog") rerender(); }
  else if (d.tier) {
    const t = +d.tier; S.tiers = e.checked ? [...S.tiers, t].sort() : S.tiers.filter((x) => x !== t);
    save(); toast(`対象は ${targets().length} 空港です`);
  }
});
$("q").oninput = $("fReg").onchange = $("fSt").onchange = $("sort").onchange = () => { limit = 60; renderList(); };
$("more").onclick = () => { limit += 100; renderList(); };
$("rnd").onclick = () => { const t = targets().filter((a) => !landed(a) && a.id !== S.dep && a.id !== picked); if (t.length) picked = t[Math.floor(Math.random() * t.length)].id; renderProg(); };
$("near").onclick = () => { picked = null; renderProg(); };
$("mReg").onchange = () => { sel = null; renderMap(); };
$("svg").onclick = (ev) => {
  const p = new DOMPoint(ev.clientX, ev.clientY).matrixTransform($("svg").getScreenCTM().inverse()), k = $("svg").getScreenCTM().a;
  const c = targets().map((a) => [Math.hypot(a.x - p.x, a.y - p.y) * k, a]).sort((a, b) => a[0] - b[0])[0];
  sel = c && c[0] < 24 ? c[1].id : null;
  open = sel && "map:" + sel;
  renderMap();
  if (sel) $("mSel").scrollIntoView({ block: "nearest" });
};
let rsT; window.addEventListener("resize", () => { clearTimeout(rsT); rsT = setTimeout(() => { if (S.dep && tab === "map" && !$("app").hidden) renderMap(); }, 150); });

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
  a.href = URL.createObjectURL(new Blob([JSON.stringify(S, null, 1)], { type: "application/json" }));
  a.download = `msfs-italy-${today()}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
};
$("impB").onclick = () => $("imp").click();
$("imp").onchange = async () => {
  const f = $("imp").files[0]; if (!f) return;
  let x = null; try { x = clean(JSON.parse(await f.text())); } catch (e) { /* 下で知らせる */ }
  $("imp").value = "";
  if (!x) return toast("このファイルは読み込めません");
  if (!await ask("今の記録を、ファイルの内容で置き換えますか？", "置き換える")) return;
  S = x; rebuild(); save(); open = sel = picked = null; go("prog"); toast("読み込みました");
};
$("reset").onclick = async () => {
  const n = Object.values(L()).filter((r) => r.on).length;
  if (!await ask(`${label(BY[S.dep])} 発の着陸記録（${n} 空港）を消しますか？ 元に戻せません。`, "消す")) return;
  S.runs[S.dep] = { L: {} }; save(); render(); toast("記録を消しました");
};
// 別のタブで変えたときに、古い内容で上書きしないようにする
window.addEventListener("storage", (e) => { if (e.key === KEY) { S = load(); rebuild(); render(); } });

const ro = REGIONS.map((r) => `<option value="${r.id}">${r.ja}</option>`).join("");
$("mReg").innerHTML = `<option value="">イタリア全体</option>` + ro;
$("fReg").innerHTML = `<option value="">すべての州</option>` + ro;
$("aR").innerHTML = ro;
S = load(); rebuild(); render();
