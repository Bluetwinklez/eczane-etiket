const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const kamuXml = require('../server/kamu/xml');
const medula = require('../server/kamu/medula');
const its = require('../server/kamu/its');

const GS = '\x1d';
const kod = (seri) => `010869950401001221${seri}${GS}17301231${GS}10L1`;

let sunucu;
let admin;
let eczaci;
let kasiyer;
let ilacId;
let istekler = [];
let cevap = () => '';

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  ilacId = (await admin.get('/api/ilaclar?q=8699504010012')).data[0].id;
  await admin.post(`/api/ilaclar/${ilacId}/stok`, { tip: 'giris', adet: 50, parti_no: 'L1', skt: '2030-12-31' });
  kamuXml.ayarla({
    fetch: async (url, secenek) => {
      istekler.push({ url, ...secenek });
      const c = cevap(url, secenek);
      return { ok: c.status ? c.status < 400 : true, status: c.status || 200, text: async () => c.govde ?? c };
    }
  });
});
after(() => sunucu.kapat());

const stok = async (id) => (await admin.get(`/api/ilaclar/${id}`)).data.stok;

test('yetki ve ayar dogrulama', async () => {
  assert.equal((await kasiyer.get('/api/kamu/durum')).status, 403);
  assert.equal((await eczaci.get('/api/kamu/durum')).status, 200);
  assert.equal((await eczaci.put('/api/kamu/its/ayar', { mod: 'deneme' })).status, 403, 'ayar yalnizca yonetici');
  assert.equal((await admin.put('/api/kamu/its/ayar', { gln: '123' })).status, 400);
  assert.equal((await admin.put('/api/kamu/its/ayar', { mod: 'canli' })).status, 400, 'GLN olmadan canli olmaz');
  assert.equal((await admin.put('/api/kamu/its/ayar', { adresler: { satis: 'http://x' } })).status, 400, 'https zorunlu');
  for (const kotu of ['https://saldirgan.com/its', 'https://saglik.gov.tr.saldirgan.com/x', 'https://kul:sif@its.gov.tr/x', 'https://its.gov.tr:8443/x']) {
    assert.equal((await admin.put('/api/kamu/its/ayar', { adresler: { satis: kotu } })).status, 400, kotu);
  }
  assert.equal((await admin.put('/api/kamu/its/ayar', { adresler: { satis: 'https://its2.saglik.gov.tr/x' } })).status, 200);
  await admin.put('/api/kamu/its/ayar', { adresler: { satis: '' } });
  assert.equal((await admin.put('/api/kamu/medula/ayar', { eczane_kodu: 'abc' })).status, 400);
  const d = (await admin.get('/api/kamu/durum')).data;
  assert.equal(d.medula.mod, 'kapali');
  assert.equal(d.its.mod, 'kapali');
  assert.equal(d.its.kimlik_var, false);
});

test('ITS kapaliyken karekodlu satis kuyruga girmez', async () => {
  const s = await admin.post('/api/satislar', { kalemler: [{ ilac_id: ilacId, adet: 1 }], karekodlar: [kod('K0')] });
  assert.equal(s.status, 201);
  assert.equal((await admin.get('/api/kamu/its/kuyruk')).data.length, 0);
});

test('ITS deneme modu: elden satis ve iadesi kuyruga girer, gonderilir; SGK satisi girmez', async () => {
  await admin.put('/api/kamu/its/ayar', { mod: 'deneme', gln: '8680001000001', elden_gln: '0869000000000' });
  const s = (await admin.post('/api/satislar', { kalemler: [{ ilac_id: ilacId, adet: 1 }], karekodlar: [kod('D1')] })).data;
  await admin.post('/api/satislar', { kalemler: [{ ilac_id: ilacId, adet: 1 }], karekodlar: [kod('SGK1')], sgk_recete: true, odeme_tipi: 'sgk' });
  let kuyruk = (await admin.get('/api/kamu/its/kuyruk')).data;
  assert.deepEqual(kuyruk.map((k) => [k.tip, k.seri_no]), [['satis', 'D1']]);
  assert.equal(kuyruk[0].deneme_kaydi, 1);
  const iade = await admin.post('/api/iadeler', { satis_id: s.id, kalemler: [{ satis_kalem_id: s.kalemler[0].id, adet: 1 }], karekodlar: [kod('D1')] });
  assert.equal(iade.status, 201, JSON.stringify(iade.data));
  kuyruk = (await admin.get('/api/kamu/its/kuyruk?durum=bekliyor')).data;
  assert.deepEqual(kuyruk.map((k) => k.tip).sort(), ['satis', 'satis_iptal']);
  const r = (await admin.post('/api/kamu/its/gonder')).data;
  assert.equal(r.basarili, 2);
  assert.equal(istekler.length, 0, 'deneme modunda ag kullanilmaz');
  assert.equal((await admin.get('/api/kamu/its/kuyruk?durum=gonderildi')).data.length, 2);
  // Canliya gecince deneme kayitlari gonderilmez; temizlenebilir
  const d = (await admin.get('/api/kamu/durum')).data.its;
  assert.equal(d.deneme_kaydi, 2);
  assert.equal(d.kuyruk.gonderildi || 0, 0, 'gercek sayaca girmez');
  assert.equal((await eczaci.del('/api/kamu/its/deneme-kayitlari')).status, 403);
  assert.equal((await admin.del('/api/kamu/its/deneme-kayitlari')).data.silinen, 2);
});

test('ITS canli: kilavuzdaki SOAP zarfi gider; urun bazli red ve baglanti hatasi ayrilir', async () => {
  await admin.put('/api/kamu/its/ayar', {
    mod: 'canli', gln: '8680001000001', elden_gln: '0869000000000',
    adresler: { satis: 'https://its2.saglik.gov.tr/EczaneSatis', alim: 'https://its2.saglik.gov.tr/Receipt' }
  });
  await admin.post('/api/satislar', { kalemler: [{ ilac_id: ilacId, adet: 2 }], karekodlar: [kod('C1'), kod('C2')] });
  // Sifre yok: hata, tekrar denenecek
  let r = (await admin.post('/api/kamu/its/gonder')).data;
  assert.equal(r.hatali, 2);
  let hatali = (await admin.get('/api/kamu/its/kuyruk?durum=hata')).data;
  assert.match(hatali[0].son_hata, /ITS_KULLANICI/);
  assert.ok(hatali[0].sonraki_deneme);

  process.env.ITS_KULLANICI = 'eczane1';
  process.env.ITS_SIFRE = 'gizli';
  try {
    for (const h of hatali) await admin.post(`/api/kamu/its/${h.id}/tekrar`);
    istekler = [];
    cevap = () => `<S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body>
      <ns2:EczaneSatisBildirimCevap xmlns:ns2="http://its.iegm.gov.tr/bildirim/BR/v1/Satis/EczaneSatis"><BILDIRIMID>11020</BILDIRIMID><URUNLER>
      <URUNDURUM><GTIN>08699504010012</GTIN><SN>C1</SN><UC>00000</UC></URUNDURUM>
      <URUNDURUM><GTIN>08699504010012</GTIN><SN>C2</SN><UC>10203</UC></URUNDURUM></URUNLER></ns2:EczaneSatisBildirimCevap></S:Body></S:Envelope>`;
    r = (await admin.post('/api/kamu/its/gonder')).data;
    assert.equal(r.basarili, 1);
    assert.equal(r.hatali, 1);
    assert.equal(istekler.length, 1, 'ayni satisin kutulari tek bildirimde');
    const i = istekler[0];
    assert.equal(i.url, 'https://its2.saglik.gov.tr/EczaneSatis');
    assert.equal(i.headers.Authorization, 'Basic ' + Buffer.from('eczane1:gizli').toString('base64'));
    assert.match(i.body, /xmlns:its="http:\/\/its\.iegm\.gov\.tr\/bildirim\/BR\/v1\/Satis\/EczaneSatis"/);
    assert.match(i.body, /<its:EczaneSatisBildirim><DT>S<\/DT><FR>8680001000001<\/FR><TO>0869000000000<\/TO>/);
    assert.match(i.body, /<URUN><GTIN>08699504010012<\/GTIN><BN>L1<\/BN><SN>C1<\/SN><XD>2030-12-31<\/XD><\/URUN>/);
    const red = (await admin.get('/api/kamu/its/kuyruk?durum=reddedildi')).data;
    assert.equal(red[0].seri_no, 'C2');
    assert.match(red[0].son_hata, /bulunamadı/);
    assert.equal((await admin.get('/api/kamu/its/kuyruk?durum=gonderildi')).data.find((k) => k.seri_no === 'C1').bildirim_no, '11020');

    // SOAP Fault: FC/FM okunur
    await admin.post(`/api/kamu/its/${red[0].id}/tekrar`);
    cevap = () => ({ status: 500, govde: `<S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body><S:Fault><faultcode>S:Server</faultcode><faultstring>x</faultstring>
      <detail><ns2:BildirimHata xmlns:ns2="y"><FC>11004</FC><FM>Yanlış GTIN Numarası</FM></ns2:BildirimHata></detail></S:Fault></S:Body></S:Envelope>` });
    await admin.post('/api/kamu/its/gonder');
    hatali = (await admin.get('/api/kamu/its/kuyruk?durum=hata')).data;
    assert.equal(hatali[0].uyari_kodu, '11004');
    assert.match(hatali[0].son_hata, /Yanlış GTIN/);
  } finally {
    delete process.env.ITS_KULLANICI;
    delete process.env.ITS_SIFRE;
  }
});

test('ITS elle bildirim: devir ve deaktivasyon zarfi', async () => {
  assert.equal((await admin.post('/api/kamu/its/bildirim', { tip: 'devir', togln: '1', karekodlar: [kod('V1')] })).status, 400);
  assert.equal((await kasiyer.post('/api/kamu/its/bildirim', { tip: 'devir' })).status, 403);
  assert.equal((await admin.post('/api/kamu/its/bildirim', { tip: 'devir', togln: '8680002345678', karekodlar: [kod('V1')] })).status, 201);
  assert.equal((await admin.post('/api/kamu/its/bildirim', { tip: 'deaktivasyon', ds: '3', aciklama: 'Kırıldı', karekodlar: [kod('V2')] })).status, 201);
  const a = its.ayarlar(1);
  const devir = its.istekGovdesi('devir', a, [{ gtin: '08699504010012', seri_no: 'V1', parti_no: 'L1', skt: '2030-12-31', togln: '8680002345678' }]);
  assert.match(devir, /<its:TransferRequest><TOGLN>8680002345678<\/TOGLN><PRODUCTS><PRODUCT><GTIN>08699504010012<\/GTIN>/);
  const deak = its.istekGovdesi('deaktivasyon', a, [{ gtin: '8699504010012', seri_no: 'V2', parti_no: 'L1', ds: '03', belge: JSON.stringify({ ISACIKLAMA: 'Kırıldı' }) }]);
  assert.match(deak, /<DT>D<\/DT><FR>8680001000001<\/FR><DS>03<\/DS><ISACIKLAMA>Kırıldı<\/ISACIKLAMA>/);
  assert.match(deak, /<GTIN>08699504010012<\/GTIN>/, '14 haneye tamamlanir');
  await admin.put('/api/kamu/its/ayar', { mod: 'kapali' });
});

const medulaYaniti = (gun) => `<?xml version="1.0"?><S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body>
  <ns2:gunlukStokBilgisiSorgulamaResponse xmlns:ns2="http://servisler.ws.eczane.gss.sgk.gov.tr"><gunlukStokBilgisiSorgulamaReturn>
    <sonucKodu>0</sonucKodu><sonucMesaji>İşlem başarılı</sonucMesaji>
    <receteListesi><receteNo>1A2B3C</receteNo><receteTarihi>${gun}</receteTarihi><ilacAlimTarihi>${gun}</ilacAlimTarihi><kapsamTuru>1</kapsamTuru>
      <receteTuru>5</receteTuru><karekodVar>E</karekodVar><eczaneIndirimTutari>1.5</eczaneIndirimTutari><ilacKatilimPayiTutari>12.4</ilacKatilimPayiTutari>
      <toplamTutar>180.75</toplamTutar><odenecekTutar>166.85</odenecekTutar></receteListesi>
    <receteIlacListesi><receteNo>1A2B3C</receteNo><barkod>8699504010012</barkod><adet>2</adet><raporlu>H</raporlu><toplamTutar>120.50</toplamTutar><ilacAdi>KATALOG İLACI</ilacAdi></receteIlacListesi>
    <receteIlacListesi><receteNo>1A2B3C</receteNo><barkod>8690000000999</barkod><adet>1</adet><raporlu>E</raporlu><toplamTutar>60.25</toplamTutar><ilacAdi>YENİ İLAÇ &amp; ŞURUP</ilacAdi></receteIlacListesi>
    <receteKarekodListesi><receteNo>1A2B3C</receteNo><gtin>8699504010012</gtin><sn>MED1</sn><bn>L1</bn><xd>31.12.2030</xd></receteKarekodListesi>
    <receteSilinenListesi><receteNo>ESKI1</receteNo></receteSilinenListesi>
  </gunlukStokBilgisiSorgulamaReturn></ns2:gunlukStokBilgisiSorgulamaResponse></S:Body></S:Envelope>`;

test('Medula yaniti resmi semaya gore cozulur; hata kodu ve Fault ayrilir', () => {
  const v = medula.yanitiCoz(medulaYaniti('05.12.2026'));
  assert.equal(v.receteler.length, 1);
  const r = v.receteler[0];
  assert.equal(r.recete_turu, 'yesil');
  assert.equal(r.alim_tarihi, '2026-12-05');
  assert.equal(r.toplam, 180.75);
  assert.equal(r.ilaclar[1].ad, 'YENİ İLAÇ & ŞURUP');
  assert.equal(r.ilaclar[1].raporlu, true);
  assert.deepEqual(r.karekodlar[0], { gtin: '8699504010012', seri_no: 'MED1', parti_no: 'L1', skt: '2030-12-31' });
  assert.deepEqual(v.silinen, ['ESKI1']);
  assert.throws(() => medula.yanitiCoz('<x><sonucKodu>1009</sonucKodu><sonucMesaji>Eczane kodu hatalı</sonucMesaji></x>'), /Eczane kodu hatalı/);
});

test('Medula deneme modu yalnizca onizler: satis, stok, recete kaydi olusmaz', async () => {
  assert.equal((await admin.post('/api/kamu/medula/esitle', {})).status, 400, 'kapaliyken');
  await admin.put('/api/kamu/medula/ayar', { mod: 'deneme' });
  const satisOnce = (await admin.get('/api/raporlar/recete-defteri')).data.length;
  const r1 = (await eczaci.post('/api/kamu/medula/esitle', {})).data;
  assert.equal(r1.onizleme, true);
  assert.equal(r1.aktarilan, 0);
  assert.equal(r1.receteler.length, 1);
  assert.equal((await admin.get('/api/raporlar/recete-defteri')).data.length, satisOnce, 'satis olusmadi');
  assert.equal((await admin.get('/api/kamu/medula/receteler')).data.length, 0);
  assert.equal((await admin.post('/api/kamu/medula/esitle', { tarih: '2999-01-01' })).status, 400);
});

test('Medula canli: WS-Security + Basic, resmi alan adlari; recete satis olur, stok ve karekod islenir', async () => {
  await admin.put('/api/kamu/medula/ayar', { mod: 'canli', eczane_kodu: '12345678' });
  assert.match((await admin.post('/api/kamu/medula/esitle', {})).data.error, /MEDULA_KULLANICI/);
  process.env.MEDULA_KULLANICI = '1234567890';
  process.env.MEDULA_SIFRE = 'p<&>';
  try {
    istekler = [];
    cevap = () => medulaYaniti('05.12.2026');
    const once = await stok(ilacId);
    const r = (await admin.post('/api/kamu/medula/esitle', { tarih: '2026-12-05' })).data;
    assert.equal(r.aktarilan, 1, JSON.stringify(r));
    assert.equal(r.yeni_kart, 1);
    const satirlar = require('../server/db').db.prepare('SELECT sk.satista_receteli AS satista, i.receteli AS urunde FROM satis_kalemleri sk JOIN ilaclar i ON i.id = sk.ilac_id WHERE sk.satis_id = ?').all(r.satislar[0]);
    assert.equal(satirlar.length, 2);
    assert.ok(satirlar.every((k) => k.satista === k.urunde), 'reçete durumu satırda saklanır');
    const i = istekler[0];
    assert.equal(i.url, 'https://medeczane.sgk.gov.tr/medula/eczane/eczaneStokIslemleriWS');
    assert.equal(i.headers.SOAPAction, '"gunlukStokBilgisiSorgulama"');
    assert.match(i.headers.Authorization, /^Basic /);
    assert.match(i.body, /<wsse:Username>1234567890<\/wsse:Username>/);
    assert.match(i.body, /PasswordText">p&lt;&amp;&gt;<\/wsse:Password>/, 'sifre XML kacislidir');
    assert.match(i.body, /<ser:gunlukStokBilgisiSorgulama><arg0><receteSonIslemTarihi>05\.12\.2026<\/receteSonIslemTarihi><eczaneKodu>12345678<\/eczaneKodu><\/arg0>/);

    assert.equal(await stok(ilacId), once - 2);
    const defter = (await admin.get('/api/raporlar/recete-defteri')).data.find((x) => x.recete_no === '1A2B3C');
    assert.ok(defter);
    assert.match(defter.ilaclar, /YENİ İLAÇ & ŞURUP x1/);
    const liste = (await admin.get('/api/kamu/medula/receteler')).data;
    assert.equal(liste.find((x) => x.recete_no === '1A2B3C').katilim_payi, 12.4);
    const hareket = (await admin.get('/api/its/hareketler')).data;
    assert.ok(JSON.stringify(hareket).includes('MED1'), 'Medula karekodu deftere yazildi');
    assert.equal((await admin.get('/api/kamu/its/kuyruk')).data.filter((k) => k.seri_no === 'MED1').length, 0, 'Medula satisi ITS kuyruguna girmez');

    // Ikinci kez: atlanir; Fault gelirse anlasilir hata
    assert.equal((await admin.post('/api/kamu/medula/esitle', { tarih: '2026-12-05' })).data.atlanan, 1);
    cevap = () => ({ status: 500, govde: '<S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body><S:Fault><faultcode>S:Client</faultcode><faultstring>Kullanıcı adı veya şifre hatalı</faultstring></S:Fault></S:Body></S:Envelope>' });
    const h = await admin.post('/api/kamu/medula/esitle', { tarih: '2026-12-05' });
    assert.equal(h.status, 400);
    assert.match(h.data.error, /şifre hatalı/);
  } finally {
    delete process.env.MEDULA_KULLANICI;
    delete process.env.MEDULA_SIFRE;
    await admin.put('/api/kamu/medula/ayar', { mod: 'kapali' });
  }
});
