# homepage

A personal homepage: an explorable 3D diorama of a studio room. Click an object,
the camera flies to it, a panel opens with the content that object stands for.
Nothing is labelled: there is no hero copy and no visible list of places, so
which objects open something is left for the visitor to find.

Built from a purchased Blender scene that is converted to a web-ready GLB by a
headless Blender pipeline, then rendered with React Three Fiber. Falls back to a
plain, fully readable 2D page when WebGL is unavailable or the viewport is small.

## Prerequisites

- Node.js 22.12+ or 24 (developed on 24), the range Vite 7 and Vitest 5
  support.
- pnpm, at the version pinned in `packageManager` in `package.json`. Node 22
  and 24 ship corepack, so `corepack enable pnpm` once is enough.
- [uv](https://docs.astral.sh/uv/), for the Python in `tools/`: Ruff,
  pip-audit, and the asset pipeline when you re-run it. That needs Python 3.11 exactly, because
  each `bpy` release is built for one CPython minor. uv reads the version from
  `tools/.python-version` and downloads it if the machine doesn't have it.
- [pre-commit](https://pre-commit.com/) and [gitleaks](https://github.com/gitleaks/gitleaks),
  for the secret scan that runs before every commit. The hook calls the
  `gitleaks` on your PATH.

## Setup

```bash
pnpm install
uv sync --project tools # Ruff and pip-audit for tools/; leaves bpy out
pre-commit install      # once per clone: secret scan and Ruff on staged changes
git config blame.ignoreRevsFile .git-blame-ignore-revs   # once per clone
pnpm run dev            # http://localhost:5173
```

The secret scan reads only what is staged, so `pre-commit run --all-files`
passes without having read the tree. To scan every commit, as CI does, run
`gitleaks git --redact`. The Ruff hooks fix what they can in staged Python
files and format them. When they change a file the commit stops, so you can
look at the change and stage it.

The blame setting skips the commits that reformatted the code, with Prettier
and with Ruff, so `git blame` shows who last changed a line rather than who
reformatted it.
GitHub's blame view reads `.git-blame-ignore-revs` on its own.

`public/room.glb` is committed, so the site runs without touching Blender.

## Environment

Copy `.env.example` to `.env`. The variable is read only by
`src/server/api.ts`, and it is not prefixed `VITE_` — that prefix is what would
inline it into the client bundle.

| Variable | Purpose |
|---|---|
| `PROMETHEUS_URL` | Base URL of the Prometheus that feeds both wall boards. It takes no key. Server-side only |

Without it the site runs fine and the boards stay unlit; only `/api/pixels`
fails. Every failed refresh is logged server-side with its cause, while the
public response body says only `upstream unavailable`.

**The browser never reaches Prometheus.** It holds every series the cluster
scrapes, and the two the boards read carry the citizen who ran each turn
(`agent`) beside the project. The proxy sends three fixed queries, each summed
by project inside Prometheus, so no answer it receives can name a citizen:

| Query | Published | Withheld |
|---|---|---|
| `stellaris_turns_running`, per hour of the window | the grid: each hour's winner, brightness and contested split, by project | the citizen and the scrape target's labels |
| `stellaris_turns_running`, now | which projects blink | the count of turns |
| `stellaris_turn_tokens_total`, over the window | `tokens` per project, as `in`/`out`/`cached` | the citizen, CLI and model labels |

Turns in Stellaris's own `society` scope, outside any project, are left out of
both boards by the queries' selector.

**What the proxy publishes is built, not forwarded.** `publish` in
`src/server/api.ts` constructs the response out of named fields, so nothing
reaches a visitor because it happened to arrive from upstream, and the parser in
`src/server/prometheus.ts` refuses an answer whose `project` label is not a
project slug. Adding a field to the public payload takes an edit there. The unit
tests in `src/server/api.test.ts` assert that it stays that way against a
stubbed Prometheus that attaches a citizen and the target's labels to every
series, and `node tools/verify-api.mjs` asserts the same against the live
response.

**The boards cover what Prometheus holds.** The gauge has no past before the
Stellaris release that added it, and Prometheus drops samples older than its
retention, so until both reach six weeks the grid's earlier columns stay dark.
The tokens follow the same span: the counter is seeded from Stellaris's whole
log at each start, so a series' first sample holds every token it ever counted,
and `increase()` counts only what it grew by after that.

Those disclosure checks need this project's own server answering, and the script
takes the base URL as an argument or in `VERIFY_BASE`, defaulting to
`http://localhost:5173`. It probes `/api/health` first to establish that what is
on that port is actually us, so a stale container or another project's dev
server is reported as such instead of being tested as though it were the proxy.

**Run it with `VERIFY_STRICT=1` anywhere the result is a gate.** Without it, a
section that could not run is a note and the script still exits 0 — convenient
locally, useless as a gate. See "A check that skips is a check that passes" in
AGENTS.md.

Note that project *names* are public by design here: the boards show each
project's slug as Stellaris labels it. If one should not be, leave it out where
`society` is, in the queries' selector (`SCOPE` in `src/server/prometheus.ts`).

## Scripts

| Command | Does |
|---|---|
| `pnpm run dev` | Vite dev server |
| `pnpm run build` | Typecheck then production build to `dist/`, with a brotli and a gzip copy of each compressible file |
| `pnpm run build:server` | Bundle the production server to `dist-server/server.mjs` |
| `pnpm run start` | Run that server against `dist/`. Needs both builds first |
| `pnpm run preview` | Serve the production build |
| `pnpm run lint` | Oxlint with the TypeScript, React and jsx-a11y plugins, over `src/`, `tools/*.mjs` and the root configs. Warnings fail it |
| `pnpm run lint:fix` | Oxlint, applying the fixes it can make |
| `pnpm run format` | Prettier, rewriting files in place, Tailwind classes sorted |
| `pnpm run format:check` | Prettier, listing the files it would change and failing if there are any |
| `pnpm run typecheck` | `tsc --noEmit` |
| `pnpm run test` | Vitest unit tests, the proxy against a stubbed Prometheus among them. No network needed |
| `pnpm run verify:api` | That the built `dist/` holds no trace of the upstream, and what the live proxy discloses |
| `pnpm run room` | Re-export `room.glb` and the manifests from `room-v3.blend` |
| `pnpm run draco` | Copy the Draco decoder out of `three` into `public/draco/` |

## Tests

```bash
pnpm run test                                   # every unit test, once
pnpm exec vitest                                # watch mode, reruns on save
pnpm exec vitest run src/audio/track.test.ts    # one file
pnpm exec vitest run -t 'parseTrack'            # tests whose name matches
```

Unit tests are Vitest, in a `*.test.ts` beside the module each one covers, and
CI runs them on every pull request. They cover what runs in Node without a
build, a server or a browser:

| File | Covers |
|---|---|
| `src/shared/pixels.test.ts` | the payload validator, `liveSlot`, `gridPos`, `slotLabel`, `slotShares` |
| `src/pixels/ranking.test.ts` | the ranking board's order, scores and segments, and its exported anchors |
| `src/pixels/palette.test.ts` | project colours, material names, cell indexing and appearance |
| `src/audio/track.test.ts` | which track manifests `parseTrack` accepts and refuses |
| `src/content.test.ts` | that the signals hotspot covers and frames both wall boards |
| `src/server/prometheus.test.ts` | the fixed queries, reading Prometheus's answers, the grid's start, and how hours become winners |
| `src/server/api.test.ts` | `publish`, and `/api/pixels` in-process against a stubbed Prometheus |

The proxy tests start a throwaway HTTP server on loopback in place of
Prometheus, so they need no network beyond it. `vitest.config.ts` is kept apart
from `vite.config.ts` because the latter copies `PROMETHEUS_URL` from `.env`
onto `process.env`.

What needs more than Node stays in `tools/`: `verify-api.mjs` reads the built
`dist/` and a live server, and the `verify-*` scripts below drive Chromium.

Nothing in `tools/` writes into the checkout. A script that keeps screenshots,
renders or measurements makes a fresh `homepage-<script>-XXXXXX` directory under
the system temp dir and prints its path when it finishes: `captures: <dir>` from
the browser scripts, `done -> <dir>` or `wrote <file>` from the Blender ones.
Delete it once you have looked.

## The Python in tools/

`tools/` is a uv project of its own: `pyproject.toml`, `uv.lock` and
`.python-version` sit beside the scripts, and the environment goes in
`tools/.venv`. bpy is in a dependency group named `blender`, which a plain
`uv sync` leaves out and CI never installs. Ruff lints and formats the scripts;
its settings are under `[tool.ruff]` in `tools/pyproject.toml`. pip-audit
checks the packages installed in `tools/.venv` for known vulnerabilities, so
bpy and its dependencies are audited only by a run with `--group blender`.

```bash
uv run --project tools ruff check tools            # lint, as CI does
uv run --project tools ruff check --fix tools      # apply the fixes Ruff can make
uv run --project tools ruff format tools           # format in place
uv run --project tools ruff format --check tools   # as CI does
uv run --project tools pip-audit --strict          # audit, as CI does
uv run --project tools --group blender pip-audit --strict   # bpy's group too
```

There is no type checker. bpy ships no type stubs, so nearly everything these
scripts touch would type as unknown.

## The asset pipeline

The source file is `room-v3.blend`: the purchased isometric studio scene plus a
pixel board and, added beside it, a project ranking board. It supersedes
`room-v2.blend` and `room.blend` (which superseded the original purchase,
`ZEFUHEZF.blend`). Each earlier step was a strict superset with nothing moved;
`room-v3` is not — it slides both wall boards -0.382 along the wall, so 1285
objects changed position. Diff a new version with `tools/diff_blend.py` before
trusting the regions, since a move is invisible in an added/removed comparison.
It is saved by Blender 5.0.2, which matters twice — the file is
zstd-compressed, and it uses the 17-byte header format, so
`tools/inspect_blend.py` cannot read it — that parser only understands the legacy
12-byte header of the 2.82 original. It now says so, with the decompression
command, rather than dying on a misread header. Use `bpy` to inspect this file.

**It is not in this repo, by design.** This repository is public, and committing
the `.blend` would redistribute a purchased asset rather than use it, which
essentially every marketplace licence forbids. The derived `public/room.glb` is
committed, so the site builds and runs without it. If you need to re-run the
pipeline, drop your copy of the `.blend` at the repo root; `*.blend` is
gitignored.

The purchased half arrives in poor shape: 193 objects all named `Plane.041`-style,
157 materials named `Material.088`-style, and every texture path pointing at the
seller's Windows RAR extraction temp folder, so no texture resolves. It is also
2.8 GB of triangles once the cable curves are tessellated. The two boards added
on top bring the scene to 1483 objects — 1008 of those are individual pixels and
160 are individual LED segments.

**The regions in `REGIONS` are hand-authored world-space boxes, and an object
lands in the first one containing its centre.** Nothing fails when a board is
nudged in Blender: the strays simply join a neighbouring group, which exports
as a perfectly valid hotspot containing the wrong things. `room-v3` slid both
boards -0.382 along the wall, which at the previous numbers would have dropped
100 pixel-board objects into `shelves` and `static` and folded most of the
ranking board into the pixel board's hotspot. Both boxes moved with it, and the
export now asserts that every `Pixel*` and `Ranking*` object landed in its own
region rather than leaving that to be noticed later.

**Lights in the `.blend` are not exported** (`export_lights=False`); the site
runs its own rig in `src/three/lighting.ts`, because three.js has no global
illumination and a direct port of a Cycles setup does not survive the trip. The
lamp *housings* are ordinary geometry and do sync — `room-v3` went from three to
four along the shelf rail — but nothing in the room casts light on the site.

**Both boards arrive with their objects selection-locked in the outliner, and
that silently deletes geometry.** `select_set(True)` on a locked object is a
no-op that raises nothing, so the group join in step 4 finds only its active
object, returns `{'CANCELLED'}` rather than an error, and the hotspot exports as
whatever single mesh happened to be first. The ranking board came out as a
92-triangle enclosure this way, with its other 15,828 triangles shipped as loose
top-level nodes — rendered, in the right place, and not part of the hotspot. The
pixel board had been quietly losing its 74 hour and weekday labels to the same
thing. Step 1a clears the lock, and the join now compares triangle counts before
and after and refuses to export if any went missing.

`tools/export_glb.py` fixes all of that headlessly:

1. Strips image-texture nodes whose files are missing, falling back to each
   material's flat viewport colour. This is why the room is flat-shaded, and
   why it looks deliberate rather than broken.
2. Drops curve resolution before converting cables to mesh. At authoring
   resolution they alone produce 3.5M triangles.
3. Bakes modifiers, then decimates to a per-group triangle budget. Baking has
   to happen before the join, because joining drops the modifiers of every
   non-active object and several props here are defined by theirs. Subsurf is
   dropped rather than baked; it only smooths and the decimate undoes it.
4. Tags every object into a semantic group by world-space AABB region and joins
   each group into one mesh named `hot_<group>` or `static_<group>`. An object
   lands in the **first** region whose box contains its centre, so order matters:
   `pixelboard` is listed ahead of `wallart` and `shelves` because those two
   would otherwise split the board three ways and a hotspot cannot be three
   meshes.
5. Converts text to mesh. glTF has no text primitive, so a `FONT` object is
   dropped on export with no warning. The board's hour, weekday and week labels
   are all text — without this step it exports as an unlabelled grid.
6. Exports GLB with Draco compression and writes `src/scene-manifest.json`,
   which carries each group's bounding box in glTF space for camera framing.

Result: **1.6 GB to 4.14 MB, 389,978 triangles.**

Most of that is the pixel board: `hot_pixelboard` alone is **189,692 triangles**,
more than the entire rest of the room put together, because it is 1008
individually modelled pixels at ~188 triangles each. The per-mesh triangle budget
never fires on it — decimation runs before the join, and each single pixel is far
under the 4000 ceiling. Adding `pixelboard` to `TRI_BUDGET` with a per-pixel
ceiling around 40 would cut it by roughly 4x and is invisible at the size a pixel
occupies on screen, but it has not been done: it changes newly authored art, and
that is the owner's call.

### Re-running it

```bash
uv sync --project tools --group blender   # once: Python 3.11 and bpy into tools/.venv
pnpm run room
```

No Blender install needed; `bpy` is Blender as a Python module. `pnpm run room`
asks uv for the `blender` group itself, so the first line only does the large
download up front. A later `uv sync --project tools` without `--group blender`
takes bpy out of the environment again, and the next `pnpm run room` puts it
back from uv's cache.

The lock holds bpy 5.0.1, which has wheels for Linux x86-64, Apple silicon and
Windows, and none for Intel Macs. It is the last bpy built for Python 3.11; see
`tools/pyproject.toml` for what moving past it involves.

### The Draco decoder

`room.glb` is Draco-compressed, so the browser needs the Draco decoder before it
can show anything. drei's `useGLTF` fetches that decoder from Google's CDN by
default, which is a third-party dependency at load time that nothing in the page
declares: where `gstatic.com` is unreachable, the room never appears.

The decoder is served from `public/draco/` instead, so the site makes no
third-party request at all. The two files there, `draco_wasm_wrapper.js` and
`draco_decoder.wasm`, are copied out of three's own examples by `pnpm run draco`.
Re-run it after bumping `three`. The asm.js fallback is deliberately not copied;
every browser this site targets has WebAssembly.

`node tools/verify-draco.mjs` loads the built site in headless Chromium and
fails if the decoder was fetched from anywhere but the site's own origin, or if
any request left the origin at all.

## The two wall boards

Both sit on the -x wall and both are driven from the same `/api/pixels` poll.
They answer different questions, and the difference is not a bug to reconcile:

| Board | Node | Shows | Ordered by |
|---|---|---|---|
| Pixel board | `hot_pixelboard` | 1008 hours, coloured by owner, lit by how busy | hours *won* |
| Ranking board | `hot_ranking` | Top 5 projects, 32-segment bar each | tokens `in + out` |

They are **one hotspot, and it has no panel**. `signals` lists `hot_ranking` in
its `nodes`, so either board hovers, picks and frames the pair — the camera aims
at the union of both bounding boxes rather than at the pixel board with the
ranking board off to one side.

The hotspot is also `bare`, so focusing it opens no glass panel at all — the
same treatment the framed monitors already had. The boards carry the whole
readout between them, and a panel restating it in words covered the bottom of
both to do so. The only chrome is "Back to the room"; Escape works too, and
per-cell detail is on hover via `PixelTooltip`. Framing is dead-centre at 3.1
rather than the 4.4 it needed while sharing the frame with a panel, so the hour
and week labels, the rank rows and the token totals are all legible.

An hour on the heatmap goes to whichever project was busiest in it, so a project
can burn tokens all week and win almost no cells. Busiest means the most
turn-time: every turn's time in the hour, summed, so three turns running at once
count three times, as Argus summed its turns' minutes. That is why a project's
share of one hour can read longer than the hour.

**Both are lit by writing emissive on named materials, never by adding
geometry.** The pixel board finds 1008 `Pixel Light R# C#`; the ranking board
finds 160 `Ranking - LED Pnn Snn`.

The ranking board's segment materials existed in the `.blend` but were never
assigned; all 160 objects pointed at `Ranking - LED P01 S01`, and all 160 shared
one mesh datablock. The export wires each object to its own material, copying
the mesh first so the assignment does not write through every LED at once.

**Text on the ranking board is not in the GLB.** glTF has no text primitive, and
the source scene baked `PROJECT 01`..`PROJECT 05`, five frozen score readouts, a
`SAMPLE PROJECTS` footer and a `SCORE / 100` column head. Every one of those is
false once real data arrives, so `export_glb.py` deletes them and records their
world-space boxes to `src/ranking-anchors.json`. `RankingBoard.tsx` draws live
text into a canvas and maps it onto one transparent plane at those anchors.

The anchors are exported rather than transcribed on purpose: hardcoded
millimetres would be right once and then rot the first time a row moved, leaving
the board rendering correctly with its names a few millimetres off the rows they
label. Everything that stays true regardless of the data — the rank digits,
`CURRENT RANKING`, `ACTIVE` — stays baked in the mesh.

A canvas rather than drei's `<Text>`: troika needs a `.ttf`/`.otf`/`.woff` and
only converts WOFF1, while this project ships Geist Mono as WOFF2 only. Using
`<Text>` would mean committing a duplicate font binary or letting troika fetch
Roboto from a CDN at runtime. The canvas draws with the webfont the page has
already loaded, so the board is set in the same face as the rest of the site.

## Verifying hotspots

Region tagging is approximate: a box in world space catches whatever is inside
it, which is not always the object you meant. Never trust a region name without
looking.

```bash
pnpm run dev                      # in one shell
node tools/verify-hotspots.mjs   # tints each hotspot's meshes, one capture per hotspot
pnpm run build
node tools/shoot.mjs             # full walkthrough, one capture per view
```

The room has no hover highlight, so `verify-hotspots` lights each hotspot's
meshes itself, through the dev-only `window.__room` handle, which is why it
needs the dev server. `shoot` serves `dist/` from an in-process static server.
Both drive headless Chromium with a software WebGL context, so they need no
display.

## Camera behaviour tests

These drive a running dev server instead, because they assert on the dev-only
`window.__orbit` hook rather than on pixels alone:

```bash
pnpm run dev                          # in one shell
node tools/verify-orbit.mjs          # orbit, zoom, drag-vs-click
node tools/verify-view-restore.mjs   # tuned view survives a hotspot visit
node tools/sweep-neon.mjs            # renders a neon brightness sweep
node tools/verify-neon-link.mjs      # the neon wordmark behaves as a link
node tools/verify-keyboard.mjs       # the room is usable without a pointer
node tools/verify-screens.mjs        # the two-stage monitor interaction
```

`verify-view-restore`, `verify-neon-link`, `verify-keyboard` and
`verify-screens` exit non-zero on failure, so all four are usable as gates.
`verify-screens` and `verify-boards` need the boards lit, so set
`PROMETHEUS_URL` for the dev server they drive.

**They all take the base URL the same way**, from `tools/base.mjs`: an argument
first, then `VERIFY_BASE`, then `http://localhost:5173`. So one variable points
the whole suite at a dev server on another port or another machine, rather than
threading an argument through every invocation.

```bash
node tools/verify-keyboard.mjs http://100.64.0.2:5174
VERIFY_BASE=http://100.64.0.2:5174 node tools/verify-boards.mjs
```

Each one identifies the target before launching a browser at it, by asking
`/api/health` whether it is this project. Aimed at a port something else owns,
they now say so in under a second instead of spending two minutes hunting for a
canvas that was never going to be there. `verify-boards` used to have the port
written into it with no way to override, which on a machine running more than
one Vite project meant it silently tested the wrong one.

One more runs against a production build rather than the dev server, because it
asserts on media loading and needs real MIME types and range requests:

```bash
pnpm run build
node tools/verify-player.mjs          # autoplay policy, transport, persistence
node tools/verify-glass.mjs           # panel text clears WCAG AA on glass
node tools/verify-draco.mjs           # the decoder is same-origin; nothing leaves the site
```

All three exit non-zero on failure. `verify-player`, and `verify-glass` for the
decks panel, need a track in `dist/media/`; see "Tests and verification" in
AGENTS.md for a stand-in, and for running these on a busy machine.

## The glass panels

Panels use `.glass` in `src/index.css`. Being accurate about what that is: Apple
documents Liquid Glass for Apple platforms and there is no official web
implementation, so this is an approximation — an unfiltered pane, a hairline
specular edge and a depth shadow. It will not match Apple's material pixel for
pixel.

There is **one** material, `.glass`, used by every panel with no modifier and no
per-panel variant. It is optically clear: no blur, no tint, no fill. The room
passes through sharp and unmodified, and the edge does the work — a sub-pixel
hairline border, two faint inset catches and a drop shadow.

**Four panels knowingly ship under WCAG AA, and that was a deliberate choice.**
Content panels sit in front of the lit monitors and the hexagon light wall, and
clear glass there leaves 14px muted text between 1.03:1 and 2.89:1 against a
4.5:1 requirement. An earlier version dimmed each panel's own backdrop with
`brightness(0.16)`, which cleared AA everywhere at a tightest 5.17:1, but read as
smoked rather than clear. The owner compared both in a real browser and chose the
clear render. The decks bar is the one panel that passes outright, at 5.55:1,
because it is anchored over the dark floor rather than in front of anything lit.

The measured cost is recorded in `ACCEPTED` in `tools/verify-glass.mjs` rather
than being left implicit. **The route back to a clean pass is the camera, not the
CSS:** reframe those hotspots over darker parts of the room, the way the bar
already is, and clear glass becomes affordable at no legibility cost.

Removing the frost *improved* contrast, which is worth knowing before anyone adds
it back. Behind the bar the worst backdrop went from rgb(63,72,93) frosted to
rgb(52,63,88) clear, and body text from 5.01:1 to 5.76:1: a blur pulls bright
pixels in from neighbouring areas and a white fill adds luminance outright. A
faint white fill over clear measured 4.42:1, so there is no fill at all.

There is no full-screen scrim. `brightness()` inside `backdrop-filter` only ever
dimmed what was behind a pane, never the room around it.

No SVG `feDisplacementMap` edge refraction, though that is the mechanism visible
in the reference and `backdrop-filter: url(#…)` does work in Chromium: Safari does
not support SVG filters in `backdrop-filter`, and Safari is the browser this site
gets checked in, so it would be an effect its owner never sees.

`node tools/verify-glass.mjs` is the gate. Per panel it reads the computed colour
and size of every piece of visible text, hides the contents so only the composited
surface remains, finds the brightest tile — the worst backdrop any glyph could
land on — and judges each colour at 3:1 for large text or 4.5:1 otherwise. It
tests the colours actually present rather than a fixed list, and resolves text on
an opaque button against that button. Run it after touching any opacity, any panel colour, or the room's
lighting. The failure mode is invisible otherwise: the bright surfaces that cause
it are off screen when the panel is closed.

Two traps if you retune it. The gate insets past the panel padding on purpose —
the border, inset rim and specular sheen are all bright and within ~3px of the
edge, and sampling them reports failures on a backdrop no glyph ever touches.
And it waits for the camera flight to land, because measuring early samples the
brighter home framing through the glass.

Gloss belongs on the edge, where it is also free: white across the face raises
the luminance text sits on and the gate charges for it, while a brighter border,
rim and sweep cost nothing measured.

Reduced transparency is honoured completely — no blur, no translucency, no sheen
— via `prefers-reduced-transparency`.

**Not verified:** the GPU cost of blurring a continuously rendering canvas. This
box has no hardware GL, and software rasterisation gives ~6fps with no glass at
all, so the numbers are meaningless. Watch for dropped frames while orbiting with
a panel open, which is when the compositor must re-blur every frame.

All of the above need a one-time `pnpm exec playwright install chromium`.

## The backing track

The room plays a track on loop. **Neither the audio nor anything describing it is
in this repository or its image.** The current track is a commercial release and
this repo is public, so committing it would redistribute the recording rather
than play it. What plays is decided at runtime by a manifest:

```json
{ "src": "night-drive.mp3", "title": "Night Drive", "artist": "kr4t0n", "cover": "night-drive.webp" }
```

The page fetches `/media/track.json` and plays the file it names from beside it.
Locally `/media` is `public/media/`; in the cluster it is a volume mounted
read-only over `dist/media` (the chart's `persistence` values). Both are ignored by git
and by Docker, so a track can be loaded without ever being committed or built in.

**Changing the song is a file change, not a release.** Put the new audio (and
optionally its cover) on the volume, then rewrite `track.json`, in that order so
the manifest never names a file that is not there yet. The next page load plays
it; nothing restarts. The chart README has the commands for loading files onto
the volume.

- `src` and `title`, `artist` are required. `cover` is optional; leave it out,
  or let it 404, and the transport falls back to a solid accent fill.
- `src` and `cover` must be bare file names in the same directory. Anything with
  a slash, a leading dot or a scheme is refused, so a manifest cannot point the
  player at another path or another origin. So is a name holding any of
  `% # $ & + , ; = ? @`, which the server cannot serve; rename such a file.
- **Give each song its own file names.** The manifest is served `no-cache`, but
  the audio and cover keep a one-hour cache. A new song under a new name is
  picked up immediately; a new song written over `track.mp3` is not, for anyone
  who played the old one within the hour.
- The length is not in the manifest. The audio element reports it once its
  metadata loads.

A fresh clone, or a deployment with no media volume, therefore runs silent, on
purpose: `usePlayer.available` goes false when the manifest is missing or
invalid, and the decks panel says so instead of pretending.

`artist` is the attribution and the panel always renders it, so a track that is
not yours stays credited.

Cover art should be 192px square. It fills the transport button, so it needs to
hold up at 3x DPR on a 56px control. Cover art is usually already inside the file, as an ID3v2 `APIC` frame, at a size
made for a media library rather than a 56px control — the track supplied here
carried a 1400x1400 PNG. Extract it, resize it, and the 1.59 MB becomes 4.9 KB:

```python
from PIL import Image
Image.open('cover.png').convert('RGB').resize((192, 192), Image.LANCZOS) \
     .save('public/media/night-drive.webp', 'WEBP', quality=88, method=6)
```

The glyph sits on top of the artwork, so contrast is not guaranteed by anything.
A light scrim plus a hard drop shadow carries it; a scrim heavy enough to
guarantee contrast alone turns the cover into a dark disc and defeats the point.
Check a bright cover by eye rather than trusting it.

Art pulled out of a commercial release is exactly as rights-encumbered as the
recording, which is why the whole of `public/media/` is ignored rather than only
the audio.

Two behaviours worth knowing before changing any of this:

- **It cannot autoplay with sound on a cold visit, and does not try to cheat.**
  Chrome and Safari require a user gesture, and the preloader dismisses itself
  rather than asking for a click. So playback is attempted at load (which
  succeeds for a returning visitor with media engagement) and otherwise armed
  to start on the first `pointerdown`, `keydown`, `wheel` or `touchstart`.
  Exploring the room is the gesture, which is why there is no "enable sound"
  prompt.
- **There is one piece of user state, `on`, not a mute flag plus a paused
  flag.** Two flags let the HUD speaker and the panel transport disagree about
  the same track. The choice persists to `localStorage` under `kr4t0n:music`.
- **The track starts at full level with no fade-in, deliberately.** WebKit pauses
  media that becomes audible without a user gesture, so a volume ramp after
  `play()` means Safari starts the track and immediately stops it while Chromium
  plays it fine. Volume is set before `play()`, synchronously. Fading *out* is
  unrestricted. See AGENTS.md before adding any fade-in.
- **The suite is Chromium-only.** Verify autoplay, volume and codec changes
  manually in Safari; Playwright's WebKit is not Safari and does not stand in
  for it.

Strip embedded cover art before serving a file. The track supplied for this
build carried 1.6 MB of ID3v2 album art — 22% of the download — that the page
never renders.

## Putting an image on a monitor

The three panels are entries in `SCREENS` in `src/content.ts`. Give one an
`image` and it renders; give it an `href` and a second click on the framed
screen opens that URL. Geometry for all three is already measured; to re-derive
it run `uv run --project tools --group blender python tools/find_screens.py
room-v3.blend` and negate the normal it prints, for the reason in AGENTS.md.

Images are cover-fitted, never stretched: the panels are 2.4:1 and screenshots
rarely are, so something gets cropped. Set `anchor: 'top'` for a page
screenshot, where the nav and hero carry the identity and a centred crop would
cut the nav off.

The left panel shows nodex and the centre shows Argus. The right one is wired
and empty.

## Putting something on a wall

`tools/find_walls.py` reports the wall planes and `tools/wall_occupancy.py`
lists what is already mounted plus the clear bands between. Mount against the
wall's inner face, not the outer one; see AGENTS.md for why that trips people
up. `src/three/NeonSign.tsx` is a worked example.

## Adding or changing content

Everything the page says lives in `src/content.ts`. Add a hotspot by adding an
entry pointing at a node that exists in `src/scene-manifest.json`, then run the
verification script to confirm it tints the object you expect.

A new hotspot is not announced anywhere a pointer visitor can see. The room has
no visible index and no hover highlight, on purpose, so the pointer cursor is
the only way anyone finds it. It does get a pill in the keyboard index in `Hud.tsx`
automatically, which is hidden until a keyboard visitor tabs into it. That index
is the only way into the room without a pointer, so it stays; see AGENTS.md
before changing how it hides.

There is no Work panel. The two projects it listed are on the monitors — click
the left one for nodex, the centre one for Argus — which is the presentation that
was wanted, so a panel repeating it was redundant. `PROJECTS` still drives the 2D
fallback, and About links both by name, because the monitors are raycast targets
with no `tabIndex` and would otherwise be unreachable without a pointer.

There is no Contact panel either, and the sofa does nothing. Its panel existed to
hold a GitHub link, and the neon `kr4t0n` wordmark on the back wall is that link
now. The same reasoning as the monitors applies: the sign is a 3D click target,
so every entry in `ROOM_LINKS` also appears as a real anchor at the end of the
keyboard index, and focusing it lights the sign.

## Deployment

Deployed into a Kubernetes cluster and exposed through an ingress, alongside the
Prometheus it reads from. A single container serves the built `dist/` and the
`/api/pixels` endpoint from one origin, so there is no CORS, and only the server
talks to Prometheus.

That container is built by this repo. `src/server/serve.ts` is the whole of it:
it mounts the same Hono app `pnpm run dev` runs, puts a static tree in front of
it, and listens. Everything it adds beyond that is the part Vite supplies in dev
and nothing supplies in a container.

```bash
pnpm run build && pnpm run build:server
pnpm run start                     # http://localhost:8080
```

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `8080` | Listen port |
| `HOST` | `0.0.0.0` | Bind address. Every interface, because a pod's own localhost is unreachable from the cluster |
| `DIST_DIR` | `dist` | Where the built site is. Resolved to an absolute path before use |

It exits non-zero at startup if there is no build at `DIST_DIR`, rather than
serving 404s and looking like a routing fault. If `PROMETHEUS_URL` is absent it
logs one line and runs anyway, because an unlit board is a supported state.

**Cache policy is split three ways**, and the split is what keeps a redeploy from
serving a half-stale page. Vite content-hashes `/assets/*`, so those are
immutable for a year. Files copied from `public/` keep their names across builds,
so `room.glb`, the Draco decoder and the screenshots get an hour. `index.html`
gets `no-cache`, because it holds the hashed URLs and a stale copy points at
assets that no longer exist. `/api/*` sets its own `no-store` and is mounted
first, so nothing above ever rewrites it.

**Revalidation is answered with a 304.** Every file carries an `ETag`, the
SHA-256 of the bytes that answer sends, so the plain, brotli and gzip answers of
one file each have their own. Once the hour runs out, or on every load of
`index.html` and the track manifest, the browser sends the tag back and gets a
304 with no body while the bytes are unchanged. The tag follows the bytes, not
the file's date, so a release that leaves `room.glb` as it was leaves its tag as
it was too. The server reads each file whole once per version to hash it, never
per request. `If-Match`, `If-Unmodified-Since` and `If-Range` are answered
too, in RFC 9110's order; a range whose `If-Range` no longer matches gets the
whole file. `If-Modified-Since` alone always gets the whole file: a file's date
can move backwards, with a rollback or a copy that keeps mtimes, and a 304 by
date would then leave the client holding its old bytes under the new tag.

The unhashed files keep their hour rather than `no-cache`: the room cannot
start loading until `room.glb` arrives, and a revalidation on every load would
put a round trip in front of it. The cost is that for up to an hour after a
release, a returning visitor can pair the new scripts with the previous
`room.glb`.

**Compressible files are sent compressed, from copies made at build time.**
`pnpm run build` writes a brotli (`.br`, quality 11) and a gzip (`.gz`, level 9)
copy beside every `html`, `js`, `css`, `json`, `svg`, `glb` and `wasm` file in
`dist/`, outside `media/`, and keeps a copy only if it is smaller. The server
sends the brotli copy to a client whose `Accept-Encoding` lists `br`, else the
gzip copy to one that lists `gzip`, else the file itself. An encoding listed
with a `q` value counts as not listed, since the lookup matches bare names, so
`br;q=1` alone gets the plain file. Content-Type, Last-Modified and the cache
policy above are the same for all three; the ETag is not. With brotli the room
goes from 4.1 MB to 0.95 MB on the wire, and the page, scripts, styles, decoder
and room together from 5.7 MB to 1.3 MB. Images, fonts and the audio are
compressed formats already and go as they are. Whatever the client accepts, two
kinds of request get the file as it is:
- a `Range` request, so its byte offsets are into the file itself;
- anything under `/media/`, which is a volume mounted at runtime and may hold
  a copy older than its file.

The answer for a file that has a copy says `Vary: Accept-Encoding`, the plain one
included, so a cache keeps the encodings apart.

**Unknown paths return the app only for browsers.** A request that accepts
`text/html` gets `index.html`, so a mistyped URL lands in the room. Anything else
gets a real 404. That distinction matters more than it looks: the room is loaded
by `GLTFLoader` and the Draco decoder is instantiated from a `.wasm`, and
answering either with HTML turns a missing file into a parse error several layers
from its cause.

### The image

```bash
docker build -t homepage .
docker run --rm -p 8080:8080 --env-file .env homepage
```

Two stages. The first installs, builds the site and bundles the server; the
second copies only `dist/` and `dist-server/`. Because the server is bundled,
**the runtime stage carries no `node_modules` at all** — it is the Node base
image plus about 10 MB of site. It runs as the base image's unprivileged `node`
user and drains on SIGTERM, so a rolling deploy does not drop requests.

**`.dockerignore` is load-bearing, not housekeeping.** It keeps `.env` out of the
build context entirely, rather than relying on the runtime stage happening not to
copy it. It also excludes `public/media` and every `.mp3` for exactly the reason
`.gitignore` does: they are gitignored, so CI never sees them, but a `docker
build` on the machine that owns those files does, and Vite copies `public/` into
`dist/` verbatim. Without those lines a local build bakes a commercial release
into an image and a push publishes it. Verified by listing the image, which is
the only way to see it: built on a machine with the track in `public/media`, the
image has no `/app/dist/media` and no `.mp3` anywhere. `image.yml` repeats that
on every build: it plants stand-in media where a local track would sit, builds,
and fails if any of it reaches the image.

Note that `.dockerignore` matches with Go's `filepath.Match`, where `*` does not
cross a path separator. `*.mp3` matches only the context root and silently leaves
a nested `.mp3` in the build; the pattern has to be `**/*.mp3`.

`.github/workflows/image.yml` builds and pushes to Docker Hub on every push to
`main`, on `v*` tags, and on demand. Before any push it runs the image it just
built: `/api/health` has to answer, `/` has to serve the app and `room.glb`,
nothing under `/media` may be served, and there may be no `.mp3` and no
`dist/media` inside. Pull requests run the same checks without pushing, so a
broken Dockerfile or a server that will not start is caught before merge. It
needs `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` as repository secrets, and
publishes `<DOCKERHUB_USERNAME>/homepage` tagged `latest` on main, the branch or
PR name, the version on a `v*` tag, and the commit SHA every time. Deploy a
version (the chart does by default) or a SHA; `latest` is for convenience, not
for rollbacks.

The build is `linux/amd64` only. Adding `linux/arm64` is a one-line change to
`platforms:`, but it builds under QEMU emulation and a `pnpm install` plus a Vite
build of this scene is slow enough there to dominate the run.

Lint is not a gate on the image. The Dockerfile runs `pnpm run build`, which runs
`tsc -b` first, so a type error does fail the image; `ci.yml` covers lint and
formatting in parallel on the same commit.

The site is never published to GitHub Pages. An earlier revision of this repo
had a Pages workflow; it was never the intended target and has been removed.
The `gh-pages` branch now carries only the Helm repo (see below). `base: '/'`
in `vite.config.ts` stays, because the site serves from a domain root.

`index.html` carries no `rel="canonical"` link and no `og:url`, deliberately.
The public domain is not final, and the previous values pointed at the GitHub
Pages host, which told crawlers the canonical copy lived somewhere it never did.
Add both back once the domain is settled.

### The Helm chart

`helm/homepage` deploys the image: a Deployment, a Service, an optional
Ingress and an optional media volume. It is published to
`https://kr4t0n.github.io/homepage/helm` by `.github/workflows/helm-publish.yml`
whenever `helm/**` changes on `main`. Only a new `version` is published: it adds
one entry to the repo's `index.yaml`, and a merge without a bump changes nothing
on `gh-pages`.

```bash
helm repo add homepage https://kr4t0n.github.io/homepage/helm
helm install homepage homepage/homepage \
  --namespace homepage --create-namespace \
  --set prometheus.url=http://kube-prometheus-stack-prometheus.monitoring.svc.cluster.local:9090
```

Each chart version runs the image released with it: `appVersion` equals
`version`, so chart 0.1.1 pulls `kr4t0n/homepage:0.1.1`. A release is two
steps, and both are needed:

1. Bump `version` and `appVersion` in `Chart.yaml` to the same value, and the
   `version` in `package.json` with it. Merging to `main` publishes the chart.
2. Tag the merge commit `v<version>` and push the tag, which makes `image.yml`
   build and push `kr4t0n/homepage:<version>`.

Until step 2, the new chart points at an image that does not exist yet.

Prometheus is optional here as everywhere else: leave `prometheus.url` empty
and the boards stay unlit. So is the backing track: `persistence.enabled` adds a
volume mounted read-only over `dist/media`, and what is on it is what plays (see
"The backing track"). Both probes hit `/api/health`, which deliberately does not
touch Prometheus, so an upstream outage cannot make the pod look dead and get it
restarted. The pod runs as uid 1000 on a read-only root filesystem with every
capability dropped. `helm/homepage/README.md` covers the values.

The first publish creates the `gh-pages` branch. GitHub Pages then has to be
enabled for that branch once, in repository settings, before the repo URL
resolves.

## Project structure

```
src/
  content.ts            all copy, projects, hotspot -> node map
  *.test.ts             Vitest unit tests, beside the module each covers
  scene-manifest.json   generated: bounding boxes per group
  ranking-anchors.json  generated: where the ranking board's live text goes
  store.ts              focus/hover state, hash routing
  server/
    api.ts              the /api/pixels proxy; the only code that talks to Prometheus
    prometheus.ts       its fixed queries, reading their answers, building the grid
    serve.ts            production entry: static tree + api, one origin
    static.ts           the static tree, as stored or as a compressed copy
    precompress.ts      build step: the .br and .gz copies static.ts serves
    site.fixture.ts     a built site in miniature for their tests
  shared/
    pixels.ts           payload type, validator and grid maths, both sides
  pixels/
    usePixels.ts        poll, cache, live-slot tracking
    palette.ts          project colours, cell appearance, cell indexing
    ranking.ts          top-5 by tokens, scores and segment counts
  three/
    Scene.tsx           canvas, lighting, tone mapping
    Room.tsx            GLB load, raycasting, hover state and picking
    CameraDirector.tsx  GSAP camera choreography, orbit, idle drift
    orbit.ts            drag/zoom/pinch input, limits, home-view stash
    PixelBoard.tsx      lights 1008 cells from live activity
    RankingBoard.tsx    lights 160 LEDs, draws live text to a canvas
    Screens.tsx         the three monitors, framed on click, link on second
    NeonSign.tsx        canvas-drawn neon wordmark on the back wall
  ui/
    Hud.tsx             keyboard-only hotspot index, framed-screen exit, reset, sound
    Panel.tsx           focused content panels
    PixelTooltip.tsx    per-cell readout when the board is focused
    Preloader.tsx       real GLB load progress
    Fallback2D.tsx      no-WebGL / small-screen page
  audio/
    synth.ts            Web Audio synth for the music hotspot
    player.ts           backing-track playback, autoplay policy, ducking
    track.ts            the runtime track manifest: URL and validation
tools/
  pyproject.toml        the Python side: Python 3.11, Ruff, pip-audit, bpy in the blender group
  uv.lock               exact versions for all of it
  .python-version       3.11, for uv
  export_glb.py         the asset pipeline
  inspect_blend.py      dependency-free .blend parser
  inspect_scene.py      bpy scene report + preview renders
  diff_blend.py         what changed between two .blend versions
  find_screens.py       measures the monitor panels for SCREENS
  find_walls.py         measures the wall planes
  compare_view.py       source vs export from any camera
  diagnose_keys.py      source vs export vs flat-material render
  diagnose_lighting.py  material colours, neutral light vs the site's key without fill
  wall_occupancy.py     lists wall decor and finds clear bands
  base.mjs              shared target URL, strict flag, and "is this us?" probe
  captures.mjs          a fresh temp directory for a script's screenshots
  verify-api.mjs        secret containment in dist/, live proxy disclosure
  verify-boards.mjs     both wall boards pick and frame as one hotspot
  verify-draco.mjs      the Draco decoder is same-origin, and nothing leaves the site
  verify-glass.mjs      glass contrast gate
  verify-hotspots.mjs   tints each hotspot's meshes to check the export regions
  verify-orbit.mjs      orbit, zoom, drag-vs-click checks
  verify-view-restore.mjs  camera restore regression test
  verify-player.mjs     backing-track transport
  sweep-neon.mjs        neon brightness tuning sweep
  verify-neon-link.mjs  neon wordmark link behaviour
  verify-keyboard.mjs   keyboard-only reachability
  verify-screens.mjs    two-stage monitor interaction
  shoot.mjs             full walkthrough captures
Dockerfile              two-stage build; runtime stage has no node_modules
.dockerignore           keeps .env and the licensed media out of the context
helm/homepage/          the Helm chart for the cluster
scripts/
  publish-chart.sh      adds a new chart version to the gh-pages Helm repo
  publish-chart.test.sh its check in CI, against repo folders it makes
.pre-commit-config.yaml gitleaks and Ruff before every commit
.oxlintrc.json          lint rules, and why the ones turned off are off
prettier.config.js      formatting, including Tailwind class order
vitest.config.ts        unit tests, kept apart from vite.config.ts and its .env
.git-blame-ignore-revs  the reformat commits, which git blame skips
.github/dependabot.yml  monthly grouped updates for npm, tools/uv.lock and the actions
.github/workflows/
  ci.yml                secret scan, lint, format, Ruff, pip-audit, typecheck, unit tests, both builds, chart lint and publish check
  image.yml             build, run and check the image, push to Docker Hub
  helm-publish.yml      package the chart to gh-pages
```

## Known gaps

- Nothing tells a pointer visitor that the room is interactive, or how to move
  around it. The hero, the visible hotspot list and the "drag to look around"
  hint were removed so the room can be explored rather than read. A visitor who
  never hovers an object, drags or scrolls sees a static picture. That is the
  intended trade.
- The DJ controller carries the player. It was deliberately unassigned until
  there was content that suited a mixing desk; the backing track is that
  content, so `hot_djcontroller` is now the `player` hotspot.
- Signals has no DOM copy of its data any more. The hotspot is `bare` and the
  panel legend was removed with it, so the readout exists only as rendered 3D:
  unreachable to a screen reader, and absent from the 2D fallback, which never
  had a signals section to begin with. That is the deliberate trade for boards
  that are legible enough not to need restating — but if that data should be
  reachable without WebGL, a `Fallback2D` section is the place, not the panel.
- One bar full and four stubs is what the data looked like when the boards read
  Argus: the leader was ~3.5x the runner-up and ~12x fifth place, so a linear
  bar normalised to the leader left the lower rows at 3-9 segments of 32. That
  is honest and it is also hard to read. A log scale would flatter the lower
  rows and misrepresent the gap; the alternative worth considering is ranking
  by output tokens alone, which was a less skewed distribution there and is
  arguably a better proxy for work.
- The right-hand monitor is wired and empty. Adding an `image` and `href` to the
  `right` entry in `SCREENS` is all it needs.
- Writing, CV and the stats board are marked placeholders in the UI rather than
  filled with invented content.
- The About copy is inferred from the GitHub bio and the two projects, not
  written by its subject.
- The source `.blend` shipped with a `minion.jpg` texture reference among
  others. All missing textures are stripped at export, so nothing
  rights-encumbered ships, but the asset's provenance is not clean.
- The track currently wired up is a commercial release used as scaffolding. It
  is kept out of the repo and the artist is credited in the panel, but it should
  be replaced with an original mixdown rather than shipped as-is.
