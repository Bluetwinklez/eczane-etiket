const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { xlsxOku, zipDosyalari, dosyaOkuIkili } = require('../server/xlsxOku');

test('aylık paket şubeye ve yerel takvim ayına göre altı kullanılabilir dosya üretir', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const diger = db.prepare("INSERT INTO subeler (ad) VALUES ('Başka şube')").run().lastInsertRowid;
    db.prepare("INSERT INTO satislar (sube_id,tarih,odeme_tipi,toplam_tutar) VALUES (?,'2026-12-01 10:00:00','nakit',910)").run(diger);
    const urun = db.prepare("INSERT INTO ilaclar (ad,barkod,urun_tipi) VALUES ('Örnek KDV ürünü','8800000123456','ilac')").run().lastInsertRowid;
    const satis = db.prepare(
      "INSERT INTO satislar (sube_id,tarih,odeme_tipi,toplam_tutar) VALUES (1,'2026-11-30 22:30:00','karma',110)"
    ).run().lastInsertRowid;
    db.prepare('INSERT INTO satis_kalemleri (satis_id,ilac_id,ilac_adi,adet,birim_fiyat,ara_toplam) VALUES (?,?,?,?,?,?)')
      .run(satis, urun, 'Örnek KDV ürünü', 1, 110, 110);
    db.prepare("INSERT INTO satis_odemeleri (satis_id,odeme_tipi,tutar) VALUES (?,'nakit',40),(?,'kredi_karti',70)").run(satis,satis);
    db.prepare("INSERT INTO giderler (sube_id,kategori,aciklama,tutar,tarih) VALUES (1,'diger','Örnek gider',15,'2026-12-05')").run();
    db.prepare("INSERT INTO kasa_kapanislari (sube_id,tarih,fark) VALUES (1,'2026-12-01',2)").run();
    const tedarik = db.prepare("INSERT INTO tedarikciler (firma_adi,vergi_no) VALUES ('Örnek Tedarikçi','1234567890')").run().lastInsertRowid;
    const kabul = db.prepare("INSERT INTO mal_kabulleri (sube_id,tedarikci_id,fatura_no,fatura_tarihi,toplam_tutar) VALUES (1,?,'F-1','2026-12-02',44)").run(tedarik).lastInsertRowid;
    db.prepare("INSERT INTO faturalar (sube_id,kaynak,durum,fatura_no,tarih,mal_kabul_id,tedarikci_vkn,kdv_haric,kdv,toplam) VALUES (1,'xml','onaylandi','F-1','2026-12-02',?,'1234567890',40,4,44)").run(kabul);
    const yol = '/api/muhasebe/aylik-paket';
    assert.equal((await kasiyer.post(yol, { ay: '2026-12' })).status, 403);
    assert.equal((await eczaci.post(yol, { ay: '2026-13' })).status, 400);
    assert.equal((await admin.post(yol, { ay: '2026-12', esleme: { kasa: [['lisans', 'Yetkisiz']] } })).status, 400);
    const sonuc = await fetch(s.base + yol + '?sube_id=' + diger, { method: 'POST', headers: { Cookie: eczaci.cerez(), 'Content-Type':'application/json' },
      body: JSON.stringify({ ay:'2026-12', esleme: { satislar: [['odeme','Ödeme'],['tarih','İşlem günü'],['toplam','Brüt'],['kdv','Vergi']] } }) });
    assert.equal(sonuc.status, 200);
    assert.match(sonuc.headers.get('content-disposition'), /eczam-muhasebe-2026-12.zip/);
    const paket = Buffer.from(await sonuc.arrayBuffer());
    const dosyalar = zipDosyalari(paket);
    assert.deepEqual([...dosyalar.keys()].sort(), ['alis-faturalari.xlsx','e-arsiv-faturalari.xlsx','giderler.xlsx','kasa.xlsx','ozet.pdf','satislar.xlsx']);
    const kitap = (ad) => xlsxOku(dosyaOkuIkili(paket, dosyalar, ad + '.xlsx'));
    const satislar = kitap('satislar')[0].satirlar;
    assert.deepEqual(satislar[0], ['Ödeme','İşlem günü','Brüt','Vergi']);
    assert.equal(satislar.slice(1).reduce((n,r) => n + Number(r[3]),0),10);
    const odemeler = Object.fromEntries(satislar.slice(1).map(([tip, tarih, tutar]) => {
      assert.equal(tarih,'2026-12-01');
      return [tip,Number(tutar)];
    }));
    assert.deepEqual(odemeler, { nakit:40, kredi_karti:70 });
    assert.equal(kitap('alis-faturalari')[0].satirlar.length, 2);
    assert.equal(Number(kitap('kasa')[0].satirlar[1].at(-1)), 2);
    assert.equal(Number(kitap('giderler')[0].satirlar[1].at(-1)), 15);
    assert.equal(dosyaOkuIkili(paket, dosyalar, 'ozet.pdf').subarray(0,4).toString(),'%PDF');
  } finally {
    await s.kapat();
  }
});
