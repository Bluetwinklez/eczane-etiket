// Fatura ödeme şekli (peşin / vadeli / haftalık / belirsiz): saf tespit kuralları (sentetik metinler), vade hesabı,
// UBL ödeme bilgisi, peşin faturanın cariye çift hareketsiz işlenmesi, ödeme takvimi, süzgeçler, şube kapsamı, yetki ve göç.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');
process.env.ECZAM_FATURA_KLASORU = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-odeme-sekli-'));
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db, SEMA_SURUMU } = require('../server/db');
const { faturaCoz } = require('../server/eFatura');
const OS = require('../server/odemeSekli');
const OSS = require('../server/odemeSekliServis');
const { yerelGun } = require('../server/zaman');

const WEB_KOK = path.join(__dirname, '..');
const ORNEK = fs.readFileSync(path.join(__dirname, 'ornekler', 'e-fatura-ornek.xml'), 'utf8');
let sayac = 0;
// Örnek faturaya ödeme bölümü ekler; her çağrı ayrı ETTN, numara ve (istenirse) tarih alır
function xml(odeme = '', { tarih = null, vkn = null } = {}) {
  sayac += 1;
  let x = ORNEK.replace('<cbc:DocumentCurrencyCode>TRY</cbc:DocumentCurrencyCode>', `<cbc:DocumentCurrencyCode>TRY</cbc:DocumentCurrencyCode>${odeme}`)
    .replace('3f2b8c1e-5d6a-4e7f-9a0b-1c2d3e4f5a6b', `3f2b8c1e-5d6a-4e7f-9a0b-1c2d3e4f6${String(sayac).padStart(3, '0')}`)
    .replace('DEP2026000012345', `ODS20260000${String(sayac).padStart(5, '0')}`);
  if (tarih) x = x.replace('<cbc:IssueDate>2026-10-03</cbc:IssueDate>', `<cbc:IssueDate>${tarih}</cbc:IssueDate>`);
  if (vkn) x = x.replace('<cbc:ID schemeID="VKN">4560012345</cbc:ID>', `<cbc:ID schemeID="VKN">${vkn}</cbc:ID>`);
  return x;
}
const kod = (k) => `<cac:PaymentMeans><cbc:PaymentMeansCode>${k}</cbc:PaymentMeansCode></cac:PaymentMeans>`;

test('metin kuralları: peşin, vadeli, haftalık; Türkçe katlama ve tuzak cümleler', () => {
  const t = (m) => OS.metindenOdemeSekli(m);
  assert.equal(t('ÖDEME ŞEKLİ: NAKİT').odeme_sekli, 'pesin');
  assert.equal(t('ODEME SEKLI : NAKIT').odeme_sekli, 'pesin', 'OCR Türkçe harfleri kaçırsa da');
  assert.equal(t('Ödeme türü: Kredi Kartı').arac, 'kredi_karti');
  assert.equal(t('Tutar kredi kartı ile tahsil edilmiştir').odeme_sekli, 'pesin');
  assert.equal(t('PEŞİN').odeme_sekli, 'pesin');
  assert.equal(t('Peşin ödemede %2 iskonto uygulanır'), null, 'koşul cümlesi peşin değildir');
  assert.equal(t('Vadesinde ödenmeyen faturalara vade farkı uygulanır'), null);
  const v = t('Bu fatura 60 GÜN VADELİDİR');
  assert.deepEqual([v.odeme_sekli, v.gun], ['vadeli', 60]);
  assert.match(v.dayanak, /^Metinde '60 GÜN VADELİ/);
  assert.equal(t('Vade: 45 gün').gun, 45);
  assert.equal(t('Ödeme koşulu: Açık hesap').odeme_sekli, 'vadeli');
  assert.equal(t('0 gün vade').odeme_sekli, 'pesin');
  assert.equal(t('vade tarihi: 12.03.2027').vade, '2027-03-12');
  assert.equal(t('Ay sonu ödeme').ay_sonu, true);
  const h = t('HAFTALIK ÖDEME GÜNÜ: CUMA');
  assert.deepEqual([h.odeme_sekli, h.hafta_gunu], ['haftalik', 5]);
  assert.equal(t('Her hafta pazartesi ödenir').hafta_gunu, 1);
  assert.equal(t('her cumartesi günü ödeme').hafta_gunu, 6, 'cuma/cumartesi karışmaz');
  assert.equal(t(''), null);
  assert.equal(t(null), null);
});

test('depo fişi vadeleri: satır vadesi ve ortalama vade (OCR biçim kayıplarıyla)', () => {
  const t = (m) => OS.metindenOdemeSekli(m);
  const satir = t('URUN A 20 TB\nVade = 18.03.2027 | 2.494,05\nURUN B\nVade = 18.04.2027 | 1.000,00');
  assert.deepEqual([satir.odeme_sekli, satir.vade], ['vadeli', '2027-04-18'], 'en geç satır vadesi');
  assert.match(satir.dayanak, /2 satır/);
  assert.equal(t('Vade 18/03/2027 2.494,05').vade, '2027-03-18', "'=' ve '|' kaybolsa da");
  assert.equal(t('Vade=18 .03.2027|2.494,05').vade, '2027-03-18');
  const ort = t('Vade = 18.04.2027 | 10,00\nAra Toplam 3.494,05\nOrtalama Vade   18.03.2027\nGenel Toplam');
  assert.deepEqual([ort.odeme_sekli, ort.vade], ['vadeli', '2027-03-18'], 'ortalama vade satır vadesinden önce gelir');
  assert.equal(t('ORTALAMA VADE 18/03/2027').vade, '2027-03-18');
  assert.equal(t('Vade = 31.02.2027 | 5,00'), null, 'takvimde olmayan gün alınmaz');
  // Başlıktan okunan vade ilk satırın vadesi olsa da metindeki ortalama vade esas alınır
  const s = OS.odemeSekliBelirle({ metin: 'Vade = 01.03.2027 | 5,00\nOrtalama Vade 18.03.2027', tarih: '2027-01-10', belge_vadesi: '2027-03-01' });
  assert.deepEqual([s.odeme_sekli, s.kaynak, s.vade_tarihi], ['vadeli', 'ocr', '2027-03-18']);
});

test('vade hesabı: ay sonu, artık yıl, haftalık ödeme günü', () => {
  assert.equal(OS.gunEkle('2024-01-31', 30), '2024-03-01');
  assert.equal(OS.gunEkle('2023-01-31', 30), '2023-03-02');
  assert.equal(OS.gunEkle('2024-12-15', 30), '2025-01-14');
  assert.equal(OS.gunEkle('2024-02-30', 1), null);
  assert.equal(OS.aySonu('2024-02-10'), '2024-02-29');
  assert.equal(OS.aySonu('2023-02-10'), '2023-02-28');
  assert.equal(OS.aySonu('2025-12-01'), '2025-12-31');
  // 2025-01-01 Çarşamba
  assert.equal(OS.haftaGunu('2025-01-01'), 3);
  assert.equal(OS.haftalikVade('2025-01-01', 5), '2025-01-03');
  assert.equal(OS.haftalikVade('2025-01-03', 5), '2025-01-10', 'ödeme günü kesilen fatura sonraki haftaya');
  assert.equal(OS.haftalikVade('2024-02-26', 4), '2024-02-29', 'artık yıl şubatı');
  assert.equal(OS.haftalikVade('2025-01-01', null), '2025-01-08');
  assert.equal(OS.haftaBasi('2025-01-05'), '2024-12-30');
  assert.equal(OS.tedarikciVadesi('2025-01-01', { vade_gun: 45 }), '2025-02-15');
  assert.equal(OS.tedarikciVadesi('2025-01-01', { varsayilan_odeme_sekli: 'haftalik', haftalik_odeme_gunu: 1 }), '2025-01-06');
  assert.equal(OS.tedarikciVadesi('2025-01-01', { varsayilan_odeme_sekli: 'pesin', vade_gun: 30 }), '2025-01-01');
});

test('tespit sırası: UBL > metin > belgedeki vade > tedarikçi varsayılanı > belirsiz', () => {
  const B = OS.odemeSekliBelirle;
  const u = B({ ubl: { kodlar: ['10'] }, metin: '60 gün vadeli', tarih: '2025-01-01' });
  assert.deepEqual([u.odeme_sekli, u.kaynak, u.vade_tarihi, u.arac], ['pesin', 'ubl', '2025-01-01', 'nakit']);
  assert.match(u.dayanak, /UBL ödeme şekli: nakit \(kod 10\)/);
  assert.equal(B({ ubl: { kodlar: ['48'] }, tarih: '2025-01-01' }).arac, 'kredi_karti');
  const due = B({ ubl: { kodlar: ['42'], vade: '2025-03-01' }, tarih: '2025-01-01' });
  assert.deepEqual([due.odeme_sekli, due.vade_tarihi, due.dayanak], ['vadeli', '2025-03-01', 'UBL son ödeme tarihi']);
  const not = B({ ubl: { kodlar: ['1'], notlar: [{ metin: 'Haftalık ödeme, her hafta cuma', yer: 'odeme_kosulu' }] }, tarih: '2025-01-01' });
  assert.deepEqual([not.odeme_sekli, not.vade_tarihi], ['haftalik', '2025-01-03']);
  assert.match(not.dayanak, /^UBL ödeme koşulunda/);
  assert.equal(B({ ubl: { kodlar: ['42'], ceza: 2 }, tarih: '2025-01-01' }).odeme_sekli, 'vadeli');
  const m = B({ metin: '30 gün vade', tarih: '2024-01-31' });
  assert.deepEqual([m.odeme_sekli, m.kaynak, m.vade_tarihi], ['vadeli', 'ocr', '2024-03-01']);
  assert.equal(B({ metin: 'Ay sonu vadeli', tarih: '2024-02-03' }).vade_tarihi, '2024-02-29');
  const bv = B({ tarih: '2025-01-01', belge_vadesi: '2025-02-01' });
  assert.deepEqual([bv.odeme_sekli, bv.vade_tarihi], ['vadeli', '2025-02-01']);
  const ted = B({ tarih: '2025-01-01', tedarikci: { varsayilan_odeme_sekli: 'haftalik', haftalik_odeme_gunu: 2 } });
  assert.deepEqual([ted.odeme_sekli, ted.kaynak, ted.vade_tarihi], ['haftalik', 'tedarikci_varsayilan', '2025-01-07']);
  // Faturada vade tarihi yazması depo için seçilen haftalık düzeni değiştirmez; yazan vade korunur
  const yazili = B({ tarih: '2025-01-01', belge_vadesi: '2025-04-01', tedarikci: { varsayilan_odeme_sekli: 'haftalik', haftalik_odeme_gunu: 2 } });
  assert.deepEqual([yazili.odeme_sekli, yazili.vade_tarihi], ['haftalik', '2025-04-01']);
  assert.match(ted.dayanak, /Tedarikçi varsayılanı \(Haftalık, Salı\)/);
  const tv = B({ tarih: '2025-01-01', tedarikci: { varsayilan_odeme_sekli: 'vadeli', vade_gun: 60 } });
  assert.equal(tv.vade_tarihi, '2025-03-02');
  const yok = B({ tarih: '2025-01-01', tedarikci: { varsayilan_odeme_sekli: 'belirsiz', vade_gun: 30 } });
  assert.deepEqual([yok.odeme_sekli, yok.kaynak, yok.dayanak, yok.vade_tarihi], ['belirsiz', null, null, null]);
  assert.equal(B({ metin: '60 gün vadeli', tarih: '2025-01-01', kullanici_vadesi: '2025-05-05' }).vade_tarihi, '2025-05-05', 'elle yazılan vade önce gelir');
});

test('e-Fatura ayrıştırıcı ödeme bilgisini çıkarır', () => {
  const o = faturaCoz(xml(`${kod('10')}<cac:PaymentTerms><cbc:Note>Peşin</cbc:Note><cbc:PenaltySurchargePercent>1.5</cbc:PenaltySurchargePercent></cac:PaymentTerms>`)).fatura.odeme;
  assert.deepEqual(o.kodlar, ['10']);
  assert.deepEqual(o.notlar.find((n) => n.yer === 'odeme_kosulu'), { metin: 'Peşin', yer: 'odeme_kosulu' });
  assert.equal(o.ceza, 1.5);
  assert.deepEqual(faturaCoz(xml()).fatura.odeme.kodlar, []);
});

test('göç: eski veritabanında vadesi olan fatura vadeli, olmayan belirsiz; tekrar açılış veri kaybettirmez', () => {
  const klasor = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-odeme-goc-'));
  const dbYolu = path.join(klasor, 'eski.db');
  const ac = (kod) => execFileSync(process.execPath, ['--no-warnings=ExperimentalWarning', '-e', kod],
    { cwd: WEB_KOK, env: { ...process.env, ECZANEM_DB_PATH: dbYolu, ECZANEM_SAAT_FARKI: '3' }, encoding: 'utf8' });
  ac("require('./server/db').baseDb.close();");
  const vt = new DatabaseSync(dbYolu);
  try {
    vt.exec(`DROP INDEX IF EXISTS idx_faturalar_sube_odeme_sekli;
      ALTER TABLE faturalar DROP COLUMN odeme_sekli; ALTER TABLE faturalar DROP COLUMN odeme_sekli_kaynak;
      ALTER TABLE faturalar DROP COLUMN odeme_sekli_dayanak; ALTER TABLE faturalar DROP COLUMN odeme_araci;
      ALTER TABLE faturalar DROP COLUMN vade_hesaplanan;
      ALTER TABLE tedarikciler DROP COLUMN varsayilan_odeme_sekli; ALTER TABLE tedarikciler DROP COLUMN haftalik_odeme_gunu;`);
    const sube = vt.prepare('SELECT id FROM subeler ORDER BY id LIMIT 1').get().id;
    vt.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, tarih, vade_tarihi, toplam) VALUES (?, 'elle', 'onaylandi', 'GOC-1', '2025-01-01', '2025-02-01', 100)").run(sube);
    vt.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, tarih, toplam) VALUES (?, 'elle', 'onaylandi', 'GOC-2', '2025-01-01', 50)").run(sube);
    vt.exec('PRAGMA user_version = 19');
  } finally {
    vt.close();
  }
  const oku = "const { baseDb } = require('./server/db'); console.log(JSON.stringify({ v: baseDb.prepare('PRAGMA user_version').get().user_version, f: baseDb.prepare(\"SELECT fatura_no, odeme_sekli, odeme_sekli_kaynak, vade_tarihi, toplam FROM faturalar WHERE fatura_no LIKE 'GOC-%' ORDER BY fatura_no\").all(), t: baseDb.prepare('PRAGMA table_info(tedarikciler)').all().map((k) => k.name) })); baseDb.close();";
  const s1 = JSON.parse(ac(oku).trim());
  assert.equal(s1.v, SEMA_SURUMU);
  assert.deepEqual(s1.f, [
    { fatura_no: 'GOC-1', odeme_sekli: 'vadeli', odeme_sekli_kaynak: null, vade_tarihi: '2025-02-01', toplam: 100 },
    { fatura_no: 'GOC-2', odeme_sekli: 'belirsiz', odeme_sekli_kaynak: null, vade_tarihi: null, toplam: 50 }
  ]);
  assert.ok(s1.t.includes('varsayilan_odeme_sekli') && s1.t.includes('haftalik_odeme_gunu'));
  // İkinci kez göç (user_version geri alınınca) aynı sonucu verir
  const vt2 = new DatabaseSync(dbYolu);
  vt2.exec('PRAGMA user_version = 19');
  vt2.close();
  assert.deepEqual(JSON.parse(ac(oku).trim()).f, s1.f);
});

async function xmlYukle(base, e, govde) {
  const res = await fetch(base + '/api/faturalar/xml', { method: 'POST', headers: { Cookie: e.cerez(), 'Content-Type': 'application/xml' }, body: govde });
  return { status: res.status, data: await res.json() };
}
async function onayla(e, id) {
  const k = (await e.get(`/api/faturalar/${id}/kontrol`)).data;
  const r = await e.put(`/api/faturalar/${id}`, { onayla: true, kontrol_onay: k.maddeler.filter((m) => m.sorun).map((m) => m.kod) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
}
const bakiye = (tedId) => db.prepare(`SELECT ROUND(COALESCE(SUM(CASE WHEN tip = 'fatura' THEN tutar ELSE -tutar END), 0), 2) AS b
  FROM tedarikci_hareketleri WHERE tedarikci_id = ?`).get(tedId).b;

test('API: peşin fatura cariye borç + ödeme olarak (bakiye sıfır) bir kez işlenir; stok geri alınınca ödeme de geri alınır', async () => {
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const ted = (await e.post('/api/tedarikciler', { firma_adi: 'Peşin Deposu', vergi_no: '4560012345' })).data;
    const yuk = await xmlYukle(s.base, e, xml(kod('10')));
    assert.equal(yuk.status, 201, JSON.stringify(yuk.data));
    const id = yuk.data.id;
    let f = (await e.get(`/api/faturalar/${id}`)).data;
    assert.deepEqual([f.odeme_sekli, f.odeme_sekli_kaynak, f.vade_tarihi], ['pesin', 'ubl', '2026-10-03']);
    assert.match(f.odeme_sekli_dayanak, /kod 10/);
    assert.equal((await e.get('/api/faturalar?odeme_sekli=pesin')).data.filter((x) => x.id === id).length, 1);
    assert.equal((await e.get('/api/faturalar?odeme_sekli=vadeli')).data.some((x) => x.id === id), false);

    await onayla(e, id);
    const parol = (await e.get('/api/ilaclar')).data.find((i) => i.ad.startsWith('Parol'));
    const mk = await e.post('/api/mal-kabul', { tedarikci_id: ted.id, fatura_no: 'P1', fatura_tarihi: '2026-10-03', fatura_id: id, kalemler: [{ ilac_id: parol.id, adet: 10, alis_fiyati: 52.14 }] });
    assert.equal(mk.status, 201, JSON.stringify(mk.data));
    const hareketler = db.prepare('SELECT * FROM tedarikci_hareketleri WHERE tedarikci_id = ? ORDER BY id').all(ted.id);
    assert.deepEqual(hareketler.map((h) => [h.tip, h.tutar]), [['fatura', 521.4], ['odeme', 521.4]]);
    assert.equal(hareketler[1].odeme_sekli, 'nakit');
    assert.deepEqual(JSON.parse(hareketler[1].tahsis_verisi), [{ fatura_hareket_id: hareketler[0].id, tutar_kurus: 52140 }]);
    assert.equal(bakiye(ted.id), 0);
    f = (await e.get(`/api/faturalar/${id}`)).data;
    assert.equal(f.cari.durum, 'odendi');
    // İkinci kez yazma denemesi yeni hareket açmaz
    db.exec('BEGIN');
    const tekrar = OSS.pesinOdemeYaz({ hareketId: hareketler[0].id, faturaId: id, subeId: hareketler[0].sube_id });
    db.exec('COMMIT');
    assert.equal(tekrar.zaten, true);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tedarikci_hareketleri WHERE tedarikci_id = ?').get(ted.id).n, 2);
    // Ödeme takviminde peşin fatura görünmez
    const takvim = (await e.get('/api/faturalar/odeme-takvimi')).data;
    const tumu = [...takvim.gecikmis.kayitlar, ...takvim.haftalar.flatMap((h) => h.kayitlar)];
    assert.equal(tumu.some((k) => k.fatura_id === id), false);

    // Stok girişi geri alınınca borç ve peşin ödeme birlikte ters kayda girer; bakiye yine sıfır
    const geri = await e.post(`/api/mal-kabul/${mk.data.id}/geri-al`, { gerekce: 'Test geri alma' });
    assert.equal(geri.status, 200, JSON.stringify(geri.data));
    assert.equal(bakiye(ted.id), 0);
    assert.ok(db.prepare("SELECT 1 FROM tedarikci_hareketleri WHERE ters_odeme_id = ? AND odeme_sekli = 'geri_alma'").get(hareketler[1].id));
    // Yeniden stoğa alınınca yeni borca yeni peşin ödeme yazılır
    const mk2 = await e.post('/api/mal-kabul', { tedarikci_id: ted.id, fatura_no: 'P1', fatura_tarihi: '2026-10-03', fatura_id: id, kalemler: [{ ilac_id: parol.id, adet: 10, alis_fiyati: 52.14 }] });
    assert.equal(mk2.status, 201, JSON.stringify(mk2.data));
    assert.equal(bakiye(ted.id), 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM tedarikci_hareketleri WHERE tedarikci_id = ? AND istek_anahtari LIKE 'pesin:%'").get(ted.id).n, 2);

    // Ödeme şekli sonradan vadeliye çekilince peşin ödeme geri alınır, borç açık kalır; tekrar peşin olunca kapanır
    let rev = (await e.get(`/api/faturalar/${id}`)).data.revizyon;
    const vadeli = await e.put(`/api/faturalar/${id}/odeme-sekli`, { odeme_sekli: 'vadeli', vade_tarihi: '2099-01-15', revizyon: rev });
    assert.equal(vadeli.status, 200, JSON.stringify(vadeli.data));
    assert.deepEqual([vadeli.data.odeme_sekli, vadeli.data.odeme_sekli_kaynak, vadeli.data.vade_tarihi], ['vadeli', 'kullanici', '2099-01-15']);
    assert.equal(bakiye(ted.id), 521.4);
    assert.equal(db.prepare("SELECT vade_tarihi FROM tedarikci_hareketleri WHERE mal_kabul_id = ? AND tip = 'fatura'").get(mk2.data.id).vade_tarihi, '2099-01-15');
    assert.equal((await e.put(`/api/faturalar/${id}/odeme-sekli`, { odeme_sekli: 'pesin', revizyon: rev })).status, 409, 'eski revizyon reddedilir');
    rev = vadeli.data.revizyon;
    assert.equal((await e.put(`/api/faturalar/${id}/odeme-sekli`, { odeme_sekli: 'pesin', revizyon: rev })).status, 200);
    assert.equal(bakiye(ted.id), 0);
  } finally {
    await s.kapat();
  }
});

test('API: haftalık depo varsayılanı, takvim, hızlı süzgeçler, kuruş toplamları, yetki ve şube kapsamı', async () => {
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    // Tedarikçi doğrulaması
    assert.equal((await e.post('/api/tedarikciler', { firma_adi: 'X', varsayilan_odeme_sekli: 'aylik' })).status, 400);
    assert.equal((await e.post('/api/tedarikciler', { firma_adi: 'X', varsayilan_odeme_sekli: 'haftalik', haftalik_odeme_gunu: 9 })).status, 400);
    const ted = (await e.post('/api/tedarikciler', { firma_adi: 'Haftalık Depo', vergi_no: '1112223334', varsayilan_odeme_sekli: 'haftalik', haftalik_odeme_gunu: 5 })).data;
    assert.deepEqual([ted.varsayilan_odeme_sekli, ted.haftalik_odeme_gunu], ['haftalik', 5]);
    const guncel = (await e.put(`/api/tedarikciler/${ted.id}`, { firma_adi: 'Haftalık Depo', vade_gun: 30 })).data;
    assert.equal(guncel.haftalik_odeme_gunu, 5, 'gönderilmeyen alan korunur');

    const bugun = yerelGun();
    const gecen = OS.gunEkle(bugun, -20);
    const h = await xmlYukle(s.base, e, xml('', { tarih: gecen, vkn: '1112223334' }));
    assert.equal(h.status, 201, JSON.stringify(h.data));
    let f = (await e.get(`/api/faturalar/${h.data.id}`)).data;
    assert.deepEqual([f.odeme_sekli, f.odeme_sekli_kaynak, f.vade_tarihi], ['haftalik', 'tedarikci_varsayilan', OS.haftalikVade(gecen, 5)]);
    assert.match(f.odeme_sekli_dayanak, /Cuma/);

    // Vadeli fatura: vade 2 gün sonra (yaklaşan), XML'de son ödeme tarihiyle
    const vade2 = OS.gunEkle(bugun, 2);
    const v = await xmlYukle(s.base, e, xml(`<cac:PaymentMeans><cbc:PaymentMeansCode>42</cbc:PaymentMeansCode><cbc:PaymentDueDate>${vade2}</cbc:PaymentDueDate></cac:PaymentMeans>`, { tarih: OS.gunEkle(bugun, -1), vkn: '9998887776' }));
    assert.equal(v.status, 201, JSON.stringify(v.data));
    assert.equal((await e.get(`/api/faturalar/${v.data.id}`)).data.odeme_sekli, 'vadeli');

    const takvim = (await e.get('/api/faturalar/odeme-takvimi')).data;
    assert.equal(takvim.haftalar.length, 4);
    assert.equal(takvim.haftalar[0].bas, OS.haftaBasi(bugun));
    const gecikmis = takvim.gecikmis.kayitlar.find((k) => k.fatura_id === h.data.id);
    assert.ok(gecikmis, 'haftalık depo faturası ödeme günü geçtiği için gecikmiş');
    assert.equal(gecikmis.kalan_kurus, 52140);
    assert.ok(Number.isInteger(takvim.gecikmis.toplamlar[0].kurus));
    const hafta = takvim.haftalar.find((x) => x.kayitlar.some((k) => k.fatura_id === v.data.id));
    assert.ok(hafta && vade2 >= hafta.bas && vade2 <= hafta.bit);
    assert.deepEqual(hafta.toplamlar.find((t) => t.para_birimi === 'TRY').kurus % 1, 0);
    const ozet = (await e.get('/api/faturalar/odeme-takvimi?ozet=1')).data;
    assert.ok(ozet.yaklasan.kayitlar.some((k) => k.fatura_id === v.data.id));
    assert.ok(ozet.gecikmis.adet >= 1);

    // Haftalık depoya yeni (gelecek) fatura: haftalık depolar özetine girer
    const yeni = await xmlYukle(s.base, e, xml('', { tarih: bugun, vkn: '1112223334' }));
    const t2 = (await e.get('/api/faturalar/odeme-takvimi')).data;
    const depoHaftasi = t2.haftalar.find((x) => x.haftalik_depolar.some((d) => d.tedarikci_id === ted.id));
    assert.ok(depoHaftasi, JSON.stringify(t2.haftalar.map((x) => x.haftalik_depolar)));
    assert.equal(depoHaftasi.haftalik_depolar.find((d) => d.tedarikci_id === ted.id).odeme_gunu_adi, 'Cuma');
    assert.ok(depoHaftasi.kayitlar.some((k) => k.fatura_id === yeni.data.id));

    // Hızlı süzgeçler
    const ids = async (q) => (await e.get('/api/faturalar?' + q)).data.map((x) => x.id);
    assert.ok((await ids('odeme_durumu=gecikmis')).includes(h.data.id));
    assert.ok(!(await ids('odeme_durumu=gecikmis')).includes(v.data.id));
    assert.ok((await ids('odeme_durumu=odenmemis_vadeli')).includes(v.data.id));
    const buHafta = await ids('odeme_durumu=bu_hafta');
    assert.equal(buHafta.includes(v.data.id), vade2 <= OS.gunEkle(OS.haftaBasi(bugun), 6));
    assert.ok((await e.get('/api/faturalar?sayfali=1&odeme_durumu=gecikmis')).data.kayitlar.some((x) => x.id === h.data.id));
    const ozetSuzgec = (await e.get('/api/faturalar/ozet?odeme_sekli=haftalik')).data;
    assert.equal(ozetSuzgec.adet, 2);

    // Elle seçim ve doğrulama
    assert.equal((await e.put(`/api/faturalar/${v.data.id}/odeme-sekli`, { odeme_sekli: 'aylik' })).status, 400);
    assert.equal((await e.put(`/api/faturalar/${v.data.id}/odeme-sekli`, { odeme_sekli: 'vadeli', vade_tarihi: '2025-02-30' })).status, 400);
    assert.equal((await e.put(`/api/faturalar/${v.data.id}`, { odeme_sekli: 'pesin' })).status, 200);
    f = (await e.get(`/api/faturalar/${v.data.id}`)).data;
    assert.deepEqual([f.odeme_sekli, f.odeme_sekli_kaynak], ['pesin', 'kullanici']);
    assert.equal((await e.put(`/api/faturalar/${v.data.id}`, { notlar: 'Haftalık ödeme' })).status, 200);
    assert.equal((await e.get(`/api/faturalar/${v.data.id}`)).data.odeme_sekli, 'pesin', 'kullanıcı seçimi yeniden tespitle ezilmez');
    assert.ok(!(await ids('odeme_durumu=odenmemis_vadeli')).includes(v.data.id), 'cariye işlenmemiş peşin fatura ödenmemiş sayılmaz');

    // Yetki: kasiyer göremez ve değiştiremez
    const k = await girisliIstemci(s.base, 'kasiyer');
    assert.equal((await k.get('/api/faturalar/odeme-takvimi')).status, 403);
    assert.equal((await k.put(`/api/faturalar/${v.data.id}/odeme-sekli`, { odeme_sekli: 'vadeli' })).status, 403);

    // Şube kapsamı: başka şubenin faturası takvime girmez, değiştirilemez
    const digerSube = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Ödeme Test Şubesi')").run().lastInsertRowid);
    const yabanci = Number(db.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, tarih, vade_tarihi, toplam, odeme_sekli)
      VALUES (?, 'elle', 'onaylandi', 'YAB-1', ?, ?, 999, 'vadeli')`).run(digerSube, OS.gunEkle(bugun, -10), OS.gunEkle(bugun, -5)).lastInsertRowid);
    const t3 = (await e.get('/api/faturalar/odeme-takvimi')).data;
    assert.equal([...t3.gecikmis.kayitlar, ...t3.haftalar.flatMap((x) => x.kayitlar)].some((x) => x.fatura_id === yabanci), false);
    assert.equal((await e.put(`/api/faturalar/${yabanci}/odeme-sekli`, { odeme_sekli: 'pesin' })).status, 404);
    assert.ok(!(await ids('odeme_durumu=gecikmis')).includes(yabanci));
  } finally {
    await s.kapat();
  }
});

test('tek ödemede tutarı toplama eşit satır vadesi, yanlış okunan ortalama vadeden önce gelir', () => {
  const metin = 'Vade = 18.03.2027 | 1.234,56\nOrtalama Vade 16.03.2027';
  const vade = (m, toplam) => OS.odemeSekliBelirle({ metin: m, tarih: '2026-12-18', belge_vadesi: '2027-03-18', toplam }).vade_tarihi;
  assert.equal(vade(metin, 1234.56), '2027-03-18');
  assert.equal(vade(`${metin}\n${metin}`, 1234.56), '2027-03-18', 'aynı metin iki kez gelse de');
  assert.equal(vade(metin, 2000), '2027-03-16', 'tutar toplamı tutmuyorsa ortalama vade kalır');
  assert.equal(vade('Vade = 18.02.2027 | 1.234,56\nVade = 18.04.2027 | 10,00\nOrtalama Vade 18.03.2027', 1234.56), '2027-03-18', 'taksitte ortalama vade kalır');
});

test('API: elle yazılan vade, sonra yalnız not değişince metindeki vadeyle ezilmez', async () => {
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const id = (await e.post('/api/faturalar/elle', { tedarikci_ad: 'Elle Depo', fatura_no: 'EL-9', tarih: '2027-01-10', toplam: 100 })).data.id;
    const not = 'Vade = 01.03.2027 | 40,00\nOrtalama Vade 18.03.2027';
    assert.equal((await e.put(`/api/faturalar/${id}`, { notlar: not })).status, 200);
    assert.equal((await e.put(`/api/faturalar/${id}`, { vade_tarihi: '2027-04-01' })).status, 200);
    assert.equal((await e.put(`/api/faturalar/${id}`, { notlar: `${not}\nKoli geldi` })).status, 200);
    assert.equal((await e.get(`/api/faturalar/${id}`)).data.vade_tarihi, '2027-04-01');
  } finally {
    await s.kapat();
  }
});

test('API: elle girilen faturada metinden tespit, elle seçim ve elle vade önceliği', async () => {
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    assert.equal((await e.post('/api/faturalar/elle', { tedarikci_ad: 'Elle Depo', fatura_no: 'EL-0', tarih: '2027-01-10', toplam: 10, odeme_sekli: 'aylik' })).status, 400);
    const id = (await e.post('/api/faturalar/elle', { tedarikci_ad: 'Elle Depo', fatura_no: 'EL-1', tarih: '2027-01-10', toplam: 100 })).data.id;
    assert.equal((await e.get(`/api/faturalar/${id}`)).data.odeme_sekli, 'belirsiz');
    assert.equal((await e.put(`/api/faturalar/${id}`, { notlar: 'Vade = 01.03.2027 | 40,00\nOrtalama Vade 18.03.2027' })).status, 200);
    let f = (await e.get(`/api/faturalar/${id}`)).data;
    assert.deepEqual([f.odeme_sekli, f.odeme_sekli_kaynak, f.vade_tarihi], ['vadeli', 'ocr', '2027-03-18']);
    // Elle yazılan vade metindeki vadeden önce gelir
    assert.equal((await e.put(`/api/faturalar/${id}`, { vade_tarihi: '2027-04-01' })).status, 200);
    f = (await e.get(`/api/faturalar/${id}`)).data;
    assert.deepEqual([f.odeme_sekli, f.vade_tarihi], ['vadeli', '2027-04-01']);
    const id2 = (await e.post('/api/faturalar/elle', { tedarikci_ad: 'Elle Depo', fatura_no: 'EL-2', tarih: '2027-01-10', toplam: 50, odeme_sekli: 'pesin' })).data.id;
    f = (await e.get(`/api/faturalar/${id2}`)).data;
    assert.deepEqual([f.odeme_sekli, f.odeme_sekli_kaynak, f.vade_tarihi], ['pesin', 'kullanici', '2027-01-10']);
  } finally {
    await s.kapat();
  }
});
