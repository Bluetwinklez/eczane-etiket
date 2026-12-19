const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');

let sunucu;
let admin;
let kasiyer;

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
after(() => sunucu.kapat());

async function partiToplami(id) {
  return (await admin.get(`/api/ilaclar/${id}/partiler`)).data.reduce((t, p) => t + p.miktar, 0);
}

test('kasiyer sayim yapamaz', async () => {
  assert.equal((await kasiyer.get('/api/sayimlar')).status, 403);
});

test('kasiyer yalnız açık karekod sayımının kör listesini okur ve yönetim uçlarını kullanamaz', async () => {
  const { data: sayim } = await admin.post('/api/sayimlar', { tur: 'karekod', aciklama: 'Deneme kör sayım' });
  try {
    const liste = await kasiyer.get('/api/sayimlar');
    assert.equal(liste.status, 200);
    assert.deepEqual(liste.data.map(({ id, fark_degeri }) => ({ id, fark_degeri })), [
      { id: sayim.id, fark_degeri: null }
    ]);
    assert.equal((await kasiyer.put(`/api/sayimlar/${sayim.id}/kalemler`, { ilac_id: 1, sayilan: 1 })).status, 403);
    assert.equal((await kasiyer.post(`/api/sayimlar/${sayim.id}/tamamla`)).status, 403);
  } finally {
    await admin.post(`/api/sayimlar/${sayim.id}/iptal`, { gerekce: 'Deneme tamamlandı' });
  }
  assert.equal((await kasiyer.get(`/api/sayimlar/${sayim.id}`)).status, 403);
});

test('sayim: fazla ve eksik farklari stoga ve partilere islenir, sayilmayanlara dokunulmaz', async () => {
  const s = (await admin.post('/api/sayimlar', { urun_tipi: 'ilac' })).data;
  assert.equal((await admin.post('/api/sayimlar', {})).status, 409, 'ikinci acik sayim olmamali');

  const detay = (await admin.get(`/api/sayimlar/${s.id}`)).data;
  assert.ok(detay.urunler.every((u) => u.urun_tipi === 'ilac'), 'kapsam ilac tipi');
  const [a, b, c] = detay.urunler;

  await admin.put(`/api/sayimlar/${s.id}/kalemler`, { ilac_id: a.id, sayilan: a.sistem_stok + 5 });
  await admin.put(`/api/sayimlar/${s.id}/kalemler`, { ilac_id: b.id, sayilan: b.sistem_stok - 3 });
  // Barkod okutma: arti ile ustune ekler
  await admin.put(`/api/sayimlar/${s.id}/kalemler`, { ilac_id: c.id, sayilan: 1, arti: true });
  const r = await admin.put(`/api/sayimlar/${s.id}/kalemler`, { ilac_id: c.id, sayilan: 1, arti: true });
  assert.equal(r.data.sayilan, 2);

  const dermo = (await admin.get('/api/ilaclar?urun_tipi=dermokozmetik')).data[0];
  assert.equal((await admin.put(`/api/sayimlar/${s.id}/kalemler`, { ilac_id: dermo.id, sayilan: 1 })).status, 400, 'kapsam disi');

  const d = detay.urunler[3];
  const dOnce = (await admin.get(`/api/ilaclar/${d.id}`)).data.stok;

  const tamam = await admin.post(`/api/sayimlar/${s.id}/tamamla`, {});
  assert.equal(tamam.status, 200);
  assert.equal(tamam.data.durum, 'tamamlandi');

  assert.equal((await admin.get(`/api/ilaclar/${a.id}`)).data.stok, a.sistem_stok + 5);
  assert.equal((await admin.get(`/api/ilaclar/${b.id}`)).data.stok, b.sistem_stok - 3);
  assert.equal((await admin.get(`/api/ilaclar/${c.id}`)).data.stok, 2);
  assert.equal((await admin.get(`/api/ilaclar/${d.id}`)).data.stok, dOnce, 'sayilmayan degismemeli');
  for (const u of [a, b, c]) {
    assert.equal(await partiToplami(u.id), (await admin.get(`/api/ilaclar/${u.id}`)).data.stok, 'partiler stokla esit');
  }

  const sonuc = (await admin.get(`/api/sayimlar/${s.id}`)).data;
  assert.equal(sonuc.urunler.length, 3, 'tamamlanmis sayim yalnizca sayilanlari gosterir');
  assert.equal(sonuc.ozet.fazla, 1);
  assert.ok(sonuc.ozet.eksik >= 1);

  assert.equal((await admin.put(`/api/sayimlar/${s.id}/kalemler`, { ilac_id: a.id, sayilan: 1 })).status, 400, 'kapali sayim');
});

test('sayildiktan sonraki satis ve giris hesaba katilir: satilan kutu stoga geri eklenmez, eksik gizlenmez', async () => {
  const stok = async (id) => (await admin.get(`/api/ilaclar/${id}`)).data.stok;
  const urun = async (sayimId, id) => (await admin.get(`/api/sayimlar/${sayimId}`)).data.urunler.find((u) => u.id === id);

  // 1) Raf tam sayildi, sonra 3 kutu satildi: stok sayilana geri cekilmez
  let s = (await admin.post('/api/sayimlar', {})).data;
  const bas = await stok(1);
  await admin.put(`/api/sayimlar/${s.id}/kalemler`, { ilac_id: 1, sayilan: bas });
  await admin.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 3 }] });
  let u = await urun(s.id, 1);
  assert.equal(u.sonraki, -3, 'acik sayimda sonraki hareket gorunur');
  assert.equal(u.fark, 0, 'sayimdan sonraki satis fark sayilmaz');
  assert.equal((await admin.post(`/api/sayimlar/${s.id}/tamamla`, {})).status, 200);
  assert.equal(await stok(1), bas - 3, 'satilan kutular stoga geri eklenmedi');
  assert.equal(await partiToplami(1), bas - 3, 'partiler stokla uyumlu');
  u = await urun(s.id, 1);
  assert.equal(u.fark, 0);
  assert.equal(u.sonraki, -3, 'kapanista kaydedilir');

  // 2) Rafta 2 kutu eksik sayildi, sonra 2 kutu satildi: eksik gizlenmez
  s = (await admin.post('/api/sayimlar', {})).data;
  const once = await stok(1);
  await admin.put(`/api/sayimlar/${s.id}/kalemler`, { ilac_id: 1, sayilan: once - 2 });
  await admin.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 2 }] });
  assert.equal((await urun(s.id, 1)).fark, -2);
  await admin.post(`/api/sayimlar/${s.id}/tamamla`, {});
  assert.equal(await stok(1), once - 4, 'eksik 2 + satilan 2');
  assert.equal((await urun(s.id, 1)).fark, -2, 'eksik kayda gecer');

  // 3) Satis sayimdan once olduysa ek duzeltme yok; sayildiktan sonraki stok girisi eklenir
  s = (await admin.post('/api/sayimlar', {})).data;
  await admin.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 1 }] });
  const raf = await stok(1);
  await admin.put(`/api/sayimlar/${s.id}/kalemler`, { ilac_id: 1, sayilan: raf });
  assert.equal((await urun(s.id, 1)).sonraki, 0);
  await admin.post('/api/ilaclar/1/stok', { tip: 'giris', adet: 5, parti_no: 'SY1', skt: '2031-01-31' });
  assert.equal((await urun(s.id, 1)).sonraki, 5);
  // Yeniden sayilirsa sonraki hareket sifirlanir
  await admin.put(`/api/sayimlar/${s.id}/kalemler`, { ilac_id: 1, sayilan: raf + 5 });
  assert.equal((await urun(s.id, 1)).sonraki, 0);
  await admin.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 1 }] });
  await admin.post(`/api/sayimlar/${s.id}/tamamla`, {});
  assert.equal(await stok(1), raf + 4);
  assert.equal((await urun(s.id, 1)).fark, 0);
});

test('bos sayim tamamlanamaz, iptal edilebilir', async () => {
  const s = (await admin.post('/api/sayimlar', {})).data;
  assert.equal((await admin.post(`/api/sayimlar/${s.id}/tamamla`, {})).status, 400);
  assert.equal((await admin.post(`/api/sayimlar/${s.id}/iptal`, {})).data.durum, 'iptal');
});

test('sayim: adet kutusuna barkod gibi dev sayi yazilamaz, aciklama sinirli', async () => {
  // Acik sayim varsa kapat (bu dosyadaki onceki testlerden kalmis olabilir)
  for (const s of (await admin.get('/api/sayimlar')).data.filter((x) => x.durum === 'acik')) await admin.post(`/api/sayimlar/${s.id}/iptal`, {});
  assert.equal((await admin.post('/api/sayimlar', { aciklama: 'x'.repeat(501) })).status, 400);
  assert.equal((await admin.post('/api/sayimlar', { aciklama: { a: 1 } })).status, 400);
  const sayim = (await admin.post('/api/sayimlar', { aciklama: '  Yıl sonu  ' })).data;
  assert.equal(sayim.aciklama, 'Yıl sonu');
  const ilac = (await admin.post('/api/ilaclar', { ad: 'Sayim Sinir Urunu', satis_fiyati: 10 })).data;
  const yaz = (govde) => admin.put(`/api/sayimlar/${sayim.id}/kalemler`, { ilac_id: ilac.id, ...govde });

  // 13 haneli barkod adet kutusuna okutulursa reddedilir (eskiden stok trilyonlara cekiliyordu)
  const dev = await yaz({ sayilan: 8699525095328 });
  assert.equal(dev.status, 400);
  assert.match(dev.data.error, /barkod/);
  assert.equal((await yaz({ sayilan: 1000001 })).status, 400);
  assert.equal((await yaz({ sayilan: 1000000 })).data.sayilan, 1000000);
  // Ustune ekleme de siniri asamaz (eskiden 500 hatasi veriyordu)
  assert.equal((await yaz({ sayilan: 1, arti: true })).status, 400);
  assert.equal((await yaz({ sayilan: 5 })).data.sayilan, 5);
  assert.equal((await yaz({ sayilan: 3, arti: true })).data.sayilan, 8);
  await admin.post(`/api/sayimlar/${sayim.id}/iptal`, {});
});
