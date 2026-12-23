// Öğrenen fatura okuma: yerel OCR -> kurallar -> güven puanı; yapay zekâ yalnız gerektiğinde sorulur ve cevaptan
// depo (VKN) bazında öğrenilir. Gerçek model çağrısı yapılmaz (sahte okuyucu); bütün veriler uydurmadır.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const GECICI = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-ogr-'));
process.env.ECZAM_FATURA_KLASORU = path.join(GECICI, 'gorseller');
process.env.ECZAM_FATURA_OZGUN_DIZINI = path.join(GECICI, 'ozgun');
process.env.ECZAM_FATURA_KUYRUK_DIZINI = path.join(GECICI, 'kuyruk');
process.env.ECZAM_AI_ANAHTAR_DOSYASI = path.join(GECICI, 'olmayan-ayar');
delete process.env.OPENAI_API_KEY;

const { sunucuBaslat, girisliIstemci, okumaBitince } = require('./helpers');
const app = require('../server/app');
const { db } = require('../server/db');
const M = require('../server/faturaKisiselMaske');
const OG = require('../server/faturaOgrenme');
const { metindenFaturaCoz } = require('../server/faturaMetinCoz');
const { SEMA, normalize } = require('../server/faturaOku');

const VKN = '1234567890';
const SAYFA = (n) => `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from(`ogr-${n}`), Buffer.alloc(200, 5), Buffer.from([0xff, 0xd9])]).toString('base64')}`;
const bekle = async (fn, sinir = 400) => {
  for (let i = 0; i < sinir; i++) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error('zaman asimi');
};

// Maskeleme için sahte sayfa: firma unvanı ve VKN satırı (kişisel bilgi yok)
function sahteSayfa() {
  const genislik = 400;
  const yukseklik = 120;
  const gri = new Uint8Array(genislik * yukseklik).fill(255);
  const satirlar = [['DENEME ECZA DEPOSU A.S.', 10], [`VKN: ${VKN}`, 30], ['DENEME 20MG TABLET 10 500,00', 60]].map(([metin, y]) => {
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

const ocrMetni = (no, { vade = false } = {}) => [
  'DENEME ECZA DEPOSU A.S.',
  `VKN: ${VKN}`,
  `Fatura No: DEN2026${no}`,
  'Fatura Tarihi: 05.12.2026',
  ...(vade ? ['Ortalama Vade 04.02.2027'] : []),
  'Sıra Ürün Adı Barkod Miktar Birim Birim Fiyat İsk% KDV% KDV Tutarı Tutar',
  '1 DENEME 20NG TABLET 8699546090115 10 KUTU 50,00 %0 %10 50,00 500,00',
  'Mal Hizmet Toplam Tutarı: 500,00 TL',
  'Hesaplanan KDV: 50,00 TL',
  'Ödenecek Tutar: 550,00 TL'
].join('\n');
const yzCevabi = (no, ek = {}) => normalize({
  tedarikci_ad: 'DENEME ECZA DEPOSU A.S.', tedarikci_vkn: VKN, fatura_no: `DEN2026${no}`, tarih: '2026-12-05',
  mal_hizmet_toplam: 500, kdv_haric: 500, kdv: 50, toplam: 550, odeme_sekli: 'haftalik', odeme_dayanak: 'Haftalık ödeme, Cuma',
  kalemler: [{ urun_adi: 'DENEME 20MG TABLET', barkod: '8699546090115', miktar: 10, birim: 'KUTU', birim_fiyat: 50, iskonto_orani: 0, kdv_orani: 10, kdv_tutari: 50, tutar: 500 }],
  ...ek
});

test('yapay zekâ şeması ödeme şeklini ve dayanağını ister; metin ve etiket farkı çıkarılır', () => {
  assert.ok(SEMA.required.includes('odeme_sekli') && SEMA.required.includes('odeme_dayanak'));
  assert.ok((JSON.stringify(SEMA).match(/"anyOf"/g) || []).length <= 16);
  assert.deepEqual(normalize({ odeme_sekli: 'belirsiz' }).baslik.odeme_sekli, null);
  assert.deepEqual(OG.metinFarklari('DENEME 20NG TABLET', 'DENEME 20MG TABLET'), [['20NG', '20MG']]);
  assert.deepEqual(OG.metinFarklari('DENEME TABLET', 'BAMBAŞKA ÜRÜN'), [], 'tamamen farklı ad kural olmaz');
  const metin = ocrMetni('01', { vade: true });
  assert.equal(OG.etiketBul(metin, '2027-02-04'), 'ortalama vade');
  assert.equal(OG.etiketleTarihBul(metin, 'ortalama vade'), '2027-02-04');
  const yerel = metindenFaturaCoz(ocrMetni('01'));
  assert.equal(OG.guvenPuani(yerel), 100);
  assert.equal(OG.guvenPuani({ baslik: {}, kalemler: [] }) < OG.ESIK, true);
  assert.deepEqual(OG.kritikFarklar(yerel, yzCevabi('01')), []);
  assert.deepEqual(OG.kritikFarklar(yerel, yzCevabi('01', { toplam: 551 })), ['toplam']);
});

test('depo 3 tutarlı faturadan sonra öğrenilir; yapay zekâya sorulmaz, kurallar ve ödeme şekli yerelde uygulanır', async (t) => {
  process.env.ANTHROPIC_API_KEY = ['test', 'test', 'test'].join('-');
  const giden = [];
  let no = '';
  app.locals.faturaSayfaOcr = async () => sahteSayfa();
  app.locals.faturaOkuyucu = async ({ gorseller }) => {
    giden.push(gorseller);
    return { okuyan: 'test', veri: yzCevabi(no), kullanim: { saglayici: 'anthropic', model: 'sentetik-model', giris: 17, cikis: 9 } };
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
  const subeId = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'eczaci'").get().sube_id;
  assert.equal((await admin.put('/api/faturalar/yz-izni', { acik: true })).status, 200);
  const durumu = async (id) => bekle(async () => {
    const d = (await eczaci.get(`/api/faturalar/${id}`)).data;
    return d.durum !== 'okunuyor' && d;
  });

  // Ayar: varsayılan "yalnız emin değilse"; yalnız yönetici değiştirir
  let o = (await eczaci.get('/api/faturalar/ogrenme')).data;
  assert.deepEqual([o.kip, o.depolar], ['emin_degilse', []]);
  assert.equal((await eczaci.put('/api/faturalar/ogrenme', { kip: 'kapali' })).status, 403);
  assert.equal((await admin.put('/api/faturalar/ogrenme', { kip: 'bazen' })).status, 400);

  // Öğrenme: ilk üç fatura yapay zekâya gider ve yerel sonuçla karşılaştırılır
  for (let i = 1; i <= 3; i++) {
    no = String(i).padStart(2, '0');
    const r = await eczaci.post('/api/faturalar', { sayfalar: [SAYFA(i)], ocr_metin: ocrMetni(no) });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.durum, 'okunuyor');
    await durumu(r.data.id);
    assert.equal(giden.length, i);
    assert.ok(giden[i - 1].every((g) => g.maskeli === true), 'yalnız maskeli görüntü gider');
  }
  o = (await eczaci.get('/api/faturalar/ogrenme')).data;
  assert.equal(o.depolar.length, 1);
  assert.equal((await admin.get('/api/faturalar/yz-kullanim')).data.cagri, 3);
  assert.equal((await admin.get('/api/faturalar/yz-kullanim')).data.giris, 51);
  assert.ok(OG.gecmis(subeId, VKN)[0].faturalar.length > 0);
  const d = o.depolar[0];
  assert.deepEqual([d.vkn, d.durum, d.ardisik_uyum, d.yz_cagrisi, d.odeme_sekli, d.odeme_ogrenildi], [VKN, 'ogrenildi', 3, 3, 'haftalik', true]);
  assert.deepEqual(db.prepare('SELECT tur, kaynak, anahtar, deger, sayac FROM fatura_ogrenme_kurallari').all().map((k) => ({ ...k })),
    [{ tur: 'metin', kaynak: 'yapay_zeka', anahtar: '20NG', deger: '20MG', sayac: 2 }], 'ikinci cevaptan sonra kural yerelde uygulanır');

  // Öğrenilmiş depo: yapay zekâya sorulmaz; metin kuralı ve ödeme şekli yerelde uygulanır
  const r4 = await eczaci.post('/api/faturalar', { sayfalar: [SAYFA(4)], ocr_metin: ocrMetni('04') });
  assert.equal(r4.status, 201);
  assert.equal(r4.data.okuyan, 'yerel-ocr');
  const f4 = (await eczaci.get(`/api/faturalar/${r4.data.id}`)).data;
  assert.equal(giden.length, 3, 'yapay zekâ çağrılmadı');
  assert.equal(f4.kalemler[0].urun_adi, 'DENEME 20MG TABLET');
  assert.equal(f4.odeme_sekli, 'haftalik');
  assert.match(f4.odeme_sekli_dayanak, /Öğrenilen depo kuralı/);
  assert.equal((await eczaci.get('/api/faturalar/ogrenme')).data.depolar[0].yerel_okuma, 1);

  // Gizlilik: öğrenme tablolarında yalnız VKN, kural ve sayaçlar
  const tablo = JSON.stringify(db.prepare('SELECT * FROM fatura_ogrenme_depolari').all());
  assert.ok(!/DEN2026|550|ECZA/.test(tablo), tablo);

  // Kullanıcı düzeltmesi en güçlüdür: ödeme şeklini elle değiştirmek depoyu yeniden öğrenme moduna alır
  const od = await eczaci.put(`/api/faturalar/${r4.data.id}/odeme-sekli`, { odeme_sekli: 'pesin', revizyon: f4.revizyon });
  assert.equal(od.status, 200, JSON.stringify(od.data));
  const d2 = (await eczaci.get('/api/faturalar/ogrenme')).data.depolar[0];
  assert.deepEqual([d2.durum, d2.ardisik_uyum, d2.odeme_sekli, d2.odeme_kaynak, d2.kullanici_duzeltmesi], ['ogreniyor', 0, 'pesin', 'kullanici', 1]);

  // Yeniden öğrenmede yapay zekâ sorulur; "haftalık" cevabı kullanıcının "peşin" kuralını ezmez
  no = '05';
  const r5 = await eczaci.post('/api/faturalar', { sayfalar: [SAYFA(5)], ocr_metin: ocrMetni('05') });
  await durumu(r5.data.id);
  assert.equal(giden.length, 4);
  const f5 = (await eczaci.get(`/api/faturalar/${r5.data.id}`)).data;
  assert.equal(f5.odeme_sekli, 'pesin');
  assert.equal((await eczaci.get('/api/faturalar/ogrenme')).data.depolar[0].odeme_kaynak, 'kullanici');

  // Tutarsız cevap sayacı sıfırlar
  app.locals.faturaOkuyucu = async () => {
    giden.push([]);
    return { okuyan: 'test', veri: yzCevabi('06', { toplam: 999 }) };
  };
  const r6 = await eczaci.post('/api/faturalar', { sayfalar: [SAYFA(6)], ocr_metin: ocrMetni('06') });
  await durumu(r6.data.id);
  assert.equal((await eczaci.get('/api/faturalar/ogrenme')).data.depolar[0].ardisik_uyum, 0);

  // "Kapalı": yapay zekâya hiç sorulmaz
  assert.equal((await admin.put('/api/faturalar/ogrenme', { kip: 'kapali' })).status, 200);
  const r7 = await eczaci.post('/api/faturalar', { sayfalar: [SAYFA(7)], ocr_metin: ocrMetni('07') });
  assert.equal(r7.data.okuyan, 'yerel-ocr');
  assert.equal(giden.length, 5);
  assert.equal(OG.kipOku(subeId), 'kapali');

  // Sıfırlama yalnız yönetici
  assert.equal((await eczaci.del(`/api/faturalar/ogrenme/${VKN}`)).status, 403);
  assert.equal((await admin.del(`/api/faturalar/ogrenme/${VKN}`)).status, 204);
  assert.equal((await admin.del(`/api/faturalar/ogrenme/${VKN}`)).status, 404);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM fatura_ogrenme_kurallari').get().n, 0);

  // Ücretlenebilen başarısız yanıtın tokenları fatura düzeyinde kaybolmaz.
  await admin.put('/api/faturalar/ogrenme', { kip: 'her_zaman' });
  app.locals.faturaOkuyucu = async () => {
    throw Object.assign(new Error('Sentetik sağlayıcı hatası'), { yzKullanimi: { saglayici: 'anthropic', model: 'sentetik-model', giris: 21, cikis: 5 } });
  };
  const hatali = await eczaci.post('/api/faturalar', { sayfalar: [SAYFA(8)], ocr_metin: ocrMetni('08') });
  const yedek = await okumaBitince(admin, hatali.data.id);
  // Yapay zekâ hatasında telefonun yerel okuması kullanılır, hata uyarıda görünür
  assert.deepEqual([yedek.durum, yedek.okuyan], ['kontrol', 'yerel-ocr']);
  assert.match(yedek.uyarilar[0], /Yapay zekâ okuyamadı/);
  const kullanim = (await admin.get(`/api/faturalar/${hatali.data.id}/yz-kullanim`)).data;
  assert.equal(kullanim.basarisiz_tokenlu, 1);
  assert.equal(kullanim.giris, 21);
  assert.equal(kullanim.cikis, 5);
  assert.equal(kullanim.satirlar[0].model, 'sentetik-model');
});

test('etiket kuralı: yapay zekânın bulduğu vade satırı öğrenilir ve yerelde uygulanır', () => {
  const subeId = db.prepare('SELECT id FROM subeler ORDER BY id LIMIT 1').get().id;
  // Yerel okuma vadeyi bulamadı sayılır; yapay zekâ "Ortalama Vade" satırındaki tarihi verdi
  for (let i = 0; i < OG.KURAL_SAYISI; i++) {
    const yerel = OG.yerelKarar(subeId, metindenFaturaCoz(ocrMetni('E1', { vade: true })), ocrMetni('E1', { vade: true }));
    yerel.sonuc.baslik.vade_tarihi = null;
    OG.yzIleKarsilastir(subeId, yerel, yzCevabi('E1', { vade_tarihi: '2027-02-04' }));
  }
  const kural = db.prepare("SELECT anahtar, deger FROM fatura_ogrenme_kurallari WHERE tur = 'etiket'").get();
  assert.deepEqual({ ...kural }, { anahtar: 'ortalama vade', deger: 'vade_tarihi' });
  const sonuc = metindenFaturaCoz(ocrMetni('E2', { vade: true }));
  sonuc.baslik.vade_tarihi = null;
  OG.kurallariUygula(subeId, sonuc, ocrMetni('E2', { vade: true }));
  assert.equal(sonuc.baslik.vade_tarihi, '2027-02-04');
  OG.sifirla(subeId, VKN);
});
