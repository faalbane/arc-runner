// Screens and flight instruments. All markup is in index.html; this file fills it in and moves it.
// hud() runs every frame, so it only touches the page when something visible changed.
import { LINKS, ESCAPE, SECTOR_LEN } from './config.js';
import { metres, kmh, clock, ending, dailyNumber, sectorByTitle, shareUrl, xIntent, makeCard, isCard } from './share.js';

const $ = (id) => document.getElementById(id);
const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
// Keys that do something else, or nothing by themselves: they do not skip a scene. Shift may already be the boost.
const SILENT = /^(Shift|Control|Alt|AltGraph|Meta|CapsLock|NumLock|ScrollLock|Fn|Tab|[mM]|F\d+|Audio.*|Media.*|Unidentified|Dead)$/;
const setText = (el, text) => { if (el._t !== text) { el._t = text; el.textContent = text; } };
const PRESS_GUARD = 350;       // ms: a button mashed during the crash must not skip the result
// ms before a press skips a scene. The intro starts under the finger that pressed Launch; the outro under hands that are still flying.
const SKIP_GUARD = { intro: 400, outro: 1500 };

// What each device calls its controls. **bold** marks the name of the control.
const LEGEND = {
  mouse: [['Mouse or WASD', 'to steer'], ['Shift or right click', 'to boost'], ['Click or Space', 'to fly on edge'], ['Q and E', 'to turn 45°']],
  touch: [['Drag anywhere', 'to steer'], ['Hold Boost', 'to go faster'], ['Flip', 'to fly on edge'], ['Arrows', 'to turn 45°']],
  pad: [['Left stick', 'to steer'], ['Right trigger', 'to boost'], ['A', 'to fly on edge'], ['Bumpers', 'to turn 45°']],
};
LEGEND.keys = LEGEND.mouse;
// Said only where there is time to read it: on the pause screen.
const LEGEND_ALL = { mouse: [['F', 'boosts too'], ['Esc', 'to pause']], pad: [['Start', 'to pause']] };
LEGEND_ALL.keys = LEGEND_ALL.mouse;

const HINTS = {
  steer: {
    mouse: '**Fly where you point**', keys: '**WASD** or the **arrow keys** steer',
    touch: '**Drag** the way you want to go, **and hold**', pad: 'The **left stick** steers',
  },
  boost: {
    mouse: 'Hold **Shift** or the **right button** to boost', keys: 'Hold **Shift** to boost',
    touch: 'Hold **Boost** to pull away from the fire', pad: 'Hold the **right trigger** to boost',
  },
  flip: {
    mouse: '**Click** or **Space** to fly on edge', keys: '**Space** to fly on edge',
    touch: '**Flip** to fly on edge', pad: '**A** to fly on edge',
  },
  roll: {
    mouse: '**Q** and **E** turn 45°. Hold to spin', keys: '**Q** and **E** turn 45°. Hold to spin',
    touch: 'The **arrows** turn 45°. Hold to spin', pad: 'The **bumpers** turn 45°. Hold to spin',
  },
  level: {
    mouse: '**Click** or **Space** to fly flat again', keys: '**Space** to fly flat again',
    touch: '**Flip** to fly flat again', pad: '**A** to fly flat again',
  },
  arc: 'Tight slots and near misses fill the arc. **A full arc takes one hit for you**',
};

// What there is to be proud of at each milestone. Any other distance just says how far is left.
const MILES = {
  10000: ['10,000 m', 'A tenth of the way out'], 25000: ['25,000 m', 'A quarter of the way out'],
  50000: ['Halfway out', '50,000 m to open space'], 75000: ['75,000 m', 'Three quarters of the way out'],
  90000: ['90,000 m', '10,000 m to open space'], 98800: ['Nearly out', '1,200 m, straight ahead'],
};

// lane 0: news, lane 1: threading, lane 2: near misses. One toast per lane, so they never overlap.
const TOASTS = {
  thread: { text: 'Threaded', lane: 1, ms: 760 }, perfect: { text: 'Perfect', lane: 1, ms: 950 }, needle: { text: 'Needle', lane: 1, ms: 950 },
  graze: { text: 'Close', lane: 2, ms: 520 }, shield: { text: 'Shield armed', lane: 0, ms: 1500 },
  break: { text: 'Shield lost', lane: 0, ms: 1400 }, record: { text: 'New best', lane: 0, ms: 1900 },
};

export class UI {
  constructor(callbacks = {}) {
    this.cb = callbacks;
    this.root = $('ui');
    this.screen = 'loading';
    this.device = 'mouse';
    this.muted = false;
    this.ask = false;              // the sound may be off without the page knowing: see askForSound()
    this.result = null;
    this._shownAt = 0;
    this._hint = null;

    const still = matchMedia('(prefers-reduced-motion: reduce)');
    this.reducedMotion = still.matches;
    still.addEventListener?.('change', () => { this.reducedMotion = still.matches; });

    for (const a of this.root.querySelectorAll('[data-link]')) a.href = LINKS[a.dataset.link];
    this.root.querySelector('[data-handle]').textContent = '@' + LINKS.xHandle;
    this._buildHud();
    this._buildToasts();
    this._bind();
    this.setDevice(matchMedia('(pointer: coarse)').matches ? 'touch' : 'mouse');
    this.show('loading');
    // Inside a page the keys arrive only after the first click: do not promise Space before that.
    if (self !== top && !document.hasFocus()) {
      this.root.classList.add('no-keys');
      addEventListener('focus', () => this.root.classList.remove('no-keys'), { once: true });
    }
  }

  // ---- screens ----

  show(name) {
    const from = this.screen;
    this.screen = name;
    this.root.dataset.screen = name;
    this._shownAt = performance.now();
    for (const s of this.root.querySelectorAll('.screen')) {
      const on = s.dataset.on.split(' ').includes(name);
      s.classList.toggle('on', on);
      s.inert = !on;
    }
    this._focusScreen();
    if ($('picture').open) $('picture').close();
    if (name === 'play' && from !== 'pause') this._resetHud();
    // A line that is being spoken when the scene ends is heard, and read, in flight. The result stands alone.
    if (name === 'title' || name === 'loading' || name === 'over' || (name === 'play' && from !== 'intro' && from !== 'pause')) this.caption(null);
    if (name === 'pause') $('live').textContent = 'Paused';
    if (name === 'intro' || name === 'outro') $('live').textContent = 'Scene. Press any key to skip.';
    if (name === 'over') { if (this._fresh) this._playResult(); }     // over() may come before or after
    if (name !== 'over') cancelAnimationFrame(this._count);
    if (name !== 'play' && name !== 'pause') { this.hint(null); this._cardAnim?.cancel(); this._mileAnim?.cancel(); }
  }

  progress(p) {
    this.root.style.setProperty('--p', clamp01(p).toFixed(3));
    setText($('load-pct'), p > 0 && p < 1 ? Math.round(p * 100) + '%' : '');
  }

  title({ best = 0, day = 0, dailyBest = 0, challenge = null, fastest = 0 } = {}) {
    document.documentElement.style.removeProperty('--accent');      // back to the colour of the game itself
    delete this.root.dataset.sector;
    setText($('daily-n'), '#' + dailyNumber(day));
    $('best-box').hidden = !(best > 0) || fastest > 0; setText($('t-best'), metres(best) + ' m');     // once out, only the time counts
    $('today-box').hidden = !(dailyBest > 0); setText($('t-today'), metres(dailyBest) + ' m');
    $('dare').hidden = $('b-dare').hidden = !challenge;
    $('fast-box').hidden = !(fastest > 0); setText($('t-fast'), clock(fastest));
    if (challenge) {
      const t = challenge.time;
      setText($('dare-a'), t ? 'Someone got out on this course in' : 'Someone got');
      setText($('dare-dist'), t ? clock(t) + '.' : metres(challenge.dist) + ' m');
      setText($('dare-b'), t ? 'Beat that.' : 'on this course. Beat it.');
    }
    // Only one button leads: with a challenge, that is the challenge.
    $('b-launch').classList.toggle('primary', !challenge);
  }

  over(r) {
    this.result = r;
    const dist = Math.floor(r.dist), rival = r.challenge?.dist || 0, theirs = r.challenge?.time || 0, best = r.best || 0, out = !!r.escaped;
    setText($('o-mode'), r.mode === 'daily' ? `Daily run #${dailyNumber(r.day)}` : r.mode === 'challenge' ? 'Challenge' : '');
    setText($('o-sector'), ending(r));
    // An escape is always the same distance: then the number is the time.
    setText($('o-dist'), out ? clock(r.time) : metres(dist));
    $('o-score').classList.toggle('out', out); $('o-score').classList.toggle('long', out || dist > 9999); $('o-score').classList.toggle('longest', !out && dist > 99999);
    setText($('o-threads'), metres(r.threads)); setText($('o-perfects'), metres(r.perfects));
    setText($('o-grazes'), metres(r.grazes)); setText($('o-speed'), String(kmh(r.topSpeed)));

    const lines = [], day = r.mode === 'daily' ? ' today' : '';
    if (out) {
      const off = r.time - r.fastest;
      if (theirs) lines.push(r.time < theirs ? `**Challenge beaten** by ${(theirs - r.time).toFixed(1)} s` : `${(r.time - theirs).toFixed(1)} s behind the challenge`);
      else if (rival) lines.push('**Challenge beaten**, all the way out');
      if (r.firstOut) lines.push(`**Your first way out**, ${metres(ESCAPE)} m`);
      else if (r.quicker) lines.push('**Your fastest yet**');
      else if (r.fastest > 0 && off > 0) lines.push(`${off.toFixed(1)} s off your fastest, ${clock(r.fastest)}`);
    } else {
      if (r.isBest) lines.push(`**New best${day}**`);
      if (rival && dist > rival) lines.push(`**Challenge beaten** by ${metres(dist - rival)} m`);
      else if (rival === dist && rival) lines.push('**Level with the challenge**, to the metre');
      else if (rival && !theirs) lines.push(`${metres(rival - dist)} m short of the challenge`);
      lines.push(`${metres(ESCAPE - dist)} m from open space`);
    }
    $('o-verdict').replaceChildren(...lines.map((text) => { const el = document.createElement('span'); this._rich(el, text); return el; }));
    const said = lines.join('. ').replaceAll('**', '');

    $('b-post').href = xIntent(r);
    this._label($('b-copy'), null); this._label($('b-save'), null);
    $('link-out').hidden = true;
    this._setAccent(sectorByTitle(r.sectorTitle));
    this._fresh = true;
    if (this.screen === 'over') this._playResult();
    $('live').textContent = out ? `You escaped the Arc in ${clock(r.time)}. ${said}` : `${ending(r)} after ${metres(dist)} metres. ${said}`;
  }

  // For a browser or a machine that cannot run the game.
  fail(text) {
    if (text) $('nope-text').textContent = text;
    document.documentElement.classList.add('no-gl');
  }

  // ---- flight ----

  hud(h) {
    const now = performance.now(), dt = Math.min(0.1, (now - this._hudAt) / 1000);
    this._hudAt = now;

    // 25 updates a second: digits that change faster than that are only a blur.
    if (now - this._textAt > 40) {
      this._textAt = now;
      this._digits(Math.max(0, Math.floor(h.dist)));
      const long = h.dist >= 1e5;
      if (long !== this._long) { this._long = long; $('digits').parentElement.classList.toggle('long', long); }
      setText($('h-speed'), String(kmh(h.speed)));
      const way = Math.round(clamp01(h.dist / ESCAPE) * 1000) / 1000;
      if (way !== this._way) { this._way = way; $('way-gone').style.transform = `scaleX(${way})`; }
      const best = h.best > 0 && h.best < ESCAPE ? h.best / ESCAPE : -1, past = h.dist > h.best;
      if (best !== this._best) { this._best = best; $('way-best').hidden = best < 0; $('way-best').style.left = `${best * 100}%`; }
      if (past !== this._past) { this._past = past; $('way').classList.toggle('past', past); }
      // Far off, the last digits would only flicker in the corner of the eye.
      const step = h.danger > 0 ? 1 : 10;
      setText(this._fireM, h.lead == null ? '' : `${metres(Math.ceil(h.lead / step) * step)} m`);
    }

    // The tank: the lower arc, the ring around the pointer and the ring around the Boost button.
    const fuel = Math.round(clamp01(h.fuel ?? 1) * 200) / 200;
    if (fuel !== this._fuel) { this._fuel = fuel; const off = (1 - fuel).toFixed(3); for (const el of this._tanks) el.style.strokeDashoffset = off; }
    const tank = h.dry ? 'dry' : h.boosting ? 'burn' : fuel < 0.995 ? 'fill' : 'full';
    if (tank !== this._tank) { this._tank = tank; this.root.dataset.fuel = tank; }

    // The fire: next to nothing while it is far, then the number grows, on a patch as hot as the edges of the picture.
    const heat = Math.round(clamp01(h.danger || 0) * 40) / 40;
    if (heat !== this._heat) {
      if (heat > 0 && !(this._heat > 0)) $('live').textContent = 'The fire is close behind you';
      this._heat = heat;
      this._fire.classList.toggle('near', heat > 0); this._fire.classList.toggle('close', heat > 0.6);
      this._fire.style.setProperty('--d', heat);
    }

    // The charge glides to its new value; a jump would read as a glitch.
    this._arc += (clamp01(h.arc) - this._arc) * (1 - Math.exp(-dt * 11));
    const arc = Math.round(this._arc * 250) / 250;
    if (arc !== this._arcShown) {
      this._arcShown = arc;
      const off = (1 - arc).toFixed(3);
      this._fillL.style.strokeDashoffset = this._fillR.style.strokeDashoffset = off;
    }
    if (h.shield !== this._shield) { this._shield = h.shield; this._gauge.classList.toggle('armed', !!h.shield); }

    // How well the roll fits the next gate: the bar levels out between its two marks.
    const near = h.gateIn == null ? 0 : Math.round(clamp01((2.3 - h.gateIn) / 0.6) * 20) / 20;
    if (near !== this._near) { this._near = near; this._fit.style.opacity = near; }
    if (near > 0) {
      const deg = Math.round((h.tilt || 0) * 180 / Math.PI);        // the bar is the wing, the marks are the gap
      if (deg !== this._deg) {
        this._deg = deg;
        this._bar.style.transform = `rotate(${-deg}deg)`;
        this._fit.classList.toggle('ok', Math.abs(deg) < 9);
      }
    }
  }

  toast(kind, text) {
    const t = TOASTS[kind] || TOASTS.thread, lane = this._lanes[t.lane];
    // The top line and a milestone share one place. Bad news goes first, anything else waits its turn.
    if (t.lane === 0 && this._mileAnim?.playState === 'running') {
      if (kind === 'break') this._mileAnim.cancel();
      else { this._mileAnim.finished.then(() => { if (this.screen === 'play') this.toast(kind, text); }, () => {}); return; }
    }
    lane.anim?.cancel();
    if (t.lane && !this._hint) $('hint').classList.add('cut');          // the answer replaces the question
    const el = lane.el;
    if (el._kind !== kind) { el._kind = kind; el.dataset.kind = kind; }
    setText(el, text || t.text);
    const off = this.reducedMotion ? 0 : this._toastDrift;
    lane.anim = el.animate([
      { opacity: 0, transform: `translate(-50%, ${-off}px) scale(1.06)`, offset: 0, easing: 'cubic-bezier(.1,.8,.2,1)' },
      { opacity: 1, transform: 'translate(-50%, 0) scale(1)', offset: 0.16 },
      { opacity: 1, transform: 'translate(-50%, 0) scale(1)', offset: 0.58, easing: 'cubic-bezier(.6,0,.9,.4)' },
      { opacity: 0, transform: `translate(-50%, ${off * 0.9}px) scale(.96)`, offset: 1 },
    ], { duration: t.ms });
    if (t.lane < 2 && !this.reducedMotion) {
      this._gauge.querySelector('svg').animate(
        [{ transform: `scale(${kind === 'thread' ? 1.02 : 1.05})` }, { transform: 'scale(1)' }], { duration: 420, easing: 'cubic-bezier(.1,.7,.2,1)' });
    }
  }

  // The title card at each gateway. Also moves the accent colour on, so main has nothing to look up.
  sector(title, line) {
    this._setAccent(sectorByTitle(title));
    setText($('h-sector'), title);
    setText($('card-title'), title); setText($('card-line'), line || '');
    const dx = this.reducedMotion ? 0 : 1;
    this._cardAnim?.cancel();
    // Every milestone lies on a gateway. A narrow screen has room for one of the two; the name also stands under the distance.
    if (innerWidth < 760 && this._mileAnim?.playState === 'running') return;
    this._cardAnim = $('card').animate([
      { opacity: 0, transform: `translateX(${-18 * dx}px)`, offset: 0, easing: 'cubic-bezier(.1,.7,.2,1)' },
      { opacity: 1, transform: 'translateX(0)', offset: 0.18 },
      { opacity: 1, transform: `translateX(${4 * dx}px)`, offset: 0.76, easing: 'ease-in' },
      { opacity: 0, transform: `translateX(${8 * dx}px)`, offset: 1 },
    ], { duration: 2700 });
  }

  // A radio line, for as long as it is spoken. null takes it away.
  caption(text, seconds = 3) {
    const el = $('caption');
    clearTimeout(this._captionOff);
    this.root.classList.toggle('talking', !!text);
    el.classList.toggle('on', !!text);
    if (!text) return;
    setText($('caption-text'), text);
    if (this.muted) $('live').textContent = text;            // otherwise it is heard, and need not be read out as well
    this._captionOff = setTimeout(() => this.caption(null), seconds * 1000 + 350);
  }

  // A short proud moment: a distance worth remembering, and what it means.
  milestone(dist) {
    const [a, b] = MILES[dist] || [`${metres(dist)} m`, `${metres(ESCAPE - dist)} m to open space`];
    setText($('mile-a'), a); setText($('mile-b'), b);
    $('live').textContent = `${a}. ${b}`;
    const k = this.reducedMotion ? 0 : 1;
    this._mileAnim?.cancel(); this._lanes[0].anim?.cancel();
    this._mileAnim = $('mile').animate([
      { opacity: 0, transform: `translateX(-50%) scale(${1 + 0.14 * k})`, letterSpacing: `${0.12 * k}em`, offset: 0, easing: 'cubic-bezier(.1,.8,.2,1)' },
      { opacity: 1, transform: 'translateX(-50%) scale(1)', letterSpacing: '0em', offset: 0.16 },
      { opacity: 1, transform: 'translateX(-50%) scale(1)', letterSpacing: '0em', offset: 0.8, easing: 'ease-in' },
      { opacity: 0, transform: 'translateX(-50%) scale(1)', letterSpacing: '0em', offset: 1 },
    ], { duration: 3000 });
    if (innerWidth < 760) this._cardAnim?.cancel();
    if (k) $('way').animate([{ boxShadow: '0 0 18px 4px rgba(255, 255, 255, .85)' }, { boxShadow: '0 0 0 0 rgba(255, 255, 255, 0)' }], { duration: 1100, easing: 'cubic-bezier(.1,.7,.2,1)' });
  }

  // 'steer' | 'boost' | 'flip' | 'roll' | 'level' | 'arc' show the words for the device in use. Any other text is shown as it is.
  hint(text) {
    this._hint = text || null;
    const el = $('hint'), preset = HINTS[text];
    if (text) el.classList.remove('cut');
    this.root.classList.toggle('hinting', !!text);
    this.root.classList.toggle('cue-flip', text === 'flip' || text === 'level');
    this.root.classList.toggle('cue-turn', text === 'roll');
    this.root.classList.toggle('cue-boost', text === 'boost');
    if (!text) { el.classList.toggle('cut', this._lanes.some((l, i) => i && l.anim?.playState === 'running')); el.classList.remove('on'); return; }
    this._rich(el, preset ? (typeof preset === 'string' ? preset : preset[this.device]) : text);
    el.classList.add('on');
  }

  setDevice(device) {
    this.device = device;
    this.root.dataset.device = device;
    for (const ul of this.root.querySelectorAll('[data-legend]')) {
      const rows = ul.dataset.legend ? [...LEGEND[device], ...(LEGEND_ALL[device] || [])] : LEGEND[device];
      ul.replaceChildren(...rows.map(([key, does]) => {
        const li = document.createElement('li'), b = document.createElement('b');
        b.textContent = key; li.append(b, ' ' + does);
        return li;
      }));
    }
    if (this._hint) this.hint(this._hint);
  }

  setMuted(on) {
    this.muted = !!on;
    const off = this.ask || this.muted; this.root.dataset.sound = off ? 'off' : 'on';
    for (const b of this.root.querySelectorAll('[data-act="mute"]')) {
      b.setAttribute('aria-pressed', String(off));
      b.querySelector('use').setAttribute('href', off ? '#i-mute' : '#i-sound');
      b.querySelector('span').textContent = this.ask ? 'Tap for sound' : off ? 'Sound off' : 'Sound on';
    }
  }
  // An iPhone in silent mode mutes a page without telling it. So the button does not claim that the sound is on until it was pressed.
  askForSound() { this.ask = true; this.setMuted(this.muted); }

  // ---- sharing ----

  async copyLink() {
    const url = shareUrl(this.result), out = $('link-out');
    let ok = false;
    try { await navigator.clipboard.writeText(url); ok = true; } catch { ok = this._copyOld(url); }
    if (ok) { this._label($('b-copy'), 'Link copied'); $('live').textContent = 'Link copied'; }
    else { out.value = url; out.hidden = false; out.focus(); out.select(); }     // no clipboard at all: copy by hand
  }

  // Shows the card, or hands it to the phone's own share sheet. `source` is the frame or a finished card.
  async picture(source) {
    const card = isCard(source) ? source : await makeCard(source, this.result);
    const blob = await new Promise((done) => card.toBlob(done, 'image/png'));
    if (this.screen !== 'over') return;                    // already flying again
    const name = `arc-runner-${Math.floor(this.result.dist)}m.png`;
    if (this.device === 'touch' && navigator.canShare) {
      const file = new File([blob], name, { type: 'image/png' });
      try {
        if (navigator.canShare({ files: [file] })) { await navigator.share({ files: [file] }); return; }
      } catch (e) { if (e.name === 'AbortError') return; /* refused: show the picture instead */ }
    }
    URL.revokeObjectURL(this._picUrl);
    this._picUrl = URL.createObjectURL(blob);
    $('pic-img').src = this._picUrl;
    $('pic-down').href = this._picUrl; $('pic-down').download = name;
    $('pic-down').hidden = self !== top;      // a sandboxed frame blocks downloads without a word
    setText($('pic-help'), this.device === 'touch' ? 'Press and hold the picture to save it.' : 'Right click the picture to copy or save it.');
    $('picture').showModal();
  }

  // ---- inside ----

  _focusScreen() {
    if (self !== top && navigator.userActivation?.hasBeenActive === false) return;      // a frame may not take the focus by itself
    const s = this.root.querySelector('.screen.on');
    s.tabIndex = -1; s.focus({ preventScroll: true });
  }

  _bind() {
    this.root.addEventListener('click', (e) => {
      const b = e.target.closest('[data-act]');
      // After a mouse or a finger, give the focus back, so Space still means the main button and not the last one pressed.
      if (e.detail && !$('picture').open) this._focusScreen();
      if (b) this._act(b.dataset.act);
      else if (e.target === $('picture')) $('picture').close();       // a click on the backdrop
    });
    const sound = (e) => !!e.target.closest?.('[data-act="mute"]');              // in a scene everything skips, but not this
    addEventListener('keydown', (e) => {
      if (this._scene()) { if (!e.repeat && !sound(e) && !SILENT.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) this._skip(); return; }
      if (e.repeat || (e.key !== 'Enter' && e.key !== ' ') || $('picture').open) return;
      if (this.screen === 'play' || this.screen === 'loading') return;
      if (e.target.closest?.('button, a, input')) return;                    // the focused control handles it
      e.preventDefault();
      this._confirm();
    });
    // Anywhere on the picture, not only on the button. A double click on Launch is one press, not two.
    addEventListener('click', (e) => { if (this._scene() && !sound(e) && !(e.detail === 2 && performance.now() - this._shownAt < 700)) this._skip(); });
    addEventListener('contextmenu', (e) => { if (this._scene()) e.preventDefault(); });
    addEventListener('arcdevice', (e) => this.setDevice(e.detail));
    addEventListener('arccommand', (e) => {
      if ($('picture').open) { if (e.detail === 'back') $('picture').close(); return; }
      if (e.detail === 'mute') this._act('mute');
      else if (this._scene()) this._skip();
      else if (e.detail === 'confirm') this._confirm();
      else if (e.detail === 'back') { if (this.screen === 'over') this._act('home'); else if (this.screen === 'pause') this._act('resume'); }
      else if (e.detail === 'pause') {
        if (this.screen === 'play') this._act('pause');
        else if (this.screen === 'pause') this._act('resume');
      }
    });
    // Nobody can fly a window they have left.
    const left = () => { if (this.screen === 'play') this._act('pause'); };
    addEventListener('blur', left);
    document.addEventListener('visibilitychange', () => { if (document.hidden) left(); });
    let timer = 0;
    addEventListener('resize', () => { clearTimeout(timer); timer = setTimeout(() => this._layout(), 80); });
    this._layout();
  }

  _layout() {
    this._toastDrift = innerHeight < 480 ? 8 : 14;
    if (this.screen === 'over') { this._drawTrack(); this._setRun(1); }
  }

  _scene() { return this.screen === 'intro' || this.screen === 'outro'; }
  _skip() { if (performance.now() - this._shownAt >= SKIP_GUARD[this.screen]) this.cb.onSkip?.(); }

  _confirm() {
    const act = { title: $('b-dare').hidden ? 'endless' : 'challenge', pause: 'resume', over: 'retry' }[this.screen];
    if (act) this._act(act);
  }

  async _act(name) {
    if (this.screen === 'over' && performance.now() - this._shownAt < PRESS_GUARD) return;
    const cb = this.cb;
    switch (name) {
      case 'endless': case 'daily': case 'challenge': cb.onStart?.(name); break;
      case 'retry': cb.onRetry?.(); break;
      case 'home': cb.onHome?.(); break;
      case 'pause': cb.onPause?.(); break;
      case 'resume': cb.onResume?.(); break;
      case 'mute': { const off = this.ask || this.muted; this.ask = false; this.setMuted(!off); cb.onMute?.(this.muted); break; }
      case 'copy': await this.copyLink(); break;
      case 'close': $('picture').close(); break;
      case 'picture': {
        if (this._busy) return;
        this._busy = true;
        this._label($('b-save'), 'Drawing it');
        try {
          const src = await cb.onShareImage?.();
          if (src !== false) await this.picture(src || null);          // false: main has dealt with it itself
        } catch (e) { console.error(e); } finally { this._busy = false; this._label($('b-save'), null); }
      }
    }
  }

  // Swap a button's words for a moment, then put them back. null puts them back now.
  _label(btn, text) {
    const span = btn.querySelector('span');
    btn._label ??= span.textContent;
    clearTimeout(btn._timer);
    span.textContent = text || btn._label;
    if (text) btn._timer = setTimeout(() => { span.textContent = btn._label; }, 2200);
  }

  // Sandboxed frames often block the clipboard API but still allow this.
  _copyOld(text) {
    const t = document.createElement('textarea');
    t.value = text; t.readOnly = true; t.className = 'sr';
    document.body.append(t); t.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { /* blocked too */ }
    t.remove();
    return ok;
  }

  _rich(el, text) {
    if (el._t === text) return;
    el._t = text;
    el.replaceChildren(...text.split('**').map((s, i) => {
      if (i % 2 === 0) return s;
      const b = document.createElement('b'); b.textContent = s; return b;
    }));
  }

  _setAccent(def) {
    document.documentElement.style.setProperty('--accent', def.accent);
    this.root.dataset.sector = def.id;
  }

  _buildHud() {
    // One fixed cell per digit: the number cannot jitter, and a change repaints one cell.
    this._cells = [];
    const box = $('digits');
    for (let i = 6; i >= 0; i--) {
      const c = document.createElement('i');
      if (i === 3 || i === 6) { const s = document.createElement('i'); s.className = 'comma'; s.textContent = ','; c._comma = s; }
      this._cells[i] = c;
      box.append(c);
      if (c._comma) box.append(c._comma);
    }
    this._gauge = $('gauge'); this._fit = $('fit'); this._bar = $('fit-bar');
    this._fillL = $('g-left'); this._fillR = $('g-right');
    this._tanks = ['f-left', 'f-right', 'r-fuel', 'b-fuel'].map($);
    this._fire = $('fire'); this._fireM = $('fire-m');
    this._resetHud();
  }

  _resetHud() {
    this._hudAt = performance.now(); this._textAt = 0;
    this._arc = 0; this._arcShown = this._shield = this._near = this._deg = this._way = this._best = this._past = this._fuel = this._tank = this._heat = this._long = null;
    this._mileAnim?.cancel();
    this._fire.classList.remove('near', 'close');
    this._gauge.classList.remove('armed');
    this._fit.style.opacity = 0;
    for (const c of this._cells) c._d = undefined;
    this._digits(0);
  }

  _digits(n) {
    for (let i = 0; i < 7; i++) {
      const c = this._cells[i], d = i === 0 || n > 0 ? n % 10 : -1;
      if (c._d !== d) {
        if (d < 0 || c._d === undefined || c._d < 0) { c.hidden = d < 0; if (c._comma) c._comma.hidden = d < 0; }
        c.textContent = d < 0 ? '' : d;
        c._d = d;
      }
      n = Math.floor(n / 10);
    }
  }

  _buildToasts() {
    this._lanes = [0, 1, 2].map((lane) => {
      const el = document.createElement('span');
      el.className = 'toast lane' + lane;
      $('toasts').append(el);
      return { el, anim: null };
    });
  }

  // ---- result screen ----

  // The run drawn on the arc: one tick per sector, with a mark for the distance to beat. The way out lies at the far
  // end, off the edge of the screen until a run gets close to it.
  _drawTrack() {
    const r = this.result, box = $('track');
    if (!r) return;
    const w = box.clientWidth, h = box.clientHeight, pad = parseFloat(getComputedStyle(box).getPropertyValue('--start')) || 0;
    // One mark is enough: the distance this run was up against.
    const goal = r.escaped ? 0 : Math.min(ESCAPE, r.challenge?.dist || (r.isBest ? 0 : r.best) || 0), dist = Math.min(r.dist, ESCAPE);
    const max = Math.min(Math.max(dist, goal, 1) * (goal > dist ? 1.2 : 1.35), ESCAPE * 1.08);

    // A circle through the left end, level there and rising to the right, like the one in the wordmark.
    const rise = h - 34, R = (w * w + rise * rise) / (2 * rise), y0 = h - 10;
    const X = (d) => pad + (w - pad) * (d / max), Y = (x) => y0 - (R - Math.sqrt(R * R - x * x));
    const arc = (a, b) => `M${a.toFixed(1)} ${Y(a).toFixed(1)}A${R.toFixed(1)} ${R.toFixed(1)} 0 0 0 ${b.toFixed(1)} ${Y(b).toFixed(1)}`;
    const tick = (d, up, down) => { const x = X(d).toFixed(1), y = Y(X(d)); return `M${x} ${(y - up).toFixed(1)}V${(y + down).toFixed(1)}`; };
    const svg = $('track-svg'), [base, ticks, run, mark] = svg.children;
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    base.setAttribute('d', arc(0, w));
    run.setAttribute('d', arc(0, Math.max(2, X(dist))));
    let t = '';
    for (let d = SECTOR_LEN; d < Math.min(max, ESCAPE); d += SECTOR_LEN) t += tick(d, 0, 6);
    ticks.setAttribute('d', t);
    const labelled = goal > 0 && Math.floor(goal) !== Math.floor(dist), gate = max > ESCAPE;
    mark.setAttribute('d', (labelled ? tick(goal, 9, 0) : '') + tick(dist, 7, 7) + (gate && !r.escaped ? tick(ESCAPE, 12, 12) : ''));

    // An arrow when the way out is further on, its name when it is in the picture.
    const label = $('track-label'), end = $('track-end'), xe = gate ? X(ESCAPE) : w - 16;
    end.classList.toggle('on-line', gate);
    end.hidden = labelled && xe - X(goal) < 190;
    end.style.transform = `translate(${(gate ? Math.min(xe, w - 52) : xe).toFixed(1)}px, ${(Y(xe) - (gate ? 26 : 18)).toFixed(1)}px)`;
    label.hidden = !labelled;
    if (!labelled) return;
    const x = X(goal);
    label.textContent = r.challenge?.time ? '' : `${r.challenge ? 'To beat' : 'Best'} ${metres(goal)} m`;
    label.className = x > w - 110 ? 'end' : x < pad + 60 ? 'start' : '';
    label.style.transform = `translate(${x.toFixed(1)}px, ${(Y(x) - 20).toFixed(1)}px)`;
  }

  _setRun(k) {
    $('track-svg').children[2].style.strokeDashoffset = (1 - k).toFixed(4);
    $('track-svg').children[3].style.opacity = k < 1 ? 0 : 1;
  }

  // The number runs up along the arc once, quickly: the metres, or the clock of an escape.
  _playResult() {
    this._fresh = false;
    this._drawTrack();
    const r = this.result, t0 = performance.now(), ms = this.reducedMotion ? 0 : 900;
    const step = (now) => {
      const t = ms ? clamp01((now - t0) / ms) : 1, k = 1 - Math.pow(1 - t, 4);
      setText($('o-dist'), r.escaped ? clock(r.time * k) : metres(r.dist * k));
      this._setRun(k);
      if (t < 1) this._count = requestAnimationFrame(step);
    };
    step(t0);
  }
}
