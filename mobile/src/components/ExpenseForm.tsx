import { useMemo, useState } from 'react';
import { Alert, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker';
import { api, authHeaders, receiptUrl, type Expense, type Receipt } from '../lib/api';
import { useAuth } from '../lib/auth';
import { dateLabel, fromYmd, money, toYmd } from '../lib/format';
import { Button, C, Card, Chips, ErrorText, Field, Label, Muted, SectionTitle } from './ui';

const MAX_FILES = 5;

interface LocalFile { uri: string; name: string; type: string }

// Phone photos are large: shrink them before upload, like the web app does.
async function shrink(uri: string): Promise<string> {
  try {
    const ctx = ImageManipulator.ImageManipulator.manipulate(uri);
    ctx.resize({ width: 1600, height: null });
    const img = await ctx.renderAsync();
    const out = await img.saveAsync({ format: ImageManipulator.SaveFormat.JPEG, compress: 0.7 });
    return out.uri;
  } catch {
    return uri;
  }
}

export function ExpenseForm({ existing, existingReceipts = [], onSaved }: {
  existing?: Expense; existingReceipts?: Receipt[]; onSaved: (e: Expense) => void;
}) {
  const { meta } = useAuth();
  const base = meta?.base_currency ?? 'INR';
  const [title, setTitle] = useState(existing?.title ?? '');
  const [date, setDate] = useState(existing?.expense_date ?? toYmd(new Date()));
  const [category, setCategory] = useState<string | null>(existing?.category ?? null);
  const [merchant, setMerchant] = useState(existing?.merchant ?? '');
  const [currency, setCurrency] = useState(existing?.currency ?? base);
  const [amount, setAmount] = useState(existing ? String(existing.amount) : '');
  const [rate, setRate] = useState(existing && existing.currency !== base ? String(existing.exchange_rate) : '');
  const [notes, setNotes] = useState(existing?.notes ?? '');
  const [files, setFiles] = useState<LocalFile[]>([]);
  const [saved, setSaved] = useState<Receipt[]>(existingReceipts);
  const [busy, setBusy] = useState<'draft' | 'submit' | null>(null);
  const [error, setError] = useState('');

  const todayRate = meta?.currencies.find((c) => c.code === currency)?.rate ?? null;
  const effectiveRate = currency === base ? 1 : Number(rate || todayRate || 0);
  const baseAmount = Number(amount) > 0 && effectiveRate > 0 ? Number(amount) * effectiveRate : null;
  const total = files.length + saved.length;

  const currencyOptions = useMemo(() => {
    const list = (meta?.currencies ?? [{ code: base, rate: 1 }]).map((c) => ({ value: c.code, label: c.code }));
    if (!list.some((o) => o.value === currency)) list.push({ value: currency, label: currency });
    return list;
  }, [meta, base, currency]);

  const addFiles = (more: LocalFile[]) => {
    const room = MAX_FILES - total;
    if (more.length > room) Alert.alert('Too many files', `You can attach up to ${MAX_FILES} receipts per expense.`);
    setFiles((f) => [...f, ...more.slice(0, Math.max(room, 0))]);
  };

  const takePhoto = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) { Alert.alert('Camera access needed', 'Allow camera access in Settings to photograph bills.'); return; }
    const r = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8 });
    if (r.canceled) return;
    const uri = await shrink(r.assets[0].uri);
    addFiles([{ uri, name: `bill-${Date.now()}.jpg`, type: 'image/jpeg' }]);
  };

  const pickPhoto = async () => {
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8, allowsMultipleSelection: true, selectionLimit: MAX_FILES });
    if (r.canceled) return;
    const out: LocalFile[] = [];
    for (const a of r.assets) out.push({ uri: await shrink(a.uri), name: `bill-${Date.now()}-${out.length}.jpg`, type: 'image/jpeg' });
    addFiles(out);
  };

  const pickPdf = async () => {
    const r = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/*'], multiple: true, copyToCacheDirectory: true });
    if (r.canceled) return;
    const tooBig = r.assets.find((a) => (a.size ?? 0) > 10 * 1024 * 1024);
    if (tooBig) { Alert.alert('File too large', `${tooBig.name} is over 10 MB.`); return; }
    addFiles(r.assets.map((a) => ({ uri: a.uri, name: a.name, type: a.mimeType ?? 'application/pdf' })));
  };

  const removeSaved = (rc: Receipt) => {
    Alert.alert('Remove receipt?', rc.original_name ?? 'This file will be deleted.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove', style: 'destructive', onPress: async () => {
          try { await api(`/receipts/${rc.id}`, { method: 'DELETE' }); setSaved((s) => s.filter((x) => x.id !== rc.id)); } catch (e: any) { Alert.alert('Could not remove', e.message); }
        },
      },
    ]);
  };

  const openDatePicker = () => {
    DateTimePickerAndroid.open({
      value: fromYmd(date), mode: 'date', maximumDate: new Date(),
      onValueChange: (_e, d) => setDate(toYmd(d)),
    });
  };

  const save = async (submit: boolean) => {
    setError('');
    if (!title.trim()) return setError('Say what the expense was for');
    if (!(Number(amount) > 0)) return setError('Enter the amount on the bill');
    if (submit && total === 0) return setError('Attach at least one receipt before submitting');
    const fd = new FormData();
    const fields: Record<string, string> = {
      title: title.trim(), expense_date: date, category: category ?? '', merchant: merchant.trim(),
      currency, amount: String(Number(amount)), notes: notes.trim(), submit: submit ? '1' : '0',
    };
    if (currency !== base && rate) fields.exchange_rate = String(Number(rate));
    for (const [k, v] of Object.entries(fields)) fd.append(k, v);
    for (const f of files) fd.append('receipts', { uri: f.uri, name: f.name, type: f.type } as any);
    setBusy(submit ? 'submit' : 'draft');
    try {
      const r = existing
        ? await api<{ expense: Expense }>(`/expenses/${existing.id}`, { method: 'PUT', form: fd })
        : await api<{ expense: Expense }>('/expenses', { method: 'POST', form: fd });
      onSaved(r.expense);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      <ScrollView style={{ backgroundColor: C.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
        <Card>
          <SectionTitle>1. Receipt</SectionTitle>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <PickButton icon="camera-outline" label="Take photo" onPress={takePhoto} disabled={total >= MAX_FILES} />
            <PickButton icon="images-outline" label="Gallery" onPress={pickPhoto} disabled={total >= MAX_FILES} />
            <PickButton icon="document-attach-outline" label="PDF / file" onPress={pickPdf} disabled={total >= MAX_FILES} />
          </View>
          <View style={st.thumbs}>
            {saved.map((rc) => (
              <Thumb key={`s${rc.id}`} isPdf={rc.mime === 'application/pdf'} name={rc.original_name}
                source={{ uri: receiptUrl(rc.id), headers: authHeaders() }} onRemove={() => removeSaved(rc)} />
            ))}
            {files.map((f, i) => (
              <Thumb key={`l${f.uri}`} isPdf={f.type === 'application/pdf'} name={f.name} source={{ uri: f.uri }}
                onRemove={() => setFiles((x) => x.filter((_, j) => j !== i))} />
            ))}
          </View>
          <Muted style={{ marginTop: 10 }}>Photos or PDFs, up to {MAX_FILES} per expense, 10 MB each.</Muted>
        </Card>

        <Card>
          <SectionTitle>2. Details</SectionTitle>
          <Field label="What was it for?" value={title} onChangeText={setTitle} placeholder="e.g. Hotel in Paris" maxLength={200} />
          <Label>Date on bill</Label>
          {Platform.OS === 'ios' ? (
            <View style={{ alignItems: 'flex-start', marginBottom: 14 }}>
              <DateTimePicker value={fromYmd(date)} mode="date" display="compact" maximumDate={new Date()} onValueChange={(_e, d) => setDate(toYmd(d))} />
            </View>
          ) : (
            <Pressable onPress={openDatePicker} style={[st.dateBtn]}>
              <Text style={{ fontSize: 16, color: C.text }}>{dateLabel(date)}</Text>
              <Ionicons name="calendar-outline" size={20} color={C.muted} />
            </Pressable>
          )}
          <Label>Category</Label>
          <View style={{ marginBottom: 14 }}>
            <Chips options={(meta?.categories ?? []).map((c) => ({ value: c.name, label: c.name }))} value={category} onChange={setCategory} />
          </View>
          <Field label="Merchant / vendor" value={merchant} onChangeText={setMerchant} placeholder="e.g. Hotel Le Marais" maxLength={200} />
        </Card>

        <Card>
          <SectionTitle>3. Amount</SectionTitle>
          <Label>Currency</Label>
          <View style={{ marginBottom: 14 }}>
            <Chips options={currencyOptions} value={currency} onChange={(c) => { setCurrency(c); setRate(''); }} />
          </View>
          <Field label={`Amount on bill (${currency})`} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0.00" />
          {currency !== base ? (
            <View style={st.fx}>
              <Label>Exchange rate</Label>
              <Muted style={{ marginBottom: 8 }}>
                {todayRate ? `1 ${currency} = ${todayRate.toFixed(4)} ${base} (today). Change it to match your card statement.` : `No rate for ${currency} yet. Enter one.`}
              </Muted>
              <Field label={`${base} per 1 ${currency}`} value={rate} onChangeText={setRate} keyboardType="decimal-pad" placeholder={todayRate ? String(todayRate) : ''} />
              <Muted>Amount in {base}</Muted>
              <Text style={{ fontSize: 22, fontWeight: '800', color: C.primary }}>{money(baseAmount, base)}</Text>
            </View>
          ) : null}
          <Field label="Notes" hint="Optional: attendees, purpose, project" value={notes} onChangeText={setNotes} multiline maxLength={2000} />
        </Card>

        <ErrorText>{error}</ErrorText>
        <Button title="Submit for approval" onPress={() => save(true)} busy={busy === 'submit'} disabled={!!busy} />
        <Button title="Save draft" kind="secondary" onPress={() => save(false)} busy={busy === 'draft'} disabled={!!busy} style={{ marginTop: 10 }} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function PickButton({ icon, label, onPress, disabled }: { icon: any; label: string; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={({ pressed }) => [st.pick, (pressed || disabled) && { opacity: 0.6 }]}>
      <Ionicons name={icon} size={26} color={C.primary} />
      <Text style={{ color: C.primary, fontWeight: '600', marginTop: 4, fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
}

function Thumb({ source, isPdf, name, onRemove }: { source: { uri: string; headers?: Record<string, string> }; isPdf: boolean; name: string | null; onRemove: () => void }) {
  return (
    <View style={st.thumb}>
      {isPdf ? (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 6 }}>
          <Ionicons name="document-text-outline" size={34} color={C.muted} />
          <Text numberOfLines={2} style={{ fontSize: 11, color: C.muted, textAlign: 'center' }}>{name ?? 'PDF'}</Text>
        </View>
      ) : (
        <Image source={source} style={{ flex: 1, borderRadius: 10 }} resizeMode="cover" />
      )}
      <Pressable onPress={onRemove} style={st.remove} accessibilityLabel="Remove receipt" hitSlop={8}>
        <Ionicons name="close" size={16} color="#fff" />
      </Pressable>
    </View>
  );
}

const st = StyleSheet.create({
  pick: { flex: 1, borderWidth: 1.5, borderStyle: 'dashed', borderColor: '#A5B4FC', backgroundColor: C.primarySoft, borderRadius: 12, paddingVertical: 16, alignItems: 'center' },
  thumbs: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 12 },
  thumb: { width: 96, height: 120, borderRadius: 10, borderWidth: 1, borderColor: C.border, backgroundColor: '#fff' },
  remove: { position: 'absolute', top: 4, right: 4, width: 24, height: 24, borderRadius: 12, backgroundColor: 'rgba(15,23,42,0.7)', alignItems: 'center', justifyContent: 'center' },
  dateBtn: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 10, paddingHorizontal: 12, paddingVertical: 12, marginBottom: 14, backgroundColor: '#fff' },
  fx: { backgroundColor: C.primarySoft, borderRadius: 12, padding: 12, marginBottom: 14 },
});
