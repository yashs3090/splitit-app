// The sign-in screen's notice after the person deleted their account (docs/specs/2026-12-01-delete-account.md
// C-S1, C-S2 for an account that had Sign in with Apple (Option M), criterion 50). Taken once from
// lib/accountDeletedNotice.ts when the sign-in screen mounts; Dismiss hides it and it doesn't come
// back. A polite live region on Android and web; VoiceOver is told directly. No timer, so there's
// time to read the Apple steps.
import { useEffect, useState } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, Text, View } from 'react-native';

import { TextLink } from '@/components/ui/TextLink';
import { DELETE_ACCOUNT_COPY as COPY } from '@/lib/accountDeletion';
import { takeAccountDeletedNotice, type AccountDeletedNotice as Notice } from '@/lib/accountDeletedNotice';
import { radius, space, type, useTheme } from '@/lib/theme';

export function AccountDeletedNotice() {
  const { colors } = useTheme();
  const [notice, setNotice] = useState<Notice | null>(null);

  useEffect(() => {
    const taken = takeAccountDeletedNotice();
    if (taken === null) return;
    setNotice(taken);
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(taken.hadApple ? `${COPY.deleted} ${COPY.appleSteps}` : COPY.deleted);
  }, []);

  if (notice === null) return null;
  return (
    <View style={[styles.card, { backgroundColor: colors.surfaceMuted }]}>
      <View accessibilityLiveRegion="polite" aria-live="polite" role="status" style={styles.text}>
        <Text style={[type.label, { color: colors.text }]}>{COPY.deleted}</Text>
        {notice.hadApple ? <Text style={[type.caption, { color: colors.textMuted }]}>{COPY.appleSteps}</Text> : null}
      </View>
      <TextLink label={COPY.dismiss} accessibilityHint={COPY.dismissHint} onPress={() => setNotice(null)} style={styles.dismiss} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { padding: space.md, borderRadius: radius.md, borderCurve: 'continuous', gap: space.xs },
  text: { gap: space.xs },
  dismiss: { alignSelf: 'flex-start' },
});
