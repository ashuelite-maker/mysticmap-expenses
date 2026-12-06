import { useEffect, useState } from 'react';
import { ActivityIndicator } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { api, type ExpenseDetail } from '../../../lib/api';
import { ExpenseForm } from '../../../components/ExpenseForm';
import { C, Center, ErrorText } from '../../../components/ui';

export default function EditExpense() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [data, setData] = useState<ExpenseDetail | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api<ExpenseDetail>(`/expenses/${id}`).then(setData, (e) => setError(e.message));
  }, [id]);

  if (error) return <Center><ErrorText>{error}</ErrorText></Center>;
  if (!data) return <Center><ActivityIndicator color={C.primary} /></Center>;
  if (!data.can_edit) return <Center><ErrorText>Submitted expenses cannot be edited.</ErrorText></Center>;
  return <ExpenseForm existing={data.expense} existingReceipts={data.receipts} onSaved={() => router.back()} />;
}
