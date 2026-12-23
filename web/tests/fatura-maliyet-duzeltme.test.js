// Belge altı iskontosu, ad benzerliğiyle depo önerisi, dövizli toplam ve iptal edilen faturanın kıyası.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
process.env.ECZAM_FATURA_KLASORU = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-fatura-maliyet-duzeltme-'));
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { xlsxOku } = require('../server/xlsxOku');
const { faturaSatirMaliyetleri } = require('../server/faturaMaliyet');

let sunucu, eczaci, sira = 0;
const VKN = '1111111111';
const ONAY = ['toplam', 'kdv', 'fiyat', 'katalog', 'mukerrer'];

test.before(async () => {
  sunucu = await sunucuBaslat();
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Sentetik Depo', ?)").run(VKN);
});
test.after(() => sunucu?.kapat());

const yeniIlac = (alis = 0) => {
  sira += 1;
  return Number(db.prepare('INSERT INTO ilaclar (ad, barkod, alis_fiyati, satis_fiyati) VALUES (?, ?, ?, 0)')
    .run(`Sentetik Ürün ${sira}`, String(8699990000000 + sira), alis).lastInsertRowid);
};
function yeniFatura(alanlar, kalemler) {
  sira += 1;
  const f = { sube_id: 1, kaynak: 'elle', durum: 'onaylandi', tedarikci_ad: 'Sentetik Depo', tedarikci_vkn: VKN, fatura_no: `MD${sira}`,
    tarih: '2026-12-01', para_birimi: 'TRY', belge_tipi: 'alis', belge_turu: 'alis', odeme_sekli: 'vadeli', vade_tarihi: '2026-12-31', ...alanlar };
  const ekle = (tablo, x) => Number(db.prepare(`INSERT INTO ${tablo} (${Object.keys(x)}) VALUES (${Object.keys(x).map(() => '?')})`)
    .run(...Object.values(x)).lastInsertRowid);
  const id = ekle('faturalar', f);
  const idler = kalemler.map((k, i) => ekle('fatura_kalemleri', { fatura_id: id, sira: i + 1, urun_adi: 'Sentetik Ürün', birim: 'KUTU', mf: 0, ...k }));
  return { id, idler, no: f.fatura_no };
}
const onizle = async (id) => (await eczaci.get(`/api/faturalar/${id}/mal-kabul-onizleme`)).data;
const teslimAl = (f, tedarikciId, kalemler) => eczaci.post('/api/mal-kabul', { fatura_id: f.id, tedarikci_id: tedarikciId, kalemler });
const depoId = () => db.prepare('SELECT id FROM tedarikciler WHERE vergi_no = ?').get(VKN).id;
const borc = (no) => db.prepare("SELECT COALESCE(SUM(ROUND(tutar * 100)), 0) AS t FROM tedarikci_hareketleri WHERE belge_no = ? AND tip = 'fatura'").get(no).t / 100;
const satir = (ilac_id, miktar, birim_fiyat, tutar, kdv_orani, kdv_tutari, ek = {}) => ({ ilac_id, miktar, birim_fiyat, tutar, kdv_orani, kdv_tutari, ...ek });

test('A6: belge altı iskontosu otomatik stokta birim maliyete yansır', async () => {
  const ilac = yeniIlac();
  const f = yeniFatura({ durum: 'okundu', kdv_haric: 900, iskonto: 100, kdv: 90, toplam: 990 }, [satir(ilac, 10, 100, 1000, 10, 100)]);
  db.prepare('UPDATE fatura_kalemleri SET barkod = (SELECT barkod FROM ilaclar WHERE id = ?) WHERE fatura_id = ?').run(ilac, f.id);
  const r = await eczaci.put(`/api/faturalar/${f.id}`, { onayla: true, kontrol_onay: ONAY, otomatik_stok: true });
  assert.equal(r.status, 200);
  const k = db.prepare('SELECT k.birim_maliyet, k.adet, m.toplam_tutar FROM mal_kabul_kalemleri k JOIN mal_kabulleri m ON m.id = k.mal_kabul_id WHERE m.fatura_id = ?').get(f.id);
  assert.ok(k, JSON.stringify(r.data));
  assert.equal(k.birim_maliyet, 99);
  assert.equal(k.toplam_tutar, 990);
  assert.equal(borc(f.no), 990);
});

test('A6: karma KDV, MF ve parçalı teslimde maliyet toplamı ödenecek tutara eşittir (KDV dahil ve hariç)', async () => {
  const a = yeniIlac(), b = yeniIlac();
  // Satırlar 1000 (%10) + 500 (%20); dip iskonto 150 -> 900 + 450, KDV 90 + 90
  const kalemler = [satir(a, 10, 100, 1000, 10, 100, { mf: 2 }), satir(b, 5, 100, 500, 20, 100)];
  const baslik = { kdv_haric: 1350, iskonto: 150, kdv: 180, toplam: 1530 };
  const f = yeniFatura(baslik, kalemler);
  const v = await onizle(f.id);
  assert.deepEqual(v.satirlar.map((s) => s.birim_fiyat_kdv_dahil), [99, 108]);
  assert.deepEqual(v.satirlar.map((s) => s.birim_fiyat_kdv_haric), [90, 90]);
  const detay = (await eczaci.get(`/api/faturalar/${f.id}`)).data;
  assert.equal(detay.kalemler[0].birim_maliyet, 82.5, 'fatura ekranı stokla aynı maliyeti gösterir');

  const al = (secim, parcalar, hedef) => parcalar.map(([i, adet, mf]) => ({
    ilac_id: hedef.satirlar[i].ilac_id, adet, mf, alis_fiyati: hedef.satirlar[i][secim], fatura_kalem_id: hedef.satirlar[i].fatura_kalem_id }));
  assert.equal((await teslimAl(f, depoId(), al('birim_fiyat_kdv_dahil', [[0, 4, 0]], v))).status, 201);
  assert.equal(borc(f.no), 396);
  assert.equal((await teslimAl(f, depoId(), al('birim_fiyat_kdv_dahil', [[0, 6, 2], [1, 5, 0]], v))).status, 201);
  assert.equal(borc(f.no), 1530);
  const maliyet = (id) => db.prepare(`SELECT ROUND(SUM(k.adet * k.alis_fiyati), 2) AS t FROM mal_kabul_kalemleri k
    JOIN mal_kabulleri m ON m.id = k.mal_kabul_id WHERE m.fatura_id = ?`).get(id).t;
  assert.equal(maliyet(f.id), 1530);
  assert.equal(db.prepare('SELECT alis_fiyati FROM ilaclar WHERE id = ?').get(a).alis_fiyati, 82.5);

  const h = yeniFatura(baslik, [satir(yeniIlac(), 10, 100, 1000, 10, 100, { mf: 2 }), satir(yeniIlac(), 5, 100, 500, 20, 100)]);
  const hv = await onizle(h.id);
  assert.equal((await teslimAl(h, depoId(), al('birim_fiyat_kdv_haric', [[0, 10, 2], [1, 5, 0]], hv))).status, 201);
  assert.equal(maliyet(h.id), 1350, 'KDV hariç seçimde maliyet KDV hariç toplamdır');
  assert.equal(borc(h.no), 1530, 'borç seçimden etkilenmez');
});

test('A6: iskonto satır iskontolarının toplamıysa, eşitlik tutmuyorsa ya da belge XML ise hiçbir şey değişmez', () => {
  const kalemler = [satir(1, 10, 100, 900, 10, 90, { iskonto_orani: 10 }), satir(2, 3, 33.33, 99.99, 20, 20, { mf: 1 })];
  const yalin = faturaSatirMaliyetleri({ para_birimi: 'TRY' }, kalemler);
  assert.equal(yalin[0].birim_maliyet_dahil, 99);
  const ayni = (f, ad) => assert.deepEqual(faturaSatirMaliyetleri({ para_birimi: 'TRY', ...f }, kalemler), yalin, ad);
  ayni({ iskonto: 100, kdv_haric: 999.99, kdv: 110 }, 'satır iskontolarının toplamı');
  ayni({ iskonto: 0.8, kdv_haric: 999.99, kdv: 110 }, 'yuvarlama payından küçük satır iskontosu');
  ayni({ iskonto: 100, kdv_haric: 950, kdv: 95 }, 'eşitlik tutmuyor');
  ayni({ iskonto: 100, kdv_haric: null, kdv: 95 }, 'KDV hariç toplam yok');
  ayni({ kaynak: 'xml', iskonto: 100, kdv_haric: 899.99, kdv: 100 }, 'XML satırları belge paylarını zaten içerir');
});

test('A6: satır KDV’leri iskontodan sonraki tutarla yazılmışsa KDV ikinci kez azalmaz', () => {
  const [m] = faturaSatirMaliyetleri({ para_birimi: 'TRY', iskonto: 100, kdv_haric: 900, kdv: 90 }, [satir(1, 10, 100, 1000, 10, 90)]);
  assert.equal(m.kdv_tutari, 90);
  assert.equal(m.birim_maliyet_dahil, 99);
});

test('A6: aynı fiyatlı ikinci faturada geçmiş kıyası ve kontrol listesi zam göstermez', async () => {
  const ilac = yeniIlac();
  const baslik = { kdv_haric: 900, iskonto: 100, kdv: 90, toplam: 990 };
  const ilk = yeniFatura(baslik, [satir(ilac, 10, 100, 1000, 10, 100)]);
  const kiyas = async () => (await eczaci.get('/api/faturalar/depo-karsilastirma')).data.urunler.find((x) => x.ilac_id === ilac).en_iyi_maliyet;
  assert.equal(await kiyas(), 99, 'stoğa alınmadan önce de net maliyet');
  const v = await onizle(ilk.id);
  assert.equal((await teslimAl(ilk, depoId(), [{ ilac_id: ilac, adet: 10, alis_fiyati: v.satirlar[0].birim_fiyat_kdv_dahil, fatura_kalem_id: ilk.idler[0] }])).status, 201);
  assert.equal(await kiyas(), 99);
  const ikinci = yeniFatura({ ...baslik, tarih: '2026-12-05', durum: 'okundu' }, [satir(ilac, 10, 100, 1000, 10, 100)]);
  const { maddeler } = (await eczaci.get(`/api/faturalar/${ikinci.id}/kontrol`)).data;
  assert.equal(maddeler.find((m) => m.kod === 'fiyat').sorun, false);
  const k = (await eczaci.get(`/api/faturalar/${ikinci.id}`)).data.kalemler[0];
  assert.equal(k.alis_degisim, 0);
  assert.equal(k.gecmis_maliyet.onceki, 99);
  assert.equal(k.gecmis_maliyet.yeni, 99);
});

test('A8: vergi numarası farklı depo ad benzese de önerilmez; yalnız adla eşleşen işaretlenir', async () => {
  const ekle = (ad, vkn) => Number(db.prepare('INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES (?, ?)').run(ad, vkn).lastInsertRowid);
  ekle('Anka Ecza Deposu Ltd', '2222222222');
  const ilac = yeniIlac();
  const kalem = [satir(ilac, 10, 100, 1000, 0, 0)];
  const f = yeniFatura({ tedarikci_ad: 'Anka Ecza Kooperatifi', tedarikci_vkn: '3333333333', toplam: 1000 }, kalem);
  assert.equal((await onizle(f.id)).fatura.tedarikci.eslesen, null);
  // Vergi numarası yazılmamış aynı adlı kayıt önerilir ama işaretlidir
  const vknsiz = ekle('Anka Ecza Kooperatifi', null);
  assert.deepEqual((await onizle(f.id)).fatura.tedarikci.eslesen, { id: vknsiz, firma_adi: 'Anka Ecza Kooperatifi', vkn_ile: false });
  const dogru = ekle('Başka Ad', '333 333 3333');
  db.prepare("UPDATE tedarikciler SET vergi_no = '3333333333' WHERE id = ?").run(dogru);
  assert.equal((await onizle(f.id)).fatura.tedarikci.eslesen.id, dogru);
});

test('A8: otomatik stok girişi borcu vergi numarası farklı benzer adlı depoya yazmaz; tedarikçi seçilmeden stok da girmez', async () => {
  db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Vera Ecza Deposu', '4444444444')").run();
  const ilac = yeniIlac();
  const f = yeniFatura({ durum: 'okundu', tedarikci_ad: 'Vera Ecza Kooperatifi', tedarikci_vkn: '5555555555', kdv_haric: 1000, kdv: 100, toplam: 1100 },
    [satir(ilac, 10, 100, 1000, 10, 100)]);
  const r = await eczaci.put(`/api/faturalar/${f.id}`, { onayla: true, kontrol_onay: ONAY, otomatik_stok: true });
  assert.equal(r.status, 200);
  const kabul = db.prepare('SELECT tedarikci_id FROM mal_kabulleri WHERE fatura_id = ?').get(f.id);
  assert.equal(kabul, undefined);
  assert.match(r.data.stok_bekleme_nedeni, /^Tedarikçiyi seçin/);
  assert.equal(borc(f.no), 0);
});

test('A10: ekran ve Excel toplamı para birimine göre ayrıdır, mükerrer ikisinde de sayılmaz', async () => {
  const gun = { tarih: '2032-03-01' };
  const kalem = [satir(null, 1, 100, 100, 0, 0)];
  const asil = yeniFatura({ ...gun, toplam: 1000, kdv: 100, kdv_haric: 900 }, kalem);
  yeniFatura({ ...gun, toplam: 100, kdv: 0, kdv_haric: 100, para_birimi: 'USD' }, kalem);
  yeniFatura({ ...gun, toplam: 30, kdv: 0, kdv_haric: 30, para_birimi: 'USD', belge_tipi: 'iade', belge_turu: 'iade' }, kalem);
  yeniFatura({ ...gun, toplam: 1000, kdv: 100, kdv_haric: 900, durum: 'hata', hata: `Bu belge #${asil.id} numaralı faturayla eşleşiyor.` }, kalem);
  const sorgu = 'bas=2032-03-01&bit=2032-03-01';
  const o = (await eczaci.get(`/api/faturalar/ozet?${sorgu}`)).data;
  assert.equal(o.toplam, 1000);
  assert.equal(o.kdv, 100);
  assert.deepEqual(o.toplamlar.map((t) => [t.para_birimi, t.adet, t.toplam, t.iade_toplam]), [['TRY', 1, 1000, 0], ['USD', 2, 70, 30]]);
  const yanit = await fetch(`${sunucu.base}/api/faturalar/excel?${sorgu}`, { headers: { Cookie: eczaci.cerez() } });
  const kitap = xlsxOku(Buffer.from(await yanit.arrayBuffer()));
  const satirlar = kitap[0].satirlar || kitap[0];
  assert.equal(satirlar.length, 1 + 4 + 2);
  const toplam = satirlar.filter((x) => x[0] === 'TOPLAM');
  assert.deepEqual(toplam.map((x) => [x[9], x[1], Number(x[8])]), [['TRY', '1 fatura', 1000], ['USD', '2 fatura', 70]]);
  assert.equal(satirlar.filter((x) => x[12] === 'Mükerrer').length, 1);
});

test('A11: iptal edilen fatura depo kıyasına ve son alım önerisine girmez', async () => {
  const ilac = yeniIlac();
  yeniFatura({ tarih: '2026-12-02', toplam: 200 }, [satir(ilac, 10, 20, 200, 0, 0)]);
  const yanlis = yeniFatura({ tarih: '2026-12-10', toplam: 10 }, [satir(ilac, 10, 1, 10, 0, 0)]);
  assert.equal((await eczaci.post(`/api/faturalar/${yanlis.id}/iptal`, { gerekce: 'yanlış okundu' })).status, 200);
  const u = (await eczaci.get('/api/faturalar/depo-karsilastirma')).data.urunler.find((x) => x.ilac_id === ilac);
  assert.equal(u.en_iyi_maliyet, 20);
  assert.equal(u.toplam_adet, 10);
  assert.equal((await eczaci.get(`/api/faturalar/yardim/urun?ilac_id=${ilac}`)).data.urun.son_alim.birim_fiyat, 20);
});

test('A11: geri alınan stok girişi son alış maliyeti olarak gösterilmez', async () => {
  const ilac = yeniIlac();
  const yanlis = yeniFatura({ tarih: '2026-12-02', toplam: 9999 }, [satir(ilac, 1, 9999, 9999, 0, 0)]);
  assert.equal((await teslimAl(yanlis, depoId(), [{ ilac_id: ilac, adet: 1, alis_fiyati: 9999, fatura_kalem_id: yanlis.idler[0] }])).status, 201);
  assert.equal((await eczaci.post(`/api/faturalar/${yanlis.id}/stok-girisini-geri-al`, { gerekce: 'yanlış fiyat' })).status, 200);
  const f = yeniFatura({ tarih: '2026-12-05', toplam: 200 }, [satir(ilac, 10, 20, 200, 0, 0)]);
  assert.equal((await eczaci.get(`/api/faturalar/${f.id}`)).data.kalemler[0].son_alis_maliyeti, null);
});

test('A10: aylık toplamlar para birimine göre ayrıdır; mükerrer ve iptal sayılmaz', async () => {
  const kalem = [satir(null, 1, 100, 100, 0, 0)];
  const g = { tarih: '2025-03-01', tedarikci_ad: 'Aylık Depo', tedarikci_vkn: '6666666666' };
  const asil = yeniFatura({ ...g, toplam: 1000 }, kalem);
  yeniFatura({ ...g, toplam: 100, para_birimi: 'USD' }, kalem);
  yeniFatura({ ...g, toplam: 1000, durum: 'hata', hata: `Bu belge #${asil.id} numaralı faturayla eşleşiyor.` }, kalem);
  const iptal = yeniFatura({ ...g, toplam: 70, para_birimi: 'USD' }, kalem);
  assert.equal((await eczaci.post(`/api/faturalar/${iptal.id}/iptal`, { gerekce: 'yanlış fatura' })).status, 200);
  const r = (await eczaci.get('/api/faturalar/aylik?yil=2025')).data;
  assert.deepEqual(r.tedarikciler.map((t) => [t.para_birimi, t.adet, t.aylar[2], t.toplam]), [['TRY', 1, 1000, 1000], ['USD', 1, 100, 100]]);
  assert.deepEqual(r.toplamlar.map((t) => [t.para_birimi, t.aylar[2], t.toplam]), [['TRY', 1000, 1000], ['USD', 100, 100]]);
  assert.equal(r.genel, 1000);
  assert.equal(r.ay_toplam[2], 1000);
});

test('A6: aylık alış raporunun ürün maliyeti dip iskontosunu yansıtır; arşivdeki eski sürüm değişmez', async () => {
  const AR = require('../server/alisRaporu');
  const ilac = yeniIlac();
  yeniFatura({ tarih: '2025-07-10', kdv_haric: 900, iskonto: 100, kdv: 90, toplam: 990 }, [satir(ilac, 10, 100, 1000, 10, 100)]);
  const rapor = AR.alisRaporu(1, { bas: '2025-07-01', bit: '2025-07-31', ay: '2025-07', suzgec: 'ay', bugun: '2025-07-31' });
  const urunSatiri = (r) => r.b_urun.en_pahali.find((x) => x.ilac_id === ilac);
  assert.equal(urunSatiri(rapor).birim_maliyet_kdv_haric, 90);
  assert.equal(urunSatiri(rapor).tutar_kdv_haric, 900);
  // Önceki programın yazdığı sürüm: maliyet 100 TL
  const eski = structuredClone(rapor);
  urunSatiri(eski).birim_maliyet_kdv_haric = 100;
  assert.equal(AR.surumKaydet(1, '2025-07', eski).surum, 1);
  const oku = () => db.prepare("SELECT surum, ozet, veri FROM alis_rapor_surumleri WHERE sube_id = 1 AND ay = '2025-07' ORDER BY surum").all();
  const once = oku();
  assert.equal(urunSatiri(AR.sonSurum(1, '2025-07').veri).birim_maliyet_kdv_haric, 100, 'okumak yeniden hesaplamaz');
  const yeni = await AR.elleYenidenHesapla(1, '2025-07', { kullaniciId: null, aciklama: 'Deneme kontrol' });
  assert.equal(yeni.surum, 2, 'yeniden hesap ayrı sürüm açar');
  assert.deepEqual(oku()[0], once[0]);
});

for (const [vknIle, beklenen] of [[false, true], [true, false]]) {
  test(`A8: önizleme ${vknIle ? 'vergi numarasıyla eşleşende uyarı göstermez' : 'yalnız adla eşleşen depoda uyarı gösterir'}`, async () => {
    const elemanlar = new Map();
    const eleman = () => ({ value: '', innerHTML: '', textContent: '', dinle: {}, isConnected: true,
      addEventListener(t, fn) { this.dinle[t] = fn; }, querySelectorAll: () => [], closest() { return this; } });
    const al = (id) => elemanlar.get(id) || elemanlar.set(id, eleman()).get(id);
    const modal = eleman();
    modal.querySelector = (s) => (/^#ef-ted-/.test(s) && !modal.innerHTML.includes(`id="${s.slice(1)}"`) ? null : al(s));
    const onizleme = { fatura: { no: 'S1', tarih: '2026-01-10', odenecek: 1, kdv: 0,
      tedarikci: { ad: 'Depo', vkn: '1', eslesen: { id: 7, vkn_ile: vknIle } } }, uyarilar: [], satirlar: [] };
    const ortam = { Views: {}, document: { getElementById: al }, window: { UrunSecici: { html: () => '', kur() {}, bagla: () => ({ sec() {} }) } },
      UI: { esc: String, tl: String, tarih: String, kilitli: (f) => f, bugun: () => '2026-01-10', openModal(h) { modal.innerHTML = h; return modal; }, closeModal() {}, toast(m) { throw new Error(m); } },
      WebDil: { t: String }, Api: { get: async () => [] }, URLSearchParams, location: { hash: '' },
      fetch: async () => ({ ok: true, json: async () => onizleme }) };
    vm.runInNewContext(fs.readFileSync(require.resolve('../public/js/views/malKabul.js'), 'utf8'), ortam);
    await ortam.Views.malKabul.render(eleman());
    await al('mk-efatura').dinle.change({ target: { files: [{ arrayBuffer: async () => new ArrayBuffer(0) }] } });
    assert.equal(modal.innerHTML.includes('adla eşleşti, kontrol edin'), beklenen);
    if (beklenen) {
      al('#ef-ted').dinle.change();
      assert.equal(al('#ef-ted-uyari').hidden, true, 'depo elle seçilince uyarı kalkar');
    }
  });
}
