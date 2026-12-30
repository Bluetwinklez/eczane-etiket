// Dönem kilidi, okunan fatura, parçalı teslim borcu ve elle yazılmış aynı fatura borcu. Yalnızca sentetik veri.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

const KLASOR = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-borc-tekrari-'));
process.env.ECZAM_FATURA_KLASORU = path.join(KLASOR, 'gorseller');
process.env.ECZAM_FATURA_OZGUN_DIZINI = path.join(KLASOR, 'ozgun');
process.env.ECZAM_AI_ANAHTAR_DOSYASI = path.join(KLASOR, 'olmayan-ayar');
const { sunucuBaslat, girisliIstemci, sahteSayfaOcr } = require('./helpers');
const app = require('../server/app');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');

const BARKOD = '8690000770015';
const VKN = '1112223330';
let s, e, admin, ilac, T, n = 0;
test.before(async () => {
  s = await sunucuBaslat();
  e = await girisliIstemci(s.base, 'eczaci');
  admin = await girisliIstemci(s.base, 'admin');
  ilac = Number(db.prepare("INSERT INTO ilaclar (ad, barkod, satis_fiyati, alis_fiyati) VALUES ('Sentetik Tekrar 20 Tablet', ?, 200, 100)").run(BARKOD).lastInsertRowid);
  T = Number(db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Sentetik Tekrar Deposu', ?)").run(VKN).lastInsertRowid);
});
test.after(async () => { await s.kapat(); fs.rmSync(KLASOR, { recursive: true, force: true }); });

const gunOnce = (g) => yerelGun(-g);
function ek(o = {}) {
  n++;
  const f = { no: `TKR2026${String(n).padStart(9, '0')}`, tarih: yerelGun(), durum: 'onaylandi', sekil: 'vadeli', tur: 'alis', kaynak: 'elle', bagla: true, ...o };
  const id = Number(db.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, toplam, belge_tipi, belge_turu, para_birimi, odeme_sekli, vade_tarihi)
    VALUES (1, ?, ?, 'Sentetik Tekrar Deposu', ?, ?, ?, 1000, ?, ?, 'TRY', ?, '2027-12-31')`)
    .run(f.kaynak, f.durum, VKN, f.no, f.tarih, f.tur === 'iade' ? 'iade' : 'alis', f.tur, f.sekil).lastInsertRowid);
  const kalem = Number(db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, mf, birim, birim_fiyat, kdv_orani, kdv_tutari, tutar, skt, ilac_id)
    VALUES (?, 1, 'Sentetik Tekrar', 10, 0, 'KUTU', 100, 0, 0, 1000, '2029-06-30', ?)`).run(id, f.bagla ? ilac : null).lastInsertRowid);
  return { id, kalem, no: f.no };
}
const anahtar = () => randomBytes(16).toString('hex');
const al = (f, adet, govde = {}) => e.post('/api/mal-kabul', { fatura_id: f.id, tedarikci_id: T, faturasiz_kabul_onay: true, teslim_istek_anahtari: anahtar(),
  kalemler: [{ ilac_id: ilac, adet, mf: 0, alis_fiyati: 100, fatura_kalem_id: f.kalem }], ...govde });
const elleBorc = async (no, ek = {}) => {
  const r = await admin.post(`/api/tedarikciler/${T}/hareketler`, { tip: 'fatura', tutar: 1000, belge_no: no, belge_tarihi: yerelGun(), vade_tarihi: yerelGun(), ...ek });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.hareket.id;
};
const bakiye = async () => (await e.get(`/api/tedarikciler/${T}/cari`)).data.bakiye;
const satir = (f) => db.prepare('SELECT * FROM faturalar WHERE id = ?').get(f.id);
const stok = () => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(ilac)?.stok ?? 0;
const tamam = (r, kod = 201) => { assert.equal(r.status, kod, JSON.stringify(r.data)); return r.data; };
async function kilitle(is) {
  tamam(await admin.put('/api/ayarlar/donem-kilidi', { tarih: gunOnce(10) }), 200);
  try { await is(); } finally { tamam(await admin.put('/api/ayarlar/donem-kilidi', { tarih: null }), 200); }
}

test('kilitli dönemdeki onaylı fatura yapay zekâyla yeniden okunmaz, sayfası dışarı gönderilmez', async () => {
  const f = ek({ kaynak: 'foto', tarih: gunOnce(20) });
  const klasor = path.join(process.env.ECZAM_FATURA_KLASORU, String(f.id));
  fs.mkdirSync(klasor, { recursive: true });
  fs.writeFileSync(path.join(klasor, '1.jpg'), Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, 8), Buffer.from([0xff, 0xd9])]));
  const eski = process.env.ANTHROPIC_API_KEY;
  process.env.ANTHROPIC_API_KEY = 'sentetik-test';
  app.locals.faturaSayfaOcr = sahteSayfaOcr();
  let cagri = 0;
  app.locals.faturaOkuyucu = async () => { cagri++; return { okuyan: 'test', veri: { baslik: { fatura_no: 'BASKA-NO', tarih: gunOnce(20) }, kalemler: [] } }; };
  try {
    await kilitle(async () => {
      const once = satir(f);
      const r = await e.post(`/api/faturalar/${f.id}/yeniden-oku`, { dis_aktarim_onayi: true });
      await new Promise((coz) => setTimeout(coz, 100));
      assert.equal(r.status, 409, JSON.stringify(r.data));
      assert.match(r.data.error, /dönem kilitli/);
      assert.equal(cagri, 0);
      assert.deepEqual(satir(f), once);
    });
  } finally {
    delete app.locals.faturaOkuyucu;
    delete app.locals.faturaSayfaOcr;
    if (eski === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = eski;
  }
});

test('okunan ya da kilitli dönemdeki faturanın satırı ürüne bağlanmaz', async () => {
  const okunan = ek({ durum: 'okunuyor', bagla: false });
  const bagla = (f) => e.put(`/api/faturalar/${f.id}/kalem/1/ilac`, { ilac_id: ilac });
  const r = await bagla(okunan);
  assert.equal(r.status, 409, JSON.stringify(r.data));
  assert.match(r.data.error, /şu anda okunuyor/);
  const kilitli = ek({ tarih: gunOnce(20), bagla: false });
  await kilitle(async () => {
    const k = await bagla(kilitli);
    assert.equal(k.status, 409, JSON.stringify(k.data));
    assert.match(k.data.error, /dönem kilitli/);
  });
  for (const f of [okunan, kilitli]) assert.equal(db.prepare('SELECT ilac_id FROM fatura_kalemleri WHERE id = ?').get(f.kalem).ilac_id, null);
  assert.equal(satir(kilitli).durum, 'onaylandi');
  tamam(await bagla(kilitli), 200);
});

test('parçalı teslim alınan faturada ters işlem bütün açık borçları birlikte kapatır', async () => {
  const once = await bakiye();
  const f = ek();
  tamam(await al(f, 4));
  tamam(await al(f, 6));
  assert.equal(await bakiye(), once + 1000);
  const r = tamam(await e.post(`/api/faturalar/${f.id}/ters-islem`, { gerekce: 'yanlış borç' }));
  assert.ok(r.ters_hareket_id);
  assert.equal(await bakiye(), once);
  assert.equal((await e.post(`/api/faturalar/${f.id}/ters-islem`, { gerekce: 'yanlış borç' })).status, 409);
  // Stok girişi sonradan geri alınınca borç ikinci kez düşülmez
  tamam(await e.post(`/api/faturalar/${f.id}/stok-girisini-geri-al`, { gerekce: 'mal gelmedi' }), 200);
  assert.equal(await bakiye(), once);
});

test('peşin faturada ters işlem ödemeyi de geri alır; borçlardan biri kapatılamazsa hiçbiri kapanmaz', async () => {
  const once = await bakiye();
  const f = ek();
  tamam(await al(f, 4));
  tamam(await al(f, 6));
  tamam(await e.put(`/api/faturalar/${f.id}/odeme-sekli`, { odeme_sekli: 'pesin' }), 200);
  tamam(await e.post(`/api/faturalar/${f.id}/ters-islem`, { gerekce: 'yanlış borç' }));
  assert.equal(await bakiye(), once);
  const acikOdeme = db.prepare(`SELECT COALESCE(SUM(CASE WHEN tip = 'odeme' THEN tutar ELSE 0 END), 0) AS o FROM tedarikci_hareketleri h
    WHERE belge_no = ? AND ters_hareket_id IS NULL AND ters_odeme_id IS NULL AND NOT EXISTS (SELECT 1 FROM tedarikci_hareketleri r WHERE r.ters_odeme_id = h.id)`).get(f.no).o;
  assert.equal(acikOdeme, 0);

  const g = ek();
  tamam(await al(g, 4));
  tamam(await al(g, 6));
  const ikinci = db.prepare("SELECT id FROM tedarikci_hareketleri WHERE belge_no = ? AND tip = 'fatura' ORDER BY id DESC LIMIT 1").get(g.no).id;
  tamam(await e.post(`/api/tedarikciler/${T}/hareketler`, { tip: 'odeme', tutar: 600, belge_tarihi: yerelGun(), odeme_sekli: 'havale', istek_anahtari: anahtar(),
    tahsisler: [{ fatura_hareket_id: ikinci, tutar: 600 }] }));
  const arada = await bakiye();
  const red = await e.post(`/api/faturalar/${g.id}/ters-islem`, { gerekce: 'yanlış borç' });
  assert.equal(red.status, 409, JSON.stringify(red.data));
  assert.equal(await bakiye(), arada);
  assert.equal(satir(g).ters_islem_hareket_id, null);
});

test('elle borç yazılmış fatura mal kabulde ve cariye işlerken sorulur; onayla işlenir', async () => {
  const once = await bakiye();
  const f = ek();
  await elleBorc(f.no);
  const stokOnce = stok();
  const r = await al(f, 4);
  assert.equal(r.status, 409, JSON.stringify(r.data));
  assert.equal(r.data.kod, 'elle_borc_var');
  assert.match(r.data.error, /elle/);
  assert.equal(stok(), stokOnce);
  assert.equal(await bakiye(), once + 1000);
  tamam(await al(f, 4, { mukerrer_onay: true }));
  // Aynı faturanın sonraki teslimi yeniden sorulmaz
  tamam(await al(f, 6));
  assert.equal(await bakiye(), once + 2000);

  const h = ek({ tur: 'hizmet' });
  await elleBorc(h.no.toLowerCase());
  const isle = (govde = {}) => e.post(`/api/faturalar/${h.id}/tedarikci-hesabina-isle`, { tedarikci_id: T, ...govde });
  const c = await isle();
  assert.equal(c.status, 409, JSON.stringify(c.data));
  assert.equal(c.data.kod, 'elle_borc_var');
  assert.equal(satir(h).tedarikci_hareket_id, null);
  tamam(await isle({ mukerrer_onay: true }));
});

test('faturasız belge numarasıyla girilen mal kabul de elle yazılmış borcu sorar', async () => {
  const no = 'TKR2026000009001';
  await elleBorc(no);
  const gir = (govde = {}) => e.post('/api/mal-kabul', { tedarikci_id: T, fatura_no: no, fatura_tarihi: yerelGun(), teslim_istek_anahtari: anahtar(), faturasiz_kabul_onay: true,
    kalemler: [{ ilac_id: ilac, adet: 1, mf: 0, alis_fiyati: 100 }], ...govde });
  const r = await gir();
  assert.equal(r.status, 409, JSON.stringify(r.data));
  assert.equal(r.data.kod, 'elle_borc_var');
  tamam(await gir({ mukerrer_onay: true }));
});

test('ters kaydı yapılmış, başka numaralı ya da iade belgesi elle borç sorusunu açmaz', async () => {
  const f = ek();
  const id = await elleBorc(f.no);
  db.prepare("INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, belge_no, belge_tarihi, ters_hareket_id) VALUES (?, 1, 'fatura', -1000, ?, ?, ?)").run(T, f.no, yerelGun(), id);
  await elleBorc('TKR2026000009100');
  tamam(await al(f, 10));
  const i = ek({ tur: 'iade' });
  await elleBorc(i.no);
  tamam(await e.post(`/api/faturalar/${i.id}/tedarikci-hesabina-isle`, { tedarikci_id: T }));
});

test('stok girişinde borcu yazılmamış fatura sonradan işlenirken elle borç sorulur', async () => {
  const f = ek();
  tamam(await al(f, 10));
  const h = db.prepare("SELECT id FROM tedarikci_hareketleri WHERE belge_no = ? AND tip = 'fatura'").get(f.no).id;
  const kabul = db.prepare('SELECT mal_kabul_id AS id FROM tedarikci_hareketleri WHERE id = ?').get(h).id;
  db.prepare('UPDATE faturalar SET tedarikci_hareket_id = NULL WHERE id = ?').run(f.id);
  db.prepare('DELETE FROM tedarikci_hareketleri WHERE id = ?').run(h);
  db.prepare('UPDATE mal_kabulleri SET tedarikci_id = NULL WHERE id = ?').run(kabul);
  await elleBorc(f.no);
  const isle = (govde = {}) => e.post(`/api/faturalar/${f.id}/tedarikci-hesabina-isle`, { tedarikci_id: T, ...govde });
  const r = await isle();
  assert.equal(r.status, 409, JSON.stringify(r.data));
  assert.equal(r.data.kod, 'elle_borc_var');
  tamam(await isle({ mukerrer_onay: true }));
});

test('daha önce girilen mal kabul faturaya bağlanırken de elle borç sorulur', async () => {
  const kabul = tamam(await e.post('/api/mal-kabul', { tedarikci_id: T, faturasiz_kabul_onay: true, teslim_istek_anahtari: anahtar(),
    kalemler: [{ ilac_id: ilac, adet: 10, mf: 0, alis_fiyati: 100 }] })).id;
  const f = ek();
  await elleBorc(f.no);
  const bagla = (govde = {}) => e.post(`/api/mal-kabul/${kabul}/faturaya-bagla`, { fatura_id: f.id, tedarikci_id: T, ...govde });
  const r = await bagla();
  assert.equal(r.status, 409, JSON.stringify(r.data));
  assert.equal(r.data.kod, 'elle_borc_var');
  tamam(await bagla({ mukerrer_onay: true }), 200);
});

test('otomatik stok: soracak ekran varsa sorar, yoksa fatura nedeni görünür biçimde bekler', async () => {
  const f = ek({ durum: 'kontrol', tarih: gunOnce(3) });
  await elleBorc(f.no);
  const stokOnce = stok();
  const onayla = (govde) => e.put(`/api/faturalar/${f.id}`, { onayla: true, otomatik_stok: true, ...govde });
  const soru = await onayla({ mukerrer_sor: true });
  assert.equal(soru.status, 409, JSON.stringify(soru.data));
  assert.equal(soru.data.kod, 'elle_borc_var');
  assert.equal(satir(f).durum, 'kontrol');
  const bekleyen = tamam(await onayla({}), 200);
  assert.equal(satir(f).durum, 'onaylandi');
  assert.equal(bekleyen.mal_kabul_id ?? null, null);
  assert.match(bekleyen.stok_bekleme_nedeni, /elle/);
  assert.equal(stok(), stokOnce);
  const detay = tamam(await e.get(`/api/faturalar/${f.id}`), 200);
  assert.match(detay.stok_bekleme_nedeni, /elle/);
  assert.equal(detay.stok_bekleme_kodu, 'elle_borc_var');
  const son = tamam(await onayla({ mukerrer_sor: true, mukerrer_onay: true }), 200);
  assert.ok(son.mal_kabul_id, JSON.stringify(son));
  assert.equal(stok(), stokOnce + 10);
});
