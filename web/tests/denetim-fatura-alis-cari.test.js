// Denetim bulgulari (paket 83): alis faturasi, mal kabul, tedarikci cari ve Turkce sayi bicimi.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const FP = require('../public/js/views/faturaPanel.js');
const { raporKimligi } = require('../server/alisRaporCiktilari');
const { kontrolListesi } = require('../server/faturaKontrol');

test('Bulgu 1: raporKimlikNo nesneden okunur kimlik numarasını çıkarır, [object Object] üretmez', () => {
  const kimlik = raporKimligi(1, { bas: '2026-12-01', bit: '2026-12-31', ay: '2026-12' }, 'canli', null, { a_genel: [] });
  assert.equal(typeof kimlik, 'object');
  assert.match(kimlik.no, /^AAR-1-/);
  assert.equal(FP.raporKimlikNo(kimlik), kimlik.no);
  assert.equal(FP.raporKimlikNo(kimlik.no), kimlik.no);
  assert.equal(FP.raporKimlikNo(null), '');
  assert.doesNotMatch(FP.raporKimlikNo(kimlik), /\[object Object\]/);

  const panel = FP.kartlariKur({
    rapor: {
      donem: { bas: '2026-12-01', bit: '2026-12-31', ay: '2026-12', referans_gun: '2026-12-18' },
      durum: 'kesin',
      rapor_kimligi: kimlik,
      a_genel: [],
      b_urun: {},
      f_kontrol: [],
      haric_belgeler: [],
      degisim: {
        onceki_ay: '2026-11',
        para_birimleri: [{ para_birimi: 'TRY', hesaplanabilir: true, toplam_fark: -100, degisim_yuzde: -3.23 }]
      }
    },
    bugun: '2026-12-18',
    admin: true
  });
  assert.equal(panel.raporKimligi, kimlik.no);
  const degisimKart = panel.diger.find((k) => k.kod === 'gecen_aya_degisim');
  assert.match(degisimKart.alt, /−%3,23/);
  assert.doesNotMatch(degisimKart.alt, /%-3/);
});

test('Bulgu 2: fatura kontrol listesi metinleri Türkçe sayı biçimi ve açık yön ifadesi kullanır', async (t) => {
  const sunucu = await sunucuBaslat();
  t.after(sunucu.kapat);
  const parol = db.prepare("SELECT id, barkod, alis_fiyati FROM ilaclar WHERE ad LIKE 'Parol%' LIMIT 1").get();
  assert.ok(parol && parol.alis_fiyati > 0);
  const eskiAlis = parol.alis_fiyati;
  // 10 + 1 MF, KDV dahil birim fiyat 16,50 (15 + %10 KDV) -> MF dahil birim maliyet 15,00 TL
  const maddeler = kontrolListesi(
    { id: 999999, sube_id: 1, kaynak: 'elle', fatura_no: 'TR-BICIM-1', tedarikci_ad: 'Deneme Depo', para_birimi: 'TRY', kdv_haric: 200, kdv: 20, toplam: 220 },
    [{ sira: 1, urun_adi: 'Deneme Urun 1', barkod: parol.barkod, ilac_id: parol.id, miktar: 10, mf: 1, birim_fiyat: 15, kdv_orani: 10, kdv_tutari: 15, tutar: 150 }]
  );
  const toplam = maddeler.find((m) => m.kod === 'toplam');
  assert.equal(toplam.sorun, true);
  assert.match(toplam.detay.join(' '), /150,00, faturada 200,00/);
  assert.doesNotMatch(toplam.detay.join(' '), /\d+\.\d{2}/);

  if (Math.abs(((15 - eskiAlis) / eskiAlis) * 100) >= 1) {
    const fiyat = maddeler.find((m) => m.kod === 'fiyat');
    assert.equal(fiyat.sorun, true);
    assert.match(fiyat.detay[0], /alış 15,50 TL → 15,00 TL \(−%3,23 düştü\)/);
    assert.doesNotMatch(fiyat.detay[0], /%-3\.23|15\.50|15\.00/);
  }
});

test('Bulgu 4: tedarikçi ödemesi üst sınırı, borcu aşma uyarı bayrağı, otomatik dağıtım ve avans dağıtımı', async (t) => {
  const sunucu = await sunucuBaslat();
  t.after(sunucu.kapat);
  const admin = await girisliIstemci(sunucu.base, 'admin');
  const { data: ted } = await admin.post('/api/tedarikciler', { firma_adi: 'Deneme Cari Depo' });
  const url = `/api/tedarikciler/${ted.id}`;

  // 1) Üst sınır: 10.000.000 TL üstü reddedilir
  const asiri = await admin.post(`${url}/hareketler`, { tip: 'odeme', tutar: 10000001, odeme_sekli: 'havale' });
  assert.equal(asiri.status, 400);
  assert.match(asiri.data.error, /10\.000\.000/);

  // 2) 321,40 TL fatura aç, 1000 TL otomatik dağıtımlı ödeme yap
  const f1 = await admin.post(`${url}/hareketler`, { tip: 'fatura', tutar: 321.4, vade_tarihi: '2026-11-10', belge_no: 'DF-1' });
  assert.equal(f1.status, 201);
  const odeme1 = await admin.post(`${url}/hareketler`, {
    tip: 'odeme',
    tutar: 1000,
    odeme_sekli: 'havale',
    tahsisler: [],
    otomatik_dagit: true,
    istek_anahtari: 'deneme-test-oto-1'
  });
  assert.equal(odeme1.status, 201);
  assert.equal(odeme1.data.borcu_asti, true);
  assert.equal(odeme1.data.acik_borc, 321.4);
  assert.equal(odeme1.data.avans_tutari, 678.6);
  assert.match(odeme1.data.uyari, /321,40 TL/);
  assert.match(odeme1.data.uyari, /678,60 TL/);

  // Açık fatura kapanmış, yalnızca artan 678,60 TL avans kalmış olmalı
  let cari = (await admin.get(`${url}/cari`)).data;
  assert.equal(cari.acik_faturalar.length, 0);
  assert.deepEqual(cari.tahsis_bakiyeleri, [{ para_birimi: 'TRY', acik_borc: 0, avans: 678.6, alacak: 0 }]);

  // 3) Yeni 200 TL fatura gelince mevcut avansı /avans-dagit ile dağıt
  const f2 = await admin.post(`${url}/hareketler`, { tip: 'fatura', tutar: 200, vade_tarihi: '2026-12-01', belge_no: 'DF-2' });
  assert.equal(f2.status, 201);
  cari = (await admin.get(`${url}/cari`)).data;
  assert.equal(cari.acik_faturalar.length, 1);

  const dagit = await admin.post(`${url}/avans-dagit`, {});
  assert.equal(dagit.status, 200);
  assert.equal(dagit.data.dagitilan, 200);
  assert.equal(dagit.data.kapanan, 1);

  cari = (await admin.get(`${url}/cari`)).data;
  assert.equal(cari.acik_faturalar.length, 0);
  assert.deepEqual(cari.tahsis_bakiyeleri, [{ para_birimi: 'TRY', acik_borc: 0, avans: 478.6, alacak: 0 }]);
});

test('Aynı fatura numarasıyla elle borç onaysız ikinci kez yazılmaz', async (t) => {
  const sunucu = await sunucuBaslat();
  t.after(sunucu.kapat);
  const e = await girisliIstemci(sunucu.base, 'eczaci');
  const depo = (ad) => Number(db.prepare('INSERT INTO tedarikciler(firma_adi) VALUES (?)').run(ad).lastInsertRowid);
  const t1 = depo('Sentetik Çift Borç Deposu');
  const t2 = depo('Sentetik Öteki Deposu');
  const borc = (ted) => db.prepare("SELECT COALESCE(SUM(tutar), 0) AS n FROM tedarikci_hareketleri WHERE tedarikci_id = ? AND sube_id = 1 AND tip = 'fatura'").get(ted).n;
  const ekle = (ted, ek = {}) => e.post(`/api/tedarikciler/${ted}/hareketler`, { tip: 'fatura', tutar: 550, belge_no: 'CFT-001', ...ek });

  // Mal kabulün yazdığı borç
  const ilac = db.prepare('SELECT id FROM ilaclar LIMIT 1').get().id;
  const kabul = await e.post('/api/mal-kabul', { tedarikci_id: t1, fatura_no: 'CFT-001', kalemler: [{ ilac_id: ilac, adet: 1, mf: 0, alis_fiyati: 550 }] });
  assert.equal(kabul.status, 201, JSON.stringify(kabul.data));
  const tek = borc(t1);
  assert.ok(tek > 0);

  // Numara OCR/büyük-küçük harf farkıyla yazılsa da aynı sayılır
  const ret = await ekle(t1, { belge_no: ' cft-OO1 ' });
  assert.equal(ret.status, 409, JSON.stringify(ret.data));
  assert.equal(ret.data.kod, 'mukerrer_fatura_borcu');
  assert.match(ret.data.error, /CFT-001 numaralı fatura/);
  assert.equal(borc(t1), tek);

  // Başka depo, başka numara ve başka şube engellenmez
  assert.equal((await ekle(t2)).status, 201, 'başka depo');
  assert.equal((await ekle(t1, { belge_no: 'CFT-002' })).status, 201);
  const sube2 = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Sentetik Şube')").run().lastInsertRowid);
  db.prepare("INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, belge_no) VALUES (?, ?, 'fatura', 10, 'CFT-003')").run(t1, sube2);
  assert.equal((await ekle(t1, { belge_no: 'CFT-003' })).status, 201, 'başka şubedeki numara');

  // Onayla yazılır; elle yazılan borç da sayılır
  const onayli = await ekle(t2, { mukerrer_onay: true });
  assert.equal(onayli.status, 201);
  assert.equal(borc(t2), 1100);

  // Geri alınan borç engel olmaz
  const ilk = (await ekle(t2, { belge_no: 'CFT-004' })).data.hareket;
  assert.equal((await ekle(t2, { belge_no: 'CFT-004' })).status, 409);
  assert.equal((await e.post(`/api/muhasebe/hareket/${ilk.id}/ters-islem`, { gerekce: 'Sentetik geri alma' })).status, 201);
  assert.equal((await ekle(t2, { belge_no: 'CFT-004' })).status, 201);
});
