# Pawnalty — Devvit Project Rules

These project instructions apply to all work in the `pawnaltycup` repository (`@devvit/web` & `devvit` `0.15.6`).

## 1. Documentation First (Devvit MCP & Official Docs)

- **Always consult the Devvit MCP server (`devvit_search`) before writing or modifying any Reddit/Devvit feature**, trigger, permission, Redis pattern, scheduler job, analytics call, or `devvit.json` field.
- If the `devvit` MCP server is unavailable or missing an answer, fall back only to Reddit's official documentation:
  - `https://developers.reddit.com/docs/`
  - `https://developers.reddit.com/docs/llms.txt`
- **Verify against installed SDK `0.15.6`**: cross-check imports and types against `node_modules/@devvit/*` and version `0.15` docs before editing.
- **Never hallucinate** Devvit APIs, methods, endpoint paths, trigger payloads, client helpers, or `devvit.json` schema properties. If uncertain, check with `devvit_search` first.

## 2. Deprecated APIs to Avoid

- Do **not** reintroduce deprecated Blocks / Devvit Classic APIs (`Devvit.addCustomPostType`, `useWebView`, `useForm`, `devvit.yaml`) or legacy `reddit.submitCustomPost({ splash: ... })` / `preview` blocks.
- Use Devvit Web (`@devvit/web/client`, `@devvit/web/server`, `@devvit/web/shared`) and HTML `post.entrypoints` in `devvit.json` with `requestExpandedMode(event, 'game')`. Do not use the deprecated `inline: true` entrypoint config flag.
- Avoid deprecated Redis helpers (`zrevrange`, `mget`, `mset`, etc.); verify current `0.15.6` `RedisClient` methods in `@devvit/redis` typings.

## 3. Reddit Developer Policy, Privacy & Score-Comment Rules

Follow Reddit's Developer Rules (`devvit_rules`), Developer Terms, and Public Content Policy at all times:

- **Score-sharing comments (`runAs: 'USER'`)**:
  - Require an explicit, manual user click on a clearly labeled button that states the action posts a comment from the user's Reddit account and shows or describes what will be posted.
  - Never merge commenting, posting, or subscribing into gameplay actions, and never gate gameplay or rewards on commenting/subscribing.
  - **Pinned-comment rule**: Score-only comments (without user-written commentary) **must** reply to a single distinguished/pinned prompt comment (`comment.distinguish(true)`) on the post—never post generic score-only strings directly as top-level comments on `t3`. Top-level replies on `t3` are allowed only when the user writes custom commentary.
- **Account, post & comment deletions**:
  - Implement cleanup handlers for Reddit deletion triggers (`onPostDelete`, `onCommentDelete`, `onAccountDelete`) and/or set Redis TTLs (`<= 30 days`) so deleted posts, comments, and `t2_*` accounts / usernames are purged reliably.
- **No scraping, profiling, or unauthorized external calls**:
  - Never request login credentials, scrape Reddit/subreddits outside approved APIs, or access prohibited private user lists (such as a user's subscribed subreddits).
  - Never expose auth tokens, secrets, or `.env` credentials in logs, tests, bundles, commits, or responses.

## 4. Permissions, Platform Limits & Security Validation

- Declare minimum required permissions in `devvit.json` (`redis`, `reddit.asUser`, `triggers`, `scheduler`, etc.) and review policy implications before adding `asUser` scopes (e.g. `SUBMIT_COMMENT`, `SUBSCRIBE_TO_SUBREDDIT`, `SUBMIT_POST`).
- Respect Devvit `0.15` Redis and platform constraints:
  - 40,000 Redis commands/sec/installation, 5 MB request size, no pipelining (`pipeline` is unsupported), 100 MB storage (unpublished) / 5 GB (published), `2 KB` `postData` limit.
  - Bound leaderboard sorted sets / history keys or apply `expire` TTLs, and verify Redis method availability (for example, `hMGet` may be allowlist-restricted per Devvit `0.15` docs—prefer safe alternatives or handle carefully).
- **Server-side validation**:
  - Resolve user identity (`context.userId`, `context.username`) and post/subreddit scope (`context.postId`, `context.subredditName`) strictly on the server—never trust client-sent usernames, user IDs, or client team overrides.
  - Validate competitive score/streak submissions server-side with strict type/range checks, run session/anti-replay tokens or rate limits where appropriate, and idempotent write guards.

## 5. Cross-Platform Compatibility (Android, iOS & Desktop)

- Keep inline launch screens (`splash.html`) fast, scroll-safe (no scroll traps), and readable in both light and dark Reddit themes without requiring pinch-zoom (`>= 44px` tap targets, responsive typography).
- Trigger `requestExpandedMode(event, 'game')` synchronously from an explicit user click/tap handler—never auto-expand on load.
- Bundle all fonts, styles, scripts, and audio locally in `public/` (no external CDNs that break WebView CSP) and verify mobile touch gestures (`pointer`/`touch`), desktop mouse/keyboard controls, WebView audio unlock/mute behavior, and `visibilitychange` pausing.
- Keep `npm test` (`tsc --build`, `biome check --error-on-warnings`, `node --test`, and production esbuild) green before any handoff.
