import { useState } from 'react';
import { Alert, Linking, ScrollView, Text, View } from 'react-native';
import { useAuth } from '../../lib/auth';
import { api, getServer } from '../../lib/api';
import { ROLE_LABEL } from '../../lib/format';
import { Button, C, Card, ErrorText, Field, Muted, SectionTitle } from '../../components/ui';

export default function Account() {
  const { user, meta, signOut } = useAuth();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const changePassword = async () => {
    setBusy(true);
    setError('');
    try {
      await api('/me/password', { body: { current, next } });
      setCurrent('');
      setNext('');
      Alert.alert('Password changed');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (!user) return null;
  const row = (k: string, v: string | null) => (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6 }}>
      <Muted>{k}</Muted>
      <Text style={{ color: C.text, fontWeight: '500' }}>{v || '—'}</Text>
    </View>
  );

  return (
    <ScrollView style={{ backgroundColor: C.bg }} contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
      <Card>
        <Text style={{ fontSize: 20, fontWeight: '800', color: C.text }}>{user.name}</Text>
        <Muted style={{ marginBottom: 10 }}>{user.email}</Muted>
        {row('Role', ROLE_LABEL[user.role])}
        {row('Department', user.department)}
        {row('Manager', user.manager)}
        {row('Company', meta?.company_name ?? null)}
        {row('Base currency', meta?.base_currency ?? null)}
      </Card>

      <Card>
        <SectionTitle>Change password</SectionTitle>
        <Field label="Current password" value={current} onChangeText={setCurrent} secureTextEntry />
        <Field label="New password" hint="At least 8 characters" value={next} onChangeText={setNext} secureTextEntry />
        <ErrorText>{error}</ErrorText>
        <Button title="Change password" onPress={changePassword} busy={busy} disabled={!current || next.length < 8} />
      </Card>

      {user.role === 'admin' ? (
        <Card>
          <SectionTitle>Admin settings</SectionTitle>
          <Muted style={{ marginBottom: 12 }}>People, departments, categories, the approval matrix and exchange rates are managed in the web app.</Muted>
          <Button title="Open web admin" kind="secondary" onPress={() => Linking.openURL(getServer())} />
        </Card>
      ) : null}

      <Button title="Sign out" kind="secondary" onPress={signOut} />
      <Muted style={{ textAlign: 'center', marginTop: 16 }}>Server: {getServer().replace(/^https?:\/\//, '')}</Muted>
    </ScrollView>
  );
}
