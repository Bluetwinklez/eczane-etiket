// Koli birimli satırın kutu maliyeti, depo karşılaştırma tutarı ve ekstreden açılan mükerrer kayıt. Bütün veriler sentetiktir.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { carpanYaz } = require('../server/koliCarpani');

let s;
let e;
let sayac = 0;
test.after(() => s?.kapat());
test.before(async () => {
  s = await sunucuBaslat();
  e = await girisliIstemci(s.base, 'eczaci');
});

const urun = (alis) => Number(db.prepare('INSERT INTO ilaclar (ad, barkod, alis_fiyati) VALUES (?, ?, ?)')
  .run(`Koli Deneme ${++sayac}`, `86900000${String(sayac).padStart(5, '0')}`, alis).lastInsertRowid);
const DEPO = { tedarikci_ad: 'Koli Deneme Depo', tedarikci_vkn: '1234567890' };
// 2 KOLİ + 1 mal fazlası, koli başına 1.200 TL + %10 KDV = 2.640 TL; koli başına maliyet 880 TL
function koliFaturasi(ilac, { durum = 'okundu', carpan = null, birim = 'KOLİ', tarih = '2026-03-02' } = {}) {
  const id = Number(db.prepare(`INSERT INTO faturalar (sube_id, kaynak, fatura_no, tarih, tedarikci_ad, tedarikci_vkn, durum, belge_tipi, para_birimi, kdv_haric, kdv, toplam)
    VALUES (1, 'elle', ?, ?, ?, ?, ?, 'alis', 'TRY', 2400, 240, 2640)`).run(`KM-${++sayac}`, tarih, DEPO.tedarikci_ad, DEPO.tedarikci_vkn, durum).lastInsertRowid);
  db.prepare(`INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, mf, birim, birim_fiyat, kdv_orani, kdv_tutari, tutar, ilac_id, birim_carpani)
    VALUES (?, 1, 'Koli Deneme', 2, 1, ?, 1200, 10, 240, 2400, ?, ?)`).run(id, birim, ilac, carpan);
  return id;
}
const satir = async (id) => (await e.get(`/api/faturalar/${id}`)).data.kalemler[0];

test('koli maliyeti katalogdaki kutu fiyatıyla karşılaştırılmaz; çarpan bilinince kutuya bölünür', async () => {
  const ilac = urun(50);
  const id = koliFaturasi(ilac);
  const once = await satir(id);
  assert.equal(once.alis_degisim, null);
  assert.equal(once.birim_maliyet, null);
  assert.equal(once.maliyet.birim_maliyet_dahil, 880, 'satırın kendi hesabı koli başına kalır');
  assert.ok(!once.guven_nedenleri?.some((n) => /katalogdakinden|Son alış/.test(n.metin ?? n)));

  carpanYaz({ subeId: 1, fatura: DEPO, ilacId: ilac, tur: 'koli', kutuAdedi: 12 });
  const sonra = await satir(id);
  assert.equal(Math.round(sonra.birim_maliyet * 100) / 100, 73.33);
  assert.equal(sonra.alis_degisim, 46.67);

  const kutu = await satir(koliFaturasi(urun(800), { birim: 'Kutu' }));
  assert.equal(kutu.birim_maliyet, 880);
  assert.equal(kutu.alis_degisim, 10);
});

test('alış geçmişi stoğa giren koliyi kutu maliyetiyle gösterir; sonraki koli faturası onunla kıyaslanır', async () => {
  const ilac = urun(50);
  koliFaturasi(ilac, { durum: 'onaylandi', carpan: 12 });
  const { gruplar } = (await e.get(`/api/faturalar/alis-gecmisi/urun/${ilac}`)).data;
  assert.equal(gruplar.length, 1);
  assert.equal(gruplar[0].birim, 'adet');
  assert.equal(gruplar[0].toplam_gelen, 36);
  assert.equal(gruplar[0].toplam_tutar, 2640);
  assert.equal(Math.round(gruplar[0].son.birim_maliyet * 100) / 100, 73.33);
  assert.deepEqual([gruplar[0].noktalar[0].adet, gruplar[0].noktalar[0].mf], [24, 12]);

  carpanYaz({ subeId: 1, fatura: DEPO, ilacId: ilac, tur: 'koli', kutuAdedi: 12 });
  const yeni = await satir(koliFaturasi(ilac, { tarih: '2026-04-02' }));
  assert.equal(yeni.gecmis_maliyet.degisim_yuzde, 0);
});

test('çarpanı bilinmeyen koli alış geçmişinde koli birimiyle ayrı durur', async () => {
  const ilac = urun(50);
  koliFaturasi(ilac, { durum: 'onaylandi' });
  const { gruplar } = (await e.get(`/api/faturalar/alis-gecmisi/urun/${ilac}`)).data;
  assert.deepEqual(gruplar.map((g) => [g.birim, g.son.birim_maliyet]), [['koli', 880]]);
});

test('depo karşılaştırması yuvarlanmış kutu maliyetini değil satırın kendi tutarını toplar', async () => {
  const ilac = urun(50);
  const r = await e.post('/api/mal-kabul', { kalemler: [{ ilac_id: ilac, adet: 24, mf: 12, alis_fiyati: 110 }] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const { ad } = db.prepare('SELECT ad FROM ilaclar WHERE id = ?').get(ilac);
  const k = (await e.get(`/api/faturalar/depo-karsilastirma?q=${encodeURIComponent(ad)}`)).data;
  assert.equal(k.urunler.length, 1);
  assert.equal(k.urunler[0].depolar[0].tutar, 2640);
});

test('ekstreden elle giriş: başka adla kayıtlı aynı fatura için boş kayıt açılmaz', async () => {
  const kimlik = { fatura_no: 'KME2026000000077', tarih: '2026-05-12', toplam: 110 };
  const eski = (await e.post('/api/faturalar/elle', { ...kimlik, tedarikci_ad: 'Koli Deneme Ecza Deposu A.Ş.' })).data.id;
  const ekstre = await e.post('/api/faturalar/ekstre-karsilastir', {
    tedarikci: 'Koli Deneme Ecza Dep.', icerik: 'Tarih;Belge No;Borç;Alacak\n12.05.2026;KME2026000000077;110,00;0'
  });
  assert.equal(ekstre.status, 200, JSON.stringify(ekstre.data));
  assert.equal(ekstre.data.sadece_ekstrede.length, 1, 'ekran bu satırda "Elle gir" düğmesini gösterir');
  const say = () => db.prepare('SELECT COUNT(*) AS n FROM faturalar').get().n;
  const once = say();
  const r = await e.post('/api/faturalar/elle', { ...kimlik, tedarikci_ad: 'Koli Deneme Ecza Dep.', belge_tipi: 'alis' });
  if (r.status === 201) {
    const p = await e.put(`/api/faturalar/${r.data.id}`, { ...kimlik, tedarikci_ad: 'Koli Deneme Ecza Dep.', revizyon: r.data.revizyon,
      kalemler: [{ urun_adi: 'Deneme', miktar: 1, birim_fiyat: 100, kdv_orani: 10, tutar: 100 }] });
    assert.fail(`Kayıt açıldı, düzenleme ${p.status} ${p.data.kod} döndü, açık kayıt: ${say() - once}`);
  }
  assert.equal(r.status, 409);
  assert.equal(r.data.kod, 'kesin_mukerrer');
  assert.equal(r.data.adaylar[0].id, eski);
  assert.match(r.data.error, /Koli Deneme Ecza Deposu A\.Ş\./);
  assert.equal(say(), once);
});
