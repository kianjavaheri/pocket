// A smooth clock for a playhead. What plays the sound knows where it is, but its clock goes in small steps (it hands out sound
// in blocks), which shows close up. So this one runs evenly and keeps to it.

/** Seconds. Further off than this, the song jumped. */
const JUMPED = 0.15;
/** How gently it keeps to the sound. */
const EASE = 0.25;
/** The sound's clock stands still for this many ms: it isn't playing (any more). */
const STUCK = 200;

export class Clock {
  /** Where the playhead is, in seconds. */
  line: number;
  private sound: number | null = null;
  private soundAt = 0;
  private frameAt = 0;
  private going = false;

  constructor(line: number) {
    this.line = line;
  }

  /** `sound`: where that is now. `ms`: when this frame is. `pace`: how many seconds of the song go by in one. */
  at(sound: number, ms: number, pace = 1): number {
    const passed = Math.min(0.1, Math.max(0, (ms - this.frameAt) / 1000));
    if (this.sound === null) this.soundAt = ms;
    else if (this.sound !== sound) {
      // Setting off before there's sound would mean going back again.
      this.going = true;
      this.soundAt = ms;
    }
    this.sound = sound;
    this.frameAt = ms;
    const stuck = ms - this.soundAt > STUCK;
    if (stuck) this.going = false;
    if (this.going) this.line += passed * pace;
    const off = sound - this.line;
    if (Math.abs(off) > JUMPED) this.line = sound;
    else if (this.going || stuck) this.line += off * (1 - Math.exp(-passed / EASE));
    return this.line;
  }
}
