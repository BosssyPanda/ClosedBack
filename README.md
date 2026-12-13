# ClosedBack

A browser strategy game about territory and delayed news, for desktop and laptop browsers.
You grow a realm across a historical atlas map of ancient Europe. You see your own marches live, but you hear
late what others do to your land: riders carry the news to your capital, unless a watchtower
sees it happen.

This branch is **Milestone 1, the news prototype**: one Europe test map, the ancient era, you
against tribes and three basic AI countries.

## Play it

- Hosted test build (private to the owner): https://claude.ai/artifact/KNms8Crk1oRUeAXpf8EC1S
- Or run it yourself:

```bash
npm install
npm run dev      # then open the address it prints
```

Controls: drag to move the map, scroll to zoom, click land for actions. The **Send** slider at the
bottom sets how many of your troops march at once (1-100%); keys `1`-`9` set 10-90% and `0` sets
100%. `Space` pauses, `C` jumps to your capital, `F` shows the whole map.
Add `#fast` to the address to run the clock five times faster (for testing).

## Multiplayer (2-8 players)

One player chooses **Play with friends**, makes a game and shares its 5-letter code (or the invite
link). Friends join with the code, the host picks the map, how many players and whether the map's
AI countries play too, and starts. Everyone gets 30 seconds to pick a start (the server picks for
anyone who doesn't). Starting spots are public, like the great powers; after that the same fog and
riders apply to everyone. There is no pause.

If someone's connection drops, they rejoin by reopening the page in the same tab (the seat is kept
per browser tab, so two windows on one computer are two players). After 30 seconds offline the
basic AI holds their realm, using only that realm's own news, until they return.

Run it locally:

```bash
npm install
npm run build && npm run server   # game + server on http://localhost:8787
# or, while working on the screen: npm run server in one terminal, npm run dev in another
```

The server (`server/`) is the only place the true map exists. Every tick each player receives a view
built from **their own** knowledge only (`viewFor` in `src/game/session.ts`), so a browser never
receives land or news its player isn't allowed to know. Settings: `PORT`, `STATIC_DIR`,
`ALLOWED_ORIGINS`, `MAX_ROOMS`. `Dockerfile` builds a server image for any container host.

### Putting it online (Railway free plan)

The repository's `Dockerfile` is all Railway needs; it builds the game and the server and starts
`node dist-server/index.js`, which listens on Railway's `PORT`.

1. Sign up at railway.com with GitHub. New accounts start on a trial (30 days or $5, whichever comes
   first). When it ends the server stops: switch to the **Free** plan on the Plans page (no card,
   $5 of usage every month) and redeploy.
2. **New Project → Deploy from GitHub repo**, allow Railway's GitHub app for this repository, pick it.
3. In the new service: **Settings → Source → Branch**: the branch to run (until the multiplayer PR is
   merged: `claude/project-thread-qph6x6`). Every push to it redeploys.
4. **Settings → Networking → Generate Domain**. If it asks for a port, take the one it suggests: Railway
   sets `PORT` for the server and the domain must point at that same port.
5. Optional: **Settings → Deploy → Healthcheck Path** `/healthz`.

Open the generated `https://….up.railway.app` address: that page is the game, solo and multiplayer.
The server sleeps after a few minutes with nobody connected and wakes on the next visit.

## How the news works

| You learn about... | How | Delay |
| --- | --- | --- |
| Land near your capital or a watchtower | Live sight (dashed circles) | None |
| Your own marches | You lead them, so you see them, plus 2 tiles around | None |
| Enemies taking your land anywhere else | A rider sets off after 1 s and rides to your capital at 6 tiles/s | Grows with distance |
| Everything else | Only what riders, towers and your marches showed you | Shown faded, with its age |

Troop and gold counters are always live. AI countries follow the same rules and decide only from
what they know. Tribes look only at the land right next to them.

## Code layout

| Path | What it is |
| --- | --- |
| `src/game/` | The rules, in plain TypeScript with no browser code. Runs in a Web Worker for solo, and can run on a server for multiplayer later. |
| `src/game/protocol.ts` | The only messages between screen and rules. The screen receives just what that player may know. |
| `src/game/knowledge.ts`, `view.ts` | What each player believes, and the view built from it (never from the true map). |
| `src/game/ai.ts` | Basic country AI and tribe AI. |
| `src/game/config.ts` | Every tunable number. |
| `server/` | Multiplayer game server: rooms and lobby (`room.ts`, `lobby.ts`), input checks (`validate.ts`), HTTP + WebSocket (`index.ts`). |
| `src/net/` | What browser and server say to each other (`protocol.ts`) and the binary packing of views (`codec.ts`). |
| `src/client/net.ts`, `lobby.ts` | The browser's connection to the server (reconnects by itself) and the Play with friends screens. |
| `src/client/` | Canvas renderer (territory, glowing borders, mist, curved names, minimap), base map with hill shading (`basemap.ts`), the atlas colours (`palette.ts`), screen state. |
| `src/fonts/` | Cinzel and Alegreya Sans, bundled so the game needs no font service (SIL Open Font License, texts alongside). |
| `src/main.ts`, `index.html`, `src/style.css` | Top bar, click menus, sliding news cards and news log, minimap, troop slider. |
| `scripts/build-map.mjs` | Builds `src/map/europe.json` from Natural Earth (public domain) land and lakes. |
| `scripts/build-relief.py` | Builds `src/map/relief.png`, the heights used for hill shading. |
| `tests/` | Rules tests (Vitest). |

## Tests

```bash
npm test
```

`tests/multiplayer/` plays 3-player matches through the real server code with bots that see only
what they are sent, and checks every tile of every message: it must be true for the moment it
describes, and the player must have had a reason to know it (their live sight, their own march, a
rider that just reached them, or the public starts). It also checks reconnects, the AI takeover,
the lobby rules, junk and oversized input, and two real WebSocket tabs. A planted leak is caught.

They check that an attack outside live sight reaches the screen only when its rider arrives,
with the right age; that over a 10 minute match the screen never receives land it may not know;
that live sight matches your capital and towers; that the AI decides from its own knowledge
only; and that a 20 minute match keeps its books straight.

## Rebuilding the map

```bash
mkdir -p /tmp/ne && cd /tmp/ne
curl -O https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_land.geojson
curl -O https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_lakes.geojson
cd - && npm run map -- /tmp/ne
```

## Rebuilding the hill shading

`src/map/relief.png` holds heights for the map, cut from the world height image in the
MIT-licensed [three-globe](https://www.npmjs.com/package/three-globe) package. It needs Python 3
with Pillow and NumPy.

```bash
mkdir -p /tmp/tg && cd /tmp/tg && npm pack three-globe && tar xzf three-globe-*.tgz
cd - && python3 scripts/build-relief.py /tmp/tg/package/example/img/earth-topology.png
```
