// Hediye ceki ve ozel sigorta tutarlari: dizi / mantiksal / nesne deger sayiya cevrilip kabul edilmez;
// provizyon no nesneyse "[object Object]" yazilmaz; hata mesajlarinda tutar Turkce bicimde (24,90 TL).
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');

test('hediye ceki / ozel sigorta: tutar ve provizyon girdisi denetlenir, mesajlar Turkce para biciminde', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const fiyat = (await admin.post('/api/satislar/onizleme', { kalemler: [{ ilac_id: 1, adet: 1 }] })).data.toplam_tutar;
    const cek = (await admin.post('/api/hediye-cekleri', { tutar: 100, odeme_tipi: 'nakit' })).data;
    const satis = (ek) => admin.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 1 }], odeme_tipi: 'nakit', ...ek });

    for (const kotu of [[5], true, { a: 1 }, -5]) {
      const r = await satis({ hediye_ceki_kodu: cek.kod, hediye_ceki_tutari: kotu });
      assert.equal(r.status, 400, JSON.stringify(kotu));
      assert.match(r.data.error, /\d+,\d{2} TL/, 'tutar Turkce bicimde');
      assert.doesNotMatch(r.data.error, /\d+\.\d{2} TL/);
    }
    // Sayi metni kabul edilir
    const iyi = await satis({ hediye_ceki_kodu: cek.kod, hediye_ceki_tutari: String(Math.min(5, fiyat)) });
    assert.equal(iyi.status, 201);

    const kurum = (await admin.post('/api/ozel-sigorta/kurumlar', { ad: 'Girdi Sigorta', vergi_no: '1234567890' })).data;
    for (const kotu of [[1], true, { a: 1 }]) {
      assert.equal((await satis({ sigorta_kurum_id: kurum.id, sigorta_tutari: kotu })).status, 400, JSON.stringify(kotu));
    }
    const prov = await satis({ sigorta_kurum_id: kurum.id, sigorta_tutari: 1, sigorta_provizyon: { a: 1 } });
    assert.equal(prov.status, 400);
    assert.equal((await satis({ sigorta_kurum_id: kurum.id, sigorta_tutari: 1, sigorta_provizyon: 'PRV-9' })).status, 201);
  } finally {
    await s.kapat();
  }
});

test('para alanlari: bos, dizi, mantiksal deger 0/1 sayilmaz; serbest metin alanina nesne yazilmaz', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    // Kasa kapanisi: bos ya da bozuk sayilan nakit 0 TL kapanis olarak kaydedilmez
    for (const kotu of ['', null, [], [100], true]) {
      const r = await admin.post('/api/kasa-kapanislari', { nakit_sayilan: kotu });
      assert.equal(r.status, 400, JSON.stringify(kotu));
    }
    assert.equal((await admin.get('/api/kasa-kapanislari')).data.length, 0, 'kapanis kaydedilmedi');
    // Kasa hareketi
    assert.equal((await admin.post('/api/kasa-kapanislari/hareketler', { tip: 'giris', tutar: [10], aciklama: 'bozuk para' })).status, 400);
    assert.equal((await admin.post('/api/kasa-kapanislari/hareketler', { tip: 'giris', tutar: '10', aciklama: 'bozuk para' })).status, 201);
    // Veresiye tahsilati
    const m = (await admin.post('/api/musteriler', { ad_soyad: 'Girdi Musteri' })).data;
    assert.equal((await admin.post(`/api/veresiye/${m.id}/tahsilat`, { tutar: [50] })).status, 400);
    assert.equal((await admin.post(`/api/veresiye/${m.id}/tahsilat`, { tutar: true })).status, 400);
    // Ozel sigorta: kurum tahsilati ve kurum bilgisi
    const kurum = (await admin.post('/api/ozel-sigorta/kurumlar', { ad: 'Tahsilat Kurum' })).data;
    assert.equal((await admin.post(`/api/ozel-sigorta/kurumlar/${kurum.id}/tahsilat`, { tutar: [10] })).status, 400);
    assert.equal((await admin.post(`/api/ozel-sigorta/kurumlar/${kurum.id}/tahsilat`, { tutar: 10, aciklama: { a: 1 } })).status, 400);
    assert.equal((await admin.post('/api/ozel-sigorta/kurumlar', { ad: 'Vade Kurum', odeme_vadesi_gun: [30] })).status, 400);
    assert.equal((await admin.post('/api/ozel-sigorta/kurumlar', { ad: 'Vergi Kurum', vergi_no: { a: 1 } })).status, 400);
    // Banka hesabi
    assert.equal((await admin.post('/api/banka/hesaplar', { ad: 'Hesap', iban: { a: 1 } })).status, 400);
  } finally {
    await s.kapat();
  }
});
