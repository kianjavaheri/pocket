// The editor for a finger: the iPhone app, and phones and tablets in a browser. Computers get the full one
// (Editor.tsx). Same projects, clips and exports underneath.
import * as E from '@shared/edit';
import { MoreHorizontal, Undo2 } from 'lucide-react-native';
import { useEffect } from 'react';
import { ActivityIndicator, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';

import { PageTitle } from '@/components/PageTitle';
import { IconButton, Text, Touchable } from '@/components/primitives';
import { BetaTag } from '@/components/tools/BetaTag';
import { thisDevice } from '@/lib/uploadTo';
import { useAuth } from '@/stores/auth';
import { colors, fonts } from '@/theme';
import { projectMenu, useArrivals, useQuietPlayer } from '../common';
import { clock, wavePath, when } from '../look';
import { openProject, type Project, useProjects } from '../projects';
import { onlyHere, showProjects, useProjectSync } from '../projectSync';
import { undo, useEditor } from '../store';
import { ExportButton } from './Export';
import { Pick, Picks } from './Picks';
import { Problems, Work } from './Work';

export function TouchEditor() {
  const empty = useEditor((s) => !s.edit.sources.length && !s.edit.clips.length);
  useArrivals();
  useQuietPlayer();
  return <View style={{ flex: 1, backgroundColor: colors.bg, userSelect: 'none' }}>{empty ? <Start /> : <Work />}</View>;
}

/** Nothing open: a new project, and the ones you have. */
function Start() {
  const insets = useSafeAreaInsets();
  const opening = useEditor((s) => s.opening);
  const undoable = useEditor((s) => s.past.length > 0);
  const list = useProjects((s) => s.list);
  const user = useAuth((s) => s.user?.id);
  useEffect(() => void showProjects(), [user]);
  const failed = useProjectSync((s) => s.failed);

  if (opening.length) {
    return (
      <View style={styles.opening}>
        <ActivityIndicator color={colors.text} />
        <Text numberOfLines={2} style={styles.openingText}>
          Opening {opening[0]}
        </Text>
        <Text variant="caption" style={{ fontSize: 14 }}>
          Long files take a few seconds.
        </Text>
      </View>
    );
  }
  return (
    <ScrollView contentContainerStyle={[styles.page, { paddingTop: insets.top + 6, paddingBottom: insets.bottom + 24 }]}>
      <PageTitle title="Editor" back right={<ExportButton ready={false} />} />
      {/* As wide as the card below. */}
      <View style={{ marginHorizontal: -12 }}>
        <Problems />
      </View>
      <View style={styles.new}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={styles.newTitle}>New project</Text>
          <BetaTag />
        </View>
        <Text style={styles.newText}>Cut songs and videos into clips, put them in order, and save the result as a song.</Text>
        <Picks />
        {undoable ? <Pick icon={<Undo2 {...ic} />} label="Undo" onPress={undo} /> : null}
      </View>
      {list?.length ? (
        <>
          <Text variant="eyebrow" style={styles.eyebrow}>
            Projects
          </Text>
          {list.map((p) => (
            <ProjectRow key={p.id} p={p} />
          ))}
          <Text variant="caption" style={styles.foot}>
            {failed ? `Your other devices don’t have the latest yet. ${failed}` : 'Projects save by themselves, on all your devices.'}
          </Text>
        </>
      ) : null}
    </ScrollView>
  );
}

function ProjectRow({ p }: { p: Project }) {
  const n = p.edit.clips.length;
  return (
    <Touchable haptics onPress={() => void openProject(p)} onLongPress={() => projectMenu(p)} style={styles.project}>
      <Shape p={p} />
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text numberOfLines={1} style={styles.projectName}>
          {p.name}
        </Text>
        <Text numberOfLines={1} variant="caption" style={{ fontSize: 13 }}>
          {clock(p.length)} · {n} {n === 1 ? 'clip' : 'clips'} · {onlyHere(p) ? `only on ${thisDevice}` : when(p.savedAt)}
        </Text>
      </View>
      <IconButton label={`More for ${p.name}`} size={44} hideTitle onPress={() => projectMenu(p)}>
        <MoreHorizontal size={20} color={colors.textDim} strokeWidth={1.8} />
      </IconButton>
    </Touchable>
  );
}

/** What's on its track, small. */
function Shape({ p }: { p: Project }) {
  const by = new Map(p.sources.map((s) => [s.id, s]));
  const seconds = (c: E.Clip) => (c.out - c.in) / ((by.get(c.src)?.rate ?? 44100) * E.speedOf(c));
  const per = 200 / (p.length || 1);
  const rows = E.lanesOf(p.edit);
  return (
    <View style={styles.shape}>
      <Svg width={76} height={44} viewBox="0 0 200 100" preserveAspectRatio="none">
        {p.edit.clips.map((c) => {
          const s = by.get(c.src);
          return s ? <Path key={c.id} d={wavePath(s, c, c.at * per, Math.max(2, seconds(c) * per - 3))} fill={s.color} transform={rows > 1 ? `translate(0 ${(E.laneOf(c) * 100) / rows}) scale(1 ${1 / rows})` : undefined} /> : null;
        })}
      </Svg>
    </View>
  );
}

const ic = { size: 19, color: colors.text, strokeWidth: 1.8 };

const styles = StyleSheet.create({
  page: { paddingHorizontal: 16, width: '100%', maxWidth: 640, alignSelf: 'center' },
  opening: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, padding: 32, paddingBottom: 90 },
  openingText: { fontFamily: fonts.semibold, fontSize: 17, letterSpacing: -0.3, color: colors.text, textAlign: 'center', marginTop: 6 },
  new: { backgroundColor: colors.surface, borderRadius: 20, borderCurve: 'continuous', padding: 16, gap: 8 },
  newTitle: { fontFamily: fonts.semibold, fontSize: 18, letterSpacing: -0.4, color: colors.text },
  newText: { fontFamily: fonts.regular, fontSize: 14.5, lineHeight: 20, color: colors.textDim, marginBottom: 6 },
  eyebrow: { marginTop: 26, marginBottom: 4, marginLeft: 2 },
  project: { flexDirection: 'row', alignItems: 'center', gap: 12, height: 64, marginRight: -10 },
  projectName: { fontFamily: fonts.semibold, fontSize: 15.5, letterSpacing: -0.2, color: colors.text },
  shape: { width: 76, height: 44, borderRadius: 10, borderCurve: 'continuous', overflow: 'hidden', backgroundColor: colors.surface },
  foot: { fontSize: 13, lineHeight: 18, color: colors.textFaint, marginTop: 14, marginHorizontal: 2 },
});
