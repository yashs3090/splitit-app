// The global stand-in for lib/useDisplayNameStatus (Sign in with Apple, ADR 0028): every router suite
// runs as a user whose profile already has a display name, so the "What should friends call you?"
// step never shows and no display_name read joins the query logs those suites assert on.
// test-utils/jestSetup.ts installs it; the step's own tests call jest.unmock('@/lib/useDisplayNameStatus').

/** The display name the stand-in reports for any signed-in user. */
export const NAMED_TEST_DISPLAY_NAME = 'Test User';

export function namedDisplayNameStatus(): typeof import('@/lib/useDisplayNameStatus') {
  const actual = jest.requireActual<typeof import('@/lib/useDisplayNameStatus')>('@/lib/useDisplayNameStatus');
  const noop = () => {};
  return {
    ...actual,
    useDisplayNameStatus: (userId: string | null) =>
      userId === null
        ? { status: 'idle', markNamed: noop, markSkipped: noop }
        : { status: 'ready', displayName: NAMED_TEST_DISPLAY_NAME, skipped: false, markNamed: noop, markSkipped: noop },
  };
}
