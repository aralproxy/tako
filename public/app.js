/* Tako Panel — front-end (vanilla, no build step) */

const root = document.getElementById('root');
const modalRoot = document.getElementById('modal-root');
const toastRoot = document.getElementById('toasts');

const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const fmtBytes = (bytes) => {
  const n = Number(bytes || 0);
  if (n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
};

const fmtDate = (ts) => (ts ? new Date(ts).toLocaleDateString('fa-IR') : '—');

const fmtAgo = (ts) => {
  if (!ts) return '—';
  const diff = Date.now() - Number(ts);
  if (diff < 60_000) return 'همین حالا';
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} دقیقه پیش`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} ساعت پیش`;
  return `${Math.floor(diff / 86_400_000)} روز پیش`;
};

const dayLeft = (ts) => {
  if (!ts) return 'نامحدود';
  const d = Math.ceil((Number(ts) - Date.now()) / 86_400_000);
  return d > 0 ? `${d} روز` : 'منقضی';
};

let boot = null;
let currentView = 'dashboard';
let logsTimer = null;
const viewCache = {};

async function api(path, options = {}) {
  const init = { credentials: 'same-origin', headers: { 'x-requested-with': 'tako' } };
  if (options.body !== undefined) {
    init.method = options.method || 'POST';
    init.headers['content-type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  } else if (options.method) {
    init.method = options.method;
  }
  const res = await fetch(`/api${path}`, init);
  let data = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok) {
    const err = new Error(data?.error || `HTTP ${res.status}`);
    err.status = res.status;
    err.data = data;
    if (res.status === 401 && !path.startsWith('/login') && !path.startsWith('/bootstrap')) {
      bootApp();
    }
    throw err;
  }
  return data;
}

function toast(message, type = '') {
  const node = document.createElement('div');
  node.className = `toast ${type}`;
  node.textContent = message;
  toastRoot.appendChild(node);
  setTimeout(() => node.remove(), 3600);
}

async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('کپی شد', 'ok');
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    toast('کپی شد', 'ok');
  }
}

/* ------------------------------------------------------------------ modal */

function closeModal() {
  modalRoot.innerHTML = '';
}

function fieldHtml(f) {
  const value = f.value ?? '';
  const attrs = [
    f.min !== undefined ? `min="${f.min}"` : '',
    f.max !== undefined ? `max="${f.max}"` : '',
    f.step ? `step="${f.step}"` : '',
    f.placeholder ? `placeholder="${esc(f.placeholder)}"` : '',
    f.required ? 'required' : '',
    f.disabled ? 'disabled' : '',
  ]
    .filter(Boolean)
    .join(' ');
  if (f.type === 'select') {
    return `<div class="field"><label>${esc(f.label)}</label>
      <select name="${esc(f.name)}" ${attrs}>
        ${(f.options || [])
          .map((o) => {
            const val = typeof o === 'string' ? o : o.value;
            const label = typeof o === 'string' ? o : o.label;
            return `<option value="${esc(val)}" ${String(val) === String(value) ? 'selected' : ''}>${esc(label)}</option>`;
          })
          .join('')}
      </select>${f.hint ? `<span class="hint">${esc(f.hint)}</span>` : ''}</div>`;
  }
  if (f.type === 'textarea') {
    return `<div class="field"><label>${esc(f.label)}</label>
      <textarea name="${esc(f.name)}" rows="${f.rows || 4}" ${attrs}>${esc(value)}</textarea>
      ${f.hint ? `<span class="hint">${esc(f.hint)}</span>` : ''}</div>`;
  }
  if (f.type === 'checkbox') {
    return `<div class="field"><label style="display:flex;gap:8px;align-items:center;color:var(--text)">
      <input type="checkbox" name="${esc(f.name)}" ${value ? 'checked' : ''} style="width:16px;height:16px" /> ${esc(f.label)}</label></div>`;
  }
  return `<div class="field"><label>${esc(f.label)}</label>
    <input type="${f.type || 'text'}" name="${esc(f.name)}" value="${esc(value)}" ${attrs} />
    ${f.hint ? `<span class="hint">${esc(f.hint)}</span>` : ''}</div>`;
}

function openModal({ title, body, wide, footer = '' }) {
  modalRoot.innerHTML = `
    <div class="modal-backdrop">
      <div class="modal ${wide ? 'wide' : ''}" role="dialog" aria-modal="true">
        <div class="modal-header">
          <h3>${esc(title)}</h3>
          <button class="icon-btn" data-close aria-label="بستن">✕</button>
        </div>
        <div class="modal-body">${body}</div>
        ${footer ? `<div class="modal-footer">${footer}</div>` : ''}
      </div>
    </div>`;
  modalRoot.querySelector('[data-close]').onclick = closeModal;
  modalRoot.querySelector('.modal-backdrop').addEventListener('click', (e) => {
    if (e.target.classList.contains('modal-backdrop')) closeModal();
  });
  return modalRoot.querySelector('.modal');
}

function openForm({ title, fields, submitLabel = 'ذخیره', onSubmit, wide }) {
  const fieldMarkup = fields.map(fieldHtml).join('');
  const modal = openModal({
    title,
    wide,
    body: `<form id="modal-form">${fieldMarkup}</form>`,
    footer: `<button class="btn ghost" data-close>انصراف</button>
             <button class="btn primary" id="modal-submit">${esc(submitLabel)}</button>`,
  });
  modal.querySelectorAll('[data-close]').forEach((b) => (b.onclick = closeModal));
  const form = modal.querySelector('#modal-form');
  const submit = modal.querySelector('#modal-submit');
  const collect = () => {
    const data = new FormData(form);
    const out = {};
    for (const f of fields) {
      if (f.type === 'checkbox') out[f.name] = form.elements[f.name].checked;
      else out[f.name] = data.get(f.name);
    }
    return out;
  };
  submit.onclick = async () => {
    if (!form.reportValidity()) return;
    submit.disabled = true;
    try {
      await onSubmit(collect());
      closeModal();
    } catch (err) {
      toast(err.data?.error ? `${err.message}` : err.message, 'error');
    } finally {
      submit.disabled = false;
    }
  };
  form.onsubmit = (e) => {
    e.preventDefault();
    submit.click();
  };
  return modal;
}

/* ------------------------------------------------------------------- auth */

function renderAuth(error) {
  const setup = boot?.setupRequired;
  root.innerHTML = `
    <div class="auth">
      <div class="auth-card">
        <div class="brand">
          <div class="brand-mark">T</div>
          <div>
            <h1>${esc(boot?.panelName || 'Tako')}</h1>
            <small>CONTROL PANEL</small>
          </div>
        </div>
        <p class="auth-sub">${setup ? 'برای شروع یک رمز عبور مدیر تعیین کنید.' : 'برای ورود به پنل رمز عبور مدیر را وارد کنید.'}</p>
        ${error ? `<p style="color:var(--danger);font-size:13px">${esc(error)}</p>` : ''}
        <form id="auth-form">
          <div class="field">
            <label>رمز عبور</label>
            <input type="password" name="password" autocomplete="${setup ? 'new-password' : 'current-password'}" required minlength="6" autofocus />
            ${setup ? '<span class="hint">حداقل ۶ کاراکتر</span>' : ''}
          </div>
          ${setup ? `<div class="field"><label>تکرار رمز عبور</label><input type="password" name="confirm" required minlength="6" /></div>` : ''}
          <button class="btn primary" style="width:100%;justify-content:center;margin-top:6px">
            ${setup ? 'ساخت پنل' : 'ورود'}
          </button>
        </form>
        <p class="muted small" style="margin-top:18px">حالت اجرا: <span class="mono">${esc(boot?.coreMode || 'edge')}</span> · نسخه ${esc(boot?.version || '')}</p>
      </div>
    </div>`;
  root.querySelector('#auth-form').onsubmit = async (e) => {
    e.preventDefault();
    const form = e.target;
    const password = form.password.value;
    try {
      if (setup) {
        if (password !== form.confirm.value) return renderAuth('رمزها یکسان نیستند');
        await api('/setup', { body: { password } });
      } else {
        await api('/login', { body: { password } });
      }
      await bootApp();
    } catch (err) {
      const messages = {
        'invalid-password': 'رمز عبور نادرست است',
        'password-too-short': 'رمز عبور باید حداقل ۶ کاراکتر باشد',
        'too-many-attempts': 'تلاش بیش از حد؛ کمی بعد دوباره امتحان کنید',
        'already-initialized': 'پنل قبلاً راه‌اندازی شده است',
      };
      renderAuth(messages[err.message] || err.message);
    }
  };
}

/* ----------------------------------------------------------------- shell */

const NAV = [
  ['dashboard', 'داشبورد', '◈'],
  ['users', 'کاربران', '☰'],
  ['inbounds', 'اینباندها', '⌁'],
  ['groups', 'گروه‌های ساب', '❏'],
  ['nodes', 'نودها', '◉'],
  ['scanner', 'اسکنر', '⌗'],
  ['logs', 'لاگ‌ها', '≡'],
  ['settings', 'تنظیمات', '⚙'],
];

function renderShell() {
  root.innerHTML = `
    <div class="app">
      <aside class="sidebar">
        <div class="brand">
          <div class="brand-mark">T</div>
          <div>
            <h1>${esc(boot.panelName)}</h1>
            <small>CONTROL PANEL</small>
          </div>
        </div>
        <nav class="nav">
          ${NAV.map(
            ([key, label, icon]) =>
              `<button data-view="${key}" class="${key === currentView ? 'active' : ''}"><span class="ico">${icon}</span>${label}</button>`,
          ).join('')}
        </nav>
        <div class="sidebar-footer">
          <span class="pill"><span class="badge ${boot.coreMode === 'native' ? 'gold' : 'ok'}">${boot.coreMode}</span> حالت هسته</span>
          <span class="pill">نسخه ${esc(boot.version)}</span>
          <button class="btn sm ghost" id="logout-btn" style="justify-content:center">خروج</button>
        </div>
      </aside>
      <main class="main">
        <div class="topbar">
          <div>
            <h2 id="view-title">داشبورد</h2>
            <div class="sub" id="view-sub"></div>
          </div>
          <div class="topbar-actions" id="view-actions"></div>
        </div>
        <div id="view"></div>
      </main>
    </div>`;

  root.querySelectorAll('[data-view]').forEach((btn) => {
    btn.onclick = () => setView(btn.dataset.view);
  });
  root.querySelector('#logout-btn').onclick = async () => {
    await api('/logout', { method: 'POST', body: {} });
    boot = null;
    bootApp();
  };
  setView(currentView);
}

async function setView(name) {
  currentView = name;
  if (logsTimer) {
    clearInterval(logsTimer);
    logsTimer = null;
  }
  root.querySelectorAll('[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === name));
  const meta = {
    dashboard: ['داشبورد', 'نمای کلی پنل، ترافیک و اتصالات زنده'],
    users: ['کاربران', 'ساخت و مدیریت اشتراک‌ها، حجم، انقضا و محدودیت‌ها'],
    inbounds: ['اینباندها', 'پروتکل‌ها و ترابردهایی که سرور روی آن‌ها گوش می‌دهد'],
    groups: ['گروه‌های ساب', 'چند کانفیگ در یک صفحه اشتراک عمومی'],
    nodes: ['نودها', 'سرورهای لبه و سلامت اتصال آن‌ها'],
    scanner: ['اسکنر', 'بررسی TCP و تأخیر آدرس‌ها'],
    logs: ['لاگ‌ها', 'رویدادهای زنده پنل و تونل‌ها'],
    settings: ['تنظیمات', 'پیکربندی پنل، رمز عبور و پشتیبان‌گیری'],
  }[name] || ['', ''];
  root.querySelector('#view-title').textContent = meta[0];
  root.querySelector('#view-sub').textContent = meta[1];
  root.querySelector('#view-actions').innerHTML = '';
  const view = root.querySelector('#view');
  view.innerHTML = '<div class="card"><div class="empty">در حال بارگذاری…</div></div>';
  try {
    await VIEWS[name](view);
  } catch (err) {
    view.innerHTML = `<div class="card"><div class="empty">خطا: ${esc(err.message)}</div></div>`;
  }
}

/* --------------------------------------------------------------- dashboard */

const VIEWS = {
  async dashboard(view) {
    const data = await api('/overview');
    const maxTraffic = Math.max(1, ...(data.traffic || []).map((t) => t.bytes));
    const bars = (data.traffic || [])
      .slice(-24)
      .map(
        (t) =>
          `<div class="bar" style="height:${Math.max(2, Math.round((t.bytes / maxTraffic) * 100))}%" data-label="${new Date(t.hour).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' })} · ${fmtBytes(t.bytes)}"></div>`,
      )
      .join('');

    view.innerHTML = `
      <div class="grid cols-4">
        <div class="card stat"><div class="label">کاربران</div><div class="value">${data.totals.users}</div><div class="note">${data.totals.activeUsers} فعال · ${data.totals.expiredUsers} منقضی</div></div>
        <div class="card stat"><div class="label">ترافیک کل</div><div class="value">${fmtBytes(data.totals.trafficBytes)}</div><div class="note">↑ ${fmtBytes(data.totals.upBytes)} · ↓ ${fmtBytes(data.totals.downBytes)}</div></div>
        <div class="card stat"><div class="label">اتصالات زنده</div><div class="value">${data.totals.online}</div><div class="note">تونل‌های در حال اجرا</div></div>
        <div class="card stat"><div class="label">اینباندها</div><div class="value">${data.inbounds.filter((i) => i.enabled).length}</div><div class="note">از ${data.inbounds.length} تعریف‌شده</div></div>
      </div>

      <div class="grid cols-2" style="margin-top:14px">
        <div class="card">
          <h3>ترافیک ۲۴ ساعت گذشته <span class="badge gold">${fmtBytes((data.traffic || []).reduce((a, t) => a + t.bytes, 0))}</span></h3>
          <div class="chart">${bars || '<div class="empty">هنوز ترافیکی ثبت نشده است</div>'}</div>
        </div>
        <div class="card">
          <h3>وضعیت هسته</h3>
          <dl class="kv">
            <dt>حالت اجرا</dt><dd class="mono">${esc(data.coreMode)}</dd>
            <dt>هاست عمومی</dt><dd class="mono">${esc(data.host)}</dd>
            <dt>Xray</dt><dd>${data.core?.processes?.xray?.running ? '<span class="badge ok">در حال اجرا</span>' : `<span class="badge off">${data.core?.binaries?.xray?.found ? 'متوقف' : 'نصب نشده'}</span>`}</dd>
            <dt>sing-box</dt><dd>${data.core?.processes?.['sing-box']?.running ? '<span class="badge ok">در حال اجرا</span>' : `<span class="badge off">${data.core?.binaries?.['sing-box']?.found ? 'متوقف' : 'نصب نشده'}</span>`}</dd>
          </dl>
          <h3 style="margin-top:18px">پرمصرف‌ترین کاربران</h3>
          ${
            data.topUsers.length
              ? data.topUsers
                  .map(
                    (u) =>
                      `<div class="inline" style="justify-content:space-between;padding:6px 0;border-bottom:1px solid var(--line-soft)">
                        <span>${esc(u.name)}</span><span class="muted small">${fmtBytes(u.usedBytes)}</span></div>`,
                  )
                  .join('')
              : '<p class="muted small">داده‌ای موجود نیست</p>'
          }
        </div>
      </div>

      <div class="card" style="margin-top:14px">
        <h3>اتصالات زنده <span class="badge">${data.connections.length}</span></h3>
        ${
          data.connections.length
            ? `<div class="table-wrap"><table><thead><tr><th>کاربر</th><th>اینباند</th><th>IP</th><th>↑</th><th>↓</th><th>شروع</th></tr></thead><tbody>
              ${data.connections
                .map(
                  (c) =>
                    `<tr><td>${esc(c.user || '—')}</td><td>${esc(c.inbound)}</td><td class="mono">${esc(c.ip)}</td><td>${fmtBytes(c.up)}</td><td>${fmtBytes(c.down)}</td><td class="muted small">${fmtAgo(c.since)}</td></tr>`,
                )
                .join('')}
            </tbody></table></div>`
            : '<div class="empty">هیچ اتصال فعالی نیست</div>'
        }
      </div>

      <div class="card" style="margin-top:14px">
        <h3>اینباندها</h3>
        <div class="table-wrap"><table><thead><tr><th>نام</th><th>پروتکل</th><th>ترابرد</th><th>امنیت</th><th>پورت</th><th>مسیر</th><th>وضعیت</th></tr></thead><tbody>
          ${data.inbounds
            .map(
              (i) => `<tr>
                <td>${esc(i.tag)}</td><td>${esc(i.protocolLabel)}</td><td>${esc(i.transport)}</td>
                <td>${esc(i.security)}</td><td class="mono">${i.port}</td><td class="mono small">${esc(i.path || '—')}</td>
                <td>${i.enabled ? (i.available ? '<span class="badge ok">فعال</span>' : '<span class="badge warn">نیازمند هسته بومی</span>') : '<span class="badge off">غیرفعال</span>'}</td>
              </tr>`,
            )
            .join('')}
        </tbody></table></div>
      </div>`;

    root.querySelector('#view-actions').innerHTML = `<button class="btn" id="refresh-dash">به‌روزرسانی</button>`;
    root.querySelector('#refresh-dash').onclick = () => setView('dashboard');
  },

  /* ------------------------------------------------------------------ users */

  async users(view) {
    const { users } = await api('/users');
    root.querySelector('#view-actions').innerHTML = `<button class="btn primary" id="new-user">+ کاربر جدید</button>`;
    root.querySelector('#new-user').onclick = () => createUserDialog();

    const row = (u) => {
      const pct = u.quotaBytes ? Math.min(100, Math.round((u.usedBytes / u.quotaBytes) * 100)) : 0;
      return `<tr data-name="${esc(u.name.toLowerCase())}">
        <td>
          <div><strong>${esc(u.name)}</strong> ${u.active ? '<span class="badge ok">فعال</span>' : `<span class="badge off">${u.disabledReason === 'expired' ? 'منقضی' : u.disabledReason === 'quota' ? 'اتمام حجم' : 'غیرفعال'}</span>`}</div>
          ${u.note ? `<div class="muted small">${esc(u.note)}</div>` : ''}
        </td>
        <td style="min-width:140px">
          <div class="small">${fmtBytes(u.usedBytes)} ${u.quotaBytes ? `/ ${fmtBytes(u.quotaBytes)}` : ''}</div>
          <div class="progress ${u.quotaBytes && u.usedBytes >= u.quotaBytes ? 'over' : ''}"><span style="width:${u.quotaBytes ? pct : 6}%"></span></div>
        </td>
        <td class="small">${dayLeft(u.expiresAt)}</td>
        <td class="small mono">${u.ipLimit ? u.ipLimit : '∞'}</td>
        <td class="small muted">${fmtAgo(u.lastOnlineAt)}</td>
        <td>
          <div class="row-actions">
            <button class="btn sm" data-act="links" data-id="${u.id}">لینک‌ها</button>
            <button class="btn sm ghost" data-act="edit" data-id="${u.id}">ویرایش</button>
            <button class="btn sm ghost" data-act="toggle" data-id="${u.id}" data-enabled="${u.enabled}">${u.enabled ? 'خاموش' : 'روشن'}</button>
            <button class="btn sm ghost" data-act="reset" data-id="${u.id}">ریست حجم</button>
            <button class="btn sm ghost" data-act="renew" data-id="${u.id}">+۳۰ روز</button>
            <button class="btn sm danger" data-act="delete" data-id="${u.id}">حذف</button>
          </div>
        </td>
      </tr>`;
    };

    view.innerHTML = `
      <div class="card">
        <div class="inline" style="margin-bottom:12px;justify-content:space-between">
          <input id="user-search" placeholder="جستجوی نام کاربر…" style="background:#0c0a07;border:1px solid var(--line);border-radius:10px;padding:9px 12px;min-width:220px" />
          <span class="muted small">${users.length} کاربر</span>
        </div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>کاربر</th><th>مصرف</th><th>انقضا</th><th>لیمیت IP</th><th>آخرین اتصال</th><th>عملیات</th></tr></thead>
            <tbody id="users-body">
              ${users.map(row).join('') || '<tr><td colspan="6"><div class="empty">کاربری ساخته نشده است</div></td></tr>'}
            </tbody>
          </table>
        </div>
      </div>`;

    const search = view.querySelector('#user-search');
    search.oninput = () => {
      const q = search.value.trim().toLowerCase();
      view.querySelectorAll('#users-body tr[data-name]').forEach((tr) => {
        tr.style.display = tr.dataset.name.includes(q) ? '' : 'none';
      });
    };

    view.querySelectorAll('[data-act]').forEach((btn) => {
      btn.onclick = async () => {
        const id = btn.dataset.id;
        const user = users.find((u) => u.id === id);
        if (!user) return;
        try {
          if (btn.dataset.act === 'links') return showLinks(user);
          if (btn.dataset.act === 'edit') return editUserDialog(user);
          if (btn.dataset.act === 'toggle') {
            await api(`/users/${id}`, { method: 'PATCH', body: { enabled: !user.enabled } });
            toast('وضعیت کاربر تغییر کرد', 'ok');
            return setView('users');
          }
          if (btn.dataset.act === 'reset') {
            await api(`/users/${id}`, { method: 'PATCH', body: { resetUsage: true } });
            toast('مصرف صفر شد', 'ok');
            return setView('users');
          }
          if (btn.dataset.act === 'renew') {
            await api(`/users/${id}`, { method: 'PATCH', body: { extendDays: 30 } });
            toast('۳۰ روز اضافه شد', 'ok');
            return setView('users');
          }
          if (btn.dataset.act === 'delete') {
            if (!confirm(`کاربر «${user.name}» حذف شود؟`)) return;
            await api(`/users/${id}`, { method: 'DELETE' });
            toast('کاربر حذف شد', 'ok');
            return setView('users');
          }
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    });
  },

  /* --------------------------------------------------------------- inbounds */

  async inbounds(view) {
    const { inbounds } = await api('/inbounds');
    root.querySelector('#view-actions').innerHTML = `<button class="btn primary" id="new-inbound">+ اینباند جدید</button>`;
    root.querySelector('#new-inbound').onclick = () => createInboundDialog();

    view.innerHTML = `
      <div class="card">
        <div class="table-wrap"><table>
          <thead><tr><th>نام</th><th>پروتکل</th><th>ترابرد / امنیت</th><th>پورت</th><th>مسیر</th><th>کاربران</th><th>وضعیت</th><th>عملیات</th></tr></thead>
          <tbody>
          ${
            inbounds
              .map(
                (i) => `<tr>
              <td><strong>${esc(i.tag)}</strong>${i.security === 'reality' ? '<div class="muted small mono">reality · ' + esc(i.settings?.publicKey?.slice(0, 12) || '') + '…</div>' : ''}</td>
              <td>${esc(i.protocolLabel)}</td>
              <td class="small">${esc(i.transport)} / ${esc(i.security)}</td>
              <td class="mono">${i.port}</td>
              <td class="mono small">${esc(i.path || '—')}</td>
              <td>${i.users}</td>
              <td>${i.enabled ? (i.available ? '<span class="badge ok">آماده</span>' : '<span class="badge warn">نیازمند هسته</span>') : '<span class="badge off">غیرفعال</span>'}</td>
              <td><div class="row-actions">
                <button class="btn sm ghost" data-act="toggle" data-id="${i.id}" data-enabled="${i.enabled}">${i.enabled ? 'خاموش' : 'روشن'}</button>
                <button class="btn sm ghost" data-act="edit" data-id="${i.id}">ویرایش</button>
                <button class="btn sm danger" data-act="delete" data-id="${i.id}">حذف</button>
              </div></td>
            </tr>`,
              )
              .join('') || '<tr><td colspan="8"><div class="empty">اینباندی وجود ندارد</div></td></tr>'
          }
          </tbody>
        </table></div>
        <p class="muted small" style="margin-top:12px">
          در حالت <span class="mono">edge</span> فقط <b>VLESS/Trojan روی WebSocket</b> داخل همین سرویس اجرا می‌شود
          (بدون نیاز به هسته بومی — مناسب Railway). برای Reality، gRPC، XHTTP، Hysteria2، TUIC و … حالت اجرا را
          روی <span class="mono">CORE_MODE=native</span> قرار دهید.
        </p>
      </div>`;

    view.querySelectorAll('[data-act]').forEach((btn) => {
      btn.onclick = async () => {
        const inbound = inbounds.find((i) => i.id === btn.dataset.id);
        if (!inbound) return;
        try {
          if (btn.dataset.act === 'toggle') {
            await api(`/inbounds/${inbound.id}`, { method: 'PATCH', body: { enabled: !inbound.enabled } });
            return setView('inbounds');
          }
          if (btn.dataset.act === 'edit') {
            return openForm({
              title: `ویرایش ${inbound.tag}`,
              fields: [
                { name: 'tag', label: 'نام', value: inbound.tag },
                { name: 'port', label: 'پورت عمومی', type: 'number', value: inbound.port, min: 1, max: 65535 },
                { name: 'path', label: 'مسیر WebSocket', value: inbound.path, hint: 'با / شروع شود' },
                { name: 'host', label: 'دامنه اختصاصی (اختیاری)', value: inbound.host, hint: 'خالی = دامنه پنل' },
                { name: 'sni', label: 'SNI', value: inbound.settings?.sni || '' },
                { name: 'alpn', label: 'ALPN', value: inbound.settings?.alpn || 'h2,http/1.1' },
              ],
              onSubmit: async (values) => {
                await api(`/inbounds/${inbound.id}`, {
                  method: 'PATCH',
                  body: {
                    tag: values.tag,
                    port: Number(values.port),
                    path: values.path,
                    host: values.host,
                    settings: { sni: values.sni, alpn: values.alpn },
                  },
                });
                toast('اینباند به‌روزرسانی شد', 'ok');
                setView('inbounds');
              },
            });
          }
          if (btn.dataset.act === 'delete') {
            if (!confirm(`اینباند «${inbound.tag}» حذف شود؟`)) return;
            await api(`/inbounds/${inbound.id}`, { method: 'DELETE' });
            toast('حذف شد', 'ok');
            setView('inbounds');
          }
        } catch (err) {
          toast(err.message, 'error');
        }
      };
    });
  },

  /* ----------------------------------------------------------------- groups */

  async groups(view) {
    const [{ groups }, { users }, { inbounds }] = await Promise.all([api('/groups'), api('/users'), api('/inbounds')]);
    root.querySelector('#view-actions').innerHTML = `<button class="btn primary" id="new-group">+ گروه جدید</button>`;
    root.querySelector('#new-group').onclick = () =>
      openForm({
        title: 'گروه اشتراک جدید',
        fields: [
          { name: 'name', label: 'نام گروه', required: true },
          { name: 'password', label: 'رمز صفحه (اختیاری)', type: 'text', hint: 'خالی = عمومی' },
        ],
        submitLabel: 'ساخت',
        onSubmit: async (v) => {
          await api('/groups', { body: v });
          toast('گروه ساخته شد', 'ok');
          setView('groups');
        },
      });

    view.innerHTML = `
      <div class="grid cols-2">
        ${
          groups
            .map(
              (g) => `<div class="card">
              <h3>${esc(g.name)} <span class="badge ${g.password ? 'warn' : 'gold'}">${g.password ? 'رمزدار' : 'عمومی'}</span></h3>
              <dl class="kv">
                <dt>کاربران</dt><dd>${g.users}</dd>
                <dt>اینباندها</dt><dd>${g.inbounds || 'همه'}</dd>
                <dt>لینک صفحه</dt><dd class="mono small">${esc(g.page)}</dd>
              </dl>
              <div class="inline" style="margin-top:12px">
                <button class="btn sm" data-copy="${esc(g.page)}">کپی لینک</button>
                <button class="btn sm ghost" data-edit="${g.id}">مدیریت</button>
                <button class="btn sm danger" data-delete="${g.id}">حذف</button>
              </div>
            </div>`,
            )
            .join('') || '<div class="card"><div class="empty">گروهی ساخته نشده است</div></div>'
        }
      </div>`;

    view.querySelectorAll('[data-copy]').forEach((b) => (b.onclick = () => copy(b.dataset.copy)));
    view.querySelectorAll('[data-delete]').forEach(
      (b) =>
        (b.onclick = async () => {
          if (!confirm('گروه حذف شود؟')) return;
          await api(`/groups/${b.dataset.delete}`, { method: 'DELETE' });
          toast('حذف شد', 'ok');
          setView('groups');
        }),
    );
    view.querySelectorAll('[data-edit]').forEach((b) => {
      b.onclick = () => {
        const group = groups.find((g) => g.id === b.dataset.edit);
        const body = `
          <div class="field"><label>نام گروه</label><input id="g-name" value="${esc(group.name)}" /></div>
          <div class="field"><label>رمز صفحه</label><input id="g-pass" value="${esc(group.password)}" placeholder="خالی = عمومی" /></div>
          <div class="field"><label>کاربران</label>
            <div class="checklist">${users
              .map(
                (u) =>
                  `<label><input type="checkbox" class="g-user" value="${u.id}" ${group.userIds.includes(u.id) ? 'checked' : ''}/> ${esc(u.name)}</label>`,
              )
              .join('') || '<span class="muted small">کاربری نیست</span>'}</div>
          </div>
          <div class="field"><label>اینباندها</label>
            <div class="checklist">${inbounds
              .map(
                (i) =>
                  `<label><input type="checkbox" class="g-inb" value="${i.id}" ${group.inboundIds.includes(i.id) ? 'checked' : ''}/> ${esc(i.tag)}</label>`,
              )
              .join('') || '<span class="muted small">اینباندی نیست</span>'}</div>
            <span class="hint">هیچ انتخابی = همه اینباندهای فعال</span>
          </div>`;
        const modal = openModal({
          title: 'مدیریت گروه',
          body,
          wide: true,
          footer: `<button class="btn ghost" data-close>بستن</button><button class="btn primary" id="save-group">ذخیره</button>`,
        });
        modal.querySelectorAll('[data-close]').forEach((x) => (x.onclick = closeModal));
        modal.querySelector('#save-group').onclick = async () => {
          const userIds = [...modal.querySelectorAll('.g-user:checked')].map((i) => i.value);
          const inboundIds = [...modal.querySelectorAll('.g-inb:checked')].map((i) => i.value);
          await api(`/groups/${group.id}`, {
            method: 'PATCH',
            body: { name: modal.querySelector('#g-name').value, password: modal.querySelector('#g-pass').value, userIds, inboundIds },
          });
          closeModal();
          toast('ذخیره شد', 'ok');
          setView('groups');
        };
      };
    });
  },

  /* ------------------------------------------------------------------ nodes */

  async nodes(view) {
    const { nodes } = await api('/nodes');
    root.querySelector('#view-actions').innerHTML = `<button class="btn primary" id="new-node">+ نود جدید</button>`;
    root.querySelector('#new-node').onclick = () =>
      openForm({
        title: 'نود جدید',
        fields: [
          { name: 'name', label: 'نام', required: true },
          { name: 'address', label: 'آدرس / دامنه', required: true, placeholder: 'node1.example.com' },
          { name: 'port', label: 'پورت', type: 'number', value: 443 },
          { name: 'protocol', label: 'پروتکل', type: 'select', options: ['vless', 'vmess', 'trojan', 'hysteria2', 'tuic'] },
          { name: 'transport', label: 'ترابرد', type: 'select', options: ['ws', 'grpc', 'xhttp', 'quic', 'tcp'] },
          { name: 'weight', label: 'وزن', type: 'number', value: 1 },
          { name: 'note', label: 'توضیح', type: 'textarea', rows: 2 },
        ],
        submitLabel: 'افزودن',
        onSubmit: async (v) => {
          await api('/nodes', { body: v });
          toast('نود اضافه شد', 'ok');
          setView('nodes');
        },
      });

    view.innerHTML = `
      <div class="card">
        <div class="table-wrap"><table>
          <thead><tr><th>نام</th><th>آدرس</th><th>پروتکل</th><th>وزن</th><th>تأخیر</th><th>آخرین بررسی</th><th>وضعیت</th><th>عملیات</th></tr></thead>
          <tbody>
          ${
            nodes
              .map(
                (n) => `<tr>
              <td><strong>${esc(n.name)}</strong>${n.note ? `<div class="muted small">${esc(n.note)}</div>` : ''}</td>
              <td class="mono small">${esc(n.address)}:${n.port}</td>
              <td>${esc(n.protocol)} / ${esc(n.transport)}</td>
              <td>${n.weight}</td>
              <td>${n.latency ? `<span class="badge ok">${n.latency} ms</span>` : '<span class="muted small">—</span>'}</td>
              <td class="small muted">${fmtAgo(n.lastCheck)}</td>
              <td>${n.enabled ? '<span class="badge ok">فعال</span>' : '<span class="badge off">غیرفعال</span>'}</td>
              <td><div class="row-actions">
                <button class="btn sm ghost" data-check="${n.id}">تست</button>
                <button class="btn sm danger" data-del="${n.id}">حذف</button>
              </div></td>
            </tr>`,
              )
              .join('') || '<tr><td colspan="8"><div class="empty">نودی ثبت نشده است</div></td></tr>'
          }
          </tbody>
        </table></div>
      </div>`;

    view.querySelectorAll('[data-check]').forEach(
      (b) =>
        (b.onclick = async () => {
          b.disabled = true;
          b.textContent = '…';
          try {
            const { result } = await api(`/nodes/${b.dataset.check}/check`, { method: 'POST', body: {} });
            toast(result.ok ? `متصل · ${result.latency}ms` : `خطا: ${result.message}`, result.ok ? 'ok' : 'error');
            setView('nodes');
          } catch (err) {
            toast(err.message, 'error');
          }
        }),
    );
    view.querySelectorAll('[data-del]').forEach(
      (b) =>
        (b.onclick = async () => {
          if (!confirm('نود حذف شود؟')) return;
          await api(`/nodes/${b.dataset.del}`, { method: 'DELETE' });
          setView('nodes');
        }),
    );
  },

  /* ---------------------------------------------------------------- scanner */

  async scanner(view) {
    view.innerHTML = `
      <div class="grid cols-2">
        <div class="card">
          <h3>اسکن TCP</h3>
          <div class="field">
            <label>هر خط یک هدف: host:port</label>
            <textarea id="scan-input" rows="8" placeholder="1.1.1.1:443&#10;cloudflare.com:443">1.1.1.1:443
8.8.8.8:53</textarea>
          </div>
          <button class="btn primary" id="scan-run">شروع اسکن</button>
        </div>
        <div class="card">
          <h3>نتایج</h3>
          <div id="scan-results"><div class="empty">نتیجه‌ای وجود ندارد</div></div>
        </div>
      </div>`;
    view.querySelector('#scan-run').onclick = async () => {
      const lines = view
        .querySelector('#scan-input')
        .value.split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, 30);
      const targets = lines.map((line) => {
        const [host, port] = line.split(':');
        return { host, port: Number(port) || 443 };
      });
      if (!targets.length) return toast('هدفی وارد نشده است', 'error');
      const btn = view.querySelector('#scan-run');
      btn.disabled = true;
      btn.textContent = 'در حال اسکن…';
      try {
        const { results } = await api('/scan', { body: { targets } });
        view.querySelector('#scan-results').innerHTML = `<div class="table-wrap"><table>
          <thead><tr><th>هدف</th><th>نتیجه</th><th>تأخیر</th></tr></thead><tbody>
          ${results
            .map(
              (r) =>
                `<tr><td class="mono small">${esc(r.host)}:${r.port}</td><td>${r.ok ? '<span class="badge ok">باز</span>' : `<span class="badge off">${esc(r.message)}</span>`}</td><td>${r.latency ? r.latency + ' ms' : '—'}</td></tr>`,
            )
            .join('')}
          </tbody></table></div>`;
      } catch (err) {
        toast(err.message, 'error');
      } finally {
        btn.disabled = false;
        btn.textContent = 'شروع اسکن';
      }
    };
  },

  /* ------------------------------------------------------------------- logs */

  async logs(view) {
    const render = async () => {
      const { logs } = await api('/logs?limit=250');
      view.innerHTML = `<div class="card"><h3>لاگ زنده <span class="badge">${logs.length}</span></h3>
        <div class="logs">${
          logs
            .map(
              (l) =>
                `<div class="log-row"><span class="lvl ${l.level}">${l.level}</span><time>${new Date(l.ts).toLocaleTimeString('fa-IR')}</time><span class="msg mono">${esc(l.message)}</span></div>`,
            )
            .join('') || '<div class="empty">لاگی ثبت نشده است</div>'
        }</div></div>`;
    };
    await render();
    logsTimer = setInterval(() => {
      if (currentView !== 'logs') return;
      render().catch(() => {});
    }, 5000);
  },

  /* --------------------------------------------------------------- settings */

  async settings(view) {
    const { settings, coreMode, core } = await api('/settings');
    view.innerHTML = `
      <div class="grid cols-2">
        <div class="card">
          <h3>تنظیمات عمومی</h3>
          <form id="settings-form">
            <div class="field"><label>نام پنل</label><input name="panelName" value="${esc(settings.panelName)}" /></div>
            <div class="field"><label>آدرس پایه عمومی</label><input name="publicBase" value="${esc(settings.publicBase || '')}" placeholder="https://panel.example.com" dir="ltr" />
              <span class="hint">برای ساخت لینک اشتراک و کانفیگ‌ها استفاده می‌شود</span></div>
            <div class="cols">
              <div class="field"><label>حجم پیش‌فرض (GB)</label><input name="defaultQuotaGb" type="number" value="${settings.defaultQuotaGb}" min="0" step="0.5" /></div>
              <div class="field"><label>روزهای پیش‌فرض</label><input name="defaultDays" type="number" value="${settings.defaultDays}" min="0" /></div>
              <div class="field"><label>لیمیت IP پیش‌فرض</label><input name="ipLimit" type="number" value="${settings.ipLimit}" min="0" /></div>
            </div>
            <button class="btn primary" type="submit">ذخیره تنظیمات</button>
          </form>
        </div>

        <div class="stack">
          <div class="card">
            <h3>رمز عبور مدیر</h3>
            <form id="password-form">
              <div class="field"><label>رمز فعلی</label><input name="currentPassword" type="password" /></div>
              <div class="field"><label>رمز جدید</label><input name="newPassword" type="password" minlength="6" /></div>
              <button class="btn" type="submit">تغییر رمز</button>
            </form>
          </div>

          <div class="card">
            <h3>هسته</h3>
            <dl class="kv">
              <dt>حالت</dt><dd class="mono">${esc(coreMode)}</dd>
              <dt>Xray</dt><dd>${core.binaries?.xray?.found ? `<span class="badge ok mono">${esc(core.binaries.xray.path)}</span>` : '<span class="badge off">نصب نشده</span>'}</dd>
              <dt>sing-box</dt><dd>${core.binaries?.['sing-box']?.found ? `<span class="badge ok mono">${esc(core.binaries['sing-box'].path)}</span>` : '<span class="badge off">نصب نشده</span>'}</dd>
            </dl>
            <p class="muted small">برای فعال‌سازی پروتکل‌های بومی، متغیر <span class="mono">CORE_MODE=native</span> را تنظیم کنید (Docker/VPS).</p>
          </div>

          <div class="card">
            <h3>پشتیبان‌گیری</h3>
            <div class="inline">
              <a class="btn" href="/api/backup">دانلود پشتیبان JSON</a>
              <label class="btn ghost" style="cursor:pointer">بازیابی<input type="file" id="restore-file" accept="application/json" hidden /></label>
            </div>
            <p class="muted small" style="margin-top:10px">پشتیبان شامل کاربران، اینباندها، گروه‌ها و نودها است (بدون رمز مدیر).</p>
          </div>
        </div>
      </div>`;

    view.querySelector('#settings-form').onsubmit = async (e) => {
      e.preventDefault();
      const data = new FormData(e.target);
      await api('/settings', {
        method: 'PUT',
        body: {
          panelName: data.get('panelName'),
          publicBase: data.get('publicBase'),
          defaultQuotaGb: Number(data.get('defaultQuotaGb')),
          defaultDays: Number(data.get('defaultDays')),
          ipLimit: Number(data.get('ipLimit')),
        },
      });
      toast('ذخیره شد', 'ok');
      await bootApp();
    };

    view.querySelector('#password-form').onsubmit = async (e) => {
      e.preventDefault();
      const data = new FormData(e.target);
      try {
        await api('/settings', {
          method: 'PUT',
          body: { currentPassword: data.get('currentPassword'), newPassword: data.get('newPassword') },
        });
        toast('رمز تغییر کرد', 'ok');
        e.target.reset();
      } catch (err) {
        toast(err.message === 'invalid-current-password' ? 'رمز فعلی نادرست است' : err.message, 'error');
      }
    };

    view.querySelector('#restore-file').onchange = async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        if (!confirm('بازیابی، داده‌های فعلی را جایگزین می‌کند. ادامه می‌دهید؟')) return;
        await api('/restore', { body: { state: parsed } });
        toast('بازیابی انجام شد', 'ok');
        setView('settings');
      } catch (err) {
        toast('فایل معتبر نیست', 'error');
      }
    };
  },
};

/* --------------------------------------------------------- user dialogs */

function createUserDialog() {
  openForm({
    title: 'کاربر جدید',
    fields: [
      { name: 'name', label: 'نام کاربر', required: true, placeholder: 'ali' },
      { name: 'quotaGb', label: 'حجم (GB)', type: 'number', value: boot?.defaultQuotaGb ?? 0, min: 0, step: 0.5, hint: '0 = نامحدود' },
      { name: 'days', label: 'مدت اعتبار (روز)', type: 'number', value: 30, min: 0, hint: '0 = بدون انقضا' },
      { name: 'ipLimit', label: 'لیمیت IP هم‌زمان', type: 'number', value: 0, min: 0 },
      { name: 'note', label: 'یادداشت', type: 'textarea', rows: 2 },
    ],
    submitLabel: 'ساخت کاربر',
    onSubmit: async (v) => {
      const { user } = await api('/users', {
        body: { name: v.name, quotaGb: Number(v.quotaGb), days: Number(v.days), ipLimit: Number(v.ipLimit), note: v.note },
      });
      toast('کاربر ساخته شد', 'ok');
      await setView('users');
      showLinks(user);
    },
  });
}

function editUserDialog(user) {
  openForm({
    title: `ویرایش ${user.name}`,
    fields: [
      { name: 'name', label: 'نام', value: user.name },
      { name: 'quotaGb', label: 'حجم (GB)', type: 'number', value: user.quotaGb, min: 0, step: 0.5 },
      { name: 'ipLimit', label: 'لیمیت IP', type: 'number', value: user.ipLimit, min: 0 },
      { name: 'note', label: 'یادداشت', type: 'textarea', value: user.note, rows: 2 },
    ],
    onSubmit: async (v) => {
      await api(`/users/${user.id}`, {
        method: 'PATCH',
        body: { name: v.name, quotaGb: Number(v.quotaGb), ipLimit: Number(v.ipLimit), note: v.note },
      });
      toast('ذخیره شد', 'ok');
      setView('users');
    },
  });
}

async function showLinks(user) {
  let data;
  try {
    data = await api(`/users/${user.id}/links`);
  } catch (err) {
    return toast(err.message, 'error');
  }
  const body = `
    <div class="tabs">
      ${Object.entries(data.subscriptions)
        .map(
          ([key, url], idx) =>
            `<button data-tab="${key}" class="${idx === 0 ? 'active' : ''}">${esc(boot.subFormats.find((f) => f.key === key)?.label.split(' ')[0] || key)}</button>`,
        )
        .join('')}
    </div>
    <div id="sub-tabs">
      ${Object.entries(data.subscriptions)
        .map(
          ([key, url], idx) => `
        <div data-pane="${key}" style="display:${idx === 0 ? 'block' : 'none'}">
          <div class="config"><div class="link"><code>${esc(url)}</code><button class="btn sm" data-copy="${esc(url)}">کپی</button></div></div>
          <div class="qr"><img src="/api/public/qr?data=${encodeURIComponent(url)}" alt="QR" /></div>
        </div>`,
        )
        .join('')}
    </div>
    <h3 style="margin:18px 0 10px">کانفیگ‌های آماده</h3>
    ${
      data.links
        .map(
          (l, i) => `<div class="config">
            <div class="head">
              <div><span class="badge gold">${esc(l.protocol.toUpperCase())}</span> <strong>${esc(l.tag)}</strong></div>
              <span class="muted small">${esc(l.transport)} / ${esc(l.security)} ${l.edge ? '· edge' : '· native'}</span>
            </div>
            <div class="link"><code>${esc(l.link)}</code><button class="btn sm" data-copy="${esc(l.link)}">کپی</button></div>
            <div class="qr"><img src="${l.qr}" alt="QR" /></div>
          </div>`,
        )
        .join('') || '<div class="empty">هیچ کانفیگ قابل استفاده‌ای وجود ندارد</div>'
    }
    ${
      data.unavailable?.length
        ? `<p class="muted small">${data.unavailable.map((u) => esc(u.tag)).join('، ')} نیاز به حالت native دارند و نمایش داده نشدند.</p>`
        : ''
    }
    <div class="config" style="margin-top:14px">
      <div class="head"><strong>صفحه عمومی اشتراک</strong></div>
      <div class="link"><code>${esc(data.page)}</code><button class="btn sm" data-copy="${esc(data.page)}">کپی</button></div>
    </div>`;

  const modal = openModal({
    title: `اشتراک ${user.name}`,
    body,
    wide: true,
    footer: `<button class="btn ghost" data-close>بستن</button>`,
  });
  modal.querySelectorAll('[data-close]').forEach((x) => (x.onclick = closeModal));
  modal.querySelectorAll('[data-copy]').forEach((b) => (b.onclick = () => copy(b.dataset.copy)));
  modal.querySelectorAll('[data-tab]').forEach((tab) => {
    tab.onclick = () => {
      modal.querySelectorAll('[data-tab]').forEach((t) => t.classList.toggle('active', t === tab));
      modal.querySelectorAll('[data-pane]').forEach((p) => (p.style.display = p.dataset.pane === tab.dataset.tab ? 'block' : 'none'));
    };
  });
}

function createInboundDialog() {
  const protocols = boot.protocols;
  const body = `
    <div class="field"><label>پروتکل</label>
      <select id="inb-protocol">${protocols.map((p) => `<option value="${p.key}">${esc(p.label)}</option>`).join('')}</select>
    </div>
    <div class="cols">
      <div class="field"><label>ترابرد</label><select id="inb-transport"></select></div>
      <div class="field"><label>امنیت</label><select id="inb-security"></select></div>
    </div>
    <div class="cols">
      <div class="field"><label>نام</label><input id="inb-tag" placeholder="VLESS-WS" /></div>
      <div class="field"><label>پورت عمومی</label><input id="inb-port" type="number" value="443" min="1" max="65535" /></div>
    </div>
    <div class="field"><label>مسیر WebSocket</label><input id="inb-path" value="/vless" dir="ltr" /></div>
    <div class="field"><label>SNI / دامنه اختصاصی (اختیاری)</label><input id="inb-sni" dir="ltr" placeholder="example.com" /></div>
    <div class="field"><label>Fingerprint</label>
      <select id="inb-fp">${['chrome', 'firefox', 'safari', 'ios', 'android', 'edge', 'randomized'].map((f) => `<option>${f}</option>`).join('')}</select>
    </div>
    <div id="inb-extra"></div>`;

  const modal = openModal({
    title: 'اینباند جدید',
    body,
    footer: `<button class="btn ghost" data-close>انصراف</button><button class="btn primary" id="inb-create">ساخت</button>`,
  });
  modal.querySelectorAll('[data-close]').forEach((x) => (x.onclick = closeModal));

  const protoSel = modal.querySelector('#inb-protocol');
  const transportSel = modal.querySelector('#inb-transport');
  const securitySel = modal.querySelector('#inb-security');
  const extra = modal.querySelector('#inb-extra');

  const sync = () => {
    const p = protocols.find((x) => x.key === protoSel.value);
    transportSel.innerHTML = p.transports.map((t) => `<option>${t}</option>`).join('');
    securitySel.innerHTML = p.securities.map((t) => `<option>${t}</option>`).join('');
    modal.querySelector('#inb-tag').value = `${p.label.toUpperCase()}-${p.transports[0].toUpperCase()}`;
    modal.querySelector('#inb-path').value = `/${p.key}`;
    extra.innerHTML =
      p.key === 'shadowsocks'
        ? `<div class="field"><label>متد رمزنگاری</label><select id="inb-method">${['aes-256-gcm', 'aes-128-gcm', 'chacha20-poly1305', '2022-blake3-aes-256-gcm'].map((m) => `<option>${m}</option>`).join('')}</select></div>`
        : p.key === 'hysteria2' || p.key === 'tuic' || p.key === 'anytls' || p.key === 'shadowtls'
          ? `<div class="field"><label>SNI دستکاری</label><input id="inb-mask-sni" value="www.microsoft.com" dir="ltr" /></div>`
          : '';
  };
  protoSel.onchange = sync;
  sync();

  modal.querySelector('#inb-create').onclick = async () => {
    const protocol = protoSel.value;
    const settings = { fingerprint: modal.querySelector('#inb-fp').value };
    const sni = modal.querySelector('#inb-sni').value.trim();
    if (sni) settings.sni = sni;
    const maskSni = modal.querySelector('#inb-mask-sni')?.value.trim();
    if (maskSni) settings.sni = maskSni;
    const method = modal.querySelector('#inb-method')?.value;
    if (method) settings.method = method;
    try {
      const { inbound } = await api('/inbounds', {
        body: {
          protocol,
          transport: transportSel.value,
          security: securitySel.value,
          tag: modal.querySelector('#inb-tag').value,
          port: Number(modal.querySelector('#inb-port').value),
          path: modal.querySelector('#inb-path').value,
          settings,
        },
      });
      closeModal();
      toast(
        inbound.available ? 'اینباند ساخته شد' : 'اینباند ساخته شد اما برای اجرا نیاز به CORE_MODE=native دارد',
        inbound.available ? 'ok' : '',
      );
      setView('inbounds');
    } catch (err) {
      toast(err.message, 'error');
    }
  };
}

/* ------------------------------------------------------------------ start */

async function bootApp() {
  if (logsTimer) {
    clearInterval(logsTimer);
    logsTimer = null;
  }
  try {
    boot = await api('/bootstrap');
  } catch (err) {
    root.innerHTML = `<div class="auth"><div class="auth-card"><h1>خطای اتصال</h1><p class="muted">${esc(err.message)}</p></div></div>`;
    return;
  }
  document.title = `${boot.panelName} · Panel`;
  if (!boot.authenticated) {
    renderAuth();
    return;
  }
  viewCache.bootstrap = boot;
  renderShell();
}

bootApp();
