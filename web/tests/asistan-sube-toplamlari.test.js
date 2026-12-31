// Gündelik para, iade, kasa ve stok soruları: yerel yanıt şubenin GERÇEK toplamını verir. Beklenen değer veritabanından düz SQL ile
// ayrıca hesaplanır ve rapor uçlarıyla karşılaştırılır. Dış hizmete giden kısmi satış özeti ise değişmez.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const ANAHTARLAR = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'OPENAI_API_KEY'];
for (const ad of ANAHTARLAR) delete process.env[ad];
process.env.ECZAM_AI_ANAHTAR_DOSYASI = join(tmpdir(), `eczam-toplam-bos-${process.pid}`);
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const app = require('../server/app');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');

let s, admin, eczaci, kasiyer, sube;
// Üretimdeki istek sınırı korunur; yalnız bu dosyanın sayaçları boşaltılır.
const sinirSifirla = () => { app.locals.apiSinirlayici.sifirla(); require('../server/routes/asistan')._sifirla(); };
const tl = (n) => Number(n).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' TL';
const sayi = (n) => Number(n).toLocaleString('tr-TR', { maximumFractionDigits: 2 });
const tek = (sql, ...p) => Object.values(db.prepare(sql).get(...p))[0];
const yakin = (a, b, ne) => assert.ok(Math.abs(a - b) < 0.005, `${ne}: ${a} != ${b}`);
const tamam = (r, kod = 201) => (assert.equal(r.status, kod, JSON.stringify(r.data)), r.data);
const gunTr = (iso) => iso.split('-').reverse().join('.');
const gun = yerelGun();
const MUSTERI = 'Zeynep Sentetik Kişi';

before(async () => {
  s = await sunucuBaslat();
  [admin, eczaci, kasiyer] = [await girisliIstemci(s.base, 'admin'), await girisliIstemci(s.base, 'eczaci'), await girisliIstemci(s.base, 'kasiyer')];
  app.locals.asistanIstemcisi = new Proxy({}, { get() { throw new Error('Sağlayıcı çağrılmamalı'); } });
  sube = tek("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'");
  // Rakamlar yalnız bu dosyanın verisinden gelsin.
  db.exec("UPDATE ilac_stok SET stok = 0; UPDATE ilaclar SET kritik_stok = -1; UPDATE ilaclar SET ad = 'Tohum ' || id; DELETE FROM ilac_partileri; UPDATE satislar SET tarih = '2001-01-01 10:00:00'");
  const urun = async (ad, satis_fiyati, alis_fiyati, adet, skt, kritik_stok) => {
    const id = tamam(await admin.post('/api/ilaclar', { ad, satis_fiyati, alis_fiyati, kritik_stok })).id;
    await admin.post(`/api/ilaclar/${id}/stok`, { tip: 'giris', adet, parti_no: 'P' + id, skt });
    return id;
  };
  const a = await urun('Sentetik Aspirin', 33.35, 20, 60, yerelGun(20), 0);
  const b = await urun('Sentetik Parol', 41.5, 30, 40, yerelGun(9), 100);
  const d = await urun('Sentetik Krem', 87.9, 61.25, 12, yerelGun(400), 11);
  const sat = async (ilac_id, adet, ek) => {
    sinirSifirla();
    return tamam(await admin.post('/api/satislar', { kalemler: [{ ilac_id, adet }], odeme_tipi: 'nakit', ...ek }));
  };
  const musteri_id = tamam(await admin.post('/api/musteriler', { ad_soyad: MUSTERI })).id;
  const nakit = await sat(a, 6);
  await sat(b, 2, { indirim_yuzdesi: 10 });
  const kart = await sat(b, 3, { odeme_tipi: 'kredi_karti' });
  await sat(d, 1, { odeme_tipi: 'karma', odemeler: [{ odeme_tipi: 'nakit', tutar: 50 }, { odeme_tipi: 'kredi_karti', tutar: 37.9 }] });
  await sat(b, 4, { odeme_tipi: 'veresiye', musteri_id });
  // Reçeteli ve müşteriye bağlı satış
  await sat(a, 5, { odeme_tipi: 'kredi_karti', musteri_id });
  db.prepare("UPDATE satislar SET recete_no = 'DENEME-RX' WHERE id = ?").run((await sat(a, 1)).id);
  const iade = async (satis, adet, stoga_alindi) => tamam(await admin.post('/api/iadeler', { satis_id: satis.id, stoga_alindi, kalemler: [{ satis_kalem_id: satis.kalemler[0].id, adet }] }));
  await iade(nakit, 2, true);
  await iade(kart, 1, false);
  for (const adet of [7, 2]) tamam(await admin.post(`/api/iadeler/iptal/${(await sat(a, adet)).id}`, { neden: 'Deneme' }));
  const satir = (sb, geri, odeme, tutar, adet) => {
    const id = db.prepare('INSERT INTO satislar(sube_id, odeme_tipi, toplam_tutar, tarih) VALUES (?, ?, ?, ?)').run(sb, odeme, tutar, `${yerelGun(-geri)} 09:00:00`).lastInsertRowid;
    db.prepare("INSERT INTO satis_kalemleri(satis_id, ilac_id, ilac_adi, adet, birim_fiyat, ara_toplam, alis_fiyati) VALUES (?, ?, 'Sentetik Aspirin', ?, ?, ?, 20)").run(id, a, adet, tutar / adet, tutar);
    return id;
  };
  satir(sube, 1, 'kredi_karti', 207.5, 5);
  // Başka şubenin hiçbir rakamı karışmamalı.
  const baska = db.prepare("INSERT INTO subeler(ad) VALUES ('Sentetik Başka Şube')").run().lastInsertRowid;
  satir(baska, 0, 'nakit', 777_000, 1);
  satir(baska, 0, 'kredi_karti', 777_000, 1);
  const bi = satir(baska, 0, 'nakit', 777_000, 1);
  db.prepare("UPDATE satislar SET iptal_tarihi = datetime('now') WHERE id = ?").run(bi);
  db.prepare("INSERT INTO iadeler(satis_id, sube_id, toplam_tutar, odeme_tipi) VALUES (?, ?, 777000, 'nakit')").run(bi + 0, baska);
  db.prepare('INSERT INTO ilac_stok(ilac_id, sube_id, stok) VALUES (?, ?, 7777)').run(a, baska);
  const firma = (ad) => db.prepare('INSERT INTO tedarikciler(firma_adi) VALUES (?)').run(ad).lastInsertRowid;
  const fatura = (t, no, tutar, vade) => db.prepare(`INSERT INTO tedarikci_hareketleri(tedarikci_id, sube_id, tip, tutar, belge_no, belge_tarihi, vade_tarihi, tarih)
    VALUES (?, ?, 'fatura', ?, ?, ?, ?, ?)`).run(t, sube, tutar, no, yerelGun(-40), yerelGun(vade), `${yerelGun(-40)} 09:00:00`);
  const kucuk = firma('Küçük Sentetik Depo');
  fatura(kucuk, 'SNT-1', 310.25, 4);
  fatura(kucuk, 'SNT-2', 120, 2);
  fatura(firma('Büyük Sentetik Depo'), 'SNT-3', 4999, 60);
});
after(() => { delete app.locals.asistanIstemcisi; return s.kapat(); });

// Masaüstü penceresi ve telefon; onceki: aynı konuşmadaki önceki sorular.
async function sor(k, soru, ...onceki) {
  const mesajlar = [...onceki.flatMap((m) => [{ rol: 'kullanici', metin: m }, { rol: 'asistan', metin: 'Tamam.' }]), { rol: 'kullanici', metin: soru }];
  const yanitlar = [];
  for (const yol of [{ pencere: true }, { mobilYerel: true }]) {
    sinirSifirla();
    const r = await k.post('/api/asistan', { ...yol, mesajlar });
    assert.equal(r.status, 200, soru);
    assert.equal(r.data.kaynak, 'yerel', soru);
    assert.ok(!JSON.stringify(r.data).includes('Zeynep') && !JSON.stringify(r.data).includes('DENEME-RX'), `${soru}: kişi ya da reçete bilgisi`);
    assert.ok(!/777[.,]?000|7\.?777/.test(JSON.stringify(r.data)), `${soru}: başka şube`);
    yanitlar.push(r.data);
  }
  return yanitlar;
}
const GECERLI = 'sube_id = ? AND iptal_tarihi IS NULL AND date(tarih, \'+3 hours\') = ?';
// Beklenen değerler: uygulamanın yardımcıları kullanılmadan, yalnız tablolardan.
const beklenen = {
  // Ciro iadeler düşülmüş tutardır (iade kendi gününden düşer)
  ciro: (g = gun) => Math.round((tek(`SELECT SUM(toplam_tutar) FROM satislar WHERE ${GECERLI}`, sube, g) - (beklenen.iade(g) || 0)) * 100) / 100,
  adet: (g = gun) => tek(`SELECT COUNT(*) FROM satislar WHERE ${GECERLI}`, sube, g),
  odeme: (tip) => tek(`SELECT ROUND(COALESCE((SELECT SUM(toplam_tutar) FROM satislar WHERE ${GECERLI} AND odeme_tipi = ?), 0) +
    COALESCE((SELECT SUM(o.tutar) FROM satis_odemeleri o JOIN satislar x ON x.id = o.satis_id WHERE x.sube_id = ? AND x.iptal_tarihi IS NULL AND date(x.tarih, '+3 hours') = ? AND o.odeme_tipi = ?), 0), 2)`,
  sube, gun, tip, sube, gun, tip),
  // İptal edilen satışın geri alma kaydı da iadeler tablosundadır; iade sayılmaz.
  iade: (g = gun) => tek("SELECT ROUND(SUM(toplam_tutar), 2) FROM iadeler WHERE satis_id IN (SELECT id FROM satislar WHERE iptal_tarihi IS NULL) AND sube_id = ? AND date(tarih, '+3 hours') = ?", sube, g),
  nakitIade: () => tek("SELECT ROUND(COALESCE(SUM(toplam_tutar), 0), 2) FROM iadeler WHERE satis_id IN (SELECT id FROM satislar WHERE iptal_tarihi IS NULL) AND sube_id = ? AND odeme_tipi = 'nakit' AND date(tarih, '+3 hours') = ?", sube, gun),
  iptal: () => tek("SELECT ROUND(SUM(toplam_tutar), 2) FROM satislar WHERE sube_id = ? AND iptal_tarihi IS NOT NULL AND date(tarih, '+3 hours') = ?", sube, gun),
  stok: (alan) => tek(`SELECT ROUND(SUM(k.stok * i.${alan}), 2) FROM ilac_stok k JOIN ilaclar i ON i.id = k.ilac_id WHERE k.sube_id = ?`, sube),
  kasa: () => Math.round((beklenen.odeme('nakit') - beklenen.nakitIade()) * 100) / 100,
};

const SORULAR = [
  ['bugün kaç iade oldu', () => [/2 satış iadesi/, tl(beklenen.iade())]],
  ['bugun kac tane iade yaptik', () => [/2 satış iadesi/, tl(beklenen.iade())]],
  ['iptal edilen satışlar', () => [/iptal edilen satış: 2/, tl(beklenen.iptal())]],
  ['bugün kaç satış iptal edildi', () => [/iptal edilen satış: 2/, tl(beklenen.iptal())]],
  ['kasada kac lira olmali', () => [`Kasada olması gereken nakit: ${tl(beklenen.kasa())}`]],
  ['kasada ne kadar nakit olmalı', () => [`Kasada olması gereken nakit: ${tl(beklenen.kasa())}`]],
  ['kasa kapandı mı', () => [/henüz kapatılmadı/]],
  ['kasa kapandi mi', () => [/henüz kapatılmadı/]],
  ['kredi kartı ile ne kadar satış yapıldı', () => [`kredi kartıyla satış: ${tl(beklenen.odeme('kredi_karti'))}`]],
  ['bugün kartla ne kadar çektik', () => [`kredi kartıyla satış: ${tl(beklenen.odeme('kredi_karti'))}`]],
  ['bugun kartla ne kadar cektik', () => [`kredi kartıyla satış: ${tl(beklenen.odeme('kredi_karti'))}`]],
  ['skt si yaklaşan ürünler', () => [/Sentetik Parol/, /Sentetik Aspirin/, gunTr(yerelGun(9))]],
  ["SKT'si yaklasan urunler", () => [/Sentetik Parol/, gunTr(yerelGun(9))]],
  ['stok değeri ne kadar', () => [`alış fiyatıyla ${tl(beklenen.stok('alis_fiyati'))}`, `satış fiyatıyla ${tl(beklenen.stok('satis_fiyati'))}`]],
  ['stok degeri ne kadar', () => [tl(beklenen.stok('alis_fiyati'))]],
  ['en az satan ürün', () => [/Sentetik Krem, 1 adet/]],
  ['en az satilan urun', () => [/Sentetik Krem, 1 adet/]],
  ['veresiye toplamı ne kadar', () => [`alacağı: ${tl(beklenen.odeme('veresiye'))}`]],
  ['veresiye toplami ne kadar', () => [`alacağı: ${tl(beklenen.odeme('veresiye'))}`]],
  ['bugün veresiye ne kadar yazdık', () => [`veresiye yazılan satış: ${tl(beklenen.odeme('veresiye'))}`]],
  ['önümüzdeki hafta kaç TL ödeme yapacağım', () => [/430[.,]25/, /SNT-1/, /SNT-2/]],
  ['en çok hangi depoya borcumuz var', () => [/En çok: Büyük Sentetik Depo \(4\.999,00 TL\)/]],
  ['en cok hangi depoya borcumuz var', () => [/En çok: Büyük Sentetik Depo \(4\.999,00 TL\)/]],
  ['bugün kaç satış yaptık', () => [`Satış sayısı: ${beklenen.adet()}`, `Ciro: ${tl(beklenen.ciro())}`]],
  ['Satış özeti', () => [`Satış sayısı: ${beklenen.adet()}`, `Ciro: ${tl(beklenen.ciro())}`]],
];
for (const [soru, degerler] of SORULAR) {
  test('soru: ' + soru, async () => {
    for (const r of await sor(admin, soru)) {
      const metin = r.yanit + '\n' + JSON.stringify(r.tablo ?? [r.kart?.ozet, r.kart?.liste]);
      for (const d of degerler()) assert.ok(d instanceof RegExp ? d.test(metin) : metin.includes(d), `${soru}: ${d} yok -> ${metin}`);
      assert.doesNotMatch(r.yanit, /hariç/, 'yerel yanıt artık kısmi değil');
    }
  });
}

test('"bu ay ne oldu" ayın satışını da söyler', async () => {
  const ay = gun.slice(0, 8);
  const [adet, satis] = ['COUNT(*)', 'ROUND(SUM(toplam_tutar), 2)'].map((x) => tek(`SELECT ${x} FROM satislar WHERE sube_id = ? AND iptal_tarihi IS NULL AND date(tarih, '+3 hours') LIKE ?`, sube, ay + '%'));
  const ciro = Math.round((satis - beklenen.iade()) * 100) / 100; // iadelerin hepsi bugün alındı
  for (const r of await sor(admin, 'bu ay ne oldu')) assert.ok(r.yanit.includes(`${sayi(adet)} satış, ciro ${tl(ciro)}`), r.yanit);
});

test('"önümüzdeki hafta" kartının dönemi 7 gündür, "Bu ay" değildir', async () => {
  const [masa] = await sor(admin, 'önümüzdeki hafta kaç TL ödeme yapacağım');
  assert.match(masa.kart.donem.etiket, /Önümüzdeki 7 gün/);
  assert.deepEqual([masa.kart.donem.bas, masa.kart.donem.bit], [gun, yerelGun(7)]);
});

test('takip sorusu önceki listenin en acilini bulur; liste yoksa rakam vermez', async () => {
  const soru = 'peki onlardan en acili hangisi';
  for (const [once, ...var_] of [
    ['skt si yaklaşan ürünler', 'Sentetik Parol', gunTr(yerelGun(9))],
    ['kritik stoktaki ürünler', 'Sentetik Krem'],
    ['ödenmemiş faturalar', 'SNT-2', gunTr(yerelGun(2)), '120,00'],
    ['önümüzdeki hafta kaç TL ödeme yapacağım', 'SNT-2'],
    ['en çok hangi depoya borcumuz var', 'SNT-2'],
  ]) {
    for (const r of await sor(admin, soru, once)) for (const v of var_) assert.ok(r.yanit.startsWith('En acil') && r.yanit.includes(v), `${once}: ${r.yanit}`);
  }
  for (const once of [[], ['bugün kaç satış yaptık']]) for (const r of await sor(admin, soru, ...once)) assert.match(r.yanit, /kesin bir karşılık bulamadım/i);
  for (const r of await sor(admin, 'dün?', 'bugün kartla ne kadar çektik')) assert.match(r.yanit, /Dün kredi kartıyla satış: 207,50 TL/);
});

test('toplamlar rapor ekranlarıyla aynıdır (indirim, iade, iptal, veresiye ve reçeteli satışlar dahil)', async () => {
  const al = async (u) => tamam(await admin.get(u), 200);
  const aralik = `baslangic=${gun}&bitis=${gun}`;
  const [rapor, kar, kasa] = [await al('/api/raporlar/satis?' + aralik), await al('/api/raporlar/kar-zarar?' + aralik), await al('/api/kasa-kapanislari/ozet')];
  const ozet = require('../server/asistan').satisOzeti(sube, 1, 0, { tumSatislar: true });
  assert.equal(rapor.length, 1);
  assert.equal(kar.length, 1);
  yakin(ozet.ciro, rapor[0].toplam_ciro, 'satış raporu cirosu');
  assert.equal(ozet.satis_adedi, rapor[0].satis_adedi);
  yakin(ozet.tahmini_kar, kar[0].kar, 'kâr-zarar raporu');
  yakin(kasa.beklenen_nakit, beklenen.kasa(), 'kasa');
  assert.equal(kasa.iptal_adedi, 2);
  yakin(kasa.iptal_tutari, beklenen.iptal(), 'iptal');
  for (const r of await sor(admin, 'bugün kaç satış yaptık')) assert.ok(r.yanit.includes(`Tahmini kâr: ${tl(ozet.tahmini_kar)}`), r.yanit);
});

test('kasiyer kâr, alış değeri ve borç görmez; kör kapanışta kasa tutarları da gizlenir', async () => {
  for (const r of await sor(kasiyer, 'bugün kaç satış yaptık')) {
    assert.ok(r.yanit.includes(`Ciro: ${tl(beklenen.ciro())}`), r.yanit);
    assert.doesNotMatch(r.yanit, /kâr/i);
  }
  for (const soru of ['stok değeri ne kadar', 'en çok hangi depoya borcumuz var', 'önümüzdeki hafta kaç TL ödeme yapacağım', 'bu ay ne oldu']) {
    for (const r of await sor(kasiyer, soru)) assert.doesNotMatch(r.yanit, /\d TL/, soru);
  }
  for (const r of await sor(eczaci, 'stok değeri ne kadar')) assert.ok(r.yanit.includes(tl(beklenen.stok('alis_fiyati'))));
  assert.equal((await admin.put('/api/ayarlar', { kor_kapanis: true })).status, 200);
  try {
    for (const soru of ['kasada kaç lira olmalı', 'bugün kartla ne kadar çektik', 'bugün kaç iade oldu', 'iptal edilen satışlar', 'kasada ne var', 'bugün veresiye ne kadar yazdık']) {
      for (const r of await sor(kasiyer, soru)) assert.ok(/Kör kasa/.test(r.yanit) && !/\d TL/.test(r.yanit), `${soru}: ${r.yanit}`);
    }
    for (const r of await sor(kasiyer, 'kasa kapandı mı')) assert.match(r.yanit, /henüz kapatılmadı/);
  } finally { await admin.put('/api/ayarlar', { kor_kapanis: false }); }
});

test('eksik yanıt bunu ilk satırda söyler', async () => {
  const id = db.prepare("INSERT INTO ilaclar(ad, satis_fiyati, alis_fiyati) VALUES ('Sentetik Alışsız', 10, 0)").run().lastInsertRowid;
  db.prepare('INSERT INTO ilac_stok(ilac_id, sube_id, stok) VALUES (?, ?, 3)').run(id, sube);
  for (const r of await sor(admin, 'stok değeri ne kadar')) assert.match(r.yanit.split('\n')[0], /^Kısmi değer: stokta olan 1 ürünün alış fiyatı/);
  db.prepare('DELETE FROM ilac_stok WHERE ilac_id = ?').run(id);
});

test('ilgisiz, kişisel ya da belirsiz soru rakam almaz', async () => {
  for (const soru of ['en az stok', 'dolar değeri ne kadar', 'sentetik parol iade', 'sentetik parol stok değeri', 'en az satan ürünler', 'hastaların toplam borcu', 'geçen ay veresiye alacağı ne kadardı', 'bu satışı iptal et', 'son satışı iptal eder misin', 'kaç satış iptal et', 'bu satışı iade al', 'kasayı kapat',
    'bu hafta kasada kaç lira olmalı', 'iade faturası kaç', 'depoya iade ne kadar', 'faturayı iptal et', 'depoya siparişi iptal et', 'en acili hangisi', 'işlem sayısı', 'hava kaç derece']) {
    for (const r of await sor(admin, soru)) {
      assert.ok(!r.kart && !r.tablo, `${soru}: ${r.yanit}`);
      assert.doesNotMatch(r.yanit, /\d[\d.,]* TL|: \d|\d+ (?:satış|adet)/, `${soru}: ${r.yanit}`);
    }
  }
});

test('müşteri borcu veresiye ekranını gören hesaba yalnız bu bilgisayarda yanıtlanır; ön addan kişi tahmin edilmez', async () => {
  const dis = [];
  app.locals.asistanIstemcisi = { beta: { messages: { toolRunner: async (p) => { dis.push(p); throw new Error('Dış hizmete gidilmemeliydi.'); } } } };
  try {
    for (const soru of ['veresiye listesi', 'en çok veresiyesi olan kim', 'veresiye kaç kişi']) {
      sinirSifirla();
      const { data } = await admin.post('/api/asistan', { pencere: true, mesajlar: [{ rol: 'kullanici', metin: soru }] });
      assert.equal(data.kaynak, 'yerel', soru);
      assert.match(data.yanit, /Borçlu müşteri: \d/, soru);
      assert.match(data.yanit, /bu bilgisayarda kaldı/, soru);
      assert.ok(!JSON.stringify(data).includes('DENEME-RX'), soru);
    }
    sinirSifirla();
    const { data } = await admin.post('/api/asistan', { pencere: true, mesajlar: [{ rol: 'kullanici', metin: 'zeynep veresiye ne kadar' }] });
    assert.equal(data.yanit, 'Hangi müşteri?');
    assert.equal(dis.length, 0);
  } finally { delete app.locals.asistanIstemcisi; }
});

// ---- Dış hizmet: giden yük bu değişiklikten önceki haliyle aynıdır.
function disHizmet(t, isle) {
  sinirSifirla();
  const onceki = app.locals.asistanIstemcisi;
  const cagrilar = [];
  const kos = async (params) => { cagrilar.push(params); return isle(params); };
  app.locals.asistanIstemcisi = { beta: { messages: { toolRunner: kos } }, chat: { completions: { create: kos } } };
  process.env.ANTHROPIC_API_KEY = 'deneme-anahtari';
  t.after(() => {
    delete process.env.ANTHROPIC_API_KEY;
    app.locals.asistanIstemcisi = onceki;
    db.prepare("DELETE FROM ayarlar WHERE anahtar LIKE 'asistan_%'").run();
  });
  return cagrilar;
}
const metin = (text) => ({ stop_reason: 'end_turn', content: [{ type: 'text', text }] });
const KISISIZ = `${GECERLI} AND musteri_id IS NULL AND recete_no IS NULL AND odeme_tipi <> 'veresiye'`;

test('dış hizmete giden satış özeti kısmi kalır: kişili, reçeteli ve veresiye satış yoktur', async (t) => {
  let veri;
  const cagrilar = disHizmet(t, async (p) => {
    veri = JSON.parse(await p.tools[0].run({})).guvenilmeyen_veri;
    return metin('Özet hazır.');
  });
  const r = await admin.post('/api/asistan', { pencere: true, mesajlar: [{ rol: 'kullanici', metin: 'Satış özeti' }] });
  assert.equal(r.status, 200);
  assert.deepEqual(cagrilar[0].tools.map((x) => x.name), ['rapor_ozet']);
  assert.deepEqual(Object.keys(veri).sort(), ['bitis', 'ciro', 'donem_gun', 'odeme_dagilimi', 'satis_adedi', 'tahmini_kar']);
  // Ciro ve kâr ortak kuralla: iade satışının süzgecinden geçerse düşer, kişili satış girmez.
  const iade = (x) => tek(`SELECT ${x} FROM iade_kalemleri k JOIN iadeler i ON i.id = k.iade_id WHERE i.satis_id IN (SELECT id FROM satislar WHERE ${KISISIZ})`, sube, gun);
  yakin(veri.ciro, tek(`SELECT SUM(toplam_tutar) FROM satislar WHERE ${KISISIZ}`, sube, gun) - iade('SUM(k.tutar)'), 'dış ciro');
  assert.equal(veri.satis_adedi, tek(`SELECT COUNT(*) FROM satislar WHERE ${KISISIZ}`, sube, gun));
  assert.notEqual(veri.ciro, beklenen.ciro());
  yakin(veri.tahmini_kar, tek(`SELECT SUM(x.toplam_tutar - (SELECT SUM(k.adet * k.alis_fiyati) FROM satis_kalemleri k WHERE k.satis_id = x.id)) FROM satislar x WHERE ${KISISIZ}`, sube, gun)
    - iade('SUM(k.tutar - CASE WHEN i.stoga_alindi THEN k.adet * k.alis_fiyati ELSE 0 END)'), 'dış kâr');
});

test('dış yanıtın ilk satırı rakamın kısmi olduğunu söyler', async (t) => {
  disHizmet(t, async (p) => { await p.tools[0].run({}); return metin('Özet hazır.'); });
  const r = await admin.post('/api/asistan', { pencere: true, mesajlar: [{ rol: 'kullanici', metin: 'Satış özeti' }] });
  assert.match(r.data.yanit.split('\n')[0], /^Kısmi satış rakamı/);
});

test('serbest sohbet açıkken şube toplamları ne araçla ne geçmişle dışarı çıkar', async (t) => {
  let ozet;
  const cagrilar = disHizmet(t, async (p) => {
    ozet = JSON.parse(await p.tools.find((x) => x.name === 'satis_ozet').run({ gun: 1 })).guvenilmeyen_veri;
    return metin('Tamam.');
  });
  assert.equal((await admin.put('/api/asistan/serbest-sohbet', { acik: true })).status, 200);
  const gecmis = [];
  for (const soru of [...SORULAR.map(([x]) => x).filter((x) => !/skt/i.test(x)), 'bu ay ne oldu', 'en çok satan ürünler', 'nakit satış ne kadar bugün', 'kasada ne var', 'hangi faturaların vadesi geldi', 'ödenmemiş faturalar']) {
    sinirSifirla();
    const m = { rol: 'kullanici', metin: soru, serbest: true };
    const r = await admin.post('/api/asistan', { mobilYerel: true, mesajlar: [m] });
    assert.equal(r.data.kaynak, 'yerel', soru);
    gecmis.push([soru, [m, { rol: 'asistan', metin: r.data.yanit, serbest: true }]]);
  }
  assert.equal(cagrilar.length, 0, 'yerel sorular dışarı gitmez');
  for (const [soru, konusma] of gecmis) {
    sinirSifirla();
    const once = cagrilar.length;
    const r = await admin.post('/api/asistan', { pencere: true, mesajlar: [...konusma, { rol: 'kullanici', metin: 'Vitrin düzeni için önerin nedir', serbest: true }] });
    assert.equal(r.data.kaynak, 'yapay_zeka', soru);
    assert.equal(cagrilar.length, once + 1);
    assert.deepEqual(cagrilar.at(-1).messages.map((x) => x.content), ['Vitrin düzeni için önerin nedir'], soru);
    assert.ok(!cagrilar.at(-1).tools.some((x) => /toplam|odeme|iade|iptal|kasa|alacak|deger$|en-az|en-acil/.test(x.name)));
  }
  yakin(ozet.ciro, tek(`SELECT SUM(toplam_tutar) - (SELECT SUM(toplam_tutar) FROM iadeler WHERE satis_id IN (SELECT id FROM satislar WHERE ${KISISIZ})) FROM satislar WHERE ${KISISIZ}`, sube, gun, sube, gun), 'serbest sohbet cirosu');
});

test('vade soruları "Yaklaşan ödemeler" kartıyla aynı kayıtları ve toplamı verir; onaysız fatura gizlenmez', async () => {
  const fatura = (sb, no, toplam, vade, ek = {}) => {
    const f = { durum: 'okundu', odeme_sekli: 'vadeli', iptal: null, ...ek };
    db.prepare(`INSERT INTO faturalar(sube_id, kaynak, fatura_no, tarih, tedarikci_ad, durum, belge_tipi, para_birimi, toplam, vade_tarihi, odeme_sekli, iptal_tarihi)
      VALUES (?, 'elle', ?, ?, 'Vade Sentetik Depo', ?, 'alis', 'TRY', ?, ?, ?, ?)`).run(sb, no, yerelGun(-30), f.durum, toplam, vade, f.odeme_sekli, f.iptal);
  };
  // Kurulu programdaki olay: tek gecikmiş fatura okunmuş ama onaylanmamış.
  fatura(sube, 'VADE-ONAYSIZ', 13920.51, yerelGun(-10));
  for (const soru of ['hangi faturaların vadesi geldi', 'vadesi gecmis faturalar']) {
    for (const r of await sor(admin, soru)) {
      assert.match(r.yanit, /13\.920,51 TL/, soru);
      assert.match(r.yanit, /1'i henüz onaylanmadı/);
      assert.equal(r.yanit.split('henüz onaylanmadı').length, 2, 'aynı not iki kez yazılmaz');
      assert.doesNotMatch(r.yanit, /kayıt yok/);
    }
  }
  fatura(sube, 'VADE-ONAYLI', 500.25, yerelGun(-3), { durum: 'onaylandi' });
  fatura(sube, 'VADE-ODENMIS', 640, yerelGun(-5), { durum: 'onaylandi', odeme_sekli: 'pesin' });
  fatura(sube, 'VADE-IPTAL', 650, yerelGun(-5), { iptal: '2026-01-01' });
  fatura(sube, 'VADE-YAKIN', 75.5, yerelGun(2));
  const baska = tek("SELECT id FROM subeler WHERE ad = 'Sentetik Başka Şube'");
  fatura(baska, 'VADE-BASKA', 777000, yerelGun(-5));
  // Cari hesapta ödenmiş borç
  const t = tek("SELECT id FROM tedarikciler WHERE firma_adi = 'Küçük Sentetik Depo'");
  const h = db.prepare("INSERT INTO tedarikci_hareketleri(tedarikci_id, sube_id, tip, tutar, belge_no, belge_tarihi, vade_tarihi, tarih) VALUES (?, ?, 'fatura', 88, 'VADE-KAPALI', ?, ?, ?)")
    .run(t, sube, yerelGun(-50), yerelGun(-20), `${yerelGun(-50)} 09:00:00`).lastInsertRowid;
  db.prepare("INSERT INTO tedarikci_hareketleri(tedarikci_id, sube_id, tip, tutar, belge_tarihi, odeme_sekli, tarih, tahsis_verisi) VALUES (?, ?, 'odeme', 88, ?, 'nakit', ?, ?)")
    .run(t, sube, yerelGun(-1), `${yerelGun(-1)} 09:00:00`, JSON.stringify([{ fatura_hareket_id: Number(h), tutar_kurus: 8800 }]));
  for (const k of [admin, eczaci]) {
    const kart = tamam(await k.get('/api/faturalar/odeme-takvimi?ozet=1'), 200);
    assert.deepEqual(kart.gecikmis.kayitlar.map((x) => x.belge_no), ['VADE-ONAYSIZ', 'VADE-ONAYLI']);
    assert.equal(kart.gecikmis.toplamlar[0].tutar, 14420.76);
    for (const soru of ['vadesi gecmis faturalar', 'hangi faturaların vadesi geldi']) {
      const [masa, telefon] = await sor(k, soru);
      assert.deepEqual(masa.kart.liste.map((x) => [x.ad.split(' · ').at(-1), x.deger]), kart.gecikmis.kayitlar.map((x) => [x.belge_no, x.kalan]), soru);
      for (const r of [masa, telefon]) {
        assert.ok(r.yanit.includes(tl(kart.gecikmis.toplamlar[0].tutar)), r.yanit);
        assert.match(r.yanit, /1'i henüz onaylanmadı/);
        assert.doesNotMatch(JSON.stringify(r), /VADE-(?:ODENMIS|IPTAL|BASKA|KAPALI|YAKIN)/);
      }
      for (const x of kart.gecikmis.kayitlar) assert.ok(telefon.yanit.includes(x.belge_no) && telefon.yanit.includes(tl(x.kalan)), telefon.yanit);
    }
    const [hafta] = await sor(k, 'vadesi yaklasan faturalar');
    for (const x of kart.yaklasan.kayitlar) assert.ok(hafta.kart.liste.some((s) => s.ad.includes(x.belge_no) && s.deger === x.kalan), x.belge_no);
  }
  for (const r of await sor(kasiyer, 'hangi faturaların vadesi geldi')) assert.doesNotMatch(r.yanit, /\d TL|kayıt yok/);
  for (const r of await sor(admin, 'en çok hangi depoya borcumuz var')) assert.match(r.yanit.split('\n')[0], /^Kısmi sonuç: .*3 fatura henüz onaylanmadığı ya da cari hesaba işlenmediği için borca girmedi/);

  // Hiç kayıt kalmasa bile dışarıda kalan fatura sayısı ve nedeni söylenir.
  db.prepare("UPDATE faturalar SET durum = 'hata' WHERE sube_id = ? AND fatura_no LIKE 'VADE-%' AND iptal_tarihi IS NULL").run(sube);
  for (const r of await sor(admin, 'vadesi gecmis faturalar')) {
    assert.match(r.yanit.split('\n')[0], /^Kısmi sonuç: 4 fatura henüz okunmadığı, okunamadığı ya da tutarı eksik olduğu için listeye girmedi/);
    assert.match(r.yanit, /hesaba katılan doğrulanmış kayıt yok/i);
  }
  db.prepare("DELETE FROM faturalar WHERE sube_id = ? AND fatura_no LIKE 'VADE-%'").run(sube);
  for (const r of await sor(admin, 'vadesi gecmis faturalar')) {
    assert.doesNotMatch(r.yanit, /Kısmi|girmedi/);
    assert.match(r.yanit, /kayıt yok/);
  }
});

test('kasa kapatılınca yanıt değişir ve sayılan tutarı söyler', async () => {
  tamam(await admin.post('/api/kasa-kapanislari', { nakit_sayilan: beklenen.kasa() }));
  for (const r of await sor(admin, 'kasa kapandı mı')) {
    assert.match(r.yanit, /kasası kapatıldı/);
    assert.ok(r.yanit.includes(`sayılan: ${tl(beklenen.kasa())}`), r.yanit);
  }
});
