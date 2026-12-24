const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

// Sayfa kabugu: gorunumun belgeye bagladigi dinleyiciler sayfadan cikinca hemen kalkar,
// saklanan (suren istekli) sayfa geri gelince yeniden baglanir.
const kaynak = readFileSync(require.resolve('../public/js/app.js'), 'utf8');

test('Escape/"/" gibi belge dinleyicileri sayfadan çıkınca kalkar, saklanan sayfa dönünce geri bağlanır', async () => {
  const dinleyiciler = new Set();
  const location = { hash: '#anasayfa' };
  const gosterilenler = [];
  const yeniContent = () => ({ id: 'content', dataset: {}, cloneNode: () => yeniContent(), replaceWith(yeni) { content = yeni; }, removeAttribute() {}, remove() {}, dispatchEvent(olay) { gosterilenler.push(olay.type); } });
  let content = yeniContent();
  const kutu = { appendChild() {} };
  let istegiBitir;
  const surenIstek = new Promise((resolve) => { istegiBitir = resolve; });
  const kabuk = runInNewContext(kaynak.slice(kaynak.indexOf('const SAKLI_SAYFALAR'), kaynak.indexOf('async function init()')) + `
    const escDinle = () => {};
    globalThis.AnaSayfaView = {
      panoDegistir: () => false,
      render: (kok) => {
        SayfaIsleri.belgeDinleyicisi(kok, 'keydown', escDinle);
        return UI.surenIstek;
      }
    };
    ({ rotayiRenderEt, SAKLI_SAYFALAR, escDinle, aktif: () => aktifSayfa });
  `, {
    document: {
      getElementById: (id) => (id === 'content' ? content : id === 'sakli-sayfalar' ? kutu : { replaceChildren() {} }),
      querySelectorAll: () => [],
      createElement: () => ({ dataset: {}, attachShadow: () => ({ appendChild() {}, append() {}, host: { remove() {} } }) }),
      body: { insertBefore() {}, appendChild() {} },
      addEventListener: (_tur, dinleyici) => dinleyiciler.add(dinleyici),
      removeEventListener: (_tur, dinleyici) => dinleyiciler.delete(dinleyici)
    },
    location, URLSearchParams, CustomEvent, TITLES: {}, WebDil: { t: (metin) => metin }, UI: { toast() {}, surenIstek },
    history: { replaceState() {} }, CURRENT_USER: {},
    NAV: [{ key: 'anasayfa' }, { key: 'giderler' }], menuIcinRolUygunMu: () => true, aktifLinkiGuncelle() {},
    SAYFA_BETIKLERI: { giderler: ['giderler'] }, sayfaBetiginiYukle() {},
    Views: { giderler: { render() {} } }
  });

  const ilkCizim = kabuk.rotayiRenderEt();
  assert.deepEqual([...dinleyiciler], [kabuk.escDinle]);
  const anaSayfa = kabuk.aktif();

  // Ana sayfanin istegi suruyor: sayfa saklanir, dinleyici sonraki tus olayini beklemeden kalkar
  location.hash = '#giderler';
  await kabuk.rotayiRenderEt();
  assert.equal(kabuk.SAKLI_SAYFALAR.get('anasayfa'), anaSayfa);
  assert.equal(dinleyiciler.size, 0);

  // Geri donuste ayni sayfa ve ayni dinleyici geri gelir; suren istek iptal edilmez
  location.hash = '#anasayfa';
  await kabuk.rotayiRenderEt();
  assert.equal(kabuk.aktif(), anaSayfa);
  assert.deepEqual(gosterilenler, ['eczam:sayfa-gosterildi']);
  assert.deepEqual([...dinleyiciler], [kabuk.escDinle]);
  assert.equal(anaSayfa.mesgul, 1);
  istegiBitir();
  await ilkCizim;
  assert.equal(anaSayfa.mesgul, 0);

  // Yarim isi kalmayan sayfa birakilinca dinleyici ve kaydi birlikte silinir
  location.hash = '#giderler';
  await kabuk.rotayiRenderEt();
  assert.equal(kabuk.SAKLI_SAYFALAR.has('anasayfa'), false);
  assert.equal(dinleyiciler.size, 0);
  assert.equal(anaSayfa.belgeDinleyicileri.length, 0);
});

test('sayfadan çıkıldıktan sonra bağlanan dinleyici belgeye eklenmez, erken kaldırma kaydı da siler', () => {
  const dinleyiciler = new Set();
  const sonuc = runInNewContext(kaynak.slice(kaynak.indexOf('const SAKLI_SAYFALAR'), kaynak.indexOf('function sayfaIsleriniIzle')) + `
    const acik = { key: 'anasayfa', belgeDinleyicileri: [] };
    const eski = { key: 'eski', belgeDinleyicileri: [] };
    const acikKok = {};
    const eskiKok = {};
    SAYFA_KAYITLARI.set(acikKok, acik);
    SAYFA_KAYITLARI.set(eskiKok, eski);
    aktifSayfa = acik;
    const f = () => {};
    const g = () => {};
    const kaldir = SayfaIsleri.belgeDinleyicisi(acikKok, 'keydown', f);
    SayfaIsleri.belgeDinleyicisi(eskiKok, 'keydown', g);
    const once = [...UI.dinleyiciler];
    kaldir();
    ({ once, f, sonra: [...UI.dinleyiciler], kayit: acik.belgeDinleyicileri.length, eskiKayit: eski.belgeDinleyicileri.length });
  `, {
    UI: { dinleyiciler },
    document: {
      addEventListener: (_tur, dinleyici) => dinleyiciler.add(dinleyici),
      removeEventListener: (_tur, dinleyici) => dinleyiciler.delete(dinleyici)
    },
    TITLES: {}, WebDil: { t: (metin) => metin }
  });
  assert.deepEqual([...sonuc.once], [sonuc.f]);
  assert.equal(sonuc.sonra.length, 0);
  assert.equal(sonuc.kayit, 0);
  assert.equal(sonuc.eskiKayit, 1);
});
