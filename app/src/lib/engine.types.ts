/** What the player store needs from a platform audio engine (engine.ts on iPhone, engine.web.ts on desktop/web). */
export interface EngineSource {
  id: string;
  url: string;
  filename: string;
}

export interface EngineLoop {
  start: number;
  end: number;
}

export interface NowPlaying {
  title: string;
  artist: string;
  album: string;
  artworkUrl?: string;
}

export type RemoteCommand = { command: 'play' | 'pause' | 'toggle' | 'next' | 'previous' | 'seek'; position?: number };

export interface Engine {
  /** Called synchronously inside a tap/click so browsers allow audio. */
  unlock(): void;
  /** Download (phone) or fetch + decode (web) ahead of time so load() is instant. Deduped. */
  prepare(src: EngineSource): Promise<void>;
  /** Make `src` current, paused at `at`. Resolves with its duration in seconds. */
  load(src: EngineSource, at: number, loop: EngineLoop | null): Promise<number>;
  play(): void;
  pause(): void;
  seek(seconds: number): void;
  setLoop(loop: EngineLoop | null): void;
  setVolume(volume: number): void;
  /** How fast it plays from here on (1 = as it is), with the pitch kept or going along. Every position stays in the song's own seconds. */
  setSpeed(speed: number, keepPitch: boolean): void;
  stop(): void;
  status(): Promise<{ position: number; playing: boolean }>;
  /** Where it is this instant, in seconds, for what can say so without waiting (not the phone). Null: nothing is loaded here. */
  now?(): number | null;
  /** The seconds of the song that go by in a second. (Keeping the pitch takes a moment to work out: until then it's the speed from before.) */
  pace?(): number;
  setNowPlaying(meta: NowPlaying, canNext: boolean, canPrevious: boolean): void;
  /** It should be making sound but the browser doesn't let it (nobody clicked in the page yet). */
  silenced?(): boolean;
  /** Local file for a version if one exists (phone), for on-device analysis. */
  localFile(id: string): string | null;
  onEnded(cb: () => void): void;
  onRemote(cb: (e: RemoteCommand) => void): void;
  /** Paused/resumed by the system (calls, headphones unplugged). */
  onState(cb: (playing: boolean) => void): void;
}
