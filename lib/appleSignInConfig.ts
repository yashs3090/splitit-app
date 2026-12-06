// Sign in with Apple in the native config (ADR 0028, review R1). Pure logic for app.config.ts, which
// the Expo CLI evaluates in Node: no React Native imports, nothing here ships in the app bundle.
//
// Default ON: app.json has `ios.usesAppleSignIn: true` and the "expo-apple-authentication" plugin,
// which add the `com.apple.developer.applesignin` entitlement. A free Personal Team can't sign that
// entitlement, so APPLE_PERSONAL_TEAM=1 (an opt-out, set only for a free-team build) removes all
// three and sets `extra.appleSignIn = false`; the sign-in screen then hides the Apple button
// (lib/appleSignIn.ts appleSignInEnabledInBuild). Release builds leave it unset.
// Guide: docs/setup/sign-in-with-apple.md.
import type { ExpoConfig } from 'expo/config';

export const PERSONAL_TEAM_VAR = 'APPLE_PERSONAL_TEAM';
export const APPLE_SIGN_IN_PLUGIN = 'expo-apple-authentication';
export const APPLE_SIGN_IN_ENTITLEMENT = 'com.apple.developer.applesignin';

/** True only for "1" or "true" (any case, trimmed). Anything else keeps Sign in with Apple on. */
export function readPersonalTeam(value: string | undefined): boolean {
  const v = value?.trim().toLowerCase() ?? '';
  return v === '1' || v === 'true';
}

function pluginName(entry: NonNullable<ExpoConfig['plugins']>[number]): unknown {
  return Array.isArray(entry) ? entry[0] : entry;
}

/** Unchanged unless `personalTeam`; then Sign in with Apple is taken out of the native build. */
export function withAppleSignInSwitch(config: ExpoConfig, personalTeam: boolean): ExpoConfig {
  if (!personalTeam) return config;
  const ios = { ...(config.ios ?? {}) };
  delete ios.usesAppleSignIn;
  if (ios.entitlements && APPLE_SIGN_IN_ENTITLEMENT in ios.entitlements) {
    const entitlements = { ...ios.entitlements };
    delete entitlements[APPLE_SIGN_IN_ENTITLEMENT];
    ios.entitlements = entitlements;
  }
  return {
    ...config,
    ios,
    plugins: (config.plugins ?? []).filter((p) => pluginName(p) !== APPLE_SIGN_IN_PLUGIN),
    extra: { ...(config.extra ?? {}), appleSignIn: false },
  };
}
