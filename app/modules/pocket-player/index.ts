import { type EventSubscription, requireOptionalNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';

export type RemoteCommand = { command: 'play' | 'pause' | 'toggle' | 'next' | 'previous' | 'seek'; position?: number };
export type PlayerStatus = { position: number; duration: number; playing: boolean };

type Native = {
  load(uri: string, at: number, loopStart: number | null, loopEnd: number | null): Promise<number>;
  play(): Promise<void>;
  pause(): Promise<void>;
  seek(seconds: number): Promise<void>;
  setLoop(start: number | null, end: number | null): Promise<void>;
  setVolume(volume: number): Promise<void>;
  stop(): Promise<void>;
  status(): Promise<PlayerStatus>;
  setNowPlaying(meta: Record<string, string>, canNext: boolean, canPrevious: boolean): Promise<void>;
  addListener(event: 'onEnded', cb: () => void): EventSubscription;
  addListener(event: 'onRemote', cb: (e: RemoteCommand) => void): EventSubscription;
  addListener(event: 'onState', cb: (e: { playing: boolean; position: number }) => void): EventSubscription;
};

/** AVAudioEngine player (gapless loops, instant seeks). Null on web or in builds without it. */
export const nativePlayer = Platform.OS === 'ios' ? requireOptionalNativeModule<Native>('PocketPlayer') : null;
