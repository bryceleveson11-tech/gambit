# Gambit

**Live web app:** https://bryceleveson11-tech.github.io/gambit/

**GitHub:** https://github.com/bryceleveson11-tech/gambit

A chess training room: an adaptive bot, live move verdicts, three puzzle modes,
and a full game review. The public web app runs entirely from GitHub Pages —
including Stockfish, which runs as WebAssembly inside the browser. There is also
a local Node build and a native macOS app.

The public app needs no account, server, or installation. Player data stays in
the browser. Every browser/device gets its own independent profile, rating,
games, puzzle progress, custom pieces, loadouts and photos — personal progress
is never uploaded or synced between devices.

## What is inside

### Play

- **A Deltarune cast.** The adaptive ladder is themed around in-game Deltarune
  characters: Ralsei, Lancer, Susie, Flowery, The Roaring Knight and
  Kaizo Knight. Their official in-game sprites carry the difficulty from gentle
  sparring to the full-strength engine.
- **Chess.com presentation.** The board uses the Neo piece set with the official green board theme, and every
  classification uses the familiar chess.com move icons (Brilliant, Great,
  Best, Excellent, Good, Book, Forced, Inaccuracy, Mistake, Miss and Blunder).
  Piece movement, capture, castling, check and promotion sounds come from
  Chess.com’s default sound set; puzzle, Brilliant-feedback, UI and result cues
  use Gambit’s original sound design.
- **Brilliant chance.** Starts like a normal game. The bot actively plays to
  create sound brilliant sacrifices for you, without announcing when. Spot the
  chance, find the brilliant move, and convert the win. Bot move grades and the
  evaluation bar stay hidden during play so the invitation is not spoiled; they
  appear in the review. These practice games are unrated and never change your
  bot rating.
- **Verdicts on the piece.** The classification badge lands directly on the
  square of the piece that just moved. This also works while stepping through a
  game review and while solving puzzles.
- **Adaptive bot.** It starts near your rating, re-tunes every six of your moves when a game is lopsided, and updates your rating after a reviewed result.
- **Live move verdicts.** Each move is compared with Stockfish and classified as Brilliant, Great, Best, Excellent, Good, Inaccuracy, Mistake, Miss, or Blunder. Both sides get icons in the move list.
- **A coach, not a black box.** Every verdict includes the engine’s line and a plain-language explanation. Hints draw the engine’s candidate arrow on the board.
- **Game review.** Accuracy and grade for both players, an evaluation graph, quality counts, the turning points, coach takeaways, PGN export, and move-by-move replay. Existing games can be **re-analysed at depth 16** from the review header.
- **Clocks, captured-piece tray beside each player name, promotion, drag or click moves, official Chess.com sounds, and an in-progress navigation guard.**
- **Recent wins and the brilliant board.** The home screen lists your recent
  wins against each bot. It also shows brilliant moves shared by other people
  playing Gambit; only the display name, opponent and move notation are posted,
  and sharing can be turned off in settings. Imported games never enter that
  board.

### Custom loadouts

- Open **Custom** in the sidebar to build any starting position with the standard pieces or your own inventions.
- The board editor supports placing individual pieces, clearing squares, quick presets, and saving/loading loadouts.
- Kings are optional. A side with a king can win by checkmate; a side without one is never in check and loses when its last piece is captured. Loadouts need at least one piece per side and cannot start with the other side already in check.
- If the starting position is already checkmate, the editor highlights the checking piece(s), asks whether to remove them, and then lets you continue editing.
- Create custom pieces with two uploaded sprites (light and dark), a paintable attack pattern, an optional jump-over-pieces rule, a bot value, and an optional pawn-promotion toggle.
- Sprites larger than the 192 px tile are shrunk automatically. Small sprites can be enlarged to fill the tile. A **Remove background** option flood-fills a solid background colour from the edges and makes it transparent.
- Custom matches use a small local custom-rules engine: no castling, no en passant, and no Stockfish review or rating changes. Pawns promote to a queen or any custom piece with its pawn-promotion option enabled; Gambit asks which piece to choose.

### Photos

- A player Brilliant move keeps its board badge visible for about ten seconds so you can take a screenshot.
- Every Brilliant move is also captured automatically as a clean 900 × 900 board photo.
- Press **P** on any play, custom, puzzle or review board to save a photo manually.
- Photos live in the sidebar under **Custom**; the collection supports viewing, downloading, deleting individual photos, and clearing all.

### Puzzles — unlimited

- **Tactics.** A starter set of curated multi-move puzzles, then fresh live positions from the Lichess puzzle feed. Wrong attempts are analysed, recorded, and explained; retry until you find the line.
- **Mate in 1–3.** Endless mate-in-one/two/three puzzles, filtered from the live feed.
- **Brilliant.** Endless sacrifice positions. Every live candidate is checked with Stockfish before it is offered: the first move must be a sound sacrifice and a top engine choice. The key move is marked Brilliant and the forced finish is replayed.
- On completion, the report lists **why every earlier attempt failed**, the engine refutation, the correct solution, and the pattern to remember.
- New live puzzles need an internet connection. If the Lichess feed is unavailable, Gambit falls back to another puzzle from its local starter library.

### Import a game

- **Upload a PGN** exported from Chess.com (open the game → Share → PGN, or download the PGN file).
- **Or load a public game by Chess.com username + month** in the Mac app.
- Choose which side you played, pick an analysis depth (deep reviews default to depth 14; maximum is 16), and let Stockfish review every move. The GitHub Pages build uses the in-browser engine and defaults to depth 10.
- Imported reviews use the same classifications, on-board icons, accuracy report, evaluation graph and takeaways as bot games.
- Imported games **do not change your bot rating**, and there is no daily review limit.

### Progress

- Rating journey, result record, accuracy trend, move-quality patterns, puzzle set progress, and a suggested next training block.

### Where data lives

All player data — profile and rating, saved games, puzzle progress, custom
pieces, loadouts and photos — is stored in the browser's local storage on that
device. There are no accounts and no server-side profiles. Opening Gambit on a
second device or in another browser starts a separate, empty training profile;
clearing site data removes that device's data permanently.

The one exception is the optional public brilliant-moves board: when sharing is
enabled, Gambit posts only your display name, opponent bot and move notation to
a public `ntfy.sh` topic. It never posts saved games, ratings, PGNs or puzzle
data. You can turn sharing off under **Player settings**.

## Run it

```bash
cd gambit
npm start
# → http://127.0.0.1:4174
```

No `npm install` is required. The browser app and server have no npm runtime dependencies.

### Public web version

**https://bryceleveson11-tech.github.io/gambit/**

GitHub Pages serves the complete client from `docs/`. Stockfish 19 Lite runs as
WebAssembly in a Web Worker, so bot games, move grading and game review work
without a backend. Live puzzles come directly from the Lichess API.

The public build differs from the local Node server in two places:

- Chess.com archive lookup is unavailable; PGN upload still works.
- Analysis runs in the browser, so deep reviews are slower and import defaults
  to depth 10. The Mac app keeps the native Stockfish binary and the archive
  lookup.

To rebuild the checked-in Pages site after changing `public/`:

```bash
npm run build:pages
git add docs && git commit -m "Rebuild GitHub Pages app" && git push
```

GitHub Pages is configured to publish from `main` → `/docs`.

The repository also includes `Dockerfile` and `render.yaml` for running the
original Node service on any container host. That version keeps the Chess.com
archive endpoint and native Stockfish. It is optional; the public app does not
depend on it.

### Desktop app

`~/Desktop/Gambit.app` is a native macOS app built with Swift and WKWebView.
Double-click it whenever you want to play: if the local server is not already
running, the app starts it, waits for health, and embeds Gambit in its own
window. No Chrome installation or browser window is involved. The app owns the
server it starts and stops it when it quits. You can drag it to the Dock as
well.

- App data: WebKit's persistent store under `~/Library/WebKit/local.gambit.native`
- Server log: `~/Library/Application Support/Gambit/server.log`
- Existing Chrome-app data is imported automatically on first launch from
  `~/Library/Application Support/Gambit/localStorage-migration.json`

Rebuild the app after changing the native shell:

```bash
cd gambit
./desktop/build-app.sh
```

The Swift source is `desktop/GambitApp.swift`; the app icon is
`desktop/AppIcon.icns`. If you move the project folder, update `appDirectory` in
`desktop/GambitApp.swift` and rebuild.

### Engine

The GitHub Pages build loads `public/vendor/stockfish/stockfish-19-lite-single.js`
and its WASM binary in a Web Worker. The Mac app and local server use a native
Stockfish binary, found in this order:

1. `STOCKFISH_PATH`
2. `bin/stockfish/stockfish-macos-m1-apple-silicon`
3. its sibling `../brilliant-radar/bin/stockfish/...` (the workspace convenience link)
4. Homebrew or `PATH`

To use another binary or platform:

```bash
STOCKFISH_PATH=/absolute/path/to/stockfish npm start
```

The server starts one Stockfish process and queues all analysis and bot searches through it. Engine evaluations are cached in `cache/evals.json` (ignored by git).

## How the adaptive piece works

The app keeps a local rating and recent session data in `localStorage`. When a game ends it combines the result with accuracy to update your rating, and the next bot starts at that new level. During a game, if your recent evaluation loss is much lower or higher than expected, the bot's strength is nudged within a ±200 range. The adjustment is announced in the coach feed.

This is a training approximation, not chess.com’s proprietary rating system.

## How move classification works

`classifyMove` compares the engine’s best evaluation before a move with the valuation after the move, then watches for tactical context (only move, sound sacrifice, forced mate, etc.). Brilliant requires a static sacrifice of at least a pawn, a nearly-best engine choice, and a position that still holds up; the tolerance is wider for newer players, matching the shape of Chess.com’s public Brilliant definition. Missing a forced mate is labelled Miss. The exact thresholds live in `public/js/classify.js` and are intentionally easy to tune.

Chess.com’s actual Game Review classifier and expected-points model are proprietary, so Gambit cannot use the exact Chess.com code. This is a local Stockfish approximation; use **Re-analyze** at depth 16 for the closest local result.

Accuracy uses the familiar win-probability accuracy curve over the engine’s win-percentage loss. It is a useful practice metric, not an official chess.com number.

## Architecture

```text
server.mjs                  Node HTTP server + Stockfish process manager + eval cache
public/
  index.html                App shell
  css/styles.css            Responsive visual system
  js/app.js                 Router, shell, onboarding and settings
  js/import-game.js         PGN / Chess.com archive import + local analysis pipeline
  js/board.js               Accessible-ish chessboard component (click + drag + promotion)
  js/classify.js            Move classification and explanation copy
  js/engine-client.js       Browser API client with caching
  js/review.js              Game report calculations and coaching takeaways
  js/custom-engine.js       Custom board rules, arbitrary piece patterns, validation
  js/views/custom.js        Loadout editor, custom-piece creator and custom match
  js/photos.js              Board-photo renderer and photo collection storage
  js/views/photos.js        Photos gallery
  js/store.js               localStorage profile, games, puzzles and ratings
  js/ui.js                  Avatars, modals, toasts, sparklines
  js/browser-engine.js      Stockfish WASM adapter used by the static build
  js/community.js           Optional public brilliant-move board
  js/views/                 Home, Play, Puzzles, Review, Progress
  bots/                     In-game Deltarune sprites for the bot cast
  vendor/stockfish/         Stockfish 19 Lite JS + WASM (GPLv3)
  scripts/build-pages.mjs   Builds the static GitHub Pages app into docs/
  desktop/GambitApp.swift   Native macOS shell (WKWebView + server lifecycle)
  desktop/build-app.sh      Builds ~/Desktop/Gambit.app
  docs/                     Checked-in GitHub Pages build
  Dockerfile                 Optional Node + Stockfish deployment image
  render.yaml                Optional Render web-service blueprint
  data/puzzles.json         Curated puzzle library
  pieces/neo/               Chess.com Neo piece set
  icons/quality/            Chess.com move classification icons
  boards/                   Chess.com default green board texture
  sounds/chesscom/          Chess.com piece-movement sounds
  icons/gambit-app-icon.png Desktop / PWA app icon
  vendor/chess.js           chess.js 1.4.0 ESM build
```

Local Node API (the GitHub Pages build uses `browser-engine.js` instead):

- `GET /api/status` — engine readiness/queue.
- `GET /api/puzzle/next?mode=regular|mate|brilliant&rating=...` — a fresh Lichess puzzle, with brilliant candidates engine-validated.
- `GET /api/chesscom/games?username=...&year=...&month=...` — public Chess.com game archive for the import screen.
- `POST /api/analyze` — `{ fen, depth, multipv }` → Stockfish lines.
- `POST /api/bot-move` — `{ fen, elo }` → a strength-calibrated move.
- `POST /api/brilliant-chance` — `{ fen, elo, playerRating }` → a bot move that creates a verified brilliant sacrifice opportunity, or `setup: false` when the position has none.

## Attribution

- **Stockfish** — GPLv3. The Mac app calls a local Stockfish binary; the public
  web app bundles Stockfish.js 19 Lite (see `public/vendor/stockfish/`). Upstream:
  https://stockfishchess.org and https://github.com/nmrugg/stockfish.js.
- **chess.js** — BSD-2-Clause, https://github.com/jhlywa/chess.js.
- **Deltarune bot portraits** — in-game sprites sourced from the Deltarune Wiki;
  see `public/bots/README.md`. Deltarune belongs to Toby Fox; this project is an
  unofficial fan project. The Kaizo Knight portrait is extracted from the
  Kaizo Knight mod's own game files on this Mac; Kaizo Knight is a Deltarune
  difficulty mod by EnderCat8.
- **Community board** — hosted on the public `ntfy.sh` service; no account is
  required to read or post. Sharing can be disabled in settings.
- **Puzzles** — selected positions adapted from the Lichess open puzzle database (CC0). Brilliant labels are a local heuristic inspired by chess.com, not official chess.com classifications.
- **Board pieces, board texture, piece sounds and move classification icons** —
  the Neo piece set, default green board texture, piece-movement sounds and
  move classification iconography from Chess.com, bundled locally so this
  personal training app works offline. Chess.com and its marks belong to Chess.com; this
  project is not affiliated with or endorsed by Chess.com.