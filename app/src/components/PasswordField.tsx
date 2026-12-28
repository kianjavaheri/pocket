import { Eye, EyeOff } from 'lucide-react-native';
import { type ComponentProps, useState } from 'react';
import { Platform, View } from 'react-native';

import { colors } from '@/theme';
import { Field, IconButton } from './primitives';

const web = Platform.OS === 'web';
const SIZE = web ? 26 : 40;
/** Pressing the eye in a browser would take the cursor out of the field. */
const keepFocus = web ? ({ onMouseDown: (e: MouseEvent) => e.preventDefault() } as object) : null;

/** A password being typed, with an eye to show or hide it. */
export function PasswordField({ style, ...props }: Omit<ComponentProps<typeof Field>, 'secureTextEntry'>) {
  const [shown, setShown] = useState(false);
  const Icon = shown ? EyeOff : Eye;
  return (
    <View>
      <Field autoCapitalize="none" autoCorrect={false} spellCheck={false} {...props} secureTextEntry={!shown} style={[{ paddingRight: SIZE + 8 }, web ? null : { backgroundColor: colors.surfaceHigh }, style]} />
      <View {...keepFocus} style={{ position: 'absolute', right: 4, top: 0, bottom: 0, justifyContent: 'center' }}>
        <IconButton label={shown ? 'Hide password' : 'Show password'} size={SIZE} onPress={() => setShown(!shown)}>
          <Icon size={web ? 14 : 19} color={colors.textDim} strokeWidth={1.8} />
        </IconButton>
      </View>
    </View>
  );
}
