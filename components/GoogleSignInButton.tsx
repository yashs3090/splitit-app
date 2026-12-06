// The "Continue with Google" button, drawn to Google's sign-in branding guidelines (proposal P5,
// approved 2026-11-25): the standard multicolor G on a white (light) or #131314 (dark) pill with a
// 1-pt stroke, label in the guideline text color. Presentational only: the screen owns the flow.
// Not in the guidelines' spec, on purpose: height is our 44-pt touch target (Google's is 40), and
// the label uses the system font at Roboto Medium's size and weight (we don't bundle Roboto;
// tracked in docs/before-production.md).
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { googleButtonColors, iconSize, opacity, radius, space, TOUCH_TARGET, useTheme } from '@/lib/theme';

import { useFocusRing } from './ui/useFocusRing';

type Props = {
  label: string;
  busy: boolean;
  /** Off without the spinner, e.g. while the Apple sign-in is open (one sign-in at a time). */
  disabled?: boolean;
  onPress: () => void;
};

/** The standard Google "G" (four colors, never recolored), 20 pt. */
function GoogleMark() {
  return (
    <Svg width={iconSize.md} height={iconSize.md} viewBox="0 0 48 48" accessible={false} aria-hidden>
      <Path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <Path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <Path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <Path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </Svg>
  );
}

export function GoogleSignInButton({ label, busy, disabled = false, onPress }: Props) {
  const off = busy || disabled;
  const { scheme } = useTheme();
  const g = googleButtonColors[scheme];
  const { focusProps, ringStyle } = useFocusRing();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy }}
      disabled={off}
      onPress={onPress}
      {...focusProps}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: g.fill, borderColor: g.stroke },
        pressed && { opacity: opacity.pressed },
        off && { opacity: opacity.disabled },
        ringStyle,
      ]}
    >
      <View style={styles.content}>
        {busy ? <ActivityIndicator size="small" color={g.text} /> : <GoogleMark />}
        <Text style={[styles.label, { color: g.text }]}>{label}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    alignSelf: 'stretch',
    minHeight: TOUCH_TARGET,
    justifyContent: 'center',
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderWidth: 1,
    borderRadius: radius.pill,
  },
  content: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.md },
  // Guideline type: Roboto Medium 14/20. Brand spec, so off our type ramp on purpose.
  label: { fontSize: 14, lineHeight: 20, fontWeight: '500' },
});
