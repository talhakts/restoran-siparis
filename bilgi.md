# Proje Bağlamı: Kafe/Restoran Adisyon ve Sipariş Sistemi

Bu dosya, projenin genel çerçevesini anlaman için. Katı bir şartname değil, bir başlangıç bağlamı. Buradaki kararların çoğu henüz kesinleşmedi ve konuşarak şekillenecek. Emin olmadığın yerde varsayım yapmak yerine bana sor.

## 1. Proje nedir

Kafe ve küçük restoranlar için bir adisyon / sipariş yönetim sistemi geliştiriyoruz. Piyasada Adisyo, FastRest (FR Garson / FR Express) ve benzeri yerleşik rakipler var. Amacımız onları özellik sayısında geçmek değil, küçük işletmelerin gerçekten yaşadığı sorunları iyi çözen, güvenilir ve sade bir ürün çıkarmak.

Geliştirici olarak ben (kullanıcı) varım ve kodun büyük kısmını seninle birlikte yazacağız. Bu yüzden kodun okunabilir, test edilebilir ve benim anlayıp bakımını yapabileceğim düzeyde kalması önemli.

## 2. Hedef ve ilerleme sırası

1. Önce birkaç yerel işletmede (başta bir kafe) çalışan sağlam bir ürün.
2. Sonra bu deneyimle ürünü olgunlaştırmak.
3. Uzun vadede, ürün yeterince iyi olursa SaaS olarak sunmak. Bu hedef şimdilik sadece mimariyi bozmamamız gereken bir yön, ilk sürümün kapsamı değil.

Aynı zamanda bu proje benim portföyüm için de değerli. Bu yüzden kod kalitesi ve mühendislik disiplini önemli.

## 3. İlk müşteri senaryosu

İlk hedef işletme, şu an rakip bir sistem kullanan, küçük bir kafe (yaklaşık 5 personel). Bildiğimiz kadarıyla:

- Garsonlar işletmenin verdiği Android telefonlardan sipariş giriyor.
- Siparişler ürün grubuna göre bara veya mutfağa yazıcıdan düşüyor.
- Kasada bir ana bilgisayar var, büyük ihtimalle mevcut sistemin sunucusu o.
- Garson hesabı banka POS cihazına elle giriyor, sonra sistemde ödeme türünü seçerek adisyonu kapatıyor. Yani POS/yazarkasa entegrasyonu yok ve ilk sürümde de olmayacak.
- Menü küçük, Wi-Fi mevcut.

Bunların bir kısmı henüz yerinde doğrulanmadı. Yazıcı modelleri, bilgisayar özellikleri ve mevcut sistemin tam mimarisi hâlâ bilinmiyor.

## 4. Çözmek istediğimiz asıl sorunlar

İşletmeden duyduğumuz şikayetler bu projenin merkezi:

- Telefonla gelen paket sipariş boş bir masaya yazılıyor, hesapta karışıklık çıkıyor.
- Yemeksepeti, Getir, Trendyol gibi platform siparişleri ayrı tutulmuyor, kasa ve rapor karışıyor.
- Genel olarak güvenilirlik: sistem yoğun saatte çalışmalı, sipariş kaybolmamalı.

Bu yüzden siparişin **kanalı** (masa, telefon paket, platformlar) baştan veri modelinin parçası olmalı.

## 5. Mimari yön (esnek)

Şu anki eğilimimiz:

- **Yerel öncelikli:** Uygulama işletmedeki kasa bilgisayarında çalışır, garson telefonları yerel ağdan bağlanır. İnternet kesilse de sipariş devam etmeli. Bulut ileride yedek, uzaktan rapor ve SaaS için gelir.
- **Teknoloji eğilimi:** TypeScript, Node.js sunucu, SQLite veritabanı, WebSocket ile anlık güncelleme, Vite + React ile mobil öncelikli arayüz. Bu bir tercih, dogma değil. Daha iyi bir gerekçen varsa söyle, tartışalım.
- **Yazdırma:** Ağ termal yazıcılara ESC/POS ile ham TCP üzerinden. Yazdırma asenkron ve kalıcı bir kuyrukla çalışmalı, yazıcı kapalıysa sipariş kaybolmamalı.
- **Tek kaynak:** Hesaplamalar (toplam, indirim, bölünmüş hesap) sunucuda yapılır, istemci sadece gösterir.
- **Buluta evrilebilirlik:** Veri modelinde işletme kimliği gibi çok işletmeli kullanıma izin veren yapılar düşünülsün, ama ilk sürümde senkronizasyon gibi karmaşık şeyler yok.

## 6. Mühendislik ilkeleri (genel)

- Para tutarları tam sayı (kuruş) olarak tutulsun, ondalık sayı yok.
- Kapanmış adisyon silinmesin veya sessizce değiştirilmesin, düzeltmeler iade/iptal kaydıyla yapılsın. Önemli işlemler denetim kaydında olsun.
- İstemciden gelen sipariş istekleri tekrar gönderilirse ikilenmesin.
- Para, adisyon ve kasa hesaplarını yapan kod için test yaz.
- Kritik akışlarda (sipariş, ödeme, kasa) kodu bana açıkla, ben satır satır inceleyeceğim.
- Büyük bir değişiklikten önce kısa bir plan sun, onayımı al.
- Gizli bilgiler depoya girmesin.
- Önce basit ve çalışan en küçük akışı kur, sonra genişlet.

## 7. İlk sürümün kapsamı

**İçinde:** masa ve adisyon yönetimi, sipariş alma, bar/mutfak yazıcı yönlendirme, ödeme türleri ve bölünmüş hesap, iptal/iade/ikram, kanal bazlı sipariş (telefon paket dahil), temel raporlar (gün sonu, kanal bazlı), kullanıcı ve rol yönetimi (garson, kasiyer, yönetici), yedekleme.

**Şimdilik dışında:** platform API entegrasyonları (Yemeksepeti vb. siparişler ilk aşamada elle girilir), yazarkasa/POS entegrasyonu, stok ve reçete, sadakat sistemi, QR menü ve masadan sipariş, tam bulut senkronizasyonu.

## 8. İleride düşündüğümüz fark yaratacak fikirler

Bunlar kapsam değil, yön:

- Kanal bazlı net kâr raporu (platform komisyonu dahil).
- İşletme sahibine günlük otomatik özet.
- Sistem sağlığı göstergesi (yazıcılar, bağlantı, yedek).
- Alışılmadık iptal/indirim/ikram uyarıları.
- Mutfak/bar hazırlama süresi takibi.
- Doğal dille rapor soruları (güvenilir raporlama altyapısından sonra).

## 9. Bilmediklerimiz ve dikkat edilecek yerler

- İşletmedeki yazıcı modelleri ve bağlantı tipleri, kasa bilgisayarının özellikleri, modem ve Wi-Fi durumu.
- Yerel ağdaki telefonlarda HTTPS olmadan bazı tarayıcı özellikleri kısıtlı olabilir, erken test edilmeli.
- Türkçe karakterlerin termal yazıcıda doğru basılması (kod sayfası ayarı).
- Mali mevzuat: sistemimizin ürettiği fiş mali fiş değil, mali işlemler yazarkasadan geçiyor. Bu konu muhasebeci ile teyit edilecek.
- Kurulum süresi kısa olmalı. İşletme kapalı olmadığı için eski sisteme dokunmadan yan yana kurup test etmeyi hedefliyoruz.
- Donanım olmadan test için sanal yazıcı ve sanal makine kullanacağız.

## 10. Birlikte nasıl çalışalım

- Bu dosya sadece başlangıç bağlamı. Detayları adım adım konuşarak netleştireceğiz.
- Net olmayan bir şey varsa tahmin etmek yerine sor.
- Önce anlayıp planlayalım, sonra kod yazalım.
- Karar verirken "ilk müşteride güvenle çalışır mı" ve "ben bunu anlayıp bakımını yapabilir miyim" sorularını önceleyelim.
- Gerekçesiz bir şekilde kapsamı büyütme, ilk sürümü dar tutalım.