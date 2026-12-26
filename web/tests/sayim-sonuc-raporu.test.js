const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { xlsxOku } = require('../server/xlsxOku');
const { pdfMetniCikar } = require('../server/faturaBelge');
const { db } = require('../server/db');

const GS = '\x1d';
const kod = (gtin, { seri, lot = 'L1', skt = '290131' } = {}) => `01${gtin.padStart(14, '0')}${seri ? '21' + seri + GS : ''}17${skt}10${lot}`;
const CIHAZ = '8691234500017';
const ILAC = '8691234500024';

test('sonuç raporu ekranlarla aynı rakamları verir; verilmeyen bölüm ve bitmemiş sayım açıkça yazılır', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const urun = async (ad, barkod, tip, alis, stok) => {
      const u = await eczaci.post('/api/ilaclar', { ad, barkod, urun_tipi: tip, alis_fiyati: alis, satis_fiyati: 90, stok });
      assert.equal(u.status, 201, JSON.stringify(u.data));
    };
    await urun('=1+1 Deneme Cihaz', CIHAZ, 'medikal', 10.25, 5);
    await urun('Deneme İlaç', ILAC, 'ilac', 7.5, 1);
    const sayim = (await eczaci.post('/api/sayimlar', { tur: 'karekod', aciklama: 'Yıl sonu denemesi' })).data;
    const url = '/api/sayimlar/' + sayim.id;
    const raf = '/api/raf-sayim/' + sayim.id;
    const okuma = await eczaci.post(raf + '/okumalar', {
      bolum: { istemci_id: randomUUID(), ad: 'Deneme rafı', durum: 'bitti' },
      okumalar: [kod(CIHAZ), kod(CIHAZ), kod(ILAC, { seri: 'I1', skt: '200131' }), kod(ILAC, { seri: 'I2' }), kod(ILAC, { seri: 'I3' }), kod('8690000000009', { seri: 'Y1' })]
        .map((ham) => ({ id: randomUUID(), ham }))
    });
    assert.equal(okuma.status, 200, JSON.stringify(okuma.data));

    const indir = async (format, istemci = eczaci) => {
      const r = await fetch(`${s.base}${raf}/sonuc-raporu?format=${format}`, { headers: { Cookie: istemci.cerez() } });
      return { status: r.status, tip: r.headers.get('content-type'), ad: r.headers.get('content-disposition'), govde: Buffer.from(await r.arrayBuffer()) };
    };
    const oku = async () => {
      const r = await indir('xlsx');
      assert.equal(r.status, 200, r.govde.toString().slice(0, 300));
      const kitap = xlsxOku(r.govde);
      const satirlar = (ad) => {
        const sayfa = kitap.find((x) => x.ad === ad);
        assert.ok(sayfa, `${ad} yok: ${kitap.map((x) => x.ad)}`);
        return sayfa.satirlar.map((x) => x.map((h) => (h == null ? '' : String(h))));
      };
      const ozet = Object.fromEntries(satirlar('Özet').map(([a, b]) => [a, b]));
      return { satirlar, ozet };
    };

    assert.deepEqual([(await indir('pdf', kasiyer)).status, (await indir('csv')).status], [403, 400]);

    // Açık sayım, dosya yüklenmemiş
    let r = await oku();
    assert.match(r.ozet.Durum, /KESİN DEĞİL/);
    assert.deepEqual(r.satirlar('İTS karşılaştırması'), [['Durum'], ['İTS dosyası yüklenmedi']]);
    assert.deepEqual(r.satirlar('ÜTS karşılaştırması'), [['Durum'], ['ÜTS dosyası yüklenmedi']]);
    const pdfAcik = await pdfMetniCikar((await indir('pdf')).govde);
    assert.match(JSON.stringify(pdfAcik), /KESİN DEĞİL/);

    const its = (await eczaci.post(url + '/its-karsilastir', { metin: `GTIN;Seri No\n${ILAC};I1\n${ILAC};I9` })).data;
    const uts = (await eczaci.post(url + '/uts-karsilastir', { metin: `Ürün No;Lot No;Adet\n${CIHAZ};L1;3\n${CIHAZ};L7;1` })).data;
    const { ozet: sonuc } = (await eczaci.get(raf + '/sonuc')).data;
    const skt = (await eczaci.get(raf + '/skt-raporu')).data;
    r = await oku();
    assert.deepEqual([sonuc.eksik_degeri, sonuc.fazla_degeri, sonuc.fark_degeri], [30.75, 15, -15.75]);
    assert.deepEqual(['Sayılan ürün', 'Sayılan kutu', 'Eksik ürün / adet', 'Eksik tutarı (alış)', 'Fazla ürün / adet', 'Fazla tutarı (alış)', 'Net fark (alış)', 'SKT’si geçmiş kutu', 'Sistemde olmayan ürün / kutu', 'Stokta görünüp sayılmayan ürün'].map((a) => r.ozet[a]),
      [sonuc.sayilan_urun, sonuc.sayilan_kutu, `${sonuc.eksik} / ${sonuc.eksik_adet}`, sonuc.eksik_degeri, `${sonuc.fazla} / ${sonuc.fazla_adet}`, sonuc.fazla_degeri, sonuc.fark_degeri, skt.ozet.gecmis, `${sonuc.sistemde_yok} / ${sonuc.sistemde_yok_kutu}`, sonuc.sayilmayan].map(String));
    assert.equal(skt.ozet.gecmis, 1);
    assert.match(r.ozet.Raflar, /1 raf, 1 tanesi bitti: Deneme rafı/);
    assert.match(r.ozet['Sayım'], /Yıl sonu denemesi/);
    assert.deepEqual(r.satirlar('Stok farkları').slice(1).map((x) => [x[0], x[3], x[4], x[5], x[6]]).sort(),
      [['=1+1 Deneme Cihaz', '5', '2', '-3', '-30.75'], ['Deneme İlaç', '1', '3', '2', '15']]);
    assert.deepEqual(r.satirlar('SKT aralıkları').slice(1), skt.ozet.araliklar.map((a) => [a.etiket, String(a.kutu)]));
    assert.equal(r.satirlar('Sistemde olmayan ürünler').length, 2);
    const say = (ad) => Object.fromEntries(r.satirlar(ad).slice(1));
    assert.deepEqual([say('İTS özeti')['Eşleşen'], say('İTS özeti')['İTS’de var, rafta yok']], [its.eslesen.length, its.its_var.length].map(String));
    assert.deepEqual([say('ÜTS özeti')['Adet farklı'], say('ÜTS özeti')['ÜTS’de var, sayımda yok']], [uts.adet_farkli.length, uts.uts_var.length].map(String));
    assert.equal(r.satirlar('İTS farkları').length - 1, its.rafta_var.length + its.its_var.length);
    assert.equal(r.satirlar('ÜTS farkları').length - 1, uts.adet_farkli.length + uts.uts_var.length);

    // Formül gibi başlayan ürün adı metin hücresi kalır
    const { zipDosyalari, dosyaOku } = require('../server/xlsxOku');
    const xlsx = (await indir('xlsx')).govde;
    const dosyalar = zipDosyalari(xlsx);
    for (const ad of dosyalar.keys()) if (/worksheets\/sheet/.test(ad)) assert.doesNotMatch(dosyaOku(xlsx, dosyalar, ad), /<f[ >]/);

    const pdf = await indir('pdf');
    assert.deepEqual([pdf.status, pdf.tip, pdf.govde.subarray(0, 5).toString()], [200, 'application/pdf', '%PDF-']);
    assert.match(pdf.ad, /sayim-\d+-sonuc-raporu\.pdf/);
    if (process.env.ECZAM_RAPOR_CIKTI) fs.writeFileSync(process.env.ECZAM_RAPOR_CIKTI, pdf.govde);

    // Tamamlanan sayımda kesin değil uyarısı kalkar, farklar kapanıştaki değerlerle kalır
    for (const k of (await eczaci.get(raf + '/sonuc')).data.kontroller) {
      assert.equal((await eczaci.post(`${raf}/kontroller/${k.id}/coz`, { gerekce: 'Deneme kontrol incelemesi tamamlandı' })).status, 200);
    }
    const kapanis = await eczaci.post(url + '/tamamla', { skt_incelendi: true });
    assert.equal(kapanis.status, 200, JSON.stringify(kapanis.data));
    r = await oku();
    assert.equal(r.ozet.Durum, 'Tamamlandı');
    assert.deepEqual([r.ozet['Eksik tutarı (alış)'], (await eczaci.get(raf + '/sonuc')).data.ozet.eksik_degeri], ['30.75', 30.75]);

    const ikinci = Number(db.prepare("INSERT INTO subeler(ad) VALUES ('İkinci şube')").run().lastInsertRowid);
    db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE rol = 'eczaci'").run(ikinci);
    assert.equal((await indir('xlsx')).status, 404);
    db.prepare("UPDATE sayimlar SET durum = 'iptal' WHERE id = ?").run(sayim.id);
    assert.equal((await indir('xlsx', admin)).status, 400);
  } finally {
    await s.kapat();
  }
});
