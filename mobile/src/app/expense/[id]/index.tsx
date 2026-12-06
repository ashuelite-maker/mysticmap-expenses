import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, Stack, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { api, authHeaders, receiptUrl, type ApprovalStep, type ExpenseDetail } from '../../../lib/api';
import { useAuth } from '../../../lib/auth';
import { openReceipt } from '../../../lib/receipts';
import { ACTION_LABEL, approverLabel, dateLabel, dateTimeLabel, money } from '../../../lib/format';
import { Button, C, Card, Center, ErrorText, Field, Muted, SectionTitle, StatusPill } from '../../../components/ui';

export default function ExpenseScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { user, refreshMeta } = useAuth();
  const [data, setData] = useState<ExpenseDetail | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [comment, setComment] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setData(await api<ExpenseDetail>(`/expenses/${id}`));
      setError('');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [id]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const act = async (key: string, path: string, body?: object, after?: () => void) => {
    setBusy(key);
    try {
      await api(`/expenses/${id}${path}`, { method: path ? 'POST' : 'DELETE', body: body ?? {} });
      refreshMeta().catch(() => {});
      if (after) after(); else await load();
    } catch (e: any) {
      Alert.alert('Something went wrong', e.message);
    } finally {
      setBusy(null);
    }
  };

  const decide = (decision: 'approve' | 'reject') => {
    if (decision === 'reject' && !comment.trim()) { Alert.alert('Reason needed', 'Add a comment saying why you are rejecting it.'); return; }
    act(decision, '/decision', { decision, comment }, () => { setComment(''); load(); });
  };

  const confirmDelete = () => Alert.alert('Delete this expense?', 'This cannot be undone.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => act('delete', '', undefined, () => router.back()) },
  ]);

  const markPaid = () => Alert.alert('Mark as paid?', `Pay ${money(data?.expense.base_amount, data?.expense.base_currency ?? 'INR')} to ${data?.expense.employee}.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Mark as paid', onPress: () => act('paid', '/paid', {}) },
  ]);

  if (error && !data) return <Center><ErrorText>{error}</ErrorText><Button title="Try again" onPress={load} /></Center>;
  if (!data) return <Center><ActivityIndicator color={C.primary} /></Center>;

  const { expense: e, receipts, chain, history } = data;
  const mine = e.user_id === user?.id;

  const row = (k: string, v: string | null | undefined) => (
    <View style={st.kv}>
      <Muted>{k}</Muted>
      <Text style={st.kvValue}>{v || '—'}</Text>
    </View>
  );

  return (
    <ScrollView style={{ backgroundColor: C.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: e.title }} />
      <Card>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <View style={{ flex: 1, paddingRight: 8 }}>
            <Text style={st.title}>{e.title}</Text>
            <Muted>{e.employee}{e.department ? ` · ${e.department}` : ''}</Muted>
          </View>
          <StatusPill status={e.status} />
        </View>
        <Text style={st.amount}>{money(e.base_amount, e.base_currency)}</Text>
        {e.currency !== e.base_currency ? <Muted>{money(e.amount, e.currency)} at {e.exchange_rate} {e.base_currency}/{e.currency}</Muted> : null}
        <View style={{ height: 10 }} />
        {row('Date on bill', dateLabel(e.expense_date))}
        {row('Category', e.category)}
        {row('Merchant', e.merchant)}
        {row('Submitted', e.submitted_at ? dateTimeLabel(e.submitted_at) : null)}
        {e.paid_at ? row('Paid', dateTimeLabel(e.paid_at)) : null}
        {e.notes ? <View style={{ marginTop: 8 }}><Muted>Notes</Muted><Text style={{ color: C.text, marginTop: 2 }}>{e.notes}</Text></View> : null}
      </Card>

      <Card>
        <SectionTitle>Receipts ({receipts.length})</SectionTitle>
        {receipts.length === 0 ? <Muted>No receipts attached.</Muted> : null}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          {receipts.map((r) => (
            <Pressable key={r.id} onPress={() => openReceipt(r)} style={st.thumb} accessibilityLabel={`Open ${r.original_name ?? 'receipt'}`}>
              {r.mime === 'application/pdf' ? (
                <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 6 }}>
                  <Ionicons name="document-text-outline" size={34} color={C.muted} />
                  <Text numberOfLines={2} style={{ fontSize: 11, color: C.muted, textAlign: 'center' }}>{r.original_name ?? 'PDF'}</Text>
                </View>
              ) : (
                <Image source={{ uri: receiptUrl(r.id), headers: authHeaders() }} style={{ flex: 1, borderRadius: 10 }} resizeMode="cover" />
              )}
            </Pressable>
          ))}
        </View>
        {receipts.length ? <Muted style={{ marginTop: 8 }}>Tap a receipt to open, save or share it.</Muted> : null}
      </Card>

      {data.can_decide ? (
        <Card style={{ borderColor: C.primary }}>
          <SectionTitle>Your decision</SectionTitle>
          <Field label="Comment" hint="Optional when approving, required when rejecting" value={comment} onChangeText={setComment} multiline maxLength={1000} />
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <Button title="Reject" kind="danger" onPress={() => decide('reject')} busy={busy === 'reject'} disabled={!!busy} style={{ flex: 1 }} />
            <Button title="Approve" kind="success" onPress={() => decide('approve')} busy={busy === 'approve'} disabled={!!busy} style={{ flex: 1 }} />
          </View>
        </Card>
      ) : null}

      {chain.length ? (
        <Card>
          <SectionTitle>Approval steps{e.rule_name ? ` · ${e.rule_name}` : ''}</SectionTitle>
          {chain.map((s) => <StepRow key={s.id} s={s} />)}
        </Card>
      ) : null}

      <View style={{ gap: 10, marginBottom: 14 }}>
        {data.can_edit ? (
          <>
            <Button title="Submit for approval" onPress={() => act('submit', '/submit')} busy={busy === 'submit'} disabled={!!busy || receipts.length === 0} />
            {receipts.length === 0 ? <Muted style={{ textAlign: 'center' }}>Attach a receipt (Edit) before submitting.</Muted> : null}
            <Button title="Edit" kind="secondary" onPress={() => router.push(`/expense/${e.id}/edit`)} disabled={!!busy} />
            <Button title="Delete" kind="secondary" onPress={confirmDelete} busy={busy === 'delete'} disabled={!!busy} />
          </>
        ) : null}
        {mine && e.status === 'pending' ? (
          <Button title="Withdraw to edit" kind="secondary" onPress={() => act('withdraw', '/withdraw')} busy={busy === 'withdraw'} disabled={!!busy} />
        ) : null}
        {data.can_mark_paid ? <Button title="Mark as paid" onPress={markPaid} busy={busy === 'paid'} disabled={!!busy} /> : null}
      </View>

      <Card>
        <SectionTitle>History</SectionTitle>
        {history.map((h) => (
          <View key={h.id} style={{ paddingVertical: 6 }}>
            <Text style={{ color: C.text }}>
              <Text style={{ fontWeight: '600' }}>{ACTION_LABEL[h.action] ?? h.action}</Text>
              {h.user_name ? ` by ${h.user_name}` : ''}
            </Text>
            <Muted>{dateTimeLabel(h.created_at)}{h.detail ? ` · ${h.detail}` : ''}</Muted>
          </View>
        ))}
      </Card>
    </ScrollView>
  );
}

const STEP_ICON: Record<ApprovalStep['status'], { name: any; color: string; label: string }> = {
  approved: { name: 'checkmark-circle', color: C.success, label: 'Approved' },
  rejected: { name: 'close-circle', color: C.danger, label: 'Rejected' },
  pending: { name: 'time', color: '#B45309', label: 'Waiting' },
  waiting: { name: 'ellipse-outline', color: C.muted, label: 'Later step' },
  skipped: { name: 'remove-circle-outline', color: C.muted, label: 'Skipped' },
};

function StepRow({ s }: { s: ApprovalStep }) {
  const ic = STEP_ICON[s.status];
  return (
    <View style={{ flexDirection: 'row', paddingVertical: 8, gap: 10 }}>
      <Ionicons name={ic.name} size={22} color={ic.color} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: C.text, fontWeight: '600' }}>{s.step_order}. {approverLabel(s)}</Text>
        <Muted>
          {ic.label}
          {s.acted_by_name ? ` by ${s.acted_by_name}` : ''}
          {s.acted_at ? ` · ${dateTimeLabel(s.acted_at)}` : ''}
        </Muted>
        {s.comment ? <Text style={{ color: C.text, marginTop: 2 }}>“{s.comment}”</Text> : null}
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  title: { fontSize: 20, fontWeight: '800', color: C.text },
  amount: { fontSize: 28, fontWeight: '800', color: C.primary, marginTop: 12 },
  kv: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 5 },
  kvValue: { color: C.text, fontWeight: '500', flexShrink: 1, textAlign: 'right', marginLeft: 12 },
  thumb: { width: 96, height: 120, borderRadius: 10, borderWidth: 1, borderColor: C.border, backgroundColor: '#fff' },
});
