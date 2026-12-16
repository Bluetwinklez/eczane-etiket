const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const klasor = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-tur-hareket-'));
process.env.ECZAM_FATURA_KLASORU = klasor;

const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { kilitAyarla } = require('../server/donemKilidi');

let s;
let eczaci;
let admin;

test.before(async () => {
  s = await sunucuBaslat();
  eczaci = await girisliIstemci(s.base, 'eczaci');
  admin = await girisliIstemci(s.base, 'admin');
});

test.after(async () => {
  kilitAyarla('');
  await s?.kapat();
  fs.rmSync(klasor, { recursive: true, force: true });
});

test('TEST 6 + iade 360 TL gercek odeme degildir; cari ve muhasebe toplamlarini dogru etkiler', async () => {
  const tedA = Number(db.prepare("INSERT INTO tedarikciler(firma_adi, vergi_no) VALUES ('Deneme Depo A8', '8100000001')").run().lastInsertRowid);
  const tedB = Number(db.prepare("INSERT INTO tedarikciler(firma_adi, vergi_no) VALUES ('Deneme Depo B8', '8100000002')").run().lastInsertRowid);

  // Dönem başı borcu: 2.000 TL (önceki dönem)
  db.prepare(
    `INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, belge_no, belge_tarihi, aciklama)
     VALUES (?, 1, 'fatura', 2000, 'DEV-01', '2026-07-25', 'Önceki dönem borcu')`
  ).run(tedA);

  // A deposu alış faturası: 12.100 TL (11.000 + 1.100 KDV), B deposu alış faturası: 6.000 TL (5.000 + 1.000 KDV)
  const alisA = await eczaci.post('/api/faturalar/elle', {
    tedarikci_ad: 'Deneme Depo A8', fatura_no: 'T6-A-001', tarih: '2026-08-05', kdv_haric: 11000, kdv: 1100, toplam: 12100
  });
  assert.equal(alisA.status, 201);
  assert.equal((await eczaci.put(`/api/faturalar/${alisA.data.id}`, {
    revizyon: 1,
    tedarikci_vkn: '8100000001',
    kdv_haric: 11000,
    kdv: 1100,
    toplam: 12100,
    kalemler: [{ urun_adi: 'Deneme Urun T6A', miktar: 10, birim_fiyat: 1100, kdv_orani: 10, kdv_tutari: 1100, tutar: 11000 }]
  })).status, 200);
  const kontrol = (await eczaci.get(`/api/faturalar/${alisA.data.id}/kontrol`)).data;
  const sorunKodlari = kontrol.maddeler.filter((m) => m.sorun).map((m) => m.kod);
  assert.equal((await eczaci.put(`/api/faturalar/${alisA.data.id}`, {
    revizyon: 2,
    onayla: true,
    kontrol_onay: sorunKodlari
  })).status, 200);
  const alisADetay = (await eczaci.get(`/api/faturalar/${alisA.data.id}`)).data;
  const orijinalKalemId = alisADetay.kalemler[0].id;

  // Cari borç kayıtları (A: 12.100, B: 6.000) ve gerçek ödeme (9.000)
  db.prepare(
    `INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, belge_no, belge_tarihi, aciklama)
     VALUES (?, 1, 'fatura', 12100, 'T6-A-001', '2026-08-05', 'A deposu alış')`
  ).run(tedA);
  db.prepare(
    `INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, belge_no, belge_tarihi, aciklama)
     VALUES (?, 1, 'fatura', 6000, 'T6-B-001', '2026-08-06', 'B deposu alış')`
  ).run(tedB);
  db.prepare(
    `INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, belge_no, belge_tarihi, odeme_sekli, aciklama)
     VALUES (?, 1, 'odeme', 9000, 'ODM-001', '2026-08-15', 'havale', 'Gerçek banka ödemesi')`
  ).run(tedA);

  // İade faturası: 360 TL (300 matrah + 60 KDV), orijinal belge/satır ve nedene bağlı
  const iade = await eczaci.post('/api/faturalar/elle', {
    tedarikci_ad: 'Deneme Depo A8',
    fatura_no: 'T6-IAD-001',
    tarih: '2026-08-10',
    belge_tipi: 'iade',
    kaynak_fatura_id: alisA.data.id,
    iade_nedeni: 'hasarli_urun',
    kdv_haric: 300,
    kdv: 60,
    toplam: 360
  });
  assert.equal(iade.status, 201, JSON.stringify(iade.data));
  const iadeGuncelle = await eczaci.put(`/api/faturalar/${iade.data.id}`, {
    revizyon: 1,
    tedarikci_vkn: '8100000001',
    kdv_haric: 300,
    kdv: 60,
    toplam: 360,
    kalemler: [{
      urun_adi: 'Deneme Urun T6A',
      miktar: 2,
      birim_fiyat: 150,
      kdv_orani: 20,
      kdv_tutari: 60,
      tutar: 300,
      kaynak_kalem_id: orijinalKalemId,
      iade_nedeni: 'hasarli_urun'
    }]
  });
  assert.equal(iadeGuncelle.status, 200, JSON.stringify(iadeGuncelle.data));

  const iadeDetay = (await eczaci.get(`/api/faturalar/${iade.data.id}`)).data;
  assert.equal(iadeDetay.belge_turu, 'iade');
  assert.equal(iadeDetay.kaynak_fatura_id, alisA.data.id);
  assert.equal(iadeDetay.iade_nedeni, 'hasarli_urun');
  assert.equal(iadeDetay.kalemler[0].kaynak_kalem_id, orijinalKalemId);
  assert.deepEqual(iadeDetay.iade_ozeti, {
    kaynak_fatura_id: alisA.data.id,
    iade_nedeni: 'hasarli_urun',
    iade_nedeni_adi: 'Hasarlı ürün',
    miktar: 2,
    kdv_haric: 300,
    kdv: 60,
    toplam: 360,
    cari_etkisi: -360,
    gercek_odeme: false
  });

  // İadeyi cariye işle -> gerçek ödeme DEĞİLDİR
  const iadeCari = await eczaci.post(`/api/faturalar/${iade.data.id}/tedarikci-hesabina-isle`, {
    tedarikci_id: tedA,
    revizyon: iadeGuncelle.data.revizyon
  });
  assert.equal(iadeCari.status, 201, JSON.stringify(iadeCari.data));
  assert.equal(iadeCari.data.hareket_turu, 'iade');
  assert.equal(iadeCari.data.gercek_odeme, false);

  // Borç artıran fiyat farkı: +110 TL (100 matrah + 10 KDV)
  const ffArtiran = await eczaci.post('/api/faturalar/elle', {
    tedarikci_ad: 'Deneme Depo A8',
    fatura_no: 'T6-FF-001',
    tarih: '2026-08-12',
    belge_tipi: 'fiyat_farki',
    fiyat_farki_yonu: 'borc_artiran',
    fiyat_farki_matrah: 100,
    fiyat_farki_kdv: 10,
    fiyat_farki_toplam: 110
  });
  assert.equal(ffArtiran.status, 201, JSON.stringify(ffArtiran.data));
  const ffCari = await eczaci.post(`/api/faturalar/${ffArtiran.data.id}/tedarikci-hesabina-isle`, {
    tedarikci_id: tedA,
    revizyon: 1
  });
  assert.equal(ffCari.status, 201, JSON.stringify(ffCari.data));

  // Muhasebe özeti: iade 360 TL gerçek ödeme (9.000 TL) değildir; kapanış borcu 10.850 TL
  const ozet = (await eczaci.get('/api/muhasebe/ozet?baslangic=2026-08-01&bitis=2026-08-31')).data;
  const tlCari = ozet.cari_donem.para_birimleri.find((p) => p.para_birimi === 'TRY');
  assert.equal(tlCari.acilis_borcu, 2000);
  assert.equal(tlCari.yeni_borc, 18100);
  assert.equal(tlCari.iade, 360);
  assert.equal(tlCari.duzeltme, 110);
  assert.equal(tlCari.odeme, 9000, 'İade 360 TL gerçek ödeme olarak sayılmamalı');
  assert.equal(tlCari.kapanis_borcu, 10850);
  assert.equal(ozet.alis_iadeleri, 360);
  assert.equal(ozet.tedarikci_odemeleri, 9000);
});

test('+110 ve -110 fiyat farki ters yonlu islenir ve her ikisi stokta sifir degisim yapar', async () => {
  const tedId = Number(db.prepare("INSERT INTO tedarikciler(firma_adi, vergi_no) VALUES ('Deneme Depo FF8', '8200000001')").run().lastInsertRowid);
  const ilacId = Number(db.prepare("INSERT INTO ilaclar(ad) VALUES ('Deneme Urun FF8')").run().lastInsertRowid);
  const stokOnce = db.prepare('SELECT COALESCE(SUM(stok), 0) AS m FROM ilac_stok WHERE ilac_id = ?').get(ilacId).m;
  const hareketOnce = db.prepare('SELECT COUNT(*) AS c FROM stok_hareketleri WHERE ilac_id = ?').get(ilacId).c;

  // Tutarsız matrah+KDV reddedilir
  const bozuk = await eczaci.post('/api/faturalar/elle', {
    tedarikci_ad: 'Deneme Depo FF8',
    fatura_no: 'FF-BOZUK-1',
    tarih: '2026-09-01',
    belge_tipi: 'fiyat_farki',
    fiyat_farki_yonu: 'borc_artiran',
    fiyat_farki_matrah: 100,
    fiyat_farki_kdv: 10,
    fiyat_farki_toplam: 150
  });
  assert.equal(bozuk.status, 400);

  // +110 TL borç artıran fiyat farkı
  const arti = await eczaci.post('/api/faturalar/elle', {
    tedarikci_ad: 'Deneme Depo FF8',
    fatura_no: 'FF-ARTI-110',
    tarih: '2026-09-02',
    belge_tipi: 'fiyat_farki',
    fiyat_farki_yonu: 'borc_artiran',
    fiyat_farki_matrah: 100,
    fiyat_farki_kdv: 10,
    fiyat_farki_toplam: 110
  });
  assert.equal(arti.status, 201, JSON.stringify(arti.data));
  const artiDetay = (await eczaci.get(`/api/faturalar/${arti.data.id}`)).data;
  assert.equal(artiDetay.fiyat_farki_yonu, 'borc_artiran');
  assert.equal(artiDetay.fiyat_farki_matrah, 100);
  assert.equal(artiDetay.fiyat_farki_kdv, 10);
  assert.equal(artiDetay.fiyat_farki_toplam, 110);
  assert.equal(artiDetay.toplam, 110);

  // -110 TL borç azaltan fiyat farkı
  const eksi = await eczaci.post('/api/faturalar/elle', {
    tedarikci_ad: 'Deneme Depo FF8',
    fatura_no: 'FF-EKSI-110',
    tarih: '2026-09-03',
    belge_tipi: 'fiyat_farki',
    fiyat_farki_yonu: 'borc_azaltan',
    fiyat_farki_matrah: 100,
    fiyat_farki_kdv: 10,
    fiyat_farki_toplam: 110
  });
  assert.equal(eksi.status, 201, JSON.stringify(eksi.data));
  const eksiDetay = (await eczaci.get(`/api/faturalar/${eksi.data.id}`)).data;
  assert.equal(eksiDetay.fiyat_farki_yonu, 'borc_azaltan');
  assert.equal(eksiDetay.fiyat_farki_matrah, -100);
  assert.equal(eksiDetay.fiyat_farki_kdv, -10);
  assert.equal(eksiDetay.fiyat_farki_toplam, -110);
  assert.equal(eksiDetay.toplam, -110);

  // Her ikisi de mal kabul önizlemede ve mal kabulde reddedilir
  for (const id of [arti.data.id, eksi.data.id]) {
    const onizleme = await eczaci.get(`/api/faturalar/${id}/mal-kabul-onizleme`);
    assert.equal(onizleme.status, 409);
    assert.equal(onizleme.data.kod, 'fiyat_farki_faturasi');
    const mk = await eczaci.post('/api/mal-kabul', {
      tedarikci_id: tedId, fatura_id: id, kalemler: [{ ilac_id: ilacId, adet: 2, alis_fiyati: 55 }]
    });
    assert.equal(mk.status, 409);
  }

  // Her ikisini tedarikçi hesabına işle
  const cariArti = await eczaci.post(`/api/faturalar/${arti.data.id}/tedarikci-hesabina-isle`, { tedarikci_id: tedId, revizyon: 1 });
  assert.equal(cariArti.status, 201, JSON.stringify(cariArti.data));
  assert.equal(cariArti.data.tutar, 110);
  assert.equal(cariArti.data.fiyat_farki_yonu, 'borc_artiran');
  assert.equal((await eczaci.get(`/api/tedarikciler/${tedId}/cari`)).data.bakiye, 110);

  const cariEksi = await eczaci.post(`/api/faturalar/${eksi.data.id}/tedarikci-hesabina-isle`, { tedarikci_id: tedId, revizyon: 1 });
  assert.equal(cariEksi.status, 201, JSON.stringify(cariEksi.data));
  assert.equal(cariEksi.data.tutar, -110);
  assert.equal(cariEksi.data.fiyat_farki_yonu, 'borc_azaltan');
  assert.equal((await eczaci.get(`/api/tedarikciler/${tedId}/cari`)).data.bakiye, 0, '+110 ve -110 birbirini sıfırlar');

  // Stokta sıfır değişim
  assert.equal(db.prepare('SELECT COALESCE(SUM(stok), 0) AS m FROM ilac_stok WHERE ilac_id = ?').get(ilacId).m, stokOnce);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM stok_hareketleri WHERE ilac_id = ?').get(ilacId).c, hareketOnce);
});

test('orijinal satira fazla iade reddedilir; iptal edilen iade miktari geri acilir', async () => {
  const alis = await eczaci.post('/api/faturalar/elle', {
    tedarikci_ad: 'Deneme Depo Iade8', fatura_no: 'ORJ-2026-001', tarih: '2026-09-10', toplam: 500
  });
  assert.equal(alis.status, 201);
  assert.equal((await eczaci.put(`/api/faturalar/${alis.data.id}`, {
    revizyon: 1,
    kdv_haric: 500,
    kdv: 0,
    toplam: 500,
    kalemler: [{ urun_adi: 'Deneme Urun Iade8', miktar: 5, birim_fiyat: 100, kdv_orani: 0, kdv_tutari: 0, tutar: 500 }]
  })).status, 200);
  const orjKalemId = (await eczaci.get(`/api/faturalar/${alis.data.id}`)).data.kalemler[0].id;

  // İlk iade: 3 adet -> izinli
  const iade1 = await eczaci.post('/api/faturalar/elle', {
    tedarikci_ad: 'Deneme Depo Iade8', fatura_no: 'IAD-8-001', tarih: '2026-09-11',
    belge_tipi: 'iade', kaynak_fatura_id: alis.data.id, iade_nedeni: 'skt', toplam: 300
  });
  assert.equal(iade1.status, 201);
  const g1 = await eczaci.put(`/api/faturalar/${iade1.data.id}`, {
    revizyon: 1,
    toplam: 300,
    kalemler: [{ urun_adi: 'Deneme Urun Iade8', miktar: 3, birim_fiyat: 100, tutar: 300, kaynak_kalem_id: orjKalemId }]
  });
  assert.equal(g1.status, 200, JSON.stringify(g1.data));

  // İkinci iade: 3 adet (toplam 6 > 5) -> 409 fazla_iade ile reddedilir
  const iade2 = await eczaci.post('/api/faturalar/elle', {
    tedarikci_ad: 'Deneme Depo Iade8', fatura_no: 'IAD-8-002', tarih: '2026-09-12',
    belge_tipi: 'iade', kaynak_fatura_id: alis.data.id, iade_nedeni: 'hasarli_urun', toplam: 300
  });
  assert.equal(iade2.status, 201);
  const fazla = await eczaci.put(`/api/faturalar/${iade2.data.id}`, {
    revizyon: 1,
    toplam: 300,
    kalemler: [{ urun_adi: 'Deneme Urun Iade8', miktar: 3, birim_fiyat: 100, tutar: 300, kaynak_kalem_id: orjKalemId }]
  });
  assert.equal(fazla.status, 409, JSON.stringify(fazla.data));
  assert.equal(fazla.data.kod, 'fazla_iade');
  assert.equal(fazla.data.detay.orijinal_miktar, 5);
  assert.equal(fazla.data.detay.onceki_iade, 3);
  assert.equal(fazla.data.detay.kalan_miktar, 2);
  assert.equal(fazla.data.detay.istenen_miktar, 3);

  // Kalan 2 adet -> izinli
  const tam = await eczaci.put(`/api/faturalar/${iade2.data.id}`, {
    revizyon: 1,
    toplam: 200,
    kalemler: [{ urun_adi: 'Deneme Urun Iade8', miktar: 2, birim_fiyat: 100, tutar: 200, kaynak_kalem_id: orjKalemId }]
  });
  assert.equal(tam.status, 200, JSON.stringify(tam.data));

  // İlk iade iptal edilince 3 adet yeniden iade edilebilir hale gelir
  assert.equal((await eczaci.post(`/api/faturalar/${iade1.data.id}/iptal`, { gerekce: 'Yanlış iade belgesi', revizyon: g1.data.revizyon })).status, 200);
  const iade3 = await eczaci.post('/api/faturalar/elle', {
    tedarikci_ad: 'Deneme Depo Iade8', fatura_no: 'IAD-8-003', tarih: '2026-09-13',
    belge_tipi: 'iade', kaynak_fatura_id: alis.data.id, iade_nedeni: 'yanlis_urun', toplam: 300
  });
  assert.equal(iade3.status, 201);
  assert.equal((await eczaci.put(`/api/faturalar/${iade3.data.id}`, {
    revizyon: 1,
    toplam: 300,
    kalemler: [{ urun_adi: 'Deneme Urun Iade8', miktar: 3, birim_fiyat: 100, tutar: 300, kaynak_kalem_id: orjKalemId }]
  })).status, 200);
});

test('ek belge turleri (irsaliye, hizmet, genel_gider) mal stok girisi disinda tutulur ve ekleyici alanda saklanir', async () => {
  const tedId = Number(db.prepare("INSERT INTO tedarikciler(firma_adi, vergi_no) VALUES ('Deneme Hizmet AS', '8300000001')").run().lastInsertRowid);
  const ilacId = Number(db.prepare("INSERT INTO ilaclar(ad) VALUES ('Deneme Urun Ek8')").run().lastInsertRowid);
  const stokOnce = db.prepare('SELECT COALESCE(SUM(stok), 0) AS m FROM ilac_stok WHERE ilac_id = ?').get(ilacId).m;

  const irs = await eczaci.post('/api/faturalar/elle', {
    tedarikci_ad: 'Deneme Hizmet AS', fatura_no: 'IRS-2026-001', tarih: '2026-09-15', belge_turu: 'irsaliye', toplam: 400
  });
  const hiz = await eczaci.post('/api/faturalar/elle', {
    tedarikci_ad: 'Deneme Hizmet AS', fatura_no: 'HIZ-2026-001', tarih: '2026-09-16', belge_turu: 'hizmet', kdv_haric: 500, kdv: 100, toplam: 600
  });
  const gid = await eczaci.post('/api/faturalar/elle', {
    tedarikci_ad: 'Deneme Hizmet AS', fatura_no: 'GID-2026-001', tarih: '2026-09-17', belge_turu: 'genel_gider', kdv_haric: 250, kdv: 50, toplam: 300
  });
  assert.equal(irs.status, 201);
  assert.equal(hiz.status, 201);
  assert.equal(gid.status, 201);

  // Eski belge_tipi sütunu uyumlu ('alis') kalır, ek tür belge_turu alanında saklanır
  assert.equal(irs.data.belge_tipi, 'alis');
  assert.equal(irs.data.belge_turu, 'irsaliye');
  assert.equal(hiz.data.belge_turu, 'hizmet');
  assert.equal(gid.data.belge_turu, 'genel_gider');

  // Liste süzgeci: her biri kendi türünde çıkar, ?tip=alis içinde çıkmaz
  const irsListe = (await eczaci.get('/api/faturalar?belge_turu=irsaliye')).data.map((x) => x.id);
  const hizListe = (await eczaci.get('/api/faturalar?tip=hizmet')).data.map((x) => x.id);
  const alisListe = (await eczaci.get('/api/faturalar?tip=alis')).data.map((x) => x.id);
  assert.ok(irsListe.includes(irs.data.id));
  assert.ok(hizListe.includes(hiz.data.id));
  assert.ok(!alisListe.includes(irs.data.id) && !alisListe.includes(hiz.data.id) && !alisListe.includes(gid.data.id));

  // Mal kabul önizleme 409, doğrudan mal kabul de stok değiştiremez
  assert.equal((await eczaci.get(`/api/faturalar/${irs.data.id}/mal-kabul-onizleme`)).data.kod, 'irsaliye_stoga_alinmaz');
  assert.equal((await eczaci.get(`/api/faturalar/${hiz.data.id}/mal-kabul-onizleme`)).data.kod, 'hizmet_stoga_alinmaz');
  assert.equal((await eczaci.get(`/api/faturalar/${gid.data.id}/mal-kabul-onizleme`)).data.kod, 'genel_gider_stoga_alinmaz');
  const mkIrs = await eczaci.post('/api/mal-kabul', {
    tedarikci_id: tedId, fatura_id: irs.data.id, kalemler: [{ ilac_id: ilacId, adet: 3, alis_fiyati: 100 }]
  });
  assert.notEqual(mkIrs.status, 201);
  assert.equal(db.prepare('SELECT COALESCE(SUM(stok), 0) AS m FROM ilac_stok WHERE ilac_id = ?').get(ilacId).m, stokOnce);

  // İrsaliye cari borç oluşturmaz; hizmet cariye işlenebilir (stok sıfır değişim)
  const irsCari = await eczaci.post(`/api/faturalar/${irs.data.id}/tedarikci-hesabina-isle`, { tedarikci_id: tedId, revizyon: 1 });
  assert.equal(irsCari.status, 409);
  assert.equal(irsCari.data.kod, 'irsaliye_cariye_islenmez');

  const hizCari = await eczaci.post(`/api/faturalar/${hiz.data.id}/tedarikci-hesabina-isle`, { tedarikci_id: tedId, revizyon: 1 });
  assert.equal(hizCari.status, 201, JSON.stringify(hizCari.data));
  assert.equal(db.prepare('SELECT COALESCE(SUM(stok), 0) AS m FROM ilac_stok WHERE ilac_id = ?').get(ilacId).m, stokOnce);

  // Fatura özetinde mal alış toplamına girmezler, kendi sayaçlarında görünürler
  const ozet = (await eczaci.get('/api/faturalar/ozet?tedarikci=Deneme%20Hizmet%20AS')).data;
  assert.equal(ozet.toplam, 0);
  assert.equal(ozet.irsaliye_adet, 1);
  assert.equal(ozet.hizmet_adet, 1);
  assert.equal(ozet.hizmet_toplam, 600);
  assert.equal(ozet.genel_gider_adet, 1);
  assert.equal(ozet.genel_gider_toplam, 300);
});

test('ters kayit iade ve borc azaltan fiyat farkini sifirlar; kapanmis cari ve donem kilidinde reddedilir', async () => {
  const tedId = Number(db.prepare("INSERT INTO tedarikciler(firma_adi, vergi_no) VALUES ('Deneme Ters Depo', '8400000001')").run().lastInsertRowid);

  // 1) İade faturası cariye işlenip ters kayıtla düzeltilir -> bakiye 0
  const iade = await eczaci.post('/api/faturalar/elle', {
    tedarikci_ad: 'Deneme Ters Depo', fatura_no: 'TIAD-001', tarih: '2026-12-10',
    belge_tipi: 'iade', iade_nedeni: 'fiyat_uyusmazligi', kdv_haric: 300, kdv: 60, toplam: 360
  });
  assert.equal(iade.status, 201);
  const cariIade = await eczaci.post(`/api/faturalar/${iade.data.id}/tedarikci-hesabina-isle`, { tedarikci_id: tedId, revizyon: 1 });
  assert.equal(cariIade.status, 201);
  assert.equal((await eczaci.get(`/api/tedarikciler/${tedId}/cari`)).data.bakiye, -360);

  const tersIade = await eczaci.post(`/api/faturalar/${iade.data.id}/ters-islem`, {
    gerekce: 'Hatalı iade ters kaydı', revizyon: cariIade.data.revizyon
  });
  assert.equal(tersIade.status, 201, JSON.stringify(tersIade.data));
  assert.equal((await eczaci.get(`/api/tedarikciler/${tedId}/cari`)).data.bakiye, 0, 'İade ters kaydı bakiyeyi sıfırlar');

  // 2) Ödeme tahsisiyle kapanmış cari kayıt terslenemez (409 kapanmis_cari_kayit)
  const ff = await eczaci.post('/api/faturalar/elle', {
    tedarikci_ad: 'Deneme Ters Depo', fatura_no: 'TFF-KAPALI-001', tarih: '2026-12-11',
    belge_tipi: 'fiyat_farki', fiyat_farki_yonu: 'borc_artiran', fiyat_farki_matrah: 100, fiyat_farki_kdv: 10, fiyat_farki_toplam: 110
  });
  assert.equal(ff.status, 201);
  const cariFf = await eczaci.post(`/api/faturalar/${ff.data.id}/tedarikci-hesabina-isle`, { tedarikci_id: tedId, revizyon: 1 });
  assert.equal(cariFf.status, 201);

  const odeme = await eczaci.post(`/api/tedarikciler/${tedId}/hareketler`, {
    tip: 'odeme',
    tutar: 110,
    belge_tarihi: '2026-12-12',
    odeme_sekli: 'havale',
    istek_anahtari: 'odeme-tahsis-test-8',
    tahsisler: [{ fatura_hareket_id: cariFf.data.hareket_id, tutar: 110 }]
  });
  assert.equal(odeme.status, 201, JSON.stringify(odeme.data));

  const kapaliTers = await eczaci.post(`/api/faturalar/${ff.data.id}/ters-islem`, {
    gerekce: 'Kapanmış kayda ters denemesi', revizyon: cariFf.data.revizyon
  });
  assert.equal(kapaliTers.status, 409, JSON.stringify(kapaliTers.data));
  assert.equal(kapaliTers.data.kod, 'kapanmis_cari_kayit');

  // 3) Muhasebe alış iadesi + muhasebe ters kayıt + dönem kilidi koruması
  const muhIade = await eczaci.post('/api/muhasebe/alis-iadesi', {
    tedarikci_id: tedId, tutar: 200, belge_no: 'MIAD-1', belge_tarihi: '2026-12-10',
    iade_nedeni: 'fazla_gonderim', kdv_haric: 166.67, kdv: 33.33
  });
  assert.equal(muhIade.status, 201, JSON.stringify(muhIade.data));
  assert.equal(muhIade.data.gercek_odeme, false);
  assert.equal(muhIade.data.hareket_turu, 'iade');

  // Dönem kilidi 2026-12-10'u kapsarsa ters kayıt reddedilir
  kilitAyarla('2026-12-10');
  try {
    const kilitliTers = await eczaci.post(`/api/muhasebe/hareket/${muhIade.data.id}/ters-islem`, { gerekce: 'Kilitli dönem testi' });
    assert.equal(kilitliTers.status, 409, JSON.stringify(kilitliTers.data));
    assert.equal(kilitliTers.data.kod, 'donem_kilitli');
  } finally {
    kilitAyarla('');
  }

  // Kilit kaldırılınca ters kayıt oluşur, ikinci kez reddedilir
  const muhTers = await eczaci.post(`/api/muhasebe/hareket/${muhIade.data.id}/ters-islem`, { gerekce: 'Hatalı iade düzeltmesi' });
  assert.equal(muhTers.status, 201, JSON.stringify(muhTers.data));
  assert.equal(muhTers.data.bakiye, 0);
  const muhTersTekrar = await eczaci.post(`/api/muhasebe/hareket/${muhIade.data.id}/ters-islem`, { gerekce: 'İkinci ters denemesi' });
  assert.equal(muhTersTekrar.status, 409);
  assert.equal(muhTersTekrar.data.kod, 'ters_islem_zaten_uygulandi');

  // Aktif tahsisli ödeme hareketi muhasebe ters-islem ile terslenemez
  const odemeId = odeme.data.hareket.id;
  const odemeTers = await eczaci.post(`/api/muhasebe/hareket/${odemeId}/ters-islem`, { gerekce: 'Tahsisli ödeme ters denemesi' });
  assert.equal(odemeTers.status, 409, JSON.stringify(odemeTers.data));
  assert.equal(odemeTers.data.kod, 'kapanmis_cari_kayit');

  // Tedarikçi üzerinden geri alınmış ödeme (ters_odeme_id) ikinci kez terslenemez; geri alma satırı da terslenemez
  assert.equal((await admin.del(`/api/tedarikciler/hareketler/${odemeId}`)).status, 204);
  const ciftOdemeTers = await eczaci.post(`/api/muhasebe/hareket/${odemeId}/ters-islem`, { gerekce: 'Geri alınmış ödeme tekrar ters' });
  assert.equal(ciftOdemeTers.status, 409, JSON.stringify(ciftOdemeTers.data));
  assert.equal(ciftOdemeTers.data.kod, 'ters_islem_zaten_uygulandi');
  const geriAlmaSatiri = db.prepare('SELECT id FROM tedarikci_hareketleri WHERE ters_odeme_id = ?').get(odemeId);
  const geriAlmaTers = await eczaci.post(`/api/muhasebe/hareket/${geriAlmaSatiri.id}/ters-islem`, { gerekce: 'Geri alma satırı ters' });
  assert.equal(geriAlmaTers.status, 409, JSON.stringify(geriAlmaTers.data));
  assert.equal(geriAlmaTers.data.kod, 'ters_kayit_terslenemez');

  // Geçersiz sayısal matrah/KDV muhasebe alış iadesinde reddedilir
  const bozukIade = await eczaci.post('/api/muhasebe/alis-iadesi', {
    tedarikci_id: tedId, tutar: 100, kdv_haric: 'abc'
  });
  assert.equal(bozukIade.status, 400);

  // Şube izolasyonu: başka şubedeki orijinal faturaya bağlanamaz
  const digerSube = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('İkinci Şube 8')").run().lastInsertRowid);
  const digerAlisId = Number(db.prepare(
    "INSERT INTO faturalar (sube_id, kaynak, durum, belge_tipi, belge_turu, tedarikci_ad, fatura_no, tarih, toplam) VALUES (?, 'elle', 'onaylandi', 'alis', 'alis', 'Başka Depo', 'BSK-1', '2026-12-10', 100)"
  ).run(digerSube).lastInsertRowid);
  const sizma = await admin.post('/api/faturalar/elle', {
    tedarikci_ad: 'Deneme Ters Depo', fatura_no: 'SIZMA-1', tarih: '2026-12-10',
    belge_tipi: 'iade', kaynak_fatura_id: digerAlisId, toplam: 50
  });
  assert.equal(sizma.status, 404);
});
