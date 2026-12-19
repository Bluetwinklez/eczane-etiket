const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yanitiCoz } = require('../server/kamu/medula');
const { yerelGun } = require('../server/zaman');

test('resmi yanitta bulunmayan muayene ve fiyat farki sifir olarak yorumlanmaz', () => {
  const v = yanitiCoz(`<gunlukStokBilgisiSorgulamaReturn><receteListesi><receteNo>S1</receteNo></receteListesi>
    <receteMajistralIlacListesi><receteNo>S1</receteNo><genelTutar>3.35</genelTutar></receteMajistralIlacListesi></gunlukStokBilgisiSorgulamaReturn>`);
  assert.equal(v.receteler[0].majistral, 3.35);
  assert.equal(v.receteler[0].muayene_ucreti, null);
  assert.equal(v.receteler[0].kamu_fiyat_farki, null);
});

test('SGK mali raporu satis fiyat anlik kaydini ve elle girilen tahsilati ayirir', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const ilac = (await admin.get('/api/ilaclar/1')).data;
    const fiyatYaz = db.prepare('INSERT INTO ilac_bilgi (ilac_id, kamu_fiyati) VALUES (?, ?) ON CONFLICT(ilac_id) DO UPDATE SET kamu_fiyati = excluded.kamu_fiyati');
    fiyatYaz.run(ilac.id, ilac.satis_fiyati - 2);
    const satis = await eczaci.post('/api/satislar', { odeme_tipi: 'sgk', sgk_recete: true, recete_no: 'MALI1', kalemler: [{ ilac_id: ilac.id, adet: 1 }] });
    assert.equal(satis.status, 201, JSON.stringify(satis.data));
    assert.equal(db.prepare('SELECT kamu_fiyati FROM satis_kalemleri WHERE satis_id = ?').get(satis.data.id).kamu_fiyati, ilac.satis_fiyati - 2);
    fiyatYaz.run(ilac.id, 0.5);
    const gun = yerelGun();
    db.prepare("INSERT INTO medula_receteler (sube_id, recete_no, alim_tarihi, majistral_tutar, muayene_ucreti) VALUES (1, 'MALI2', ?, 7.04, NULL)").run(gun);
    const url = '/api/sgk-mali/' + gun.slice(0, 7);
    assert.equal((await kasiyer.get(url)).status, 403);
    assert.equal((await eczaci.get(url + '?sube_id=999')).status, 404);
    let v = (await admin.get(url)).data;
    assert.equal(v.ozet[0].beklenen, 7.04);
    assert.equal(v.ozet[1].beklenen, null);
    assert.equal(v.ozet[2].beklenen, 2);
    assert.equal(v.ozet[2].tahmini, 1);
    assert.equal(v.ozet[2].alinan, null);
    v = (await eczaci.put(url + '/tahsilat', { kalem: 'kamu_fiyat_farki', tutar: 1.25 })).data;
    assert.deepEqual([v.ozet[2].beklenen, v.ozet[2].alinan, v.ozet[2].fark], [2, 1.25, -0.75]);
    assert.equal((await eczaci.put(url + '/tahsilat', { kalem: 'kamu_fiyat_farki', tutar: -1 })).status, 400);
    for (const tutar of [1e12, [5], true, { a: 1 }, '', '  ', 'abc']) {
      assert.equal((await eczaci.put(url + '/tahsilat', { kalem: 'kamu_fiyat_farki', tutar })).status, 400, JSON.stringify(tutar));
    }
    assert.equal((await eczaci.get(url)).data.ozet.find((x) => x.kod === 'kamu_fiyat_farki').alinan, 1.25, 'bozuk girdi kayitli tahsilati degistirmedi');
  } finally {
    await s.kapat();
  }
});
