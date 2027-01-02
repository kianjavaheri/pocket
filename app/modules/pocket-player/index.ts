import { type EventSubscription, requireNativeViewManager, requireOptionalNativeModule } from 'expo-modules-core';
import type { ComponentType } from 'react';
import { Platform, type ViewProps } from 'react-native';

export type RemoteCommand = { command: 'play' | 'pause' | 'toggle' | 'next' | 'previous' | 'seek'; position?: number };
export type PlayerStatus = { position: number; duration: number; playing: boolean };

/** A stretch of a file on the editor's track, in samples (EditMixer.swift). */
export type EditPiece = { uri: string; from: number; frames: number; at: number; gain: number; fadeIn: number; fadeOut: number };

type Native = {
  load(uri: string, at: number, loopStart: number | null, loopEnd: number | null): Promise<number>;
  play(): Promise<void>;
  pause(): Promise<void>;
  seek(seconds: number): Promise<void>;
  setLoop(start: number | null, end: number | null): Promise<void>;
  setVolume(volume: number): Promise<void>;
  /** 1: as it is. Not in older builds. */
  setSpeed?(speed: number, keepPitch: boolean): Promise<void>;
  stop(): Promise<void>;
  status(): Promise<PlayerStatus>;
  setNowPlaying(meta: Record<string, string>, canNext: boolean, canPrevious: boolean): Promise<void>;
  /** The little tick felt on taps. Not in older builds. */
  tick?(): Promise<void>;
  /** Not in builds from before the devices menu. */
  route?(): Promise<{ name: string }>;
  /** Not in builds from before the phone had an editor. */
  editPlay?(pieces: EditPiece[], rate: number, at: number, /** Start and end, in seconds: goes round there. */ loop: [number, number] | null): Promise</** Where it is, now that it can be heard. */ number>;
  editPause?(): Promise<number>;
  editStatus?(): Promise<{ position: number; playing: boolean }>;
  editWrite?(pieces: EditPiece[], rate: number, channels: number, bits: number, float: boolean, dest: string): Promise<void>;
  /** A file faster or slower, as a WAV at `rate`. Not in older builds. */
  editSpeed?(from: string, rate: number, speed: number, keepPitch: boolean, dest: string): Promise<void>;
  /** A WAV as a FLAC or an M4A, going by the name of `dest`. Not in older builds. */
  compress?(from: string, dest: string): Promise<void>;
  /** It stopped by itself: at the end, or for a call. */
  addListener(event: 'onEditStop', cb: (e: { position: number; ended: boolean }) => void): EventSubscription;
  addListener(event: 'onRoute', cb: (e: { name: string }) => void): EventSubscription;
  addListener(event: 'onEnded', cb: () => void): EventSubscription;
  addListener(event: 'onRemote', cb: (e: RemoteCommand) => void): EventSubscription;
  addListener(event: 'onState', cb: (e: { playing: boolean; position: number }) => void): EventSubscription;
};

/** AVAudioEngine player (gapless loops, instant seeks). Null on web or in builds without it. */
export const nativePlayer = Platform.OS === 'ios' ? requireOptionalNativeModule<Native>('PocketPlayer') : null;

/** The system's Bluetooth & AirPlay button, see-through. Goes over a button of our own; it needs the real tap. */
export const NativeRouteButton: ComponentType<ViewProps> | null = nativePlayer?.route ? requireNativeViewManager<ViewProps>('PocketPlayer') : null;
