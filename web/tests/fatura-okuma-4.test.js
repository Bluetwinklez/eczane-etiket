// Küsuratlı adet, eksik okunan fatura numarası, KDV dahil belge uyarısı, kilitli dönemde elle fatura ve koli çarpanının
// yalnız kaydedilen stok girişiyle hatırlanması. Yalnızca sentetik veri.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db, ayarYaz } = require('../server/db');
const { yerelGun } = require('../server/zaman');
const { metindenFaturaCoz } = require('../server/faturaMetinCoz');
const { kontrolEt } = require('../server/faturaOku');
const { kontrolListesi } = require('../server/faturaKontrol');

let s, e, sayac = 0;
test.before(async () => { s = await sunucuBaslat(); e = await girisliIstemci(s.base, 'eczaci'); });
test.after(() => s.kapat());

const belge = (no, satirlar, tur = 'e-FATURA') => `SENTETİK DEPO A ECZA DEPOSU A.Ş. ${tur}
Fatura No: ${no}
Vergi Dairesi: Ostim VKN: 1234567890 Fatura Tarihi: 18.12.2026
Sıra Ürün Adı Barkod Miktar MF Birim Birim Fiyat İsk % KDV % KDV Tutarı Tutar
${satirlar.join('\n')}`;
const SATIR = '1 SENT PAROL 500 MG 20 TABLET 8690000001101 17 KUTU 42,50 %0 %10 72,25 722,50';

test('küsuratlı kutu, adet ya da koli miktar sayılmaz: boş kalır ve uyarılır; tam sayı aynen okunur', () => {
  for (const birim of ['KUTU', 'ADET', 'KOLİ', 'PAKET']) {
    const r = metindenFaturaCoz(belge('SNT2026000000806', [SATIR, `2 SENT AUGMENTIN 1000 MG 14 TB 8690000001118 185,75 ${birim} 20,00 %0 %10 371,50 3.715,00`]), null);
    const [a, b] = r.kalemler;
    assert.deepEqual([a.miktar, b.miktar], [17, null], birim);
    assert.ok(r.kaynak.uyarilar.some((u) => /^2\. satır .*miktar kesin okunamadı/.test(u)), JSON.stringify(r.kaynak.uyarilar));
    assert.ok(!r.kaynak.uyarilar.some((u) => u.startsWith('1. satır')));
  }
});

test('eksik okunan e-Fatura numarası silinmeden işaretlenir; tam numara ve kâğıt faturanın kısa numarası işaretlenmez', () => {
  const uyari = (no, tur) => {
    const r = metindenFaturaCoz(belge(no, [SATIR], tur), null);
    assert.equal(r.baslik.fatura_no, no);
    return r.kaynak.uyarilar.some((u) => u.startsWith('Fatura numarası eksik okunmuş olabilir'));
  };
  for (const no of ['SNT20', 'SNT2026', 'SNT202600']) assert.equal(uyari(no), true, no);
  for (const no of ['SNT2026000000806', 'A-1234', 'AB123456', '004521']) assert.equal(uyari(no), false, no);
  for (const no of ['A-1234', 'ABC2024001', '123456']) assert.equal(uyari(no, 'FATURA'), false, no);
});

test('KDV dahil görünen belgede uyarı bunu söyler, değerler değişmez; sıradan toplam farkında söylenmez', () => {
  const kalemler = [
    { sira: 1, urun_adi: 'SENT A', miktar: 3, mf: 0, birim: 'KUTU', birim_fiyat: 40, iskonto_orani: 0, kdv_orani: 20, kdv_tutari: 20, tutar: 119.99 },
    { sira: 2, urun_adi: 'SENT B', miktar: 7, mf: 0, birim: 'KUTU', birim_fiyat: 21.99, iskonto_orani: 0, kdv_orani: 10, kdv_tutari: 13.99, tutar: 153.92 }
  ];
  const baslik = { belge_tipi: 'alis', para_birimi: 'TRY', tarih: '2026-12-18', mal_hizmet_toplam: 239.92, kdv_haric: 239.92, iskonto: 0, kdv: 33.99, toplam: 273.91 };
  const once = structuredClone({ baslik, kalemler });
  const dahil = kontrolEt({ baslik, kalemler });
  assert.match(dahil[0], /toplamından .* farklı\. .*fiyatlar KDV dahil olabilir\.$/);
  assert.deepEqual({ baslik, kalemler }, once);
  const madde = (b, k) => kontrolListesi({ ...b, id: null, sube_id: 1 }, k).find((m) => m.kod === 'toplam');
  assert.equal(madde(baslik, kalemler).sorun_baslik, 'Satır toplamları fatura toplamını tutmuyor; fiyatlar KDV dahil olabilir');

  const baska = { ...baslik, mal_hizmet_toplam: 500, kdv_haric: 500, toplam: 533.99 };
  assert.match(kontrolEt({ baslik: baska, kalemler })[0], /farklı/);
  assert.doesNotMatch(kontrolEt({ baslik: baska, kalemler }).join(' '), /KDV dahil olabilir/);
  assert.equal(madde(baska, kalemler).sorun_baslik, 'Satır toplamları fatura toplamını tutmuyor');
});

test('kilitli dönem tarihli elle fatura açılmaz; açık dönem ve tarihsiz fatura açılır, kilit nedeni ayrıntıda gelir', async () => {
  const kilit = yerelGun(-10);
  ayarYaz('donem_kilidi', kilit);
  try {
    const say = () => db.prepare('SELECT COUNT(*) AS n FROM faturalar').get().n;
    const once = say();
    const red = await e.post('/api/faturalar/elle', { tedarikci_ad: 'Sentetik Depo', fatura_no: 'KLT-1', tarih: kilit, toplam: 10 });
    assert.equal(red.status, 409, JSON.stringify(red.data));
    assert.match(red.data.error, /dönem kilitli/);
    assert.equal(say(), once);
    assert.equal((await e.post('/api/faturalar/elle', {})).status, 201);
    const acik = await e.post('/api/faturalar/elle', { tedarikci_ad: 'Sentetik Depo', fatura_no: 'KLT-2', tarih: yerelGun(-9), toplam: 10 });
    assert.equal(acik.status, 201);
    assert.equal((await e.get(`/api/faturalar/${acik.data.id}`)).data.donem_kilidi, null);
    // Fotoğraf ya da XML ile gelmiş kilitli tarihli taslak (iade dahil) saklanır ve nedenini söyler
    db.prepare("UPDATE faturalar SET tarih = ?, kaynak = 'xml', belge_tipi = 'iade' WHERE id = ?").run(kilit, acik.data.id);
    assert.equal((await e.get(`/api/faturalar/${acik.data.id}`)).data.donem_kilidi, `Dönem kilitli (${kilit.split('-').reverse().join('.')}): bu fatura işlenemez.`);
  } finally { ayarYaz('donem_kilidi', ''); }
});

const ekle = (sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
const depo = () => { const n = ++sayac; return { vkn: String(7200000000 + n), id: ekle('INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES (?, ?)', `Sentetik Koli Depo ${n}`, String(7200000000 + n)) }; };
const urun = () => ekle('INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES (?, ?, 5, 200)', `SENTETİK KOLİ ${++sayac}`, `97${String(sayac).padStart(11, '0')}`);
function fatura(ted, ilac) {
  const no = `KOL-${++sayac}`;
  const id = ekle(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, odeme_sekli, para_birimi, kdv_haric, kdv, toplam)
    VALUES (1, 'elle', 'onaylandi', 'Sentetik Koli Depo', ?, ?, ?, 'vadeli', 'TRY', 100, 10, 110)`, ted.vkn, no, yerelGun(-1));
  const kalem = ekle(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, mf, birim, birim_fiyat, tutar, kdv_orani, kdv_tutari, ilac_id)
    VALUES (?, 1, 'Satır', 1, 0, 'KOLİ', 100, 100, 10, 10, ?)`, id, ilac);
  return { id, kalem, ilac };
}
const yaz = (f, kutu_adedi) => e.put('/api/mal-kabul/koli-carpani', { ilac_id: f.ilac, fatura_id: f.id, fatura_kalem_id: f.kalem, kutu_adedi });
const kabul = async (f, adet) => {
  const r = await e.post('/api/mal-kabul', { fatura_id: f.id, kalemler: [{ ilac_id: f.ilac, fatura_kalem_id: f.kalem, koli_carpani: adet, adet, mf: 0, alis_fiyati: 5 }] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data;
};
const geriAl = async (k) => { const r = await e.post(`/api/mal-kabul/${k.id}/geri-al`, { neden: 'Yanlış koli adedi' }); assert.equal(r.status, 200, JSON.stringify(r.data)); };
const kayitli = (ilac) => db.prepare('SELECT kutu_adedi AS n FROM urun_koli_carpanlari WHERE ilac_id = ?').get(ilac)?.n ?? null;
const otomatik = (f) => {
  const { otomatikStogaAl } = require('../server/faturaOtomatikStok');
  db.exec('BEGIN IMMEDIATE');
  const r = otomatikStogaAl(f.id, 1, db.prepare("SELECT id FROM kullanicilar WHERE kullanici_adi = 'eczaci'").get().id, true);
  db.exec('COMMIT');
  return r;
};

test('koli çarpanı stok girişi kaydedilmeden hatırlanmaz ve başka faturayı etkilemez', async () => {
  const [a, ted] = [urun(), depo()];
  const [f1, f2] = [fatura(ted, a), fatura(ted, a)];
  assert.equal((await yaz(f1, 12)).status, 200);
  assert.equal(kayitli(a), null);
  const satir = async (f) => (await e.get(`/api/faturalar/${f.id}/mal-kabul-onizleme`)).data.satirlar[0].koli;
  assert.deepEqual([(await satir(f1)).kutu_adedi, (await satir(f1)).onceki_kayittan, (await satir(f2)).kutu_adedi], [12, false, null]);
  assert.match(otomatik(f2).stok_bekleme_nedeni, /kaç kutu/);
  await kabul(f1, 12);
  assert.equal(kayitli(a), 12);
  assert.deepEqual([(await satir(f2)).kutu_adedi, (await satir(f2)).onceki_kayittan], [12, true]);
});

test('hatırlanan çarpanla giren satır bunu gösterir; elle yazılan satır göstermez', async () => {
  const [a, ted] = [urun(), depo()];
  const [f1, f2] = [fatura(ted, a), fatura(ted, a)];
  const koli = async (f) => (await e.get(`/api/faturalar/${f.id}`)).data.kalemler[0].koli;
  await yaz(f1, 6);
  await kabul(f1, 6);
  assert.deepEqual(await koli(f1), { tur: 'koli', kutu_adedi: 6, onceki_kayittan: false });
  assert.deepEqual(await koli(f2), { tur: 'koli', kutu_adedi: 6, onceki_kayittan: true });
  assert.equal(otomatik(f2).stok_adedi, 6);
  assert.deepEqual(await koli(f2), { tur: 'koli', kutu_adedi: 6, onceki_kayittan: true });
});

test('stok girişi geri alınınca onun getirdiği çarpan silinir, değiştirdiği çarpan eski hâline döner', async () => {
  const [a, ted] = [urun(), depo()];
  const [f1, f2, f3] = [fatura(ted, a), fatura(ted, a), fatura(ted, a)];
  await yaz(f1, 144);
  await geriAl(await kabul(f1, 144));
  assert.equal(kayitli(a), null, 'yanlış çarpan geri almadan sonra kalmaz');
  assert.match(otomatik(f2).stok_bekleme_nedeni, /kaç kutu/);

  await yaz(f1, 12);
  const k1 = await kabul(f1, 12);
  await yaz(f2, 24);
  assert.equal(kayitli(a), 12);
  const k2 = await kabul(f2, 24);
  assert.equal(kayitli(a), 24);
  const k3 = otomatik(f3);
  assert.equal(k3.stok_adedi, 24);
  await geriAl(k2);
  assert.equal(kayitli(a), 12);
  await geriAl(k1);
  assert.equal(kayitli(a), null);
});

test('zincirde önce eski giriş geri alınırsa sonraki girişin çarpanı durur, o da geri alınınca silinir', async () => {
  const [a, ted] = [urun(), depo()];
  const [f1, f2] = [fatura(ted, a), fatura(ted, a)];
  await yaz(f1, 10);
  const k1 = await kabul(f1, 10);
  await yaz(f2, 20);
  const k2 = await kabul(f2, 20);
  await geriAl(k1);
  assert.equal(kayitli(a), 20);
  await geriAl(k2);
  assert.equal(kayitli(a), null);
});

test('faturaya bağlama çarpanı kalıcı yapar, bağlantı geri alınınca kaldırır', async () => {
  const [a, ted] = [urun(), depo()];
  const f = fatura(ted, a);
  const k = await e.post('/api/mal-kabul', { tedarikci_id: ted.id, kalemler: [{ ilac_id: a, adet: 12, alis_fiyati: 9 }] });
  assert.equal(k.status, 201, JSON.stringify(k.data));
  await yaz(f, 12);
  assert.equal(kayitli(a), null);
  const b = await e.post(`/api/mal-kabul/${k.data.id}/faturaya-bagla`, { fatura_id: f.id });
  assert.equal(b.status, 200, JSON.stringify(b.data));
  assert.equal(kayitli(a), 12);
  await geriAl(k.data);
  assert.equal(kayitli(a), null);
});
