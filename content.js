// ascii poker — floating black-and-white poker table.
// Game, settings and panel state live in chrome.storage.local, so closing the
// panel (or the browser) pauses the game and reopening resumes it.
// Only the visible tab drives the bots.
(function () {
  'use strict';
  if (window.__ASCII_POKER_LOADED__) return;
  window.__ASCII_POKER_LOADED__ = true;

  const P = globalThis.AsciiPoker;
  const KEY_GAME = 'asciipoker.game';
  const KEY_UI = 'asciipoker.ui';
  const KEY_SET = 'asciipoker.settings';
  const TAB = Math.random().toString(36).slice(2);
  const SPEED = { slow: 1200, normal: 750, fast: 350 };

  let game = null;
  let rev = 0;
  let ui = { open: false, min: false, x: null, y: null, screen: 'menu', showLog: false };
  let settings = { name: 'you', chips: 1000, bots: 3, intensity: 'balanced', blindsEvery: 0, autoDeal: true, speed: 'normal' };
  let host = null, root = null, el = {};
  let botTimer = null, dealTimer = null, countdownTimer = null, dealAt = 0;
  let raise = null; // { to } while the raise slider is open
  let eqCache = { key: '', val: null };
  let notice = '';
  let seenBoard = 0, seenHand = 0;

  // ---------- storage ----------
  const store = chrome.storage && chrome.storage.local;
  function alive() { try { return !!chrome.runtime.id; } catch { return false; } }
  const put = (obj) => { if (alive()) store.set(obj).catch(() => {}); };

  function saveGame() { rev++; put({ [KEY_GAME]: { rev, by: TAB, g: game } }); }
  function saveUi() { put({ [KEY_UI]: Object.assign({}, ui, { by: TAB }) }); }
  function saveSettings() { put({ [KEY_SET]: settings }); }

  async function loadAll() {
    if (!alive()) return;
    const d = await store.get([KEY_GAME, KEY_UI, KEY_SET]);
    if (d[KEY_UI]) ui = Object.assign(ui, d[KEY_UI]);
    if (d[KEY_SET]) settings = Object.assign(settings, d[KEY_SET]);
    if (d[KEY_GAME] && d[KEY_GAME].g && d[KEY_GAME].g.v >= 1) { game = d[KEY_GAME].g; rev = d[KEY_GAME].rev || 0; }
  }

  if (store) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      const cg = changes[KEY_GAME];
      if (cg && cg.newValue && cg.newValue.by !== TAB) {
        game = cg.newValue.g;
        rev = cg.newValue.rev || 0;
        raise = null;
        if (host) { render(); schedule(); }
      }
      if (changes[KEY_SET] && changes[KEY_SET].newValue) settings = Object.assign(settings, changes[KEY_SET].newValue);
      const cu = changes[KEY_UI];
      if (cu && cu.newValue && cu.newValue.by !== TAB) {
        const wasOpen = ui.open;
        ui = Object.assign(ui, cu.newValue);
        if (ui.open && !wasOpen) mount();
        else if (!ui.open && wasOpen) unmount();
        else if (host) { applyUi(); render(); schedule(); }
      }
    });
  }

  // ---------- styles ----------
  const CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .term {
      position: fixed; top: 60px; right: 28px; z-index: 2147483647;
      width: 580px; max-width: calc(100vw - 16px);
      background: #000; color: #fff; border: 1px solid #fff; box-shadow: 0 12px 32px rgba(0, 0, 0, 0.55), 0 2px 6px rgba(0, 0, 0, 0.4);
      font: 12px/1.4 ui-monospace, "Cascadia Mono", Consolas, "DejaVu Sans Mono", Menlo, monospace;
      user-select: none; outline: none;
    }
    .bar { display: flex; align-items: center; gap: 8px; padding: 3px 8px; background: #fff; color: #000; cursor: grab; }
    .bar:active { cursor: grabbing; }
    .bar b { letter-spacing: 1px; }
    .bar .meta { margin-left: auto; }
    .bar button { color: #000; padding: 0 4px; }
    .bar button:hover { background: #000; color: #fff; }
    .min .main { display: none; }
    button { all: unset; cursor: pointer; font: inherit; color: inherit; white-space: pre; }
    button:focus-visible { outline: 1px dotted currentColor; outline-offset: 1px; }
    .dim { color: #888; }
    .k { display: inline-block; border: 1px solid currentColor; padding: 0 3px; margin-right: 5px; font-size: 10px; line-height: 13px; }

    /* ----- menu ----- */
    .menu { padding: 14px 22px 18px; }
    .logo { margin: 0 0 2px; font: inherit; line-height: 1.15; white-space: pre; text-align: center; }
    .tagline { text-align: center; color: #888; margin-bottom: 14px; }
    .row { display: flex; align-items: center; min-height: 26px; margin: 3px 0; }
    .row > label { width: 130px; color: #bbb; flex: none; }
    .seg { display: flex; flex-wrap: wrap; gap: 6px; }
    .seg button { border: 1px solid #fff; padding: 1px 8px; }
    .seg button:hover { background: #333; }
    .seg button.on { background: #fff; color: #000; }
    .hint { margin: 0 0 6px 130px; color: #888; min-height: 17px; }
    .name { display: inline-block; border: 1px solid #fff; padding: 1px 8px; width: 150px; cursor: text; white-space: pre; }
    .name .cur { animation: b 1s steps(1) infinite; }
    .nokeys .name .cur { visibility: hidden; }
    .kbhint { display: none; color: #000; border: 1px dashed #000; padding: 0 4px; font-size: 10px; }
    .nokeys .kbhint { display: inline; }
    .big { display: block; width: 100%; text-align: center; border: 1px solid #fff; padding: 7px 0; margin-top: 10px; letter-spacing: 1px; }
    .big:hover, .big.primary { background: #fff; color: #000; }
    .big.primary:hover { background: #ddd; }
    .resume { border-style: double; border-width: 3px; }
    .sep { color: #555; margin: 14px 0 8px; white-space: pre; overflow: hidden; }

    /* ----- table ----- */
    .table { position: relative; height: 300px; margin: 6px 8px 0; }
    .felt {
      position: absolute; inset: 40px 72px; border: 1px solid #fff; border-radius: 999px;
      box-shadow: inset 0 0 0 6px #000, inset 0 0 0 7px #555;
    }
    .center { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); text-align: center; width: 290px; }
    .stage { color: #888; letter-spacing: 3px; font-size: 11px; height: 16px; }
    .board { margin: 3px 0 4px; height: 44px; }
    .pot { font-weight: 700; letter-spacing: 1px; }
    .msg { margin-top: 2px; min-height: 17px; }
    .msg b { background: #fff; color: #000; padding: 0 4px; }

    .card {
      display: inline-flex; flex-direction: column; align-items: center; justify-content: center;
      width: 28px; height: 40px; margin: 0 2px; border: 1px solid #fff; background: #fff; color: #000;
      font-weight: 700; font-size: 13px; line-height: 15px; vertical-align: middle;
    }
    .card .s { font-size: 14px; }
    .card.back { background: repeating-linear-gradient(45deg, #fff 0 2px, #000 2px 4px); }
    .card.slot { background: transparent; border: 1px dashed #444; }
    .card.sm { width: 19px; height: 27px; font-size: 10px; line-height: 11px; margin: 0 1px; }
    .card.sm .s { font-size: 10px; }
    .card.lg { width: 36px; height: 50px; font-size: 16px; line-height: 19px; }
    .card.lg .s { font-size: 18px; }
    .card.new { animation: flip .35s ease-out; }
    @keyframes flip { from { transform: scaleX(0); } to { transform: scaleX(1); } }

    .seat {
      position: absolute; transform: translate(-50%, -50%); width: 126px; height: 44px;
      display: flex; align-items: center; justify-content: space-between; gap: 4px;
      padding: 2px 5px; border: 1px solid #fff; background: #000;
    }
    .seat .who { overflow: hidden; }
    .seat .nm { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-weight: 700; }
    .seat .stack { white-space: nowrap; }
    .seat .cards { display: flex; flex: none; }
    .seat.turn { background: #fff; color: #000; }
    .seat.turn .card { border-color: #000; }
    .seat.folded { border-style: dashed; color: #666; }
    .seat.folded .card { opacity: .35; }
    .seat.out { border-style: dotted; color: #444; }
    .seat.win { outline: 1px solid #fff; outline-offset: 3px; }
    .seat.me { border-width: 2px; }
    .chip { display: inline-block; padding: 0 3px; font-size: 10px; line-height: 12px; border: 1px solid currentColor; margin-left: 3px; vertical-align: 1px; }
    .chip.tilt { border-style: dashed; animation: b 1.4s steps(1) infinite; }
    .chip.d { background: #fff; color: #000; border-color: #fff; border-radius: 6px; }
    .seat.turn .chip.d { background: #000; color: #fff; }
    .bubble {
      position: absolute; left: 50%; transform: translateX(-50%); white-space: nowrap;
      top: calc(100% + 3px); padding: 0 5px; background: #000; color: #fff; border: 1px solid #555; font-size: 11px;
    }
    .bubble.up { top: auto; bottom: calc(100% + 3px); }
    .bubble.hot { border-color: #fff; background: #fff; color: #000; font-weight: 700; }
    .bubble.think::after { content: '...'; animation: dots 1.2s steps(4) infinite; display: inline-block; width: 3ch; overflow: hidden; vertical-align: bottom; }
    @keyframes dots { from { width: 0; } to { width: 3ch; } }

    /* ----- bottom area ----- */
    .ticker { display: flex; justify-content: space-between; gap: 10px; margin: 2px 10px 0; padding: 3px 0; border-top: 1px dashed #444; color: #bbb; }
    .ticker .last { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .ticker button { color: #888; flex: none; }
    .ticker button:hover { color: #fff; }
    .log { margin: 0 10px; height: 110px; overflow-y: auto; white-space: pre-wrap; color: #aaa; border: 1px solid #333; padding: 3px 6px; user-select: text; scrollbar-width: thin; scrollbar-color: #fff #000; }
    .log .hl { color: #fff; }
    .hud { display: flex; align-items: center; gap: 12px; margin: 4px 10px 0; padding: 6px 0; border-top: 1px solid #fff; min-height: 64px; }
    .hud .mine { flex: none; }
    .hud .info { flex: 1; }
    .hud .hand { font-weight: 700; font-size: 13px; }
    .meter { white-space: pre; }
    .controls { margin: 0 10px 10px; min-height: 58px; }
    .say { margin-bottom: 6px; min-height: 17px; }
    .say b { background: #fff; color: #000; padding: 0 4px; }
    .acts { display: flex; gap: 8px; }
    .act { flex: 1; text-align: center; border: 1px solid #fff; padding: 6px 0; }
    .act:hover { background: #fff; color: #000; }
    .act.main { background: #fff; color: #000; }
    .act.main:hover { background: #ccc; }
    .act[disabled] { border-color: #333; color: #444; cursor: default; background: transparent; }
    .sizes { display: flex; gap: 6px; margin-bottom: 6px; align-items: center; }
    .sizes button { border: 1px solid #666; padding: 0 6px; }
    .sizes button:hover, .sizes button.on { border-color: #fff; background: #fff; color: #000; }
    .slider { display: flex; align-items: center; gap: 10px; margin-bottom: 6px; }
    .slider input { flex: 1; accent-color: #fff; }
    .slider .amt { width: 9ch; text-align: right; font-weight: 700; font-size: 14px; }
    .blink::after { content: '_'; animation: b 1s steps(1) infinite; }
    @keyframes b { 50% { opacity: 0; } }

    /* ----- game over ----- */
    .over { padding: 24px 28px 22px; text-align: center; }
    .over pre { font: inherit; line-height: 1.15; margin: 0 0 8px; }
    .stats { display: inline-grid; grid-template-columns: auto auto; gap: 2px 26px; text-align: left; margin: 10px 0 6px; }
    .stats span:nth-child(odd) { color: #888; }
  `;

  // ---------- mount ----------
  function mount() {
    if (host) return;
    host = document.createElement('div');
    host.id = 'ascii-poker-root';
    document.documentElement.appendChild(host);
    // closed: page scripts and extensions like Vimium can't reach inside to hint our buttons
    root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `<style>${CSS}</style>
      <div class="term" id="term">
        <slot name="keys"></slot>
        <div class="bar" id="bar">
          <b>♠ ascii poker</b><span class="meta" id="meta"></span><span class="kbhint">click to use keys</span>
          <button id="menuBtn" title="menu (m)">[menu]</button>
          <button id="minBtn" title="minimize">[_]</button>
          <button id="closeBtn" title="close (Alt+X). your game is saved">[x]</button>
        </div>
        <div class="main" id="main"></div>
      </div>`;
    el.term = root.getElementById('term');
    el.bar = root.getElementById('bar');
    el.meta = root.getElementById('meta');
    el.main = root.getElementById('main');

    // All keyboard input goes through this zero-size text field. It lives in the page DOM (slotted
    // into the panel) so keyboard extensions such as Vimium see a focused text field and switch to
    // insert mode, passing our hotkeys through instead of treating f/c/r/x as their own commands.
    // It's read-only (so Vimium gives it no link hint) except on the start screen, where it holds your name.
    const keys = document.createElement('input');
    keys.type = 'text';
    keys.slot = 'keys';
    keys.readOnly = true;
    keys.tabIndex = -1;
    keys.maxLength = 10;
    keys.autocomplete = 'off';
    keys.spellcheck = false;
    keys.setAttribute('aria-label', 'ascii poker keyboard');
    keys.style.cssText = 'position:absolute!important;left:0!important;top:0!important;width:0!important;height:0!important;' +
      'padding:0!important;border:0!important;margin:0!important;opacity:0!important;pointer-events:none!important;' +
      'caret-color:transparent!important;outline:none!important;';
    host.appendChild(keys);
    el.keys = keys;
    keys.addEventListener('focus', () => el.term && el.term.classList.remove('nokeys'));
    keys.addEventListener('blur', () => el.term && el.term.classList.add('nokeys'));
    keys.addEventListener('input', () => {
      if (ui.screen !== 'menu') return;
      settings.name = keys.value.slice(0, 10);
      keys.setSelectionRange(keys.value.length, keys.value.length); // the display only shows an end cursor
      const shown = root && root.getElementById('nameText');
      if (shown) shown.textContent = settings.name;
      saveSettings();
    });
    // clicks anywhere in the panel hand the keyboard back to the panel
    el.term.addEventListener('mouseup', () => setTimeout(focus, 0));

    ['keydown', 'keyup', 'keypress'].forEach((t) => el.term.addEventListener(t, (e) => e.stopPropagation()));
    el.term.addEventListener('keydown', onKey);
    root.getElementById('closeBtn').addEventListener('click', () => { ui.open = false; saveUi(); unmount(); });
    root.getElementById('minBtn').addEventListener('click', () => { ui.min = !ui.min; saveUi(); applyUi(); });
    root.getElementById('menuBtn').addEventListener('click', () => go(ui.screen === 'menu' && canResume() ? 'game' : 'menu'));
    setupDrag();

    if (ui.screen === 'game' && !game) ui.screen = 'menu';
    applyUi();
    render();
    schedule();
    focus();
  }

  function unmount() {
    stopTimers();
    if (host) host.remove();
    host = null; root = null; el = {};
  }

  function stopTimers() {
    clearTimeout(botTimer); clearTimeout(dealTimer); clearInterval(countdownTimer);
    botTimer = dealTimer = countdownTimer = null; dealAt = 0;
  }

  function focus() { if (el.keys && document.activeElement !== el.keys) el.keys.focus({ preventScroll: true }); }

  // the key field holds your name on the start screen and is read-only everywhere else
  function syncKeys() {
    if (!el.keys) return;
    const menu = ui.screen === 'menu';
    if (menu && el.keys.readOnly) {
      el.keys.readOnly = false;
      el.keys.value = settings.name;
      el.keys.select(); // typing replaces the old name, backspace edits it
    }
    if (!menu && !el.keys.readOnly) { el.keys.readOnly = true; el.keys.value = ''; }
  }

  function applyUi() {
    if (!host) return;
    el.term.classList.toggle('min', !!ui.min);
    if (ui.x != null && ui.y != null) {
      const x = Math.max(0, Math.min(window.innerWidth - 120, ui.x));
      const y = Math.max(0, Math.min(window.innerHeight - 24, ui.y));
      el.term.style.left = x + 'px';
      el.term.style.top = y + 'px';
      el.term.style.right = 'auto';
    }
  }

  function setupDrag() {
    let drag = null;
    el.bar.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button')) return;
      const r = el.term.getBoundingClientRect();
      drag = { dx: e.clientX - r.left, dy: e.clientY - r.top, id: e.pointerId };
      el.bar.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    el.bar.addEventListener('pointermove', (e) => {
      if (!drag) return;
      ui.x = e.clientX - drag.dx;
      ui.y = e.clientY - drag.dy;
      applyUi();
    });
    const end = () => {
      if (!drag) return;
      try { el.bar.releasePointerCapture(drag.id); } catch {}
      drag = null;
      saveUi();
    };
    el.bar.addEventListener('pointerup', end);
    el.bar.addEventListener('pointercancel', end);
    window.addEventListener('resize', () => applyUi());
  }

  // ---------- helpers ----------
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const fmt = (n) => Number(n).toLocaleString('en-US');
  const human = () => (game ? game.seats.findIndex((s) => s.human) : -1);
  const canResume = () => !!(game && !game.over && game.handNo > 0);
  const nameOf = (s) => (s.human ? 'you' : s.name);

  function cardHtml(c, size, cls) {
    const sz = size ? ' ' + size : '';
    if (c === 'back') return `<span class="card back${sz}"></span>`;
    if (c == null) return `<span class="card slot${sz}"></span>`;
    const r = P.RANKS[c >> 2] === 'T' ? '10' : P.RANKS[c >> 2];
    return `<span class="card${sz}${cls ? ' ' + cls : ''}"><span>${r}</span><span class="s">${P.SUITS[c & 3]}</span></span>`;
  }

  function meter(p, width) {
    const n = Math.round(p * width);
    return '[' + '#'.repeat(n) + '.'.repeat(width - n) + ']';
  }

  function go(screen) {
    ui.screen = screen;
    raise = null;
    saveUi();
    stopTimers();
    render();
    schedule();
    focus();
  }

  // ---------- rendering ----------
  function render() {
    if (!host) return;
    if (game && game.over && ui.screen === 'game') ui.screen = 'over';
    if (ui.screen === 'game' && !game) ui.screen = 'menu';
    syncKeys();
    el.meta.textContent = ui.screen === 'game' && game
      ? `hand #${game.handNo} · blinds ${game.sb}/${game.bb}`
      : '';
    root.getElementById('menuBtn').textContent = ui.screen === 'menu' && canResume() ? '[back]' : '[menu]';
    if (ui.screen === 'menu') renderMenu();
    else if (ui.screen === 'over') renderOver();
    else renderGame();
  }

  // ----- start screen -----
  const LOGO =
    '┌─┐┌─┐┌─┐┬┬  ┌─┐┌─┐┬┌─┌─┐┬─┐\n' +
    '├─┤└─┐│  ││  ├─┘│ │├┴┐├┤ ├┬┘\n' +
    '┴ ┴└─┘└─┘┴┴  ┴  └─┘┴ ┴└─┘┴└─';

  const INTENSITY_HINT = {
    chill: 'relaxed bots: lots of calling, rarely bluff. good for learning.',
    balanced: 'a mix of tight, loose and solid players.',
    aggressive: 'bots raise often and put you to the test.',
    wild: 'maniacs. huge bets, constant bluffs, big swings.',
  };

  function seg(key, options, label) {
    return `<div class="seg" data-key="${key}">` + options.map(([v, text]) =>
      `<button data-v="${v}" class="${String(settings[key]) === String(v) ? 'on' : ''}">${esc(text)}</button>`).join('') + '</div>';
  }

  function renderMenu() {
    const bb = Math.max(2, Math.round(settings.chips / 100));
    const resume = canResume()
      ? `<button class="big resume primary" id="resume">▶ CONTINUE GAME  ·  hand #${game.handNo}  ·  you have ${fmt(game.seats[human()].chips)}  ·  ${game.seats.filter((s) => !s.human && !s.out).length} bots left</button>
         <div class="sep">${'─ or start over '.padEnd(80, '─')}</div>`
      : '';
    el.main.innerHTML = `<div class="menu">
      <pre class="logo">${LOGO}</pre>
      <div class="tagline">texas hold'em · no limit · you vs the bots</div>
      ${resume}
      <div class="row"><label>your name</label><span class="name" id="name" title="just type"><span id="nameText">${esc(settings.name)}</span><span class="cur">_</span></span><span class="dim" style="margin-left:10px">just type</span></div>
      <div class="row"><label>starting chips</label>${seg('chips', [[500, '500'], [1000, '1,000'], [2500, '2,500'], [5000, '5,000'], [10000, '10,000']])}</div>
      <div class="row"><label>opponents</label>${seg('bots', [1, 2, 3, 4, 5, 6, 7].map((n) => [n, String(n)]))}</div>
      <div class="row"><label>bot intensity</label>${seg('intensity', [['chill', 'chill'], ['balanced', 'balanced'], ['aggressive', 'aggressive'], ['wild', 'wild']])}</div>
      <div class="hint">${INTENSITY_HINT[settings.intensity] || ''}</div>
      <div class="row"><label>blinds go up</label>${seg('blindsEvery', [[0, 'never'], [20, 'every 20 hands'], [10, 'every 10']])}</div>
      <div class="hint">starting blinds ${bb / 2 | 0}/${bb}${settings.blindsEvery ? `, doubling every ${settings.blindsEvery} hands` : ''}</div>
      <div class="row"><label>bot speed</label>${seg('speed', [['slow', 'slow'], ['normal', 'normal'], ['fast', 'fast']])}</div>
      <div class="row"><label>auto-deal</label>${seg('autoDeal', [[true, 'on'], [false, 'off']])}</div>
      <button class="big ${canResume() ? '' : 'primary'}" id="start"><span class="k">enter</span>${canResume() ? 'START NEW GAME (ends the current one)' : '▶ START GAME'}</button>
    </div>`;

    el.main.querySelectorAll('.seg').forEach((sg) => {
      sg.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        const key = sg.dataset.key;
        const cur = settings[key];
        let v = b.dataset.v;
        if (typeof cur === 'number') v = Number(v);
        else if (typeof cur === 'boolean') v = v === 'true';
        settings[key] = v;
        saveSettings();
        renderMenu();
      });
    });
    el.main.querySelector('#start').addEventListener('click', startGame);
    const r = el.main.querySelector('#resume');
    if (r) r.addEventListener('click', () => go('game'));
  }

  function startGame() {
    stopTimers();
    game = P.createGame({
      bots: settings.bots, chips: settings.chips, intensity: settings.intensity,
      blindsEvery: settings.blindsEvery, name: (settings.name || '').trim() || 'you',
    });
    game.log.push(`new game · ${settings.bots} bots (${settings.intensity}) · ${fmt(settings.chips)} chips · blinds ${game.sb}/${game.bb}`);
    seenBoard = 0; seenHand = 0;
    P.startHand(game);
    saveGame();
    go('game');
  }

  // ----- game over -----
  function renderOver() {
    const g = game;
    const me = g.seats[human()];
    const win = g.over && g.over.win;
    const art = win
      ? '┬ ┬┌─┐┬ ┬  ┬ ┬┬┌┐┌\n└┬┘│ ││ │  │││││││\n ┴ └─┘└─┘  └┴┘┴┘└┘'
      : '┌┐ ┬ ┬┌─┐┌┬┐┌─┐┌┬┐\n├┴┐│ │└─┐ │ ├┤  ││\n└─┘└─┘└─┘ ┴ └─┘─┴┘';
    el.main.innerHTML = `<div class="over">
      <pre>${art}</pre>
      <div>${win ? 'you took every chip on the table.' : 'you ran out of chips.'}</div>
      <div class="stats">
        <span>hands played</span><span>${g.handNo}</span>
        <span>hands won</span><span>${g.stats.won} (${g.handNo ? Math.round(100 * g.stats.won / g.handNo) : 0}%)</span>
        <span>biggest pot won</span><span>${fmt(g.stats.biggest || 0)}</span>
        <span>peak stack</span><span>${fmt(g.stats.peak)}</span>
        <span>final stack</span><span>${fmt(me ? me.chips : 0)}</span>
        <span>opponents</span><span>${g.seats.length - 1} · ${g.intensity || 'balanced'}</span>
      </div>
      <button class="big primary" id="again"><span class="k">enter</span>PLAY AGAIN (same settings)</button>
      <button class="big" id="settings">CHANGE SETTINGS</button>
    </div>`;
    el.main.querySelector('#again').addEventListener('click', startGame);
    el.main.querySelector('#settings').addEventListener('click', () => go('menu'));
  }

  // ----- table -----
  function seatPos(i, n, hi) {
    const k = (i - hi + n) % n;
    const a = (Math.PI / 2) + (k * 2 * Math.PI) / n; // you at the bottom, play goes clockwise
    return { x: 50 + 39 * Math.cos(a), y: 50 + 38 * Math.sin(a), up: Math.sin(a) > 0.3 };
  }

  function renderGame() {
    const g = game;
    const hi = human();
    const me = g.seats[hi];
    const n = g.seats.length;
    const L = P.legal(g);
    const myTurn = !!(L && g.seats[L.seat].human);
    const shown = new Set(g.result ? g.result.shown : []);
    const won = {};
    if (g.result) g.result.winners.forEach((w) => { won[w.seat] = w.amount; });
    const bluffers = new Set(g.result && g.result.bluffers ? g.result.bluffers : []);

    if (g.handNo !== seenHand) { seenHand = g.handNo; seenBoard = 0; }

    // seats
    let seatsHtml = '';
    g.seats.forEach((s, i) => {
      const pos = seatPos(i, n, hi);
      const cls = ['seat'];
      if (s.human) cls.push('me');
      if (i === g.turn) cls.push('turn');
      if (s.out) cls.push('out');
      else if (s.folded) cls.push('folded');
      if (won[i] !== undefined) cls.push('win');

      let tags = '';
      if (!s.out && i === g.button) tags += '<span class="chip d" title="dealer">D</span>';
      if (!s.out && g.handNo && i === g.sbSeat && g.sbSeat !== g.button) tags += '<span class="chip" title="small blind">SB</span>';
      if (!s.out && g.handNo && i === g.bbSeat) tags += '<span class="chip" title="big blind">BB</span>';
      const tiltTag = !s.human && !s.out && (s.tilt || 0) >= 0.5
        ? '<span class="chip tilt" title="steaming after a big loss: playing looser and sloppier">TILT</span>' : '';

      let cards = '';
      if (!s.out && s.hand.length) {
        if (s.human || shown.has(i)) cards = s.hand.map((c) => cardHtml(c, 'sm')).join('');
        else cards = cardHtml('back', 'sm') + cardHtml('back', 'sm');
      }

      let bubble = '', bcls = 'bubble' + (pos.up ? ' up' : '');
      if (won[i] !== undefined) bubble = `<span class="${bcls} hot">+${fmt(won[i])}</span>`;
      else if (bluffers.has(i)) bubble = `<span class="${bcls} hot">BLUFF!</span>`;
      else if (i === g.turn && !s.human) bubble = `<span class="${bcls} think">thinking</span>`;
      else if (i === g.turn && s.human) bubble = `<span class="${bcls} hot">your turn</span>`;
      else if (s.out) bubble = '';
      else if (s.allIn) bubble = `<span class="${bcls} hot">ALL-IN</span>`;
      else if (s.last) bubble = `<span class="${bcls}">${esc(s.last)}</span>`;

      const style = !s.human && s.style ? P.STYLE_LABEL[s.style] + ' player' + ((s.tilt || 0) >= 0.5 ? ', on tilt' : '') : '';
      seatsHtml += `<div class="${cls.join(' ')}" style="left:${pos.x}%;top:${pos.y}%" title="${esc(s.name)}${style ? ' · ' + style : ''}">
        <div class="who"><div class="nm">${esc(s.human ? (s.name === 'you' ? 'YOU' : s.name) : s.name)}${tags}</div>
        <div class="stack">${s.out ? 'busted' : fmt(s.chips)}${tiltTag}</div></div>
        <div class="cards">${cards}</div>${bubble}</div>`;
    });

    // center
    const board = [];
    for (let k = 0; k < 5; k++) {
      const c = g.board[k];
      board.push(cardHtml(c, '', k >= seenBoard && c != null ? 'new' : ''));
    }
    seenBoard = g.board.length;
    const pot = P.potTotal(g);
    let msg = '';
    if (g.stage === 'done' && g.result) {
      const ws = g.result.winners;
      if (ws.length === 1) {
        const w = ws[0], s = g.seats[w.seat];
        const caught = [...bluffers].map((b) => (g.seats[b].human ? 'your bluff got called' : g.seats[b].name + ' was bluffing'));
        msg = `<b>${esc(s.human ? 'YOU WIN' : s.name.toUpperCase() + ' WINS')} ${fmt(w.amount)}</b>`
          + `<div class="dim">${w.hand ? esc(w.hand) : 'everyone else folded'}${caught.length ? ' · ' + esc(caught.join(', ')) : ''}</div>`;
      } else {
        msg = '<b>' + ws.map((w) => esc(nameOf(g.seats[w.seat])) + ' +' + fmt(w.amount)).join(' · ') + '</b>'
          + `<div class="dim">${esc(ws[0].hand || '')}</div>`;
      }
    }
    const stageName = { preflop: 'PRE-FLOP', flop: 'FLOP', turn: 'TURN', river: 'RIVER', done: 'SHOWDOWN', idle: '' }[g.stage] || '';
    const centerHtml = `<div class="stage">${g.stage === 'done' && g.result && !g.result.showdown ? 'HAND OVER' : stageName}</div>
      <div class="board">${board.join('')}</div>
      <div class="pot">${g.stage === 'done' ? '' : 'POT ' + fmt(pot)}</div>
      <div class="msg">${msg}</div>`;

    // ticker + log
    const last = g.log.length ? g.log[g.log.length - 1] : '';
    const logHtml = ui.showLog
      ? `<div class="log" id="log">${g.log.slice(-60).map((m) =>
          `<div class="${/^──|^\*\*|take|wins|shows|blinds up/.test(m) ? 'hl' : ''}">${esc(m)}</div>`).join('')}</div>`
      : '';

    // hud (your hand)
    let hud = '';
    if (me && !me.out && me.hand.length) {
      const all = me.hand.concat(g.board);
      const handName = P.describeCards(all);
      let info = `<div class="hand">${esc(handName)}</div>`;
      if (me.folded) info += '<div class="dim">you folded this hand</div>';
      else if (P.isBetting(g)) {
        const eq = equityFor(me);
        const opp = g.seats.filter((s) => s !== me && P.inHand(s)).length;
        info += `<div class="meter">win chance ${meter(eq, 20)} ${Math.round(eq * 100)}%  <span class="dim">vs ${opp} player${opp > 1 ? 's' : ''}</span></div>`;
        if (myTurn && L.toCall > 0) {
          const need = L.toCall / (L.pot + L.toCall);
          const verdict = eq >= need * 1.15 ? '→ calling pays off'
            : eq >= need * 0.85 ? '→ close call'
            : '→ too pricey, folding is fine';
          info += `<div class="dim">pay ${fmt(L.toCall)} to win ${fmt(L.pot)}: needs ${Math.round(need * 100)}% to break even <b style="color:#fff">${verdict}</b></div>`;
        }
      }
      hud = `<div class="hud"><div class="mine">${me.hand.map((c) => cardHtml(c, 'lg')).join('')}</div><div class="info">${info}</div></div>`;
    } else {
      hud = `<div class="hud"><div class="info dim">${me && me.out ? 'you are out of chips' : 'waiting for the deal'}</div></div>`;
    }

    el.main.innerHTML = `
      <div class="table"><div class="felt"></div><div class="center">${centerHtml}</div>${seatsHtml}</div>
      <div class="ticker"><span class="last">» ${esc(last)}</span><button id="logBtn">[h] ${ui.showLog ? 'hide' : 'history'}</button></div>
      ${logHtml}
      ${hud}
      <div class="controls" id="controls"></div>`;
    el.main.querySelector('#logBtn').addEventListener('click', () => { ui.showLog = !ui.showLog; saveUi(); render(); focus(); });
    const log = el.main.querySelector('#log');
    if (log) log.scrollTop = log.scrollHeight;
    el.controls = el.main.querySelector('#controls');
    renderControls(L, myTurn, me);
  }

  function equityFor(me) {
    const g = game;
    const opp = g.seats.filter((s) => s !== me && P.inHand(s)).length;
    const key = me.hand.join(',') + '|' + g.board.join(',') + '|' + opp;
    if (eqCache.key !== key) eqCache = { key, val: P.equity(me.hand, g.board, opp, 1500) };
    return eqCache.val;
  }

  function actBtn(key, label, fn, opts) {
    opts = opts || {};
    const b = document.createElement('button');
    b.className = 'act' + (opts.main ? ' main' : '');
    b.innerHTML = (key ? `<span class="k">${key}</span>` : '') + esc(label);
    if (opts.disabled) b.disabled = true;
    else b.addEventListener('click', () => { fn(); focus(); });
    if (opts.title) b.title = opts.title;
    return b;
  }

  function renderControls(L, myTurn, me) {
    const g = game;
    const c = el.controls;
    c.textContent = '';
    const say = document.createElement('div');
    say.className = 'say';
    const acts = document.createElement('div');
    acts.className = 'acts';

    if (myTurn && raise) {
      // raise picker
      const bet = g.currentBet === 0;
      const presets = [
        ['min', L.minTo],
        ['½ pot', g.currentBet + Math.round((L.pot + L.toCall) / 2)],
        ['¾ pot', g.currentBet + Math.round((L.pot + L.toCall) * 0.75)],
        ['pot', g.currentBet + L.pot + L.toCall],
        ['all-in', L.maxTo],
      ];
      const sizes = document.createElement('div');
      sizes.className = 'sizes';
      sizes.innerHTML = '<span class="dim">quick:</span>';
      presets.forEach(([label, to]) => {
        to = Math.max(L.minTo, Math.min(L.maxTo, to));
        const b = document.createElement('button');
        b.textContent = `${label} ${fmt(to)}`;
        if (to === raise.to) b.className = 'on';
        b.addEventListener('click', () => { raise.to = to; renderControls(L, myTurn, me); focus(); });
        sizes.appendChild(b);
      });
      const slider = document.createElement('div');
      slider.className = 'slider';
      const step = Math.max(1, g.sb);
      slider.innerHTML = `<span class="dim">${fmt(L.minTo)}</span><input type="range" min="${L.minTo}" max="${L.maxTo}" step="${step}" value="${raise.to}"><span class="dim">${fmt(L.maxTo)}</span><span class="amt">${fmt(raise.to)}</span>`;
      const range = slider.querySelector('input');
      range.addEventListener('input', () => {
        let v = Number(range.value);
        if (L.maxTo - v < step) v = L.maxTo;
        raise.to = v;
        slider.querySelector('.amt').textContent = fmt(v);
        sizes.querySelectorAll('button').forEach((b) => b.classList.remove('on'));
        confirm.innerHTML = `<span class="k">enter</span>${bet ? 'BET' : 'RAISE TO'} ${fmt(v)}${v === L.maxTo ? ' (ALL-IN)' : ''}`;
      });
      const confirm = actBtn('enter', `${bet ? 'BET' : 'RAISE TO'} ${fmt(raise.to)}${raise.to === L.maxTo ? ' (ALL-IN)' : ''}`, () => doRaise(raise.to), { main: true });
      acts.append(actBtn('esc', 'BACK', () => { raise = null; render(); }, { title: 'esc or backspace' }), confirm);
      acts.lastChild.style.flex = '2';
      c.append(slider, sizes, acts);
      return;
    }

    if (myTurn) {
      say.innerHTML = L.toCall > 0
        ? `<b>YOUR TURN</b>  ${fmt(L.toCall)} to call`
        : '<b>YOUR TURN</b>  nobody has bet. check for free or bet';
      acts.append(
        actBtn('F', 'FOLD', () => run('fold'), { disabled: L.canCheck, title: L.canCheck ? 'nothing to call, just check' : '' }),
        L.canCheck
          ? actBtn('C', 'CHECK', () => run('call'))
          : actBtn('C', `CALL ${fmt(L.toCall)}${L.toCall >= me.chips ? ' (ALL-IN)' : ''}`, () => run('call')),
        actBtn('R', g.currentBet ? 'RAISE…' : 'BET…', () => openRaise(), { disabled: !L.canRaise }),
        actBtn('A', `ALL-IN ${fmt(L.maxTo)}`, () => run('allin'), { disabled: !L.canRaise && !L.canCall })
      );
    } else if (P.isBetting(g)) {
      const who = g.seats[g.turn];
      const out = !me || !P.inHand(me);
      say.innerHTML = `<span class="blink">${esc(who.name)} is thinking</span>`;
      if (out) {
        acts.append(actBtn('S', 'SKIP TO THE END ▸▸', () => fastForward()));
      } else if (me.allIn) {
        say.innerHTML += '  <span class="dim">you are all-in, sit back</span>';
      }
    } else if (g.stage === 'done') {
      const ws = g.result ? g.result.winners : [];
      const mine = ws.find((w) => g.seats[w.seat].human);
      say.innerHTML = mine
        ? `<b>you won ${fmt(mine.amount)}</b>${me.total ? ` <span class="dim">(net +${fmt(mine.amount - me.total)})</span>` : ''}`
        : me && me.total ? `<span class="dim">you lost ${fmt(me.total)} this hand</span>` : '<span class="dim">hand over</span>';
      say.innerHTML += `  <span class="dim" id="cd"></span>`;
      acts.append(actBtn('N', 'DEAL NEXT HAND', () => deal(), { main: true }));
    } else {
      acts.append(actBtn('N', 'DEAL', () => deal(), { main: true }));
    }
    if (notice) say.innerHTML += `  <span class="dim">· ${esc(notice)}</span>`;
    c.append(say, acts);
    updateCountdown();
  }

  // ---------- actions ----------
  function openRaise() {
    const L = P.legal(game);
    if (!L || !L.canRaise || !game.seats[L.seat].human) return;
    const g = game;
    const def = g.stage === 'preflop'
      ? Math.max(L.minTo, g.currentBet * 3)
      : g.currentBet + Math.round((L.pot + L.toCall) / 2);
    raise = { to: Math.max(L.minTo, Math.min(L.maxTo, def)) };
    render();
  }

  function doRaise(to) {
    raise = null;
    run('raise', to);
  }

  function run(type, amount) {
    notice = '';
    const L = P.legal(game);
    if (!L || !game.seats[L.seat].human) return;
    if (type === 'fold' && L.canCheck) type = 'call';
    if (type === 'call') type = L.canCheck ? 'check' : 'call';
    if (!P.act(game, type, amount)) notice = 'not allowed right now';
    afterChange();
  }

  function deal() {
    if (!game || P.isBetting(game)) return;
    if (game.over) return render();
    stopTimers();
    P.startHand(game);
    afterChange();
  }

  function fastForward() {
    stopTimers();
    let guard = 0;
    while (P.isBetting(game) && !game.seats[game.turn].human && guard++ < 500) P.stepBot(game);
    afterChange();
  }

  function afterChange() {
    saveGame();
    render();
    schedule();
  }

  // ---------- keyboard ----------
  function onKey(e) {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (ui.screen === 'menu') {
      if (k === 'enter') { e.preventDefault(); startGame(); }
      if (k === 'escape' && canResume()) go('game');
      return;
    }
    if (ui.screen === 'over') {
      if (k === 'enter') { e.preventDefault(); startGame(); }
      return;
    }
    const g = game;
    const L = P.legal(g);
    const myTurn = L && g.seats[L.seat].human;

    if (raise && myTurn) {
      const step = Math.max(1, g.sb);
      if (k === 'enter') { e.preventDefault(); doRaise(raise.to); }
      else if (k === 'escape' || k === 'backspace') { e.preventDefault(); raise = null; render(); }
      else if (k === 'arrowright' || k === 'arrowup') { e.preventDefault(); raise.to = Math.min(L.maxTo, raise.to + step * (e.shiftKey ? 10 : 1)); render(); }
      else if (k === 'arrowleft' || k === 'arrowdown') { e.preventDefault(); raise.to = Math.max(L.minTo, raise.to - step * (e.shiftKey ? 10 : 1)); render(); }
      else if (k === 'a') doRaise(L.maxTo);
      return;
    }
    if (k === 'm') return go('menu');
    if (k === 'h') { ui.showLog = !ui.showLog; saveUi(); return render(); }
    if (myTurn) {
      if (k === 'f') run('fold');
      else if (k === 'c' || k === 'k' || k === ' ') { e.preventDefault(); run('call'); }
      else if (k === 'r' || k === 'b') openRaise();
      else if (k === 'a') run('allin');
      return;
    }
    if ((k === 'n' || k === 'enter' || k === ' ') && !P.isBetting(g)) { e.preventDefault(); deal(); }
    if (k === 's' && P.isBetting(g)) fastForward();
  }

  // ---------- bot loop + auto-deal ----------
  function schedule() {
    clearTimeout(botTimer);
    clearTimeout(dealTimer);
    botTimer = dealTimer = null;
    if (!host || !game || ui.screen !== 'game' || document.visibilityState !== 'visible') { dealAt = 0; return; }

    if (P.isBetting(game) && game.turn >= 0 && !game.seats[game.turn].human) {
      const me = game.seats[human()];
      const watching = !me || !P.inHand(me) || me.allIn;
      const base = SPEED[settings.speed] || SPEED.normal;
      botTimer = setTimeout(() => {
        if (!P.isBetting(game) || game.seats[game.turn].human) return;
        P.stepBot(game);
        afterChange();
      }, watching ? Math.min(base, 300) : base);
      dealAt = 0;
      return;
    }

    if (game.stage === 'done' && !game.over && settings.autoDeal) {
      const me = game.seats[human()];
      const wait = game.result && game.result.showdown ? 4500 : me && me.folded ? 1800 : 2800;
      dealAt = Date.now() + wait;
      dealTimer = setTimeout(() => { dealAt = 0; deal(); }, wait);
      clearInterval(countdownTimer);
      countdownTimer = setInterval(updateCountdown, 250);
      updateCountdown();
    } else {
      dealAt = 0;
    }
  }

  function updateCountdown() {
    if (!root) return;
    const cd = root.getElementById('cd');
    if (!dealAt) { clearInterval(countdownTimer); countdownTimer = null; return; }
    if (cd) cd.textContent = `next hand in ${Math.max(0, Math.ceil((dealAt - Date.now()) / 1000))}s`;
  }

  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'visible') {
      await loadAll().catch(() => {});
      if (ui.open && !host) mount();
      else if (!ui.open && host) unmount();
      else if (host) { applyUi(); render(); schedule(); }
    } else {
      stopTimers();
    }
  });

  // ---------- entry ----------
  async function toggle() {
    await loadAll().catch(() => {});
    ui.open = !host;
    if (ui.open && canResume() && ui.screen === 'over') ui.screen = 'game';
    saveUi();
    if (ui.open) mount(); else unmount();
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.action === 'TOGGLE_SIDEBAR') toggle();
  });

  loadAll().then(() => { if (ui.open && window.top === window) mount(); }).catch(() => {});
})();
