// Talks to the MysticMap Expenses server (the same Express API the web app uses).
import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';

const TOKEN_KEY = 'mm_token';
const SERVER_KEY = 'mm_server';

export const DEFAULT_SERVER: string = (Constants.expoConfig?.extra?.apiUrl as string | undefined) ?? '';

let token: string | null = null;
let server: string = DEFAULT_SERVER;
let onUnauthorized: (() => void) | null = null;

export const normalizeServer = (url: string) => {
  let s = url.trim().replace(/\/+$/, '');
  if (s && !/^https?:\/\//i.test(s)) s = 'https://' + s;
  return s;
};

export async function loadSession() {
  token = await SecureStore.getItemAsync(TOKEN_KEY);
  server = (await SecureStore.getItemAsync(SERVER_KEY)) || DEFAULT_SERVER;
  return { token, server };
}

export async function saveSession(newServer: string, newToken: string | null) {
  server = newServer;
  token = newToken;
  await SecureStore.setItemAsync(SERVER_KEY, newServer);
  if (newToken) await SecureStore.setItemAsync(TOKEN_KEY, newToken);
  else await SecureStore.deleteItemAsync(TOKEN_KEY);
}

export const getServer = () => server;
export const authHeaders = (): Record<string, string> => (token ? { Authorization: `Bearer ${token}` } : {});
export const setUnauthorizedHandler = (fn: (() => void) | null) => { onUnauthorized = fn; };

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

type Options = { method?: string; body?: unknown; form?: FormData; base?: string };

export async function api<T = any>(path: string, opts: Options = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: 'application/json', ...authHeaders() };
  let body: any;
  if (opts.form) body = opts.form;
  else if (opts.body !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.body); }
  let res: Response;
  try {
    res = await fetch(`${opts.base ?? server}/api${path}`, { method: opts.method ?? (body ? 'POST' : 'GET'), headers, body });
  } catch {
    throw new ApiError(0, 'Could not reach the server. Check your internet connection. A free server can take up to a minute to wake up.');
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && token && onUnauthorized) onUnauthorized();
  if (!res.ok) throw new ApiError(res.status, data.error || `Request failed (${res.status})`);
  return data as T;
}

export const receiptUrl = (id: number) => `${server}/api/receipts/${id}`;

// ---------- Types returned by the server ----------
export type Role = 'employee' | 'manager' | 'finance' | 'admin';
export type Status = 'draft' | 'pending' | 'approved' | 'rejected' | 'paid';

export interface User {
  id: number; name: string; email: string; role: Role;
  department_id: number | null; department: string | null;
  manager_id: number | null; manager: string | null; active: boolean;
}

export interface Meta {
  company_name: string;
  base_currency: string;
  currencies: { code: string; rate: number | null }[];
  fx_updated_at: string | null;
  categories: { id: number; name: string }[];
  departments: { id: number; name: string }[];
  users: { id: number; name: string }[];
  pending_approvals: number;
  user: User;
}

export interface Expense {
  id: number; user_id: number; title: string; category: string | null; merchant: string | null;
  expense_date: string; currency: string; amount: number; exchange_rate: number;
  base_currency: string; base_amount: number; notes: string | null; status: Status;
  submitted_at: string | null; decided_at: string | null; paid_at: string | null;
  employee: string; employee_email: string; department: string | null; rule_name: string | null;
  receipt_count: number; step_total?: number; step_done?: number;
  my_decision?: string; my_acted_at?: string; my_comment?: string | null;
}

export interface Receipt { id: number; original_name: string | null; mime: string; size: number; created_at: string }

export interface ApprovalStep {
  id: number; step_order: number; approver_type: 'manager' | 'role' | 'user'; approver_role: Role | null;
  approver_user_id: number | null; approver_name: string | null; status: 'waiting' | 'pending' | 'approved' | 'rejected' | 'skipped';
  acted_by_name: string | null; acted_at: string | null; comment: string | null;
}

export interface HistoryEntry { id: number; action: string; detail: string | null; user_name: string | null; created_at: string }

export interface ExpenseDetail {
  expense: Expense; receipts: Receipt[]; chain: ApprovalStep[]; history: HistoryEntry[];
  can_edit: boolean; can_decide: boolean; can_mark_paid: boolean;
}
