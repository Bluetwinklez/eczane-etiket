// Reçete Kontrol'ün "Kâğıt reçete" bölümü: eczacının kâğıda bakarak işaretlediği kontrol listesi.
// Program el yazısını okumaz. Numara ve ad istenmez; doğum tarihi yalnız yaş karşılaştırması için gönderilir, kaydedilmez.
(function () {
  const BAKMADIM = '<option value="">Bakmadım</option>';
  const secim = (alan, ad, secenekler) => `<div><label for="rk-kagit-${alan}">${ad}</label><select id="rk-kagit-${alan}" name="kagit_${alan}" data-kagit="${alan}">${BAKMADIM}${secenekler
    .map(([v, y]) => `<option value="${v}">${y}</option>`)
    .join('')}</select></div>`;
  const VAR_YOK = [['var', 'Var'], ['yok', 'Yok']];
  const AYNI_FARKLI = [['ayni', 'Aynı'], ['farkli', 'Farklı']];
  const tarih = (alan, ad) => `<div><label for="rk-kagit-${alan}">${ad}</label><input type="date" id="rk-kagit-${alan}" name="kagit_${alan}" data-kagit="${alan}" /></div>`;
  const isaret = (alan, ad) => `<div><label><input type="checkbox" name="kagit_${alan}" data-kagit="${alan}" /> ${ad}</label></div>`;

  const html = () => `<details id="rk-kagit"><summary>Kâğıt reçete</summary>
      <p class="form-ipucu">Kâğıda bakıp işaretleyin; program el yazısını okumaz. Bakmadığınız satırlar sonuçta "bakılmadı" diye yazar. Düzeltmeyi hekim ya da hastane yapar.</p>
      <div class="form-grid">
        ${isaret('kullanildi', 'Bu bir kâğıt reçete')}
        ${secim('kase', 'Hekim kaşesi', VAR_YOK)}
        ${secim('imza', 'Hekim imzası', VAR_YOK)}
        ${secim('erecete_notu', '"e-reçete çalışmıyor" notu', VAR_YOK)}
        ${secim('tarih_kutusu', 'Tarih kutusu', [['var', 'Dolu'], ['yok', 'Boş']])}
      </div>
      <details id="rk-kagit-diger" hidden><summary>Protokol, tarihler, yaş ve kullanım notu</summary>
        <div class="form-grid">
          ${secim('protokol', 'Protokol numarası', VAR_YOK)}
          ${isaret('protokol_hasta_no', 'Protokol numarası, hastanenin hasta numarasıyla aynı')}
          ${tarih('etiket_tarihi', 'Hastane etiketindeki tarih')}
          ${tarih('randevu_tarihi', 'Randevu tarihi (varsa)')}
          <div><label for="rk-kagit-dogum_tarihi">Doğum tarihi (kaydedilmez)</label><input type="date" id="rk-kagit-dogum_tarihi" name="kagit_dogum_tarihi" data-kagit="dogum_tarihi" autocomplete="off" />
            <small class="form-ipucu" id="rk-kagit-yas-sonuc"></small></div>
          ${isaret('profilaksi_notu', 'Notta profilaksi (koruyucu kullanım) yazıyor')}
          <div><label for="rk-kagit-kullanim_gun">Kaç gün kullanılacak</label><input type="text" inputmode="numeric" data-sayi-alan="0" id="rk-kagit-kullanim_gun" name="kagit_kullanim_gun" data-kagit="kullanim_gun" maxlength="3" /></div>
        </div>
        <p class="form-ipucu">Yaş kontrolü için yukarıdaki "Hasta yaşı" kutusuna kâğıtta yazan yaşı girin. Doğum tarihi yalnız karşılaştırma için kullanılır; sonuçta yaşın uyup uymadığı kalır.</p>
      </details>
      <details id="rk-kagit-medula" hidden><summary>Medula ekranıyla karşılaştırma</summary>
        <p class="form-ipucu">Medula ekranınızdaki bilgiyle kâğıttakini siz karşılaştırın. Numaraları buraya yazmayın; yalnızca aynı mı, farklı mı olduğunu seçin.</p>
        <div class="form-grid">
          ${secim('brans', 'Hekimin branşı', AYNI_FARKLI)}
          ${secim('diploma', 'Diploma numarası', AYNI_FARKLI)}
          ${secim('tescil', 'Tescil numarası', AYNI_FARKLI)}
          ${secim('kase_medula', 'Kaşedeki bilgiler', AYNI_FARKLI)}
        </div>
      </details>
    </details>`;

  const alanlar = (kok) => [...kok.querySelectorAll('[data-kagit]')];
  const alan = (kok, ad) => kok.querySelector(`[data-kagit="${ad}"]`);

  // "Bu bir kâğıt reçete" işaretli değilse null döner: bölüm kullanılmadı
  function oku(kok) {
    if (!alan(kok, 'kullanildi').checked) return null;
    return Object.fromEntries(alanlar(kok).map((a) => [a.dataset.kagit, a.type === 'checkbox' ? a.checked : a.value || null]));
  }

  function doldur(kok, kagit) {
    const k = kagit || {};
    for (const a of alanlar(kok)) {
      const v = k[a.dataset.kagit];
      if (a.type === 'checkbox') a.checked = v === true;
      else a.value = v || '';
    }
    kok.querySelector('#rk-kagit').open = !!k.kullanildi;
    kok.querySelector('#rk-kagit-yas-sonuc').textContent = k.yas_uyumsuz === true ? 'Son karşılaştırmada yaş uyuşmadı.' : k.yas_uyumsuz === false ? 'Son karşılaştırmada yaş uydu.' : '';
  }

  // Bölümde bir şey seçilince "Bu bir kâğıt reçete" kendiliğinden işaretlenir
  function bagla(kok) {
    const bolum = kok.querySelector('#rk-kagit');
    // Bölüm kapalıyken içindeki katlı başlıklar yer tutmaz; yoksa telefonda alt çubuğun altında görünmez bir başlık kalır
    bolum.addEventListener('toggle', () => bolum.querySelectorAll('details').forEach((d) => (d.hidden = !bolum.open)));
    bolum.addEventListener('change', (e) => {
      const t = e.target;
      if (!t.dataset.kagit || t.dataset.kagit === 'kullanildi') return;
      if (t.type === 'checkbox' ? t.checked : t.value) alan(kok, 'kullanildi').checked = true;
    });
  }

  window.ReceteKagit = { html, oku, doldur, bagla };
})();
