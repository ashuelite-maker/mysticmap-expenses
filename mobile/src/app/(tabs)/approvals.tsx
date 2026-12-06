import { useCallback, useState } from 'react';
import { FlatList, RefreshControl, View } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { api, type Expense } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { dateTimeLabel } from '../../lib/format';
import { ExpenseRow } from '../../components/ExpenseRow';
import { C, Chips, ErrorText, Muted } from '../../components/ui';

type Tab = 'waiting' | 'history';

export default function Approvals() {
  const { refreshMeta } = useAuth();
  const [tab, setTab] = useState<Tab>('waiting');
  const [items, setItems] = useState<Expense[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const r = await api<{ expenses: Expense[] }>(tab === 'waiting' ? '/approvals' : '/approvals/history');
      setItems(r.expenses);
      refreshMeta().catch(() => {});
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [tab, refreshMeta]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const extra = (e: Expense) => {
    if (tab === 'history') return `You ${e.my_decision} · ${dateTimeLabel(e.my_acted_at)}`;
    return e.step_total ? `Step ${(e.step_done ?? 0) + 1} of ${e.step_total} · ${e.rule_name ?? 'Default route'}` : undefined;
  };

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <FlatList
        data={items}
        keyExtractor={(e) => `${e.id}-${e.my_acted_at ?? ''}`}
        renderItem={({ item }) => <ExpenseRow e={item} showEmployee extra={extra(item)} />}
        ListHeaderComponent={
          <View style={{ padding: 16 }}>
            <Chips<Tab> options={[{ value: 'waiting', label: 'Waiting for me' }, { value: 'history', label: 'My decisions' }]} value={tab} onChange={setTab} />
            <View style={{ height: 8 }} />
            <ErrorText>{error}</ErrorText>
          </View>
        }
        ListEmptyComponent={!loading ? (
          <Muted style={{ textAlign: 'center', padding: 32 }}>{tab === 'waiting' ? 'Nothing is waiting for your approval.' : 'You have not decided on any expenses yet.'}</Muted>
        ) : undefined}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}
      />
    </View>
  );
}
