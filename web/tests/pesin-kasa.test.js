// Peşin fatura stoğa ya da cariye işlenirken paranın nereden çıktığı: kasa, banka/kart ya da "sonra belirteceğim".
// Her adımda kasa özeti, kasa hareketi ve tedarikçi bakiyesi kuruşuna karşılaştırılır.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci, istemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');

const KONTROL = ['toplam', 'kdv', 'mukerrer', 'katalog', 'fiyat', 'skt'];
const TARIH = yerelGun(-3);
let sunucu, admin, eczaci, kasiyer, eczaciB, subeB, urun;
let sira = 0;
before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  subeB = (await admin.post('/api/subeler', { ad: 'Peşin Deneme Şubesi' })).data.id;
  const sifre = 'Deneme-Parola-2026';
  assert.equal((await admin.post('/api/kullanicilar', { kullanici_adi: 'pesin_b', sifre, ad_soyad: 'Peşin B', rol: 'eczaci', sube_id: subeB })).status, 201);
  eczaciB = istemci(sunucu.base);
  assert.equal((await eczaciB.girisYap('pesin_b', sifre)).status, 200);
  assert.equal((await eczaciB.post('/api/auth/sifre-degistir', { mevcut_sifre: sifre, yeni_sifre: `${sifre}-2` })).status, 200);
  urun = Number(db.prepare("INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES ('Peşin Deneme', '8691234500091', 100, 150)").run().lastInsertRowid);
});
after(() => sunucu.kapat());

const kr = (n) => Math.round(n * 100);
const tamam = (r, durum = 200) => { assert.equal(r.status, durum, JSON.stringify(r.data)); return r.data; };
const oku = async (id) => tamam(await eczaci.get(`/api/faturalar/${id}`));
const stok = () => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(urun)?.stok || 0;

// Onay bekleyen peşin alış faturası ve kendi deposu; toplam 333,33
async function kur({ odeme_sekli = 'pesin', tur = 'alis', tarih = TARIH } = {}) {
  const no = `PSN${String(++sira).padStart(5, '0')}`;
  const vkn = String(5000000000 + sira);
  const ted = Number(db.prepare('INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES (?, ?)').run(`Peşin Depo ${sira}`, vkn).lastInsertRowid);
  const { id } = tamam(await eczaci.post('/api/faturalar/elle', {}), 201);
  tamam(await eczaci.put(`/api/faturalar/${id}`, {
    tedarikci_ad: `Peşin Depo ${sira}`, tedarikci_vkn: vkn, fatura_no: no, tarih, belge_turu: tur, odeme_sekli, kdv_haric: 303.03, kdv: 30.3, toplam: 333.33,
    kalemler: [{ urun_adi: 'Peşin Deneme', barkod: '8691234500091', birim: 'KUTU', miktar: 3, birim_fiyat: 101.01, kdv_orani: 10, kdv_tutari: 30.3, tutar: 303.03, ilac_id: urun }],
    revizyon: (await oku(id)).revizyon
  }));
  return { id, ted, no };
}
const onayla = async (f, ek = {}, kim = eczaci) => kim.put(`/api/faturalar/${f.id}`, {
  onayla: true, otomatik_stok: true, tedarikci_sor: true, pesin_sor: true, kontrol_onay: KONTROL, revizyon: (await oku(f.id)).revizyon, ...ek });
const cari = async (f) => tamam(await eczaci.get(`/api/tedarikciler/${f.ted}/cari`));
const pesin = async (f) => (await cari(f)).hareketler.filter((h) => h.tip === 'odeme' && h.tutar > 0);
async function durum(f) {
  const o = tamam(await admin.get('/api/kasa-kapanislari/ozet'));
  return { cikis: kr(o.kasa_cikis), nakit: kr(o.nakit), bakiye: f ? kr((await cari(f)).bakiye) : 0, satir: db.prepare('SELECT COUNT(*) AS n FROM kasa_hareketleri').get().n };
}
const fark = (once, sonra) => ({ cikis: sonra.cikis - once.cikis, nakit: sonra.nakit - once.nakit, bakiye: sonra.bakiye - once.bakiye, satir: sonra.satir - once.satir });
const YOK = { cikis: 0, nakit: 0, bakiye: 0, satir: 0 };
const KASADAN = { cikis: 33333, nakit: -33333, bakiye: 0, satir: 1 };
const geriAl = async (f) => eczaci.post(`/api/faturalar/${f.id}/stok-girisini-geri-al`, { gerekce: 'Deneme geri alma', revizyon: (await oku(f.id)).revizyon });

test('sorulmadan hiçbir şey yazılmaz; üç seçenek kasa ve cariye doğru yazar', async () => {
  const f = await kur();
  const once = await durum(f);
  const s0 = stok();
  const soru = await onayla(f);
  assert.equal(soru.status, 409);
  assert.deepEqual([soru.data.kod, soru.data.tutar, soru.data.kasa_kapali], ['pesin_kaynak_sor', 333.33, false]);
  assert.notEqual((await oku(f.id)).durum, 'onaylandi');
  assert.deepEqual([stok(), fark(once, await durum(f))], [s0, YOK]);
  assert.equal((await onayla(f, { pesin_kaynak: 'cüzdan' })).status, 400);
  assert.notEqual((await oku(f.id)).durum, 'onaylandi');

  assert.equal(tamam(await onayla(f, { pesin_kaynak: 'kasa' })).pesin_kasadan, true);
  assert.deepEqual([stok(), fark(once, await durum(f))], [s0 + 3, KASADAN]);
  const [o] = await pesin(f);
  assert.deepEqual([o.tutar, o.odeme_sekli, o.belge_tarihi, o.kasadan, o.kaynak_belirsiz], [333.33, 'nakit', yerelGun(), true, false]);
  const satir = tamam(await admin.get('/api/kasa-kapanislari/hareketler')).find((h) => h.tedarikci_hareket_id === o.id);
  assert.deepEqual([satir.tip, satir.tutar, satir.aciklama], ['cikis', 333.33, `Depo ödemesi: Peşin Depo ${sira} (${f.no})`]);

  for (const [kaynak, sekil, belirsiz] of [['banka', 'havale', false], ['sonra', 'nakit', true]]) {
    const g = await kur();
    const o1 = await durum(g);
    const r = tamam(await onayla(g, { pesin_kaynak: kaynak }));
    assert.ok(r.mal_kabul_id);
    assert.equal(r.pesin_kasadan, undefined);
    assert.deepEqual(fark(o1, await durum(g)), YOK, kaynak);
    const [p] = await pesin(g);
    assert.deepEqual([p.tutar, p.odeme_sekli, p.belge_tarihi, p.kasadan, p.kaynak_belirsiz], [333.33, sekil, TARIH, false, belirsiz], kaynak);
  }
});

test('soruyu bilmeyen istek ve arka plan eskisi gibi: ödeme yazılır, kasaya dokunulmaz; vadeli faturada sorulmaz', async () => {
  const f = await kur();
  const once = await durum(f);
  tamam(await onayla(f, { pesin_sor: undefined }));
  assert.deepEqual(fark(once, await durum(f)), YOK);
  assert.equal((await pesin(f))[0].kaynak_belirsiz, true);
  const v = await kur({ odeme_sekli: 'vadeli' });
  const o2 = await durum(v);
  assert.ok(tamam(await onayla(v, { pesin_kaynak: 'kasa' })).mal_kabul_id);
  assert.deepEqual(fark(o2, await durum(v)), { ...YOK, bakiye: 33333 });
});

test('stok girişi geri alınınca ve fatura iptal edilince kasa çıkışı da kalkar; yeniden alınınca bir kez yazılır', async () => {
  const f = await kur();
  const once = await durum(f);
  tamam(await onayla(f, { pesin_kaynak: 'kasa' }));
  const iptal = async () => eczaci.post(`/api/faturalar/${f.id}/iptal`, { gerekce: 'Deneme iptal', revizyon: (await oku(f.id)).revizyon });
  assert.equal((await iptal()).status, 409, 'ödemesi duran fatura iptal edilemez');
  assert.deepEqual(fark(once, await durum(f)), KASADAN);
  tamam(await geriAl(f));
  assert.deepEqual(fark(once, await durum(f)), YOK);
  assert.equal((await geriAl(f)).status, 409);
  tamam(await onayla(f, { pesin_kaynak: 'kasa' }));
  assert.deepEqual(fark(once, await durum(f)), KASADAN);
  tamam(await geriAl(f));
  tamam(await iptal());
  assert.deepEqual(fark(once, await durum(f)), YOK);
});

test('cariye işlenen gider faturası, ters işlem ve ödeme şekli değişimi', async () => {
  const f = await kur({ tur: 'genel_gider' });
  tamam(await eczaci.put(`/api/faturalar/${f.id}`, { onayla: true, kontrol_onay: KONTROL, revizyon: (await oku(f.id)).revizyon }));
  const once = await durum(f);
  const isle = async (ek) => eczaci.post(`/api/faturalar/${f.id}/tedarikci-hesabina-isle`, { pesin_sor: true, revizyon: (await oku(f.id)).revizyon, ...ek });
  assert.equal((await isle()).data.kod, 'pesin_kaynak_sor');
  assert.deepEqual(fark(once, await durum(f)), YOK);
  assert.equal(tamam(await isle({ pesin_kaynak: 'kasa' }), 201).pesin_kasadan, true);
  assert.deepEqual(fark(once, await durum(f)), KASADAN);
  // Peşinden vadeliye geçince ödeme ve kasa çıkışı birlikte kalkar, borç açık kalır
  const sekil = async (odeme_sekli) => eczaci.put(`/api/faturalar/${f.id}/odeme-sekli`, { odeme_sekli, revizyon: (await oku(f.id)).revizyon });
  tamam(await sekil('vadeli'));
  assert.deepEqual(fark(once, await durum(f)), { ...YOK, bakiye: 33333 });
  tamam(await sekil('pesin'));
  assert.deepEqual(fark(once, await durum(f)), YOK);
  const o = (await pesin(f)).find((h) => h.kaynak_belirsiz);
  tamam(await eczaci.post(`/api/tedarikciler/hareketler/${o.id}/pesin-kaynak`, { kaynak: 'kasa' }));
  assert.deepEqual(fark(once, await durum(f)), KASADAN);
  tamam(await eczaci.post(`/api/faturalar/${f.id}/ters-islem`, { gerekce: 'Deneme ters', revizyon: (await oku(f.id)).revizyon }), 201);
  assert.deepEqual(fark(once, await durum(f)), YOK);
});

test('ödeme cari hesaptan tek başına geri alınınca kasa döner; sonra fatura geri alınınca ikinci kez dönmez', async () => {
  const f = await kur();
  const once = await durum(f);
  tamam(await onayla(f, { pesin_kaynak: 'kasa' }));
  const [o] = await pesin(f);
  // Muhasebedeki ters işlem faturaya dağıtılmış ödemeyi kabul etmez; kasa da değişmez
  assert.equal((await eczaci.post(`/api/muhasebe/hareket/${o.id}/ters-islem`, { gerekce: 'Yanlış ödeme' })).status, 409);
  assert.deepEqual(fark(once, await durum(f)), KASADAN);
  for (let i = 0; i < 2; i++) assert.equal((await admin.del(`/api/tedarikciler/hareketler/${o.id}`)).status, 204);
  assert.deepEqual(fark(once, await durum(f)), { ...YOK, bakiye: 33333 });
  tamam(await geriAl(f));
  assert.deepEqual(fark(once, await durum(f)), YOK);
});

test('sonradan belirtme: tekrar yazmaz, kasadan düşülen değişmez, geri alınmış ödeme ve elle ödeme kabul edilmez', async () => {
  const f = await kur();
  const once = await durum(f);
  tamam(await onayla(f, { pesin_kaynak: 'sonra' }));
  const [o] = await pesin(f);
  const yaz = (kaynak, kim = eczaci, id = o.id) => kim.post(`/api/tedarikciler/hareketler/${id}/pesin-kaynak`, { kaynak });
  for (const k of ['sonra', undefined, 5]) assert.equal((await yaz(k)).status, 400);
  assert.equal((await yaz('kasa', kasiyer)).status, 403);
  assert.equal((await yaz('kasa', eczaciB)).status, 404, 'başka şubenin ödemesi');
  assert.deepEqual(fark(once, await durum(f)), YOK);
  const ikili = await Promise.all([yaz('kasa'), yaz('kasa')]);
  assert.deepEqual(ikili.map((r) => [r.status, r.data.kasadan]), [[200, true], [200, true]]);
  assert.deepEqual(fark(once, await durum(f)), KASADAN);
  assert.equal((await yaz('banka')).status, 409);
  tamam(await geriAl(f));
  assert.equal((await yaz('kasa')).status, 409);
  assert.deepEqual(fark(once, await durum(f)), YOK);

  const g = await kur();
  tamam(await onayla(g, { pesin_kaynak: 'sonra' }));
  const [p] = await pesin(g);
  assert.equal(tamam(await yaz('banka', eczaci, p.id)).kasadan, false);
  assert.deepEqual([(await pesin(g))[0].odeme_sekli, (await pesin(g))[0].kaynak_belirsiz], ['havale', false]);
  const elle = tamam(await eczaci.post(`/api/tedarikciler/${g.ted}/hareketler`, { tip: 'odeme', odeme_sekli: 'nakit', tutar: 5 }), 201);
  assert.equal((await yaz('kasa', eczaci, elle.hareket.id)).status, 404);
  assert.deepEqual(fark(once, await durum(f)), YOK);
});

test('aynı isteğin tekrarı (telefon kuyruğu, stok istek anahtarı, ikinci onay) kasaya ikinci kez yazmaz', async () => {
  const f = await kur();
  const once = await durum(f);
  const govde = { onayla: true, otomatik_stok: true, pesin_sor: true, pesin_kaynak: 'kasa', kontrol_onay: KONTROL, revizyon: (await oku(f.id)).revizyon };
  const ikili = await Promise.all([1, 2].map(() => eczaci.put(`/api/faturalar/${f.id}`, govde)));
  assert.deepEqual(ikili.map((r) => r.status).sort(), [200, 409]);
  assert.deepEqual(fark(once, await durum(f)), KASADAN);

  // Mal kabul: aynı teslim anahtarı
  const g = await kur();
  tamam(await eczaci.put(`/api/faturalar/${g.id}`, { onayla: true, kontrol_onay: KONTROL, revizyon: (await oku(g.id)).revizyon }));
  const o2 = await durum(g);
  const kabul = { fatura_id: g.id, tedarikci_id: g.ted, pesin_sor: true, teslim_istek_anahtari: 'a'.repeat(32), kalemler: [{ ilac_id: urun, adet: 3, alis_fiyati: 111.11 }] };
  assert.equal((await eczaci.post('/api/mal-kabul', kabul)).data.kod, 'pesin_kaynak_sor');
  assert.equal(tamam(await eczaci.post('/api/mal-kabul', { ...kabul, pesin_kaynak: 'kasa' }), 201).pesin_kasadan, true);
  assert.equal(tamam(await eczaci.post('/api/mal-kabul', { ...kabul, pesin_kaynak: 'kasa' })).tekrar, true);
  assert.deepEqual(fark(o2, await durum(g)), KASADAN);

  // Telefon: yanıtı kaybolan istek aynı Idempotency-Key ile yeniden gelir
  const h = await kur({ tur: 'genel_gider' });
  tamam(await eczaci.put(`/api/faturalar/${h.id}`, { onayla: true, kontrol_onay: KONTROL, revizyon: (await oku(h.id)).revizyon }));
  const o3 = await durum(h);
  const body = JSON.stringify({ pesin_sor: true, pesin_kaynak: 'kasa', revizyon: (await oku(h.id)).revizyon });
  const gonder = () => fetch(`${sunucu.base}/api/faturalar/${h.id}/tedarikci-hesabina-isle`, { method: 'POST', body,
    headers: { 'content-type': 'application/json', cookie: eczaci.cerez(), 'Idempotency-Key': 'pesin-kuyruk-1' } });
  assert.deepEqual([(await gonder()).status, (await gonder()).status], [201, 201]);
  assert.deepEqual(fark(o3, await durum(h)), KASADAN);
});

test('kısmi teslimde ödeme ve kasa çıkışı yalnız ilk teslimde yazılır, ikincide sorulmaz', async () => {
  const f = await kur();
  tamam(await eczaci.put(`/api/faturalar/${f.id}`, { onayla: true, kontrol_onay: KONTROL, revizyon: (await oku(f.id)).revizyon }));
  const once = await durum(f);
  const teslim = (adet, ek) => eczaci.post('/api/mal-kabul', { fatura_id: f.id, tedarikci_id: f.ted, pesin_sor: true, kalemler: [{ ilac_id: urun, adet, alis_fiyati: 111.11 }], ...ek });
  tamam(await teslim(1, { pesin_kaynak: 'kasa' }), 201);
  tamam(await teslim(2), 201);
  assert.deepEqual(fark(once, await durum(f)), KASADAN);
});

test('kasiyer ve başka şube faturayı işleyemez; kasa yazımı düşerse hiçbir şey yazılmaz', async () => {
  const f = await kur({ tur: 'genel_gider' });
  tamam(await eczaci.put(`/api/faturalar/${f.id}`, { onayla: true, kontrol_onay: KONTROL, revizyon: (await oku(f.id)).revizyon }));
  const once = await durum(f);
  const isle = (kim) => kim.post(`/api/faturalar/${f.id}/tedarikci-hesabina-isle`, { pesin_kaynak: 'kasa' });
  assert.equal((await isle(kasiyer)).status, 403);
  assert.equal((await onayla(f, { pesin_kaynak: 'kasa' }, kasiyer)).status, 403);
  assert.equal((await kasiyer.post('/api/mal-kabul', { fatura_id: f.id, pesin_kaynak: 'kasa', kalemler: [] })).status, 403);
  assert.equal((await isle(eczaciB)).status, 404);
  db.exec("CREATE TEMP TRIGGER kasa_dusur BEFORE INSERT ON kasa_hareketleri BEGIN SELECT RAISE(ABORT, 'deneme'); END");
  try {
    assert.equal((await isle(eczaci)).status, 500);
  } finally {
    db.exec('DROP TRIGGER kasa_dusur');
  }
  assert.deepEqual(fark(once, await durum(f)), YOK);
  assert.equal((await cari(f)).hareketler.length, 0);
});

// Kasayı kapattığı için en sonda
test('kapanışta beklenen nakit çıkışı içerir; kapalı günde kasadan seçilemez ve kasadan yazılan geri alınamaz', async () => {
  const [f, g, h] = [await kur(), await kur(), await kur()];
  tamam(await admin.post('/api/kasa-kapanislari/hareketler', { tip: 'giris', tutar: 5000, aciklama: 'Deneme bozukluk' }), 201);
  const once = await durum(f);
  tamam(await onayla(f, { pesin_kaynak: 'kasa' }));
  tamam(await onayla(g, { pesin_kaynak: 'sonra' }));
  const sonra = await durum(f);
  assert.deepEqual(fark(once, sonra), KASADAN);
  const kapanis = tamam(await admin.post('/api/kasa-kapanislari', { nakit_sayilan: sonra.nakit / 100 }), 201);
  const kayit = db.prepare('SELECT * FROM kasa_kapanislari WHERE id = ?').get(kapanis.id);
  assert.deepEqual([kr(kayit.nakit_sistem), kr(kayit.fark)], [sonra.nakit, 0]);

  const s0 = stok();
  const kapali = await durum(f);
  assert.equal((await onayla(h)).data.kasa_kapali, true);
  const red = await onayla(h, { pesin_kaynak: 'kasa' });
  assert.deepEqual([red.status, red.data.kod], [409, 'kasa_kapali']);
  assert.notEqual((await oku(h.id)).durum, 'onaylandi');
  const [o] = await pesin(g);
  assert.equal((await eczaci.post(`/api/tedarikciler/hareketler/${o.id}/pesin-kaynak`, { kaynak: 'kasa' })).data.kod, 'kasa_kapali');
  assert.equal((await geriAl(f)).data.kod, 'kasa_kapali');
  const vadeli = await eczaci.put(`/api/faturalar/${f.id}/odeme-sekli`, { odeme_sekli: 'vadeli', revizyon: (await oku(f.id)).revizyon });
  assert.deepEqual([vadeli.status, vadeli.data.kod, (await oku(f.id)).odeme_sekli], [409, 'kasa_kapali', 'pesin']);
  assert.deepEqual([stok(), fark(kapali, await durum(f))], [s0, YOK]);
  tamam(await onayla(h, { pesin_kaynak: 'banka' }));
  tamam(await geriAl(g));
  assert.deepEqual(fark(kapali, await durum(f)), YOK);
});
