const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');

process.env.ECZANEM_SAAT_FARKI = '3';
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db, baseDb, dbContext } = require('../server/db');
const agirIs = require('../server/agirIs');
const adayListeleri = require('../server/adayListeleri');
const { yerelGun } = require('../server/zaman');
const { diskFiksturuOlustur, ayriSunucuBaslat, ucOlc } = require('./hiz-fiksturu');

let sunucu;
let admin;

const subeEkle = (ad) => db.prepare('INSERT INTO subeler (ad) VALUES (?)').run(ad).lastInsertRowid;
const gunOnceTimestamp = (gun) => `${yerelGun(-gun)} 10:00:00`;

function adayFiksturuDoldur(dbYolu) {
  const diskDb = new DatabaseSync(dbYolu);
  try {
    diskDb.exec('BEGIN');
    diskDb.exec('UPDATE ilaclar SET kutu_gun = 30 WHERE id % 20 = 1');
    diskDb.prepare(`
      INSERT INTO mal_kabulleri (sube_id, tedarikci_id, tarih)
      SELECT u.sube_id, t.id, ? FROM tedarikciler t
      CROSS JOIN kullanicilar u WHERE u.kullanici_adi = 'admin'
    `).run(gunOnceTimestamp(45));
    diskDb.exec(`
      INSERT INTO mal_kabul_kalemleri (mal_kabul_id, ilac_id, adet, alis_fiyati, birim_maliyet, parti_no)
      SELECT mk.id, p.ilac_id, p.giris_miktari, i.alis_fiyati, i.alis_fiyati,
             CASE WHEN p.id % 4 = 0 THEN NULL ELSE p.parti_no END
      FROM ilac_partileri p
      JOIN ilaclar i ON i.id = p.ilac_id
      JOIN (
        SELECT id, sube_id, ROW_NUMBER() OVER (ORDER BY id) AS sira, COUNT(*) OVER () AS toplam
        FROM mal_kabulleri
      ) mk ON mk.sube_id = p.sube_id AND mk.sira = p.id % mk.toplam + 1;
      COMMIT;
    `);
  } finally {
    diskDb.close();
  }
}

test.before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
});
test.after(() => sunucu?.kapat());

test('ilaç bitişi şube, ileti izni, aynı gün çoklu satış/iade ve hatırlatma bilgisini tek toplu SQL ile döndürür', async (t) => {
  const eskiSube = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get().sube_id;
  t.after(() => db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE kullanici_adi = 'admin'").run(eskiSube));
  const sube1 = subeEkle('Deneme Sube Hatirlatma 1');
  const sube2 = subeEkle('Deneme Sube Hatirlatma 2');

  const ilac1 = db.prepare('INSERT INTO ilaclar (ad, satis_fiyati, kutu_gun) VALUES (?, 50, 30)').run('Deneme Kronik 1').lastInsertRowid;
  const ilac2 = db.prepare('INSERT INTO ilaclar (ad, satis_fiyati, kutu_gun) VALUES (?, 40, 15)').run('Deneme Kronik 2').lastInsertRowid;
  const ilacNormal = db.prepare('INSERT INTO ilaclar (ad, satis_fiyati) VALUES (?, 20)').run('Deneme Normal Urun').lastInsertRowid;

  const mIzinli = db.prepare(
    'INSERT INTO musteriler (ad_soyad, telefon, email, ileti_izni) VALUES (?, ?, ?, 1)'
  ).run('Deneme Hasta Izinli', '05550001001', 'izinli@ornek.invalid').lastInsertRowid;
  const mIzinsiz = db.prepare(
    'INSERT INTO musteriler (ad_soyad, telefon, email, ileti_izni) VALUES (?, ?, ?, 0)'
  ).run('Deneme Hasta Izinsiz', '05550001002', 'izinsiz@ornek.invalid').lastInsertRowid;
  const mTamIade = db.prepare(
    'INSERT INTO musteriler (ad_soyad, telefon, ileti_izni) VALUES (?, ?, 1)'
  ).run('Deneme Hasta Tam Iade', '05550001003').lastInsertRowid;

  const satisEkle = db.prepare(
    'INSERT INTO satislar (musteri_id, sube_id, ara_toplam, indirim_tutari, toplam_tutar, tarih) VALUES (?, ?, 100, 0, 100, ?)'
  );
  const kalemEkle = db.prepare(
    'INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, ara_toplam) VALUES (?, ?, ?, ?, 50, 50)'
  );

  // mIzinli sube1: 50 gun once 1 kutu, 25 gun once iki ayri satista toplam 3 kutu alip 2 kutu iade etti -> net 1 kutu -> 5 gun kaldi.
  const eskiSatis = satisEkle.run(mIzinli, sube1, gunOnceTimestamp(50)).lastInsertRowid;
  kalemEkle.run(eskiSatis, ilac1, 'Deneme Kronik 1', 1);

  const sonSatis1 = satisEkle.run(mIzinli, sube1, gunOnceTimestamp(25)).lastInsertRowid;
  const sonKalem1 = kalemEkle.run(sonSatis1, ilac1, 'Deneme Kronik 1', 2).lastInsertRowid;
  const sonSatis2 = satisEkle.run(mIzinli, sube1, gunOnceTimestamp(25)).lastInsertRowid;
  kalemEkle.run(sonSatis2, ilac1, 'Deneme Kronik 1', 1);
  // Kronik olmayan ilac listeye girmemeli.
  kalemEkle.run(sonSatis2, ilacNormal, 'Deneme Normal Urun', 1);

  const iadeId = db.prepare("INSERT INTO iadeler (satis_id, sube_id, toplam_tutar, odeme_tipi) VALUES (?, ?, 100, 'nakit')")
    .run(sonSatis1, sube1).lastInsertRowid;
  db.prepare('INSERT INTO iade_kalemleri (iade_id, satis_kalem_id, ilac_id, ilac_adi, adet, tutar) VALUES (?, ?, ?, ?, 2, 100)')
    .run(iadeId, sonKalem1, ilac1, 'Deneme Kronik 1');

  // mIzinli ayni ilaci sube2'de 10 gun once almis: sube1 hesabini bozmamali.
  const sube2Satis = satisEkle.run(mIzinli, sube2, gunOnceTimestamp(10)).lastInsertRowid;
  kalemEkle.run(sube2Satis, ilac1, 'Deneme Kronik 1', 1);
  // Aynı yerel gündeki başka şube satışı da sube1 net adedine katılmamalı.
  const sube2AyniGun = satisEkle.run(mIzinli, sube2, `${yerelGun(-26)}T21:30:00Z`).lastInsertRowid;
  kalemEkle.run(sube2AyniGun, ilac1, 'Deneme Kronik 1', 9);

  // mIzinsiz sube1: 12 gun once 1 kutu (15 gunluk) -> 3 gun kaldi, ileti_izni = false.
  const izinsizSatis = satisEkle.run(mIzinsiz, sube1, gunOnceTimestamp(12)).lastInsertRowid;
  kalemEkle.run(izinsizSatis, ilac2, 'Deneme Kronik 2', 1);

  // mTamIade sube1: 10 gun once 1 kutu alip tamamini iade etti -> listelenmemeli.
  const tamIadeSatis = satisEkle.run(mTamIade, sube1, gunOnceTimestamp(10)).lastInsertRowid;
  const tamIadeKalem = kalemEkle.run(tamIadeSatis, ilac2, 'Deneme Kronik 2', 1).lastInsertRowid;
  const tamIadeId = db.prepare("INSERT INTO iadeler (satis_id, sube_id, toplam_tutar, odeme_tipi) VALUES (?, ?, 40, 'nakit')")
    .run(tamIadeSatis, sube1).lastInsertRowid;
  db.prepare('INSERT INTO iade_kalemleri (iade_id, satis_kalem_id, ilac_id, ilac_adi, adet, tutar) VALUES (?, ?, ?, ?, 1, 40)')
    .run(tamIadeId, tamIadeKalem, ilac2, 'Deneme Kronik 2');

  // mIzinli icin sube1 bitis donemini hatirlatilmis isaretle.
  const beklenenBitis1 = yerelGun(5);
  db.prepare('INSERT INTO ilac_hatirlatmalari (sube_id, musteri_id, ilac_id, bitis_tarihi) VALUES (?, ?, ?, ?)')
    .run(sube1, mIzinli, ilac1, beklenenBitis1);

  const sorgular = [];
  const hazirla = baseDb.prepare;
  t.mock.method(baseDb, 'prepare', function (sql) {
    const ifade = hazirla.call(this, sql);
    if (!/\b(?:FROM|JOIN)\s+(?:ilaclar|satislar|satis_kalemleri|iade_kalemleri|musteriler|ilac_hatirlatmalari)\b/i.test(sql)) {
      return ifade;
    }
    for (const yontem of ['all', 'get', 'iterate']) {
      const calistir = ifade[yontem].bind(ifade);
      ifade[yontem] = (...parametreler) => {
        sorgular.push({ sql, parametreler });
        return calistir(...parametreler);
      };
    }
    return ifade;
  });

  db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE kullanici_adi = 'admin'").run(sube1);
  const yanit1 = await admin.get(`/api/hatirlatmalar/ilac-bitis?sube_id=${sube2}&gun=7`);
  assert.equal(yanit1.status, 200);
  assert.equal(yanit1.data.length, 2);
  const [ilk, ikinci] = yanit1.data;
  assert.equal(ilk.musteri_id, mIzinsiz);
  assert.equal(ilk.ilac_id, ilac2);
  assert.equal(ilk.adet, 1);
  assert.equal(ilk.kalan_gun, 3);
  assert.equal(ilk.ileti_izni, false);
  assert.equal(ilk.hatirlatildi, null);

  assert.equal(ikinci.musteri_id, mIzinli);
  assert.equal(ikinci.ilac_id, ilac1);
  assert.equal(ikinci.adet, 1);
  assert.equal(ikinci.kalan_gun, 5);
  assert.equal(ikinci.bitis_tarihi, beklenenBitis1);
  assert.equal(ikinci.ileti_izni, true);
  assert.ok(ikinci.hatirlatildi, 'Hatırlatma tarihi toplu sorguda gelmeli');
  assert.equal(sorgular.length, 1, 'İlaç bitişi tek toplu SQL ifadesi çalıştırmalı');

  const plan = hazirla.call(baseDb, 'EXPLAIN QUERY PLAN ' + sorgular[0].sql)
    .all(...sorgular[0].parametreler)
    .map((r) => r.detail)
    .join('\n');
  assert.match(plan, /idx_ilaclar_kronik/, `Kronik ürün dizini kullanılmalı:\n${plan}`);
  assert.doesNotMatch(plan, /CORRELATED/i, `İlişkili alt sorgu olmamalı:\n${plan}`);
  assert.doesNotMatch(plan, /idx_satislar_sube_tarih/, `Tüm satış geçmişi taranmamalı:\n${plan}`);

  // Sube2'de mIzinli'nin 10 gun once aldigi 30 gunluk ilac 20 gun sonra biter -> gun=7'de gorunmez, gun=25'te gorunur.
  db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE kullanici_adi = 'admin'").run(sube2);
  const yanit2Dar = await admin.get(`/api/hatirlatmalar/ilac-bitis?sube_id=${sube1}&gun=7`);
  assert.equal(yanit2Dar.status, 200);
  assert.equal(yanit2Dar.data.length, 0);

  const yanit2Genis = await admin.get(`/api/hatirlatmalar/ilac-bitis?sube_id=${sube2}&gun=25`);
  assert.equal(yanit2Genis.status, 200);
  assert.equal(yanit2Genis.data.length, 1);
  assert.equal(yanit2Genis.data[0].musteri_id, mIzinli);
  assert.equal(yanit2Genis.data[0].kalan_gun, 20);
  assert.equal(yanit2Genis.data[0].hatirlatildi, null);

  // Ileti izni olmayan musteriye SMS reddedilmeli.
  db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE kullanici_adi = 'admin'").run(sube1);
  const smsRet = await admin.post('/api/hatirlatmalar/ilac-bitis/gonder', {
    musteri_id: mIzinsiz,
    ilac_id: ilac2,
    sube_id: sube1,
    kanal: 'sms'
  });
  assert.equal(smsRet.status, 409);
  assert.match(smsRet.data.error, /ileti izni yok/i);
});

test('depo iade adayları parti önceliği, son alış yedeği, şube izolasyonu ve toplamları tek toplu SQL ile üretir', async (t) => {
  const { sube_id: anaSube } = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get();
  const digerSube = subeEkle('Deneme Sube Iade 2');

  const depoA = db.prepare('INSERT INTO tedarikciler (firma_adi) VALUES (?)').run('Deneme Depo Alfa').lastInsertRowid;
  const depoB = db.prepare('INSERT INTO tedarikciler (firma_adi) VALUES (?)').run('Deneme Depo Beta').lastInsertRowid;

  const urun1 = db.prepare('INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES (?, ?, 9, 20)')
    .run('Deneme Iade Urun 1', '8699911100001').lastInsertRowid;
  const urun2 = db.prepare('INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES (?, ?, 14.5, 30)')
    .run('Deneme Iade Urun 2', '8699911100002').lastInsertRowid;

  // Mal kabulleri:
  // 1) depoA'dan 60 gun once urun1 P-ESKI (maliyet 12.50) ve P-COK (maliyet 10.00)
  const mk1 = db.prepare('INSERT INTO mal_kabulleri (sube_id, tedarikci_id, tarih) VALUES (?, ?, ?)')
    .run(anaSube, depoA, gunOnceTimestamp(60)).lastInsertRowid;
  db.prepare('INSERT INTO mal_kabul_kalemleri (mal_kabul_id, ilac_id, adet, mf, alis_fiyati, birim_maliyet, parti_no) VALUES (?, ?, 10, 0, 12.5, 12.5, ?)')
    .run(mk1, urun1, 'P-ESKI');
  db.prepare('INSERT INTO mal_kabul_kalemleri (mal_kabul_id, ilac_id, adet, mf, alis_fiyati, birim_maliyet, parti_no) VALUES (?, ?, 10, 0, 10, 10, ?)')
    .run(mk1, urun1, 'P-COK');

  // 2) depoB'den 10 gun once urun1 P-YENI (maliyet 20.00) ve P-COK (maliyet 15.00 - daha yeni!)
  const mk2 = db.prepare('INSERT INTO mal_kabulleri (sube_id, tedarikci_id, tarih) VALUES (?, ?, ?)')
    .run(anaSube, depoB, gunOnceTimestamp(10)).lastInsertRowid;
  db.prepare('INSERT INTO mal_kabul_kalemleri (mal_kabul_id, ilac_id, adet, mf, alis_fiyati, birim_maliyet, parti_no) VALUES (?, ?, 10, 0, 20, 20, ?)')
    .run(mk2, urun1, 'P-YENI');
  db.prepare('INSERT INTO mal_kabul_kalemleri (mal_kabul_id, ilac_id, adet, mf, alis_fiyati, birim_maliyet, parti_no) VALUES (?, ?, 10, 0, 15, 15, ?)')
    .run(mk2, urun1, 'P-COK');

  // 3) digerSube'de urun2 icin mal kabul var ama anaSube'de yok -> anaSube'de depo bilinmiyor olmali!
  const mkDiger = db.prepare('INSERT INTO mal_kabulleri (sube_id, tedarikci_id, tarih) VALUES (?, ?, ?)')
    .run(digerSube, depoA, gunOnceTimestamp(5)).lastInsertRowid;
  db.prepare('INSERT INTO mal_kabul_kalemleri (mal_kabul_id, ilac_id, adet, mf, alis_fiyati, birim_maliyet, parti_no) VALUES (?, ?, 5, 0, 18, 18, ?)')
    .run(mkDiger, urun2, 'P-BILINMEZ');

  const partiEkle = db.prepare(
    'INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar) VALUES (?, ?, ?, ?, ?, ?)'
  );
  const pEski = partiEkle.run(urun1, anaSube, 'P-ESKI', yerelGun(30), 4, 4).lastInsertRowid;
  const pCok = partiEkle.run(urun1, anaSube, 'P-COK', yerelGun(20), 2, 2).lastInsertRowid;
  const pSonAlis = partiEkle.run(urun1, anaSube, 'P-ESLESMEZ', yerelGun(25), 3, 3).lastInsertRowid;
  const pBilinmez = partiEkle.run(urun2, anaSube, 'P-BILINMEZ', yerelGun(-2), 2, 2).lastInsertRowid;
  const pDigerSube = partiEkle.run(urun2, digerSube, 'P-DIGER', yerelGun(15), 5, 5).lastInsertRowid;

  const sorgular = [];
  const hazirla = baseDb.prepare;
  t.mock.method(baseDb, 'prepare', function (sql) {
    const ifade = hazirla.call(this, sql);
    if (!/\b(?:FROM|JOIN)\s+(?:ilac_partileri|mal_kabul_kalemleri|mal_kabulleri|tedarikciler)\b/i.test(sql)) {
      return ifade;
    }
    for (const yontem of ['all', 'get', 'iterate']) {
      const calistir = ifade[yontem].bind(ifade);
      ifade[yontem] = (...parametreler) => {
        sorgular.push({ sql, parametreler });
        return calistir(...parametreler);
      };
    }
    return ifade;
  });

  const yanit = await admin.get('/api/depo-iade/adaylar?gun=120');
  assert.equal(yanit.status, 200);
  assert.equal(sorgular.length, 1, 'Depo iade adayları tek toplu SQL ifadesi çalıştırmalı');

  const plan = hazirla.call(baseDb, 'EXPLAIN QUERY PLAN ' + sorgular[0].sql)
    .all(...sorgular[0].parametreler)
    .map((r) => r.detail)
    .join('\n');
  assert.match(plan, /idx_bm_parti_skt/, `SKT dizini kullanılmalı:\n${plan}`);
  assert.match(plan, /idx_mal_kabul_kalemleri_ilac_parti/, `Parti mal kabul dizini kullanılmalı:\n${plan}`);
  assert.doesNotMatch(plan, /CORRELATED/i, `İlişkili alt sorgu olmamalı:\n${plan}`);

  const gruplar = yanit.data.gruplar;
  const tumKalemler = gruplar.flatMap((g) => g.kalemler);
  assert.ok(!tumKalemler.some((k) => k.parti_id === pDigerSube), 'Başka şubenin partisi gelmemeli');

  // P-ESKI: daha eski de olsa ayni parti oldugu icin depoA ve 12.50 ile eslesmeli.
  const gA = gruplar.find((g) => g.tedarikci_id === depoA);
  assert.ok(gA);
  const kEski = gA.kalemler.find((k) => k.parti_id === pEski);
  assert.ok(kEski);
  assert.equal(kEski.birim_maliyet, 12.5);
  assert.equal(kEski.tutar, 50);
  assert.equal(kEski.eslesme, 'parti');
  assert.equal(kEski.gecti, false);
  assert.equal(gA.toplam, 50);

  // P-COK daha yeni kabulden 15, P-ESLESMEZ aynı kabulün ilk satırından 20 alır.
  const gB = gruplar.find((g) => g.tedarikci_id === depoB);
  assert.ok(gB);
  const kCok = gB.kalemler.find((k) => k.parti_id === pCok);
  assert.ok(kCok);
  assert.equal(kCok.birim_maliyet, 15);
  assert.equal(kCok.tutar, 30);
  assert.equal(kCok.eslesme, 'parti');

  const kSon = gB.kalemler.find((k) => k.parti_id === pSonAlis);
  assert.ok(kSon);
  assert.equal(kSon.birim_maliyet, 20);
  assert.equal(kSon.tutar, 60);
  assert.equal(kSon.eslesme, 'son_alis');
  assert.equal(gB.toplam, 90);

  // P-BILINMEZ: diger subedeki mal kabul sızmamali; depo bilinmiyor grubunda ve urun alis_fiyati (14.5) ile gelmeli.
  const gBilinmez = gruplar.find((g) => g.tedarikci_id === null);
  assert.ok(gBilinmez);
  assert.equal(gBilinmez.tedarikci_adi, 'Depo bilinmiyor');
  const kBil = gBilinmez.kalemler.find((k) => k.parti_id === pBilinmez);
  assert.ok(kBil);
  assert.equal(kBil.birim_maliyet, 14.5);
  assert.equal(kBil.tutar, 29);
  assert.equal(kBil.eslesme, null);
  assert.equal(kBil.gecti, true);
  assert.equal(gBilinmez.toplam, gBilinmez.kalemler.reduce((toplam, k) => toplam + k.tutar, 0));

  // Bilinmeyen depo grubu en sonda olmali.
  assert.equal(gruplar[gruplar.length - 1].tedarikci_id, null);
});

test('aynı kabulde eşit tarihli kalemlerde aday ve kaydedilen iade ilk kalemin maliyetini kullanır', async () => {
  const { sube_id: sube } = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get();
  const urun = db.prepare("INSERT INTO ilaclar (ad) VALUES ('Deneme Eşit Kabul Ürünü')").run().lastInsertRowid;
  const kabul = db.prepare('INSERT INTO mal_kabulleri (sube_id, tarih) VALUES (?, ?)').run(sube, gunOnceTimestamp(10)).lastInsertRowid;
  const kalemEkle = db.prepare(`
    INSERT INTO mal_kabul_kalemleri (mal_kabul_id, ilac_id, adet, alis_fiyati, birim_maliyet, parti_no)
    VALUES (?, ?, 1, ?, ?, 'P-ESIT')
  `);
  kalemEkle.run(kabul, urun, 25, 25);
  kalemEkle.run(kabul, urun, 10, 10);
  db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, 1)').run(urun, sube);
  const parti = db.prepare(`
    INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar)
    VALUES (?, ?, 'P-ESIT', ?, 1, 1)
  `).run(urun, sube, yerelGun(5)).lastInsertRowid;

  const adaylar = await admin.get('/api/depo-iade/adaylar');
  assert.equal(adaylar.status, 200);
  const aday = adaylar.data.gruplar.flatMap((g) => g.kalemler).find((k) => k.parti_id === parti);
  assert.equal(aday?.birim_maliyet, 25);

  const iade = await admin.post('/api/depo-iade', { kalemler: [{ parti_id: parti, adet: 1 }] });
  assert.equal(iade.status, 201);
  assert.equal(iade.data.toplam, 25);
});

test('takvim sınırını aşan ilaç için hatırlatma kaydı oluşturulmaz', async () => {
  const { sube_id: sube } = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get();
  const urun = db.prepare("INSERT INTO ilaclar (ad, kutu_gun) VALUES ('Deneme Takvim Ürünü', 30)").run().lastInsertRowid;
  const musteri = db.prepare("INSERT INTO musteriler (ad_soyad, telefon) VALUES ('Deneme Takvim Müşterisi', '00000000000')").run().lastInsertRowid;
  const satis = db.prepare("INSERT INTO satislar (musteri_id, sube_id, tarih) VALUES (?, ?, '9999-12-01 10:00:00')").run(musteri, sube).lastInsertRowid;
  db.prepare(`
    INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, ara_toplam)
    VALUES (?, ?, 'Deneme Takvim Ürünü', 2, 1, 2)
  `).run(satis, urun);
  const yanit = await admin.post('/api/hatirlatmalar/ilac-bitis/gonder', {
    musteri_id: musteri,
    ilac_id: urun,
    kanal: 'whatsapp'
  });
  assert.equal(yanit.status, 404);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM ilac_hatirlatmalari WHERE musteri_id = ?').get(musteri).n, 0);
});

test('aday işçisi bellek yoluyla aynı dolu sonuçları üretir, açık işlemi kendi bağlantısında okur ve sonraki commit görünür', async (t) => {
  const subeId = subeEkle('Deneme Aday İşçisi');
  const musteriId = baseDb.prepare("INSERT INTO musteriler (ad_soyad) VALUES ('Deneme Aday Kişisi')").run().lastInsertRowid;
  const ilacId = baseDb.prepare("INSERT INTO ilaclar (ad, kutu_gun) VALUES ('Deneme Aday Ürünü', 30)").run().lastInsertRowid;
  const satisId = baseDb.prepare('INSERT INTO satislar (sube_id, musteri_id, tarih) VALUES (?, ?, ?)').run(subeId, musteriId, gunOnceTimestamp(25)).lastInsertRowid;
  baseDb.prepare("INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, ara_toplam) VALUES (?, ?, 'Deneme Aday Ürünü', 1, 10, 10)").run(satisId, ilacId);
  baseDb.prepare("INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar) VALUES (?, ?, 'DNM-ISCI', ?, 2, 2)").run(ilacId, subeId, yerelGun(30));
  const dizin = mkdtempSync(path.join(tmpdir(), 'eczam-aday-isci-'));
  const dosya = path.join(dizin, 'adaylar.db');
  baseDb.prepare('VACUUM INTO ?').run(dosya);
  const baglanti = new DatabaseSync(dosya);
  t.after(() => {
    baglanti.close();
    rmSync(dizin, { recursive: true, force: true });
  });
  const iadeVerisi = { subeId, sinir: yerelGun(120), gun: 120, bugun: yerelGun() };
  const isler = [
    ['ilacBitisAdaylari', { subeId, filtre: { gun: 90 } }, (b) => adayListeleri.bitisTahminleri(b, subeId, { gun: 90 })],
    ['depoIadeAdaylari', iadeVerisi, (b) => Buffer.from(JSON.stringify(adayListeleri.depoIadeListesi(b, iadeVerisi)))]
  ];
  const aktarimVerisi = (v) => Buffer.isBuffer(v) ? v : v.map((r) => ({ ...r }));
  for (const [isAdi, veri, oku] of isler) {
    // İşçi aktarımı SQLite satırının null prototipini taşımaz; HTTP alanlarını karşılaştır.
    const beklenen = aktarimVerisi(oku(baseDb));
    const satirlar = Buffer.isBuffer(beklenen) ? JSON.parse(beklenen).gruplar.flatMap((g) => g.kalemler) : beklenen;
    assert.ok(satirlar.length > 0, `${isAdi}: karşılaştırma boş veriyle yapılmamalı`);
    const once = agirIs.durum().isciIsi;
    const sonuc = await dbContext.run(baglanti, () => agirIs.calistir(isAdi, veri));
    assert.equal(agirIs.durum().isciIsi, once + 1, 'dosya okuması işçide yürümeli');
    assert.deepEqual(sonuc, beklenen);
  }
  const [isAdi, veri, oku] = isler[1];
  const once = agirIs.durum().isciIsi;
  baglanti.exec('BEGIN; UPDATE ilac_partileri SET miktar = miktar + 1');
  try {
    const sonuc = await dbContext.run(baglanti, () => agirIs.calistir(isAdi, veri));
    assert.equal(agirIs.durum().isciIsi, once, 'kaydedilmemiş değişiklik başka bağlantıya gönderilmemeli');
    assert.deepEqual(sonuc, oku(baglanti));
    assert.notDeepEqual(sonuc, oku(baseDb));
    baglanti.exec('COMMIT');
  } finally {
    if (baglanti.isTransaction) baglanti.exec('ROLLBACK');
  }
  const sonraki = await dbContext.run(baglanti, () => agirIs.calistir(isAdi, veri));
  assert.equal(agirIs.durum().isciIsi, once + 1);
  assert.deepEqual(sonraki, aktarimVerisi(oku(baglanti)), 'işçi sonraki commit için eski anlık görüntüyü kullanmamalı');
});

test('disk fikstüründe ilaç bitişi ve depo iade adayları 20 tekrar HTTP, eşzamanlı kasa yoklaması ve plan kapısını geçer', { timeout: 240000 }, async (t) => {
  const fikstur = await diskFiksturuOlustur();
  let olcumSunucusu;
  t.after(async () => {
    try {
      await olcumSunucusu?.kapat();
    } finally {
      fikstur.temizle();
    }
  });

  adayFiksturuDoldur(fikstur.dbYolu);
  olcumSunucusu = await ayriSunucuBaslat({ dbYolu: fikstur.dbYolu });
  const bitisYolu = '/api/hatirlatmalar/ilac-bitis';
  const iadeYolu = '/api/depo-iade/adaylar';
  const ozet = ({ ortanca, p95 }) => `${ortanca.toFixed(1)} / ${p95.toFixed(1)} ms`;
  const olcumler = new Map();

  for (const yol of [bitisYolu, iadeYolu]) {
    const olcum = await ucOlc({
      base: olcumSunucusu.base,
      cerez: olcumSunucusu.cerez,
      kotaSifirla: olcumSunucusu.kotaSifirla,
      yol,
      tekrar: 20,
      isinma: 1
    });
    assert.equal(olcum.basari, 20, JSON.stringify(olcum.hatalar));
    assert.ok(olcum.probe.n >= 20 && !olcum.probe.olculmedi, `${yol} kasa yoklaması için 20 geçerli ölçüm gerekli`);
    t.diagnostic(`${yol} (n=20), HTTP ${ozet(olcum.http)}, yoklama ${ozet(olcum.probe)}`);
    olcumler.set(yol, olcum);
  }

  const headers = { Cookie: olcumSunucusu.cerez };
  const bitisler = await (await fetch(olcumSunucusu.base + bitisYolu, { headers })).json();
  assert.ok(bitisler.length >= 100, 'Ölçüm fikstüründe ilaç bitişi adayları bulunmalı');
  const { gruplar } = await (await fetch(olcumSunucusu.base + iadeYolu, { headers })).json();
  const iadeKalemleri = gruplar.flatMap((g) => g.kalemler);
  for (const eslesme of ['parti', 'son_alis']) {
    assert.ok(iadeKalemleri.filter((k) => k.eslesme === eslesme).length >= 100);
  }

  const bitisPlan = await olcumSunucusu.sorguPlaniniAl(bitisYolu);
  assert.equal(bitisPlan.hata, undefined);
  const bitisMetin = bitisPlan.plan.join('\n');
  assert.match(bitisMetin, /idx_ilaclar_kronik/);
  assert.doesNotMatch(bitisMetin, /CORRELATED/i);
  assert.doesNotMatch(bitisMetin, /idx_satislar_sube_tarih/);

  const iadePlan = await olcumSunucusu.sorguPlaniniAl(iadeYolu);
  assert.equal(iadePlan.hata, undefined);
  const iadeMetin = iadePlan.plan.join('\n');
  assert.match(iadeMetin, /idx_bm_parti_skt/);
  assert.match(iadeMetin, /idx_mal_kabul_kalemleri_ilac_parti/);
  assert.doesNotMatch(iadeMetin, /CORRELATED/i);
  // Eşleşme tabloları her aday için baştan taranırsa kabul geçmişi büyüdükçe süre katlanır.
  assert.match(iadeMetin, /SEARCH pe .*\(ilac_id=\? AND parti_no=\?\)/);
  assert.match(iadeMetin, /SEARCH sa .*\(ilac_id=\?\).*LEFT-JOIN/);

  // Paket 01'in PR kapısı gibi, paylaşımlı çalıştırıcıda taban HTTP gecikmesini hesaba kat.
  const temel = await ucOlc({
    base: olcumSunucusu.base, cerez: olcumSunucusu.cerez, kotaSifirla: olcumSunucusu.kotaSifirla, yol: '/api/auth/me', tekrar: 20
  });
  assert.equal(temel.basari, 20, JSON.stringify(temel.hatalar));
  const mutlak = process.env.ECZAM_HIZ_MUTLAK === '1';
  const olcek = mutlak ? 1 : Math.min(3, Math.max(1, temel.http.ortanca / 5));
  const probeSiniri = (mutlak ? 100 : 150) * olcek;
  for (const [yol, { http, probe }] of olcumler) {
    assert.ok(http.p95 <= 350 * olcek, `${yol} HTTP ${ozet(http)}`);
    assert.ok(probe.p95 <= probeSiniri, `${yol} kasa yoklaması ${ozet(probe)}`);
  }
});
