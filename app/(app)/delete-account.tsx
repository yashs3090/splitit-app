// /delete-account: delete your SplitIt account (docs/specs/2026-12-01-delete-account.md T7, states
// L, F, O, N, D, E; Amendment A1). Reached from Profile's last row (and /account's). Every word is
// lib/accountDeletion.ts's DELETE_ACCOUNT_COPY; the open items and their amounts are its openItems
// (contract O), so this screen does no money math and builds no strings.
//
// One primary action per state: Try again (F), Continue (O), the danger delete button (N). While the delete is
// in flight (D) nothing leaves the screen: the header back is disabled, the iOS back-swipe is off and
// Android's back button is swallowed. On success afterAccountDeleted signs out, and the (app) layout's
// redirect takes the person to /sign-in, which shows the one-shot notice. This screen never
// navigates after sign-in (lesson 2026-11-19).
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, BackHandler, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BackHeader } from '@/components/ui/BackHeader';
import { Banner, BannerText } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { ListRow } from '@/components/ui/ListRow';
import {
  accountHasApple,
  afterAccountDeleted,
  DELETE_ACCOUNT_COPY as COPY,
  deleteMyAccount,
  openItems,
  openRowText,
  stillOpenLine,
  type DeleteAccountError,
  type OpenItem,
} from '@/lib/accountDeletion';
import { useSession } from '@/lib/auth';
import { layout, space, type, useTheme } from '@/lib/theme';

type Phase =
  | { kind: 'checking' }
  | { kind: 'check_failed' }
  | { kind: 'open'; items: OpenItem[] }
  /** `openCount`: how many open items the list showed (C-N3), or null when there was no list. */
  | { kind: 'confirm'; openCount: number | null }
  /** Deleted, but this device's sign-out failed twice (decision DA-T7-4). */
  | { kind: 'signed_in_after_delete' };

export default function DeleteAccountScreen() {
  const { session } = useSession();
  const router = useRouter();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const userId = session?.user.id ?? '';

  const [phase, setPhase] = useState<Phase>({ kind: 'checking' });
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<DeleteAccountError | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  // Refs stop a second tap in the same tick (state lands a render later) and late answers.
  const deletingRef = useRef(false);
  const navigatingRef = useRef(false);
  const signingOutRef = useRef(false);
  const latestCheck = useRef(0);
  const mounted = useRef(true);
  const phaseRef = useRef<Phase>(phase);
  phaseRef.current = phase;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      latestCheck.current++; // a check that answers after leaving is dropped
    };
  }, []);

  /** Contract O. `quiet`: a refresh while the list is showing keeps it, and a failure changes nothing. */
  const check = useCallback(
    (quiet: boolean) => {
      if (userId === '') return;
      const mine = ++latestCheck.current;
      if (!quiet) setPhase({ kind: 'checking' });
      void openItems(userId).then((res) => {
        if (!mounted.current || mine !== latestCheck.current || deletingRef.current) return;
        if (res.status === 'error') {
          if (!quiet) setPhase({ kind: 'check_failed' });
          return;
        }
        if (quiet && phaseRef.current.kind !== 'open') return;
        setPhase(res.items.length === 0 ? { kind: 'confirm', openCount: null } : { kind: 'open', items: res.items });
      });
    },
    [userId],
  );

  // The first check on mount; coming back from a bill or group opened from the list re-checks it
  // quietly (the person may have just settled up there). Row pushes are guarded until then.
  const checkedOnce = useRef(false);
  useFocusEffect(
    useCallback(() => {
      navigatingRef.current = false;
      if (!checkedOnce.current) {
        checkedOnce.current = true;
        check(false);
      } else if (phaseRef.current.kind === 'open') {
        check(true);
      }
    }, [check]),
  );

  // Android's back button does nothing while deleting (criterion 49).
  useEffect(() => {
    if (!deleting) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => sub.remove();
  }, [deleting]);

  const leave = () => {
    if (deletingRef.current || navigatingRef.current) return;
    navigatingRef.current = true;
    if (router.canGoBack()) router.back();
    else router.replace('/profile');
  };

  const openRow = (item: OpenItem) => {
    if (deletingRef.current || navigatingRef.current) return;
    navigatingRef.current = true;
    router.push(item.kind === 'bill' ? `/bills/${item.id}` : `/groups/${item.id}`);
  };

  async function onDelete() {
    if (deletingRef.current || phaseRef.current.kind !== 'confirm' || session === null) return;
    deletingRef.current = true;
    setDeleting(true);
    setError(null);
    // Read before deleting: the identities go with the account (Option M, C-S2).
    const hadApple = accountHasApple(session.user);
    const deletedId = session.user.id;
    // With the id, a lost answer is checked against the own profile before it's called a failure (review R1).
    const res = await deleteMyAccount(deletedId);
    if (res.ok) {
      // If the session already ended (signed out elsewhere), the app is on /sign-in: clear and sign
      // out, but don't announce an outcome that reached nobody (DA-9).
      const out = await afterAccountDeleted(deletedId, hadApple, { announce: mounted.current });
      if (!mounted.current) return;
      // Signed out: the (app) layout redirects to /sign-in and this screen unmounts.
      if (!out.signedOut) {
        deletingRef.current = false;
        setDeleting(false);
        setPhase({ kind: 'signed_in_after_delete' });
      }
      return;
    }
    deletingRef.current = false;
    if (!mounted.current) return;
    setDeleting(false);
    setError(res.error);
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(COPY.errors[res.error]);
  }

  async function onSignOutAgain() {
    if (signingOutRef.current) return;
    signingOutRef.current = true;
    setSigningOut(true);
    // The notice from the first attempt is still waiting for the sign-in screen; nothing new to say.
    // On success the (app) layout redirects to /sign-in and this screen unmounts.
    await afterAccountDeleted(userId, false, { announce: false });
    signingOutRef.current = false;
    if (mounted.current) setSigningOut(false);
  }

  function body() {
    switch (phase.kind) {
      case 'checking':
        return (
          <>
            <Heading text={COPY.screenTitle} />
            <View style={styles.loading} accessible accessibilityLabel={COPY.loading}>
              <ActivityIndicator color={colors.textMuted} />
              <Text accessibilityLiveRegion="polite" style={[type.body, styles.flex, { color: colors.textMuted }]}>
                {COPY.loading}
              </Text>
            </View>
          </>
        );
      case 'check_failed':
        return (
          <>
            <Heading text={COPY.screenTitle} />
            <Banner tone="error" alert>
              <BannerText>{COPY.checkFailed}</BannerText>
            </Banner>
            <View style={styles.actions}>
              <Button label={COPY.tryAgain} accessibilityHint={COPY.tryAgainHint} variant="primary" block onPress={() => check(false)} />
              <Button
                label={COPY.continueAnyway}
                accessibilityHint={COPY.continueAnywayHint}
                variant="ghost"
                block
                onPress={() => setPhase({ kind: 'confirm', openCount: null })}
              />
            </View>
          </>
        );
      case 'open':
        return (
          <>
            <Heading text={COPY.openTitle} />
            <Text style={[type.body, { color: colors.textMuted }]}>{COPY.openBody}</Text>
            <Card flush>
              {phase.items.map((item, i) => {
                const t = openRowText(item);
                return (
                  <ListRow
                    key={`${item.kind}:${item.id}`}
                    title={item.label}
                    caption={
                      <View>
                        <Text style={[type.caption, { color: colors.textMuted }]}>{t.line}</Text>
                        {t.second !== null ? <Text style={[type.caption, { color: colors.textMuted }]}>{t.second}</Text> : null}
                      </View>
                    }
                    accessibilityLabel={t.a11yLabel}
                    accessibilityHint={t.a11yHint}
                    divider={i > 0}
                    onPress={() => openRow(item)}
                  />
                );
              })}
            </Card>
            <View style={styles.actions}>
              <Button
                label={COPY.continue}
                accessibilityHint={COPY.continueHint}
                variant="danger"
                block
                onPress={() => setPhase({ kind: 'confirm', openCount: phase.items.length })}
              />
              <Button label={COPY.backToProfile} variant="ghost" block onPress={leave} />
            </View>
          </>
        );
      case 'confirm':
        return (
          <>
            <Heading text={COPY.confirmTitle} />
            <View style={styles.paragraphs}>
              {COPY.confirmBody.map((p, i) => (
                // The last paragraph ("You can't undo this.") carries the weight; the rest read as body.
                <Text key={p} style={[i === COPY.confirmBody.length - 1 ? type.label : type.body, { color: colors.text }]}>
                  {p}
                </Text>
              ))}
              {phase.openCount !== null && phase.openCount > 0 ? (
                <Text style={[type.label, { color: colors.text }]}>{stillOpenLine(phase.openCount)}</Text>
              ) : null}
            </View>
            {error !== null ? (
              <Banner tone="error" alert>
                <BannerText>{COPY.errors[error]}</BannerText>
              </Banner>
            ) : null}
            <View style={styles.actions}>
              <Button
                label={deleting ? COPY.deleting : COPY.deleteButton}
                accessibilityLabel={deleting ? COPY.deleting : COPY.deleteButton}
                accessibilityHint={COPY.deleteHint}
                variant="danger"
                block
                loading={deleting}
                onPress={() => void onDelete()}
              />
              <Button label={COPY.cancel} accessibilityHint={COPY.cancelHint} variant="ghost" block disabled={deleting} onPress={leave} />
            </View>
          </>
        );
      case 'signed_in_after_delete':
        return (
          <>
            <Heading text={COPY.deleted} />
            <Button
              label={COPY.signOutAgain}
              accessibilityHint={COPY.signOutAgainHint}
              variant="primary"
              block
              loading={signingOut}
              onPress={() => void onSignOutAgain()}
            />
          </>
        );
    }
  }

  return (
    <>
      <BackHeader
        title={COPY.screenTitle}
        back={
          phase.kind === 'signed_in_after_delete'
            ? undefined
            : { label: COPY.back, accessibilityLabel: COPY.back, accessibilityHint: COPY.backHint, onPress: leave, disabled: deleting }
        }
      />
      {/* No iOS back-swipe while deleting, or once the account is gone. */}
      <Stack.Screen options={{ gestureEnabled: !deleting && phase.kind !== 'signed_in_after_delete' }} />
      <ScrollView
        style={{ backgroundColor: colors.background }}
        contentContainerStyle={[styles.content, { paddingTop: space.md, paddingBottom: insets.bottom + space.xl }]}
      >
        <View style={styles.column}>{body()}</View>
      </ScrollView>
    </>
  );
}

function Heading({ text }: { text: string }) {
  const { colors } = useTheme();
  return (
    <Text accessibilityRole="header" style={[type.title, { color: colors.text }]}>
      {text}
    </Text>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, paddingHorizontal: layout.screenPadding },
  column: { width: '100%', maxWidth: layout.content, alignSelf: 'center', gap: space.lg },
  loading: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  flex: { flex: 1 },
  paragraphs: { gap: space.md },
  actions: { gap: space.sm, marginTop: space.sm },
});
