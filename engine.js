// ascii poker — no-limit texas hold'em engine + bots.
// Plain data in, plain data out: the whole game is one JSON-serializable object,
// so it can be saved to chrome.storage and resumed in any tab.
//
// Cards are ints 0..51: rank = c >> 2 (0 = deuce .. 12 = ace), suit = c & 3.
(function (root) {
  'use strict';
  if (root.AsciiPoker) return;

  const RANKS = '23456789TJQKA';
  const SUITS = ['♠', '♥', '♦', '♣'];
  const RANK_WORD = ['deuce', 'three', 'four', 'five', 'six', 'seven', 'eight',
    'nine', 'ten', 'jack', 'queen', 'king', 'ace'];
  const plural = (r) => (r === 4 ? 'sixes' : RANK_WORD[r] + 's');

  // ---------- randomness ----------
  function randInt(n) {
    const c = root.crypto;
    if (c && c.getRandomValues) {
      const b = new Uint32Array(1);
      c.getRandomValues(b);
      return b[0] % n;
    }
    return Math.floor(Math.random() * n);
  }

  function freshDeck() {
    const d = [];
    for (let i = 0; i < 52; i++) d.push(i);
    for (let i = 51; i > 0; i--) {
      const j = randInt(i + 1);
      const t = d[i]; d[i] = d[j]; d[j] = t;
    }
    return d;
  }

  const cardStr = (c) => RANKS[c >> 2] + SUITS[c & 3];

  // ---------- hand evaluation ----------
  // Returns a number; higher is better. Works for 5, 6 or 7 cards.
  // score = category * 16^5 + up to five tiebreak ranks in base 16.
  function pack(cat, ks) {
    let v = cat;
    for (let i = 0; i < 5; i++) v = v * 16 + (ks[i] === undefined ? 0 : ks[i]);
    return v;
  }

  function straightHigh(mask) {
    for (let hi = 12; hi >= 4; hi--) {
      const bits = 0x1f << (hi - 4);
      if ((mask & bits) === bits) return hi;
    }
    return (mask & 0x100f) === 0x100f ? 3 : -1; // wheel: A-2-3-4-5
  }

  function topRanks(counts, exclude, n) {
    const out = [];
    for (let r = 12; r >= 0 && out.length < n; r--) {
      if (counts[r] > 0 && exclude.indexOf(r) === -1) out.push(r);
    }
    return out;
  }

  function evaluate(cards) {
    const rc = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    const sc = [0, 0, 0, 0];
    const sm = [0, 0, 0, 0];
    let mask = 0;
    for (let i = 0; i < cards.length; i++) {
      const r = cards[i] >> 2, s = cards[i] & 3;
      rc[r]++; sc[s]++; sm[s] |= 1 << r; mask |= 1 << r;
    }

    let flushSuit = -1;
    for (let s = 0; s < 4; s++) if (sc[s] >= 5) flushSuit = s;
    if (flushSuit >= 0) {
      const sf = straightHigh(sm[flushSuit]);
      if (sf >= 0) return pack(8, [sf]);
    }

    const quads = [], trips = [], pairs = [];
    for (let r = 12; r >= 0; r--) {
      if (rc[r] === 4) quads.push(r);
      else if (rc[r] === 3) trips.push(r);
      else if (rc[r] === 2) pairs.push(r);
    }

    if (quads.length) return pack(7, [quads[0]].concat(topRanks(rc, [quads[0]], 1)));
    if (trips.length && (trips.length > 1 || pairs.length)) {
      const p = Math.max(trips.length > 1 ? trips[1] : -1, pairs.length ? pairs[0] : -1);
      return pack(6, [trips[0], p]);
    }
    if (flushSuit >= 0) {
      const fr = [];
      for (let r = 12; r >= 0 && fr.length < 5; r--) if (sm[flushSuit] & (1 << r)) fr.push(r);
      return pack(5, fr);
    }
    const st = straightHigh(mask);
    if (st >= 0) return pack(4, [st]);
    if (trips.length) return pack(3, [trips[0]].concat(topRanks(rc, [trips[0]], 2)));
    if (pairs.length >= 2) {
      return pack(2, [pairs[0], pairs[1]].concat(topRanks(rc, [pairs[0], pairs[1]], 1)));
    }
    if (pairs.length === 1) return pack(1, [pairs[0]].concat(topRanks(rc, [pairs[0]], 3)));
    return pack(0, topRanks(rc, [], 5));
  }

  function describe(score) {
    const ks = [];
    let v = score;
    for (let i = 0; i < 5; i++) { ks.unshift(v % 16); v = Math.floor(v / 16); }
    const cat = v, a = ks[0], b = ks[1];
    switch (cat) {
      case 8: return a === 12 ? 'royal flush' : 'straight flush, ' + RANK_WORD[a] + ' high';
      case 7: return 'four ' + plural(a);
      case 6: return 'full house, ' + plural(a) + ' over ' + plural(b);
      case 5: return 'flush, ' + RANK_WORD[a] + ' high';
      case 4: return 'straight, ' + RANK_WORD[a] + ' high';
      case 3: return 'three ' + plural(a);
      case 2: return 'two pair, ' + plural(a) + ' and ' + plural(b);
      case 1: return 'pair of ' + plural(a);
      default: return RANK_WORD[a] + ' high';
    }
  }

  function describeCards(cards) {
    if (cards.length >= 5) return describe(evaluate(cards));
    if (cards.length === 2) {
      const a = cards[0] >> 2, b = cards[1] >> 2;
      if (a === b) return 'pocket ' + plural(a);
      const hi = Math.max(a, b), lo = Math.min(a, b);
      return RANKS[hi] + RANKS[lo] + ((cards[0] & 3) === (cards[1] & 3) ? ' suited' : ' offsuit');
    }
    return '';
  }

  // ---------- equity (monte carlo) ----------
  // Chance that `hole` wins against `opponents` random hands, ties counted as a share.
  function equity(hole, board, opponents, iters) {
    if (!hole || hole.length < 2) return 0;
    if (opponents <= 0) return 1;
    iters = iters || 500;
    const used = new Set(hole.concat(board));
    const pool = [];
    for (let c = 0; c < 52; c++) if (!used.has(c)) pool.push(c);
    const need = 5 - board.length;
    const draw = need + opponents * 2;
    if (draw > pool.length) return 1 / (opponents + 1);

    const me = new Array(7), them = new Array(7);
    let total = 0;
    for (let it = 0; it < iters; it++) {
      // partial fisher-yates: last `draw` slots become our random cards
      for (let k = pool.length - 1; k >= pool.length - draw; k--) {
        const j = Math.floor(Math.random() * (k + 1));
        const t = pool[k]; pool[k] = pool[j]; pool[j] = t;
      }
      let p = pool.length - 1;
      const full = board.slice();
      for (let n = 0; n < need; n++) full.push(pool[p--]);
      for (let n = 0; n < 5; n++) { me[n] = full[n]; them[n] = full[n]; }
      me[5] = hole[0]; me[6] = hole[1];
      const mine = evaluate(me);
      let best = 0, ties = 0, lost = false;
      for (let o = 0; o < opponents; o++) {
        them[5] = pool[p--]; them[6] = pool[p--];
        const s = evaluate(them);
        if (s > mine) { lost = true; break; }
        if (s === mine) ties++;
        if (s > best) best = s;
      }
      if (!lost) total += 1 / (ties + 1);
    }
    return total / iters;
  }

  // ---------- game state ----------
  const BOT_NAMES = ['ada', 'bob', 'cy', 'dee', 'eli', 'fay', 'gus'];
  const STYLES = {
    // loose: plays more hands · aggr: bets instead of calling · bluff: bets with nothing
    // trap: slow-plays monsters · float: calls light to steal later · mistake: chance to misplay
    rock:    { loose: -0.05, aggr: 0.35, bluff: 0.04, trap: 0.15, float: 0.04, mistake: 0.03 },
    tag:     { loose: 0.00,  aggr: 0.65, bluff: 0.10, trap: 0.25, float: 0.12, mistake: 0.04 },
    lag:     { loose: 0.06,  aggr: 0.85, bluff: 0.17, trap: 0.20, float: 0.22, mistake: 0.06 },
    station: { loose: 0.08,  aggr: 0.15, bluff: 0.04, trap: 0.10, float: 0.25, mistake: 0.08 },
    maniac:  { loose: 0.12,  aggr: 0.95, bluff: 0.30, trap: 0.10, float: 0.20, mistake: 0.10 },
  };
  // bot "intensity" picked on the start screen -> style for each seat
  const INTENSITY = {
    chill:      ['station', 'rock', 'station', 'rock', 'tag', 'station', 'rock'],
    balanced:   ['tag', 'lag', 'rock', 'station', 'tag', 'lag', 'rock'],
    aggressive: ['lag', 'tag', 'lag', 'maniac', 'tag', 'lag', 'tag'],
    wild:       ['maniac', 'lag', 'maniac', 'lag', 'maniac', 'lag', 'maniac'],
  };
  const STYLE_LABEL = { rock: 'tight', tag: 'solid', lag: 'loose', station: 'caller', maniac: 'wild' };

  function newSeat(name, chips, human, style) {
    return {
      name, chips, human: !!human, style: style || null,
      hand: [], bet: 0, total: 0,
      folded: false, allIn: false, acted: false, capped: false, out: false,
      last: '',
      read: newRead(), tilt: 0, plan: null, drew: false,
    };
  }

  // what the table has seen of a player: bets/raises, calls/checks, showdowns, bluffs caught
  function newRead() { return { aggr: 0, passive: 0, sd: 0, bluffs: 0 }; }
  function rd(s) { if (!s.read) s.read = newRead(); return s.read; }
  const bluffiness = (s) => (rd(s).bluffs + 0.5) / (rd(s).sd + 4);           // ~0.12 for a stranger
  const aggression = (s) => (rd(s).aggr + 1) / (rd(s).aggr + rd(s).passive + 3); // ~0.33 for a stranger

  function createGame(opts) {
    opts = opts || {};
    const bots = Math.max(1, Math.min(7, opts.bots == null ? 3 : opts.bots));
    const chips = Math.max(20, opts.chips || 1000);
    const bb = Math.max(2, opts.bb || Math.max(2, Math.round(chips / 100)));
    const sb = Math.max(1, Math.floor(bb / 2));
    const intensity = INTENSITY[opts.intensity] ? opts.intensity : 'balanced';
    const seats = [newSeat(opts.name || 'you', chips, true)];
    for (let i = 0; i < bots; i++) seats.push(newSeat(BOT_NAMES[i], chips, false, INTENSITY[intensity][i]));
    return {
      v: 2, seats, sb, bb, startChips: chips, intensity,
      blindsEvery: Math.max(0, opts.blindsEvery | 0), // double the blinds every N hands (0 = never)
      button: -1, sbSeat: -1, bbSeat: -1, turn: -1,
      handNo: 0, stage: 'idle', // idle | preflop | flop | turn | river | done
      board: [], deck: [], currentBet: 0, minRaise: bb,
      result: null, over: null, log: [],
      stats: { won: 0, peak: chips, biggest: 0 },
    };
  }

  const SECOND_PERSON = { folds: 'fold', checks: 'check', calls: 'call', goes: 'go', bets: 'bet',
    raises: 'raise', shows: 'show', wins: 'win', is: 'are', posts: 'post', takes: 'take' };

  function log(g, msg) {
    // "you raises" -> "you raise"
    msg = msg.replace(/\byou (folds|checks|calls|goes|bets|raises|shows|wins|is|posts|takes)\b/g,
      (_, v) => 'you ' + SECOND_PERSON[v]);
    g.log.push(msg);
    if (g.log.length > 80) g.log.splice(0, g.log.length - 80);
  }

  const inHand = (s) => !s.out && s.hand.length === 2 && !s.folded;
  const canAct = (s) => inHand(s) && !s.allIn;
  const needsAction = (g, s) => canAct(s) && (!s.acted || s.bet < g.currentBet);
  const potTotal = (g) => g.seats.reduce((a, s) => a + s.total, 0);
  const isBetting = (g) => g.stage === 'preflop' || g.stage === 'flop' || g.stage === 'turn' || g.stage === 'river';

  function nextIdx(g, from, pred) {
    const n = g.seats.length;
    for (let k = 1; k <= n; k++) {
      const i = (((from + k) % n) + n) % n;
      if (pred(g.seats[i], i)) return i;
    }
    return -1;
  }

  function put(g, i, amt) {
    const s = g.seats[i];
    amt = Math.max(0, Math.min(amt, s.chips));
    s.chips -= amt;
    s.bet += amt;
    s.total += amt;
    if (s.chips === 0) s.allIn = true;
    return amt;
  }

  function startHand(g) {
    if (g.over) return false;
    if (isBetting(g)) return false;

    g.seats.forEach((s) => { if (s.chips <= 0) s.out = true; });
    if (checkOver(g)) return false;

    if (g.blindsEvery && g.handNo > 0 && g.handNo % g.blindsEvery === 0) {
      g.sb *= 2; g.bb *= 2;
      log(g, 'blinds up: ' + g.sb + '/' + g.bb);
    }
    g.handNo++;
    g.deck = freshDeck();
    g.board = [];
    g.result = null;
    g.currentBet = 0;
    g.minRaise = g.bb;
    g.seats.forEach((s) => {
      s.hand = []; s.bet = 0; s.total = 0;
      s.folded = false; s.allIn = false; s.acted = false; s.capped = false; s.last = '';
      s.plan = null; s.drew = false;
      s.tilt = (s.tilt || 0) * 0.8; // cools off over a few hands
      if (s.tilt < 0.05) s.tilt = 0;
    });
    g.pfAggr = -1;   // who raised last preflop
    g.lastAggr = -1; // who bet or raised last in this hand

    const live = (s) => !s.out;
    g.button = nextIdx(g, g.button, live);
    const liveCount = g.seats.filter(live).length;
    if (liveCount === 2) {
      g.sbSeat = g.button;
      g.bbSeat = nextIdx(g, g.button, live);
    } else {
      g.sbSeat = nextIdx(g, g.button, live);
      g.bbSeat = nextIdx(g, g.sbSeat, live);
    }

    for (let round = 0; round < 2; round++) {
      let i = g.button;
      for (let k = 0; k < liveCount; k++) {
        i = nextIdx(g, i, live);
        g.seats[i].hand.push(g.deck.pop());
      }
    }

    log(g, '── hand #' + g.handNo + ' ──');
    const sbAmt = put(g, g.sbSeat, g.sb);
    const bbAmt = put(g, g.bbSeat, g.bb);
    g.seats[g.sbSeat].last = 'sb ' + sbAmt;
    g.seats[g.bbSeat].last = 'bb ' + bbAmt;
    log(g, g.seats[g.sbSeat].name + ' posts sb ' + sbAmt + ', ' + g.seats[g.bbSeat].name + ' posts bb ' + bbAmt);
    g.currentBet = Math.max(g.bb, g.seats[g.sbSeat].bet);
    g.stage = 'preflop';
    g.turn = nextIdx(g, g.bbSeat, (s) => needsAction(g, s));
    settle(g);
    return true;
  }

  function legal(g) {
    if (!isBetting(g) || g.turn < 0) return null;
    const s = g.seats[g.turn];
    if (!canAct(s)) return null;
    const toCall = Math.min(g.currentBet - s.bet, s.chips);
    const maxTo = s.bet + s.chips;
    const minTo = Math.min(maxTo, g.currentBet + g.minRaise);
    const othersCanAct = g.seats.some((o) => o !== s && canAct(o));
    return {
      seat: g.turn,
      toCall,
      canCheck: toCall === 0,
      canCall: toCall > 0,
      canRaise: !s.capped && othersCanAct && maxTo > g.currentBet,
      minTo,
      maxTo,
      pot: potTotal(g),
    };
  }

  // type: 'fold' | 'check' | 'call' | 'raise' | 'allin'. amount = raise-to total for this street.
  function act(g, type, amount) {
    const L = legal(g);
    if (!L) return false;
    const i = g.turn, s = g.seats[i];

    if (type === 'allin') {
      if (L.canRaise) { type = 'raise'; amount = L.maxTo; }
      else type = L.canCall ? 'call' : 'check';
    }

    if (type === 'fold') {
      if (L.canCheck) type = 'check'; // never fold for free
      else {
        s.folded = true;
        s.last = 'fold';
        log(g, s.name + ' folds');
      }
    }
    if (type === 'check') {
      if (!L.canCheck) return false;
      rd(s).passive++;
      s.last = 'check';
      log(g, s.name + ' checks');
    } else if (type === 'call') {
      if (!L.canCall) return false;
      const paid = put(g, i, L.toCall);
      rd(s).passive++;
      s.last = s.allIn ? 'all-in ' + s.bet : 'call ' + paid;
      log(g, s.name + (s.allIn ? ' calls all-in ' : ' calls ') + paid);
    } else if (type === 'raise') {
      if (!L.canRaise) return false;
      let to = Math.floor(Number(amount));
      if (!isFinite(to)) return false;
      to = Math.max(L.minTo, Math.min(L.maxTo, to));
      put(g, i, to - s.bet);
      const delta = s.bet - g.currentBet;
      const bet = g.currentBet === 0;
      if (delta >= g.minRaise) {
        g.minRaise = delta;
        g.seats.forEach((o) => { if (o !== s && canAct(o)) { o.acted = false; o.capped = false; } });
      } else {
        // short all-in: players who already acted may only call or fold
        g.seats.forEach((o) => {
          if (o !== s && canAct(o)) { if (o.acted) o.capped = true; o.acted = false; }
        });
      }
      g.currentBet = s.bet;
      rd(s).aggr++;
      g.lastAggr = i;
      if (g.stage === 'preflop') g.pfAggr = i;
      const word = s.allIn ? 'all-in' : bet ? 'bet' : 'raise';
      s.last = word + ' ' + s.bet;
      log(g, s.name + ' ' + (s.allIn ? 'goes all-in for ' : bet ? 'bets ' : 'raises to ') + s.bet);
    } else if (type !== 'fold') {
      return false;
    }

    s.acted = true;
    g.turn = nextIdx(g, i, (o) => needsAction(g, o));
    settle(g);
    return true;
  }

  function settle(g) {
    for (let guard = 0; guard < 10; guard++) {
      const contenders = g.seats.filter(inHand);
      if (contenders.length === 1) return awardUncontested(g, g.seats.indexOf(contenders[0]));

      const actors = g.seats.filter(canAct);
      const waiting = actors.filter((s) => needsAction(g, s));
      const done = waiting.length === 0 || (actors.length === 1 && actors[0].bet >= g.currentBet);
      if (!done) {
        if (g.turn < 0 || !needsAction(g, g.seats[g.turn])) {
          g.turn = nextIdx(g, g.turn < 0 ? g.button : g.turn, (s) => needsAction(g, s));
        }
        return;
      }

      // street over: collect bets
      g.seats.forEach((s) => { s.bet = 0; s.acted = false; s.capped = false; });
      g.currentBet = 0;
      g.minRaise = g.bb;
      g.turn = -1;

      if (g.stage === 'river') return showdown(g);
      g.deck.pop(); // burn
      if (g.stage === 'preflop') {
        g.board.push(g.deck.pop(), g.deck.pop(), g.deck.pop());
        g.stage = 'flop';
      } else if (g.stage === 'flop') {
        g.board.push(g.deck.pop());
        g.stage = 'turn';
      } else {
        g.board.push(g.deck.pop());
        g.stage = 'river';
      }
      log(g, g.stage + ': ' + g.board.map(cardStr).join(' ') + '   (pot ' + potTotal(g) + ')');
      g.seats.forEach((s) => { if (canAct(s)) s.last = ''; });
      g.turn = nextIdx(g, g.button, (s) => needsAction(g, s));
    }
  }

  function buildPots(g) {
    const levels = Array.from(new Set(g.seats.map((s) => s.total).filter((t) => t > 0))).sort((a, b) => a - b);
    const pots = [];
    let prev = 0;
    for (const L of levels) {
      let amt = 0;
      const elig = [];
      g.seats.forEach((s, i) => {
        amt += Math.min(s.total, L) - Math.min(s.total, prev);
        if (inHand(s) && s.total >= L) elig.push(i);
      });
      prev = L;
      if (amt <= 0) continue;
      const last = pots[pots.length - 1];
      if (!elig.length) { if (last) last.amount += amt; continue; }
      if (last && last.elig.length === elig.length && last.elig.every((x, k) => x === elig[k])) last.amount += amt;
      else pots.push({ amount: amt, elig });
    }
    return pots;
  }

  function showdown(g) {
    const n = g.seats.length;
    const scores = {};
    g.seats.forEach((s, i) => { if (inHand(s)) scores[i] = evaluate(s.hand.concat(g.board)); });
    const pots = buildPots(g);
    const won = {};
    const notes = [];
    pots.forEach((pot, pi) => {
      let winners;
      if (pot.elig.length === 1) winners = pot.elig;
      else {
        const best = Math.max.apply(null, pot.elig.map((i) => scores[i]));
        winners = pot.elig.filter((i) => scores[i] === best);
      }
      // odd chips go to the first winner left of the button
      winners.sort((a, b) => ((a - g.button - 1 + n) % n) - ((b - g.button - 1 + n) % n));
      const share = Math.floor(pot.amount / winners.length);
      let odd = pot.amount - share * winners.length;
      winners.forEach((i) => {
        const amt = share + (odd-- > 0 ? 1 : 0);
        g.seats[i].chips += amt;
        won[i] = (won[i] || 0) + amt;
      });
      if (pot.elig.length > 1) {
        const label = pots.length > 1 ? (pi === 0 ? 'main pot' : 'side pot ' + pi) : 'pot';
        notes.push(winners.map((i) => g.seats[i].name).join(' & ') + ' take' + (winners.length > 1 ? '' : 's') +
          ' ' + label + ' (' + pot.amount + ') with ' + describe(scores[winners[0]]));
      }
    });
    g.seats.forEach((s, i) => {
      if (inHand(s)) log(g, s.name + ' shows ' + s.hand.map(cardStr).join(' ') + ' — ' + describe(scores[i]));
    });
    notes.forEach((t) => log(g, t));
    // the last bettor turned over nothing: that was a bluff, and everyone remembers it
    const bluffers = [];
    g.seats.forEach((s, i) => {
      if (!inHand(s)) return;
      rd(s).sd++;
      if (i === g.lastAggr && !won[i] && isAir(s.hand, g.board, scores[i])) {
        rd(s).bluffs++;
        bluffers.push(i);
        log(g, s.name + ' was bluffing!');
      }
    });
    finish(g, won, true, scores);
    g.result.bluffers = bluffers;
  }

  function awardUncontested(g, i) {
    const pot = potTotal(g);
    g.seats[i].chips += pot;
    log(g, g.seats[i].name + ' wins ' + pot + (g.stage === 'preflop' ? '' : ' (no showdown)'));
    finish(g, { [i]: pot }, false, null);
  }

  function finish(g, won, wentToShowdown, scores) {
    g.stage = 'done';
    g.turn = -1;
    const winners = Object.keys(won).map(Number);
    g.result = {
      showdown: wentToShowdown,
      winners: winners.map((i) => ({
        seat: i,
        amount: won[i],
        hand: scores && scores[i] !== undefined ? describe(scores[i]) : null,
      })),
      shown: wentToShowdown ? g.seats.map((s, i) => (inHand(s) ? i : -1)).filter((i) => i >= 0) : [],
    };
    // net profit for the headline: what each winner got back minus what they put in
    g.result.winners.forEach((w) => { w.net = w.amount - g.seats[w.seat].total; });
    const human = g.seats.findIndex((s) => s.human);
    if (won[human]) {
      g.stats.won++;
      g.stats.biggest = Math.max(g.stats.biggest || 0, won[human]);
    }
    if (human >= 0) g.stats.peak = Math.max(g.stats.peak, g.seats[human].chips);
    // bots that just lost a big pot at showdown get steamed and play worse for a while
    if (wentToShowdown) {
      g.seats.forEach((s) => {
        if (s.human || won[g.seats.indexOf(s)] || !s.total) return;
        const start = s.chips + s.total;
        if (s.total >= start * 0.35 && s.chips > 0) {
          const before = s.tilt || 0;
          s.tilt = Math.min(1, before + 0.55);
          if (before < 0.5 && s.tilt >= 0.5) log(g, s.name + ' is steaming…');
        }
      });
    }
    g.seats.forEach((s) => {
      if (s.chips <= 0 && !s.out) { s.out = true; log(g, s.name + ' is busted'); }
    });
    checkOver(g);
  }

  function checkOver(g) {
    const human = g.seats.find((s) => s.human);
    const live = g.seats.filter((s) => !s.out);
    if (human && human.out) g.over = { win: false, msg: 'you are out of chips' };
    else if (live.length <= 1) g.over = { win: !!(human && !human.out), msg: human && !human.out ? 'you took every chip on the table' : 'game over' };
    if (g.over && g.stage !== 'done') g.stage = 'done';
    if (g.over) log(g, '** ' + g.over.msg + ' **');
    return !!g.over;
  }

  // ---------- bots ----------
  function roundTo(x, step) { return Math.max(step, Math.round(x / step) * step); }

  // "nothing": high card, or a pair that is entirely on the board
  function isAir(hole, board, score) {
    const cat = Math.floor(score / 1048576);
    if (cat === 0) return true;
    if (cat !== 1) return false;
    const pairRank = Math.floor(score / 65536) % 16;
    return !hole.some((c) => (c >> 2) === pairRank);
  }

  function draws(hole, board) {
    if (board.length < 3 || board.length > 4) return { flush: false, straight: 0 };
    const all = hole.concat(board);
    let flush = false;
    for (let su = 0; su < 4; su++) {
      const n = all.filter((c) => (c & 3) === su).length;
      if (n === 4 && hole.some((c) => (c & 3) === su)) flush = true;
    }
    let mask = 0;
    all.forEach((c) => { mask |= 1 << (c >> 2); });
    if (straightHigh(mask) >= 0) return { flush, straight: 0 };
    let outs = 0; // ranks that would complete a straight
    for (let r = 0; r < 13; r++) if (!(mask & (1 << r)) && straightHigh(mask | (1 << r)) >= 0) outs++;
    return { flush, straight: outs }; // 2+ = open-ended, 1 = gutshot
  }

  function scaryBoard(board) {
    if (board.length < 3) return false;
    const suits = [0, 0, 0, 0], ranks = {};
    let mask = 0;
    board.forEach((c) => { suits[c & 3]++; ranks[c >> 2] = (ranks[c >> 2] || 0) + 1; mask |= 1 << (c >> 2); });
    if (Math.max.apply(null, suits) >= 3) return true;
    if (Object.values(ranks).some((n) => n >= 2)) return true;
    for (let lo = 0; lo <= 8; lo++) {
      let n = 0;
      for (let r = lo; r < lo + 5; r++) if (mask & (1 << r)) n++;
      if (n >= 3) return true;
    }
    return false;
  }

  function decide(g, rng) {
    rng = rng || Math.random;
    const L = legal(g);
    if (!L) return null;
    const i = L.seat, s = g.seats[i];
    const base = STYLES[s.style] || STYLES.tag;
    const tilt = s.tilt || 0;
    // tilt makes everyone looser, pushier and sloppier
    const st = {
      loose: base.loose + 0.07 * tilt,
      aggr: Math.min(1, base.aggr + 0.25 * tilt),
      bluff: base.bluff + 0.12 * tilt,
      trap: base.trap * (1 - tilt),
      float: base.float + 0.1 * tilt,
      mistake: base.mistake + 0.12 * tilt,
    };
    const opps = g.seats.filter((o) => o !== s && inHand(o));
    const n = opps.length;
    const fair = 1 / (n + 1);
    const pot = L.pot;
    const odds = L.toCall / (pot + L.toCall);
    const plan = s.plan;
    s.plan = null;

    let eq = equity(s.hand, g.board, n, 350);

    // Hand reading: equity vs random hands is too optimistic when someone bets big.
    // Give the bet credit by its size, less credit to players who've been caught bluffing.
    const bettor = L.toCall > 0 && g.lastAggr >= 0 && g.lastAggr !== i ? g.seats[g.lastAggr] : null;
    const betRatio = L.toCall / Math.max(1, pot - L.toCall);
    let bluffCatch = 0;
    if (bettor && g.stage !== 'preflop') {
      const b = bluffiness(bettor), a = aggression(bettor);
      const trust = Math.max(0, 1.4 - 2.5 * b - 1.2 * (a - 0.33)); // ~1.1 for a stranger, ~0 vs a maniac
      eq = Math.max(0, eq - Math.min(0.25, 0.14 * Math.min(2, betRatio)) * trust);
      bluffCatch = Math.max(0, b - 0.15) * 0.5; // extra willingness to look them up
    }

    // Mistakes: misread the hand, refuse to let go, or spew chips.
    let mistake = null;
    if (rng() < st.mistake) {
      const r = rng();
      mistake = r < 0.5 ? 'misread' : r < 0.8 ? 'stubborn' : 'spew';
      if (mistake === 'misread') eq = Math.max(0, Math.min(1, eq + (rng() - 0.5) * 0.5));
    }
    const e = eq + st.loose + (rng() - 0.5) * 0.08;

    function sized(strong) {
      let to;
      if (g.stage === 'preflop') to = Math.max(g.currentBet * (2.5 + rng()), g.bb * 3);
      else to = g.currentBet + pot * (0.45 + rng() * (strong ? 0.6 : 0.35));
      if (mistake === 'spew') to = g.currentBet + pot * (1.2 + rng());
      to = roundTo(to, g.sb);
      to = Math.max(L.minTo, Math.min(L.maxTo, to));
      if (to > L.maxTo * 0.65) to = L.maxTo; // committed anyway: shove
      return { type: 'raise', amount: to };
    }

    if (g.stage === 'preflop') {
      // Equity vs. every random hand left in is tiny multiway, so judge preflop
      // hands relative to the table (1.0 = average holding) and price in the
      // fact that cheap calls see three more cards.
      // measured: rel 1.3 ≈ top 10% of hands, 1.13 ≈ top 20%, 1.02 ≈ top 30%
      const rel = eq / fair + st.loose * 1.5 + (rng() - 0.5) * 0.1;
      const cost = L.toCall / Math.max(1, s.chips + s.bet);
      const unopened = g.currentBet <= g.bb;
      // monsters sometimes just limp/call to trap
      if (rel > 1.6 && rng() < st.trap * 0.5) return L.canCheck ? { type: 'check' } : { type: 'call' };
      if (L.canRaise && (rel > 1.3 || (unopened && rel > 1.15)) && rng() < 0.3 + st.aggr * 0.7) {
        return sized(rel > 1.3);
      }
      // steal the blinds with junk when it's folded around
      if (L.canRaise && unopened && n <= 2 && rng() < st.bluff * 1.2) return sized(false);
      if (L.canCheck) return { type: 'check' };
      if (rel >= Math.min(1.08 + 3 * cost, 1.6)) return { type: 'call' };
      if (mistake === 'stubborn' && cost < 0.15) return { type: 'call' };
      if (L.canRaise && rng() < st.bluff * 0.3) return sized(false);
      return { type: 'fold' };
    }

    const dr = draws(s.hand, g.board);
    const hasDraw = dr.flush || dr.straight >= 2;
    if (hasDraw) s.drew = true;
    const missedDraw = g.stage === 'river' && s.drew && eq < 0.3;
    const scary = scaryBoard(g.board);
    const monster = eq > 0.8 || (eq > 0.7 && n === 1);
    const strong = e > fair * 1.7 + 0.08;
    const good = e > fair * 1.25 + 0.05 * (1 - st.aggr);
    const lastToAct = nextIdx(g, i, (o) => needsAction(g, o) && o !== s) === -1;

    if (L.canCheck) {
      // trap: check a monster and let someone else bet into it
      if (monster && g.stage !== 'river' && rng() < st.trap) return { type: 'check' };
      if (L.canRaise && (strong || good) && rng() < 0.35 + st.aggr * 0.6) return sized(strong);
      if (!L.canRaise) return { type: 'check' };
      // we called last street planning to take it away when they check
      if (plan === 'float' && rng() < 0.55 + st.aggr * 0.3) return sized(false);
      // continuation bet as the preflop raiser
      if (g.stage === 'flop' && g.pfAggr === i && n <= 2 && rng() < 0.4 + st.aggr * 0.4) return sized(false);
      // semi-bluff a draw
      if (hasDraw && g.stage !== 'river' && rng() < 0.25 + st.aggr * 0.4) return sized(false);
      // pure bluff: best heads-up, on scary boards, after everyone checked, or with a missed draw
      let pb = st.bluff * (n === 1 ? 1.6 : n === 2 ? 0.9 : 0.35);
      if (scary) pb *= 1.5;
      if (lastToAct) pb *= 1.4;
      if (missedDraw) pb *= 2.2;
      if (rng() < pb) return sized(false);
      if (mistake === 'spew') return sized(false);
      return { type: 'check' };
    }

    // facing a bet
    if (monster && g.stage !== 'river' && rng() < st.trap) return { type: 'call' }; // slow-play
    if (L.canRaise && strong && rng() < st.aggr) return sized(true);
    if (L.canRaise && hasDraw && g.stage !== 'river' && rng() < st.aggr * 0.3) return sized(false); // semi-bluff raise
    if (L.canRaise && n === 1 && scary && g.stage !== 'river' && rng() < st.bluff * 0.5) return sized(false); // bluff raise
    const commitPenalty = L.toCall >= s.chips ? 0.04 : 0;
    if (e + bluffCatch >= odds + 0.02 + commitPenalty) return { type: 'call' };
    // float: call a small bet with little, planning to steal later
    if (g.stage !== 'river' && n === 1 && betRatio <= 0.8 && rng() < st.float) {
      s.plan = 'float';
      return { type: 'call' };
    }
    if (mistake === 'stubborn' && L.toCall < s.chips * 0.35) return { type: 'call' };
    if (mistake === 'spew' && L.canRaise) return sized(false);
    return { type: 'fold' };
  }

  function stepBot(g, rng) {
    if (!isBetting(g) || g.turn < 0) return false;
    const s = g.seats[g.turn];
    if (s.human) return false;
    const d = decide(g, rng);
    if (!d) return false;
    if (!act(g, d.type, d.amount)) act(g, legal(g).canCheck ? 'check' : 'fold');
    return true;
  }

  const API = {
    RANKS, SUITS, STYLE_LABEL, INTENSITY, cardStr, evaluate, describe, describeCards, equity,
    createGame, startHand, legal, act, decide, stepBot,
    potTotal, isBetting, inHand, buildPots, isAir, draws, scaryBoard, bluffiness,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
  else root.AsciiPoker = API;
})(typeof globalThis !== 'undefined' ? globalThis : this);
