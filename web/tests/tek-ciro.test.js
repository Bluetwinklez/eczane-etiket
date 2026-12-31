// Tek ciro kuralı: iptal edilmemiş satışlar eksi iadeler; iade kendi gününden düşer. Aynı dönem her ekranda aynı tutarı verir.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');
const satisOzeti = require('../server/satisOzeti');

let s, admin, kasiyer;
const bugun = yerelGun();
const dun = yerelGun(-1);
const y2 = (n) => Math.round(n * 100) / 100;
const topla = (satirlar, alan) => y2(satirlar.reduce((t, r) => t + r[alan], 0));
const tamam = (r, kod = 200) => (assert.equal(r.status, kod, JSON.stringify(r.data)), r.data);
const al = async (url, c = admin) => tamam(await c.get(url));
const eskiSatir = () => db.prepare('SELECT COUNT(*) AS n, SUM(toplam_tutar) AS t, SUM(ara_toplam) AS a FROM satislar').get();

// Elle hesap:
//  dün    A satışı 10 x 10,00 = 100,00                              dünün cirosu   100,00
//  bugün  A'dan 3 kutu iade                              -30,00
//         B satışı 2 x 50,00, %10 indirim                 90,00
//         B'den 1 kutu iade                              -45,00
//         C satışı 100,00, aynı gün iptal                  0,00     bugünün cirosu  15,00
//                                                                   iki gün        115,00
const DUN = 100, BUGUN = 15, IKI_GUN = 115;

before(async () => {
  s = await sunucuBaslat();
  admin = await girisliIstemci(s.base, 'admin');
  kasiyer = await girisliIstemci(s.base, 'kasiyer');
  const urun = async (ad, satis_fiyati, alis_fiyati, ek) => {
    const { id } = tamam(await admin.post('/api/ilaclar', { ad, satis_fiyati, alis_fiyati, ...ek }), 201);
    tamam(await admin.post(`/api/ilaclar/${id}/stok`, { tip: 'giris', adet: 50, parti_no: 'P1', skt: '2032-01-01' }), 200);
    return id;
  };
  const a = await urun('Ciro Deneme A', 10, 4, { kategori: 'Vitamin' });
  const b = await urun('Ciro Deneme B', 50, 30, { kategori: 'Bakım', receteli: true });
  const c = await urun('Ciro Deneme C', 100, 60, { kategori: 'Vitamin' });
  const sat = async (ilac_id, adet, ek = {}) => tamam(await admin.post('/api/satislar', { kalemler: [{ ilac_id, adet }], odeme_tipi: 'nakit', ...ek }), 201);
  const iade = async (satis, adet) => tamam(await admin.post('/api/iadeler', { satis_id: satis.id, kalemler: [{ satis_kalem_id: satis.kalemler[0].id, adet }] }), 201);

  const sA = await sat(a, 10);
  db.prepare("UPDATE satislar SET tarih = datetime(tarih, '-1 day'), doktor_adi = 'Deneme Doktor' WHERE id = ?").run(sA.id);
  const sB = await sat(b, 2, { indirim_yuzdesi: 10 });
  db.prepare("UPDATE satislar SET doktor_adi = 'Deneme Doktor' WHERE id = ?").run(sB.id);
  const sC = await sat(c, 1);
  assert.deepEqual([sA.toplam_tutar, sB.toplam_tutar, sC.toplam_tutar], [100, 90, 100]);
  const onceki = eskiSatir();
  assert.equal((await iade(sA, 3)).toplam_tutar, 30);
  assert.equal((await iade(sB, 1)).toplam_tutar, 45);
  tamam(await admin.post(`/api/iadeler/iptal/${sC.id}`, { neden: 'Deneme iptal' }), 201);
  assert.deepEqual(eskiSatir(), onceki, 'iade ve iptal satış tutarlarını değiştirmez');
});
after(() => s.kapat());

for (const [ad, bayrak] of [['özet tablosundan', undefined], ['ham defterden', '0']]) {
  test(`ana sayfa cirosu nettir (${ad})`, async () => {
    if (bayrak) process.env.ECZAM_SATIS_OZETI = bayrak;
    try {
      assert.equal(satisOzeti.okunabilir(db, 1), !bayrak);
      for (const c of [admin, kasiyer]) {
        const p = await al('/api/satislar/panel-ozet', c);
        assert.deepEqual(p.gunluk.slice(-2).map((g) => [g.toplam, g.adet]), [[DUN, 1], [BUGUN, 1]]);
        assert.equal(topla(p.gunluk, 'toplam'), IKI_GUN);
        assert.equal(topla(p.aylik, 'toplam'), IKI_GUN);
        assert.equal(topla(p.saatlik_tam, 'toplam'), BUGUN);
        // Vitamin: 100 - 30 = 70; Bakım: 90 - 45 = 45
        assert.deepEqual(p.kategoriler, [{ kategori: 'Vitamin', son_30: 70, onceki_30: 0 }, { kategori: 'Bakım', son_30: 45, onceki_30: 0 }]);
        assert.deepEqual([p.yildiz.ad, p.yildiz.adet, p.yildiz.ciro], ['Ciro Deneme A', 7, 70]);
        assert.equal(p.bugun_iade, c === admin ? 75 : null);
      }
    } finally {
      delete process.env.ECZAM_SATIS_OZETI;
    }
  });
}

test('telefon özeti: ciro, grafik, şube ve reçeteli ayrımı nettir', async () => {
  const g = await al('/api/mobil/ozet?donem=gun');
  assert.deepEqual([g.toplam, g.iade, g.net, g.onceki.net], [90, 75, BUGUN, DUN]);
  assert.deepEqual(g.seri.slice(-2).map((x) => x.toplam), [DUN, BUGUN]);
  assert.deepEqual([g.receteli, g.recetesiz], [45, -30]);
  assert.deepEqual([g.subeler[0].toplam, g.subeler[0].fark], [BUGUN, -85]);
  const h = await al('/api/mobil/ozet?donem=hafta');
  assert.deepEqual([h.net, h.seri.at(-1).toplam, y2(h.receteli + h.recetesiz)], [IKI_GUN, IKI_GUN, IKI_GUN]);
});

test('aynı dönem her raporda aynı ciroyu verir', async () => {
  const { satisOzeti: asistanOzeti } = require('../server/asistan');
  for (const [bas, bit, ciro] of [[dun, dun, DUN], [bugun, bugun, BUGUN], [dun, bugun, IKI_GUN]]) {
    const q = `baslangic=${bas}&bitis=${bit}`;
    const rapor = (ad) => al(`/api/raporlar/${ad}${ad.includes('?') ? '&' : '?'}${q}`);
    const sonuc = {
      satis: topla(await rapor('satis'), 'toplam_ciro'),
      haftalik: topla(await rapor('satis?periyot=haftalik'), 'toplam_ciro'),
      aylik: topla(await rapor('satis?periyot=aylik'), 'toplam_ciro'),
      enCokSatan: topla(await rapor('en-cok-satan'), 'toplam_ciro'),
      karZarar: topla(await rapor('kar-zarar'), 'ciro'),
      urunKar: topla(await rapor('urun-kar'), 'ciro'),
      depoKar: topla(await rapor('depo-kar'), 'ciro'),
      urunTipi: topla(await rapor('urun-tipi'), 'toplam_ciro'),
      personel: topla(await rapor('personel-performans'), 'toplam_ciro'),
      abc: topla(await rapor('abc'), 'ciro'),
      doktor: topla(await rapor('doktor-bazinda'), 'ciro'),
      muhasebe: (await al(`/api/muhasebe/ozet?${q}`)).net_hasilat,
      muhasebeGunluk: topla(await al(`/api/muhasebe/gunluk?${q}`), 'net_hasilat')
    };
    if (bit === bugun) sonuc.asistan = asistanOzeti(1, bas === bit ? 1 : 2, 0, { tumSatislar: true }).ciro;
    if (bit === dun) sonuc.asistan = asistanOzeti(1, 1, 1, { tumSatislar: true }).ciro;
    assert.deepEqual(sonuc, Object.fromEntries(Object.keys(sonuc).map((k) => [k, ciro])), `${bas} – ${bit}`);
  }
});

test('kasa, X raporu, hedef, gün sonu, öneriler, yoğunluk ve asistan aynı ciroyu verir', async () => {
  const x = await al('/api/kasa-kapanislari/x-raporu');
  assert.deepEqual([x.toplam, topla(x.saatlik, 'ciro'), topla(x.personel, 'ciro')], [BUGUN, BUGUN, BUGUN]);
  assert.equal((await al(`/api/kasa-kapanislari/ozet?tarih=${dun}`)).toplam, DUN);
  assert.equal(topla(await al('/api/hedefler'), 'gerceklesen'), IKI_GUN);
  const { ozet } = await al('/api/gun-sonu/onizleme');
  assert.deepEqual([ozet.net_hasilat, ozet.dun_ciro], [BUGUN, DUN]);
  const { gun_sonu } = await al('/api/oneriler');
  assert.deepEqual([gun_sonu.ciro, gun_sonu.dun_ciro], [BUGUN, DUN]);
  const y = await al('/api/raporlar/yogunluk?gun=7');
  assert.equal(topla(y.matris.flat(), 'ciro'), IKI_GUN);
  for (const yol of [{ pencere: true }, { mobilYerel: true }]) {
    const r = tamam(await admin.post('/api/asistan', { ...yol, mesajlar: [{ rol: 'kullanici', metin: 'bugün kaç satış yaptık' }] }));
    assert.match(r.yanit, /Ciro: 15,00 TL/);
    assert.doesNotMatch(r.yanit, /düşülmemiş/);
  }
});

test('dışa aktarılan satış raporu ekrandaki ciroyu yazar; yalnız iade olan gün de satırdır', async () => {
  const csv = await fetch(`${s.base}/api/raporlar/satis?format=csv&baslangic=${dun}&bitis=${bugun}`, { headers: { cookie: admin.cerez() } });
  const metin = await csv.text();
  assert.equal(csv.status, 200, metin);
  assert.match(metin, new RegExp(`${bugun}.*15,00`));
  assert.match(metin, new RegExp(`${dun}.*100,00`));
  // Satışı olmayan güne düşen iade o günün cirosunu eksiye indirir, rapordan kaybolmaz
  const { id } = db.prepare("SELECT id FROM iadeler WHERE toplam_tutar = 30").get();
  const eski = db.prepare('SELECT tarih FROM iadeler WHERE id = ?').get(id).tarih;
  db.prepare("UPDATE iadeler SET tarih = datetime(tarih, '-3 day') WHERE id = ?").run(id);
  try {
    const gun = yerelGun(-3);
    assert.deepEqual(await al(`/api/raporlar/satis?baslangic=${gun}&bitis=${gun}`), [{ donem: gun, satis_adedi: 0, satis_tutari: 0, iade_tutari: 30, toplam_ciro: -30 }]);
    assert.equal((await al('/api/satislar/panel-ozet')).gunluk.at(-4).toplam, -30);
  } finally {
    db.prepare('UPDATE iadeler SET tarih = ? WHERE id = ?').run(eski, id);
  }
});

test('eski sürümün özeti açılışta bir kez yeniden kurulur; dolarken de sayılar doğrudur', async () => {
  const onceki = eskiSatir();
  db.prepare('UPDATE satis_ozet_durum SET surum = 2').run();
  db.prepare('UPDATE satis_ozet_kategori SET ciro = ciro + 1000').run();
  assert.equal(satisOzeti.okunabilir(db, 1), false, 'eski özet okunmaz');
  const bekle = async (mesaj) => assert.equal((await al('/api/satislar/panel-ozet')).kategoriler.find((k) => k.kategori === 'Bakım').son_30, 45, mesaj);
  await bekle('kurulmadan önce');
  assert.equal(satisOzeti.kur(db, { eszamanliSinir: 0 }).kuruldu, true);
  assert.equal(satisOzeti.okunabilir(db, 1), false);
  await bekle('dolarken');
  while (satisOzeti.doldurmaAdimi(db, 1));
  assert.equal(satisOzeti.okunabilir(db, 1), true);
  await bekle('dolduktan sonra');
  assert.equal(satisOzeti.denetle(db).fark_sayisi, 0);
  assert.deepEqual(eskiSatir(), onceki, 'satışlar yeniden yazılmaz');
});

test('özet tetikleyicileri indirim ve puan değişince de ham defterle aynı kalır', () => {
  const { id } = db.prepare('SELECT id FROM satislar WHERE indirim_tutari > 0').get();
  const denk = (mesaj) => assert.equal(satisOzeti.denetle(db).fark_sayisi, 0, mesaj);
  const ciro = () => y2(db.prepare("SELECT SUM(ciro) AS c FROM satis_ozet_kategori WHERE kategori = 'Bakım'").get().c);
  assert.equal(ciro(), 90);
  db.exec('BEGIN; PRAGMA defer_foreign_keys = ON');
  try {
    db.prepare('UPDATE satislar SET puan_indirimi = 5, toplam_tutar = 85 WHERE id = ?').run(id);
    denk('puan');
    assert.equal(ciro(), 85);
    db.prepare('DELETE FROM satis_kalemleri WHERE satis_id = ?').run(id);
    denk('kalem silme');
  } finally {
    db.exec('ROLLBACK');
  }
  denk('geri alma');
});
