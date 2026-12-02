# Kasa Bilgisayarı Kurulum ve Çalıştırma Kılavuzu

Bu sistem, kasa bilgisayarında **tek bir hafif Node.js süreci** olarak çalışır. Hem API/WebSocket sunucusunu hem derlenmiş web arayüzünü hem de kalıcı termal yazıcı kuyruğunu tek başına yönetir.

---

## 1. Gereksinimler
- **Node.js** (LTS veya güncel sürüm)
- **pnpm** (`npm.cmd install -g pnpm`)
- Kasa bilgisayarı ve garson telefonları **aynı yerel Wi-Fi ağına** bağlı olmalı.
- Ağ termal yazıcıları (Bar / Mutfak) sabit yerel IP ile tanımlanmalı (varsayılan port: `9100`).

---

## 2. İlk Kurulum (Kasa PC)

Proje klasöründe terminal açın:

```powershell
# 1. Bağımlılıkları kur
pnpm.cmd install

# 2. Ortam dosyasını oluştur ve APP_SECRET değerini güçlü bir anahtarla değiştir
Copy-Item .env.example .env

# 3. Veritabanı tablolarını oluştur (ve ilk test için örnek veriyi yükle)
pnpm.cmd db:migrate
pnpm.cmd db:seed

# 4. Web arayüzünü üretim için derle
pnpm.cmd build:web
```

### `.env` Örnek Üretim Ayarları
```env
NODE_ENV=production
PORT=3001
HOST=0.0.0.0
DATABASE_PATH=./data/pos.db
APP_SECRET=en-az-32-karakterlik-rastgele-gizli-anahtar
BACKUP_INTERVAL_HOURS=6
```

---

## 3. Tek Süreçle Başlatma

Üretimde yalnızca tek bir komut çalıştırılır:

```powershell
pnpm.cmd start
```

veya hazır başlatıcı betikle:

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\start-pos.ps1
```

Sunucu açıldığında:
- **Kasa bilgisayarında:** `http://localhost:3001`
- **Garson telefonlarında (aynı Wi-Fi):** `http://<KASA_YEREL_IP>:3001` (ör. `http://192.168.1.50:3001`)

> **Windows Güvenlik Duvarı:** İlk çalıştırmada TCP `3001` portu için "Özel Ağlar (Private)" erişimine izin verin. Kasa PC'sine modem arayüzünden sabit yerel IP (DHCP rezervasyonu) atamanız önerilir.

---

## 4. Windows Açılışında Otomatik Başlatma

İki kolay yöntem:
1. **Görev Zamanlayıcı (Task Scheduler):** "Bilgisayar başladığında" tetikleyicisiyle `powershell.exe -ExecutionPolicy Bypass -File C:\yol\restoran-siparis\scripts\start-pos.ps1` komutunu tanımlayın.
2. **NSSM (Windows Servisi):** `nssm install AdisyonPOS` ile `start-pos.ps1` veya doğrudan `node --import tsx src/server.ts` (`apps/server` çalışma diziniyle) servis olarak kaydedin.

---

## 5. Yedekleme ve Geri Yükleme

- Sistem çalışırken `BACKUP_INTERVAL_HOURS` (varsayılan 6 saat) aralığıyla `apps/server/data/backups/` klasörüne otomatik sıcak SQLite yedeği alınır (son 30 yedek saklanır).
- Yönetici ekranındaki **Yedek & Denetim → Şimdi Yedek Al** butonuyla istenen anda manuel yedek alınabilir.
- **Geri yükleme:** Sunucuyu durdurun, `apps/server/data/pos.db` (ve varsa `-wal`, `-shm`) dosyalarını kenara alın, ilgili `pos-backup-*.db` dosyasını `pos.db` adıyla kopyalayıp sunucuyu yeniden başlatın.

---

## 6. Fiziksel Yazıcı Olmadan Geliştirme Testi

İki ayrı terminalde:
```powershell
pnpm.cmd printers:sim   # Bar (9100) ve Mutfak (9101) sanal yazıcılarını dinler
pnpm.cmd dev:server     # Backend (3001)
pnpm.cmd dev:web        # Frontend geliştirme sunucusu (5173)
```

---

## 7. Garson Telefonları İçin Android APK Oluşturma (Capacitor)

Android native projesi `apps/web/android` klasöründe hazırdır (`usesCleartextTraffic="true"` ile yerel Wi-Fi HTTP/WebSocket bağlantısı açık).

### Arayüzü güncelleyip Android projesine aktarma
```powershell
pnpm.cmd android:sync
```

### APK üretme (Android Studio veya Android SDK kurulu PC'de)
1. **Android Studio ile (en kolay):**
   - `apps/web/android` klasörünü Android Studio ile açın (veya `pnpm.cmd --filter @restoran/web android:open`).
   - Üst menüden **Build → Build Bundle(s) / APK(s) → Build APK(s)** seçin.
   - Çıkan `app-debug.apk` dosyasını garson Android telefonlarına kurun.
2. **Komut satırından (Android SDK kuruluysa):**
   ```powershell
   cd apps/web/android
   .\gradlew.bat assembleDebug
   ```
   APK çıktısı: `apps/web/android/app/build/outputs/apk/debug/app-debug.apk`

### Telefonda İlk Açılış Ayarı
- Garson telefonunu kasa bilgisayarıyla **aynı Wi-Fi ağına** bağlayın.
- Uygulamayı açtığınızda alt kısımdaki **Kasa Sunucusu** alanına kasa PC'nin yerel IP ve portunu yazın (ör. `192.168.1.50:3001`) ve **Bağlantıyı Test Et ve Kaydet** butonuna basın.
- Ardından garson 4 haneli PIN koduyla doğrudan giriş yapabilir.
