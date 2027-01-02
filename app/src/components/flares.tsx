// Flares: what's special about a version ("Vocals"), as a small icon by its number instead of in its name.
import { flaresOf, type TrackVersion, VERSION_FLARES, type VersionFlare, versionTag } from '@shared/types';
import { MicVocal } from 'lucide-react-native';
import { Platform, StyleSheet, View } from 'react-native';

import { persistVersionPatch } from '@/stores/player';
import { type SheetAction, ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { dom } from './desktop/dom';
import { Text, Touchable } from './primitives';

const web = Platform.OS === 'web';

const ICONS: Record<VersionFlare, typeof MicVocal> = { vocals: MicVocal };
const of = (id: VersionFlare) => VERSION_FLARES.find((f) => f.id === id)!;

/** With their names, or (`bare`) the icons alone. */
export function Flares({ version, bare, size = web ? 11 : 13, color = colors.textDim }: { version: Pick<TrackVersion, 'flares'> | null | undefined; bare?: boolean; size?: number; color?: string }) {
  const flares = flaresOf(version);
  if (!flares.length) return null;
  return (
    <View style={styles.row}>
      {flares.map((id) => {
        const Icon = ICONS[id];
        const { label, said } = of(id);
        return (
          <View key={id} accessible accessibilityLabel={said} {...(web && bare ? dom({ dataSet: { hint: said[0]!.toUpperCase() + said.slice(1) } }) : null)} style={bare ? null : styles.pill}>
            <Icon size={size} color={color} strokeWidth={2.1} />
            {bare ? null : <Text style={[styles.text, { color }]}>{label}</Text>}
          </View>
        );
      })}
    </View>
  );
}

/** "v4 w/ vocals" is just v4 once it has the flare. */
const NAMED: Record<VersionFlare, RegExp> = { vocals: /[\s([\-–|,&+]*(\bw\/\s*|\bwith\s+|\band\s+)?\b(vocals?|vox)\b[\s)\]]*$/i };
const without = (v: TrackVersion, id: VersionFlare): string | null => {
  const label = v.label ?? '';
  if (/\b(no|without|w\/o)\b/i.test(label)) return v.label ?? null;
  const rest = label.replace(NAMED[id], '').trim();
  return rest && rest !== `v${v.versionNumber}` ? rest : null;
};

export const OLD_SERVER = 'Pocket’s server has to be updated before it can keep this.';

export async function setFlare(trackId: string, v: TrackVersion, id: VersionFlare, on: boolean, onChanged: (v: TrackVersion) => void) {
  const flares = on ? [...new Set([...flaresOf(v), id])] : flaresOf(v).filter((f) => f !== id);
  const label = on ? without(v, id) : (v.label ?? null);
  const renamed = label !== (v.label ?? null);
  const next = await persistVersionPatch(trackId, v.id, { flares, ...(renamed ? { label } : {}) });
  if (!next) return ui.toast('Could not save that.');
  onChanged(next);
  if (next.flares === undefined) return ui.toast(OLD_SERVER);
  if (!renamed) return;
  ui.toast(`“${v.label}” is now ${versionTag(next)} with a ${of(id).label} flare`, {
    label: 'Keep the name',
    onPress: () => void persistVersionPatch(trackId, v.id, { label: v.label ?? null }).then((back) => back && onChanged(back)),
  });
}

/** In a version's menu. */
export const flareActions = (trackId: string, v: TrackVersion, onChanged: (v: TrackVersion) => void): SheetAction[] =>
  VERSION_FLARES.map(({ id, has }) => {
    const Icon = ICONS[id];
    const on = flaresOf(v).includes(id);
    return { label: has, icon: <Icon size={20} color={colors.text} strokeWidth={1.6} />, selected: on, onPress: () => void setFlare(trackId, v, id, !on, onChanged) };
  });

/** To switch on and off, beside its name. */
export function FlarePicker({ on, onChange }: { on: VersionFlare[]; onChange: (on: VersionFlare[]) => void }) {
  return (
    <View style={{ gap: 6 }}>
      <Text variant="caption">Flares</Text>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {VERSION_FLARES.map(({ id, label, said }) => {
          const Icon = ICONS[id];
          const lit = on.includes(id);
          return (
            <Touchable key={id} haptics onPress={() => onChange(lit ? on.filter((f) => f !== id) : [...on, id])} hint="" accessibilityRole="checkbox" accessibilityLabel={said} accessibilityState={{ checked: lit }} style={[styles.pick, lit && { borderColor: colors.on }]}>
              <Icon size={web ? 13 : 16} color={lit ? colors.on : colors.textDim} strokeWidth={2} />
              <Text style={{ fontFamily: fonts.medium, fontSize: web ? 12.5 : 15, color: lit ? colors.on : colors.textDim }}>{label}</Text>
            </Touchable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 4, flexShrink: 0 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 4, height: web ? 18 : 22, paddingHorizontal: web ? 7 : 8, borderRadius: 11, backgroundColor: 'rgba(255,255,255,0.08)' },
  pick: { flexDirection: 'row', alignItems: 'center', gap: 6, height: web ? 28 : 38, paddingHorizontal: web ? 10 : 14, borderRadius: web ? 8 : 10, borderWidth: 1, borderColor: colors.border },
  text: { fontFamily: fonts.medium, fontSize: web ? 11 : 12.5 },
});
