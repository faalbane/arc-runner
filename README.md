# Arc Runner

![The ship banking past a planet, seen through the broken hull of the Arc](og.jpg)

Fly a small, flat ship through the inside of a vessel so large that it curves away from you.
The speed only goes up. Get as far as you can.

**Play:** https://faalbane.github.io/arc-runner/

| | Keyboard and mouse | Touch | Gamepad |
|---|---|---|---|
| Steer | mouse, or arrows / WASD | drag anywhere | left stick |
| Flip on edge (90°) | click or Space | Flip button | A |
| Turn 45° (hold to spin) | Q / E or wheel | turn buttons | bumpers |

The ship is wide and thin. When a gap is too narrow for the wings, turn on edge and slip through.
Threading gates, near misses and arc cells charge the arc. A full charge arms a shield that takes one hit.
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

To host it, push to GitHub and set Settings → Pages → Deploy from a branch → `main`, `/ (root)`.
If the address changes, update `LINKS.site` in `js/config.js`, the `og:image` and `twitter:image` tags in `index.html`, and the Play link above.

## Where things are

`SPEC.md` describes the design and how the modules fit together. In short: `course.js` lays a path that can always be
flown and builds obstacles around it, `sim.js` holds the rules, `world.js` and `hull.js` draw the Arc, `ship.js` and `fx.js`
the ship, `post.js` the light, `audio.js` synthesises all sound, `ui.js`, `input.js` and `share.js` do the rest.

Add `?dev` for development: `?dev&sector=4` starts in the Breach, `&bot` lets the autopilot fly, `&scale=1` fixes the resolution,
`&seed=7` fixes the course.

## Credits

Made by [faalbane](https://github.com/faalbane) with Claude. If you like it, [buy me a coffee](https://buymeacoffee.com/faalbane).
Uses [three.js](https://threejs.org) (MIT) and the fonts Saira and Michroma (SIL Open Font License).
