(function () {
  const e = (v) => UI.esc(v == null ? '' : String(v));
  const para = (v) => v == null ? 'Bilinmiyor' : UI.tl(v / 100);
  const sayi = (v) => Number(v).toLocaleString('tr-TR', { maximumFractionDigits: 2 });

  Views.zamGunu = {
    async render(container) {
      container.innerHTML = `
        <section class="card" aria-labelledby="zam-hesap-baslik">
          <h3 id="zam-hesap-baslik">Beklenen artış hesabı</h3>
          <p class="form-ipucu">Beklediğiniz artışı kendiniz yazın. Bu hesap fiyatı ve stoğu değiştirmez.</p>
          <form id="zam-form">
            <div class="form-grid">
              <div><label for="zam-oran">Beklenen artış (%)</label><input id="zam-oran" name="oran" type="text" inputmode="decimal" data-sayi-alan="4" data-kesin required autocomplete="off" /></div>
              <div><label for="zam-tarih">Beklenen artış tarihi</label><input id="zam-tarih" name="tarih" type="date" required /></div>
              <div><label for="zam-kapsam">Kapsam</label><select id="zam-kapsam" name="kapsam">
                <option value="tumu">Tüm ürünler</option><option value="receteli">Reçeteli ürünler</option><option value="kategori">Kategori</option>
              </select></div>
              <div id="zam-kategori-alani" hidden><label for="zam-kategori">Kategori</label><select id="zam-kategori" name="kategori" disabled><option value="">Kategori seçin</option></select></div>
              <div><label for="zam-hafta">Kaç haftalık stok karşılansın?</label><input id="zam-hafta" name="hafta" type="number" min="1" max="52" step="1" value="6" required /></div>
              <div><label for="zam-nakit">Nakit sınırı (TL, isteğe bağlı)</label><input id="zam-nakit" name="nakit" type="text" inputmode="decimal" data-sayi-alan="2" aria-describedby="zam-nakit-ipucu" autocomplete="off" /></div>
            </div>
            <p class="form-ipucu" id="zam-nakit-ipucu">Boş bırakılırsa sınır uygulanmaz. Kayıtlı alış ve satış fiyatları kullanılır; tahmini kazanç, alışı öne çekmenin maliyet avantajıdır. Gerçekleşmiş kâr değildir.</p>
            <div class="form-actions">
              <button type="submit" id="zam-hesapla">Hesapla</button>
              <a class="dugme secondary" href="#etiketler?zam=1">Fiyat listesi yükle</a>
            </div>
          </form>
          <p id="zam-durum" role="status" aria-live="polite"></p>
        </section>
        <section id="zam-sonuc" hidden aria-label="Hazırlık hesabı"></section>
        <section class="card" aria-labelledby="zam-degisen-baslik">
          <h3 id="zam-degisen-baslik">Satış fiyatı değişen ürünler</h3>
          <p class="form-ipucu">Fiyat listesini yükleyip uyguladıktan sonra yenileyin. Seçilen tarihten bu yana fiyat değişikliği kaydı olan şube ürünleri gösterilir; elle yapılan değişiklikler de dahildir.</p>
          <div class="toolbar">
            <button type="button" class="secondary" id="zam-degisen-yenile">Değişen fiyatları yenile</button>
          </div>
          <div id="zam-degisen" aria-live="polite"></div>
        </section>
        <section class="card" aria-labelledby="zam-dusen-baslik">
          <h3 id="zam-dusen-baslik">Fiyatı düşen ürünler</h3>
          <p class="form-ipucu">Stok zararı bildirimi hazırlığı için: fiyatın düştüğü günün başındaki stok ve kayıtlı karekodlar listelenir. Bildirimi siz yaparsınız; program bir yere göndermez.</p>
          <form id="zam-dusen-form" class="toolbar">
            <label for="zam-dusen-tarih">Fiyatın düştüğü gün</label>
            <input id="zam-dusen-tarih" type="date" required value="${e(UI.bugun())}" />
            <button type="submit" class="secondary">Listele</button>
          </form>
          <div id="zam-dusen" aria-live="polite"></div>
        </section>`;
      const form = container.querySelector('#zam-form');
      const sonuc = container.querySelector('#zam-sonuc');
      const durum = container.querySelector('#zam-durum');
      const degisen = container.querySelector('#zam-degisen');
      let nesil = 0, hesapSorgusu = null, degisenSorgusu = null;
      const mesaj = (s) => { durum.textContent = s; };
      const sorguOku = () => new URLSearchParams(new FormData(form));
      const tarihHazir = () => {
        const tarih = form.querySelector('#zam-tarih');
        return tarih.reportValidity() && (form.elements.kapsam.value !== 'kategori' || form.elements.kategori.reportValidity());
      };
      const kapsamUygula = () => {
        const acik = form.elements.kapsam.value === 'kategori';
        container.querySelector('#zam-kategori-alani').hidden = !acik;
        form.elements.kategori.disabled = !acik;
        form.elements.kategori.required = acik;
      };
      form.elements.kapsam.addEventListener('change', kapsamUygula);
      form.addEventListener('input', () => {
        nesil++;
        hesapSorgusu = null;
        degisenSorgusu = null;
        sonuc.hidden = true;
        degisen.replaceChildren();
        mesaj('Seçimler değişti. Sonuçları yeniden hesaplayın veya değişen fiyatları yenileyin.');
      });
      async function hesapla(sayfa = 1) {
        const no = ++nesil;
        const q = sorguOku();
        q.set('sayfa', String(sayfa));
        container.querySelector('#zam-hesapla').disabled = true;
        hesapSorgusu = null;
        sonuc.hidden = true;
        mesaj('Hazırlık hesabı yapılıyor…');
        try {
          const v = await Api.get('/api/zam-gunu?' + q);
          if (no !== nesil) return;
          hesapSorgusu = q.toString();
          const o = v.ozet, liste = v.oneriler;
          sonuc.innerHTML = `<div class="card">
            <h3>Stok değeri</h3>
            <p class="form-ipucu">Kayıtlı birim fiyatlara aynı artış uygulanır. Alış değeri yenileme maliyetidir; muhasebe maliyet kaydını değiştirmez.</p>
            <div class="tablo-kaydir" tabindex="0" role="region" aria-label="Stok değerleri"><table tabindex="0">
              <thead><tr><th scope="col">Değer</th><th scope="col">Şimdi</th><th scope="col">Artış sonrası</th><th scope="col">Fark</th></tr></thead>
              <tbody><tr><th scope="row">Alış fiyatıyla</th><td>${e(para(o.maliyet_kurus))}</td><td>${e(para(o.sonra_maliyet_kurus))}</td><td>${e(para(o.maliyet_fark_kurus))}</td></tr>
              <tr><th scope="row">Satış fiyatıyla</th><td>${e(para(o.satis_kurus))}</td><td>${e(para(o.sonra_satis_kurus))}</td><td>${e(para(o.satis_fark_kurus))}</td></tr></tbody>
            </table></div>
            <p class="form-ipucu">Alış fiyatı eksik stok ürünü: ${e(o.eksik_maliyet)}. Satış fiyatı eksik stok ürünü: ${e(o.eksik_satis)}. Eksik ve sıfır fiyatlar toplama katılmaz; varsa toplam kısmi değerdir.</p>
          </div><div class="card">
            <h3>Ön alım önerileri</h3>
            <div class="stat-row">
              <div class="stat-tile"><div class="label">Önerilen alım</div><div class="value">${e(para(o.alis_kurus))}</div></div>
              <div class="stat-tile"><div class="label">Tahmini maliyet avantajı</div><div class="value">${e(para(o.kazanc_kurus))}</div></div>
            </div>
            <div class="toolbar">
              <button type="button" class="secondary" id="zam-siparis" ${o.alis_kurus > 0 ? '' : 'disabled'}>Sipariş taslağına aktar</button>
              <a class="dugme secondary" href="/api/zam-gunu/csv?${e(q.toString())}" download>CSV indir</a>
              <a class="dugme secondary" href="/api/zam-gunu/xlsx?${e(q.toString())}" download>Excel indir</a>
            </div>
            <p class="form-ipucu">Sipariş ekranında depo seçip onaylamanız gerekir. Adetleri değiştirirseniz nakit sınırını yeniden kontrol edin.</p>
            <details class="yardim">
              <summary>Nasıl kullanılır?</summary>
              <p>${e(v.satis_baslangic)} – ${e(v.bugun)} arasındaki 12 haftanın net satışı kullanılır; stoğa dönen iadeler düşülür.
                Hedef ${e(v.hafta)} hafta; eldeki stok ve açık siparişler düşülür. Sıfır satışlı ve alış fiyatı bilinmeyen ürünler önerilmez.
                Nakit sınırı, TL başına en yüksek tahmini avantaj sırasıyla uygulanır.</p>
              <p>Son kullanma denetimi bugünden başlar; eldeki stok, açık sipariş ve öneri toplamını en erken parti tarihine kadar beklenen satışla karşılaştırır. Yeni gelecek ürünlerin tarihleri bilinmiyor.</p>
            </details>
            <div class="tablo-kaydir" tabindex="0" role="region" aria-label="Ön alım ürünleri"><table tabindex="0">
              <thead><tr><th scope="col">Ürün</th><th scope="col">Haftalık satış</th><th scope="col">Stok</th><th scope="col">Açık sipariş</th><th scope="col">Sınır öncesi adet</th><th scope="col">Önerilen adet</th><th scope="col">Alım tutarı</th><th scope="col">Tahmini avantaj</th><th scope="col">Son kullanma uyarısı</th></tr></thead><tbody>
              ${liste.satirlar.map((u) => `<tr><td>${e(u.ad)}</td><td>${e(sayi(u.haftalik))}</td><td>${e(u.stok)}</td><td>${e(u.acik_siparis)}</td><td>${e(u.ihtiyac)}</td><td>${e(u.onerilen_adet)}</td><td>${e(para(u.tutar_kurus))}</td><td>${e(para(u.kazanc_kurus))}</td><td>${e(u.skt_uyari ? 'En erken son kullanma tarihine kadar satılması zor: ' + u.skt : u.skt ? u.skt : 'Son kullanma tarihi bilinmiyor')}</td></tr>`).join('') || '<tr><td colspan="9" class="empty-state">Bu seçimlerle ön alım ihtiyacı yok.</td></tr>'}
              </tbody></table></div>
            <div class="toolbar"><button type="button" class="secondary" id="zam-once" ${liste.sayfa <= 1 ? 'disabled' : ''}>Önceki</button>
              <span>${e(liste.sayfa)} / ${e(liste.toplam_sayfa)} · ${e(liste.toplam)} ürün</span>
              <button type="button" class="secondary" id="zam-sonra" ${liste.sayfa >= liste.toplam_sayfa ? 'disabled' : ''}>Sonraki</button></div>
          </div>`;
          sonuc.hidden = false;
          sonuc.querySelector('#zam-once').onclick = () => hesapla(liste.sayfa - 1);
          sonuc.querySelector('#zam-sonra').onclick = () => hesapla(liste.sayfa + 1);
          sonuc.querySelector('#zam-siparis').onclick = () => {
            if (!hesapSorgusu) return;
            sessionStorage.setItem('eczam:zam-siparis', hesapSorgusu);
            location.hash = 'siparisler';
          };
          mesaj('Hazırlık hesabı tamamlandı. Fiyat ve stok değişmedi.');
        } catch (err) { if (no === nesil) mesaj(err.message); }
        finally { container.querySelector('#zam-hesapla').disabled = false; }
      }
      form.addEventListener('submit', (ev) => { ev.preventDefault(); hesapla(); });

      async function degisenleriYukle(sayfa = 1) {
        if (!tarihHazir()) return;
        const no = ++nesil;
        const q = sorguOku();
        q.set('sayfa', String(sayfa));
        degisenSorgusu = null;
        degisen.textContent = 'Fiyat değişiklikleri okunuyor…';
        try {
          const v = await Api.get('/api/zam-gunu/degisenler?' + q);
          if (no !== nesil) return;
          degisenSorgusu = q.toString();
          degisen.innerHTML = `<div class="toolbar">
              <button type="button" class="secondary" id="zam-etiket" ${v.satirlar.length ? '' : 'disabled'}>Raf etiketlerini bas</button>
              <span>${e(v.toplam)} ürün</span>
            </div>
            <p class="form-ipucu">Etiket düğmesi bu sayfadaki en fazla 50 ürünü mevcut etiket ekranında seçer.</p>
            <div class="tablo-kaydir" tabindex="0" role="region" aria-label="Fiyatı değişen ürünler"><table tabindex="0"><thead><tr><th scope="col">Ürün</th><th scope="col">Güncel satış fiyatı</th><th scope="col">Son değişiklik</th></tr></thead><tbody>
            ${v.satirlar.map((u) => `<tr><td>${e(u.ad)}</td><td>${e(para(u.satis_kurus))}</td><td>${e(u.son_degisim)}</td></tr>`).join('') || '<tr><td colspan="3" class="empty-state">Seçilen tarihten bu yana değişiklik yok.</td></tr>'}</tbody></table></div>
            <div class="toolbar"><button type="button" class="secondary" id="zam-degisen-once" ${v.sayfa <= 1 ? 'disabled' : ''}>Önceki değişenler</button><span>${e(v.sayfa)} / ${e(v.toplam_sayfa)}</span><button type="button" class="secondary" id="zam-degisen-sonra" ${v.sayfa >= v.toplam_sayfa ? 'disabled' : ''}>Sonraki değişenler</button></div>`;
          degisen.querySelector('#zam-etiket').onclick = () => {
            if (!degisenSorgusu) return;
            sessionStorage.setItem('eczam:zam-etiket', degisenSorgusu);
            location.hash = 'etiketler?zam=1';
          };
          degisen.querySelector('#zam-degisen-once').onclick = () => degisenleriYukle(v.sayfa - 1);
          degisen.querySelector('#zam-degisen-sonra').onclick = () => degisenleriYukle(v.sayfa + 1);
        } catch (err) { if (no === nesil) degisen.textContent = err.message; }
      }
      const dusen = container.querySelector('#zam-dusen');
      let dusenNesil = 0;
      async function dusenleriYukle(sayfa = 1) {
        const no = ++dusenNesil;
        const q = new URLSearchParams({ tarih: container.querySelector('#zam-dusen-tarih').value, sayfa: String(sayfa) });
        dusen.textContent = 'Fiyatı düşen ürünler okunuyor…';
        try {
          const v = await Api.get('/api/zam-gunu/dusenler?' + q);
          if (no !== dusenNesil) return;
          if (!v.toplam) { dusen.innerHTML = '<p class="empty-state">Bu günden beri fiyatı düşen ve o gün stokta olan ürün yok. Önce yeni fiyat listesini yükleyip uygulayın.</p>'; return; }
          dusen.innerHTML = `<div class="toolbar">
              <a class="dugme secondary" href="/api/zam-gunu/dusenler/xlsx?${e(q.toString())}" download>Karekodlarla Excel indir</a>
              <span>${e(v.toplam)} ürün</span>
            </div>
            <p class="form-ipucu">Fark, satış fiyatındaki düşüşün stokla çarpımıdır; ödenecek tutar değildir.</p>
            <div class="tablo-kaydir" tabindex="0" role="region" aria-label="Fiyatı düşen ürünler"><table><thead><tr><th scope="col">Ürün</th><th scope="col">Eski fiyat</th><th scope="col">Yeni fiyat</th><th scope="col">Gün başı stok</th><th scope="col">Karekod</th><th scope="col">Fark</th></tr></thead><tbody>
            ${v.satirlar.map((u) => `<tr><td>${e(u.ad)}</td><td>${e(para(u.eski_kurus))}</td><td>${e(para(u.yeni_kurus))}</td><td>${e(u.stok)}</td>
              <td>${u.karekodlar.length ? `<details><summary>${e(u.karekodlar.length)} kayıtlı</summary>${u.karekodlar.map((k) => `<div>${e(k.seri_no)}${k.skt ? ' · ' + e(UI.tarih(k.skt)) : ''}</div>`).join('')}</details>` : 'Kayıt yok'}${u.karekodlar.length === u.stok ? '' : '<br><small>Stokla aynı değil, rafı sayın</small>'}</td>
              <td>${e(para(u.fark_kurus))}</td></tr>`).join('')}</tbody></table></div>
            <div class="toolbar"><button type="button" class="secondary" id="zam-dusen-once" ${v.sayfa <= 1 ? 'disabled' : ''}>Önceki düşenler</button><span>${e(v.sayfa)} / ${e(v.toplam_sayfa)}</span><button type="button" class="secondary" id="zam-dusen-sonra" ${v.sayfa >= v.toplam_sayfa ? 'disabled' : ''}>Sonraki düşenler</button></div>`;
          dusen.querySelector('#zam-dusen-once').onclick = () => dusenleriYukle(v.sayfa - 1);
          dusen.querySelector('#zam-dusen-sonra').onclick = () => dusenleriYukle(v.sayfa + 1);
        } catch (err) { if (no === dusenNesil) dusen.textContent = err.message; }
      }
      container.querySelector('#zam-dusen-form').addEventListener('submit', (ev) => { ev.preventDefault(); dusenleriYukle(); });
      container.querySelector('#zam-degisen-yenile').onclick = () => degisenleriYukle();
      try {
        const kategoriler = await Api.get('/api/zam-gunu/kategoriler');
        form.elements.kategori.innerHTML = '<option value="">Kategori seçin</option>' + kategoriler.map((k) => `<option value="${e(k)}">${e(k)}</option>`).join('');
      } catch (err) { mesaj(err.message); }
    }
  };
})();
