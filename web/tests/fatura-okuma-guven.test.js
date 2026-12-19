// Okuma güveni: öğrenilmiş depoda tutarsız yerel okuma yapay zekâya döner, alıcı bloğundaki VKN/TCKN satıcıya
// atanmaz, KDV'siz toplam KDV sayılmaz, satır vadeleri başlığa taşınır, "E-Arşiv No" fatura no olur, elle "Ödendi"
// notu faturayı peşin işaretler ve yapay zekânın numaraya eklediği rakam düzeltilir. Bütün veriler uydurmadır.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const GECICI = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-guven-'));
process.env.ECZAM_FATURA_KLASORU = path.join(GECICI, 'gorseller');
process.env.ECZAM_FATURA_OZGUN_DIZINI = path.join(GECICI, 'ozgun');
process.env.ECZAM_FATURA_KUYRUK_DIZINI = path.join(GECICI, 'kuyruk');
process.env.ECZAM_AI_ANAHTAR_DOSYASI = path.join(GECICI, 'olmayan-ayar');
delete process.env.OPENAI_API_KEY;

const { sunucuBaslat, girisliIstemci } = require('./helpers');
const app = require('../server/app');
const { db, ayarYaz } = require('../server/db');
const M = require('../server/faturaKisiselMaske');
const OG = require('../server/faturaOgrenme');
const { metindenFaturaCoz } = require('../server/faturaMetinCoz');
const { SEMA, normalize, kontrolEt } = require('../server/faturaOku');

const SATICI = '9876543210';
const ALICI_TC = '10000000146';
const SAYFA = (n) => `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`guven-${n}`), Buffer.alloc(200, 7), Buffer.from([0xff, 0xd9])]).toString('base64')}`;
const bekle = async (fn, sinir = 400) => {
  for (let i = 0; i < sinir; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('zaman asimi');
};

function sahteSayfa() {
  const genislik = 400;
  const yukseklik = 120;
  const gri = new Uint8Array(genislik * yukseklik).fill(255);
  const satirlar = [['ORNEK ECZA DEPOSU A.S.', 10], ['DENEME 20MG TABLET 10 500,00', 60]].map(([metin, y]) => {
    let x = 10;
    const kelimeler = metin.split(' ').map((k) => {
      const kutu = { metin: k, x, y, genislik: k.length * 8, yukseklik: 12 };
      for (let yy = y; yy < y + 12; yy++) gri.fill(60, yy * genislik + x, yy * genislik + x + k.length * 8);
      x += k.length * 8 + 8;
      return kutu;
    });
    return { metin, x: 10, y, genislik: x - 10, yukseklik: 12, kelimeler };
  });
  return { png: M.griPngYaz({ genislik, yukseklik, gri }), satirlar };
}

// Üç satırlı A4 e-fatura: satıcı VKN'si üstte, alıcı bloğunda "VD/VKN: ilçe / 11 hane", satırlarda Vade (gün) sütunu
const a4Metin = ({ no = 'ABC2026000000123', aliciVknEtiketli = false, saticiVkn = true } = {}) => [
  'ÖRNEK ECZA DEPOSU A.Ş.',
  'Merkez Mah. Deneme Cad. No:1',
  ...(saticiVkn ? [`Vergi Dairesi: BÜYÜK MÜKELLEFLER VKN: ${SATICI}`] : []),
  'SAYIN',
  'DENEME ECZANESİ',
  'Deneme Sok. No:2',
  aliciVknEtiketli ? `VKN: ${ALICI_TC}` : `VD/VKN:KADIKÖY / ${ALICI_TC}`,
  'e-FATURA',
  `Fatura No: ${no}`,
  'Fatura Tarihi: 05.12.2026',
  'Sıra Mal Hizmet Barkod Miktar Birim Fiyat İsk% KDV% KDV Tutarı Vade Tutar',
  '1 DENEME 20MG TABLET 8699546090115 10 KUTU 100,00 %0 %10 100,00 60 1.000,00',
  '2 ÖRNEK 5MG KAPSUL 8699546090122 5 KUTU 200,00 %0 %10 100,00 90 1.000,00',
  '3 TEST 1G SASE 8699546090139 2 KUTU 150,00 %0 %10 30,00 90 300,00',
  'Mal Hizmet Toplam Tutarı 2.300,00 TL',
  "Toplam KDV'siz Tutar 2.300,00 TL",
  'Hesaplanan Katma Değer Vergisi (%10) 230,00 TL',
  'Ödenecek Tutar 2.530,00 TL'
].join('\n');

test('yerel ayrıştırıcı: KDV\'siz toplam matrahtır, Hesaplanan Katma Değer Vergisi KDV toplamıdır', () => {
  const oku = (satir) => metindenFaturaCoz(`Fatura No: ABC2026000000123\n${satir}\nÖdenecek Tutar 5.283,64 TL`).baslik;
  for (const s of ["KDV'siz Toplam: 4.803,31", "Toplam KDV'siz Tutar 4.803,31", 'KDVsiz Toplam 4.803,31']) {
    const b = oku(s);
    assert.deepEqual([b.kdv, b.kdv_haric], [null, 4803.31], s);
  }
  for (const s of ['Hesaplanan Katma Değer Vergisi 480,33', 'Hesaplanan Katma Değer Vergisi (%10) 480,33 TL', 'Hesaplanan K.D.V. (%10) 480,33']) {
    assert.equal(oku(s).kdv, 480.33, s);
  }
  const b = metindenFaturaCoz(a4Metin()).baslik;
  assert.deepEqual([b.kdv_haric, b.kdv, b.toplam], [2300, 230, 2530]);
});

test('yerel ayrıştırıcı: alıcı bloğundaki VKN/TCKN satıcıya atanmaz; eczanenin kendi numarası hiç alınmaz; 10 hane önce gelir', () => {
  assert.equal(metindenFaturaCoz(a4Metin()).baslik.tedarikci_vkn, SATICI);
  // Satıcı VKN'si okunamadıysa alıcı bloğundaki etiketli numara yine de satıcı olmaz
  assert.equal(metindenFaturaCoz(a4Metin({ saticiVkn: false, aliciVknEtiketli: true })).baslik.tedarikci_vkn, null);
  // Alıcı bloğu dışında kalsa da eczanenin kendi numarası atlanır, sonraki aday alınır
  const metin = [`VKN: ${ALICI_TC}`, 'ÖRNEK ECZA DEPOSU A.Ş.', `VKN: ${SATICI}`, 'Fatura No: ABC2026000000123'].join('\n');
  assert.equal(metindenFaturaCoz(metin, null, { haricVknler: [ALICI_TC] }).baslik.tedarikci_vkn, SATICI);
  assert.equal(metindenFaturaCoz(metin, null, { haricVknler: [] }).baslik.tedarikci_vkn, SATICI, '10 haneli VKN 11 haneliden önce');
  assert.equal(metindenFaturaCoz(`TCKN: ${ALICI_TC}\nFatura No: ABC2026000000123`, null, { haricVknler: [ALICI_TC] }).baslik.tedarikci_vkn, null);
});

test('yerel ayrıştırıcı: satır vadeleri farklıysa en uzun vade alınır, vade tarihi fatura tarihinden hesaplanır', () => {
  const s = metindenFaturaCoz(a4Metin());
  assert.equal(s.kalemler.length, 3);
  assert.deepEqual(s.kalemler.map((k) => [k.miktar, k.kdv_tutari, k.tutar]), [[10, 100, 1000], [5, 100, 1000], [2, 30, 300]], 'vade sayısı KDV tutarı sanılmaz');
  assert.deepEqual([s.baslik.vade_gunu, s.baslik.vade_tarihi], [90, '2027-03-05']);
  assert.ok(s.kaynak.uyarilar.some((u) => /farklı vade günleri var \(60, 90\)/.test(u)));
  // Vade sütunu yoksa satırdaki sayı vade sayılmaz
  const sutunsuz = a4Metin().replace(' Vade Tutar', ' Tutar');
  assert.equal(metindenFaturaCoz(sutunsuz).baslik.vade_gunu, null);
});

test('yerel ayrıştırıcı: "Fatura No" yoksa "E-Arşiv No" fatura numarasıdır, Düzenleme Tarihi tarihtir', () => {
  const b = metindenFaturaCoz('ÖRNEK ECZA DEPOSU A.Ş.\nE-Arşiv No : T5K2026000488983\nDüzenleme Tarihi: 03.12.2026').baslik;
  assert.deepEqual([b.fatura_no, b.tarih], ['T5K2026000488983', '2026-12-03']);
});

test('şema: odendi_notu zorunlu boolean, birleşik tür sınırı aşılmaz; fatura no tek rakam farkı uzlaştırılır', () => {
  assert.ok(SEMA.required.includes('odendi_notu'));
  assert.deepEqual(SEMA.properties.odendi_notu.type, 'boolean');
  assert.ok((JSON.stringify(SEMA).match(/"anyOf"/g) || []).length <= 16);
  assert.equal(normalize({ odendi_notu: true }).baslik.odendi_notu, true);
  assert.equal(normalize({ odendi_notu: 'evet' }).baslik.odendi_notu, false);
  const b = { fatura_no: 'F4120260001731959' };
  assert.equal(OG.faturaNoUzlastir(b, 'F41202600173195'), false, 'aday e-fatura desenine uymuyor');
  assert.equal(OG.faturaNoUzlastir(b, 'F412026001731959'), true);
  assert.equal(b.fatura_no, 'F412026001731959');
  assert.equal(OG.faturaNoUzlastir({ fatura_no: 'ABC2026000000123' }, 'ABC2026000000124'), false, 'aynı uzunluk değişmez');
  assert.equal(OG.faturaNoUzlastir({ fatura_no: 'XYZ20260000001234' }, 'ABC2026000000123'), false, 'önek farklı');
});

test('öğrenilmiş depoda tutarsız yerel okuma yapay zekâya döner ve depo yeniden öğrenmeye geçer', () => {
  const subeId = db.prepare('SELECT id FROM subeler ORDER BY id LIMIT 1').get().id;
  db.prepare("INSERT OR REPLACE INTO fatura_ogrenme_depolari (sube_id, vkn, durum, ardisik_uyum) VALUES (?, ?, 'ogrenildi', 3)").run(subeId, SATICI);
  // Tutarlı okuma: yapay zekâya sorulmaz
  const iyi = OG.yerelKarar(subeId, metindenFaturaCoz(a4Metin()), a4Metin());
  assert.deepEqual(kontrolEt(iyi.sonuc), []);
  assert.equal(iyi.sor, false);
  // Bozuk okuma (KDV toplamı yanlış ve bir satırın tutarı tutmuyor): puan eşiğin üstünde kalsa da sorulur
  const bozukMetin = a4Metin().replace('(%10) 230,00 TL', '(%10) 2.300,00 TL');
  const bozuk = metindenFaturaCoz(bozukMetin);
  bozuk.kalemler[0].tutar = 1500;
  const k = OG.yerelKarar(subeId, bozuk, bozukMetin);
  assert.ok(k.tutarsizlik.length >= 1);
  assert.deepEqual([k.sor, k.geri_dondu, k.ogrenildi], [true, true, false]);
  const d = db.prepare('SELECT durum, ardisik_uyum FROM fatura_ogrenme_depolari WHERE sube_id = ? AND vkn = ?').get(subeId, SATICI);
  assert.deepEqual({ ...d }, { durum: 'ogreniyor', ardisik_uyum: 0 });
  OG.sifirla(subeId, SATICI);
});

test('yapay zekâ okuması: elle "Ödendi" notu peşin işaretler (geri alınabilir), fazla rakam ve eczane VKN\'si düzeltilir', async (t) => {
  process.env.ANTHROPIC_API_KEY = ['test', 'test', 'test'].join('-');
  ayarYaz('e_arsiv', JSON.stringify({ vkn: ALICI_TC }));
  app.locals.faturaSayfaOcr = async () => sahteSayfa();
  app.locals.faturaOkuyucu = async () => ({
    okuyan: 'test',
    veri: normalize({
      tedarikci_ad: 'ÖRNEK ECZA DEPOSU A.Ş.', tedarikci_vkn: ALICI_TC, fatura_no: 'ABC20260000000123', tarih: '2026-12-05',
      kdv_haric: 2300, kdv: 230, toplam: 2530, odeme_sekli: 'vadeli', odeme_dayanak: 'Vade 90 gün', odendi_notu: true,
      kalemler: [
        { urun_adi: 'DENEME 20MG TABLET', barkod: '8699546090115', miktar: 10, birim_fiyat: 100, kdv_orani: 10, kdv_tutari: 100, tutar: 1000 },
        { urun_adi: 'ÖRNEK 5MG KAPSUL', barkod: '8699546090122', miktar: 5, birim_fiyat: 200, kdv_orani: 10, kdv_tutari: 100, tutar: 1000 },
        { urun_adi: 'TEST 1G SASE', barkod: '8699546090139', miktar: 2, birim_fiyat: 150, kdv_orani: 10, kdv_tutari: 30, tutar: 300 }
      ]
    })
  });
  const s = await sunucuBaslat();
  t.after(async () => {
    delete process.env.ANTHROPIC_API_KEY;
    delete app.locals.faturaOkuyucu;
    delete app.locals.faturaSayfaOcr;
    ayarYaz('e_arsiv', JSON.stringify({}));
    await s.kapat();
  });
  const admin = await girisliIstemci(s.base, 'admin');
  const eczaci = await girisliIstemci(s.base, 'eczaci');
  assert.equal((await admin.put('/api/faturalar/yz-izni', { acik: true })).status, 200);
  const r = await eczaci.post('/api/faturalar', { sayfalar: [SAYFA(1)], ocr_metin: a4Metin() });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const f = await bekle(async () => {
    const d = (await eczaci.get(`/api/faturalar/${r.data.id}`)).data;
    return d.durum !== 'okunuyor' && d;
  });
  assert.equal(f.fatura_no, 'ABC2026000000123', 'yapay zekânın eklediği sıfır yerel e-fatura numarasıyla düzeltildi');
  assert.equal(f.tedarikci_vkn, SATICI, 'eczanenin kendi TCKN\'si satıcı VKN\'si olmaz');
  assert.equal(f.odeme_sekli, 'pesin');
  assert.equal(f.odeme_sekli_dayanak, "Faturada elle 'Ödendi' yazıyor");
  assert.match(f.notlar, /Faturada elle 'Ödendi' yazıyor/);
  // Yeniden tespit notu ezmez; kullanıcı ödeme şeklini değiştirerek geri alır
  const geri = await eczaci.put(`/api/faturalar/${f.id}/odeme-sekli`, { odeme_sekli: 'vadeli', revizyon: f.revizyon });
  assert.equal(geri.status, 200, JSON.stringify(geri.data));
  const f2 = (await eczaci.get(`/api/faturalar/${f.id}`)).data;
  assert.deepEqual([f2.odeme_sekli, f2.odeme_sekli_kaynak], ['vadeli', 'kullanici']);
  // Kendiliğinden para hareketi yazılmadı (fatura cariye işlenmedi)
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM tedarikci_hareketleri").get().n, 0);
});
