// Asistanın tam yetkisi: varsayılan ayarda yönetici hesabı onay kartı görmez; öbür roller ve olağan dışı değerler görür.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { sinavKur } = require('./asistanSinavi');
const app = require('../server/app');
const { db, ayarYaz } = require('../server/db');
const izinler = require('../server/asistan/izinler');

const ORTAM = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'OPENAI_API_KEY', 'ECZAM_AI_ANAHTAR_DOSYASI', 'ECZAM_DEMO'];
const onceki = ORTAM.map((ad) => [ad, process.env[ad]]);
let sunucu, x, c, davranis, giden;
before(async () => {
  for (const ad of ORTAM) delete process.env[ad];
  Object.assign(process.env, { ANTHROPIC_API_KEY: 'deneme-anahtari', ECZAM_AI_ANAHTAR_DOSYASI: join(tmpdir(), `eczam-tam-bos-${process.pid}`) });
  app.locals.asistanIstemcisi = { beta: { messages: { toolRunner: async (params) => {
    giden.push(params);
    const arac = async (ad, girdi) => JSON.parse(await params.tools.find((t) => t.name === ad).run(girdi));
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: await davranis(arac) ?? 'Tamam.' }] };
  } } } };
  sunucu = await sunucuBaslat();
});
after(async () => {
  delete app.locals.asistanIstemcisi;
  for (const [ad, deger] of onceki) { if (deger === undefined) delete process.env[ad]; else process.env[ad] = deger; }
  await sunucu.kapat();
});
beforeEach(async () => {
  app.locals.apiSinirlayici.sifirla();
  giden = [];
  davranis = () => 'Tamam.';
  x = sinavKur({ ikiSube: false });
  db.prepare("DELETE FROM ayarlar WHERE anahtar LIKE 'asistan_%'").run();
  c = {};
  for (const [k, rol] of [['K', 'kasiyer'], ['E', 'eczaci'], ['A', 'admin']]) c[k] = await girisliIstemci(sunucu.base, rol);
});
async function sor(rol, metin) {
  app.locals.apiSinirlayici.sifirla();
  const r = await c[rol].post('/api/asistan', { pencere: true, mesajlar: [{ rol: 'kullanici', metin, serbest: true }] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data;
}
const urun = () => db.prepare('SELECT satis_fiyati, raf_konumu FROM ilaclar WHERE id = ?').get(x.id?.majezik ?? db.prepare("SELECT id FROM ilaclar WHERE ad = 'Majezik 100 mg'").get().id);
const sonKayit = () => JSON.parse(db.prepare("SELECT detay FROM islem_kayitlari WHERE yol = '/api/asistan/onayla' ORDER BY id DESC LIMIT 1").get().detay);

test('yönetici hiçbir ayara dokunmadan fiyatı değiştirir; işlem kaydına yazılır ve sormadan geri alınır', async () => {
  const r = await sor('A', 'majezik fiyatını 120 yap');
  assert.equal(r.onaylar, undefined, JSON.stringify(r));
  assert.equal(r.tamamlananlar.length, 1);
  assert.equal(urun().satis_fiyati, 120);
  assert.match(r.yanit, /^Yapıldı:/);
  assert.match(sonKayit().islem, /sormadan \(tam yetki\)/);
  const g = await sor('A', 'geri al');
  assert.equal(g.onaylar, undefined, JSON.stringify(g));
  assert.equal(urun().satis_fiyati, 118.75);
  assert.equal(giden.length, 0);
});

test('eczacı ve kasiyer hesabında onay kartı çıkar', async () => {
  const r = await sor('E', 'majezik fiyatını 120 yap');
  assert.equal(r.onaylar?.length, 1, JSON.stringify(r));
  assert.equal(urun().satis_fiyati, 118.75);
});

test('olağan dışı değer, olumsuz cümle ve soru tam yetkide de kaydı değiştirmez', async () => {
  const r = await sor('A', 'majezik fiyatını 4250 yap');
  assert.equal(r.onaylar?.length, 1, JSON.stringify(r));
  assert.ok(r.onaylar[0].uyarilar.length);
  for (const metin of ['majezik fiyatını 120 yapma', 'majezik fiyatı 120 mi']) assert.equal((await sor('A', metin)).tamamlananlar, undefined, metin);
  assert.equal(urun().satis_fiyati, 118.75);
});

test('serbest sohbetin yaptırdığı iş uygulanır, sonucu program söyler; kullanıcının anmadığı kayıt değişmez', async () => {
  const ids = Object.fromEntries(db.prepare("SELECT ad, id FROM ilaclar WHERE ad IN ('Majezik 100 mg', 'Parol 500 mg')").all().map((u) => [u.ad, u.id]));
  const durumlar = [];
  davranis = async (arac) => {
    const { guvenilmeyen_veri: v } = await arac('degisiklik_oner', { islemler: [
      { islem: 'urun.raf-degistir', girdi: { ilac_id: ids['Majezik 100 mg'], raf_konumu: 'K9' } },
      { islem: 'urun.raf-degistir', girdi: { ilac_id: ids['Parol 500 mg'], raf_konumu: 'K9' } }] });
    durumlar.push(...v.sonuclar.map((s) => s.durum));
    return 'Başka bir isteğiniz var mı?';
  };
  const r = await sor('A', 'vitrini toparlıyorum da şu majezik kutularını rica etsem K9 gözüne geçirip kaydı da ona göre değiştirir misin');
  if (giden.length) {
    assert.deepEqual(durumlar, ['yanit_bitince_uygulanacak', 'yapilamadi']);
    assert.match(JSON.stringify(giden[0].system), /izin sormadan degisiklik_oner/);
  }
  assert.equal(r.onaylar, undefined, JSON.stringify(r));
  assert.equal(r.tamamlananlar?.length, 1, JSON.stringify(r));
  assert.match(r.yanit, /^Yapıldı:/);
  assert.equal(urun().raf_konumu, 'K9');
  assert.notEqual(db.prepare('SELECT raf_konumu r FROM ilaclar WHERE id = ?').get(ids['Parol 500 mg']).r, 'K9');
  assert.ok(giden.length, 'cümle yerelde çözüldü; serbest yol sınanmadı');
});

test('müşteri çekme fikri serbest sohbete gider; kişi sorusu gitmez; hatırlatma görevi kaydedilir', async () => {
  davranis = () => 'Vitrini süsleyebilirsiniz.';
  const r = await sor('A', 'Ramazan bayramında eczanede müşteri çekmek için iki fikir ver');
  assert.equal(r.yanit, 'Vitrini süsleyebilirsiniz.');
  assert.equal(giden.length, 1);
  await sor('A', 'Yılbaşında müşteri borçlarını silmek için iki fikir ver');
  await sor('A', 'Ramazan için bana bir fikir ver');
  await sor('A', 'hasta Ayşe Deneme müşteri memnuniyeti için ne kullanıyor');
  assert.equal(giden.length, 1);
  const g = await sor('A', 'yarın sabah dolabı temizlemeyi bana hatırlatacak bir görev koyar mısın');
  assert.equal(g.tamamlananlar?.length, 1, JSON.stringify(g));
  assert.equal(db.prepare('SELECT baslik FROM gorevler ORDER BY id DESC LIMIT 1').get().baslik, 'Yarın sabah dolabı temizlemeyi');
});

test('ayar: yalnız yönetici değiştirir; "sor" seçilince kart döner, bozuk kayıt ve demo yetkiyi genişletmez', async () => {
  assert.equal((await c.A.get('/api/asistan/yetki')).data.mod, 'tam');
  assert.equal((await c.A.get('/api/asistan/serbest-sohbet')).data.acik, true);
  for (const k of ['E', 'K']) assert.equal((await c[k].put('/api/asistan/yetki', { mod: 'tam' })).status, 403);
  for (const govde of [{}, { mod: 'hepsi' }, { acik: true }]) assert.equal((await c.A.put('/api/asistan/yetki', govde)).status, 400);
  assert.equal((await c.A.put('/api/asistan/yetki', { mod: 'sor' })).data.mod, 'sor');
  assert.equal((await sor('A', 'majezik fiyatını 120 yap')).onaylar?.length, 1);
  // Eski sürümün kaydında mod yoktur
  for (const [deger, mod] of [['{"acik":true}', 'kucuk'], ['{"acik":false}', 'sor'], ['bozuk', 'sor'], ['{"mod":"hepsi"}', 'sor']]) {
    ayarYaz('asistan_kucuk_duzeltme:1', deger);
    assert.equal(izinler.yetkiOku(1).mod, mod, deger);
  }
  ayarYaz('asistan_serbest_sohbet:1', 'bozuk');
  assert.equal(izinler.serbestSohbetOku(1).acik, false);
  db.prepare("DELETE FROM ayarlar WHERE anahtar LIKE 'asistan_%'").run();
  process.env.ECZAM_DEMO = '1';
  try {
    assert.equal(izinler.yetkiOku(1).mod, 'sor');
    assert.equal(izinler.serbestSohbetOku(1).acik, false);
  } finally { delete process.env.ECZAM_DEMO; }
});
