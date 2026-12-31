// Görülen tutar onayı, ciddi uyarı onayı ve kart fiyatı boşken satış maliyeti. Veriler sentetiktir, sonuçlar elle hesaplanmıştır.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');
const medula = require('../server/kamu/medula');

let sunucu, admin, eczaci, kasiyer;
let no = 0;
before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  const kural = db.prepare("INSERT INTO etkilesimler (madde_a, madde_b, seviye, aciklama) VALUES (?, ?, ?, 'Deneme kuralı')");
  for (const [a, b, seviye] of [['denemeka', 'denemekb', 'ciddi'], ['denemeka', 'denemekc', 'orta'], ['denemekb', 'denemekc', 'hafif']]) kural.run(a, b, seviye);
});
beforeEach(() => require('../server/app').locals.apiSinirlayici.sifirla());
after(() => sunucu.kapat());

const iyi = (r, kod = 201) => {
  assert.equal(r.status, kod, JSON.stringify(r.data));
  return r.data;
};
async function urun({ fiyat = 20, alis = 10, stok = 20, madde } = {}) {
  const govde = `86990004${String(++no).padStart(4, '0')}`;
  const barkod = govde + (10 - [...govde].reduce((t, r, i) => t + r * (i % 2 ? 3 : 1), 0) % 10) % 10;
  const ad = `Onay Ürünü ${no}`;
  const { id } = iyi(await admin.post('/api/ilaclar', { ad, barkod, alis_fiyati: alis, satis_fiyati: fiyat, etken_madde: madde }));
  if (stok) iyi(await eczaci.post(`/api/ilaclar/${id}/stok`, { tip: 'giris', adet: stok, parti_no: 'ILK', skt: '2099-01-01' }), 200);
  return { id, barkod, ad };
}
const fiyatYap = (u, fiyat) => db.prepare('UPDATE ilaclar SET satis_fiyati = ? WHERE id = ?').run(fiyat, u.id);
const sat = (kalemler, ek = {}, c = kasiyer, baslik) => c.post('/api/satislar', { kalemler: kalemler.map(([u, adet]) => ({ ilac_id: u.id, adet })), odeme_tipi: 'nakit', ...ek }, baslik);
const kod409 = (r, kod) => {
  assert.deepEqual([r.status, r.data.kod], [409, kod], JSON.stringify(r.data));
  return r.data;
};
// Satışın dokunduğu bütün tablolar: reddedilen satış hiçbirini değiştirmemeli
const izler = () => JSON.stringify(['satislar', 'satis_kalemleri', 'satis_odemeleri', 'stok_hareketleri', 'karekod_hareketleri', 'puan_hareketleri', 'hediye_ceki_hareketleri', 'cari_hareketler', 'gorevler']
  .map((t) => db.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n)
  .concat(db.prepare('SELECT SUM(stok) AS n FROM ilac_stok').get().n, db.prepare('SELECT SUM(miktar) AS n FROM ilac_partileri').get().n, db.prepare('SELECT SUM(puan) AS n FROM puan_hareketleri').get().n));
const musteri = async (ek = {}) => iyi(await kasiyer.post('/api/musteriler', { ad_soyad: `Deneme Kişi ${++no}`, ...ek })).id;

test('görülen tutar: 45,00 iken 52,00 olan fiyat satışı durdurur, yeni tutarla satılır; alan yoksa eskisi gibi', async () => {
  const u = await urun({ fiyat: 45 });
  assert.equal(iyi(await sat([[u, 1]], { gosterilen_toplam_kurus: 4500 })).toplam_tutar, 45);
  fiyatYap(u, 52);
  const once = izler();
  const r = kod409(await sat([[u, 1]], { gosterilen_toplam_kurus: 4500, karekodlar: [`010${u.barkod}21TT1`] }), 'tutar_degisti');
  assert.equal(r.yeni_tutar_kurus, 5200);
  assert.ok(r.error.includes('45,00 TL') && r.error.includes('52,00 TL'), r.error);
  assert.equal(izler(), once);
  assert.equal(iyi(await sat([[u, 1]], { gosterilen_toplam_kurus: 5200, karekodlar: [`010${u.barkod}21TT1`] })).toplam_tutar, 52);
  assert.equal(iyi(await sat([[u, 1]])).toplam_tutar, 52);
  assert.equal(iyi(await sat([[u, 1]], { gosterilen_toplam_kurus: null })).toplam_tutar, 52);
  for (const bozuk of ['5200', 52.5, -1, {}]) assert.equal((await sat([[u, 1]], { gosterilen_toplam_kurus: bozuk })).status, 400);
});

test('görülen tutar indirimden sonradır: 2 × 50,00, %10 = 90,00', async () => {
  const u = await urun({ fiyat: 50 });
  assert.equal(kod409(await sat([[u, 2]], { indirim_yuzdesi: 10, gosterilen_toplam_kurus: 10000 }), 'tutar_degisti').yeni_tutar_kurus, 9000);
  assert.equal(iyi(await sat([[u, 2]], { indirim_yuzdesi: 10, gosterilen_toplam_kurus: 9000 })).toplam_tutar, 90);
});

test('görülen tutar kampanyadan sonradır: 2 × 50,00, %20 ürün kampanyası = 80,00', async () => {
  const u = await urun({ fiyat: 50 });
  iyi(await admin.post('/api/kampanyalar', { ad: 'Deneme kampanyası', tip: 'yuzde', indirim_yuzdesi: 20, hedef_tip: 'urun', hedef_deger: String(u.id), baslangic: yerelGun(), bitis: yerelGun() }));
  assert.equal(kod409(await sat([[u, 2]], { gosterilen_toplam_kurus: 10000 }), 'tutar_degisti').yeni_tutar_kurus, 8000);
  iyi(await sat([[u, 2]], { gosterilen_toplam_kurus: 8000 }));
});

test('karma ödemede eski tutara göre bölünmüş ödeme "tutar_degisti" döner, 400 değil', async () => {
  const u = await urun({ fiyat: 45 });
  const boluk = (nakit, kart) => ({ odeme_tipi: 'karma', odemeler: [{ odeme_tipi: 'nakit', tutar: nakit }, { odeme_tipi: 'kredi_karti', tutar: kart }] });
  fiyatYap(u, 52);
  const once = izler();
  assert.equal(kod409(await sat([[u, 1]], { ...boluk(20, 25), gosterilen_toplam_kurus: 4500 }), 'tutar_degisti').yeni_tutar_kurus, 5200);
  assert.equal(izler(), once);
  assert.deepEqual(iyi(await sat([[u, 1]], { ...boluk(20, 32), gosterilen_toplam_kurus: 5200 })).odemeler.map((o) => o.tutar), [20, 32]);
});

test('puan, hediye çeki ve kurum payı düşülür: 100 − 5 − 30 − 15 = 50,00', async () => {
  const u = await urun({ fiyat: 100 });
  const m = await musteri();
  db.prepare('INSERT INTO puan_hareketleri (musteri_id, puan) VALUES (?, 1000)').run(m);
  const cek = iyi(await eczaci.post('/api/hediye-cekleri', { tutar: 30 }));
  const kurum = iyi(await admin.post('/api/ozel-sigorta/kurumlar', { ad: 'Deneme Sigorta' }));
  const ek = { musteri_id: m, puan_kullan: 500, hediye_ceki_kodu: cek.kod, hediye_ceki_tutari: 30, sigorta_kurum_id: kurum.id, sigorta_tutari: 15 };
  const once = izler();
  assert.equal(kod409(await sat([[u, 1]], { ...ek, gosterilen_toplam_kurus: 9500 }), 'tutar_degisti').yeni_tutar_kurus, 5000);
  assert.equal(izler(), once);
  assert.equal(iyi(await sat([[u, 1]], { ...ek, gosterilen_toplam_kurus: 5000 })).toplam_tutar, 95);
});

test('ciddi eşleşme onaysız satılmaz; onaylanınca onaylayan ve saat saklanır', async () => {
  const [a, b] = [await urun({ madde: 'denemeka' }), await urun({ madde: 'denemekb' })];
  const once = izler();
  for (const onay of [undefined, false, 'true', 1]) {
    const r = kod409(await sat([[a, 1], [b, 1]], { ciddi_etkilesim_onayi: onay }), 'ciddi_etkilesim');
    assert.deepEqual(r.etkilesimler.map((e) => [e.urun_a, e.urun_b, e.seviye, e.kaynak]), [[a.ad, b.ad, 'ciddi', 'sepet']]);
    assert.deepEqual([r.alerji, r.hasta], [[], []]);
    assert.ok(r.error.includes(`${a.ad} + ${b.ad}`) && r.error.includes('uygulamayı yenileyin'), r.error);
  }
  assert.equal(izler(), once);
  const s = iyi(await sat([[a, 1], [b, 1]], { ciddi_etkilesim_onayi: true }, eczaci));
  const kayit = db.prepare('SELECT k.kullanici_adi, s.etkilesim_onay_tarihi AS t, s.tarih FROM satislar s JOIN kullanicilar k ON k.id = s.etkilesim_onaylayan_id WHERE s.id = ?').get(s.id);
  assert.equal(kayit.kullanici_adi, 'eczaci');
  assert.ok(Math.abs(Date.parse(kayit.t + 'Z') - Date.now()) < 60_000, kayit.t);
});

test('orta ve hafif düzey, tek ürün ve uyarısız sepet sorulmaz; gereksiz onay kaydedilmez', async () => {
  const [a, b, c] = [await urun({ madde: 'denemeka' }), await urun({ madde: 'denemekb' }), await urun({ madde: 'denemekc' })];
  for (const kalemler of [[[a, 1], [c, 1]], [[b, 1], [c, 1]], [[a, 2]]]) {
    const s = iyi(await sat(kalemler, { ciddi_etkilesim_onayi: true }));
    assert.deepEqual([s.etkilesim_onaylayan_id, s.etkilesim_onay_tarihi], [null, null]);
    iyi(await sat(kalemler));
  }
});

test('masaüstünün sorduğu öbür uyarılar da onay ister: son 90 günün alımı, alerji notu, gebelik', async () => {
  const [a, b, x, y] = [await urun({ madde: 'denemeka' }), await urun({ madde: 'denemekb' }), await urun({ madde: 'denemekx' }), await urun({ madde: 'denemeky' })];
  const gecmisli = await musteri();
  iyi(await sat([[a, 1]], { musteri_id: gecmisli }));
  const g = kod409(await sat([[b, 1], [x, 1]], { musteri_id: gecmisli }), 'ciddi_etkilesim');
  assert.deepEqual(g.etkilesimler.map((e) => e.kaynak), ['gecmis']);
  const riza = { acik_riza_kapsami: ['saglik'], riza_kaynagi: 'yazili' };
  const alerjili = await musteri({ ...riza, saglik_notu: 'denemekx alerjisi' });
  assert.deepEqual(kod409(await sat([[x, 1], [y, 1]], { musteri_id: alerjili }), 'ciddi_etkilesim').alerji.map((k) => k.urun), [x.ad]);
  const gebe = await musteri();
  db.prepare("UPDATE musteriler SET gebelik_durumu = 'gebe' WHERE id = ?").run(gebe);
  db.prepare("UPDATE ilaclar SET gebelik_uyari = 'kontrendike' WHERE id = ?").run(y.id);
  const h = kod409(await sat([[x, 1], [y, 1]], { musteri_id: gebe }), 'ciddi_etkilesim');
  assert.deepEqual(h.hasta.map((k) => [k.urun, k.tur, k.seviye]), [[y.ad, 'gebelik', 'ciddi']]);
  iyi(await sat([[x, 1], [y, 1]], { musteri_id: gebe, ciddi_etkilesim_onayi: true }));
});

test('sıra: önce stok ve miat, sonra ciddi uyarı, sonra tutar', async () => {
  const [a, b] = [await urun({ madde: 'denemeka', stok: 1 }), await urun({ madde: 'denemekb' })];
  const dun = yerelGun(-1);
  const yanlis = { gosterilen_toplam_kurus: 1 };
  assert.match((await sat([[a, 2], [b, 1]], yanlis)).data.error, /Yetersiz stok/);
  const gecmisKod = `010${b.barkod}21SR1\x1d17${dun.slice(2).replaceAll('-', '')}10ILK`;
  kod409(await sat([[a, 1], [b, 1]], { ...yanlis, karekodlar: [gecmisKod] }), 'skt_gecmis');
  kod409(await sat([[a, 1], [b, 1]], yanlis), 'ciddi_etkilesim');
  assert.equal(kod409(await sat([[a, 1], [b, 1]], { ...yanlis, ciddi_etkilesim_onayi: true }), 'tutar_degisti').yeni_tutar_kurus, 4000);
});

test('çevrimdışı yapılmış satış ciddi uyarıyla reddedilmez, uyarı döner; tutar denetimi eskisi gibidir', async () => {
  const [a, b] = [await urun({ madde: 'denemeka' }), await urun({ madde: 'denemekb' })];
  const govde = { yerel_aktarim_id: randomUUID(), cevrimdisi_tutari_kurus: 4000, gosterilen_toplam_kurus: 1 };
  const s = iyi(await sat([[a, 1], [b, 1]], govde));
  assert.deepEqual([s.etkilesim_onaylayan_id, s.uyarilar.map((u) => u.tur)], [null, ['ciddi_etkilesim']]);
  assert.deepEqual([iyi(await sat([[a, 1], [b, 1]], govde), 200).id], [s.id], 'tekrar gönderim kayıtlı satışı döner');
  // Görev bir kez açılır; kasiyer de gördüğü için ürün ve hasta bilgisi yazmaz
  const gorevler = db.prepare("SELECT baslik, aciklama FROM gorevler WHERE baslik LIKE 'Ciddi uyarı sorulmadan%'").all();
  assert.deepEqual(gorevler.map((g) => g.baslik), [`Ciddi uyarı sorulmadan satış yapılmış: #${s.id}`]);
  assert.doesNotMatch(gorevler[0].aciklama, /Onay Ürünü|denemek/);
  assert.equal(kod409(await sat([[a, 1], [b, 1]], { yerel_aktarim_id: randomUUID(), cevrimdisi_tutari_kurus: 3900 }), 'tutar_degisti').yeni_tutar_kurus, 4000);
});

test('kayıtlı satışın tekrarı yeni denetimlere takılmaz: aynı istek kayıtlı yanıtı, aynı aktarım kayıtlı satışı verir', async () => {
  const [a, b] = [await urun({ madde: 'denemeka' }), await urun({ madde: 'denemekb' })];
  const baslik = { 'Idempotency-Key': randomUUID() };
  const govde = { yerel_aktarim_id: randomUUID(), gosterilen_toplam_kurus: 4000 };
  kod409(await sat([[a, 1], [b, 1]], govde, kasiyer, baslik), 'ciddi_etkilesim');
  // Reddedilen istek kimliği tüketmez; onaylı gövde aynı kimlikle gönderilebilir
  const onayli = { ...govde, ciddi_etkilesim_onayi: true };
  const s = iyi(await sat([[a, 1], [b, 1]], onayli, kasiyer, baslik));
  fiyatYap(a, 25);
  const once = izler();
  assert.equal(iyi(await sat([[a, 1], [b, 1]], onayli, kasiyer, baslik)).id, s.id);
  const r = kod409(await sat([[a, 1], [b, 1]], govde), 'satis_kayitli');
  assert.deepEqual([r.satis.id, r.ayni, r.iptal], [s.id, true, false]);
  assert.equal(izler(), once);
});

// ---- Satış maliyeti ----
// partiler: [parti no, adet, birim maliyet]; kart fiyatı güncellenmez (otomatik stok girişi gibi)
async function kabul(u, partiler, ek = {}) {
  return iyi(await eczaci.post('/api/mal-kabul', {
    faturasiz_kabul_onay: true, alis_fiyati_guncelle: false,
    kalemler: partiler.map(([parti_no, adet, alis_fiyati, mf]) => ({ ilac_id: u.id, adet, mf, alis_fiyati, parti_no, skt: `2099-0${1 + 'ABCDE'.indexOf(parti_no)}-01` })), ...ek
  }));
}
const maliyet = (satisId) => db.prepare('SELECT alis_fiyati AS m FROM satis_kalemleri WHERE satis_id = ? ORDER BY id').all(satisId).map((r) => r.m);
const kar = (satisId) => db.prepare('SELECT SUM(ara_toplam - alis_fiyati * adet) AS k FROM satis_kalemleri WHERE satis_id = ?').get(satisId).k;

test('kart fiyatı 0, parti maliyeti 12,50: 2 × 20,00 satışın kârı 15,00; kart 10,00 ise 20,00', async () => {
  const bos = await urun({ alis: 0, stok: 0 });
  await kabul(bos, [['A', 5, 12.5]]);
  assert.equal(db.prepare('SELECT alis_fiyati AS a FROM ilaclar WHERE id = ?').get(bos.id).a, 0);
  const s = iyi(await sat([[bos, 2]], {}, eczaci));
  assert.deepEqual([maliyet(s.id), kar(s.id), s.kalemler[0].alis_fiyati], [[12.5], 15, 12.5]);
  assert.equal(iyi(await sat([[bos, 1]])).kalemler[0].alis_fiyati, undefined, 'kasiyer maliyeti görmez');
  const dolu = await urun({ alis: 10, stok: 0 });
  await kabul(dolu, [['A', 5, 12.5]]);
  const t = iyi(await sat([[dolu, 2]]));
  assert.deepEqual([maliyet(t.id), kar(t.id)], [[10], 20]);
});

test('birden çok parti ağırlıklıdır: 1 × 12,50 + 2 × 13,00 = 38,50; mal fazlası birim maliyete yansır', async () => {
  const u = await urun({ alis: 0, stok: 0 });
  await kabul(u, [['A', 1, 12.5], ['B', 5, 13]]);
  const s = iyi(await sat([[u, 3]]));
  assert.equal(Math.round(maliyet(s.id)[0] * 3 * 100) / 100, 38.5);
  // 8 kutu 10,00 + 2 bedelsiz: 80 / 10 = 8,00
  const mf = await urun({ alis: 0, stok: 0 });
  await kabul(mf, [['A', 8, 10, 2]]);
  assert.deepEqual(maliyet(iyi(await sat([[mf, 1]])).id), [8]);
});

test('bilinmeyen maliyet uydurulmaz: elle giriş, geri alınan kabul ve yarısı bilinen sepet 0 kalır', async () => {
  const elle = await urun({ alis: 0 });
  assert.deepEqual(maliyet(iyi(await sat([[elle, 1]])).id), [0]);
  const yarim = await urun({ alis: 0, stok: 0 });
  await kabul(yarim, [['A', 1, 12.5]]);
  iyi(await eczaci.post(`/api/ilaclar/${yarim.id}/stok`, { tip: 'giris', adet: 1, parti_no: 'Z', skt: '2099-12-01' }), 200);
  assert.deepEqual(maliyet(iyi(await sat([[yarim, 2]])).id), [0]);
  // Aynı parti iki kabulle: son kabul 14,00; geri alınınca önceki 12,00 geçerlidir
  const u = await urun({ alis: 0, stok: 0 });
  await kabul(u, [['A', 4, 12]]);
  const son = await kabul(u, [['A', 2, 14]]);
  assert.deepEqual(maliyet(iyi(await sat([[u, 1]])).id), [14]);
  db.prepare("UPDATE mal_kabulleri SET geri_alma_tarihi = datetime('now') WHERE id = ?").run(son.id);
  assert.deepEqual(maliyet(iyi(await sat([[u, 1]])).id), [12]);
  db.prepare("UPDATE mal_kabulleri SET geri_alma_tarihi = datetime('now') WHERE id IN (SELECT mal_kabul_id FROM mal_kabul_kalemleri WHERE ilac_id = ?)").run(u.id);
  assert.deepEqual(maliyet(iyi(await sat([[u, 1]])).id), [0]);
});

test('iade ve iptal satırdaki maliyeti kullanır; eski satış yeniden yazılmaz', async () => {
  const u = await urun({ alis: 0, stok: 0 });
  await kabul(u, [['A', 6, 12.5]]);
  const s = iyi(await sat([[u, 2]]));
  const kalem = db.prepare('SELECT id FROM satis_kalemleri WHERE satis_id = ?').get(s.id);
  await kabul(u, [['A', 1, 19]]);
  iyi(await eczaci.post('/api/iadeler', { satis_id: s.id, stoga_al: true, kalemler: [{ satis_kalem_id: kalem.id, adet: 1 }] }));
  const iadeMaliyeti = (id) => db.prepare('SELECT ik.alis_fiyati AS m FROM iade_kalemleri ik JOIN iadeler i ON i.id = ik.iade_id WHERE i.satis_id = ?').all(id).map((r) => r.m);
  assert.deepEqual([iadeMaliyeti(s.id), maliyet(s.id)], [[12.5], [12.5]]);
  const t = iyi(await sat([[u, 1]]));
  const iptal = await eczaci.post(`/api/iadeler/iptal/${t.id}`, { neden: 'Deneme' });
  assert.ok(iptal.status < 300, JSON.stringify(iptal.data));
  assert.deepEqual([iadeMaliyeti(t.id), maliyet(t.id)], [[19], [19]]);
});

test('Medula reçetesi: ciddi eşleşme durdurmaz, maliyet aynı kuralla yazılır, stokta olmayan kutu uydurulmaz', async () => {
  const [a, b] = [await urun({ alis: 0, stok: 0, madde: 'denemeka' }), await urun({ alis: 0, stok: 0, madde: 'denemekb' })];
  await kabul(a, [['A', 3, 12.5]]);
  await kabul(b, [['A', 1, 9]]);
  const ilac = (u, adet) => ({ barkod: u.barkod, ad: u.ad, adet, tutar: adet * 20 });
  const sonuc = medula.aktar(1, null, { silinen: [], receteler: [{ recete_no: 'SOMSENT1', recete_tarihi: yerelGun(), alim_tarihi: yerelGun(), recete_turu: null, kapsam_turu: null,
    toplam: 80, odenecek: 80, katilim_payi: 0, eczane_indirimi: 0, majistral: 0, ilaclar: [ilac(a, 2), ilac(b, 2)], karekodlar: [] }] });
  assert.deepEqual([sonuc.aktarilan, sonuc.hatali], [1, []]);
  assert.deepEqual(maliyet(sonuc.satislar[0]), [12.5, 0]);
});
