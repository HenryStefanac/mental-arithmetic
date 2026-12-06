# Mental Arithmetic

Timed arithmetic practice that records every problem you see, how long it took, and every wrong value you typed, then turns that into heatmaps of where you are slow or make mistakes. You can focus practice on those problems. It works with real Zetamac games through a small userscript.

Live site: https://henrystefanac.github.io/mental-arithmetic/

## What it does

- **Practice.** Pick operations, ranges for each number (with "up to n digits" shortcuts), and either a timer or a number of problems. **Zetamac defaults** sets everything to Zetamac's defaults (all four operations, 2–100 + 2–100, 2–12 × 2–100, 120 s). Edit anything afterwards and the pill switches off, keeping the values. Subtraction and division are addition and multiplication in reverse, as on Zetamac.
- **Answers.** As on Zetamac, a correct answer moves on as soon as it's typed. There is no skip. Any backspace records what was in the box as a wrong entry (holding backspace counts once). When time runs out, the current problem is unsolved, anything typed counts as wrong, and the time spent counts.
- **Focus.** Practice problems rated at or below a level (1 = your worst 20% within that operation, 5 = your best 20%) on the speed heatmap, the mistakes heatmap, or either. Problems you haven't done yet always qualify.
- **Progress.**
  - Zetamac average (following the heatmap window and weighting), totals and streaks.
  - Activity calendar.
  - Problem heatmaps.
  - Scores over time for each timed setting, colored by where the game was played, and seconds per problem.
- **Sync.** Signed in with Google, your games are stored in your account and appear on any computer. Without signing in, everything stays in that browser.

### How the heatmaps work

All four operations are shown at once.

- **Every problem.** One cell per exact problem you've done. Rows and columns are the two numbers drawn from the ranges: for subtraction, the number subtracted and the answer; for division, the divisor and the answer.
- **Digit steps.** Your results grouped by ones digits (top row) and tens digits (bottom row): carries and borrows for + and −, multiplier × digit for × and ÷.

Ratings compare only problems you've actually done, within the same operation. Problems you haven't done have no rating and are never guessed. **Window** limits history to the last *n* days. **Weighting** set to EWA fades older attempts with a half-life you choose. The same settings decide which problems Focus practice picks.

## Recording Zetamac games (desktop Chrome)

1. Install **Tampermonkey** from the Chrome Web Store.
2. Open `chrome://extensions`, click **Details** on Tampermonkey, and turn on **Allow User Scripts**. (On older Chrome versions, turn on **Developer mode** at the top right instead.)
3. Open https://henrystefanac.github.io/mental-arithmetic/userscript/zetamac-logger.user.js and click **Install**.
4. Reload the trainer. The Practice page should say **Logger installed**.

Then click **Play Zetamac** (or open Zetamac any way you like) and play normally. When the game ends, the userscript stores it. The next time the trainer tab is in front, the game is added to your history. The userscript only watches the page and never changes the game.

## Firebase setup (one-time, for sign-in and sync)

1. Go to https://console.firebase.google.com, click **Create a project**, name it (for example `mental-arithmetic`), and turn Google Analytics off.
2. **Build → Authentication → Get started → Sign-in method → Google → Enable.** Choose your support email and save.
3. **Authentication → Settings → Authorized domains → Add domain:** `henrystefanac.github.io`
4. **Build → Firestore Database → Create database.** Pick a location near you and choose **production mode**.
5. In Firestore, open the **Rules** tab, replace everything with the contents of [`firestore.rules`](firestore.rules), and click **Publish**.
6. Open **Project settings** (gear icon) → **General** → **Your apps** → the web icon `</>`. Register an app (no Firebase Hosting needed), then copy the `firebaseConfig` object it shows.
7. Paste that object into [`js/config.js`](js/config.js) in place of `null`, then commit and push.

The config values identify the project and are meant to be public. The rules in `firestore.rules` keep the data private: each signed-in person can read and write only their own games. The free Spark plan is far more than one person needs. Each game is a single document, and only new games are downloaded.

## Running locally

No build step. Serve the folder and open it:

```
python -m http.server 8000
```

Then open http://localhost:8000. Sign-in only works on the domains authorized in Firebase. Add `localhost` there to test sign-in locally.

## Deploying a change

Before committing a change to `css/` or `js/`, run `python tools/bump_version.py`. It stamps a new `?v=` on the file links so browsers load the new files instead of cached ones.

## Tests

```
python tests/run_browser_tests.py
```

This runs `tests/unit.html` (generation, the wrong-entry rule, weighting, ratings, focus) and `tests/e2e.html` (plays games in the real page and checks results, progress views and the userscript hand-off) in headless Chrome. `tests/demo.html` fills a browser with two months of made-up games, for looking at the charts. It replaces the signed-out data in the browser you open it in.

## Files

| Path | What it is |
|---|---|
| `index.html`, `css/style.css` | The page |
| `js/gen.js` | Problem generation (Zetamac's model), answers, the wrong-entry rule |
| `js/stats.js` | Weighting, per-problem results, ratings, focus filter, digit summaries |
| `js/charts.js` | Calendar, heatmap grids, line charts |
| `js/store.js` | IndexedDB storage, Firebase sign-in and sync |
| `js/main.js` | Settings, game, results, progress page, userscript bridge |
| `js/config.js` | Firebase config (null until set up) |
| `userscript/zetamac-logger.user.js` | Tampermonkey script that records Zetamac games |
| `firestore.rules` | Database security rules |
| `tools/bump_version.py` | Cache-busting version stamp for deploys |
