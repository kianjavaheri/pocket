import type { Track } from '@shared/types';
import { ArrowDown, Check, CloudDownload, CloudOff } from 'lucide-react-native';
import { useState } from 'react';
import { View } from 'react-native';
import Animated, { ZoomIn } from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';

import { isLocalId } from '@/lib/localLibrary';
import { thisDevice } from '@/lib/uploadTo';
import { useDownloads } from '@/stores/downloads';
import { ui } from '@/stores/ui';
import { colors } from '@/theme';
import { DeviceIcon, openLocalActions } from './localSongs';
import { haptic, IconButton } from './primitives';

type DownloadState = { kind: 'local' } | { kind: 'unsupported' } | { kind: 'cloud' } | { kind: 'downloading'; progress: number } | { kind: 'downloaded' };

/** Where a track's current version lives. "downloading" includes queued (wanted but not started). */
export function useDownloadState(track: Track): DownloadState {
  const vid = track.currentVersion?.id;
  const supported = useDownloads((s) => s.supported);
  const downloaded = useDownloads((s) => (vid ? !!s.files[vid] : false));
  const progress = useDownloads((s) => (vid ? s.progress[vid] : undefined));
  const failed = useDownloads((s) => (vid ? !!s.failed[vid] : false));
  const wanted = useDownloads((s) => s.modeFor(track) === 'offline');
  if (isLocalId(track.id)) return { kind: 'local' };
  if (!supported || !vid) return { kind: 'unsupported' };
  if (downloaded) return { kind: 'downloaded' };
  if (progress !== undefined || (wanted && !failed)) return { kind: 'downloading', progress: progress ?? 0 };
  return { kind: 'cloud' };
}

/** Circular progress ring, filling clockwise from 12 o'clock. */
function Ring({ size, progress, stroke = 2 }: { size: number; progress: number; stroke?: number }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <Svg width={size} height={size} style={{ transform: [{ rotate: '-90deg' }] }}>
      <Circle cx={size / 2} cy={size / 2} r={r} stroke={colors.border} strokeWidth={stroke} fill="none" />
      <Circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        stroke={colors.text}
        strokeWidth={stroke}
        fill="none"
        strokeLinecap="round"
        strokeDasharray={`${c} ${c}`}
        strokeDashoffset={c * (1 - Math.max(0.03, Math.min(1, progress)))}
      />
    </Svg>
  );
}

/** Filled white circle with a check: the track is saved on this device. */
export function DownloadedMark({ size, animate = false }: { size: number; animate?: boolean }) {
  const style = { width: size, height: size, borderRadius: size / 2, backgroundColor: colors.text, alignItems: 'center' as const, justifyContent: 'center' as const };
  const icon = <Check size={size * 0.62} color={colors.bg} strokeWidth={3} />;
  if (!animate) return <View style={style}>{icon}</View>;
  return (
    <Animated.View entering={ZoomIn.springify().damping(14)} style={style}>
      {icon}
    </Animated.View>
  );
}

/**
 * Track-screen download button: cloud ↓ → progress ring (tap to cancel) → white check (tap to
 * remove the download; the track stays in the cloud).
 */
export function DownloadButton({ track, size = 28 }: { track: Track; size?: number }) {
  const state = useDownloadState(track);
  // Only play the completion pop when a download actually finishes on screen, not when opening an already-downloaded track.
  const [prevKind, setPrevKind] = useState(state.kind);
  const [animateCheck, setAnimateCheck] = useState(false);
  if (state.kind !== prevKind) {
    setPrevKind(state.kind);
    if (state.kind === 'downloading') setAnimateCheck(true);
    else if (state.kind === 'cloud') setAnimateCheck(false);
  }

  if (state.kind === 'unsupported') return null;
  if (state.kind === 'local') {
    return (
      <IconButton label={`Only on ${thisDevice}`} onPress={() => openLocalActions(track)} size={44}>
        <DeviceIcon size={size - 4} color={colors.textDim} strokeWidth={1.6} />
      </IconButton>
    );
  }

  const onPress = () => {
    const dl = useDownloads.getState();
    haptic();
    if (state.kind === 'cloud') {
      dl.setMode(track.id, 'offline');
    } else if (state.kind === 'downloading') {
      dl.setMode(track.id, 'cloud');
    } else {
      ui.actions({
        title: 'Downloaded',
        subtitle: 'Saved on this device for offline listening.',
        actions: [
          {
            label: 'Remove download',
            icon: <CloudOff size={20} color={colors.danger} strokeWidth={1.6} />,
            destructive: true,
            onPress: () => dl.setMode(track.id, 'cloud'),
          },
        ],
      });
    }
  };

  const label = state.kind === 'cloud' ? 'Download' : state.kind === 'downloading' ? 'Cancel download' : 'Downloaded. Remove download';
  return (
    <IconButton label={label} onPress={onPress} size={44}>
      {state.kind === 'cloud' ? (
        <CloudDownload size={size} color={colors.text} strokeWidth={1.6} />
      ) : state.kind === 'downloading' ? (
        <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
          <View style={{ position: 'absolute' }}>
            <Ring size={size} progress={state.progress} />
          </View>
          <ArrowDown size={size * 0.45} color={colors.text} strokeWidth={2.2} />
        </View>
      ) : (
        <DownloadedMark size={size - 2} animate={animateCheck} />
      )}
    </IconButton>
  );
}

/** Small, non-interactive version for list rows. Nothing when cloud-only (the default look). */
export function DownloadBadge({ track, size = 13 }: { track: Track; size?: number }) {
  const state = useDownloadState(track);
  if (state.kind === 'cloud' || state.kind === 'unsupported') return null;
  if (state.kind === 'local') return <DeviceIcon size={size} color={colors.textDim} strokeWidth={2} />;
  if (state.kind === 'downloading') return <Ring size={size} progress={state.progress} stroke={1.6} />;
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.textDim, alignItems: 'center', justifyContent: 'center' }}>
      <Check size={size * 0.65} color={colors.bg} strokeWidth={3.2} />
    </View>
  );
}
