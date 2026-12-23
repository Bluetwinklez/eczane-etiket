// E-posta kutusundan fatura alma. Klasörden alma (faturaKlasoru.js) ile aynı kayıt yolunu kullanır: XML xmlIceriAl'dan,
// PDF ve fotoğraf çoklu belge kuyruğundan (faturaKuyrugu) geçer; mükerrer denetimi, sınırlar ve maskeleme ortaktır.
// - Kutuda hiçbir şey değişmez (imapIstemci: EXAMINE ve BODY.PEEK).
// - Yalnız izin verilen adres/alan adından gelen ileti indirilir. Gönderen adresi taklit edilebilir: bu yüzden
//   gelen fatura kendiliğinden stoğa ya da borca girmez (faturalar.epostadan) ve yapay zekâya kendiliğinden gitmez.
// - Şifre yalnız ortam değişkeninden okunur; veritabanına, günlüğe ya da yanıta yazılmaz.
// - İşlenen iletiler UIDVALIDITY ve UID ile saklanır; konu ve metin saklanmaz.
const { createHash, randomUUID } = require('node:crypto');
const { setImmediate: sirayaVer } = require('node:timers/promises');
const { db, ayarOku: dbAyarOku, ayarYaz } = require('./db');
const { arkaIs, bakimda } = require('./yazmaKilidi');
const { ImapIstemci, ImapHatasi } = require('./imapIstemci');
const { gonderenBul, adresGecerliMi, alanGecerliMi } = require('./epostaMime');
const FB = require('./faturaBelge');

const AYAR = 'gelen_fatura_eposta';
const DURUM = 'gelen_fatura_eposta_durum';
const GUN_MS = 24 * 60 * 60 * 1000;
// 20 MB'lık XML sınırı base64 ile yaklaşık 28 MB olur
const EN_BUYUK_ILETI = 30 * 1024 * 1024;
const BASLIK_SINIRI = 8 * 1024;
const BASLIK_TOPLUSU = 50;
const EN_COK_BASLIK = 1000;
const EN_COK_ILETI = 20;
const EN_COK_SURE_MS = 3 * 60 * 1000;
// Aynı ileti alınırken art arda bu kadar kez yarıda kalınırsa hatalı sayılıp geçilir
const EN_COK_DENEME = 5;
const UYARI_ESIGI = 3;
const EN_UZUN_BEKLEME_MS = 6 * 60 * 60 * 1000;
// En uzun geriye bakış 60 gün; kayıtlar daha uzun tutulur ki ileti yeniden alınmasın
const SAKLAMA_GUN = 120;
const VARSAYILAN = Object.freeze({
  aktif: false, sunucu: '', port: 993, kullanici: '', klasor: 'INBOX', izinliler: [], gun: 7, aralik_dk: 15,
  kullaniciId: null, surum: null
});
const surenler = new Map();

class EpostaHatasi extends Error {}

function jsonAyar(anahtar) {
  try { return JSON.parse(dbAyarOku(anahtar) || 'null') || {}; }
  catch { return {}; }
}
const ayarOku = (subeId) => ({ ...VARSAYILAN, ...jsonAyar(`${AYAR}:${subeId}`) });
const durumOku = (subeId) => ({ son: null, ardisik_hata: 0, sonraki: 0, ...jsonAyar(`${DURUM}:${subeId}`) });
const durumYaz = (subeId, durum) => ayarYaz(`${DURUM}:${subeId}`, JSON.stringify(durum));

function kapaliNedeni() {
  if (process.env.ECZAM_DEMO === '1') return 'Deneme sürümünde e-postadan fatura alma kapalı.';
  if (process.env.RENDER || process.env.ECZAM_BULUT === '1') return 'Bulut sunucusunda e-postadan fatura alma kapalı.';
  return null;
}

const subeDegiskeni = (subeId) => `ECZAM_EPOSTA_SIFRE_${subeId}`;
const sifreOku = (subeId) => process.env[subeDegiskeni(subeId)] || process.env.ECZAM_EPOSTA_SIFRE || '';
const kutuKimligi = (a) => createHash('sha256').update(JSON.stringify([a.sunucu, a.port, a.kullanici.toLowerCase(), a.klasor])).digest('hex').slice(0, 32);

function girdiCoz(g, user) {
  if (kapaliNedeni()) throw new EpostaHatasi(kapaliNedeni());
  if (!Number.isInteger(user.sube_id)) throw new EpostaHatasi('Önce kullanıcıya bir şube atayın.');
  const metin = (v, sinir) => (typeof v === 'string' && v.length <= sinir && ![...v].some((h) => h < ' ' || h === '\x7f') ? v.trim() : null);
  const tam = (v, en, enCok) => (Number.isInteger(v) && v >= en && v <= enCok ? v : null);
  if (typeof g.aktif !== 'boolean') throw new EpostaHatasi('Açık ya da kapalı seçimi geçersiz.');
  const sunucu = metin(g.sunucu, 253)?.toLowerCase() ?? null;
  if (sunucu === null || (sunucu && !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?$/.test(sunucu))) throw new EpostaHatasi('Sunucu adresini yalnız ad olarak yazın (örneğin imap.ornek.com).');
  const port = tam(g.port, 1, 65535);
  if (port === null) throw new EpostaHatasi('Port 1 ile 65535 arasında olmalı.');
  const kullanici = metin(g.kullanici, 254);
  if (kullanici === null) throw new EpostaHatasi('Kullanıcı adı geçersiz.');
  const klasor = metin(g.klasor, 200);
  if (!klasor) throw new EpostaHatasi('E-posta klasörünü yazın (gelen kutusu için INBOX).');
  const gun = tam(g.gun, 1, 60);
  if (gun === null) throw new EpostaHatasi('Geriye bakılacak gün 1 ile 60 arasında olmalı.');
  const aralik = tam(g.aralik_dk, 5, 1440);
  if (aralik === null) throw new EpostaHatasi('Denetim aralığı 5 ile 1440 dakika arasında olmalı.');
  if (!Array.isArray(g.izinliler) || g.izinliler.length > 100 || g.izinliler.some((x) => typeof x !== 'string')) throw new EpostaHatasi('İzinli gönderen listesi geçersiz (en çok 100 satır).');
  const izinliler = [...new Set(g.izinliler.map((x) => x.trim().toLowerCase().replace(/^@/, '')).filter(Boolean))];
  const bozuk = izinliler.find((x) => !(x.includes('@') ? adresGecerliMi(x) : alanGecerliMi(x)));
  if (bozuk) throw new EpostaHatasi(`İzinli gönderen geçersiz: ${bozuk.slice(0, 80)}`);
  return { aktif: g.aktif, sunucu, port, kullanici, klasor, izinliler, gun, aralik_dk: aralik };
}

function baglantiHazirMi(ayar, subeId) {
  if (!ayar.sunucu || !ayar.kullanici) throw new EpostaHatasi('Sunucu adresini ve kullanıcı adını yazın.');
  if (!sifreOku(subeId)) throw new EpostaHatasi(`E-posta şifresi tanımlı değil. Sunucudaki .env dosyasına ${subeDegiskeni(subeId)} ya da ECZAM_EPOSTA_SIFRE satırını ekleyip programı yeniden başlatın.`);
}

function ayarla(girdi, user) {
  const yeni = girdiCoz(girdi, user);
  const subeId = user.sube_id;
  if (yeni.aktif) {
    baglantiHazirMi(yeni, subeId);
    if (!yeni.izinliler.length) throw new EpostaHatasi('En az bir izinli gönderen adresi ya da alan adı yazın.');
    const kutu = kutuKimligi(yeni);
    if (db.prepare('SELECT id FROM subeler WHERE id != ?').all(subeId).some(({ id }) => {
      const a = ayarOku(id);
      return a.aktif && kutuKimligi(a) === kutu;
    })) throw new EpostaHatasi('Bu e-posta klasörü başka bir şubede kullanılıyor.');
  }
  const eski = ayarOku(subeId);
  // surum: süren alım, ayar değişince eski ayarla devam etmez
  ayarYaz(`${AYAR}:${subeId}`, JSON.stringify({ ...yeni, kullaniciId: user.id, surum: randomUUID() }));
  durumYaz(subeId, {});
  if (JSON.stringify(eski.izinliler) !== JSON.stringify(yeni.izinliler)) {
    // Yeni izin verilen gönderenin bekleyen iletileri de alınabilsin
    db.prepare("DELETE FROM fatura_eposta_iletileri WHERE sube_id = ? AND sonuc = 'izinsiz'").run(subeId);
  }
  return gorunum(user);
}

async function baglan(ayar, subeId) {
  const istemci = new ImapIstemci({ sunucu: ayar.sunucu, port: ayar.port, kullanici: ayar.kullanici, sifre: sifreOku(subeId) });
  await istemci.baglan();
  try {
    await istemci.giris();
    return { istemci, gecerlik: await istemci.kutuAc(ayar.klasor) };
  } catch (err) {
    await istemci.cik();
    throw err;
  }
}
// SINCE saat dilimini yok sayar; bir gün pay bırakılır
const aramaBaslangici = (gun, simdi) => new Date(simdi - (gun + 1) * GUN_MS);

// Kaydetmeden bağlanır; hiçbir ileti indirilmez
async function dene(girdi, user) {
  const ayar = girdiCoz(girdi, user);
  baglantiHazirMi(ayar, user.sube_id);
  if (surenler.has(user.sube_id)) throw new EpostaHatasi('Bu şubede e-posta denetimi sürüyor. Bitince yeniden deneyin.');
  const is = (async () => {
    let baglanti;
    try {
      baglanti = await baglan(ayar, user.sube_id);
      return { tamam: true, ileti: (await baglanti.istemci.ara(aramaBaslangici(ayar.gun, Date.now()))).length };
    } catch (err) {
      if (err instanceof ImapHatasi) return { tamam: false, hata: err.message };
      throw err;
    } finally {
      await baglanti?.istemci.cik();
    }
  })().finally(() => surenler.delete(user.sube_id));
  surenler.set(user.sube_id, is);
  return is;
}

const izinliMi = (adres, izinliler) => Boolean(adres) && (izinliler.includes(adres) || izinliler.includes(adres.slice(adres.lastIndexOf('@') + 1)));

const kokAd = (ad) => ad.replace(/\.[^.]*$/, '').toLocaleLowerCase('tr-TR');

// Ekleri mevcut fatura kayıt yollarına verir. Döner: { belgeler: [{ tur, sonuc, fatura_id?, neden? }], isId }
async function belgeleriAl({ ekler, sorunlar }, { subeId, kullaniciId, anahtar }) {
  const { xmlIceriAl } = require('./routes/faturalar');
  const kuyruk = require('./faturaKuyrugu');
  const belgeler = sorunlar.map((s) => ({ tur: s.tur, sonuc: 'hatali', neden: s.neden }));
  const xmlAdlari = new Set();
  for (const ek of ekler.filter((e) => e.tur === 'xml')) {
    await sirayaVer();
    const r = ek.veri.length > FB.TURLER.xml.sinir ? { gecersiz: true, hata: 'Belge 20 MB sınırını aşıyor.' }
      : xmlIceriAl(ek.veri, { subeId, kullaniciId, epostadan: true });
    if (r.gecersiz) belgeler.push({ tur: 'xml', sonuc: 'hatali', neden: String(r.hata || '').slice(0, 200) });
    else {
      xmlAdlari.add(kokAd(ek.ad));
      belgeler.push({ tur: 'xml', sonuc: r.tekrar ? 'tekrar' : 'alindi', fatura_id: r.id ?? r.fatura_id ?? null });
    }
  }
  const kuyruga = [];
  for (const ek of ekler.filter((e) => e.tur !== 'xml')) {
    // Aynı iletide aynı adlı XML alındıysa PDF onun görüntüsüdür; ikinci taslak açılmaz
    if (ek.tur === 'pdf' && xmlAdlari.has(kokAd(ek.ad))) belgeler.push({ tur: 'pdf', sonuc: 'atlandi', neden: 'Aynı adlı e-Fatura XML dosyası alındı.' });
    else if (ek.veri.length > FB.TURLER[ek.tur].sinir) belgeler.push({ tur: ek.tur, sonuc: 'hatali', neden: 'Belge 10 MB sınırını aşıyor.' });
    // İptal edilen fatura kendiliğinden geri gelmez
    else if (db.prepare(`SELECT 1 FROM fatura_ozgun_belgeleri b JOIN faturalar f ON f.id = b.fatura_id
      WHERE b.sube_id = ? AND b.sha256 = ? AND f.iptal_tarihi IS NOT NULL`).get(subeId, FB.ozet(ek.veri))) {
      belgeler.push({ tur: ek.tur, sonuc: 'tekrar', neden: 'Bu fatura daha önce iptal edilmiş.' });
    } else kuyruga.push(ek);
  }
  if (!kuyruga.length) return { belgeler, isId: null };
  const kullanici = { id: kullaniciId, sube_id: subeId };
  // Anahtar iletiye özeldir: program yarıda kapanırsa aynı yükleme işi sürer, ikinci iş açılmaz
  const { is } = kuyruk.isAc({ kullanici, kip: 'ayri', belgeSayisi: kuyruga.length, anahtar });
  if (is.durum === 'acik') {
    for (const [i, ek] of kuyruga.entries()) {
      await sirayaVer();
      kuyruk.belgeEkle({ kullanici, isId: is.id, sira: i + 1, ad: ek.ad, veri: ek.veri });
    }
  }
  return { belgeler, isId: is.id };
}

function kayitYaz(k) {
  db.prepare(`INSERT INTO fatura_eposta_iletileri (sube_id, kutu, uid_gecerlik, uid, sonuc, gonderen, belgeler, kuyruk_is_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (sube_id, kutu, uid_gecerlik, uid) DO UPDATE SET sonuc = excluded.sonuc,
      gonderen = excluded.gonderen, belgeler = excluded.belgeler, kuyruk_is_id = excluded.kuyruk_is_id, guncelleme = datetime('now')`)
    .run(k.subeId, k.kutu, k.gecerlik, k.uid, k.sonuc, k.gonderen ?? null, k.belgeler?.length ? JSON.stringify(k.belgeler) : null, k.isId ?? null);
}

async function kutuyuIsle(ayar, subeId, sonuc, simdi) {
  const kutu = kutuKimligi(ayar);
  const basladi = Date.now();
  const { istemci, gecerlik } = await baglan(ayar, subeId);
  try {
    const kayitlar = new Map(db.prepare('SELECT uid, sonuc, deneme FROM fatura_eposta_iletileri WHERE sube_id = ? AND kutu = ? AND uid_gecerlik = ?')
      .all(subeId, kutu, gecerlik).map((k) => [k.uid, k]));
    const yeniler = (await istemci.ara(aramaBaslangici(ayar.gun, simdi))).filter((uid) => (kayitlar.get(uid)?.sonuc ?? 'isleniyor') === 'isleniyor');
    sonuc.bekleyen = Math.max(0, yeniler.length - EN_COK_BASLIK);
    const alinacak = [];
    for (let i = 0; i < Math.min(yeniler.length, EN_COK_BASLIK); i += BASLIK_TOPLUSU) {
      const parca = yeniler.slice(i, Math.min(i + BASLIK_TOPLUSU, EN_COK_BASLIK));
      const basliklar = await istemci.basliklar(parca, BASLIK_SINIRI);
      if (ayarOku(subeId).surum !== ayar.surum) return;
      const izinsiz = [];
      for (const uid of parca) {
        const b = basliklar.get(uid);
        if (!b) continue; // Arada silinmiş ileti
        // Sınırda kesilmiş başlık güvenilir okunamaz; izinli sayılmaz
        const gonderen = b.veri && b.veri.length < BASLIK_SINIRI ? gonderenBul(b.veri) : null;
        if (izinliMi(gonderen, ayar.izinliler)) alinacak.push({ uid, gonderen, boyut: b.boyut });
        else izinsiz.push(uid);
      }
      if (izinsiz.length) {
        db.exec('BEGIN IMMEDIATE');
        try {
          for (const uid of izinsiz) kayitYaz({ subeId, kutu, gecerlik, uid, sonuc: 'izinsiz' });
          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
        sonuc.izinsiz += izinsiz.length;
      }
    }
    for (const [i, { uid, gonderen, boyut }] of alinacak.entries()) {
      if (i >= EN_COK_ILETI || Date.now() - basladi > EN_COK_SURE_MS || bakimda()) {
        sonuc.bekleyen += alinacak.length - i;
        break;
      }
      await sirayaVer();
      if (ayarOku(subeId).surum !== ayar.surum) return;
      const kayit = { subeId, kutu, gecerlik, uid, gonderen };
      const bitir = (ek) => {
        kayitYaz({ ...kayit, ...ek });
        sonuc.ileti++;
        for (const b of ek.belgeler || []) {
          if (b.sonuc === 'alindi') sonuc.alinan++;
          else if (b.sonuc === 'tekrar') sonuc.tekrar++;
          else if (b.sonuc === 'hatali') sonuc.hatali++;
        }
      };
      const hatali = (neden) => bitir({ sonuc: 'hatali', belgeler: [{ tur: 'ileti', sonuc: 'hatali', neden }] });
      const BUYUK = 'İleti 30 MB sınırını aşıyor; faturayı kutudan indirip elle yükleyin.';
      if (boyut > EN_BUYUK_ILETI) { hatali(BUYUK); continue; }
      if ((kayitlar.get(uid)?.deneme ?? 0) >= EN_COK_DENEME) { hatali('İleti art arda alınamadı; faturayı kutudan indirip elle yükleyin.'); continue; }
      kayitYaz({ ...kayit, sonuc: 'isleniyor' });
      const denemeEkle = (n) => db.prepare(`UPDATE fatura_eposta_iletileri SET deneme = deneme + ?
        WHERE sube_id = ? AND kutu = ? AND uid_gecerlik = ? AND uid = ?`).run(n, subeId, kutu, gecerlik, uid);
      denemeEkle(1);
      const veri = await istemci.ileti(uid, EN_BUYUK_ILETI);
      if (veri && veri.length > EN_BUYUK_ILETI) { hatali(BUYUK); continue; }
      // Arada silinmiş ileti: kayıt kalır, kutuda yoksa bir daha aranmaz
      if (!veri) continue;
      const cikan = await require('./agirIs').calistir('epostaEkleri', { veri });
      cikan.ekler = cikan.ekler.map((e) => ({ ...e, veri: Buffer.from(e.veri.buffer, e.veri.byteOffset, e.veri.byteLength) }));
      // İndirme sürerken ayar değiştiyse ya da kapatıldıysa belge kaydedilmez
      if (ayarOku(subeId).surum !== ayar.surum) return;
      let alinan;
      try {
        alinan = await belgeleriAl(cikan, { subeId, kullaniciId: ayar.kullaniciId, anahtar: `eposta:${kutu}:${gecerlik}:${uid}` });
      } catch (err) {
        // Disk ya da kuyruk dolu gibi yerel sorun iletinin suçu değildir; ileti sonraki denetimde yeniden alınır
        if (!err.kod || err.status === 507) denemeEkle(-1);
        console.error('E-posta faturasi kaydedilemedi', uid, err.code || err.kod || err.name);
        sonuc.bekleyen++;
        sonuc.hata = 'Bazı iletilerdeki faturalar kaydedilemedi. Sunucunun disk alanını kontrol edin; sonraki denetimde yeniden denenecek.';
        continue;
      }
      const { belgeler, isId } = alinan;
      if (isId) sonuc.kuyruga += db.prepare('SELECT belge_sayisi AS n FROM fatura_kuyruk_isleri WHERE id = ?').get(isId).n;
      bitir({ belgeler, isId, sonuc: belgeler.some((b) => b.sonuc === 'hatali') ? 'hatali' : belgeler.length || isId ? 'alindi' : 'belge_yok' });
    }
  } finally {
    await istemci.cik();
  }
}

async function calis(subeId, simdi) {
  const ayar = ayarOku(subeId);
  if (!ayar.aktif || kapaliNedeni()) return { aktif: false };
  const sonuc = { aktif: true, tarih: new Date(simdi).toISOString(), ileti: 0, alinan: 0, kuyruga: 0, tekrar: 0, hatali: 0, izinsiz: 0, bekleyen: 0, hata: null };
  try {
    if (!db.prepare("SELECT id FROM kullanicilar WHERE id=? AND sube_id=? AND rol='admin' AND aktif=1").get(ayar.kullaniciId, subeId)) {
      throw new EpostaHatasi('E-posta ayarını etkin bir şube yöneticisi yeniden kaydetmeli.');
    }
    baglantiHazirMi(ayar, subeId);
    await kutuyuIsle(ayar, subeId, sonuc, simdi);
  } catch (err) {
    const bilinen = err instanceof EpostaHatasi || err instanceof ImapHatasi;
    if (!bilinen) console.error('E-postadan fatura alinamadi', err.code || err.name);
    sonuc.hata = bilinen ? err.message : 'E-postadan fatura alınamadı; sonraki denetimde yeniden denenecek.';
  }
  if (ayarOku(subeId).surum !== ayar.surum) return sonuc;
  // Hata sürdükçe aralık katlanarak açılır (en çok 6 saat); başarılı denetim sıfırlar
  const ardisik = sonuc.hata ? durumOku(subeId).ardisik_hata + 1 : 0;
  const aralik = ayar.aralik_dk * 60000;
  const bekleme = Math.max(aralik, Math.min(aralik * 2 ** Math.min(Math.max(0, ardisik - 1), 10), EN_UZUN_BEKLEME_MS));
  durumYaz(subeId, { son: sonuc, ardisik_hata: ardisik, sonraki: simdi + bekleme });
  db.prepare("DELETE FROM fatura_eposta_iletileri WHERE sube_id = ? AND guncelleme < datetime('now', ?)").run(subeId, `-${SAKLAMA_GUN} days`);
  return sonuc;
}

// Şube başına tek denetim: süren varsa onun sonucu beklenir
function tara(subeId, simdi = Date.now()) {
  if (surenler.has(subeId)) return surenler.get(subeId);
  const is = arkaIs(() => calis(subeId, simdi), { bekle: true }).finally(() => surenler.delete(subeId));
  surenler.set(subeId, is);
  return is;
}

async function zamaniGelenleriTara(simdi = Date.now()) {
  for (const { id } of db.prepare('SELECT id FROM subeler').all()) {
    if (bakimda()) return;
    if (ayarOku(id).aktif && simdi >= durumOku(id).sonraki) await tara(id, simdi);
  }
}

function izlemeyiBaslat() {
  if (kapaliNedeni()) return null;
  let calisiyor = false;
  const zamanlayici = setInterval(async () => {
    if (calisiyor) return;
    calisiyor = true;
    try { await zamaniGelenleriTara(); }
    catch (err) { console.error('E-posta fatura denetimi calistirilamadi', err.code || err.name); }
    finally { calisiyor = false; }
  }, 60000);
  zamanlayici.unref();
  return zamanlayici;
}

// Bildirim merkezi: art arda başarısız denetim (faturaBildirimleri.js)
const uyariGerekliMi = (subeId) => ayarOku(subeId).aktif && !kapaliNedeni() && durumOku(subeId).ardisik_hata >= UYARI_ESIGI;

const KUYRUK_SONUCU = { taslak: 'alindi', tekrar: 'tekrar', hata: 'hatali', yeniden_tara: 'hatali', cikarildi: 'atlandi', okundu: 'kontrol' };
// Son iletiler; izin verilmeyenler yalnız sayılır. Kuyruktaki belgenin durumu o anki kuyruk kaydından okunur.
function iletiler(subeId) {
  const kuyrukBelgeleri = db.prepare(`SELECT b.uzanti, b.durum, b.hata, COALESCE(g.fatura_id, b.tekrar_fatura_id) AS fatura_id
    FROM fatura_kuyruk_belgeleri b LEFT JOIN fatura_kuyruk_gruplari g ON g.id = b.grup_id WHERE b.is_id = ? AND b.sube_id = ? ORDER BY b.sira`);
  return db.prepare(`SELECT id, guncelleme, gonderen, sonuc, belgeler, kuyruk_is_id FROM fatura_eposta_iletileri
    WHERE sube_id = ? AND sonuc != 'izinsiz' ORDER BY guncelleme DESC, id DESC LIMIT 20`).all(subeId).map((k) => ({
    id: k.id, tarih: k.guncelleme, gonderen: k.gonderen, sonuc: k.sonuc,
    belgeler: [
      ...JSON.parse(k.belgeler || '[]'),
      ...(k.kuyruk_is_id ? kuyrukBelgeleri.all(k.kuyruk_is_id, subeId).map((b) => ({
        tur: b.uzanti, sonuc: KUYRUK_SONUCU[b.durum] || 'isleniyor', fatura_id: b.fatura_id, ...(b.hata ? { neden: b.hata } : {})
      })) : [])
    ]
  }));
}

function gorunum(user) {
  const subeId = user.sube_id;
  const ayar = ayarOku(subeId);
  const { son, ardisik_hata: ardisikHata, sonraki } = durumOku(subeId);
  const ortak = {
    aktif: ayar.aktif && !kapaliNedeni(), kapali_neden: kapaliNedeni(), son, ardisik_hata: ardisikHata,
    sonraki: ayar.aktif && ardisikHata ? new Date(sonraki).toISOString() : null
  };
  if (user.rol !== 'admin') return ortak;
  return {
    ...ortak,
    ayar: Object.fromEntries(['aktif', 'sunucu', 'port', 'kullanici', 'klasor', 'izinliler', 'gun', 'aralik_dk'].map((k) => [k, ayar[k]])),
    // Yalnız var/yok bilgisi; şifrenin kendisi ya da uzunluğu verilmez
    sifre: { tanimli: Boolean(sifreOku(subeId)), degisken: subeDegiskeni(subeId) },
    iletiler: iletiler(subeId)
  };
}

module.exports = { EpostaHatasi, ayarOku, durumOku, ayarla, dene, tara, zamaniGelenleriTara, izlemeyiBaslat, gorunum, uyariGerekliMi, kapaliNedeni, UYARI_ESIGI };
