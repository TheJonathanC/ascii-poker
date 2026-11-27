// run: node test/engine.test.js
const P = require('../engine.js');
const assert = require('assert');

const R = '23456789TJQKA', S = 'shdc';
const c = (str) => str.split(' ').map((t) => (R.indexOf(t[0]) << 2) | S.indexOf(t[1]));
const ev = (s) => P.evaluate(c(s));
const name = (s) => P.describe(ev(s));
let n = 0;
const t = (label, fn) => { fn(); n++; };

t('categories', () => {
  assert.equal(name('As Ks Qs Js Ts 2d 3c'), 'royal flush');
  assert.equal(name('5s 4s 3s 2s As Kd Kc'), 'straight flush, five high');
  assert.equal(name('9h 9d 9s 9c 2d 3c 4h'), 'four nines');
  assert.equal(name('Kh Kd Ks 2c 2d 2h 7c'), 'full house, kings over deuces');
  assert.equal(name('Kh Kd Ks Qc Qd 2h 2c'), 'full house, kings over queens');
  assert.equal(name('Ah 9h 7h 4h 2h Kd Kc'), 'flush, ace high');
  assert.equal(name('Ad 2c 3h 4s 5d Kc Kh'), 'straight, five high');
  assert.equal(name('Td Jc Qh Ks Ad 2c 2h'), 'straight, ace high');
  assert.equal(name('7d 7c 7h As Kd 2c 4h'), 'three sevens');
  assert.equal(name('Ad Ac 8h 8s Kd Kc 4h'), 'two pair, aces and kings');
  assert.equal(name('6d 6c 2h 9s Jd Kc 4h'), 'pair of sixes');
  assert.equal(name('Ad 3c 7h 9s Jd Kc 4h'), 'ace high');
});

t('kickers and ordering', () => {
  // two pair: kicker decides (swoshpoke's evaluator got this wrong)
  assert(ev('Ad Ac Kh Ks Qd 2c 3h') > ev('Ad Ac Kh Ks Jd 2c 3h'));
  // two pair beats lower two pair even with higher kicker
  assert(ev('Kd Kc Qh Qs 2d 3c 4h') > ev('Kd Kc Jh Js Ad 3c 4h'));
  // full house compares trips first
  assert(ev('3d 3c 3h 2s 2d 9c 8h') > ev('2d 2c 2h As Ad 9c 8h'));
  // pair: 4th kicker matters
  assert(ev('9d 9c Ah Ks 5d 3c 2h') > ev('9d 9c Ah Ks 4d 3c 2h'));
  assert.equal(ev('9d 9c Ah Ks Qd 5c 2h'), ev('9d 9c Ah Ks Qd 4c 2h')); // 5th card doesn't play
  // wheel loses to six-high straight
  assert(ev('2d 3c 4h 5s 6d Kc Kh') > ev('Ad 2c 3h 4s 5d Kc Kh'));
  // flush beats straight, boat beats flush
  assert(ev('Ah 9h 7h 4h 2h 3d 5c') > ev('Td Jc Qh Ks Ad 2c 3h'));
  // board plays → exact tie
  assert.equal(ev('2c 3d As Ks Qs Js Ts'), ev('4c 5d As Ks Qs Js Ts'));
});

t('equity sanity', () => {
  const aa = P.equity(c('As Ad'), [], 1, 4000);
  const k72 = P.equity(c('7c 2d'), [], 1, 4000);
  assert(aa > 0.8 && aa < 0.89, 'AA ~85% got ' + aa);
  assert(k72 > 0.28 && k72 < 0.38, '72o ~35% got ' + k72);
  assert.equal(P.equity(c('As Ad'), c('Ah Ac 2d 7s 9c'), 3, 300), 1); // unbeatable quads
});

function chips(g) { return g.seats.reduce((a, s) => a + s.chips + s.total * 0, 0); }

t('random full games: chip conservation, termination, legality', () => {
  let hands = 0, showdowns = 0, sidepots = 0, splits = 0;
  for (let game = 0; game < 300; game++) {
    const bots = 1 + (game % 6);
    const g = P.createGame({ bots, chips: 200 + (game % 5) * 150 });
    g.seats[0].human = false; g.seats[0].style = 'lag'; // let bots play every seat
    const total = g.seats.reduce((a, s) => a + s.chips, 0);
    for (let h = 0; h < 400 && !g.over; h++) {
      assert(P.startHand(g) || g.over);
      if (g.over) break;
      hands++;
      let steps = 0;
      while (P.isBetting(g)) {
        const L = P.legal(g);
        assert(L, 'betting stage but no legal action, stage ' + g.stage);
        // sometimes take random (but legal) actions to cover more paths
        if (Math.random() < 0.3) {
          const opts = [];
          if (L.canCheck) opts.push(['check']); else opts.push(['fold'], ['call']);
          if (L.canRaise) opts.push(['raise', L.minTo], ['raise', L.maxTo], ['allin']);
          const o = opts[Math.floor(Math.random() * opts.length)];
          assert(P.act(g, o[0], o[1]), 'legal action rejected ' + o);
        } else assert(P.stepBot(g));
        assert(++steps < 500, 'hand did not end');
        const inPlay = g.seats.reduce((a, s) => a + s.chips + s.total, 0);
        if (P.isBetting(g)) assert.equal(inPlay, total, 'chips leaked mid-hand');
        g.seats.forEach((s) => assert(s.chips >= 0));
      }
      assert.equal(g.stage, 'done');
      const after = g.seats.reduce((a, s) => a + s.chips, 0);
      assert.equal(after, total, 'chips leaked at end of hand ' + g.handNo);
      if (g.result.showdown) showdowns++;
      if (P.buildPots(g).length > 1) sidepots++;
      if (g.result.winners.length > 1) splits++;
    }
  }
  console.log(`  simulated ${hands} hands: ${showdowns} showdowns, ${sidepots} with side pots, ${splits} split/multi-winner`);
  assert(sidepots > 0 && splits > 0);
});

t('heads-up order: button posts sb and acts first preflop, bb first postflop', () => {
  const g = P.createGame({ bots: 1, chips: 1000 });
  P.startHand(g);
  assert.equal(g.sbSeat, g.button);
  assert.equal(g.turn, g.button);
  P.act(g, 'call');
  assert.equal(g.turn, g.bbSeat); // bb option
  P.act(g, 'check');
  assert.equal(g.stage, 'flop');
  assert.equal(g.turn, g.bbSeat);
});

t('min raise and short all-in does not reopen betting', () => {
  const g = P.createGame({ bots: 2, chips: 1000, bb: 10 });
  P.startHand(g); // button 0, sb 1, bb 2, utg = 0
  assert.equal(g.turn, 0);
  let L = P.legal(g);
  assert.equal(L.minTo, 20);
  P.act(g, 'raise', 50); // raise by 40
  L = P.legal(g);
  assert.equal(L.minTo, 90);
  // seat 1 short-stacked all-in for a tiny raise
  g.seats[1].chips = 55; // has bet 5 already → max 60
  P.act(g, 'allin');
  assert.equal(g.currentBet, 60);
  P.act(g, 'call'); // bb calls 60
  // seat 0 already acted before the short all-in: may call/fold, not raise
  L = P.legal(g);
  assert.equal(L.seat, 0);
  assert.equal(L.canRaise, false);
  assert.equal(L.toCall, 10);
});

t('state survives JSON round trip mid-hand', () => {
  let g = P.createGame({ bots: 3 });
  P.startHand(g);
  P.stepBot(g) || P.act(g, P.legal(g).canCheck ? 'check' : 'call');
  g = JSON.parse(JSON.stringify(g));
  let steps = 0;
  while (P.isBetting(g) && steps++ < 200) { if (!P.stepBot(g)) P.act(g, P.legal(g).canCheck ? 'check' : 'call'); g = JSON.parse(JSON.stringify(g)); }
  assert.equal(g.stage, 'done');
});

console.log(`ok — ${n} test groups passed`);
