import { router } from 'expo-router';
import { ExpenseForm } from '../../components/ExpenseForm';

export default function NewExpense() {
  return <ExpenseForm onSaved={(e) => router.replace(`/expense/${e.id}`)} />;
}
