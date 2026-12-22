<!-- bolum: Veri taşıma -->
- Eski programın SQL Server yedeği (.bak) ve veri dosyası (.mdf) artık doğrudan okunuyor; yedeğin tarihi, tabloları ve kayıt sayıları önce gösterilir, ürün, müşteri ve tedarikçi olabilecek tablolar üstte gelir. 150 MB'tan büyük yedekler Eczam'ın kurulu olduğu bilgisayarda "Klasör seç" ile bulunur.
- Sıkıştırılmış yedek, bilgisayarda SQL Server varsa onayınızla onun üzerinden açılır: geçici bir veritabanı oluşturulur, tablolar okunur ve sonra kaldırılır; var olan veritabanlarına dokunulmaz.
- ZIP içindeki yedekler de okunuyor; ZIP şifreliyse şifresi bir kez sorulur ve kaydedilmez.
- Şifreli yedek yalnız sertifikasının bulunduğu SQL Server'da açılabilir. Açılamayan yedeklerde nedeni yazılır ve okunabilir yedek almak için hazır komut verilir.
