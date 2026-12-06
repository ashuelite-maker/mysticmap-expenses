import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import type { Expense } from '../lib/api';
import { dateLabel, money } from '../lib/format';
import { C, StatusPill } from './ui';

export function ExpenseRow({ e, showEmployee, extra }: { e: Expense; showEmployee?: boolean; extra?: string }) {
  const sub = [dateLabel(e.expense_date), showEmployee ? e.employee : null, e.category].filter(Boolean).join(' · ');
  return (
    <Pressable onPress={() => router.push(`/expense/${e.id}`)} style={({ pressed }) => [st.row, pressed && { backgroundColor: '#F1F5F9' }]}>
      <View style={{ flex: 1, paddingRight: 12 }}>
        <Text style={st.title} numberOfLines={1}>{e.title}</Text>
        <Text style={st.sub} numberOfLines={1}>{sub}</Text>
        {extra ? <Text style={st.sub}>{extra}</Text> : null}
      </View>
      <View style={{ alignItems: 'flex-end', gap: 4 }}>
        <Text style={st.amount}>{money(e.base_amount, e.base_currency)}</Text>
        {e.currency !== e.base_currency ? <Text style={st.sub}>{money(e.amount, e.currency)}</Text> : null}
        <StatusPill status={e.status} />
      </View>
    </Pressable>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, paddingHorizontal: 16, backgroundColor: C.card, borderBottomWidth: 1, borderBottomColor: C.border },
  title: { fontSize: 16, fontWeight: '600', color: C.text },
  sub: { fontSize: 13, color: C.muted, marginTop: 2 },
  amount: { fontSize: 16, fontWeight: '700', color: C.text },
});
