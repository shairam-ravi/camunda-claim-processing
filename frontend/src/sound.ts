/**
 * The notification sound (R-4, added 2026-12-13 at the user's request): a short two-note chime made
 * with the Web Audio API, so there is no audio file to ship. It plays only for notifications that
 * need the user to act, and is on by default with a toggle in the notifications panel. Sound is
 * never the only signal: the bell's count and label announce new items too.
 */

const ACTIONABLE = new Set(['TASK_ASSIGNED', 'SLA_BREACH', 'TRIAGE_OVERDUE']);

/** New group tasks (TASK_CREATED) reach every admin for every request, so they stay silent. */
export const isActionable = (type: string) => ACTIONABLE.has(type);

const SETTING = 'claims.notificationSound';

export function soundEnabled(): boolean {
  try {
    return localStorage.getItem(SETTING) !== 'off';
  } catch {
    return true;
  }
}

export function setSoundEnabled(on: boolean) {
  try {
    localStorage.setItem(SETTING, on ? 'on' : 'off');
  } catch {
    // storage blocked: the choice lasts until the page reloads
  }
}

type AudioCtor = new () => AudioContext;
let context: AudioContext | null = null;

function audio(): AudioContext | null {
  if (context) return context;
  const Ctor = (globalThis as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor }).AudioContext
    ?? (globalThis as { webkitAudioContext?: AudioCtor }).webkitAudioContext;
  if (!Ctor) return null;
  context = new Ctor();
  return context;
}

/** Called on the first click or key press, so later chimes are allowed to play. */
export function unlockAudio() {
  try {
    const ctx = audio();
    if (ctx && ctx.state === 'suspended') void ctx.resume();
  } catch {
    // no sound available: nothing to unlock
  }
}

/**
 * Two soft notes (E5 then A5). Browsers only allow sound after the user has clicked or typed on the
 * page; until then the context stays suspended and the chime is skipped silently.
 */
export function playChime() {
  try {
    const ctx = audio();
    if (!ctx || ctx.state !== 'running') return;
    const notes = [659.25, 880];
    notes.forEach((frequency, i) => {
      const start = ctx.currentTime + i * 0.14;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(frequency, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.12, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.4);
    });
  } catch {
    // sound is a nice-to-have: never let it break the page
  }
}

/** Tests only: forget the shared audio context between tests. */
export function resetAudioForTests() {
  context = null;
}
