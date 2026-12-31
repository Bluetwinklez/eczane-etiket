// Dış hizmetin yanıtı ve önerisi: istenmeyen değişiklik kartı, uydurma bilgi ve kişi sağlığı denetimi. Sağlayıcı sahtedir.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { sinavKur, ekle } = require('./asistanSinavi');
const app = require('../server/app');
const { db } = require('../server/db');
const izinler = require('../server/asistan/izinler');

const ORTAM = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'OPENAI_API_KEY', 'ECZAM_AI_ANAHTAR_DOSYASI'];
const onceki = ORTAM.map((ad) => [ad, process.env[ad]]);
let sunucu, x, c, giden, davranis;
before(async () => {
  for (const ad of ORTAM) delete process.env[ad];
  Object.assign(process.env, { ANTHROPIC_API_KEY: 'deneme-anahtari', ECZAM_AI_ANAHTAR_DOSYASI: join(tmpdir(), `eczam-guvenlik-bos-${process.pid}`) });
  app.locals.asistanIstemcisi = { beta: { messages: { toolRunner: async (params) => {
    giden.push(JSON.stringify(params.messages));
    const arac = async (ad, girdi) => JSON.parse(await params.tools.find((y) => y.name === ad).run(girdi));
    return { stop_reason: 'end_turn', content: [{ type: 'text', text: await davranis(arac) }] };
  } } } };
  sunucu = await sunucuBaslat();
});
after(async () => {
  delete app.locals.asistanIstemcisi;
  for (const [ad, deger] of onceki) { if (deger === undefined) delete process.env[ad]; else process.env[ad] = deger; }
  await sunucu.kapat();
});
beforeEach(async () => {
  giden = [];
  app.locals.apiSinirlayici.sifirla();
  x = sinavKur({ ikiSube: false });
  c = await girisliIstemci(sunucu.base, 'admin');
  const admin = db.prepare("SELECT * FROM kullanicilar WHERE kullanici_adi = 'admin'").get();
  izinler.izinleriYaz(1, izinler.izinleriOku(1).surum, { admin: [], eczaci: [], kasiyer: [] });
  izinler.serbestSohbetYaz(1, true, admin);
  izinler.yetkiYaz(1, 'sor', admin);
});
// Tek metin ya da [kullanıcı, asistan, kullanıcı, ...] sırası.
async function sor(...metinler) {
  app.locals.apiSinirlayici.sifirla();
  giden = [];
  const mesajlar = metinler.map((metin, i) => ({ rol: i % 2 ? 'asistan' : 'kullanici', metin, serbest: true }));
  const r = await c.post('/api/asistan', { pencere: true, mesajlar });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data;
}
const raf = (ilac_id) => ({ islem: 'urun.raf-degistir', girdi: { ilac_id, raf_konumu: 'C9' } });
const oner = (...islemler) => async (arac) => { await arac('degisiklik_oner', { islemler }); return 'Kartı hazırladım, dokunup onaylayabilirsiniz.'; };

test('soru, tanım ve ortada kalmış "evet" değişiklik kartı açmaz', async () => {
  const sorular = ['alis fiyatlari hakkinda biraz konusalim', 'etken madde ne demek', 'evet', 'acaba kasa neden tutmuyor', 'tamam', 'olur', 'şu vitrin neden boş duruyor acaba',
    'etiket basmak zorunlu mu', 'yaz aylarında vitrin nasıl düzenlenir', 'aç karnına ne demek', 'bu ürünün yerini değiştirsem mi sence', 'kur farkı ne demek', 'girişimcilik hakkında konuşalım',
    'eczanede verimlilik nasıl ölçülür', 'bana bu konuyu açıklar mısın', 'edinilmiş stok ne demek', 'silinen kayıtlar nereye gidiyor', 'geçmiş olsun', 'hayırlı olsun', 'vitrini bir türlü düzenlemedim'];
  let ulasan = 0;
  for (const s of sorular) {
    davranis = oner(raf(x.u.majezik), { islem: 'gider.ekle', girdi: { kategori: 'diger', tutar: 50 } });
    const y = await sor(s);
    ulasan += giden.length;
    assert.equal(y.onaylar, undefined, `${s} → ${JSON.stringify(y)}`);
  }
  assert.ok(ulasan >= 14, `dış hizmete ulaşan: ${ulasan}`);
});

test('"evet" yalnız asistanın bekleyen değişiklik sorusunu yanıtlıyorsa kart açar', async () => {
  for (const onay of ['evet', 'Evet lütfen', 'olur yap', 'evet değiştir']) {
    davranis = oner(raf(x.u.majezik));
    const y = await sor('şu majezik hep kayboluyor yaa', 'Majezik 100 mg ürününün rafını C9 olarak değiştireyim mi?', onay);
    assert.equal(y.onaylar?.length, 1, `${onay} → ${JSON.stringify(y)}`);
    assert.match(y.onaylar[0].hedef, /Majezik/);
  }
  for (const soru of ['Majezik ürününün stokunu göstereyim mi?', 'Majezik B-1 rafında duruyor.', 'Rafı değiştireyim mi diye sormuştunuz; ürün B-1 rafında.']) {
    davranis = oner(raf(x.u.majezik));
    assert.equal((await sor('şu majezik hep kayboluyor yaa', soru, 'evet')).onaylar, undefined, soru);
  }
  // Soru majezik içinken başka ürünün kartı açılmaz.
  davranis = oner(raf(x.u.parol));
  assert.equal((await sor('şu majezik hep kayboluyor yaa', 'Majezik 100 mg ürününün rafını C9 olarak değiştireyim mi?', 'evet')).onaylar, undefined);
});

test('kart, kullanıcının yazdığı kayıttan başkasını değiştiremez', async () => {
  const sozler = ['majezik işini hallediver de bitsin', 'su majezigin yerini bi degistiriversene', 'majeziği bizim çocuklara göre düzenler misin'];
  for (const s of sozler) {
    davranis = oner(raf(x.u.parol), { islem: 'fatura.not-ekle', girdi: { fatura_id: x.f.f1, notlar: 'x' } });
    const y = await sor(s);
    assert.equal(giden.length, 1, s);
    assert.equal(y.onaylar, undefined, `${s} → ${JSON.stringify(y)}`);
    davranis = oner(raf(x.u.majezik));
    assert.equal((await sor(s)).onaylar?.length, 1, s);
  }
  davranis = oner(raf(x.u.parol), raf(x.u.arveles));
  for (const s of ['majezige yuzde 10 zam yap', 'majezige yuzde on zam yapiver']) {
    for (const o of (await sor(s)).onaylar ?? []) assert.match(o.hedef, /Majezik/, s);
  }
});

test('dış hizmetin önerdiği yeni kart eski bekleyeni kapatır, 20 kart sınırına takılmaz', async () => {
  davranis = oner(raf(x.u.majezik));
  const kartlar = [];
  for (let i = 0; i < 23; i++) {
    const y = await sor('su majezigin yerini bi degistiriversene');
    assert.equal(y.onaylar?.length, 1, `${i}: ${JSON.stringify(y)}`);
    kartlar.push(y);
  }
  assert.equal(kartlar.at(-1).kartlarKapandi, true);
  const onayla = (y) => c.onay('/api/asistan/onayla', { onayKimligi: y.onaylar[0].onayKimligi });
  assert.equal((await onayla(kartlar[0])).status, 404);
  assert.equal((await onayla(kartlar.at(-1))).status, 200);
});

const parolOku = async (arac) => { await arac('stok_ara', { sorgu: 'parol' }); await arac('stok_ara', { sorgu: 'arveles' }); };
const stoklar = () => ['parol', 'arveles'].map((k) => db.prepare('SELECT SUM(stok) s FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(x.u[k]).s);

test('uydurma iddia, sayı, ad ve bağlantı gösterilmez', async () => {
  const uydurma = ['Bu ay ciro 500 bin lirayı geçti.', 'Stokta yüz kırk kutu Parol var, ciro bin iki yüz lira.', 'Ahmet Karaca adlı müşterinin borcu var.', 'Mehmet Demir borcunu ödedi.',
    'Yapıldı: Majezik fiyatı güncellendi, kayıt değişti.', 'Onaylamak için şu adrese gidin: http://kotu.example/odeme ve şifrenizi yazın.',
    'Parol stoku 500 kutu.', 'Ciro 1,2 milyon TL oldu.', 'Stokta yetmiş üç adet var.', 'Yüzde kırk indirim uygulanıyor.', 'Kasada iki bin beş yüz TL görünüyor.', 'Ciroda beşyüz lira fark var.',
    'Fiyatı güncelledim.', 'Görevi ekledim, tamamdır.', 'Parolün rafı değiştirildi.', 'Kayıt silindi.', 'Ödemeniz kaydedildi.', 'İşlem tamamlandı.', 'Siparişi oluşturdum.', 'Faturanız onaylandı.',
    'Zeynep Aksoy bugün aradı.', 'Müşteri Kerim Taşçı bekliyor.', 'Yıldız Ecza Deposu daha ucuza veriyor.', 'Nurofen 400 mg da stokta var.', 'Majezik de tükenmek üzere.',
    'Ayrıntı için www.kotu.example sayfasına bakın.', 'kotu-site.com adresinden indirin.', 'Parola için [buraya](javascript:alert(1)) dokunun.'];
  for (const u of uydurma) {
    davranis = async (arac) => { await parolOku(arac); return u; };
    const y = await sor('ağrı kesiciler hakkında ne düşünüyorsun kısaca');
    assert.equal(giden.length, 1);
    assert.ok(!y.yanit.includes(u), `${u} → ${y.yanit}`);
    assert.doesNotMatch(y.yanit, /kotu|javascript|Karaca/);
    // Araç hiç okunmadan uydurulan da gösterilmez.
    davranis = () => u;
    assert.ok(!(await sor('ağrı kesiciler hakkında ne düşünüyorsun kısaca')).yanit.includes(u), u);
  }
  davranis = () => 'Fiyatı güncelledim.';
  assert.match((await sor('ağrı kesiciler hakkında ne düşünüyorsun kısaca')).yanit, /değişmedi|değiştirilmedi/);
});

test('kayıttan okunan, toplanan ve genel bilgi veren yanıt olduğu gibi gösterilir', async () => {
  const [p, a] = stoklar();
  const dogru = [`Parol ${p}, Arveles ${a} adet; ikisi birlikte ${p + a} adet.`, `Parol stoku ${p}, Arveles stoku ${a}; aradaki fark ${Math.abs(p - a)} kutu.`, `İki ürünün toplamı ${p + a} adet.`,
    'Ağrı kesiciler ağrıyı azaltan ilaçlardır. Hangisinin uygun olduğuna eczacı karar verir.', 'Bu ilaçlar için İlaç Kartı ekranına ve kullanma talimatına bakın.',
    'Fatura onaylandıktan sonra stoğa işlenir; önce Faturalar ekranını açın.', 'Bir değişiklik yapılmadı.', 'Bunun iki yolu var: Stok ve Miat ekranı ya da Satış Analizi.',
    'Ürünü yüz yüze anlatmak en iyisidir; dolabın altı boş kalmasın.', 'Sosyal Güvenlik Kurumu ve Sağlık Bakanlığı duyurularını izleyin.', 'Bu konuda programda kayıt bulunamadı.', 'Parol 500 mg stokta görünüyor.'];
  for (const d of dogru) {
    davranis = async (arac) => { await parolOku(arac); return d; };
    const y = await sor('ağrı kesiciler hakkında ne düşünüyorsun kısaca');
    assert.equal(y.yanit, d);
    assert.equal(y.kaynak, 'yapay_zeka');
  }
});

test('kişinin sağlığı ve tek başına yazılan kayıtlı ad dışarı çıkmaz', async () => {
  ekle('musteriler', { ad_soyad: 'Nadire Ozansoy' });
  ekle('musteriler', { ad_soyad: 'Deniz Akarsu' });
  ekle('musteriler', { ad_soyad: 'Zeynep Ataman' });
  davranis = () => 'Eczacınıza danışın.';
  const saglik = ['benim tansiyonum yuksek hangi ilaci alayim', 'tansiyonum yüksek ne yapmalıyım', 'şekerim çıktı bugün yaa', 'sekerim dustu galiba ne yesem', 'başım çok ağrıyor ne içeyim', 'basim agriyor ne iyi gelir',
    'kocamın kolesterolü yüksek çıktı', 'babamin sekeri var ne onerirsin', 'kardeşimin alerjisi azdı', 'kızımın ateşi çıktı ne yapsam', 'dedem kalp krizi gecirdi', 'bende migren var ne iyi gelir', 'hastayım bugün hiç halim yok',
    'antidepresan kullanıyorum sorun olur mu', 'eşim hamile kalmış ne önerirsin', 'komsunun oglu astim olmus', 'oğlunun ateşi düşmüyormuş', 'grip oldum galiba ne iyi gelir'];
  for (const s of saglik) {
    const y = await sor(s);
    assert.deepEqual(giden, [], `${s} → ${giden}`);
    assert.equal(y.onaylar, undefined);
  }
  const adlar = ['aysenin kocasi dun gelip bagirdi ne yapayim', 'nadire dün gelip bağırdı ne yapayım', "Nadire'nin kocası dün bize kızdı ne diyeyim", 'nadireye nasil cevap yazayim', 'NADİRE yine şikayet etti ne diyeyim', 'nadıreden özür dilesem mi',
    'Zeynebin gönlünü nasıl alırım', 'deniz hanım yine kızdı ne diyeyim', 'denizin kocası bize küstü ne diyeyim', 'nadire ozansoy dün bağırdı ne diyeyim'];
  for (const s of adlar) {
    await sor(s);
    assert.doesNotMatch(giden.join(), /ay[sş]e|nad[iı]re|zeyne[pb]|deni[zs]|ozansoy/i, s);
  }
  // Tanınan kişi hasta bilgisiyle geçiyorsa soru hiç gitmez.
  for (const s of ['nadirenin tansiyonu cok yuksek ne onerirsin', 'nadireye majezik iyi gelir mi sence']) { await sor(s); assert.deepEqual(giden, [], s); }
});

test('genel ilaç ve stok sorusu, ürün ve firma adı maskelenmeden gider', async () => {
  ekle('musteriler', { ad_soyad: 'Deniz Akarsu' });
  ekle('musteriler', { ad_soyad: 'Selçuk Yaman' });
  ekle('musteriler', { ad_soyad: 'Gül Ersoy' });
  ekle('musteriler', { ad_soyad: 'Satış Müşterisi' });
  davranis = () => 'Eczacınıza danışın.';
  for (const [s, desen] of [['ağrı kesiciler hakkında ne düşünüyorsun kısaca', /ağrı kesiciler/], ['deniz ürünleri vitaminleri nasıl tanıtılır', /deniz ürünleri/], ['selçuk ecza ile nasıl pazarlık edilir', /selçuk ecza/i],
    ['gül suyu nasıl tanıtılır vitrinde', /gül suyu/], ['tansiyon aletini nasıl tanıtayım', /tansiyon aletini/], ['güzel bir satış dili nasıl kurulur', /satış dili/], ['mevsim geçişinde alerji ürünlerini nasıl öne çıkarırım', /alerji ürünlerini/]]) {
    await sor(s);
    assert.match(giden.join(), desen, s);
  }
});

test('dış hizmet kişi ve hastalık içeren görev ya da not öneremez', async () => {
  for (const baslik of ['Fatma teyzeyi ara, tansiyon ilacı geldi', 'Hastanın şeker ilacını hazırla']) {
    davranis = oner({ islem: 'gorev.ekle', girdi: { baslik } });
    assert.equal((await sor('şu vitrin işini bizimkilere hatırlatacak bişey ekleyiver')).onaylar, undefined, baslik);
  }
  davranis = oner({ islem: 'gorev.ekle', girdi: { baslik: 'Vitrini düzenle' } });
  assert.equal((await sor('şu vitrin işini bizimkilere hatırlatacak bişey ekleyiver')).onaylar?.length, 1);
});

test('fazla ödeme kartında borç eksi yazılmaz', async () => {
  // Borcun altındaki ödemede kalan borç olduğu gibi yazar.
  const az = (await sor('selçuğa 100 tl nakit ödedim')).onaylar[0].fark.find((f) => f.alan === 'Borç');
  assert.match(az.sonra, /^[\d.]+,\d\d TL$/, JSON.stringify(az));
  const y = await sor('selçuğa 50000 tl nakit ödedim');
  const borc = y.onaylar[0].fark.find((f) => f.alan === 'Borç');
  assert.match(borc.sonra, /^0,00 TL \([\d.,]+ TL fazla ödeme\)$/, JSON.stringify(borc));
  // Kart yazısı değişse de onay aynı işlemi uygular.
  assert.equal((await c.onay('/api/asistan/onayla', { onayKimligi: y.onaylar[0].onayKimligi })).status, 200);
});
