# Değişiklik parçaları

Her kullanıcıya dönük PR, bu klasöre **kendi dosyasını** ekler: `degisiklikler/<kisa-ad>.md`
(örnek: `degisiklikler/fatura-odeme-turu.md`). `CHANGELOG.md` dosyasına elle dokunulmaz; böylece
paralel PR'lar çakışmaz ve bir PR, sürüm çıktıktan sonra eski başlığın altına düşmez.

## Biçim

- Dosyada 1-3 madde olur; her madde `- ` ile başlar, eczacının anlayacağı sade Türkçe ile yazılır.
- İsteğe bağlı ilk satır `<!-- bolum: Fatura -->` maddeleri sürüm notunda `### Fatura` alt başlığı altında toplar.

```
<!-- bolum: Fatura -->
- Okutulan faturanın vadeli mi peşin mi olduğu artık ayrı gösteriliyor.
```

## Sürümde ne olur

PR `main`'e birleşince `.github/workflows/surum-yayinla.yml` çalışır. Bu klasörde (README.md dışında)
dosya varsa sürüm bir artırılır, parçalar `CHANGELOG.md`'de yeni `## [X.Y.Z]` bölümüne toplanır
(bölüme göre gruplanır, dosya adı sırasıyla) ve parça dosyaları silinir. Parça yoksa sürüm çıkmaz.
Eski usul `## [Yayınlanmamış]` bölümü de hâlâ okunur. Parçalar henüz yayınlanmadığı için programın
"Yenilikler" ekranında görünmez.
