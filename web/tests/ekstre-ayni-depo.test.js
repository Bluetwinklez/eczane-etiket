// Ekstre: aynı deponun faturaları farklı yazılmış unvanla kayıtlıysa eksik fatura ya da eksik ödeme uydurulmaz. Dışa aktarım iptali söyler.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { xlsxOku } = require('../server/xlsxOku');

let s, a;
test.before(async () => { s = await sunucuBaslat(); a = await girisliIstemci(s.base, 'eczaci'); });
test.after(() => s.kapat());

const ekle = (no, ad, vkn, tarih, iptal = null) => Number(db.prepare(`INSERT INTO faturalar
  (sube_id, kaynak, durum, belge_tipi, belge_turu, fatura_no, tarih, tedarikci_ad, tedarikci_vkn, para_birimi, kdv_haric, kdv, toplam, iptal_tarihi)
  VALUES (1, 'elle', ?, 'alis', 'alis', ?, ?, ?, ?, 'TRY', 300, 30, 330, ?)`)
  .run(iptal ? 'bekliyor' : 'onaylandi', no, tarih, ad, vkn, iptal).lastInsertRowid);
const EKSTRE = ['Tarih;Fatura No;Açıklama;Borç;Alacak', '01.12.2026;E-1;Fatura;330,00;0', '02.12.2026;E-2;Fatura;330,00;0', '05.12.2026;DEK-1;Havale;0;200,00'].join('\n');
const karsilastir = async (tedarikci) => {
  const r = await a.post('/api/faturalar/ekstre-karsilastir', { tedarikci, icerik: EKSTRE, dosya_adi: 'ekstre.csv' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return [r.data.kesin_eslesen.length, r.data.sadece_ekstrede.map((x) => x.belge_no), r.data.sadece_bizde.map((x) => x.fatura_no), r.data.eksik_odeme.length];
};

test('unvanı farklı yazılmış fatura ve karttaki ödeme aynı ekstrede bulunur', async () => {
  const kart = Number(db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Ekstre Depo', '7500000001')").run().lastInsertRowid);
  ekle('E-1', 'Ekstre Depo', '7500000001', '2026-12-01');
  ekle('E-2', 'EKSTRE ECZA DEPOSU A.Ş.', '7500000001', '2026-12-02');
  ekle('E-3', 'Başka Depo', '7500000002', '2026-12-03');
  assert.equal((await a.post(`/api/tedarikciler/${kart}/hareketler`, { tip: 'odeme', tutar: 200, belge_tarihi: '2026-12-05', belge_no: 'DEK-1', aciklama: 'Havale' })).status, 201);
  for (const ad of ['Ekstre Depo', 'EKSTRE ECZA DEPOSU A.Ş.']) assert.deepEqual(await karsilastir(ad), [3, [], [], 0], ad);
});

test('aynı adla iki ayrı vergi numarası varsa firmalar birleştirilmez', async () => {
  ekle('X-1', 'Ortak Ad', '7500000003', '2026-12-01');
  ekle('X-2', 'Ortak Ad', '7500000001', '2026-12-02');
  const [eslesen, ekstrede, bizde] = await karsilastir('Ortak Ad');
  assert.deepEqual([eslesen, ekstrede.sort(), bizde.sort()], [0, ['E-1', 'E-2'], ['X-1', 'X-2']]);
});

test('Excel dışa aktarımında iptal edilen fatura "İptal edildi" yazar', async () => {
  ekle('IPT-1', 'Ekstre Depo', '7500000001', '2026-12-01', '2026-12-02 10:00:00');
  const r = await fetch(s.base + '/api/faturalar/excel?durum=iptal', { headers: { Cookie: a.cerez() } });
  assert.equal(r.status, 200);
  const [baslik, ...satirlar] = xlsxOku(Buffer.from(await r.arrayBuffer()))[0].satirlar;
  assert.equal(satirlar.find((x) => x.includes('IPT-1'))[baslik.indexOf('Durum')], 'İptal edildi');
});
