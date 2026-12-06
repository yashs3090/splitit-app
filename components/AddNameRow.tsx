// Profile's "Add your name" (ADR 0028, review R5, SIWA-13): for an account with no display name
// (the person skipped "What should friends call you?"). Collapsed to a quiet link until wanted (the
// opt-in input pattern); open, it's the same field, rule and copy as the name step, saved in place.
// Nothing navigates.
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, View } from 'react-native';

import { Banner, BannerText } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { TextField } from '@/components/ui/TextField';
import { TextLink } from '@/components/ui/TextLink';
import { DISPLAY_NAME_MAX_LENGTH, NAME_STEP_COPY as COPY, normalizeDisplayName, validateDisplayName, type SaveDisplayNameReason } from '@/lib/displayName';
import { saveDisplayName } from '@/lib/profile';
import { space } from '@/lib/theme';

type Props = {
  userId: string;
  /** Saved: the stored name. */
  onSaved: (displayName: string) => void;
};

export function AddNameRow({ userId, onSaved }: Props) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [reason, setReason] = useState<SaveDisplayNameReason | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  if (!open) {
    return <TextLink label={COPY.addName} accessibilityHint={COPY.addNameHint} onPress={() => setOpen(true)} style={styles.link} />;
  }

  const valid = validateDisplayName(normalizeDisplayName(input));
  const fieldError =
    !valid.ok && (valid.reason === 'too_long' || valid.reason === 'reserved')
      ? COPY.errors[valid.reason]
      : reason === 'empty' || reason === 'too_long' || reason === 'reserved' || reason === 'invalid'
        ? COPY.errors[reason]
        : undefined;
  const bannerError = reason === 'not_allowed' || reason === 'error' ? COPY.errors[reason] : null;

  async function save() {
    if (savingRef.current || !valid.ok) return;
    savingRef.current = true;
    setSaving(true);
    setReason(null);
    const res = await saveDisplayName(userId, input);
    savingRef.current = false;
    if (!mounted.current) return;
    setSaving(false);
    if (res.ok) {
      if (Platform.OS !== 'web') AccessibilityInfo.announceForAccessibility(COPY.saved);
      onSaved(res.value);
      return;
    }
    setReason(res.reason);
  }

  return (
    <View style={styles.form}>
      <TextField
        label={COPY.fieldLabel}
        showLabel
        value={input}
        onChangeText={(t) => {
          setInput(t);
          setReason(null);
        }}
        onSubmitEditing={() => void save()}
        error={fieldError}
        editable={!saving}
        autoFocus
        autoCapitalize="words"
        autoComplete="name"
        textContentType="name"
        returnKeyType="done"
        maxLength={DISPLAY_NAME_MAX_LENGTH * 2}
      />
      <View style={styles.actions}>
        <Button
          label={COPY.saveName}
          accessibilityHint={valid.ok ? COPY.saveHint : COPY.invalidHint}
          variant="primary"
          disabled={!valid.ok}
          loading={saving}
          onPress={() => void save()}
        />
        <TextLink label={COPY.cancel} disabled={saving} onPress={() => setOpen(false)} />
      </View>
      {bannerError ? (
        <Banner tone="error" alert>
          <BannerText>{bannerError}</BannerText>
        </Banner>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  link: { alignSelf: 'flex-start' },
  form: { gap: space.sm },
  actions: { flexDirection: 'row', alignItems: 'center', gap: space.lg },
});
