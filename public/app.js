/* MysticMap Expenses — single page app, no build step */
(() => {
  'use strict';

  // ---------- State & helpers ----------
  const S = { token: localStorage.getItem('mm_token'), user: null, meta: null };
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const view = () => $('#view');
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const today = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10);
  const initials = (n) => String(n || '?').split(/\s+/).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
  const isAdmin = () => S.user?.role === 'admin';
  const isFinance = () => ['admin', 'finance'].includes(S.user?.role);
  const canApprove = () => S.user && S.user.role !== 'employee' || (S.meta?.pending_approvals > 0);

  function money(amount, currency) {
    if (amount === null || amount === undefined || amount === '') return '—';
    try {
      return new Intl.NumberFormat(currency === 'INR' ? 'en-IN' : undefined, { style: 'currency', currency, maximumFractionDigits: 2 }).format(amount);
    } catch { return `${currency} ${Number(amount).toFixed(2)}`; }
  }
  const fmtRate = (r) => (r === null || r === undefined ? '—' : Number(r) >= 1 ? Number(r).toFixed(4) : Number(r).toPrecision(4));
  // Dates: 'YYYY-MM-DD' (bill date, shown as-is) or ISO timestamps from the server
  const toDate = (d) => new Date(/^\d{4}-\d{2}-\d{2}$/.test(d) ? d + 'T00:00:00' : d);
  const fmtDate = (d) => (d ? toDate(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
  const fmtDateTime = (d) => (d ? toDate(d).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');
  const pill = (s) => `<span class="pill ${esc(s)}">${esc(s)}</span>`;
  const roleLabel = (r) => ({ employee: 'Employee', manager: 'Manager', finance: 'Finance', admin: 'Admin' }[r] || r);

  function toast(msg, isError = false) {
    const t = $('#toast');
    t.textContent = msg;
    t.className = 'toast show' + (isError ? ' error' : '');
    clearTimeout(toast._t);
    toast._t = setTimeout(() => (t.className = 'toast'), 3200);
  }

  async function api(path, opts = {}) {
    const headers = { ...(opts.headers || {}) };
    if (S.token) headers.Authorization = 'Bearer ' + S.token;
    let body = opts.body;
    if (body && !(body instanceof FormData)) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(body); }
    const res = await fetch('/api' + path, { method: opts.method || (body ? 'POST' : 'GET'), headers, body });
    if (res.status === 401 && path !== '/auth/login') { logout(); throw new Error('Please sign in again'); }
    if (opts.raw) { if (!res.ok) throw new Error('Request failed'); return res; }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Request failed');
    return data;
  }

  const blobCache = new Map();
  async function receiptUrl(id) {
    if (blobCache.has(id)) return blobCache.get(id);
    const res = await api(`/receipts/${id}`, { raw: true });
    const url = URL.createObjectURL(await res.blob());
    blobCache.set(id, url);
    return url;
  }

  const ICON = {
    list: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01"/></svg>',
    plus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>',
    chart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/></svg>',
    gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
    camera: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>',
    upload: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/></svg>',
    receipt: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 2v20l3-2 3 2 3-2 3 2 3-2 1 .7V2l-1 .7L16 1l-3 2-3-2-3 2-3-2z"/><path d="M8 8h8M8 12h8M8 16h5"/></svg>',
    download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/></svg>',
  };

  // ---------- Modal ----------
  function openModal(html, { wide = false, onClose } = {}) {
    const root = $('#modal-root');
    if (S.closeModal) S.closeModal();
    root.innerHTML = `<div class="modal-backdrop"><div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">${html}</div></div>`;
    let closed = false;
    const close = () => { if (closed) return; closed = true; root.innerHTML = ''; S.closeModal = null; onClose && onClose(); };
    S.closeModal = close;
    $('.modal-backdrop', root).addEventListener('mousedown', (e) => { if (e.target.classList.contains('modal-backdrop')) close(); });
    $$('[data-close]', root).forEach((b) => b.addEventListener('click', close));
    return { el: $('.modal', root), close };
  }
  const modalHead = (title) => `<div class="modal-head"><h2 style="margin:0">${esc(title)}</h2><button class="close" data-close aria-label="Close">&times;</button></div>`;

  function confirmBox(message, { okLabel = 'Confirm', danger = false, withComment = false, commentLabel = 'Comment', commentRequired = false } = {}) {
    return new Promise((resolve) => {
      let done = false;
      const m = openModal(`${modalHead('Please confirm')}<p>${esc(message)}</p>
        ${withComment ? `<label class="field">${esc(commentLabel)}<textarea id="cb-comment" ${commentRequired ? 'required' : ''}></textarea></label>` : ''}
        <div class="actions" style="justify-content:flex-end;margin-top:16px"><button class="btn" data-close>Cancel</button>
        <button class="btn ${danger ? 'danger solid' : 'primary'}" id="cb-ok">${esc(okLabel)}</button></div>`, { onClose: () => { if (!done) resolve(null); } });
      $('#cb-ok', m.el).addEventListener('click', () => {
        const comment = withComment ? $('#cb-comment', m.el).value.trim() : '';
        if (commentRequired && !comment) { toast('Please add a comment', true); return; }
        done = true; m.close(); resolve({ comment });
      });
    });
  }

  async function showReceipt(r) {
    const m = openModal(`${modalHead(r.original_name || 'Receipt')}<div class="viewer"><div class="spinner"></div></div>`, { wide: true });
    try {
      const url = await receiptUrl(r.id);
      $('.viewer', m.el).innerHTML = r.mime === 'application/pdf'
        ? `<iframe src="${url}" title="Receipt PDF"></iframe><p><a class="btn small" href="${url}" download="${esc(r.original_name || 'receipt.pdf')}">Download PDF</a></p>`
        : `<img src="${url}" alt="Receipt"><p class="right"><a class="btn small" href="${url}" download="${esc(r.original_name || 'receipt.jpg')}">${ICON.download} Download</a></p>`;
    } catch (e) { $('.viewer', m.el).innerHTML = `<div class="error-box">${esc(e.message)}</div>`; }
  }

  // ---------- Auth ----------
  function logout() {
    S.token = null; S.user = null; S.meta = null;
    localStorage.removeItem('mm_token');
    blobCache.forEach((u) => URL.revokeObjectURL(u)); blobCache.clear();
    location.hash = '#/login';
    render();
  }

  function renderLogin() {
    $('#topbar').hidden = true; $('#bottomnav').hidden = true;
    view().className = '';
    view().innerHTML = `<div class="login"><form class="card" id="login-form">
      <img src="/icons/icon.svg" class="logo" alt="">
      <h1>MysticMap Expenses</h1><p class="muted" style="margin-top:0">Sign in to submit and approve expenses.</p>
      <div id="login-err"></div>
      <div class="grid">
        <label class="field">Work email<input type="email" name="email" autocomplete="username" required autofocus></label>
        <label class="field">Password<input type="password" name="password" autocomplete="current-password" required></label>
        <button class="btn primary" type="submit">Sign in</button>
      </div>
      <p class="muted small" style="margin-bottom:0">Forgot your password? Ask your admin to reset it.</p>
    </form></div>`;
    $('#login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = new FormData(e.target);
      const btn = $('button', e.target); btn.disabled = true;
      try {
        const r = await api('/auth/login', { body: { email: f.get('email'), password: f.get('password') } });
        S.token = r.token; S.user = r.user; localStorage.setItem('mm_token', r.token);
        await loadMeta();
        location.hash = '#/expenses';
        render();
      } catch (err) {
        $('#login-err').innerHTML = `<div class="error-box">${esc(err.message)}</div>`;
        btn.disabled = false;
      }
    });
  }

  async function loadMeta() {
    S.meta = await api('/meta');
    S.user = S.meta.user;
    document.title = `${S.meta.company_name} Expenses`;
  }

  // ---------- Shell / navigation ----------
  function navItems() {
    const items = [
      { href: '#/expenses', label: 'My Expenses', short: 'Expenses', icon: ICON.list },
      { href: '#/new', label: 'New Expense', short: 'New', icon: ICON.plus, fab: true },
    ];
    if (canApprove()) items.push({ href: '#/approvals', label: 'Approvals', short: 'Approvals', icon: ICON.check, badge: S.meta?.pending_approvals });
    if (isFinance()) items.push({ href: '#/all', label: 'All Expenses', short: 'Reports', icon: ICON.chart });
    if (isAdmin()) items.push({ href: '#/admin/users', label: 'Admin', short: 'Admin', icon: ICON.gear });
    return items;
  }

  function renderShell(active) {
    $('#topbar').hidden = false; $('#bottomnav').hidden = false;
    view().className = 'view';
    $('#brand-name').textContent = S.meta?.company_name || 'MysticMap';
    const items = navItems();
    const isActive = (h) => active.startsWith(h.replace('/users', ''));
    const badge = (n) => (n ? `<span class="badge-count">${n}</span>` : '');
    $('#nav').innerHTML = items.map((i) => `<a href="${i.href}" class="${isActive(i.href) ? 'active' : ''}">${i.label}${badge(i.badge)}</a>`).join('');
    $('#bottomnav').innerHTML = items.map((i) => `<a href="${i.href}" class="${i.fab ? 'fab' : ''} ${isActive(i.href) ? 'active' : ''}">${i.icon}<span>${i.short}</span>${badge(i.badge)}</a>`).join('');
    $('#me-link').innerHTML = `<span class="hide-mobile">${esc(S.user.name)}</span><span class="avatar">${esc(initials(S.user.name))}</span>`;
  }

  const loading = () => { view().innerHTML = '<div class="spinner"></div>'; };
  const showError = (e) => { view().innerHTML = `<div class="error-box">${esc(e.message)}</div>`; };

  async function render() {
    if (S.closeModal) S.closeModal();
    const hash = location.hash || '#/expenses';
    if (!S.token) return renderLogin();
    if (!S.meta) {
      try { await loadMeta(); } catch (e) { if (!S.token) return; return showError(e); }
    }
    const parts = hash.slice(2).split('/');
    const route = parts[0] || 'expenses';
    renderShell('#/' + route);
    window.scrollTo(0, 0);
    try {
      switch (route) {
        case 'login': location.hash = '#/expenses'; return;
        case 'expenses': return await renderMyExpenses();
        case 'new': return await renderExpenseForm(null);
        case 'edit': return await renderExpenseForm(Number(parts[1]));
        case 'expense': return await renderExpenseDetail(Number(parts[1]));
        case 'approvals': return await renderApprovals(parts[1] || 'pending');
        case 'all': return isFinance() ? await renderAllExpenses() : (location.hash = '#/expenses');
        case 'admin': return isAdmin() ? await renderAdmin(parts[1] || 'users') : (location.hash = '#/expenses');
        case 'profile': return renderProfile();
        default: location.hash = '#/expenses';
      }
    } catch (e) { showError(e); }
  }

  async function refreshBadge() {
    try { await loadMeta(); renderShell('#/' + ((location.hash || '#/expenses').slice(2).split('/')[0])); } catch { /* ignore */ }
  }

  // ---------- Expense list rendering ----------
  function expenseTable(rows, { showEmployee = false, extra } = {}) {
    const base = S.meta.base_currency;
    if (!rows.length) return `<div class="empty">${ICON.receipt}<p>No expenses here yet.</p></div>`;
    const table = `<div class="hide-mobile"><table class="data"><thead><tr>
        <th>Date</th>${showEmployee ? '<th>Employee</th>' : ''}<th>Title</th><th>Category</th><th>Currency</th>
        <th class="num">Amount</th><th class="num">Exch. rate</th><th class="num">Amount (${esc(base)})</th><th>Status</th>${extra ? '<th></th>' : ''}
      </tr></thead><tbody>
      ${rows.map((e) => `<tr class="clickable" data-href="#/expense/${e.id}">
        <td>${fmtDate(e.expense_date)}</td>
        ${showEmployee ? `<td>${esc(e.employee)}<div class="muted small">${esc(e.department || '')}</div></td>` : ''}
        <td><b>${esc(e.title)}</b>${e.merchant ? `<div class="muted small">${esc(e.merchant)}</div>` : ''}</td>
        <td>${e.category ? `<span class="tag">${esc(e.category)}</span>` : ''}</td>
        <td>${esc(e.currency)}</td>
        <td class="num">${money(e.amount, e.currency)}</td>
        <td class="num">${fmtRate(e.exchange_rate)}</td>
        <td class="num"><b>${money(e.base_amount, e.base_currency)}</b></td>
        <td>${pill(e.status)}${e.step_total ? `<div class="muted small">Step ${e.step_done + 1} of ${e.step_total}</div>` : ''}</td>
        ${extra ? `<td class="right">${extra(e)}</td>` : ''}
      </tr>`).join('')}</tbody></table></div>`;
    const cards = `<div class="show-mobile">${rows.map((e) => `<a class="list-item" href="#/expense/${e.id}">
        <div class="main"><div class="title">${esc(e.title)}</div>
        <div class="muted small">${fmtDate(e.expense_date)}${showEmployee ? ' · ' + esc(e.employee) : ''}${e.category ? ' · ' + esc(e.category) : ''}</div>
        <div style="margin-top:4px">${pill(e.status)}</div></div>
        <div class="amt"><b>${money(e.base_amount, e.base_currency)}</b>
        ${e.currency !== e.base_currency ? `<span class="muted small">${money(e.amount, e.currency)} @ ${fmtRate(e.exchange_rate)}</span>` : ''}</div>
      </a>`).join('')}</div>`;
    return table + cards;
  }
  function bindRowLinks(root) {
    $$('tr[data-href]', root).forEach((tr) => tr.addEventListener('click', (ev) => { if (!ev.target.closest('button,a')) location.hash = tr.dataset.href; }));
  }

  function statsFromTotals(totals) {
    const base = S.meta.base_currency;
    const get = (s) => totals.find((t) => t.status === s) || { n: 0, total: 0 };
    return `<div class="stats">${['pending', 'approved', 'paid', 'rejected', 'draft'].map((s) => {
      const t = get(s);
      return `<div class="stat"><div class="label">${pill(s)} ${t.n}</div><div class="value">${money(t.total || 0, base)}</div></div>`;
    }).join('')}</div>`;
  }

  async function renderMyExpenses() {
    loading();
    const status = new URLSearchParams(location.hash.split('?')[1] || '').get('status') || '';
    const { expenses, totals } = await api('/expenses' + (status ? `?status=${status}` : ''));
    view().innerHTML = `<div class="page-head"><div><h1>My Expenses</h1><div class="muted">Hi ${esc(S.user.name.split(' ')[0])}, here is everything you have claimed.</div></div>
      <a class="btn primary hide-mobile" href="#/new">${ICON.plus} New expense</a></div>
      ${statsFromTotals(totals)}
      <div class="tabs">${['', 'draft', 'pending', 'approved', 'rejected', 'paid'].map((s) => `<a href="#/expenses${s ? '?status=' + s : ''}" class="${s === status ? 'active' : ''}">${s ? s[0].toUpperCase() + s.slice(1) : 'All'}</a>`).join('')}</div>
      <div class="card flush">${expenseTable(expenses)}</div>`;
    bindRowLinks(view());
  }

  // ---------- Expense form (camera + upload + FX) ----------
  async function compressImage(file) {
    if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 400 * 1024) return file;
    try {
      const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
      const max = 1800;
      const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas');
      c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
      if (!blob || blob.size >= file.size) return file;
      return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
    } catch { return file; }
  }

  function openCamera() {
    return new Promise(async (resolve) => {
      let stream; let done = false;
      const stop = () => stream && stream.getTracks().forEach((t) => t.stop());
      const m = openModal(`${modalHead('Take a photo of the bill')}
        <div class="camera-wrap"><video autoplay playsinline muted></video></div>
        <p class="muted small" style="text-align:center">Fit the whole bill in the frame, in good light.</p>
        <div class="actions" style="justify-content:center"><button class="btn" data-close>Cancel</button>
        <button class="btn" id="cam-flip" hidden>Switch camera</button><button class="btn primary" id="cam-shot">${ICON.camera} Capture</button></div>`,
      { onClose: () => { stop(); if (!done) resolve(null); } });
      const video = $('video', m.el);
      let facing = 'environment';
      const start = async () => {
        stop();
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
        video.srcObject = stream;
      };
      try {
        await start();
        const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput');
        if (cams.length > 1) $('#cam-flip', m.el).hidden = false;
      } catch (e) {
        done = true; m.close(); resolve('fallback'); return;
      }
      $('#cam-flip', m.el).addEventListener('click', () => { facing = facing === 'environment' ? 'user' : 'environment'; start().catch(() => toast('Could not switch camera', true)); });
      $('#cam-shot', m.el).addEventListener('click', () => {
        const c = document.createElement('canvas');
        c.width = video.videoWidth; c.height = video.videoHeight;
        c.getContext('2d').drawImage(video, 0, 0);
        c.toBlob((b) => { done = true; m.close(); resolve(new File([b], `bill-${Date.now()}.jpg`, { type: 'image/jpeg' })); }, 'image/jpeg', 0.9);
      });
    });
  }

  async function renderExpenseForm(id) {
    loading();
    let existing = null; let existingReceipts = [];
    if (id) {
      const d = await api(`/expenses/${id}`);
      if (!d.can_edit) { location.hash = `#/expense/${id}`; return; }
      existing = d.expense; existingReceipts = d.receipts;
    }
    const m = S.meta; const base = m.base_currency;
    const e = existing || { expense_date: today(), currency: base };
    const curOptions = m.currencies.map((c) => `<option value="${c.code}" ${c.code === e.currency ? 'selected' : ''}>${c.code}</option>`).join('');
    const catOptions = ['<option value="">Select…</option>', ...m.categories.map((c) => `<option ${c.name === e.category ? 'selected' : ''}>${esc(c.name)}</option>`)].join('');
    const newFiles = [];

    view().innerHTML = `<div class="page-head"><div><h1>${id ? 'Edit expense' : 'New expense'}</h1>
      <div class="muted">Snap the bill, fill in the details, and send it for approval.</div></div></div>
      ${existing?.status === 'rejected' ? '<div class="error-box">This expense was rejected. Fix it using the comments on the expense page, then submit again.</div>' : ''}
      <form id="exp-form" class="grid" novalidate>
        <div class="card">
          <h2>1. Receipt</h2>
          <div class="capture-row">
            <button type="button" class="capture-btn" id="btn-camera">${ICON.camera}<span>Take photo</span></button>
            <button type="button" class="capture-btn" id="btn-upload">${ICON.upload}<span>Upload file</span></button>
          </div>
          <input type="file" id="in-camera" accept="image/*" capture="environment" hidden>
          <input type="file" id="in-upload" accept="image/*,application/pdf" multiple hidden>
          <div class="thumbs" id="thumbs"></div>
          <p class="muted small" style="margin-bottom:0">Photos or PDFs, up to 5 per save, 10 MB each.</p>
        </div>
        <div class="card">
          <h2>2. Details</h2>
          <div class="grid two">
            <label class="field">What was it for?<input name="title" required maxlength="200" placeholder="e.g. Client lunch with Acme" value="${esc(e.title || '')}"></label>
            <label class="field">Date on bill<input type="date" name="expense_date" required max="${today()}" value="${esc(e.expense_date)}"></label>
            <label class="field">Category<select name="category">${catOptions}</select></label>
            <label class="field">Merchant / vendor<input name="merchant" maxlength="200" placeholder="e.g. Taj Hotels" value="${esc(e.merchant || '')}"></label>
          </div>
        </div>
        <div class="card">
          <h2>3. Amount</h2>
          <div class="grid">
            <label class="field">Amount on bill
              <div class="amount-row"><select name="currency" id="f-currency">${curOptions}</select>
              <input type="number" name="amount" id="f-amount" inputmode="decimal" step="0.01" min="0.01" required placeholder="0.00" value="${e.amount ?? ''}"></div>
            </label>
            <div class="fx-box" id="fx-box">
              <label class="field">Exchange rate <span class="hint" id="fx-hint"></span>
                <input type="number" name="exchange_rate" id="f-rate" inputmode="decimal" step="any" min="0" value="${e.exchange_rate ?? ''}"></label>
              <div><div class="muted small">Amount in ${esc(base)}</div><div class="converted" id="f-converted">—</div></div>
            </div>
            <label class="field">Notes <span class="hint">Optional: attendees, purpose, project</span><textarea name="notes" maxlength="2000">${esc(e.notes || '')}</textarea></label>
          </div>
        </div>
        <div id="form-err"></div>
        <div class="actions" style="justify-content:flex-end">
          <a class="btn" href="${id ? '#/expense/' + id : '#/expenses'}">Cancel</a>
          <button type="submit" class="btn" data-submit="0">Save draft</button>
          <button type="submit" class="btn primary" data-submit="1">Submit for approval</button>
        </div>
      </form>`;

    const form = $('#exp-form');
    const fCur = $('#f-currency'); const fAmt = $('#f-amount'); const fRate = $('#f-rate');
    let rateTouched = !!existing && existing.currency !== base;

    function updateFx(resetRate) {
      const cur = fCur.value;
      const info = m.currencies.find((c) => c.code === cur);
      if (cur === base) {
        fRate.value = 1; fRate.readOnly = true;
        $('#fx-hint').textContent = 'Same as base currency';
      } else {
        fRate.readOnly = false;
        if (resetRate || !fRate.value) { fRate.value = info && info.rate ? Number(info.rate.toFixed(6)) : ''; rateTouched = false; }
        $('#fx-hint').textContent = info && info.rate ? `1 ${cur} = ${fmtRate(info.rate)} ${base}${rateTouched ? ' (edited)' : ' (today)'}` : 'No stored rate. Enter the rate from your bank or card statement.';
      }
      const amt = Number(fAmt.value); const rate = Number(fRate.value);
      $('#f-converted').textContent = amt > 0 && rate > 0 ? money(Math.round(amt * rate * 100) / 100, base) : '—';
    }
    fCur.addEventListener('change', () => updateFx(true));
    fAmt.addEventListener('input', () => updateFx(false));
    fRate.addEventListener('input', () => { rateTouched = true; updateFx(false); });
    updateFx(!existing);

    // Receipts
    const thumbs = $('#thumbs');
    async function drawThumbs() {
      const items = [
        ...existingReceipts.map((r) => ({ kind: 'old', r })),
        ...newFiles.map((f, i) => ({ kind: 'new', f, i })),
      ];
      thumbs.innerHTML = items.map((it, idx) => {
        const name = it.kind === 'old' ? it.r.original_name : it.f.name;
        const isPdf = (it.kind === 'old' ? it.r.mime : it.f.type) === 'application/pdf';
        return `<div class="thumb" data-idx="${idx}">${isPdf ? `<div class="pdf">PDF<br>${esc(name || '')}</div>` : '<img alt="Receipt">'}
          <button type="button" class="x" aria-label="Remove">&times;</button></div>`;
      }).join('');
      items.forEach(async (it, idx) => {
        const el = thumbs.children[idx]; const img = $('img', el);
        if (img) img.src = it.kind === 'old' ? await receiptUrl(it.r.id) : (it.url ||= URL.createObjectURL(it.f));
        $('.x', el).addEventListener('click', async (ev) => {
          ev.stopPropagation();
          if (it.kind === 'new') { newFiles.splice(it.i, 1); drawThumbs(); return; }
          if (!(await confirmBox('Remove this receipt?', { okLabel: 'Remove', danger: true }))) return;
          try { await api(`/receipts/${it.r.id}`, { method: 'DELETE' }); existingReceipts = existingReceipts.filter((x) => x.id !== it.r.id); drawThumbs(); } catch (err) { toast(err.message, true); }
        });
        el.addEventListener('click', () => {
          if (it.kind === 'old') return showReceipt(it.r);
          const url = URL.createObjectURL(it.f);
          openModal(`${modalHead(it.f.name)}<div class="viewer">${it.f.type === 'application/pdf' ? `<iframe src="${url}"></iframe>` : `<img src="${url}" alt="">`}</div>`, { wide: true });
        });
      });
    }
    async function addFiles(list) {
      for (const f of list) {
        if (!/^image\//.test(f.type) && f.type !== 'application/pdf') { toast(`${f.name} is not an image or PDF`, true); continue; }
        if (newFiles.length >= 5) { toast('Up to 5 new receipts at a time', true); break; }
        const c = await compressImage(f);
        if (c.size > 10 * 1024 * 1024) { toast(`${f.name} is larger than 10 MB`, true); continue; }
        newFiles.push(c);
      }
      drawThumbs();
    }
    const isTouch = matchMedia('(pointer: coarse)').matches;
    $('#btn-camera').addEventListener('click', async () => {
      // Phones: use the native camera app (best quality). Laptops/desktops: open a live webcam view.
      if (isTouch || !navigator.mediaDevices?.getUserMedia) return $('#in-camera').click();
      const f = await openCamera();
      if (f === 'fallback') { toast('Camera not available, choose a file instead'); return $('#in-upload').click(); }
      if (f) addFiles([f]);
    });
    $('#btn-upload').addEventListener('click', () => $('#in-upload').click());
    $('#in-camera').addEventListener('change', (ev) => { addFiles([...ev.target.files]); ev.target.value = ''; });
    $('#in-upload').addEventListener('change', (ev) => { addFiles([...ev.target.files]); ev.target.value = ''; });
    drawThumbs();

    let submitFlag = '0';
    $$('button[type=submit]', form).forEach((b) => b.addEventListener('click', () => (submitFlag = b.dataset.submit)));
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const errBox = $('#form-err'); errBox.innerHTML = '';
      const fd = new FormData(form);
      const problems = [];
      if (!String(fd.get('title')).trim()) problems.push('Add what the expense was for.');
      if (!(Number(fd.get('amount')) > 0)) problems.push('Enter the amount on the bill.');
      if (!(Number(fd.get('exchange_rate')) > 0)) problems.push('Enter an exchange rate.');
      if (submitFlag === '1' && !newFiles.length && !existingReceipts.length) problems.push('Attach a photo or file of the bill before submitting.');
      if (problems.length) { errBox.innerHTML = `<div class="error-box">${problems.map(esc).join('<br>')}</div>`; errBox.scrollIntoView({ block: 'center' }); return; }
      fd.set('submit', submitFlag);
      newFiles.forEach((f) => fd.append('receipts', f, f.name));
      $$('button', form).forEach((b) => (b.disabled = true));
      try {
        const r = await api(id ? `/expenses/${id}` : '/expenses', { method: id ? 'PUT' : 'POST', body: fd });
        toast(submitFlag === '1' ? 'Submitted for approval' : 'Draft saved');
        location.hash = `#/expense/${r.expense.id}`;
      } catch (err) {
        errBox.innerHTML = `<div class="error-box">${esc(err.message)}</div>`;
        $$('button', form).forEach((b) => (b.disabled = false));
      }
    });
  }

  // ---------- Expense detail ----------
  function approverLabel(step) {
    if (step.approver_type === 'role') return `Any ${roleLabel(step.approver_role)}`;
    const who = step.approver_name || 'Unknown user';
    return step.approver_type === 'manager' ? `${who} (manager)` : who;
  }

  async function renderExpenseDetail(id) {
    loading();
    const d = await api(`/expenses/${id}`);
    const e = d.expense;
    const mine = e.user_id === S.user.id;
    view().innerHTML = `<div class="page-head"><div>
        <a href="${mine ? '#/expenses' : '#/approvals'}" class="small">&larr; Back</a>
        <h1>${esc(e.title)}</h1><div>${pill(e.status)} <span class="muted small">#${e.id} · ${esc(e.employee)}${e.department ? ' · ' + esc(e.department) : ''}</span></div></div>
        <div class="actions" id="actions"></div></div>
      <div class="grid two" style="align-items:start">
        <div>
          <div class="card"><h2>Amount</h2>
            <div class="stats" style="margin-bottom:12px">
              <div class="stat"><div class="label">On bill (${esc(e.currency)})</div><div class="value">${money(e.amount, e.currency)}</div></div>
              <div class="stat"><div class="label">Exchange rate</div><div class="value">${fmtRate(e.exchange_rate)}</div></div>
              <div class="stat"><div class="label">In ${esc(e.base_currency)}</div><div class="value">${money(e.base_amount, e.base_currency)}</div></div>
            </div>
            <dl class="kv">
              <dt>Date</dt><dd>${fmtDate(e.expense_date)}</dd>
              <dt>Category</dt><dd>${esc(e.category || '—')}</dd>
              <dt>Merchant</dt><dd>${esc(e.merchant || '—')}</dd>
              <dt>Notes</dt><dd style="white-space:pre-wrap">${esc(e.notes || '—')}</dd>
              <dt>Submitted</dt><dd>${fmtDateTime(e.submitted_at)}</dd>
              ${e.rule_name ? `<dt>Approval rule</dt><dd>${esc(e.rule_name)}</dd>` : ''}
              ${e.paid_at ? `<dt>Paid</dt><dd>${fmtDateTime(e.paid_at)}</dd>` : ''}
            </dl>
          </div>
          <div class="card"><h2>Receipts (${d.receipts.length})</h2><div class="thumbs" id="d-thumbs"></div>
            ${!d.receipts.length ? '<p class="muted">No receipt attached.</p>' : ''}</div>
        </div>
        <div>
          <div class="card"><h2>Approval</h2>
            ${d.chain.length ? `<ul class="chain">${d.chain.map((s) => `<li class="${s.status}"><div class="dot">${s.status === 'approved' ? '✓' : s.status === 'rejected' ? '✕' : s.step_order}</div>
              <div><div><b>${esc(approverLabel(s))}</b> ${pill(s.status)}</div>
              ${s.acted_by_name ? `<div class="muted small">${esc(s.acted_by_name)} · ${fmtDateTime(s.acted_at)}</div>` : ''}
              ${s.comment ? `<div class="small" style="margin-top:4px">“${esc(s.comment)}”</div>` : ''}</div></li>`).join('')}</ul>`
              : '<p class="muted">Not submitted yet. The approval route is chosen from the approval matrix when you submit.</p>'}
          </div>
          <div class="card"><h2>History</h2>
            ${d.history.map((h) => `<div class="small" style="padding:4px 0"><b>${esc(h.user_name || 'System')}</b> ${esc(h.action)}${h.detail ? ` <span class="muted">(${esc(h.detail)})</span>` : ''}<div class="muted">${fmtDateTime(h.created_at)}</div></div>`).join('')}
          </div>
        </div>
      </div>`;

    const th = $('#d-thumbs');
    th.innerHTML = d.receipts.map((r) => `<div class="thumb">${r.mime === 'application/pdf' ? `<div class="pdf">PDF<br>${esc(r.original_name || '')}</div>` : '<img alt="Receipt">'}</div>`).join('');
    d.receipts.forEach(async (r, i) => {
      const el = th.children[i];
      el.addEventListener('click', () => showReceipt(r));
      const img = $('img', el); if (img) img.src = await receiptUrl(r.id).catch(() => '');
    });

    const actions = $('#actions');
    const btn = (label, cls, fn) => { const b = document.createElement('button'); b.className = 'btn ' + cls; b.innerHTML = label; b.addEventListener('click', fn); actions.appendChild(b); };
    const run = async (fn, msg) => { try { await fn(); toast(msg); await refreshBadge(); renderExpenseDetail(id); } catch (err) { toast(err.message, true); } };
    if (d.can_decide) {
      btn('Reject', 'danger', async () => {
        const c = await confirmBox('Reject this expense? The employee will see your reason.', { okLabel: 'Reject', danger: true, withComment: true, commentLabel: 'Reason', commentRequired: true });
        if (c) run(() => api(`/expenses/${id}/decision`, { body: { decision: 'reject', comment: c.comment } }), 'Expense rejected');
      });
      btn('Approve', 'ok', async () => {
        const c = await confirmBox(`Approve ${money(e.base_amount, e.base_currency)} for ${e.employee}?`, { okLabel: 'Approve', withComment: true, commentLabel: 'Comment (optional)' });
        if (c) run(() => api(`/expenses/${id}/decision`, { body: { decision: 'approve', comment: c.comment } }), 'Expense approved');
      });
    }
    if (d.can_mark_paid) {
      btn('Mark as paid', 'primary', async () => {
        const c = await confirmBox('Mark this expense as reimbursed?', { okLabel: 'Mark paid', withComment: true, commentLabel: 'Payment reference (optional)' });
        if (c) run(() => api(`/expenses/${id}/paid`, { body: { reference: c.comment } }), 'Marked as paid');
      });
    }
    if (mine && e.status === 'pending') {
      btn('Withdraw', '', async () => {
        if (await confirmBox('Withdraw this expense back to draft so you can edit it?', { okLabel: 'Withdraw' })) run(() => api(`/expenses/${id}/withdraw`, { method: 'POST' }), 'Moved back to draft');
      });
    }
    if (d.can_edit) {
      btn('Delete', 'danger', async () => {
        if (!(await confirmBox('Delete this expense and its receipts? This cannot be undone.', { okLabel: 'Delete', danger: true }))) return;
        try { await api(`/expenses/${id}`, { method: 'DELETE' }); toast('Expense deleted'); location.hash = '#/expenses'; } catch (err) { toast(err.message, true); }
      });
      btn('Edit', '', () => (location.hash = `#/edit/${id}`));
      btn('Submit for approval', 'primary', () => run(() => api(`/expenses/${id}/submit`, { method: 'POST' }), 'Submitted for approval'));
    }
  }

  // ---------- Approvals tab ----------
  async function renderApprovals(tab) {
    loading();
    const scope = new URLSearchParams(location.hash.split('?')[1] || '').get('scope') || '';
    const data = tab === 'history' ? await api('/approvals/history') : await api('/approvals' + (scope ? '?scope=all' : ''));
    const rows = data.expenses;
    const total = rows.reduce((s, r) => s + r.base_amount, 0);
    view().innerHTML = `<div class="page-head"><div><h1>Approvals</h1><div class="muted">${tab === 'history' ? 'Expenses you have already acted on.' : `${rows.length} waiting for you · ${money(total, S.meta.base_currency)}`}</div></div>
      ${isAdmin() && tab !== 'history' ? `<label class="check"><input type="checkbox" id="scope-all" ${scope ? 'checked' : ''}> Show all pending in company</label>` : ''}</div>
      <div class="tabs"><a href="#/approvals" class="${tab !== 'history' ? 'active' : ''}">Waiting for me${S.meta.pending_approvals ? ` <span class="badge-count">${S.meta.pending_approvals}</span>` : ''}</a>
      <a href="#/approvals/history" class="${tab === 'history' ? 'active' : ''}">History</a></div>
      <div class="card flush">${tab === 'history'
        ? expenseTable(rows, { showEmployee: true, extra: (e) => `${pill(e.my_decision)}<div class="muted small">${fmtDateTime(e.my_acted_at)}</div>` })
        : expenseTable(rows, { showEmployee: true, extra: (e) => `<div class="actions" style="justify-content:flex-end"><button class="btn small danger" data-rej="${e.id}">Reject</button><button class="btn small ok" data-app="${e.id}">Approve</button></div>` })}</div>`;
    bindRowLinks(view());
    $('#scope-all')?.addEventListener('change', (ev) => (location.hash = ev.target.checked ? '#/approvals?scope=all' : '#/approvals'));
    const act = async (id, decision) => {
      const e = rows.find((r) => r.id === id);
      const c = decision === 'approve'
        ? await confirmBox(`Approve ${money(e.base_amount, e.base_currency)} for ${e.employee}?`, { okLabel: 'Approve', withComment: true, commentLabel: 'Comment (optional)' })
        : await confirmBox(`Reject "${e.title}"?`, { okLabel: 'Reject', danger: true, withComment: true, commentLabel: 'Reason', commentRequired: true });
      if (!c) return;
      try { await api(`/expenses/${id}/decision`, { body: { decision, comment: c.comment } }); toast(decision === 'approve' ? 'Approved' : 'Rejected'); await refreshBadge(); renderApprovals(tab); } catch (err) { toast(err.message, true); }
    };
    $$('[data-app]').forEach((b) => b.addEventListener('click', () => act(Number(b.dataset.app), 'approve')));
    $$('[data-rej]').forEach((b) => b.addEventListener('click', () => act(Number(b.dataset.rej), 'reject')));
  }

  // ---------- All expenses (finance/admin) ----------
  async function renderAllExpenses() {
    const q = new URLSearchParams(location.hash.split('?')[1] || '');
    q.set('scope', 'all');
    loading();
    const { expenses, totals } = await api('/expenses?' + q.toString());
    const m = S.meta;
    const opt = (list, val, label) => `<option value="">${label}</option>` + list.map((x) => `<option value="${x.id ?? x.name}" ${String(x.id ?? x.name) === val ? 'selected' : ''}>${esc(x.name)}</option>`).join('');
    view().innerHTML = `<div class="page-head"><div><h1>All Expenses</h1><div class="muted">Company-wide view for Finance. Amounts in ${esc(m.base_currency)}.</div></div>
      <button class="btn" id="export">${ICON.download} Export CSV</button></div>
      ${statsFromTotals(totals)}
      <form class="filters card" id="filters" style="margin-bottom:14px">
        <input name="q" placeholder="Search title, merchant, employee" value="${esc(q.get('q') || '')}">
        <select name="status"><option value="">Any status</option>${['pending', 'approved', 'paid', 'rejected', 'draft'].map((s) => `<option ${q.get('status') === s ? 'selected' : ''}>${s}</option>`).join('')}</select>
        <select name="department_id">${opt(m.departments, q.get('department_id') || '', 'Any department')}</select>
        <select name="user_id">${opt(m.users, q.get('user_id') || '', 'Any employee')}</select>
        <select name="category">${opt(m.categories.map((c) => ({ name: c.name })), q.get('category') || '', 'Any category')}</select>
        <input type="date" name="from" value="${esc(q.get('from') || '')}" title="From date">
        <input type="date" name="to" value="${esc(q.get('to') || '')}" title="To date">
        <button class="btn primary">Apply</button>
      </form>
      <div class="card flush">${expenseTable(expenses, { showEmployee: true })}</div>`;
    bindRowLinks(view());
    $('#filters').addEventListener('submit', (ev) => {
      ev.preventDefault();
      const p = new URLSearchParams();
      for (const [k, v] of new FormData(ev.target)) if (v) p.set(k, v);
      location.hash = '#/all' + (p.toString() ? '?' + p : '');
    });
    $('#export').addEventListener('click', async () => {
      try {
        const res = await api('/expenses/export.csv?' + q.toString(), { raw: true });
        const url = URL.createObjectURL(await res.blob());
        const a = document.createElement('a'); a.href = url; a.download = `mysticmap-expenses-${today()}.csv`; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
      } catch (err) { toast(err.message, true); }
    });
  }

  // ---------- Admin ----------
  async function renderAdmin(tab) {
    const tabs = [['users', 'People'], ['matrix', 'Approval matrix'], ['fx', 'Exchange rates'], ['org', 'Departments & categories'], ['settings', 'Settings']];
    view().innerHTML = `<div class="page-head"><div><h1>Admin</h1><div class="muted">Set up people, approval routes and currencies.</div></div></div>
      <div class="tabs">${tabs.map(([k, l]) => `<a href="#/admin/${k}" class="${k === tab ? 'active' : ''}">${l}</a>`).join('')}</div><div id="admin-body"><div class="spinner"></div></div>`;
    const body = $('#admin-body');
    if (tab === 'users') return adminUsers(body);
    if (tab === 'matrix') return adminMatrix(body);
    if (tab === 'fx') return adminFx(body);
    if (tab === 'org') return adminOrg(body);
    if (tab === 'settings') return adminSettings(body);
  }

  async function adminUsers(body) {
    const { users } = await api('/admin/users');
    body.innerHTML = `<div class="actions" style="margin-bottom:12px;justify-content:flex-end"><button class="btn primary" id="add-user">${ICON.plus} Add person</button></div>
      <div class="card flush"><table class="data"><thead><tr><th>Name</th><th class="hide-mobile">Email</th><th>Role</th><th class="hide-mobile">Department</th><th class="hide-mobile">Manager (approver)</th><th></th></tr></thead><tbody>
      ${users.map((u) => `<tr><td><b>${esc(u.name)}</b>${u.active ? '' : ' <span class="tag">inactive</span>'}<div class="muted small show-mobile">${esc(u.email)}</div></td>
        <td class="hide-mobile">${esc(u.email)}</td><td>${roleLabel(u.role)}</td><td class="hide-mobile">${esc(u.department || '—')}</td><td class="hide-mobile">${esc(u.manager || '—')}</td>
        <td class="right"><button class="btn small" data-edit="${u.id}">Edit</button></td></tr>`).join('')}
      </tbody></table></div>`;
    const edit = (u) => {
      const isNew = !u; u = u || { role: 'employee', active: true };
      const m = openModal(`${modalHead(isNew ? 'Add person' : 'Edit ' + u.name)}<form class="grid" id="uf">
        <div class="grid two">
          <label class="field">Full name<input name="name" required value="${esc(u.name || '')}"></label>
          <label class="field">Email<input type="email" name="email" required value="${esc(u.email || '')}"></label>
          <label class="field">Role<select name="role">${['employee', 'manager', 'finance', 'admin'].map((r) => `<option value="${r}" ${u.role === r ? 'selected' : ''}>${roleLabel(r)}</option>`).join('')}</select></label>
          <label class="field">Department<select name="department_id"><option value="">None</option>${S.meta.departments.map((d) => `<option value="${d.id}" ${u.department_id === d.id ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select></label>
          <label class="field">Manager <span class="hint">Approves their expenses on "manager" steps</span><select name="manager_id"><option value="">None</option>${users.filter((x) => x.id !== u.id && x.active).map((x) => `<option value="${x.id}" ${u.manager_id === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
          <label class="field">${isNew ? 'Password' : 'New password'} <span class="hint">${isNew ? 'At least 8 characters' : 'Leave blank to keep current'}</span><input type="text" name="password" autocomplete="new-password" ${isNew ? 'required minlength="8"' : ''}></label>
        </div>
        <label class="check"><input type="checkbox" name="active" ${u.active ? 'checked' : ''}> Active (can sign in)</label>
        <div id="uf-err"></div>
        <div class="actions" style="justify-content:flex-end"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Save</button></div></form>`);
      $$('[data-close]', m.el).forEach((b) => b.addEventListener('click', m.close));
      $('#uf', m.el).addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const f = Object.fromEntries(new FormData(ev.target));
        f.active = ev.target.active.checked;
        try { await api(isNew ? '/admin/users' : `/admin/users/${u.id}`, { method: isNew ? 'POST' : 'PUT', body: f }); m.close(); toast('Saved'); await loadMeta(); adminUsers(body); } catch (err) { $('#uf-err', m.el).innerHTML = `<div class="error-box">${esc(err.message)}</div>`; }
      });
    };
    $('#add-user').addEventListener('click', () => edit(null));
    $$('[data-edit]', body).forEach((b) => b.addEventListener('click', () => edit(users.find((u) => u.id === Number(b.dataset.edit)))));
  }

  async function adminMatrix(body) {
    const [{ rules }, { users }] = await Promise.all([api('/admin/rules'), api('/admin/users')]);
    const base = S.meta.base_currency;
    const range = (r) => `${money(r.min_amount, base)} ${r.max_amount !== null ? '– under ' + money(r.max_amount, base) : 'and above'}`;
    const stepText = (s) => (s.approver_type === 'manager' ? "Employee's manager" : s.approver_type === 'role' ? `Any ${roleLabel(s.approver_role)}` : esc(s.approver_name || 'User'));
    body.innerHTML = `<div class="card" style="background:var(--brand-soft);border-color:#c7d2fe">
        <b>How the matrix works.</b> When someone submits an expense, the app converts it to ${esc(base)} and picks the most specific active rule that matches its department, category and amount
        (rules for a specific department or category win over "Any"; then the lower priority number wins). The expense then goes through that rule's steps in order. Nobody can approve their own expense,
        and if a step has no one to approve it (for example, no manager set), it goes to an Admin.</div>
      <div class="actions" style="margin-bottom:12px;justify-content:flex-end"><button class="btn primary" id="add-rule">${ICON.plus} Add rule</button></div>
      <div class="card flush"><table class="data"><thead><tr><th>Rule</th><th>Department</th><th>Category</th><th>Amount (${esc(base)})</th><th>Approval steps</th><th></th></tr></thead><tbody>
      ${rules.map((r) => `<tr><td><b>${esc(r.name)}</b>${r.active ? '' : ' <span class="tag">off</span>'}<div class="muted small">Priority ${r.priority}</div></td>
        <td>${esc(r.department || 'Any')}</td><td>${esc(r.category || 'Any')}</td><td class="small">${range(r)}</td>
        <td class="small">${r.steps.map((s, i) => `${i + 1}. ${stepText(s)}`).join('<br>')}</td>
        <td class="right"><button class="btn small" data-edit="${r.id}">Edit</button></td></tr>`).join('') || '<tr><td colspan="6" class="empty">No rules yet. Every expense will go to the employee\'s manager.</td></tr>'}
      </tbody></table></div>`;

    const edit = (r) => {
      const isNew = !r; r = r || { name: '', min_amount: 0, max_amount: null, priority: 100, active: 1, steps: [{ approver_type: 'manager' }] };
      let steps = r.steps.map((s) => ({ ...s }));
      const m = openModal(`${modalHead(isNew ? 'Add approval rule' : 'Edit rule')}<form class="grid" id="rf">
        <label class="field">Rule name<input name="name" required value="${esc(r.name)}" placeholder="e.g. Sales travel above 25,000"></label>
        <div class="grid two">
          <label class="field">Department<select name="department_id"><option value="">Any department</option>${S.meta.departments.map((d) => `<option value="${d.id}" ${r.department_id === d.id ? 'selected' : ''}>${esc(d.name)}</option>`).join('')}</select></label>
          <label class="field">Category<select name="category"><option value="">Any category</option>${S.meta.categories.map((c) => `<option ${r.category === c.name ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
          <label class="field">From amount (${esc(base)})<input type="number" name="min_amount" min="0" step="0.01" value="${r.min_amount}"></label>
          <label class="field">Up to (not including) <span class="hint">Blank = no upper limit</span><input type="number" name="max_amount" min="0" step="0.01" value="${r.max_amount ?? ''}"></label>
          <label class="field">Priority <span class="hint">Lower wins when rules overlap</span><input type="number" name="priority" value="${r.priority}"></label>
          <label class="check" style="align-self:end"><input type="checkbox" name="active" ${r.active ? 'checked' : ''}> Rule is active</label>
        </div>
        <div><h3>Approval steps (in order)</h3><div id="steps"></div><button type="button" class="btn small" id="add-step">${ICON.plus} Add step</button></div>
        <div id="rf-err"></div>
        <div class="actions" style="justify-content:space-between">${isNew ? '<span></span>' : '<button type="button" class="btn danger" id="del-rule">Delete rule</button>'}
          <span class="actions"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Save rule</button></span></div></form>`, { wide: true });
      $$('[data-close]', m.el).forEach((b) => b.addEventListener('click', m.close));
      const drawSteps = () => {
        $('#steps', m.el).innerHTML = steps.map((s, i) => `<div class="step-row" data-i="${i}"><span class="n">${i + 1}</span>
          <select data-k="approver_type"><option value="manager" ${s.approver_type === 'manager' ? 'selected' : ''}>Employee's manager</option>
            <option value="role" ${s.approver_type === 'role' ? 'selected' : ''}>Anyone with role…</option><option value="user" ${s.approver_type === 'user' ? 'selected' : ''}>Specific person…</option></select>
          ${s.approver_type === 'role' ? `<select data-k="approver_role">${['manager', 'finance', 'admin'].map((x) => `<option value="${x}" ${s.approver_role === x ? 'selected' : ''}>${roleLabel(x)}</option>`).join('')}</select>`
            : s.approver_type === 'user' ? `<select data-k="approver_user_id"><option value="">Pick…</option>${users.filter((u) => u.active).map((u) => `<option value="${u.id}" ${s.approver_user_id === u.id ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select>` : '<span></span>'}
          <button type="button" class="btn small danger" data-rm aria-label="Remove step">&times;</button></div>`).join('');
        $$('.step-row', m.el).forEach((row) => {
          const i = Number(row.dataset.i);
          $$('select', row).forEach((sel) => sel.addEventListener('change', () => {
            const k = sel.dataset.k;
            steps[i][k] = k === 'approver_user_id' ? Number(sel.value) || null : sel.value;
            if (k === 'approver_type') { if (sel.value === 'role') steps[i].approver_role ||= 'finance'; drawSteps(); }
          }));
          $('[data-rm]', row).addEventListener('click', () => { steps.splice(i, 1); drawSteps(); });
        });
      };
      drawSteps();
      $('#add-step', m.el).addEventListener('click', () => { steps.push({ approver_type: 'role', approver_role: 'finance' }); drawSteps(); });
      $('#del-rule', m.el)?.addEventListener('click', async () => {
        if (!(await confirmBox(`Delete rule "${r.name}"?`, { okLabel: 'Delete', danger: true }))) return;
        try { await api(`/admin/rules/${r.id}`, { method: 'DELETE' }); toast('Rule deleted'); adminMatrix(body); } catch (err) { toast(err.message, true); }
      });
      $('#rf', m.el).addEventListener('submit', async (ev) => {
        ev.preventDefault();
        const f = Object.fromEntries(new FormData(ev.target));
        f.active = ev.target.active.checked; f.steps = steps;
        try { await api(isNew ? '/admin/rules' : `/admin/rules/${r.id}`, { method: isNew ? 'POST' : 'PUT', body: f }); m.close(); toast('Rule saved'); adminMatrix(body); } catch (err) { $('#rf-err', m.el).innerHTML = `<div class="error-box">${esc(err.message)}</div>`; }
      });
    };
    $('#add-rule').addEventListener('click', () => edit(null));
    $$('[data-edit]', body).forEach((b) => b.addEventListener('click', () => edit(rules.find((r) => r.id === Number(b.dataset.edit)))));
  }

  async function adminFx(body) {
    const { base, rates } = await api('/admin/fx');
    const enabled = S.meta.currencies.map((c) => c.code);
    body.innerHTML = `<div class="card"><p style="margin-top:0">Rates show how many <b>${esc(base)}</b> one unit of each currency is worth. The server pulls live rates every 6 hours.
      A rate you set by hand is kept until you switch it back to automatic. Employees can still change the rate on an expense to match their bank or card statement.</p>
      <div class="actions"><button class="btn primary" id="fx-refresh">Refresh live rates now</button></div></div>
      <div class="card flush"><table class="data"><thead><tr><th>Currency</th><th class="num">1 unit = ${esc(base)}</th><th>Source</th><th class="hide-mobile">Updated</th><th></th></tr></thead><tbody>
      ${rates.filter((r) => r.currency !== base).map((r) => `<tr><td><b>${esc(r.currency)}</b>${enabled.includes(r.currency) ? '' : ' <span class="tag">not offered</span>'}</td>
        <td class="num"><input type="number" step="any" min="0" value="${Number(r.rate_to_base.toFixed(6))}" data-cur="${esc(r.currency)}" style="max-width:140px;text-align:right"></td>
        <td>${r.source === 'manual' ? '<span class="tag">manual</span>' : r.source === 'live' ? '<span class="pill approved">live</span>' : '<span class="tag">default</span>'}</td>
        <td class="hide-mobile small muted">${fmtDateTime(r.updated_at)}</td>
        <td class="right">${r.source === 'manual' ? `<button class="btn small" data-auto="${esc(r.currency)}">Use automatic</button>` : ''}</td></tr>`).join('')}
      </tbody></table></div>
      <div class="card"><h3>Add a currency rate</h3><form class="actions" id="fx-add"><input name="cur" placeholder="Code, e.g. HKD" maxlength="3" style="max-width:140px" required>
        <input name="rate" type="number" step="any" min="0" placeholder="1 unit = ? ${esc(base)}" style="max-width:200px" required><button class="btn">Add</button></form>
        <p class="muted small">To offer a currency in the expense form, add it to the currency list under Settings.</p></div>`;
    $$('input[data-cur]', body).forEach((inp) => inp.addEventListener('change', async () => {
      try { await api(`/admin/fx/${inp.dataset.cur}`, { method: 'PUT', body: { rate_to_base: Number(inp.value) } }); toast(`${inp.dataset.cur} rate saved`); await loadMeta(); adminFx(body); } catch (err) { toast(err.message, true); }
    }));
    $$('[data-auto]', body).forEach((b) => b.addEventListener('click', async () => {
      await api(`/admin/fx/${b.dataset.auto}/auto`, { method: 'POST' });
      try { await api('/admin/fx/refresh', { method: 'POST' }); toast('Switched to live rate'); } catch (err) { toast('Switched to automatic. ' + err.message, true); }
      await loadMeta(); adminFx(body);
    }));
    $('#fx-refresh').addEventListener('click', async (ev) => {
      ev.target.disabled = true;
      try { const r = await api('/admin/fx/refresh', { method: 'POST' }); toast(`Updated ${r.updated} rates`); await loadMeta(); adminFx(body); } catch (err) { toast(err.message, true); ev.target.disabled = false; }
    });
    $('#fx-add').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const f = new FormData(ev.target);
      try { await api(`/admin/fx/${String(f.get('cur')).toUpperCase()}`, { method: 'PUT', body: { rate_to_base: Number(f.get('rate')) } }); toast('Rate added'); await loadMeta(); adminFx(body); } catch (err) { toast(err.message, true); }
    });
  }

  async function adminOrg(body) {
    const m = S.meta;
    body.innerHTML = `<div class="grid two" style="align-items:start">
      <div class="card"><h2>Departments</h2>${m.departments.map((d) => `<div class="list-item" style="padding:8px 0"><div class="main">${esc(d.name)}</div><button class="btn small" data-rn="${d.id}">Rename</button><button class="btn small danger" data-dd="${d.id}">Delete</button></div>`).join('')}
        <form class="actions" id="dep-add" style="margin-top:10px"><input name="name" placeholder="New department" required style="flex:1"><button class="btn">Add</button></form></div>
      <div class="card"><h2>Expense categories</h2>${m.categories.map((c) => `<div class="list-item" style="padding:8px 0"><div class="main">${esc(c.name)}</div><button class="btn small danger" data-dc="${c.id}">Remove</button></div>`).join('')}
        <form class="actions" id="cat-add" style="margin-top:10px"><input name="name" placeholder="New category" required style="flex:1"><button class="btn">Add</button></form></div></div>`;
    const reload = async () => { await loadMeta(); adminOrg(body); };
    const go = async (fn, msg) => { try { await fn(); toast(msg); reload(); } catch (err) { toast(err.message, true); } };
    $('#dep-add').addEventListener('submit', (ev) => { ev.preventDefault(); go(() => api('/admin/departments', { body: { name: ev.target.name.value } }), 'Department added'); });
    $('#cat-add').addEventListener('submit', (ev) => { ev.preventDefault(); go(() => api('/admin/categories', { body: { name: ev.target.name.value } }), 'Category added'); });
    $$('[data-dd]', body).forEach((b) => b.addEventListener('click', async () => { if (await confirmBox('Delete this department? People in it will have no department, and rules for it are removed.', { okLabel: 'Delete', danger: true })) go(() => api(`/admin/departments/${b.dataset.dd}`, { method: 'DELETE' }), 'Department deleted'); }));
    $$('[data-dc]', body).forEach((b) => b.addEventListener('click', () => go(() => api(`/admin/categories/${b.dataset.dc}`, { method: 'DELETE' }), 'Category removed')));
    $$('[data-rn]', body).forEach((b) => b.addEventListener('click', () => {
      const d = m.departments.find((x) => x.id === Number(b.dataset.rn));
      const mm = openModal(`${modalHead('Rename department')}<form id="rn" class="grid"><input name="name" value="${esc(d.name)}" required><div class="actions" style="justify-content:flex-end"><button type="button" class="btn" data-close>Cancel</button><button class="btn primary">Save</button></div></form>`);
      $$('[data-close]', mm.el).forEach((x) => x.addEventListener('click', mm.close));
      $('#rn', mm.el).addEventListener('submit', (ev) => { ev.preventDefault(); mm.close(); go(() => api(`/admin/departments/${d.id}`, { method: 'PUT', body: { name: ev.target.name.value } }), 'Renamed'); });
    }));
  }

  function adminSettings(body) {
    const m = S.meta;
    body.innerHTML = `<form class="card grid" id="sf" style="max-width:640px">
      <label class="field">Company name<input name="company_name" value="${esc(m.company_name)}"></label>
      <label class="field">Base currency <span class="hint">All expenses are converted to this currency for approvals and reports. Changing it does not change amounts already submitted, and approval matrix limits are not converted.</span>
        <input name="base_currency" maxlength="3" value="${esc(m.base_currency)}" style="max-width:120px;text-transform:uppercase"></label>
      <label class="field">Currencies offered on the expense form <span class="hint">Comma separated ISO codes</span><input name="enabled_currencies" value="${esc(m.currencies.map((c) => c.code).join(', '))}"></label>
      <div class="actions"><button class="btn primary">Save settings</button></div></form>`;
    $('#sf').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const f = Object.fromEntries(new FormData(ev.target));
      if (f.base_currency.toUpperCase() !== m.base_currency && !(await confirmBox(`Change the base currency from ${m.base_currency} to ${f.base_currency.toUpperCase()}? Review the approval matrix amounts afterwards.`, { okLabel: 'Change' }))) return;
      try { await api('/admin/settings', { method: 'PUT', body: f }); toast('Settings saved'); await loadMeta(); renderShell('#/admin'); adminSettings(body); } catch (err) { toast(err.message, true); }
    });
  }

  // ---------- Profile ----------
  function renderProfile() {
    const u = S.user;
    view().innerHTML = `<div class="page-head"><div><h1>${esc(u.name)}</h1><div class="muted">${esc(u.email)}</div></div><button class="btn" id="logout">Sign out</button></div>
      <div class="grid two" style="align-items:start">
        <div class="card"><h2>Your details</h2><dl class="kv"><dt>Role</dt><dd>${roleLabel(u.role)}</dd><dt>Department</dt><dd>${esc(u.department || '—')}</dd><dt>Manager</dt><dd>${esc(u.manager || '—')}</dd></dl>
          <p class="muted small">Ask an admin to change these.</p></div>
        <form class="card grid" id="pw"><h2>Change password</h2>
          <label class="field">Current password<input type="password" name="current" autocomplete="current-password" required></label>
          <label class="field">New password<input type="password" name="next" autocomplete="new-password" minlength="8" required></label>
          <div class="actions"><button class="btn primary">Update password</button></div></form>
        <div class="card" id="install-card" hidden><h2>Install the app</h2><p class="muted">Add MysticMap Expenses to your home screen for quick access.</p><button class="btn primary" id="install-btn">Install</button></div>
      </div>`;
    $('#logout').addEventListener('click', logout);
    $('#pw').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const f = Object.fromEntries(new FormData(ev.target));
      try { await api('/me/password', { body: f }); toast('Password updated'); ev.target.reset(); } catch (err) { toast(err.message, true); }
    });
    if (deferredInstall) {
      $('#install-card').hidden = false;
      $('#install-btn').addEventListener('click', async () => { deferredInstall.prompt(); deferredInstall = null; $('#install-card').hidden = true; });
    }
  }

  // ---------- PWA ----------
  let deferredInstall = null;
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstall = e; });
  if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));

  window.addEventListener('hashchange', render);
  render();
})();
