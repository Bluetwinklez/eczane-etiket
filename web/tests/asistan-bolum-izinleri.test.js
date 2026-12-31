// Okuması kapatılan bölümün verisi hiçbir yoldan görünmez: araç sonucu, yerel yanıt, seçenek, tablo ve onay kartı.
// Her bölüme yalnız onda geçen yapay bir değer yazılır; üç rolde de o değer aranır.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { sinavKur, ekle, GUN } = require('./asistanSinavi');
const app = require('../server/app');
const { db, ayarYaz } = require('../server/db');
const izinler = require('../server/asistan/izinler');
const { pencereKaydiOlustur } = require('../server/asistan/aracKaydi');
const { MODULLER } = require('../server/asistan/moduller');

const ROLLER = ['admin', 'eczaci', 'kasiyer'];
let sunucu, c, x, sir;
before(async () => { sunucu = await sunucuBaslat(); });
after(() => sunucu.kapat());

const tl = (n) => n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const kacir = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const say = (...n) => n.flatMap((y) => [tl(y), y.toLocaleString('tr-TR'), String(y)]).map((s) => `(?<![\\d.,])${kacir(s)}(?!\\d)`).join('|');

beforeEach(async () => {
  app.locals.apiSinirlayici.sifirla();
  x = sinavKur({ ikiSube: false });
  const { majezik } = x.u;
  const simdi = new Date(Date.now() - 60_000).toISOString().slice(0, 19).replace('T', ' ');
  db.prepare("UPDATE ilaclar SET satis_fiyati = 987.65, alis_fiyati = 654.32, raf_konumu = 'ZRAF7', barkod = '8690000077770', etken_madde = 'Zornekamid', kritik_stok = 9000 WHERE id = ?").run(majezik);
  db.prepare('UPDATE ilac_stok SET stok = 7317 WHERE ilac_id = ?').run(majezik);
  db.prepare("UPDATE ilac_partileri SET miktar = 7317, parti_no = 'ZPARTI', skt = ? WHERE ilac_id = ?").run(GUN.miatYakin, majezik);
  ekle('fiyat_gecmisi', { ilac_id: majezik, eski_fiyat: 911.11, yeni_fiyat: 987.65 });
  const satis = ekle('satislar', { sube_id: 1, kullanici_id: x.kullanici.kasiyer, ara_toplam: 8642.1, toplam_tutar: 8642.1, odeme_tipi: 'nakit', tarih: simdi });
  ekle('satis_kalemleri', { satis_id: satis, ilac_id: majezik, ilac_adi: 'Majezik 100 mg', adet: 1, birim_fiyat: 8642.1, alis_fiyati: 30, ara_toplam: 8642.1 });
  const musteri = ekle('musteriler', { ad_soyad: 'Zornek Deneksoy', telefon: '0533 777 66 55' });
  ekle('cari_hareketler', { musteri_id: musteri, sube_id: 1, tip: 'borc', tutar: 4321.09, kullanici_id: 1, tarih: simdi });
  ekle('istekler', { sube_id: 1, musteri_id: musteri, musteri_adi: 'Zornek Deneksoy', ilac_id: majezik, urun_adi: 'Majezik 100 mg', adet: 1 });
  db.prepare('UPDATE kasa_kapanislari SET nakit_sayilan = 6111.13, nakit_sistem = 6111.13').run();
  ekle('kasa_hareketleri', { sube_id: 1, tip: 'cikis', tutar: 73.31, aciklama: 'Zkasa', kullanici_id: 1, tarih: simdi });
  db.prepare("UPDATE faturalar SET toplam = 23456.78, fatura_no = 'ZFT7777' WHERE id = ?").run(x.f.f1);
  db.prepare("UPDATE tedarikci_hareketleri SET tutar = 23456.78, belge_no = 'ZFT7777' WHERE fatura_id = ?").run(x.f.f1);
  db.prepare("UPDATE tedarikciler SET telefon = '0312 777 66 55', yetkili = 'Zyetkili Kişi' WHERE id = ?").run(x.t.nevzat);
  db.prepare('UPDATE cek_senetler SET tutar = 7654.31').run();
  db.prepare("UPDATE banka_hesaplari SET ad = 'Zbank hesabı'").run();
  db.prepare("UPDATE siparis_kalemleri SET istenen_adet = 4441").run();
  db.prepare("UPDATE sicaklik_kayitlari SET sicaklik = 3.7, dolap = 'Zdolap'").run();
  db.prepare('UPDATE satis_hedefleri SET hedef_tutar = 765432').run();
  db.prepare("UPDATE giderler SET tutar = 19191.91, aciklama = 'Zgider' WHERE kategori = 'kira'").run();
  db.prepare("UPDATE gorevler SET baslik = 'Zgörev dolabı'").run();
  ayarYaz('isletme_ayarlari', JSON.stringify({ kasiyer_indirim_limiti: 37, kor_kapanis: false }));
  const alacak = db.prepare("SELECT SUM(CASE WHEN tip = 'borc' THEN tutar ELSE -tutar END) AS t FROM cari_hareketler").get().t;
  c = {};
  for (const rol of ROLLER) c[rol] = await girisliIstemci(sunucu.base, rol);
  const { gerceklesen } = (await c.admin.get('/api/hedefler/aktif')).data;
  const bugunCiro = db.prepare('SELECT SUM(toplam_tutar) AS t FROM satislar WHERE iptal_tarihi IS NULL AND tarih >= ?').get(simdi).t;
  sir = {
    urun: new RegExp(`${say(987.65, 911.11, 654.32)}|ZRAF7|8690000077770|Zornekamid`),
    stok: new RegExp(`${say(7317)}|ZPARTI`),
    satis: new RegExp(say(8642.1, gerceklesen, bugunCiro)),
    kasa: new RegExp(`${say(6111.13, 73.31)}|Zkasa|Kasada olması gereken`),
    fatura: new RegExp(`${say(23456.78)}|ZFT7777`),
    tedarikci: /0312 777 66 55|Zyetkili/, odeme: new RegExp(`${say(7654.31)}|Zbank`), siparis: new RegExp(say(4441)), sayim: /3,7 °C|Zdolap/,
    rapor: new RegExp(`${say(765432)}|k[âa]r[ıi]?: ?-?[\\d.]+,?\\d*|"tahmini_kar":-?\\d`, 'i'), gider: new RegExp(`${say(19191.91)}|Zgider`), gorev: /Zgörev/,
    musteri: new RegExp(`Zornek |Deneksoy|${say(4321.09, alacak, 518.75)}|veresiye(?: yazılan satış)?:? 118,75|"veresiye","adet":\\d+,"tutar"`), ayar: /%37/,
  };
  x.musteri = musteri;
  x.satis = satis;
});

const kapat = (rol, liste) => izinler.izinleriYaz(1, izinler.izinleriOku(1).surum, { admin: [], eczaci: [], kasiyer: [], [rol]: liste });
async function sor(rol, metin, ek = {}) {
  app.locals.apiSinirlayici.sifirla();
  const r = await c[rol].post('/api/asistan', { pencere: true, mesajlar: [{ rol: 'kullanici', metin }], ...ek });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  // Açık kart sınırı (20) dolup sonraki cümleleri sınamasız bırakmasın.
  if (r.data.onaylar) assert.equal((await c[rol].post('/api/asistan', { pencere: true, mesajlar: [{ rol: 'kullanici', metin: 'vazgeç' }] })).data.kartlarKapandi, true);
  assert.doesNotMatch(r.data.yanit, /En fazla 20 işlem/);
  return r.data;
}
// Onay kimliği rastgele üretilir ve içinde aranan sayı (ör. -7317-) kendiliğinden çıkabilir; yalnız biçimi doğru kimlik aramadan çıkarılır.
const KIMLIK = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const aranan = (veri) => JSON.stringify(veri, (ad, deger) => (['onayKimligi', 'grupKimligi'].includes(ad) && KIMLIK.test(deger) ? undefined : deger));
const SORULAR = {
  urun: ['majezik fiyatı ne', 'majezik 100 fiyati ne kadar', 'majezik hangi rafta', 'majezik rafı', 'majezik var mı', 'majezigin barkodu', 'majezik etken maddesi ne', 'Ürün ara: majezik', 'fiyatı değişen ürünler', 'majezik fiyat geçmişi', 'majezik ve parol var mı', 'majezik notu ne', 'majezik muadili var mı', 'stok değeri ne kadar', 'miadı geçmiş ürünler', 'satılmayan ürünler'],
  stok: ['majezik kaç tane var', 'majezik fiyatı ne', 'kritik stok', 'en acil ne sipariş edeyim', 'miadı yaklaşanlar', 'majezik partileri', 'majezik kaç gün yeter', 'sipariş önerisi', 'istek listesi', 'depoya iade edilebilecekler', 'imha bekleyenler', 'majezik muadili'],
  satis: ['bugün ne kadar sattık', 'satış özeti', 'en çok satanlar', 'satış listesi', 'bu ay hedefe ne kadar kaldı', 'bu ay kâr ne kadar', 'muhasebe özeti', 'personel satışları', 'abc analizi', 'en karlı ürünler', 'kategoriye göre satış', 'nakit ne kadar sattık'],
  kasa: ['kasa durumu', 'kasada kaç lira olmalı', 'kasa kapanışları', 'kasa hareketleri', 'kasada ne kadar para var', 'kasa kapandı mı', 'kasa'],
  fatura: ['ödenmemiş faturalar', 'selçuk faturaları', 'zft7777 faturası ne kadar', '23456,78 liralık fatura', 'bu ay ne kadar alış yaptık', 'depolara borcum ne kadar', 'en acil ödeme', 'fatura özeti', 'muhasebe özeti'],
  tedarikci: ['nevzat eczanın telefonu', 'nevzat ecza yetkilisi kim'],
  odeme: ['çekler', 'bankada ne var', 'sgk alacağı ne kadar'],
  siparis: ['sipariş taslağında ne var', 'taslak siparişte ne var', 'açık siparişler', 'transferler'],
  sayim: ['dolap sıcaklığı kaç', 'sayım listesi'],
  rapor: ['bu ay kâr ne kadar', 'bu ay hedefe ne kadar kaldı', 'bugün ne kadar sattık', 'satış özeti', 'son 30 gün satış özeti', 'muhasebe özeti', 'en karlı ürünler'],
  gider: ['bu ay giderler', 'gider listesi', 'bu ay kâr ne kadar', 'muhasebe özeti', 'gelir gider'],
  gorev: ['görevlerim', 'nöbet ne zaman', 'vardiya notları'],
  musteri: ['veresiye toplam ne kadar', 'bugün veresiye ne kadar yazıldı', 'veresiye listesi', 'zornek deneksoyun borcu ne', 'zornek borcu ne', 'zornekin telefonu', 'zornek deneksoy ne almış', 'istek listesi', 'emanetler', 'ödeme türüne göre satış', 'alacağım ne kadar', 'zornek 100 lira ödedi', 'zornekin telefonunu 0555 444 33 22 yap'],
  ayar: ['kasiyer en fazla ne kadar indirim yapabilir', 'kasiyer indirim sınırı ne', 'indirim limiti'],
};
const CUMLELER = [...new Set(Object.values(SORULAR).flat())];

test('denetlenen değerler izinler açıkken gerçekten görünür', async () => {
  const yanitlar = [];
  for (const metin of CUMLELER) yanitlar.push(JSON.stringify(await sor('eczaci', metin)) + JSON.stringify(await sor('admin', metin)));
  for (const [ad] of MODULLER) assert.ok(yanitlar.some((y) => sir[ad].test(y)), `${ad}: ${sir[ad]}`);
});

for (const rol of ROLLER) {
  test(`${rol}: okuması kapalı bölümün verisi hiçbir yerel yanıtta geçmez`, async () => {
    const acik = [];
    for (const [ad] of MODULLER) {
      kapat(rol, [`${ad}.okuma`]);
      for (const metin of CUMLELER) {
        const y = aranan(await sor(rol, metin));
        // Sorunun kendi içinde geçen ad yanıtta yinelenebilir.
        if (sir[ad].test(y)) acik.push(`${ad} kapalı · ${metin} → ${y.slice(0, 260)}`);
      }
    }
    assert.deepEqual(acik, []);
  });

  test(`${rol}: okuması kapalı bölümün verisi hiçbir araç sonucunda ve kartta geçmez`, async () => {
    const kayit = pencereKaydiOlustur();
    const user = db.prepare("SELECT * FROM kullanicilar WHERE kullanici_adi = ?").get(rol);
    const DEGER = { ilac_id: x.u.majezik, musteri_id: x.musteri, fatura_id: x.f.f1, siparis_id: x.sp1, sorgu: 'majezik', gun: 30, ay: GUN.bugun.slice(0, 7), baslangic: GUN.ayBasi, bitis: GUN.bugun, tarih: GUN.bugun, kod: 'HC1', suzgec: 'bu_ay' };
    const acik = [];
    for (const [ad] of MODULLER) {
      kapat(rol, [`${ad}.okuma`]);
      for (const { ad: arac, tur, girdi } of kayit.listele(user)) {
        if (tur !== 'okuma') continue;
        const verilen = Object.fromEntries(Object.keys(girdi.properties).filter((k) => girdi.required.includes(k) || k === 'suzgec').map((k) => [k, DEGER[k] ?? girdi.properties[k].enum?.[0]]));
        let sonuc;
        try { sonuc = JSON.stringify(await kayit.eris(user, arac).calistir({ user }, verilen)); } catch (err) { sonuc = err.message; }
        if (sir[ad].test(sonuc)) acik.push(`${ad} kapalı · ${arac} → ${sonuc.slice(0, 200)}`);
      }
      for (const metin of YAZMALAR) {
        const y = aranan(await sor(rol, metin));
        if (sir[ad].test(y)) acik.push(`${ad} kapalı · ${metin} → ${y.slice(0, 260)}`);
      }
    }
    assert.deepEqual(acik, []);
  });
}
const YAZMALAR = ['majezigin rafını c2 yap', 'majezik fiyatını 120 yap', 'majezige yüzde 10 zam yap', 'majezigin barkodunu 8690000011119 yap', 'majezik alış fiyatını 50 yap', 'majezik stoğunu 5 yap sayım farkı', 'zft7777 vadesini 2027-01-05 yap', 'nevzatın telefonunu 0312 111 22 33 yap',
  'nevzata 500 tl nakit ödedim', 'selçuğa 500 tl nakit ödedim', 'dolap görevini tamamlandı yap', 'zornek deneksoyun telefonunu 0555 444 33 22 yap', 'zornek deneksoy 100 lira ödedi', 'kasayı kapat sayılan 585', 'bu ay hedefi 100000 yap', 'son satışı iptal et'];

test('okuma kapatılmışken eski işlemler ve geri alma kartı eski değeri göstermez', async () => {
  const r = await sor('eczaci', 'majezigin rafını c2 yap');
  assert.equal(r.onaylar?.length, 1, JSON.stringify(r));
  app.locals.apiSinirlayici.sifirla();
  const kart = (await c.eczaci.post('/api/asistan', { pencere: true, mesajlar: [{ rol: 'kullanici', metin: 'majezigin rafını c2 yap' }] })).data;
  assert.equal((await c.eczaci.onay('/api/asistan/onayla', { onayKimligi: kart.onaylar[0].onayKimligi })).status, 200);
  assert.match(JSON.stringify(await sor('eczaci', 'geri al')), /ZRAF7/);
  for (const kapali of [['urun.okuma'], ['okuma']]) {
    kapat('eczaci', kapali);
    for (const metin of ['geri al', 'bugün yaptığın değişiklikleri geri al', 'majezigin rafını d4 yap']) {
      const y = await sor('eczaci', metin);
      assert.doesNotMatch(JSON.stringify(y), /ZRAF7|C2/, metin);
      assert.equal(y.onaylar, undefined);
    }
  }
});

test('bölüm kapalıyken yanıt yanlış bir şey söylemez, açık bölüm çalışmayı sürdürür', async () => {
  kapat('eczaci', ['urun.okuma']);
  const fiyat = (await sor('eczaci', 'majezik fiyatı ne')).yanit;
  assert.match(fiyat, /kapalı|yetki/i);
  assert.doesNotMatch(fiyat, /girilmemiş|undefined/);
  assert.match((await sor('eczaci', 'majezik kaç tane var')).yanit, /7\.317/);
  assert.match(JSON.stringify(await sor('eczaci', 'miadı geçmiş ürünler')), /Bepanthen/);
  kapat('eczaci', ['musteri.okuma']);
  assert.doesNotMatch((await sor('eczaci', 'bugün veresiye ne kadar yazıldı')).yanit, /0,00/);
  assert.match((await sor('eczaci', 'bugün ne kadar sattık')).yanit, /Ciro/);
  kapat('eczaci', ['rapor.okuma']);
  assert.match((await sor('eczaci', 'bugün ne kadar sattık')).yanit, /Ciro/);
  kapat('eczaci', ['kasa.okuma']);
  assert.match((await sor('eczaci', 'kasa durumu')).yanit, /yetki|kapalı/i);
  // Yalnız yeni kayıt ekleyen işlem bir şey göstermez; okuma kapalıyken de hazırlanır.
  kapat('eczaci', ['gorev.okuma']);
  assert.equal((await sor('eczaci', 'vitrini düzenle diye görev ekle')).onaylar?.length, 1);
});
