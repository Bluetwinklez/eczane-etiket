// Yerel anlama tablosu: eczane çalışanının yazdığı gibi sorular -> beklenen okuma aracı ve girdisi.
const { test } = require('node:test');
const assert = require('node:assert/strict');
require('./helpers');
const { yerelAnla } = require('../server/asistan/pencere');
const { yerelGun } = require('../server/zaman');

const gunNo = (g) => Date.parse(g + 'T00:00:00Z') / 86400000;
const bugun = gunNo(yerelGun());
const [yil, ay] = yerelGun().split('-').map(Number);
const haftaBasi = bugun - (new Date(bugun * 86400000).getUTCDay() + 6) % 7;
const ayBasi = (fark) => Date.UTC(yil, ay - 1 + fark, 1) / 86400000;
const donem = (ilk, son) => ({ gun: son - ilk + 1, ...(bugun - son && { geri: bugun - son }) });
const BUGUN = { gun: 1 };
const DUN = { gun: 1, geri: 1 };
const HAFTA = donem(haftaBasi, bugun);
const GECEN_HAFTA = donem(haftaBasi - 7, haftaBasi - 1);
const AY = donem(ayBasi(0), bugun);
const GECEN_AY = donem(ayBasi(-1), ayBasi(0) - 1);
const kontrol = (kod) => ({ suzgec: 'bu_ay', kod });
const BORC = { suzgec: 'bu_ay', siralama: 'borc' };

// [soru, araç, girdi, (ürün sorusunda) alan]
const SORULAR = [
  ['parol var mı', 'stok.ara', { sorgu: 'parol' }, 'stok'],
  ['parol varmı', 'stok.ara', { sorgu: 'parol' }, 'stok'],
  ['PAROL VAR MI?', 'stok.ara', { sorgu: 'PAROL' }, 'stok'],
  ['parol kaldı mı', 'stok.ara', { sorgu: 'parol' }, 'stok'],
  ['parol kalmış mı bi bak', 'stok.ara', { sorgu: 'parol' }, 'stok'],
  ['elimde kaç tane arveles kaldı', 'stok.ara', { sorgu: 'arveles' }, 'stok'],
  ['elimizde arveles varmi', 'stok.ara', { sorgu: 'arveles' }, 'stok'],
  ['arveles kac tane var', 'stok.ara', { sorgu: 'arveles' }, 'stok'],
  ['arveles kaç kutu kaldı', 'stok.ara', { sorgu: 'arveles' }, 'stok'],
  ['majezik stok', 'stok.ara', { sorgu: 'majezik' }, 'stok'],
  ['majezik stogu ne kadar', 'stok.ara', { sorgu: 'majezik' }, 'stok'],
  ['stokta majezik var mı abi', 'stok.ara', { sorgu: 'majezik' }, 'stok'],
  ['augmentin kaça', 'stok.ara', { sorgu: 'augmentin' }, 'fiyat'],
  ['augmentin 1000 mg fiyatı', 'stok.ara', { sorgu: 'augmentin 1000 mg' }, 'fiyat'],
  ['augmentin fiyati ne kadar', 'stok.ara', { sorgu: 'augmentin' }, 'fiyat'],
  ['augmentin ne kadar', 'stok.ara', { sorgu: 'augmentin' }, 'stok'],
  ['augmentin kaç lira', 'stok.ara', { sorgu: 'augmentin' }, 'fiyat'],
  ['calpol kaç para', 'stok.ara', { sorgu: 'calpol' }, 'fiyat'],
  ["Parol'un fiyatı nedir", 'stok.ara', { sorgu: 'Parol' }, 'fiyat'],
  ['calpol miadı ne zaman', 'stok.ara', { sorgu: 'calpol' }, 'miad'],
  ['calpol miadı', 'stok.ara', { sorgu: 'calpol' }, 'miad'],
  ['calpol miyadi', 'stok.ara', { sorgu: 'calpol' }, 'miad'],
  ['calpol skt', 'stok.ara', { sorgu: 'calpol' }, 'miad'],
  ['calpol son kullanma tarihi', 'stok.ara', { sorgu: 'calpol' }, 'miad'],
  ['calpol nerede', 'stok.ara', { sorgu: 'calpol' }, 'raf'],
  ['calpol hangi rafta', 'stok.ara', { sorgu: 'calpol' }, 'raf'],
  ['parol', 'stok.ara', { sorgu: 'parol' }, 'stok'],
  ['8690000000011 var mı', 'stok.ara', { sorgu: '8690000000011' }, 'stok'],
  ['Ürün #12 fiyat', 'stok.urun', { ilac_id: 12 }, 'fiyat'],
  ['bugün kaç satış yaptık', 'satis.ozet', BUGUN],
  ['bugun ne kadar sattik', 'satis.ozet', BUGUN],
  ['bugünkü ciro', 'satis.ozet', BUGUN],
  ['bugün ciro ne', 'satis.ozet', BUGUN],
  ['bugün kaç para kazandık', 'satis.ozet', BUGUN],
  ['bügün satışlar nasıl gidiyor', 'satis.ozet', BUGUN],
  ['bugun satislar', 'satis.ozet', BUGUN],
  ['satışlar', 'satis.ozet', BUGUN],
  ['satıslar', 'satis.ozet', BUGUN],
  ['satslar bugün', 'satis.ozet', BUGUN],
  ['dün ne kadar sattık', 'satis.ozet', DUN],
  ['dunku satis', 'satis.ozet', DUN],
  ['dünkü hasılat', 'satis.ozet', DUN],
  ['evvelsi gün satış', 'satis.ozet', { gun: 1, geri: 2 }],
  ['bu hafta kaç satış yaptık', 'satis.ozet', HAFTA],
  ['bu haftaki ciro', 'satis.ozet', HAFTA],
  ['geçen hafta ne kadar sattık', 'satis.ozet', GECEN_HAFTA],
  ['gecen haftaki satislar', 'satis.ozet', GECEN_HAFTA],
  ['bu ay ciro', 'satis.ozet', AY],
  ['bu ayki satışlar', 'satis.ozet', AY],
  ['geçen ay kaç satış yaptık', 'satis.ozet', GECEN_AY],
  ['son 7 gün satışlar', 'satis.ozet', { gun: 7 }],
  ['son 10 gunluk satis', 'satis.ozet', { gun: 10 }],
  ['son iki hafta satış', 'satis.ozet', { gun: 14 }],
  ['son on gün ne kadar sattık', 'satis.ozet', { gun: 10 }],
  ['son 3 ay ciro', 'satis.ozet', { gun: 90 }],
  ['en çok satanlar neler', 'satis.ozet', { gun: 30 }],
  ['en cok satan urunler', 'satis.ozet', { gun: 30 }],
  ['bugün en çok ne sattık', 'satis.ozet', BUGUN],
  ['bu hafta en çok satan ilaçlar', 'satis.ozet', HAFTA],
  ['geçen ay en çok satılanlar', 'satis.ozet', GECEN_AY],
  ['kritik stoklar', 'stok.kritik', {}],
  ['azalan ürünler', 'stok.kritik', {}],
  ['bitmek üzere olan ilaçlar', 'stok.kritik', {}],
  ['biten ilaclar hangileri', 'stok.kritik', {}],
  ['neler azaldı', 'stok.kritik', {}],
  ['stokta azalanlar', 'stok.kritik', {}],
  ['miadı yaklaşanlar', 'stok.miad', {}],
  ['miyadi yaklasan ilaclar', 'stok.miad', {}],
  ['miadı dolacak ürünler var mı', 'stok.miad', {}],
  ['skt yaklaşan', 'stok.miad', {}],
  ['miadı?', 'stok.miad', {}],
  ['son kullanma tarihi yaklaşan ürünler', 'stok.miad', {}],
  ['fiyatı değişen ürünler', 'stok.fiyat-degisen', {}],
  ['zam gelen ilaçlar', 'stok.fiyat-degisen', {}],
  ['zamlananlar', 'stok.fiyat-degisen', {}],
  ['stok durumu nasıl', 'stok.ozet', {}],
  ['kaç çeşit ürün var', 'stok.ozet', {}],
  ['açık siparişler', 'siparis.acik', {}],
  ['bekleyen siparis var mi', 'siparis.acik', {}],
  ['gelmeyen siparişler', 'siparis.acik', {}],
  ['yoldaki siparişler', 'siparis.acik', {}],
  ['sipariş taslakları', 'siparis.taslaklar', {}],
  ['ödenmemiş faturalar', 'finans.kontrol', kontrol('odenmemis')],
  ['odenmemis fatura var mi', 'finans.kontrol', kontrol('odenmemis')],
  ['ödenmeyen faturaları göster', 'finans.kontrol', kontrol('odenmemis')],
  ['vadesi geçmiş faturalar', 'finans.kontrol', { ...kontrol('odenmemis'), vade: 'gecmis' }],
  ['hangi faturaların vadesi geldi', 'finans.kontrol', { ...kontrol('odenmemis'), vade: 'gelen' }],
  ['vadesi gelen faturalar', 'finans.kontrol', { ...kontrol('odenmemis'), vade: 'gelen' }],
  ['bugun kac satis oldu', 'satis.ozet', BUGUN],
  ['dun ciro', 'satis.ozet', DUN],
  ['parol fiyati', 'stok.ara', { sorgu: 'parol' }, 'fiyat'],
  ['eksik ilaclar', 'stok.kritik', {}],
  ['gecen hafta en cok ne satildi', 'satis.ozet', GECEN_HAFTA],
  ['kasada ne var', 'satis.ozet', BUGUN],
  ['nakit satış ne kadar bugün', 'satis.ozet', BUGUN],
  ['kime borcum var', 'finans.tedarikciler', BORC],
  ['majezik bitti mi', 'stok.ara', { sorgu: 'majezik' }, 'stok'],
  ['arveles depoda var mı', 'stok.ara', { sorgu: 'arveles' }, 'stok'],
  ['haftalık ciro', 'satis.ozet', HAFTA],
  ['aylık satış', 'satis.ozet', AY],
  ['vadesi yaklaşan faturalar', 'finans.kontrol', kontrol('yaklasan_vade')],
  ['bu hafta ödenecek faturalar', 'finans.kontrol', kontrol('yaklasan_vade')],
  ['yaklaşan ödemeler', 'finans.kontrol', kontrol('yaklasan_vade')],
  ['onay bekleyen faturalar', 'finans.kontrol', kontrol('onay_bekleyen')],
  ['stoğa işlenmemiş faturalar', 'finans.kontrol', kontrol('stoga_aktarilmamis')],
  ['depolara borcum ne kadar', 'finans.tedarikciler', BORC],
  ['depolara ne kadar borcumuz var', 'finans.tedarikciler', BORC],
  ['borcum ne kadar', 'finans.tedarikciler', BORC],
  ['tedarikçi borçları', 'finans.tedarikciler', BORC],
  ['bu ay ne kadar alış yaptık', 'finans.ozet', { suzgec: 'bu_ay' }],
  ['bu ay ne kadar mal aldık', 'finans.ozet', { suzgec: 'bu_ay' }],
  ['geçen ay alışlar', 'finans.ozet', { suzgec: 'gecen_ay' }],
  ['bugün kaç fatura geldi', 'fatura.ozet', BUGUN],
  ['bugun gelen faturalar', 'fatura.ozet', BUGUN],
  ['son 7 gün faturalar', 'fatura.ozet', { gun: 7 }],
  ['en çok hangi depodan aldık', 'finans.tedarikciler', { suzgec: 'bu_ay', siralama: 'alis' }],
  ['mal fazlası gelen ürünler', 'finans.urunler', { suzgec: 'bu_ay', siralama: 'bedelsiz' }],
  ['fazla stok', 'finans.fazla-stok', {}],
];

// Yanlış araca gitmemesi gerekenler: [soru, beklenen tür] (null: yerelde karşılığı yok)
const YANLIS_OLMASIN = [
  ['parol kaç tane sattık', 'urunSatisi'],
  ['bugün augmentin satışı', 'urunSatisi'],
  ['ahmet beyin borcu ne kadar', 'borcKime'],
  ['selcuga ne kadar borcum var', 'borcKime'],
  ['kim borclu', 'yonlendir'],
  ['raf nerde', 'urunSor'],
  ['evvelsi gün ne kadar alış yaptık', 'donemYok'],
  ['satılmayan ürünler', null],
  ['en az satan ürünler', null],
  ['son 5 satış', null],
  ['iyi günler', 'yardim'],
  ['naber', 'yardim'],
  ['selçuktan ne kadar mal aldık', 'firmaAlis'],
  ['borç', 'secim'],
  ['fatura', 'secim'],
  ['bugün', 'secim'],
  ['rapor', 'secim'],
  ['hastam 3 yaşında parol içebilir mi', 'tibbi'],
  ['parol dozu nedir', 'tibbi'],
  ['hamileler augmentin kullanabilir mi', 'tibbi'],
  ['reçeteyi göster', 'kisisel'],
  ['müşteri listesi', 'kisisel'],
  ['hasta borçları', 'kisisel'],
  ['parol siparişe ekle', 'degisiklik'],
  ['parol fiyatını 50 yap güncelle', 'degisiklik'],
  ['faturayı sil', 'degisiklik'],
  ['depoya sipariş ver', 'degisiklik'],
  ['son 200 gün satış', 'uzunDonem'],
  ['bu yıl ciro', 'uzunDonem'],
  ['son 0 gün satış', 'uzunDonem'],
  ['hava nasıl', null],
  ['parol yan etkileri', null],
  ['parolün muadili var mı', null],
  ['parol nasıl saklanır', null],
  ['fiyatı ne', 'urunSor'],
  ['?', 'yardim'],
  ['...', 'yardim'],
  ['merhaba', 'yardim'],
  ['selam', 'yardim'],
  ['yardım', 'yardim'],
  ['ne yapabilirsin', 'yardim'],
  ['neler yapabiliyorsun', 'yardim'],
  ['teşekkürler', 'tesekkur'],
];

test(`günlük sorular doğru okuma aracına ve girdiye gider (${SORULAR.length})`, () => {
  assert.ok(SORULAR.length >= 80);
  const hatalar = [];
  for (const [soru, arac, girdi, alan] of SORULAR) {
    const n = yerelAnla(soru);
    // Tek başına yazılan ürün adı katalogda doğrulandıktan sonra stok.ara sonucuyla yanıtlanır.
    const bulunan = n?.tur === 'aday' ? { ad: 'stok.ara', girdi: { sorgu: n.sorgu }, alan: n.alan } : { ad: n?.ad, girdi: n?.girdi, alan: n?.alan };
    try {
      assert.deepEqual(bulunan, { ad: arac, girdi, alan });
    } catch {
      hatalar.push(`${soru}: ${n?.tur} ${JSON.stringify(bulunan)}`);
    }
  }
  assert.deepEqual(hatalar, []);
});

test(`yanlış araca gitmemesi gereken sorular (${YANLIS_OLMASIN.length})`, () => {
  assert.ok(YANLIS_OLMASIN.length >= 20);
  assert.deepEqual(YANLIS_OLMASIN.map(([soru]) => [soru, yerelAnla(soru)?.tur ?? null]), YANLIS_OLMASIN);
});

test('eksik soru aynı konuşmadaki son ürünü ya da dönemi tamamlar', () => {
  const sor = (...sorular) => yerelAnla(sorular.at(-1), sorular.slice(0, -1).reverse());
  for (const [soru, alan] of [['fiyatı ne?', 'fiyat'], ['miadı?', 'miad'], ['rafı nerede', 'raf'], ['kaç tane var', 'stok'], ['stokta var mı', 'stok']]) {
    const n = sor('parol var mı', soru);
    assert.deepEqual([n.ad, n.girdi, n.alan], ['stok.ara', { sorgu: 'parol' }, alan], soru);
  }
  assert.deepEqual(sor('parol var mı', 'fiyatı ne?', 'stokta var mı').girdi, { sorgu: 'parol' });
  assert.deepEqual(sor('parol var mı', 'arveles kaça', 'miadı?').girdi, { sorgu: 'arveles' });
  assert.deepEqual(sor('Ürün #7 stok', 'fiyatı ne?').girdi, { ilac_id: 7 });
  assert.deepEqual(sor('bugün kaç satış yaptık', 'dün?').girdi, DUN);
  assert.equal(sor('parol var mı', 'stok').ad, 'stok.ozet');
  assert.equal(sor('parol var mı', 'bugün kaç satış yaptık').ad, 'satis.ozet');
});
