const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const gecici = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-fatura-stok-kdv-'));
process.env.ECZAM_FATURA_KLASORU = path.join(gecici, 'sayfalar');
process.env.ECZAM_FATURA_OZGUN_DIZINI = path.join(gecici, 'ozgun');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { satirMaliyeti, kurus, para } = require('../server/faturaMaliyet');

let s, e, ikinciSekme, sira = 0;
test.before(async () => {
  s = await sunucuBaslat();
  e = await girisliIstemci(s.base, 'eczaci');
  ikinciSekme = await girisliIstemci(s.base, 'eczaci');
  db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Sentetik Depo', '1234567890')").run();
});
test.after(async () => {
  await s?.kapat();
  fs.rmSync(gecici, { recursive: true, force: true });
});

function urun() {
  const no = ++sira;
  const govde = String(869900000000 + no);
  const kontrol = (10 - [...govde].reduce((t, n, i) => t + Number(n) * (i % 2 ? 3 : 1), 0) % 10) % 10;
  const barkod = govde + kontrol;
  const ad = `Sentetik Stok Ürünü ${no}`;
  const id = Number(db.prepare('INSERT INTO ilaclar(ad,barkod,alis_fiyati,satis_fiyati) VALUES (?,?,10,30)').run(ad, barkod).lastInsertRowid);
  return { id, ad, barkod, no: `SKD2026${String(no).padStart(9, '0')}` };
}

const stok = (id) => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id=? AND sube_id=1').get(id)?.stok ?? 0;
const detay = async (id) => (await e.get(`/api/faturalar/${id}`)).data;
const maliKayit = (id) => db.prepare('SELECT * FROM mal_kabul_kalemleri WHERE mal_kabul_id=? ORDER BY id').all(id);
function stokDogrula(u, adet, hareketler) {
  assert.equal(stok(u.id), adet);
  const partiler = db.prepare('SELECT COALESCE(SUM(miktar),0) AS adet FROM ilac_partileri WHERE ilac_id=? AND sube_id=1').get(u.id);
  assert.equal(partiler.adet, adet, 'parti toplamı stokla aynı');
  const kayitlar = db.prepare('SELECT tip,adet,sube_id FROM stok_hareketleri WHERE ilac_id=? ORDER BY id').all(u.id);
  assert.deepEqual(kayitlar.map((k) => [k.tip, k.adet, k.sube_id]), hareketler.map(([tip, n]) => [tip, n, 1]));
  assert.equal(db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id=? AND sube_id=2').get(u.id), undefined);
}

// Bütün belgeler bu dosyada üretilir; gerçek belge/eczane verisi okunmaz.
function xml(u, { adet = 10, mf = 2, fiyat = 20, iskonto = 10, net = 180, oran = 10, kdv = 18, toplam = 198, tip = 'SATIS', tarih = '2026-01-10' } = {}) {
  return `<Invoice><ID>${u.no}</ID><IssueDate>${tarih}</IssueDate><InvoiceTypeCode>${tip}</InvoiceTypeCode>
    <DocumentCurrencyCode>TRY</DocumentCurrencyCode>
    <AccountingSupplierParty><Party><PartyIdentification><ID schemeID="VKN">1234567890</ID></PartyIdentification>
      <PartyName><Name>Sentetik Stok Deposu</Name></PartyName></Party></AccountingSupplierParty>
    <TaxTotal><TaxAmount>${kdv}</TaxAmount></TaxTotal>
    <LegalMonetaryTotal><TaxExclusiveAmount>${net}</TaxExclusiveAmount><PayableAmount>${toplam}</PayableAmount></LegalMonetaryTotal>
    <InvoiceLine><ID>1</ID><InvoicedQuantity unitCode="C62">${adet}</InvoicedQuantity><Note>MF: ${mf}</Note>
      <LineExtensionAmount>${net}</LineExtensionAmount><Price><PriceAmount>${fiyat}</PriceAmount></Price>
      <AllowanceCharge><ChargeIndicator>false</ChargeIndicator><MultiplierFactorNumeric>${iskonto / 100}</MultiplierFactorNumeric></AllowanceCharge>
      <TaxTotal><TaxAmount>${kdv}</TaxAmount><TaxSubtotal><Percent>${oran}</Percent></TaxSubtotal></TaxTotal>
      <Item><Name>${u.ad}</Name><StandardItemIdentification><ID>${u.barkod}</ID></StandardItemIdentification>
        <ItemInstance><LotIdentification><LotNumberID>TEST-${u.id}</LotNumberID><ExpiryDate>2030-06-30</ExpiryDate></LotIdentification></ItemInstance>
      </Item></InvoiceLine></Invoice>`;
}

async function oku(u, secenek = {}, otomatik = false) {
  const r = await fetch(s.base + '/api/faturalar/xml', { method: 'POST',
    headers: { Cookie: e.cerez(), 'Content-Type': 'application/xml', 'X-Eczam-Otomatik-Stok': otomatik ? '1' : '0' }, body: xml(u, secenek) });
  const data = await r.json();
  assert.equal(r.status, 201, JSON.stringify(data));
  return data;
}

async function onay(id, ek = {}, istemci = e) {
  const f = await detay(id);
  const { data: kontrol } = await e.get(`/api/faturalar/${id}/kontrol`);
  return istemci.put(`/api/faturalar/${id}`, { revizyon: f.revizyon, onayla: true,
    kontrol_onay: kontrol.maddeler.filter((m) => m.sorun).map((m) => m.kod), ...ek });
}

async function kabulGovdesi(id, ek = {}) {
  const r = await e.get(`/api/faturalar/${id}/mal-kabul-onizleme`);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return { fatura_id: id, kalemler: r.data.satirlar.map((k) => ({
    fatura_kalem_id: k.fatura_kalem_id, ilac_id: k.ilac_id, adet: k.adet, mf: k.mf,
    alis_fiyati: k.birim_fiyat_kdv_dahil, parti_no: k.parti_no, skt: k.skt
  })), ...ek };
}

for (const [oran, kdv, toplam, dahil] of [[1, 1.8, 181.8, 15.15], [10, 18, 198, 16.5], [20, 36, 216, 18]]) {
  for (const otomatik of [false, true]) {
    test(`XML → ${otomatik ? 'otomatik' : 'onay ve elle'} mal kabul: %${oran} KDV, iskonto ve 10+2 MF`, async () => {
      const u = urun();
      if (otomatik) db.prepare('UPDATE ilaclar SET alis_fiyati=0 WHERE id=?').run(u.id);
      // Otomatik giriş aynı depo, gün ve tutardaki başka faturada durur; her oranın günü ayrı
      const r = await oku(u, { oran, kdv, toplam, ...(otomatik ? { tarih: `2026-02-0${1 + oran / 10 | 0}` } : {}) }, otomatik);
      let kabulId = r.mal_kabul_id;
      if (!otomatik) {
        stokDogrula(u, 0, []);
        const govde = await kabulGovdesi(r.id);
        assert.equal((await e.post('/api/mal-kabul', govde)).data.kod, 'fatura_onaysiz');
        const psf = await e.put(`/api/faturalar/${r.id}`, { kalemler: (await detay(r.id)).kalemler.map((k) => ({ ...k, psf: 99 })) });
        assert.equal(psf.status, 200);
        assert.equal((await onay(r.id)).status, 200);
        const kabul = await e.post('/api/mal-kabul', govde);
        assert.equal(kabul.status, 201, JSON.stringify(kabul.data));
        kabulId = kabul.data.id;
        assert.equal(kabul.data.fiyat_onerileri[0].yeni_alis, dahil);
      }
      assert.ok(kabulId, JSON.stringify(r));
      const f = await detay(r.id);
      const kayit = db.prepare('SELECT * FROM fatura_kalemleri WHERE fatura_id=?').get(r.id);
      // Kaydedilen matrah, vergi ve MF'den iki maliyet de yeniden üretilebilmeli.
      const m = satirMaliyeti(kayit);
      assert.deepEqual([kayit.miktar, kayit.mf, kayit.iskonto_orani, kayit.tutar, kayit.kdv_tutari], [10, 2, 10, 180, kdv]);
      assert.deepEqual([m.birim_maliyet_haric, m.birim_maliyet_dahil], [15, dahil]);
      assert.deepEqual([f.kalemler[0].maliyet.birim_maliyet_haric, f.kalemler[0].maliyet.birim_maliyet_dahil], [15, dahil]);
      assert.equal(kurus(f.kdv_haric) + kurus(f.kdv), kurus(f.toplam));
      const [k] = maliKayit(kabulId);
      assert.deepEqual([k.adet, k.mf, k.birim_maliyet, k.fatura_kalem_id, k.parti_no, k.skt], [10, 2, dahil, kayit.id, `TEST-${u.id}`, '2030-06-30']);
      const parti = db.prepare('SELECT * FROM ilac_partileri WHERE id=?').get(k.parti_id);
      assert.deepEqual([parti.miktar, parti.giris_miktari, parti.parti_no, parti.skt], [12, 12, k.parti_no, k.skt]);
      const ilac = db.prepare('SELECT alis_fiyati,satis_fiyati FROM ilaclar WHERE id=?').get(u.id);
      assert.deepEqual([ilac.alis_fiyati, ilac.satis_fiyati], [otomatik ? 0 : dahil, 30], 'otomatik alış fiyatını değiştirmez; PSF satışa kendiliğinden uygulanmaz');
      stokDogrula(u, 12, [['giris', 12]]);
    });
  }
}

test('kuruş sınırı: 6,03 TL / (3+3) = 1,01 TL; alış ve öneri aynı yuvarlanır', async () => {
  const u = urun();
  const r = await oku(u, { adet: 3, mf: 3, fiyat: '1.82666667', iskonto: 0, net: 5.48, kdv: 0.55, toplam: 6.03 });
  assert.equal((await onay(r.id)).status, 200);
  const kabul = await e.post('/api/mal-kabul', await kabulGovdesi(r.id, { alis_dususu_onay: true }));
  assert.equal(kabul.status, 201, JSON.stringify(kabul.data));
  assert.equal(maliKayit(kabul.data.id)[0].birim_maliyet, 1.01);
  assert.equal(kabul.data.fiyat_onerileri[0].yeni_alis, 1.01);
  assert.equal(db.prepare('SELECT alis_fiyati FROM ilaclar WHERE id=?').get(u.id).alis_fiyati, 1.01);
  assert.equal(kabul.data.toplam_tutar, 6.03);
  assert.deepEqual([para(kurus((await detay(r.id)).kalemler[0].maliyet.birim_maliyet_haric)), para(kurus((await detay(r.id)).kalemler[0].maliyet.birim_maliyet_dahil))], [0.91, 1.01]);
  stokDogrula(u, 6, [['giris', 6]]);
});

test('iki sekme, eski revizyon, tekrar onay/okuma ve mükerrer XML stoğu çoğaltmaz; geri alma ve iptal tam bir kez', async () => {
  const u = urun();
  const r = await oku(u);
  const f = await detay(r.id);
  assert.equal((await e.put(`/api/faturalar/${r.id}`, { revizyon: f.revizyon, notlar: 'Sentetik düzeltme' })).status, 200);
  const eski = await onay(r.id, { revizyon: f.revizyon, otomatik_stok: true });
  assert.equal(eski.status, 409);
  assert.equal(eski.data.kod, 'revizyon_cakismasi');
  stokDogrula(u, 0, []);
  assert.equal((await onay(r.id)).status, 200);
  const govde = await kabulGovdesi(r.id);
  const cevaplar = await Promise.all([e.post('/api/mal-kabul', govde), ikinciSekme.post('/api/mal-kabul', govde)]);
  assert.deepEqual(cevaplar.map((c) => c.status).sort(), [201, 409]);
  const son = await detay(r.id);
  assert.equal((await onay(r.id, { otomatik_stok: true })).status, 409);
  assert.equal((await e.post(`/api/faturalar/${r.id}/yerel-oku`, { revizyon: son.revizyon, metin: 'SENTETİK FATURA', otomatik_stok: true })).status, 409);
  const mukerrer = await fetch(s.base + '/api/faturalar/xml', { method: 'POST', headers: {
    Cookie: e.cerez(), 'Content-Type': 'application/xml', 'X-Eczam-Otomatik-Stok': '1'
  }, body: xml(u).replace('<Invoice>', '<Invoice>\n') });
  assert.equal(mukerrer.status, 409, JSON.stringify(await mukerrer.json()));
  stokDogrula(u, 12, [['giris', 12]]);
  assert.equal((await e.post(`/api/faturalar/${r.id}/iptal`, { revizyon: son.revizyon, gerekce: 'Sentetik iptal denemesi' })).status, 409);
  const geri = await e.post(`/api/faturalar/${r.id}/stok-girisini-geri-al`, { revizyon: son.revizyon, gerekce: 'Sentetik geri alma' });
  assert.equal(geri.status, 200, JSON.stringify(geri.data));
  assert.equal(geri.data.geri_alinan_adet, 12);
  assert.equal((await e.post(`/api/faturalar/${r.id}/stok-girisini-geri-al`, { gerekce: 'Sentetik tekrar' })).status, 409);
  stokDogrula(u, 0, [['giris', 12], ['cikis', 12]]);
  assert.equal((await e.post(`/api/faturalar/${r.id}/iptal`, { revizyon: geri.data.revizyon, gerekce: 'Sentetik iptal' })).status, 200);
  assert.equal((await e.post('/api/mal-kabul', govde)).status, 409);
  assert.equal((await e.post(`/api/faturalar/${r.id}/iptal`, { gerekce: 'Sentetik tekrar' })).status, 409);
  stokDogrula(u, 0, [['giris', 12], ['cikis', 12]]);
});

test('iki sekmenin eşzamanlı otomatik onayından yalnız biri stok yazar', async () => {
  const u = urun();
  const r = await oku(u);
  const f = await detay(r.id);
  const { data: k } = await e.get(`/api/faturalar/${r.id}/kontrol`);
  const b = { onayla: true, otomatik_stok: true, revizyon: f.revizyon, kontrol_onay: k.maddeler.filter((m) => m.sorun).map((m) => m.kod) };
  const cevaplar = await Promise.all([e.put(`/api/faturalar/${r.id}`, b), ikinciSekme.put(`/api/faturalar/${r.id}`, b)]);
  assert.deepEqual(cevaplar.map((c) => c.status).sort(), [200, 409]);
  stokDogrula(u, 12, [['giris', 12]]);
});

for (const tur of ['iade', 'fiyat_farki', 'hizmet', 'irsaliye', 'genel_gider']) {
  test(`${tur}: onay, otomatik aktarım ve doğrudan mal kabul stok eklemez`, async () => {
    const u = urun();
    const r = await oku(u, tur === 'iade' ? { tip: 'IADE' } : {});
    const degistir = await e.put(`/api/faturalar/${r.id}`, { belge_turu: tur });
    assert.equal(degistir.status, 200, JSON.stringify(degistir.data));
    const onayli = await onay(r.id, { otomatik_stok: true });
    assert.equal(onayli.status, 200, JSON.stringify(onayli.data));
    assert.ok(onayli.data.stok_bekleme_nedeni);
    assert.equal((await e.get(`/api/faturalar/${r.id}/mal-kabul-onizleme`)).status, 409);
    const kabul = await e.post('/api/mal-kabul', { fatura_id: r.id, kalemler: [{ ilac_id: u.id, adet: 10, mf: 2, alis_fiyati: 19.8 }] });
    assert.equal(kabul.status, 409, JSON.stringify(kabul.data));
    stokDogrula(u, 0, []);
  });
}

test('başlıkta matrah + KDV ile toplam arasındaki iki kuruş fark stoğa aktarılmaz', async () => {
  const u = urun();
  db.prepare('UPDATE ilaclar SET alis_fiyati=0 WHERE id=?').run(u.id);
  const r = await oku(u, { toplam: 198.02 }, true);
  assert.ok(r.stok_bekleme_nedeni, JSON.stringify(r));
  stokDogrula(u, 0, []);
  assert.equal((await onay(r.id)).status, 200);
  const kabul = await e.post('/api/mal-kabul', await kabulGovdesi(r.id));
  assert.equal(kabul.status, 409, JSON.stringify(kabul.data));
  stokDogrula(u, 0, []);
});

test('başlıktaki bir kuruş yuvarlama payı korunur', async () => {
  const u = urun();
  db.prepare('UPDATE ilaclar SET alis_fiyati=0 WHERE id=?').run(u.id);
  const r = await oku(u, { toplam: 198.01 }, true);
  const onayli = await onay(r.id, { otomatik_stok: true });
  assert.equal(onayli.status, 200);
  assert.ok(onayli.data.mal_kabul_id, JSON.stringify(onayli.data));
  assert.equal(db.prepare('SELECT toplam_tutar FROM mal_kabulleri WHERE id=?').get(onayli.data.mal_kabul_id).toplam_tutar, 198.01);
  stokDogrula(u, 12, [['giris', 12]]);
});

test('ücretli kutu ve MF ayrı teslim edilirse maliyet ağırlıklı kalır; aynı istek yeniden yazılmaz', async () => {
  const u = urun();
  const r = await oku(u, { adet: 3, mf: 3, fiyat: '1.82666667', iskonto: 0, net: 5.48, kdv: 0.55, toplam: 6.03 });
  assert.equal((await onay(r.id)).status, 200);
  const govde = await kabulGovdesi(r.id, { alis_dususu_onay: true });
  const ilk = { ...govde, teslim_istek_anahtari: 'a'.repeat(32), kalemler: [{ ...govde.kalemler[0], mf: 0 }] };
  const kabul = await e.post('/api/mal-kabul', ilk);
  assert.equal(kabul.status, 201, JSON.stringify(kabul.data));
  const tekrar = await ikinciSekme.post('/api/mal-kabul', ilk);
  assert.equal(tekrar.status, 200, JSON.stringify(tekrar.data));
  assert.equal(tekrar.data.id, kabul.data.id);
  assert.equal(tekrar.data.tekrar, true);
  stokDogrula(u, 3, [['giris', 3]]);
  const son = await e.post('/api/mal-kabul', { ...govde, teslim_istek_anahtari: 'b'.repeat(32), kalemler: [{ ...govde.kalemler[0], adet: 0, mf: 3, alis_fiyati: 0 }] });
  assert.equal(son.status, 201, JSON.stringify(son.data));
  assert.equal(db.prepare('SELECT alis_fiyati FROM ilaclar WHERE id=?').get(u.id).alis_fiyati, 1.01);
  assert.equal((await detay(r.id)).mal_kabul_id, son.data.id);
  stokDogrula(u, 6, [['giris', 3], ['giris', 3]]);
  const geri = await e.post(`/api/faturalar/${r.id}/stok-girisini-geri-al`, { gerekce: 'Sentetik kısmi teslim iptali' });
  assert.equal(geri.status, 200, JSON.stringify(geri.data));
  assert.equal(geri.data.geri_alinan_adet, 6);
  assert.equal(geri.data.mal_kabul_ids.length, 2);
  stokDogrula(u, 0, [['giris', 3], ['giris', 3], ['cikis', 3], ['cikis', 3]]);
});

test('satır toplamı ve etkin maliyet yarım kuruşta aynı kuralla hesaplanır', async () => {
  const u = urun();
  const kabul = await e.post('/api/mal-kabul', { alis_dususu_onay: true, kalemler: [{ ilac_id: u.id, adet: 1, alis_fiyati: 1.005 }] });
  assert.equal(kabul.status, 201, JSON.stringify(kabul.data));
  assert.equal(kabul.data.toplam_tutar, 1.01);
  assert.equal(maliKayit(kabul.data.id)[0].birim_maliyet, 1.01);
  assert.equal(db.prepare('SELECT alis_fiyati FROM ilaclar WHERE id=?').get(u.id).alis_fiyati, 1.01);
  stokDogrula(u, 1, [['giris', 1]]);
});

test('ikinci satırda yazma hatası stok, parti, hareket ve fiyat değişikliklerini birlikte geri alır', async () => {
  const u = urun(), v = urun();
  const r = await oku(u);
  const f = await detay(r.id);
  const ilk = f.kalemler[0];
  const duzenle = await e.put(`/api/faturalar/${r.id}`, {
    kdv_haric: 360, kdv: 36, toplam: 396,
    kalemler: [ilk, { ...ilk, id: undefined, ilac_id: v.id, barkod: v.barkod, urun_adi: v.ad, parti_no: `TEST-${v.id}` }]
  });
  assert.equal(duzenle.status, 200, JSON.stringify(duzenle.data));
  assert.equal((await onay(r.id)).status, 200);
  const govde = await kabulGovdesi(r.id);
  db.exec(`CREATE TEMP TRIGGER sentetik_stok_kdv_hatasi BEFORE INSERT ON mal_kabul_kalemleri
    WHEN NEW.ilac_id = ${v.id} BEGIN SELECT RAISE(ABORT, 'sentetik'); END`);
  try {
    assert.equal((await e.post('/api/mal-kabul', govde)).status, 500);
    for (const x of [u, v]) {
      stokDogrula(x, 0, []);
      assert.equal(db.prepare('SELECT alis_fiyati FROM ilaclar WHERE id=?').get(x.id).alis_fiyati, 10);
    }
    assert.equal((await detay(r.id)).mal_kabul_id, null);
    assert.equal(db.prepare('SELECT COUNT(*) AS adet FROM mal_kabulleri WHERE fatura_id=?').get(r.id).adet, 0);
  } finally {
    db.exec('DROP TRIGGER sentetik_stok_kdv_hatasi');
  }
  assert.equal((await e.post('/api/mal-kabul', govde)).status, 201);
  for (const x of [u, v]) stokDogrula(x, 12, [['giris', 12]]);
});

test('yerel OCR okuması, tekrar istek ve yeniden okuma 10+2 MF stoğunu bir kez yazar', async () => {
  const u = urun();
  db.prepare('UPDATE ilaclar SET alis_fiyati=0 WHERE id=?').run(u.id);
  const jpg = Buffer.concat([Buffer.from([255, 216, 255, 224]), Buffer.alloc(300, 27), Buffer.from([255, 217])]);
  const b = { otomatik_stok: true, okuma: 'yerel', sayfalar: ['data:image/jpeg;base64,' + jpg.toString('base64')],
    ocr_metin: `SENTETİK STOK DEPOSU
VKN: 1234567890
Fatura No: ${u.no}
Fatura Tarihi: 10.01.2026
1 ${u.ad.toLocaleUpperCase('tr-TR')} ${u.barkod} 10+2 KUTU 20,00 %10 %10 18,00 180,00 LOT: TEST-${u.id} SKT: 2030-06-30
Mal Hizmet Toplam Tutarı: 200,00 TL
Toplam İskonto: 20,00 TL
KDV Hariç Toplam: 180,00 TL
Hesaplanan KDV: 18,00 TL
Genel Toplam: 198,00 TL` };
  const baslik = { 'Idempotency-Key': 'sentetik-stok-kdv-ocr' };
  const r = await e.post('/api/faturalar', b, baslik);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.deepEqual((await ikinciSekme.post('/api/faturalar', b, baslik)).data, r.data);
  const onayli = await onay(r.data.id, { otomatik_stok: true });
  assert.equal(onayli.status, 200, JSON.stringify(onayli.data));
  assert.equal(onayli.data.stok_adedi, 12, JSON.stringify(onayli.data));
  assert.equal((await e.post('/api/faturalar', b)).status, 409);
  assert.equal((await e.post(`/api/faturalar/${r.data.id}/yerel-oku`, { metin: b.ocr_metin, otomatik_stok: true, revizyon: r.data.revizyon })).status, 409);
  const m = (await detay(r.data.id)).kalemler[0].maliyet;
  assert.deepEqual([m.birim_maliyet_haric, m.birim_maliyet_dahil], [15, 16.5]);
  stokDogrula(u, 12, [['giris', 12]]);
});

test('iskontolu OCR başlığında açık net matrah, brüt mal/hizmet toplamına üstün gelir', () => {
  const { metindenFaturaCoz } = require('../server/faturaMetinCoz');
  for (const satirlar of [
    ['Mal Hizmet Toplam Tutarı: 200,00 TL', 'Toplam İskonto: 29,00 TL', 'KDV Hariç Toplam: 171,00 TL'],
    ['KDV Hariç Toplam: 171,00 TL', 'Toplam İskonto: 29,00 TL', 'Mal Hizmet Toplam Tutarı: 200,00 TL']
  ]) {
    const f = metindenFaturaCoz(`SENTETİK STOK DEPOSU
Fatura No: SKD2026999999999
Fatura Tarihi: 10.01.2026
Sıra Ürün Adı Miktar Birim Birim Fiyat İsk% KDV% KDV Tutarı Tutar
1 SENTETİK BEZ 2 KUTU 100,00 İSK %10+%5 KDV %10 17,10 171,00
${satirlar.join('\n')}
Hesaplanan KDV: 17,10 TL
Ödenecek Tutar: 188,10 TL`);
    assert.deepEqual([f.baslik.mal_hizmet_toplam, f.baslik.iskonto, f.baslik.kdv_haric, f.baslik.kdv, f.baslik.toplam], [200, 29, 171, 17.1, 188.1]);
    assert.equal(kurus(f.baslik.kdv_haric) + kurus(f.baslik.kdv), kurus(f.baslik.toplam));
  }
});

test('alış güncelleme seçimi ve satış önerisini açıkça uygulama mevcut kuralları korur', async () => {
  const u = urun();
  const r = await oku(u);
  assert.equal((await onay(r.id)).status, 200);
  const kabul = await e.post('/api/mal-kabul', await kabulGovdesi(r.id, { alis_fiyati_guncelle: false }));
  assert.equal(kabul.status, 201, JSON.stringify(kabul.data));
  const [oneri] = kabul.data.fiyat_onerileri;
  assert.deepEqual([oneri.eski_alis, oneri.yeni_alis, oneri.onerilen_satis], [10, 16.5, 49.5]);
  const fiyatlar = () => db.prepare('SELECT alis_fiyati,satis_fiyati FROM ilaclar WHERE id=?').get(u.id);
  assert.deepEqual([fiyatlar().alis_fiyati, fiyatlar().satis_fiyati], [10, 30]);
  const uygula = await e.post('/api/mal-kabul/satis-fiyatlari', { fiyatlar: [{ ilac_id: u.id, satis_fiyati: oneri.onerilen_satis }] });
  assert.equal(uygula.status, 200, JSON.stringify(uygula.data));
  assert.equal(uygula.data.guncellenen, 1);
  assert.deepEqual([fiyatlar().alis_fiyati, fiyatlar().satis_fiyati], [10, 49.5]);
  const gecmis = db.prepare('SELECT eski_fiyat,yeni_fiyat FROM fiyat_gecmisi WHERE ilac_id=?').all(u.id);
  assert.deepEqual(gecmis.map((k) => [k.eski_fiyat, k.yeni_fiyat]), [[30, 49.5]]);
  stokDogrula(u, 12, [['giris', 12]]);
});
