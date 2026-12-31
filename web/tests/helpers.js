// Her test dosyasi node --test tarafindan ayri bir proseste calistirilir;
// bu yuzden her dosya kendi izole, bellek ici veritabanini alir.
process.env.ECZANEM_DB_PATH = ':memory:';

const app = require('../server/app');

async function sunucuBaslat() {
  const server = app.listen(0, '127.0.0.1');
  // spawnSync gibi süreci durduran testlerde sunucu boştaki bağlantıyı tam yeniden kullanılırken kapatmasın (ECONNRESET)
  server.keepAliveTimeout = 0;
  await new Promise((resolve) => server.once('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    base,
    kapat: () =>
      new Promise((resolve) => {
        server.closeAllConnections();
        server.close(resolve);
      })
  };
}

function istemci(base) {
  let cookie = '';

  async function istek(method, url, body, ekBasliklar) {
    const headers = { ...ekBasliklar };
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    if (cookie) headers.Cookie = cookie;

    const res = await fetch(base + url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined
    });

    const setCookie = res.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];

    const contentType = res.headers.get('content-type') || '';
    let data = null;
    if (res.status !== 204) {
      data = contentType.includes('application/json') ? await res.json() : await res.text();
    }
    return { status: res.status, data, headers: res.headers };
  }

  return {
    get: (url) => istek('GET', url),
    post: (url, body = {}, headers) => istek('POST', url, body, headers),
    onay: (url, body) => istek('POST', url, body, { Origin: base }),
    put: (url, body = {}) => istek('PUT', url, body),
    del: (url) => istek('DELETE', url),
    girisYap: (kullaniciAdi, sifre) => istek('POST', '/api/auth/login', { kullanici_adi: kullaniciAdi, sifre }),
    cerez: () => cookie
  };
}

const DEMO = {
  admin: ['admin', 'admin123'],
  eczaci: ['eczaci', 'eczaci123'],
  kasiyer: ['kasiyer', 'kasiyer123']
};

// Demo hesaplar ilk giriste sifre degistirmeye zorlanir; degisen sifreyi
// bu proses icinde hatirlar ki ayni rolle tekrar giris yapilabilsin.
const guncelSifreler = {};

async function girisliIstemci(base, rol) {
  const [kullaniciAdi, ilkSifre] = DEMO[rol];
  const sifre = guncelSifreler[kullaniciAdi] || ilkSifre;
  const c = istemci(base);
  const res = await c.girisYap(kullaniciAdi, sifre);
  if (res.status !== 200) throw new Error(`${rol} girisi basarisiz: ${res.status} ${JSON.stringify(res.data)}`);

  if (res.data.user.sifre_degistirilmeli) {
    const yeni = `${kullaniciAdi}Yeni2026`;
    const d = await c.post('/api/auth/sifre-degistir', { mevcut_sifre: sifre, yeni_sifre: yeni });
    if (d.status !== 200) throw new Error(`${rol} sifre degisimi basarisiz: ${JSON.stringify(d.data)}`);
    guncelSifreler[kullaniciAdi] = yeni;
  }
  return c;
}

// Yapay zekâ okuması testlerinde gerçek OCR yerine: sayfa düz beyaz görüntü, kişisel bilgi içermeyen iki satır.
// app.locals.faturaSayfaOcr'a verilir; maskeleme (bulgu, karartma, PNG) gerçek kodla çalışır.
function sahteSayfaOcr(faturaNo = 'DNM2026000000001') {
  const { griPngYaz } = require('../server/faturaKisiselMaske');
  const png = griPngYaz({ genislik: 60, yukseklik: 40, gri: new Uint8Array(60 * 40).fill(255) });
  return async () => ({
    png,
    satirlar: [
      { metin: 'DENEME ECZA DEPOSU', x: 2, y: 2, genislik: 50, yukseklik: 6, kelimeler: [] },
      { metin: `FATURA NO ${faturaNo}`, x: 2, y: 12, genislik: 50, yukseklik: 6, kelimeler: [] }
    ]
  });
}

// Yazısı bulunan ama fatura bilgisi taşımayan sayfa: maskeleme çalışır, yerel okuma sonuç vermez
function bilgisizSayfaOcr() {
  const { griPngYaz } = require('../server/faturaKisiselMaske');
  const png = griPngYaz({ genislik: 60, yukseklik: 40, gri: new Uint8Array(60 * 40).fill(255) });
  return async () => ({
    png,
    satirlar: ['zzz yyy xxx', 'www vvv uuu ttt'].map((metin, i) => ({ metin, x: 2, y: 2 + i * 10, genislik: 50, yukseklik: 6, kelimeler: [] }))
  });
}

// Yüklenen fotoğraf sunucuda arka planda okunur; okuma bitince faturanın son hâlini döner
async function okumaBitince(istemci, id) {
  for (let i = 0; i < 1000; i++) {
    const f = (await istemci.get(`/api/faturalar/${id}`)).data;
    if (f.durum !== 'okunuyor') return f;
    await new Promise((coz) => setTimeout(coz, 20));
  }
  throw new Error(`Fatura #${id} okuması bitmedi`);
}

// Sistem ayarındaki "Bilgisayar okusun" seçimi: belge yapay zekâya yalnız o belge için verilen onayla, maskelenerek gider
function bilgisayarOkusun() {
  const { db } = require('../server/db');
  for (const s of db.prepare('SELECT id FROM subeler').all()) {
    db.prepare('INSERT OR REPLACE INTO ayarlar (anahtar, deger) VALUES (?, ?)').run(`fatura_yz_kalici_izin:${s.id}`, JSON.stringify({ acik: false }));
  }
}

module.exports = { bilgisayarOkusun, bilgisizSayfaOcr, okumaBitince, sunucuBaslat, istemci, girisliIstemci, DEMO, sahteSayfaOcr };
