// Eksik dosyalı yedek ekrandan: indirilen dosyanın adı, ayar ve sağlık yanıtı, geri yükleme yanıtı, belgeleri
// koruyamayan güvenlik yedeğinde geri yüklemenin durması. Tüm veriler sentetiktir.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const kok = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-belge-rota-')));
const secilebilir = path.join(kok, 'secilebilir');
fs.mkdirSync(secilebilir);
process.env.ECZAM_TARAMA_KOKLERI = secilebilir;
process.env.ECZANEM_YEDEK_DIZINI = path.join(kok, 'yedekler');
process.env.ECZAM_BELGE_DIZINI = path.join(kok, 'belgeler');
process.env.ECZAM_FATURA_OZGUN_DIZINI = path.join(kok, 'ozgun');
delete process.env.ECZAM_YEDEK_SIFRESI;
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const BD = require('../server/belgeDosyalari');
const B = require('../server/bulutYedek');
const A = require('../server/yedekAkisi');
const Y = require('../server/yedek');

let s;
let admin;
let satis;
const yol = (id) => path.join(process.env.ECZAM_BELGE_DIZINI, `${id}.pdf`);
function belgeEkle(metin) {
  const veri = Buffer.from('%PDF-1.4 ' + metin);
  const id = Number(db.prepare("INSERT INTO belgeler (sube_id, tur, satis_id, dosya_adi, mime, boyut, sha256) VALUES (1, 'recete', ?, 'a.pdf', 'application/pdf', ?, ?)")
    .run(satis, veri.length, BD.sha(veri)).lastInsertRowid);
  BD.yaz({ id, mime: 'application/pdf' }, veri);
  return id;
}
const yukle = (dosya) => admin.post('/api/yedekleme/import-sunucu', { klasor: secilebilir, dosya });

test.before(async () => {
  s = await sunucuBaslat();
  admin = await girisliIstemci(s.base, 'admin');
  satis = Number(db.prepare("INSERT INTO satislar (sube_id, odeme_tipi, toplam_tutar) VALUES (1, 'nakit', 10)").run().lastInsertRowid);
  await admin.put('/api/belgeler/yedek-ayari', { dahil: true });
});
test.after(async () => {
  await s.kapat();
  fs.rmSync(kok, { recursive: true, force: true });
});

test('eksik dosya: indirilen ad, yedekleme ve sağlık yanıtı söyler; geri yükleme kalan belgeleri yerine koyar', async () => {
  const [kalan, kayip] = [belgeEkle('kalan'), belgeEkle('kayıp')];
  const tamInen = await admin.get('/api/yedekleme/export');
  assert.doesNotMatch(tamInen.headers.get('content-disposition'), /eksik/);
  const asil = fs.readFileSync(yol(kayip));
  fs.rmSync(yol(kayip));
  const inen = await admin.get('/api/yedekleme/export');
  assert.equal(inen.status, 200);
  assert.match(inen.headers.get('content-disposition'), /eczanem-yedek-.*-1-dosya-eksik\.json/);
  assert.deepEqual(inen.data.belge_disarida, [kayip]);

  const eksik = { belge: 1, fatura: 0, neden: 'dosya' };
  const simdi = await admin.post('/api/yedekleme/otomatik/simdi');
  assert.equal(simdi.status, 201);
  assert.deepEqual(simdi.data.eksik, eksik);
  assert.equal((await admin.get('/api/yedekleme/otomatik/ayar')).data.eksik_dosya.belge, 1);
  assert.equal((await admin.get('/api/sistem/yedek-saglik')).data.eksik_dosya.dosya, simdi.data.dosya);

  fs.writeFileSync(path.join(secilebilir, 'eksik.json'), JSON.stringify(inen.data));
  // Yedekte olmayan belge bu bilgisayarda duruyorsa ona dokunulmaz
  fs.writeFileSync(yol(kayip), asil);
  fs.rmSync(yol(kalan));
  for (const geri of [() => yukle('eksik.json'), () => admin.post('/api/yedekleme/import', inen.data)]) {
    const r = await geri();
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.eksik_dosya, { belge: 1, fatura: 0 });
    assert.equal(BD.oku(db.prepare('SELECT * FROM belgeler WHERE id = ?').get(kalan)).toString(), '%PDF-1.4 kalan');
    assert.deepEqual(fs.readFileSync(yol(kayip)), asil);
    assert.deepEqual(fs.readdirSync(process.env.ECZAM_BELGE_DIZINI).sort(), [`${kalan}.pdf`, `${kayip}.pdf`].sort());
  }
  // Listede olmayan eksik belge kabul edilmez
  assert.equal((await admin.post('/api/yedekleme/import', { ...inen.data, belge_disarida: undefined })).status, 400);
});

test('mevcut belgeler güvenlik yedeğine sığmıyorsa geri yükleme başlamaz', async (t) => {
  const { data } = await admin.get('/api/yedekleme/export');
  fs.writeFileSync(path.join(secilebilir, 'tam.json'), JSON.stringify(data));
  const asil = A.sinirlar.bosAlan;
  t.after(() => { A.sinirlar.bosAlan = asil; });
  let cagri = 0;
  // Denetimlerde yer vardır; güvenlik yedeği yazılacağı sırada disk dolmuştur
  A.sinirlar.bosAlan = (d) => (d === process.env.ECZANEM_YEDEK_DIZINI && ++cagri > 1 ? 1024 : 1e12);
  const once = [db.prepare('SELECT * FROM belgeler').all(), fs.readdirSync(process.env.ECZAM_BELGE_DIZINI)];
  let r = await yukle('tam.json');
  assert.equal(r.status, 507, JSON.stringify(r.data));
  assert.match(r.data.error, /güvenlik yedeğine alınamadı.*Mevcut veri değiştirilmedi/);
  A.sinirlar.bosAlan = () => 1024;
  r = await admin.post('/api/yedekleme/import', data);
  assert.equal(r.status, 507, JSON.stringify(r.data));
  assert.deepEqual([db.prepare('SELECT * FROM belgeler').all(), fs.readdirSync(process.env.ECZAM_BELGE_DIZINI)], once);
  assert.equal(Y.sonYedekEksigi().neden, 'yer');
});

test('açılınca tek metne sığmayan yedek “bozuk” denmeden bilgisayardan geri yüklemeye yönlendirilir', async (t) => {
  t.mock.method(B, 'yedegiAc', () => { throw Object.assign(new Error('x'), { code: 'ERR_STRING_TOO_LONG' }); });
  const r = await fetch(s.base + '/api/yedekleme/import-dosya', { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Cookie: admin.cerez() }, body: 'x' });
  assert.equal(r.status, 413);
  assert.match((await r.json()).error, /Eczam bilgisayarından seç/);
});
