'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { belgeMaliyeti, kurus, para } = require('../server/faturaMaliyet');

const KOK = path.resolve(__dirname, '../..');
const SCRATCH = path.join(KOK, 'scratch');

// Veritabanı yardımcısı import sırasında yazar. Bütün yol kontrolleri ondan önce yapılır.
function hedefAyir(hedef) {
  if (process.env.ECZANEM_DB_PATH) throw new Error('ECZANEM_DB_PATH tanımlıyken demo oluşturulmaz. Ayrı bir terminal kullanın.');
  if (!hedef) throw new Error('Kullanım: node scripts/demo-veri.js --db ../scratch/eczam-demo-kayit/demo.db');
  const dosya = path.resolve(hedef);
  const dizin = path.dirname(dosya);
  if (path.dirname(dizin) !== SCRATCH || !/^eczam-demo-[a-z0-9-]+$/.test(path.basename(dizin)) || path.basename(dosya) !== 'demo.db') {
    throw new Error('Yalnız çalışma ağacındaki scratch/eczam-demo-<ad>/demo.db yolu kullanılabilir.');
  }
  // Junction/symlink üzerinden gerçek dizine çıkılmaz. Var olan dosya/dizin hiç açılmaz.
  try { fs.mkdirSync(SCRATCH); } catch (hata) { if (hata.code !== 'EEXIST') throw hata; }
  const bilgi = fs.lstatSync(SCRATCH);
  if (bilgi.isSymbolicLink() || !bilgi.isDirectory()) throw new Error('scratch gerçek bir yerel dizin olmalı.');
  try {
    fs.mkdirSync(dizin); // recursive yok: mevcut, boş olsa bile reddedilir; eşzamanlı ikinci çağrı da reddedilir.
  } catch (hata) {
    if (hata.code === 'EEXIST') throw new Error('Hedef dizin zaten var; boş veya dolu veritabanının üzerine yazılmaz. Yeni bir demo adı seçin.', { cause: hata });
    throw hata;
  }
  fs.closeSync(fs.openSync(dosya, 'wx'));
  return dosya;
}

function demoOlustur(hedef) {
  const dosya = hedefAyir(hedef);
  process.env.ECZANEM_DB_PATH = dosya;
  process.env.ECZAM_VT_BAKIMI = '0';
  const { db, ayarYaz, baseDb } = require('../server/db');
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      // Yalnız bu çağrının az önce oluşturduğu, boş dosyanın başlangıç örneklerini değiştirir.
      db.exec('DELETE FROM musteriler; DELETE FROM ilac_stok; DELETE FROM ilaclar; DELETE FROM tedarikciler;');
      const sube = db.prepare('SELECT id FROM subeler ORDER BY id LIMIT 1').get().id;
      db.prepare('DELETE FROM subeler WHERE id != ?').run(sube);
      db.prepare('UPDATE subeler SET ad = ?, adres = NULL, telefon = NULL WHERE id = ?').run('Örnek Eczanesi', sube);
      db.prepare("UPDATE kullanicilar SET ad_soyad = 'Örnek Kullanıcı'").run();
      ayarYaz('sentetik_demo', 'Yalnız ekran kaydı; gerçek veri ve resmi belge değildir.');
      ayarYaz(`fatura_yz_kontrol:${sube}`, 'emin_degilse');
      const tedarikciler = [
        { ad: 'Deneme Ecza Deposu A.Ş.', vkn: '0000000000', odeme: 'vadeli' },
        { ad: 'Örnek Sağlık Tedarik A.Ş.', vkn: '0000000001', odeme: 'pesin' }
      ];
      for (const t of tedarikciler) {
        db.prepare('INSERT INTO tedarikciler (firma_adi, vergi_no, varsayilan_odeme_sekli) VALUES (?, ?, ?)').run(t.ad, t.vkn, t.odeme);
      }
      // Kuruşlar ve oranlar yalnız sentetik aritmetik örnekleridir; piyasa fiyatı/vergi tavsiyesi değildir.
      const urunler = [
        { ad: 'Deneme Ürün A', barkod: 'DEMO-URUN-A', fiyat: 10000, oran: 10 },
        { ad: 'Deneme Ürün B', barkod: 'DEMO-URUN-B', fiyat: 5000, oran: 20 },
        { ad: 'Deneme Ürün C', barkod: 'DEMO-URUN-C', fiyat: 2500, oran: 0 }
      ].map((u) => ({ ...u, id: Number(db.prepare(`INSERT INTO ilaclar
        (ad, barkod, kategori, uretici, alis_fiyati, satis_fiyati, urun_tipi)
        VALUES (?, ?, 'Sentetik Demo', 'Örnek Üretici', ?, ?, 'medikal')`)
        .run(u.ad, u.barkod, para(BigInt(u.fiyat)), para(BigInt(u.fiyat))).lastInsertRowid) }));
      for (const u of urunler) {
        db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, 50)').run(u.id, sube);
        db.prepare("INSERT INTO stok_hareketleri (ilac_id, sube_id, tip, adet, aciklama) VALUES (?, ?, 'giris', 50, 'Sentetik demo açılış stoğu')").run(u.id, sube);
      }
      for (let i = 1; i <= 10; i++) {
        const t = tedarikciler[(i - 1) % tedarikciler.length];
        const kalemler = urunler.map((u, n) => ({
          urun_adi: u.ad, barkod: u.barkod, ilac_id: u.id, miktar: n === 0 ? 2 : 1,
          birim_fiyat: para(BigInt(u.fiyat)), kdv_orani: u.oran, iskonto_orani: 0, mf: 0
        }));
        const maliyet = belgeMaliyeti(kalemler, { para_birimi: 'TRY' });
        const toplam = maliyet.toplamlar[0];
        const dilimler = kalemler.map((k) => {
          const matrah = kurus(k.birim_fiyat) * BigInt(k.miktar);
          return { oran: k.kdv_orani, matrah: para(matrah), kdv: para(matrah * BigInt(k.kdv_orani) / 100n) };
        });
        const id = db.prepare(`INSERT INTO faturalar
          (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, para_birimi,
           kdv_haric, iskonto, kdv, toplam, mal_hizmet_toplam, kdv_dilimleri, odeme_sekli,
           odeme_sekli_kaynak, odeme_sekli_dayanak, vade_tarihi, notlar)
          VALUES (?, 'elle', 'okundu', ?, ?, ?, '2026-12-19', 'TRY', ?, 0, ?, ?, ?, ?, ?, 'kullanici', ?, ?, ?)`)
          .run(sube, t.ad, t.vkn, `DMO2026${String(i).padStart(9, '0')}`, toplam.kdv_haric, toplam.kdv,
            toplam.kdv_dahil, toplam.kdv_haric, JSON.stringify(dilimler), t.odeme,
            'Sentetik demo ödeme seçimi', t.odeme === 'vadeli' ? '2027-01-18' : null,
            'SENTETİK DEMO — gerçek fatura, OCR veya yapay zekâ sonucu değildir.').lastInsertRowid;
        for (const [n, k] of kalemler.entries()) {
          db.prepare(`INSERT INTO fatura_kalemleri
            (fatura_id, sira, urun_adi, barkod, ilac_id, miktar, mf, birim, birim_fiyat, iskonto_orani, kdv_orani, kdv_tutari, tutar, ilac_kaynak)
            VALUES (?, ?, ?, ?, ?, ?, 0, 'ADET', ?, 0, ?, ?, ?, 'elle')`)
            .run(id, n + 1, k.urun_adi, k.barkod, k.ilac_id, k.miktar, k.birim_fiyat, k.kdv_orani, dilimler[n].kdv, dilimler[n].matrah);
        }
      }
      // Bu sayaçlar hazır sahne verisidir; gerçek OCR/YZ başarısı veya dış çağrı kaydı değildir.
      db.prepare(`INSERT INTO fatura_ogrenme_depolari
        (sube_id, vkn, durum, ardisik_uyum, karsilastirma, son_fark_sayisi, odeme_sekli, odeme_kaynak, odeme_ardisik, odeme_dayanak)
        VALUES (?, ?, 'ogrenildi', 3, 3, 0, 'vadeli', 'kullanici', 3, 'Hazır sentetik demo kaydı')`).run(sube, tedarikciler[0].vkn);
      db.exec('COMMIT');
    } catch (hata) {
      db.exec('ROLLBACK');
      throw hata;
    }
  } finally {
    baseDb.close();
  }
  // Tarayıcıda açıp yalnız belgeyi ekran görüntüsü olarak kaydedin; kamera gerekmez.
  fs.writeFileSync(path.join(path.dirname(dosya), 'fatura-demo.html'), `<!doctype html>
<html lang="tr"><meta charset="utf-8"><title>Sentetik demo faturası</title>
<style>body{font:22px Arial;color:#111;background:#fff;max-width:1000px;margin:40px auto}table{border-collapse:collapse;width:100%}td,th{border:2px solid #333;padding:12px;text-align:left}</style>
<h1>SENTETİK DEMO — Resmi belge değildir</h1>
<p>Satıcı: Deneme Ecza Deposu A.Ş. — VKN: 0000000000 (sentetik)</p>
<p>Alıcı: Örnek Eczanesi</p><p>Fatura no: DMO2026000000011 — Tarih: 19.12.2026</p>
<table><thead><tr><th>Ürün</th><th>Adet</th><th>Birim fiyat</th><th>KDV %</th><th>Matrah</th><th>KDV</th></tr></thead>
<tbody><tr><td>Deneme Ürün A</td><td>2</td><td>100,00</td><td>10</td><td>200,00</td><td>20,00</td></tr>
<tr><td>Deneme Ürün B</td><td>1</td><td>50,00</td><td>20</td><td>50,00</td><td>10,00</td></tr>
<tr><td>Deneme Ürün C</td><td>1</td><td>25,00</td><td>0</td><td>25,00</td><td>0,00</td></tr></tbody></table>
<p>Mal/hizmet toplamı: 275,00 TRY — İskonto: 0,00 TRY</p>
<p>KDV toplamı: 30,00 TRY — Ödenecek toplam: 305,00 TRY</p>
<p>Ödeme şekli: Vadeli — Vade: 18.01.2027 (30 gün)</p>
<p>Tüm adlar, kimlikler, fiyatlar ve oranlar yalnız sentetik gösterim içindir.</p></html>`, { encoding: 'utf8', flag: 'wx' });
  return dosya;
}

if (require.main === module) {
  try {
    if (process.argv.length !== 4 || process.argv[2] !== '--db') throw new Error('Kullanım: node scripts/demo-veri.js --db ../scratch/eczam-demo-kayit/demo.db');
    const dosya = demoOlustur(process.argv[3]);
    console.log(`Sentetik demo hazır: ${dosya}\n10 fatura, 3 ürün, 150 birim açılış stoğu. Gerçek bağlantı kurulmadı.`);
  } catch (hata) {
    console.error(hata.code ? 'Demo oluşturulamadı; hedefi ve yerel dosya izinlerini kontrol edin.' : hata.message);
    process.exitCode = 1;
  }
}

module.exports = { demoOlustur };
