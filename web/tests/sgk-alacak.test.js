// SGK alacak defteri: kuruş aritmetiği, mahsup, geri alma, kısmi/fazla ödeme, kesinti ve itiraz, banka, raporlar, yetki.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');
const S = require('../server/sgkAlacak');
const R = require('../server/sgkAlacakRapor');
const { kilitAyarla } = require('../server/donemKilidi');

const bugun = yerelGun();
const DONEM = S.ayEkle(bugun.slice(0, 7), -2);
const gun = (n) => yerelGun(n);
const U = '/api/sgk-alacak';
const temizle = () => {
  for (const t of ['sgk_odeme_dagitimlari', 'sgk_odemeleri', 'sgk_kesintileri', 'sgk_fatura_receteleri', 'sgk_fatura_gecmisi', 'sgk_faturalari']) db.exec(`DELETE FROM ${t}`);
};
const fatura = (ek = {}) => S.faturaGetir(1, S.faturaEkle(1, null, { donem: DONEM, grup: 'A', tur: 'ana', odenecek: 1000, durum: 'teslim', teslim_tarihi: gun(-20), ...ek }));
const reddet = (fn, durum, kalip) => assert.throws(fn, (e) => e.status === durum && (!kalip || kalip.test(e.message)));

test('bakiye kuruş kuruşuna hesaplanır: kısmi ödeme, kesinti, kapanış', () => {
  temizle();
  const f = fatura({ odenecek: 1000.1 });
  S.odemeEkle(1, null, { tutar: 0.1, tarih: bugun, dagitim: [{ fatura_id: f.id, tutar: 0.1 }] });
  S.odemeEkle(1, null, { tutar: 0.2, tarih: bugun, dagitim: [{ fatura_id: f.id, tutar: 0.2 }] });
  let g = S.faturaGetir(1, f.id);
  assert.deepEqual([g.odenen_kurus, g.kalan_kurus, g.durum_kodu], [30, 99980, 'kismen']);
  S.kesintiEkle(1, null, f.id, { tur: 'recete', tutar: 99.8, tarih: bugun, neden: 'Rapor eksik' });
  S.odemeEkle(1, null, { tutar: 900, tarih: bugun, dagitim: [{ fatura_id: f.id, tutar: 900 }] });
  g = S.faturaGetir(1, f.id);
  assert.deepEqual([g.kalan_kurus, g.durum_kodu, g.acik_kurus], [0, 'odendi', 0]);
});

test('tek ödeme birden çok faturaya; eksi ek fatura aynı ödemede ya da mahsupla düşülür', () => {
  temizle();
  const a = fatura({ odenecek: 1000 });
  const b = fatura({ grup: 'B', odenecek: 500.5 });
  const ek = fatura({ tur: 'ek', odenecek: -100.25 });
  assert.equal(R.ozet(1).acik_net_kurus, 140025);
  // SGK 1000 + 500,50 − 100,25 = 1.400,25 yatırır
  S.odemeEkle(1, null, { tutar: 1400.25, tarih: bugun, dagitim: [{ fatura_id: a.id, tutar: 1000 }, { fatura_id: b.id, tutar: 500.5 }, { fatura_id: ek.id, tutar: -100.25 }] });
  assert.deepEqual([a, b, ek].map((f) => S.faturaGetir(1, f.id).kalan_kurus), [0, 0, 0]);
  const c = fatura({ grup: 'C', odenecek: 300 });
  const ek2 = fatura({ tur: 'ek', grup: 'C', odenecek: -50 });
  reddet(() => S.odemeEkle(1, null, { yontem: 'mahsup', tarih: bugun, dagitim: [{ fatura_id: c.id, tutar: 50 }, { fatura_id: ek2.id, tutar: -40 }] }), 400);
  S.odemeEkle(1, null, { yontem: 'mahsup', tarih: bugun, dagitim: [{ fatura_id: c.id, tutar: 50 }, { fatura_id: ek2.id, tutar: -50 }] });
  assert.deepEqual([S.faturaGetir(1, c.id).kalan_kurus, S.faturaGetir(1, ek2.id).kalan_kurus], [25000, 0]);
});

test('fazla dağıtım, ters işaret, taslak fatura ve yarım kalan işlem reddedilir; fazla ödeme boşta kalır', () => {
  temizle();
  const f = fatura({ odenecek: 100 });
  const taslak = fatura({ grup: 'B', durum: 'taslak', odenecek: 100 });
  const say = () => db.prepare('SELECT COUNT(*) AS n FROM sgk_odemeleri').get().n;
  reddet(() => S.odemeEkle(1, null, { tutar: 200, tarih: bugun, dagitim: [{ fatura_id: f.id, tutar: 100.01 }] }), 400);
  reddet(() => S.odemeEkle(1, null, { tutar: 50, tarih: bugun, dagitim: [{ fatura_id: f.id, tutar: 60 }] }), 400, /aşıyor/);
  reddet(() => S.odemeEkle(1, null, { tutar: 50, tarih: bugun, dagitim: [{ fatura_id: f.id, tutar: -10 }] }), 400);
  reddet(() => S.odemeEkle(1, null, { tutar: 50, tarih: bugun, dagitim: [{ fatura_id: taslak.id, tutar: 50 }] }), 409);
  reddet(() => S.odemeEkle(1, null, { tutar: 50, tarih: gun(1), dagitim: [] }), 400);
  for (const tutar of [0, -5, '', null, [5], true, 'abc', 1e15]) reddet(() => S.odemeEkle(1, null, { tutar, tarih: bugun }), 400);
  assert.equal(say(), 0, 'reddedilen ödeme iz bırakmaz');
  const { id } = S.odemeEkle(1, null, { tutar: 130, tarih: bugun, dagitim: [{ fatura_id: f.id, tutar: 100 }] });
  assert.equal(S.odemeGetir(1, id).bosta_kurus, 3000);
  assert.equal(R.ozet(1).bosta_kurus, 3000);
  const g = fatura({ grup: 'C', odenecek: 80 });
  reddet(() => S.odemeDagit(1, id, { dagitim: [{ fatura_id: g.id, tutar: 31 }] }), 400);
  S.odemeDagit(1, id, { dagitim: [{ fatura_id: g.id, tutar: 30 }] });
  assert.equal(S.faturaGetir(1, g.id).kalan_kurus, 5000);
});

test('ödeme ve kesinti ters kayıtla geri alınır; asıl satır durur, ikinci geri alma reddedilir', () => {
  temizle();
  const f = fatura({ odenecek: 100 });
  const { id } = S.odemeEkle(1, null, { tutar: 100, tarih: bugun, dagitim: [{ fatura_id: f.id, tutar: 100 }] });
  reddet(() => S.odemeTers(1, null, id, {}), 400);
  S.odemeTers(1, null, id, { gerekce: 'Yanlış tutar' });
  reddet(() => S.odemeTers(1, null, id, { gerekce: 'x' }), 409);
  assert.equal(S.faturaGetir(1, f.id).kalan_kurus, 10000);
  assert.equal(db.prepare('SELECT SUM(tutar_kurus) AS t, COUNT(*) AS n FROM sgk_odemeleri').get().n, 2);
  const k = S.kesintiEkle(1, null, f.id, { tur: 'icra', tutar: 40, tarih: bugun });
  reddet(() => S.kesintiEkle(1, null, f.id, { tur: 'icra', tutar: 60.01, tarih: bugun }), 400, /aşıyor/);
  S.kesintiTers(1, null, k, { gerekce: 'Başka fatura' });
  reddet(() => S.kesintiTers(1, null, k, { gerekce: 'x' }), 409);
  assert.equal(S.faturaGetir(1, f.id).kalan_kurus, 10000);
  assert.equal(R.kesintiRaporu(1).satirlar.length, 0);
});

test('itiraz: kabul edilen tutar yeniden alacaktır, geri gelen para aynı kesintiye yazılır', () => {
  temizle();
  const f = fatura({ odenecek: 100 });
  const k = S.kesintiEkle(1, null, f.id, { tur: 'recete', tutar: 10, tarih: gun(-5), recete_no: 'SNT001' });
  S.odemeEkle(1, null, { tutar: 90, tarih: gun(-4), dagitim: [{ fatura_id: f.id, tutar: 90 }] });
  assert.equal(S.faturaGetir(1, f.id).kalan_kurus, 0);
  reddet(() => S.itirazYaz(1, null, k, { surum: 1, itiraz: 'edildi', itiraz_tarihi: gun(-6) }), 400);
  S.itirazYaz(1, null, k, { surum: 1, itiraz: 'edildi', itiraz_tarihi: gun(-3) });
  reddet(() => S.itirazYaz(1, null, k, { surum: 1, itiraz: 'ret', itiraz_tarihi: gun(-3), itiraz_sonuc_tarihi: bugun }), 409);
  reddet(() => S.itirazYaz(1, null, k, { surum: 2, itiraz: 'kabul', itiraz_tarihi: gun(-3), itiraz_sonuc_tarihi: bugun, kabul: 11 }), 400);
  S.itirazYaz(1, null, k, { surum: 2, itiraz: 'kabul', itiraz_tarihi: gun(-3), itiraz_sonuc_tarihi: bugun, kabul: 8 });
  let g = S.faturaGetir(1, f.id);
  assert.deepEqual([g.kalan_kurus, g.iade_bekleyen_kurus, g.etkin_kesinti_kurus], [800, 800, 200]);
  reddet(() => S.odemeEkle(1, null, { tutar: 11, tarih: bugun, dagitim: [{ fatura_id: f.id, kesinti_id: k, tutar: 11 }] }), 400);
  const { id } = S.odemeEkle(1, null, { tutar: 8, tarih: bugun, dagitim: [{ fatura_id: f.id, kesinti_id: k, tutar: 8 }] });
  g = S.faturaGetir(1, f.id);
  assert.deepEqual([g.kalan_kurus, g.iade_bekleyen_kurus, g.odenen_kurus], [0, 0, 9800]);
  assert.equal(S.kesintiler(1)[0].durum_kodu, 'kismen_iade');
  reddet(() => S.kesintiTers(1, null, k, { gerekce: 'x' }), 409);
  S.odemeTers(1, null, id, { gerekce: 'Yanlış' });
  assert.equal(S.faturaGetir(1, f.id).iade_bekleyen_kurus, 800);
  // İtirazsız geri ödeme de aynı kesintiye yazılabilir
  const k2 = S.kesintiEkle(1, null, f.id, { tur: 'avans', tutar: 5, tarih: bugun });
  const once = S.faturaGetir(1, f.id).kalan_kurus;
  S.odemeEkle(1, null, { tutar: 5, tarih: bugun, dagitim: [{ fatura_id: f.id, kesinti_id: k2, tutar: 5 }] });
  assert.equal(S.faturaGetir(1, f.id).kalan_kurus, once);
});

test('sonradan yazılan kesinti faturayı eksiye düşürür ve sonraki ödemede mahsup edilir', () => {
  temizle();
  const f = fatura({ odenecek: 100 });
  S.odemeEkle(1, null, { tutar: 100, tarih: bugun, dagitim: [{ fatura_id: f.id, tutar: 100 }] });
  S.kesintiEkle(1, null, f.id, { tur: 'recete', tutar: 15, tarih: bugun });
  assert.deepEqual([S.faturaGetir(1, f.id).kalan_kurus, S.faturaGetir(1, f.id).durum_kodu], [-1500, 'fazla']);
  const g = fatura({ grup: 'B', odenecek: 200 });
  S.odemeEkle(1, null, { tutar: 185, tarih: bugun, dagitim: [{ fatura_id: g.id, tutar: 200 }, { fatura_id: f.id, tutar: -15 }] });
  assert.equal(R.ozet(1).acik_net_kurus, 0);
});

test('beklenen gün yalnız ayar girilince hesaplanır; geç teslim bir ay kaydırır, elle girilen gün önceliklidir', () => {
  temizle();
  const ayar = { ...S.ayarGetir(1) };
  assert.equal(ayar.odeme_gun, null);
  const f = fatura();
  assert.equal(f.beklenen_gun, null);
  assert.equal(f.gecikmis, false);
  const y = { ...ayar, odeme_ay: 2, odeme_gun: 31, son_teslim_gun: 10 };
  const taban = { donem: '2026-12', teslim_tarihi: '2027-01-10', beklenen_tarih: null };
  assert.equal(S.beklenenGun(taban, y), '2027-02-28');
  assert.equal(S.beklenenGun({ ...taban, teslim_tarihi: '2027-01-11' }, y), '2027-03-31');
  assert.equal(S.beklenenGun({ ...taban, beklenen_tarih: '2027-05-05' }, y), '2027-05-05');
  reddet(() => S.ayarKaydet(1, { ...ayar, odeme_ay: 1, odeme_gun: null }), 400);
  reddet(() => S.ayarKaydet(1, { ...ayar, gruplar: [{ kod: 'B', ad: 'B' }] }), 409, /A/);
  reddet(() => S.ayarKaydet(1, { ...ayar, indirim_kdv: 101 }), 400);
});

test('takvim ve yaşlandırma açık tutarın tamamını bir kez gösterir', () => {
  temizle();
  fatura({ odenecek: 100, beklenen_tarih: gun(10) });
  fatura({ grup: 'B', odenecek: 200, beklenen_tarih: gun(-40) });
  fatura({ grup: 'C', odenecek: 300 });
  fatura({ tur: 'ek', odenecek: -30, beklenen_tarih: gun(10) });
  const l = S.faturalar(1);
  const t = R.takvim(l);
  assert.deepEqual([t.toplam_kurus, t.gecikmis.toplam_kurus, t.tarihsiz.toplam_kurus], [7000, 20000, 30000]);
  assert.equal(t.aylar[0].gunler[0].gun, gun(10));
  const y = Object.fromEntries(R.yaslandirma(l).map((k) => [k.kod, k.kurus]));
  assert.deepEqual([y.gelmedi, y.g60, y.tarihsiz], [10000, 20000, 30000]);
  const o = R.ozet(1, l);
  assert.equal(o.acik_net_kurus, t.toplam_kurus + t.gecikmis.toplam_kurus + t.tarihsiz.toplam_kurus);
  assert.deepEqual([o.gecikmis_adet, o.siradaki.gun, o.siradaki.kurus], [1, gun(10), 7000]);
  assert.equal(R.bildirimSayilari(1).gecikmis, 1);
});

test('döküm: brütten beklenen ödemeye adımlar toplanır, açıklanamayan tutar ayrı satırdır', () => {
  temizle();
  const f = fatura({ brut: 1200, indirim: 50, katilim: 100, hizmet: 20, kdv: 90, odenecek: 1065 });
  const ek = fatura({ tur: 'ek', odenecek: -65 });
  const k = S.kesintiEkle(1, null, f.id, { tur: 'recete', tutar: 25, tarih: bugun });
  const g = R.dokum(1, DONEM).gruplar.find((x) => x.grup === 'A');
  const a = Object.fromEntries(g.adimlar.map((x) => [x.kod, x]));
  assert.equal(a.adim_farki.kurus, -500, '1200-50-100+20 = 1070; yazılı 1065');
  assert.deepEqual([a.fatura.kurus, a.ek_eksi.kurus, a.kesinti.kurus, a.beklenen.kurus, a.kalan.kurus], [106500, 6500, 2500, 97500, 97500]);
  assert.equal(a.kdv.bilgi, true, 'KDV toplama girmez');
  assert.deepEqual(a.kesinti.kayitlar, [{ tip: 'kesinti', id: k }]);
  assert.deepEqual(a.ek_eksi.kayitlar, [{ tip: 'fatura', id: ek.id }]);
  assert.equal(g.kalan_kurus, g.acik_kurus);
});

test('fark raporu: beklenen − ödenen = kesinti + geri beklenen + ödemesi beklenen + açıklanamayan', () => {
  temizle();
  const a = fatura({ odenecek: 100, medula_odenen: 88, medula_kesinti: 10 });
  S.kesintiEkle(1, null, a.id, { tur: 'recete', tutar: 10, tarih: bugun });
  S.odemeEkle(1, null, { tutar: 87, tarih: bugun, dagitim: [{ fatura_id: a.id, tutar: 87 }] });
  fatura({ grup: 'B', odenecek: 50 });
  const r = R.farkRaporu(1);
  const s = r.satirlar.find((x) => x.id === a.id);
  assert.deepEqual([s.fark_kurus, s.kesinti_kurus, s.aciklanamayan_kurus, s.bekleyen_kurus, s.medula_odeme_farki_kurus, s.medula_kesinti_farki_kurus], [1300, 1000, 300, 0, 100, 0]);
  assert.equal(r.satirlar.find((x) => x.id !== a.id).bekleyen_kurus, 5000);
  const t = r.toplam;
  assert.equal(t.beklenen_kurus - t.odenen_kurus, t.kesinti_kurus + t.iade_bekleyen_kurus + t.bekleyen_kurus + t.aciklanamayan_kurus);
});

test('kesinti raporu: tür, ay, fatura payı, tekrar eden neden ve reçete bağlantısı', () => {
  temizle();
  const f = fatura({ odenecek: 1000 });
  db.prepare("INSERT OR IGNORE INTO medula_receteler (sube_id, recete_no, alim_tarihi, toplam, odenecek) VALUES (1, 'KSN001', ?, 60, 50)").run(DONEM + '-05');
  S.kesintiEkle(1, null, f.id, { tur: 'recete', tutar: 10, tarih: gun(-40), neden: 'Rapor süresi geçmiş (madde 12)', recete_no: 'KSN001' });
  S.kesintiEkle(1, null, f.id, { tur: 'recete', tutar: 15, tarih: bugun, neden: 'RAPOR SÜRESİ GEÇMİŞ madde 14' });
  S.kesintiEkle(1, null, f.id, { tur: 'icra', tutar: 100, tarih: bugun });
  const r = R.kesintiRaporu(1);
  assert.deepEqual(r.turler.map((t) => [t.tur, t.kesinti_kurus]), [['icra', 10000], ['recete', 2500]]);
  assert.equal(r.aylar.length, 3);
  assert.equal(r.faturalar[0].oran, 12.5);
  assert.deepEqual([r.tekrar_eden.length, r.tekrar_eden[0].adet, r.tekrar_eden[0].kesinti_kurus], [1, 2, 2500]);
  assert.equal(r.satirlar.find((k) => k.recete_no === 'KSN001').recete_odenecek_kurus, 5000);
  assert.equal(R.kesintiRaporu(1, { bas: gun(-1), tur: 'recete' }).toplam.kesinti_kurus, 1500);
});

test('birleşim önerisi: kuruşu kuruşuna uyanlar, eksi fatura dahil; birden çok uyan varsa tek öneri sayılmaz', () => {
  const f = (id, k) => ({ id, acik_kurus: k, donem: '2026-10', beklenen_gun: null });
  assert.deepEqual(S.birlesimler([f(1, 100), f(2, 250), f(3, -50)], 200).birlesimler.map((l) => l.map((x) => x.id)), [[2, 3]]);
  assert.equal(S.birlesimler([f(1, 100), f(2, 100), f(3, 200)], 200).birlesimler.length, 2);
  assert.equal(S.birlesimler([f(1, 100)], 99).birlesimler.length, 0);
  const cok = S.birlesimler(Array.from({ length: 60 }, (_, i) => f(i + 1, 1000 + i)), 6050);
  assert.ok(cok.birlesimler.length <= 10 && cok.kesildi);
});

test('dönem kilidi, sürüm denetimi ve düzeltme geçmişi', () => {
  temizle();
  const f = fatura({ odenecek: 100, fatura_tarihi: gun(-20) });
  kilitAyarla(gun(-1));
  try {
    reddet(() => S.odemeEkle(1, null, { tutar: 5, tarih: gun(-1) }), 409, /kilitli/);
    reddet(() => S.kesintiEkle(1, null, f.id, { tur: 'icra', tutar: 5, tarih: gun(-2) }), 409);
    reddet(() => fatura({ grup: 'B', fatura_tarihi: gun(-20) }), 409);
    reddet(() => S.faturaDuzelt(1, null, f.id, { ...govde(f), odenecek: 90, surum: 1, gerekce: 'x' }), 409);
  } finally { kilitAyarla(null); }
  reddet(() => S.faturaDuzelt(1, null, f.id, { ...govde(f), odenecek: 90, surum: 1 }), 400, /gerekçe/);
  S.faturaDuzelt(1, null, f.id, { ...govde(f), odenecek: 90, surum: 1, gerekce: 'Döküm düzeltildi' });
  reddet(() => S.faturaDuzelt(1, null, f.id, { ...govde(f), odenecek: 80, surum: 1, gerekce: 'x' }), 409, /değişti/);
  const d = S.detay(1, f.id);
  assert.deepEqual(d.gecmis.at(-1).degisim, { odenecek_kurus: [10000, 9000] });
  reddet(() => S.durumDegistir(1, null, f.id, { durum: 'kapandi', surum: 2 }), 400);
  S.durumDegistir(1, null, f.id, { durum: 'kapandi', surum: 2, gerekce: 'Fark takip edilmeyecek' });
  assert.equal(R.ozet(1).acik_net_kurus, 0);
  assert.equal(R.farkRaporu(1).toplam.aciklanamayan_kurus, 9000, 'kapatılan kalan açıklanamayan olarak görünür');
});
const govde = (f) => ({ donem: f.donem, grup: f.grup, tur: f.tur, fatura_tarihi: f.fatura_tarihi, teslim_tarihi: f.teslim_tarihi });

test('metinlerde TC ve telefon tutulmaz; bozuk alanlar reddedilir', () => {
  temizle();
  const f = fatura({ notlar: 'Hasta 12345678901 aradı 0532 111 22 33' });
  assert.doesNotMatch(f.notlar, /12345678901|0532/);
  reddet(() => fatura({ grup: 'yok' }), 400);
  reddet(() => fatura({ donem: '2026-13' }), 400);
  reddet(() => fatura({ dokum_no: '<b>x</b>' }), 400);
  reddet(() => fatura({ odenecek: -5 }), 400);
  fatura({ grup: 'B', dokum_no: 'D-1' });
  reddet(() => fatura({ grup: 'C', dokum_no: 'D-1' }), 409);
});

test('SGK dönemi kapatılınca grup taslakları bir kez oluşur; ciro ve kâr değişmez', async () => {
  temizle();
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const ay = bugun.slice(0, 7);
    const muh = async () => (await admin.get(`/api/muhasebe/ozet?baslangic=${ay}-01&bitis=${bugun}`)).data;
    const satis = (await admin.post('/api/satislar', { odeme_tipi: 'sgk', sgk_recete: true, recete_no: 'SGKTASLAK1', kalemler: [{ ilac_id: 1, adet: 1 }] })).data;
    db.prepare("INSERT INTO medula_receteler (sube_id, recete_no, alim_tarihi, toplam, odenecek, katilim_payi, eczane_indirimi, satis_id) VALUES (1, 'SGKTASLAK1', ?, ?, ?, 2, 1, ?)").run(bugun, satis.toplam_tutar, satis.toplam_tutar - 3, satis.id);
    const once = await muh();
    assert.equal((await admin.post(`${U}/taslak/${ay}`)).status, 409, 'dönem açıkken taslak yok');
    const kapat = await admin.post(`/api/sgk-donem/${ay}/kapat`, { zorla: true, gerekce: 'Sentetik deneme' });
    assert.equal(kapat.status, 200, JSON.stringify(kapat.data));
    const t = await admin.post(`${U}/taslak/${ay}`);
    assert.equal(t.data.eklenen.length, 1, JSON.stringify(t.data));
    assert.equal((await admin.post(`${U}/taslak/${ay}`)).data.eklenen.length, 0, 'ikinci kez oluşmaz');
    const f = (await admin.get(`${U}/faturalar/${t.data.eklenen[0]}`)).data;
    assert.deepEqual([f.durum_kodu, f.grup, f.acik_kurus, f.odenecek_kurus], ['taslak', 'B', 0, Math.round((satis.toplam_tutar - 3) * 100)]);
    const teslim = await admin.post(`${U}/faturalar/${f.id}/durum`, { durum: 'teslim', surum: f.surum });
    assert.equal(teslim.data.durum_kodu, 'teslim');
    await admin.post(U + '/odemeler', { tutar: 1, tarih: bugun, dagitim: [{ fatura_id: f.id, tutar: 1 }] });
    const sonra = await muh();
    for (const k of ['brut_hasilat', 'net_hasilat', 'brut_kar', 'net_kar', 'satis_adedi', 'isletme_giderleri']) assert.equal(sonra[k], once[k], k);
    assert.equal(sonra.sgk_gelen_odeme, 1);
    assert.equal(sonra.sgk_alacagi, (f.odenecek_kurus - 100) / 100);
    const kasa = (await admin.get(`/api/muhasebe/kasa?baslangic=${bugun}&bitis=${bugun}`)).data[0];
    assert.equal(kasa.ciro, once.brut_hasilat, 'SGK ödemesi kasaya ve ciroya girmez');
    const kars = (await admin.get(`${U}/receteler/${ay}?grup=B`)).data;
    assert.equal(kars.medula_listesi, false);
    assert.equal(kars.fark_kurus, 0);
    db.prepare("INSERT INTO sgk_fatura_receteleri (sube_id, fatura_id, recete_no, tutar_kurus) VALUES (1, ?, 'BASKA1', 500)").run(f.id);
    const k2 = (await admin.get(`${U}/receteler/${ay}?grup=B`)).data;
    assert.deepEqual([k2.eczamda_yok.map((r) => r.recete_no), k2.medulada_yok.map((r) => r.recete_no)], [['BASKA1'], ['SGKTASLAK1']]);
  } finally { await s.kapat(); }
});

test('banka hareketinden SGK ödemesi: birden çok uyan birleşim kendiliğinden yazılmaz, geri alınca hareket bekler', async () => {
  temizle();
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const a = fatura({ odenecek: 7011.11 });
    const b = fatura({ grup: 'B', odenecek: 7011.11 });
    const h = (await admin.post('/api/banka/hesaplar', { ad: 'SGK deneme' })).data;
    const [y, m, d] = bugun.split('-');
    const yukle = (await admin.post(`/api/banka/hesaplar/${h.id}/ekstre`, { icerik: `Tarih;Açıklama;Tutar\n${d}.${m}.${y};SGK ODEMESI;7.011,11\n${d}.${m}.${y};KIRA;-5,00\n` })).data;
    assert.equal(yukle.otomatik_eslesen, 0);
    const [giris, cikis] = ['>', '<'].map((i) => db.prepare(`SELECT id FROM banka_hareketleri WHERE hesap_id = ? AND tutar ${i} 0`).get(h.id).id);
    assert.equal((await admin.get(`${U}/banka/${cikis}`)).status, 400);
    const o = (await admin.get(`${U}/banka/${giris}`)).data;
    assert.deepEqual([o.oneriler.length, o.tek_oneri], [2, false]);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM sgk_odemeleri').get().n, 0);
    const r = await admin.post(`${U}/banka/${giris}`, { dagitim: [{ fatura_id: a.id, tutar: 7011.11 }] });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal((await admin.post(`${U}/banka/${giris}`, { dagitim: [{ fatura_id: b.id, tutar: 7011.11 }] })).status, 409);
    const hareket = () => db.prepare('SELECT durum, eslesme_tip FROM banka_hareketleri WHERE id = ?').get(giris);
    assert.deepEqual({ ...hareket() }, { durum: 'eslesti', eslesme_tip: 'sgk_odeme' });
    // Eşleşme geri alınırsa ödeme durur; aynı hareketten ikinci ödeme oluşturulamaz, listeden yeniden eşleşir
    await admin.post(`/api/banka/hareketler/${giris}/geri-al`);
    assert.equal((await admin.post(`${U}/banka/${giris}`, { dagitim: [] })).status, 409);
    const aday = (await admin.get(`/api/banka/hareketler/${giris}/adaylar`)).data.find((x) => x.tip === 'sgk_odeme');
    assert.equal(aday.ref, String(r.data.id));
    assert.equal((await admin.post(`/api/banka/hareketler/${giris}/eslestir`, { tip: aday.tip, ref: aday.ref })).status, 200);
    assert.equal((await admin.post(`${U}/odemeler/${r.data.id}/geri-al`, { gerekce: 'Yanlış fatura' })).status, 200);
    assert.equal(hareket().durum, 'bekliyor');
    assert.equal(S.faturaGetir(1, a.id).kalan_kurus, 701111);
    assert.equal((await admin.get(`/api/banka/hareketler/${giris}/adaylar`)).data.some((x) => x.tip === 'sgk_odeme'), false);
  } finally { await s.kapat(); }
});

test('yetki, şube ayrımı, yinelenen istek ve çıktılar', async () => {
  temizle();
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    assert.equal((await fetch(s.base + U)).status, 401);
    for (const yol of ['', '/takvim', '/odemeler', '/cikti/alacaklar?format=csv']) assert.equal((await kasiyer.get(U + yol)).status, 403, yol);
    assert.equal((await eczaci.put(U + '/ayar', {})).status, 403);
    let ikinci = db.prepare('SELECT id FROM subeler WHERE id <> 1').get()?.id;
    ikinci ??= Number(db.prepare("INSERT INTO subeler (ad) VALUES ('İkinci')").run().lastInsertRowid);
    const yabanci = S.faturaEkle(ikinci, null, { donem: DONEM, grup: 'A', odenecek: 999, durum: 'teslim' });
    const yKesinti = S.kesintiEkle(ikinci, null, yabanci, { tur: 'icra', tutar: 1, tarih: bugun });
    const yOdeme = S.odemeEkle(ikinci, null, { tutar: 5, tarih: bugun }).id;
    assert.equal((await eczaci.get(`${U}?sube_id=${ikinci}`)).status, 404);
    assert.equal((await admin.get(`${U}?sube_id=${ikinci}`)).data.ozet.fatura_adedi, 1, 'yönetici başka şubeyi görebilir');
    for (const [m, yol] of [['get', `/faturalar/${yabanci}`], ['put', `/faturalar/${yabanci}`], ['post', `/faturalar/${yabanci}/durum`], ['post', `/faturalar/${yabanci}/kesintiler`],
      ['post', `/kesintiler/${yKesinti}/geri-al`], ['put', `/kesintiler/${yKesinti}/itiraz`], ['post', `/odemeler/${yOdeme}/geri-al`], ['post', `/odemeler/${yOdeme}/dagit`]]) {
      assert.equal((await eczaci[m](U + yol, m === 'get' ? undefined : { surum: 1 })).status, 404, yol);
    }
    const f = fatura({ odenecek: 100, dokum_no: 'D-77' });
    assert.equal((await eczaci.post(U + '/odemeler', { tutar: 10, tarih: bugun, dagitim: [{ fatura_id: yabanci, tutar: 10 }] })).status, 404);
    const istek = { tutar: 10, tarih: bugun, istek_anahtari: 'deneme-0001', dagitim: [{ fatura_id: f.id, tutar: 10 }] };
    const ilk = await eczaci.post(U + '/odemeler', istek);
    const tekrar = await eczaci.post(U + '/odemeler', istek);
    assert.deepEqual([ilk.status, tekrar.status, tekrar.data.id], [201, 200, ilk.data.id]);
    assert.equal((await eczaci.post(U + '/odemeler', { ...istek, tutar: 11 })).status, 409);
    assert.equal(ilk.data.istek_ozeti, undefined);
    const liste = (await eczaci.get(U)).data;
    assert.equal(liste.ozet.acik_net_kurus, 9000);
    for (const ad of ['alacaklar', 'kesintiler', 'fark', 'takvim']) for (const format of ['csv', 'pdf', 'xlsx']) {
      const r = await fetch(`${s.base}${U}/cikti/${ad}?format=${format}`, { headers: { Cookie: eczaci.cerez() } });
      assert.equal(r.status, 200, `${ad} ${format}`);
      if (format === 'csv' && ad === 'alacaklar') {
        const m = await r.text();
        assert.match(m, /D-77/);
        assert.doesNotMatch(m, /999/);
      } else await r.arrayBuffer();
    }
    assert.equal((await eczaci.get(U + '/cikti/constructor?format=csv')).status, 404);
    assert.equal((await eczaci.get(U + '/dokum/2026-99')).status, 400);
  } finally { await s.kapat(); }
});

test('bildirimler: geciken ödeme, yeni kesinti, yaklaşan itiraz ve kesilmemiş ek fatura; kasiyer görmez', async () => {
  temizle();
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const kodlar = async (k) => (await k.get('/api/bildirim-merkezi?taze=1')).data.ogeler.filter((o) => o.kod.startsWith('sgk_')).map((o) => o.kod).sort();
    assert.deepEqual(await kodlar(admin), []);
    const eskiAyar = S.ayarGetir(1);
    S.ayarKaydet(1, { ...eskiAyar, itiraz_gun: 10 });
    const f = fatura({ beklenen_tarih: gun(-1) });
    S.kesintiEkle(1, null, f.id, { tur: 'recete', tutar: 5, tarih: gun(-5) });
    fatura({ tur: 'ek', odenecek: 20, durum: 'taslak' });
    assert.deepEqual(await kodlar(admin), ['sgk_ek_fatura', 'sgk_itiraz_yakin', 'sgk_odeme_gecikti', 'sgk_yeni_kesinti']);
    assert.deepEqual(await kodlar(kasiyer), []);
    S.ayarKaydet(1, eskiAyar);
  } finally { await s.kapat(); }
});

test('kasada satılmış reçete Medula kaydına bağlanınca beklenen SGK ödemesinde bir kez sayılır; karar bekleyen sayılmaz', async () => {
  temizle();
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const medula = require('../server/kamu/medula');
    const donem = bugun.slice(0, 7);
    const u = (await admin.post('/api/ilaclar', { ad: 'SGK Tek Sayım Ürünü', barkod: '8690000177770', satis_fiyati: 100, alis_fiyati: 50, stok: 10 })).data;
    const sat = async (no, adet) => {
      const r = await admin.post('/api/satislar', { kalemler: [{ ilac_id: u.id, adet }], odeme_tipi: 'sgk', sgk_recete: true, recete_no: no });
      assert.equal(r.status, 201, JSON.stringify(r.data));
      return r.data.id;
    };
    const recete = (no, adet) => ({ recete_no: no, alim_tarihi: bugun, recete_tarihi: bugun, recete_turu: 'beyaz', kapsam_turu: null, toplam: adet * 100, odenecek: adet * 80, katilim_payi: adet * 15,
      eczane_indirimi: adet * 5, majistral: 0, karekodlar: [], ilaclar: [{ barkod: u.barkod, ad: u.ad, adet, tutar: adet * 100 }] });
    db.exec('DELETE FROM sgk_donemleri'); // önceki test bu ayı kapattı
    const once = R.dokum(1, donem).toplam.beklenen_kurus;
    const satisId = await sat('TEKSAY1', 2);
    await sat('TEKSAY2', 1);
    assert.equal(R.dokum(1, donem).toplam.beklenen_kurus, once, 'yalnız kasa satışı beklenen ödeme değildir');
    const r = medula.aktar(1, null, { receteler: [recete('TEKSAY1', 2), recete('TEKSAY2', 3)], silinen: [] });
    assert.deepEqual([r.baglanan, r.aktarilan, r.karar_bekleyen.length], [[{ recete_no: 'TEKSAY1', satis_id: satisId }], 0, 1]);
    const d = (await admin.get(`${U}/dokum/${donem}`)).data;
    assert.equal(d.toplam.beklenen_kurus - once, 16000);
    const l = (await admin.get(`${U}/receteler/${donem}`)).data.receteler;
    assert.deepEqual(l.filter((x) => x.recete_no.startsWith('TEKSAY')).map((x) => [x.recete_no, x.satis_id, x.dahil, x.brut_kurus, x.odenecek_kurus]), [['TEKSAY1', satisId, true, 20000, 16000]]);
    assert.equal(medula.aktar(1, null, { receteler: [recete('TEKSAY1', 2)], silinen: [] }).atlanan, 1);
    assert.equal(R.dokum(1, donem).toplam.beklenen_kurus - once, 16000);
  } finally { await s.kapat(); }
});
