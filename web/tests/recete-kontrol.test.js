// Recete kontrol: kural motoru, kayitlar, elle sonuc, notlar, toplu liste, kurallarin duzenlenmesi ve yetki/sube ayrimi.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci, istemci } = require('./helpers');
const { db, hashPassword } = require('../server/db');
const RK = require('../server/receteKontrol');

let sunucu;
let eczaci;
let kasiyer;
let admin;

test.before(async () => {
  sunucu = await sunucuBaslat();
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  admin = await girisliIstemci(sunucu.base, 'admin');
});
test.after(() => sunucu.kapat());

const bugun = () => require('../server/zaman').yerelGun();

test('motor: rapor, brans, tani, doz, yas ve en kotu sonuc', () => {
  const kurallar = [
    { id: 1, ad: 'K', anahtar: 'klopidogrel', rapor_gerekli: 1, branslar: 'kardiyoloji, nöroloji', aktif: 1 },
    { id: 2, ad: 'P', anahtar: 'parasetamol', max_gunluk_doz: 4000, doz_birimi: 'mg', aktif: 1 },
    { id: 3, ad: 'D', anahtar: 'sitagliptin', icd: 'E11', aktif: 1 },
    { id: 4, ad: 'Y', anahtar: 'yasli', min_yas: 18, cinsiyet: 'K', aktif: 1 },
    { id: 5, ad: 'Kapali', anahtar: 'parasetamol', max_gunluk_doz: 1, aktif: 0 }
  ];
  const calis = (recete, kalemler, ayar) => RK.kontrolEt({ recete: { tarih: '2026-12-07', ...recete }, kalemler, kurallar, ayar, bugun: '2026-12-08' });

  let s = calis({}, [{ ad: 'PLAVIX 75 MG', etken_madde: 'Klopidogrel' }]);
  assert.equal(s.kalemler[0].sonuc, 'hatali');
  assert.match(s.kalemler[0].nedenler[0].metin, /rapor gerekiyor/);

  s = calis({ rapor: { var: true, bitis: '2027-01-01', brans: 'İç Hastalıkları' } }, [{ ad: 'X', etken_madde: 'KLOPİDOGREL' }]);
  assert.equal(s.kalemler[0].sonuc, 'hatali', 'yanlis brans');
  s = calis({ rapor: { var: true, bitis: '2027-01-01', brans: 'Kardiyoloji' } }, [{ ad: 'X', etken_madde: 'klopidogrel' }]);
  assert.equal(s.kalemler[0].sonuc, 'hata_yok');
  s = calis({ rapor: { var: true, bitis: '2026-12-01', brans: 'kardiyoloji' } }, [{ ad: 'X', etken_madde: 'klopidogrel' }]);
  assert.match(s.kalemler[0].nedenler[0].metin, /süresi/);
  s = calis({ rapor: { var: true, brans: 'kardiyoloji' } }, [{ ad: 'X', etken_madde: 'klopidogrel' }]);
  assert.equal(s.kalemler[0].sonuc, 'incele', 'bitis tarihi yok');

  // Doz: kullanimdan hesaplanir; kapali kural uygulanmaz
  s = calis({}, [{ ad: 'PAROL 500 MG TABLET', etken_madde: 'parasetamol', kullanim: '3x1' }]);
  assert.equal(s.kalemler[0].sonuc, 'hata_yok');
  assert.equal(s.kalemler[0].hesaplanan_doz, 1500);
  s = calis({}, [{ ad: 'PAROL 500 MG TABLET', etken_madde: 'parasetamol', kullanim: '4x3' }]);
  assert.equal(s.kalemler[0].sonuc, 'hatali');
  assert.match(s.kalemler[0].nedenler[0].metin, /6000 mg \(kullanımdan hesaplandı\)/);
  s = calis({}, [{ ad: 'PAROL', etken_madde: 'parasetamol' }]);
  assert.equal(s.kalemler[0].sonuc, 'incele', 'doz bilinmiyor');
  s = calis({}, [{ ad: 'PAROL', etken_madde: 'parasetamol' }], { doz: false });
  assert.equal(s.kalemler[0].sonuc, 'hata_yok', 'doz kontrolu kapali');

  // Tani: rapordaki tani da sayilir
  s = calis({ tanilar: ['I10'] }, [{ ad: 'JANUVIA', etken_madde: 'sitagliptin' }]);
  assert.equal(s.kalemler[0].sonuc, 'hatali');
  s = calis({ tanilar: ['I10'], rapor: { tanilar: ['E11.9'] } }, [{ ad: 'JANUVIA', etken_madde: 'sitagliptin' }]);
  assert.equal(s.kalemler[0].sonuc, 'hata_yok');

  // Yas / cinsiyet
  s = calis({ hasta_yas: 12, hasta_cinsiyet: 'K' }, [{ ad: 'yasli ilac', etken_madde: 'yasli' }]);
  assert.equal(s.kalemler[0].sonuc, 'hatali');
  s = calis({ hasta_yas: 40, hasta_cinsiyet: 'E' }, [{ ad: 'yasli ilac', etken_madde: 'yasli' }]);
  assert.match(s.kalemler[0].nedenler[0].metin, /kadın/);

  // Taninmayan ilac ve recetenin en kotusu
  s = calis({}, [{ ad: 'BILINMEYEN' }, { ad: 'PLAVIX', etken_madde: 'klopidogrel' }]);
  assert.deepEqual(s.kalemler.map((k) => k.sonuc), ['incele', 'hatali']);
  assert.equal(s.sonuc, 'hatali');

  // Recete tarihi: 3 is gununden eski → incele (hafta sonu sayilmaz)
  assert.equal(RK.isGunuFarki('2026-12-04', '2026-12-08'), 2, 'cuma → sali: pazartesi ve sali');
  s = RK.kontrolEt({ recete: { tarih: '2026-12-01' }, kalemler: [{ ad: 'X', etken_madde: 'abc' }], kurallar: [], bugun: '2026-12-08' });
  assert.equal(s.sonuc, 'incele');
  assert.match(s.recete_nedenleri[0].metin, /5 iş günü/);
});

test('motor: gunluk doz tahmini ve kural eslesmesi Turkce harflerde calisir', () => {
  assert.equal(RK.gunlukDozTahmin('PAROL 500 MG', '3 x 1'), 1500);
  assert.equal(RK.gunlukDozTahmin('MAJEZIK 100 mg', '2x1,5'), 300);
  assert.equal(RK.gunlukDozTahmin('PAROL', '3x1'), null);
  assert.equal(RK.gunlukDozTahmin('PAROL 500 MG', 'günde bir'), null);
  assert.ok(RK.kuralEslesir({ anahtar: 'izotretinoin' }, { ad: 'ROACCUTANE', etken_madde: 'İZOTRETİNOİN' }));
  assert.ok(!RK.kuralEslesir({ anahtar: 'ab' }, { ad: 'ABC' }), '3 harften kisa anahtar eslesmez');
});

test('baslangic kurallari yuklu ve dogrulanmamis olarak isaretli', async () => {
  const r = await eczaci.get('/api/recete-kontrol/kurallar');
  assert.equal(r.status, 200);
  const kodlar = r.data.kurallar.map((k) => k.kod);
  for (const k of RK.BASLANGIC_KURALLARI) assert.ok(kodlar.includes(k.kod), k.kod);
  assert.ok(r.data.kurallar.every((k) => k.kaynak === 'baslangic' || k.kaynak === 'eczaci'));
  assert.ok(r.data.ek_kontroller.rapor.kapatilinca);
  assert.equal(r.data.ayar.recete_gecerlilik_is_gunu, 3);
});

test('recete kaydi: kontrol, elle sonuc, otomatik sonuca donus, kendim kontrol ettim ve not', async () => {
  const r = await kasiyer.post('/api/recete-kontrol', {
    recete_no: '1abc234',
    recete_tarihi: bugun(),
    tanilar: 'I10, e11',
    kalemler: [
      { ad: 'PLAVIX 75 MG 28 TABLET', etken_madde: 'klopidogrel', kullanim: '1x1' },
      { ad: 'PAROL 500 MG', etken_madde: 'parasetamol', kullanim: '3x1' }
    ]
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const id = r.data.id;
  assert.equal(r.data.recete_no, '1ABC234');
  assert.deepEqual(r.data.tanilar, ['I10', 'E11']);
  assert.equal(r.data.sonuc, 'hatali');
  assert.deepEqual(r.data.kalemler.map((k) => k.sonuc), ['hatali', 'hata_yok']);

  // Elle "hata yok" → recete gecerli sonucu degisir, otomatik sonuc saklanir
  let e = await kasiyer.put(`/api/recete-kontrol/${id}/sonuc`, { kalem: 0, sonuc: 'hata_yok' });
  assert.equal(e.status, 200);
  assert.equal(e.data.sonuc, 'hata_yok');
  assert.equal(e.data.oto_sonuc, 'hatali');
  assert.equal(e.data.kalemler[0].elle_sonuc, 'hata_yok');
  assert.ok(e.data.kalemler[0].elle_kim);
  // Yeniden kontrolde elle sonuc korunur
  e = await kasiyer.post(`/api/recete-kontrol/${id}/yeniden`);
  assert.equal(e.data.sonuc, 'hata_yok');
  // Otomatik sonuca don
  e = await kasiyer.put(`/api/recete-kontrol/${id}/sonuc`, { kalem: 0, sonuc: null });
  assert.equal(e.data.sonuc, 'hatali');
  assert.equal(e.data.elle_sonuc, null);

  e = await kasiyer.post(`/api/recete-kontrol/${id}/kendim`, { deger: true });
  assert.equal(e.data.kendim_kontrol, true);
  assert.ok(e.data.kontrol_eden);
  e = await kasiyer.post(`/api/recete-kontrol/${id}/not`, { metin: '  Doktor aranacak  ' });
  assert.equal(e.status, 201);
  assert.equal(e.data.notlar.at(-1).metin, 'Doktor aranacak');
  assert.ok(e.data.notlar.at(-1).yazan);

  // Liste sayaci ve suzgec
  const l = await eczaci.get('/api/recete-kontrol?durum=hatali');
  assert.ok(l.data.liste.some((x) => x.id === id));
  assert.ok(l.data.sayac.toplam >= l.data.sayac.hatali);
  assert.ok(l.data.kisiler.length >= 1);
  assert.ok((await eczaci.get('/api/recete-kontrol?q=PLAVIX')).data.liste.some((x) => x.id === id));
  assert.ok((await eczaci.get('/api/recete-kontrol?q=1abc')).data.liste.some((x) => x.id === id));

  // Duzenleme: girdi degisince elle kararlar ve "kendim kontrol ettim" sifirlanir
  e = await eczaci.put(`/api/recete-kontrol/${id}`, {
    recete_tarihi: bugun(),
    rapor: { var: true, bitis: '2099-01-01', brans: 'Kardiyoloji' },
    kalemler: [{ ad: 'PLAVIX 75 MG', etken_madde: 'klopidogrel' }]
  });
  assert.equal(e.status, 200);
  assert.equal(e.data.sonuc, 'hata_yok');
  assert.equal(e.data.kendim_kontrol, false);
  assert.equal(e.data.recete_no, '1ABC234', 'numara bos gelirse eskisi kalir');

  // Silme yalnizca eczaci/yonetici
  assert.equal((await kasiyer.del(`/api/recete-kontrol/${id}`)).status, 403);
  assert.equal((await eczaci.del(`/api/recete-kontrol/${id}`)).status, 204);
  assert.equal((await eczaci.get(`/api/recete-kontrol/${id}`)).status, 404);
});

test('katalogdaki ilac etken maddesiyle kontrol edilir', async () => {
  const ilac = db.prepare("SELECT id, ad FROM ilaclar WHERE etken_madde IS NOT NULL AND etken_madde <> '' LIMIT 1").get();
  db.prepare("INSERT INTO recete_kurallari (ad, anahtar, rapor_gerekli, kaynak) VALUES ('test katalog kurali', (SELECT etken_madde FROM ilaclar WHERE id = ?), 1, 'eczaci')").run(ilac.id);
  const r = await eczaci.post('/api/recete-kontrol', { kalemler: [{ ilac_id: ilac.id }] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.kalemler[0].ad, ilac.ad);
  assert.equal(r.data.kalemler[0].sonuc, 'hatali');
  db.prepare("DELETE FROM recete_kurallari WHERE ad = 'test katalog kurali'").run();
  assert.equal((await eczaci.post('/api/recete-kontrol', { kalemler: [{ ilac_id: 999999 }] })).status, 400);
});

test('yapistirilan numaralardan bekleyen liste; ayni numara ikinci kez eklenmez', async () => {
  const r = await kasiyer.post('/api/recete-kontrol/liste', { metin: 'Merhaba, 2XK4P7Q ve 3ab9c1d\n05321234567 tel\n2XK4P7Q tekrar' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.deepEqual(r.data.eklenen, ['2XK4P7Q', '3AB9C1D']);
  const r2 = await kasiyer.post('/api/recete-kontrol/liste', { metin: '2XK4P7Q' });
  assert.deepEqual(r2.data.atlanan, ['2XK4P7Q']);
  const l = await kasiyer.get('/api/recete-kontrol?durum=bekleyen');
  const kayit = l.data.liste.find((x) => x.recete_no === '2XK4P7Q');
  assert.ok(kayit);
  assert.equal(kayit.sonuc, null);
  assert.equal((await kasiyer.post(`/api/recete-kontrol/${kayit.id}/kendim`, { deger: true })).status, 409, 'bos recete kontrol edildi denemez');
  assert.equal((await kasiyer.post(`/api/recete-kontrol/${kayit.id}/yeniden`)).status, 409);
  // Bekleyen kaydi doldur
  const d = await kasiyer.put(`/api/recete-kontrol/${kayit.id}`, { kalemler: [{ ad: 'PAROL 500 MG', etken_madde: 'parasetamol', gunluk_doz: 5000 }] });
  assert.equal(d.data.sonuc, 'hatali');
  assert.equal(d.data.recete_no, '2XK4P7Q');
  assert.equal((await kasiyer.post('/api/recete-kontrol/liste', { metin: 'numara yok' })).status, 400);
});

test('baska subenin kaydi gorunmez ve degistirilemez', async () => {
  const id = Number(db.prepare("INSERT INTO recete_kontrolleri (sube_id, recete_no, kalemler, sonuc) VALUES (2, 'BASKA01', '[{\"ad\":\"X\",\"sonuc\":\"hatali\"}]', 'hatali')").run().lastInsertRowid);
  assert.equal((await eczaci.get(`/api/recete-kontrol/${id}`)).status, 404);
  assert.equal((await eczaci.put(`/api/recete-kontrol/${id}/sonuc`, { kalem: 0, sonuc: 'hata_yok' })).status, 404);
  assert.equal((await eczaci.post(`/api/recete-kontrol/${id}/not`, { metin: 'x' })).status, 404);
  assert.equal((await eczaci.del(`/api/recete-kontrol/${id}`)).status, 404);
  assert.ok(!(await eczaci.get('/api/recete-kontrol')).data.liste.some((x) => x.id === id));
});

test('kurallar: yalnizca eczaci/yonetici duzenler; hazir kural silinmez, kapatilir; duzeltme korunur', async () => {
  const yeni = { ad: 'Test kuralı', anahtar: 'deneme maddesi', rapor_gerekli: true, icd: 'j45, M8', max_gunluk_doz: 10, doz_birimi: 'mg', min_yas: 6, cinsiyet: 'K' };
  assert.equal((await kasiyer.post('/api/recete-kontrol/kurallar', yeni)).status, 403);
  const r = await eczaci.post('/api/recete-kontrol/kurallar', yeni);
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.icd, 'J45, M8');
  assert.equal(r.data.kaynak, 'eczaci');
  const k = await admin.put(`/api/recete-kontrol/kurallar/${r.data.id}`, { aktif: false });
  assert.equal(k.data.aktif, 0);
  assert.equal(k.data.ad, 'Test kuralı', 'ac/kapa diger alanlari silmez');
  assert.equal((await eczaci.del(`/api/recete-kontrol/kurallar/${r.data.id}`)).status, 204);

  const hazir = db.prepare("SELECT id FROM recete_kurallari WHERE kod = 'parasetamol-doz'").get();
  assert.equal((await eczaci.del(`/api/recete-kontrol/kurallar/${hazir.id}`)).status, 409);
  const d = await eczaci.put(`/api/recete-kontrol/kurallar/${hazir.id}`, { ad: 'Parasetamol', anahtar: 'parasetamol', max_gunluk_doz: 3000, doz_birimi: 'mg' });
  assert.equal(d.status, 200);
  assert.equal(d.data.duzenlendi, 1);
  // Sunucu yeniden acilinca (guncelleme) eczacinin duzeltmesi korunur
  delete require.cache[require.resolve('../server/receteKontrol')];
  const ekle = db.prepare("INSERT OR IGNORE INTO recete_kurallari (kod, ad, anahtar, max_gunluk_doz, kaynak) VALUES (?, ?, ?, ?, 'baslangic')");
  for (const b of require('../server/receteKontrol').BASLANGIC_KURALLARI) ekle.run(b.kod, b.ad, b.anahtar, b.max_gunluk_doz ?? null);
  assert.equal(db.prepare('SELECT max_gunluk_doz FROM recete_kurallari WHERE id = ?').get(hazir.id).max_gunluk_doz, 3000);
  await eczaci.put(`/api/recete-kontrol/kurallar/${hazir.id}`, { ad: 'Parasetamol günlük doz', anahtar: 'parasetamol, paracetamol', max_gunluk_doz: 4000, doz_birimi: 'mg' });

  for (const kotu of [
    { ...yeni, anahtar: 'ab' },
    { ...yeni, icd: 'XYZ' },
    { ...yeni, min_yas: 20, max_yas: 10 },
    { ...yeni, cinsiyet: 'X' },
    { ...yeni, rapor_gerekli: 'evet' },
    { ...yeni, max_gunluk_doz: -1 },
    { ...yeni, ad: { a: 1 } },
    { ...yeni, ad: 'x'.repeat(5000) }
  ]) {
    assert.equal((await eczaci.post('/api/recete-kontrol/kurallar', kotu)).status, 400, JSON.stringify(kotu).slice(0, 80));
  }
});

test('ayarlar: genel kontroller kapatilir ve gecerlilik suresi sinirli', async () => {
  assert.equal((await kasiyer.put('/api/recete-kontrol/ayar', { doz: false })).status, 403);
  let r = await eczaci.put('/api/recete-kontrol/ayar', { doz: false, recete_gecerlilik_is_gunu: 5 });
  assert.equal(r.status, 200);
  assert.equal(r.data.doz, false);
  const k = await eczaci.post('/api/recete-kontrol', { kalemler: [{ ad: 'PAROL', etken_madde: 'parasetamol', gunluk_doz: 99999 }] });
  assert.equal(k.data.sonuc, 'hata_yok');
  for (const kotu of [{ doz: 'hayir' }, { recete_gecerlilik_is_gunu: 0 }, { recete_gecerlilik_is_gunu: 1.5 }, { bilinmeyen: true }, JSON.parse('{"__proto__":{"doz":true}}'), []]) {
    assert.equal((await eczaci.put('/api/recete-kontrol/ayar', kotu)).status, 400, JSON.stringify(kotu));
  }
  r = await eczaci.put('/api/recete-kontrol/ayar', { doz: true, recete_gecerlilik_is_gunu: 3 });
  assert.equal(r.data.doz, true);
});

// Her kullanicinin dakikada 120 yazma hakki var; bozuk girdi denemesi birkac test kullanicisina dagitilir
async function denemeIstemcileri(n) {
  const liste = [];
  for (let i = 0; i < n; i++) {
    const ad = `rk-deneme-${i}`;
    const { hash, salt } = hashPassword('Deneme2026!');
    db.prepare("INSERT INTO kullanicilar (kullanici_adi, sifre_hash, sifre_salt, ad_soyad, rol, sube_id) VALUES (?, ?, ?, ?, 'eczaci', 1)").run(ad, hash, salt, `Deneme ${i}`);
    const c = istemci(sunucu.base);
    const g = await c.girisYap(ad, 'Deneme2026!');
    assert.equal(g.status, 200, JSON.stringify(g.data));
    liste.push(c);
  }
  let sira = 0;
  const sec = () => liste[sira++ % liste.length];
  return { get: (u) => sec().get(u), post: (u, b) => sec().post(u, b), put: (u, b) => sec().put(u, b), del: (u) => sec().del(u) };
}

test('kotu girdiler 400 verir, 500 vermez', async () => {
  const eczaci = await denemeIstemcileri(4);
  const temel = { recete_no: 'AB12345', recete_tarihi: bugun(), hasta_yas: 40, hasta_cinsiyet: 'E', tanilar: ['I10'], rapor: { var: true, bitis: '2027-01-01', brans: 'x', tanilar: [] }, kalemler: [{ ad: 'PAROL', gunluk_doz: 1, adet: 1 }] };
  const degerler = [999999999999999, 8699525095328, -1, 1.5, '', null, 'x'.repeat(5000), { a: 1 }, [1, 2], true, '2026-13-45', '__proto__'];
  const alanlar = ['recete_no', 'recete_tarihi', 'hasta_yas', 'hasta_cinsiyet', 'tanilar', 'rapor', 'kalemler'];
  for (const alan of alanlar) {
    for (const v of degerler) {
      const r = await eczaci.post('/api/recete-kontrol', { ...temel, [alan]: v });
      assert.ok(r.status < 500, `${alan}=${JSON.stringify(v).slice(0, 30)} → ${r.status}`);
    }
  }
  for (const alan of ['ad', 'gunluk_doz', 'adet', 'ilac_id', 'barkod', 'kullanim', 'etken_madde']) {
    for (const v of degerler) {
      const r = await eczaci.post('/api/recete-kontrol', { ...temel, kalemler: [{ ad: 'PAROL', [alan]: v }] });
      assert.ok(r.status < 500, `kalem.${alan}=${JSON.stringify(v).slice(0, 30)} → ${r.status}`);
    }
  }
  assert.equal((await eczaci.post('/api/recete-kontrol', { ...temel, hasta_yas: 999 })).status, 400);
  assert.equal((await eczaci.post('/api/recete-kontrol', { ...temel, recete_tarihi: '2026-02-30' })).status, 400);
  assert.equal((await eczaci.post('/api/recete-kontrol', { ...temel, tanilar: ['ZZZ'] })).status, 400);
  assert.equal((await eczaci.post('/api/recete-kontrol', { ...temel, kalemler: Array.from({ length: 21 }, () => ({ ad: 'X' })) })).status, 400);
  assert.equal((await eczaci.post('/api/recete-kontrol', { ...temel, kalemler: [] })).status, 400);
  for (const yol of ['/api/recete-kontrol/abc', '/api/recete-kontrol/999999', '/api/recete-kontrol/-1', '/api/recete-kontrol/1.5']) {
    assert.equal((await eczaci.get(yol)).status, 404, yol);
  }
  for (const q of ['durum=yok', 'bas=2026-13-45', 'durum[]=a', 'q[]=x']) {
    const r = await eczaci.get(`/api/recete-kontrol?${q}`);
    assert.ok(r.status === 400 || r.status === 200, q);
  }
  const kayit = (await eczaci.post('/api/recete-kontrol', temel)).data;
  for (const b of [{ kalem: 5, sonuc: 'hatali' }, { kalem: 0, sonuc: 'iyi' }, { kalem: 'x' }, { kalem: 0 }]) {
    assert.equal((await eczaci.put(`/api/recete-kontrol/${kayit.id}/sonuc`, b)).status, 400, JSON.stringify(b));
  }
  assert.equal((await eczaci.post(`/api/recete-kontrol/${kayit.id}/kendim`, { deger: 'evet' })).status, 400);
  assert.equal((await eczaci.post(`/api/recete-kontrol/${kayit.id}/not`, { metin: '' })).status, 400);
  assert.equal((await eczaci.post(`/api/recete-kontrol/${kayit.id}/not`, { metin: 'x'.repeat(1001) })).status, 400);
});

test('yedek: recete kontrol kayitlari ve kurallari yedege girer; kurali olmayan eski yedekte hazir kurallar geri gelir', () => {
  const { yedekVerisi, geriYukle, TABLO_SIRASI } = require('../server/yedek');
  for (const t of ['recete_kurallari', 'recete_kontrolleri', 'recete_kontrol_notlari']) assert.ok(TABLO_SIRASI.includes(t), t);
  const v = yedekVerisi();
  const tablolar = v.tablolar || v;
  assert.ok(tablolar.recete_kurallari.length >= RK.BASLANGIC_KURALLARI.length);
  const eski = { ...tablolar };
  delete eski.recete_kurallari;
  delete eski.recete_kontrolleri;
  delete eski.recete_kontrol_notlari;
  geriYukle(eski, null);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM recete_kurallari WHERE kaynak = 'baslangic'").get().n, RK.BASLANGIC_KURALLARI.length);
  geriYukle(tablolar, null);
  assert.ok(db.prepare('SELECT COUNT(*) AS n FROM recete_kontrolleri').get().n > 0);
});

test('toplu kontrol: secilenler guncel kurallarla kontrol edilir; kendim kontrol ettim denenler istenirse atlanir', async () => {
  const yap = async (doz) => (await eczaci.post('/api/recete-kontrol', { kalemler: [{ ad: 'PAROL', etken_madde: 'parasetamol', gunluk_doz: doz }] })).data.id;
  const a = await yap(3500);
  const b = await yap(3500);
  const bos = (await eczaci.post('/api/recete-kontrol/liste', { metin: '9ZZ8YY7' })).data;
  const bosId = (await eczaci.get('/api/recete-kontrol?q=9ZZ8YY7')).data.liste[0].id;
  assert.equal(bos.eklenen.length, 1);
  await eczaci.post(`/api/recete-kontrol/${b}/kendim`, { deger: true });
  // Kural sikilasir: 3000 mg → iki recete de artik hatali olmali
  const kural = db.prepare("SELECT id FROM recete_kurallari WHERE kod = 'parasetamol-doz'").get().id;
  await eczaci.put(`/api/recete-kontrol/kurallar/${kural}`, { ad: 'Parasetamol günlük doz', anahtar: 'parasetamol, paracetamol', max_gunluk_doz: 3000, doz_birimi: 'mg' });
  let r = await kasiyer.post('/api/recete-kontrol/toplu', { ids: [a, b, bosId, 999999], atla: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual({ k: r.data.kontrol_edilen, a: r.data.atlanan, i: r.data.ilacsiz, b: r.data.bulunamayan }, { k: 1, a: 1, i: 1, b: 1 });
  assert.equal(r.data.sonuclar[a], 'hatali');
  assert.equal((await eczaci.get(`/api/recete-kontrol/${b}`)).data.sonuc, 'hata_yok', 'atlanan degismedi');
  r = await kasiyer.post('/api/recete-kontrol/toplu', { ids: [b], atla: false });
  assert.equal(r.data.sonuclar[b], 'hatali');
  await eczaci.put(`/api/recete-kontrol/kurallar/${kural}`, { ad: 'Parasetamol günlük doz', anahtar: 'parasetamol, paracetamol', max_gunluk_doz: 4000, doz_birimi: 'mg' });
  for (const kotu of [{}, { ids: [] }, { ids: 'x' }, { ids: [1.5] }, { ids: ['1'] }, { ids: [-1] }, { ids: Array.from({ length: 201 }, (_, i) => i + 1) }, { ids: [a], atla: 'evet' }]) {
    assert.equal((await kasiyer.post('/api/recete-kontrol/toplu', kotu)).status, 400, JSON.stringify(kotu).slice(0, 60));
  }
  // Baska subenin kaydi sayilmaz, degismez
  const baska = Number(db.prepare("INSERT INTO recete_kontrolleri (sube_id, recete_no, kalemler, sonuc) VALUES (2, 'BASKA02', '[{\"ad\":\"PAROL\",\"etken_madde\":\"parasetamol\",\"gunluk_doz\":9999,\"sonuc\":\"hata_yok\",\"nedenler\":[]}]', 'hata_yok')").run().lastInsertRowid);
  r = await eczaci.post('/api/recete-kontrol/toplu', { ids: [baska] });
  assert.equal(r.data.bulunamayan, 1);
  assert.equal(db.prepare('SELECT sonuc FROM recete_kontrolleri WHERE id = ?').get(baska).sonuc, 'hata_yok');
});

test('ozet: bu ayin sayilari subeye gore; ay bicimi denetlenir', async () => {
  const r = await kasiyer.get('/api/recete-kontrol/ozet');
  assert.equal(r.status, 200);
  assert.equal(r.data.ay, bugun().slice(0, 7));
  const elle = db.prepare(`SELECT COUNT(*) AS n FROM recete_kontrolleri WHERE sube_id = 1`).get().n;
  assert.equal(r.data.toplam, elle, 'yalnizca bu subenin (hepsi bu ay olusturuldu)');
  assert.ok(r.data.bakilacak <= r.data.toplam - r.data.bekleyen);
  assert.equal((await kasiyer.get('/api/recete-kontrol/ozet?ay=2001-01')).data.toplam, 0);
  for (const ay of ['2026-13', 'abc', '2026-1']) assert.equal((await kasiyer.get('/api/recete-kontrol/ozet?ay=' + ay)).status, 400, ay);
});
