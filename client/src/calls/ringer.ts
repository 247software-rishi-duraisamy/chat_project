/** A repeating sound pattern. The pattern plays again after each period. */
export interface Tone {
  /** The notes that play together in each burst, in Hz. */
  frequencies: number[];
  /** The bursts in one period: the start and the length, in ms. */
  bursts: { at: number; length: number }[];
  periodMs: number;
  /** The loudness, from 0 to 1. */
  volume: number;
}

/** The sound of an incoming call: two short beeps, every 3 s. */
export const RINGTONE: Tone = {
  frequencies: [523.25, 659.25],
  bursts: [
    { at: 0, length: 400 },
    { at: 600, length: 400 },
  ],
  periodMs: 3000,
  volume: 0.25,
};

/** The sound while you wait for an answer: a long, quiet tone, every 3 s. */
export const RINGBACK: Tone = {
  frequencies: [440, 480],
  bursts: [{ at: 0, length: 1200 }],
  periodMs: 3000,
  volume: 0.08,
};

export interface Ringer {
  /** Plays the tone until stop(). A new tone replaces the tone that plays. */
  play(tone: Tone): void;
  stop(): void;
}

/** The time for the volume to go up and down at each end of a burst, in s. It prevents clicks. */
const FADE_S = 0.02;

/**
 * Makes the call sounds with the Web Audio API, so the app needs no sound files.
 * The audio context starts at the first play. Without the Web Audio API, the ringer is silent.
 * @param createContext Makes the audio context. Tests give a fake.
 * @returns A ringer that plays one tone at a time.
 */
export function createRinger(
  createContext: () => AudioContext | null = () =>
    typeof AudioContext === 'undefined' ? null : new AudioContext(),
): Ringer {
  let context: AudioContext | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;
  let sounds: OscillatorNode[] = [];

  function playPeriod(ctx: AudioContext, tone: Tone) {
    const start = ctx.currentTime;
    for (const burst of tone.bursts) {
      const from = start + burst.at / 1000;
      const to = from + burst.length / 1000;
      const gain = ctx.createGain();
      gain.gain.setValueAtTime(0, from);
      gain.gain.linearRampToValueAtTime(tone.volume / tone.frequencies.length, from + FADE_S);
      gain.gain.setValueAtTime(tone.volume / tone.frequencies.length, to - FADE_S);
      gain.gain.linearRampToValueAtTime(0, to);
      gain.connect(ctx.destination);
      for (const frequency of tone.frequencies) {
        const oscillator = ctx.createOscillator();
        oscillator.frequency.value = frequency;
        oscillator.connect(gain);
        oscillator.start(from);
        oscillator.stop(to);
        sounds.push(oscillator);
        oscillator.onended = () => {
          sounds = sounds.filter((s) => s !== oscillator);
          gain.disconnect();
        };
      }
    }
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
    for (const sound of sounds) sound.stop();
    sounds = [];
  }

  return {
    play(tone) {
      stop();
      context ??= createContext();
      const ctx = context;
      if (!ctx) return;
      // A browser can start the context suspended. It plays after the user touches the page.
      void ctx.resume().catch(() => undefined);
      playPeriod(ctx, tone);
      timer = setInterval(() => playPeriod(ctx, tone), tone.periodMs);
    },
    stop,
  };
}
