window.EczamKatalog = (() => {
  let veritabani;
  let is;
  let oturum = 0;
  let bellek;
  const karsilastir = new Intl.Collator('tr', { sensitivity: 'base' }).compare;
  const sirala = (a, b) => karsilastir(a.ad, b.ad) || a.id - b.id;
  const sade = (m) => String(m ?? '').toLocaleLowerCase('tr-TR').normalize('NFKD')
    .replace(/\p{Diacritic}/gu, '').replace(/ı/g, 'i');

  function ac() {
    if (!veritabani) {
      veritabani = new Promise((resolve, reject) => {
        const istek = indexedDB.open('eczam-mobil-katalog', 1);
        istek.onupgradeneeded = () => {
          istek.result.createObjectStore('urunler', { keyPath: 'id' });
          istek.result.createObjectStore('meta');
        };
        istek.onsuccess = () => resolve(istek.result);
        istek.onerror = () => reject(istek.error);
      }).catch((err) => {
        veritabani = null;
        throw err;
      });
    }
    return veritabani;
  }

  async function oku(depo, anahtar) {
    const vt = await ac();
    return new Promise((resolve, reject) => {
      const nesneler = vt.transaction(depo).objectStore(depo);
      const istek = anahtar === undefined ? nesneler.getAll() : nesneler.get(anahtar);
      istek.onsuccess = () => resolve(istek.result);
      istek.onerror = () => reject(istek.error);
    });
  }

  async function yaz(meta, urunler = [], silinenler = [], sifirla = false, oturumNo = oturum) {
    const vt = await ac();
    if (oturumNo !== oturum) return;
    return new Promise((resolve, reject) => {
      const tx = vt.transaction(['meta', 'urunler'], 'readwrite');
      const depo = tx.objectStore('urunler');
      if (sifirla) depo.clear();
      for (const u of urunler) depo.put(u);
      for (const id of silinenler) depo.delete(id);
      const m = tx.objectStore('meta');
      if (meta) m.put(meta, 'durum');
      else m.clear();
      tx.oncomplete = () => { bellek = null; resolve(); };
      tx.onabort = () => reject(tx.error);
    });
  }

  async function esitleCalistir(sahip, get, oturumNo) {
    let meta = await oku('meta', 'durum');
    if (oturumNo !== oturum) return;
    if (meta?.sahip !== sahip) {
      meta = { sahip, tamam: false };
      await yaz(meta, [], [], true, oturumNo);
    }
    while (oturumNo === oturum) {
      const q = new URLSearchParams({ limit: '800' });
      if (!meta.tamam) {
        q.set('tam', '1');
        if (meta.sonId) q.set('son_id', meta.sonId);
      }
      if (meta.seri) {
        q.set('seri', meta.seri);
        q.set('sonra', meta.sonra);
      }
      const veri = await get('/api/ilaclar/degisenler?' + q);
      if (oturumNo !== oturum) return;
      if (veri.yenile) {
        meta = { sahip, tamam: false };
        await yaz(meta, [], [], true, oturumNo);
        continue;
      }
      const tamdi = meta.tamam;
      meta = {
        sahip, seri: veri.seri, sonra: veri.sonra, sonId: veri.son_id,
        tamam: tamdi || !veri.devam, zaman: Date.now(), kampanyalar: veri.kampanyalar ?? meta.kampanyalar
      };
      await yaz(meta, veri.urunler, veri.silinenler, false, oturumNo);
      if (tamdi && !veri.devam) break;
    }
  }

  function esitle(sahip, get) {
    if (!sahip) return Promise.resolve();
    if (is?.sahip === sahip) return is.promise;
    const oturumNo = ++oturum;
    const gorev = { sahip };
    gorev.promise = esitleCalistir(sahip, get, oturumNo).finally(() => { if (is === gorev) is = null; });
    is = gorev;
    return gorev.promise;
  }

  async function ara(sahip, { q = '', filtre = '', limit = 80, offset = 0 } = {}) {
    const meta = await oku('meta', 'durum');
    if (meta?.sahip !== sahip || !meta.tamam) throw new Error('Bu şubenin çevrimdışı kataloğu henüz yüklenmedi.');
    if (filtre === 'skt') throw new Error('Güncel son kullanma tarihi kontrolü için bağlantı gerekir.');
    if (!bellek || bellek.sahip !== sahip) {
      const vt = await ac();
      const urunler = await new Promise((resolve, reject) => {
        const tx = vt.transaction(['meta', 'urunler']);
        const kimlik = tx.objectStore('meta').get('durum');
        const kayitlar = tx.objectStore('urunler').getAll();
        tx.oncomplete = () => resolve(kimlik.result?.sahip === sahip && kimlik.result?.tamam ? kayitlar.result : []);
        tx.onabort = () => reject(tx.error);
      });
      bellek = { sahip, urunler: urunler.sort(sirala).map((u) => ({
        u, aranabilir: sade([u.ad, u.barkod, u.etken_madde, u.kategori].join(' '))
      })) };
    }
    const metin = sade(q.trim());
    const liste = bellek.urunler.filter(({ u, aranabilir }) =>
      (filtre !== 'kritik' || u.stok <= u.kritik_stok) && (!metin || aranabilir.includes(metin))
    );
    return { satirlar: liste.slice(offset, offset + limit).map(({ u }) => u), toplam: liste.length, __onbellekten: meta.zaman };
  }

  // Eşitlenmemişse null: "kampanya yok" ile karışmasın
  async function kampanyalar(sahip) {
    const meta = await oku('meta', 'durum');
    return meta?.sahip === sahip && meta.tamam ? meta.kampanyalar ?? null : null;
  }

  async function urun(sahip, id) {
    const meta = await oku('meta', 'durum');
    return meta?.sahip === sahip ? await oku('urunler', id) ?? null : null;
  }

  function temizle() {
    oturum++;
    is = null;
    bellek = null;
    return yaz(null, [], [], true);
  }
  return { esitle, ara, kampanyalar, urun, temizle };
})();
