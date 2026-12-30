// Eski programdan yanlış taşınan müşteri açılış borcunu düzeltme: fark ayrı satırdır, alınmış para sayılmaz.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const app = require('../server/app');
const { yerelGun } = require('../server/zaman');
const V = require('../server/veriTasima');

let s;
let admin;
let eczaci;
let kasiyer;
let no = 0;
const gun = yerelGun();
const iyi = (r, durum = 201) => { assert.equal(r.status, durum, JSON.stringify(r.data)); return r.data; };

before(async () => {
  s = await sunucuBaslat();
  admin = await girisliIstemci(s.base, 'admin');
  eczaci = await girisliIstemci(s.base, 'eczaci');
  kasiyer = await girisliIstemci(s.base, 'kasiyer');
});
beforeEach(() => app.locals.apiSinirlayici.sifirla());
after(() => s.kapat());

// Gerçek aktarıcıyla açılış borcu olan müşteri
function tasi(tutar, { subeId = 1, ad = `Açılış Deneme ${++no}` } = {}) {
  const ozet = `acilis-${++no}`;
  const aktarim = V.aktarimKaydiOlustur({ subeId, kullaniciId: 1, dosyaAdi: 'sentetik.csv', dosyaOzeti: ozet, tekilOzetler: [ozet] });
  V.aktarimKaydiTamamla(aktarim, [V.aktar('musteri', { satirlar: [[ad, tutar]], basliklar: ['ad_soyad', 'bakiye'] },
    { 0: 'ad_soyad', 1: 'bakiye' }, { subeId, kullaniciId: 1, aktarimId: aktarim })]);
  return { id: db.prepare('SELECT id FROM musteriler WHERE ad_soyad = ?').get(ad).id, aktarim };
}
const hesap = async (id, istemci = admin) => iyi(await istemci.get(`/api/veresiye/${id}`), 200);
const duzelt = (id, dogru_tutar, gorulen_tutar, neden = 'Eski programda yanlış', istemci = admin, basliklar) =>
  istemci.post(`/api/veresiye/${id}/acilis-duzelt`, { dogru_tutar, gorulen_tutar, neden }, basliklar);
const satirlar = (id) => db.prepare('SELECT * FROM cari_hareketler WHERE musteri_id = ? ORDER BY id').all(id);
const tahsil = async (id, tutar) => iyi(await admin.post(`/api/veresiye/${id}/tahsilat`, { tutar, odeme_tipi: 'nakit' })).id;
const planYap = async (id, toplam) => iyi(await admin.post(`/api/veresiye/${id}/plan`, { toplam, taksit_sayisi: 2, ilk_vade: gun }));
const listede = async (id) => (iyi(await admin.get('/api/veresiye?tumu=1'), 200)).musteriler.find((m) => m.id === id);

test('artırma, azaltma ve geri düzeltme ayrı satır yazar; taşınan satır değişmez, kuruşlar tam tutar', async () => {
  const { id } = tasi(100.1);
  const [ilk] = satirlar(id);
  assert.equal((await hesap(id)).acilis_borcu, 100.1);
  let r = iyi(await duzelt(id, 250.35, 100.1));
  assert.deepEqual([r.eski_acilis, r.acilis, r.fark, r.bakiye], [100.1, 250.35, 150.25, 250.35]);
  r = iyi(await duzelt(id, 0.07, 250.35, '  Fazla yazılmış  '));
  assert.deepEqual([r.fark, r.bakiye], [-250.28, 0.07]);
  r = iyi(await duzelt(id, 100.1, 0.07));
  assert.deepEqual([r.acilis, r.bakiye], [100.1, 100.1]);
  const son = satirlar(id);
  assert.deepEqual(son[0], ilk);
  assert.deepEqual(son.slice(1).map((h) => [h.tip, h.tutar, h.odeme_tipi, h.sube_id]), [['borc', 150.25, null, 1], ['tahsilat', 250.28, null, 1], ['borc', 100.03, null, 1]]);
  assert.equal(son[2].aciklama, 'Açılış borcu düzeltmesi: Fazla yazılmış');
  assert.ok(son[2].kullanici_id);
  const d = await hesap(id);
  assert.deepEqual([d.acilis_borcu, d.bakiye], [100.1, 100.1]);
  assert.equal(d.hareketler.filter((h) => h.acilis_duzeltme).length, 3);
});

test('eksi açılışa (müşteri alacağı) ve sıfıra düzeltilebilir, geri dönülebilir', async () => {
  const { id } = tasi(-40);
  assert.equal(iyi(await duzelt(id, 60, -40)).bakiye, 60);
  assert.equal(iyi(await duzelt(id, 0, 60)).bakiye, 0);
  assert.equal(iyi(await duzelt(id, -40, 0)).bakiye, -40);
});

test('yalnız yönetici düzeltir; açılış satırı olmayan ve anonim müşteride kapalıdır', async () => {
  const { id } = tasi(80);
  for (const istemci of [eczaci, kasiyer]) {
    assert.equal((await duzelt(id, 10, 80, 'Deneme', istemci)).status, 403);
    assert.equal((await hesap(id, istemci)).acilis_borcu, null);
  }
  const acilissiz = iyi(await admin.post('/api/musteriler', { ad_soyad: 'Açılışsız Deneme' })).id;
  assert.equal((await hesap(acilissiz)).acilis_borcu, null);
  assert.equal((await duzelt(acilissiz, 10, 0)).data.kod, 'acilis_yok');
  assert.equal((await duzelt(99999999, 10, 0)).status, 404);
  db.prepare("UPDATE musteriler SET anonimlestirme_tarihi = datetime('now') WHERE id = ?").run(id);
  assert.equal((await duzelt(id, 10, 80)).status, 409);
  assert.equal((await hesap(id)).acilis_borcu, null);
  assert.equal(satirlar(id).length, 1);
});

test('bozuk tutar, eksik neden ve aynı tutar reddedilir', async () => {
  const { id } = tasi(80);
  for (const [dogru, gorulen, neden] of [['', 80, 'neden'], [null, 80, 'neden'], ['1.000', 80, 'neden'], [[5], 80, 'neden'], [1e12, 80, 'neden'],
    [10, undefined, 'neden'], [10, 80, ''], [10, 80, ' a '], [10, 80, 'x'.repeat(201)], [10, 80, { a: 1 }], [80, 80, 'neden']]) {
    assert.equal((await duzelt(id, dogru, gorulen, neden)).status, 400, JSON.stringify([dogru, gorulen, neden]));
  }
  assert.equal((await admin.post(`/api/veresiye/${id}/acilis-duzelt`, [])).status, 400);
  assert.equal(satirlar(id).length, 1);
});

test('çift gönderim ve eski ekran ikinci satır yazmaz', async () => {
  const { id } = tasi(500);
  const ikili = await Promise.all([duzelt(id, 300, 500), duzelt(id, 300, 500)]);
  assert.deepEqual(ikili.map((r) => r.status).sort(), [201, 409]);
  const eski = await duzelt(id, 700, 500);
  assert.equal(eski.status, 409);
  assert.deepEqual([eski.data.kod, eski.data.acilis, eski.data.bakiye], ['acilis_degisti', 300, 300]);
  // Yanıtı alınamayan istek aynı kimlikle yeniden gelirse ilk yanıt döner
  const baslik = { 'Idempotency-Key': 'acilis-duzelt-deneme-1' };
  const ilk = await duzelt(id, 500, 300, 'Tekrar', admin, baslik);
  const tekrar = await duzelt(id, 500, 300, 'Tekrar', admin, baslik);
  assert.deepEqual([ilk.status, tekrar.data], [201, ilk.data]);
  assert.equal(satirlar(id).length, 3);
});

test('kasa, tahsilat toplamları, son tahsilat ve kapanış sonrası listesi değişmez; tahsilat gibi geri alınamaz', async () => {
  const { id } = tasi(1000);
  await tahsil(id, 20);
  const oku = async () => {
    const o = iyi(await admin.get('/api/kasa-kapanislari/ozet'), 200);
    const v = iyi(await admin.get('/api/veresiye?tumu=1'), 200);
    return {
      kasa: [o.nakit, o.kart, o.tahsilat, o.tahsilat_nakit, o.beklenen_nakit, o.toplam, o.sonrasi],
      x: iyi(await admin.get('/api/kasa-kapanislari/x-raporu'), 200).beklenen_nakit,
      rapor: iyi(await admin.get(`/api/muhasebe/kasa?baslangic=${gun}&bitis=${gun}`), 200),
      gunSonu: require('../server/gunSonuOzeti').ozetOlustur(1, gun).kasa,
      ay: v.ozet.bu_ay_tahsilat, son: v.musteriler.find((m) => m.id === id).son_tahsilat
    };
  };
  const once = await oku();
  iyi(await duzelt(id, 400, 1000));
  iyi(await duzelt(id, 900, 400));
  assert.deepEqual(await oku(), once);

  const azaltma = satirlar(id).find((h) => h.tutar === 600);
  assert.equal((await hesap(id)).hareketler.find((h) => h.id === azaltma.id).geri_alinabilir, false);
  const red = await admin.post(`/api/veresiye/tahsilat/${azaltma.id}/geri-al`, {});
  assert.deepEqual([red.status, red.data.kod], [409, 'acilis_duzeltme']);

  iyi(await admin.post('/api/kasa-kapanislari', { nakit_sayilan: 0 }));
  iyi(await duzelt(id, 100, 900));
  assert.equal(iyi(await admin.get('/api/kasa-kapanislari/ozet'), 200).sonrasi, null);
  db.prepare('DELETE FROM kasa_kapanislari').run();
});

test('bekleme günü: düzeltme beklemeyi baştan başlatmaz, sıfırlanan açılış yeni borcu gecikmiş göstermez', async () => {
  const eskit = (id) => db.prepare("UPDATE cari_hareketler SET tarih = datetime('now', '-50 days') WHERE musteri_id = ?").run(id);
  const artan = tasi(-10).id;
  eskit(artan);
  iyi(await duzelt(artan, 90, -10));
  assert.equal((await listede(artan)).bekleyen_gun, 50);
  const sifir = tasi(70).id;
  eskit(sifir);
  iyi(await duzelt(sifir, 0, 70));
  db.prepare("INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, aciklama, tarih) VALUES (?, 1, 'borc', 30, 'Yeni borç', datetime('now', '-2 days'))").run(sifir);
  assert.equal((await listede(sifir)).bekleyen_gun, 2);
});

test('ekstrede düzeltme kendi adıyla görünür, tahsilat toplamına girmez; çıktılar üretilir', async () => {
  const { id } = tasi(1000);
  iyi(await duzelt(id, 400, 1000));
  await tahsil(id, 50);
  const e = iyi(await admin.get(`/api/veresiye/${id}/ekstre`), 200);
  assert.deepEqual([e.acilis_bakiyesi, e.toplam_borc, e.toplam_alacak, e.kapanis_bakiyesi], [0, 400, 50, 350]);
  const html = await (await fetch(`${s.base}/api/veresiye/${id}/ekstre?bicim=yazdir`, { headers: { Cookie: admin.cerez() } })).text();
  assert.match(html, /Açılış düzeltmesi/);
  for (const bicim of ['pdf', 'xlsx']) {
    assert.equal((await fetch(`${s.base}/api/veresiye/${id}/ekstre?bicim=${bicim}`, { headers: { Cookie: admin.cerez() } })).status, 200);
  }
});

test('ödeme planı: düzeltme taksit ödemesi sayılmaz; plan yeni borcu aşacaksa düzeltme reddedilir', async () => {
  const { id } = tasi(1000);
  await planYap(id, 600);
  await tahsil(id, 100);
  const plan = async () => { const { plan: p } = await hesap(id); return [p.id, p.durum, p.toplam, p.odenen, p.kalan]; };
  const once = await plan();
  assert.deepEqual(once.slice(1), ['aktif', 600, 100, 500]);
  iyi(await duzelt(id, 1200, 1000));
  assert.deepEqual(await plan(), once, 'artırma planı değiştirmez');
  iyi(await duzelt(id, 600, 1200));
  assert.deepEqual(await plan(), once, 'azaltma ödeme sayılmaz');
  const red = await duzelt(id, 599.99, 600);
  assert.deepEqual([red.status, red.data.kod], [409, 'odeme_plani']);
  assert.deepEqual([await plan(), (await hesap(id)).bakiye], [once, 500]);
  iyi(await admin.del(`/api/veresiye/plan/${once[0]}`), 200);
  assert.equal(iyi(await duzelt(id, 300, 600)).bakiye, 200);
  assert.equal((await planYap(id, 200)).kalan, 200);
});

test('kart birleştirme: açılışlar ve düzeltmeler toplanır, plan etkilenmez, fark doğru şubeye yazılır', async () => {
  const sube = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Açılış şubesi')").run().lastInsertRowid);
  const a = tasi(300).id;
  const b = tasi(200, { subeId: sube }).id;
  await planYap(a, 100);
  iyi(await duzelt(b, 150, 200));
  iyi(await admin.post(`/api/musteriler/${a}/birlestir`, { kaynak_id: b }), 200);
  let d = await hesap(a);
  assert.deepEqual([d.acilis_borcu, d.bakiye, d.plan.kalan], [450, 450, 100]);
  iyi(await duzelt(a, 120, 450));
  d = await hesap(a);
  assert.deepEqual([d.acilis_borcu, d.bakiye, d.plan.kalan, d.plan.odenen], [120, 120, 100, 0]);
  const subeBakiyesi = () => db.prepare(`SELECT sube_id, ROUND(SUM(CASE WHEN tip = 'borc' THEN tutar ELSE -tutar END), 2) AS b
    FROM cari_hareketler WHERE musteri_id = ? GROUP BY sube_id ORDER BY sube_id`).all(a).map((r) => r.b);
  assert.deepEqual(subeBakiyesi(), [0, 120], 'hiçbir şubede açılış eksiye düşmez');
  iyi(await duzelt(a, 450, 120));
  assert.deepEqual(subeBakiyesi(), [330, 120]);
});

test('aktarımı geri alma: müşteri ve düzeltme birlikte kalır, kalan tutar düzeltilmiş tutardır, yeniden aktarım çift yazmaz', async () => {
  const ad = 'Açılış Geri Alma';
  const { id, aktarim } = tasi(1000, { ad });
  iyi(await duzelt(id, 400, 1000));
  const r = V.aktarimiGeriAl(aktarim, 1);
  assert.deepEqual([r.silinen, r.korunan_sayisi, r.kalan_devir], [0, 1, { musteriler: { adet: 1, toplam: 400 } }]);
  assert.equal(satirlar(id).length, 2);
  tasi(1000, { ad });
  assert.equal(satirlar(id).length, 2);
  const d = await hesap(id);
  assert.deepEqual([d.acilis_borcu, d.bakiye], [400, 400]);
  assert.equal(iyi(await duzelt(id, 1000, 400)).bakiye, 1000);
});

test('yedekten dönünce düzeltme ve açılış borcu aynı kalır', async () => {
  const { id } = tasi(90);
  iyi(await duzelt(id, 35.5, 90));
  const once = satirlar(id);
  const yedek = iyi(await admin.get('/api/yedekleme/export'), 200);
  db.prepare('DELETE FROM cari_hareketler WHERE musteri_id = ?').run(id);
  iyi(await admin.post('/api/yedekleme/import', yedek), 200);
  assert.deepEqual(satirlar(id), once);
});
