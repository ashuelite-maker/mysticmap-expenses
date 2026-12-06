import Ionicons from '@expo/vector-icons/Ionicons';
import { Tabs } from 'expo-router';
import { useAuth } from '../../lib/auth';
import { C } from '../../components/ui';

export default function TabLayout() {
  const { meta } = useAuth();
  const pending = meta?.pending_approvals ?? 0;
  return (
    <Tabs screenOptions={{ tabBarActiveTintColor: C.primary, headerTitleStyle: { color: C.text } }}>
      <Tabs.Screen
        name="index"
        options={{ title: 'Expenses', tabBarIcon: ({ color, size }) => <Ionicons name="receipt-outline" size={size} color={color as string} /> }}
      />
      <Tabs.Screen
        name="approvals"
        options={{
          title: 'Approvals',
          tabBarBadge: pending > 0 ? pending : undefined,
          tabBarIcon: ({ color, size }) => <Ionicons name="checkmark-done-outline" size={size} color={color as string} />,
        }}
      />
      <Tabs.Screen
        name="account"
        options={{ title: 'Account', tabBarIcon: ({ color, size }) => <Ionicons name="person-circle-outline" size={size} color={color as string} /> }}
      />
    </Tabs>
  );
}
