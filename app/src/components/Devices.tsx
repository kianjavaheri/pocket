// The devices with Pocket open: which one plays, and moving it to another. (Moving itself: stores/connect.ts.)
import type { Device, DeviceKind } from '@shared/devices';
import { AppWindow, Bluetooth, ChevronDown, Laptop, MonitorSpeaker, Smartphone } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';

import { NativeRouteButton, nativePlayer } from '../../modules/pocket-player';
import { deviceKind } from '@/lib/deviceInfo';
import { useLive } from '@/lib/live';
import { thisDevice } from '@/lib/uploadTo';
import { lookForDevices, playHere, playOn, useConnect } from '@/stores/connect';
import { useCurrentTrack, usePlayer } from '@/stores/player';
import { ui } from '@/stores/ui';
import { colors, fonts } from '@/theme';
import { dom } from './desktop/dom';
import { haptic, IconButton, Text, Touchable } from './primitives';

const web = Platform.OS === 'web';
const ICONS: Record<DeviceKind, typeof Laptop> = { phone: Smartphone, computer: Laptop, browser: AppWindow };
const here = thisDevice[0]!.toUpperCase() + thisDevice.slice(1);

export function openDevices() {
  lookForDevices();
  ui.custom({ title: 'Devices', width: 340, render: () => <DeviceList /> });
}

/** Opens the list. Lit while another device plays. */
export function DevicesButton({ size = 40, iconSize = 20, color = colors.text }: { size?: number; iconSize?: number; color?: string }) {
  const on = useConnect((s) => s.on);
  return (
    <View {...(web ? dom({ dataSet: { menuAnchor: 'right' } }) : null)}>
      <IconButton
        label={on ? `Playing on ${on.name}` : 'Devices'}
        size={size}
        onPress={() => {
          haptic();
          openDevices();
        }}>
        <MonitorSpeaker size={iconSize} color={on ? colors.on : color} strokeWidth={1.8} />
      </IconButton>
    </View>
  );
}

/** The same with the name of the device that plays. */
export function DevicesLabel() {
  const on = useConnect((s) => s.on);
  const color = on ? colors.on : colors.textDim;
  return (
    <Touchable haptics onPress={openDevices} accessibilityLabel={`Devices. Playing on ${on?.name ?? thisDevice}`} hitSlop={8} style={styles.label}>
      <MonitorSpeaker size={17} color={color} strokeWidth={1.8} />
      <Text numberOfLines={1} style={{ flexShrink: 1, fontSize: 13, fontFamily: fonts.medium, color }}>
        {on?.name ?? here}
      </Text>
    </Touchable>
  );
}

/** "Playing on MacBook Air", when it isn't this device. */
export const useElsewhere = () => useConnect((s) => (s.on ? `Playing on ${s.on.name}` : null));

/** One line per device: two tabs of a browser are the same place, and so is another tab of this one. */
function oneEach(devices: Device[], me: string | undefined, on: Device | null) {
  const by = new Map<string, Device>();
  for (const d of devices) {
    if (d.id === me || d.id === on?.id) continue;
    if (!by.get(d.id)?.now?.playing) by.set(d.id, d);
  }
  return [...by.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Headphones, a speaker or a car the phone plays through. */
function useRoute() {
  const [name, setName] = useState('');
  useEffect(() => {
    if (!nativePlayer?.route) return;
    let alive = true;
    void nativePlayer.route().then((r) => alive && setName(r.name));
    const sub = nativePlayer.addListener('onRoute', (r) => setName(r.name));
    return () => {
      alive = false;
      sub.remove();
    };
  }, []);
  return name;
}

function DeviceList() {
  const { devices, on, me } = useConnect();
  const connected = useLive((s) => s.connected);
  const track = useCurrentTrack();
  const playing = usePlayer((s) => s.playing || s.buffering);
  const route = useRoute();
  const [help, setHelp] = useState(false);
  const others = oneEach(devices, me?.id, on);
  const Icon = ICONS[on?.kind ?? deviceKind];
  const go = (move: () => void) => () => {
    haptic();
    ui.dismiss();
    move();
  };
  return (
    <View style={{ gap: 4, paddingTop: web ? 2 : 4 }}>
      <View style={styles.card}>
        <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
          <Text numberOfLines={1} style={{ fontFamily: fonts.bold, fontSize: web ? 16 : 21, letterSpacing: -0.4, color: colors.text }}>
            {on?.name ?? here}
          </Text>
          <Text numberOfLines={1} style={{ fontSize: web ? 12.5 : 14.5, color: playing ? colors.on : colors.textDim }}>
            {track ? [track.title, track.artist].filter(Boolean).join(' – ') : 'Nothing playing'}
          </Text>
          {route && !on ? (
            <Text numberOfLines={1} style={{ fontSize: 13, color: colors.textDim }}>
              Through {route}
            </Text>
          ) : null}
        </View>
        <Icon size={web ? 24 : 32} color={playing ? colors.on : colors.textDim} strokeWidth={1.8} />
      </View>

      {on ? <DeviceRow kind={deviceKind} name={here} onPress={go(playHere)} /> : null}
      {others.map((d) => (
        <DeviceRow key={d.client} kind={d.kind} name={d.name} about={d.now?.playing ? `Playing ${d.now.title}` : undefined} onPress={go(() => playOn(d))} />
      ))}
      {connected ? null : <Text style={styles.note}>You’re offline, so your other devices don’t show up.</Text>}

      <Touchable onPress={() => setHelp(!help)} aria-expanded={help} style={styles.row}>
        <MonitorSpeaker size={web ? 18 : 22} color={colors.textDim} strokeWidth={1.7} />
        <Text style={{ flex: 1, fontSize: web ? 13 : 15.5, color: colors.textDim }}>Don’t see your device?</Text>
        <View style={{ transform: [{ rotate: help ? '180deg' : '0deg' }] }}>
          <ChevronDown size={17} color={colors.textDim} />
        </View>
      </Touchable>
      {help ? <Text style={styles.note}>Open Pocket on it and sign in to the same account. It shows up here by itself, for as long as Pocket is open there. An iPhone also stays while it’s playing.</Text> : null}

      {NativeRouteButton ? (
        <View style={styles.route}>
          <Bluetooth size={18} color={colors.text} strokeWidth={2} />
          <Text style={{ fontFamily: fonts.semibold, fontSize: 15, color: colors.text }}>Bluetooth & AirPlay</Text>
          <NativeRouteButton style={StyleSheet.absoluteFill} />
        </View>
      ) : null}
    </View>
  );
}

function DeviceRow({ kind, name, about, onPress }: { kind: DeviceKind; name: string; about?: string; onPress: () => void }) {
  const Icon = ICONS[kind];
  return (
    <Touchable onPress={onPress} accessibilityLabel={`Play on ${name}`} style={styles.row}>
      <Icon size={web ? 18 : 22} color={colors.text} strokeWidth={1.7} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ fontSize: web ? 13.5 : 16.5, fontFamily: fonts.medium, color: colors.text }}>
          {name}
        </Text>
        {about ? (
          <Text numberOfLines={1} style={{ fontSize: web ? 12 : 13, color: colors.textDim, marginTop: 1 }}>
            {about}
          </Text>
        ) : null}
      </View>
    </Touchable>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: 14, padding: web ? 14 : 18, borderRadius: web ? 10 : 16, borderCurve: 'continuous', backgroundColor: colors.surfaceHigh, marginBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: web ? 12 : 16, minHeight: web ? 40 : 54, paddingHorizontal: web ? 14 : 18 },
  note: { fontSize: web ? 12.5 : 14, lineHeight: web ? 18 : 20, color: colors.textDim, paddingHorizontal: web ? 14 : 18, paddingBottom: 10 },
  route: { height: 50, marginTop: 8, borderRadius: 25, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: colors.surfaceHigh },
  label: { flexDirection: 'row', alignItems: 'center', gap: 7, maxWidth: '80%' },
});
