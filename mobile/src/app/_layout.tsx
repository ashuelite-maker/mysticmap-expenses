import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AuthProvider, useAuth } from '../lib/auth';
import { Button, C, Center, Muted } from '../components/ui';

function RootStack() {
  const { loading, user, startupError, retry, signOut } = useAuth();
  if (loading) {
    return (
      <Center>
        <ActivityIndicator size="large" color={C.primary} />
        <Muted style={{ marginTop: 12 }}>Connecting…</Muted>
      </Center>
    );
  }
  if (startupError && !user) {
    return (
      <Center>
        <Text style={{ fontSize: 18, fontWeight: '700', marginBottom: 8 }}>Can't reach the server</Text>
        <Muted style={{ textAlign: 'center', marginBottom: 20 }}>{startupError}</Muted>
        <Button title="Try again" onPress={retry} style={{ alignSelf: 'stretch' }} />
        <Button title="Sign out" kind="secondary" onPress={async () => { await signOut(); retry(); }} style={{ alignSelf: 'stretch', marginTop: 10 }} />
      </Center>
    );
  }
  const signedIn = !!user;
  return (
    <Stack screenOptions={{ headerTintColor: C.primary, headerTitleStyle: { color: C.text }, contentStyle: { backgroundColor: C.bg } }}>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="sign-in" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="expense/new" options={{ title: 'New expense', presentation: 'modal' }} />
        <Stack.Screen name="expense/[id]/index" options={{ title: 'Expense' }} />
        <Stack.Screen name="expense/[id]/edit" options={{ title: 'Edit expense' }} />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AuthProvider>
        <StatusBar style="dark" />
        <RootStack />
      </AuthProvider>
    </SafeAreaProvider>
  );
}
