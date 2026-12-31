// Eczacı kararı: "Bir kere kalıcı izin verilsin, sadece kişisel bilgiler üçüncü taraf okumasın."
// Kalıcı izin (şube bazında, yalnız yönetici) ve dış yapay zekâya giden kopyada kişisel bilgi maskeleme.
// Gerçek model çağrısı yapılmaz: dış sağlayıcı sahte istemci ya da sahte okuyucudur. Veriler uydurmadır.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const GECICI = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-izn-'));
process.env.ECZAM_FATURA_KLASORU = path.join(GECICI, 'gorseller');
process.env.ECZAM_FATURA_OZGUN_DIZINI = path.join(GECICI, 'ozgun');
process.env.ECZAM_FATURA_KUYRUK_DIZINI = path.join(GECICI, 'kuyruk');
process.env.ECZAM_AI_ANAHTAR_DOSYASI = path.join(GECICI, 'olmayan-ayar');
delete process.env.OPENAI_API_KEY;

const { sunucuBaslat, girisliIstemci, okumaBitince } = require('./helpers');
const app = require('../server/app');
const { db } = require('../server/db');
const M = require('../server/faturaKisiselMaske');
const { yapayZekaIleOku } = require('../server/faturaOku');
const K = require('../server/faturaKuyrugu');

const TC = '10000000146';
const VKN = '1234567890';
const ORNEK = path.join(__dirname, 'ornekler', 'fatura-kisisel-bilgi.png');
const SAYFA = (n) => `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`izn-${n}`), Buffer.alloc(200, 5), Buffer.from([0xff, 0xd9])]).toString('base64')}`;

const bekle = async (fn, sinir = 400) => {
  for (let i = 0; i < sinir; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('zaman asimi');
};

// Beyaz sayfa; verilen kutular "mürekkep" (koyu) ile doldurulur. OCR sahte: satırları ve kelime kutularını verir.
function sahteSayfa(satirlar) {
  const genislik = 400;
  const yukseklik = 300;
  const gri = new Uint8Array(genislik * yukseklik).fill(255);
  for (const s of satirlar) {
    for (const k of s.kelimeler) {
      for (let y = k.y; y < k.y + k.yukseklik; y++) gri.fill(60, y * genislik + k.x, y * genislik + k.x + k.genislik);
    }
  }
  return { png: M.griPngYaz({ genislik, yukseklik, gri }), satirlar };
}
// Satır metninden kelime kutuları (her harf 8 piksel)
function satir(metin, y, x = 10) {
  let imlec = x;
  const kelimeler = metin.split(' ').map((k) => {
    const kutu = { metin: k, x: imlec, y, genislik: k.length * 8, yukseklik: 12 };
    imlec += k.length * 8 + 8;
    return kutu;
  });
  return { metin, x, y, genislik: imlec - x, yukseklik: 12, kelimeler };
}
const KISISEL_SAYFA = () => sahteSayfa([
  satir('DENEME ECZA DEPOSU A.Ş.', 10),
  satir(`VKN: ${VKN}`, 26),
  satir('SAYIN', 60),
  satir('Ayşe Deneme', 76),
  satir(`TCKN: ${TC}`, 92),
  satir('Tel: 0532 123 45 67', 108),
  satir('DENEME URUN 1 TABLET 8699546090115 10 60,00', 160)
]);

test('TC sağlama, telefon, e-posta, IBAN ve kişi adı maskelenir; firma unvanı, VKN ve ürün satırı korunur', () => {
  assert.equal(M.tcGecerli(TC), true);
  assert.equal(M.tcGecerli('10000000147'), false, 'son hane yanlış');
  assert.equal(M.tcGecerli('01000000146'), false, 'sıfırla başlayamaz');
  assert.equal(M.tcGecerli('1000000014'), false);

  const metin = [
    'DENEME ECZA DEPOSU TİC. A.Ş.',
    `VKN: ${VKN}`,
    'Deneme Cad. No:10 Ankara',
    '',
    'SAYIN',
    'Ayşe Deneme',
    'Örnek Mah. Deneme Sok. No:5 Çankaya',
    `TC Kimlik No: ${TC}`,
    'Cep: 0532 123 45 67',
    'E-posta: ayse.deneme@ornek.com',
    'IBAN: TR33 0006 1005 1978 6457 8413 26',
    '',
    'Ürün Adı Barkod Miktar Fiyat Tutar',
    'DENEME URUN 1 TABLET 8699546090115 10 60,00 600,00',
    'Sipariş no 12345678901'
  ].join('\n');
  const { metin: maskeli, turler } = M.metniMaskele(metin);
  for (const gizli of [TC, '0532', '123 45 67', 'ayse.deneme', 'TR33', 'Ayşe Deneme', 'Örnek Mah']) assert.ok(!maskeli.includes(gizli), `${gizli} maskelenmeli:\n${maskeli}`);
  for (const kalir of ['DENEME ECZA DEPOSU TİC. A.Ş.', `VKN: ${VKN}`, 'Deneme Cad. No:10 Ankara', '8699546090115', 'DENEME URUN 1 TABLET', '12345678901']) {
    assert.ok(maskeli.includes(kalir), `${kalir} korunmalı:\n${maskeli}`);
  }
  assert.deepEqual(turler, ['tc', 'telefon', 'eposta', 'iban', 'kisi_adi', 'kisi_adresi']);

  // Sağlaması tutmayan 11 hane etiketsizse TC sayılmaz; "TCKN" etiketliyse (OCR okuma hatası) yine maskelenir
  assert.equal(M.metniMaskele('Seri 12345678901').metin, 'Seri 12345678901');
  assert.equal(M.metniMaskele('TCKN: 12345678901').metin, 'TCKN: [TC]');
  // Alıcı bloğunda bitişik ve boşluklu telefon, tek başına e-posta ve IBAN kapanır
  assert.equal(M.metniMaskele('SAYIN\naranacak 05321234567 ya da +90 532 123 45 67').metin, 'SAYIN\n[TELEFON]');
  assert.equal(M.metniMaskele('SAYIN\nbilgi deneme@ornek.com.tr').metin, 'SAYIN\n[E-POSTA]');
  assert.equal(M.metniMaskele('SAYIN\nTR330006100519786457841326').metin, 'SAYIN\n[IBAN]');
  // Eczacı kararı: satıcının telefonu, e-postası ve IBAN'ı okunur kalır
  const satici = ['DENEME ECZA DEPOSU A.Ş.', 'Tel: 0312 444 55 66', 'bilgi@depo.com.tr', 'TR330006100519786457841326'].join('\n');
  assert.equal(M.metniMaskele(satici).metin, satici);
});

test('şahıs şirketi: eczane unvanı kalır; TC görünen blokta kişi adı ve açık adres maskelenir', () => {
  const sahis = M.metniMaskele(['DENEME ECZANESİ', 'Ecz. Ayşe Deneme', 'Deneme Mah. Örnek Cad. No:3', `VKN/TCKN: ${TC}`].join('\n'));
  assert.equal(sahis.metin, ['DENEME ECZANESİ', 'Ecz. [KISI]', '[ADRES]', '[TC]'].join('\n'));
  const kisi = M.metniMaskele(['Alıcı', 'Ayşe Deneme', 'Deneme Mah. Örnek Sok. No:5', `TCKN ${TC}`].join('\n'));
  assert.equal(kisi.metin, ['Alıcı', '[KISI]', '[ADRES]', '[TC]'].join('\n'));
  // Firma alıcı: "Sayın" etiketinin değeri firma unvanıysa kalır
  assert.equal(M.metniMaskele('SAYIN: DENEME ECZANESİ').metin, 'SAYIN: DENEME ECZANESİ');
  assert.equal(M.metniMaskele('Sayın: Ayşe Deneme').metin, 'Sayın: [KISI]');
  // Kayıtlı müşteri adı (kisiselVeriMaske.musteriAdlari biçimi)
  const adlar = new Map([['ayşe', [['ayşe', 'denemeoğlu']]]]);
  assert.equal(M.metniMaskele('Not: AYŞE DENEMEOĞLU için', { adlar }).metin, 'Not: [KISI] için');
  // Karekod: alıcı kimliği TC ise çıkarılır, VKN kalır
  const q = M.qrMaskele({ tedarikci_vkn: VKN, alici_vkn: TC, fatura_no: 'DNM2026000000001', toplam: 10 });
  assert.deepEqual(q, { qr: { tedarikci_vkn: VKN, alici_vkn: null, fatura_no: 'DNM2026000000001', toplam: 10 }, turler: ['tc'] });
});

test('PNG çöz/yaz ve karartma; maskelenemeyen sayfa (konum yok, OCR çalışmadı, görüntü bozuk) gönderilmez', async () => {
  const gri = new Uint8Array(30 * 20).map((_, i) => i % 251);
  const png = M.griPngYaz({ genislik: 30, yukseklik: 20, gri });
  assert.deepEqual(M.pngCoz(png), { genislik: 30, yukseklik: 20, gri });

  const sayfa = KISISEL_SAYFA();
  const { gorseller, turler } = await M.gorselleriMaskele([{ tur: 'image/jpeg', veri: Buffer.from('x') }], { ocr: async () => sayfa });
  assert.deepEqual(turler, ['tc', 'telefon', 'kisi_adi']);
  assert.equal(gorseller[0].tur, 'image/png');
  assert.equal(gorseller[0].maskeli, true);
  const cikti = M.pngCoz(gorseller[0].veri);
  const piksel = (k) => cikti.gri[(k.y + 4) * cikti.genislik + k.x + 4];
  const [firma, vkn, , ad, tc, tel, urun] = sayfa.satirlar;
  for (const k of [tc.kelimeler[1], tel.kelimeler[1], tel.kelimeler[4]]) assert.equal(piksel(k), 0, `${k.metin} karartılmalı`);
  for (const k of ad.kelimeler) assert.notEqual(piksel(k), 60, `${k.metin} silinmeli (yerine eczane adı yazılır)`);
  for (const k of [...firma.kelimeler, ...vkn.kelimeler, ...urun.kelimeler]) assert.equal(piksel(k), 60, `${k.metin} korunmalı`);

  const neden = async (ocr) => { try { await M.gorselleriMaskele([{ tur: 'image/jpeg', veri: Buffer.from('x') }], { ocr }); } catch (e) { return e.neden; } return null; };
  await assert.rejects(M.gorselleriMaskele([{ tur: 'image/jpeg', veri: Buffer.from('x') }], { ocr: async () => ({ png: sayfa.png, satirlar: [] }) }), M.MaskeHatasi);
  assert.equal(await neden(async () => ({ png: sayfa.png, satirlar: [] })), 'konum_yok');
  assert.equal(await neden(async () => { throw new Error('OCR yok'); }), 'ocr_calismadi');
  assert.equal(await neden(async () => ({ png: Buffer.from('bozuk'), satirlar: sayfa.satirlar })), 'goruntu_cozulemedi');
  // Gerçek yerel OCR: bozuk görüntü süreci düşürmez, gönderim reddedilir
  assert.equal(await (async () => {
    try {
      await M.gorselleriMaskele([{ tur: 'image/jpeg', veri: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 7, 7, 0xff, 0xd9]) }]);
    } catch (e) { return e.neden; }
    return null;
  })(), 'ocr_calismadi');
});

test('maskelenmemiş sayfa yapay zekâ istemcisine hiç ulaşmaz', async () => {
  process.env.ANTHROPIC_API_KEY = ['test', 'test', 'test'].join('-');
  let cagri = 0;
  const client = { beta: { messages: { create: async () => { cagri++; } } } };
  try {
    await assert.rejects(yapayZekaIleOku({ gorseller: [{ tur: 'image/jpeg', veri: Buffer.from('x') }], client }), (e) => e.kod === 'maskelenemedi');
    assert.equal(cagri, 0);
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
  }
});

test('kalıcı izin: yalnız yönetici açar/kapatır, şube bazında; açıkken onaysız yükleme maskelenip okunur, kapalıyken bekler', async (t) => {
  process.env.ANTHROPIC_API_KEY = ['test', 'test', 'test'].join('-');
  const giden = [];
  app.locals.faturaSayfaOcr = async () => KISISEL_SAYFA();
  app.locals.faturaOkuyucu = async ({ gorseller, qr }) => {
    giden.push({ gorseller, qr });
    return { okuyan: 'test', veri: { baslik: { tedarikci_ad: 'DENEME ECZA DEPOSU A.Ş.', fatura_no: `IZN${giden.length}`, tarih: '2026-12-05' }, kalemler: [] } };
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
  const kasiyer = await girisliIstemci(s.base, 'kasiyer');
  const subeId = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'eczaci'").get().sube_id;
  const durumu = async (id) => bekle(async () => {
    const d = (await eczaci.get(`/api/faturalar/${id}`)).data;
    return d.durum !== 'okunuyor' && d;
  });

  // Yetki: eczacı ve kasiyer açamaz; kasiyer durumu da göremez; bozuk gövde reddedilir
  assert.equal((await eczaci.put('/api/faturalar/yz-izni', { acik: true })).status, 403);
  assert.equal((await kasiyer.put('/api/faturalar/yz-izni', { acik: true })).status, 403);
  assert.equal((await kasiyer.get('/api/faturalar/yz-izni')).status, 403);
  assert.equal((await admin.put('/api/faturalar/yz-izni', { acik: 'evet' })).status, 400);
  assert.equal((await admin.put('/api/faturalar/yz-izni', { acik: true, sube_id: 99 })).status, 400);
  assert.deepEqual((await eczaci.get('/api/faturalar/yz-izni')).data.kalici_izin, { acik: true, dogrudan: true, kullanici_adi: null, tarih: null }, 'kayıt yokken yapay zekâ kendiliğinden okur');
  assert.equal((await admin.put('/api/faturalar/yz-izni', { acik: false })).data.kalici_izin.acik, false);

  // İzin kapalı: onaysız yükleme gönderilmez, yeniden okuma 409
  const kapali = await eczaci.post('/api/faturalar', { sayfalar: [SAYFA(1)] });
  assert.equal(kapali.status, 201);
  assert.deepEqual([kapali.data.durum, kapali.data.dis_aktarim_onayi_gerekli], ['okunuyor', true]);
  await okumaBitince(eczaci, kapali.data.id);
  assert.equal(giden.length, 0, 'izinsiz belge yalnız bu bilgisayarda okunur');
  assert.equal((await eczaci.post(`/api/faturalar/${kapali.data.id}/yeniden-oku`, {})).status, 409);

  // Yönetici açar: kim ve ne zaman ayar değişikliği kaydında
  const ac = await admin.put('/api/faturalar/yz-izni', { acik: true, dogrudan: false });
  assert.equal(ac.status, 200, JSON.stringify(ac.data));
  assert.equal(ac.data.kalici_izin.acik, true);
  assert.equal(ac.data.kalici_izin.kullanici_adi, 'admin');
  const ayarKaydi = db.prepare("SELECT kullanici_adi, sube_id, detay, tarih FROM islem_kayitlari WHERE kaynak = 'ayar_degisikligi' AND kayit_id = ? ORDER BY id")
    .all(`fatura_yz_kalici_izin:${subeId}`);
  assert.equal(ayarKaydi.length, 2);
  ayarKaydi.shift();
  assert.deepEqual([ayarKaydi[0].kullanici_adi, ayarKaydi[0].sube_id, JSON.parse(ayarKaydi[0].detay)], ['admin', subeId, { once: false, sonra: true }]);
  assert.ok(ayarKaydi[0].tarih);
  assert.equal((await eczaci.get('/api/faturalar/ozet')).data.yz_kalici_izin, true);

  // İzin açık: onaysız yükleme okunur, belge onayı kaydı açılmaz, giden kopya maskeli PNG
  const acik = await eczaci.post('/api/faturalar', { sayfalar: [SAYFA(2)] });
  assert.equal(acik.status, 201);
  assert.equal(acik.data.durum, 'okunuyor');
  assert.equal(acik.data.dis_aktarim_onayi_gerekli, undefined);
  const f = await durumu(acik.data.id);
  assert.equal(f.durum, 'kontrol', JSON.stringify(f.uyarilar));
  assert.equal(giden.length, 1);
  assert.ok(giden[0].gorseller.every((g) => g.maskeli === true && g.tur === 'image/png'));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fatura_dis_aktarim_onaylari WHERE fatura_id = ?').get(acik.data.id).n, 0);
  const maskeKaydi = db.prepare("SELECT kullanici_adi, durum_kodu, detay FROM islem_kayitlari WHERE kaynak = 'fatura_maskeleme' AND kayit_id = ?").get(String(acik.data.id));
  assert.deepEqual([maskeKaydi.kullanici_adi, maskeKaydi.durum_kodu], ['eczaci', 200]);
  assert.deepEqual(JSON.parse(maskeKaydi.detay), { izin: 'kalici_izin', gonderildi: true, maskelenen_turler: ['tc', 'telefon', 'kisi_adi'], sayfa_sayisi: 1 });
  assert.ok(!maskeKaydi.detay.includes(TC) && !maskeKaydi.detay.includes('0532'), 'kayda değer yazılmaz');

  // Açıkken yeniden okuma onaysız başlar; önceden bekleyen belge de okunur
  app.locals.apiSinirlayici.sifirla();
  assert.equal((await eczaci.post(`/api/faturalar/${kapali.data.id}/yeniden-oku`, {})).status, 202);
  await durumu(kapali.data.id);
  assert.equal(giden.length, 2);

  // Şube sınırı: seçim yalnız yapıldığı şubede geçerlidir
  const digerSube = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Deneme Şubesi 2')").run().lastInsertRowid);
  db.prepare('INSERT INTO ayarlar (anahtar, deger) VALUES (?, ?)').run(`fatura_yz_kalici_izin:${digerSube}`, JSON.stringify({ acik: false }));
  db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE kullanici_adi = 'eczaci'").run(digerSube);
  try {
    assert.equal((await eczaci.get('/api/faturalar/yz-izni')).data.kalici_izin.acik, false);
    const diger = await eczaci.post('/api/faturalar', { sayfalar: [SAYFA(3)] });
    assert.deepEqual([diger.data.durum, diger.data.dis_aktarim_onayi_gerekli], ['okunuyor', true]);
    await okumaBitince(eczaci, diger.data.id);
  } finally {
    db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE kullanici_adi = 'eczaci'").run(subeId);
  }
  assert.equal(giden.length, 2);

  // Yönetici kapatır: belge başına onay yolu aynen geri gelir
  assert.equal((await admin.put('/api/faturalar/yz-izni', { acik: false })).data.kalici_izin.acik, false);
  const tekrarKapali = await eczaci.post('/api/faturalar', { sayfalar: [SAYFA(4)] });
  assert.deepEqual([tekrarKapali.data.durum, tekrarKapali.data.dis_aktarim_onayi_gerekli], ['okunuyor', true]);
  await okumaBitince(eczaci, tekrarKapali.data.id);
  assert.equal(giden.length, 2);
  const onayli = await eczaci.post('/api/faturalar', { sayfalar: [SAYFA(5)], dis_aktarim_onayi: true });
  await durumu(onayli.data.id);
  assert.equal(giden.length, 3);
  assert.equal(db.prepare('SELECT kullanildi FROM fatura_dis_aktarim_onaylari WHERE fatura_id = ?').get(onayli.data.id).kullanildi, 1);
  const onayKaydi = JSON.parse(db.prepare("SELECT detay FROM islem_kayitlari WHERE kaynak = 'fatura_maskeleme' AND kayit_id = ?").get(String(onayli.data.id)).detay);
  assert.equal(onayKaydi.izin, 'belge_onayi', 'belge onayıyla gönderimde de maskelenir');
  assert.deepEqual(onayKaydi.maskelenen_turler, ['tc', 'telefon', 'kisi_adi']);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM islem_kayitlari WHERE kaynak = 'ayar_degisikligi' AND kayit_id = ?").get(`fatura_yz_kalici_izin:${subeId}`).n, 3);
});

test('maskelenemeyen belge gönderilmez: yerel okumada kalır, neden kullanıcıya ve işlem kaydına yazılır', async (t) => {
  process.env.ANTHROPIC_API_KEY = ['test', 'test', 'test'].join('-');
  let cagri = 0;
  app.locals.faturaSayfaOcr = async () => ({ png: KISISEL_SAYFA().png, satirlar: [] });
  app.locals.faturaOkuyucu = async () => {
    cagri++;
    return { okuyan: 'test', veri: { baslik: {}, kalemler: [] } };
  };
  const s = await sunucuBaslat();
  t.after(async () => {
    delete process.env.ANTHROPIC_API_KEY;
    delete app.locals.faturaOkuyucu;
    delete app.locals.faturaSayfaOcr;
    await s.kapat();
  });
  const eczaci = await girisliIstemci(s.base, 'eczaci');
  require('./helpers').bilgisayarOkusun();
  for (const onay of [true, false]) {
    if (!onay) {
      const admin = await girisliIstemci(s.base, 'admin');
      assert.equal((await admin.put('/api/faturalar/yz-izni', { acik: true, dogrudan: false })).status, 200);
    }
    const r = await eczaci.post('/api/faturalar', { sayfalar: [SAYFA(onay ? 10 : 11)], ...(onay ? { dis_aktarim_onayi: true } : {}) });
    assert.equal(r.data.durum, 'okunuyor');
    const f = await bekle(async () => {
      const d = (await eczaci.get(`/api/faturalar/${r.data.id}`)).data;
      return d.durum !== 'okunuyor' && d;
    });
    assert.equal(f.durum, 'bekliyor');
    assert.match(f.uyarilar.join(' '), /kişisel bilgiler maskelenemedi/);
    assert.equal(cagri, 0, 'dış okuyucu çağrılmadı');
    const okuma = db.prepare('SELECT durum, hata_kodu FROM fatura_okuma_kayitlari WHERE fatura_id = ? ORDER BY id DESC').get(r.data.id);
    assert.deepEqual([okuma.durum, okuma.hata_kodu], ['hata', 'maskelenemedi']);
    const kayit = db.prepare("SELECT durum_kodu, detay FROM islem_kayitlari WHERE kaynak = 'fatura_maskeleme' AND kayit_id = ?").get(String(r.data.id));
    assert.equal(kayit.durum_kodu, 422);
    assert.deepEqual(JSON.parse(kayit.detay), { izin: onay ? 'belge_onayi' : 'kalici_izin', gonderildi: false, maskelenen_turler: [], neden: 'konum_yok', sayfa_sayisi: 1 });
  }
});

test('varsayılan ayarda fotoğraf gerçek okuyucu yolundan olduğu gibi gider; maskeleme seçiliyken maskesiz sayfa gidemez', async (t) => {
  process.env.ANTHROPIC_API_KEY = ['test', 'test', 'test'].join('-');
  const istekler = [];
  // faturaOkuyucu yerine istemci sahtelenir: yapayZekaIleOku içindeki kapı da sınanır
  app.locals.faturaYzIstemcisi = { beta: { messages: { create: async (govde) => {
    istekler.push(govde);
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify({ tedarikci_ad: 'DENEME ECZA DEPOSU A.Ş.', fatura_no: 'DNM2026000000777', tarih: '2026-12-05', toplam: 110, kdv: 10, kdv_haric: 100,
      kalemler: [{ urun_adi: 'DENEME KREM', miktar: 1, birim_fiyat: 100, kdv_orani: 10, tutar: 100 }] }) }] };
  } } } };
  db.prepare("DELETE FROM ayarlar WHERE anahtar LIKE 'fatura_yz_kalici_izin:%'").run();
  const s = await sunucuBaslat();
  t.after(async () => {
    delete process.env.ANTHROPIC_API_KEY;
    delete app.locals.faturaYzIstemcisi;
    db.prepare("DELETE FROM ayarlar WHERE anahtar LIKE 'fatura_yz_kalici_izin:%'").run();
    await s.kapat();
  });
  const eczaci = await girisliIstemci(s.base, 'eczaci');
  const sayfa = SAYFA('dogrudan-gercek-yol');
  const r = await eczaci.post('/api/faturalar', { sayfalar: [sayfa] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const f = await bekle(async () => {
    const d = (await eczaci.get(`/api/faturalar/${r.data.id}`)).data;
    return d.durum !== 'okunuyor' && d;
  });
  assert.equal(istekler.length, 1, JSON.stringify(f.uyarilar));
  assert.equal(istekler[0].messages[0].content[0].source.data, sayfa.split(',')[1]);
  assert.equal(f.fatura_no, 'DNM2026000000777');
  assert.equal(f.okuyan, 'anthropic');
  assert.doesNotMatch(f.uyarilar.join(' '), /okuyamadı|maskelen/);
  const maskesiz = [{ tur: 'image/jpeg', veri: Buffer.from('sentetik') }];
  await assert.rejects(yapayZekaIleOku({ gorseller: maskesiz, client: app.locals.faturaYzIstemcisi }), { kod: 'maskelenemedi' });
  assert.equal(istekler.length, 1);
});

test('sahte dış sağlayıcıya giden istekte kişisel bilgi yok: gerçek yerel OCR ile maskelenen görüntü yeniden okunur', async (t) => {
  process.env.ANTHROPIC_API_KEY = ['test', 'test', 'test'].join('-');
  const istekler = [];
  app.locals.faturaYzIstemcisi = {
    beta: {
      messages: {
        create: async (govde) => {
          istekler.push(govde);
          return {
            stop_reason: 'end_turn',
            content: [{ type: 'text', text: JSON.stringify({ tedarikci_ad: 'DENEME ECZA DEPOSU A.Ş.', tedarikci_vkn: null, fatura_no: 'DNM2026000000123', tarih: '2026-12-05', vade_tarihi: null, ettn: null, para_birimi: 'TRY', belge_tipi: 'alis', kdv_haric: 600, iskonto: null, kdv: null, toplam: null, notlar: null, kalemler: [] }) }]
          };
        }
      }
    }
  };
  const s = await sunucuBaslat();
  t.after(async () => {
    delete process.env.ANTHROPIC_API_KEY;
    delete app.locals.faturaYzIstemcisi;
    await s.kapat();
  });
  const admin = await girisliIstemci(s.base, 'admin');
  assert.equal((await admin.put('/api/faturalar/yz-izni', { acik: true, dogrudan: false })).status, 200);
  const eczaci = await girisliIstemci(s.base, 'eczaci');
  const qr = JSON.stringify({ vkntckn: VKN, avkntckn: TC, no: 'DNM2026000000123', tarih: '05.12.2026', parabirimi: 'TRY', malhizmettoplam: '600,00' });
  const r = await eczaci.post('/api/faturalar', { sayfalar: [`data:image/png;base64,${fs.readFileSync(ORNEK).toString('base64')}`], qr });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const f = await bekle(async () => {
    const d = (await eczaci.get(`/api/faturalar/${r.data.id}`)).data;
    return d.durum !== 'okunuyor' && d;
  });
  assert.equal(istekler.length, 1, JSON.stringify(f.uyarilar));
  const govde = JSON.stringify(istekler[0]);
  assert.ok(!govde.includes(TC), 'karekoddaki alıcı TC gönderilmedi');
  assert.ok(govde.includes(VKN), 'firma VKN gönderildi');
  assert.equal(f.tedarikci_vkn, VKN, 'karekod değerleri yerelde yeniden uygulanır');
  const gorsel = istekler[0].messages[0].content.find((c) => c.type === 'image');
  assert.equal(gorsel.source.media_type, 'image/png');
  const gonderilen = Buffer.from(gorsel.source.data, 'base64');
  assert.ok(!gonderilen.equals(fs.readFileSync(ORNEK)), 'özgün değil maskeli kopya gider');
  assert.deepEqual(fs.readFileSync(path.join(process.env.ECZAM_FATURA_KLASORU, String(r.data.id), '1.png')), fs.readFileSync(ORNEK), 'özgün sayfa değişmez');

  // Giden görüntü yerel OCR ile yeniden okunur: kişisel bilgi görünmez, fatura bilgisi okunur
  const T = require('tesseract.js');
  const dil = path.join(path.dirname(require.resolve('@tesseract.js-data/tur/package.json')), '4.0.0_best_int');
  const isci = await T.createWorker('tur', 1, { langPath: dil, gzip: true, cacheMethod: 'none', errorHandler: () => {} });
  let okunan;
  try {
    okunan = (await isci.recognize(gonderilen)).data.text;
  } finally {
    await isci.terminate();
  }
  for (const gizli of [TC, '0532', '123 45', 'ayse', 'TR33', 'Ayşe', 'Örnek Mah']) assert.ok(!okunan.includes(gizli), `${gizli} görüntüde kalmamalı:\n${okunan}`);
  for (const kalir of ['DENEME ECZA DEPOSU', VKN, 'DENEME URUN', '8699546090115', '444 55']) assert.ok(okunan.includes(kalir), `${kalir} okunmalı:\n${okunan}`);
  const kayit = JSON.parse(db.prepare("SELECT detay FROM islem_kayitlari WHERE kaynak = 'fatura_maskeleme' AND kayit_id = ?").get(String(r.data.id)).detay);
  assert.deepEqual(kayit.maskelenen_turler, ['tc', 'telefon', 'eposta', 'iban', 'kisi_adi', 'kisi_adresi']);
});

test('kuyruk: kalıcı izin açıkken yerelde okunamayan fotoğraflı taslak onay sorulmadan maskelenip okunur', async (t) => {
  process.env.ANTHROPIC_API_KEY = ['test', 'test', 'test'].join('-');
  const giden = [];
  app.locals.faturaSayfaOcr = async () => KISISEL_SAYFA();
  app.locals.faturaOkuyucu = async ({ gorseller }) => {
    giden.push(gorseller);
    return { okuyan: 'test', veri: { baslik: { fatura_no: 'IZNKUYRUK1', tarih: '2026-12-05' }, kalemler: [] } };
  };
  const s = await sunucuBaslat();
  t.after(async () => {
    await K.bosalinca();
    delete process.env.ANTHROPIC_API_KEY;
    delete app.locals.faturaOkuyucu;
    delete app.locals.faturaSayfaOcr;
    await s.kapat();
    fs.rmSync(GECICI, { recursive: true, force: true });
  });
  const admin = await girisliIstemci(s.base, 'admin');
  const eczaci = await girisliIstemci(s.base, 'eczaci');
  assert.equal((await admin.put('/api/faturalar/yz-izni', { acik: true, dogrudan: false })).status, 200);
  app.locals.apiSinirlayici.sifirla();
  const is = await eczaci.post('/api/faturalar/kuyruk', { kip: 'ayri', belge_sayisi: 1 });
  assert.equal(is.status, 201, JSON.stringify(is.data));
  const veri = Buffer.from(SAYFA(20).split(',')[1], 'base64');
  const b = await eczaci.post(`/api/faturalar/kuyruk/${is.data.is.id}/belge`, { sira: 1, ad: 'belge-1', veri: veri.toString('base64') });
  assert.ok([200, 201].includes(b.status), JSON.stringify(b.data));
  await K.bosalinca();
  const d = (await eczaci.get(`/api/faturalar/kuyruk/${is.data.is.id}`)).data;
  const faturaId = d.gruplar?.[0]?.fatura_id;
  assert.ok(faturaId, JSON.stringify(d));
  const f = await bekle(async () => {
    const x = (await eczaci.get(`/api/faturalar/${faturaId}`)).data;
    return x.durum !== 'okunuyor' && x;
  });
  assert.equal(giden.length, 1, JSON.stringify(f.uyarilar));
  assert.ok(giden[0].every((g) => g.maskeli === true));
  assert.equal(f.fatura_no, 'IZNKUYRUK1');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fatura_dis_aktarim_onaylari WHERE fatura_id = ?').get(faturaId).n, 0);
});

test('doğrudan gönderim: fotoğraf değişmeden gider, yerel okuma çalışmaz; yapay zekâ okuyamazsa bilgisayar okur', async (t) => {
  process.env.ANTHROPIC_API_KEY = ['test', 'test', 'test'].join('-');
  let ocr = 0;
  let bozuk = false;
  const giden = [];
  app.locals.faturaSayfaOcr = async () => { ocr++; return KISISEL_SAYFA(); };
  app.locals.faturaOkuyucu = async ({ gorseller }) => {
    if (bozuk) throw new Error('ag yok');
    giden.push(gorseller);
    return { okuyan: 'test', veri: { baslik: { tedarikci_ad: 'DENEME ECZA DEPOSU A.Ş.', fatura_no: `DGR${giden.length}`, tarih: '2026-12-05' }, kalemler: [] } };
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
  const yolla = async (n) => {
    const r = await eczaci.post('/api/faturalar', { sayfalar: [SAYFA(n)] });
    return bekle(async () => { const d = (await eczaci.get(`/api/faturalar/${r.data.id}`)).data; return d.durum !== 'okunuyor' && d; });
  };
  // Hiçbir ayar yapılmadan: anahtar varsa doğrudan okur
  db.prepare("DELETE FROM ayarlar WHERE anahtar LIKE 'fatura_yz_kalici_izin:%'").run();
  assert.equal((await yolla(89)).fatura_no, 'DGR1');
  assert.deepEqual([ocr, giden.length], [0, 1], 'yerel okuma beklenmez, onay istenmez');
  // Doğrudan alanı olmayan eski kayıt da doğrudan sayılır
  db.prepare('INSERT INTO ayarlar (anahtar, deger) VALUES (?, ?)').run(`fatura_yz_kalici_izin:${db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'eczaci'").get().sube_id}`, JSON.stringify({ acik: true, tarih: '2026-12-01T00:00:00.000Z' }));
  assert.equal((await eczaci.get('/api/faturalar/yz-izni')).data.kalici_izin.dogrudan, true);
  giden.length = 0;

  assert.equal((await admin.put('/api/faturalar/yz-izni', { acik: true, dogrudan: 'evet' })).status, 400);
  assert.equal((await admin.put('/api/faturalar/yz-izni', { acik: false, dogrudan: true })).data.kalici_izin.dogrudan, false, 'izinsiz doğrudan gönderim olmaz');
  assert.equal((await admin.put('/api/faturalar/yz-izni', { acik: true })).data.kalici_izin.dogrudan, false, 'kendiliğinden açılmaz');
  assert.equal((await admin.put('/api/faturalar/yz-izni', { acik: true, dogrudan: true })).data.kalici_izin.dogrudan, true);

  const f = await yolla(90);
  assert.equal(f.fatura_no, 'DGR1');
  assert.equal(ocr, 0, 'yerel okuma beklenmez');
  assert.equal(`data:image/jpeg;base64,${giden[0][0].veri.toString('base64')}`, SAYFA(90));
  const kayit = db.prepare("SELECT detay FROM islem_kayitlari WHERE kaynak = 'fatura_maskeleme' AND kayit_id = ?").get(String(f.id));
  assert.equal(JSON.parse(kayit.detay).maskesiz, true, 'maskesiz gönderim kayda geçer');

  bozuk = true;
  const g = await yolla(91);
  assert.equal(ocr, 1, 'yapay zekâ okuyamayınca bilgisayar okur');
  assert.match(g.uyarilar.join(' '), /Yapay zekâ okuyamadı/);

  assert.equal((await admin.put('/api/faturalar/yz-izni', { acik: true })).data.kalici_izin.dogrudan, false);
  bozuk = false;
  await yolla(92);
  assert.equal(ocr, 2, 'kapatılınca yeniden maskelenir');
  await admin.put('/api/faturalar/yz-izni', { acik: false });
});
