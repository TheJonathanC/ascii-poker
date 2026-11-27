# ascii poker

No-limit Texas hold'em against 1–7 bots, in a black-and-white terminal-style panel that floats over any web page.

## install

1. Open `chrome://extensions` (or `vivaldi://extensions`) and turn on **Developer mode**.
2. Click **Load unpacked** and pick this folder.
3. On any normal web page, press **Alt+X** or click the toolbar icon to show or hide the table.

The first time, a start screen lets you pick your name, starting chips, number of opponents (1–7), bot intensity (chill, balanced, aggressive or wild), whether the blinds go up, bot speed and auto-deal.

Your game is saved after every action. Closing the panel (or the browser) pauses it, and reopening resumes the same hand. **[menu]** opens the start screen with a **continue** button. Only the visible tab runs the bots.

## playing

The table is an oval with you at the bottom. The highlighted seat is the player whose turn it is. Labels under each seat show their last action, and the winner's label shows what they won. Under the table you'll see your cards, your hand name, your win chance, and whether calling is worth the price.

| key | action |
| --- | --- |
| `f` | fold |
| `c` or space | check or call |
| `r` | open the raise picker (←/→ adjust, shift for bigger steps, enter to confirm, esc to go back) |
| `a` | all-in |
| `n` or enter | deal the next hand |
| `s` | after you fold, skip to the end of the hand |
| `h` | show or hide the hand history |
| `m` | menu |

**Vimium and other keyboard extensions:** the panel's shadow DOM is closed, so Vimium's `f` hints don't land on the panel's buttons. While the panel has focus, keys go to a hidden text field, so Vimium switches to insert mode and leaves `f`, `c` and `r` to the game. If Vimium's Esc takes focus away, the title bar shows *click to use keys*, and one click on the panel brings it back. In the raise picker, Backspace works as Back, because Vimium uses Esc for itself.

Every action also has a clickable button. Drag the panel by its title bar. `[_]` minimizes it.

## the bots

Each bot has a style (tight, solid, loose, caller or wild) set by the intensity you pick. Hover a seat to see it.

- **Bluffing:** bots continuation-bet when they raised before the flop, semi-bluff their draws, and bluff more on scary boards, when heads-up, or after a missed draw on the river. They also steal the blinds, and sometimes call a bet planning to take the pot away on a later street.
- **Reading you:** bots remember who bets a lot and who has been caught bluffing at showdown. Big bets from a quiet player get respect. Against a habitual bluffer they call much lighter.
- **Trapping:** with a monster hand they sometimes check or just call to let you bluff into them.
- **Mistakes:** now and then a bot misjudges its hand, won't let go of it, or makes a wild overbet.
- **Tilt:** after losing a big pot a bot shows a blinking **TILT** tag and plays looser and sloppier for a few hands.

A bluff that gets caught at showdown is labelled **BLUFF!** on the table.

## files

- `engine.js` — the rules engine, hand evaluator, Monte Carlo equity and bots. It has no dependencies and keeps the whole game in one JSON object.
- `content.js` — the panel UI (Shadow DOM): start screen, table, controls, game-over screen, saving and the bot timer.
- `icons/` — the extension icon, drawn by `python tools/make_icons.py` (needs Pillow).
- `background.js` — handles Alt+X and the toolbar icon, and injects the scripts into tabs opened before the extension loaded.
- `test/engine.test.js` — `node test/engine.test.js`
- `test/harness.html` — runs the panel in a normal page with stubbed `chrome.*` APIs, for UI work without reloading the extension.

The engine is based on [swoshpoke](https://github.com/TheJonathanC/swoshpoke)'s rules. It uses a full five-card kicker evaluator, rules for short all-in raises, and bots that play by equity and style instead of at random.
