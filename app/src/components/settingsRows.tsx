// The phone's Profile and Settings pages are made of these: titled groups of rows in a card.
import { ChevronRight, ChevronsUpDown } from 'lucide-react-native';
import { Children, Fragment, type ReactNode } from 'react';
import { StyleSheet, Switch, View } from 'react-native';

import { ui } from '@/stores/ui';
import { colors } from '@/theme';
import { Divider, Text, Touchable } from './primitives';

/** `note`: small print under the card. Rows that are null leave no gap. */
export function Group({ title, note, children }: { title?: string; note?: string; children: ReactNode }) {
  const rows = Children.toArray(children);
  return (
    <View style={{ marginTop: 24 }}>
      {title ? (
        <Text variant="eyebrow" style={{ marginBottom: 6, marginLeft: 14 }}>
          {title}
        </Text>
      ) : null}
      <View style={styles.card}>
        {rows.map((row, i) => (
          <Fragment key={i}>
            {i ? <Divider /> : null}
            {row}
          </Fragment>
        ))}
      </View>
      {note ? (
        <Text variant="caption" style={{ fontSize: 12.5, lineHeight: 17, marginTop: 7, marginHorizontal: 14, color: colors.textFaint }}>
          {note}
        </Text>
      ) : null}
    </View>
  );
}

export function Row({ label, value, icon, right, danger, onPress }: { label: string; value?: string; icon?: ReactNode; right?: ReactNode; danger?: boolean; onPress?: () => void }) {
  const row = (
    <View style={styles.row}>
      {icon}
      <Text numberOfLines={1} variant="body" style={{ flex: 1, color: danger ? colors.danger : colors.text }}>
        {label}
      </Text>
      {value ? (
        <Text variant="caption" numberOfLines={1} style={{ maxWidth: '55%' }}>
          {value}
        </Text>
      ) : null}
      {right}
    </View>
  );
  return onPress ? (
    <Touchable onPress={onPress} accessibilityLabel={value ? `${label}: ${value}` : label}>
      {row}
    </Touchable>
  ) : (
    row
  );
}

/** Opens another page. */
export const LinkRow = (props: { label: string; value?: string; icon?: ReactNode; onPress: () => void }) => (
  <Row {...props} right={<ChevronRight size={16} color={colors.textFaint} strokeWidth={2} />} />
);

export const SwitchRow = ({ label, on, onChange }: { label: string; on: boolean; onChange: (on: boolean) => void }) => (
  <Row label={label} right={<Switch value={on} onValueChange={onChange} trackColor={{ true: '#34C759' }} accessibilityLabel={label} style={{ alignSelf: 'center' }} />} />
);

/** Shows the current choice; tapping lists the others. */
export function ChoiceRow<T extends string>({
  label,
  hint,
  value,
  options,
  onChange,
}: {
  label: string;
  hint?: string;
  value: T;
  /** `short`: how it reads in the row, when the full name is too long for it. */
  options: { id: T; label: string; short?: string }[];
  onChange: (id: T) => void;
}) {
  const now = options.find((o) => o.id === value);
  return (
    <Row
      label={label}
      value={now?.short ?? now?.label}
      right={<ChevronsUpDown size={14} color={colors.textFaint} strokeWidth={2} />}
      onPress={() => ui.actions({ title: label, subtitle: hint, actions: options.map((o) => ({ label: o.label, selected: o.id === value, onPress: () => onChange(o.id) })) })}
    />
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: 16, borderCurve: 'continuous', paddingHorizontal: 14 },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: 10 },
});
