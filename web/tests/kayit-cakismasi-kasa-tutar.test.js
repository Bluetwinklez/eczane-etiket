// İki pencerede aynı kart, depoya kasadan nakit ödeme ve API'nin kabul ettiği bozuk tutarlar
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

let sunucu, admin, eczaci, kasiyer;
before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
after(() => sunucu.kapat());

const musteri = (id) => ({ ...db.prepare('SELECT * FROM musteriler WHERE id = ?').get(id) });
const ozet = async () => (await admin.get('/api/kasa-kapanislari/ozet')).data;
const depo = async (ad) => (await admin.post('/api/tedarikciler', { firma_adi: ad })).data;
const cari = async (id) => (await admin.get(`/api/tedarikciler/${id}/cari`)).data;
const ode = (t, ek) => admin.post(`/api/tedarikciler/${t.id}/hareketler`, { tip: 'odeme', odeme_sekli: 'nakit', ...ek });
const kasaSatirlari = () => db.prepare('SELECT COUNT(*) AS n FROM kasa_hareketleri').get().n;

test('müşteri: eski form aynı saniyede yapılan değişikliği geri yazmaz; "onceki" yoksa eskisi gibi', async () => {
  const m = (await eczaci.post('/api/musteriler', { ad_soyad: 'Deneme Kişi', veresiye_limiti: 500, telefon: '05550000001' })).data;
  const form = { ad_soyad: m.ad_soyad, telefon: m.telefon, veresiye_limiti: 500 };
  const onceki = { ad_soyad: m.ad_soyad, telefon: m.telefon, veresiye_limiti: 500, adres: null, ileti_izni: 0, acik_riza_kapsami: null };
  assert.equal((await eczaci.put(`/api/musteriler/${m.id}`, { ...form, veresiye_limiti: 750, onceki })).status, 200);
  const b = await eczaci.put(`/api/musteriler/${m.id}`, { ...form, telefon: '05550000002', onceki });
  assert.equal(b.status, 409);
  assert.equal(b.data.kod, 'KAYIT_DEGISTI');
  assert.deepEqual(b.data.degisen, [{ alan: 'veresiye_limiti', baslik: 'Veresiye limiti', onceki: 500, guncel: 750 }]);
  assert.deepEqual([musteri(m.id).veresiye_limiti, musteri(m.id).telefon], [750, '05550000001']);
  assert.equal((await eczaci.put(`/api/musteriler/${m.id}`, { ...form, veresiye_limiti: 750, telefon: '05550000002', onceki: { ...onceki, veresiye_limiti: 750 } })).status, 200);
  assert.equal((await eczaci.put(`/api/musteriler/${m.id}`, { ...form, veresiye_limiti: 100 })).status, 200);
  assert.equal(musteri(m.id).veresiye_limiti, 100);
});

test('müşteri: kasiyere gizli TC çakışma sayılmaz ve yanıtta görünmez', async () => {
  const m = (await eczaci.post('/api/musteriler', { ad_soyad: 'Deneme Gizli', tc_no: '10000000146' })).data;
  const gorunen = (await kasiyer.get(`/api/musteriler/${m.id}`)).data;
  assert.equal(gorunen.tc_no, null);
  const onceki = { ad_soyad: gorunen.ad_soyad, tc_no: null, adres: null };
  assert.equal((await kasiyer.put(`/api/musteriler/${m.id}`, { ad_soyad: gorunen.ad_soyad, adres: 'Deneme Sokak 1', onceki })).status, 200);
  assert.equal(musteri(m.id).tc_no, '10000000146');
  const eski = await kasiyer.put(`/api/musteriler/${m.id}`, { ad_soyad: gorunen.ad_soyad, onceki });
  assert.equal(eski.status, 409);
  assert.deepEqual(eski.data.degisen.map((d) => d.alan), ['adres']);
  assert.ok(!JSON.stringify(eski.data).includes('10000000146'));
});

test('ürün: raf konumu ve kutucuklar da çakışma denetimindedir', async () => {
  const u = (await eczaci.post('/api/ilaclar', { ad: 'Deneme Urun Raf', satis_fiyati: 40, raf_konumu: 'A1' })).data;
  const onceki = { satis_fiyati: u.satis_fiyati, raf_konumu: u.raf_konumu, hizli_tus: u.hizli_tus, receteli: u.receteli, min_yas: u.min_yas };
  assert.equal((await eczaci.put(`/api/ilaclar/${u.id}`, { raf_konumu: 'B2', hizli_tus: true, onceki })).status, 200);
  const b = await eczaci.put(`/api/ilaclar/${u.id}`, { satis_fiyati: 41, raf_konumu: 'A1', hizli_tus: false, onceki });
  assert.equal(b.status, 409);
  assert.deepEqual(b.data.degisen.map((d) => d.alan), ['raf_konumu', 'hizli_tus']);
  assert.equal(db.prepare('SELECT raf_konumu FROM ilaclar WHERE id = ?').get(u.id).raf_konumu, 'B2');
});

test('kasadan ödenen depo ödemesi beklenen nakdi düşürür, geri alınınca kasa eski haline döner', async () => {
  const t = await depo('Kasa Deposu');
  const once = await ozet();
  const govde = { tutar: 100.51, kasadan: true, tahsisler: [], istek_anahtari: 'kasadan-1' };
  const r = await ode(t, govde);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.kasadan, true);
  assert.equal((await ode(t, govde)).status, 200, 'aynı istek ikinci kez yazılmaz');
  assert.equal((await ode(t, { ...govde, kasadan: false })).status, 409, 'aynı anahtar farklı ödeme');
  const sonra = await ozet();
  assert.equal(sonra.kasa_cikis, Math.round((once.kasa_cikis + 100.51) * 100) / 100);
  assert.equal(sonra.nakit, Math.round((once.nakit - 100.51) * 100) / 100);
  assert.equal(sonra.toplam, once.toplam, 'ciro değişmez');
  const satir = (await admin.get('/api/kasa-kapanislari/hareketler')).data.find((h) => h.tedarikci_hareket_id === r.data.hareket.id);
  assert.match(satir.aciklama, /Kasa Deposu/);
  assert.equal((await admin.del(`/api/kasa-kapanislari/hareketler/${satir.id}`)).status, 409, 'çıkış ödemeden ayrı silinemez');
  assert.equal((await admin.del(`/api/tedarikciler/hareketler/${r.data.hareket.id}`)).status, 204);
  assert.equal((await admin.del(`/api/tedarikciler/hareketler/${r.data.hareket.id}`)).status, 204);
  assert.deepEqual([(await ozet()).nakit, (await ozet()).kasa_cikis, (await cari(t.id)).bakiye], [once.nakit, once.kasa_cikis, 0]);

  // Muhasebedeki ters işlem yolu da kasa çıkışını geri alır
  const ikinci = await ode(t, { tutar: 20, kasadan: true });
  assert.equal((await admin.post(`/api/muhasebe/hareket/${ikinci.data.hareket.id}/ters-islem`, { gerekce: 'Yanlış ödeme' })).status, 201);
  assert.equal((await ozet()).nakit, once.nakit);
});

test('işaretsiz, nakit dışı ya da alanı göndermeyen ödeme kasaya dokunmaz; bozuk ve eski tarihli istek reddedilir', async () => {
  const t = await depo('Banka Deposu');
  const n = kasaSatirlari();
  for (const ek of [{}, { kasadan: false }, { kasadan: true, odeme_sekli: 'havale' }, { kasadan: true, odeme_sekli: 'kredi_karti' }]) {
    assert.equal((await ode(t, { tutar: 10, ...ek })).status, 201);
  }
  assert.equal((await ode(t, { tutar: 10, kasadan: 'evet' })).status, 400);
  assert.equal((await ode(t, { tutar: 10, kasadan: true, belge_tarihi: '2026-01-05' })).status, 400);
  assert.equal(kasaSatirlari(), n);
  assert.equal((await cari(t.id)).bakiye, -40);
});

test('bozuk tutarlar 400 döner, hiçbir şey yazılmaz; sayı ve "12.50" metni geçer', async () => {
  const t = await depo('Tutar Deposu');
  for (const tutar of ['1.000', '1.000.000', '100,50', '', null, true, '1e3', [5]]) {
    assert.equal((await ode(t, { tutar })).status, 400, JSON.stringify(tutar));
    assert.equal((await admin.post('/api/muhasebe/alis-iadesi', { tedarikci_id: t.id, tutar })).status, 400, JSON.stringify(tutar));
    assert.equal((await admin.post('/api/veresiye/1/tahsilat', { tutar })).status, 400, JSON.stringify(tutar));
    assert.equal((await admin.post('/api/kasa-kapanislari/hareketler', { tip: 'giris', aciklama: 'x', tutar })).status, 400);
    assert.equal((await admin.post('/api/giderler', { kategori: 'kira', tutar })).status, 400);
    assert.equal((await admin.post('/api/hediye-cekleri', { tutar })).status, 400);
  }
  assert.equal((await cari(t.id)).hareketler.length, 0);
  assert.equal((await ode(t, { tutar: '12.50' })).status, 201);
  assert.equal((await ode(t, { tutar: 1000 })).status, 201);
  assert.equal((await ode(t, { tutar: 10, tahsisler: [{ fatura_hareket_id: 1, tutar: '1.000' }], istek_anahtari: 'tahsis-metin' })).status, 400);
});

test('mal kabul: borç yazılan ücretli satırda fiyat zorunlu; bedelsiz satır ve kesin birim fiyat metni geçer', async () => {
  const t = await depo('Kabul Deposu');
  const stok = () => db.prepare('SELECT COALESCE(SUM(stok), 0) AS n FROM ilac_stok WHERE ilac_id = 1 AND sube_id = 1').get().n;
  const kabul = (k) => admin.post('/api/mal-kabul', { tedarikci_id: t.id, faturasiz_kabul_onay: true, alis_fiyati_guncelle: false, kalemler: [{ ilac_id: 1, ...k }] });
  const once = stok();
  for (const alis_fiyati of [null, '', undefined, '1.000', true]) {
    assert.equal((await kabul({ adet: 5, alis_fiyati })).status, 400, JSON.stringify(alis_fiyati));
  }
  assert.equal(stok(), once);
  for (const k of [{ adet: 0, mf: 2, alis_fiyati: null }, { adet: 1, alis_fiyati: 0 }, { adet: 1, alis_fiyati: '33.33333333' }]) {
    const r = await kabul(k);
    assert.equal(r.status, 201, JSON.stringify(r.data));
  }
  assert.equal(stok(), once + 4);
});

test('indirim 0-100 dışında reddedilir; yönetici %100 indirim yapabilir', async () => {
  const kalemler = [{ ilac_id: 1, adet: 1 }];
  for (const indirim_yuzdesi of [150, -5, 'on', '1.000', [10]]) {
    for (const yol of ['/api/satislar', '/api/satislar/onizleme']) {
      assert.equal((await admin.post(yol, { kalemler, indirim_yuzdesi })).status, 400, `${yol} ${indirim_yuzdesi}`);
    }
  }
  for (const indirim_yuzdesi of [undefined, null, '', 0, 7.5]) assert.equal((await admin.post('/api/satislar', { kalemler, indirim_yuzdesi })).status, 201);
  const tam = await admin.post('/api/satislar', { kalemler, indirim_yuzdesi: 100 });
  assert.deepEqual([tam.status, tam.data.toplam_tutar], [201, 0]);
});

// Kasayı kapattığı için en sonda
test('kasa kapandıktan sonra kasadan ödeme yazılmaz ve kasadan yapılan ödeme geri alınmaz', async () => {
  const t = await depo('Kapanış Deposu');
  const r = await ode(t, { tutar: 15, kasadan: true });
  const diger = await ode(t, { tutar: 5 });
  assert.equal((await admin.post('/api/kasa-kapanislari', { nakit_sayilan: (await ozet()).nakit })).status, 201);
  const n = kasaSatirlari();
  const red = await ode(t, { tutar: 7, kasadan: true });
  assert.deepEqual([red.status, red.data.kod], [409, 'kasa_kapali']);
  const geri = await admin.del(`/api/tedarikciler/hareketler/${r.data.hareket.id}`);
  assert.deepEqual([geri.status, geri.data.kod], [409, 'kasa_kapali']);
  assert.equal((await admin.post(`/api/muhasebe/hareket/${r.data.hareket.id}/ters-islem`, { gerekce: 'Yanlış ödeme' })).status, 409);
  assert.equal((await cari(t.id)).bakiye, -20, 'reddedilen işlemler cariye de yazılmaz');
  assert.equal(kasaSatirlari(), n);
  assert.equal((await admin.del(`/api/tedarikciler/hareketler/${diger.data.hareket.id}`)).status, 204, 'kasaya yazılmamış ödeme eskisi gibi geri alınır');
  assert.equal((await ode(t, { tutar: 7, kasadan: false })).status, 201);
});
