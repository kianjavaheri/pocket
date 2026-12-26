import { Upload } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { fromBrowserFile } from '@/lib/source';
import { VIDEO_EXTENSIONS } from '@/lib/wavFiles.types';
import { thisDevice, useUploadTo } from '@/lib/uploadTo';
import { useAuth } from '@/stores/auth';
import { useDroppedVideo } from '@/stores/droppedVideo';
import { ui, useUi } from '@/stores/ui';
import { isAudioFile } from '@/stores/uploads';
import { colors, fonts } from '@/theme';
import { addSongs } from './localSongs';
import { Text } from './primitives';

const VIDEO_PAGE = '/tools/video';

/** Drop audio files anywhere on the window to upload them. */
export function DropZone() {
  const [over, setOver] = useState(false);
  const device = useUploadTo((s) => s.to === 'device');
  const onVideo = useUi((s) => s.path === VIDEO_PAGE);
  const signedIn = useAuth((s) => s.status === 'signedIn');

  useEffect(() => {
    if (!signedIn) return;
    let depth = 0;
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      setOver(true);
    };
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setOver(false);
    };
    const overFn = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      setOver(false);
      const files = Array.from(e.dataTransfer?.files ?? []);
      const video = files.find((f) => f.type.startsWith('video/') || VIDEO_EXTENSIONS.includes(f.name.split('.').pop()?.toLowerCase() ?? ''));
      if (video && useUi.getState().path === VIDEO_PAGE) return useDroppedVideo.setState({ file: { name: video.name, size: video.size, blob: video } });
      const audio = files.filter((f) => isAudioFile(f.name));
      if (!audio.length) {
        ui.toast(video ? 'For the sound of a video, open Tools → Audio from video' : 'Drop WAV, MP3, M4A, FLAC or AIFF files');
        return;
      }
      addSongs(audio.map(fromBrowserFile));
      if (audio.length < files.length) ui.toast(`Skipped ${files.length - audio.length} non-audio file(s)`);
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', overFn);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', overFn);
      window.removeEventListener('drop', drop);
    };
  }, [signedIn]);

  if (!over) return null;
  return (
    <View pointerEvents="none" style={styles.overlay}>
      <View style={styles.box}>
        <Upload size={40} color={colors.accent} strokeWidth={1.4} />
        <Text style={{ fontFamily: fonts.semibold, fontSize: 22, letterSpacing: -0.5 }}>{onVideo ? 'Drop a video to get its sound' : device ? `Drop to keep on ${thisDevice}` : 'Drop to upload'}</Text>
        {onVideo ? null : <Text variant="caption">Same-name re-exports are saved as new versions</Text>}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(15,15,16,0.88)', alignItems: 'center', justifyContent: 'center', zIndex: 50, padding: 24 },
  box: {
    width: '100%',
    maxWidth: 560,
    height: 300,
    borderRadius: 24,
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: '#4A4944',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
});
