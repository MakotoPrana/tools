(() => {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  // 出題の種類: 州 (region) と 県 (province)
  const KINDS = {
    region: { noun: '州', items: REGIONS },
    province: { noun: '県', items: PROVINCES },
  };
  const QUICK_COUNT = 10;
  const NEXT_DELAY_OK = 650;
  const NEXT_DELAY_NG = 1700;
  const BEST_KEY = 'italy-quiz-best';
  const OPT_KEY = 'italy-quiz-italian';
  const KIND_KEY = 'italy-quiz-kind';
  const SCOPE_KEY = 'italy-quiz-scope';

  const $ = (id) => document.getElementById(id);
  const svg = $('map');
  const regionById = new Map(REGIONS.map((r) => [r.id, r]));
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
  const gAreas = document.createElementNS(SVG_NS, 'g');
  const gOutline = document.createElementNS(SVG_NS, 'g');
  const gLabels = document.createElementNS(SVG_NS, 'g');
  svg.append(gAreas, gOutline, gLabels);

  let kind = store.get(KIND_KEY) === 'province' ? 'province' : 'region';
  let scope = 'all'; // 県のときだけ使う。'all' か州の id
  let byId = new Map();
  const paths = new Map();
  const inScope = (id) => kind === 'region' || scope === 'all' || byId.get(id).reg === scope;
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
    if (kind === 'province') {
      // 県の地図には州境を太く重ねる
      const o = document.createElementNS(SVG_NS, 'path');
      o.setAttribute('d', PROVINCE_REGION_OUTLINE);
      o.setAttribute('class', 'outline');
      gOutline.append(o);
    }
    svg.classList.toggle('provinces', kind === 'province');
    svg.setAttribute('aria-label', `イタリアの${KINDS[kind].noun}の地図`);
    resetMap();
  }

  function resetMap() {
    for (const [id, p] of paths) p.setAttribute('class', baseClass(id));
    clearLabels();
    homeView();
  }

  const labels = new Map();
  function showLabel(id, cls = '') {
    hideLabel(id);
    const r = byId.get(id);
    const t = document.createElementNS(SVG_NS, 'text');
    t.setAttribute('class', `label ${cls}`);
    t.dataset.x = r.x;
    t.setAttribute('y', r.y);
    t.textContent = r.ja;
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
    const half = t.getBBox().width / 2;
    const vx0 = view.x + view.w / 2 - (rect.width * k) / 2;
    const vx1 = vx0 + rect.width * k;
    const pad = 4 * k;
    t.setAttribute('x', Math.max(vx0 + half + pad, Math.min(vx1 - half - pad, cx)));
  }

  // ---------- ズームとスクロール ----------
  const view = { x: 0, y: 0, w: MAP_W, h: MAP_H };
  const ASPECT = MAP_H / MAP_W;
  const MIN_W = MAP_W / 16;

  function applyView() {
    svg.setAttribute('viewBox', `${view.x} ${view.y} ${view.w} ${view.h}`);
    for (const t of labels.values()) fitLabel(t);
  }
  function clampView() {
    view.w = Math.min(MAP_W, Math.max(MIN_W, view.w));
    view.h = view.w * ASPECT;
    view.x = Math.min(MAP_W - view.w, Math.max(0, view.x));
    view.y = Math.min(MAP_H - view.h, Math.max(0, view.y));
  }
  // 全体表示。県を州でしぼっているときは、その州が画面いっぱいになるようにする
  function homeView() {
    if (kind === 'province' && scope !== 'all') {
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
    view.w = Math.min(MAP_W, Math.max(MIN_W, view.w / factor));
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
  const quickCount = () => Math.min(QUICK_COUNT, scopeItems().length);
  const scopeName = () => (kind === 'province' && scope !== 'all' ? `${regionById.get(scope).ja}州の` : '');
  function modeLabel(mode) {
    const noun = KINDS[kind].noun;
    if (mode === 'all') return `${scopeName()}全${scopeItems().length}${noun}`;
    if (mode === 'quick') return `${scopeName()}${quickCount()}問チャレンジ`;
    return `まちがえた${noun}`;
  }
  // アクセス解析の stage。州は region_all など、県は prov_all など
  const stageId = (mode) => `${kind === 'region' ? 'region' : 'prov'}_${mode}`;
  const bestKey = (mode) => `${kind}:${scope}:${mode}`;

  function updateTitle() {
    const noun = KINDS[kind].noun;
    for (const b of document.querySelectorAll('[data-kind]')) b.setAttribute('aria-pressed', String(b.dataset.kind === kind));
    $('scope-row').hidden = kind !== 'province';
    $('scope').value = scope;
    $('lead').textContent = `出題された${noun}を、地図をタップして答えよう`;
    const n = scopeItems().length;
    $('btn-all').firstChild.textContent = `全${n}${noun}`;
    $('btn-all').querySelector('small').textContent = `すべての${noun}を出題`;
    $('btn-quick').hidden = n <= QUICK_COUNT;
    $('btn-quick').firstChild.textContent = `${QUICK_COUNT}問チャレンジ`;
    $('btn-quick').querySelector('small').textContent = `ランダムに${QUICK_COUNT}${noun}`;
    showBest();
  }

  function showBest() {
    const best = loadBest();
    const parts = ['all', 'quick']
      .filter((m) => best[bestKey(m)])
      .map((m) => {
        const b = best[bestKey(m)];
        return `${m === 'all' ? '全問' : `${QUICK_COUNT}問`} ${b.correct}/${b.total}・${fmtTime(b.sec)}`;
      });
    $('best').textContent = parts.length ? `ベスト: ${parts.join(' / ')}` : `地図の${KINDS[kind].noun}にさわると名前が出ます`;
  }

  function setKind(k) {
    if (k === kind) return;
    kind = k;
    store.set(KIND_KEY, kind);
    buildMap();
    updateTitle();
  }
  function setScope(s) {
    scope = s === 'all' || regionById.has(s) ? s : 'all';
    store.set(SCOPE_KEY, scope);
    resetMap();
    updateTitle();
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

  function setScreen(name) {
    $('title-box').hidden = name !== 'title';
    $('question').hidden = name !== 'play';
    $('result').hidden = name !== 'result';
    $('quit-btn').hidden = name !== 'play';
    svg.classList.toggle('playing', name === 'play');
  }

  function start(mode) {
    let ids;
    if (mode === 'miss') ids = shuffle([...lastMisses]);
    else {
      ids = shuffle(scopeItems().map((r) => r.id));
      if (mode === 'quick') ids = ids.slice(0, quickCount());
    }
    if (!ids.length) return;
    if (mode !== 'miss') lastMode = mode;
    quiz = { mode, order: ids, index: 0, correct: 0, misses: [], startAt: performance.now(), locked: false };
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
    $('q-time').textContent = fmtTime((performance.now() - quiz.startAt) / 1000);
  }

  function ask() {
    const r = byId.get(quiz.order[quiz.index]);
    const italian = $('opt-italian').checked;
    $('q-name').textContent = italian ? r.it : r.ja;
    // 県は、どの州にあるかも出す (州でしぼっているときは出さない)
    const reg = kind === 'province' && scope === 'all' ? `${regionById.get(r.reg).ja}州` : '';
    $('q-sub').textContent = [italian ? '' : r.it, reg].filter(Boolean).join('・');
    const fb = $('q-feedback');
    fb.textContent = 'どこ？';
    fb.className = 'q-feedback';
    quiz.locked = false;
    updateMeta();
  }

  function onTap(id) {
    // クイズ中でなければ、さわった州・県の名前を出したり消したりする (練習用)
    if (!quiz) {
      if (labels.has(id)) hideLabel(id);
      else showLabel(id);
      return;
    }
    if (quiz.locked) return;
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
      setTimeout(() => { if (quiz !== q) return; hideLabel(target); next(); }, NEXT_DELAY_OK);
    } else {
      quiz.misses.push(target);
      const wasClass = p.getAttribute('class');
      p.setAttribute('class', `${wasClass} flash-bad`);
      showLabel(id, 'bad');
      ensureVisible(target);
      tp.setAttribute('class', 'region target');
      showLabel(target);
      fb.textContent = `ざんねん、そこは${byId.get(id).ja}`;
      fb.className = 'q-feedback bad';
      setTimeout(() => {
        if (quiz !== q) return;
        p.setAttribute('class', wasClass);
        hideLabel(id);
        tp.setAttribute('class', 'region done ng');
        next();
      }, NEXT_DELAY_NG);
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
    $('r-detail').textContent = `${modeLabel(mode)}・タイム ${fmtTime(sec)}${correct === total ? '・パーフェクト！' : ''}`;
    $('r-new').hidden = !isNew;
    $('r-miss').replaceChildren(...lastMisses.map((id) => {
      const li = document.createElement('li');
      li.textContent = byId.get(id).ja;
      return li;
    }));
    $('r-hint').textContent = `地図の${KINDS[kind].noun}にさわると名前が出ます`;
    $('miss-btn').disabled = !lastMisses.length;
    quiz = null;
    setScreen('result');
  }

  function quit() {
    clearInterval(timerId);
    if (quiz) stageTrack.quit();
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
  const scopeSel = $('scope');
  for (const r of REGIONS) {
    const o = document.createElement('option');
    o.value = r.id;
    o.textContent = `${r.ja}州 (${PROVINCES.filter((p) => p.reg === r.id).length})`;
    scopeSel.append(o);
  }
  scopeSel.addEventListener('change', () => setScope(scopeSel.value));
  $('retry-btn').addEventListener('click', () => start(lastMode));
  $('miss-btn').addEventListener('click', () => start('miss'));
  $('title-btn').addEventListener('click', quit);
  $('quit-btn').addEventListener('click', quit);

  const opt = $('opt-italian');
  opt.checked = store.get(OPT_KEY) === '1';
  opt.addEventListener('change', () => store.set(OPT_KEY, opt.checked ? '1' : '0'));

  window.addEventListener('resize', () => { for (const t of labels.values()) fitLabel(t); });

  const savedScope = store.get(SCOPE_KEY);
  if (savedScope && regionById.has(savedScope)) scope = savedScope;
  buildMap();
  updateTitle();
  setScreen('title');
})();
