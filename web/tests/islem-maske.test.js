// İşlem kaydı kişisel veri tutmaz: kimlik numarası, kişi ve doktor adı, telefon, adres, e-posta ve müşteri adı
// taşıyabilen serbest metin '***' yazılır; kalan alanlar durur. Bekçi test, rotalardan okunan yeni alanları da yakalar.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

const AD = 'Gizli Deneme Kişisi';
const TC = '10000000146';
const TEL = '05321112233';
const EPOSTA = 'gizli@ornek.test';
const ADRES = 'Gizli Sokak 7';
const IZLER = [AD, TC, TEL, EPOSTA, ADRES, 'Gizli'];
const kisi = { ad_soyad: AD, tc_no: TC, telefon: TEL, email: EPOSTA, adres: ADRES, il: 'Gizli İl' };

// [adres, gövde, kayıtta durması gereken alan]
const ISTEKLER = [
  ['/api/satislar', { kalemler: [{ ilac_id: 1, adet: 1 }], musteri_id: 1, hasta_tc: TC, doktor_adi: AD, recete_no: 'R1' }, 'recete_no'],
  ['/api/e-arsiv/satis/1', { alici: kisi }, 'alici'],
  ['/api/hediye-cekleri', { tutar: 50, odeme_tipi: 'nakit', alici_adi: AD }, 'tutar'],
  ['/api/satislar/bekleyen', { etiket: AD, veri: { sepet: [{ ilac_id: 1, adet: 1 }], musteri_id: 1, musteri_adi: AD, musteri: kisi, hasta_tc: TC, doktor: AD } }, 'veri'],
  ['/api/bildirimler', { musteri_id: 999999, kanal: 'sms', mesaj: `Sayın ${AD}` }, 'musteri_id'],
  ['/api/bildirimler/toplu', { segment: 'yok', kanal: 'sms', mesaj: `${AD} için` }, 'segment'],
  ['/api/istekler', { urun_adi: 'Deneme ürün', adet: 2, musteri_adi: AD, telefon: TEL, notlar: `${AD} arayacak` }, 'urun_adi'],
  ['/api/veresiye/999999/tahsilat', { tutar: 5, odeme_tipi: 'nakit', aciklama: `${AD} elden` }, 'tutar'],
  ['/api/veresiye/999999/plan', { taksit_sayisi: 3, not_metni: AD }, 'taksit_sayisi'],
  ['/api/cek-senet', { tur: 'cek', tutar: 5, taraf: AD, aciklama: AD }, 'tur'],
  ['/api/iadeler', { satis_id: 999999, neden: `${AD} vazgeçti` }, 'satis_id'],
  ['/api/iadeler/iptal/999999', { neden: AD }, null],
  ['/api/kasa-kapanislari', { nakit_sayilan: -1, not_metni: AD }, 'nakit_sayilan'],
  ['/api/kasa-kapanislari/hareketler', { tip: 'cikis', tutar: 5, aciklama: `${AD} avans` }, 'tip'],
  ['/api/gorevler', { baslik: `${AD} aranacak`, aciklama: AD, oncelik: 'x' }, 'oncelik'],
  ['/api/musteri-gruplari', { ad: `${AD} ailesi` }, null],
  ['/api/tedarikciler', { ad: '', yetkili: AD, telefon: TEL, email: EPOSTA, adres: ADRES }, null],
  ['/api/kullanicilar', { kullanici_adi: 'deneme', sifre: 'x', ad_soyad: AD, rol: 'kasiyer' }, 'rol'],
  ['/api/kalite/imhalar', { yontem: 'x', tanik: AD }, 'yontem'],
  // Kesilen uzun gövdede de ad yarım kalarak sızmaz: önce gizlenir, sonra kesilir
  ['/api/istekler', { dolgu: 'a'.repeat(965), musteri_adi: AD }, null]
];

test('kişisel alanlar işlem kaydına yazılmaz; kimlikler ve diğer alanlar durur', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const { id: once } = db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM islem_kayitlari').get();
    for (const [yol, govde] of ISTEKLER) await admin.post(yol, govde);
    const sorgu = () => db.prepare('SELECT yol, detay FROM islem_kayitlari WHERE id > ? ORDER BY id').all(once);
    for (let i = 0; i < 100 && sorgu().length < ISTEKLER.length; i++) await new Promise((r) => setTimeout(r, 20));
    const kayitlar = sorgu();
    assert.equal(kayitlar.length, ISTEKLER.length);
    const sizan = kayitlar.filter((k) => IZLER.some((iz) => (k.detay || '').includes(iz))).map((k) => `${k.yol} ${k.detay.slice(0, 300)}`);
    assert.deepEqual(sizan, []);
    ISTEKLER.forEach(([yol, , duran], i) => {
      if (duran) assert.ok(kayitlar[i].detay.includes(`"${duran}":`), `${yol}: ${duran} kayıtta durmalı (${kayitlar[i].detay})`);
    });
    const satis = JSON.parse(kayitlar[0].detay);
    assert.deepEqual([satis.musteri_id, satis.hasta_tc, satis.doktor_adi, satis.kalemler[0].ilac_id], [1, '***', '***', 1]);
  } finally {
    await s.kapat();
  }
});

test('ürün ve stok işlemlerinin açıklaması kayıtta durur', () => {
  const { detayOzetle } = require('../server/islemKaydi');
  assert.match(detayOzetle('/api/ilaclar/3/stok', { aciklama: 'sevkiyat', telefon: TEL }), /sevkiyat/);
  assert.doesNotMatch(detayOzetle('/api/ilaclar/3/stok', { aciklama: 'sevkiyat', telefon: TEL }), /0532/);
  assert.equal(detayOzetle('/api/faturalar/xml', Buffer.from(`<ad>${AD}</ad>`)), null);
  let derin = { musteri_adi: AD };
  for (let i = 0; i < 5000; i++) derin = { ic: derin };
  assert.doesNotMatch(detayOzetle('/api/istekler', derin), /Gizli/);
});

// Bekçi: sunucunun istek gövdesinden okuduğu, adı kişisel veriyi andıran her alan gizlenmelidir
test('rotaların okuduğu kişisel alan adlarının hepsi gizlenir', () => {
  const { detayOzetle } = require('../server/islemKaydi');
  const kok = path.join(__dirname, '../server');
  const dosyalar = [...fs.readdirSync(kok), ...fs.readdirSync(path.join(kok, 'routes')).map((d) => 'routes/' + d)].filter((d) => d.endsWith('.js'));
  const alanlar = new Set();
  for (const d of dosyalar) {
    const metin = fs.readFileSync(path.join(kok, d), 'utf8');
    for (const [, ad] of metin.matchAll(/\b(?:req\.body|govde|body|b)\??\.([a-z_][a-z0-9_]*)/g)) alanlar.add(ad);
    for (const [, liste] of metin.matchAll(/const \{([^}]*)\} = (?:req\.body|govde|body|b)\b/g)) {
      for (const ad of liste.split(',')) alanlar.add(ad.split(/[:=]/)[0].trim());
    }
  }
  const KISISEL = /(^|_)(tc|tckn|telefon|gsm|adres\d?|e?mail|eposta|tanik|yetkili|taraf|alici|hasta|doktor|musteri)(_|$)|ad_?soyad|^(aciklama|notlar|not|not_metni|neden|mesaj|metin|etiket|baslik|gerekce)$/;
  // Kişisel veri olmayanlar: kimlik numaraları, sayılar ve seçenekler
  const DEGIL = new Set(['musteri_id', 'hasta_rapor_id', 'hasta_yas', 'hasta_cinsiyet', 'hasta_yaslilik', 'yasli_uyari']);
  const adaylar = [...alanlar].filter((a) => KISISEL.test(a) && !DEGIL.has(a));
  assert.ok(adaylar.length >= 10, adaylar.join(', '));
  const sizan = adaylar.filter((a) => detayOzetle('/api/satislar', { [a]: 'GizliDeger' }).includes('GizliDeger'));
  assert.deepEqual(sizan, []);
});
