import * as AppleAuthentication from 'expo-apple-authentication';
import Constants from 'expo-constants';
import * as Crypto from 'expo-crypto';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, Text, View } from 'react-native';

import { AccountDeletedNotice } from '@/components/AccountDeletedNotice';
import { Centered } from '@/components/Centered';
import { GoogleSignInButton } from '@/components/GoogleSignInButton';
import { Banner, BannerText } from '@/components/ui/Banner';
import {
  APPLE_SIGN_IN_COPY,
  appleSignInAvailable,
  appleSignInEnabledInBuild,
  isAppleExchangeInFlight,
  signInWithApple,
  type AppleSignInOutcome,
} from '@/lib/appleSignIn';
import { useSession } from '@/lib/auth';
import { signInWithGoogleNative, signInWithGoogleWeb, type SignInOutcome } from '@/lib/oauth';
import { setDisplayNameIfEmpty } from '@/lib/profile';
import { supabase } from '@/lib/supabase';
import { layout, opacity, space, TOUCH_TARGET, type, useTheme } from '@/lib/theme';
import { rememberDisplayNameWrite } from '@/lib/useDisplayNameStatus';

function startGoogleSignIn(): Promise<SignInOutcome> {
  if (Platform.OS === 'web') {
    return signInWithGoogleWeb(supabase.auth, window.location.origin);
  }
  return signInWithGoogleNative({
    auth: supabase.auth,
    redirectTo: Linking.createURL('/auth/callback'),
    openAuthSession: (url, redirectUrl) => WebBrowser.openAuthSessionAsync(url, redirectUrl),
  });
}

/** Sign in with Apple (ADR 0028), iOS only: the button isn't shown anywhere else. */
function startAppleSignIn(onLateResult: (outcome: SignInOutcome) => void): Promise<AppleSignInOutcome> {
  return signInWithApple({
    signInAsync: (options) => AppleAuthentication.signInAsync(options),
    randomBytes: (count) => Crypto.getRandomBytes(count),
    sha256Hex: (data) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, data),
    auth: supabase.auth,
    setDisplayNameIfEmpty,
    onNameWrite: rememberDisplayNameWrite,
    onLateResult,
  });
}

type Pending = 'google' | 'apple' | null;

export default function SignInScreen() {
  const { oauthError } = useSession();
  const { colors, scheme } = useTheme();
  // One sign-in at a time. The ref stops a second tap in the same tick; the state drives the UI.
  const [pending, setPending] = useState<Pending>(null);
  const pendingRef = useRef<Pending>(null);
  const [error, setError] = useState<string | null>(oauthError);
  const [appleAvailable, setAppleAvailable] = useState(false);
  // An Apple exchange that passed its time limit is still running (review R3): Apple stays blocked
  // until its late answer. Starts true if one is still running from an earlier visit to this screen.
  const [appleLate, setAppleLate] = useState(isAppleExchangeInFlight);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    // Off in a free Personal Team build (APPLE_PERSONAL_TEAM=1, review R1), where there's no entitlement.
    const enabledInBuild = appleSignInEnabledInBuild(Constants.expoConfig?.extra);
    void appleSignInAvailable(Platform.OS, AppleAuthentication.isAvailableAsync, enabledInBuild).then((ok) => {
      if (mounted.current) setAppleAvailable(ok);
    });
    return () => {
      mounted.current = false;
    };
  }, []);

  function begin(which: Exclude<Pending, null>): boolean {
    if (pendingRef.current !== null) return false;
    pendingRef.current = which;
    setPending(which);
    setError(null);
    return true;
  }

  function end() {
    pendingRef.current = null;
    if (mounted.current) setPending(null);
  }

  async function onGooglePress() {
    if (!begin('google')) return;
    const outcome = await startGoogleSignIn();
    // 'redirecting' (web) leaves the page; 'signed-in' is picked up by the auth listener.
    if (outcome.status === 'redirecting') return;
    if (mounted.current) {
      if (outcome.status === 'error') setError(outcome.message);
      if (outcome.status === 'cancelled') setError('Sign-in was cancelled.');
    }
    end();
  }

  /** The late answer of an exchange that passed its time limit. The session itself arrives through the auth listener. */
  function onAppleLateResult(outcome: SignInOutcome) {
    if (!mounted.current) return;
    setAppleLate(false);
    if (outcome.status === 'signed-in') setError(null);
    else if (outcome.status === 'error') setError(outcome.message);
  }

  async function onApplePress() {
    if (appleLate || !begin('apple')) return;
    if (Platform.OS !== 'web') AccessibilityInfo.announceForAccessibility(APPLE_SIGN_IN_COPY.signingIn);
    const outcome = await startAppleSignIn(onAppleLateResult);
    // Cancelling Apple's sheet is silent. 'signed-in' is picked up by the auth listener.
    if (mounted.current) {
      if (outcome.status === 'error') setError(outcome.message);
      if (outcome.status === 'pending') {
        setAppleLate(true);
        setError(outcome.message);
      }
    }
    end();
  }

  const appleBlocked = pending !== null || appleLate;

  return (
    <Centered>
      <View style={styles.column}>
        <View style={styles.intro}>
          <Text accessibilityRole="header" style={[type.display, styles.center, { color: colors.text }]}>
            SplitIt
          </Text>
          <Text style={[type.body, styles.center, { color: colors.textMuted }]}>Sign in to split a bill.</Text>
        </View>
        {/* After deleting an account (delete account C-S1 / C-S2): once, until dismissed. */}
        <AccountDeletedNotice />
        <View style={styles.buttons}>
          {appleAvailable ? (
            // Apple's own button (HIG), above Google and the same size. Its look can't be restyled, so
            // while it's blocked the wrapper dims it, blocks touches and reports it disabled.
            <View
              pointerEvents={appleBlocked ? 'none' : 'auto'}
              style={appleBlocked ? styles.dimmed : undefined}
              accessibilityState={{ disabled: appleBlocked }}
              aria-disabled={appleBlocked || undefined}
            >
              <AppleAuthentication.AppleAuthenticationButton
                buttonType={AppleAuthentication.AppleAuthenticationButtonType.CONTINUE}
                buttonStyle={
                  scheme === 'dark'
                    ? AppleAuthentication.AppleAuthenticationButtonStyle.WHITE
                    : AppleAuthentication.AppleAuthenticationButtonStyle.BLACK
                }
                cornerRadius={TOUCH_TARGET / 2}
                style={styles.apple}
                accessibilityLabel={APPLE_SIGN_IN_COPY.button}
                accessibilityState={{ disabled: appleBlocked }}
                onPress={() => void onApplePress()}
              />
            </View>
          ) : null}
          <GoogleSignInButton
            label={pending === 'google' ? 'Opening Google…' : 'Continue with Google'}
            busy={pending === 'google'}
            disabled={pending === 'apple'}
            onPress={() => void onGooglePress()}
          />
        </View>
        {pending === 'apple' ? (
          // A polite live region (web: aria-live); iOS also gets the announcement when the tap lands.
          <Text
            accessibilityLiveRegion="polite"
            aria-live="polite"
            role="status"
            style={[type.body, styles.center, { color: colors.textMuted }]}
          >
            {APPLE_SIGN_IN_COPY.signingIn}
          </Text>
        ) : null}
        {error ? (
          <Banner tone="error" alert>
            <BannerText>{error}</BannerText>
          </Banner>
        ) : null}
      </View>
    </Centered>
  );
}

const styles = StyleSheet.create({
  column: { width: '100%', maxWidth: layout.message, gap: space.xl },
  intro: { gap: space.xs },
  buttons: { gap: space.md },
  center: { textAlign: 'center' },
  // The Google button's height (its 44-pt touch target) and full width; corners match its pill.
  apple: { alignSelf: 'stretch', height: TOUCH_TARGET },
  dimmed: { opacity: opacity.disabled },
});
