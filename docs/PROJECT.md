# biramail: proje genel bakışı

Son güncelleme: 19 Aralık 2026. Bu belge projenin amacını, özelliklerini, mimarisini, mevcut durumunu,
alınan kararları ve planlarını tek yerde toplar. API'nin ayrıntılı başvurusu [tr/reference.md](tr/reference.md)'de
(İngilizce kısa yol: [quickstart.md](quickstart.md), [openapi.yaml](openapi.yaml)), sunucu ve dağıtım
ayrıntıları [deploy/README.md](../deploy/README.md)'de, kendi sunucuna kurulum [install/README.md](../install/README.md)'de,
SDK [sdk/README.md](../sdk/README.md)'de.

## Amaç

biramail, kendi sunucusunda çalışan, sıfırdan yazılmış bir mail motorudur. İlk ve canlı kurulumu bira.pizza'dadır.
Hedef, sunucuda çalışan iki dış bağımlılığı tamamen değiştirmekti ve 18 Aralık 2026'da bu tamamlandı:

- **Stalwart** (gelen mail, IMAP/JMAP, hesaplar): biramail bir Stalwart sarmalayıcısı değildir,
  Stalwart'a hiç bağlanmaz. Hesaplar, saklama, SMTP (gelen ve giden), JMAP, IMAP ve POP3 baştan bu
  serviste yazıldı. Stalwart'tan veri taşınmadı; yeni servis temiz başladı. Stalwart durduruldu, henüz silinmedi.
- **Resend** (giden mail rölesi): giden mail doğrudan alıcı MX'lerine bizim IP'lerimizden gider ve
  gönderme API'si Resend ile uyumludur. Resmî `resend` SDK'sı `RESEND_BASE_URL` ile doğrudan çalışır.

Servisin dört kullanım alanı var:

1. **Çok kiracılı Mail API:** diğer uygulamalar (aynı sunucuda ya da başka yerde) API anahtarıyla
   kendi alanlarında hesap açar, mail gönderir ve alır. Her uygulama (app) kendi kapsülünde kalır.
2. **Masaüstü mail uygulamasının arka ucu:** JMAP, ayrıca standart istemciler için IMAP, POP3 ve SMTP
   submission. Masaüstü uygulaması ayrı bir projedir (`birapizza-mail-app`, Tauri/Rust); bu repoda yalnızca
   sunucu tarafı var.
3. **Webmail'in arka ucu:** şimdilik [Bulwark](https://github.com/bulwarkmail/webmail) canlıda bizim JMAP'e
   bağlı. Kendi webmail ileride ayrı repoda (`birapizza-mail-web`).
4. **Uygulama modülleri:** davet kodu, magic link, yönlendirme, hazır ve uygulamaya ait şablonlar, kişiler ve
   bültenler gibi uygulamaların sık ihtiyaç duyduğu parçalar.

Proje açık kaynaktır (repo baştan beri public): servis [AGPL-3.0-only](../LICENSE), SDK (`sdk/`)
[MIT](../sdk/LICENSE). Herkes tek komutla kendi sunucusuna kurabilir. bira.pizza kurulumunun kullanıcıları
Batu ve arkadaşlarıdır; güvenlik hedefi kiracı izolasyonudur, faturalı SaaS kapsam dışıdır.

## Temel kavramlar

| Kavram | Açıklama |
| --- | --- |
| App (kiracı) | Servisi kullanan uygulama. Değişmez bir `slug`'ı ve `<slug>.<MAIL_BASE_DOMAIN>` mail alan adı var (bira.pizza'da `<slug>.bira.pizza`). Varsayılan app (`BASE_DOMAIN_APP`, bira.pizza'da `bira`) ana alan adının kendisini kullanır. |
| Ana alan adı adresleri | İzinli (`base_domain_access`) bir app ana alan adında tekil bir adres sahiplenebilir (`/v1/addresses`). |
| Özel alan adı | App kendi alan adını ekleyip TXT ile doğrulayabilir; alan adı başına DKIM. |
| Özellik bayrakları | `apps.features`: mailboxes, mail_access, forwarding, invites, magic_links, templates, webhooks, custom_domains, catch_all, audiences, tracking. Kapalı özellik `403 feature_disabled` döner. |
| API anahtarı | `bm_...` biçiminde, tek bir app'e bağlı. Yalnızca SHA-256 özeti saklanır. |
| Hesap | App'in alan adlarından birinde mail kutusu. Şifre scrypt ile; kota, yönlendirme, izin yanıtı ve kurallar hesap başına. |
| Geliştirici daveti (pass) | Admin'in başkalarına verdiği, iptal edilebilir davet. Tavanları (özellik, limit, alan adı, app sayısı) pass belirler; misafir kendi app'ini aynı sihirbazla kurar. Pass askıya alınınca app'leri de durur. |
| Admin token | `ADMIN_TOKEN`: `/admin` uçları ve `/console` paneli için operatör erişimi. |

## Özellikler

Faz numaraları proje boyunca kullanılan numaralardır. Aşağıdakilerin hepsi `dev`'de bitti; "Canlı" sütunu
hangi sürümle canlıya çıktığını gösterir.

| Faz / alan | Kapsam | Canlı |
| --- | --- | --- |
| F1 | Hono + TypeScript iskeleti, app (kiracı) modeli, API anahtarları, admin API | R1 |
| F2 | Mail hesapları (`/v1/accounts`), scrypt şifreler | R1 |
| F3 | Saklama: JMAP'e yakın klasör/mesaj modeli, keyword'ler, thread'ler, SHA-256 adresli blob deposu | R1 |
| F4 | Gelen SMTP (MX): SPF, DKIM, ARC, DMARC kontrolü (mailauth), IP başına sınırlar, Rspamd spam filtresi | R1 |
| F5 | Giden hat: kalıcı kuyruk, alan adı başına DKIM, doğrudan MX teslimatı, yeniden deneme, bounce/DSN, suppression, IP ısınma temposu | R1 |
| F6 | Resend uyumlu `POST /v1/emails`, batch, zamanlama, idempotency, imzalı webhook'lar (Standard Webhooks/Svix), TypeScript SDK (`biramail` npm paketi) | R1 |
| F7 | JMAP: okuma, değişiklik takibi, yazma, gönderim (`EmailSubmission`), EventSource ile anlık bildirim | R1 |
| F8 | Modüller: yönlendirme (SRS ile), davet kodları + `/v1/signup`, uygulama kullanıcıları için magic link | R1 |
| F8b | Özel alan adları: TXT doğrulama, alan adı başına DKIM | R1 |
| F8c | Hazır şablonlar: `verify_email`, `verification_code`, `password_reset`, `magic_link`, `invite`, `notice` (TR/EN) | R2 |
| F9 | Kendi IMAP sunucumuz (143/993, IDLE, UIDPLUS, MOVE, SPECIAL-USE ...) ve SMTP submission (587/465) | R3 |
| F10 | Loglama (`log_events`, filtrelenebilir) ve servis içindeki yönetim paneli: uygulamalar, anahtarlar, DNS, hesaplar, alan adları, webhook'lar, giden kuyruk, engel listesi, loglar | R2-R3 |
| Koruma | Giden Rspamd taraması (yüksek puan `422`), bounce/şikâyet oranında app'i otomatik durdurma, engel cevaplarında sağlayıcı duraklatma, ani hacim uyarısı, saatlik karaliste izleme (Spamhaus DQS dahil), tek tıkla List-Unsubscribe, FBL/ARF şikâyet işleme | R2 |
| Adres şeması | `<slug>.bira.pizza` alt alan adları, ana alan adı adres sahiplenme, `postmaster@`/`abuse@` için `OPERATOR_MAILBOX` | R4 |
| Kurulum akışı | Özellik bayrakları ve limitler, panelde app kurulum sihirbazı, geliştirici davetleri (pass) ve misafir girişi (pass kodu + magic link), tek panel `/console` | R5 |
| MCP | `/mcp` MCP sunucusu (admin, misafir ya da tek app kapsamı), bearer token ve OAuth 2.1 (DCR + CIMD, PKCE) ile claude.ai/Claude Desktop bağlayıcısı | R5 |
| Protokoller | İstemci otomatik kurulumu (autoconfig, autodiscover, .mobileconfig), MTA-STS ve TLS-RPT (gelen ve giden), POP3, IMAP CONDSTORE/QRESYNC, ESEARCH, SORT, LIST-EXTENDED/STATUS | R6 |
| Adresler | Plus addressing (hesap başına açık) ve `catch_all` bayrağı arkasında catch-all | R6 |
| TTL | Gönderim API'sinde teslim TTL'i, `email.expired`, `Expires:` başlığı, şablon varsayılanları | R6 |
| F11 kotalar | Hesap kotası (varsayılan 1 GB, admin ayarlar), uygulama toplamı, `452 4.2.2`, %90 uyarısı, IMAP QUOTA, JMAP Quota | R6 |
| Zamanlama | REST zamanlama/iptal, JMAP gecikmeli gönderim ve geri alma, hesap başına geri alma süresi, SMTP FUTURERELEASE | R6 |
| Otomasyon | İzin yanıtı (JMAP VacationResponse, RFC 3834) ve JSON filtre kuralları | R6 |
| Takip | İsteğe bağlı açılma/tıklama takibi, `email.opened`/`email.clicked`; giriş ve kod mailleri hiç izlenmez | R6 |
| Inbound DNSBL | Rspamd'ye kendi `unbound` resolver'ı ve Spamhaus DQS kuralları | R7 |
| Açık kaynak | Marka/config ayrımı (`MAIL_BASE_DOMAIN`, `BRAND_NAME`), `biramail` CLI (setup, dns, doctor, templates; `--json`, isteğe bağlı Cloudflare DNS), `install/` paketi (Caddy, Traefik ya da proxysiz) ve tek komutla kurulum, arayüz ve şablonlarda i18n (varsayılan İngilizce, Türkçe hazır), İngilizce README ve geliştirici belgeleri | R9 |
| Güvenlik | Webhook ve CIMD isteklerinde SSRF koruması (`src/lib/safe-http.ts`: özel IP'ler reddedilir, IP sabitlenir) | Hotfix (R8 sonrası) |
| Yedek | Gece yedeklerinin şifreli kopyası Cloudflare R2'ye (`deploy/offsite.sh`, ücretsiz katman sınırları içinde) | R10 (sunucuda 18 Aralık'tan beri çalışıyor) |
| Şablonlar ve kişiler (F12) | Uygulamaya ait saklı şablonlar (`{{var}}`, TR/EN, önizleme) + 5 yeni hazır şablon (`welcome`, `subscribe_confirm`, `newsletter`, `login_alert`, `receipt`); kişiler (içe/dışa aktarma, suppression senkronu), konular ve segmentler, kayıt formları, çift onay ve tercih sayfası (`audiences` bayrağı) | Yalnızca `dev` |

## Mimari

```
                       Internet
   SMTP 25 / 465 / 587, IMAP 143 / 993, POP3 995          HTTPS 443
                    │                                         │
                    │                          Traefik ya da Caddy (Let's Encrypt)
                    ▼                                         ▼
  ┌──────────────────────── biramail (Node 26, tek süreç) ──────────────────────────┐
  │  smtp/inbound  smtp/submission  imap  pop3   Hono HTTP: /v1, /admin, /console,  │
  │        │              │          │     │     /jmap, /mcp, /oauth, /s, /p, /t     │
  │        └──── store (mesaj, klasör, blob) ◄──────────────┘                        │
  │                         │                                                        │
  │  outbound/queue + worker (DKIM, MX, MTA-STS, throttle, guard)  webhooks          │
  │  forwarding (SRS)  templates  audiences  tracking  alerts  logs                  │
  └───────────┬──────────────────────────┬───────────────────────┬───────────────────┘
              ▼                          ▼                       ▼
        PostgreSQL 19              blob volume             Rspamd + Redis + unbound
        (Drizzle, migration       (biramail-data)          (yan konteynerler, port açmaz)
         açılışta uygulanır)
```

- **Stack:** Node 26, TypeScript (strict), Hono 5, Drizzle ORM + PostgreSQL (postgres.js), zod 4,
  Vitest, Biome. Protokol ayrıştırma için olgun kütüphaneler: smtp-server, mailparser, mailauth,
  nodemailer (MIME üretimi ve SMTP istemci bağlantısı), libmime. MCP için `@modelcontextprotocol/server`.
- **Kod düzeni (`src/`):** `routes/` (v1, admin, console, jmap, oauth, subscribe, tracking, unsubscribe),
  `services/` (iş mantığı), `store/`, `smtp/`, `imap/`, `pop3/`, `jmap/`, `mcp/`, `outbound/`, `forwarding/`,
  `webhooks/`, `templates/`, `audiences/`, `tracking/`, `protocols/` (autoconfig, MTA-STS), `setup/`, `cli/`,
  `i18n/`, `logs/`, `alerts/`, `admin/` (panel), `db/` (şema).
- **Değişiklik takibi:** veritabanı tetikleyicileri her yazmayı `jmap_changes`'e yazar ve IMAP
  UID'lerini verir; böylece MX, API, JMAP, IMAP ve POP3 aynı veriyi tutarlı görür. Anlık bildirim
  Postgres `NOTIFY` ile.
- **Çoklu süreç:** giden kuyruk `FOR UPDATE SKIP LOCKED` ve süreli kilitle çalışır. Toplu bülten gönderimi
  günlük limitin bir payıyla sınırlı olacak; transactional mail kuyrukta her zaman önce gider.
- **Testler:** gerçek PostgreSQL üzerinde Vitest (`TEST_DATABASE_URL`), CI'da postgres:19 ve postgres:16. 19 Aralık'ta
  459 test.

## Altyapı ve dağıtım (bira.pizza kurulumu)

- **Sunucu:** `devserver` (Hetzner, x86_64). Önünde Hetzner Cloud Firewall var; yeni bir mail portu
  açılacaksa kural orada eklenir (143 ve 995 19 Aralık'ta açıldı). Çıkış IP'leri `178.105.247.37` ve
  `2a01:4f8:c015:18db::1`, ikisinin de PTR'ı `mail.bira.pizza`. Hetzner giden 25'i açtı.
- **Adresler:** API ve panel `https://api.mail.bira.pizza` (panel `/console`, `mail.bira.pizza` da panele
  yönlenir), MX ve mail istemcileri `mail.bira.pizza`. DNS Cloudflare'de; `*.bira.pizza` için joker MX ve SPF
  var, bu yüzden yeni app'ler DNS işi gerektirmez.
- **Kurulum düzeni:** sunucu 19 Aralık'tan beri açık kaynak `install/` düzeninde çalışır (Traefik
  seçeneğiyle). bira.pizza'ya özel değerler yalnızca sunucudaki `.env`/`app.env` ve GitHub repo
  değişkenlerinde; repoda yalnızca genel kurulum var.
- **Dallar:** geliştirme `dev`'de, özellik PR'ları `dev`'e. `main` canlıdır: `main`'e giden her
  şey otomatik deploy olur ve `main` yalnızca Batu'nun onayladığı bir release PR'ı ile ilerler
  (`release/<tarih>-<n>` dalı `dev`'den kesilir; acil düzeltmeler `hotfix/...` dalıyla).
- **CI/CD:** `ci.yml` (lint, typecheck, test) PR'larda ve `dev`'de; `deploy.yml` `main`'de: CI →
  `ghcr.io/batuyilmazer/biramail` imajı → SSH ile `deploy.sh` (`biramail update --tag`) → sağlık kontrolü,
  başarısızsa önceki imaja otomatik dönüş.
- **Sunucuda çalışanlar:** app, kendi PostgreSQL'i, Rspamd + Redis + unbound, sertifika dökücü
  (`certs`, Traefik sertifikasını mail portlarına verir). Bulwark webmail bizim JMAP'e bağlı.
- **Yedek:** her gece 04:45 Postgres + blob anlık görüntüsü, ardından şifreli kopyası Cloudflare R2'ye
  (ücretsiz katman, 35 gün saklama, nesne kilidi); pazar günleri geri yükleme denemesi, 5 dakikada bir watchdog.
- **Commit kuralları:** commit'ler Batu Yılmazer kimliğiyle ve imzalı (GitHub'da Verified), Claude satırı yok.
  Migration'lar bir sürüm geriye uyumlu kalır (deploy geri dönebilsin diye).

## Sürümler

| Sürüm | Tarih | PR | İçerik |
| --- | --- | --- | --- |
| Hotfix | 19 Aralık | #92 | Hız sınırında (Gmail `421 4.7.28`) bekleme süresinin her MX denemesinde katlanması düzeltildi (#91). Release 10'dan sonra birleşecek. |
| Release 10 | 19 Aralık | #90 | Repo adı `biramail`, yeni imaj adı, R2 yedek betiği |
| Release 9 | 19 Aralık | #84 | Tek komutla kurulum, i18n, İngilizce belgeler, SSRF düzeltmesi, sunucunun `install/` düzenine geçişi |
| Hotfix | 19 Aralık | #82 | Webhook SSRF düzeltmesi (#81, dışarıdan gelen güvenlik bildirimi) |
| Release 8 | 19 Aralık | #74 | `/` → `/console`, sertifika dökücü yalnızca mail host'u |
| Release 7 | 18 Aralık | #68 | Rspamd unbound + DQS, lisans; **MX geçişi** (Stalwart durduruldu, gelen ve giden mail biramail'de) |
| Release 6 | 18 Aralık | #63 | Yeni mail özellikleri (protokoller, plus/catch-all, TTL, kotalar, zamanlama, kurallar, takip) + DNS |
| Release 5 | 18 Aralık | #51 | Kurulum sihirbazı, geliştirici davetleri, `/console`, MCP + OAuth |
| Release 4 | 16 Aralık | #44 | `<slug>.bira.pizza` adres şeması |
| Release 3 | 16 Aralık | #38 | IMAP ve submission, geçiş için compose, Bulwark JMAP düzeltmeleri, panel |
| Release 2 | 15 Aralık | #31 | Loglar ve yönetim paneli, şablonlar, yedekler |
| Release 1 | 15 Aralık | #25 | İlk canlı sürüm (F1-F8b), MX hâlâ Stalwart'ta |

## Mevcut durum (19 Aralık 2026)

- **Canlı:** Release 10 (19 Aralık 12:07Z). Gelen ve giden mail, IMAP (143/993), POP3 (995), submission
  (465/587) biramail'de. Giriş ve giden mail doğrulandı (SPF/DKIM/DMARC geçiyor).
- **bira.pizza servisin üzerinde:** app `bira`; `batu@`, `claude@`, `dmarc@` hesapları açık;
  `postmaster@`/`abuse@` `OPERATOR_MAILBOX` ile `batu@`'ya gider. Arkadaşların hesapları da açık. Panel
  arayüzü Türkçe (`DEFAULT_LANGUAGE=tr`).
- **Yönlendirme:** panelden ayarlanan yönlendirme doğru çalışıyor. Gmail yeni IP'yi zaman zaman hız
  sınırına alıyor (`421`); bekleme hatası hotfix #92 ile düzeliyor. Yeni IP'ye yük olmasın diye `dmarc@`
  yönlendirmesi kapatıldı, DMARC raporları kutuda kalıyor.
- **`dev`'de, sonraki sürümü bekleyen:** F12'nin ilk dört adımı (#86-#89: saklı şablonlar ve 5 yeni hazır
  şablon, kişiler, konular ve segmentler, kayıt formları/çift onay/tercih sayfası), migration'lar 0030-0033.
- **İtibar:** ısınma temposu (1. gün 50 → 35. gün 25.000 alıcı) 15 Aralık'tan beri işliyor, Google Postmaster
  doğrulandı, Spamhaus DQS ile iki IP de temiz. MTA-STS `testing` modunda.
- **MCP:** `https://api.mail.bira.pizza/mcp` canlı; keşif, DCR ve CIMD uçları canlıda doğrulandı. Araç
  çağrılarının ve claude.ai bağlayıcısının uçtan uca testi Batu'nun girişini bekliyor.
- **Uyarılar:** kod ntfy'ı destekliyor ama ntfy kurulmayacak; uyarı kanalı henüz seçilmedi, uyarılar
  şimdilik yalnızca loglanıyor.

## Kararlar

Açık kararlar her zaman Batu'ya tek tek sorulur. Ayrıntılı tablolar plan belgelerinde (aşağıda).

- **Yön (15 Aralık):** Stalwart'ın yerini alan kendi motorumuz; Stalwart'a bağlantı yok, veri taşıma yok.
  Resend'in de yerini alır. Kendi IMAP sunucumuz (WildDuck yok). Spam filtresi Rspamd yan konteyneri.
- **Adres şeması (16 Aralık):** app'ler `<slug>.bira.pizza`; izinli app'ler `@bira.pizza` adresi sahiplenebilir.
- **Kurulum ve MCP (16 Aralık, K1-K6):** paylaşımlı alan adı alt alan adıyla; misafir girişi pass kodu +
  magic link; pass iptali app'leri askıya alır; tek panel, role göre ekran; MCP önce bearer sonra OAuth;
  pass tavanları belirler.
- **Yeni mail özellikleri (18 Aralık, Y1-Y7):** protokoller önce; plus addressing açık, catch-all bayrakla;
  teslim TTL'i; kota aşımında geçici red; JSON kurallar + VacationResponse; takip varsayılan kapalı.
  CalDAV/CardDAV ve ActiveSync yok.
- **Açık kaynak (18 Aralık, K1-K7):** ad `biramail`; arayüz İngilizce varsayılan, Türkçe korunur; git geçmişi
  olduğu gibi (gitleaks taraması temiz); varsayılan proxy Caddy, Traefik seçeneği; AI ile kurulum CLI
  `--json` + hazır prompt; Cloudflare DNS isteğe bağlı; sunucuya özel değerler repoda değil.
- **Bülten ve şablonlar (19 Aralık, B1-B7):** Resend modeli (kişiler + segmentler + konular); herkese açık
  formda çift onay zorunlu; bülten aboneliği iptali yalnızca o konudan çıkarır, transactional mail etkilenmez;
  saklı şablonlar + 5 yeni hazır şablon; bülten editörü Markdown + hazır düzen; bültenler günlük limitin en
  fazla %50'si (app başına ayarlanır); `audiences` misafir app'lerde varsayılan kapalı. Mailler JS
  framework'leriyle (önce React) istemci tarafında render edilip saklı şablona gönderilecek; sunucu kiracı kodu
  çalıştırmaz.
- **R2 (18 Aralık):** yedekler tamamen ücretsiz kalmalı; şifreli, yalnızca Standard depolama.
- **IP ısınması (19 Aralık):** ücretli ısınma servisi yok; biramail içine kendi ücretsiz ısınma modülü yazılacak.

## Planlar ve yapılacaklar

Sıra kabaca yukarıdan aşağıya.

**Sürüyor:**

- **F12 bülten ve şablonlar:** sıradaki adımlar toplu gönderim motoru (B6 payı), istatistikler ve webhook'lar,
  panel ekranları, MCP/SDK/belgeler, React ile mail yazma. Ardından release (Batu onayıyla).
- **Otomatik IP ısınması:** kendi modülümüz: tohum kutulara doğal mailler (mevcut throttle sınırları içinde),
  IMAP işiyle spamden kurtarma, okundu/önemli işaretleme, ara sıra yanıt. Kararlar Batu'ya soruluyor.
- **MCP canlı testi:** araç çağrıları ve claude.ai özel bağlayıcısıyla uçtan uca deneme.

**Sıradaki işler:**

- Hotfix #92'nin canlıya çıkması.
- GHCR'deki yeni `biramail` paketinin public yapılması (Batu, paket ayarlarından).
- GitHub Private vulnerability reporting'in açılması (Batu; ajanların yetkisi yok).
- 4 Ocak 2027: temiz TLS raporlarından sonra MTA-STS'yi `enforce` yapmak ve durdurulmuş Stalwart'ı silmek
  (Batu'ya sorulacak).
- İzleme ve uyarı kanalının seçimi.
- Kendi webmail (`birapizza-mail-web`) ve masaüstü uygulaması (`birapizza-mail-app`) ayrı projeler olarak.

**Daha sonra:** masaüstü uygulaması için token tabanlı giriş, gövdede tam metin arama,
`jmap_changes` ve `imap_expunged` budama, blob çöp toplama, yönlendirmede ARC imzası, DANE farkında
giden TLS, uygulama başına özel takip alan adı, Sieve içe/dışa aktarma, JMAP Blob/WebSocket
eklentileri, stdio kurulum MCP'si, panel loglarında IPv6 istemcilerin gerçek IP'si (şu an Docker ağ geçidi
görünüyor).

## Proje belgeleri

| Belge | Durum |
| --- | --- |
| Bu belge (`docs/PROJECT.md`) ve [Claude Doc genel bakışı](https://claude.ai/artifact/V5BB82uWCPnha8prow8aAY) | Güncel genel bakış, ikisi birlikte güncellenir |
| [tr/reference.md](tr/reference.md) | Güncel API başvurusu (Türkçe) |
| [README](../README.md), [docs/README.md](README.md), [quickstart.md](quickstart.md), [openapi.yaml](openapi.yaml), [migrating-from-resend.md](migrating-from-resend.md), [mcp.md](mcp.md), [install-with-ai.md](install-with-ai.md) | Güncel İngilizce tanıtım ve geliştirici belgeleri |
| [install/README.md](../install/README.md) | Kendi sunucuna kurulum |
| [deploy/README.md](../deploy/README.md) | bira.pizza dağıtımı, geçiş ve yedek adımları |
| [Bülten ve şablonlar planı](https://claude.ai/artifact/TFu7j7E5fi2m9CkCEDyXcV) | Kararlar B1-B7; kodlanıyor |
| [Açık kaynak planı](https://claude.ai/artifact/5QnkbKmLCopEhokK5zy3Ri) | Kararlar K1-K7; tamamlandı |
| [Yeni mail özellikleri planı](https://claude.ai/artifact/KAZ3E9Qixx2LfuQfpoKXfb) | Kararlar Y1-Y7; tamamlandı |
| [Kurulum akışı ve MCP planı](https://claude.ai/artifact/5ZYBHawzdngFdmMMeTvXnD) | Kararlar K1-K6; tamamlandı |
| [IP itibarı ve ısınma planı](https://claude.ai/artifact/R99CZsxGUk7UirRCPK1MY7) | Güncel |
| [MX geçiş planı](https://claude.ai/artifact/5XBHwXDcvbYSZxaA3yzhs5) | Tamamlandı (18 Aralık) |
| [Proje takibi](https://claude.ai/artifact/KdoT4Gr8zXJevgGb5nPFTT), [Stalwart kurulumu](https://claude.ai/artifact/1QuwwHG95uhVWBcLJ6qztE) | Eski (15 Aralık), yalnızca geçmiş için |
| [`deprecated/`](../deprecated/) | Eski masaüstü uygulaması ve Stalwart tabanlı backend tasarımı, yalnızca geçmiş için |
