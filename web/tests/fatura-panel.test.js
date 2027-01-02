// Paket 23: Satın alma paneli kartları, filtre eşlemesi, ortak veri sözleşmesi ve onaysız belge ayrımı
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');
const FP = require('../public/js/views/faturaPanel.js');

const kartBul = (panel, kod) => [...panel.oncelikli, ...panel.diger].find((k) => k.kod === kod);

test('4 öncelikli kart ve 8 açılabilir gösterge üretilir; her kart doğru filtreyi açar', () => {
  const rapor = {
    donem: { bas: '2026-08-01', bit: '2026-08-31', ay: '2026-08', referans_gun: '2026-08-20' },
    durum: 'kontrol_bekliyor',
    a_genel: [{
      para_birimi: 'TRY',
      fatura_adedi: 2,
      belge_adedi: 4,
      brut_alis: 16500,
      iskonto: 700,
      kdv_haric: 15800,
      kdv: 2050,
      toplam: 17850,
      iade: 360,
      fiyat_farki: 110,
      donem_sonu_borc: 10850,
      vadesi_gecmis_borc: 1200,
      yaklasan_odeme: 2400
    }],
    b_urun: { toplam_ucretli_adet: 100, toplam_bedelsiz_adet: 10, toplam_iade_adet: 2, net_miktar: 108 },
    f_kontrol: [
      { kod: 'onay_bekleyen', adet: 1 },
      { kod: 'okunamayan', adet: 1 },
      { kod: 'eksik_teslimat', adet: 2 },
      { kod: 'tekrarlanan', adet: 0 },
      { kod: 'ekstre_farki', adet: 0 }
    ],
    haric_belgeler: [{ kaynak: 'fatura', id: 99, neden: 'onaysiz', para_birimi: 'TRY', toplam: 900 }],
    degisim: {
      onceki_ay: '2026-07',
      para_birimleri: [{ para_birimi: 'TRY', hesaplanabilir: true, toplam_fark: 371.5, degisim_yuzde: 2.13 }]
    }
  };
  const bugunOzet = { kesinlesmis_alis: { para_birimleri: [{ para_birimi: 'TRY', toplam: 6000 }] } };
  const ayOzet = { kesinlesmis_alis: { para_birimleri: [{ para_birimi: 'TRY', toplam: 17850, odeme: { pesin: 6000, haftalik: 9000.5, vadeli: 2849.5, belirsiz: 0 } }] } };
  const panel = FP.kartlariKur({ rapor, ayOzet, bugunOzet, bugun: '2026-08-20', admin: true });

  assert.equal(panel.oncelikli.length, 4);
  assert.equal(panel.diger.length, 8);
  assert.deepEqual(panel.oncelikli.map((k) => k.kod), ['bu_ay_net_alis', 'onay_bekleyen', 'odeme_sekli', 'vadesi_gecmis']);

  // TEST 6 değerleri: onaysız 900 TL net alışa GİRMEZ (17.850 TL kalır)
  const netKart = kartBul(panel, 'bu_ay_net_alis');
  assert.equal(netKart.hamDeger, 17850);
  assert.match(netKart.alt, /1 onaysız.*900.*hariç/);
  assert.equal(kartBul(panel, 'onay_bekleyen').hamDeger, 1);
  const odeme = kartBul(panel, 'odeme_sekli');
  assert.deepEqual(odeme.satirlar.map(([ad]) => ad), ['Peşin', 'Haftalık']);
  assert.match(odeme.deger, /Peşin .*6\.000,00.*Haftalık .*9\.000,50/);
  assert.match(odeme.alt, /Vadeli .*2\.849,50/);
  assert.doesNotMatch(odeme.alt, /seçilmemiş/);
  assert.equal(kartBul(panel, 'vadesi_gecmis').hamDeger, 1200);
  assert.equal(kartBul(panel, 'bugunku_alis').hamDeger, 6000);
  assert.equal(kartBul(panel, 'toplam_fatura').hamDeger, 4);
  assert.equal(kartBul(panel, 'toplam_urun_adedi').hamDeger, 108);
  assert.equal(kartBul(panel, 'toplam_iskonto').hamDeger, 700);
  assert.equal(kartBul(panel, 'toplam_kdv').hamDeger, 2050);
  assert.equal(kartBul(panel, 'eksik_teslimat').hamDeger, 2);
  assert.equal(kartBul(panel, 'kontrol_gerekli').hamDeger, 4);
  assert.equal(kartBul(panel, 'gecen_aya_degisim').hamDeger, 371.5);

  // Her kartın hedefi ve filtre dönüşümü (sıralama korunur)
  const mevcut = { sirala: 'toplam', yon: 'artan', q: 'eski' };
  const beklenen = {
    bu_ay_net_alis: { sekme: 'liste', bas: '2026-08-01', bit: '2026-08-31', durum: '', tip: '' },
    onay_bekleyen: { sekme: 'onay', bas: '', bit: '', durum: 'onay_bekleyen', tip: '' },
    odeme_sekli: { sekme: 'liste', bas: '2026-08-01', bit: '2026-08-31', durum: '', tip: '' },
    vadesi_gecmis: { sekme: 'odemeler', vadeAralik: 'gecikmis' },
    bugunku_alis: { sekme: 'liste', bas: '2026-08-20', bit: '2026-08-20', durum: '', tip: '' },
    toplam_fatura: { sekme: 'liste', bas: '2026-08-01', bit: '2026-08-31', durum: '', tip: '' },
    toplam_urun_adedi: { sekme: 'kalemler' },
    toplam_iskonto: { sekme: 'liste', bas: '2026-08-01', bit: '2026-08-31', durum: '', tip: 'alis' },
    toplam_kdv: { sekme: 'raporlar', bolum: 'kdv' },
    eksik_teslimat: { sekme: 'eksik' },
    kontrol_gerekli: { sekme: 'liste', bas: '', bit: '', durum: 'kontrol', tip: '' },
    gecen_aya_degisim: { sekme: 'analizler', bolum: 'degisim' }
  };

  for (const [kod, kural] of Object.entries(beklenen)) {
    const kart = kartBul(panel, kod);
    const sonuc = FP.kartHedefiUygula(kart.hedef, mevcut);
    assert.equal(sonuc.sekme, kural.sekme, `${kod} sekme`);
    assert.equal(sonuc.filtre.sirala, 'toplam', `${kod} sıralama korunmalı`);
    assert.equal(sonuc.filtre.yon, 'artan', `${kod} yön korunmalı`);
    if (kural.bas !== undefined) assert.equal(sonuc.filtre.bas, kural.bas, `${kod} bas`);
    if (kural.bit !== undefined) assert.equal(sonuc.filtre.bit, kural.bit, `${kod} bit`);
    if (kural.durum !== undefined) assert.equal(sonuc.filtre.durum, kural.durum, `${kod} durum`);
    if (kural.tip !== undefined) assert.equal(sonuc.filtre.tip, kural.tip, `${kod} tip`);
    if (kural.vadeAralik !== undefined) assert.equal(sonuc.vadeAralik, kural.vadeAralik, `${kod} vadeAralik`);
    if (kural.bolum !== undefined) assert.equal(sonuc.bolum, kural.bolum, `${kod} bolum`);
  }
});

test('eksik veriler sıfır uydurulmaz; eczacı yedek verisinde de onaysız belge net alışa girmez', () => {
  const raporEksik = {
    donem: { bas: '2026-08-01', bit: '2026-08-31', ay: '2026-08', referans_gun: '2026-08-20' },
    durum: 'kontrol_bekliyor',
    a_genel: [{ para_birimi: 'TRY', belge_adedi: 1, iskonto: null, kdv: null, toplam: null, donem_sonu_borc: 0, vadesi_gecmis_borc: 0 }],
    b_urun: { net_miktar: null, toplam_ucretli_adet: null, toplam_bedelsiz_adet: null },
    f_kontrol: [],
    haric_belgeler: [],
    degisim: { onceki_ay: '2026-07', para_birimleri: [{ para_birimi: 'TRY', hesaplanabilir: false, toplam_fark: null, degisim_yuzde: null }] }
  };
  const p1 = FP.kartlariKur({ rapor: raporEksik, bugun: '2026-08-20', admin: true });
  assert.equal(kartBul(p1, 'bu_ay_net_alis').deger, 'Hesaplanamadı');
  assert.equal(kartBul(p1, 'toplam_iskonto').deger, 'Hesaplanamadı');
  assert.equal(kartBul(p1, 'toplam_kdv').deger, 'Hesaplanamadı');
  assert.equal(kartBul(p1, 'toplam_urun_adedi').deger, 'Hesaplanamadı');
  assert.equal(kartBul(p1, 'gecen_aya_degisim').deger, 'Hesaplanamadı');

  // Eczacı rolü (rapor=null): ozet.kesinlesmis_alis kullanılır, onaysız 900 TL dışarıda kalır
  const ayOzet = {
    toplam: 18750,
    onay_bekleyen: 1,
    okunamayan: 0,
    kesinlesmis_alis: {
      para_birimleri: [{ para_birimi: 'TRY', adet: 2, toplam: 17850, kdv: 2050 }],
      onaysiz: [{ id: 55, toplam: 900 }]
    }
  };
  const p2 = FP.kartlariKur({ rapor: null, ayOzet, bugunOzet: null, vade: { toplamlar: [{ para_birimi: 'TRY', tutar: 5000 }], gecikmisToplamlar: [] }, bugun: '2026-08-20', admin: false });
  assert.equal(kartBul(p2, 'bu_ay_net_alis').hamDeger, 17850);
  assert.equal(kartBul(p2, 'onay_bekleyen').hamDeger, 1);
  assert.match(kartBul(p1, 'odeme_sekli').deger, /Hesaplanamadı/, 'bilgi yoksa 0 yazılmaz');
  assert.equal(kartBul(p2, 'toplam_kdv').hedef.sekme, 'liste', 'eczacıda KDV kartı liste açar');
});

test('yalnız dövizli kayıt varken panel tutarı TL diye yazmaz', () => {
  const eur = (tutar) => [{ para_birimi: 'EUR', tutar }];
  const kartlar = FP.kartlariKur({
    rapor: null, ayOzet: { kesinlesmis_alis: { para_birimleri: [{ para_birimi: 'EUR', toplam: 422, adet: 1, odeme: { pesin: 422, haftalik: 0, vadeli: 0, belirsiz: 0 } }] } }, bugunOzet: { kesinlesmis_alis: { para_birimleri: [{ para_birimi: 'EUR', toplam: 75, adet: 1 }] } },
    vade: { toplamlar: eur(500), gecikmisToplamlar: eur(120) }, bugun: '2026-08-20', admin: false
  });
  const yazilar = Object.values(kartlar).filter(Array.isArray).flat().map((k) => String(k.deger));
  for (const tutar of ['422,00', '120,00', '75,00']) {
    const yazi = yazilar.find((y) => y.includes(tutar));
    assert.ok(yazi, `${tutar} panelde yok: ${yazilar.join(' | ')}`);
    assert.match(yazi, /EUR|€/);
    assert.doesNotMatch(yazi, /TL|₺/);
  }
});

test('ortak rapor sorgusu ve sekme filtreleri tutarlı çalışır', () => {
  assert.equal(FP.raporSorgusu({ suzgec: 'bu_ay' }).toString(), 'suzgec=bu_ay');
  assert.equal(FP.raporSorgusu({ suzgec: 'ay', ay: '2026-08', canli: true }).toString(), 'ay=2026-08&canli=1');
  assert.equal(FP.raporSorgusu({ suzgec: 'ozel', bas: '2026-08-01', bit: '2026-08-15' }).toString(), 'suzgec=ozel&bas=2026-08-01&bit=2026-08-15');
  assert.equal(FP.sekmeFiltresi('onay', { bas: '2026-08-01', bit: '2026-08-31' }).durum, 'onay_bekleyen');
  assert.equal(FP.sekmeFiltresi('onay', { bas: '2026-08-01', bit: '2026-08-31' }).bas, '');
  assert.equal(FP.sekmeFiltresi('iadeler', { durum: 'onay_bekleyen' }).tip, 'iade');
  assert.equal(FP.sekmeFiltresi('iadeler', { durum: 'onay_bekleyen' }).durum, '');
});

test('gerçek API sözleşmesi: onaysız 900 TL net alış kartında görünmez, onay bekleyen kartı o kaydı açar', async (t) => {
  const { base, kapat } = await sunucuBaslat();
  t.after(kapat);
  const api = await girisliIstemci(base, 'admin');
  const bugun = yerelGun();
  const ay = FP.ayAraligi(bugun);

  // TEST 6 sentetik belgeleri: A 12.100, B 6.000, iade 360, fiyat farkı 110 (onaylı) + onaysız 900 TL
  const ekle = db.prepare(`INSERT INTO faturalar
    (sube_id, kaynak, durum, belge_tipi, belge_turu, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, kdv_haric, kdv, toplam, para_birimi)
    VALUES (1, 'elle', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'TRY')`);
  ekle.run('onaylandi', 'alis', 'alis', 'Deneme Deposu A', '1111111111', 'PNL-A1', bugun, 11000, 1100, 12100);
  ekle.run('onaylandi', 'alis', 'alis', 'Deneme Deposu B', '2222222222', 'PNL-B1', bugun, 5000, 1000, 6000);
  ekle.run('onaylandi', 'iade', 'iade', 'Deneme Deposu A', '1111111111', 'PNL-I1', bugun, 300, 60, 360);
  ekle.run('onaylandi', 'fiyat_farki', 'fiyat_farki', 'Deneme Deposu A', '1111111111', 'PNL-F1', bugun, 100, 10, 110);
  const onaysiz = ekle.run('okundu', 'alis', 'alis', 'Deneme Deposu C', '3333333333', 'PNL-ONAYSIZ', bugun, 900, 0, 900);

  const [rRes, oRes, bRes] = await Promise.all([
    api.get('/api/aylik-rapor/alis?suzgec=bu_ay'),
    api.get(`/api/faturalar/ozet?bas=${ay.bas}&bit=${ay.bit}`),
    api.get(`/api/faturalar/ozet?bas=${bugun}&bit=${bugun}`)
  ]);
  assert.equal(rRes.status, 200);
  assert.equal(oRes.status, 200);
  assert.equal(bRes.status, 200);

  const panel = FP.kartlariKur({ rapor: rRes.data.rapor, ayOzet: oRes.data, bugunOzet: bRes.data, bugun, admin: true });
  const netKart = kartBul(panel, 'bu_ay_net_alis');
  const onayKart = kartBul(panel, 'onay_bekleyen');
  const kdvKart = kartBul(panel, 'toplam_kdv');
  const bugunKart = kartBul(panel, 'bugunku_alis');

  assert.equal(netKart.hamDeger, 17850, 'onaysız 900 TL net alışa dahil edilmemeli');
  assert.equal(bugunKart.hamDeger, 17850, 'bugünkü kesinleşmiş alışta da onaysız 900 TL olmamalı');
  assert.equal(kdvKart.hamDeger, 2050);
  assert.equal(onayKart.hamDeger, 1);

  // Onay bekleyen kartına tıklanınca oluşan filtre sunucudan yalnızca 900 TL'lik onaysız faturayı getirir
  const hedef = FP.kartHedefiUygula(onayKart.hedef, { bas: ay.bas, bit: ay.bit });
  const qs = new URLSearchParams(Object.entries(hedef.filtre).filter(([, v]) => v)).toString();
  const listeRes = await api.get(`/api/faturalar?${qs}`);
  assert.equal(listeRes.status, 200);
  assert.equal(listeRes.data.length, 1);
  assert.equal(listeRes.data[0].id, Number(onaysiz.lastInsertRowid));
  assert.equal(listeRes.data[0].fatura_no, 'PNL-ONAYSIZ');
});
