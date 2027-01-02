import React, { useEffect, useLayoutEffect } from 'react';
import { View, Text, Platform, StyleSheet, AppState, Alert, Animated, Easing } from 'react-native';
import { Slot, useRootNavigationState, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { ClerkProvider, ClerkLoaded, ClerkLoading, useAuth, useUser } from '@clerk/expo';
import { QueryClientProvider } from '@tanstack/react-query';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { API_CONFIG_ERROR } from '@/config/api';
import { tokenCache } from '@/lib/tokenCache';
import { queryClient } from '@/api/queryClient';
import { ThemeProvider, useActiveTheme } from '@/stores/theme';
import { useOfflineSync } from '@/hooks/useOfflineSync';
import { analytics } from '@/services/analytics/AnalyticsService';
import {
  setupNotifications,
  unregisterNotifications,
  onNotificationAction,
  markConversationRead,
} from '@/services/NotificationService';
import { getMarkReadSenderId, resolveNotificationRoute } from '@/lib/notificationRouting';
import { parseDeepLink, routeToExpoPath } from '@/lib/deepLinking';
import { useBiometric } from '@/hooks/useBiometric';
import { GlassButton } from '@/components/ui/GlassButton';
import { setQueueOwner } from '@/stores/offlineQueue';
import { setDraftOwner } from '@/services/DraftService';

const PUBLISHABLE_KEY = process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY ?? '';
// Keep the native splash visible until Clerk has loaded and the app tree is ready.
void SplashScreen.preventAutoHideAsync().catch(() => undefined);

// ── Setup screen (shown when Clerk or the API is not configured) ──
function SetupScreen({ variable, hint }: { variable: string; hint: string }) {
  useEffect(() => {
    void SplashScreen.hideAsync();
  }, []);

  return (
    <View style={styles.setup}>
      <Text style={styles.setupEmoji}>◇</Text>
      <Text style={styles.setupTitle}>Kri8 Mobile</Text>
      <Text style={styles.setupSubtitle}>Finish connecting your workspace</Text>
      <View style={styles.setupCard}>
        <Text style={styles.setupCode}>{variable}</Text>
        <Text style={styles.setupHint}>{hint}</Text>
      </View>
    </View>
  );
}

function BrandLoader() {
  const opacity = React.useRef(new Animated.Value(0)).current;
  const scale = React.useRef(new Animated.Value(0.94)).current;
  const ringScale = React.useRef(new Animated.Value(0.86)).current;

  useEffect(() => {
    void SplashScreen.hideAsync();

    const entrance = Animated.parallel([
      Animated.timing(opacity, {
        toValue: 1,
        duration: 420,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: Platform.OS !== 'web',
      }),
      Animated.spring(scale, {
        toValue: 1,
        damping: 16,
        stiffness: 120,
        mass: 0.8,
        useNativeDriver: Platform.OS !== 'web',
      }),
      Animated.timing(ringScale, {
        toValue: 1,
        duration: 650,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: Platform.OS !== 'web',
      }),
    ]);
    entrance.start();

    const breathe = Animated.loop(
      Animated.sequence([
        Animated.timing(ringScale, {
          toValue: 1.08,
          duration: 1600,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: Platform.OS !== 'web',
        }),
        Animated.timing(ringScale, {
          toValue: 1,
          duration: 1600,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: Platform.OS !== 'web',
        }),
      ]),
    );
    breathe.start();

    return () => {
      entrance.stop();
      breathe.stop();
    };
  }, [opacity, ringScale, scale]);

  return (
    <View style={styles.loading} accessibilityLabel="Loading Kri8">
      <Animated.View style={[styles.loadingRing, { opacity: opacity.interpolate({ inputRange: [0, 1], outputRange: [0, 0.22] }), transform: [{ scale: ringScale }] }]} />
      <Animated.View style={[styles.loadingBadge, { opacity, transform: [{ scale }] }]}>
        <Text style={styles.loadingWordmark}>kri8</Text>
      </Animated.View>
    </View>
  );
}

// ── Auth guard — redirects based on sign-in state ─────────────
function AuthGuard() {
  const { isSignedIn, isLoaded, getToken, signOut } = useAuth();
  const { user } = useUser();
  const router = useRouter();
  const segments = useSegments();

  const secureSignOut = async () => {
    const authToken = await getToken();
    if (authToken) await unregisterNotifications(authToken);
    await signOut();
  };

  // Select account-scoped local storage in a layout effect. This runs before
  // passive sync effects and avoids mutating module state during render.
  const activeUserId = isSignedIn && user ? user.id : null;
  useLayoutEffect(() => {
    setQueueOwner(activeUserId);
    setDraftOwner(activeUserId);
  }, [activeUserId]);

  // Start offline sync engine.
  useOfflineSync();

  // Never reuse another account's in-memory query cache on a shared device.
  const previousUserId = React.useRef<string | null>(null);
  useLayoutEffect(() => {
    const currentUserId = isSignedIn && user ? user.id : null;
    if (previousUserId.current !== currentUserId) {
      queryClient.clear();
      previousUserId.current = currentUserId;
    }
  }, [isSignedIn, user?.id]);

  // ── Analytics identity ──────────────────────────────────────
  useEffect(() => {
    if (isSignedIn && user) {
      analytics.identify(String(user.id), {
        name: user.fullName ?? '',
        email: user.primaryEmailAddress?.emailAddress ?? '',
      });
    } else if (isSignedIn === false) {
      analytics.reset();

    }
  }, [isSignedIn, user]);

  // ── Push notifications setup ────────────────────────────────
  useEffect(() => {
    if (!isSignedIn || !user) return;

    // Fire-and-forget — non-fatal if push token registration fails
    void (async () => {
      try {
        const token = await getToken();
        if (!token) return;
        await setupNotifications(token);
      } catch {
        // Notification permissions and device token registration are optional.
        // Never block the authenticated app if the device cannot register.
      }
    })();
  }, [isSignedIn, user, getToken]);

  // ── Notification action routing ─────────────────────────────
  // Hold the destination until the user is signed in and the app is unlocked;
  // NotificationNavigator consumes it from inside the lock gate.
  const [pendingRoute, setPendingRoute] = React.useState<string | null>(null);
  const clearPendingRoute = React.useCallback(() => setPendingRoute(null), []);
  const getTokenRef = React.useRef(getToken);
  useLayoutEffect(() => {
    getTokenRef.current = getToken;
  });

  useEffect(() => {
    return onNotificationAction((action, data) => {
      const senderId = getMarkReadSenderId(action, data);
      if (senderId) {
        void (async () => {
          try {
            const token = await getTokenRef.current();
            if (!token) return;
            await markConversationRead(token, senderId);
            await queryClient.invalidateQueries({ queryKey: ['social'] });
          } catch {
            // Best effort: the messages stay unread and can be opened normally.
          }
        })();
        return;
      }

      const route = resolveNotificationRoute(action, data, (url) => {
        const deepLink = parseDeepLink(url);
        return deepLink ? routeToExpoPath(deepLink) : null;
      });
      if (!route) return;
      setPendingRoute(route);
      if (data.deepLink) analytics.track('deep_link_opened', { source: 'notification' });
    });
  }, []);

  // ── Auth redirect ───────────────────────────────────────────
  useEffect(() => {
    if (!isLoaded) return;
    const inAuthGroup = segments[0] === '(auth)';
    if (!isSignedIn && !inAuthGroup) {
      router.replace('/(auth)/sign-in');
    } else if (isSignedIn && inAuthGroup) {
      router.replace('/(tabs)');
    }
  }, [isSignedIn, isLoaded, segments, router]);

  return (
    <AppLockGate isSignedIn={isSignedIn} signOut={secureSignOut}>
      <Slot />
      <NotificationNavigator
        route={isSignedIn ? pendingRoute : null}
        onNavigated={clearPendingRoute}
      />
    </AppLockGate>
  );
}

/**
 * Opens the screen for a tapped notification. Rendered inside AppLockGate so a
 * locked app never navigates to private content, and waits for the navigator to
 * mount so a tap that cold-starts the app is not lost.
 */
function NotificationNavigator({
  route,
  onNavigated,
}: {
  route: string | null;
  onNavigated: () => void;
}) {
  const router = useRouter();
  const segments = useSegments();
  const isNavigationReady = Boolean(useRootNavigationState()?.key);
  const isInTabs = segments[0] === '(tabs)';

  useEffect(() => {
    if (!route || !isNavigationReady || !isInTabs) return;
    router.push(route as never);
    onNavigated();
  }, [route, isNavigationReady, isInTabs, router, onNavigated]);

  return null;
}

function AppLockGate({
  isSignedIn,
  signOut,
  children,
}: {
  isSignedIn: boolean | undefined;
  signOut: () => Promise<void>;
  children: React.ReactNode;
}) {
  const theme = useActiveTheme();
  const { isAvailable, isEnabled, authenticate, isChecking } = useBiometric();
  const [isLocked, setIsLocked] = React.useState(false);
  const [message, setMessage] = React.useState('');
  const [hasResolvedInitialLockCheck, setHasResolvedInitialLockCheck] = React.useState(false);
  const appState = React.useRef(AppState.currentState);

  // Resolve the biometric preference before mounting private app content.
  // This also locks on a cold launch, not only after returning from background.
  React.useEffect(() => {
    if (isChecking) return;
    if (isSignedIn && isEnabled && isAvailable) {
      setMessage('');
      setIsLocked(true);
    }
    setHasResolvedInitialLockCheck(true);
  }, [isChecking, isSignedIn, isEnabled, isAvailable]);

  React.useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      const wasBackgrounded =
        appState.current === 'background' || appState.current === 'inactive';
      appState.current = nextState;
      if (wasBackgrounded && nextState === 'active' && isSignedIn && isEnabled && isAvailable) {
        setMessage('');
        setIsLocked(true);
      }
    });
    return () => subscription.remove();
  }, [isAvailable, isEnabled, isSignedIn]);

  React.useEffect(() => {
    if (!isLocked || !isSignedIn || !isEnabled || !isAvailable) {
      if (!isEnabled || !isAvailable) setIsLocked(false);
      return;
    }
    void authenticate('Unlock Kri8').then((result) => {
      if (result.success) {
        setMessage('');
        setIsLocked(false);
      } else {
        setMessage(
          result.error === 'user_cancel' ? 'Unlock was cancelled.' : 'We could not verify your identity.',
        );
      }
    });
  }, [authenticate, isAvailable, isEnabled, isLocked, isSignedIn]);

  if (isSignedIn && (!hasResolvedInitialLockCheck || isChecking)) {
    return (
      <View style={[styles.lockScreen, { backgroundColor: theme.bg }]}>
        <Text style={[styles.lockTitle, { color: theme.text }]}>Securing Kri8</Text>
        <Text style={[styles.lockMessage, { color: theme.textMuted }]}>
          Checking your device security…
        </Text>
      </View>
    );
  }

  if (!isLocked || !isSignedIn) return <>{children}</>;

  return (
    <View style={[styles.lockScreen, { backgroundColor: theme.bg }]}>
      <Text style={[styles.lockIcon, { color: theme.accent }]}>◆</Text>
      <Text style={[styles.lockTitle, { color: theme.text }]}>Kri8 is locked</Text>
      <Text style={[styles.lockMessage, { color: theme.textMuted }]}>
        {message || 'Authenticate to continue.'}
      </Text>
      <GlassButton
        fullWidth
        onPress={() => {
          setMessage('');
          void authenticate('Unlock Kri8').then((result) => {
            if (result.success) setIsLocked(false);
            else setMessage('Unlock was cancelled or unsuccessful.');
          });
        }}
      >
        Try again
      </GlassButton>
      <GlassButton
        fullWidth
        variant="secondary"
        onPress={() => {
          Alert.alert(
            'Use account sign-in instead?',
            'You will sign out and can unlock Kri8 with your account credentials.',
            [
              { text: 'Cancel', style: 'cancel' },
              {
                text: 'Sign out',
                style: 'destructive',
                onPress: () => void signOut(),
              },
            ],
          );
        }}
      >
        Use account sign-in instead
      </GlassButton>
    </View>
  );
}

// ── Status bar that follows the active theme ──────────────────
function ThemedStatusBar() {
  const theme = useActiveTheme();
  return <StatusBar style={theme.statusBar === 'dark-content' ? 'dark' : 'light'} />;
}

function ReadyApp() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <ThemedStatusBar />
        <AuthGuard />
      </ThemeProvider>
    </QueryClientProvider>
  );
}

// ── Root layout ───────────────────────────────────────────────
export default function RootLayout() {
  if (!PUBLISHABLE_KEY) {
    return (
      <SetupScreen
        variable="EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY"
        hint="Add your Clerk publishable key (pk_test_…) to the mobile app environment, then restart Metro. The app can still open safely while this setup is incomplete."
      />
    );
  }
  if (API_CONFIG_ERROR) {
    return <SetupScreen variable="EXPO_PUBLIC_API_BASE_URL" hint={API_CONFIG_ERROR} />;
  }

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ClerkProvider tokenCache={tokenCache} publishableKey={PUBLISHABLE_KEY}>
          <ClerkLoading>
            <BrandLoader />
          </ClerkLoading>
          <ClerkLoaded>
            <ReadyApp />
          </ClerkLoaded>
        </ClerkProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  setup: {
    flex: 1,
    backgroundColor: '#0a0a0f',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
    gap: 12,
  },
  loading: {
    flex: 1,
    backgroundColor: '#0D0D1A',
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingRing: {
    position: 'absolute',
    width: 144,
    height: 144,
    borderRadius: 72,
    backgroundColor: '#FFFFFF',
  },
  loadingBadge: {
    width: 128,
    height: 128,
    borderRadius: 64,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#FFFFFF',
    shadowColor: '#FFFFFF',
    shadowOpacity: 0.3,
    shadowRadius: 24,
    shadowOffset: { width: 0, height: 0 },
    elevation: 8,
  },
  loadingWordmark: {
    color: '#1A1F35',
    fontSize: 38,
    fontWeight: '900',
    letterSpacing: -2.2,
  },
  setupEmoji: {
    fontSize: 48,
    marginBottom: 8,
  },
  setupTitle: {
    fontSize: 28,
    fontWeight: '700',
    color: '#ffffff',
    letterSpacing: -0.5,
  },
  setupSubtitle: {
    fontSize: 16,
    color: 'rgba(255,255,255,0.5)',
    marginBottom: 8,
  },
  setupCard: {
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    borderRadius: 16,
    padding: 20,
    width: '100%',
    maxWidth: 480,
    gap: 10,
  },
  setupCode: {
    fontFamily: Platform.OS === 'web' ? 'monospace' : 'Courier',
    fontSize: 13,
    color: '#a78bfa',
    fontWeight: '600',
  },
  setupHint: {
    fontSize: 14,
    color: 'rgba(255,255,255,0.6)',
    lineHeight: 20,
  },
  lockScreen: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 28,
    gap: 14,
  },
  lockIcon: { fontSize: 52, marginBottom: 8 },
  lockTitle: { fontSize: 28, fontWeight: '800' },
  lockMessage: { fontSize: 15, textAlign: 'center', lineHeight: 22, marginBottom: 12 },
});
