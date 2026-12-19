// Dovizli nakit tahsilat ve anlasmali ozel sigorta: satis kurallari, kasa kapanisi ve muhasebe kasa raporu ayni sonucu verir;
// iadede kurum payi alacaktan duser; kurum tahsilati alacagi kapatir; TCMB kur dosyasi ayristirilir.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { yerelGun } = require('../server/zaman');
const { ayarOku, ayarYaz } = require('../server/db');
const doviz = require('../server/doviz');

const y2 = (n) => Math.round(n * 100) / 100;

test('TCMB kur dosyasi ayristirilir (efektif alis, birim)', () => {
  const xml = `<Tarih_Date><Currency CrossOrder="0" Kod="USD" CurrencyCode="USD"><Unit>1</Unit><ForexBuying>34.10</ForexBuying><BanknoteBuying>34.05</BanknoteBuying></Currency>
  <Currency CrossOrder="9" Kod="EUR" CurrencyCode="EUR"><Unit>1</Unit><ForexBuying>37.2</ForexBuying><BanknoteBuying></BanknoteBuying></Currency>
  <Currency Kod="JPY" CurrencyCode="JPY"><Unit>100</Unit><ForexBuying>22.5</ForexBuying></Currency></Tarih_Date>`;
  assert.deepEqual(doviz.tcmbAyristir(xml), { USD: 34.05, EUR: 37.2 });
  assert.deepEqual(doviz.tcmbAyristir('bozuk'), {});
});

test('TCMB bağlantısı başarısız olursa kayıtlı kur korunur ve dış hata ayrıntısı dönmez', async (t) => {
  const s = await sunucuBaslat();
  const kayitli = ayarOku('doviz_kurlari');
  t.after(async () => {
    doviz._setFetch((...args) => fetch(...args));
    ayarYaz('doviz_kurlari', kayitli ?? '');
    await s.kapat();
  });
  const admin = await girisliIstemci(s.base, 'admin');
  const once = await admin.put('/api/ayarlar/doviz-kurlari', { kurlar: { EUR: 40 } });
  assert.equal(once.status, 200);
  doviz._setFetch(() => { throw new Error('Deneme ağ ayrıntısı'); });
  const yanit = await admin.post('/api/ayarlar/doviz-kurlari/tcmb', {});
  assert.equal(yanit.status, 502);
  assert.deepEqual(yanit.data, { error: 'TCMB kurları alınamadı. Biraz sonra tekrar deneyin.' });
  assert.deepEqual((await admin.get('/api/ayarlar/doviz-kurlari')).data, once.data);
});

test('dovizli nakit: para ustu TL, kasada TL ve doviz ayri beklenir', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    // Kur yoksa doviz alinmaz; kasiyer kur giremez
    assert.equal((await kasiyer.put('/api/ayarlar/doviz-kurlari', { kurlar: { EUR: 40 } })).status, 403);
    assert.equal((await admin.put('/api/ayarlar/doviz-kurlari', { kurlar: { EUR: -1 } })).status, 400);
    assert.equal((await admin.put('/api/ayarlar/doviz-kurlari', { kurlar: { XAU: 1 } })).status, 400);
    const fiyat = (await admin.post('/api/satislar/onizleme', { kalemler: [{ ilac_id: 1, adet: 1 }] })).data.toplam_tutar;
    assert.equal((await kasiyer.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 1 }], odeme_tipi: 'nakit', doviz: { cins: 'EUR', tutar: 100 } })).status, 400);
    const k = (await admin.put('/api/ayarlar/doviz-kurlari', { kurlar: { EUR: 40, USD: 35.5 } })).data;
    assert.equal(k.kurlar.EUR.kur, 40);
    assert.equal((await kasiyer.get('/api/ayarlar/doviz-kurlari')).data.kurlar.USD.kur, 35.5);

    const once = (await admin.get('/api/kasa-kapanislari/ozet')).data;
    // Yetersiz doviz, kartla doviz reddedilir
    assert.equal((await kasiyer.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 1 }], odeme_tipi: 'nakit', doviz: { cins: 'EUR', tutar: 0.01 } })).status, 400);
    assert.equal((await kasiyer.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 1 }], odeme_tipi: 'kredi_karti', doviz: { cins: 'EUR', tutar: 100 } })).status, 400);
    const eur = Math.ceil(fiyat / 40) + 1;
    const satis = (await kasiyer.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 1 }], odeme_tipi: 'nakit', doviz: { cins: 'EUR', tutar: eur } })).data;
    assert.ok(satis.id, JSON.stringify(satis));
    assert.equal(satis.doviz_cinsi, 'EUR');
    assert.equal(satis.doviz_kuru, 40);
    assert.equal(satis.doviz_para_ustu, y2(eur * 40 - fiyat));
    const o = (await admin.get('/api/kasa-kapanislari/ozet')).data;
    assert.equal(y2(o.toplam - once.toplam), fiyat, 'ciro TL satis tutari');
    assert.equal(y2(o.nakit - once.nakit), y2(fiyat - eur * 40), 'TL kasasindan para ustu cikti');
    assert.deepEqual(o.doviz.map((d) => [d.cins, d.tutar]), [['EUR', eur]]);
    assert.equal(o.doviz_tl, y2(eur * 40));

    const gun = yerelGun();
    const kasa = (await admin.get(`/api/muhasebe/kasa?baslangic=${gun}&bitis=${gun}`)).data.find((r) => r.tarih === gun);
    assert.equal(kasa.doviz, y2(eur * 40));
    assert.equal(y2(kasa.nakit), y2(o.nakit - o.kasa_giris + o.kasa_cikis), 'muhasebe TL nakdi kasa kapanisiyla ayni');
    // Kur kapatilir
    assert.equal((await admin.put('/api/ayarlar/doviz-kurlari', { kurlar: { EUR: null } })).data.kurlar.EUR, null);
  } finally {
    await s.kapat();
  }
});

test('ozel sigorta: kurum payi alacak, hasta payi kasaya; iade ve tahsilat alacagi duser', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    assert.equal((await kasiyer.post('/api/ozel-sigorta/kurumlar', { ad: 'X' })).status, 403);
    assert.equal((await admin.post('/api/ozel-sigorta/kurumlar', { ad: '' })).status, 400);
    assert.equal((await admin.post('/api/ozel-sigorta/kurumlar', { ad: 'K', vergi_no: '12' })).status, 400);
    const kurum = (await admin.post('/api/ozel-sigorta/kurumlar', { ad: 'Deneme Sigorta A.Ş.', vergi_no: '1234567890', odeme_vadesi_gun: 30 })).data;
    assert.ok(kurum.id);
    assert.equal((await admin.post('/api/ozel-sigorta/kurumlar', { ad: 'Deneme Sigorta A.Ş.' })).status, 409);
    const pasif = (await admin.post('/api/ozel-sigorta/kurumlar', { ad: 'Pasif Kurum', aktif: false })).data;
    const kasaListe = (await kasiyer.get('/api/ozel-sigorta/kurumlar')).data;
    assert.deepEqual(kasaListe.map((x) => x.ad), ['Deneme Sigorta A.Ş.']);

    const fiyat = (await admin.post('/api/satislar/onizleme', { kalemler: [{ ilac_id: 1, adet: 2 }] })).data.toplam_tutar;
    const kurumPayi = y2(fiyat * 0.8);
    const govde = { kalemler: [{ ilac_id: 1, adet: 2 }], odeme_tipi: 'nakit', sigorta_kurum_id: kurum.id, sigorta_tutari: kurumPayi, sigorta_provizyon: 'PRV-001' };
    assert.equal((await kasiyer.post('/api/satislar', { ...govde, sigorta_kurum_id: pasif.id })).status, 400);
    assert.equal((await kasiyer.post('/api/satislar', { ...govde, sigorta_tutari: fiyat + 1 })).status, 400);
    assert.equal((await kasiyer.post('/api/satislar', { ...govde, odeme_tipi: 'veresiye' })).status, 400);

    const once = (await admin.get('/api/kasa-kapanislari/ozet')).data;
    const satis = (await kasiyer.post('/api/satislar', govde)).data;
    assert.ok(satis.id, JSON.stringify(satis));
    assert.equal(satis.sigorta_tutari, kurumPayi);
    assert.equal(satis.sigorta_provizyon, 'PRV-001');
    let o = (await admin.get('/api/kasa-kapanislari/ozet')).data;
    assert.equal(y2(o.toplam - once.toplam), fiyat, 'ciro tam');
    assert.equal(y2(o.nakit - once.nakit), y2(fiyat - kurumPayi), 'kasaya yalniz hasta payi');
    assert.equal(y2(o.ozel_sigorta - once.ozel_sigorta), kurumPayi);

    // Bolunmus odeme: parcalar hasta payini tutmali
    const hasta = y2(fiyat - kurumPayi);
    assert.equal((await kasiyer.post('/api/satislar', { ...govde, odeme_tipi: 'karma', odemeler: [{ odeme_tipi: 'nakit', tutar: 1 }, { odeme_tipi: 'kredi_karti', tutar: fiyat - 1 }] })).status, 400);
    const karma = (await kasiyer.post('/api/satislar', { ...govde, odeme_tipi: 'karma', odemeler: [{ odeme_tipi: 'nakit', tutar: 1 }, { odeme_tipi: 'kredi_karti', tutar: y2(hasta - 1) }] })).data;
    assert.ok(karma.id, JSON.stringify(karma));

    let liste = (await admin.get('/api/ozel-sigorta')).data;
    assert.equal(liste.kurumlar.find((x) => x.id === kurum.id).alacak, y2(kurumPayi * 2));

    // Iade: ilk satisin tamami -> kurum payi alacaktan duser, hastaya kendi payi doner
    const detay = (await admin.get(`/api/iadeler/satis/${satis.id}`)).data;
    const iade = (await admin.post('/api/iadeler', { satis_id: satis.id, kalemler: detay.kalemler.map((k) => ({ satis_kalem_id: k.id, adet: k.adet })), stoga_al: true })).data;
    assert.ok(iade.id, JSON.stringify(iade));
    assert.equal(iade.sigorta_tutari, kurumPayi);
    o = (await admin.get('/api/kasa-kapanislari/ozet')).data;
    assert.equal(y2(o.ozel_sigorta - once.ozel_sigorta), kurumPayi);
    assert.equal(y2(o.nakit - once.nakit), 1, 'iadede yalniz hasta payi kasadan cikti');
    liste = (await admin.get('/api/ozel-sigorta')).data;
    assert.equal(liste.kurumlar.find((x) => x.id === kurum.id).alacak, kurumPayi);

    // Muhasebe kasa raporu ayni
    const gun = yerelGun();
    const kasa = (await admin.get(`/api/muhasebe/kasa?baslangic=${gun}&bitis=${gun}`)).data.find((r) => r.tarih === gun);
    assert.equal(y2(kasa.ozel_sigorta), y2(o.ozel_sigorta));
    assert.equal(y2(kasa.nakit), y2(o.nakit - o.kasa_giris + o.kasa_cikis));
    assert.equal(y2(kasa.ciro), y2(o.toplam));

    // Satis dokumu (CSV dahil) ve tahsilat
    const dokum = (await admin.get(`/api/ozel-sigorta/kurumlar/${kurum.id}/satislar`)).data;
    assert.equal(dokum.toplam, kurumPayi);
    const csv = await fetch(`${s.base}/api/ozel-sigorta/kurumlar/${kurum.id}/satislar?format=csv`, { headers: { cookie: admin.cerez() } });
    assert.match(await csv.text(), /PRV-001/);
    assert.equal((await admin.post(`/api/ozel-sigorta/kurumlar/${kurum.id}/tahsilat`, { tutar: 0 })).status, 400);
    const t = (await admin.post(`/api/ozel-sigorta/kurumlar/${kurum.id}/tahsilat`, { tutar: kurumPayi, aciklama: 'Havale' })).data;
    assert.ok(t.id);
    liste = (await admin.get('/api/ozel-sigorta')).data;
    assert.equal(liste.kurumlar.find((x) => x.id === kurum.id).alacak, 0);
    assert.equal(liste.toplam_alacak, 0);
    assert.equal((await admin.del(`/api/ozel-sigorta/tahsilat/${t.id}`)).status, 200);
    assert.equal((await admin.get('/api/ozel-sigorta')).data.toplam_alacak, kurumPayi);
  } finally {
    await s.kapat();
  }
});
