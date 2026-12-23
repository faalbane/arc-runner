# Arc Runner: design and module contracts

A browser flying game. You have just dropped a bomb into the reactor at the heart of the Arc, a derelict vessel so large that it
curves away from you. The radio shouts "You have to get out now!", and you run for it in a small, wide, flat ship:
100,000 metres from the reactor to open space, with the fire right behind you. One number matters: how far you got.
Inspirations: the pick-up-and-die purity of Cube Runner, and the feeling of a run through the inside of a capital ship.
All designs, names and sounds are original.

Static site, no build step, ES modules, only dependency `vendor/three.module.min.js` (r188). Runs from GitHub
Pages and inside a sandboxed iframe (localStorage may throw, `window.open`, Web Share, device motion may be missing).
Style: small modern plain JS, 2-space indent, short comments that explain why. No TypeScript, no frameworks.
Numbers below are for orientation. Where they differ from the code, `js/config.js` is right.

## What the game should be
1. **Fast.** It starts at 130 m/s (468 km/h), climbs to 260, and boost adds half as much again.
2. **Vast.** The hall is 1080 m from side wall to side wall. Holding the stick to one side from the middle takes more than ten seconds
   to reach the hard boundary. Nothing else stops the ship from going left or right.
3. **Alive everywhere.** The field is as dense, as varied and as fresh at the far left and far right as in the middle, right up to the
   side walls. Whoever flies straight on has something in the way after about a second (median), wherever that is. No strip along a wall,
   a lane border or a line of columns is a place to hide.
4. **Every barrier is a choice.** A wall never has just one opening. Each lane of it has two to four: easy windows that pay nothing, slots
   at different angles that pay, needles that pay double, a way over, under or around. About three bulkheads in ten have turned slots only:
   then the ship must turn, but there are still at least two angles to choose from.
5. **Fair.** Every lane can be flown from start to end. What moves depends on distance, never on time, so a course is the same for
   everyone at any speed and frame rate. Openings are framed in light so that their kind and angle can be read from far off.
6. **Urgent, huge and physical.** The fire gains on a cruising ship and now and then surges; boost is the way to stay ahead of it.

## Space
Course space: `s` forward metres, `x` right, `y` up. Render space: X = x, Y = y, Z = -(s - U.uBase.value); uBase moves on in steps of REBASE (4096 m).
Roll is radians, positive = counter-clockwise seen from behind the ship (three's rotation.z). The ship is symmetric under a half turn:
compare rolls modulo PI with `rollDiff(a, b)`.
The ship flies in |x| <= BOUNDS.x (541), |y| <= BOUNDS.y (14). The side walls stand at |x| = WALL_X (544).
**Scenery keeps out of |x| < WALL_X, |y| < 20.** Everything solid in there is a prim made by course.js.

- **Lanes.** 2 x LANES + 1 = fifteen strips of LANE (72 m); lane k is centred on x = k * LANE. Lanes are not walls: the ship goes from one
  to the next at will. Each lane is a stream of patterns with its own random numbers and its own golden path, and keeps inside its strip.
- **Bays.** The scenery repeats every five lanes (BAY = 360 m, centred on x = -360, 0, 360) with different contents. Lines of giant columns
  part the bays and stand along the side walls: they are solid, so course.js makes them.
- **Sectors.** SECTOR_LEN (4000 m) each, twenty-five of them, in the order heart, foundry, spine, archive, intake, breach, then round again.
  The very last one is always a Breach, called The Way Out, and on the lap before it Breach and White Archive change places, so that the last
  thing before open space is white and shut in. Gateways between them span the hall, with nothing solid
  160 m before and 200 m after. The last 1700 m are clear: the way out is seen growing.

## Files
| file | what | pure (Node-safe) |
|---|---|---|
| config.js, rng.js, sectors.js | constants, seeded random numbers, palettes and order of the sectors | yes |
| collide.js, walls.js, course.js, sim.js, bot.js | game rules | yes |
| glsl.js | shared uniforms `U`, `arcMaterial()`, lighting, haze | no |
| textures.js, hull.js, world.js, scenes.js | hull textures, instanced parts, obstacles and gates, scenery per sector | no |
| post.js | HDR target, bloom, rays, grade | no |
| cinema.js | the bomb and the escape: sets, camera, actors | no |
| ship.js, fx.js | ship model, trails, shield, explosion, sparks, speed streaks | no |
| audio.js, radio.js | all sound, synthesised, and the recorded radio voice (files in voice/) | no |
| input.js, ui.js, share.js, index.html, css/style.css | controls, HUD, screens, share card | no |
| main.js | boot, states, chase camera, frame loop | no |
| counter.js, stats.html, .github/workflows/counter.yml, tools/counter.mjs | how many people play: one request to GitHub per browser and day, a nightly note, a page with the numbers | yes |

## Obstacles
Every solid thing on the course is a prim, and every collision is a 2D test in the x/y plane while the ship overlaps the prim along s:
```js
{ s, x, y, hs, hx, hy, rot,        // centre, half sizes, rotation about the s axis
  kind: 'box' | 'disc',            // disc: circle of radius hx in x/y
  look: 'panel'|'greeble'|'rib'|'hazard'|'mono'|'beam'|'laser'|'rock'|'blade'|'column',  // material, for the renderer
  shape: 'box' | 'cylY' | 'cylX' | 'cylS' | 'rock',  // how to draw it; cylY/cylX: round bar along local y/x
  gate: true,                      // part of a wall with ways through: no near-miss bonus, few lamps
  tint: 0..1,
  motion: null | { type:'spin', rate, cx, cy } | { type:'slide', dx, dy, range } | { type:'sway', dx, dy, freq } }
```
With `dz = prim.s - ship.s`: spin rotates the prim about (cx,cy) by `rate*dz` (and adds that to rot); slide offsets by
`(dx,dy)*clamp(dz/range,0,1)`; sway offsets by `(dx,dy)*sin(dz*freq)`. At dz = 0 every prim is at its nominal place.
`posePrim(prim, shipS, out)` returns `{x,y,rot}`; the renderer uses the same function.

A **gate** is a way through:
```js
{ id, lane, s, x, y, rot, halfLen, halfGap,   // rot: the roll that fits; half sizes along and across
  kind: 'window' | 'slit' | 'gap',            // roomy, a slot in a wall, one of a row of gaps between bars
  worth: 0 | 1 | 2,                           // window, slot or gap, needle
  bare: null | 'up' | 'down' | 'both' | 'all', // sides where the wall ends and there is no edge to light
  from }                                      // where the hole begins: before s only in a long crack (knife)
```
A **cell** is a pickup: `{ id, s, x, y, taken }`.

## walls.js
Walls with a choice. A wall across a lane is a row of columns with one or two openings each. `offer(b)` draws up what a wall has to give (the
golden path's own way first, and usually not the easy one), `raise(b, s, hs, to, list)` spreads the openings over the lane and fills the rest.
`fence()` and `comb()` are stretches of parallel bars and barred windows that can stand in such a wall. Kinds of opening: window, broken (a ragged
hole), low (fly over it), hang (dive under it), open (the wall stops short), slit, needle, and slits whose doors slide shut or turn as you come.

## course.js
```js
class Course {
  constructor(seed, { startSector = 0 } = {})
  patterns                 // of all lanes, in order of id and s0: { id, lane, type, s0, s1, sector, prims, gates, cells }
  extend(toS, most)        // generate until every lane reaches toS, but do at most `most` pieces of work now
  prune(beforeS)           // forget patterns that ended before s
  sectorAt(s)              // sector number n; sectorInfo(n) in sectors.js tells the rest
  pathAt(s, out, lane)     // { x, y, roll } on a lane's golden path
}
```
The lane that is furthest behind always grows next, so a course is the same whoever asks for it and however far ahead. In each lane the
generator lays the golden path first (where a good pilot would be, roll included), then puts obstacles around it; whatever would come
within the margin of the ship on that path is dropped. The path may use 45% of the ship's sideways speed.
Patterns: `blocks`, `pillars`, `beams`, `slit`, `corkscrew` (two screws), `knife` (long cracks and galleries), `rotor` (wheels), `iris` (closing doors),
`pistons`, `lasers`, `debris`, `monoliths`. Besides these: `bulkhead`, a wall across all lanes at one distance, two or three times per sector;
`arcade`, the columns between the bays (their lane number ends in .5, they have no gates); `sprint`, pickups on the last stretch (no prims).
Density swings slowly and against each other in neighbouring lanes (`heatAt`), and lines that have been open for long get something in their way.
First half minute, in every lane: dodge; after twelve seconds a wall with wide windows beside a level slot; 3.6 s later one that wants a turn.
Under 90 prims per pattern, about 2000 in any 1500 m of the whole hall.

## sim.js
```js
class Sim {
  constructor({ seed, startSector = 0, immortal = false, assist = true, lane = 0 })
  course; alive; time; escaped; caught          // caught is set by main when the fire took the ship
  ship = { s, x, y, vx, vy, roll, rollVel, rollTo, bank, speed, cruise, boost /* 0..1 */, invuln }
  fuel /* 0..1 */; boosting; dry; lead /* metres to the fire */; danger /* 0..1 */; arc /* 0..1 */; shield
  stats = { dist, windows, needles, threads, perfects, grazes, cells, topSpeed, streak, bestStreak }
  nextGate     // the opening the ship is flying at, in the wall of the lane it will be in, or null
  through      // the opening it took last: the camera follows it there
  align        // 0..1: how well the roll fits nextGate; any roll fits a window
  events       // cleared at the start of each step
  step(dt, input)     // dt is clamped to 1/20 and cut into sub-steps, so nothing is skipped at top speed
}
input = { mode: 'stick' | 'point', ax, ay /* -1..1 */, px, py /* metres, for the bot */,
          rollHold: -1|0|1, tapL, tapR, flip /* one-shot */, boost }     // +1 = counter-clockwise
```
Events: `thread {perfect, gate}`, `pass {gate}` (a window), `graze {x,y,side}`, `cell {id,x,y,s}`, `shieldUp`, `shieldBreak {x,y}`, `scrape {side,x,y}`,
`crash {x,y,nx,ny,look}` (look 'blast': the fire), `sector {n}`, `flip {dir, angle}`, `whoosh {side, size}`, `gate {gate}`, `boost {on}`, `empty`,
`danger {on}`, `flare` (the fire surges), `milestone {dist}`, `escape`.
- **Pay.** A threaded slot charges the shield and refills fuel, times its worth; a perfect one charges more. Near misses charge a little, cells only
  refuel. A full charge arms a shield that takes one hit; each shield costs more than the last. Windows count in stats and pay nothing.
- **Fire.** `lead` starts at 600 m and shrinks by 4 m/s at first, 34 in the end; more than 600 is not banked. Before some gateways it flares up,
  comes to about 210 m, and falls back. When and where follows from the seed.
- **Roll.** Flip goes to upright, or back to level. Taps turn to the next 45 degrees and queue up. Holding spins, letting go settles on a detent.
- **Shield.** Broken, it protects for 1.4 s, and as far as any wall that comes right after: the first one that counts was in plain view before.
- **Aim assist** leads a ship whose roll fits, and which would nearly hit the slot, to its middle; it fades as the run gets long.

## bot.js, test/pilots.mjs
`botInput(sim, out)` flies the golden path of `sim.lane` with the same input as a person: the demo on the title screen, and the proof that every
lane can be flown. `test/pilots.mjs` has pilots as slow and clumsy as people, for balance: `node test/pilots.mjs 12 normal`.

## Drawing
- `hull.js`: `Parts` is one table on the GPU (a float texture) that holds every solid part, placed by course distance, so nothing is sent again when the
  origin moves. Each frame `draw()` writes lists of row numbers per shape: what the camera can see and the haze does not hide, no finer than its
  size on screen needs, nearest first. What moves lives in the first rows, because Safari and Firefox copy all rows before the one that is sent.
  `Pool` is a small set of parts for the scenes in cinema.js. `Shafts`: soft beams. `Bursts`: explosions.
- `world.js`: `world.put(own, form, o)` adds a part that belongs to `own` and goes with it. Patterns and scenery are put up a little per frame, far
  ahead, behind the haze (`U.uFar`). `world.parts.count`, `world.parts.dropped`; `world.pools` is the list of meshes, to hide them.
  `world.events`: `{ type: 'burst', x, y, s, size }`, read and cleared by main each frame.
- `scenes.js`: the hall in chunks of 256 m, each in SLOTS side by side: three bays, two lines of piers, two side walls, and what spans it all.
  `buildChunk(world, own, n, slot)` is a generator.
- Light of the ways through: windows a calm cool outline, slots bright with a guide line along their axis, needles white-hot with two lines. Edges
  marked `bare` get none. The one the ship is flying at stands out.
- Everything drawn uses `arcBend()` (the hall curves). Everything additive stays under HDR ~12. Uniforms worth knowing: `uFire`, `uAlarm`, `uBoost`, `uFar`.
- Budget: about 35 draw calls, 275,000 triangles (phones 206,000).

## States and scenes
main.js: loading, title, intro, play, pause, outro, over. `cinema.js` runs intro and outro: it owns the camera and an `actor` (the sim with its own
`ship`) while `active`; the run is not stepped. The reactor set lies behind the start (s < 0), and the intro hands over in one continuous move to the
chase camera at s = 0. Any key, click or tap skips it. A retry goes straight to flying. In the outro the end of the ring is the mouth of the hall, three bays wide,
and about three times larger than life: true to scale it would be a thin crack. The outro keeps drawing behind the result until `end()`.
`actor.scene = { wind, still, motes, heat, light(U) }`, `post.aim = { at, blur }` and `ship.SCALE` serve the scenes.

## Sound
```js
class AudioEngine { unlock(); loud(); setMuted(b); startRun(n); setSector(n); handle(event); endRun(); title(); suspend(); resume();
  update(dt, { speed01, arc, shield, alive, align, height, turn, roll, boost, danger });
  scene('intro'|'outro'); cue(name); say(id); onCaption(text, seconds) }
```
iPhones in silent mode mute a page without telling it. There the sound button reads "Tap for sound" (`maySilence`), and a tap makes the game heard all the
same (`loud()`), for this visit. Turned on during the intro, the scene starts again from the beginning.
Everything but the radio voice is synthesised. The score follows `sectorInfo(n).def.mood`.
Cues: `dive, release, fall, impact, alarm, ignite, launch, burst, finale`. Lines: js/radio.js.

## Controls and screens
`input.sample(dt, sim, camera)` returns the struct above, always as a stick: the mouse flies the ship where it points, touch is a stick under the thumb.
Mouse: click flips, wheel turns, right button boosts. Keys: arrows/WASD, Space, Q/E, Shift or F, Esc/P, M. The device used last wins.
```js
class UI { constructor({ onStart(mode), onRetry, onHome, onPause, onResume, onMute(b), onSkip, onShareImage });
  show(screen); progress(p); title(info); hud(state) /* every frame: must be cheap */; toast(kind, text); sector(title, line);
  hint('steer'|'boost'|'flip'|'roll'|'level'|'arc'|null); caption(text, seconds); milestone(dist); over(result) }
```
share.js: `shareUrl(result)` is `${site}?c=<seed base36>.<dist>`, `parseChallenge(location.search)`, `shareText`, `xIntent`, `makeCard(frame, result)`.

## Working on it
`npm test` runs the rules: courses can be flown, walls have ways through and no leaks, nothing solid where scenery or gateways are, no quiet place,
difficulty measured with the pilots. `?dev` gives `window.arc` in the page; with `&hold` nothing moves until `arc.run(seconds)`.
`npm run stamp` writes the addresses of all scripts and styles into index.html, each with a stamp of its content. Without it a visitor may get the
old files, or some of each, from the caches for ten minutes after an update. The live site is the branch `gh-pages`: pushing `main` there puts it online.
