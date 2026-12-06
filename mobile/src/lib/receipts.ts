import { Alert } from 'react-native';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { authHeaders, receiptUrl, type Receipt } from './api';

// Download a receipt (needs the sign-in token) and open it in the system viewer, or the share sheet as a fallback.
export async function openReceipt(r: Receipt) {
  try {
    const ext = r.mime === 'application/pdf' ? 'pdf' : r.mime === 'image/png' ? 'png' : 'jpg';
    const dest = new File(Paths.cache, `receipt-${r.id}.${ext}`);
    const file = await File.downloadFileAsync(receiptUrl(r.id), dest, { headers: authHeaders(), idempotent: true });
    try {
      await file.preview();
    } catch {
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(file.uri, { mimeType: r.mime, dialogTitle: r.original_name ?? 'Receipt' });
      else Alert.alert('Saved', 'The receipt was downloaded but this device cannot open it.');
    }
  } catch (e: any) {
    Alert.alert('Could not open receipt', e?.message ?? 'Please try again.');
  }
}
