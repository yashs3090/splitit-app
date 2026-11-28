// True while the on-screen keyboard is up (iOS and Android); always false on web, where the
// browser draws the keyboard over the page and React Native gets no keyboard events.
// iOS uses the "will" events so a footer leaves together with the keyboard's own animation;
// Android only sends the "did" events.
import { useEffect, useState } from 'react';
import { Keyboard, Platform } from 'react-native';

export function useKeyboardVisible(): boolean {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const show = Keyboard.addListener(showEvent, () => setVisible(true));
    const hide = Keyboard.addListener(hideEvent, () => setVisible(false));
    return () => {
      // jest-expo's Keyboard mock may return no subscription; the real one always does.
      show?.remove?.();
      hide?.remove?.();
    };
  }, []);
  return visible;
}
