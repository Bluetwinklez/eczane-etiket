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

test('çek ve sigortayla ödenen satışın parça iadesi kasadan bir kuruş bile çıkarmaz', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const { id } = (await admin.post('/api/ilaclar', { ad: 'Kuruş Pay Deneme', satis_fiyati: 50.55 })).data;
    await admin.post(`/api/ilaclar/${id}/stok`, { tip: 'giris', adet: 2 });
    const kurum = (await admin.post('/api/ozel-sigorta/kurumlar', { ad: 'Kuruş Pay Sigorta' })).data;
    const cek = (await admin.post('/api/hediye-cekleri', { tutar: 50.55, odeme_tipi: 'kredi_karti' })).data;
    const kasaOnce = (await admin.get('/api/kasa-kapanislari/ozet')).data;
    const satis = await admin.post('/api/satislar', {
      kalemler: [{ ilac_id: id, adet: 2 }], odeme_tipi: 'nakit',
      hediye_ceki_kodu: cek.kod, hediye_ceki_tutari: 50.55, sigorta_kurum_id: kurum.id, sigorta_tutari: 50.55
    });
    assert.equal(satis.status, 201, JSON.stringify(satis.data));
    const paylar = [];
    for (let i = 0; i < 2; i++) {
      const r = await admin.post('/api/iadeler', { satis_id: satis.data.id, kalemler: [{ satis_kalem_id: satis.data.kalemler[0].id, adet: 1 }] });
      assert.equal(r.status, 201, JSON.stringify(r.data));
      paylar.push([r.data.hediye_ceki_tutari, r.data.sigorta_tutari]);
      assert.equal(y2(r.data.hediye_ceki_tutari + r.data.sigorta_tutari), 50.55, 'iki pay iadeye eşittir');
      assert.deepEqual((await admin.get('/api/kasa-kapanislari/ozet')).data.nakit, kasaOnce.nakit, 'kasadaki nakit değişmez');
    }
    assert.equal(y2(paylar[0][0] + paylar[1][0]), 50.55, 'çeke tamamı döner');
    assert.equal(y2(paylar[0][1] + paylar[1][1]), 50.55, 'kurum alacağı tamamen kapanır');
  } finally {
    await s.kapat();
  }
});

// ---- Odeme vadesi: tahsilat okuma aninda en eski satistan baslayarak dagitilir ----
const { db } = require('../server/db');

const kurumEkle = (ad, vade, sube = 1) => Number(db.prepare('INSERT INTO sigorta_kurumlari (sube_id, ad, odeme_vadesi_gun) VALUES (?, ?, ?)').run(sube, ad, vade).lastInsertRowid);
const eskiSatis = (kurum, kacGunOnce, tutar, sube = 1) => Number(db.prepare(
  "INSERT INTO satislar (sube_id, ara_toplam, toplam_tutar, odeme_tipi, tarih, sigorta_kurum_id, sigorta_tutari, sigorta_provizyon) VALUES (?, ?, ?, 'nakit', ?, ?, ?, ?)"
).run(sube, tutar, tutar, `${yerelGun(-kacGunOnce)} 09:00:00`, kurum, tutar, `P${kacGunOnce}`).lastInsertRowid);
// Onceki (vadesiz) alacak hesabi: kurum payi - iade - tahsilat
const eskiAlacak = (kurum) => y2(
  db.prepare('SELECT COALESCE(SUM(sigorta_tutari), 0) AS t FROM satislar WHERE sigorta_kurum_id = ? AND iptal_tarihi IS NULL').get(kurum).t
  - db.prepare('SELECT COALESCE(SUM(i.sigorta_tutari), 0) AS t FROM iadeler i JOIN satislar s ON s.id = i.satis_id WHERE s.sigorta_kurum_id = ? AND i.satis_iptali = 0').get(kurum).t
  - db.prepare('SELECT COALESCE(SUM(tutar), 0) AS t FROM sigorta_tahsilatlari WHERE kurum_id = ?').get(kurum).t
);
const dilimToplami = (y) => y2(y.gelmemis + y.g1_30 + y.g31_60 + y.g61_90 + y.g90);

test('ozel sigorta vadesi: tahsilat en eskiden dagitilir, yaslandirma sinirlari, vadesiz kurum, sube siniri', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const oku = async (id) => (await admin.get('/api/ozel-sigorta')).data.kurumlar.find((k) => k.id === id);
    const dokum = async (id) => (await admin.get(`/api/ozel-sigorta/kurumlar/${id}/satislar`)).data.satislar;
    const tahsil = (id, tutar) => admin.post(`/api/ozel-sigorta/kurumlar/${id}/tahsilat`, { tutar });
    const A = kurumEkle('Vadeli Kurum', 30);
    // gecikme: 91, 90, 61, 60, 31, 30, 1, 0 gun ve vadesi gelmemis
    const gunler = [121, 120, 91, 90, 61, 60, 31, 30, 0];
    const tutarlar = [100.1, 200.2, 30.3, 40.4, 50.5, 60.6, 70.7, 80.8, 90.9];
    // Ekleme sirasi tarih sirasindan farkli: dagitim satis tarihine gore yapilir
    for (let i = gunler.length - 1; i >= 0; i--) eskiSatis(A, gunler[i], tutarlar[i]);
    let k = await oku(A);
    assert.deepEqual(k.yaslandirma, { gelmemis: 171.7, g1_30: 131.3, g31_60: 90.9, g61_90: 230.5, g90: 100.1 });
    assert.equal(k.geciken, 552.8);
    assert.equal(k.alacak, eskiAlacak(A));
    assert.equal(dilimToplami(k.yaslandirma), k.alacak);
    assert.deepEqual([k.en_eski.gun, k.en_eski.vade_tarihi, k.en_eski.provizyon, k.en_eski.kalan], [yerelGun(-121), yerelGun(-91), 'P121', 100.1]);

    assert.equal((await tahsil(A, 150.15)).status, 201);
    k = await oku(A);
    assert.deepEqual([k.yaslandirma.g90, k.yaslandirma.g61_90, k.geciken, k.alacak], [0, 180.45, 402.65, eskiAlacak(A)]);
    assert.deepEqual([k.en_eski.gun, k.en_eski.kalan], [yerelGun(-120), 150.15]);
    const satirlar = await dokum(A);
    assert.deepEqual(satirlar.slice(0, 3).map((r) => [r.provizyon, r.durum, r.vade_tarihi]), [
      ['P121', 'odendi', yerelGun(-91)], ['P120', 'kismen', yerelGun(-90)], ['P91', 'acik', yerelGun(-61)]
    ]);
    // Tarih suzgeci dagitimi degistirmez
    const suzulu = (await admin.get(`/api/ozel-sigorta/kurumlar/${A}/satislar?bas=${yerelGun(-120)}&bit=${yerelGun(-120)}`)).data.satislar;
    assert.deepEqual(suzulu.map((r) => r.durum), ['kismen']);
    const csv = await (await fetch(`${s.base}/api/ozel-sigorta/kurumlar/${A}/satislar?format=csv`, { headers: { cookie: admin.cerez() } })).text();
    assert.match(csv, /;Net;Vade Tarihi;Durum\r\n/);
    assert.match(csv, new RegExp(`;P121;[^\r\n]*;${yerelGun(-91)};Ödendi\r\n`));
    assert.match(csv, new RegExp(`;P120;[^\r\n]*;${yerelGun(-90)};Kısmen\r\n`));
    assert.match(csv, new RegExp(`;P91;[^\r\n]*;${yerelGun(-61)};Açık\r\n`));

    // Alacaktan fazla tahsilat: alacak eski toplamla ayni (eksi), fazlasi ayrica gorunur
    assert.equal((await tahsil(A, 600)).status, 201);
    k = await oku(A);
    assert.equal(k.alacak, eskiAlacak(A));
    assert.equal(k.fazla_odeme, y2(-k.alacak));
    assert.deepEqual([k.geciken, dilimToplami(k.yaslandirma), k.en_eski], [0, 0, null]);

    // Vade girilmemis kurum: geciken ve yaslandirma yok; 0 gun gecerli bir vadedir
    const B = kurumEkle('Vadesiz Kurum', null);
    eskiSatis(B, 200, 25);
    k = await oku(B);
    assert.deepEqual([k.geciken, k.yaslandirma, k.alacak, k.en_eski.vade_tarihi, k.en_eski.kalan], [null, null, 25, null, 25]);
    assert.deepEqual((await dokum(B)).map((r) => [r.vade_tarihi, r.durum]), [[null, 'acik']]);
    const C = kurumEkle('Pesin Kurum', 0);
    eskiSatis(C, 0, 5);
    eskiSatis(C, 1, 7);
    k = await oku(C);
    assert.deepEqual([k.geciken, k.yaslandirma.gelmemis, k.yaslandirma.g1_30], [7, 5, 7]);

    // Baska subenin satisi ve tahsilati bu subeyi etkilemez
    const sube2 = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Vade ikinci')").run().lastInsertRowid);
    const D = kurumEkle('Vadesiz Kurum', 30, sube2);
    eskiSatis(D, 100, 999, sube2);
    db.prepare('INSERT INTO sigorta_tahsilatlari (sube_id, kurum_id, tutar, tarih) VALUES (?, ?, 1, ?)').run(sube2, D, yerelGun());
    assert.equal(await oku(D), undefined);
    assert.equal((await admin.get(`/api/ozel-sigorta/kurumlar/${D}/satislar`)).status, 404);
    assert.deepEqual([(await oku(B)).alacak, (await oku(B)).en_eski.kalan], [25, 25]);
    const liste = (await admin.get('/api/ozel-sigorta')).data;
    assert.equal(liste.toplam_alacak, y2(liste.kurumlar.reduce((t, x) => t + eskiAlacak(x.id), 0)));
  } finally {
    await s.kapat();
  }
});

test('ozel sigorta vadesi: kismi iade borcu azaltir, iptal edilen satis sayilmaz', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const kurum = (await admin.post('/api/ozel-sigorta/kurumlar', { ad: 'Iade Kurumu', odeme_vadesi_gun: 10 })).data;
    const sat = async (provizyon) => {
      const r = await admin.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 2 }], odeme_tipi: 'nakit', sigorta_kurum_id: kurum.id, sigorta_tutari: 20, sigorta_provizyon: provizyon });
      assert.ok(r.data.id, JSON.stringify(r.data));
      return r.data;
    };
    const ilk = await sat('IADE-1');
    const iptal = await sat('IPTAL-1');
    const detay = (await admin.get(`/api/iadeler/satis/${ilk.id}`)).data;
    const iade = (await admin.post('/api/iadeler', { satis_id: ilk.id, kalemler: [{ satis_kalem_id: detay.kalemler[0].id, adet: 1 }], stoga_al: true })).data;
    assert.equal(iade.sigorta_tutari, 10);
    const r = await admin.post(`/api/iadeler/iptal/${iptal.id}`, { neden: 'Yanlış satış' });
    assert.ok(r.status < 300, JSON.stringify(r.data));
    const oku = async () => (await admin.get('/api/ozel-sigorta')).data.kurumlar.find((k) => k.id === kurum.id);
    let k = await oku();
    assert.deepEqual([k.alacak, k.satis_adedi, k.en_eski.kalan, k.yaslandirma.gelmemis, k.geciken], [10, 1, 10, 10, 0]);
    assert.equal(k.alacak, eskiAlacak(kurum.id));
    assert.equal((await admin.post(`/api/ozel-sigorta/kurumlar/${kurum.id}/tahsilat`, { tutar: 10 })).status, 201);
    k = await oku();
    assert.deepEqual([k.alacak, k.en_eski, k.fazla_odeme], [0, null, 0]);
    const satirlar = (await admin.get(`/api/ozel-sigorta/kurumlar/${kurum.id}/satislar`)).data.satislar;
    assert.deepEqual(satirlar.map((x) => [x.provizyon, x.iade, x.durum]), [['IADE-1', 10, 'odendi']]);
  } finally {
    await s.kapat();
  }
});

test('ozel sigorta kurumu duzenlenir: gonderilmeyen alanlar kalir, bos vade silinir, yetki ve sube siniri', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const id = (await admin.post('/api/ozel-sigorta/kurumlar', { ad: 'Duzen Kurumu', vergi_no: '1234567890', odeme_vadesi_gun: 30, aktif: false })).data.id;
    const yol = `/api/ozel-sigorta/kurumlar/${id}`;
    const alanlar = (k) => [k.ad, k.vergi_no, k.odeme_vadesi_gun, k.aktif, k.sube_id];
    assert.deepEqual(alanlar((await admin.put(yol, { odeme_vadesi_gun: 45 })).data), ['Duzen Kurumu', '1234567890', 45, 0, 1]);
    assert.deepEqual(alanlar((await admin.put(yol, { ad: 'Duzen Yeni', sube_id: 99 })).data), ['Duzen Yeni', '1234567890', 45, 0, 1]);
    assert.deepEqual(alanlar((await admin.put(yol, { odeme_vadesi_gun: '' })).data), ['Duzen Yeni', '1234567890', null, 0, 1]);
    assert.equal((await admin.put(yol, { odeme_vadesi_gun: 400 })).status, 400);
    assert.equal((await kasiyer.put(yol, { odeme_vadesi_gun: 5 })).status, 403);
    const sube2 = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Duzen ikinci')").run().lastInsertRowid);
    const diger = kurumEkle('Duzen Diger Sube', 10, sube2);
    assert.equal((await admin.put(`/api/ozel-sigorta/kurumlar/${diger}`, { odeme_vadesi_gun: 5 })).status, 404);
    assert.equal(db.prepare('SELECT odeme_vadesi_gun AS v FROM sigorta_kurumlari WHERE id = ?').get(diger).v, 10);
  } finally {
    await s.kapat();
  }
});
