# Pawnalty — a daily penalty shootout for your subreddit

Pawnalty is a swipe-to-shoot penalty game played inside a Reddit post. Pick a subreddit as your team, score as many penalties in a row as you can, and every goal adds to your community's total. One miss ends the run. There's a new match, a new twist and a new post every day.

Who it's for: any redditor who wants a 2-minute daily game, and communities that want to beat other communities.

## How to play
1. Open today's Pawnalty post and tap Play.
2. Log in and pick your team: any subreddit, searched by name. You can change it once every 24 hours.
3. Swipe up from the ball to shoot. Swipe direction aims, and a curved swipe bends the ball.
4. The keeper gets faster with every goal. Keep scoring until you miss.
5. Your goals count for your team straight away, even if you quit mid-run.
Logged out? You can still play a warm-up, then log in to play for your team.

## Features
- Daily league, Winter Cup · Season 1: every day, teams are matched by yesterday's goals and play a 24-hour match decided by everyone's kicks. 7-day seasons, a champion and a Hall of Fame. Teams without an opponent play the Ghost.
- Weekday twists: Mon Twin Keepers, Tue Wind, Wed Tiny Net, Thu Turbo, Fri Ghost, Sat Corners Only, Sun Golden Ball.
- Streaks and rewards: daily play streak with a weekly freeze, revives earned by streak days, lifetime rings, stars for weekly titles, Golden Boot, MVP and Player of the Day.
- Tomorrow card: tomorrow's twist, your projected match, your streak and a countdown to the next match day.
- Predictions: back your team with free Fan Points and see how the community splits. Fan Points are earned by playing, can't be bought, and have no cash value.
- Shootout Builder: design a keeper, goal, ball and rules, test it, and post it as a challenge. Others can play it, remix it, or load it with a PWN- share code.
- Reddit-native: a new post each day with a pinned recap (results, rivalries, top players, daily question). Sharing your score posts a comment as you, only when you tap Share, as a reply under the sticky "Share your goals" comment.

## For moderators
- Install the app. A new daily post and recap are created automatically at 00:00 UTC.
- Subreddit menu: "[Pawnalty] New Match Post" creates a post manually. Mod tools let you run matchmaking, end a season, backfill a recap, or promote a Shootout as tomorrow's twist.
- Data: user data expires after 30 days, and deleted posts and comments are removed from storage.

## Tech
Devvit Web (TypeScript, HTML5 Canvas, DOM UI), Redis, Realtime, Scheduler. All art is original and drawn in code.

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
