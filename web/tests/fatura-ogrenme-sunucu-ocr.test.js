// Öğrenen okuma, istemci OCR metni göndermeden (web/mobil "Yapay zekâ ile oku" yolu): sunucu maskeleme için okuduğu
// sayfa metnini yerel ayrıştırıcıdan geçirir ve yapay zekâ cevabıyla karşılaştırır. Gerçek model ve gerçek OCR yok;
// sahte OCR ve sahte okuyucu kullanılır, bütün veriler uydurmadır.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const GECICI = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-ogr-sunucu-'));
process.env.ECZAM_FATURA_KLASORU = path.join(GECICI, 'gorseller');
process.env.ECZAM_FATURA_OZGUN_DIZINI = path.join(GECICI, 'ozgun');
process.env.ECZAM_FATURA_KUYRUK_DIZINI = path.join(GECICI, 'kuyruk');
process.env.ECZAM_AI_ANAHTAR_DOSYASI = path.join(GECICI, 'olmayan-ayar');
delete process.env.OPENAI_API_KEY;

const { sunucuBaslat, girisliIstemci, okumaBitince } = require('./helpers');
const app = require('../server/app');
const { db } = require('../server/db');
const M = require('../server/faturaKisiselMaske');
const { normalize } = require('../server/faturaOku');
const OG = require('../server/faturaOgrenme');

const VKN = '1234567890';
const SAYFA = (n) => `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`sunucu-ocr-${n}`), Buffer.alloc(200, 5), Buffer.from([0xff, 0xd9])]).toString('base64')}`;
const bekle = async (fn, sinir = 400) => {
  for (let i = 0; i < sinir; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('zaman asimi');
};

const ocrMetni = (no, { odenecek = '550,00' } = {}) => [
  'DENEME ECZA DEPOSU A.S.',
  `VKN: ${VKN}`,
  `Fatura No: DEN2026${no}`,
  'Fatura Tarihi: 05.12.2026',
  'Sıra Ürün Adı Barkod Miktar Birim Birim Fiyat İsk% KDV% KDV Tutarı Tutar',
  '1 DENEME 20NG TABLET 8699546090115 10 KUTU 50,00 %0 %10 50,00 500,00',
  'Mal Hizmet Toplam Tutarı: 500,00 TL',
  'Hesaplanan KDV: 50,00 TL',
  `Ödenecek Tutar: ${odenecek} TL`
];
// Sahte sayfa OCR'ı: verilen satırları konumlu satır olarak döner (maskeleme bu konumlarla yapılır)
function sahteSayfa(satirMetinleri) {
  const genislik = 700;
  const yukseklik = 20 + satirMetinleri.length * 16;
  const gri = new Uint8Array(genislik * yukseklik).fill(255);
  const satirlar = satirMetinleri.map((metin, i) => {
    const y = 10 + i * 16;
    const g = Math.min(genislik - 20, metin.length * 7);
    for (let yy = y; yy < y + 12; yy++) gri.fill(60, yy * genislik + 10, yy * genislik + 10 + g);
    return { metin, x: 10, y, genislik: g, yukseklik: 12 };
  });
  return { png: M.griPngYaz({ genislik, yukseklik, gri }), satirlar };
}
const yzCevabi = (no, ek = {}) => normalize({
  tedarikci_ad: 'DENEME ECZA DEPOSU A.S.', tedarikci_vkn: VKN, fatura_no: `DEN2026${no}`, tarih: '2026-12-05',
  mal_hizmet_toplam: 500, kdv_haric: 500, kdv: 50, toplam: 550, odeme_sekli: 'haftalik', odeme_dayanak: 'Haftalık ödeme',
  kalemler: [{ urun_adi: 'DENEME 20MG TABLET', barkod: '8699546090115', miktar: 10, birim: 'KUTU', birim_fiyat: 50, iskonto_orani: 0, kdv_orani: 10, kdv_tutari: 50, tutar: 500 }],
  ...ek
});

test('OCR metni gönderilmeden: maskeleme metniyle karşılaştırılır, depo öğrenilir, sonra yerelde okunur', async (t) => {
  process.env.ANTHROPIC_API_KEY = ['test', 'test', 'test'].join('-');
  const giden = [];
  let ocrSatirlari = [];
  let ocrCagrisi = 0;
  let cevap = null;
  app.locals.faturaSayfaOcr = async () => {
    ocrCagrisi++;
    return sahteSayfa(ocrSatirlari);
  };
  app.locals.faturaOkuyucu = async ({ gorseller }) => {
    giden.push(gorseller);
    return { okuyan: 'test', veri: cevap };
  };
  const s = await sunucuBaslat();
  t.after(async () => {
    delete process.env.ANTHROPIC_API_KEY;
    delete app.locals.faturaOkuyucu;
    delete app.locals.faturaSayfaOcr;
    await s.kapat();
  });
  const admin = await girisliIstemci(s.base, 'admin');
  const eczaci = await girisliIstemci(s.base, 'eczaci');
  assert.equal((await admin.put('/api/faturalar/yz-izni', { acik: true })).status, 200);
  const durumu = async (id) => bekle(async () => {
    const d = (await eczaci.get(`/api/faturalar/${id}`)).data;
    return d.durum !== 'okunuyor' && d;
  });
  const depo = async () => (await eczaci.get('/api/faturalar/ogrenme')).data.depolar.find((d) => d.vkn === VKN);
  // Web istemcisi gibi: yalnız sayfa ve dış aktarım onayı, ocr_metin yok
  const yukle = async (no, { satirlar = ocrMetni(no), yz = yzCevabi(no) } = {}) => {
    ocrSatirlari = satirlar;
    cevap = yz;
    const r = await eczaci.post('/api/faturalar', { sayfalar: [SAYFA(no)], dis_aktarim_onayi: true });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.durum, 'okunuyor');
    return durumu(r.data.id);
  };

  for (let i = 1; i <= 3; i++) {
    await yukle(`0${i}`);
    assert.equal(giden.length, i);
    assert.equal(ocrCagrisi, i, 'sayfa başına tek OCR (maskeleme ile ortak)');
    const d = await depo();
    assert.deepEqual([d.karsilastirma, d.ardisik_uyum, d.yz_cagrisi], [i, i, i]);
  }
  let d = await depo();
  assert.equal(d.durum, 'ogrenildi');
  assert.deepEqual(db.prepare('SELECT anahtar, deger, sayac FROM fatura_ogrenme_kurallari WHERE vkn = ?').all(VKN).map((k) => ({ ...k })),
    [{ anahtar: '20NG', deger: '20MG', sayac: 2 }]);

  // Dördüncü: depo öğrenildi, yerel okuma güvenli -> yapay zekâya gönderilmez, öğrenilen kural uygulanır
  const f4 = await yukle('04');
  assert.equal(giden.length, 3, 'yapay zekâ çağrılmadı');
  assert.equal(f4.okuyan, 'yerel-ocr');
  assert.equal(f4.fatura_no, 'DEN202604');
  assert.equal(f4.kalemler[0].urun_adi, 'DENEME 20MG TABLET');
  assert.equal(f4.odeme_sekli, 'haftalik');
  d = await depo();
  assert.deepEqual([d.durum, d.yerel_okuma, d.yz_cagrisi], ['ogrenildi', 1, 3]);
  const maskeKaydi = db.prepare("SELECT COUNT(*) AS n FROM islem_kayitlari WHERE kaynak = 'fatura_maskeleme' AND kayit_id = ?").get(String(f4.id));
  assert.equal(maskeKaydi.n, 0, 'gönderilmeyen belge için gönderim kaydı yazılmaz');

  // Tutarlılık uyarısı (yerel toplam tutmuyor): öğrenilmiş depoda da yapay zekâya sorulur, depo öğrenmeye döner
  await yukle('05', { satirlar: ocrMetni('05', { odenecek: '990,00' }) });
  assert.equal(giden.length, 4, 'tutarsız yerel okumada yapay zekâya soruldu');
  d = await depo();
  assert.deepEqual([d.durum, d.ardisik_uyum], ['ogreniyor', 0]);

  // Uyumlu okuma sayacı artırır, uyumsuz cevap sıfırlar
  await yukle('06');
  assert.equal((await depo()).ardisik_uyum, 1);
  await yukle('07', { yz: yzCevabi('07', { toplam: 999 }) });
  d = await depo();
  assert.deepEqual([d.durum, d.ardisik_uyum], ['ogreniyor', 0]);
  assert.equal(giden.length, 6);
});

test('sunucu OCR ödeme ifadesi model belirsiz dese de uygulanır; elle seçim korunur', async (t) => {
  app.locals.apiSinirlayici.sifirla();
  process.env.ANTHROPIC_API_KEY = ['test', 'test', 'test'].join('-');
  const no = 'P1';
  let ocrCagrisi = 0;
  app.locals.faturaSayfaOcr = async () => { ocrCagrisi++; return sahteSayfa([...ocrMetni(no), 'ODEME SEKLI: PESIN']); };
  app.locals.faturaOkuyucu = async () => ({ okuyan: 'test', veri: yzCevabi(no, { odeme_sekli: 'belirsiz', odeme_dayanak: null }) });
  const s = await sunucuBaslat();
  t.after(async () => {
    delete process.env.ANTHROPIC_API_KEY;
    delete app.locals.faturaOkuyucu;
    delete app.locals.faturaSayfaOcr;
    await s.kapat();
  });
  const admin = await girisliIstemci(s.base, 'admin');
  const eczaci = await girisliIstemci(s.base, 'eczaci');
  assert.equal((await admin.put('/api/faturalar/yz-izni', { acik: false })).status, 200);
  const r = await eczaci.post('/api/faturalar', { sayfalar: [SAYFA(no)], dis_aktarim_onayi: true });
  assert.equal(r.status, 201);
  const id = r.data.id;
  const oku = () => bekle(async () => {
    const f = (await eczaci.get(`/api/faturalar/${id}`)).data;
    return f.durum !== 'okunuyor' && f;
  });
  const f = await oku();
  assert.equal(f.odeme_sekli, 'pesin');
  assert.equal(f.odeme_sekli_kaynak, 'ocr');
  assert.match(f.odeme_sekli_dayanak, /ODEME SEKLI: PESIN/);
  assert.equal(db.prepare('SELECT ocr_metin FROM faturalar WHERE id = ?').get(id).ocr_metin, null, 'sunucunun OCR metni diske yazılmaz');
  assert.equal(ocrCagrisi, 1, 'ikinci OCR yapılmaz');
  db.prepare("UPDATE faturalar SET odeme_sekli = 'vadeli', odeme_sekli_kaynak = 'kullanici' WHERE id = ?").run(id);
  assert.equal((await eczaci.post(`/api/faturalar/${id}/yeniden-oku`, { dis_aktarim_onayi: true })).status, 202);
  assert.equal((await oku()).odeme_sekli, 'vadeli');
  assert.equal(ocrCagrisi, 2);
});

test('VKN bulunamayan cevaplarda kayıtlı yedek VKN ile öğrenme ilerler; öncelik ve doğrulama korunur', () => {
  const subeId = db.prepare('SELECT id FROM subeler ORDER BY id LIMIT 1').get().id;
  const yedekVkn = '2222222222';
  const yz = yzCevabi('Y1', { tedarikci_vkn: null });
  const yerel = { vkn: null, sonuc: structuredClone(yz), metin: '' };
  assert.equal(OG.yzIleKarsilastir(subeId, yerel, yz), null);
  assert.equal(OG.yzIleKarsilastir(subeId, yerel, yz, '123'), null);
  assert.equal(OG.yzIleKarsilastir(0, yerel, yz, yedekVkn), null);
  assert.equal(OG.yzIleKarsilastir(subeId, yerel, null, yedekVkn), null);
  for (let i = 1; i <= 3; i++) {
    const r = OG.yzIleKarsilastir(subeId, yerel, yz, yedekVkn);
    assert.equal(r.vkn, yedekVkn);
    assert.deepEqual(r.farklar, []);
    assert.equal(r.ardisik, i);
  }
  const depo = db.prepare('SELECT * FROM fatura_ogrenme_depolari WHERE sube_id = ? AND vkn = ?').get(subeId, yedekVkn);
  assert.deepEqual([depo.durum, depo.karsilastirma, depo.yz_cagrisi], ['ogrenildi', 3, 3]);
  const yerelVkn = '3333333333';
  const yzVkn = '4444444444';
  assert.equal(OG.yzIleKarsilastir(subeId, { ...yerel, vkn: yerelVkn }, yz, yedekVkn).vkn, yerelVkn);
  assert.equal(OG.yzIleKarsilastir(subeId, { ...yerel, vkn: yerelVkn }, yzCevabi('Y1', { tedarikci_vkn: yzVkn }), yedekVkn).vkn, yzVkn);
});

test('sunucu OCR: faturanın kayıtlı VKN’siyle karşılaştırılır, yalnız farklı alan adları günlüğe yazılır', async (t) => {
  app.locals.apiSinirlayici.sifirla();
  process.env.ANTHROPIC_API_KEY = ['test', 'test', 'test'].join('-');
  let no;
  let farkli = false;
  let okunur = false;
  app.locals.faturaSayfaOcr = async () => sahteSayfa(okunur ? ocrMetni(no).filter((s) => !s.startsWith('VKN:')) : ['zzz yyy xxx', 'www vvv uuu ttt']);
  app.locals.faturaOkuyucu = async () => ({ okuyan: 'test', veri: yzCevabi(no, { tedarikci_vkn: null, toplam: farkli ? 999 : 550 }) });
  const log = t.mock.method(console, 'log', () => {});
  const s = await sunucuBaslat();
  t.after(async () => {
    delete process.env.ANTHROPIC_API_KEY;
    delete app.locals.faturaOkuyucu;
    delete app.locals.faturaSayfaOcr;
    await s.kapat();
  });
  const admin = await girisliIstemci(s.base, 'admin');
  const eczaci = await girisliIstemci(s.base, 'eczaci');
  assert.equal((await admin.put('/api/faturalar/yz-izni', { acik: false })).status, 200);
  const vkn = '5555555555';
  const kayitlar = () => log.mock.calls.map((c) => c.arguments).filter((a) => a[0] === 'Fatura ogrenme farki');
  for (let i = 1; i <= 4; i++) {
    no = `Y${i}`;
    farkli = i === 4;
    okunur = false;
    const r = await eczaci.post('/api/faturalar', { sayfalar: [SAYFA(no)] });
    assert.equal(r.status, 201);
    assert.equal((await okumaBitince(eczaci, r.data.id)).durum, 'bekliyor');
    okunur = true;
    db.prepare('UPDATE faturalar SET tedarikci_vkn = ? WHERE id = ?').run(vkn, r.data.id);
    assert.equal((await eczaci.post(`/api/faturalar/${r.data.id}/yeniden-oku`, { dis_aktarim_onayi: true })).status, 202);
    await bekle(async () => (await eczaci.get(`/api/faturalar/${r.data.id}`)).data.durum !== 'okunuyor');
    const depo = (await eczaci.get('/api/faturalar/ogrenme')).data.depolar.find((d) => d.vkn === vkn);
    assert.ok(depo, 'kayıtlı VKN ile öğrenme sayacı oluşmalı');
    assert.deepEqual([depo.karsilastirma, depo.yz_cagrisi, depo.ardisik_uyum], [i, i, farkli ? 0 : i]);
    if (farkli) assert.deepEqual(kayitlar(), [['Fatura ogrenme farki', r.data.id, 'toplam']]);
    else assert.deepEqual(kayitlar(), [], 'uyumlu karşılaştırma günlüğe yazılmaz');
  }
});

test('zor C: sahte sağlayıcının kısa numarası yalnız tek sunucu GİB numarasıyla, kaynak kaydıyla düzelir', async (t) => {
  app.locals.apiSinirlayici.sifirla();
  process.env.ANTHROPIC_API_KEY = ['test', 'test', 'test'].join('-');
  let satirlar, cevap;
  let cagrilar = 0;
  app.locals.faturaSayfaOcr = async () => sahteSayfa(satirlar);
  app.locals.faturaOkuyucu = async () => { cagrilar++; return { okuyan: 'test', veri: cevap }; };
  const s = await sunucuBaslat();
  t.after(async () => {
    delete process.env.ANTHROPIC_API_KEY;
    delete app.locals.faturaOkuyucu;
    delete app.locals.faturaSayfaOcr;
    await s.kapat();
  });
  const admin = await girisliIstemci(s.base, 'admin');
  const e = await girisliIstemci(s.base, 'eczaci');
  await admin.put('/api/faturalar/yz-izni', { acik: false });
  const durum = (id) => bekle(async () => { const f = (await e.get(`/api/faturalar/${id}`)).data; return f.durum !== 'okunuyor' && f; });
  const c = fs.readFileSync(path.join(__dirname, 'fixtures/zor-fatura/zor-C-temiz.txt'), 'utf8').split(/\r?\n/);
  const senaryolar = [
    ['0000000123', c, 'THR2026000000077', true],
    ['0000000124', ['Fatura No: 0000000124', 'AAA2026000000001', 'BBB2026000000001'], '0000000124', false],
    ['0000000125', ['Fatura No: 0000000125'], '0000000125', false],
    ['DDD2026000000001', ['CCC2026000000001'], 'DDD2026000000001', false],
    ['0000000126', ['E1F2026000000001', 'E1F2026000000001'], 'E1F2026000000001', true],
    ['E2E-DEMO', ['DNM2026000000001'], 'E2E-DEMO', false],
    ['VD-1', ['DNM2026000000001'], 'VD-1', false],
    ['AB123', ['DNM2026000000001'], 'AB123', false],
    ['1232026000000001', ['DNM2026000000001'], '1232026000000001', false],
    ['0000000127', ['DNM2026000000001'], '0000000999', false, '0000000999'],
    ['0000000128', ['DNM2026000000001'], 'ELLE-1', false, 'ELLE-1']
  ];
  for (const [no, metin, beklenenNo, duzeldi, elleNo] of senaryolar) await t.test(no, async () => {
    app.locals.apiSinirlayici.sifirla();
    satirlar = ['DENEME ECZA DEPOSU', 'Tarih: 05.12.2026', ...metin];
    cevap = yzCevabi('ZC', { fatura_no: no, tedarikci_vkn: null });
    const r = await e.post('/api/faturalar', { sayfalar: [SAYFA(no)] });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    if (elleNo) assert.equal((await e.put(`/api/faturalar/${r.data.id}`, { fatura_no: elleNo })).status, 200);
    assert.equal((await e.post(`/api/faturalar/${r.data.id}/yeniden-oku`, { dis_aktarim_onayi: true })).status, 202);
    const f = await durum(r.data.id);
    assert.equal(f.fatura_no, beklenenNo);
    const kaynak = db.prepare("SELECT yol, orijinal_metin, gerekce, secili FROM fatura_alan_kaynaklari WHERE fatura_id = ? AND alan = 'fatura_no' ORDER BY id DESC").all(f.id);
    if (duzeldi) {
      assert.ok(kaynak.some((k) => k.secili && k.yol === 'ocr' && k.orijinal_metin.includes(beklenenNo) && /tek GİB/.test(k.gerekce)));
      assert.ok(kaynak.some((k) => !k.secili && k.yol === 'yapay_zeka'));
    } else assert.ok(!kaynak.some((k) => /tek GİB/.test(k.gerekce || '')));
    if (elleNo) {
      assert.equal(kaynak.find((k) => k.secili).yol, 'elle');
      assert.ok(db.prepare("SELECT deger FROM fatura_alan_kaynaklari WHERE fatura_id = ? AND alan = 'fatura_no' AND yol = 'yapay_zeka' AND secili = 0").all(f.id)
        .some((k) => JSON.parse(k.deger) === no), 'modelin özgün cevabı seçilmeden saklanır');
      cevap = yzCevabi('ZC', { fatura_no: no, tedarikci_vkn: null });
      assert.equal((await e.post(`/api/faturalar/${f.id}/yeniden-oku`, { dis_aktarim_onayi: true })).status, 202);
      assert.equal((await durum(f.id)).fatura_no, elleNo, 'ikinci yeniden okumada kullanıcı numarası korunur');
    }
  });
  assert.equal(cagrilar, senaryolar.length + 2, 'her senaryoda ve iki tekrar okumada sahte sağlayıcı çalıştı');
});

test('AI vadesi: harfli numara ve belge vadesi ödeme tespitinden sonra korunur', async (t) => {
  app.locals.apiSinirlayici.sifirla();
  process.env.ANTHROPIC_API_KEY = ['test', 'test', 'test'].join('-');
  app.locals.faturaSayfaOcr = async () => sahteSayfa(['DENEME ECZA DEPOSU', 'FATURA NO DNM2026000000001']);
  app.locals.faturaOkuyucu = async () => ({ okuyan: 'test', veri: yzCevabi('VADE', {
    fatura_no: 'VD-VADE', tedarikci_vkn: null, vade_tarihi: '2099-01-15', odeme_sekli: null, odeme_dayanak: null
  }) });
  const s = await sunucuBaslat();
  t.after(async () => {
    delete process.env.ANTHROPIC_API_KEY;
    delete app.locals.faturaOkuyucu;
    delete app.locals.faturaSayfaOcr;
    await s.kapat();
  });
  const e = await girisliIstemci(s.base, 'eczaci');
  const r = await e.post('/api/faturalar', { sayfalar: [SAYFA('vade-regresyon')], dis_aktarim_onayi: true });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const f = await bekle(async () => { const f = (await e.get(`/api/faturalar/${r.data.id}`)).data; return f.durum !== 'okunuyor' && f; });
  assert.equal(f.fatura_no, 'VD-VADE');
  assert.equal(f.vade_tarihi, '2099-01-15');
  assert.equal(f.odeme_sekli, 'vadeli');
  assert.equal((await e.put(`/api/faturalar/${f.id}`, { vade_tarihi: '2026-11-01' })).status, 200);
  const duzeltilen = (await e.get(`/api/faturalar/${f.id}`)).data;
  assert.equal(duzeltilen.vade_tarihi, '2026-11-01');
  assert.ok(duzeltilen.uyarilar.some((u) => /Vade tarihi fatura tarihinden önce/.test(u)));
});

test('zor D: yerel/AI iadede tür, neden, aynı şube kaynak bağlantısı ve stok engeli', async (t) => {
  app.locals.apiSinirlayici.sifirla();
  process.env.ANTHROPIC_API_KEY = ['test', 'test', 'test'].join('-');
  let satirlar, cevap;
  app.locals.faturaSayfaOcr = async () => sahteSayfa(satirlar);
  app.locals.faturaOkuyucu = async () => ({ okuyan: 'test', veri: cevap });
  const s = await sunucuBaslat();
  t.after(async () => {
    delete process.env.ANTHROPIC_API_KEY;
    delete app.locals.faturaOkuyucu;
    delete app.locals.faturaSayfaOcr;
    await s.kapat();
  });
  const admin = await girisliIstemci(s.base, 'admin');
  const e = await girisliIstemci(s.base, 'eczaci');
  await admin.put('/api/faturalar/yz-izni', { acik: false });
  const sube = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'eczaci'").get().sube_id;
  const diger = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Sentetik kaynak şubesi')").run().lastInsertRowid);
  const kaynakNo = 'ODE2026000012345';
  const ekle = (subeId, no, tur = 'alis') => Number(db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, belge_tipi, belge_turu) VALUES (?, 'elle', 'okundu', ?, ?, ?)").run(subeId, no, tur, tur).lastInsertRowid);
  const yabanci = ekle(diger, kaynakNo);
  const kaynak = ekle(sube, kaynakNo);
  const ikizNo = 'ODE2026000012346';
  ekle(sube, ikizNo); ekle(sube, ikizNo);
  const iptalNo = 'ODE2026000012347';
  db.prepare("UPDATE faturalar SET iptal_tarihi = '2026-11-20' WHERE id = ?").run(ekle(sube, iptalNo));
  const iadeNo = 'ODE2026000012348';
  ekle(sube, iadeNo, 'iade');
  const yabanciNo = 'ODE2026000012349';
  ekle(diger, yabanciNo);
  const ham = fs.readFileSync(path.join(__dirname, 'fixtures/zor-fatura/zor-D-temiz.txt'), 'utf8');
  let sayac = 0;
  for (const ai of [false, true]) for (const [no, hedef] of [[kaynakNo, kaynak], [ikizNo, null], [iptalNo, null], [iadeNo, null], [yabanciNo, null], ['ODE2026000012350', null]]) {
    app.locals.apiSinirlayici.sifirla();
    const fno = `IZR2026${String(++sayac).padStart(9, '0')}`;
    const metin = ham.replace('IAD2026000000009', fno).replace(kaynakNo, no);
    satirlar = metin.split(/\r?\n/);
    cevap = normalize({ fatura_no: fno, belge_tipi: 'alis', tarih: '2026-11-20', kdv_haric: 153.72, kdv: 15.37, toplam: 169.09,
      kalemler: [{ urun_adi: 'ORNEKSIN 500 MG 20 FILM TABLET', miktar: 2, birim_fiyat: 76.86, kdv_orani: 10, tutar: 153.72 }] });
    const r = await e.post('/api/faturalar', { sayfalar: [SAYFA(fno)], ...(ai ? {} : { ocr_metin: metin, yerel_okuma: true }) });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    if (ai) assert.equal((await e.post(`/api/faturalar/${r.data.id}/yeniden-oku`, { dis_aktarim_onayi: true })).status, 202);
    const f = await bekle(async () => { const f = (await e.get(`/api/faturalar/${r.data.id}`)).data; return f.durum !== 'okunuyor' && f; });
    assert.equal(f.belge_tipi, 'iade');
    assert.equal(f.belge_turu, 'iade');
    assert.equal(f.iade_nedeni, 'skt');
    assert.match(f.notlar, /Miadi yakin urun/);
    assert.equal(f.kaynak_fatura_id, hedef, `${ai ? 'AI' : 'yerel'}: ${no}`);
    assert.notEqual(f.kaynak_fatura_id, yabanci);
    assert.equal((await e.get(`/api/faturalar/${f.id}/mal-kabul-onizleme`)).data.kod, 'iade_faturasi');
  }
});

test('zor F: yerel/AI fiyat farkı ilgili alışa bağlanır; şube, tekillik ve stok engeli korunur', async (t) => {
  app.locals.apiSinirlayici.sifirla();
  process.env.ANTHROPIC_API_KEY = ['test', 'test', 'test'].join('-');
  let satirlar, cevap;
  let aiCagri = 0;
  app.locals.faturaSayfaOcr = async () => sahteSayfa(satirlar);
  app.locals.faturaOkuyucu = async () => { aiCagri++; return { okuyan: 'test', veri: cevap }; };
  const s = await sunucuBaslat();
  t.after(async () => {
    delete process.env.ANTHROPIC_API_KEY;
    delete app.locals.faturaOkuyucu;
    delete app.locals.faturaSayfaOcr;
    await s.kapat();
  });
  const admin = await girisliIstemci(s.base, 'admin');
  const e = await girisliIstemci(s.base, 'eczaci');
  assert.equal((await admin.put('/api/faturalar/yz-izni', { acik: false })).status, 200);
  const sube = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'eczaci'").get().sube_id;
  const diger = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Sentetik fiyat farkı şubesi')").run().lastInsertRowid);
  const ekle = (sid, no, tur = 'alis', durum = 'okundu') => Number(db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, belge_tipi, belge_turu) VALUES (?, 'elle', ?, ?, ?, ?)").run(sid, durum, no, tur, tur).lastInsertRowid);
  const kaynakNo = 'DID2026000004567';
  const yabanci = ekle(diger, kaynakNo);
  const kaynak = ekle(sube, kaynakNo);
  const ikizNo = 'DID2026000004568';
  ekle(sube, ikizNo); ekle(sube, ikizNo);
  const iptalNo = 'DID2026000004569';
  db.prepare("UPDATE faturalar SET iptal_tarihi = '2026-11-20' WHERE id = ?").run(ekle(sube, iptalNo));
  const iadeNo = 'DID2026000004570';
  ekle(sube, iadeNo, 'iade');
  const yabanciNo = 'DID2026000004571';
  ekle(diger, yabanciNo);
  const hataNo = 'DID2026000004572';
  ekle(sube, hataNo, 'alis', 'hata');
  const ham = fs.readFileSync(path.join(__dirname, 'fixtures/zor-fatura/zor-F-temiz.txt'), 'utf8');
  let sayac = 0;
  for (const ai of [false, true]) for (const [no, hedef] of [[kaynakNo, kaynak], [ikizNo, null], [iptalNo, null], [iadeNo, null], [yabanciNo, null], [hataNo, null], ['DID2026000004573', null]]) {
    app.locals.apiSinirlayici.sifirla();
    const fno = `FZR2026${String(++sayac).padStart(9, '0')}`;
    const metin = ham.replace('DID2026000004999', fno).replace(kaynakNo, no);
    satirlar = metin.split(/\r?\n/);
    // Model başlığı alış dese bile açık belge başlığı fiyat farkını belirler.
    cevap = normalize({ fatura_no: fno, belge_tipi: 'alis', tarih: '2026-11-28', kdv_haric: 240, kdv: 24, toplam: 264,
      kalemler: [{ urun_adi: 'ORNEKPRIL 10 MG 28 TB', miktar: 5, birim_fiyat: 48, kdv_orani: 10, tutar: 240 }] });
    const r = await e.post('/api/faturalar', { sayfalar: [SAYFA(fno)], ...(ai ? {} : { ocr_metin: metin, yerel_okuma: true }) });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    if (ai) assert.equal((await e.post(`/api/faturalar/${r.data.id}/yeniden-oku`, { dis_aktarim_onayi: true })).status, 202);
    const f = await bekle(async () => { const f = (await e.get(`/api/faturalar/${r.data.id}`)).data; return f.durum !== 'okunuyor' && f; });
    assert.equal(f.belge_tipi, 'fiyat_farki');
    assert.equal(f.belge_turu, 'fiyat_farki');
    assert.equal(f.kaynak_fatura_id, hedef, `${ai ? 'AI' : 'yerel'}: ${no}`);
    assert.notEqual(f.kaynak_fatura_id, yabanci);
    assert.equal(f.kalemler[0].birim_fiyat, 48);
    assert.equal(f.toplam, 264);
    assert.equal((await e.get(`/api/faturalar/${f.id}/mal-kabul-onizleme`)).data.kod, 'fiyat_farki_faturasi');
    if (!ai) assert.equal(aiCagri, 0, 'yerel yolda sağlayıcı çağrısı yok');
  }
  assert.equal(aiCagri, 7, 'AI yolu sentetik okuyucuyla yedi senaryoda doğrulandı');
});
