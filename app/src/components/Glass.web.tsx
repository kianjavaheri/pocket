// In a browser: black glass, like the search bar's (desktop/Palette.tsx).
import { StyleSheet, View, type ViewProps } from 'react-native';

export function Glass({ style, interactive: _i, tint: _t, children, ...rest }: ViewProps & { interactive?: boolean; tint?: string }) {
  return (
    <View style={[style, styles.glass as object]} {...rest}>
      {children}
    </View>
  );
}

const SHEER = 'blur(22px) saturate(1.35) brightness(1.1)';
const styles = StyleSheet.create({
  glass: {
    backgroundImage: 'linear-gradient(180deg, rgba(26,26,29,0.78), rgba(12,12,14,0.82))',
    backdropFilter: SHEER,
    WebkitBackdropFilter: SHEER,
    boxShadow: 'inset 0 0 0 0.5px rgba(255,255,255,0.14), inset 0 1px 0.5px rgba(255,255,255,0.14), 0 10px 34px rgba(0,0,0,0.5)',
  } as object,
});
