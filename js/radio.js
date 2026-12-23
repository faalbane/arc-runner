// What mission control says over the radio. Pure data: safe to import from Node and from the browser.
// Files are in voice/. `text` is shown as a caption whether or not the sound can be heard; `sec` is the length of the file.
// `hush`: seconds from the start in which everything else goes nearly quiet.
// Spoken by the stock voice of an openly licensed speech model, see the credits in README.md.
export const RADIO = {
  drop: { file: 'drop.mp3', text: 'Bomb’s away. Good drop.', sec: 2.02 },
  hit: { file: 'hit.mp3', text: 'Direct hit. The core is going critical.', sec: 2.35 },
  out: { file: 'out.mp3', text: 'You have to get out now! Go, go, go!', sec: 3.00, hush: 1.5 },
  behind: { file: 'behind.mp3', text: 'It’s right behind you! Hit the boost!', sec: 2.69 },
  shield: { file: 'shield.mp3', text: 'Shield’s gone. Stay sharp.', sec: 2.41 },
  km10: { file: 'km10.mp3', text: 'Ten thousand. Keep moving.', sec: 2.42 },
  km25: { file: 'km25.mp3', text: 'Twenty-five thousand. Don’t look back.', sec: 2.82 },
  km50: { file: 'km50.mp3', text: 'You’re halfway out. Halfway!', sec: 2.56 },
  km75: { file: 'km75.mp3', text: 'Seventy-five thousand. Nobody’s ever made it this far.', sec: 3.84 },
  km90: { file: 'km90.mp3', text: 'Ten thousand to go. I can see daylight.', sec: 3.18 },
  exit: { file: 'exit.mp3', text: 'There’s the way out! Punch it!', sec: 2.42 },
  clear: { file: 'clear.mp3', text: 'You’re clear! … You made it.', sec: 3.01 },
  lost1: { file: 'lost1.mp3', text: 'Runner? … Runner, come in.', sec: 2.85 },
  lost2: { file: 'lost2.mp3', text: 'We’ve lost them.', sec: 1.45 },
  lost3: { file: 'lost3.mp3', text: 'Signal lost.', sec: 1.45 },
  again: { file: 'again.mp3', text: 'Get out of there. Go!', sec: 1.81 },
};
