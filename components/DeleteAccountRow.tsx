// Profile's last control, C-P1 (docs/specs/2026-12-01-delete-account.md, T7): quiet
// danger text below Sign out, never the default action. It only opens /delete-account, which shows
// what happens before anything is deleted. Words from lib/accountDeletion.ts.
import { Pressable, StyleSheet, Text } from 'react-native';

import { DELETE_ACCOUNT_COPY } from '@/lib/accountDeletion';
import { opacity, space, TOUCH_TARGET, type, useTheme } from '@/lib/theme';

import { useFocusRing } from './ui/useFocusRing';

export function DeleteAccountRow({ onPress }: { onPress: () => void }) {
  const { colors } = useTheme();
  const { focusProps, ringStyle } = useFocusRing();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={DELETE_ACCOUNT_COPY.row}
      accessibilityHint={DELETE_ACCOUNT_COPY.rowHint}
      onPress={onPress}
      {...focusProps}
      style={({ pressed }) => [styles.row, pressed && styles.pressed, ringStyle]}
    >
      <Text style={[type.body, { color: colors.danger }]}>{DELETE_ACCOUNT_COPY.row}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // A full 44-pt target, centred under Sign out like it.
  row: { alignSelf: 'center', minHeight: TOUCH_TARGET, minWidth: TOUCH_TARGET, justifyContent: 'center', paddingHorizontal: space.lg },
  pressed: { opacity: opacity.pressed },
});
