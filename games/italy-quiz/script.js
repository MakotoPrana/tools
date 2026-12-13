(() => {
  'use strict';

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const MODES = {
    all20: { label: '全20州', count: 20 },
    quick10: { label: '10問チャレンジ', count: 10 },
    miss: { label: 'まちがえた州', count: 0 },
  };
  const NEXT_DELAY_OK = 650;
  const NEXT_DELAY_NG = 1700;
  const BEST_KEY = 'italy-quiz-best';
  const OPT_KEY = 'italy-quiz-italian';

  const $ = (id) => document.getElementById(id);
  const svg = $('map');
  const byId = new Map(REGIONS.map((r) => [r.id, r]));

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
  const gRegions = document.createElementNS(SVG_NS, 'g');
  const gLabels = document.createElementNS(SVG_NS, 'g');
  svg.append(gRegions, gLabels);
  const paths = new Map();
  for (const r of REGIONS) {
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', r.d);
    p.setAttribute('class', 'region');
    p.dataset.id = r.id;
    gRegions.append(p);
    paths.set(r.id, p);
  }

  const labels = new Map();
  function showLabel(id, cls = '') {
    hideLabel(id);
    const r = byId.get(id);
    const t = document.createElementNS(SVG_NS, 'text');
    t.setAttribute('class', `label ${cls}`);
    t.setAttribute('x', r.x);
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
  }

  // ---------- ズームとスクロール ----------
  const view = { x: 0, y: 0, w: MAP_W, h: MAP_H };
  const MIN_W = MAP_W / 6;

  function applyView() {
    svg.setAttribute('viewBox', `${view.x} ${view.y} ${view.w} ${view.h}`);
    for (const t of labels.values()) fitLabel(t);
  }
  function clampView() {
    view.w = Math.min(MAP_W, Math.max(MIN_W, view.w));
    view.h = view.w * (MAP_H / MAP_W);
    view.x = Math.min(MAP_W - view.w, Math.max(0, view.x));
    view.y = Math.min(MAP_H - view.h, Math.max(0, view.y));
  }
  function resetView() {
    Object.assign(view, { x: 0, y: 0, w: MAP_W, h: MAP_H });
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
    view.w /= factor;
    view.h = view.w * (MAP_H / MAP_W);
    view.w = Math.min(MAP_W, Math.max(MIN_W, view.w));
    view.h = view.w * (MAP_H / MAP_W);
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
    const m = 20;
    if (r.x < view.x + m || r.x > view.x + view.w - m || r.y < view.y + m || r.y > view.y + view.h - m) resetView();
  }

  $('zoom-in').addEventListener('click', () => zoomCenter(1.6));
  $('zoom-out').addEventListener('click', () => zoomCenter(1 / 1.6));
  $('zoom-reset').addEventListener('click', resetView);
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
        const region = g.downTarget.closest && g.downTarget.closest('.region');
        if (region) onTap(region.dataset.id);
      }
    }
  };
  svg.addEventListener('pointerup', pointerEnd);
  svg.addEventListener('pointercancel', pointerEnd);
  function pinchDistance() {
    const [p1, p2] = [...pointers.values()];
    return Math.hypot(p1.x - p2.x, p1.y - p2.y);
  }

  // ---------- クイズ ----------
  let quiz = null; // { mode, order, index, correct, misses, startAt, locked }
  let lastMisses = [];
  let lastMode = 'all20';
  let timerId = 0;

  const shuffle = (a) => {
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };

  function loadBest() {
    try { return JSON.parse(localStorage.getItem(BEST_KEY)) || {}; } catch { return {}; }
  }
  function saveBest(best) {
    try { localStorage.setItem(BEST_KEY, JSON.stringify(best)); } catch { /* 保存できなくても遊べる */ }
  }
  const fmtTime = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

  function showBest() {
    const best = loadBest();
    const parts = ['all20', 'quick10']
      .filter((m) => best[m])
      .map((m) => `${MODES[m].label} ${best[m].correct}/${MODES[m].count}・${fmtTime(best[m].sec)}`);
    $('best').textContent = parts.length ? `ベスト: ${parts.join(' / ')}` : '地図の州にさわると名前が出ます';
  }

  function resetMap() {
    for (const p of paths.values()) p.setAttribute('class', 'region');
    clearLabels();
    resetView();
  }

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
    else ids = shuffle(REGIONS.map((r) => r.id)).slice(0, MODES[mode].count);
    if (!ids.length) return;
    if (mode !== 'miss') lastMode = mode;
    quiz = { mode, order: ids, index: 0, correct: 0, misses: [], startAt: performance.now(), locked: false };
    resetMap();
    setScreen('play');
    stageTrack.start(mode, { questions: ids.length, italian: $('opt-italian').checked });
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
    $('q-sub').textContent = italian ? '' : r.it;
    const fb = $('q-feedback');
    fb.textContent = 'どこ？';
    fb.className = 'q-feedback';
    quiz.locked = false;
    updateMeta();
  }

  function onTap(id) {
    // クイズ中でなければ、さわった州の名前を出したり消したりする (練習用)
    if (!quiz) {
      if (labels.has(id)) hideLabel(id);
      else showLabel(id);
      return;
    }
    if (quiz.locked) return;
    const target = quiz.order[quiz.index];
    const p = paths.get(id);
    // 答え終わった州をもう一度タップしたら名前を見せるだけ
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
    stageTrack.clear({ questions: total, correct, misses: total - correct, time_sec: Math.round(sec) });

    let isNew = false;
    if (mode !== 'miss') {
      const best = loadBest();
      const b = best[mode];
      if (!b || correct > b.correct || (correct === b.correct && sec < b.sec)) {
        best[mode] = { correct, sec: Math.round(sec * 10) / 10 };
        saveBest(best);
        isNew = true;
      }
    }

    $('r-score').textContent = `${correct} / ${total} 正解`;
    $('r-detail').textContent = `${MODES[mode].label}・タイム ${fmtTime(sec)}${correct === total ? '・パーフェクト！' : ''}`;
    $('r-new').hidden = !isNew;
    const ul = $('r-miss');
    ul.replaceChildren(...lastMisses.map((id) => {
      const li = document.createElement('li');
      li.textContent = byId.get(id).ja;
      return li;
    }));
    $('miss-btn').disabled = !lastMisses.length;
    quiz = null;
    setScreen('result');
  }

  function quit() {
    clearInterval(timerId);
    if (quiz) stageTrack.quit();
    quiz = null;
    resetMap();
    showBest();
    setScreen('title');
  }

  // ---------- ボタン ----------
  for (const b of document.querySelectorAll('[data-mode]')) {
    b.addEventListener('click', () => start(b.dataset.mode));
  }
  $('retry-btn').addEventListener('click', () => start(lastMode));
  $('miss-btn').addEventListener('click', () => start('miss'));
  $('title-btn').addEventListener('click', quit);
  $('quit-btn').addEventListener('click', quit);

  const opt = $('opt-italian');
  try { opt.checked = localStorage.getItem(OPT_KEY) === '1'; } catch { /* なし */ }
  opt.addEventListener('change', () => {
    try { localStorage.setItem(OPT_KEY, opt.checked ? '1' : '0'); } catch { /* なし */ }
  });

  window.addEventListener('resize', () => { for (const t of labels.values()) fitLabel(t); });

  resetView();
  showBest();
  setScreen('title');
})();
