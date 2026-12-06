import type { ApprovalStep, Status } from './api';

export function money(amount: number | null | undefined, currency: string) {
  if (amount === null || amount === undefined || isNaN(Number(amount))) return '—';
  try {
    return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : 'en-US', { style: 'currency', currency, maximumFractionDigits: 2 }).format(Number(amount));
  } catch {
    return `${currency} ${Number(amount).toFixed(2)}`;
  }
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// "2026-12-05" -> "5 Dec 2026" (dates on bills have no time zone)
export function dateLabel(ymd: string | null | undefined) {
  if (!ymd) return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(ymd);
  if (!m) return ymd;
  return `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
}

export function dateTimeLabel(iso: string | null | undefined) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${d.getDate()} ${MONTHS[d.getMonth()]}, ${hh}:${mm}`;
}

export const toYmd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export const fromYmd = (s: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date();
};

export const STATUS: Record<Status, { label: string; color: string; bg: string }> = {
  draft: { label: 'Draft', color: '#475569', bg: '#F1F5F9' },
  pending: { label: 'Pending', color: '#B45309', bg: '#FEF3C7' },
  approved: { label: 'Approved', color: '#047857', bg: '#D1FAE5' },
  rejected: { label: 'Rejected', color: '#B91C1C', bg: '#FEE2E2' },
  paid: { label: 'Paid', color: '#1D4ED8', bg: '#DBEAFE' },
};

export const ROLE_LABEL: Record<string, string> = { employee: 'Employee', manager: 'Manager', finance: 'Finance', admin: 'Admin' };

export function approverLabel(s: ApprovalStep) {
  if (s.approver_type === 'role') return `Any ${ROLE_LABEL[s.approver_role ?? ''] ?? s.approver_role}`;
  const who = s.approver_name ?? 'Unknown';
  return s.approver_type === 'manager' ? `${who} (manager)` : who;
}

export const ACTION_LABEL: Record<string, string> = {
  created: 'Created', edited: 'Edited', submitted: 'Submitted', withdrawn: 'Withdrawn',
  approved: 'Approved', rejected: 'Rejected', paid: 'Marked as paid',
};
