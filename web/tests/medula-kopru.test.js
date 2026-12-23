const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');

test('yerel aktarım kullanıcıya aittir, yinelenen aktarım tek kayıt oluşturur ve eski eşleştirme iptal olur', async () => {
  const server = await sunucuBaslat();
  try {
    const owner = await girisliIstemci(server.base, 'eczaci');
    const other = await girisliIstemci(server.base, 'admin');
    const cashier = await girisliIstemci(server.base, 'kasiyer');
    const url = '/api/medula-kopru';
    assert.equal((await cashier.post(url + '/esle')).status, 403);
    const {key} = (await owner.post(url + '/esle')).data;
    const send = (origin = 'https://medeczane.sgk.gov.tr') => fetch(server.base + url + '/aktar', {method:'POST', headers:{Origin:origin,'X-Medula-Key':key,'Content-Type':'application/json'}, body:JSON.stringify({metin:'Sentetik ilaç 1x1'})});
    const accepted = await send();
    assert.equal(accepted.status, 201);
    assert.equal(accepted.headers.get('access-control-allow-origin'), 'https://medeczane.sgk.gov.tr');
    assert.equal((await send('https://medula.sgk.gov.tr')).status, 200);
    assert.equal((await send('https://example.invalid')).status, 403);
    const list = (await owner.get(url + '/gelen')).data;
    assert.equal(list.length, 1);
    const item = url + '/gelen/' + list[0].id;
    assert.equal((await other.post(item + '/ac')).status, 404);
    assert.equal((await owner.post(item + '/ac')).data.metin, 'Sentetik ilaç 1x1');
    assert.equal((await owner.del(item)).status, 204);
    await owner.post(url + '/esle');
    assert.equal((await send()).status, 403);
  } finally { await server.kapat(); }
});

test('aynı aktarımı ikinci kez satmak stoktan tekrar düşmez', async () => {
  const server = await sunucuBaslat();
  try {
    const owner = await girisliIstemci(server.base, 'eczaci');
    const {db} = require('../server/db');
    const product = db.prepare('SELECT ilac_id,stok FROM ilac_stok WHERE sube_id=1 AND stok>2 LIMIT 1').get();
    const body = {yerel_aktarim_id:require('node:crypto').randomUUID(), recete_no:'TEST001', kalemler:[{ilac_id:product.ilac_id,adet:1,kullanim:'1x1 tok'}]};
    assert.equal((await owner.post('/api/satislar',body)).status,201);
    assert.equal((await owner.post('/api/satislar',body)).status,409);
    assert.equal(db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id=? AND sube_id=1').get(product.ilac_id).stok,product.stok-1);
  } finally {await server.kapat();}
});

test('fatura sayfası ayrı kutuda, kişisel sütunları atılmış olarak bekler ve reçete kutusuna karışmaz', async () => {
  const server = await sunucuBaslat();
  try {
    const owner = await girisliIstemci(server.base, 'eczaci');
    const other = await girisliIstemci(server.base, 'admin');
    const url = '/api/medula-kopru';
    const {key} = (await owner.post(url + '/esle')).data;
    const yolla = (govde) => fetch(server.base + url + '/aktar', {method:'POST', headers:{Origin:'https://medeczane.sgk.gov.tr','X-Medula-Key':key,'Content-Type':'application/json'}, body:JSON.stringify(govde)});
    const sayfa = (dokum) => ({ baslik:'Kesinti listesi', alanlar:[{etiket:'Hasta Adı', deger:'SENTETIK KISI'},{etiket:'Dönem', deger:'2026/01'}], tablolar:[
      {satirlar:[['Giriş','Merhaba SENTETIK KISI']]},
      {satirlar:[['Döküm No','Hasta Adı','T.C. Kimlik No','Kesinti Tutarı','Açıklama'],[dokum,'SENTETIK KISI','12345678901','10,00','Hasta: Sentetik Kişi 12345678901 rapor eksik']]}
    ]});
    assert.equal((await yolla({sayfa:sayfa('D-1')})).status, 201);
    assert.equal((await yolla({sayfa:sayfa('D-1')})).status, 200);
    for (const bozuk of [null, 'x', {}, {tablolar:'x'}]) assert.equal((await yolla({sayfa:bozuk})).status, 400);
    assert.deepEqual((await owner.get(url + '/gelen')).data, []);
    const liste = (await owner.get(url + '/gelen?tur=sayfa')).data;
    assert.equal(liste.length, 1);
    assert.equal((await other.post(`${url}/gelen/${liste[0].id}/ac`)).status, 404);
    const gelen = (await owner.post(`${url}/gelen/${liste[0].id}/ac`)).data;
    assert.doesNotMatch(JSON.stringify(gelen), /KISI|Kişi|12345678901/i);
    assert.match(JSON.stringify(gelen), /10,00/);
    for (let i = 2; i <= 8; i++) assert.equal((await yolla({sayfa:sayfa('D-' + i)})).status, 201);
    assert.equal((await owner.get(url + '/gelen?tur=sayfa')).data.length, 5);
    // Sayfalar reçete kutusunun payını yemez
    assert.equal((await yolla({metin:'Sentetik ilaç 2x1'})).status, 201);
    assert.equal((await owner.get(url + '/gelen')).data.length, 1);
  } finally { await server.kapat(); }
});
