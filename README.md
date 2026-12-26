# Arc Pilot has moved

**Play:** https://faalbane.github.io/arc-pilot/

On its first day the game was called Arc Runner and lived here. This repository now does two things: its old address forwards to the new one, and it
counts the players. The files that are counted are in the release `counter`, `.github/workflows/counter.yml` writes down every day, and
[this page](https://faalbane.github.io/arc-pilot/stats.html) shows the numbers. The code here is the game as it was on that day; what follows describes it.

| | Keyboard and mouse | Touch | Gamepad |
|---|---|---|---|
| Steer | fly where you point the mouse, or arrows / WASD | drag anywhere | left stick |
| Boost | hold Shift, F or the right mouse button | Boost button | right trigger |
| Flip on edge (90°) | click or Space | Flip button | A |
| Turn 45° (hold to spin) | Q / E or wheel | turn buttons | bumpers |

The hall is more than a kilometre wide, and you can fly anywhere in it. Every barrier has several ways through: wide windows are safe,
tight slots pay, needles pay double. The ship is wide and thin, so when a slot is too narrow for the wings, turn on edge and slip through.
Threaded slots and near misses charge a shield that takes one hit. Slots and pickups refill the boost, and boost is what keeps you ahead
of the fire.
The daily run is the same course for everyone, and a challenge link sends a friend down the course you just flew.

## Run it

No build step. Serve the folder and open it:

```bash
python3 -m http.server 8000
```

Tests for the flight rules (Node 20 or later):

```bash
npm test
```

The live site is served from the branch `gh-pages`: pushing there puts it online. After changing a script or a style run `npm run stamp`, so that
nobody gets an old one from a cache; the tests tell you if you forget.
If the address changes, update `LINKS.site` in `js/config.js`, the `og:image` and `twitter:image` tags in `index.html`, and the Play link above.

## Players

The [numbers](https://faalbane.github.io/arc-runner/stats.html) show how many people play, and nothing about who they are: no cookies, no identifiers,
no other company. On the first run of a day the game asks GitHub for a tiny file in the release `counter`, and GitHub counts how often that happens.
`.github/workflows/counter.yml` makes that release when it is started by hand, and from then on writes down the count of each day.

## Where things are

`SPEC.md` describes the design and how the modules fit together. In short: `course.js` lays fifteen lanes side by side, each with a path
that can always be flown, and builds obstacles around them, `walls.js` gives every wall its ways through, `sim.js` holds the rules, `world.js`,
`scenes.js` and `hull.js` draw the Arc, `cinema.js` plays the bomb and the escape, `ship.js` and `fx.js` draw the ship, `post.js` the light,
`audio.js` synthesises all sound but the radio voice, whose lines are in `radio.js` and `voice/`, `ui.js`, `input.js` and `share.js` do the rest.

Add `?dev` for development: `?dev&sector=5` starts in the Breach, `&bot` lets the autopilot fly, `&scale=1` fixes the resolution,
`&seed=7` fixes the course.

## Credits

Made by [faalbane](https://github.com/faalbane) with Claude. If you like it, [buy me a coffee](https://buymeacoffee.com/faalbane).
Uses [three.js](https://threejs.org) (MIT) and the fonts Saira and Michroma (SIL Open Font License).
The radio voice was generated with [Kokoro-82M](https://github.com/hexgrad/kokoro) (Apache License 2.0), stock voice af_heart, through
[kokoro-onnx](https://github.com/thewh1teagle/kokoro-onnx) (MIT), and then processed. It is a synthetic voice, not a recording of a person.

---

## Agent Onboarding & Contributor Reference

> **Agent Quick Start:** Read this `README.md` before editing code. See `AGENTS.md` and `CLAUDE.md` for universal contributor norms.

### Overview & Live Status
- **Repository:** `faalbane/arc-runner` (Public, default branch `main`)
- **Primary Stack:** Node.js / JavaScript / TypeScript
- **Live URLs / Domains:** Use only endpoints explicitly documented in this repository or its workflows (none fabricated).

### Repository Map
| Path | Role |
|---|---|
| `.nojekyll` | Repository directory or file |
| `README.md` | Primary repository overview and agent onboarding |
| `SPEC.md` | Documentation file |
| `apple-touch-icon.png` | Repository directory or file |
| `arc-pilot.jpg` | Repository directory or file |
| `css` | Repository directory or file |
| `favicon.svg` | Repository directory or file |
| `fonts` | Repository directory or file |
| `index.html` | Repository directory or file |
| `js` | Repository directory or file |
| `package.json` | Node.js manifest, dependencies, and scripts |
| `stats.html` | Repository directory or file |
| `test` | Automated test suite |
| `tools` | Developer and lab tooling |
| `vendor` | Repository directory or file |
| `voice` | Repository directory or file |

### Local Setup & Verification
```bash
npm ci
npm run test  # node --test test/*.test.mjs
```

### Environment & Secrets (Names Only)
Never commit, print, echo, or paste real secret values.

**GitHub Actions Secret Names:**
- None currently configured in GitHub Actions secrets (`gh secret list` returned none).

**Detected Environment Variable Names:**
- None detected in top-level manifests or `.env.example`.

### CI/CD, Deployment & Rollback
- `counter.yml` (Play counter): triggers on workflow_dispatch, schedule.
- **Rollback:** Never force-push `main`. Roll back by reverting the offending commit on `main` (`git revert --no-edit <sha> && git push origin main`).

### Persistent State Guardrails & Contributor Rules
- Never commit `.env` files, API keys, credentials, or production user data.
- Keep persistent state outside deploy/build output directories when deploying to hosts or VMs.
- Run local verification checks before pushing, and update this `README.md` whenever architecture, commands, workflows, or env/secret names change.
- Keep documentation and user-facing text free of em dashes and en dashes.
