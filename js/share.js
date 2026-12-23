// Challenge links, post text and the picture card. No tracking: a link holds a seed, a distance and maybe a time, nothing else.
import { LINKS, ESCAPE } from './config.js';
import { DAILY_EPOCH } from './rng.js';
import { SECTORS, LAST, sectorInfo } from './sectors.js';

export const metres = (n) => Math.max(0, Math.floor(n || 0)).toLocaleString('en-US');
export const kmh = (ms) => Math.round((ms || 0) * 3.6);
// 527.34 -> '8:47.3'. Cut, not rounded: a clock never shows time that has not passed.
export const clock = (sec) => { const t = Math.floor(Math.max(0, sec || 0) * 10 + 1e-6); return `${Math.floor(t / 600)}:${String(Math.floor(t / 10) % 60).padStart(2, '0')}.${t % 10}`; };
// Accepts the day index from dailySeed(), or a number that is already "Daily #n".
export const dailyNumber = (day) => Math.max(1, day >= DAILY_EPOCH ? day - DAILY_EPOCH + 1 : day || 1);
const OUT = sectorInfo(LAST);
// 'The Foundry III' -> its palette entry
export const sectorByTitle = (title = '') => (title === OUT.title ? OUT.def : SECTORS.find((d) => title.startsWith(d.name)) || SECTORS[0]);
const place = (title = '') => (title === OUT.title ? 'on the way out' : `in ${title || SECTORS[0].name}`);

// What ended a run, for the result screen ('you') and for posts ('me'). `look` is the look of the prim that was hit.
const HIT = {
  you: { laser: 'A laser cut you down', blade: 'A blade caught you', rock: 'You hit a rock', beam: 'You hit a girder', column: 'You hit a pillar', none: 'You crashed' },
  me: { laser: 'a laser cut me down', blade: 'a blade caught me', rock: 'I hit a rock', beam: 'I hit a girder', column: 'I hit a pillar', none: 'I crashed' },
};
export function ending(r, who = 'you') {
  const me = who === 'me';
  if (r.escaped) return me ? 'I got out of the Arc' : 'You escaped the Arc';
  if (r.fire) return `${me ? 'the' : 'The'} fire caught ${who} ${place(r.sectorTitle)}`;
  return `${HIT[who][r.look || 'none'] || (me ? 'I hit a wall' : 'You hit a wall')} ${place(r.sectorTitle)}`;
}

// '?c=seed.distance', and for an escape '.tenths of a second' after it.
export function shareUrl(r) {
  return `${LINKS.site}?c=${(r.seed >>> 0).toString(36)}.${Math.floor(r.dist)}${r.escaped ? '.' + Math.floor(r.time * 10) : ''}`;
}

// '?c=1z141z3.8214' -> { seed, dist }, with `time` in seconds when they got out, or null for anything that is not a real link.
export function parseChallenge(search = '') {
  const m = /^([0-9a-z]{1,7})\.(\d{1,7})(?:\.(\d{1,6}))?$/.exec(new URLSearchParams(search).get('c') || '');
  if (!m) return null;
  const seed = parseInt(m[1], 36), dist = +m[2], time = dist >= ESCAPE ? +(m[3] || 0) / 10 : 0;
  return seed <= 0xffffffff && dist > 0 ? { seed, dist, ...(time > 0 && { time }) } : null;
}

// The link goes last, so every line ends by handing over the course.
export function shareText(r) {
  const mine = Math.floor(r.dist), d = `${metres(mine)} m`, end = ending(r, 'me'), rival = r.challenge?.dist, theirs = r.challenge?.time;
  if (r.escaped) {
    const t = clock(r.time);
    if (r.mode === 'daily') return `Arc Pilot daily #${dailyNumber(r.day)}: out of the exploding Arc in ${t}. Everyone gets the same course today:`;
    if (theirs && r.time < theirs) return `You got out of the Arc in ${clock(theirs)}. I did it in ${t} on the same course. Your turn again:`;
    if (theirs) return `${clock(theirs)} to beat, and I got out of the exploding Arc in ${t}. Same course, see if you can do better:`;
    if (rival) return `You got ${metres(rival)} m. I made it all the way out of the Arc in ${t}. Same course, your turn again:`;
    return `${r.quicker && !r.firstOut ? 'My fastest way out yet' : 'I got out of the exploding Arc'}: ${metres(ESCAPE)} m in ${t}, with the fire behind me. Same course, your turn:`;
  }
  if (r.mode === 'daily') return `Arc Pilot daily #${dailyNumber(r.day)}: ${d} of ${metres(ESCAPE)}, then ${end}. Everyone gets the same course today:`;
  if (rival && mine > rival) return `You got ${metres(rival)} m. I got ${d} on the same course before ${end}. Your turn again:`;
  if (rival && mine === rival) return `${d} each, stopped on the same metre. Same course, break the tie:`;
  if (theirs) return `You got out of the Arc in ${clock(theirs)}. I got ${d} before ${end}. Same course, see if you can do better:`;
  if (rival) return `${metres(rival)} m to beat, and I got ${d} before ${end}. Same course, see if you can do better:`;
  if (r.isBest) return `My best run yet: ${d} through the exploding Arc before ${end}. Same course, your turn:`;
  return `I got ${d} through the exploding Arc before ${end}. Same course, your turn:`;
}

export function xIntent(r) {
  return `https://x.com/intent/post?text=${encodeURIComponent(shareText(r))}&url=${encodeURIComponent(shareUrl(r))}`;
}

// ---- the picture card ----

const W = 1200, H = 675, M = 60;
const cards = new WeakSet();
export const isCard = (c) => cards.has(c);

// The wordmark lives in index.html, so there is one drawing of it.
function drawWordmark(ctx, x, y, width, accent) {
  const arc = document.getElementById('wm-arc'), name = document.getElementById('wm-pilot');
  if (!arc || !name) return;
  const k = width / 1028, c = document.createElement('canvas');
  c.width = W; c.height = H;
  const g = c.getContext('2d');
  g.translate(x, y); g.scale(k, k);
  g.fillStyle = '#fff';
  g.fill(new Path2D(arc.getAttribute('d')));
  g.translate(493.4, 0); g.fill(new Path2D(name.getAttribute('d'))); g.translate(-493.4, 0);
  const sweep = new Path2D('M-60-26.4A4530 4530 0 0 0 2600-846.4');
  g.globalCompositeOperation = 'destination-out'; g.lineWidth = 15; g.stroke(sweep);
  g.globalCompositeOperation = 'source-over'; g.lineWidth = 6.5;
  const fade = g.createLinearGradient(-60, 0, 2600, 0);
  fade.addColorStop(0, accent + '00'); fade.addColorStop(0.05, accent); fade.addColorStop(0.6, accent); fade.addColorStop(1, accent + '00');
  g.strokeStyle = fade; g.stroke(sweep);
  ctx.drawImage(c, 0, 0);
}

function shadeRect(ctx, gradient, stops) {
  for (const [at, alpha] of stops) gradient.addColorStop(at, `rgba(3,6,9,${alpha})`);
  ctx.fillStyle = gradient; ctx.fillRect(0, 0, W, H);
}

export async function makeCard(frame, r) {
  const font = (weight, width, px) => `${weight} ${width} ${px}px Saira`;
  // Canvas text does not wait for web fonts. If they fail, the fallback still makes a readable card.
  try { await Promise.all([font(300, 'expanded', 190), font(400, 'condensed', 24), font(500, 'normal', 24)].map((f) => document.fonts.load(f, '0Ag'))); } catch { /* keep going */ }

  const card = document.createElement('canvas');
  card.width = W; card.height = H;
  const ctx = card.getContext('2d');
  const def = sectorByTitle(r.sectorTitle), accent = def.accent;

  const back = ctx.createRadialGradient(W * 0.62, H * 0.4, 10, W * 0.62, H * 0.4, W * 0.75);
  back.addColorStop(0, def.fogB); back.addColorStop(1, def.fogC);
  ctx.fillStyle = back; ctx.fillRect(0, 0, W, H);
  const fw = frame?.width || frame?.videoWidth || 0, fh = frame?.height || frame?.videoHeight || 0;
  if (fw && fh) {
    const k = Math.max(W / fw, H / fh);
    ctx.imageSmoothingQuality = 'high';
    // An upright phone frame loses its top and bottom: keep the part with the ship, just below the middle.
    ctx.drawImage(frame, (W - fw * k) / 2, (H - fh * k) * (fh > fw ? 0.62 : 0.5), fw * k, fh * k);
  }

  // Dark where the words are, clear where the picture is.
  shadeRect(ctx, ctx.createLinearGradient(0, H, 0, H * 0.22), [[0, 0.94], [0.32, 0.72], [0.66, 0.26], [1, 0]]);
  shadeRect(ctx, ctx.createLinearGradient(0, 0, 0, H * 0.3), [[0, 0.5], [1, 0]]);
  shadeRect(ctx, ctx.createRadialGradient(W / 2, H * 0.45, H * 0.5, W / 2, H * 0.45, W * 0.72), [[0, 0], [1, 0.5]]);

  drawWordmark(ctx, M, M + 28, 306, accent);

  ctx.textBaseline = 'alphabetic';
  const say = (text, x, y, f, color = '#fff') => { ctx.font = f; ctx.fillStyle = color; ctx.fillText(text, x, y); return x + ctx.measureText(text).width; };

  // The run itself, the same arc as on the result screen.
  const trail = ctx.createLinearGradient(0, 0, W, 0);
  trail.addColorStop(0, accent); trail.addColorStop(0.55, accent); trail.addColorStop(1, accent + '00');
  ctx.strokeStyle = trail; ctx.lineWidth = 3;
  ctx.stroke(new Path2D(`M0 ${H - 98}A10320 10320 0 0 0 ${W} ${H - 168}`));

  // The number: distance, or the time of an escape. As large as fits, up to the size of a title.
  const num = r.escaped ? clock(r.time) : metres(r.dist);
  let px = 208;
  ctx.font = font(300, 'expanded', px);
  px = Math.min(px, px * (W - 2 * M - 110) / ctx.measureText(num).width);
  const base = H - 146;
  const end = say(num, M - px * 0.045, base, font(300, 'expanded', px));
  if (!r.escaped) say('m', end + px * 0.09, base, font(300, 'expanded', px * 0.4), 'rgba(255,255,255,.72)');

  const top = base - px * 0.72 - 32;
  let x = M;
  if (r.mode === 'daily') x = say(`Daily run #${dailyNumber(r.day)}`, x, top, font(500, 'normal', 32), accent) + 22;
  // On a picture it reads for everyone, so nobody is addressed.
  const how = r.escaped ? 'Out of the Arc alive' : r.fire ? `Caught by the fire ${place(r.sectorTitle)}` : r.sectorTitle || def.name;
  x = say(how, x, top, font(500, 'normal', 32));
  if (r.escaped ? r.quicker : r.isBest) say(r.escaped ? 'Fastest yet' : 'New best', x + 22, top, font(500, 'normal', 32), accent);

  x = M;
  const stats = [...(r.escaped ? [[ESCAPE, 'm']] : []), [r.threads, 'threaded'], [r.perfects, 'perfect'], ...(r.escaped ? [] : [[r.grazes, 'near misses']]), [kmh(r.topSpeed), 'km/h']];
  for (const [n, label] of stats) {
    if (!n) continue;                                  // a short run has nothing to say about gaps
    x = say((n || 0).toLocaleString('en-US'), x, H - M, font(500, 'normal', 27));
    x = say(label, x + 9, H - M, font(400, 'condensed', 27), 'rgba(255,255,255,.72)') + 34;
  }
  ctx.textAlign = 'right';
  say(LINKS.site.replace(/^https?:\/\/|\/$/g, ''), W - M, H - M, font(500, 'normal', 27));
  ctx.textAlign = 'left';

  cards.add(card);
  return card;
}
