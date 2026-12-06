import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '../lib/auth';
import { DEFAULT_SERVER, getServer, normalizeServer } from '../lib/api';
import { Button, C, Card, ErrorText, Field, Muted } from '../components/ui';

export default function SignIn() {
  const { signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [server, setServer] = useState(getServer() || DEFAULT_SERVER);
  const [showServer, setShowServer] = useState(!(getServer() || DEFAULT_SERVER));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { setServer(getServer() || DEFAULT_SERVER); }, []);

  const submit = async () => {
    const url = normalizeServer(server);
    if (!url) { setShowServer(true); setError('Enter your company server address'); return; }
    setBusy(true);
    setError('');
    try {
      await signIn(url, email.trim(), password);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: C.bg }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ padding: 20, flexGrow: 1, justifyContent: 'center' }} keyboardShouldPersistTaps="handled">
          <View style={{ alignItems: 'center', marginBottom: 24 }}>
            <View style={{ width: 64, height: 64, borderRadius: 16, backgroundColor: C.primary, alignItems: 'center', justifyContent: 'center', marginBottom: 12 }}>
              <Text style={{ color: '#fff', fontSize: 28, fontWeight: '800' }}>M</Text>
            </View>
            <Text style={{ fontSize: 24, fontWeight: '800', color: C.text }}>MysticMap Expenses</Text>
            <Muted style={{ marginTop: 4 }}>Sign in to submit and approve expenses</Muted>
          </View>
          <Card>
            <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" textContentType="username" />
            <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="password" textContentType="password" onSubmitEditing={submit} returnKeyType="go" />
            {showServer ? (
              <Field label="Server address" hint="The web address of your MysticMap Expenses server" value={server} onChangeText={setServer}
                autoCapitalize="none" autoCorrect={false} keyboardType="url" placeholder="https://mysticmap-expenses.onrender.com" />
            ) : null}
            <ErrorText>{error}</ErrorText>
            <Button title="Sign in" onPress={submit} busy={busy} disabled={!email || !password} />
            {!showServer ? (
              <Pressable onPress={() => setShowServer(true)} style={{ marginTop: 14, alignItems: 'center' }}>
                <Muted>Server: {server.replace(/^https?:\/\//, '')} · Change</Muted>
              </Pressable>
            ) : null}
          </Card>
          <Muted style={{ textAlign: 'center' }}>Ask your admin for an account. The first sign-in after a quiet spell can take up to a minute while the free server wakes up.</Muted>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
