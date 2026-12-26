import { cut, secondsOf } from '@shared/wav';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, View } from 'react-native';

import { addSongs } from '@/components/localSongs';
import { Button, Field, Text } from '@/components/primitives';
import { ToolPage } from '@/components/tools/ToolPage';
import { useBusy } from '@/components/tools/useEditor';
import { pickVideo } from '@/lib/pick';
import { saveMade } from '@/lib/saveFile';
import { newFile, openVideo } from '@/lib/wavFiles';
import type { OpenFile, PickedVideo } from '@/lib/wavFiles.types';
import { useDroppedVideo } from '@/stores/droppedVideo';
import { ui } from '@/stores/ui';
import { colors, fonts, formatDuration } from '@/theme';

const web = Platform.OS === 'web';
const nameOf = (file: string) => file.replace(/\.[a-z0-9]{2,4}$/i, '').trim() || 'Video';

export default function VideoScreen() {
  const [sound, setSound] = useState<{ file: OpenFile; from: string } | null>(null);
  const [name, setName] = useState('');
  const { busy, run } = useBusy();
  const dropped = useDroppedVideo((s) => s.file);

  // The temporary copy goes with the page.
  const held = useRef<OpenFile | null>(null);
  useEffect(() => () => held.current?.dispose(), []);
  const hold = (next: { file: OpenFile; from: string } | null) => {
    held.current?.dispose();
    held.current = next?.file ?? null;
    setSound(next);
  };

  const read = (pick: () => Promise<PickedVideo | null>) =>
    run('read', async () => {
      const video = await pick();
      if (!video) return;
      try {
        const file = await openVideo(video);
        hold({ file, from: video.name });
        setName(nameOf(video.name));
      } finally {
        video.dispose?.();
      }
    });

  const readRef = useRef(read);
  useEffect(() => {
    readRef.current = read;
  });
  useEffect(() => {
    if (!dropped) return;
    useDroppedVideo.setState({ file: null });
    void readRef.current(async () => ({ name: dropped.name, size: dropped.size, file: dropped.blob }));
  }, [dropped]);

  const save = (how: 'song' | 'file') =>
    run(how, async () => {
      if (!sound) return;
      const title = name.trim() || nameOf(sound.from);
      const made = await newFile(`${title}.wav`, cut(sound.file, 0, secondsOf(sound.file.wav)));
      if (how === 'file') return void ((await saveMade([made])) && ui.toast('Saved'));
      addSongs([{ ...made, newSong: title }], () => {
        ui.toast(`Adding “${title}”`);
        hold(null);
      });
    });

  return (
    <ToolPage title="Audio from video" about="The video stays where it is and isn’t uploaded. Only its sound is saved, as a WAV.">
      {busy === 'read' ? (
        <View style={styles.box}>
          <ActivityIndicator color={colors.textDim} />
          <Text variant="caption">Getting the sound…</Text>
        </View>
      ) : sound ? (
        <View style={{ gap: 14 }}>
          <View style={styles.box}>
            <Text style={{ fontFamily: fonts.semibold, fontSize: 22, fontVariant: ['tabular-nums'] }}>{formatDuration(secondsOf(sound.file.wav) * 1000)}</Text>
            <Text variant="caption" style={{ textAlign: 'center' }}>
              from {sound.from}
              {'\n'}
              {sound.file.wav.rate / 1000} kHz · {sound.file.wav.channels === 1 ? 'mono' : 'stereo'}
            </Text>
          </View>
          <Field value={name} onChangeText={setName} placeholder="Name" />
          <View style={styles.row}>
            <Button title="Add to Pocket" size="sm" loading={busy === 'song'} disabled={!!busy} onPress={() => void save('song')} />
            <Button title="Save the file" size="sm" variant="secondary" loading={busy === 'file'} disabled={!!busy} onPress={() => void save('file')} />
            <Button title="Other video" size="sm" variant="ghost" disabled={!!busy} onPress={() => hold(null)} />
          </View>
        </View>
      ) : (
        <View style={styles.box}>
          {web ? (
            <>
              <Button title="Choose a video" onPress={() => void read(() => pickVideo())} />
              <Text variant="caption">or drop one here. MP4, MOV and WebM.</Text>
            </>
          ) : (
            <>
              <Button title="Choose from Photos" onPress={() => void read(() => pickVideo('photos'))} />
              <Button title="Choose from Files" variant="secondary" onPress={() => void read(() => pickVideo('files'))} />
            </>
          )}
        </View>
      )}
    </ToolPage>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 10 },
  box: { minHeight: 200, padding: 24, gap: 14, alignItems: 'center', justifyContent: 'center', borderRadius: 16, borderCurve: 'continuous', backgroundColor: colors.surface },
});
