import { useCallback, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { api, type Expense, type Status } from '../../lib/api';
import { isFinance, useAuth } from '../../lib/auth';
import { money, STATUS } from '../../lib/format';
import { ExpenseRow } from '../../components/ExpenseRow';
import { C, Chips, ErrorText, Muted } from '../../components/ui';

type Filter = 'all' | Status;
type Scope = 'mine' | 'all';

export default function Expenses() {
  const { user, meta, refreshMeta } = useAuth();
  const [items, setItems] = useState<Expense[]>([]);
  const [totals, setTotals] = useState<{ status: Status; n: number; total: number }[]>([]);
  const [filter, setFilter] = useState<Filter>('all');
  const [scope, setScope] = useState<Scope>('mine');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams();
      if (filter !== 'all') qs.set('status', filter);
      if (scope === 'all') qs.set('scope', 'all');
      if (search.trim()) qs.set('q', search.trim());
      const r = await api<{ expenses: Expense[]; totals: typeof totals }>(`/expenses?${qs.toString()}`);
      setItems(r.expenses);
      setTotals(r.totals);
      refreshMeta().catch(() => {});
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [filter, scope, search, refreshMeta]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const base = meta?.base_currency ?? 'INR';
  const sum = (st: Status[]) => totals.filter((t) => st.includes(t.status)).reduce((a, t) => a + Number(t.total), 0);

  const header = (
    <View style={{ padding: 16, gap: 12 }}>
      {isFinance(user) ? (
        <Chips<Scope> options={[{ value: 'mine', label: 'My expenses' }, { value: 'all', label: 'Everyone' }]} value={scope} onChange={setScope} />
      ) : null}
      <View style={st.summary}>
        <View style={{ flex: 1 }}>
          <Muted>Waiting for approval</Muted>
          <Text style={st.sumValue}>{money(sum(['pending']), base)}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Muted>Approved, not paid</Muted>
          <Text style={st.sumValue}>{money(sum(['approved']), base)}</Text>
        </View>
      </View>
      <TextInput style={st.search} placeholder="Search title, merchant or person" placeholderTextColor="#94A3B8" value={search}
        onChangeText={setSearch} onSubmitEditing={load} returnKeyType="search" clearButtonMode="while-editing" />
      <Chips<Filter>
        options={[{ value: 'all', label: 'All' }, ...(Object.keys(STATUS) as Status[]).map((k) => ({ value: k, label: STATUS[k].label }))]}
        value={filter}
        onChange={setFilter}
      />
      <ErrorText>{error}</ErrorText>
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <FlatList
        data={items}
        keyExtractor={(e) => String(e.id)}
        renderItem={({ item }) => <ExpenseRow e={item} showEmployee={scope === 'all'} />}
        ListHeaderComponent={header}
        ListEmptyComponent={!loading ? <Muted style={{ textAlign: 'center', padding: 32 }}>No expenses yet. Tap + to add your first bill.</Muted> : undefined}
        refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}
        contentContainerStyle={{ paddingBottom: 100 }}
      />
      <Pressable accessibilityLabel="New expense" onPress={() => router.push('/expense/new')} style={({ pressed }) => [st.fab, pressed && { opacity: 0.85 }]}>
        <Ionicons name="add" size={30} color="#fff" />
      </Pressable>
    </View>
  );
}

const st = StyleSheet.create({
  summary: { flexDirection: 'row', backgroundColor: C.primarySoft, borderRadius: 14, padding: 14, gap: 12 },
  sumValue: { fontSize: 18, fontWeight: '800', color: C.primary, marginTop: 2 },
  search: { borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, backgroundColor: '#fff' },
  fab: { position: 'absolute', right: 20, bottom: 24, width: 60, height: 60, borderRadius: 30, backgroundColor: C.primary, alignItems: 'center', justifyContent: 'center', elevation: 4, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 6, shadowOffset: { width: 0, height: 3 } },
});
