// Telefonda satış onayı metinlerinin çevirisi ve müşteri aramasında numaranın her yazılışı. Veriler sentetiktir.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { sunucuBaslat, girisliIstemci } = require('./helpers');

let sunucu, kasiyer;
before(async () => {
  sunucu = await sunucuBaslat();
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
after(() => sunucu.kapat());

test('müşteri numarası nasıl yazılmış olursa olsun bulunur; son dört hane yeter', async () => {
  const ekle = async (ad_soyad, telefon) => (await kasiyer.post('/api/musteriler', { ad_soyad, telefon })).data.id;
  const duz = await ekle('Arama Bir', '0532 000 41 07');
  const kodlu = await ekle('Arama İki', '0090 (533) 000 90 45');
  const karma = await ekle('Arama Üç', '+90 (0534) 000 62 18');
  const bul = async (q) => (await kasiyer.get('/api/musteriler?q=' + encodeURIComponent(q))).data.map((m) => m.id);
  for (const [id, sorgular] of [
    [duz, ['0532 000 41 07', '+905320004107', '00905320004107', '+90 (0532) 000 41 07', '5320004107', '4107', 'arama 4107']],
    [kodlu, ['0533 000 90 45', '+90 533 000 90 45', '5330009045', '9045']],
    [karma, ['05340006218', '905340006218', '534 000 62 18', '6218']]
  ]) for (const q of sorgular) assert.deepEqual(await bul(q), [id], q);
  assert.deepEqual(await bul('4108'), []);
});

test('yeni satış metinleri İngilizceye çevrilir', () => {
  const p = {
    navigator: { language: 'tr-TR' }, localStorage: { getItem: () => 'en', setItem() {} },
    document: { documentElement: {}, body: null, addEventListener() {} }, location: {},
    MutationObserver: class { observe() {} }, confirm() {}, prompt() {}, alert() {}
  };
  p.window = p;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/mobil/mobil-dil.js'), 'utf8'), p);
  const { t } = p.EczamDil;
  assert.equal(t('Tutar değişti: 45,00 TL yerine 52,00 TL. Satış yapılmadı; yeni tutarla satmak için yeniden dokunun.'),
    'The amount changed: 52,00 TL instead of 45,00 TL. No sale was made; tap again to sell at the new amount.');
  assert.equal(t('İndirim: 20,00 TL'), 'Discount: 20,00 TL');
  assert.equal(t('Kayıtlı ciddi uyarı var: A + B ve 1 uyarı daha. Satış bağlantı yokken onay sorulmadan yapılmış.'),
    'Serious warning on record: A + B and 1 more. The sale was made offline without asking for approval.');
  for (const metin of ['Toplam', 'Tahmini toplam', 'Kayıtlı ciddi uyarı var', 'Satışta kayıtlı ciddi uyarı var', 'Hayır, sepete dön', 'Evet, satışı tamamla',
    'Satış henüz yapılmadı. Bu uyarıya rağmen satılsın mı?', 'Sepet değişti; satışı yeniden tamamlayın', 'Bağlantı gelince denetlenecek',
    'Bu aramaya uyan borçlu yok', 'Ciddi etkileşim:', 'Alerji notu:', 'Hasta uyarısı:']) assert.notEqual(t(metin), metin, metin);
});
