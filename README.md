# Minecraft Survival Bot (Railway Ready)

## Files Included
- `Procfile` — Starts the bot (`web: node bot.js`) on Railway
- `bot.js` — Autonomous survival bot (Phase 1 wood -> stone -> iron, God Mode detection, active drop claiming, 10-minute auto-clean with flint & steel junk burning, Minecraft 26.3+/26.4 `tick_end` fix)
- `hud.js` — Live AMOLED web dashboard (inventory, active effects, HP/food/XYZ, recent activity)
- `package.json` — Node.js 20+ config and dependencies
- `.env.example` — Reference environment variables

## Deploy on Railway
1. Unzip this folder and push it to a GitHub repo (or run `railway up` inside the unzipped folder).
2. In Railway, go to **Variables** and set:
   - `MC_HOST` = `cuddleneed.aternos.me` (or your active `*.aternos.host` DynIP)
   - `MC_PORT` = `48623`
   - `MC_USERNAME` = `MyBot`
   - `MC_VERSION` = `26.1`
   - `RECONNECT_MS` = `20000`
   - `COMBAT_RANGE` = `4` (only fight hostile mobs within 4 blocks)
3. Optional: Go to **Settings -> Networking -> Generate Domain** to open the live web HUD in your browser.

## In-Game Chat Commands
- `!pause` / `!resume` — Pause or resume the bot
- `!clean` — Clean/burn unwanted items immediately
- `!come` — Walk to your position
- `!stage` — Show current stage, HP, and food
- `!inv` — List inventory items in chat
