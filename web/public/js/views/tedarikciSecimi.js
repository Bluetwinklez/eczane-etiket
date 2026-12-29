// Alış faturasının borcu hangi tedarikçiye yazılacak? Vergi numarası tek karta uymuyorsa kullanıcı seçer:
// kayıtlı kart (isterse numarası eklenir) ya da faturadaki bilgilerle yeni kart. Ad benzerliği yalnız sıralar, seçmez.
(() => {
  const t = (metin, d) => WebDil.t(metin, d);
  const esc = (s) => UI.esc(s);
  const SECIN = 'tedarikci_secin';
  const BIRIM = 'birim_bos';

  function secenekGrubu(baslik, kartlar) {
    return kartlar.length ? `<optgroup label="${esc(t(baslik))}">${kartlar.map((k) =>
      `<option value="${Number(k.id)}">${esc(k.firma_adi)}${k.vergi_no ? ` · ${esc(k.vergi_no)}` : ''}</option>`).join('')}</optgroup>` : '';
  }

  // bilgi: sunucunun { ad, vkn, ayni_vkn, kartlar } yanıtı. Seçim yapılınca tedarikci_secimi nesnesi, vazgeçilince null döner.
  function sec(bilgi, { mesaj, onayMetni = 'Borcu bu tedarikçiye yaz' } = {}) {
    const kartlar = bilgi.kartlar || [];
    const ayni = kartlar.filter((k) => k.ayni_vkn);
    const benzer = kartlar.filter((k) => !k.ayni_vkn && k.benzer);
    const diger = kartlar.filter((k) => !k.ayni_vkn && !k.benzer);
    return new Promise((bitir) => {
      let sonuc = null;
      const m = UI.openModal(`<h3>${esc(t('Tedarikçiyi seçin'))}</h3>
        <p>${esc(mesaj || t('Ürünler stoğa girerken borç da yazılır. Borç hangi tedarikçinin?'))}</p>
        <p class="form-ipucu">${esc(t('Faturada yazan'))}: <b>${esc(bilgi.ad || '—')}</b> · ${esc(t('Vergi no'))}: <b>${esc(bilgi.vkn || '—')}</b></p>
        <form id="ts-form" novalidate>
          <label><input type="radio" name="ts-tur" value="kart" ${kartlar.length ? 'checked' : 'disabled'} /> ${esc(t('Kayıtlı tedarikçi'))}</label>
          <div id="ts-kart-alani">
            <select id="ts-kart" aria-label="${esc(t('Kayıtlı tedarikçi'))}"><option value="">${esc(t('Seçin…'))}</option>
              ${secenekGrubu('Vergi numarası aynı', ayni)}${secenekGrubu('Adı benziyor', benzer)}${secenekGrubu('Tüm tedarikçiler', diger)}</select>
            <label id="ts-vkn-alani" hidden><input type="checkbox" id="ts-vkn-ekle" /> <span></span></label>
            <p id="ts-farkli" class="form-ipucu" role="status" hidden></p>
          </div>
          <label><input type="radio" name="ts-tur" value="yeni" ${kartlar.length ? '' : 'checked'} /> ${esc(t('Faturadaki bilgilerle yeni tedarikçi aç'))}</label>
          <div id="ts-yeni-alani">
            <label for="ts-ad">${esc(t('Firma adı'))}</label><input id="ts-ad" maxlength="200" value="${esc(bilgi.ad || '')}" />
            <label for="ts-vkn">${esc(t('Vergi no'))}</label><input id="ts-vkn" inputmode="numeric" maxlength="11" value="${esc(bilgi.vkn || '')}" />
          </div>
          <p id="ts-hata" class="alan-hatasi" role="alert" hidden></p>
          <div class="modal-actions"><button type="button" class="secondary" data-kapat>${esc(t('Vazgeç'))}</button><button type="submit">${esc(t(onayMetni))}</button></div>
        </form>`, { kapaninca: () => bitir(sonuc) });
      const al = (s) => m.querySelector(s);
      const tur = () => m.querySelector('[name="ts-tur"]:checked')?.value;
      const kart = () => kartlar.find((k) => k.id === Number(al('#ts-kart').value));
      const hataYaz = (metin, alan) => {
        al('#ts-hata').textContent = metin ? t(metin) : '';
        al('#ts-hata').hidden = !metin;
        alan?.focus();
      };
      const ciz = () => {
        const k = kart();
        al('#ts-kart-alani').hidden = tur() !== 'kart';
        al('#ts-yeni-alani').hidden = tur() !== 'yeni';
        const eklenebilir = Boolean(k && bilgi.vkn && !k.vergi_no && !bilgi.ayni_vkn);
        al('#ts-vkn-alani').hidden = !eklenebilir;
        al('#ts-vkn-alani span').textContent = t('{vkn} numarasını bu karta da ekle; sonraki faturalar kendiliğinden eşleşir', { vkn: bilgi.vkn });
        if (!eklenebilir) al('#ts-vkn-ekle').checked = false;
        const farkli = Boolean(k && bilgi.vkn && k.vergi_no && k.vergi_no !== bilgi.vkn);
        al('#ts-farkli').hidden = !farkli;
        al('#ts-farkli').textContent = farkli ? t('Dikkat: bu kartın vergi numarası ({no}) faturadakinden farklı.', { no: k.vergi_no }) : '';
        hataYaz('');
      };
      al('#ts-form').addEventListener('change', ciz);
      ciz();
      al('[data-kapat]').addEventListener('click', () => UI.closeModal(m));
      al('#ts-form').addEventListener('submit', (e) => {
        e.preventDefault();
        if (tur() === 'kart') {
          const k = kart();
          if (!k) return hataYaz('Listeden bir tedarikçi seçin.', al('#ts-kart'));
          sonuc = { id: k.id, ...(al('#ts-vkn-ekle').checked ? { vkn_ekle: true } : {}) };
        } else {
          const firma_adi = al('#ts-ad').value.trim();
          const vergi_no = al('#ts-vkn').value.trim();
          if (!firma_adi) return hataYaz('Firma adını yazın.', al('#ts-ad'));
          if (vergi_no && !/^\d{10,11}$/.test(vergi_no)) return hataYaz('Vergi/TC kimlik no 10 veya 11 haneli olmalı', al('#ts-vkn'));
          sonuc = { yeni: { firma_adi, vergi_no: vergi_no || null } };
        }
        UI.closeModal(m);
      });
    });
  }

  // Birim yazmayan fatura: true hepsi kutu, false kullanıcı kendi yazacak, null vazgeçti. soru: { satirlar, hepsi, supheli }
  const birimSor = (soru) => UI.secim([
    soru.hepsi ? t('Faturada birim yazmıyor. Miktarlar kutu mu?') : t('Birim yazmayan satırlar: {satirlar}. Bu satırlardaki miktarlar kutu mu?', { satirlar: soru.satirlar.join(', ') }),
    soru.supheli.length && t('Birim fiyatı PSF’den yüksek satırlar: {satirlar}. Koli olabilir, kutu sayılmaz; birimini kendiniz yazın.', { satirlar: soru.supheli.join(', ') })
  ].filter(Boolean).join('\n'), [[false, 'Hayır, kendim yazacağım', 'secondary'], [true, 'Evet, hepsi kutu']], { baslik: 'Birim yazmıyor' });

  // istek(ek): sunucu birimi, tedarikçiyi, boş SKT'yi, peşin ödemenin kaynağını ya da elle yazılmış aynı borcu sorarsa pencereyi açıp seçimle yeniden dener. Vazgeçilirse null döner.
  async function sorarak(istek, secenek) {
    const ek = {};
    for (;;) {
      try {
        const r = await istek({ ...ek });
        if (r?.pesin_kasadan) UI.toast(t('Peşin ödeme kasadan düşüldü'), 'success');
        return r;
      } catch (err) {
        if (err.data?.kod === BIRIM && ek.birim_kutu === undefined) {
          const karar = await birimSor(err.data);
          if (karar === null) return null;
          ek.birim_kutu = karar;
          continue;
        }
        if (err.data?.kod === 'pesin_kaynak_sor' && ek.pesin_kaynak === undefined) {
          ek.pesin_kaynak = await UI.pesinKaynakSor(err.data);
          if (!ek.pesin_kaynak) return null;
          continue;
        }
        if (err.data?.kod === 'skt_bos' && ek.skt_bos_onay === undefined) {
          const karar = await UI.sktBosSor(err.message);
          if (karar === null) return null;
          ek.skt_bos_onay = karar;
          continue;
        }
        if (err.data?.kod === 'elle_borc_var' && !ek.mukerrer_onay) {
          if (!(await UI.onay(`${err.message} ${t('Yine de işlensin mi?')}`, { onayMetni: 'Yine de işle', tehlikeli: true }))) return null;
          ek.mukerrer_onay = true;
          continue;
        }
        if (err.data?.kod !== SECIN || !err.data.tedarikci) throw err;
        ek.tedarikci_secimi = await sec(err.data.tedarikci, secenek);
        if (!ek.tedarikci_secimi) return null;
      }
    }
  }

  // Stoğa girmiş ama borcu yazılmamış faturanın borcunu yazar; yazıldıysa true
  async function borcuYaz(f) {
    const r = await sorarak((ek) => (f.mal_kabul_id ? Api.post(`/api/faturalar/borcu-yazilmayanlar/${f.mal_kabul_id}`, ek)
      : Api.post(`/api/faturalar/${f.id}/tedarikci-hesabina-isle`, { ...ek, pesin_sor: true, revizyon: f.revizyon })),
      { mesaj: t('Ürünler daha önce stoğa girdi; yalnız {tutar} borç yazılacak, stok değişmeyecek.', { tutar: UI.tl(f.tutar) }) });
    if (!r) return false;
    UI.toast(t('{ad} hesabına {tutar} borç yazıldı', { ad: r.tedarikci.firma_adi, tutar: UI.tl(r.tutar) }), 'success');
    return true;
  }

  // Stoğa alınmamış faturanın nedeni; neden tedarikçiyse seçim düğmesiyle. Engel yoksa boş metin döner.
  // kisa: listede tek satırlık neden görünür; tam cümle ekran okuyucuya ve ipucuna yazılır
  // birimDugmesi: birim yazmayan onaylı faturada soru ve "Evet, hepsi kutu"
  function stokNotu(f, dugmeli, { kisa: kisaGoster = false, birimDugmesi = dugmeli && !kisaGoster } = {}) {
    const neden = f.stok_bekleme_nedeni;
    if (!neden) return '';
    const kisa = neden.replace(/[.]$/, '');
    // Yalnız sıradan sözcüğün baş harfi küçülür; fatura numarası ve kısaltma ("SNT2026…", "KDV") olduğu gibi kalır
    const tam = t(`Stoğa alınmadı: ${/^\p{Lu}-?\p{Ll}/u.test(kisa) ? kisa.charAt(0).toLocaleLowerCase('tr-TR') + kisa.slice(1) : kisa}`);
    const ozet = kisaGoster && f.stok_bekleme_kisa ? t(`Stoğa alınmadı: ${f.stok_bekleme_kisa}`) : tam;
    return `<div class="fa-hucre-alt fa-stok-notu" data-stok-notu><small${ozet === tam ? '' : ` title="${esc(tam)}"`}>${ozet === tam ? esc(tam) : `<span aria-hidden="true">${esc(ozet)}</span><span class="gizli-metin">${esc(tam)}</span>`}</small>
      ${dugmeli && f.stok_bekleme_kodu === SECIN ? `<button type="button" class="secondary" data-stok-tedarikci="${Number(f.id)}">${esc(t('Tedarikçi seç'))}</button>` : ''}
      ${birimDugmesi && f.stok_bekleme_kodu === BIRIM ? `<p>${esc(t('Faturada birim yazmıyorsa miktarlar kutu mu?'))} <button type="button" data-stok-birim="${Number(f.id)}">${esc(t('Evet, hepsi kutu'))}</button></p>` : ''}</div>`;
  }

  // Tedarikçi seçilir; fatura (gerekiyorsa) onaylanır, stok ve borç birlikte yazılır. Vazgeçilirse null, yazıldıysa sunucu yanıtı döner.
  async function stogaAl({ id, revizyon, birim_kutu }) {
    const f = await Api.get(`/api/faturalar/${id}`);
    if (f.revizyon !== revizyon) throw new Error(t('Fatura bu arada değişti. Yenileyip tekrar deneyin.'));
    const r = await sorarak((ek) => Api.put(`/api/faturalar/${id}`, {
      birim_kutu, birim_sor: true, ...ek, onayla: true, otomatik_stok: true, tedarikci_sor: true, skt_bos_sor: true, pesin_sor: true, mukerrer_sor: true, revizyon,
      kontrol_onay: f.durum === 'onaylandi' ? f.onay_kontrol?.isaretlenen || [] : []
    }), { mesaj: f.durum === 'onaylandi' ? undefined : t('Seçince fatura onaylanır, ürünler stoğa girer ve borç yazılır. Borç hangi tedarikçinin?') });
    if (!r) return null;
    if (r.mal_kabul_id) UI.toast(t('Stoğa {adet} adet eklendi · Mal kabul #{no}', { adet: r.stok_adedi, no: r.mal_kabul_id }) + (fiyatKaldi(r) ? `. ${fiyatKaldi(r)}` : ''), 'success');
    else UI.toast(`${t('Stok bekliyor.')} ${r.stok_bekleme_nedeni || ''}`, 'warning');
    return r;
  }

  // Otomatik stok girişinde katalogdaki alış fiyatı eski kaldıysa tek cümle; kalmadıysa boş metin
  const fiyatKaldi = (r) => (r?.alis_fiyati_bekleyen?.length ? t('{n} ürünün katalogdaki alış fiyatı değişmedi', { n: r.alis_fiyati_bekleyen.length }) : '');

  // Aynı cümle eski → yeni fiyatlarla; yetkiliye yazma düğmesi
  function fiyatNotu(f, dugmeli) {
    if (!fiyatKaldi(f)) return '';
    return `<div class="card" id="fa-fiyat-kaldi" role="status" style="margin-bottom:12px"><b>${esc(fiyatKaldi(f))}</b>
      <ul style="margin:6px 0;padding-left:18px;overflow-wrap:anywhere">${f.alis_fiyati_bekleyen.map((k) => `<li>${esc(k.ad)}: ${esc(UI.tl(k.eski))} → <b>${esc(UI.tl(k.yeni))}</b></li>`).join('')}</ul>
      ${dugmeli ? `<button type="button" class="secondary" data-fiyat-yaz>${esc(t('Yeni alış fiyatlarını yaz'))}</button>` : ''}</div>`;
  }

  // Yarıdan fazla düşen fiyat sorulur; istenmezse o ürünün eski fiyatı kalır
  function fiyatNotuBagla(kok, faturaId, sonra) {
    kok.querySelector('[data-fiyat-yaz]')?.addEventListener('click', UI.kilitli(async () => {
      const govde = { fatura_id: faturaId };
      try {
        let r;
        while (!r) try {
          r = await Api.post('/api/mal-kabul/alis-fiyati-uygula', govde);
        } catch (err) {
          if (err.data?.kod !== 'alis_dususu' || govde.alis_dususu_onay !== undefined) throw err;
          govde.alis_dususu_onay = await UI.onay(`${err.message} ${t('Katalogdaki alış fiyatı yenisiyle değişsin mi?')}`, { baslik: 'Alış fiyatı çok düştü', onayMetni: 'Yeni fiyatı yaz', vazgecMetni: 'Eski fiyat kalsın' });
        }
        UI.toast(r.degisen.length ? t('{n} ürünün alış fiyatı yazıldı', { n: r.degisen.length }) : t('Alış fiyatı değiştirilmedi'), r.degisen.length ? 'success' : 'info');
        await sonra();
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
  }

  // Notun düğmesine bağlanır. once: false dönerse işlem başlamaz.
  function stokNotuBagla(kok, revizyonBul, sonra, once = () => true) {
    kok.querySelectorAll('[data-stok-tedarikci], [data-stok-birim]').forEach((b) => b.addEventListener('click', UI.kilitli(async (e) => {
      e.stopPropagation();
      if (!once()) return;
      const id = Number(b.dataset.stokTedarikci ?? b.dataset.stokBirim);
      try {
        const r = await stogaAl({ id, revizyon: revizyonBul(id), birim_kutu: b.dataset.stokBirim ? true : undefined });
        if (r) await sonra(r, id);
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    })));
  }

  // Ödemeler ve Tedarikçiler ekranındaki "Stoğa alındı, borcu yazılmadı (n)" kartı; kayıt yoksa görünmez
  async function borcsuzKartiCiz(kutu, sonra) {
    let liste;
    try {
      liste = await Api.get('/api/faturalar/borcu-yazilmayanlar');
    } catch (err) {
      kutu.innerHTML = `<div class="card" role="alert">${esc(err.message)}</div>`;
      return;
    }
    if (!kutu.isConnected) return;
    if (!liste.length) {
      kutu.innerHTML = '';
      return;
    }
    kutu.innerHTML = `<div class="card" data-borcsuz style="margin-bottom:12px"><h3 style="margin-top:0">${esc(t('Stoğa alındı, borcu yazılmadı ({n})', { n: liste.length }))}</h3>
      <p class="form-ipucu">${esc(t('Bu ürünler stokta, ama borçları hiçbir tedarikçinin hesabında yok.'))}</p>
      <div class="tablo-kaydir"><table><thead><tr><th>Tarih</th><th>Tedarikçi</th><th>Fatura No</th><th class="num">Tutar</th><th></th></tr></thead><tbody>
      ${liste.map((f, i) => `<tr><td>${esc(f.tarih ? UI.tarih(f.tarih) : '—')}</td><td>${esc(f.tedarikci_ad || '—')}</td>
        <td>${f.mal_kabul_id ? esc(`${t('Mal kabul #{no}', { no: f.mal_kabul_id })} · ${f.fatura_no || '—'}`)
          : `<a href="#faturalar?fatura=${Number(f.id)}">${esc(f.fatura_no || `#${f.id}`)}</a>`}</td><td class="num">${esc(UI.tl(f.tutar))}</td>
        <td><button type="button" data-borc-yaz="${i}">${esc(t('Borcu yaz'))}</button></td></tr>`).join('')}
      </tbody></table></div></div>`;
    kutu.querySelectorAll('[data-borc-yaz]').forEach((b) => b.addEventListener('click', UI.kilitli(async () => {
      try {
        if (!(await borcuYaz(liste[Number(b.dataset.borcYaz)]))) return;
        sonra?.();
      } catch (err) {
        UI.toast(err.message, 'error');
      }
      await borcsuzKartiCiz(kutu, sonra);
    })));
  }

  window.TedarikciSecimi = { sec, sorarak, borcuYaz, borcsuzKartiCiz, stokNotu, stogaAl, stokNotuBagla, fiyatKaldi, fiyatNotu, fiyatNotuBagla };
})();
