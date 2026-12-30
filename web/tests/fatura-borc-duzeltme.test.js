// Fatura → stok → borç zinciri düzeltmeleri. Yalnızca sentetik veri.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

const KLASOR = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-borc-duzeltme-'));
process.env.ECZAM_FATURA_KLASORU = KLASOR;
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');

let s, e, a, b, T, T2, n = 0;
test.before(async () => {
  s = await sunucuBaslat();
  e = await girisliIstemci(s.base, 'eczaci');
  const urun = (ad, barkod) => Number(db.prepare('INSERT INTO ilaclar (ad, barkod, satis_fiyati, alis_fiyati) VALUES (?, ?, 200, 50)').run(ad, barkod).lastInsertRowid);
  a = urun('Sentetik A 20 Tablet', '8690000990017');
  b = urun('Sentetik B 20 Tablet', '8690000990024');
  const ted = (ad, vkn) => Number(db.prepare('INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES (?, ?)').run(ad, vkn).lastInsertRowid);
  T = ted('Sentetik Borç Deposu', '1112223330');
  T2 = ted('Sentetik İkinci Depo', '4445556660');
});
test.after(async () => { await s.kapat(); fs.rmSync(KLASOR, { recursive: true, force: true }); });

function ek(o = {}, kalemler = [{ m: 10, f: 100, t: 1000 }]) {
  n++;
  const f = { no: `BRC${n}`, tarih: yerelGun(), toplam: 1000, tur: 'alis', durum: 'onaylandi', sekil: 'vadeli', vkn: '1112223330', ad: 'Sentetik Borç Deposu', ...o };
  const id = Number(db.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, toplam, belge_tipi, belge_turu, para_birimi, odeme_sekli, vade_tarihi)
    VALUES (1, 'elle', ?, ?, ?, ?, ?, ?, ?, ?, 'TRY', ?, '2027-12-31')`).run(f.durum, f.ad, f.vkn, f.no, f.tarih, f.toplam, ['iade', 'fiyat_farki'].includes(f.tur) ? f.tur : 'alis', f.tur, f.sekil).lastInsertRowid);
  const ids = kalemler.map((k, i) => Number(db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, mf, birim, birim_fiyat, kdv_orani, kdv_tutari, tutar, ilac_id)
    VALUES (?, ?, 'Sentetik', ?, ?, 'KUTU', ?, 0, 0, ?, ?)`).run(id, i + 1, k.m, k.mf || 0, k.f, k.t, k.ilac || a).lastInsertRowid));
  return { id, ids, no: f.no };
}
const al = (f, adet, x = {}) => e.post('/api/mal-kabul', { fatura_id: f.id, tedarikci_id: T, faturasiz_kabul_onay: true, teslim_istek_anahtari: randomBytes(16).toString('hex'),
  kalemler: [{ ilac_id: x.ilac || a, adet, mf: x.mf || 0, alis_fiyati: x.fiyat ?? 100, fatura_kalem_id: f.ids[0] }], ...x.govde });
const sekil = (f, odeme_sekli, vade_tarihi) => e.put(`/api/faturalar/${f.id}/odeme-sekli`, { odeme_sekli, ...(vade_tarihi ? { vade_tarihi } : {}) });
const borclar = (f) => db.prepare(`SELECT h.* FROM tedarikci_hareketleri h WHERE h.belge_no = ? AND h.tip = 'fatura' AND h.ters_hareket_id IS NULL
  AND NOT EXISTS (SELECT 1 FROM tedarikci_hareketleri r WHERE r.ters_hareket_id = h.id) ORDER BY h.id`).all(f.no);
const borc = (f) => borclar(f).reduce((t, h) => t + Math.round(h.tutar * 100), 0) / 100;
const cari = async (id = T) => (await e.get(`/api/tedarikciler/${id}/cari`)).data;
const acik = async (f) => (await cari()).acik_faturalar.filter((x) => x.belge_no === f.no).map((x) => x.kalan);
const alis = (id = a) => db.prepare('SELECT alis_fiyati AS x FROM ilaclar WHERE id = ?').get(id).x;
const stok = (id = a) => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(id)?.stok ?? 0;
const tamam = (r, kod = 201) => { assert.equal(r.status, kod, JSON.stringify(r.data)); return r; };

test('A1: peşin faturada ilk teslimden sonra vadeliye geçince borç fatura toplamını aşmaz', async () => {
  const f = ek({ sekil: 'pesin' });
  tamam(await al(f, 4));
  tamam(await sekil(f, 'vadeli', '2027-01-15'), 200);
  tamam(await al(f, 3));
  tamam(await al(f, 3));
  assert.equal(borc(f), 1000);
  assert.deepEqual(await acik(f), [1000]);
});

test('A1: vadeli → peşin geçişinde ve üç teslimde borç da ödeme de fatura toplamı kadardır', async () => {
  const f = ek();
  const once = (await cari()).bakiye;
  tamam(await al(f, 4));
  tamam(await sekil(f, 'pesin'), 200);
  tamam(await al(f, 3));
  tamam(await al(f, 3));
  assert.equal(borc(f), 1000);
  assert.deepEqual(await acik(f), []);
  assert.equal((await cari()).bakiye, once);
});

test('A1: ortadaki teslim geri alınıp yeniden girilince kuruş ve mal fazlasıyla toplam tutar', async () => {
  const f = ek({ toplam: 100 }, [{ m: 3, mf: 1, f: 33.33, t: 100 }]);
  tamam(await al(f, 1, { mf: 1 }));
  const orta = tamam(await al(f, 1)).data.id;
  tamam(await al(f, 1));
  assert.equal(borc(f), 100);
  tamam(await e.post(`/api/mal-kabul/${orta}/geri-al`, { gerekce: 'yanlış parti' }), 200);
  tamam(await al(f, 1));
  assert.equal(borc(f), 100);

  const g = ek({ sekil: 'pesin' });
  tamam(await al(g, 4));
  tamam(await sekil(g, 'vadeli', '2027-01-15'), 200);
  const ara = tamam(await al(g, 3)).data.id;
  tamam(await al(g, 3));
  tamam(await e.post(`/api/mal-kabul/${ara}/geri-al`, { gerekce: 'yanlış parti' }), 200);
  tamam(await al(g, 3));
  assert.equal(borc(g), 1000);
});

test('A2: ödeme şekli ve vade değişimi parçalı teslimin bütün borçlarına uygulanır', async () => {
  const f = ek();
  tamam(await al(f, 4));
  tamam(await al(f, 6));
  tamam(await sekil(f, 'vadeli', '2027-02-15'), 200);
  assert.deepEqual(borclar(f).map((h) => h.vade_tarihi), ['2027-02-15', '2027-02-15']);
  tamam(await sekil(f, 'pesin'), 200);
  assert.deepEqual(await acik(f), []);
  tamam(await sekil(f, 'pesin'), 200);
  assert.equal(db.prepare("SELECT SUM(tutar) AS t FROM tedarikci_hareketleri WHERE belge_no = ? AND tip = 'odeme'").get(f.no).t, 1000, 'ikinci seçim yeniden ödeme yazmaz');
  tamam(await sekil(f, 'vadeli', '2027-02-15'), 200);
  assert.deepEqual(await acik(f), [400, 600]);
});

test('A2: elle ödenmiş teslim borcu peşine geçişte ikinci kez ödenmez', async () => {
  const f = ek();
  tamam(await al(f, 4));
  tamam(await al(f, 6));
  const once = (await cari()).bakiye;
  tamam(await e.post(`/api/tedarikciler/${T}/hareketler`, { tip: 'odeme', tutar: 600, belge_tarihi: yerelGun(), odeme_sekli: 'nakit', istek_anahtari: randomBytes(16).toString('hex'),
    tahsisler: [{ fatura_hareket_id: borclar(f)[1].id, tutar: 600 }] }));
  tamam(await sekil(f, 'pesin'), 200);
  assert.deepEqual(await acik(f), []);
  assert.equal((await cari()).bakiye, once - 1000);
});

test('A3: cari ters kayıttan sonra fatura yeniden cariye işlenir ve yeniden terslenebilir', async () => {
  const f = ek({ tur: 'hizmet', toplam: 120 });
  const [b1, b2] = [(await cari(T)).bakiye, (await cari(T2)).bakiye];
  const isle = (id) => e.post(`/api/faturalar/${f.id}/tedarikci-hesabina-isle`, { tedarikci_id: id });
  const ters = () => e.post(`/api/faturalar/${f.id}/ters-islem`, { gerekce: 'yanlış depo' });
  tamam(await isle(T));
  tamam(await ters());
  tamam(await isle(T2));
  assert.equal((await isle(T2)).status, 409, 'geçerli hareket varken ikinci kez işlenmez');
  assert.equal((await cari(T)).bakiye, b1);
  assert.equal((await cari(T2)).bakiye, b2 + 120);
  assert.equal(db.prepare('SELECT ters_islem_hareket_id AS t FROM faturalar WHERE id = ?').get(f.id).t, null);
  tamam(await ters());
  assert.equal((await ters()).status, 409);
  assert.equal((await cari(T2)).bakiye, b2);
  // Cari ekranından terslenen hareket de aynı yolu açar
  const h = tamam(await isle(T)).data.hareket_id;
  tamam(await e.post(`/api/muhasebe/hareket/${h}/ters-islem`, { gerekce: 'yanlış depo' }));
  tamam(await isle(T2));
  assert.equal((await cari(T)).bakiye, b1);
  assert.equal((await cari(T2)).bakiye, b2 + 120);
});

test('A3: terslenen fatura alışa çevrilince stoğa ve cariye bir kez girer', async () => {
  const f = ek({ tur: 'hizmet' });
  tamam(await e.post(`/api/faturalar/${f.id}/tedarikci-hesabina-isle`, { tedarikci_id: T }));
  tamam(await e.post(`/api/faturalar/${f.id}/ters-islem`, { gerekce: 'tür yanlış' }));
  tamam(await e.put(`/api/faturalar/${f.id}`, { belge_turu: 'alis', belge_tipi: 'alis', onayla: true, kontrol_onay: ['toplam', 'kdv', 'fiyat', 'katalog', 'mukerrer', 'benzer_fatura'] }), 200);
  const mk = tamam(await al(f, 10)).data.id;
  assert.equal(borc(f), 1000);
  const kayit = db.prepare('SELECT tedarikci_hareket_id AS h, ters_islem_hareket_id AS t FROM faturalar WHERE id = ?').get(f.id);
  assert.equal(kayit.h, borclar(f)[0].id);
  assert.equal(kayit.t, null);
  assert.equal((await al(f, 10)).status, 409);
  tamam(await e.post(`/api/mal-kabul/${mk}/geri-al`, { gerekce: 'deneme' }), 200);
  assert.equal(borc(f), 0);
});

test('A4: aynı iade Depoya İade ve iade faturasından iki kez düşmez', async () => {
  tamam(await al(ek(), 10));
  const parti = db.prepare('SELECT id FROM ilac_partileri WHERE ilac_id = ? AND sube_id = 1 AND miktar >= 5 ORDER BY id DESC').get(a).id;
  const depoya = (belge_no, tedarikci_id = T) => e.post('/api/depo-iade', { tedarikci_id, belge_no, kalemler: [{ parti_id: parti, adet: 1, birim_maliyet: 100 }] });
  const fatura = (no) => ek({ tur: 'iade', toplam: 100, no }, [{ m: 1, f: 100, t: 100 }]);
  const isle = (f) => e.post(`/api/faturalar/${f.id}/tedarikci-hesabina-isle`, { tedarikci_id: T });
  const once = (await cari()).bakiye;
  tamam(await depoya('IAD-1'));
  const f1 = fatura('iad-1 ');
  let r = await isle(f1);
  assert.equal(r.status, 409, JSON.stringify(r.data));
  assert.equal(r.data.kod, 'iade_zaten_dusuldu');
  assert.match(r.data.error, /Depoya İade/);
  assert.equal((await cari()).bakiye, once - 100);

  // Ters sıra: önce iade faturası
  const f2 = fatura('IAD-2');
  const h2 = tamam(await isle(f2)).data.hareket_id;
  const s0 = stok();
  r = await depoya('IAD-2');
  assert.equal(r.status, 409, JSON.stringify(r.data));
  assert.equal(r.data.kod, 'iade_zaten_dusuldu');
  assert.equal(stok(), s0);
  assert.equal((await cari()).bakiye, once - 200);
  // Terslenen hareket engel değildir; farklı numara ve farklı depo serbesttir
  tamam(await e.post(`/api/faturalar/${f2.id}/ters-islem`, { gerekce: 'stoktan da düşecek' }));
  assert.ok(h2);
  tamam(await depoya('IAD-2'));
  tamam(await isle(fatura('IAD-3')));
  tamam(await depoya('IAD-3', T2));
  assert.equal((await cari()).bakiye, once - 300);
});

const xml = (no, ettn) => `<Invoice><ID>${no}</ID><UUID>${ettn}</UUID><IssueDate>${yerelGun(-5)}</IssueDate><InvoiceTypeCode>SATIS</InvoiceTypeCode><DocumentCurrencyCode>TRY</DocumentCurrencyCode><AccountingSupplierParty><Party><PartyIdentification><ID schemeID="VKN">1112223330</ID></PartyIdentification><PartyName><Name>Sentetik Borç Deposu</Name></PartyName></Party></AccountingSupplierParty><TaxTotal><TaxAmount>0.00</TaxAmount></TaxTotal><LegalMonetaryTotal><TaxExclusiveAmount>1000.00</TaxExclusiveAmount><PayableAmount>1000.00</PayableAmount></LegalMonetaryTotal><InvoiceLine><ID>1</ID><InvoicedQuantity unitCode="C62">10</InvoicedQuantity><LineExtensionAmount>1000.00</LineExtensionAmount><Item><Name>Sentetik A 20 Tablet</Name></Item><Price><PriceAmount>100.00</PriceAmount></Price></InvoiceLine></Invoice>`;
const yukle = async (govde) => {
  const r = await fetch(s.base + '/api/faturalar/xml', { method: 'POST', headers: { Cookie: e.cerez(), 'Content-Type': 'application/xml' }, body: govde });
  return { status: r.status, data: await r.json() };
};

test('A5: iptal edilen fatura yeniden yüklenince yeni kayıt açılır, iptal edilen aynen kalır', async () => {
  const belge = xml('BRC2026000000001', '11111111-2222-4333-8444-555555555555');
  const ilk = tamam(await yukle(belge)).data.id;
  assert.equal((await yukle(belge)).status, 409, 'geçerli faturanın kopyası hâlâ yakalanır');
  tamam(await e.post(`/api/faturalar/${ilk}/iptal`, { gerekce: 'yanlışlıkla girildi' }), 200);
  const satir = () => ({ ...db.prepare('SELECT * FROM faturalar WHERE id = ?').get(ilk) });
  const iptalli = satir();
  const yeni = tamam(await yukle(belge)).data.id;
  assert.notEqual(yeni, ilk);
  assert.deepEqual(satir(), iptalli);
  const r = await yukle(belge);
  assert.equal(r.status, 409);
  assert.equal(r.data.fatura_id, yeni, 'kopya yeni kayda bağlanır');
  assert.deepEqual(satir(), iptalli);
  const kontrol = (await e.get(`/api/faturalar/${yeni}/kontrol`)).data;
  assert.equal(kontrol.maddeler.find((m) => m.kod === 'mukerrer').sorun, false);
  assert.throws(() => db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, ettn) VALUES (1, 'xml', 'okundu', '11111111-2222-4333-8444-555555555555')").run(), /ETTN/);
});

test('A5: aynı özgün dosyada yalnız geçerli fatura mükerrer sayılır; depodan çekme iptali diriltmez', async () => {
  const belge = xml('BRC2026000000002', '21111111-2222-4333-8444-555555555555');
  const ilk = tamam(await yukle(belge)).data.id;
  const FB = require('../server/faturaBelge');
  const ozet = FB.ozet(Buffer.from(belge));
  assert.equal(FB.ayniOzgun(1, ozet).fatura_id, ilk);
  tamam(await e.post(`/api/faturalar/${ilk}/iptal`, { gerekce: 'yanlışlıkla girildi' }), 200);
  assert.equal(FB.ayniOzgun(1, ozet), undefined);
  const { xmlIceriAl } = require('../server/routes/faturalar');
  assert.equal(xmlIceriAl(Buffer.from(belge), { subeId: 1, kullaniciId: 1, depodan: true }).tekrar, true);
  tamam(await yukle(belge));
});

test('A7: stok girişi geri alınınca alış fiyatı eski hâline döner; sonradan değiştiyse dokunulmaz', async () => {
  const geriAl = (id) => e.post(`/api/mal-kabul/${id}/geri-al`, { gerekce: 'yanlış fiyat' });
  const yaz = (x) => db.prepare('UPDATE ilaclar SET alis_fiyati = ? WHERE id = ?').run(x, a);
  yaz(50);
  const f = ek();
  tamam(await al(f, 4));
  tamam(await al(f, 6));
  assert.equal(alis(), 100);
  let r = tamam(await e.post(`/api/faturalar/${f.id}/stok-girisini-geri-al`, { gerekce: 'yanlış fiyat' }), 200);
  assert.equal(alis(), 50);
  assert.deepEqual(r.data.uyarilar, []);

  // Fiyat elle değişmiş: dokunulmaz, uyarılır
  const g = tamam(await al(ek(), 10)).data.id;
  yaz(75);
  r = tamam(await geriAl(g), 200);
  assert.equal(alis(), 75);
  assert.match(r.data.uyarilar.join(), /Sentetik A.*alış fiyatı/);

  // Araya başka giriş girdi: önceki girişin geri alınması fiyatı bozmaz, zincir doğru değere iner
  yaz(50);
  const ilk = tamam(await al(ek(), 10)).data.id;
  const son = tamam(await al(ek(), 10)).data.id;
  r = tamam(await geriAl(ilk), 200);
  assert.equal(alis(), 100);
  assert.equal(r.data.uyarilar.length, 1);
  tamam(await geriAl(son), 200);
  assert.equal(alis(), 50);

  // Önceki fiyatı saklanmamış eski kayıt: bugünkü davranış
  const eski = tamam(await al(ek(), 10)).data.id;
  db.prepare('UPDATE mal_kabul_kalemleri SET onceki_alis_fiyati = NULL, yazilan_alis_fiyati = NULL WHERE mal_kabul_id = ?').run(eski);
  r = tamam(await geriAl(eski), 200);
  assert.equal(alis(), 100);
  assert.deepEqual(r.data.uyarilar, []);
});

test('A7: faturasız girişte aynı ürünün iki satırı da eski fiyata döner', async () => {
  db.prepare('UPDATE ilaclar SET alis_fiyati = 50 WHERE id = ?').run(b);
  const r = tamam(await e.post('/api/mal-kabul', { tedarikci_id: T, kalemler: [{ ilac_id: b, adet: 1, alis_fiyati: 80, parti_no: 'P1' }, { ilac_id: b, adet: 1, alis_fiyati: 90, parti_no: 'P2' }] }));
  assert.equal(alis(b), 90);
  tamam(await e.post(`/api/mal-kabul/${r.data.id}/geri-al`, { gerekce: 'yanlış fiyat' }), 200);
  assert.equal(alis(b), 50);
});

test('A12: faturasız gelmiş malın faturası stoğa alınırken uyarır, açık onay ister, otomatik girişi bekletir', async () => {
  const kalem = [{ m: 7, f: 20, t: 140, ilac: b }];
  const s0 = stok(b);
  const ilk = tamam(await e.post('/api/mal-kabul', { tedarikci_id: T, alis_dususu_onay: true, kalemler: [{ ilac_id: b, adet: 3, alis_fiyati: 20, parti_no: 'X' }, { ilac_id: b, adet: 4, alis_fiyati: 20, parti_no: 'Y' }] })).data.id;
  const f = ek({ toplam: 140 }, kalem);
  const oniz = tamam(await e.get(`/api/faturalar/${f.id}/mal-kabul-onizleme`), 200).data;
  assert.equal(oniz.faturasiz_kabul.id, ilk);
  assert.ok(oniz.uyarilar.some((u) => u.includes(`#${ilk}`) && u.includes(yerelGun().split('-').reverse().join('.'))), oniz.uyarilar.join());
  const gonder = (x) => al(f, 7, { ilac: b, fiyat: 20, govde: x });
  const r = await gonder({ faturasiz_kabul_onay: undefined });
  assert.equal(r.status, 409);
  assert.equal(r.data.kod, 'faturasiz_kabul_var');
  assert.equal(r.data.faturasiz_kabul, ilk);
  assert.equal(stok(b), s0 + 7);
  assert.equal(borc(f), 0);

  // Otomatik giriş sessizce ikinci kez yazmaz
  const g = ek({ toplam: 140, durum: 'okundu' }, kalem);
  const o = tamam(await e.put(`/api/faturalar/${g.id}`, { onayla: true, kontrol_onay: ['toplam', 'kdv', 'fiyat', 'katalog', 'mukerrer', 'benzer_fatura'], otomatik_stok: true }), 200);
  assert.match(o.data.stok_bekleme_nedeni || '', new RegExp(`#${ilk}`));
  assert.equal(stok(b), s0 + 7);

  tamam(await gonder({ faturasiz_kabul_onay: true }));
  assert.equal(stok(b), s0 + 14);
});

test('A12: farklı miktar, farklı depo, eski ya da geri alınmış giriş uyarı üretmez', async () => {
  const f = () => ek({ toplam: 100 }, [{ m: 5, f: 20, t: 100, ilac: b }]);
  const dene = async (hazirla, tedarikci_id = T, adet = 5) => {
    const id = tamam(await e.post('/api/mal-kabul', { tedarikci_id, alis_dususu_onay: true, kalemler: [{ ilac_id: b, adet, alis_fiyati: 20 }] })).data.id;
    if (hazirla) await hazirla(id);
    tamam(await al(f(), 5, { ilac: b, fiyat: 20, govde: { faturasiz_kabul_onay: undefined } }));
    db.prepare('DELETE FROM mal_kabul_kalemleri WHERE mal_kabul_id = ?').run(id);
  };
  await dene(null, T, 6);
  await dene(null, T2);
  await dene((id) => db.prepare("UPDATE mal_kabulleri SET tarih = datetime('now', '-90 days') WHERE id = ?").run(id));
  await dene(async (id) => tamam(await e.post(`/api/mal-kabul/${id}/geri-al`, { gerekce: 'yanlış' }), 200));
});

test('A5/A7: eski sürümün veritabanı açılışta yeni dizin ve sütunlara geçer', () => {
  const { execFileSync } = require('node:child_process');
  const { DatabaseSync } = require('node:sqlite');
  const { dbYolu, temizle } = require('./hiz-fiksturu').bosDiskDbOlustur('eczam-borc-sema-');
  const ac = () => execFileSync(process.execPath, ['--no-warnings=ExperimentalWarning', '-e', "require('./server/db').baseDb.close()"],
    { cwd: path.join(__dirname, '..'), env: { ...process.env, ECZANEM_DB_PATH: dbYolu } });
  const calistir = (is) => { const vt = new DatabaseSync(dbYolu); try { return is(vt); } finally { vt.close(); } };
  try {
    ac();
    calistir((vt) => vt.exec(`DROP INDEX uq_faturalar_sube_ettn; DROP TRIGGER trg_fatura_ettn_yeni; DROP TRIGGER trg_fatura_ettn_duzenle;
      ALTER TABLE mal_kabul_kalemleri DROP COLUMN onceki_alis_fiyati; ALTER TABLE mal_kabul_kalemleri DROP COLUMN yazilan_alis_fiyati;
      CREATE UNIQUE INDEX uq_faturalar_sube_ettn ON faturalar (sube_id, lower(trim(ettn))) WHERE trim(COALESCE(ettn, '')) <> '';
      CREATE TRIGGER trg_fatura_ettn_yeni BEFORE INSERT ON faturalar WHEN trim(COALESCE(NEW.ettn, '')) <> '' AND EXISTS (
        SELECT 1 FROM faturalar WHERE sube_id = NEW.sube_id AND lower(trim(ettn)) = lower(trim(NEW.ettn)))
        BEGIN SELECT RAISE(ABORT, 'Bu ETTN ile fatura daha önce alınmış'); END;
      INSERT INTO faturalar (sube_id, kaynak, durum, ettn, iptal_tarihi) VALUES (1, 'xml', 'bekliyor', 'abc', datetime('now'));
      PRAGMA user_version = 23;`));
    ac();
    calistir((vt) => {
      const yaz = () => vt.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, ettn) VALUES (1, 'xml', 'okundu', 'ABC')").run();
      yaz();
      assert.throws(yaz, /ETTN/);
      vt.prepare('SELECT onceki_alis_fiyati, yazilan_alis_fiyati FROM mal_kabul_kalemleri').all();
    });
  } finally { temizle(); }
});
