<div align="center">

# Tako Panel

**پنل مدیریت پروکسی چند‌پروتکلی — سبک، سریع، آماده اجرا روی Railway و VPS**

`Node.js 22` · `VLESS` · `Trojan` · `VMess` · `Reality` · `XHTTP` · `gRPC` · `Hysteria2` · `TUIC` · `AnyTLS` · `Shadowsocks` · `WireGuard` · `SOCKS/HTTP` · `MTProto`

</div>

---

## ۱. معرفی

**Tako** یک پنل یکپارچه برای مدیریت کاربران، اشتراک‌ها و پروتکل‌های تونل‌زنی است. برخلاف پنل‌هایی که فقط کانفیگ می‌سازند، Tako در حالت پیش‌فرض (**edge**) تونل **VLESS / Trojan روی WebSocket** را داخل همان سرویس Node اجرا می‌کند؛ یعنی روی Railway با یک پورت و بدون هیچ باینری اضافه، کانفیگ‌ها واقعاً کار می‌کنند. برای پروتکل‌های سنگین‌تر (Reality، gRPC، XHTTP، Hysteria2، TUIC، AnyTLS، ShadowTLS، WireGuard، Shadowsocks، SOCKS/HTTP) حالت **native** فعال می‌شود و پنل کانفیگ `xray-core` و `sing-box` را از همان داده‌های پنل می‌سازد و پروسه‌ها را مدیریت می‌کند.

ایده‌ها و الگوهای معماری از این پروژه‌ها گرفته شده و در یک پیاده‌سازی تمیز و سبک بازنویسی شده است:

| مرجع | چیزی که از آن گرفته شد |
|---|---|
| [SpiderPanel](https://github.com/amirh00sain/SpiderPanel) | مدل state، رله WebSocket داخل اپ، محاسبه ترافیک، صفحه ساب، QR |
| [BlueKnight Panel](https://github.com/BlueKnightNet/Blue-Knight-Panel) | تولید کانفیگ چند‌پروتکلی، خروجی‌های Clash/sing-box، اجرای هم‌زمان با هسته |
| [NewYork / Gateway](https://github.com/x4gpanell/NewYork) | محدودیت حجم/سرعت/IP روی هر کانفیگ، گروه ساب حرفه‌ای، ذخیره state روی دیسک |
| [Aral Panel](https://github.com/Aral-Dev/Aral-panel) | هویت بصری Obsidian & Gold، ساختار ساب چندقالبی (فعلاً به‌صورت تم پایه اعمال شده) |

---

## ۲. امکانات

**مدیریت**
- داشبورد زنده: کاربران، ترافیک کل، اتصالات فعال، نمودار ۲۴ ساعته
- کاربران: ساخت/ویرایش/حذف، حجم (GB)، انقضا (روز)، محدودیت IP هم‌زمان، یادداشت، فعال/غیرفعال، ریست مصرف، تمدید ۳۰ روزه، بازتولید کلیدها
- اینباندها: ساخت و مدیریت با انتخاب پروتکل/ترابرد/امنیت، مسیر اختصاصی، SNI و Fingerprint
- گروه‌های ساب: چند کانفیگ در یک صفحه عمومی قابل رمزدار کردن
- نودها: ثبت سرورهای لبه + تست TCP و نمایش تأخیر
- اسکنر: بررسی باز بودن پورت و تأخیر تا ۳۰ هدف در هر اجرا
- لاگ زنده، پشتیبان‌گیری/بازیابی JSON، تغییر رمز مدیر

**پروتکل و توزیع**
- تونل واقعی VLESS و Trojan روی WebSocket داخل پروسه (edge)
- تولید کانفیگ برای: VLESS (ws/grpc/xhttp/tcp، tls/reality/none)، Trojan، VMess، Shadowsocks، Hysteria2، TUIC، AnyTLS، ShadowTLS، WireGuard، SOCKS5، HTTP Proxy، MTProto
- لینک اشتراک در ۴ قالب: **Base64** (v2rayNG/Hiddify/NekoBox/Streisand)، **Clash.Meta YAML**، **sing-box JSON**، **Xray JSON**
- صفحه عمومی اشتراک با QR، کپی سریع، نمایش مصرف و انقضا
- رعایت هدرهای استاندارد ساب (`subscription-userinfo`, `profile-title`, …)

**عملیاتی**
- استیت روی دیسک با نوشتن اتمیک (بدون دیتابیس، بدون وابستگی سنگین)
- سه وابستگی در کل پروژه: `express`, `ws`, `qrcode`
- اجرا روی Railway با یک پورت؛ همچنین Docker/VPS با هسته بومی
- محاسبه مصرف در لایه تونل و اعمال خودکار سهمیه/انقضا/محدودیت IP

---

## ۳. پروتکل‌ها و حالت اجرا

| پروتکل | ترابرد | حالت edge (Railway) | حالت native (VPS/Docker) | هسته |
|---|---|---|---|---|
| VLESS | WebSocket | ✅ | ✅ | داخلی / xray |
| Trojan | WebSocket | ✅ | ✅ | داخلی / xray |
| VMess | ws, grpc, tcp | — | ✅ | xray |
| VLESS + Reality | tcp | — | ✅ | xray |
| VLESS + XHTTP | xhttp | — | ✅ | xray |
| VLESS/Trojan + gRPC | grpc | — | ✅ | xray |
| Shadowsocks | tcp/udp | — | ✅ | xray |
| SOCKS5 / HTTP | tcp | — | ✅ | xray |
| Hysteria2 | quic | — | ✅ | sing-box |
| TUIC | quic | — | ✅ | sing-box |
| AnyTLS | tcp | — | ✅ | sing-box |
| ShadowTLS | tcp | — | ✅ | sing-box |
| WireGuard | udp | — | ✅ | sing-box |
| MTProto (تلگرام) | tcp | — | نیاز به `mtg` جدا | — |

> پنل هیچ‌وقت کانفیگی که در محیط فعلی قابل اجرا نیست را در ساب کاربر قرار نمی‌دهد. اینباندهای بومی در حالت edge با برچسب «نیازمند هسته» نمایش داده می‌شوند.

---

## ۴. معماری

```
                     ┌──────────────────────────────┐
   مرورگر  ────────► │  Express (پنل + REST API)    │
                     │  /api/*  /sub/*  /p/*        │
                     └──────────────┬───────────────┘
                                    │
              ┌─────────────────────┼─────────────────────┐
              ▼                     ▼                     ▼
      ┌──────────────┐      ┌──────────────┐      ┌──────────────┐
      │ state.json   │      │ Tunnel (edge)│      │ Core (native)│
      │ اتمیک + قفل  │      │ VLESS/Trojan │      │ xray + sing  │
      └──────────────┘      │ روی WebSocket│      │ box (child)  │
                            └──────┬───────┘      └──────┬───────┘
                                   ▼                     ▼
                            مقصد TCP (اینترنت)     پورت‌های عمومی
```

نکته کلیدی اجرای Railway: پلتفرم TLS را روی ۴۴۳ خاتمه می‌دهد و ترافیک HTTP/WebSocket را به کانتینر می‌فرستد. بنابراین همان پورتی که پنل روی آن گوش می‌دهد، تونل را هم سرویس می‌دهد؛ بدون پورت دوم، بدون باینری و بدون مجوز root.

---

## ۵. ساختار پروژه

```
.
├─ src/
│  ├─ server.js      # بوت، مسیرها، استاتیک، graceful shutdown
│  ├─ api.js         # REST API + مسیرهای عمومی ساب و صفحه اشتراک
│  ├─ tunnel.js      # تونل VLESS/Trojan روی WebSocket + محاسبه ترافیک
│  ├─ protocols.js   # رجیستری پروتکل‌ها و قابلیت اجرا در هر حالت
│  ├─ links.js       # ساخت لینک همه پروتکل‌ها + خروجی‌های ساب
│  ├─ core.js        # تولید کانفیگ و مدیریت xray/sing-box
│  ├─ store.js       # state، کاربران، اینباندها، ترافیک
│  ├─ crypto.js      # scrypt، توکن سشن، UUID، کلید Reality
│  ├─ subpage.js     # صفحه عمومی اشتراک (HTML)
│  ├─ logger.js      # لاگ حلقه‌ای
│  └─ config.js      # خواندن متغیرهای محیطی
├─ public/           # پنل (HTML/CSS/JS بدون build)
├─ scripts/install.sh
├─ Dockerfile · docker-compose.yml · railway.toml
└─ .env.example
```

---

## ۶. دیپلوی روی Railway (گام به گام)

### ۶.۱ پیش‌نیاز
- حساب GitHub و حساب Railway
- مخزن پروژه (همین ریپو) در حساب شما

### ۶.۲ ساخت پروژه
1. در [railway.app](https://railway.app) روی **New Project** کلیک کنید.
2. **Deploy from GitHub repo** را بزنید و این مخزن را انتخاب کنید.
3. Railway به‌صورت خودکار `Dockerfile` را تشخیص می‌دهد و build می‌کند (`railway.toml` تنظیم شده است).
4. منتظر بمانید تا وضعیت سرویس **Active** شود.

### ۶.۳ دامنه عمومی
- در سرویس → **Settings → Networking → Generate Domain**.
- Railway متغیر `RAILWAY_PUBLIC_DOMAIN` را خودکار تزریق می‌کند و پنل از همان برای ساخت لینک‌ها استفاده می‌کند. اگر دامنه اختصاصی دارید، متغیر `PUBLIC_BASE_URL` را روی آن تنظیم کنید (مثلاً `https://panel.example.com`).

### ۶.۴ متغیرهای محیطی (Variables)

| متغیر | مقدار پیشنهادی | توضیح |
|---|---|---|
| `ADMIN_PASSWORD` | یک رمز قوی | رمز اولیه مدیر؛ اگر خالی بماند، در اولین بازدید صفحه «ساخت رمز» نشان داده می‌شود |
| `PANEL_NAME` | `Tako` | نام نمایشی پنل |
| `PUBLIC_BASE_URL` | `https://<domain>` | برای لینک‌های اشتراک و صفحه ساب |
| `DATA_DIR` | `/data` | مسیر استیت (باید Volume به آن وصل شود) |
| `CORE_MODE` | `edge` | برای Railway همین مقدار بماند |
| `SESSION_HOURS` | `48` | عمر سشن مدیریتی |
| `PORT` | خودکار | Railway تزریق می‌کند؛ دست نزنید |

### ۶.۵ Volume (بسیار مهم)
بدون Volume، با هر ری‌استارت/دیپلوی کاربران و تنظیمات پاک می‌شوند.
1. سرویس → **Variables/Volumes → Add Volume**
2. Mount path را دقیقاً `/data` بگذارید (همان `DATA_DIR`).

### ۶.۶ اولین ورود
1. آدرس سرویس را باز کنید.
2. اگر `ADMIN_PASSWORD` ست کرده‌اید، همان را وارد کنید؛ در غیر این صورت رمز مدیر را تعیین کنید.
3. از بخش **کاربران → کاربر جدید** یک کاربر بسازید.
4. دکمه **لینک‌ها** را بزنید: لینک ساب، QR و کانفیگ‌های آماده را می‌بینید.
5. لینک ساب را در v2rayNG / Hiddify / NekoBox / Streisand وارد کنید.

### ۶.۷ نکات مهم Railway
- **پورت**: فقط یک پورت عمومی وجود دارد؛ بنابراین در حالت edge همه کانفیگ‌ها روی ۴۴۳ با WebSocket کار می‌کنند. پورت دلخواه در فرم اینباند نباید تغییر کند مگر دامنه‌تان واقعاً روی آن پورت سرویس بدهد.
- **Reality / Hysteria2 / TUIC** روی Railway قابل اجرا نیستند (نیاز به پورت UDP/ TCP اختصاصی و هسته بومی دارند) — برای این‌ها از VPS استفاده کنید.
- **محدودیت ترافیک پلتفرم**: پلن‌های Railway سقف خروجی دارند؛ برای مصرف بالا VPS اقتصادی‌تر است.
- **Health check** روی `/healthz` تنظیم شده است.
- برای دامنه اختصاصی، در Cloudflare دامنه را CNAME به دامنه Railway بدهید و حالت SSL را Full بگذارید.

---

## ۷. دیپلوی روی VPS

### ۷.۱ نصب یک‌دستوری
```bash
curl -fsSL https://raw.githubusercontent.com/aralproxy/tako/main/scripts/install.sh | bash
```
اسکریپت Docker را (در صورت نبود) نصب می‌کند، مخزن را در `/opt/tako-panel` می‌گیرد، یک رمز تصادفی در `.env` می‌نویسد و سرویس را بالا می‌آورد. رمز چاپ‌شده را نگه دارید.

### ۷.۲ نصب دستی
```bash
git clone https://github.com/aralproxy/tako.git && cd tako
cp .env.example .env
# ویرایش .env: ADMIN_PASSWORD, PUBLIC_BASE_URL, CORE_MODE
docker compose up -d --build
docker compose logs -f
```

### ۷.۳ فعال‌سازی هسته بومی (Reality / Hysteria2 / TUIC / …)
```bash
# در .env
CORE_MODE=native
CORE_AUTO_DOWNLOAD=true
```
با ری‌استارت، پنل آخرین نسخه `xray-core` و `sing-box` را برای معماری سرور دانلود می‌کند (نیاز به `unzip`/`tar` که در ایمیج هست). لاگ دانلود و اجرا در بخش **لاگ‌ها** دیده می‌شود.
- کانفیگ تولیدی در `DATA_DIR/core/xray.json` و `DATA_DIR/core/singbox.json` است.
- برای TLS خودامضا، پنل در اولین اجرا `cert.pem`/`key.pem` می‌سازد. برای دامنه واقعی، مسیر گواهی را در `core.js` (تابع `certPaths`) به فایل‌های Let's Encrypt تغییر دهید یا از Caddy/nginx به‌عنوان ترمینال TLS استفاده کنید.
- پورت‌های ۴۴۳/۸۴۴۳/۸۴۴۴/۵۱۸۲۰ در `docker-compose.yml` باز شده‌اند؛ در فایروال هم باز کنید.

### ۷.۴ TLS و دامنه روی VPS
ساده‌ترین راه: Caddy روی ۴۴۳ با reverse proxy به `127.0.0.1:8080` برای پنل، و اجرای هسته بومی روی پورت‌های دیگر. نمونه Caddyfile:
```
panel.example.com {
    reverse_proxy 127.0.0.1:8080
}
```
سپس `PUBLIC_BASE_URL=https://panel.example.com` را ست کنید تا لینک‌ها درست ساخته شوند.

---

## ۸. متغیرهای محیطی (کامل)

| متغیر | پیش‌فرض | کاربرد |
|---|---|---|
| `PORT` | `8080` | پورت شنود |
| `DATA_DIR` | `./data` | مسیر `state.json` و کانفیگ هسته |
| `ADMIN_PASSWORD` | — | رمز اولیه مدیر |
| `PANEL_NAME` | `Tako` | نام پنل |
| `PUBLIC_BASE_URL` | — | آدرس عمومی برای لینک‌ها |
| `SESSION_HOURS` | `48` | عمر سشن |
| `CORE_MODE` | `edge` | `edge` یا `native` |
| `CORE_BIN_DIR` | `./core-bin` | محل باینری‌های xray/sing-box |
| `CORE_CONF_DIR` | `$DATA_DIR/core` | محل کانفیگ تولیدی |
| `CORE_AUTO_DOWNLOAD` | `true` | دانلود خودکار هسته |

---

## ۹. مرجع API

همه مسیرهای مدیریتی نیازمند کوکی سشن هستند (`POST /api/login`).

| متد | مسیر | توضیح |
|---|---|---|
| GET | `/healthz` | سلامت سرویس |
| GET | `/api/bootstrap` | تنظیمات اولیه، پروتکل‌ها، وضعیت ورود |
| POST | `/api/setup` | تعیین رمز اولیه (فقط یک‌بار) |
| POST | `/api/login` · `/api/logout` | ورود/خروج |
| GET | `/api/overview` | آمار کلی، اتصالات، نمودار |
| GET/POST | `/api/users` | فهرست/ساخت کاربر |
| PATCH/DELETE | `/api/users/:id` | ویرایش/حذف (حجم، انقضا، IP، ریست) |
| POST | `/api/users/:id/regenerate` | کلید جدید |
| GET | `/api/users/:id/links` | کانفیگ‌ها + QR + لینک ساب |
| GET/POST | `/api/inbounds` | مدیریت اینباندها |
| PATCH/DELETE | `/api/inbounds/:id` | ویرایش/حذف اینباند |
| GET/POST | `/api/groups` | گروه‌های ساب |
| POST | `/api/nodes/:id/check` | تست TCP نود |
| POST | `/api/scan` | اسکن دسته‌ای `host:port` |
| GET/PUT | `/api/settings` | تنظیمات پنل و رمز |
| GET | `/api/logs` | لاگ‌ها |
| GET/POST | `/api/backup` · `/api/restore` | پشتیبان/بازیابی |
| GET | `/sub/:token` | ساب Base64 |
| GET | `/sub/:token/:format` | `clash` · `singbox` · `xray` |
| GET | `/p/:token` | صفحه عمومی اشتراک یا گروه |

---

## ۱۰. مدل داده (خلاصه)

```jsonc
{
  "users": [{
    "id": "usr_…", "name": "ali", "uuid": "…", "password": "…",
    "subToken": "…", "quotaBytes": 1073741824, "usedBytes": 0,
    "upBytes": 0, "downBytes": 0, "expiresAt": 1799…, "enabled": true,
    "ipLimit": 2, "inboundIds": [], "note": "", "lastOnlineAt": null
  }],
  "inbounds": [{
    "id": "inb_…", "tag": "VLESS-WS", "protocol": "vless", "transport": "ws",
    "security": "tls", "port": 443, "path": "/vless", "host": "",
    "enabled": true, "settings": { "alpn": "h2,http/1.1", "fingerprint": "chrome" }
  }],
  "groups": [], "nodes": [], "traffic": [{ "hour": 1796…, "bytes": 0 }],
  "settings": { "panelName": "Tako", "publicBase": "", "defaultDays": 30 }
}
```

`state.json` با نوشتن اتمیک (tmp + rename) ذخیره می‌شود؛ در صورت خرابی، نسخه پشتیبان `state.json.corrupt-*` ساخته می‌شود.

---

## ۱۱. امنیت

- رمز مدیر با `scrypt` هش می‌شود؛ سشن‌ها با HMAC امضا و کوکی `HttpOnly` + `SameSite=Lax` هستند.
- محدودیت تلاش ورود: ۶ تلاش ناموفق → ۶۰ ثانیه قفل بر اساس IP.
- تونل فقط کاربر فعال، بدون انقضا و زیر سهمیه را می‌پذیرد؛ محدودیت IP در پنجره ۲ دقیقه‌ای اعمال می‌شود.
- پشتیبان‌گیری رمز مدیر و سکرت سشن را خارج نمی‌کند؛ توکن ربات تلگرام هم حذف می‌شود.
- هرگز `ADMIN_PASSWORD` یا `state.json` را در مخزن قرار ندهید. پنل را پشت HTTPS اجرا کنید.

---

## ۱۲. عیب‌یابی

| نشانه | علت | راه‌حل |
|---|---|---|
| صفحه بالا نمی‌آید | build یا healthcheck | `docker logs` / Railway logs را ببینید؛ `/healthz` باید ۲۰۰ بدهد |
| کانفیگ ساخته می‌شود ولی وصل نمی‌شود | `PUBLIC_BASE_URL` اشتباه یا پورت نادرست | دامنه عمومی را در تنظیمات و در متغیر محیطی درست کنید |
| لینک‌ها `localhost` دارند | دامنه عمومی تشخیص داده نشده | `PUBLIC_BASE_URL` را ست کنید |
| بعد از دیپلوی داده‌ها پاک شد | Volume وصل نیست | Volume را روی `/data` بسازید |
| اینباند «نیازمند هسته» است | حالت edge | `CORE_MODE=native` + باز بودن پورت |
| `native core start failed` | باینری دانلود نشد | دسترسی خروجی سرور، `unzip`/`tar`، یا نصب دستی xray/sing-box در `CORE_BIN_DIR` |
| همه کاربران غیرفعال شدند | sweep انقضا/سهمیه | حجم یا تاریخ را در ویرایش کاربر اصلاح کنید |

---

## ۱۳. نقشه راه

- اعمال کامل تم **Aral** (Obsidian & Gold پیشرفته، فونت‌های DM Serif/Bodoni، حالت روشن/تاریک، دوزبانه)
- ربات تلگرام مدیریت و فروش
- محدودیت سرعت به‌ازای هر کاربر (در حال حاضر محدودیت حجم/IP/انقضا فعال است)
- اتصال چند‌نودی واقعی با ایجنت روی نودها
- آمار تفکیکی به‌ازای هر اینباند و هر کاربر

---

<div align="center">

**Tako Panel** · ساخته‌شده برای اجرای سبک و پایدار · نسخه ۰.۱.۰

</div>
