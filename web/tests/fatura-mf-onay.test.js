// Fotoğrafta okunamayan mal fazlası (MF) stoğa sessizce 0 girmez: PC, telefon ve doğrudan istek aynı maddeyi işaretletir.
// Koli çarpanı yalnız yazıldığı belgede ve satırda geçer; eski görüntü klasörü yeni faturaya karışmaz. Yalnızca sentetik veri.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');
const { mfBelirsizSatirlar, mfUyarilariniTasi, kontrolListesi } = require('../server/faturaKontrol');

let s, e, sayac = 0, gun = 0;
test.before(async () => { s = await sunucuBaslat(); e = await girisliIstemci(s.base, 'eczaci'); });
test.after(() => s.kapat());

const ekle = (sql, ...p) => Number(db.prepare(sql).run(...p).lastInsertRowid);
const barkod = (n) => { const g = `96${String(n).padStart(10, '0')}`; return g + (10 - [...g].reduce((t, r, i) => t + r * (i % 2 ? 3 : 1), 0) % 10) % 10; };
const urun = () => { const n = ++sayac; const u = { ad: `SENTETIK URUN ${n} KREM`, barkod: barkod(n) }; u.id = ekle('INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES (?, ?, 0, 200)', u.ad, u.barkod); return u; };
const stok = (u) => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(u.id)?.stok || 0;
const VKN = '1234567890';
ekle("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('ORNEK ECZA DEPOSU', ?)", VKN);
const jpeg = () => {
  const [g, y, n] = [1240, 1700, ++sayac];
  const sof = Buffer.from([0xff, 0xc0, 0, 11, 8, 0, 0, 0, 0, 1, 1, 0x11, 0]);
  sof.writeUInt16BE(y, 5); sof.writeUInt16BE(g, 7);
  return 'data:image/jpeg;base64,' + Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 1, n % 200]), sof, Buffer.alloc(100, n % 200), Buffer.from([0xff, 0xd9])]).toString('base64');
};
// mfler: satır başına belgede okunan MF metni ("?" okunamadı)
async function fotograf(mfler, urunler = mfler.map(urun), ek = {}) {
  const kurus = (n) => n.toFixed(2).replace('.', ',');
  const n = mfler.length;
  const r = await e.post('/api/faturalar', {
    okuma: 'yerel', sayfalar: [jpeg()],
    ocr_metin: ['ORNEK ECZA DEPOSU', `VKN: ${VKN}`, `Fatura No: SMF2026${String(++sayac).padStart(9, '0')}`, `Fatura Tarihi: ${yerelGun(-(++gun)).split('-').reverse().join('.')}`,
      'Sıra Ürün Adı Barkod Miktar MF Birim Birim Fiyat İsk % KDV % KDV Tutarı Tutar',
      ...mfler.map((m, i) => `${i + 1} ${urunler[i].ad} ${urunler[i].barkod} 10 ${m} KUTU 10,00 %0 %10 10,00 100,00`),
      `KDV Matrahı ${kurus(100 * n)} TL`, `Hesaplanan KDV ${kurus(10 * n)} TL`, `Ödenecek Tutar ${kurus(110 * n)} TL`].join('\n'), ...ek
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return { id: r.data.id, yanit: r.data, urunler };
}
const oku = async (id) => (await e.get(`/api/faturalar/${id}`)).data;
const onayla = (id, kontrol_onay = [], ek = {}) => e.put(`/api/faturalar/${id}`, { onayla: true, kontrol_onay, ...ek });
const isaretler = (f) => f.kalemler.map((k) => k.mf_belirsiz === true);
const tumu = async (id, mf = true) => (await onayla(id)).data.eksik?.filter((k) => mf || k !== 'mf') || [];

test('fotoğrafta okunamayan MF: onay, onay + stok, toplu onay ve kendiliğinden stok işaret ister', async () => {
  const f = await fotograf(['?', '2']);
  const once = await oku(f.id);
  assert.deepEqual([once.durum, once.kalemler.map((k) => k.mf)], ['kontrol', [null, 2]]);
  assert.deepEqual(isaretler(once), [true, false]);
  assert.deepEqual(once.kalemler[0].uyari_bayraklari.filter((b) => b.kod === 'mf_belirsiz').length, 1);
  for (const ek of [{}, { otomatik_stok: true }, { onay_kaynagi: 'toplu' }]) {
    const r = await onayla(f.id, [], ek);
    assert.equal(r.status, 409, JSON.stringify(ek));
    assert.deepEqual(r.data.eksik, ['mf'], 'başka eksik yok: önceden bu fatura sessizce onaylanıyordu');
    assert.ok(r.data.maddeler.find((m) => m.kod === 'mf').detay[0].startsWith(`1. satır (${f.urunler[0].ad})`));
  }
  assert.deepEqual(f.urunler.map(stok), [0, 0]);
  // İşaretlenince onaylanır; satır artık soru göstermez ama Mal Kabul yine uyarır
  const r = await onayla(f.id, ['mf']);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(isaretler(await oku(f.id)), [false, false]);
  const oniz = (await e.get(`/api/faturalar/${f.id}/mal-kabul-onizleme`)).data;
  assert.deepEqual(oniz.satirlar.map((x) => x.mf_belirsiz === true), [true, false]);
});

test('kendiliğinden stok girişi okunamayan MF\'de durur; okunan MF\'de girer', async () => {
  const kotu = await fotograf(['?'], undefined, { otomatik_stok: true });
  assert.ok(!kotu.yanit.stok_adedi);
  assert.equal(stok(kotu.urunler[0]), 0);
  const iyi = await fotograf(['2'], undefined, { otomatik_stok: true });
  assert.equal(iyi.yanit.stok_adedi, 12, iyi.yanit.stok_bekleme_nedeni);
});

test('MF yazılınca madde kapanır; ara kayıtta ad, sıra ve aynı adlı satır şüpheyi kaybettirmez', async () => {
  const u = urun();
  const f = await fotograf(['?', '1', '?'], [u, u, urun()]);
  const kaydet = async (degis) => {
    const x = await oku(f.id);
    const r = await e.put(`/api/faturalar/${f.id}`, { kalemler: degis(x.kalemler) });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return oku(f.id);
  };
  let x = await kaydet((k) => k);
  assert.deepEqual(isaretler(x), [true, false, true]);
  x = await kaydet(([a, b, c]) => [c, b, { ...a, urun_adi: 'SENTETİK YENİ AD' }]);
  assert.deepEqual(x.kalemler.map((k) => [k.urun_adi, k.mf_belirsiz === true]), [[f.urunler[2].ad, true], [u.ad, false], ['SENTETİK YENİ AD', true]]);
  assert.ok((await onayla(f.id)).data.eksik.includes('mf'));
  x = await kaydet((k) => [{ ...k[0], mf: 3 }, k[1], k[2]]);
  assert.deepEqual(isaretler(x), [false, false, true]);
  // Açıkça yazılan 0 da cevaptır
  x = await kaydet((k) => [k[0], k[1], { ...k[2], mf: 0 }]);
  assert.deepEqual(isaretler(x), [false, false, false]);
  assert.ok(!(await tumu(f.id)).includes('mf'));
});

test('onaydan sonra ürün bağı değişirse şüphe geri gelir', async () => {
  const f = await fotograf(['?']);
  assert.equal((await onayla(f.id, ['mf'])).status, 200);
  db.prepare('UPDATE ilaclar SET barkod = NULL WHERE id = ?').run(f.urunler[0].id);
  const r = await e.put(`/api/faturalar/${f.id}/kalem/1/ilac`, { ilac_id: urun().id });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const x = await oku(f.id);
  assert.equal(x.durum, 'kontrol');
  assert.deepEqual(isaretler(x), [true]);
  assert.ok((await onayla(f.id)).data.eksik.includes('mf'));
});

test('eski kayıtlı uyarı biçimleri: tek satır, toplu, kesilmiş toplu ve XML notu', () => {
  const satirlar = (n) => Array.from({ length: n }, (_, i) => ({ id: i + 1, sira: i + 1, urun_adi: `ÜRÜN ${i + 1}; (30 G)`, mf: null }));
  const k = satirlar(8);
  const tek = (i, alan) => `${i}. satır (ÜRÜN ${i}; (30 G)): ${alan}`;
  assert.deepEqual(mfBelirsizSatirlar([tek(2, 'mal fazlası kesin okunamadı; boş bırakıldı, belgeye bakıp elle girin.')], k), [1]);
  assert.deepEqual(mfBelirsizSatirlar([tek(3, 'miktar, mal fazlası kesin okunamadı; boş bırakıldı, belgeye bakıp elle girin.')], k), [2]);
  assert.deepEqual(mfBelirsizSatirlar([tek(4, 'MF belirsiz; mal fazlasını elle girin.')], k), [3]);
  assert.deepEqual(mfBelirsizSatirlar([tek(4, 'miktar kesin okunamadı; boş bırakıldı, belgeye bakıp elle girin.'), 'Fotoğrafın çözünürlüğü düşük'], k), []);
  const toplu = `6 satırda kesin okunamayan alan boş bırakıldı: ${[1, 2, 3, 4, 5, 6].map((i) => tek(i, i % 2 ? 'mal fazlası' : 'miktar')).join('; ')}`;
  assert.deepEqual(mfBelirsizSatirlar(JSON.stringify([toplu]), k), [0, 2, 4]);
  const cok = satirlar(60);
  const kesik = `60 satırda kesin okunamayan alan boş bırakıldı: ${cok.map((x) => tek(x.sira, 'mal fazlası')).join('; ')}`.slice(0, 900);
  assert.equal(mfBelirsizSatirlar([kesik], cok).length, 60, 'kesilen uyarının devamı da sorulur');
  assert.deepEqual(mfUyarilariniTasi([tek(2, 'mal fazlası kesin okunamadı; boş bırakıldı')], k, [k[1], k[0]]).length, 1);
  assert.ok(kontrolListesi({ id: 0, sube_id: 1, para_birimi: 'TRY', uyarilar: [toplu] }, k).some((m) => m.kod === 'mf' && m.sorun && m.detay.length === 3));
});

const KOLI_FIYAT = 100;
function koliFatura(urunler) {
  const id = ekle(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, odeme_sekli, para_birimi, kdv_haric, kdv, toplam)
    VALUES (1, 'elle', 'onaylandi', 'ORNEK ECZA DEPOSU', ?, ?, ?, 'vadeli', 'TRY', ?, ?, ?)`, VKN, `KMF-${++sayac}`, yerelGun(-1), KOLI_FIYAT * urunler.length, 10 * urunler.length, 110 * urunler.length);
  return { id, satirlar: urunler.map((u, i) => ({ u, kalem: ekle(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, mf, birim, birim_fiyat, tutar, kdv_orani, kdv_tutari, ilac_id)
    VALUES (?, ?, ?, 1, 0, 'KOLİ', 100, 100, 10, 10, ?)`, id, i + 1, u.ad, u.id) })) };
}
const carpan = (f, i, kutu_adedi) => e.put('/api/mal-kabul/koli-carpani', { ilac_id: f.satirlar[i].u.id, fatura_id: f.id, fatura_kalem_id: f.satirlar[i].kalem, kutu_adedi });
const kabul = async (f, i, adet) => {
  const r = await e.post('/api/mal-kabul', { fatura_id: f.id, faturasiz_kabul_onay: true, kalemler: [{ ilac_id: f.satirlar[i].u.id, fatura_kalem_id: f.satirlar[i].kalem, koli_carpani: adet, adet, mf: 0, alis_fiyati: 5 }] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.id;
};
const kayitli = (u) => db.prepare('SELECT kutu_adedi AS n FROM urun_koli_carpanlari WHERE ilac_id = ?').get(u.id)?.n ?? null;

test('kısmi teslim: alınmamış satırın çarpanı beklemede kalır, alınmış satır 409 alır, geri alma doğru değere döner', async () => {
  const [a, b] = [urun(), urun()];
  const [f, baska] = [koliFatura([a, b]), koliFatura([a, b])];
  assert.equal((await carpan(f, 0, 12)).status, 200);
  const k1 = await kabul(f, 0, 12);
  assert.equal(kayitli(a), 12);
  assert.equal((await carpan(f, 1, 24)).status, 200);
  assert.equal(kayitli(b), null, 'stoğa alınmayan satırın çarpanı kalıcı yazılmaz');
  const oniz = (await e.get(`/api/faturalar/${baska.id}/mal-kabul-onizleme`)).data;
  assert.deepEqual(oniz.satirlar.map((x) => x.koli.kutu_adedi), [12, null]);
  for (const n of [6, null]) {
    const r = await carpan(f, 0, n);
    assert.deepEqual([r.status, r.data.kod], [409, 'koli_satiri_kilitli']);
  }
  assert.equal(kayitli(a), 12);
  const k2 = await kabul(f, 1, 24);
  assert.equal(kayitli(b), 24);
  assert.equal((await e.post(`/api/mal-kabul/${k2}/geri-al`, { neden: 'Yanlış koli' })).status, 200);
  assert.deepEqual([kayitli(a), kayitli(b)], [12, null]);
  assert.equal((await e.post(`/api/mal-kabul/${k1}/geri-al`, { neden: 'Yanlış koli' })).status, 200);
  assert.equal(kayitli(a), null);
  assert.equal((await carpan(f, 0, 6)).status, 200, 'geri alınınca satır yeniden düzeltilebilir');
});

test('arşivde olmayan e-Fatura dosyasında yazılan çarpan başka belgeyi doldurmaz', async () => {
  const u = urun();
  const { onizlemeyiCevir } = require('../server/koliCarpani');
  const bak = (fatura_no, ettn) => {
    const x = { ilac_id: u.id, birim: 'KOLİ', adet: 1, mf: 0 };
    onizlemeyiCevir(x, { subeId: 1, fatura: { id: null, tedarikci_vkn: VKN, tedarikci_ad: 'ORNEK ECZA DEPOSU', fatura_no, ettn } });
    return x.koli.kutu_adedi;
  };
  const yaz = (fatura_no, kutu_adedi, ettn) => e.put('/api/mal-kabul/koli-carpani', { ilac_id: u.id, birim: 'KOLİ', kutu_adedi, tedarikci_vkn: VKN, tedarikci_ad: 'ORNEK ECZA DEPOSU', fatura_no, ettn });
  assert.equal((await yaz('XML-1', 144)).status, 200);
  assert.deepEqual([bak('XML-1'), bak('xml-1 '), bak('XML-2'), bak(null, 'E-1')], [144, 144, null, null]);
  assert.equal((await yaz('XML-2', 12)).status, 200);
  assert.deepEqual([bak('XML-1'), bak('XML-2')], [144, 12]);
  assert.equal((await yaz(null, 6, 'e-1')).status, 200);
  assert.deepEqual([bak(null, 'E-1'), bak('XML-3', 'E-1')], [6, null]);
  assert.equal((await yaz({ a: 1 }, 12)).status, 400);
  // Stoğa alınınca yalnız o belgenin çarpanı hatırlanır
  const r = await e.post('/api/mal-kabul', { fatura_no: 'XML-2', tedarikci_vkn: VKN, tedarikci_ad: 'ORNEK ECZA DEPOSU', faturasiz_kabul_onay: true, mukerrer_onay: true,
    tedarikci_id: db.prepare('SELECT id FROM tedarikciler WHERE vergi_no = ?').get(VKN).id, kalemler: [{ ilac_id: u.id, adet: 12, mf: 0, alis_fiyati: 5 }] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(kayitli(u), 12);
});

test('aynı numarada kalan eski görüntü klasörü yeni faturaya karışmaz ve silinmez', async (t) => {
  const kok = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-eski-klasor-'));
  const onceki = process.env.ECZAM_FATURA_KLASORU;
  process.env.ECZAM_FATURA_KLASORU = kok;
  t.after(() => {
    if (onceki === undefined) delete process.env.ECZAM_FATURA_KLASORU; else process.env.ECZAM_FATURA_KLASORU = onceki;
    fs.rmSync(kok, { recursive: true, force: true });
  });
  const yeniId = db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'faturalar'").get().seq + 1;
  fs.mkdirSync(path.join(kok, String(yeniId)));
  for (const n of [1, 2]) fs.writeFileSync(path.join(kok, String(yeniId), `${n}.jpg`), 'eski sayfa');
  const f = await fotograf(['1']);
  assert.equal(f.id, yeniId);
  assert.equal((await oku(f.id)).sayfa_sayisi, 1);
  assert.deepEqual(fs.readdirSync(path.join(kok, String(yeniId))), ['1.jpg']);
  const eski = fs.readdirSync(kok).filter((ad) => ad.startsWith(`${yeniId}.eski-`));
  assert.equal(eski.length, 1);
  assert.deepEqual(fs.readdirSync(path.join(kok, eski[0])), ['1.jpg', '2.jpg']);
});

test('miktarı boş, mal fazlası dolu ücretli satır stoğa girmez; miktar yazılınca girer', async () => {
  const f = await fotograf(['2'], undefined, { otomatik_stok: false });
  db.prepare('UPDATE fatura_kalemleri SET miktar = NULL WHERE fatura_id = ?').run(f.id);
  const r = await onayla(f.id, ['mf'], { otomatik_stok: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(r.data.stok_bekleme_nedeni, /miktarını/);
  const { satirlar: [k] } = (await e.get(`/api/faturalar/${f.id}/mal-kabul-onizleme`)).data;
  const al = (adet) => e.post('/api/mal-kabul', { fatura_id: f.id, faturasiz_kabul_onay: true, kalemler: [{ ilac_id: f.urunler[0].id, fatura_kalem_id: k.fatura_kalem_id, adet, mf: 2, alis_fiyati: 11 }] });
  const ret = await al(0);
  assert.deepEqual([ret.status, ret.data.kod, stok(f.urunler[0])], [409, 'fatura_miktari_bos', 0]);
  db.prepare('UPDATE fatura_kalemleri SET miktar = 10 WHERE fatura_id = ?').run(f.id);
  const tamam = await al(10);
  assert.equal(tamam.status, 201, JSON.stringify(tamam.data));
  assert.equal(stok(f.urunler[0]), 12);
});
