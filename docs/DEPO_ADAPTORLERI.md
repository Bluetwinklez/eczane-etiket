# Depo adaptörleri

Eczam’ın mevcut e-posta gönderimi ve CSV indirmesi bu altyapıyı kullanır.
Gerçek bir depo bağlantısı, o deponun sözleşmesi ve servis tanımı doğrulandıktan
sonra ayrı bir sunucu adaptörü olarak kaydedilir. Test adaptörü ağ kullanmaz.

Sunucuda `app.locals.depoAdaptorlari` altında bir fabrika kaydedilir. Fabrika,
`{ tedarikciId, kimlik }` nesnesini alır ve desteklediği yöntemleri döndürür.

- `siparisGonder(form, { tekrarAnahtari })` başarılı gönderimde
  `{ durum: 'gonderildi', siparis_no }` döndürür. Servis tekrar anahtarını
  kullanmalı ve aynı siparişi yeniden açmamalıdır.
- `fiyatStokSorgula(barkodlar)` birim fiyat ve elde stok için
  `[{ barkod, fiyat, stok }]` döndürür. Bilinmeyen değer boş bırakılabilir.
- `durumSorgula(siparisNo)` depodaki durum için `{ durum }` döndürür.

Yönetici `PUT /api/siparisler/depolar/:id/ayar` ile adaptör türünü ve kimlik
alanlarının sunucu değişkeni adlarını tanımlar. Örneğin `kimlik.api` alanı
`ECZAM_DEPO_KIMLIK_ORNEK_API` adını taşıyabilir. Kimlik değeri sunucu ortamında
saklanır. Başvuru adları `ECZAM_DEPO_AYAR_ANAHTARI` ile şifreli saklanır ve
yedeklere alınmaz. Bu değişken en az 32 karakter olmalıdır.

Canlı fiyat ve stok düğmesi, seçili deponun adaptörü bu sorguyu desteklediğinde
otomatik sipariş listesinde görünür.
