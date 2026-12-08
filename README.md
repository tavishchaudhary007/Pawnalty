# Pawnalty (Devvit Web)

A sudden-death penalty shootout game built for Reddit posts with **Devvit Web** (TypeScript + HTML5 Canvas client, Node.js server endpoints, and Redis storage). Works on mobile touchscreens and desktop inside Reddit posts.

## Features

- **Original Flat-2D Cartoon Art & Flow**:
  - **Launch Banner (`public/splash.html`, `src/client/splash.ts`)**: Mint-to-yellow gradient, blurred bokeh crowd, sweeping diagonal light streaks, twinkling 4-point sparkles, animated letter-by-letter `"Pawnalty"` logo, horizontally diving blue-grey hound keeper in a teal-and-white kit, and gold trophy.
  - **Game Menu Modal (`public/game.html`, `src/client/game.ts`)**: Blurred crowd header behind diamond net with cropped tilted ball, peeking angry dog keeper, royal blue (`#2a3fbf`) panel, **Results | Play | Standings** tabs, diagonal-split match cards with round subreddit crests, and full standings.
  - **Join Your Subreddit**: Dark green pitch with faint goal & stadium lights, two 150px crest tiles, sparkle burst on tap, `"Joining [Subreddit] fans…"`, and top yellow progress bar.
  - **Play Screen (`src/client/game/engine.ts`)**: Flat `#3a9d3f` pitch with diagonal mowing stripes, perspective grid goal with side netting, forced-perspective ball with team-color charging ring and drag streak, live short-form bottom HUD, net bulge & scored ball dots, and card jitter.
  - **6 Original Dog Keeper Breeds (`src/client/game/dogs.ts`)**: Hound (default), bulldog, dachshund, husky, pug, and corgi—each with distinct silhouettes, sway speed, dive reach, and escalating reactions (shocked `1–3`, grimace/shout/sweat `4–9`, crying `10+`, full wail `25+`, save taunt `<10`).
  - **Save Flash & Game Over**: Deep `#2b3a9e` navy tint, white starburst, defending crest confetti, huge run numeral, keeper ending animations, `Total goals` & `Best game` columns, joined `"Play again"` + Share button posting `"⚽ 14 in a row for r/memes! Can you beat me?"`, and `+N` badge over full comma-separated totals.
- **Web Audio Sound Effects (`src/client/game/audio.ts`)**: Referee whistle, kick thud, net swish, crowd cheer & `"ohh"`, barks, laughing taunt bark, and crying whimpers/sniffles, controlled by the speaker mute icon.
- **Community Subreddits & Redis Backend (`src/server/db.ts`, `src/server/server.ts`)**:
  - Post creators configure 4 rival subreddits (`r/memes`, `r/gaming`, `r/aww`, `r/AskReddit` by default) via the `[Pawnalty] New Match Post` menu form.
  - `POST /api/score` validates integer streaks `1..499`, uses `context.username` strictly, adds to subreddit & player totals, and updates Top 10 best streaks.

---

## Windows Setup & Running Playtest

### 1. Prerequisites on Windows

1. **Install Node.js 24+** (includes `npm`):
   - Download the Windows `.msi` installer from [nodejs.org](https://nodejs.org/) or install via winget in PowerShell:

     ```powershell
     winget install OpenJS.NodeJS.LTS
     ```

   - Verify in a new PowerShell window:

     ```powershell
     node -v   # Should be v24.x or newer
     npm -v
     ```

2. **If PowerShell blocks `npm` or `npx` scripts** (`running scripts is disabled on this system`):

   ```powershell
   Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
   ```

3. **Create a Reddit Developer account**:
   - Visit [developers.reddit.com](https://developers.reddit.com/) while logged into Reddit and accept the Developer Terms if you haven't already.

### 2. Install Dependencies & Verify Locally

From the project root:

```powershell
npm install
npm test
```

`npm test` runs TypeScript type-checking (`tsc --build`), Biome lint/format checks, all unit tests (`node --test`), and the esbuild client + server production build.

### 3. Log In & Register Your App Slug with Devvit

1. Authenticate the Devvit CLI with your Reddit account:

   ```powershell
   npx devvit login
   ```

2. Register a unique app slug under your Reddit Developer account (`devvit.json` uses `"pawnalty"` by default; `--force` assigns your own unique app name in `devvit.json` without modifying your source files):

   ```powershell
   npx devvit init --force
   ```

### 4. Run Live Playtest on Reddit

```powershell
npm run playtest
```

_(Or specify your test subreddit directly: `npx devvit playtest r/your_test_subreddit`.)_

Devvit will:

1. Start the cross-platform watcher (`node scripts/watch.mjs`) to rebuild `public/*.js` and `dist/server/index.js` on changes.
2. Upload your app and install it onto your private test subreddit.
3. Print the Reddit URL in the terminal. Open it in your browser or Reddit mobile app, create or open the Pawnalty post (or use the subreddit `...` menu → **[Pawnalty] New Match Post** to customize the 4 subreddits), tap the Launch Banner, join a subreddit, and play!

### 5. Optional Local Browser Preview (No Devvit Login Needed)

To preview and play the game directly on your PC at `http://127.0.0.1:4176/?w=397&h=459` with an in-memory leaderboard:

```powershell
npm run preview
```

---

## Project Structure

```text
├── devvit.json                 # Devvit Web app manifest, permissions, menu, forms & entrypoints
├── package.json                # Build, lint, test & Devvit CLI scripts
├── public/
│   ├── fonts/                  # Local Fredoka & Nunito WOFF2 fonts (offline/CSP-safe)
│   ├── splash.html             # Screen 1 (inline post card): animated Launch Banner
│   ├── game.html               # Game Menu, Join Your Team, Play Screen & Game Over
│   └── styles.css              # Doodle-inspired flat 2D responsive styles
├── scripts/
│   ├── clean.mjs               # Cross-platform build cleanup (Windows/macOS/Linux)
│   └── watch.mjs               # Cross-platform esbuild client+server watcher for playtest
└── src/
    ├── shared/
    │   └── api.ts              # Shared types, breeds, crests, validation, formatters
    ├── server/
    │   ├── index.ts            # Devvit Node server entrypoint
    │   ├── server.ts           # API routes & Reddit menu/form/install handlers
    │   ├── db.ts               # Redis persistence per post
    │   └── server.test.ts      # Server endpoint & Redis unit tests
    └── client/
        ├── splash.ts           # Animated Canvas Launch Banner controller
        ├── game.ts             # Menu, Join Your Team, Play & Game Over state machine
        ├── fetch.ts            # Typed client API helpers
        ├── ui/leaderboard.ts   # Match cards, Standings rows & Top 10 renderer
        └── game/
            ├── crests.ts       # Original round team crests & sparkle primitives
            ├── dogs.ts         # 6 original dog keeper breeds & facial/pose animations
            ├── engine.ts       # 60fps Canvas pitch, diamond net, save flash & Game Over
            ├── difficulty.ts   # Keeper difficulty tiers (1-10, 11-24, 25+) & swipe parser
            ├── audio.ts        # Web Audio API procedural sound effects
            └── difficulty.test.ts
```

---

## Useful Commands

| Command            | Description                                                       |
| :----------------- | :---------------------------------------------------------------- |
| `npm run playtest` | Watch changes & live-reload on your Reddit playtest subreddit     |
| `npm run preview`  | Run local browser preview at `http://127.0.0.1:4176/?w=397&h=459` |
| `npm run build`    | Bundle minified client (`public/`) and server (`dist/server/`)    |
| `npm test`         | Run TypeScript check, Biome linter, Node unit tests, and build    |
| `npm run format`   | Auto-format and fix Biome lint issues                             |
| `npm run clean`    | Remove generated `dist/` and `public/*.js*` bundles               |
| `npm run publish`  | Clean, build, and submit app for Reddit review                    |

Devvit Journeys wired: App.Ready, Start on first kick, Progress per shot, Interactions for share/builder/league, End with score. Data appears after app review.
