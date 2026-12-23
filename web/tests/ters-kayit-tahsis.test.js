// Ters kayıt (stok girişi geri alma / ters işlem) yalnızca kendi borcunu kapatır; başka faturaları ödenmiş göstermez.
// Yalnızca sentetik veri.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');
const OS = require('../server/odemeSekli');
const { tahsisGorunumu } = require('../server/odemeTahsis');
const { cariHareketleri, acikCariFaturalari } = require('../server/cariDonem');

let sayac = 0;
const ilac = () => db.prepare('SELECT id FROM ilaclar ORDER BY id LIMIT 1').get().id;

function faturaKur(firma, toplam, vade, odemeSekli = 'vadeli') {
  sayac += 1;
  const no = `TK-${process.pid}-${sayac}`;
  const tarih = OS.gunEkle(yerelGun(), -30);
  const id = Number(db.prepare(`INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, vade_tarihi, toplam,
      belge_tipi, belge_turu, para_birimi, odeme_sekli) VALUES (1, 'elle', 'onaylandi', ?, ?, ?, ?, ?, 'alis', 'alis', 'TRY', ?)`)
    .run(firma, no, tarih, vade, toplam, odemeSekli).lastInsertRowid);
  const kalem = Number(db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, mf, birim_fiyat, kdv_orani, kdv_tutari, tutar, ilac_id)
    VALUES (?, 1, 'Sentetik ürün', 1, 0, ?, 0, 0, ?, ?)`).run(id, toplam, toplam, ilac()).lastInsertRowid);
  return { id, no, tarih, vade, toplam, kalem };
}

async function kur(t, firmaAdi) {
  const s = await sunucuBaslat();
  t.after(s.kapat);
  const e = await girisliIstemci(s.base, 'admin');
  const ted = (await e.post('/api/tedarikciler', { firma_adi: firmaAdi })).data;
  const stogaAl = async (f) => {
    const r = await e.post('/api/mal-kabul', { tedarikci_id: ted.id, fatura_id: f.id, fatura_no: f.no, fatura_tarihi: f.tarih,
      vade_tarihi: f.vade, alis_dususu_onay: true, kalemler: [{ ilac_id: ilac(), adet: 1, alis_fiyati: f.toplam, fatura_kalem_id: f.kalem }] });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    return r.data.id;
  };
  const cari = async () => (await e.get(`/api/tedarikciler/${ted.id}/cari`)).data;
  const takvim = async () => (await e.get('/api/faturalar/odeme-takvimi')).data;
  const suzgec = async (d) => (await e.get('/api/faturalar?odeme_durumu=' + d)).data.map((x) => x.id);
  return { s, e, ted, stogaAl, cari, takvim, suzgec };
}

// Takvimdeki kayıtlar: [fatura kimliği, kalan kuruş]; tedarikçinin cari kayıtları ve verilen faturalar
function takvimKayitlari(tk, tedId, faturaIdleri = []) {
  const harita = (liste) => liste.filter((k) => k.tedarikci_id === tedId || faturaIdleri.includes(k.fatura_id))
    .map((k) => [k.fatura_id, k.kalan_kurus]);
  return {
    gecikmis: harita(tk.gecikmis.kayitlar),
    buHafta: harita(tk.haftalar[0].kayitlar),
    tumu: harita([...tk.gecikmis.kayitlar, ...tk.haftalar.flatMap((h) => h.kayitlar)])
  };
}

test('stok girişi geri alınınca yalnızca o borç kapanır; gecikmiş ve bu haftaki borçlar açık kalır, yeniden stoğa alma tek borç açar', async (t) => {
  const { e, ted, stogaAl, cari, takvim, suzgec } = await kur(t, 'Ters Kayıt Deposu');
  const bugun = yerelGun();
  const gec = faturaKur(ted.firma_adi, 55, OS.gunEkle(bugun, -5));
  const hafta = faturaKur(ted.firma_adi, 220, bugun);
  const a = faturaKur(ted.firma_adi, 878.24, OS.gunEkle(bugun, 10));
  await stogaAl(gec);
  await stogaAl(hafta);
  await stogaAl(a);

  const durumKontrol = async (beklenenA) => {
    const c = await cari();
    const acik = new Map(c.acik_faturalar.map((f) => [f.belge_no, [f.kalan, f.odeme_durumu]]));
    assert.deepEqual(acik.get(gec.no), [55, 'odenmedi']);
    assert.deepEqual(acik.get(hafta.no), [220, 'odenmedi']);
    assert.deepEqual(acik.get(a.no), beklenenA ? [878.24, 'odenmedi'] : undefined);
    assert.equal(c.acik_faturalar.length, beklenenA ? 3 : 2, JSON.stringify(c.acik_faturalar));
    assert.equal(c.bakiye, beklenenA ? 1153.24 : 275);
    assert.deepEqual(c.tahsis_bakiyeleri, [{ para_birimi: 'TRY', acik_borc: beklenenA ? 1153.24 : 275, avans: 0, alacak: 0 }]);

    const tk = takvimKayitlari(await takvim(), ted.id, [a.id]);
    assert.deepEqual(tk.gecikmis, [[gec.id, 5500]]);
    assert.deepEqual(tk.buHafta, [[hafta.id, 22000]]);
    // Geri alınan fatura onaylı ama işlenmemiş belge olarak tek kez görünür; cari borcu ikinci kez sayılmaz
    assert.deepEqual(tk.tumu.filter(([id]) => id === a.id), [[a.id, 87824]]);

    assert.ok((await suzgec('gecikmis')).includes(gec.id));
    assert.ok((await suzgec('bu_hafta')).includes(hafta.id));
    const vadeli = await suzgec('odenmemis_vadeli');
    assert.ok(vadeli.includes(gec.id) && vadeli.includes(hafta.id) && vadeli.includes(a.id));

    const vadeler = (await e.get('/api/tedarikciler/vadeler/liste?aralik=gecikmis')).data;
    assert.deepEqual(vadeler.liste.filter((f) => f.tedarikci_id === ted.id).map((f) => [f.belge_no, f.kalan]), [[gec.no, 55]]);
    const yakin = (await e.get('/api/tedarikciler/vadeler/liste?gun=30')).data.liste.filter((f) => f.tedarikci_id === ted.id);
    assert.deepEqual(yakin.map((f) => f.belge_no).sort(), [gec.no, hafta.no, ...(beklenenA ? [a.no] : [])].sort());

    // Muhasebe ve alış raporunun FIFO açık fatura hesabı da aynı sonucu verir
    const fifo = acikCariFaturalari(cariHareketleri(1, ted.id)).map((f) => [f.belge_no, f.kalan]);
    assert.deepEqual(new Map(fifo), new Map([[gec.no, 55], [hafta.no, 220], ...(beklenenA ? [[a.no, 878.24]] : [])]));
  };

  await durumKontrol(true);
  const g = await e.post(`/api/faturalar/${a.id}/stok-girisini-geri-al`, { gerekce: 'Yanlış faturayla stoğa alındı' });
  assert.equal(g.status, 200, JSON.stringify(g.data));
  await durumKontrol(false);
  // Geri alınan borç ödenmiş görünmez; ters kayıt başka belgeye avans/alacak olarak dağılmaz
  const f = (await e.get(`/api/faturalar/${a.id}`)).data;
  assert.notEqual(f.cari?.durum, 'odendi');

  await stogaAl(a);
  await durumKontrol(true);
});

test('faturaya bağlı ters işlem başka faturaları kapatmaz', async (t) => {
  const { e, ted, stogaAl, cari, takvim } = await kur(t, 'Ters İşlem Deposu');
  const bugun = yerelGun();
  const gec = faturaKur(ted.firma_adi, 40, OS.gunEkle(bugun, -3));
  const b = faturaKur(ted.firma_adi, 300, OS.gunEkle(bugun, -1));
  await stogaAl(gec);
  await stogaAl(b);
  const r = await e.post(`/api/faturalar/${b.id}/ters-islem`, { gerekce: 'Mükerrer borç' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const c = await cari();
  assert.deepEqual(c.acik_faturalar.map((f) => [f.belge_no, f.kalan, f.odeme_durumu]), [[gec.no, 40, 'odenmedi']]);
  assert.equal(c.bakiye, 40);
  assert.deepEqual(takvimKayitlari(await takvim(), ted.id).gecikmis, [[gec.id, 4000]]);
  // Ters kayıt ve kapattığı borç silinemez (ters kayıt sahipsiz kalmasın)
  const tersId = r.data.ters_hareket_id;
  const asil = db.prepare('SELECT ters_hareket_id FROM tedarikci_hareketleri WHERE id = ?').get(tersId).ters_hareket_id;
  assert.equal((await e.del('/api/tedarikciler/hareketler/' + tersId)).status, 409);
  assert.equal((await e.del('/api/tedarikciler/hareketler/' + asil)).status, 409);
});

test('peşin fatura: geri alma ve yeniden stoğa alma diğer borçları etkilemez', async (t) => {
  const { e, ted, stogaAl, cari, takvim } = await kur(t, 'Peşin Ters Deposu');
  const bugun = yerelGun();
  const gec = faturaKur(ted.firma_adi, 70, OS.gunEkle(bugun, -4));
  const p = faturaKur(ted.firma_adi, 125.5, OS.gunEkle(bugun, -20), 'pesin');
  await stogaAl(gec);
  const mk = await stogaAl(p);
  const kontrol = async () => {
    const c = await cari();
    assert.deepEqual(c.acik_faturalar.map((f) => [f.belge_no, f.kalan]), [[gec.no, 70]]);
    assert.equal(c.bakiye, 70);
    assert.deepEqual(c.tahsis_bakiyeleri, [{ para_birimi: 'TRY', acik_borc: 70, avans: 0, alacak: 0 }]);
    const tk = takvimKayitlari(await takvim(), ted.id);
    assert.deepEqual(tk.tumu, [[gec.id, 7000]]);
  };
  await kontrol();
  const g = await e.post(`/api/mal-kabul/${mk}/geri-al`, { gerekce: 'Test geri alma' });
  assert.equal(g.status, 200, JSON.stringify(g.data));
  await kontrol();
  await stogaAl(p);
  await kontrol();
});

test('kısmi ters kayıt yalnızca kendi borcunu azaltır; terslenen iade ve ödeme mahsup havuzuna girmez', () => {
  const ted = Number(db.prepare("INSERT INTO tedarikciler (firma_adi) VALUES ('Kısmi Ters Deposu')").run().lastInsertRowid);
  const ekle = db.prepare(`INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, belge_no, vade_tarihi, odeme_sekli, ters_hareket_id)
    VALUES (?, 1, ?, ?, ?, ?, ?, ?)`);
  const yaz = (tip, tutar, no, vade = null, sekil = null, ters = null) => Number(ekle.run(ted, tip, tutar, no, vade, sekil, ters).lastInsertRowid);
  const erken = yaz('fatura', 50, 'ERKEN', '2026-01-01');
  const buyuk = yaz('fatura', 100, 'BUYUK', '2026-02-01');
  yaz('fatura', -40, 'BUYUK', '2026-02-01', null, buyuk);
  const iade = yaz('odeme', 30, 'IADE', null, 'iade');
  yaz('fatura', 30, 'IADE', null, null, iade);
  const odeme = yaz('odeme', 20, 'ODEME', null, 'nakit');
  yaz('fatura', 20, 'ODEME', null, null, odeme);

  const g = tahsisGorunumu(1, ted);
  assert.deepEqual(g.faturalar.map((f) => [f.id, f.kalan, f.odeme_durumu]), [[erken, 50, 'odenmedi'], [buyuk, 60, 'odenmedi']]);
  assert.deepEqual(g.bakiyeler, [{ para_birimi: 'TRY', acik_borc: 110, avans: 0, alacak: 0 }]);
  assert.equal(g.hareketler.find((h) => h.id === odeme).geri_alindi, true);
  assert.deepEqual(acikCariFaturalari(cariHareketleri(1, ted)).map((f) => [f.id, f.kalan]), [[erken, 50], [buyuk, 60]]);
});
