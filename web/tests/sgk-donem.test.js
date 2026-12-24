const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const xml = require('../server/kamu/xml');

test('SGK donemi uyarilari gosterir, onayla kapanir ve mali toplami sabitler', async () => {
  const sunucu = await sunucuBaslat();
  const ortam = { kullanici: process.env.MEDULA_KULLANICI, sifre: process.env.MEDULA_SIFRE };
  try {
    const admin = await girisliIstemci(sunucu.base, 'admin');
    const eczaci = await girisliIstemci(sunucu.base, 'eczaci');
    const kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
    const url = '/api/sgk-donem/2026-10';
    const satisYaz = db.prepare("INSERT INTO satislar(sube_id, toplam_tutar, odeme_tipi, sgk_recete, recete_no, tarih) VALUES (1, ?, 'sgk', 1, ?, '2026-10-14 12:00:00')");
    const receteYaz = db.prepare(`INSERT INTO medula_receteler(sube_id, recete_no, alim_tarihi, toplam, odenecek, katilim_payi, eczane_indirimi, satis_id, silindi)
      VALUES (1, ?, ?, ?, ?, ?, 0.01, ?, ?)`);
    const a = Number(satisYaz.run(10.02, 'SGK1').lastInsertRowid);
    const b = Number(satisYaz.run(0.2, 'SGK2').lastInsertRowid);
    const c = Number(satisYaz.run(15, 'SGK3').lastInsertRowid);
    const d = Number(satisYaz.run(2, 'SGK4').lastInsertRowid);
    satisYaz.run(1, 'SGK1');
    db.prepare('INSERT INTO satis_kalemleri(satis_id, ilac_id, ilac_adi, adet, birim_fiyat, ara_toplam) VALUES (?, 1, ?, 1, 10.02, 10.02)').run(a, 'Örnek ürün');
    receteYaz.run('SGK1', '2026-10-14', 10, 0.1, 0.1, a, 0);
    receteYaz.run('SGK2', '2026-10-15', 0.2, 0.2, 0.2, b, 0);
    receteYaz.run('SGK3', '2026-10-15', 15, 15, 0, c, 1);
    receteYaz.run('SGK4', '2026-09-30', 2, 1, 0, d, 0);
    assert.equal((await kasiyer.get(url)).status, 403);
    const sube2 = Number(db.prepare("INSERT INTO subeler(ad) VALUES ('Deneme şubesi')").run().lastInsertRowid);
    assert.equal((await eczaci.get(url + '?sube_id=' + sube2)).status, 404);
    assert.equal((await admin.get(url + '?sube_id=' + sube2)).data.ozet.recete_sayisi, 0);

    const v = (await eczaci.get(url)).data;
    assert.deepEqual(v.ozet, { recete_sayisi: 2, toplam: 10.2, odenecek: 0.3, katilim_payi: 0.3, eczane_indirimi: 0.02 });
    for (const kod of ['mukerrer', 'tutar', 'silindi', 'donem_disi', 'karekod']) {
      assert.ok(v.uyarilar.some((u) => u.kod === kod), kod);
    }
    assert.equal((await eczaci.post(url + '/kapat', { zorla: true })).status, 409);
    const kapanis = await eczaci.post(url + '/kapat', { zorla: true, gerekce: 'Mutabakat kontrol edildi' });
    assert.equal(kapanis.status, 200, JSON.stringify(kapanis.data));
    assert.equal(kapanis.data.durum, 'kapandi');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM medula_receteler WHERE donem_id IS NOT NULL').get().n, 2);
    db.prepare("UPDATE medula_receteler SET odenecek = 10 WHERE recete_no = 'SGK1'").run();
    assert.equal((await admin.get(url)).data.ozet.odenecek, 0.3);
    const csv = await fetch(sunucu.base + url + '/icmal?format=csv', { headers: { Cookie: eczaci.cerez() } });
    const icerik = await csv.text();
    assert.match(icerik, /Toplam;;10\.2;0\.3;0\.3;0\.02/);
    assert.doesNotMatch(icerik, /SGK3|SGK4/);
    const pdf = await fetch(sunucu.base + url + '/icmal?format=pdf', { headers: { Cookie: eczaci.cerez() } });
    assert.equal(pdf.headers.get('content-type'), 'application/pdf');
    assert.match((await pdf.text()).slice(0, 8), /^%PDF/);

    assert.equal((await eczaci.put(url + '/alici', {})).status, 403);
    const alici = await admin.put(url + '/alici', { unvan: 'Örnek SGK', kimlik: '1000000000', adres: 'Örnek adres', ilce: 'Merkez', il: 'Ankara', kdv: 10 });
    assert.equal(alici.status, 200);
    require('../server/eArsiv').ayarlariYaz({ unvan: 'Örnek eczane', vkn: '1000000001', vergi_dairesi: 'Örnek daire', il: 'Ankara' });
    const taslak = await fetch(sunucu.base + url + '/fatura-taslak', { headers: { Cookie: eczaci.cerez() } });
    assert.equal(taslak.status, 200);
    assert.match(await taslak.text(), /<cbc:PayableAmount currencyID="TRY">0.30<\/cbc:PayableAmount>/);

    await admin.put('/api/kamu/medula/ayar', { mod: 'deneme', eczane_kodu: '123' });
    const deneme = await eczaci.post('/api/kamu/medula/esitle', { tarih: '2026-10-15' });
    assert.equal(deneme.data.aktarilan, 0);
    assert.equal(deneme.data.onizleme, true);
    await admin.put('/api/kamu/medula/ayar', { mod: 'canli', eczane_kodu: '123' });
    process.env.MEDULA_KULLANICI = 'test-user';
    process.env.MEDULA_SIFRE = 'test-password';
    xml.ayarla({ fetch: async () => new Response(`<gunlukStokBilgisiSorgulamaReturn><sonucKodu>0</sonucKodu>
      <receteListesi><receteNo>SGK5</receteNo><receteTarihi>15.10.2026</receteTarihi><ilacAlimTarihi>15.10.2026</ilacAlimTarihi><toplamTutar>10</toplamTutar></receteListesi>
      <receteSilinenListesi><receteNo>SGK1</receteNo></receteSilinenListesi></gunlukStokBilgisiSorgulamaReturn>`) });
    const kapaliAktarim = await eczaci.post('/api/kamu/medula/esitle', { tarih: '2026-10-15' });
    assert.equal(kapaliAktarim.data.aktarilan, 0);
    assert.deepEqual(kapaliAktarim.data.kapali_donem.map((r) => r.recete_no), ['SGK5', 'SGK1']);
    assert.equal((await eczaci.post(url + '/ac', { gerekce: 'Düzeltme geldi' })).status, 403);
    assert.equal((await admin.post(url + '/ac', {})).status, 400);
    assert.equal((await admin.post(url + '/ac', { gerekce: 'Düzeltme geldi' })).status, 200);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM medula_receteler WHERE donem_id IS NOT NULL').get().n, 0);
    const acikAktarim = await eczaci.post('/api/kamu/medula/esitle', { tarih: '2026-10-15' });
    assert.equal(acikAktarim.data.aktarilan, 1);
    assert.equal(acikAktarim.data.silinen.length, 1);
  } finally {
    xml.ayarla({ fetch: (...args) => fetch(...args) });
    if (ortam.kullanici === undefined) delete process.env.MEDULA_KULLANICI;
    else process.env.MEDULA_KULLANICI = ortam.kullanici;
    if (ortam.sifre === undefined) delete process.env.MEDULA_SIFRE;
    else process.env.MEDULA_SIFRE = ortam.sifre;
    await sunucu.kapat();
  }
});

test('raporlu ilaç: eşleşen rapor alım gününde geçerli değilse uyarır; geçerliyse, ilgisizse ya da raporsuzsa uyarmaz', async () => {
  const sunucu = await sunucuBaslat();
  try {
    const eczaci = await girisliIstemci(sunucu.base, 'eczaci');
    const ilac = Number(db.prepare("INSERT INTO ilaclar(ad, etken_madde, satis_fiyati) VALUES ('SENTETIKOL 5 MG 28 TABLET', 'Sentetik Etken', 10)").run().lastInsertRowid);
    const recete = (no, raporlar) => {
      const m = Number(db.prepare('INSERT INTO musteriler(ad_soyad) VALUES (?)').run('Deneme ' + no).lastInsertRowid);
      for (const [ad, bas, bit] of raporlar) db.prepare('INSERT INTO hasta_raporlari(musteri_id, sube_id, ilac, baslangic, bitis) VALUES (?, 1, ?, ?, ?)').run(m, ad, bas, bit);
      const s = Number(db.prepare("INSERT INTO satislar(sube_id, musteri_id, toplam_tutar, odeme_tipi, sgk_recete, recete_no, tarih) VALUES (1, ?, 10, 'sgk', 1, ?, '2026-11-14 12:00:00')").run(m, no).lastInsertRowid);
      db.prepare('INSERT INTO satis_kalemleri(satis_id, ilac_id, ilac_adi, adet, birim_fiyat, ara_toplam) VALUES (?, ?, ?, 1, 10, 10)').run(s, ilac, 'Sentetikol');
      db.prepare("INSERT INTO medula_receteler(sube_id, recete_no, alim_tarihi, toplam, odenecek, satis_id) VALUES (1, ?, '2026-11-14', 10, 10, ?)").run(no, s);
    };
    recete('BITMIS', [['Sentetikol', '2025-11-01', '2026-11-13']]);
    recete('ETKEN', [['sentetik etken', '2026-11-15', '2027-11-15']]);
    recete('SONGUN', [['Sentetikol', '2025-11-14', '2026-11-14']]);
    recete('YENILENMIS', [['Sentetikol', '2025-01-01', '2026-01-01'], ['Sentetikol', '2026-01-02', '2027-01-01']]);
    recete('ILGISIZ', [['Başka İlaç', '2025-01-01', '2026-01-01']]);
    recete('RAPORSUZ', []);
    const v = (await eczaci.get('/api/sgk-donem/2026-11')).data;
    assert.deepEqual(v.uyarilar.filter((u) => u.kod === 'rapor').map((u) => u.recete_no).sort(), ['BITMIS', 'ETKEN']);
  } finally {
    await sunucu.kapat();
  }
});
