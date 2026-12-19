(() => {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  // 出題の種類: 州 (region) と 県 (province)
  // コムーネは県ごとのファイル (comuni/XX.js) を、選んだときに読みこむ
  const KINDS = {
    region: { noun: '州', items: REGIONS, stage: 'region', minW: MAP_W / 16 },
    province: { noun: '県', items: PROVINCES, stage: 'prov', minW: MAP_W / 16 },
    comune: { noun: 'コムーネ', items: [], stage: 'com', minW: MAP_W / 250 },
    // 名所は州の地図で答える。問題は SIGHTS
    sight: { noun: '名所', counter: 'か所', items: REGIONS, questions: SIGHTS, stage: 'sight', minW: MAP_W / 16 },
  };
  // 地図にあるものの呼び名 (名所のときは州)
  const mapNoun = () => (kind === 'sight' ? '州' : KINDS[kind].noun);
  const QUICK_COUNT = 10;
  const NEXT_DELAY_OK = 650;
  const NEXT_DELAY_NG = 1700;
  const BEST_KEY = 'italy-quiz-best';
  const OPT_KEY = 'italy-quiz-italian';
  const KIND_KEY = 'italy-quiz-kind';
  const SCOPE_KEY = 'italy-quiz-scope';
  const COM_SCOPE_KEY = 'italy-quiz-comune-scope';
  const OV_KEY = 'italy-quiz-overview';
  const INFO_KEY = 'italy-quiz-info';
  const DIR_KEY = 'italy-quiz-dir';
  const INPUT_KEY = 'italy-quiz-input';
  const CHOICES = 4;

  const $ = (id) => document.getElementById(id);
  const svg = $('map');
  const regionById = new Map(REGIONS.map((r) => [r.id, r]));
  const provinceById = new Map(PROVINCES.map((r) => [r.id, r]));
  const sightById = new Map(SIGHTS.map((r) => [r.id, r]));
  const nameOf = (r) => r.ja || r.it;
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch { /* 保存できなくても遊べる */ } },
  };

  // ---------- アクセス解析 (games/ANALYTICS.md) ----------
  const track = (name, params) => { if (typeof gtag === 'function') gtag('event', name, params); };
  const stageTrack = (() => {
    const GAME = 'italy_quiz';
    const attempts = {};
    let playing = null;
    let ended = null;
    const send = (name, params) => track(name, { game: GAME, ...params });
    const end = (result, extra) => {
      if (!playing) return;
      send('stage_end', { stage: playing.stage, result, play_sec: Math.round((performance.now() - playing.at) / 1000), ...extra });
      ended = { stage: playing.stage, result };
      playing = null;
    };
    window.addEventListener('pagehide', () => end('quit'));
    return {
      start(stage, extra) {
        end('quit');
        if (ended && ended.stage === stage) send(`stage_retry_${ended.result}`, { stage });
        attempts[stage] = (attempts[stage] || 0) + 1;
        playing = { stage, at: performance.now() };
        ended = null;
        send('stage_start', { stage, attempt: attempts[stage], ...extra });
      },
      clear: (extra) => end('clear', extra),
      fail: (extra) => end('fail', extra),
      quit: () => end('quit'),
    };
  })();

  // ---------- 地図 ----------
  const gBack = document.createElementNS(SVG_NS, 'g'); // コムーネのときに後ろに敷く県 (さわれない)
  const gAreas = document.createElementNS(SVG_NS, 'g');
  const gOutline = document.createElementNS(SVG_NS, 'g');
  const gMarks = document.createElementNS(SVG_NS, 'g'); // 名所の場所の印
  const gLabels = document.createElementNS(SVG_NS, 'g');
  svg.append(gBack, gAreas, gOutline, gMarks, gLabels);

  let kind = KINDS[store.get(KIND_KEY)] ? store.get(KIND_KEY) : 'region';
  // 答え方: map = 名前を見て地図をタップ、name = 地図で示した場所の名前を選ぶ
  let dirPick = ['name', 'capital'].includes(store.get(DIR_KEY)) ? store.get(DIR_KEY) : 'map';
  // 州都・県都は州と県だけ。コムーネ・名所では 名前 → 地図 にする
  let dir = 'map';
  const syncDir = () => { dir = dirPick === 'capital' && kind !== 'region' && kind !== 'province' ? 'map' : dirPick; };
  // 地図 → 名前 の回答のしかた: choice = 選択肢、ja = 日本語で入力、it = イタリア語で入力
  let answerBy = ['ja', 'it'].includes(store.get(INPUT_KEY)) ? store.get(INPUT_KEY) : 'choice';
  // コムーネは日本語名がないので、日本語で入力はイタリア語で入力にする
  const inputMode = () => (answerBy === 'ja' && kind === 'comune' ? 'it' : answerBy);
  const dirSuffix = () => {
    if (dir === 'name') return { choice: 'name', ja: 'typeja', it: 'typeit' }[inputMode()];
    if (dir === 'capital') return { choice: 'cap', ja: 'capja', it: 'capit' }[inputMode()];
    return '';
  };
  // 出題範囲。州はいつも 'all'、県は 'all' か州の id、コムーネは県の id
  const scopes = { region: 'all', province: 'all', comune: 'P-RM' };
  let scope = 'all';
  let comuneOutline = ''; // 読みこんだ県の外形 (コムーネをまとめたもの)
  let byId = new Map();
  const paths = new Map();
  const inScope = (id) => kind !== 'province' || scope === 'all' || byId.get(id).reg === scope;
  const baseClass = (id) => (inScope(id) ? 'region' : 'region off');

  function buildMap() {
    const items = KINDS[kind].items;
    byId = new Map(items.map((r) => [r.id, r]));
    paths.clear();
    clearLabels();
    gAreas.replaceChildren(...items.map((r) => {
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', r.d);
      p.dataset.id = r.id;
      paths.set(r.id, p);
      return p;
    }));
    gOutline.replaceChildren();
    const outline = kind === 'province' ? PROVINCE_REGION_OUTLINE : kind === 'comune' ? comuneOutline : '';
    if (outline) {
      // 県の地図には州境、コムーネの地図には県境を太く重ねる
      const o = document.createElementNS(SVG_NS, 'path');
      o.setAttribute('d', outline);
      o.setAttribute('class', 'outline');
      gOutline.append(o);
    }
    // 選んだ県も敷く: 細かいコムーネの境界と、あらい県の境界のすきまを埋めるため
    gBack.replaceChildren(...(kind === 'comune' ? PROVINCES.map((r) => {
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', r.d);
      p.setAttribute('class', 'back');
      return p;
    }) : []));
    svg.classList.toggle('provinces', kind === 'province');
    svg.classList.toggle('comuni', kind === 'comune');
    svg.setAttribute('aria-label', `イタリアの${mapNoun()}の地図`);
    resetMap();
  }

  function resetMap() {
    for (const [id, p] of paths) p.setAttribute('class', baseClass(id));
    clearLabels();
    clearMarker();
    homeView();
  }

  const labels = new Map();
  // item を渡すと、地図の州・県のかわりにそれ (名所の場所の名前) を、印の少し上に出す
  function showLabel(id, cls = '', item = null) {
    hideLabel(id);
    const r = item || byId.get(id);
    const t = document.createElementNS(SVG_NS, 'text');
    t.setAttribute('class', `label ${cls}`);
    t.dataset.x = r.x;
    t.setAttribute('y', r.y);
    if (item) t.setAttribute('dy', '-1.3em');
    t.textContent = item ? item.place : nameOf(r);
    gLabels.append(t);
    labels.set(id, t);
    fitLabel(t);
  }
  function hideLabel(id) {
    const t = labels.get(id);
    if (t) { t.remove(); labels.delete(id); }
  }
  function clearLabels() {
    for (const t of labels.values()) t.remove();
    labels.clear();
  }
  // 名所の場所に印をつける。画面上でいつも同じ大きさにする
  function showMarker(s, cls = '') {
    clearMarker();
    const c = document.createElementNS(SVG_NS, 'circle');
    c.setAttribute('class', `marker ${cls}`);
    c.setAttribute('cx', s.x);
    c.setAttribute('cy', s.y);
    gMarks.append(c);
    fitMarker(c);
  }
  function clearMarker() { gMarks.replaceChildren(); }
  // タイトル画面の名所クイズでは、名所をぜんぶ印で出す。さわると概要を出す
  function refreshBrowse() {
    for (const c of gMarks.querySelectorAll('.browse')) c.remove();
    if (screen !== 'title' || kind !== 'sight') return;
    for (const s of SIGHTS) {
      const c = document.createElementNS(SVG_NS, 'circle');
      c.setAttribute('class', 'marker browse');
      c.setAttribute('cx', s.x);
      c.setAttribute('cy', s.y);
      c.dataset.sight = s.id;
      const t = document.createElementNS(SVG_NS, 'title');
      t.textContent = s.ja;
      c.append(t);
      gMarks.append(c);
      fitMarker(c);
    }
  }
  function fitMarker(c) {
    const rect = svg.getBoundingClientRect();
    const k = rect.width ? Math.max(view.w / rect.width, view.h / rect.height) : 1;
    c.setAttribute('r', (c.classList.contains('browse') ? 6 : 7) * k);
  }

  // ラベルは画面上でいつも同じ大きさ (LABEL_PX) に見えるよう、ズームに合わせて文字の大きさを変える
  const LABEL_PX = 12;
  function fitLabel(t) {
    const rect = svg.getBoundingClientRect();
    const k = rect.width ? Math.max(view.w / rect.width, view.h / rect.height) : 1;
    t.style.fontSize = `${LABEL_PX * k}px`;
    // 地図の端で切れないよう、横にずらして見えている範囲に収める
    const cx = Number(t.dataset.x);
    t.setAttribute('x', cx);
    if (!rect.width) return;
    // 文字の幅 (画面の px) は最初に一度だけはかる。学習モードではラベルがたくさんあるので
    if (!t.dataset.w) t.dataset.w = t.getBBox().width / k;
    const half = (Number(t.dataset.w) * k) / 2;
    const vx0 = view.x + view.w / 2 - (rect.width * k) / 2;
    const vx1 = vx0 + rect.width * k;
    const pad = 4 * k;
    t.setAttribute('x', Math.max(vx0 + half + pad, Math.min(vx1 - half - pad, cx)));
  }

  // ---------- ズームとスクロール ----------
  const view = { x: 0, y: 0, w: MAP_W, h: MAP_H };
  const ASPECT = MAP_H / MAP_W;

  function applyView() {
    svg.setAttribute('viewBox', `${view.x} ${view.y} ${view.w} ${view.h}`);
    for (const t of labels.values()) fitLabel(t);
    for (const c of gMarks.children) fitMarker(c);
    declutter();
  }
  function clampView() {
    view.w = Math.min(MAP_W, Math.max(KINDS[kind].minW, view.w));
    view.h = view.w * ASPECT;
    // 拡大しているときは、地図の端を画面のまん中あたりまで寄せられるようにする
    const sx = Math.min(view.w, MAP_W - view.w) / 2;
    const sy = Math.min(view.h, MAP_H - view.h) / 2;
    view.x = Math.min(MAP_W - view.w + sx, Math.max(-sx, view.x));
    view.y = Math.min(MAP_H - view.h + sy, Math.max(-sy, view.y));
  }
  // 全体表示。県を州でしぼっているときやコムーネのときは、出題範囲が画面いっぱいになるようにする
  function homeView() {
    if (kind !== 'region' && scope !== 'all' && paths.size) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const [id, p] of paths) {
        if (!inScope(id)) continue;
        const b = p.getBBox();
        x0 = Math.min(x0, b.x); y0 = Math.min(y0, b.y);
        x1 = Math.max(x1, b.x + b.width); y1 = Math.max(y1, b.y + b.height);
      }
      const w = Math.max(x1 - x0, (y1 - y0) / ASPECT) * 1.15;
      Object.assign(view, { w, x: (x0 + x1) / 2 - w / 2, y: (y0 + y1) / 2 - (w * ASPECT) / 2 });
      clampView();
    } else {
      Object.assign(view, { x: 0, y: 0, w: MAP_W, h: MAP_H });
    }
    applyView();
  }
  // 画面上の点 (clientX, clientY) を地図の座標にする
  function toMap(cx, cy) {
    const pt = svg.createSVGPoint();
    pt.x = cx; pt.y = cy;
    return pt.matrixTransform(svg.getScreenCTM().inverse());
  }
  function zoomAt(factor, cx, cy) {
    const before = toMap(cx, cy);
    view.w = Math.min(MAP_W, Math.max(KINDS[kind].minW, view.w / factor));
    view.h = view.w * ASPECT;
    applyView();
    const after = toMap(cx, cy);
    view.x += before.x - after.x;
    view.y += before.y - after.y;
    clampView();
    applyView();
  }
  function zoomCenter(factor) {
    const rect = svg.getBoundingClientRect();
    zoomAt(factor, rect.left + rect.width / 2, rect.top + rect.height / 2);
  }
  // 地図上の点が今の表示に入っていなければ全体表示に戻す
  function ensureVisible(id) {
    const r = byId.get(id);
    const m = view.w * 0.04;
    if (r.x < view.x + m || r.x > view.x + view.w - m || r.y < view.y + m || r.y > view.y + view.h - m) homeView();
  }

  $('zoom-in').addEventListener('click', () => zoomCenter(1.6));
  $('zoom-out').addEventListener('click', () => zoomCenter(1 / 1.6));
  $('zoom-reset').addEventListener('click', homeView);
  svg.addEventListener('wheel', (e) => {
    e.preventDefault();
    zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX, e.clientY);
  }, { passive: false });

  // タップ・ドラッグ・ピンチをまとめて扱う
  const pointers = new Map();
  let gesture = null; // { moved, downTarget, startX, startY }
  let pinchDist = 0;
  const TAP_SLOP = 8;

  svg.addEventListener('pointerdown', (e) => {
    svg.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 1) {
      gesture = { moved: false, downTarget: e.target, startX: e.clientX, startY: e.clientY };
    } else {
      if (gesture) gesture.moved = true; // 2本指はタップにしない
      pinchDist = pinchDistance();
    }
  });
  svg.addEventListener('pointermove', (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    const cur = { x: e.clientX, y: e.clientY };
    pointers.set(e.pointerId, cur);
    if (pointers.size === 1 && gesture) {
      if (!gesture.moved && Math.hypot(cur.x - gesture.startX, cur.y - gesture.startY) > TAP_SLOP) gesture.moved = true;
      if (gesture.moved) {
        const a = toMap(prev.x, prev.y);
        const b = toMap(cur.x, cur.y);
        view.x += a.x - b.x;
        view.y += a.y - b.y;
        clampView();
        applyView();
      }
    } else if (pointers.size === 2) {
      const d = pinchDistance();
      const [p1, p2] = [...pointers.values()];
      if (pinchDist > 0) zoomAt(d / pinchDist, (p1.x + p2.x) / 2, (p1.y + p2.y) / 2);
      pinchDist = d;
    }
  });
  const pointerEnd = (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (pointers.size === 1) pinchDist = 0;
    if (pointers.size === 0) {
      const g = gesture;
      gesture = null;
      if (e.type === 'pointerup' && g && !g.moved) {
        const mark = g.downTarget.closest && g.downTarget.closest('.marker.browse');
        if (mark) {
          // 近くに印がいくつも重なっていたら、どれを見るか選べるようにする
          const near = SIGHTS.map((s) => {
            const c = gMarks.querySelector(`[data-sight="${s.id}"]`).getBoundingClientRect();
            return { s, d: Math.hypot(c.x + c.width / 2 - e.clientX, c.y + c.height / 2 - e.clientY) };
          }).filter((n) => n.d <= 16).sort((a, b) => a.d - b.d).map((n) => n.s);
          showOverview(near[0] || sightById.get(mark.dataset.sight), near);
          return;
        }
        const area = g.downTarget.closest && g.downTarget.closest('.region');
        if (area && inScope(area.dataset.id)) onTap(area.dataset.id);
      }
    }
  };
  svg.addEventListener('pointerup', pointerEnd);
  svg.addEventListener('pointercancel', pointerEnd);
  function pinchDistance() {
    const [p1, p2] = [...pointers.values()];
    return Math.hypot(p1.x - p2.x, p1.y - p2.y);
  }

  // ---------- 出題範囲とモード ----------
  const scopeItems = () => KINDS[kind].items.filter((r) => inScope(r.id));
  // 出題するもの。名所のときは地図 (州) ではなく名所の一覧
  const questionItems = () => KINDS[kind].questions || scopeItems();
  const counter = () => KINDS[kind].counter || KINDS[kind].noun;
  const quickCount = () => Math.min(QUICK_COUNT, questionItems().length);
  function scopeName() {
    if (kind === 'province' && scope !== 'all') return `${regionById.get(scope).ja}州の`;
    if (kind === 'comune') return `${provinceById.get(scope).ja}県の`;
    return '';
  }
  function modeLabel(mode) {
    const noun = KINDS[kind].noun;
    if (mode === 'all') return `${scopeName()}全${questionItems().length}${counter()}`;
    if (mode === 'quick') return `${scopeName()}${quickCount()}問チャレンジ`;
    return `まちがえた${noun}`;
  }
  // アクセス解析の stage。州は region_all など、県は prov_all など
  // 答え方が「地図 → 名前」のときは、うしろに _name をつける (region_all_name など)
  // 入力のときは _typeja / _typeit
  const stageId = (mode) => `${KINDS[kind].stage}_${mode}${dirSuffix() && mode !== 'study' ? `_${dirSuffix()}` : ''}`;
  const bestKey = (mode) => `${kind}:${scope}:${mode}${dirSuffix() ? `:${dirSuffix()}` : ''}`;

  function updateTitle() {
    const noun = KINDS[kind].noun;
    for (const b of document.querySelectorAll('[data-kind]')) b.setAttribute('aria-pressed', String(b.dataset.kind === kind));
    $('scope-row').hidden = kind === 'region' || kind === 'sight';
    $('opt-row').hidden = kind === 'comune'; // コムーネはもともとイタリア語名だけ
    fillScopeOptions();
    $('scope').value = scope;
    syncDir();
    for (const b of document.querySelectorAll('[data-dir]')) {
      b.setAttribute('aria-pressed', String(b.dataset.dir === dir));
      if (b.dataset.dir === 'capital') b.hidden = kind !== 'region' && kind !== 'province';
    }
    $('input-row').hidden = dir === 'map';
    for (const b of document.querySelectorAll('[data-input]')) {
      b.setAttribute('aria-pressed', String(b.dataset.input === inputMode()));
      b.hidden = b.dataset.input === 'ja' && kind === 'comune';
    }
    if (dir === 'capital') {
      const how = { choice: '選択肢から選ぼう！', ja: '日本語で入力しよう！', it: 'イタリア語で入力しよう！' }[inputMode()];
      $('lead').textContent = kind === 'region' ? `出題された州の州都は？ ${how}` : `地図で色がついた県の県都は？ ${how}`;
    } else if (dir === 'name') {
      const how = { choice: '名前を選ぼう！', ja: '日本語で名前を入力しよう！', it: 'イタリア語で名前を入力しよう！' }[inputMode()];
      $('lead').textContent = kind === 'sight' ? `地図の印の名所はどれ？ ${how}` : `地図で色がついた${noun}はどれ？ ${how}`;
    } else {
      $('lead').textContent = kind === 'sight' ? '出題された名所がある州を地図でタップ！' : `出題された${noun}を地図でタップ！`;
    }
    const n = questionItems().length;
    $('btn-all').firstChild.textContent = `全${n}${counter()}`;
    $('btn-all').querySelector('small').textContent = `すべての${noun}を出題`;
    $('btn-quick').hidden = n <= QUICK_COUNT;
    $('btn-quick').firstChild.textContent = `${QUICK_COUNT}問チャレンジ`;
    $('btn-quick').querySelector('small').textContent = `ランダムに${QUICK_COUNT}${counter()}`;
    $('btn-study').hidden = kind === 'sight';
    $('btn-study').querySelector('small').textContent = `名前つきの地図で${noun}を調べる`;
    $('opt-ov-row').hidden = kind !== 'sight';
    $('opt-info-row').hidden = kind !== 'region' && kind !== 'province';
    showBest();
    refreshBrowse();
  }

  function showBest() {
    const best = loadBest();
    const parts = ['all', 'quick']
      .filter((m) => best[bestKey(m)])
      .map((m) => {
        const b = best[bestKey(m)];
        return `${m === 'all' ? '全問' : `${QUICK_COUNT}問`} ${b.correct}/${b.total}・${fmtTime(b.sec)}`;
      });
    const hint = kind === 'sight' ? '地図の青い印にさわると名所の概要が出ます' : `地図の${mapNoun()}にさわると名前が出ます`;
    $('best').textContent = parts.length ? `ベスト: ${parts.join(' / ')}` : hint;
  }

  // 出題範囲の選択肢: 県は イタリア全土 + 州、コムーネは州ごとにまとめた県
  let filledFor = '';
  function fillScopeOptions() {
    if (filledFor === kind) return;
    filledFor = kind;
    const sel = $('scope');
    sel.replaceChildren();
    const opt = (value, text) => {
      const o = document.createElement('option');
      o.value = value;
      o.textContent = text;
      return o;
    };
    if (kind === 'province') {
      sel.append(opt('all', 'イタリア全土'));
      for (const r of REGIONS) sel.append(opt(r.id, `${r.ja}州 (${PROVINCES.filter((p) => p.reg === r.id).length})`));
    } else if (kind === 'comune') {
      for (const r of REGIONS) {
        const g = document.createElement('optgroup');
        g.label = `${r.ja}州`;
        g.append(...PROVINCES.filter((p) => p.reg === r.id).map((p) => opt(p.id, `${p.ja} (${p.it})`)));
        sel.append(g);
      }
    }
  }

  // コムーネのデータを読みこむ。comuni/XX.js が italyQuizComuni(...) を呼ぶ
  const comuniCache = new Map();
  const comuniWaiting = new Map();
  window.italyQuizComuni = (provId, outline, items) => {
    comuniCache.set(provId, { outline, items });
    const w = comuniWaiting.get(provId);
    if (w) { comuniWaiting.delete(provId); w.resolve(); }
  };
  function loadComuni(provId) {
    if (comuniCache.has(provId)) return Promise.resolve();
    return new Promise((resolve, reject) => {
      comuniWaiting.set(provId, { resolve });
      const sc = document.createElement('script');
      sc.src = `comuni/${provId.slice(2)}.js`;
      sc.onerror = () => { comuniWaiting.delete(provId); sc.remove(); reject(new Error('load')); };
      document.body.append(sc);
    });
  }
  let loadSeq = 0;
  async function showComuni() {
    const seq = ++loadSeq;
    const want = scope;
    setLoading(true);
    try {
      await loadComuni(want);
    } catch {
      if (seq === loadSeq) { setLoading(false, '読みこめませんでした。通信を確かめて、もう一度選んでください'); }
      return;
    }
    if (seq !== loadSeq || kind !== 'comune' || scope !== want) return;
    const data = comuniCache.get(want);
    KINDS.comune.items = data.items;
    comuneOutline = data.outline;
    buildMap();
    setLoading(false);
    updateTitle();
  }
  function setLoading(on, msg = '') {
    for (const b of document.querySelectorAll('[data-mode]')) b.disabled = on || !!msg;
    if (on) $('best').textContent = '地図を読みこみ中…';
    else if (msg) $('best').textContent = msg;
  }
  // 種類か範囲を変えたら地図を作りなおす (コムーネはまだ読みこんでいなければ読みこんでから)
  function applyKindScope() {
    scope = scopes[kind];
    loadSeq++; // 読みこみ中のものがあれば、その結果は使わない
    setLoading(false);
    if (kind === 'comune') {
      const data = comuniCache.get(scope);
      KINDS.comune.items = data ? data.items : [];
      comuneOutline = data ? data.outline : '';
      if (!data) {
        buildMap();
        updateTitle();
        showComuni();
        return;
      }
    }
    buildMap();
    updateTitle();
  }

  function setKind(k) {
    if (k === kind) return;
    kind = k;
    store.set(KIND_KEY, kind);
    applyKindScope();
  }
  function setScope(s) {
    if (kind === 'province') {
      scopes.province = s === 'all' || regionById.has(s) ? s : 'all';
      store.set(SCOPE_KEY, scopes.province);
    } else if (kind === 'comune' && provinceById.has(s)) {
      scopes.comune = s;
      store.set(COM_SCOPE_KEY, s);
    }
    applyKindScope();
  }

  // ---------- 学習モード ----------
  // 範囲の州・県・コムーネに名前をぜんぶ出す。さわると名所・名産・料理と調べるリンクを出す
  let studyOrder = []; // ラベルを優先して出す順 (大きいものから)
  let studySel = null;
  function startStudy() {
    resetMap();
    setScreen('study');
    stageTrack.start(stageId('study'), { scope });
    const noun = mapNoun();
    $('study-title').textContent = `学習モード・${scopeName() || 'イタリアの'}${noun}`;
    $('study-hint').textContent = kind === 'comune'
      ? 'さわると、その県の名所・名産・料理と検索リンクが出ます'
      : 'さわると名所・名産・料理と検索リンクが出ます';
    const area = (id) => { const b = paths.get(id).getBBox(); return b.width * b.height; };
    studyOrder = scopeItems().map((r) => [r.id, area(r.id)]).sort((a, b) => b[1] - a[1]).map((a) => a[0]);
    for (const id of studyOrder) showLabel(id);
    declutter();
  }
  function studyTap(id) {
    if (studySel === id) {
      hideOverview();
      return;
    }
    clearStudySel();
    studySel = id;
    paths.get(id).setAttribute('class', 'region sel');
    labels.get(id)?.classList.add('sel');
    showInfo(id);
    declutter();
  }
  function clearStudySel() {
    if (!studySel) return;
    const p = paths.get(studySel);
    if (p) p.setAttribute('class', baseClass(studySel));
    labels.get(studySel)?.classList.remove('sel');
    studySel = null;
  }
  // 学習モードのラベルが重ならないよう、大きいものから順に置けるものだけ出す (選んだものはいつも出す)
  function declutter() {
    if (screen !== 'study') return;
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return;
    const k = Math.max(view.w / rect.width, view.h / rect.height);
    const vw = rect.width * k;
    const vh = rect.height * k;
    const vx0 = view.x + view.w / 2 - vw / 2;
    const vy0 = view.y + view.h / 2 - vh / 2;
    const h = LABEL_PX * 1.2 * k;
    const pad = 3 * k;
    const placed = [];
    const order = studySel ? [studySel, ...studyOrder.filter((id) => id !== studySel)] : studyOrder;
    for (const id of order) {
      const t = labels.get(id);
      if (!t) continue;
      const r = byId.get(id);
      let ok = r.x >= vx0 && r.x <= vx0 + vw && r.y >= vy0 && r.y <= vy0 + vh;
      if (ok) {
        const x = Number(t.getAttribute('x'));
        const half = (Number(t.dataset.w || 0) * k) / 2 + pad;
        const box = [x - half, r.y - h / 2 - pad, x + half, r.y + h / 2 + pad];
        ok = id === studySel || !placed.some((b) => b[0] < box[2] && box[0] < b[2] && b[1] < box[3] && box[1] < b[3]);
        if (ok) placed.push(box);
      }
      t.setAttribute('visibility', ok ? 'visible' : 'hidden');
    }
  }

  // ---------- クイズ ----------
  let quiz = null; // { mode, order, index, correct, misses, startAt, locked }
  let lastMisses = [];
  let lastMode = 'all';
  let timerId = 0;

  const shuffle = (a) => {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };

  function loadBest() {
    try { return JSON.parse(store.get(BEST_KEY)) || {}; } catch { return {}; }
  }
  // 州だけのころの記録 (all20 / quick10) を新しい形に移す
  (() => {
    const best = loadBest();
    let changed = false;
    for (const [old, mode, total] of [['all20', 'all', 20], ['quick10', 'quick', 10]]) {
      if (best[old]) {
        best[`region:all:${mode}`] ??= { ...best[old], total };
        delete best[old];
        changed = true;
      }
    }
    if (changed) store.set(BEST_KEY, JSON.stringify(best));
  })();
  const fmtTime = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

  let screen = 'title';
  function setScreen(name) {
    screen = name;
    hideOverview();
    $('next-btn').hidden = true;
    $('choices').hidden = true;
    $('type-form').hidden = true;
    refreshBrowse();
    $('title-box').hidden = name !== 'title';
    $('question').hidden = name !== 'play';
    $('result').hidden = name !== 'result';
    $('study').hidden = name !== 'study';
    $('quit-btn').hidden = name !== 'play' && name !== 'study';
    $('quit-btn').textContent = name === 'study' ? 'おわる' : 'やめる';
    svg.classList.toggle('playing', name === 'play');
    svg.classList.toggle('naming', name === 'play' && dir !== 'map');
    svg.classList.toggle('studying', name === 'study');
  }

  function start(mode) {
    if (mode === 'study') {
      startStudy();
      return;
    }
    let ids;
    if (mode === 'miss') ids = shuffle([...lastMisses]);
    else {
      ids = shuffle(questionItems().map((r) => r.id));
      if (mode === 'quick') ids = ids.slice(0, quickCount());
    }
    if (!ids.length) return;
    if (mode !== 'miss') lastMode = mode;
    quiz = { mode, dir, input: dir !== 'map' ? inputMode() : null, order: ids, index: 0, correct: 0, misses: [], startAt: performance.now(), locked: false };
    resetMap();
    setScreen('play');
    stageTrack.start(stageId(mode), { scope, questions: ids.length, italian: $('opt-italian').checked });
    clearInterval(timerId);
    timerId = setInterval(updateMeta, 500);
    ask();
  }

  function updateMeta() {
    if (!quiz) return;
    $('q-count').textContent = `${Math.min(quiz.index + 1, quiz.order.length)} / ${quiz.order.length}`;
    $('q-score').textContent = `正解 ${quiz.correct}`;
    // 概要を読んでいるあいだは時間を止める
    $('q-time').textContent = fmtTime(((quiz.pausedAt || performance.now()) - quiz.startAt) / 1000);
  }

  function ask() {
    if (quiz.dir !== 'map') {
      askName();
      return;
    }
    const italian = $('opt-italian').checked;
    const fb = $('q-feedback');
    if (kind === 'sight') {
      const s = sightById.get(quiz.order[quiz.index]);
      $('q-name').textContent = italian ? s.it : s.ja;
      $('q-sub').textContent = italian ? '' : s.it;
      if ($('opt-overview').checked) lookupSight(s).catch(() => {}); // 答えるまでに調べておく
      fb.textContent = 'どの州にある？';
      fb.className = 'q-feedback';
      quiz.locked = false;
      updateMeta();
      return;
    }
    const r = byId.get(quiz.order[quiz.index]);
    if (kind === 'comune') {
      // コムーネは日本語名がないのでイタリア語名で出す。2言語の名前 (Bolzano/Bozen など) は下に全体を出す
      $('q-name').textContent = r.it;
      $('q-sub').textContent = r.full || '';
    } else {
      $('q-name').textContent = italian ? r.it : r.ja;
      // 県は、どの州にあるかも出す (州でしぼっているときは出さない)
      const reg = kind === 'province' && scope === 'all' ? `${regionById.get(r.reg).ja}州` : '';
      $('q-sub').textContent = [italian ? '' : r.it, reg].filter(Boolean).join('・');
    }
    fb.textContent = 'どこ？';
    fb.className = 'q-feedback';
    quiz.locked = false;
    updateMeta();
  }

  function onTap(id) {
    if (screen === 'study') {
      studyTap(id);
      return;
    }
    // クイズ中でなければ、さわった州・県の名前を出したり消したりする (練習用)
    if (!quiz) {
      const hasInfo = kind !== 'sight';
      if (labels.has(id)) {
        hideLabel(id);
        if (hasInfo && ovFor === id) hideOverview();
      } else {
        showLabel(id);
        if (hasInfo) showInfo(id); // 州・県は名所・名産・料理も出す
      }
      return;
    }
    if (quiz.dir !== 'map') return; // 地図 → 名前 や 州都・県都 では、地図にさわっても答えにしない
    if (quiz.locked) return;
    if (kind === 'sight') {
      answerSight(id);
      return;
    }
    const target = quiz.order[quiz.index];
    const p = paths.get(id);
    // 答え終わった州・県をもう一度タップしたら名前を見せるだけ
    if (p.classList.contains('done') && id !== target) {
      showLabel(id);
      return;
    }
    quiz.locked = true;
    const q = quiz; // やめて別のクイズを始めたあとに、前のタイマーが進めないように
    const fb = $('q-feedback');
    const tp = paths.get(target);
    if (id === target) {
      quiz.correct++;
      tp.setAttribute('class', 'region done ok');
      showLabel(target);
      fb.textContent = '正解！';
      fb.className = 'q-feedback good';
      updateMeta();
      afterAnswer(q, target, () => { if (quiz !== q) return; hideLabel(target); next(); }, NEXT_DELAY_OK);
    } else {
      quiz.misses.push(target);
      const wasClass = p.getAttribute('class');
      p.setAttribute('class', `${wasClass} flash-bad`);
      showLabel(id, 'bad');
      ensureVisible(target);
      tp.setAttribute('class', 'region target');
      showLabel(target);
      fb.textContent = `ざんねん、そこは${nameOf(byId.get(id))}`;
      fb.className = 'q-feedback bad';
      afterAnswer(q, target, () => {
        if (quiz !== q) return;
        p.setAttribute('class', wasClass);
        hideLabel(id);
        tp.setAttribute('class', 'region done ng');
        next();
      }, NEXT_DELAY_NG);
    }
  }

  // 州・県の答えのあと。「名所・名産・料理を出す」がオンなら、それを出して「次へ」を待つ (待つあいだは時間を止める)
  function afterAnswer(q, target, go, delay) {
    if (!$('opt-info').checked || (kind !== 'region' && kind !== 'province')) {
      setTimeout(go, delay);
      return;
    }
    quiz.pausedAt = performance.now();
    showInfo(target);
    $('next-btn').hidden = false;
    nextAction = () => {
      if (quiz !== q) return;
      quiz.startAt += performance.now() - quiz.pausedAt;
      quiz.pausedAt = 0;
      hideOverview();
      $('next-btn').hidden = true;
      go();
    };
  }

  // 名所: 州をタップして答える。答えたら名所の場所に印をつけ、少ししたら地図を元に戻す
  function answerSight(id) {
    const s = sightById.get(quiz.order[quiz.index]);
    const target = s.reg;
    quiz.locked = true;
    const q = quiz;
    const fb = $('q-feedback');
    const p = paths.get(id);
    const tp = paths.get(target);
    const where = `${s.place}・${regionById.get(target).ja}州`;
    showMarker(s);
    showLabel('mark', '', s);
    let delay;
    if (id === target) {
      quiz.correct++;
      tp.setAttribute('class', 'region ok');
      fb.textContent = `正解！ ${where}`;
      fb.className = 'q-feedback good';
      updateMeta();
      delay = NEXT_DELAY_OK + 500;
    } else {
      quiz.misses.push(s.id);
      p.setAttribute('class', 'region flash-bad');
      showLabel(id, 'bad');
      ensureVisible(target);
      tp.setAttribute('class', 'region target');
      fb.textContent = `ざんねん、${where}`;
      fb.className = 'q-feedback bad';
      delay = NEXT_DELAY_NG + 300;
    }
    const done = () => {
      if (quiz !== q) return;
      p.setAttribute('class', baseClass(id));
      tp.setAttribute('class', baseClass(target));
      clearLabels();
      clearMarker();
      hideOverview();
      $('next-btn').hidden = true;
      next();
    };
    if ($('opt-overview').checked) {
      // 概要を出して「次へ」を待つ。待っているあいだは時間を止める
      quiz.pausedAt = performance.now();
      showOverview(s);
      $('next-btn').hidden = false;
      nextAction = () => {
        if (quiz !== q) return;
        quiz.startAt += performance.now() - quiz.pausedAt;
        quiz.pausedAt = 0;
        done();
      };
    } else {
      setTimeout(done, delay);
    }
  }
  let nextAction = null;

  // ---------- 地図 → 名前 (地図で示した場所の名前を選ぶ) ----------
  const itemOf = (id) => (kind === 'sight' ? sightById.get(id) : byId.get(id));
  // 州都・県都。2つ以上あるところは並べて1つの答えにする (どれを答えても正解)
  function capitalOf(id) {
    const cs = CAPITALS[id];
    return { id, cities: cs, ja: cs.map((c) => c.ja).join('・'), it: cs.map((c) => c.it).join(', '), x: cs[0].x, y: cs[0].y };
  }
  // 答えるもの: 地図 → 名前 ならその州・県など、州都・県都ならその都市
  const answerOf = (id) => (quiz && quiz.dir === 'capital' ? capitalOf(id) : itemOf(id));
  // まちがいの選択肢。州・県・コムーネは近くにあるものからまぜて選ぶ (遠すぎるとすぐわかるので)
  // 名所は同じ州のものだと場所で区別できないので、ほかの州の名所から選ぶ
  function pickChoices(targetId) {
    const t = itemOf(targetId);
    let pool = questionItems().filter((r) => r.id !== targetId);
    if (kind === 'sight') {
      pool = shuffle(pool.filter((r) => r.reg !== t.reg));
    } else {
      pool.sort((a, b) => Math.hypot(a.x - t.x, a.y - t.y) - Math.hypot(b.x - t.x, b.y - t.y));
      pool = shuffle(pool.slice(0, 8));
    }
    return shuffle([t, ...pool.slice(0, CHOICES - 1)]).map((r) => answerOf(r.id));
  }
  function choiceLabel(r, b) {
    const italian = $('opt-italian').checked;
    if (kind === 'comune' || italian) {
      b.textContent = kind === 'comune' ? r.full || r.it : r.it.replace(/, /g, '・');
      return;
    }
    b.textContent = r.ja;
    const sm = document.createElement('small');
    sm.textContent = kind === 'sight' ? r.place : r.it;
    b.append(sm);
  }
  // ---------- 入力した名前の判定 ----------
  // 日本語: ひらがなはカタカナに、ヴァ→バ など表記ゆれをそろえ、空白・中黒・＝・長音・うしろの「州」「県」を無視する
  function normJa(t) {
    return t.normalize('NFKC')
      .replace(/[\u3041-\u3096]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))
      .replace(/ヴァ/g, 'バ').replace(/ヴィ/g, 'ビ').replace(/ヴェ/g, 'ベ').replace(/ヴォ/g, 'ボ').replace(/ヴ/g, 'ブ')
      .replace(/[\s・･=＝\-‐–—ー〜~'’.。、,()（）]/g, '')
      .replace(/(州|県)$/, '');
  }
  // イタリア語: アクセント記号・大文字小文字・空白・アポストロフィ・ハイフンを無視する
  function normIt(t) {
    return t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ß/g, 'ss').replace(/[^a-z0-9]/g, '');
  }
  // 正式名とちがう、よく使う呼び方
  const ALIASES = {
    'P-RE': ['Reggio Emilia'],
    'P-MB': ['Monza e Brianza', 'Monza Brianza'],
    'P-PU': ['Pesaro Urbino'],
    'P-AO': ['Aosta'],
    'P-BZ': ['Bozen', 'Alto Adige'],
    'IT-23': ["Val d'Aosta", 'Vallée d\'Aoste'],
    S05: ['Torre pendente di Pisa'],
    S15: ['Duomo di Milano'],
  };
  // 州都・県都のよく使う呼び方
  const CITY_ALIASES = {
    "Reggio nell'Emilia": ['Reggio Emilia'],
    'Reggio di Calabria': ['Reggio Calabria'],
  };
  // ( ) の中も、( ) を外したものも正解にする: 「マテーラの洞窟住居 (サッシ)」なら「サッシ」でもよい
  const variants = (n) => (n ? [n, n.replace(/\s*\(.*?\)\s*/g, ' ').trim(), ...(n.match(/\((.*?)\)/g) || []).map((x) => x.slice(1, -1))] : []);
  function nameKeys(r, mode) {
    if (r.cities) {
      const keys = new Set();
      for (const c of r.cities) {
        for (const k of nameKeys({ ...c, id: '' }, mode)) keys.add(k);
        for (const a of CITY_ALIASES[c.it] || []) keys.add(normIt(a));
      }
      return keys;
    }
    const it = [r.it, ...(r.full ? r.full.split('/') : []), ...(ALIASES[r.id] || [])].flatMap(variants).map(normIt);
    const ja = mode === 'ja' && r.ja ? variants(r.ja).map(normJa) : [];
    return new Set([...it, ...ja].filter(Boolean));
  }
  function lev(a, b) {
    if (Math.abs(a.length - b.length) > 1) return 2;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[b.length];
  }
  // 入力にあうものの id を返す。ぴったりがなければ、1文字ちがい (5文字以上) で、あうものが1つだけならそれ
  function matchTyped(text, mode, target) {
    // 「Bolzano/Bozen」のように / で区切って書いても、どちらかがあえばよい
    const xs = [...new Set([text, ...text.split('/')].flatMap((t) => [mode === 'ja' ? normJa(t) : '', normIt(t)]))].filter(Boolean);
    if (!xs.length) return null;
    const items = questionItems().map((r) => ({ id: r.id, keys: nameKeys(answerOf(r.id), mode) }));
    const exact = items.filter((it) => xs.some((x) => it.keys.has(x))).map((it) => it.id);
    if (exact.includes(target)) return target;
    if (exact.length) return exact[0];
    const near = items.filter((it) => xs.some((x) => x.length >= 5 && [...it.keys].some((k) => lev(k, x) <= 1))).map((it) => it.id);
    return near.length === 1 ? near[0] : null;
  }

  function askName() {
    const id = quiz.order[quiz.index];
    const r = itemOf(id);
    const noun = KINDS[kind].noun;
    $('q-name').textContent = kind === 'sight' ? 'この印の名所は？' : `色がついた${noun}は？`;
    $('q-sub').textContent = kind === 'sight' ? `${regionById.get(r.reg).ja}州` : '';
    const fb = $('q-feedback');
    fb.textContent = '名前を選んでね';
    if (quiz.dir === 'capital') {
      // 州は名前を出して州都を聞く。県は名前を出すと県都とほとんど同じなので、地図の場所だけで聞く
      if (kind === 'region') {
        const italian = $('opt-italian').checked;
        $('q-name').textContent = `${italian ? r.it : r.ja}州の州都は？`;
        $('q-sub').textContent = italian ? '' : r.it;
      } else {
        $('q-name').textContent = '色がついた県の県都は？';
        $('q-sub').textContent = `${regionById.get(r.reg).ja}州`;
      }
      fb.textContent = '選んでね';
    }
    fb.className = 'q-feedback';
    if (kind === 'sight') {
      showMarker(r, 'pin');
    } else {
      paths.get(id).setAttribute('class', 'region sel');
      ensureVisible(id);
      // 小さくて見えにくいときは印もつける
      const bb = paths.get(id).getBoundingClientRect();
      if (Math.max(bb.width, bb.height) < 14) showMarker(r, 'pin');
    }
    if (quiz.input !== 'choice') {
      fb.textContent = quiz.input === 'ja' ? '日本語で入力してね' : 'イタリア語で入力してね';
      $('choices').hidden = true;
      const inp = $('type-input');
      inp.value = '';
      inp.readOnly = false;
      inp.className = '';
      inp.placeholder = quiz.dir === 'capital'
        ? (quiz.input === 'ja' ? `${KINDS[kind].noun}都の名前` : 'Capoluogo in italiano')
        : (quiz.input === 'ja' ? '日本語の名前' : 'Nome in italiano');
      inp.lang = quiz.input;
      $('type-ok').disabled = false;
      $('type-skip').disabled = false;
      $('type-form').hidden = false;
      // マウスで遊んでいるときだけ入力欄にすぐ入る (スマホではキーボードで地図がかくれるので、見てから入力してもらう)
      if (matchMedia('(hover: hover) and (pointer: fine)').matches) inp.focus();
      quiz.locked = false;
      updateMeta();
      return;
    }
    const box = $('choices');
    box.replaceChildren(...pickChoices(id).map((c) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'choice';
      b.dataset.id = c.id;
      choiceLabel(c, b);
      b.addEventListener('click', () => answerName(c.id));
      return b;
    }));
    box.hidden = false;
    quiz.locked = false;
    updateMeta();
  }
  function answerName(chosen) {
    if (!quiz || quiz.locked) return;
    quiz.locked = true;
    const q = quiz;
    const target = quiz.order[quiz.index];
    const r = itemOf(target);
    const ok = chosen === target;
    for (const b of $('choices').children) {
      b.disabled = true;
      if (b.dataset.id === target) b.classList.add('ok');
      else if (b.dataset.id === chosen) b.classList.add('ng');
    }
    const fb = $('q-feedback');
    let name = kind === 'sight' ? r.ja : nameOf(r);
    const cap = quiz.dir === 'capital' ? capitalOf(target) : null;
    if (cap) name = `${cap.ja} (${cap.it})`;
    if (quiz.input !== 'choice' && !cap) {
      const inp = $('type-input');
      inp.readOnly = true;
      inp.className = ok ? 'ok' : 'ng';
      $('type-ok').disabled = true;
      $('type-skip').disabled = true;
      // 入力のときは、正しい書き方がわかるよう日本語とイタリア語の両方を出す
      if (kind !== 'comune') name = `${r.ja} (${r.it})`;
      else if (r.full) name = r.full;
    }
    if (quiz.input !== 'choice') {
      const inp = $('type-input');
      inp.readOnly = true;
      inp.className = ok ? 'ok' : 'ng';
      $('type-ok').disabled = true;
      $('type-skip').disabled = true;
    }
    if (ok) {
      quiz.correct++;
      fb.textContent = `正解！ ${name}`;
      fb.className = 'q-feedback good';
    } else {
      quiz.misses.push(target);
      fb.textContent = `ざんねん、正解は${name}`;
      fb.className = 'q-feedback bad';
    }
    updateMeta();
    if (kind === 'sight') {
      showLabel('mark', '', r);
      const done = () => {
        if (quiz !== q) return;
        clearLabels();
        clearMarker();
        hideOverview();
        $('next-btn').hidden = true;
        next();
      };
      if ($('opt-overview').checked) {
        quiz.pausedAt = performance.now();
        showOverview(r);
        $('next-btn').hidden = false;
        nextAction = () => {
          if (quiz !== q) return;
          quiz.startAt += performance.now() - quiz.pausedAt;
          quiz.pausedAt = 0;
          done();
        };
      } else {
        setTimeout(done, ok ? NEXT_DELAY_OK + 500 : NEXT_DELAY_NG + 300);
      }
      return;
    }
    const tp = paths.get(target);
    tp.setAttribute('class', `region ${ok ? 'ok' : 'target'}`);
    // 県都が県と同じ名前のときは、同じ名前が2つ並ばないよう県の名前は出さない
    if (!cap || cap.ja !== nameOf(r)) showLabel(target);
    if (cap) {
      // 州都・県都の場所に印と名前を出す
      showMarker(cap);
      showLabel('cap', '', { x: cap.x, y: cap.y, place: cap.cities[0].ja });
    }
    // まちがえたときは、選んだ名前の場所も赤く見せる
    let cp = null;
    let cpClass = '';
    if (!ok && paths.has(chosen)) {
      cp = paths.get(chosen);
      cpClass = cp.getAttribute('class');
      cp.setAttribute('class', `${cpClass} flash-bad`);
      showLabel(chosen, 'bad');
    }
    afterAnswer(q, target, () => {
      if (quiz !== q) return;
      if (cp) {
        cp.setAttribute('class', cpClass);
        hideLabel(chosen);
      }
      hideLabel(target);
      hideLabel('cap');
      clearMarker();
      tp.setAttribute('class', `region done ${ok ? 'ok' : 'ng'}`);
      next();
    }, ok ? NEXT_DELAY_OK : NEXT_DELAY_NG);
  }

  // ---------- 名所の概要 (Wikipedia からその場で調べる) ----------
  const wikiCache = new Map();
  async function getJSON(url) {
    const r = await fetch(url);
    if (!r.ok) throw new Error(String(r.status));
    return r.json();
  }
  async function wikiSummary(lang, title) {
    const d = await getJSON(`https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`);
    if (d.type === 'disambiguation' || !d.extract) throw new Error('empty');
    return { lang, text: d.extract, img: d.thumbnail && d.thumbnail.source, url: d.content_urls && d.content_urls.desktop && d.content_urls.desktop.page };
  }
  async function wikiSearch(lang, q) {
    const d = await getJSON(`https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srlimit=1&format=json&origin=*&srsearch=${encodeURIComponent(q)}`);
    const hit = d.query && d.query.search && d.query.search[0];
    if (!hit) throw new Error('none');
    return wikiSummary(lang, hit.title);
  }
  // 日本語版の記事 → 日本語版で検索 → イタリア語版の記事 → イタリア語版で検索 の順にためす
  function lookupSight(s) {
    if (!wikiCache.has(s.id)) {
      const tries = [
        () => wikiSummary('ja', s.wiki),
        () => wikiSearch('ja', `${s.ja} ${s.place}`),
        () => wikiSummary('it', s.itWiki),
        () => wikiSearch('it', s.it),
      ];
      const p = (async () => {
        for (const t of tries) {
          try { return await t(); } catch { /* 次をためす */ }
        }
        throw new Error('notfound');
      })();
      wikiCache.set(s.id, p);
      p.catch(() => wikiCache.delete(s.id)); // 見つからなかったら、次はまた調べる
    }
    return wikiCache.get(s.id);
  }
  let ovFor = null;
  // 概要や「次へ」が出ると、地図が下にずれる。地図をタップしたその指のクリックが、
  // 出たばかりのボタンに当たらないよう、出てから少しのあいだはパネルのクリックを捨てる
  let panelShiftAt = -Infinity;
  $('panel').addEventListener('click', (e) => {
    if (performance.now() - panelShiftAt < 450) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);
  // near: 地図で近くにある名所 (2つ以上なら、切りかえるボタンを出す)
  async function showOverview(s, near = []) {
    ovFor = s.id;
    if ($('overview').hidden) panelShiftAt = performance.now();
    $('overview').hidden = false;
    $('ov-info').hidden = true;
    $('ov-text').hidden = false;
    const chips = $('ov-near');
    chips.hidden = near.length < 2;
    if (near.length >= 2) {
      chips.replaceChildren(...near.map((n) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = n.ja;
        b.setAttribute('aria-pressed', String(n.id === s.id));
        b.addEventListener('click', () => showOverview(n, near));
        return b;
      }));
    }
    $('ov-title').textContent = s.ja;
    $('ov-where').textContent = `${s.place}・${regionById.get(s.reg).ja}州`;
    $('ov-text').textContent = 'Wikipedia で調べています…';
    $('ov-img').hidden = true;
    $('ov-img').removeAttribute('src');
    // 調べるときは Google 検索。ページの中に出す概要は Wikipedia から (Google の検索結果はページから読みこめないため)
    $('ov-google').href = `https://www.google.com/search?q=${encodeURIComponent(`${s.ja} ${s.place} イタリア`)}`;
    const link = $('ov-link');
    link.textContent = 'Wikipedia で読む';
    $('ov-lic').hidden = false;
    $('ov-wiki').hidden = true;
    try {
      const d = await lookupSight(s);
      if (ovFor !== s.id) return;
      $('ov-text').textContent = d.text;
      if (d.img) {
        $('ov-img').src = d.img;
        $('ov-img').hidden = false;
      }
      if (d.url) {
        link.href = d.url;
        $('ov-wiki').hidden = false;
      }
      $('ov-lic').textContent = d.lang === 'it' ? '(イタリア語版・CC BY-SA)' : '(CC BY-SA)';
    } catch {
      if (ovFor !== s.id) return;
      $('ov-text').textContent = '概要を読みこめませんでした。下の「Google で検索」から調べられます。';
    }
  }
  // 州・県の名所・名産・料理 (info.js)。県に書いていない項目は、その州のものを出す
  // コムーネは、そのコムーネがある県 (なければ州) のものを出す
  function showInfo(id) {
    const r = byId.get(id);
    let title, where, sources, query, wiki;
    if (kind === 'comune') {
      const prov = provinceById.get(scope);
      const reg = regionById.get(prov.reg);
      title = r.it;
      where = [r.full && r.full !== r.it ? r.full : '', `${prov.ja}県`, `${reg.ja}州`].filter(Boolean).join('・');
      sources = [[prov, `${prov.ja}県`], [reg, `${reg.ja}州`]];
      query = `${r.it} ${prov.ja}県 イタリア`;
      wiki = `https://it.wikipedia.org/w/index.php?search=${encodeURIComponent(r.it)}`;
    } else {
      const reg = kind === 'province' ? regionById.get(r.reg) : null;
      title = `${r.ja}${reg ? '県' : '州'}`;
      where = reg ? `${r.it}・${reg.ja}州` : r.it;
      sources = [[r, title]];
      if (reg) sources.push([reg, `${reg.ja}州`]);
      query = `${title} イタリア 観光 名物`;
      wiki = `https://ja.wikipedia.org/w/index.php?search=${encodeURIComponent(title)}`;
    }
    ovFor = id;
    if ($('overview').hidden) panelShiftAt = performance.now();
    $('overview').hidden = false;
    $('ov-near').hidden = true;
    $('ov-img').hidden = true;
    $('ov-text').hidden = true;
    $('ov-title').textContent = title;
    $('ov-where').textContent = where;
    const dl = $('ov-info');
    dl.replaceChildren();
    if (kind !== 'comune' && CAPITALS[id]) {
      const dt = document.createElement('dt');
      dt.textContent = kind === 'province' ? '県都' : '州都';
      const dd = document.createElement('dd');
      CAPITALS[id].forEach((c, i) => {
        if (i) dd.append('・');
        const a = document.createElement('a');
        a.textContent = c.ja;
        a.href = googleUrl(`${c.ja} ${c.it} イタリア`);
        a.target = '_blank';
        a.rel = 'noopener';
        dd.append(a);
        const sm = document.createElement('small');
        sm.textContent = ` ${c.it}`;
        dd.append(sm);
      });
      dl.append(dt, dd);
    }
    for (const [key, label] of [['s', '名所'], ['p', '名産'], ['d', '料理']]) {
      const src = sources.find(([x]) => INFO[x.id] && INFO[x.id][key]);
      if (!src) continue;
      const [owner, place] = src;
      const dt = document.createElement('dt');
      dt.textContent = label;
      const dd = document.createElement('dd');
      INFO[owner.id][key].forEach((name, i) => {
        if (i) dd.append('、');
        const a = document.createElement('a');
        a.textContent = name;
        a.href = googleUrl(`${name.replace(/\s*\(.*?\)/g, '')} ${place}`);
        a.target = '_blank';
        a.rel = 'noopener';
        dd.append(a);
      });
      if (owner !== r) {
        const sm = document.createElement('small');
        sm.textContent = ` (${place})`;
        dd.append(sm);
      }
      dl.append(dt, dd);
    }
    dl.hidden = false;
    $('ov-google').href = googleUrl(query);
    $('ov-link').href = wiki;
    $('ov-link').textContent = kind === 'comune' ? 'Wikipedia (イタリア語) で読む' : 'Wikipedia で読む';
    $('ov-lic').hidden = true;
    $('ov-wiki').hidden = false;
  }
  function googleUrl(q) {
    return `https://www.google.com/search?q=${encodeURIComponent(q)}`;
  }
  function hideOverview() {
    ovFor = null;
    $('overview').hidden = true;
    if (studySel) {
      clearStudySel();
      declutter();
    }
  }

  function next() {
    if (!quiz) return;
    quiz.index++;
    if (quiz.index >= quiz.order.length) finish();
    else ask();
  }

  function finish() {
    clearInterval(timerId);
    const sec = (performance.now() - quiz.startAt) / 1000;
    const total = quiz.order.length;
    const { correct, mode } = quiz;
    lastMisses = quiz.misses;
    stageTrack.clear({ scope, questions: total, correct, misses: total - correct, time_sec: Math.round(sec) });

    let isNew = false;
    if (mode !== 'miss') {
      const best = loadBest();
      const key = bestKey(mode);
      const b = best[key];
      if (!b || correct > b.correct || (correct === b.correct && sec < b.sec)) {
        best[key] = { correct, total, sec: Math.round(sec * 10) / 10 };
        store.set(BEST_KEY, JSON.stringify(best));
        isNew = true;
      }
    }

    $('r-score').textContent = `${correct} / ${total} 正解`;
    const how = { choice: '', ja: '・日本語で入力', it: '・イタリア語で入力' }[quiz.input] || '';
    const dirName = { name: '地図 → 名前', capital: kind === 'region' ? '州都' : '県都' }[quiz.dir];
    $('r-detail').textContent = `${modeLabel(mode)}${dirName ? ` (${dirName}${how})` : ''}・タイム ${fmtTime(sec)}${correct === total ? '・パーフェクト！' : ''}`;
    $('r-new').hidden = !isNew;
    $('r-miss').replaceChildren(...lastMisses.map((id) => {
      const li = document.createElement('li');
      if (kind === 'sight') {
        // 名所はさわると場所と概要を出す
        const s = sightById.get(id);
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = s.ja;
        b.addEventListener('click', () => {
          showMarker(s);
          showOverview(s);
        });
        li.append(b);
      } else if (quiz.dir === 'capital') {
        li.textContent = `${nameOf(byId.get(id))}: ${capitalOf(id).ja}`;
      } else {
        li.textContent = nameOf(byId.get(id));
      }
      return li;
    }));
    $('r-hint').textContent = kind === 'sight' && lastMisses.length ? 'まちがえた名所にさわると場所と概要が出ます' : `地図の${mapNoun()}にさわると名前が出ます`;
    $('miss-btn').disabled = !lastMisses.length;
    quiz = null;
    setScreen('result');
  }

  function quit() {
    clearInterval(timerId);
    nextAction = null;
    if (quiz || screen === 'study') stageTrack.quit();
    quiz = null;
    resetMap();
    updateTitle();
    setScreen('title');
  }

  // ---------- ボタン ----------
  for (const b of document.querySelectorAll('[data-mode]')) {
    b.addEventListener('click', () => start(b.dataset.mode));
  }
  for (const b of document.querySelectorAll('[data-kind]')) {
    b.addEventListener('click', () => setKind(b.dataset.kind));
  }
  $('scope').addEventListener('change', (e) => setScope(e.target.value));
  for (const b of document.querySelectorAll('[data-input]')) {
    b.addEventListener('click', () => {
      answerBy = b.dataset.input;
      store.set(INPUT_KEY, answerBy);
      updateTitle();
    });
  }
  $('type-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!quiz || quiz.locked || quiz.input === 'choice') return;
    const text = $('type-input').value.trim();
    if (!text) return;
    answerName(matchTyped(text, quiz.input, quiz.order[quiz.index]));
  });
  $('type-skip').addEventListener('click', () => {
    if (!quiz || quiz.locked || quiz.input === 'choice') return;
    answerName(null);
  });
  for (const b of document.querySelectorAll('[data-dir]')) {
    b.addEventListener('click', () => {
      dirPick = b.dataset.dir;
      store.set(DIR_KEY, dirPick);
      updateTitle();
    });
  }
  $('retry-btn').addEventListener('click', () => start(lastMode));
  $('miss-btn').addEventListener('click', () => start('miss'));
  $('title-btn').addEventListener('click', quit);
  $('quit-btn').addEventListener('click', quit);
  $('next-btn').addEventListener('click', () => {
    const f = nextAction;
    nextAction = null;
    if (f) f();
  });
  $('ov-close').addEventListener('click', hideOverview);
  const optInfo = $('opt-info');
  optInfo.checked = store.get(INFO_KEY) !== '0';
  optInfo.addEventListener('change', () => store.set(INFO_KEY, optInfo.checked ? '1' : '0'));
  const optOv = $('opt-overview');
  optOv.checked = store.get(OV_KEY) !== '0';
  optOv.addEventListener('change', () => store.set(OV_KEY, optOv.checked ? '1' : '0'));

  const opt = $('opt-italian');
  opt.checked = store.get(OPT_KEY) === '1';
  opt.addEventListener('change', () => store.set(OPT_KEY, opt.checked ? '1' : '0'));

  // 地図の大きさが変わったら (画面の回転や、上のパネルがのびちぢみしたとき)、ラベルと印の大きさを合わせなおす
  new ResizeObserver(() => applyView()).observe(svg);

  const savedScope = store.get(SCOPE_KEY);
  if (savedScope && regionById.has(savedScope)) scopes.province = savedScope;
  const savedCom = store.get(COM_SCOPE_KEY);
  if (savedCom && provinceById.has(savedCom)) scopes.comune = savedCom;
  setScreen('title');
  applyKindScope();
})();
