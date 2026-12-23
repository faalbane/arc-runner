# Arc Runner: design and module contracts

A browser flying game. You pilot a small, wide, flat ship through the inside of the Arc, a derelict vessel so
large it curves away from you. Speed only goes up. One number matters: how far you got.
Inspirations: the pick-up-and-die purity of Cube Runner, and the feeling of a trench run inside a capital ship.
All designs, names and sounds are original.

Static site, no build step, ES modules, only dependency `vendor/three.module.min.js` (r188). Runs from GitHub
Pages and inside a sandboxed iframe (localStorage may throw, `window.open`, Web Share, device motion may be missing).
Style: small modern plain JS, 2-space indent, short comments that explain why. No TypeScript, no frameworks.

## New words from the player (these win over everything below, "The escape" included)
> "The default speed has to be much faster."
> "There shouldn't be only one slit. There should be multiple ways to get through these kinds of barriers."
> "If you look at Cube Runner, even if you were all the way to the right, the world was still dynamically updating. You still
> had to navigate around wherever you were in that vastness, so it's generative in that way too."

1. **Speed.** SPEED 130 -> 260 m/s, SECTOR_LEN 4000 (branch live-speed, already on the live site), boost on top.
2. **Three times as wide.** LANES = 7: fifteen lanes of 72 m, the hall is 1080 m from wall to wall. BOUNDS.x = 534, WALL_X = 544.
   Holding the stick to one side from the middle takes about ten seconds to reach the hard boundary. The scenery is built in **bays**
   of five lanes (BAY = 360 m, centred on x = m * BAY, m = -1, 0, 1): floor, ceiling, lamps and hanging structure repeat per bay with
   different contents (seeded by bay), and only bays near the ship are built or drawn; the side walls stand only at the true edges, +-WALL_X.
   Lines of giant columns or open arcades at the bay borders are solid, so they are prims in course.js.
3. **No quiet place.** The field is exactly as dense, as varied and as fresh at the far left and far right as in the middle, right up to the
   side walls, and there is always something new ahead wherever the ship is. Test: from any x across the hall, a ship that flies straight on
   hits something within a few seconds (median about 5 s, never over 12 s outside of gateways); no strip along a wall or a lane border is safe.
4. **Every barrier is a choice.** A wall never has just one opening. Each lane of a wall has 2 to 4, of different kinds and worth:
   - a **window**: a level ship fits with room to spare. Easy, no reward, usually not where the ship is heading;
   - **slots** at different angles (level, upright, diagonal), tighter, each threaded one pays fuel and shield charge;
   - now and then a **needle**: very tight, pays the most (gate.worth, 1 for a slot, 2 for a needle, 0 for a window);
   - or a way **around**: low walls to fly over, hanging walls to dive under, walls that end before the lane does.
   A bulkhead across the hall has at least two openings per lane, so the next one is never more than about 20 m to the side. About one bulkhead
   in three has turned slots only (at least two angles to choose from per lane): then the ship must turn. The same goes for iris, corkscrew
   and knife: a second line beside or above the first. Openings are framed in light so that kind and angle can be read from far off
   (windows calm, slots bright, needles brightest): gate.kind 'window' | 'slit' | 'gap'.
   nextGate is the opening most in line with where the ship is flying, among those at the next distance.

## The escape (version 2: this section wins over anything older below)
You have just dropped a bomb into the reactor at the heart of the Arc. The radio shouts "You have to get out now!", and
you run for it: 100,000 metres from the reactor to open space, with the fire behind you. Everything should feel urgent,
huge and physical. Wall to wall it is a real place: cathedral-wide decks, 368 m from side wall to side wall.
- **Wide open.** The ship flies anywhere in |x| <= BOUNDS.x (174), |y| <= BOUNDS.y (14). The side walls stand at |x| = WALL_X (184).
  Scenery keeps out of the flight volume |x| < 184, |y| < 20 (rails and lamps start at |y| 20.8). Obstacles are in course.js only.
- **Lanes.** 2 x LANES + 1 lanes of width LANE side by side; lane k is centred on x = k * LANE. Each lane is an independent
  stream of patterns with its own random stream, its own golden path and its own pattern types, kept inside its own
  72 m (nominal pose; moving parts may reach further only while they are still far off). So the player always
  sees different ways ahead and picks one, and every lane can be flown from start to end. Two or three times per sector a
  **bulkhead** crosses the whole hall at one distance: a wall in every lane with one slot in each, so sometimes you must thread.
- **Boost** (Shift, right mouse button, a touch button, right trigger): `input.boost` held. speed = cruise * (1 + BOOST.gain * ship.boost).
  Fuel burns in 3 s, refills by itself in 16 s; cells and threaded gaps refill it at once. Cells no longer charge the shield.
- **The fire** follows `sim.lead` metres behind, a little faster than cruising speed. Boost wins ground. Lead 0: caught, the run ends.
- **The way out** is at ESCAPE (100,000 m). The last sector is always the Breach and is called The Way Out. Nothing solid in its last 300 m.
- **Order of sectors**: heart, foundry, spine, archive, intake, breach: from the reactor outwards, then round again.
- **The ship is smaller**: SHIP 1.25 x 0.22 x 1.45 half sizes. Slot sizes follow from SHIP, so a level wing never fits an upright slot.

New in sim: `ship.cruise, ship.boost (0..1), fuel (0..1), boosting, dry, lead (m), danger (0..1, over 0 when lead < BLAST.near), escaped`;
`sim.caught` is set by main when the fire took the ship. Gates and patterns carry `lane`; events also: `scrape {side,x,y}`, `cell` has `id`. Events: `boost {on}`, `empty`, `danger {on}`, `escape`, `milestone {dist}`,
and `crash` with `look: 'blast'` when the fire catches up. `nextGate` only looks within 30 m to either side.
Uniforms (glsl.js): `uFire` (light of the fire from behind, 0..1), `uAlarm` (pulse of the emergency lighting, 0..1), `uBoost`.

States in main.js: loading, title, **intro**, play, pause, **outro**, over. `cinema.js` runs intro and outro: it owns the camera and an
`actor` (the sim with its own `ship`) while `active`; the run is not stepped. The reactor set lies behind the start (s < 0), and the
intro hands over in one continuous move to the chase camera at s = 0, x = 0, y = 0. Any key, click or tap skips it. Retry goes straight to flying.

Audio additions: `audio.scene('intro'|'outro')`, `audio.cue(name)` for moments in a scene, `audio.say(id)` plays a radio line and calls
`audio.onCaption(text, seconds)`; update() also gets `boost` and `danger`. Cues: `dive, release, fall, impact, alarm, ignite, launch, burst, finale`.
Lines (js/radio.js, files in voice/): `drop, hit, out, behind, shield, km10, km25, km50, km75, km90, exit, clear, lost1, lost2, again`.
UI additions: screens `intro` and `outro` (caption and a Skip hint only), `ui.caption(text, seconds)`, `ui.milestone(dist)`, hint `boost`,
`hud()` also gets `fuel, boosting, dry, lead, danger`; result also has `escaped, fire, fastest, firstOut, quicker`.
`input.sample(dt, sim, camera)`; the struct has `boost`, and the mode is always 'stick': the mouse flies the ship where it points.
`world.events`: `{ type: 'burst', x, y, s, size }`, far explosions, read and cleared by main each frame. `ship.SCALE`, `post.aim = { at, blur }`,
and `actor.scene = { wind, still, motes, heat, light(U) }` serve the scenes. The outro keeps drawing behind the result until `end()`.

## Space
Course space: `s` forward metres, `x` right, `y` up. Render space: X=x, Y=y, Z = -(s - U.uBase.value).
Roll `a` is radians, positive = counter-clockwise seen from behind the ship (three's rotation.z).
The ship is symmetric under a half turn: compare rolls modulo PI.

## Files
| file | what | pure (Node-safe) |
|---|---|---|
| config.js, rng.js, sectors.js | constants, seeded RNG, palettes | yes |
| collide.js, course.js, sim.js, bot.js | game rules | yes |
| glsl.js | shared uniforms `U`, `arcMaterial()`, lighting | no |
| textures.js, hull.js, world.js, scenes.js, post.js, main.js | hull rendering, obstacles, scenery per sector, post, loop | no |
| cinema.js | the bomb and the escape: sets, camera, actors | no |
| ship.js, fx.js | ship model, trails, shield, explosion, sparks, speed streaks | no |
| audio.js, radio.js | all sound, synthesised, and the recorded radio voice | no |
| input.js, ui.js, share.js, index.html, css/style.css | controls, HUD, screens, share card | no |

## Obstacles
Every solid thing on the course is a prim, and every collision is a 2D test in the x/y plane while the ship
overlaps the prim along s:
```js
{ s, x, y, hs, hx, hy, rot,        // centre, half sizes, rotation about the s axis
  kind: 'box' | 'disc',            // disc: circle of radius hx in x/y (rocks, pipes seen end-on)
  look: 'panel'|'greeble'|'rib'|'hazard'|'mono'|'beam'|'laser'|'rock'|'blade'|'column',  // material, for the renderer
  shape: 'box' | 'cylY' | 'cylX' | 'cylS' | 'rock',  // how to draw it; cylY/cylX: round bar along local y/x
  tint: 0..1,                      // small brightness variation
  motion: null | { type:'spin', rate, cx, cy } | { type:'slide', dx, dy, range } | { type:'sway', dx, dy, freq } }
```
**Motion depends on distance, never on time.** With `dz = prim.s - ship.s`:
spin rotates the prim about (cx,cy) by `rate*dz` (and adds that to rot); slide offsets by `(dx,dy)*clamp(dz/range,0,1)`;
sway offsets by `(dx,dy)*sin(dz*freq)`. At dz=0 every prim is at its nominal place, so a course is fair and
identical at any speed. `posePrim(prim, shipS, out)` in collide.js returns `{x,y,rot}`, and the renderer uses the same function.

## course.js
```js
class Course {
  constructor(seed, { startSector = 0 } = {})
  patterns   // array, in order: { id, type, s0, s1, sector, prims:[], gates:[], cells:[] }
  extend(toS)          // generate until the course reaches toS; deterministic for a seed however it is called
  prune(beforeS)       // forget patterns that ended before s
  sectorAt(s)          // integer sector number n (use sectorInfo(n) from sectors.js)
  pathAt(s, out)       // {x, y, roll} on the golden path
}
gate = { id, s, x, y, rot, halfLen, halfGap, kind:'slit'|'gap' }   // a hole to thread; rot = roll that fits
cell = { id, s, x, y }                                             // glowing pickup on the golden path
```
The generator lays the golden path first (where a good pilot would be, including roll), then puts obstacles around
it. A candidate prim that comes within the margin of the ship box swept along the path is dropped or moved.
So every course can be flown.

Sector length is SECTOR_LEN. The first 260 m of the run are empty; keep the last 160 m and first 200 m of each sector clear of prims
(a colossal gateway is drawn there by the renderer). Patterns (difficulty 0..1 grows with distance, no cap on laps):
- `blocks`: a field of cubes, 3..14 m, some huge, filling x ±70, y ±45 so it feels endless
- `pillars`: full-height columns (hy 160); weave left and right. Later some gaps are too narrow for a level wing: go through on edge
- `beams`: full-width girders (hx 200); weave up and down
- `slit`: a wall over the whole play area (at least ±75 × ±50, sometimes 200) with one slot, made of 4 prims rotated with the slot. Slot length 15→8 m,
  gap 2.7→1.6 m. The wing is 3 m wide, so a level ship cannot pass an upright slot. Slots sit only at multiples of 45°
- `corkscrew`: 4..7 slits in a row, each turned 45° more, small moves between them
- `knife`: two huge slabs with a 2.6..3.4 m channel, 120..260 m long, flown on edge, with bars across it to go over and under
- `rotor`: a wheel of 3..6 blades spinning on a hub
- `iris`: slabs that slide shut as you come, leaving a slot at the moment you cross
- `pistons`: big blocks that slide in from the sides, floor and ceiling
- `lasers`: thin beams (0.12 m) in rows or fans, some swaying
- `debris`: rocks and torn plates, discs and tilted boxes, turning slowly
- `monoliths`: tall thin black slabs standing in rows like a library, some lanes only wide enough on edge
Sector mix: intake: blocks, pillars, beams, then slits at 0° and 90°. spine: slits, narrow pillars, knife, beams.
foundry: rotors, pistons, slits with diagonals. archive: monoliths, corkscrew, slits, beams. breach: debris, slits (diagonal), knife.
heart: lasers, iris, corkscrew, rotor. From lap 2 every sector may borrow any pattern.
First-run teaching: in sector 0 of the intake lap 0, order is fixed: ~2 easy blocks/pillars patterns, a wide level slit (gap 3.2), then the first upright slit
(gap 3.0, with 3.5 s of clear run-up), then mixed.
Pacing: plan the path so the sideways speed it needs stays under 45% of lateralMax(speedAt(s)) and there are 1.6 s (easy) to 0.75 s (hard)
between gates; a 90° turn needs 0.5 s. After any wall that blocks the view leave at least 1.2 s before the next prim.
Cells: short runs of 4..9, 14 m apart, on the golden path, mostly leading into gates.
Keep prim counts sane: under 90 per pattern, about 500 alive in a 1500 m window.

## sim.js
```js
class Sim {
  constructor({ seed, startSector = 0, immortal = false })
  course; alive; time
  ship = { s, x, y, vx, vy, roll, rollVel, bank, speed, invuln }   // bank: small visual lean from steering, not used in collisions
  arc                 // 0..1 charge;  shield: boolean
  stats = { dist, threads, perfects, grazes, cells, topSpeed, streak, bestStreak }
  nextGate            // the nearest gate ahead or null
  align               // 0..1: how well roll fits nextGate (1 = fits)
  events              // array cleared at the start of each step
  step(dt, input)     // dt is clamped to 1/20 and sub-stepped so nothing is skipped at top speed
}
input = { mode:'point'|'stick', px, py,   // point: wanted position in course metres
          ax, ay,                          // stick: -1..1
          rollHold: -1|0|1, tapL, tapR, flip }   // tap/flip are one-shot booleans; +1 = counter-clockwise
```
Events: `{type}` plus data: `thread {perfect, gate}`, `graze {x,y,side}`, `cell {x,y,s}`, `shieldUp`, `shieldBreak {x,y}`, `crash {x,y,nx,ny,look}`,
`sector {n}`, `flip {dir}`, `whoosh {side, size}` (a prim edge passed close by, for sound), `gate {gate}` (nextGate changed).
Rules: threading charges ARC.thread (perfect: ARC.perfect), grazes ARC.graze (once per prim), cells ARC.cell. At 1 the shield arms and
charge returns to 0. A hit with a shield: `shieldBreak`, invuln for ARC.invuln seconds. Without: `crash`, alive=false; after that step() lets the wreck drift and slow down (3 s).
`stats.dist` is the ship's s. Forward speed is speedAt(s).
Roll: flip goes to upright (nearest ±90°) if near level, or back to nearest level if near upright; tapL/tapR turn to the next 45° detent
in that direction (queue quickly repeated taps); rollHold spins at ROLL.rate; when let go it settles to the nearest detent. Motion eases, no jumps.
Aim assist: within ~0.35 s of a gate, if roll is nearly right and the ship would nearly fit, nudge gently (max 5 m/s) towards the slot's thin axis centre.

## bot.js
`botInput(sim, out)`: flies the golden path with look-ahead, using the same input struct as a person ('point' mode, tap/flip or a rollHold).
Used for the title screen demo and as the proof that courses are flyable.

## ship.js / fx.js
```js
class ShipView { constructor(); object /* Object3D in render space */;
  update(dt, sim, U)      // place, roll+bank, engine glow, wingtip ribbons, shield arcs, charge glow
  explode(); reset(); setVisible(b) }
class Fx { constructor(); object; update(dt, sim, U); handle(event, sim); reset() }  // sparks, streaks, cell bursts, shockwave, wreck pieces
```
Hull half span 1.6, half thickness ~0.32, length ~4.4, nose towards -z. Materials via arcMaterial so sector light rolls across the hull.
Everything additive must stay under HDR ~12 so bloom does not blow out. Everything that is drawn uses arcBend().

## audio.js
```js
class AudioEngine { constructor(); async unlock(); setMuted(b); muted;
  startRun(n); setSector(n); update(dt, { speed01, arc, shield, alive, align, height }); handle(event); endRun(); title(); suspend(); resume() }
```
No files; everything is synthesised. Music follows `sectorInfo(n).def.mood`.

## input.js
```js
class Input { constructor(canvas, { touchRoot }); enabled; sample(dt, sim) /* -> input struct */; onAny(cb); touch /* bool */; reset() }
```
Mouse: pointer position is where the ship goes. Click or Space: flip. Wheel or Q/E (also , / .): tap turns 45°, holding Q/E spins.
Arrows/WASD: stick. Touch: drag anywhere to steer (relative, 1:1.35), buttons bottom right: FLIP, and turn left/right (tap/hold). Gamepad: left stick,
A flip, bumpers turn. Esc/P pause. M mute. The latest device used wins. Arrow keys and Space must not scroll the page.

## ui.js / share.js
```js
class UI { constructor({ onStart(mode), onRetry(), onHome(), onPause(), onResume(), onMute(b), onShareImage() });
  show('loading'|'title'|'play'|'pause'|'over'); progress(0..1);
  hud({ dist, speed, arc, shield, align, gateIn /* s until gate or null */, best });  // called every frame: must be cheap
  toast(kind, text)  // 'thread'|'perfect'|'graze'|'shield'|'break'|'record'
  sector(title, line); hint(text|null); over(result); title(info) }
result = { mode:'endless'|'daily'|'challenge', dist, best, isBest, sectorTitle, threads, perfects, grazes, topSpeed, time, seed, day, challenge:{dist}|null }
info = { best, day, dailyBest, challenge }
```
share.js: `shareUrl(result)` → `${site}?c=<seed base36>.<dist>`, `parseChallenge(location.search)`, `shareText(result)`,
`xIntent(result)` → `https://x.com/intent/post?text=..&url=..`, `async makeCard(frameCanvas, result)` → a 1200×675 canvas.
