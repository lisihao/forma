# 《把昨晚赢的星灯藏起来》 · Star Lantern Hide-and-Seek

Thin playable loop connecting reusable R10 spatial queries (`src/world-spatial/`), single-identity keepsake placement (`window_keepsake` / `window_hook`), live room editing, and offline `file://` replay and remix inside `#co-built-home`.

## How to Play

1. Open the exported offline HTML (for example `deliverables/Habitat-StarLantern-HideSeek/StarLantern-HideSeek.html` or `~/Downloads/Forma-StarLantern-HideSeek-Playable.html`) directly in Chrome/Safari with no server or network, **or** open `habitat.html#co-built-home` with a window keepsake hung on `window_hook` (via the real Star Ferry reward loop or World IR Remix).
2. Click **藏星灯** (`#home-hide`). Keep or edit the constraint text (default: `坐着看不见、三步内能找到、不重复上次位置`) or toggle the chips (`坐着看不见`, `不重复上次`, `≤ 1/2/3/4 步`).
3. Click **请林岚藏好** (`#hide-seek-start`). R10 evaluates all declared `keepsakeSlots` against live occupancy, `seated` eye occlusion (9-point sample), discrete walkable graph reachability, and the previous spot exclusion.
4. Walk along the declared neighbor station buttons (each labeled with its hop count from the reading chair, including standing up). The drawer reports live R10 sightline visibility (`x/9` rays + blocker IDs).
5. When visible, click the **3D star lantern directly in the room** (`widgetAction('window_hook', 'find')`) or click **找到并挂回窗边** (`#hide-seek-found`). The exact same `window_keepsake` returns to `window_hook` with its `window-night` glow rule intact.
6. Start Round 2 to confirm R10 avoids the previous hiding spot, test **取消放回** or **撤销**, tighten the budget to `≤ 1 步` to inspect honest `infeasible` counts + minimal relaxation (`放宽至 2 步并重试`), or move `desk_book` to `window_shelf` in **实体与查询** and recompute to watch `desk_book_slot` enter the candidate list live.

## Architecture Notes

- **Single identity (`window_keepsake`)**: `home_console.config.entities.keepsakeSpot` and `lastKeepsakeSpot` (in [home-registry.ts](../../src/world-query/home-registry.ts)) move the exact same Three.js group inside [plugins/widget-keepsake/index.ts](../../plugins/widget-keepsake/index.ts) and project `window_keepsake` to the active slot surface while clearing `window_hook.state.occupied`. No second lantern is spawned.
- **Pure R10 coordinator**: [src/world-spatial/hide-seek.ts](../../src/world-spatial/hide-seek.ts) exposes `parseHideConstraint`, `planHideKeepsake`, `observeKeepsakeFromStation`, and `occlusionSummary`.
- **Atomic reversible transitions**: [src/habitat/home-runtime.ts](../../src/habitat/home-runtime.ts) adds `hideKeepsake` and `revealKeepsake`, keeping `window-night` intact and preserving `keepsakeSpot`/`lastKeepsakeSpot` across unrelated entity moves in [home-room.ts](../../src/habitat/home-room.ts).
- **Compact drawer**: [src/habitat/hide-seek-panel.ts](../../src/habitat/hide-seek-panel.ts) and [hide-seek-panel.css](../../src/habitat/hide-seek-panel.css) provide `>= 44px` controls, opaque drawer background, explicit discrete-hop wording, and last-edit-wins syncing between `#hide-seek-prompt`, the two toggle chips, and `#hide-seek-steps` (changing controls without editing the default prompt never gets overwritten on submit; typing text immediately updates the controls).
- **Non-occluded mode**: When `hiddenFromSeated` is disabled, `planHideKeepsake` in [src/world-spatial/hide-seek.ts](../../src/world-spatial/hide-seek.ts) skips `visible-from-origin` rejection while preserving occupancy, support, exclusion, discrete hop limits, and minimal `maxSteps` relaxations.

## Measured Verification (Desktop Chrome 159.0.8154.113)

Command: `node tools/star-lantern-hide-check.mjs` and `node tools/star-lantern-hide-check.mjs --ci` (both `errors: []`, `22/22` `world-spatial*.test.ts` passed).

| Check | Result |
|---|---|
| Exported playable HTML | `14,969,292 B` (SHA-256 `464b71cafc53ad399eb00f255f0b44d3e0b721895ef1d8b281dbc513ab1d743d`) |
| Last-edit-wins controls (default prompt untouched) | Dropdown `1` stays `1` → `infeasible` → relax `2` (`desk_right`); `#hide-seek-exclude-toggle` OFF allows `desk_right` again; `#hide-seek-hidden-toggle` OFF at `1` step removes `visible-from-origin` rejection and relaxes to `2` (`desk_right`); manual text edit overrides prior controls (`'1步'` → `infeasible`, `'三步'` → `desk_front`) |
| Round 1 hide (default untouched offline / dropdown `3` online) | `desk_right`, `0/9` blocked by `home_console`, discoverable at `desk_corner` (2 hops / `2.27 m`), single keepsake |
| Round 2 hide (no repeat) + direct 3D pick | `desk_front` (3 hops), picked directly at `(719.68, 354.77)`, restored with `window-night` intact |
| Infeasible `≤ 1 步` (fresh room, `lastSpot` unset) | `infeasible` (with `visible-from-origin > 0`), minimal relaxation `maxSteps: 2` |
| Undo after relaxation | Restored cleanly to `window_hook` |
| Move `desk_book` → `window_shelf` + live re-query | Candidates updated to `['desk_book_slot', 'desk_middle', 'desk_right']` |
| Desktop idle window | `1105.5 ms`, `0` rAF, `0` GL draws, `0` new frames |
| WebGL handle delta after hide/find/undo/move | 9 of 10 types `0`; `VertexArray: +1` (cached after room edits) |
| Offline `file://` replay + 2nd-gen remix | `0` HTTP requests, `0` errors, idle `1103.8 ms` (`0`/`0`/`0`), remix `14,969,232 B` (SHA-256 `9c59e86d22db9bd1bbfda1735b30cb10940ca6910aa0e2ae82d02c9ccf55f228`) |
| Mobile `390×844` touch emulation | `overflow: false`, `6` visible targets, `0` small (`< 44px`), `0` obscured |

CI gate: `node tools/star-lantern-hide-check.mjs --ci` is wired into `.github/workflows/ci.yml` (`verify` job).

## Honest Boundaries

- **Public playable sample**: The exported `StarLantern-HideSeek.html` mounts `asset://forma/star-lantern@1` and `window-night` via the real World IR Remix editor so recipients can play hide-and-seek immediately without forged private earned memories. The real Star Ferry reward path remains unchanged.
- **Discrete hop definition**: “步” counts declared room waypoint edges (including standing up from the reading chair), not continuous physics locomotion or full path-length collision.
- **Zero paid model calls**: Constraint parsing uses a local deterministic parser + R10 solver (`0 Token`, `0 HTTP`). Open-ended LLM spatial planning is not exercised here.
- **Mobile emulation only**: `390×844` checks use desktop Chrome touch emulation; physical iOS Safari and Android Chrome remain `pending`.
