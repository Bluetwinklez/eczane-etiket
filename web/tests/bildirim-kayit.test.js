// Telefon bildirimi yalnız tür ve sayısal kayıt numarası taşır; telefon dokunuşta bu kaydı açar.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const test = require('node:test');
const { sunucuBaslat, girisliIstemci, sahteSayfaOcr, bilgisizSayfaOcr } = require('./helpers');
const app = require('../server/app');
const { db } = require('../server/db');
const push = require('../server/push');
const { fcmGonder } = require('../server/fcm');

const AYARLAR = ['ECZAM_FCM_SERVICE_ACCOUNT', 'ECZAM_APNS_KEY_ID', 'ECZAM_APNS_TEAM_ID', 'ECZAM_APNS_PRIVATE_KEY', 'ANTHROPIC_API_KEY'];
const eski = AYARLAR.map((k) => process.env[k]);
for (const k of AYARLAR) delete process.env[k];
test.after(() => AYARLAR.forEach((k, i) => { if (eski[i] === undefined) delete process.env[k]; else process.env[k] = eski[i]; }));

const adminId = () => db.prepare("SELECT id FROM kullanicilar WHERE kullanici_adi = 'admin'").get().id;
function cihazEkle() {
  db.prepare('DELETE FROM bildirim_cihazlari').run();
  db.prepare('INSERT INTO bildirim_cihazlari (kullanici_id, platform, belirtec, guncelleme) VALUES (?, ?, ?, ?)')
    .run(adminId(), 'ios', 'ab'.repeat(32), 'sentetik');
}
async function gonderilen(tur, secenek) {
  const icerikler = [];
  await push.pushGonder(tur, { ...secenek, gonderici: async (_c, icerik) => { icerikler.push(icerik); return 200; } });
  return icerikler;
}

test('APNs içeriği yalnız tür ve pozitif tam sayı kayıt numarası ekler', async () => {
  cihazEkle();
  const [icerik] = await gonderilen('fatura', { kayit: 42 });
  assert.deepEqual(Object.keys(icerik).sort(), ['aps', 'kayit', 'tur']);
  assert.equal(icerik.kayit, 42);
  for (const kotu of [undefined, null, 0, -3, 1.5, '42', '#/profil', NaN, 2 ** 60]) {
    const [i] = await gonderilen('fatura', { kayit: kotu });
    assert.deepEqual(Object.keys(i).sort(), ['aps', 'tur'], String(kotu));
  }
});

test('FCM verisi metin olarak tür ve kayıt numarası taşır; numara yoksa yalnız tür', async () => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const ayar = { proje: 'ornek-proje', eposta: 'deneme@ornek-proje.example', anahtar: privateKey.export({ format: 'pem', type: 'pkcs8' }) };
  const govdeler = [];
  const istek = async (adres, secenek) => {
    if (adres.includes('oauth2')) return { status: 200, headers: new Headers(), json: async () => ({ access_token: 'j' }) };
    govdeler.push(JSON.parse(secenek.body).message);
    return { status: 200, headers: new Headers(), json: async () => ({}) };
  };
  const aps = { alert: { title: 'Başlık', body: 'Metin' } };
  await fcmGonder({ belirtec: 'x'.repeat(100) }, { aps, tur: 'fatura', kayit: 7 }, ayar, { istek });
  await fcmGonder({ belirtec: 'x'.repeat(100) }, { aps, tur: 'gun_sonu' }, ayar, { istek });
  assert.deepEqual(govdeler.map((m) => m.data), [{ tur: 'fatura', kayit: '7' }, { tur: 'gun_sonu' }]);
});

test('kritik stok: tek ürün kritikse numarası gider, birden çoksa gitmez', async (t) => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  process.env.ECZAM_FCM_SERVICE_ACCOUNT = JSON.stringify({
    project_id: 'ornek-proje', client_email: 'deneme@ornek-proje.example', private_key: privateKey.export({ format: 'pem', type: 'pkcs8' })
  });
  const veriler = [];
  t.mock.method(globalThis, 'fetch', async (adres, secenek) => {
    if (String(adres).includes('oauth2')) return new Response(JSON.stringify({ access_token: 'j' }), { status: 200 });
    veriler.push(JSON.parse(secenek.body).message.data);
    return new Response('{}', { status: 200 });
  });
  db.prepare('DELETE FROM bildirim_cihazlari').run();
  db.prepare('INSERT INTO bildirim_cihazlari (kullanici_id, platform, belirtec, guncelleme) VALUES (?, ?, ?, ?)')
    .run(adminId(), 'android', 'x'.repeat(100), 'sentetik');
  db.prepare('UPDATE ilaclar SET kritik_stok = -1').run();
  const [birinci, ikinci] = db.prepare('SELECT id FROM ilaclar ORDER BY id LIMIT 2').all().map((r) => r.id);
  db.prepare('UPDATE ilaclar SET kritik_stok = 1000000 WHERE id = ?').run(birinci);
  await push.zamanliPush(new Date('2026-12-05T00:00:00Z'), '23:59');
  db.prepare('UPDATE ilaclar SET kritik_stok = 1000000 WHERE id = ?').run(ikinci);
  await push.zamanliPush(new Date('2026-12-06T00:00:00Z'), '23:59');
  assert.deepEqual(veriler.filter((v) => v.tur === 'kritik_stok'), [{ tur: 'kritik_stok', kayit: String(birinci) }, { tur: 'kritik_stok' }]);
  delete process.env.ECZAM_FCM_SERVICE_ACCOUNT;
});

test('fatura bildirimleri: görünen olaylar tek faturaya aitse numarası gider', async () => {
  const fb = require('../server/faturaBildirimleri');
  cihazEkle();
  const faturaEkle = (no) => Number(db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, fatura_no, tarih) VALUES (1, 'foto', 'hata', ?, '2026-12-16')").run(no).lastInsertRowid);
  const giden = [];
  const gonderici = async (_c, icerik) => { giden.push(icerik); return 200; };
  db.prepare('DELETE FROM faturalar').run();
  await fb.esitle(1, { bugun: '2026-12-16', gonderici });
  giden.length = 0;
  const tek = faturaEkle('BK-1');
  await fb.esitle(1, { bugun: '2026-12-16', gonderici });
  assert.equal(giden.at(-1)?.tur, 'fatura_bildirimi');
  assert.equal(giden.at(-1).kayit, tek);
  faturaEkle('BK-2');
  faturaEkle('BK-3');
  await fb.esitle(1, { bugun: '2026-12-16', gonderici });
  assert.equal(giden.at(-1).kayit, undefined);
  assert.doesNotMatch(JSON.stringify(giden), /BK-/);
});

test('yapay zekâ okuması bitince ya da okunamayınca fatura numarası bildirime verilir', async (t) => {
  const s = await sunucuBaslat();
  process.env.ANTHROPIC_API_KEY = 'sentetik-test';
  app.locals.faturaSayfaOcr = sahteSayfaOcr();
  const cagrilar = [];
  t.mock.method(push, 'pushGonder', async (tur, secenek) => { cagrilar.push([tur, secenek.kayit]); });
  // Her yükleme ayrı baytlar taşır: aynı sayfa ikinci kez kabul edilmez.
  const sayfa = (dolgu) => `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(300, dolgu), Buffer.from([0xff, 0xd9])]).toString('base64')}`;
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    for (const [dolgu, okuyucu, tur] of [
      [8, async () => ({ okuyan: 'test', veri: { baslik: { fatura_no: 'SENTETIK-BK', tarih: '2026-12-19' }, kalemler: [] } }), 'fatura'],
      [9, async () => { throw new Error('Sentetik okuma kesintisi'); }, 'fatura_hata']
    ]) {
      // Yerelde de okunamayan sayfa: yapay zekâ hatası hata bildirimi olarak kalır
      if (tur === 'fatura_hata') app.locals.faturaSayfaOcr = bilgisizSayfaOcr();
      cagrilar.length = 0;
      app.locals.faturaOkuyucu = okuyucu;
      const yukle = await e.post('/api/faturalar', { sayfalar: [sayfa(dolgu)], dis_aktarim_onayi: true });
      assert.equal(yukle.status, 201, JSON.stringify(yukle.data));
      for (let i = 0; i < 300 && !cagrilar.length; i++) await new Promise((coz) => setTimeout(coz, 10));
      assert.deepEqual(cagrilar, [[tur, yukle.data.id]]);
    }
  } finally {
    delete process.env.ANTHROPIC_API_KEY;
    delete app.locals.faturaOkuyucu;
    delete app.locals.faturaSayfaOcr;
    await s.kapat();
  }
});
