const escape = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const fmtBytes = (bytes) => {
  const n = Number(bytes || 0);
  if (n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
};

export function renderSubPage({ user, links, panelName, status, passwordRequired, error, subUrl, groupName }) {
  const rows = links
    .map(
      (link, index) => `
      <article class="config">
        <header>
          <div>
            <span class="badge">${escape(link.protocol.toUpperCase())}</span>
            <strong>${escape(link.tag)}</strong>
          </div>
          <span class="tag">${escape(link.transport)} / ${escape(link.security)}</span>
        </header>
        <div class="row">
          <code dir="ltr">${escape(link.link)}</code>
          <button onclick="copyText(this, ${index})">کپی</button>
        </div>
        <div class="qr"><img alt="QR ${escape(link.tag)}" src="${link.qr}" /></div>
      </article>`,
    )
    .join('');

  const body = passwordRequired
    ? `<form class="gate" method="post">
         <h2>این لینک اشتراک محافظت‌شده است</h2>
         <p>برای مشاهده کانفیگ‌ها رمز عبور گروه را وارد کنید.</p>
         ${error ? `<p class="error">${escape(error)}</p>` : ''}
         <input type="password" name="password" placeholder="رمز عبور" required />
         <button type="submit">ورود</button>
       </form>`
    : rows || '<p class="empty">هیچ کانفیگ فعالی برای این اشتراک وجود ندارد.</p>';

  return `<!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escape(groupName || user?.name || 'اشتراک')} · ${escape(panelName)}</title>
<style>
  :root { --bg:#0b0a08; --panel:#14120d; --gold:#d4af37; --gold-soft:#8a6a14; --text:#efe8d8; --muted:#9b9382; }
  * { box-sizing:border-box; }
  body { margin:0; background:radial-gradient(circle at 20% -10%, #241d0d 0%, #0b0a08 55%); color:#efe8d8;
    font-family:Vazirmatn, "Segoe UI", system-ui, sans-serif; min-height:100vh; padding:28px 16px 60px; }
  .wrap { max-width:860px; margin:0 auto; }
  h1 { font-size:22px; margin:0 0 6px; letter-spacing:.4px; }
  .sub { color:#b9ad8d; font-size:13px; margin:0 0 22px; }
  .meta { display:flex; flex-wrap:wrap; gap:10px; margin-bottom:24px; }
  .meta div { background:#14120d; border:1px solid #2a2417; border-radius:12px; padding:10px 14px; font-size:13px; }
  .meta b { color:#d4af37; }
  .config { background:#14120d; border:1px solid #2a2417; border-radius:16px; padding:14px 16px; margin-bottom:14px; }
  .config header { display:flex; justify-content:space-between; align-items:center; gap:10px; margin-bottom:10px; flex-wrap:wrap; }
  .badge { background:rgba(212,175,55,.14); color:#d4af37; border:1px solid rgba(212,175,55,.3);
    border-radius:999px; padding:2px 9px; font-size:11px; margin-left:8px; }
  .tag { color:#9d937c; font-size:12px; }
  .row { display:flex; gap:8px; align-items:center; }
  .row code { flex:1; overflow:auto; white-space:nowrap; background:#0b0a08; border:1px solid #262113;
    border-radius:10px; padding:9px 11px; font-size:12px; direction:ltr; }
  button { background:linear-gradient(180deg,#d4af37,#a8851f); color:#1a1509; border:0; border-radius:10px;
    padding:9px 16px; font-weight:700; cursor:pointer; font-family:inherit; }
  .qr { text-align:center; margin-top:12px; }
  .qr img { width:150px; height:150px; background:#fff; border-radius:12px; padding:7px; }
  .gate { background:#14120d; border:1px solid #2a2417; border-radius:16px; padding:22px; max-width:420px; margin:40px auto; }
  .gate input { width:100%; padding:11px; border-radius:10px; border:1px solid #2f2818; background:#0b0a08; color:#efe8d8; margin:12px 0; font-family:inherit; }
  .gate button { width:100%; }
  .error { color:#ff8080; font-size:13px; }
  .empty { color:#9d937c; text-align:center; padding:30px 0; }
  footer { text-align:center; color:#6f6857; font-size:12px; margin-top:30px; }
</style>
</head>
<body>
<div class="wrap">
  <h1>${escape(groupName || user?.name || 'اشتراک')}</h1>
  <p class="sub">${escape(panelName)} · لینک اشتراک هوشمند</p>
  ${user ? `<div class="meta">
    <div>وضعیت: <b>${status.active ? 'فعال' : 'غیرفعال'}</b></div>
    <div>مصرف: <b>${fmtBytes(user.usedBytes)}</b> از ${user.quotaBytes ? `<b>${fmtBytes(user.quotaBytes)}</b>` : 'نامحدود'}</div>
    <div>انقضا: <b>${user.expiresAt ? new Date(user.expiresAt).toLocaleDateString('fa-IR') : 'نامحدود'}</b></div>
  </div>` : ''}
  ${subUrl ? `<div class="meta"><div>لینک ساب: <b dir="ltr">${escape(subUrl)}</b></div></div>` : ''}
  ${body}
  <footer>${escape(panelName)} Panel</footer>
</div>
<script>
  const LINKS = ${JSON.stringify(links.map((l) => l.link))};
  function copyText(btn, i) {
    navigator.clipboard.writeText(LINKS[i]).then(() => {
      const old = btn.textContent; btn.textContent = 'کپی شد';
      setTimeout(() => { btn.textContent = old; }, 1400);
    });
  }
</script>
</body>
</html>`;
}
