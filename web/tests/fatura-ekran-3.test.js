// Fatura ekranları: kilitli dönem nedeni, "Stoğa alınmadı" cümlesinin baş harfi, ayrı faturaların sayfaları,
// tarihi okunamayan fatura ve koli satırında "hepsi kutu" kısa yolu. Bütün veriler sentetiktir.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const GECICI = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-ekran-3-'));
process.env.ECZAM_FATURA_KLASORU = path.join(GECICI, 'gorseller');
process.env.ECZAM_FATURA_OZGUN_DIZINI = path.join(GECICI, 'ozgun');
process.env.ECZAM_AI_ANAHTAR_DOSYASI = path.join(GECICI, 'olmayan-ayar');
delete process.env.OPENAI_API_KEY;
delete process.env.ANTHROPIC_API_KEY;

const { sunucuBaslat, girisliIstemci } = require('./helpers');
const app = require('../server/app');
const { db, ayarYaz } = require('../server/db');
const M = require('../server/faturaKisiselMaske');
const { bosBirimler } = require('../server/faturaOtomatikStok');
const { belgeGunu, stokNedeni } = require('../public/mobil/fatura-islemleri');

let s;
let a;
test.before(async () => {
  require('../server/faturaSayfaIsi')._ayar.bosBellek = () => 8e9;
  s = await sunucuBaslat();
  a = await girisliIstemci(s.base, 'eczaci');
});
test.after(async () => {
  delete app.locals.faturaSayfaOcr;
  await s.kapat();
  fs.rmSync(GECICI, { recursive: true, force: true });
});

const ekle = (sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
const fatura = (no, durum, tarih, kaynak = 'foto') => {
  const id = ekle(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, para_birimi, toplam)
    VALUES (1, ?, ?, 'Kilit Deposu', ?, ?, 'TRY', 30)`, kaynak, durum, no, tarih);
  ekle(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, birim, birim_fiyat, tutar) VALUES (?, 1, 'Sentetik', 1, 'KUTU', 30, 30)`, id);
  return id;
};

test('kilitli dönemdeki fatura her durumda nedenini söyler; açık dönemde ve onay koruması değişmez', async () => {
  const idler = ['okundu', 'kontrol', 'onaylandi'].map((d, i) => fatura(`KLT-${i}`, d, '2026-10-15'));
  idler.push(fatura('KLT-ELLE', 'bekliyor', '2026-10-15', 'elle'));
  const acik = fatura('KLT-ACIK', 'kontrol', '2026-11-15');
  ayarYaz('donem_kilidi', '2026-10-31');
  try {
    const liste = (await a.get(`/api/faturalar/stok-nedenleri?idler=${[...idler, acik].join(',')}`)).data;
    for (const id of idler) {
      for (const f of [liste[id], (await a.get('/api/faturalar/' + id)).data]) {
        assert.deepEqual([f.stok_bekleme_nedeni, f.stok_bekleme_kodu], ['Dönem kilitli (31.10.2026): bu fatura işlenemez.', 'donem_kilidi']);
      }
      assert.equal(liste[id].stok_bekleme_kisa, 'dönem kilitli');
    }
    assert.equal(liste[acik]?.stok_bekleme_nedeni, undefined);
    const f = (await a.get('/api/faturalar/' + idler[0])).data;
    assert.equal((await a.put('/api/faturalar/' + idler[0], { onayla: true, revizyon: f.revizyon })).status, 409);
  } finally {
    ayarYaz('donem_kilidi', '');
  }
});

test('"Stoğa alınmadı" cümlesinde fatura numarası ve kısaltma küçülmez, sıradan sözcük küçülür', () => {
  const soyle = (neden) => stokNedeni({ stok_bekleme_nedeni: neden });
  assert.equal(soyle('SNT2026000000654 numaralı fatura.'), 'Stoğa alınmadı: SNT2026000000654 numaralı fatura');
  assert.equal(soyle('KDV oranı boş.'), 'Stoğa alınmadı: KDV oranı boş');
  assert.equal(soyle('Tedarikçiyi seçin.'), 'Stoğa alınmadı: tedarikçiyi seçin');
  assert.equal(soyle('E-postadan gelen fatura.'), 'Stoğa alınmadı: e-postadan gelen fatura');
});

test('telefonda tarihi okunamayan faturaya yükleme günü fatura tarihi gibi yazılmaz', () => {
  const tarih = (t) => String(t).slice(0, 10);
  const olusturma = '2026-12-28 10:00:00';
  assert.equal(belgeGunu({ tarih: '2026-12-01', olusturma }, tarih), '2026-12-01');
  for (const durum of ['okundu', 'kontrol', 'onaylandi']) assert.equal(belgeGunu({ durum, olusturma }, tarih), 'tarih okunamadı');
  for (const durum of ['okunuyor', 'bekliyor', 'hata']) assert.equal(belgeGunu({ durum, olusturma }, tarih), 'yüklendi 2026-12-28');
});

test('KOLİ ve PAKET yazan satır "hepsi kutu" kısa yoluna girmez', () => {
  const satirlar = ['KOLİ', 'KOLI', 'PAKET', 'PK', ''].map((birim, i) => ({ sira: i + 1, birim, birim_fiyat: 10 }));
  assert.deepEqual(bosBirimler({ kaynak: 'foto', belge_tipi: 'alis' }, satirlar).kutu.map((k) => k.sira), [5]);
});

// İki sayfalı yükleme: her sayfanın metni ayrı okunur
let sayac = 0;
const foto = () => `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`ekran3-${++sayac}`), Buffer.alloc(200, 7), Buffer.from([0xff, 0xd9])]).toString('base64')}`;
const ilkSayfa = (no) => ['DENEME ECZA DEPOSU A.S.', 'VKN: 1234567890', `Fatura No: ${no}`, 'Fatura Tarihi: 05.12.2026',
  'Sıra Ürün Adı Barkod Miktar Birim Birim Fiyat İsk% KDV% KDV Tutarı Tutar',
  '1 DENEME 20MG TABLET 8699546090115 10 KUTU 50,00 %0 %10 50,00 500,00'];
const sonSayfa = (no) => [...(no ? [`Fatura No: ${no}`] : []),
  '2 DENEME 40MG TABLET 8699546090122 2 KUTU 25,00 %0 %10 5,00 50,00',
  'Mal Hizmet Toplam Tutarı: 550,00 TL', 'Hesaplanan KDV: 55,00 TL', 'Ödenecek Tutar: 605,00 TL'];
async function ikiSayfa(bir, iki) {
  const kuyruk = [bir, iki].map((satirlar) => ({
    png: M.griPngYaz({ genislik: 700, yukseklik: 200, gri: new Uint8Array(700 * 200).fill(255) }),
    satirlar: satirlar.map((m, i) => ({ metin: m, x: 10, y: 10 + i * 16, genislik: Math.min(680, m.length * 7), yukseklik: 12 }))
  }));
  app.locals.faturaSayfaOcr = async () => kuyruk.shift();
  app.locals.apiSinirlayici.sifirla();
  const r = await a.post('/api/faturalar', { sayfalar: [foto(), foto()] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  for (const son = Date.now() + 15000; Date.now() < son;) {
    const f = (await a.get('/api/faturalar/' + r.data.id)).data;
    if (f.durum !== 'okunuyor') return f.uyarilar.filter((u) => u.includes('Çoklu belge yükle'));
    await new Promise((d) => setTimeout(d, 50));
  }
  throw new Error('okuma bitmedi');
}

test('ikinci sayfada başka fatura numarası okunursa "Çoklu belge yükle" uyarısı yazılır', async () => {
  const uyari = await ikiSayfa(ilkSayfa('AAA2026000000001'), sonSayfa('BBB2026000000002'));
  assert.deepEqual(uyari, ['2. sayfada farklı bir fatura numarası okundu. Bunlar ayrı faturaysa bu kaydı silip “Çoklu belge yükle” ile yeniden yükleyin.']);
});

test('gerçek iki sayfalı faturada (numara aynı ya da ikinci sayfada yok) uyarı çıkmaz', async () => {
  assert.deepEqual(await ikiSayfa(ilkSayfa('CCC2026000000003'), sonSayfa('CCC2026000000003')), []);
  assert.deepEqual(await ikiSayfa(ilkSayfa('DDD2026000000004'), sonSayfa(null)), []);
});
