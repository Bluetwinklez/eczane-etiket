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

const { sunucuBaslat, girisliIstemci } = require('./helpers');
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
  app.locals.faturaSayfaOcr = async () => sahteSayfa(ocrMetni(no).filter((s) => !s.startsWith('VKN:')));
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
    const r = await eczaci.post('/api/faturalar', { sayfalar: [SAYFA(no)] });
    assert.equal(r.status, 201);
    assert.equal(r.data.durum, 'bekliyor');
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
