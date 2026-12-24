// Ay sonu, bildirim ve muhasebe paketi: iptal edilen belge iş bekletmez, irsaliye tutarı faturasıyla birlikte iki kez sayılmaz.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { xlsxOku, zipDosyalari, dosyaOkuIkili } = require('../server/xlsxOku');
const { alisRaporu } = require('../server/alisRaporu');

let s, a;
function ekle(no, tur, durum = 'onaylandi', iptal = null) {
  const id = Number(db.prepare(`INSERT INTO faturalar
    (sube_id, kaynak, durum, belge_tipi, belge_turu, fatura_no, tarih, tedarikci_ad, tedarikci_vkn, para_birimi, kdv_haric, kdv, toplam, iptal_tarihi)
    VALUES (1, 'elle', ?, 'alis', ?, ?, '2026-03-05', 'Dönem Deposu', '7400000001', 'TRY', 100, 10, 110, ?)`)
    .run(durum, tur, no, iptal).lastInsertRowid);
  db.prepare("INSERT INTO fatura_kalemleri (fatura_id, sira, urun_adi, miktar, birim, birim_fiyat, tutar, kdv_orani, kdv_tutari) VALUES (?, 1, 'Dönem Ürünü', 1, 'KUTU', 100, 100, 10, 10)").run(id);
  db.prepare("UPDATE faturalar SET guncelleme = datetime('now', '-5 days') WHERE id = ?").run(id);
  return id;
}
const MART = { bas: '2026-03-01', bit: '2026-03-31' };
const bildirim = async (kod) => {
  const { data } = await a.get('/api/bildirim-merkezi');
  const bul = (x) => (Array.isArray(x) ? x.flatMap(bul) : x && typeof x === 'object' ? (x.kod === kod ? [x] : Object.values(x).flatMap(bul)) : []);
  return bul(data)[0]?.sayi ?? 0;
};

test.before(async () => { s = await sunucuBaslat(); a = await girisliIstemci(s.base, 'eczaci'); });
test.after(() => s.kapat());

test('iptal edilen fatura onay bekliyor sayılmaz ve ayı bekletmez; irsaliye alış toplamını iki katına çıkarmaz', async () => {
  // Bildirimler kısa süre bellekte tutulur; sayılar kayıtlardan sonra bir kez okunur
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM faturalar').get().n, 0);
  ekle('DON-FATURA', 'alis');
  ekle('DON-IRSALIYE', 'irsaliye');
  ekle('DON-IPTAL', 'alis', 'bekliyor', '2026-03-06 10:00:00');

  const { kesinlesmis_alis: k } = (await a.get('/api/faturalar/ozet?bas=2026-03-01&bit=2026-03-31')).data;
  assert.deepEqual(k.para_birimleri.map((g) => [g.para_birimi, g.adet, g.kdv_haric, g.kdv, g.toplam]), [['TRY', 1, 100, 10, 110]]);
  assert.deepEqual([k.onaysiz, k.kontrol_bekliyor], [[], false]);

  const rapor = alisRaporu(1, { ...MART, bugun: '2026-04-10' });
  assert.equal(rapor.a_genel.find((g) => g.para_birimi === 'TRY').toplam, 110);
  assert.equal(rapor.durum, 'kesin');
  assert.deepEqual(rapor.haric_belgeler.map((h) => [h.fatura_no, h.neden]).sort(), [['DON-IPTAL', 'iptal'], ['DON-IRSALIYE', 'irsaliye']]);

  assert.equal(await bildirim('fatura_onay_bekliyor'), 0);
  assert.equal(await bildirim('fatura_stoga_alinmadi'), 1, 'irsaliye ve iptal stoğa alınmayı beklemez');
});

test('muhasebe paketi: irsaliye ve iptal muhasebeciye fatura diye gitmez, hizmet ve gider kendi adıyla yazılır', async () => {
  ekle('DON-HIZMET', 'hizmet');
  ekle('DON-GIDER', 'genel_gider');
  const r = await fetch(s.base + '/api/muhasebe/aylik-paket', { method: 'POST', headers: { Cookie: a.cerez(), 'Content-Type': 'application/json' }, body: JSON.stringify({ ay: '2026-03' }) });
  assert.equal(r.status, 200);
  const paket = Buffer.from(await r.arrayBuffer());
  const [baslik, ...satirlar] = xlsxOku(dosyaOkuIkili(paket, zipDosyalari(paket), 'alis-faturalari.xlsx'))[0].satirlar;
  const sutun = (ad) => baslik.indexOf(ad);
  assert.deepEqual(satirlar.map((x) => [x[sutun('Fatura no')], x[sutun('Kaynak')]]).sort(),
    [['DON-FATURA', 'Alış faturası'], ['DON-GIDER', 'Gider faturası'], ['DON-HIZMET', 'Hizmet faturası']]);
});

test('onaysız fatura ayı bekletmeye devam eder', () => {
  const id = ekle('DON-ONAYSIZ', 'alis', 'okundu');
  const rapor = alisRaporu(1, { ...MART, bugun: '2026-04-10' });
  assert.equal(rapor.durum, 'kontrol_bekliyor');
  assert.ok(rapor.haric_belgeler.some((h) => h.id === id && h.neden === 'onaysiz'));
  db.prepare('DELETE FROM faturalar WHERE id = ?').run(id);
});
