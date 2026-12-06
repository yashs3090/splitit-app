// "What should friends call you?": the one-time name step (Sign in with Apple, ADR 0028). Shown by
// app/(app)/_layout.tsx in place of the app while the signed-in user's profile has no display name:
// Apple sends the name only on the first sign-in, and a person can hide it. Built like the username
// step next to it (components/ChooseUsername.tsx), and shown before it:
// - not a route, so the URL the person opened stays as it is; this component never navigates;
// - it's an offer, not a requirement (review R5, SIWA-13; App Review guideline 4 rejects requiring a
//   name after Sign in with Apple): "Skip for now" keeps the name empty (bills show "A friend") and is
//   remembered for this user on this device; Profile's "Add your name" brings the step back;
// - Android back stays here (Skip is the way on), and Sign out is always there;
// - the field starts empty; Continue is disabled until it holds a name; one save at a time.
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, Text, View } from 'react-native';

import { SignOut, StepFrame, useStayOnStep } from '@/components/ChooseUsername';
import { Banner, BannerText } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { TextField } from '@/components/ui/TextField';
import { TextLink } from '@/components/ui/TextLink';
import { DISPLAY_NAME_MAX_LENGTH, NAME_STEP_COPY as COPY, normalizeDisplayName, validateDisplayName, type SaveDisplayNameReason } from '@/lib/displayName';
import { saveDisplayName } from '@/lib/profile';
import { space, type, useTheme } from '@/lib/theme';

/** Failures about the name itself go under the field; the rest in a banner. */
const FIELD_REASONS: ReadonlySet<SaveDisplayNameReason> = new Set(['empty', 'too_long', 'reserved', 'invalid']);

type Props = {
  userId: string;
  /** The save succeeded: the stored name. */
  onNamed: (displayName: string) => void;
  /** "Skip for now". */
  onSkip: () => void;
};

export function ChooseDisplayName({ userId, onNamed, onSkip }: Props) {
  const { colors } = useTheme();
  const [input, setInput] = useState('');
  const [saveReason, setSaveReason] = useState<SaveDisplayNameReason | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useStayOnStep();

  const valid = validateDisplayName(normalizeDisplayName(input));
  // An empty field shows no error (Continue is disabled); too long and the reserved name (delete
  // account rule N, C-X6) show as you type.
  const fieldError =
    !valid.ok && (valid.reason === 'too_long' || valid.reason === 'reserved')
      ? COPY.errors[valid.reason]
      : saveReason !== null && FIELD_REASONS.has(saveReason)
        ? COPY.errors[saveReason]
        : undefined;
  const bannerError = saveReason !== null && !FIELD_REASONS.has(saveReason) ? COPY.errors[saveReason] : null;

  async function save() {
    if (savingRef.current || !valid.ok) return;
    savingRef.current = true;
    setSaving(true);
    setSaveReason(null);
    const res = await saveDisplayName(userId, input);
    savingRef.current = false;
    if (!mounted.current) return;
    setSaving(false);
    if (res.ok) {
      if (Platform.OS !== 'web') AccessibilityInfo.announceForAccessibility(COPY.saved);
      onNamed(res.value);
      return;
    }
    setSaveReason(res.reason);
  }

  function onChange(text: string) {
    setInput(text);
    setSaveReason(null);
  }

  return (
    <StepFrame>
      <View style={styles.intro}>
        <Text accessibilityRole="header" style={[type.title, styles.center, { color: colors.text }]}>
          {COPY.title}
        </Text>
        <Text style={[type.body, styles.center, { color: colors.textMuted }]}>{COPY.intro}</Text>
      </View>

      <View style={styles.form}>
        <TextField
          label={COPY.fieldLabel}
          showLabel
          value={input}
          onChangeText={onChange}
          onSubmitEditing={() => void save()}
          error={fieldError}
          editable={!saving}
          autoCapitalize="words"
          autoComplete="name"
          textContentType="name"
          returnKeyType="done"
          // UTF-16 units; the real limit (50 characters) is checked above. Room for a few emoji.
          maxLength={DISPLAY_NAME_MAX_LENGTH * 2}
        />
        <Button
          label={COPY.save}
          accessibilityHint={valid.ok ? COPY.saveHint : COPY.invalidHint}
          variant="primary"
          block
          disabled={!valid.ok}
          loading={saving}
          onPress={() => void save()}
        />
        <TextLink
          label={COPY.skip}
          accessibilityHint={COPY.skipHint}
          disabled={saving}
          onPress={() => {
            if (!savingRef.current) onSkip();
          }}
          style={styles.centerSelf}
        />
        {bannerError ? (
          <Banner tone="error" alert>
            <BannerText>{bannerError}</BannerText>
          </Banner>
        ) : null}
      </View>

      <SignOut />
    </StepFrame>
  );
}

const styles = StyleSheet.create({
  intro: { gap: space.xs },
  form: { gap: space.lg },
  center: { textAlign: 'center' },
  centerSelf: { alignSelf: 'center' },
});
