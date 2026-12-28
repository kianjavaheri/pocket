import { type EventSubscription, requireNativeViewManager, requireOptionalNativeModule } from 'expo-modules-core';
import type { ComponentType } from 'react';
import { Platform, type ViewProps } from 'react-native';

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
  /** Not in builds from before the devices menu. */
  route?(): Promise<{ name: string }>;
  addListener(event: 'onRoute', cb: (e: { name: string }) => void): EventSubscription;
  addListener(event: 'onEnded', cb: () => void): EventSubscription;
  addListener(event: 'onRemote', cb: (e: RemoteCommand) => void): EventSubscription;
  addListener(event: 'onState', cb: (e: { playing: boolean; position: number }) => void): EventSubscription;
};

/** AVAudioEngine player (gapless loops, instant seeks). Null on web or in builds without it. */
export const nativePlayer = Platform.OS === 'ios' ? requireOptionalNativeModule<Native>('PocketPlayer') : null;

/** The system's Bluetooth & AirPlay button, see-through. Goes over a button of our own; it needs the real tap. */
export const NativeRouteButton: ComponentType<ViewProps> | null = nativePlayer?.route ? requireNativeViewManager<ViewProps>('PocketPlayer') : null;
