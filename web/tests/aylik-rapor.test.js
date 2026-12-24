const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { ayarKaydet, oncekiAy, raporVerisi, tekSayfaVerisi, tekSayfaSatirlari, zamaniGeldiyseGonder } = require('../server/aylikRapor');

test('aylık rapor yerel ayı, şubeyi, SKT imhasını ve tek PDF e-postasını kapsar', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const ayarYolu = '/api/aylik-rapor/ayar';
    assert.equal((await kasiyer.get(ayarYolu)).status, 403);
    assert.equal((await eczaci.get('/api/aylik-rapor/pdf')).status, 403);
    assert.equal((await admin.put(ayarYolu, { adres: 'hatalı', saat: '08:00', aktif: true })).status, 400);
    assert.equal((await admin.put(ayarYolu, { adres: 'yonetici@example.invalid', saat: '08:00', aktif: true })).status, 200);
    assert.equal((await admin.get('/api/aylik-rapor/pdf?ay=2024-13')).status, 400);

    const tarih = '2024-01-31 20:30:00';
    const kayit = db.prepare(`INSERT INTO satislar (sube_id, toplam_tutar, tarih, kullanici_id)
      VALUES (1, 15, ?, (SELECT id FROM kullanicilar WHERE kullanici_adi = 'admin'))`).run(tarih);
    db.prepare(`INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, ara_toplam, alis_fiyati, oneri)
      VALUES (?, 1, 'Test ürünü', 1, 15, 15, 30, 1)`).run(kayit.lastInsertRowid);
    db.prepare("INSERT INTO satislar (sube_id, toplam_tutar, tarih) VALUES (1, 99, '2024-01-31 22:30:00')").run();
    db.prepare("INSERT INTO satislar (sube_id, toplam_tutar, tarih) VALUES (2, 500, ?)").run(tarih);
    const imha = db.prepare("INSERT INTO imhalar (sube_id, yontem, tarih) VALUES (1, 'diger', ?)").run(tarih);
    db.prepare(`INSERT INTO imha_kalemleri (imha_id, ilac_id, ilac_adi, skt, adet, birim_maliyet)
      VALUES (?, 1, 'Test ürünü', '2024-01-20', 3, 2.5)`).run(imha.lastInsertRowid);
    const r = raporVerisi(1, '2024-01');
    assert.equal(r.ozet.net_hasilat, 15);
    assert.equal(r.zararli[0].zararina_adet, 1);
    assert.equal(r.personel[0].oneri_adedi, 1);
    assert.equal(r.skt.kayip, 7.5);
    assert.equal(oncekiAy(new Date('2024-01-01T08:00:00Z')), '2023-12');
    const pdf = await fetch(s.base + '/api/aylik-rapor/pdf?ay=2024-01', { headers: { Cookie: admin.cerez() } });
    assert.equal(pdf.status, 200);
    assert.match(pdf.headers.get('content-disposition'), /eczam-yonetici-raporu-2024-01\.pdf/);
    assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 4).toString(), '%PDF');

    const ozetPdf = await fetch(s.base + '/api/aylik-rapor/pdf?ay=2024-01&tur=ozet', { headers: { Cookie: admin.cerez() } });
    assert.equal(ozetPdf.status, 200);
    assert.match(ozetPdf.headers.get('content-disposition'), /eczam-aylik-ozet-2024-01\.pdf/);
    const ozetGovde = Buffer.from(await ozetPdf.arrayBuffer()).toString('latin1');
    assert.equal((ozetGovde.match(/\/Type \/Page\b(?!s)/g) || []).length, 1, 'özet tek sayfaya sığar');
    const satirlar = tekSayfaSatirlari(tekSayfaVerisi(1, '2024-01'));
    const net = satirlar.find((r) => r.olcut === 'Net satış');
    assert.equal(net.deger, '15,00 TL');
    assert.equal(net.fark, '+15,00 TL');
    assert.equal(satirlar.find((r) => r.olcut === 'Brüt kâr').fark, '-15,00 TL');

    ayarKaydet(2, { aktif: false, adres: 'diger@example.invalid', saat: '08:00' });
    const iletiler = [];
    const smtp = { sendMail: async (veri) => iletiler.push(veri) };
    assert.deepEqual(await zamaniGeldiyseGonder(new Date('2024-02-01T07:59:00Z'), smtp), []);
    const zaman = new Date('2024-02-01T08:00:00Z');
    await Promise.all([zamaniGeldiyseGonder(zaman, smtp), zamaniGeldiyseGonder(zaman, smtp)]);
    assert.equal(iletiler.length, 1);
    assert.equal(iletiler[0].to, 'yonetici@example.invalid');
    assert.equal(iletiler[0].attachments[0].content.subarray(0, 4).toString(), '%PDF');
    assert.equal((await admin.get(ayarYolu)).data.son_gonderim.durum, 'gonderildi');
  } finally {
    await s.kapat();
  }
});
