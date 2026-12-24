const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const klasor = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-kimlik-'));
process.env.ECZAM_FATURA_KLASORU = klasor;
process.env.ECZAM_AI_ANAHTAR_DOSYASI = path.join(klasor, 'olmayan-ayar');
delete process.env.OPENAI_API_KEY;
delete process.env.ANTHROPIC_API_KEY;

const { sunucuBaslat, girisliIstemci, bilgisizSayfaOcr, okumaBitince } = require('./helpers');
require('../server/app').locals.faturaSayfaOcr = bilgisizSayfaOcr();
const { db } = require('../server/db');
const { yedekVerisi, geriYukle } = require('../server/yedek');

const VKN = '1112223334';
const TARIH = '2026-12-05';
const ETTN = '12345678-1234-4567-8123-123456789abc';
const NO = 'DNM2026000000001';
const sayfa = (kod) => 'data:image/jpeg;base64,' + Buffer.from([255, 216, 255, 224, kod, 255, 217]).toString('base64');
const qr = (no, ettn) => JSON.stringify({ vkntckn: VKN, no, ettn, tarih: TARIH, parabirimi: 'TRY', odenecek: '110,00' });
const xml = (no, ettn) => `<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"
  xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"
  xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2">
  <cbc:ID>${no}</cbc:ID>${ettn ? `<cbc:UUID>${ettn}</cbc:UUID>` : ''}
  <cbc:IssueDate>${TARIH}</cbc:IssueDate><cbc:DocumentCurrencyCode>TRY</cbc:DocumentCurrencyCode>
  <cac:AccountingSupplierParty><cac:Party>
    <cac:PartyIdentification><cbc:ID schemeID="VKN">${VKN}</cbc:ID></cac:PartyIdentification>
    <cac:PartyName><cbc:Name>Deneme Depo 1</cbc:Name></cac:PartyName>
  </cac:Party></cac:AccountingSupplierParty>
  <cac:LegalMonetaryTotal><cbc:PayableAmount currencyID="TRY">110</cbc:PayableAmount></cac:LegalMonetaryTotal>
  <cac:InvoiceLine><cbc:ID>1</cbc:ID><cbc:InvoicedQuantity>2</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount>100</cbc:LineExtensionAmount><cac:Item><cbc:Name>Deneme Urun 1</cbc:Name></cac:Item>
    <cac:Price><cbc:PriceAmount>50</cbc:PriceAmount></cac:Price>
  </cac:InvoiceLine></Invoice>`;

let s;
let e;
let admin;
test.before(async () => {
  s = await sunucuBaslat();
  e = await girisliIstemci(s.base, 'eczaci');
  admin = await girisliIstemci(s.base, 'admin');
});
test.after(async () => {
  await s?.kapat();
  fs.rmSync(klasor, { recursive: true, force: true });
});

async function xmlGonder(istemci, no, ettn, ek = '') {
  const yanit = await fetch(s.base + '/api/faturalar/xml' + ek, {
    method: 'POST', headers: { Cookie: istemci.cerez(), 'Content-Type': 'application/xml' }, body: xml(no, ettn)
  });
  return { status: yanit.status, data: await yanit.json() };
}

test('fotoğraf, PDF sayfaları ve XML aynı kimliği ve tek stok/cari hareketini kullanır', async () => {
  const foto = await e.post('/api/faturalar', { sayfalar: [sayfa(1)], qr: qr(NO) });
  assert.equal(foto.status, 201);
  await okumaBitince(e, foto.data.id);
  const pdf = await e.post('/api/faturalar', { belge_kaynagi: 'pdf', sayfalar: [sayfa(2)], qr: qr(NO) });
  const xmlSonuc = await xmlGonder(e, NO, ETTN);
  for (const sonuc of [pdf, xmlSonuc]) {
    assert.equal(sonuc.status, 409);
    assert.equal(sonuc.data.fatura_id, foto.data.id);
  }
  const fatura = (await e.get('/api/faturalar/' + foto.data.id)).data;
  assert.deepEqual(fatura.belge_ozetleri.map((x) => x.kaynak).sort(), ['foto', 'pdf', 'xml']);
  assert.equal(fatura.ettn, ETTN);
  assert.equal((await e.get('/api/faturalar?q=' + NO)).data.length, 1);

  const kontrol = (await e.get(`/api/faturalar/${foto.data.id}/kontrol`)).data;
  const onay = await e.put(`/api/faturalar/${foto.data.id}`, {
    onayla: true, kontrol_onay: kontrol.maddeler.filter((m) => m.sorun).map((m) => m.kod)
  });
  assert.equal(onay.status, 200, JSON.stringify(onay.data));

  const ilacId = Number(db.prepare("INSERT INTO ilaclar(ad) VALUES ('Deneme Urun 1')").run().lastInsertRowid);
  const tedId = Number(db.prepare("INSERT INTO tedarikciler(firma_adi, vergi_no) VALUES ('Deneme Depo 1', ?)").run(VKN).lastInsertRowid);
  const govde = { tedarikci_id: tedId, fatura_id: foto.data.id, kalemler: [{ ilac_id: ilacId, adet: 2, alis_fiyati: 50 }] };
  const kabul = await Promise.all([
    e.post('/api/mal-kabul', govde),
    e.post('/api/mal-kabul', { ...govde, fatura_id: null, fatura_no: NO, fatura_tarihi: TARIH, tedarikci_vkn: VKN, mukerrer_onay: true })
  ]);
  assert.deepEqual(kabul.map((r) => r.status).sort(), [201, 409]);
  const stok = db.prepare('SELECT belge_anahtari, adet FROM stok_hareketleri WHERE ilac_id = ?').all(ilacId);
  const cari = db.prepare('SELECT belge_anahtari, tutar FROM tedarikci_hareketleri WHERE tedarikci_id = ?').all(tedId);
  assert.equal(stok.length, 1);
  assert.equal(stok[0].adet, 2);
  assert.equal(cari.length, 1);
  assert.equal(cari[0].tutar, 110, 'cari borç maliyet toplamı değil, faturanın KDV dahil ödenecek tutarıdır');
  assert.ok(stok[0].belge_anahtari);
  assert.equal(stok[0].belge_anahtari, cari[0].belge_anahtari);
});

test('eşit toplamlı farklı numaralar ile diğer şubedeki aynı ETTN ayrı kalır', async () => {
  const no = 'DNM2026000000002';
  const digerNo = 'DNM2026000000022';
  const ettn = '12345678-1234-4567-8123-123456789022';
  const ilk = await xmlGonder(e, no, ettn);
  assert.equal(ilk.status, 201);
  const farkli = await xmlGonder(e, digerNo);
  assert.equal(farkli.status, 201);
  assert.notEqual(farkli.data.id, ilk.data.id);
  const subeId = Number(db.prepare("INSERT INTO subeler(ad) VALUES ('Deneme Sube 2')").run().lastInsertRowid);
  db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE rol = 'admin'").run(subeId);
  const yabanci = await xmlGonder(admin, no, ettn);
  assert.equal(yabanci.status, 201);
  assert.equal((await e.get('/api/faturalar/' + yabanci.data.id)).status, 404);
  assert.equal((await e.get('/api/faturalar/' + yabanci.data.id + '/sayfa/1')).status, 404);
  assert.equal((await xmlGonder(e, no, ettn, '?iliskili_fatura_id=' + yabanci.data.id)).status, 404);
});

test('eşzamanlı görsel tekrarı farklı istek anahtarlarına rağmen bir kayıt bırakır', async () => {
  const govde = { sayfalar: [sayfa(3)] };
  const sonuclar = await Promise.all(['deneme-a', 'deneme-b', 'deneme-c'].map((anahtar) =>
    e.post('/api/faturalar', govde, { 'Idempotency-Key': anahtar })));
  assert.deepEqual(sonuclar.map((r) => r.status).sort(), [201, 409, 409]);
  const id = sonuclar.find((r) => r.status === 201).data.id;
  assert.ok(sonuclar.filter((r) => r.status === 409).every((r) => r.data.fatura_id === id));
});

test('eksik kimlik olası aday gösterir ve yalnızca seçilen adayla ilişkilendirilir', async () => {
  const no = 'DNM2026000000003';
  const foto = await e.post('/api/faturalar', { sayfalar: [sayfa(4)], qr: JSON.stringify({ vkntckn: VKN, no, tarih: TARIH }) });
  assert.equal(foto.status, 201);
  const aday = await xmlGonder(e, no);
  assert.equal(aday.status, 409);
  assert.equal(aday.data.kod, 'olasi_mukerrer');
  assert.deepEqual(aday.data.adaylar.map((x) => x.id), [foto.data.id]);
  assert.equal((await xmlGonder(e, 'DNM2026000000033', null, '?iliskili_fatura_id=' + foto.data.id)).data.kod, 'olasi_mukerrer');
  assert.equal((await e.get('/api/faturalar/' + foto.data.id)).data.belge_ozetleri.length, 1);
  assert.equal((await xmlGonder(e, no, null, '?iliskili_fatura_id=' + foto.data.id)).data.fatura_id, foto.data.id);
  assert.equal((await e.get('/api/faturalar?q=' + no)).data.length, 1);
});

test('eski kayıtta içerik özeti olmasa da belge bulunur ve yeni özet yedekten döner', async () => {
  const no = 'DNM2026000000004';
  const { lastInsertRowid: id } = db.prepare(`INSERT INTO faturalar
    (sube_id, kaynak, durum, tedarikci_vkn, fatura_no, tarih, toplam, para_birimi)
    VALUES (1, 'foto', 'okundu', ?, ?, ?, 110, 'TRY')`).run(VKN, no, TARIH);
  const sonuc = await xmlGonder(e, no);
  assert.equal(sonuc.status, 409);
  assert.equal(sonuc.data.fatura_id, id);
  const { tablolar, ayarlar } = JSON.parse(JSON.stringify(yedekVerisi()));
  const kayit = tablolar.faturalar.find((f) => f.id === id);
  assert.equal(JSON.parse(kayit.belge_ozetleri)[0].kaynak, 'xml');
  db.prepare("UPDATE faturalar SET belge_ozetleri = '[]' WHERE id = ?").run(id);
  geriYukle(tablolar, ayarlar);
  assert.equal(db.prepare('SELECT belge_ozetleri FROM faturalar WHERE id = ?').get(id).belge_ozetleri, kayit.belge_ozetleri);
});

test('fotoğraf okunduktan sonra aynı fotoğraf kimliksiz tekrar gönderilirse ikinci fatura oluşmaz', async () => {
  const gorsel = sayfa(5);
  const ilk = await e.post('/api/faturalar', { sayfalar: [gorsel] });
  assert.equal(ilk.status, 201);
  await okumaBitince(e, ilk.data.id);
  assert.equal((await e.put('/api/faturalar/' + ilk.data.id, { fatura_no: 'DNM2026000000005', tarih: TARIH })).status, 200);
  const tekrar = await e.post('/api/faturalar', { sayfalar: [gorsel] });
  assert.equal(tekrar.status, 409);
  assert.equal(tekrar.data.kod, 'kesin_mukerrer');
  assert.equal(tekrar.data.fatura_id, ilk.data.id);
});
