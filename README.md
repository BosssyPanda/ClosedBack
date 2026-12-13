# ClosedBack

A browser strategy game about territory and delayed news, for desktop and laptop browsers.
You grow a realm across a map of ancient Europe. You see your own marches live, but you hear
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
100%. `Space` pauses, `C` jumps to your capital, `F` shows the whole map. The **Style** button
(or the start screen) switches between three colour styles: Modern map, Storybook and Night glow.
Your choice is remembered in the browser.
Add `#fast` to the address to run the clock five times faster (for testing).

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
| `src/client/` | Canvas renderer, base map, colour styles (`palette.ts`), screen state. |
| `src/main.ts`, `index.html`, `src/style.css` | Panels, click menus, news feed. |
| `scripts/build-map.mjs` | Builds `src/map/europe.json` from Natural Earth (public domain) land and lakes. |
| `tests/` | Rules tests (Vitest). |

## Tests

```bash
npm test
```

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
