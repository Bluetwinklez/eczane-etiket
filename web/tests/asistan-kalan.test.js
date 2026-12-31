// Yalnız bellek içi sentetik kayıtlar; gerçek anlama ve iki sohbet yolu birlikte sınanır.
const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-26T09:00:00Z') });
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { sinavKur, ekle } = require('./asistanSinavi');
const app = require('../server/app');
const { db } = require('../server/db');
const { okumaAnla } = require('../server/asistan/okumaAnla');
const { yazmaAnla } = require('../server/asistan/yazmaAnla');
const user = { id: 1, rol: 'admin', sube_id: 1 };
let sunucu, c;
before(async () => {
  sinavKur({ ikiSube: false });
  db.exec('DELETE FROM giderler');
  for (const [tarih, kategori, aciklama, tutar] of [
    ['2026-12-05', 'kira', 'Sentetik kira', 12000], ['2026-12-20', 'diger', 'Sentetik kargo', 300],
    ['2026-12-22', 'diger', 'Sentetik tabela', 13000], ['2026-12-25', 'fatura', 'Sentetik su', 100],
    ['2026-12-26', 'diger', 'Sentetik temizlik', 250], ['2026-12-26', 'diger', 'Sentetik kargo', 50],
    ['2026-11-05', 'kira', 'Sentetik kira', 11000], ['2026-11-10', 'diger', 'Sentetik kargo', 500],
    ['2026-11-28', 'fatura', 'Sentetik elektrik', 900], ['2026-10-05', 'kira', 'Sentetik kira', 10000]
  ]) ekle('giderler', { sube_id: 1, tarih, kategori, aciklama, tutar });
  app.locals.asistanIstemcisi = new Proxy({}, { get() { throw new Error('Dış hizmet çağrılmamalı'); } });
  sunucu = await sunucuBaslat();
  c = await girisliIstemci(sunucu.base, 'admin');
  require('../server/asistan/izinler').yetkiYaz(1, 'sor', { kullanici_adi: 'admin' });
});
after(async () => { delete app.locals.asistanIstemcisi; await sunucu?.kapat(); });
async function sor(metin, mobil = false) {
  // Gerçek soru/onay sınırları korunur; saat ilerletilir.
  mock.timers.tick(61_000);
  app.locals.apiSinirlayici.sifirla();
  const r = await c.post('/api/asistan', { ...(mobil ? { mobilYerel: true } : { pencere: true }), mesajlar: [{ rol: 'kullanici', metin }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data;
}
const buyuk = [/En büyük kayıt: Sentetik tabela, 13\.000,00 TL/, /Dönemin toplamı: 25\.700,00 TL, 6 kayıt/];
// Cümle, anlama sonucu, gerçek yanıtta beklenen rakamlar, varsa dönem ve tür.
// İlk çalıştırmada yanlış olanlar: 9, 16, 19, 20, 21, 22, 23, 24.
// 9/16/19–22 ay toplamına, 23/24 ise null sonucuna gidiyordu.
const SORULAR = [
  ['bu ay en büyük giderimiz ne?', 'enBuyukGider', buyuk],
  ['bu ayın en yüksek masrafı hangisi?', 'enBuyukGider', buyuk],
  ['bu ay en çok hangi kategoriye para harcadık?', 'enBuyukGider', [/En çok harcanan tür: Diğer, 13\.600,00 TL/]],
  ['paramız en çok nereye gidiyor?', 'enBuyukGider', buyuk],
  ['gecen ay en buyuk gider hangisiydi?', 'enBuyukGider', [/Sentetik kira, 11\.000,00 TL/], '2026-11-01'],
  ['ekim ayında en büyük gider neydi?', 'enBuyukGider', [/Sentetik kira, 10\.000,00 TL/], '2026-10-01'],
  ['bu ay kira giderimiz ne kadar?', 'giderAra', [/Toplam: 12\.000,00 TL/, /1 kayıt/], '2026-12-01', 'kira'],
  ['gecen ay elektrik gideri kac lira?', 'giderAra', [/Toplam: 900,00 TL/, /1 kayıt/], '2026-11-01', 'elektrik'],
  ['kasım ayındaki kargo masrafımız ne kadar?', 'giderAra', [/Toplam: 500,00 TL/, /1 kayıt/], '2026-11-01', 'kargo'],
  ['bugün ne kadar harcadık?', 'giderAra', [/Toplam: 300,00 TL/, /2 kayıt/], '2026-12-26'],
  ['bugun toplam giderimiz kac tl?', 'giderAra', [/Toplam: 300,00 TL/, /2 kayıt/], '2026-12-26'],
  ['bu ay ne kadar masraf yaptık?', 'gider.ozet', [/25\.700,00 TL/]],
  ['geçen ayın gider toplamı kaç lira?', 'gider.ozet', [/12\.400,00 TL/]],
  ['aralık ayında toplam ne kadar harcadık?', 'gider.ozet', [/25\.700,00 TL/]],
  ['bu ay giderler gecen aya gore artti mi?', 'giderKiyasi', [/Gider arttı\. Fark: 14\.200,00 TL/, /11\.500,00 TL/]],
  ['kasım ile ekim giderlerini karşılaştırır mısın?', 'giderKiyasi', [/Gider arttı\. Fark: 2\.400,00 TL/, /12\.400,00 TL/, /10\.000,00 TL/]],
  ['bu ayki kargo masrafı geçen aya göre ne kadar arttı?', 'giderKiyasi', [/Gider azaldı\. Fark: 150,00 TL/]],
  ['bugün düne göre giderimiz arttı mı?', 'giderKiyasi', [/Gider arttı\. Fark: 200,00 TL/, /300,00 TL/, /100,00 TL/]],
  ['bu ay kaç gider kaydı var?', 'giderAra', [/6 kayıt/], '2026-12-01'],
  ['geçen ay kaç tane masraf girdik?', 'giderAra', [/3 kayıt/], '2026-11-01'],
  ['bugün kaç gider yazdık?', 'giderAra', [/2 kayıt/], '2026-12-26'],
  ['en son giderimiz neydi?', 'giderAra', [/Son gider/, /Sentetik kargo/, /50,00 TL/, /26\.12\.2026/]],
  ['geçen ayki son kargo giderini gösterir misin?', 'giderAra', [/Son gider/, /Sentetik kargo/, /500,00 TL/, /10\.11\.2026/], '2026-11-01', 'kargo'],
  ['bu ay en buyuk gder hangisi?', 'enBuyukGider', buyuk],
  ['bu ay gidrler ne kadar?', 'gider.ozet', [/25\.700,00 TL/]],
];
for (const [cumle, tur, desenler, baslangic, soz] of SORULAR) test(`gider: ${cumle}`, async (t) => {
  const anlama = okumaAnla(user, cumle);
  t.diagnostic(JSON.stringify(anlama));
  assert.ok(anlama?.[tur] || anlama?.ad === tur, `${cumle}: ${JSON.stringify(anlama)}`);
  if (baslangic) assert.equal(anlama[tur].baslangic, baslangic);
  if (soz) assert.equal(anlama[tur].soz, soz);
  for (const mobil of [false, true]) {
    const r = await sor(cumle, mobil);
    assert.equal(r.kaynak, 'yerel');
    assert.equal(r.onaylar, undefined);
    for (const desen of desenler) assert.match(JSON.stringify(r), desen, cumle);
  }
});

for (const [cumle, metin] of [
  ['not ekle: ilaç geldi mi?', 'ilaç geldi mi?'],
  ['Not ekle: İlaç geldi mi?!', 'İlaç geldi mi?!'],
  ['not ekler misin: İlaç geldi mi?', 'İlaç geldi mi?'],
  ['not ekle: Kargo gelirse dolabı açma?', 'Kargo gelirse dolabı açma?'],
  ["not ekle: İstanbul'dan ilaç geldi mi?", "İstanbul'dan ilaç geldi mi?"],
  ['not ekle:  İlaç  geldi mi?', 'İlaç  geldi mi?'],
]) test(`not metni korunur ve onaysız yazılmaz: ${cumle}`, async () => {
  const once = db.prepare('SELECT COUNT(*) n FROM vardiya_notlari').get().n;
  const r = await sor(cumle);
  assert.equal(r.onaylar?.length, 1, JSON.stringify(r));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM vardiya_notlari').get().n, once);
  const kart = r.onaylar[0];
  assert.equal(kart.fark.find((a) => a.alan === 'Not')?.sonra, metin, JSON.stringify(kart));
  const o = await c.onay('/api/asistan/onayla', { onayKimligi: kart.onayKimligi });
  assert.equal(o.status, 200, JSON.stringify(o.data));
  assert.equal(db.prepare('SELECT metin FROM vardiya_notlari ORDER BY id DESC').get().metin, metin);
});
for (const cumle of [
  'not ekle nasıl yapılır?', 'not ekledin mi?', 'notlarda ilaç geldi mi?', 'not ekleme: ilaç geldi mi?',
  'not yapma: ilaç geldi mi?', 'ilaç gelirse not ekle: ilaç geldi mi?',
  'eğer ilaç geldiyse not ekle: ilaç geldi mi?', 'not eklemeyi yapma',
  'not eklesem mi: ilaç?', 'not yazsam mı: ilaç?', 'not alsak mı: ilaç?',
  'not eklesem mi ilaç?', 'not eklesek mi: ilaç?', 'not ekledim: ilaç',
]) test(`soru, ret ve koşul kart açmaz: ${cumle}`, async () => {
  assert.ok(!yazmaAnla(user, cumle)?.islemler?.length, cumle);
  const once = db.prepare('SELECT COUNT(*) n FROM vardiya_notlari').get().n;
  const r = await sor(cumle);
  assert.equal(r.onaylar, undefined, JSON.stringify(r));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM vardiya_notlari').get().n, once);
});

test('son gider bütün geçmişte aranır; başka şube ve gelecek gün hesaba girmez', async () => {
  db.exec('SAVEPOINT son_gider');
  try {
    db.exec("DELETE FROM giderler WHERE tarih >= '2026-11-01'");
    const sube = ekle('subeler', { ad: 'Sentetik ikinci şube' });
    ekle('giderler', { sube_id: sube, tarih: '2026-12-26', kategori: 'diger', aciklama: 'Başka şube', tutar: 98765 });
    ekle('giderler', { sube_id: 1, tarih: '2026-12-27', kategori: 'diger', aciklama: 'Gelecek kayıt', tutar: 87654 });
    const r = await sor('en son giderimiz neydi?');
    assert.match(r.yanit, /05\.10\.2026 · Sentetik kira · 10\.000,00 TL/);
    assert.doesNotMatch(r.yanit, /Başka şube|Gelecek kayıt|98\.765|87\.654/);
    const sayim = await sor('bugün kaç gider yazdık?');
    assert.match(sayim.yanit, /0 kayıt/);
  } finally { db.exec('ROLLBACK TO son_gider; RELEASE son_gider'); }
});

test('sayı ve son gider soruları okuma iznini aşmaz', async () => {
  const izinler = require('../server/asistan/izinler');
  const once = izinler.izinleriOku(1).kapali;
  try {
    izinler.izinleriYaz(1, izinler.izinleriOku(1).surum, { ...once, admin: [...once.admin, 'gider.okuma'] });
    for (const cumle of ['bu ay kaç gider kaydı var?', 'en son giderimiz neydi?', 'son giderler', 'son giderleri göster', 'son masrafları listele']) {
      const r = await sor(cumle);
      assert.match(r.yanit, /yetkiniz yok|kapalı/);
      assert.doesNotMatch(JSON.stringify(r), /Sentetik|25\.700|50,00|6 kayıt/);
    }
  } finally { izinler.izinleriYaz(1, izinler.izinleriOku(1).surum, once); }
});

// HEAD kopyaları depo dışındaki geçici klasörde çalıştırılarak karşılaştırıldı.
// Dönem toplamı, sayım ve tek kayıt ayrı ayrı doğrulanır; yalnız bir rakam eşleşmesi yetmez.
const DONEM_SORULARI = [
  ['son bir ayda ne kadar gider oldu', '2026-11-27', '2026-12-26', '', /Toplam: 26\.600,00 TL/, /7 kayıt/],
  ['son altı ayın masrafı', '2026-06-30', '2026-12-26', '', /Toplam: 48\.100,00 TL/, /10 kayıt/],
  ['son iki haftanın kira gideri', '2026-12-13', '2026-12-26', 'kira', /Kayıt yok/, /kira/],
  ['son hafta giderleri ne kadar', '2026-12-20', '2026-12-26', '', /Toplam: 13\.700,00 TL/, /5 kayıt/],
  ['bugünkü gider kaçtı', '2026-12-26', '2026-12-26', '', /Toplam: 300,00 TL/, /2 kayıt/],
];
for (const [cumle, baslangic, bitis, soz, ...desenler] of DONEM_SORULARI) test(`dönem toplamı tek kayıt olmaz: ${cumle}`, async () => {
  const o = okumaAnla(user, cumle)?.giderAra;
  assert.ok(o, cumle);
  assert.equal(o.baslangic, baslangic);
  assert.equal(o.bitis, bitis);
  assert.equal(o.soz || '', soz);
  assert.ok(!o.son && !o.sayim && !o.liste);
  for (const mobil of [false, true]) {
    const r = await sor(cumle, mobil);
    assert.equal(r.kaynak, 'yerel');
    assert.equal(r.onaylar, undefined);
    assert.doesNotMatch(r.yanit, /Son gider|Son 10 gider/);
    for (const desen of desenler) assert.match(r.yanit, desen);
  }
});

for (const cumle of ['son ayın giderleri', 'kaç paralık gider yaptık', 'kaç liralık masraf var', 'bu ay giderler kaç oldu', 'bu ay giderimiz kaç bin', 'gder', 'gidr', 'gier']) test(`tutar sorusu sayım olmaz: ${cumle}`, async () => {
  const o = okumaAnla(user, cumle);
  assert.equal(o?.ad, 'gider.ozet', JSON.stringify(o));
  assert.equal(o.girdi.ay, '2026-12');
  assert.equal(o.giderAra, undefined);
  for (const mobil of [false, true]) {
    const r = await sor(cumle, mobil);
    assert.match(r.yanit, /25\.700,00 TL/);
    assert.doesNotMatch(r.yanit, /Son gider|Son 10 gider|anlayamadım/);
    assert.equal(r.kaynak, 'yerel');
    assert.equal(r.onaylar, undefined);
  }
});

for (const cumle of ['kaç gider', 'kaç tane masraf', 'bu ay kaç kayıt gider var', 'bu ay kaç kez masraf girdik']) test(`kayıt sayısı: ${cumle}`, async () => {
  const o = okumaAnla(user, cumle)?.giderAra;
  assert.equal(o?.sayim, true);
  assert.equal(o.son, false);
  for (const mobil of [false, true]) {
    const r = await sor(cumle, mobil);
    assert.match(r.yanit, /6 kayıt/);
    assert.equal(r.onaylar, undefined);
  }
});

for (const [cumle, tarih, aciklama, tutar] of [
  ['en son giderimiz neydi', '26.12.2026', 'Sentetik kargo', '50,00 TL'],
  ['son gider', '26.12.2026', 'Sentetik kargo', '50,00 TL'],
  ['geçen ayki son kargo gideri', '10.11.2026', 'Sentetik kargo', '500,00 TL'],
]) test(`tek son kayıt: ${cumle}`, async () => {
  const o = okumaAnla(user, cumle)?.giderAra;
  assert.equal(o?.son, true);
  assert.equal(o.liste, false);
  if (cumle.includes('kargo')) assert.equal(o.soz, 'kargo');
  for (const mobil of [false, true]) {
    const r = await sor(cumle, mobil);
    assert.ok(r.yanit.includes(`${tarih} · ${aciklama} · ${tutar}`), r.yanit);
    assert.match(r.yanit, /^Son gider/);
    assert.doesNotMatch(r.yanit, /Toplam|25\.700/);
    assert.equal(r.tablo, undefined);
    assert.equal(r.onaylar, undefined);
  }
});

for (const cumle of ['son giderler', 'son giderleri göster', 'son masrafları listele']) test(`en yeni 10 kayıt tarih ve tutarla listelenir: ${cumle}`, async () => {
  const o = okumaAnla(user, cumle)?.giderAra;
  assert.equal(o?.son, true);
  assert.equal(o.liste, true);
  assert.equal(o.baslangic, '0001-01-01');
  db.exec('SAVEPOINT son_liste');
  try {
    for (const [tarih, aciklama, tutar] of [
      ['2026-12-26', 'Aynı gün yeni kayıt', 17], ['2026-12-26', 'Aynı gün en yeni kayıt', 19],
      ['2026-09-01', 'Liste dışında kalan eski kayıt', 7], ['2026-12-27', 'Gelecek kayıt', 87654],
    ]) ekle('giderler', { sube_id: 1, tarih, kategori: 'diger', aciklama, tutar });
    const sube = ekle('subeler', { ad: 'Sentetik ikinci şube' });
    ekle('giderler', { sube_id: sube, tarih: '2026-12-26', kategori: 'diger', aciklama: 'Başka şube', tutar: 98765 });
    for (const mobil of [false, true]) {
      const r = await sor(cumle, mobil);
      assert.match(r.yanit, /^Son 10 gider kaydı/);
      assert.doesNotMatch(r.yanit, /Toplam|Bu ay|ay toplamı/);
      const beklenenSatirlar = [
        ['26.12.2026', 'Aynı gün en yeni kayıt', '19,00 TL'], ['26.12.2026', 'Aynı gün yeni kayıt', '17,00 TL'],
        ['26.12.2026', 'Sentetik kargo', '50,00 TL'], ['26.12.2026', 'Sentetik temizlik', '250,00 TL'],
        ['25.12.2026', 'Sentetik su', '100,00 TL'], ['22.12.2026', 'Sentetik tabela', '13.000,00 TL'],
        ['20.12.2026', 'Sentetik kargo', '300,00 TL'], ['05.12.2026', 'Sentetik kira', '12.000,00 TL'],
        ['28.11.2026', 'Sentetik elektrik', '900,00 TL'], ['10.11.2026', 'Sentetik kargo', '500,00 TL'],
      ];
      if (mobil) {
        assert.equal(r.tablo, undefined);
        const satirlar = r.yanit.split('\n').filter((s) => s.startsWith('| ')).map((s) => s.slice(2, -2).split(' | '));
        assert.deepEqual(satirlar[0], ['Tarih', 'Açıklama', 'Tutar']);
        assert.deepEqual(satirlar.slice(2), beklenenSatirlar);
      } else {
        assert.deepEqual(r.tablo.basliklar, ['Tarih', 'Açıklama', 'Tutar']);
        assert.deepEqual(r.tablo.satirlar, beklenenSatirlar);
      }
      assert.doesNotMatch(JSON.stringify(r), /Başka şube|Gelecek kayıt|Liste dışında/);
      assert.equal(r.kaynak, 'yerel');
      assert.equal(r.onaylar, undefined);
    }
  } finally { db.exec('ROLLBACK TO son_liste; RELEASE son_liste'); }
});

test('son günlerde belirsizdir; dönem istenir', async () => {
  const cumle = 'son günlerde gider ne kadar';
  const o = okumaAnla(user, cumle);
  assert.match(o.yanit, /Hangi dönemi/);
  assert.equal(o.giderAra, undefined);
  for (const mobil of [false, true]) {
    const r = await sor(cumle, mobil);
    assert.match(r.yanit, /Hangi dönemi/);
    assert.equal(r.tablo, undefined);
    assert.doesNotMatch(r.yanit, /Toplam|Son gider|25\.700/);
    assert.equal(r.onaylar, undefined);
  }
});

for (const cumle of ['giden faturalar', 'giden kargo ne kadar', 'bugün giden siparişler', 'giden', 'gide', 'gidip', 'gelir', 'giyer', 'geder', 'kaç kayıt', 'kaç kez']) test(`gerçek sözcükten gider uydurulmaz: ${cumle}`, async () => {
  assert.equal(okumaAnla(user, cumle), null);
  assert.ok(!yazmaAnla(user, cumle)?.islemler?.length);
  for (const mobil of [false, true]) {
    const r = await sor(cumle, mobil);
    assert.doesNotMatch(r.yanit, /Gider toplamı|Toplam gider|Son gider|25\.700|Sentetik (?:kargo|kira)/);
    assert.notEqual(r.sayfa, 'giderler');
    assert.equal(r.onaylar, undefined);
  }
});

// 30 bağımsız ek cümle. HEAD'in doğru konu/dönem seçimleri ve cevapları korunur;
// eski yanlışlar (giderin başka anlamı, kayıt sayımı) ayrıca doğru sözleşmeyle sınanır.
const EK_KIYAS = [
  ['son satış', null],
  ['son fatura', { sonFatura: { firma: undefined }, once: true }, /Fatura|fatura/],
  ['en son gelen fatura kimden', { sonFatura: { firma: undefined }, once: true }, /Fatura|fatura/],
  ['son satışları göster', null],
  ['son faturaları listele', null],
  ['kaç hasta', null],
  ['bugün kaç satış yaptık', null],
  ['kaç ürün var', null],
  ['kaç görev var', { ad: 'gorev.liste', girdi: {}, etiket: undefined, once: true }, /Görev|görev/],
  ['bu ay kaç fatura var', null],
  ['gelen giden transfer', { ad: 'transfer.liste', girdi: {}, etiket: undefined, once: true }, /Transfer|transfer/],
  ['giden transferleri göster', { ad: 'transfer.liste', girdi: {}, etiket: undefined, once: true }, /Transfer|transfer/],
  ['giden kargoları listele', null],
  ['giden evraklar nerede', null],
  ['giden para ne kadar', null],
  ['gider ayak notları göster', { urunNotu: 'gider ayak', once: true }],
  ['lavabo gideri tıkandı', 'baskaAnlam', /masraf kaydı anlamında değil/],
  ['bu ürün iyi gider mi', 'baskaAnlam', /masraf kaydı anlamında değil/],
  ['son kullanma tarihi geçen ilaçlar', { ad: 'stok.miat-gecmis', girdi: {}, etiket: undefined, once: true }, /miat|Miat|geçmiş/],
  ['son nöbet ne zaman', { ad: 'nobet.liste', girdi: {}, etiket: undefined, once: true }, /Nöbet|nöbet/],
  ['son 3 günde gider ne kadar', { giderAra: { baslangic: '2026-12-24', bitis: '2026-12-26', etiket: 'Son 3 gün' }, once: true }, /Toplam: 400,00 TL/],
  ['son on günün kargo gideri ne kadar', { giderAra: { soz: 'kargo', baslangic: '2026-12-17', bitis: '2026-12-26', etiket: 'Son 10 gün' }, once: true }, /Toplam: 350,00 TL/],
  ['bu ay kaç kez gider yazdık', 'sayimAy', /6 kayıt/],
  ['bugün kaç kayıt gider girdik', 'sayimBugun', /2 kayıt/],
  ['bu ay kira masrafı kaç lira', { giderAra: { soz: 'kira', baslangic: '2026-12-01', bitis: '2026-12-26', etiket: 'Bu ay' }, once: true }, /Toplam: 12\.000,00 TL/],
  ['son bir haftanın gideri', { giderAra: { baslangic: '2026-12-20', bitis: '2026-12-26', etiket: 'Son 7 gün' }, once: true }, /Toplam: 13\.700,00 TL/],
  ['gelir ne kadar', null],
  ['gidip faturaları göster', null],
  ['giyer misin', null],
  ['geder misin', null],
];
assert.equal(EK_KIYAS.length, 30);
for (const [cumle, beklenen, desen] of EK_KIYAS) test(`HEAD karşılaştırması, ek cümle: ${cumle}`, async () => {
  const o = okumaAnla(user, cumle);
  if (beklenen === 'baskaAnlam') {
    assert.match(o.yanit, /masraf kaydı anlamında değil/);
    assert.equal(o.ad, undefined);
  } else if (beklenen === 'sayimAy' || beklenen === 'sayimBugun') {
    assert.equal(o?.giderAra?.sayim, true);
    assert.equal(o.giderAra.baslangic, beklenen === 'sayimAy' ? '2026-12-01' : '2026-12-26');
    assert.equal(o.giderAra.bitis, '2026-12-26');
    assert.equal(o.giderAra.son, false);
  } else assert.deepEqual(o, beklenen, cumle);
  assert.ok(!yazmaAnla(user, cumle)?.islemler?.length, cumle);
  for (const mobil of [false, true]) {
    const r = await sor(cumle, mobil);
    assert.equal(r.onaylar, undefined);
    if (desen) assert.match(JSON.stringify(r), desen, cumle);
    if (!o?.giderAra) {
      assert.doesNotMatch(r.yanit, /Gider toplamı|Toplam gider|Son gider|25\.700/);
      assert.notEqual(r.sayfa, 'giderler');
    } else {
      assert.equal(r.kaynak, 'yerel');
      assert.doesNotMatch(r.yanit, /Son gider|Son 10 gider/);
    }
  }
});
