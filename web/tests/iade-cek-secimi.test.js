// İadede hediye çeki payı: yeniden hediye çeki ya da nakit. Kasa kapanışı, muhasebe kasa raporu, çek bakiyesi ve listeler tutmalı.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');
// Muhasebe paketinin İadeler sayfası: paket betiği yüklenmeden önce yazıcıya araya girilir
const xlsx = require('../server/xlsxYaz');
const paketSayfalari = new Map();
const asilYaz = xlsx.xlsxYaz;
xlsx.xlsxYaz = (sayfalar) => { for (const s of sayfalar) paketSayfalari.set(s.ad, s.satirlar); return asilYaz(sayfalar); };

const y2 = (n) => Math.round(n * 100) / 100;
let s, admin, kasiyer, ilac;
const tamam = (r) => { assert.ok([200, 201].includes(r.status), `${r.status} ${JSON.stringify(r.data)}`); return r.data; };
const bakiye = (id) => db.prepare('SELECT bakiye FROM hediye_cekleri WHERE id = ?').get(id).bakiye;

test.before(async () => {
  s = await sunucuBaslat();
  admin = await girisliIstemci(s.base, 'admin');
  kasiyer = await girisliIstemci(s.base, 'kasiyer');
  ilac = tamam(await admin.post('/api/ilaclar', { ad: 'Sentetik Çek Ürünü', satis_fiyati: 60 })).id;
  tamam(await admin.post(`/api/ilaclar/${ilac}/stok`, { tip: 'giris', adet: 500 }));
});
// Dakikalık yazma bütçesi testler arasında paylaşılmasın
test.beforeEach(() => require('../server/app').locals.apiSinirlayici.sifirla());
test.after(() => s.kapat());

// Kasa kapanışı özeti; muhasebe kasa raporu aynı günü aynı tutarlarla vermeli
async function kasa() {
  const o = tamam(await admin.get('/api/kasa-kapanislari/ozet'));
  const gun = yerelGun();
  const m = tamam(await admin.get(`/api/muhasebe/kasa?baslangic=${gun}&bitis=${gun}`)).find((r) => r.tarih === gun);
  if (m) assert.deepEqual([m.nakit, m.kart, m.hediye_ceki, m.hediye_ceki_nakit_iade, m.ciro, m.cek_satis].map(y2),
    [o.nakit - o.kasa_giris + o.kasa_cikis, o.kart, o.hediye_ceki, o.hediye_ceki_nakit_iade, o.toplam, o.cek_satis_nakit + o.cek_satis_kart].map(y2));
  return { nakit: o.nakit, kart: o.kart, cek: o.hediye_ceki, ciro: o.toplam, cekSatis: y2(o.cek_satis_nakit + o.cek_satis_kart), cekNakit: o.hediye_ceki_nakit_iade };
}
const fark = (a, b) => Object.fromEntries(Object.keys(a).map((k) => [k, y2(b[k] - a[k])]));
async function etki(is) {
  const once = await kasa();
  const sonuc = await is();
  return { sonuc, fark: fark(once, await kasa()) };
}

const DURUMLAR = {
  aktif: () => {},
  suresi_doldu: (id) => db.prepare("UPDATE hediye_cekleri SET son_kullanma = '2026-01-31' WHERE id = ?").run(id),
  iptal: (id) => db.prepare("UPDATE hediye_cekleri SET durum = 'iptal' WHERE id = ?").run(id)
};
// 2 x 60 TL satış, 100 TL çekle: çek payı 100, kalan 20 nakit (ya da ek'e göre)
async function sat({ durum = 'aktif', tutar = 100, odeme = 'nakit', ek = {}, adet = 2 } = {}) {
  const cek = tamam(await admin.post('/api/hediye-cekleri', { tutar, odeme_tipi: odeme, alici_adi: 'Deneme Alıcı' }));
  const satis = tamam(await admin.post('/api/satislar', { kalemler: [{ ilac_id: ilac, adet }], odeme_tipi: 'nakit', hediye_ceki_kodu: cek.kod, ...ek }));
  DURUMLAR[durum](cek.id);
  return { cek, satis };
}
const iadeIstegi = (x, adet, yol) => admin.post('/api/iadeler', { satis_id: x.satis.id, kalemler: [{ satis_kalem_id: x.satis.kalemler[0].id, adet }], hediye_ceki_iade: yol });
const iptalIstegi = (x, yol) => admin.post(`/api/iadeler/iptal/${x.satis.id}`, { neden: 'Deneme iptali', hediye_ceki_iade: yol });

for (const durum of Object.keys(DURUMLAR)) {
  test(`${durum} çek, nakit seçimi: para kasadan bir kez çıkar, hiçbir çekin bakiyesi artmaz`, async () => {
    const x = await sat({ durum });
    const adetOnce = db.prepare('SELECT COUNT(*) AS n FROM hediye_cekleri').get().n;
    const { sonuc, fark: f } = await etki(async () => tamam(await iadeIstegi(x, 1, 'nakit')));
    assert.deepEqual([sonuc.toplam_tutar, sonuc.hediye_ceki_tutari, sonuc.hediye_ceki_nakit, sonuc.yeni_cek], [60, 50, 50, null]);
    assert.deepEqual(f, { nakit: -60, kart: 0, cek: 0, ciro: -60, cekSatis: 0, cekNakit: 50 });
    assert.equal(bakiye(x.cek.id), 0);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM hediye_cekleri').get().n, adetOnce);
    // Çekin defteri: satılan 100, harcanan 100, iadede +50 ve nakit verilen -50
    assert.deepEqual(tamam(await admin.get(`/api/hediye-cekleri/${x.cek.id}`)).hareketler.map((h) => h.tutar), [100, -100, 50, -50]);
    const fis = tamam(await admin.get(`/api/iadeler/fis/${sonuc.id}`));
    assert.deepEqual([fis.musteriye_odenen, fis.hediye_ceki_nakit, fis.yeni_cek], [10, 50, null]);
    const gun = yerelGun();
    const rapor = tamam(await admin.get(`/api/raporlar/iadeler?baslangic=${gun}&bitis=${gun}`)).find((r) => r.id === sonuc.id);
    assert.equal(rapor.hediye_ceki_nakit, 50);
    assert.equal(tamam(await admin.get('/api/iadeler')).find((r) => r.id === sonuc.id).hediye_ceki_nakit, 50);
  });

  test(`${durum} çek, satış iptali: nakit ve çek seçimi`, async () => {
    const n = await sat({ durum });
    const secenek = tamam(await admin.get(`/api/iadeler/iptal/${n.satis.id}`)).hediye_ceki;
    assert.deepEqual([secenek.kod, secenek.neden], [n.cek.kod, durum === 'aktif' ? null : durum]);
    const a = await etki(async () => tamam(await iptalIstegi(n, 'nakit')));
    assert.deepEqual([a.sonuc.geri.nakit, a.sonuc.geri.hediye_ceki, a.sonuc.hediye_ceki_nakit], [120, 0, 100]);
    assert.deepEqual(a.fark, { nakit: -120, kart: 0, cek: 0, ciro: -120, cekSatis: 0, cekNakit: 100 });
    assert.equal(bakiye(n.cek.id), 0);

    const c = await sat({ durum });
    const b = await etki(async () => tamam(await iptalIstegi(c, 'cek')));
    assert.deepEqual([b.sonuc.geri.nakit, b.sonuc.geri.hediye_ceki, b.sonuc.hediye_ceki_nakit], [20, 100, 0]);
    assert.deepEqual(b.fark, { nakit: -20, kart: 0, cek: -100, ciro: -120, cekSatis: 0, cekNakit: 0 });
    assert.equal(bakiye(c.cek.id), durum === 'aktif' ? 100 : 0);
    assert.equal(b.sonuc.yeni_cek?.bakiye, durum === 'aktif' ? undefined : 100);
  });
}

test('kullanılabilen çek: çek seçimi ve seçimsiz istek bugünkü gibi aynı çeke geri yükler; hiç iade almamış satışta iptal kuralı değişmez', async () => {
  for (const yol of ['cek', undefined]) {
    const x = await sat();
    const { sonuc, fark: f } = await etki(async () => tamam(await iadeIstegi(x, 1, yol)));
    assert.deepEqual([sonuc.hediye_ceki_nakit, sonuc.yeni_cek], [0, null]);
    assert.deepEqual(f, { nakit: -10, kart: 0, cek: -50, ciro: -60, cekSatis: 0, cekNakit: 0 });
    assert.equal(bakiye(x.cek.id), 50);
    assert.equal((await admin.post(`/api/hediye-cekleri/${x.cek.id}/iptal`)).status, 409);
  }
});

for (const [durum, odeme, sutun] of [['suresi_doldu', 'nakit', 'nakit'], ['iptal', 'kredi_karti', 'kart']]) {
  test(`${durum} çek, çek seçimi: çalışan yeni çek açılır, satış sayılmaz; iptalinde yalnız kendi tutarı ${odeme} geri verilir`, async () => {
    const x = await sat({ durum, odeme });
    const { sonuc, fark: f } = await etki(async () => tamam(await iadeIstegi(x, 1, 'cek')));
    const yeni = sonuc.yeni_cek;
    assert.match(yeni.kod, /^HC-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
    assert.notEqual(yeni.kod, x.cek.kod);
    assert.deepEqual([yeni.tutar, yeni.bakiye, yeni.odeme_tipi, yeni.son_kullanma, yeni.durum, yeni.alici_adi], [50, 50, odeme, null, 'aktif', 'Deneme Alıcı']);
    assert.deepEqual(f, { nakit: -10, kart: 0, cek: -50, ciro: -60, cekSatis: 0, cekNakit: 0 }, 'yeni çek kasaya para sokmaz');
    assert.equal(bakiye(x.cek.id), 0, 'eski çeke yazılmaz');
    assert.equal(tamam(await admin.get(`/api/iadeler/fis/${sonuc.id}`)).yeni_cek.kod, yeni.kod);
    const liste = tamam(await admin.get('/api/hediye-cekleri')).cekler;
    assert.deepEqual([yeni.id, x.cek.id].map((id) => liste.find((c) => c.id === id).iadeden), [1, 0]);

    // Kasada kullanılır, iadesi yine bu çeke döner, sonra iptali yalnız 50 TL geri verir
    const satis2 = tamam(await kasiyer.post('/api/satislar', { kalemler: [{ ilac_id: ilac, adet: 1 }], odeme_tipi: 'nakit', hediye_ceki_kodu: yeni.kod }));
    assert.equal(satis2.hediye_ceki_tutari, 50);
    assert.equal((await admin.post(`/api/hediye-cekleri/${yeni.id}/iptal`)).status, 409);
    tamam(await iadeIstegi({ satis: satis2 }, 1));
    assert.equal(bakiye(yeni.id), 50);
    const g = await etki(async () => tamam(await admin.post(`/api/hediye-cekleri/${yeni.id}/iptal`)));
    assert.deepEqual(g.fark, { nakit: 0, kart: 0, cek: 0, ciro: 0, cekNakit: 0, [sutun]: -50, cekSatis: -50 });
  });
}

test('kullanılamayan çekte seçim zorunlu, geçersiz seçim reddedilir; hiçbir şey yazılmaz', async () => {
  for (const durum of ['suresi_doldu', 'iptal']) {
    const x = await sat({ durum });
    const { fark: f } = await etki(async () => {
      for (const istek of [() => iadeIstegi(x, 1), () => iptalIstegi(x)]) {
        const r = await istek();
        assert.equal(r.status, 409);
        assert.match(r.data.error, /yeni hediye çeki mi, nakit mi/);
      }
      for (const kotu of ['kart', '', ['nakit'], { a: 1 }, true]) {
        assert.equal((await iadeIstegi(x, 1, kotu)).status, 400, JSON.stringify(kotu));
        assert.equal((await iptalIstegi(x, kotu)).status, 400, JSON.stringify(kotu));
      }
    });
    assert.deepEqual(Object.values(f), [0, 0, 0, 0, 0, 0]);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM iadeler WHERE satis_id = ?').get(x.satis.id).n, 0);
    assert.equal((await kasiyer.post('/api/iadeler', { satis_id: x.satis.id, kalemler: [], hediye_ceki_iade: 'nakit' })).status, 403);
  }
  // Çeksiz satışta alan yok sayılır
  const duz = tamam(await admin.post('/api/satislar', { kalemler: [{ ilac_id: ilac, adet: 1 }], odeme_tipi: 'nakit' }));
  assert.equal(tamam(await admin.get(`/api/iadeler/satis/${duz.id}`)).hediye_ceki, null);
  const { sonuc, fark: f } = await etki(async () => tamam(await iadeIstegi({ satis: duz }, 1, 'nakit')));
  assert.equal(sonuc.hediye_ceki_nakit, 0);
  assert.deepEqual([f.nakit, f.cek, f.cekNakit], [-60, 0, 0]);
});

test('parça parça iade, farklı seçimler ve kuruş: nakit + çek toplamı satıştaki çek payına eşittir', async () => {
  for (const durum of Object.keys(DURUMLAR)) {
    const x = await sat({ durum, tutar: 50.03, adet: 7 });
    let nakit = 0;
    let cekle = 0;
    const { fark: f } = await etki(async () => {
      for (const yol of ['nakit', 'cek', 'nakit', 'cek', 'cek', 'nakit', 'cek']) {
        const r = tamam(await iadeIstegi(x, 1, yol));
        assert.equal(r.hediye_ceki_nakit, yol === 'nakit' ? r.hediye_ceki_tutari : 0);
        if (yol === 'nakit') nakit += r.hediye_ceki_nakit;
        else cekle += durum === 'aktif' ? r.hediye_ceki_tutari : r.yeni_cek.tutar;
      }
    });
    assert.equal(y2(nakit + cekle), 50.03);
    assert.deepEqual([f.ciro, f.nakit, f.cek, f.cekNakit, f.cekSatis], [-420, y2(-(420 - 50.03) - nakit), y2(-cekle), y2(nakit), 0]);
    assert.equal(bakiye(x.cek.id), durum === 'aktif' ? y2(cekle) : 0);
    // Kalmayan ürün yeniden iade edilemez (çift tıklama)
    assert.ok((await iadeIstegi(x, 1, 'nakit')).status >= 400);
  }
});

test('aynı anda iki iade isteği: çek payı bir kez verilir', async () => {
  const x = await sat({ durum: 'suresi_doldu' });
  const { fark: f } = await etki(async () => {
    const kodlar = (await Promise.all([iadeIstegi(x, 2, 'nakit'), iadeIstegi(x, 2, 'nakit')])).map((r) => r.status).sort();
    assert.equal(kodlar[0], 201);
    assert.ok(kodlar[1] >= 400);
  });
  assert.deepEqual([f.nakit, f.cekNakit], [-120, 100]);
});

test('karma, kartlı ve özel sigortalı satış, sadakat puanı: çek payı dışındaki tutarlar seçimle değişmez', async () => {
  tamam(await admin.put('/api/musteriler/sadakat/ayarlar', { kazanim_orani: 2, puan_degeri: 0.01 }));
  const musteri = tamam(await admin.post('/api/musteriler', { ad_soyad: 'Deneme Müşteri' })).id;
  const kurum = tamam(await admin.post('/api/ozel-sigorta/kurumlar', { ad: 'Deneme Sigorta', vergi_no: '1234567890' }));
  const ekler = [
    { odeme_tipi: 'karma', hediye_ceki_tutari: 30, odemeler: [{ odeme_tipi: 'nakit', tutar: 40 }, { odeme_tipi: 'kredi_karti', tutar: 50 }] },
    { odeme_tipi: 'kredi_karti', hediye_ceki_tutari: 30 },
    { odeme_tipi: 'nakit', hediye_ceki_tutari: 30, sigorta_kurum_id: kurum.id, sigorta_tutari: 40 }
  ];
  for (const ek of ekler) {
    const sonuclar = {};
    for (const yol of ['cek', 'nakit']) {
      const puanOnce = db.prepare('SELECT COALESCE(SUM(puan), 0) AS p FROM puan_hareketleri WHERE musteri_id = ?').get(musteri).p;
      const x = await sat({ durum: 'suresi_doldu', ek: { ...ek, musteri_id: musteri } });
      const { fark: f } = await etki(async () => {
        tamam(await iadeIstegi(x, 1, yol));
        tamam(await iadeIstegi(x, 1, yol));
      });
      assert.equal(db.prepare('SELECT COALESCE(SUM(puan), 0) AS p FROM puan_hareketleri WHERE musteri_id = ?').get(musteri).p, puanOnce, 'puan geri alınır');
      assert.equal(f.ciro, -120);
      sonuclar[yol] = f;
    }
    assert.equal(sonuclar.nakit.kart, sonuclar.cek.kart);
    assert.equal(y2(sonuclar.cek.nakit - sonuclar.nakit.nakit), 30);
    assert.deepEqual([sonuclar.cek.cek, sonuclar.nakit.cek], [-30, 0]);
  }
});

test('muhasebe paketinin İadeler sayfası: nakit verilen pay nakit, çeke dönen pay hediye çeki satırındadır', async () => {
  const oku = async () => {
    tamam(await admin.post('/api/muhasebe/aylik-paket', { ay: yerelGun().slice(0, 7) }));
    return Object.fromEntries(paketSayfalari.get('İadeler').filter((r) => r[0] === yerelGun()).map((r) => [r[1], r[2]]));
  };
  const once = await oku();
  const x = await sat({ durum: 'suresi_doldu' });
  tamam(await iadeIstegi(x, 1, 'nakit'));
  tamam(await iadeIstegi(x, 1, 'cek'));
  const son = await oku();
  assert.equal(y2(son.nakit - once.nakit), 70);
  assert.equal(y2(son.hediye_ceki - once.hediye_ceki), 50);
});

// En sonda: bugünün kasası kapanır
test('kapatılmamış günün ve kapanıştan sonraki iadenin çek nakdi kasa devrine girer; kapalı günde satış iptali yapılmaz', async () => {
  const [ucGun, dun] = [yerelGun(-3), yerelGun(-1)];
  tamam(await admin.post('/api/kasa-kapanislari', { tarih: ucGun, nakit_sayilan: 0 }));
  // Tamamı çekle, kartla satılmış çek: dünkü tek nakit hareketi çek payının nakdidir
  const x = await sat({ durum: 'suresi_doldu', odeme: 'kredi_karti', tutar: 120 });
  const r = tamam(await iadeIstegi(x, 1, 'nakit'));
  db.prepare('UPDATE iadeler SET tarih = ? WHERE id = ?').run(`${dun} 09:00:00`, r.id);
  // İadede verilen yeni çek dünün nakdi sayılmaz
  const y = await sat({ durum: 'suresi_doldu', odeme: 'nakit', tutar: 120 });
  const r2 = tamam(await iadeIstegi(y, 1, 'cek'));
  db.prepare('UPDATE hediye_cekleri SET olusturma = ? WHERE id = ?').run(`${yerelGun(-2)} 09:00:00`, r2.yeni_cek.id);
  const o = tamam(await admin.get('/api/kasa-kapanislari/ozet'));
  assert.deepEqual(o.acik_gunler, [{ tarih: dun, nakit: -60 }]);

  const z = await sat({ durum: 'iptal' });
  const k = tamam(await admin.post('/api/kasa-kapanislari', { nakit_sayilan: 1000 }));
  assert.equal((await iptalIstegi(z, 'nakit')).status, 409);
  tamam(await iadeIstegi(z, 1, 'nakit'));
  const son = tamam(await admin.get(`/api/kasa-kapanislari/${k.id}/sonrasi`));
  assert.equal(son.nakit, -60);
  assert.deepEqual(son.islemler.map((i) => [i.tur, i.tutar, i.hediye_ceki_nakit]), [['iade', -60, 50]]);
});
