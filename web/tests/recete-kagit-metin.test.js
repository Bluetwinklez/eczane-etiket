// Kâğıt reçete yardımının bütün yazıları karar desteği dilinde kalır: ödeme sözü, reçeteyi değiştirme önerisi,
// "programın okuduğu el yazısı" ya da "Medula çalışıyor" iddiası bulunmaz.
process.env.ECZANEM_DB_PATH = ':memory:';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const RK = require('../server/receteKontrol');

const oku = (d) => fs.readFileSync(path.join(__dirname, '..', d), 'utf8');
// Betikteki yazılar: açıklama satırları dışında tırnak ve kalıp içindekiler
const betikYazisi = (d) => oku(d).replace(/^\s*\/\/.*$/gm, '');
const YASAK = [
  [/(?:SGK|kurum)[^.]{0,60}(?:öde|karşıla)/iu, 'SGK ödeme sözü'],
  [/ödeme(?:z|si|yecek)|öder|ödenir|ödenmez|geri öden/iu, 'ödeme sözü'],
  [/reçete(?:yi|ye|deki|nin)?[^.]{0,40}(?:değiştirin|düzeltin|ekleyin|silin|tamamlayın|yazın)/iu, 'reçeteyi değiştirme önerisi'],
  [/(?:kaşe|imza|tarih|tanı)(?:yı|sını|ni)? (?:ekleyin|atın|yazın)/iu, 'reçeteye ekleme önerisi'],
  [/Medula[^.]{0,30}çalış(?:ıyor|ır)/iu, 'Medula çalışıyor iddiası'],
  [/el yazısını (?:okur|okuyor|tanır)/iu, 'el yazısı iddiası'],
  [/SGK (?:will|does not|won't)[^.]{0,20}pay|reimburs/i, 'İngilizce ödeme sözü']
];
function denetle(ad, metin) {
  for (const [kalip, neden] of YASAK) assert.ok(!kalip.test(metin), `${ad}: ${neden}: ${(metin.match(kalip) || [])[0]}`);
}

test('denetim yasak cümleleri yakalar', () => {
  for (const m of ['SGK bu reçeteyi öder', 'SGK karşılamaz', 'Bedeli ödenmez', 'Reçetedeki tarihi düzeltin', 'Medula bağlantısı çalışıyor', 'Program el yazısını okur', 'Kaşe ekleyin']) {
    assert.throws(() => denetle('örnek', m), undefined, m);
  }
});

test('kâğıt kontrol bulgularının bütün cümleleri', () => {
  const ortak = { kullanildi: true, protokol_hasta_no: true, yas_uyumsuz: true };
  const yok = Object.fromEntries(RK.KAGIT_ALANLARI.var_yok.map((a) => [a, 'yok']));
  const farkli = Object.fromEntries(RK.KAGIT_ALANLARI.ayni_farkli.map((a) => [a, 'farkli']));
  const metinler = [
    ...RK.kagitKontrol({ kagit: { ...ortak, ...yok, ...farkli, etiket_tarihi: '2026-12-01', randevu_tarihi: '2026-12-20' }, tarih: '2026-12-07', hasta_yas: 34 }),
    ...RK.kagitKontrol({ kagit: { kullanildi: true }, tarih: null })
  ].map((n) => n.metin);
  assert.ok(metinler.length >= 13);
  for (const m of metinler) denetle('bulgu', m);
  denetle('ayar', Object.values(RK.EK_KONTROLLER.kagit).join(' '));
});

test('hazır yardım kayıtları ve tanı cümleleri', () => {
  const veri = require('../server/receteYardimVeri');
  for (const k of Object.values(veri).flat()) denetle(k.kod, Object.values(k).join(' '));
  const eksik = RK.kontrolEt({ recete: { tanilar: [], kagit: { kullanildi: true } }, kalemler: [], kurallar: [] }).recete_nedenleri.map((n) => n.metin).join(' ');
  assert.match(eksik, /Tanı girilmedi/);
  denetle('tanı eksik', eksik);
  for (const y of sunucuUyarilari()) denetle('tanı arama', y);
});

// Tanı aramasının ekrana giden uyarıları
const sunucuUyarilari = () => [...oku('server/routes/receteKontrol.js').matchAll(/uyarilar\.push\('([^']+)'\)/g)].map((m) => m[1]);

test('ekran yazıları ve İngilizce karşılıkları', () => {
  const sozluk = oku('public/js/web-dil.js');
  const EN = new Map([...sozluk.matchAll(/^ {4}("(?:[^"\\]|\\.)*"): ("(?:[^"\\]|\\.)*"),?$/gm)].map((m) => [JSON.parse(m[1]), JSON.parse(m[2])]));
  const pencere = {};
  for (const d of ['public/js/views/receteKagit.js', 'public/js/views/receteYardim.js']) {
    const ekran = betikYazisi(d);
    denetle(d, ekran);
    assert.doesNotMatch(ekran, /style=|onclick=/, 'satır içi biçim ya da betik yok');
    require('node:vm').runInNewContext(oku(d), { window: pencere });
  }
  const etiketsiz = (html) => html.split(/<[^>]*>/);
  // Ekranda görünen her sabit yazının İngilizcesi vardır
  const yazilar = [
    ...etiketsiz(pencere.ReceteKagit.html() + pencere.ReceteYardim.araHtml() + pencere.ReceteYardim.kartlarHtml()),
    ...pencere.ReceteYardim.TABLOLAR.flatMap((t) => [t.baslik, t.aciklama, t.bos, ...t.basliklar, ...t.isaretler.map((x) => x[1]), ...t.alanlar.flatMap(([, ad, o]) => [ad, o.ipucu, ...(o.secenekler || []).map((x) => x[1])])]),
    ...[...oku('public/js/views/receteYardim.js').matchAll(/>([^<>${}`\n]*[A-Za-zÇĞİÖŞÜçğıöşü]{2}[^<>${}`\n]*)</g)].map((m) => m[1]),
    ...[...oku('public/js/views/receteYardim.js').matchAll(/placeholder="([^"$]+)"/g)].map((m) => m[1]),
    ...sunucuUyarilari()
  ].map((x) => (x || '').trim()).filter(Boolean);
  assert.ok(yazilar.length > 60);
  for (const y of new Set(yazilar)) {
    assert.ok(EN.has(y), `İngilizcesi yok: ${y}`);
    denetle('İngilizce', EN.get(y));
  }
});
