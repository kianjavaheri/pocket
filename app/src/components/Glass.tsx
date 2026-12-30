import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { StyleSheet, View, type ViewProps } from 'react-native';

export const glass = isLiquidGlassAvailable();

/** Native UIKit Liquid Glass surface (UIGlassEffect) on iOS 26+, solid fallback elsewhere. `tint` darkens it. */
export function Glass({ style, interactive, tint, children, ...rest }: ViewProps & { interactive?: boolean; tint?: string }) {
  if (glass) {
    return (
      <GlassView glassEffectStyle="regular" colorScheme="dark" isInteractive={interactive} tintColor={tint} style={style} {...rest}>
        {children}
      </GlassView>
    );
  }
  return (
    <View style={[style, styles.fallback]} {...rest}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  fallback: { overflow: 'hidden', backgroundColor: 'rgba(28,28,31,0.96)', borderWidth: StyleSheet.hairlineWidth, borderColor: '#34343A' },
});
