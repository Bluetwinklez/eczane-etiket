/* global SayfaIsleri */
(function () {
  const TUR = { satis: 'Satış', iade: 'İade', tahsilat: 'Tahsilat' };
  const ODEME = { nakit: 'Nakit', kredi_karti: 'Kart', karma: 'Nakit + kart', sgk: 'SGK', veresiye: 'Veresiye', havale: 'Havale/EFT' };
  const topla = (a, b) => (Math.round(a * 100) + Math.round((b || 0) * 100)) / 100;
  // Kapanış kaydı değişmez; sonradan yapılan işlemler kayıtlardan sayılıp altında gösterilir
  function sonrasiHtml(s) {
    if (!s) return '';
    return `<details class="kapanis-sonrasi">${sonrasiIcerik(s)}</details>`;
  }
  function sonrasiIcerik(s, baslik = WebDil.t('Kapanıştan sonra: {n} işlem, nakit {nakit}, kart {kart}', { n: s.adet, nakit: UI.tl(s.nakit), kart: UI.tl(s.kart) })) {
    const satirlar = s.islemler.map((i) => `<li>${UI.tarih(i.tarih).slice(-5)} · ${UI.esc(WebDil.t(TUR[i.tur]))}${i.tur === 'tahsilat' ? '' : ` #${i.id}`} · ${UI.esc(WebDil.t(ODEME[i.odeme_tipi] || i.odeme_tipi))} · ${UI.tl(i.tutar)}${i.nakit_iade > 0 ? ` (${UI.esc(WebDil.t('Nakit geri verilen'))}: ${UI.tl(i.nakit_iade)})` : ''}${i.hediye_ceki_nakit > 0 ? ` (${UI.esc(WebDil.t('Hediye çeki payı, nakit verilen'))}: ${UI.tl(i.hediye_ceki_nakit)})` : ''}</li>`);
    return `<summary>${UI.esc(baslik)}</summary><ul>${satirlar.join('')}</ul>`;
  }
  // Bir önceki kapanıştan sonra yapılanlar sonraki kapanışta da görünür: nakdi devirle sayılır, kartı burada okunur
  function oncekiSonrasiHtml(s) {
    if (!s) return '';
    const baslik = WebDil.t('{gun} kapanışından sonra: {n} işlem, nakit {nakit}, kart {kart}', { gun: UI.tarih(s.tarih), n: s.adet, nakit: UI.tl(s.nakit), kart: UI.tl(s.kart) });
    return `<details class="kapanis-sonrasi" id="zr-onceki-sonrasi">${sonrasiIcerik(s, baslik)}</details>
      <p class="form-ipucu">${WebDil.t('Bu işlemlerin nakdi sonraki kapanışın beklenen nakdine eklenir; kart tutarı sonraki günün kart toplamına eklenmez.')}</p>`;
  }
  // Geçmiş satırında yalnız adet vardır; tutarlar ve liste açılınca istenir
  const gecmisSonrasiHtml = (k) => (k.sonrasi
    ? `<details class="kapanis-sonrasi" data-kapanis="${k.id}"><summary>${UI.esc(WebDil.t('Kapanıştan sonra: {n} işlem', { n: k.sonrasi.adet }))}</summary></details>`
    : '');
  const devirMetni = (tutar) => WebDil.t(tutar > 0 ? 'Önceki kapanıştan sonra kasaya giren nakit' : 'Önceki kapanıştan sonra kasadan çıkan nakit');
  const gunleriYaz = (gunler) => (gunler.length > 5
    ? WebDil.t('{ilk} – {son}, {n} gün', { ilk: UI.tarih(gunler[0].tarih), son: UI.tarih(gunler.at(-1).tarih), n: gunler.length })
    : gunler.map((g) => UI.tarih(g.tarih)).join(', '));
  const acikDevirMetni = (gunler) => `${WebDil.t('Kapatılmayan günlerden devir')} (${gunleriYaz(gunler)})`;
  // Kayıtlı kapanışın altındaki satır: iki devir ayrı yazılır, saklanan tutar ikisinin toplamıdır
  function gecmisEkHtml(k) {
    const acik = k.devir_acik;
    const devir = topla(k.devir_nakit_sistem || 0, -(acik?.nakit || 0));
    const satirlar = [
      devir ? `<div><small>${devirMetni(devir)}: ${UI.tl(devir)}</small></div>` : '',
      acik ? `<div class="kapanis-acik-devir"><small>${acikDevirMetni(acik.gunler)}: ${UI.tl(acik.nakit)}</small></div>` : '',
      gecmisSonrasiHtml(k)
    ].join('');
    return satirlar && `<tr><td colspan="6">${satirlar}</td></tr>`;
  }
  // Tarih kutusu bilgisayarın diline göre yazar (12/31); kapatılacak gün programın biçimiyle de görünür
  const kapatilanGun = (tarih) => `<p class="form-ipucu" id="zr-gun">${WebDil.t('Kapatılacak kasa: {gun}', { gun: UI.tarih(tarih) })}</p>`;
  const eskiKapanisMetni = (o) => WebDil.t('Son kapanış {tarih} tarihinde yapılmış; daha eski günlerin nakdi devredilmez.', { tarih: UI.tarih(o.eski_kapanis) });
  const eskiKapanisHtml = (o) => (o.eski_kapanis ? `<p class="form-ipucu" id="zr-eski-kapanis">${eskiKapanisMetni(o)}</p>` : '');
  // Son kapanıştan beri kapatılmamış günler. Kör kapanışta yalnız tarih gelir
  function acikGunlerHtml(gunler, kor) {
    if (!gunler?.length) return '';
    return `<section id="zr-acik-gunler" aria-labelledby="zr-acik-baslik" style="margin-top:16px">
      <h4 id="zr-acik-baslik">${WebDil.t('Kapatılmayan günler')}</h4>
      <p class="form-ipucu">${WebDil.t('Her günü ayrıca kapatabilirsiniz; en eskisinden başlayın. Kapatmazsanız bu günlerin nakdi bu kapanışın beklenen nakdine eklenir ve o günler sonradan kapatılamaz.')}</p>
      <table><thead><tr><th>${WebDil.t('Tarih')}</th>${kor ? '' : `<th class="num">${WebDil.t('Net nakit')}</th>`}<th></th></tr></thead><tbody>
        ${gunler.map((g) => `<tr><td>${UI.tarih(g.tarih)}</td>${kor ? '' : `<td class="num">${UI.tl(g.nakit)}</td>`}
          <td class="actions-col"><button type="button" class="secondary" data-gun-kapat="${UI.esc(g.tarih)}" aria-label="${UI.esc(`${WebDil.t('Bu günü kapat')}: ${UI.tarih(g.tarih)}`)}">${WebDil.t('Bu günü kapat')}</button></td></tr>`).join('')}
      </tbody></table></section>`;
  }
  const view = {
    async render(container, ctx) {
      const bugun = UI.bugun();

      container.innerHTML = `
        <div class="card">
          <h3>Gün Sonu Kasa Kapanışı</h3>
          <div class="form-grid">
            <div><label for="zr-tarih">Tarih</label><input id="zr-tarih" type="date" value="${bugun}" /></div>
          </div>
          <div id="zr-saat-uyari" hidden></div>
          <div id="zr-ozet"></div>
        </div>
        <div class="card">
          <div class="kart-bas"><h3>Gün İçi Kasa Hareketleri</h3><button type="button" class="secondary" id="x-raporu-btn">X Raporu (ara rapor)</button></div>
          <form id="kh-form" class="form-grid">
            <div><label for="kh-tip">Tip</label><select id="kh-tip" name="tip"><option value="giris">Kasaya giriş (bozuk para, avans iadesi)</option><option value="cikis">Kasadan çıkış (fatura ödemesi, avans, banka)</option></select></div>
            <div><label for="kh-tutar">Tutar (TL)</label><input id="kh-tutar" name="tutar" type="text" inputmode="decimal" data-sayi-alan="2" step="0.01" min="0.01" required /></div>
            <div><label for="kh-aciklama">Açıklama</label><input id="kh-aciklama" name="aciklama" required placeholder="örn. Bozuk para, kargo ödemesi" /></div>
            <div style="align-self:end"><button type="submit">Ekle</button></div>
          </form>
          <p class="form-ipucu">Bu hareketler ciroya yansımaz, yalnızca kasada olması gereken nakdi değiştirir.</p>
          <p class="form-ipucu" id="kh-sinir" hidden></p>
          <div id="kh-kasa-uyari" hidden></div>
          <table><thead><tr><th>Saat</th><th>Tip</th><th class="num">Tutar</th><th>Açıklama</th><th>Kaydeden</th><th></th></tr></thead><tbody id="kh-tbody"></tbody></table>
          <p class="form-ipucu" id="kh-sil-neden" hidden>Kasası kapatılmış günün hareketi silinemez</p>
        </div>
        <div class="card">
          <h3>Kapanış Geçmişi</h3>
          <table>
            <thead><tr><th>Tarih</th><th>Şube</th><th class="num">Sistem Toplamı</th><th class="num">Sayılan Nakit</th><th class="num">Fark</th><th>Kapatan</th></tr></thead>
            <tbody id="zr-gecmis"></tbody>
          </table>
        </div>
      `;

      // Tutarlar yenilenirken aynı günün formu yerinde kalır: yazılmış sayım ve not silinmez
      const formuKoru = (ozetDiv, anahtar, eski, odak) => {
        const yeni = ozetDiv.querySelector('#zr-form');
        if (eski?.dataset.gun !== anahtar) {
          yeni.dataset.gun = anahtar;
          return false;
        }
        yeni.replaceWith(eski);
        if (eski.contains(odak)) odak.focus();
        return true;
      };
      let gorunen = null; // ekranda duran beklenen nakit
      let ozetSirasi = 0;
      const ozetYukle = async () => {
        const sira = ++ozetSirasi;
        const tarih = container.querySelector('#zr-tarih').value;
        const ozet = await Api.get('/api/kasa-kapanislari/ozet?tarih=' + tarih);
        if (sira === ozetSirasi) ozetCiz(tarih, ozet);
      };
      const ozetCiz = (tarih, ozet) => {
        UI.saatUyarisi?.(container.querySelector('#zr-saat-uyari'), ozet.saat_geride);
        const ozetDiv = container.querySelector('#zr-ozet');
        const eskiForm = ozetDiv.querySelector('#zr-form');
        const odak = document.activeElement;
        if (ozet.devredildi && !ozet.zaten_kapatildi) {
          ozetDiv.innerHTML = `<div class="empty-state">${WebDil.t('{gun} gününün nakdi {kapanis} kapanışına devredildi; ayrıca kapatılamaz.', { gun: UI.tarih(tarih), kapanis: UI.tarih(ozet.devredildi) })}</div>`;
          return;
        }

        // Kor kapanis: kasiyer once sayar, sistem tutarlarini ve farki gormez
        if (ozet.kor) {
          ozetDiv.innerHTML = ozet.zaten_kapatildi
            ? `<div class="empty-state">${UI.tarih(tarih)} için kasa kapatıldı.</div>`
            : `${eskiKapanisHtml(ozet)}${acikGunlerHtml(ozet.acik_gunler, true)}<p class="form-ipucu" id="zr-kor">Kör kapanış açık: kasadaki nakdi sayıp yazın. Sistemin beklediği tutar ve fark eczacıya gösterilir.</p>
          <form id="zr-form">
            <div class="form-grid"><div><label for="zr-nakit-sayilan">Sayılan Nakit Tutarı (TL)</label><input id="zr-nakit-sayilan" name="nakit_sayilan" type="text" inputmode="decimal" data-sayi-alan="2" step="0.01" min="0" required /></div></div>
            <div><label for="zr-not-metni">Not (opsiyonel)</label><textarea id="zr-not-metni" name="not_metni" rows="2"></textarea></div>
            ${kapatilanGun(tarih)}
            <button type="submit">Kasayı Kapat</button>
          </form>`;
          container.querySelector('#x-raporu-btn').hidden = true;
          if (ozet.zaten_kapatildi || formuKoru(ozetDiv, 'kor ' + tarih, eskiForm, odak)) return;
          container.querySelector('#zr-form')?.addEventListener('submit', UI.kilitli(async (e) => {
            e.preventDefault();
            const fd = new FormData(e.target);
            try {
              await Api.post('/api/kasa-kapanislari', { tarih, nakit_sayilan: Number(fd.get('nakit_sayilan')), not_metni: fd.get('not_metni') || null });
              UI.toast('Kasa kapatıldı. Sayım eczacıya iletildi.', 'success');
              ozetYukle();
              gecmisYukle();
              hareketleriYukle();
            } catch (err) {
              UI.toast(err.message, 'error');
            }
          }));
          return;
        }

        if (ozet.zaten_kapatildi) {
          const etiketler = { nakit: 'Nakit', kart: 'Kart', sgk: 'SGK', veresiye: 'Veresiye', tahsilat: 'Tahsilat', iade: 'İade', toplam: 'Ciro' };
          const farklar = Object.entries(ozet.kapanis_farki || {})
            .filter(([, tutar]) => tutar !== 0)
            .map(([alan, tutar]) => `${etiketler[alan]} ${tutar > 0 ? '+' : ''}${UI.tl(tutar)}`);
          ozetDiv.innerHTML = `<div class="empty-state">${UI.tarih(tarih)} için kasa zaten kapatılmış. Geçmiş listesinden detayları görebilirsiniz.</div>
            ${farklar.length ? `<p class="form-ipucu"><strong>Kayıtlı kapanışa göre güncel fark:</strong> ${farklar.join(' · ')}</p>` : ''}
            ${oncekiSonrasiHtml(ozet.onceki_sonrasi)}${sonrasiHtml(ozet.sonrasi)}`;
          return;
        }

        const devir = ozet.devir_nakit || 0;
        const acikDevir = ozet.devir_acik_nakit || 0;
        gorunen = ozet.beklenen_nakit;

        ozetDiv.innerHTML = `
          <div class="stat-row" style="margin-top:12px">
            <div class="stat-tile c-mint"><div class="label">Nakit (Sistem)</div><div class="value">${UI.tl(ozet.nakit)}</div></div>
            ${devir ? `<div class="stat-tile c-amber" id="zr-devir"><div class="label">${devirMetni(devir)} (${UI.tarih(ozet.devir_tarih)})</div><div class="value">${UI.tl(devir)}</div></div>` : ''}
            ${acikDevir ? `<div class="stat-tile c-amber" id="zr-acik-devir"><div class="label">${acikDevirMetni(ozet.acik_gunler)}</div><div class="value">${UI.tl(acikDevir)}</div></div>` : ''}
            ${devir || acikDevir ? `<div class="stat-tile c-mint" id="zr-beklenen"><div class="label">${WebDil.t('Sayımda beklenen nakit')}</div><div class="value">${UI.tl(gorunen)}</div></div>` : ''}
            <div class="stat-tile c-lilac"><div class="label">Kredi Kartı</div><div class="value">${UI.tl(ozet.kart)}</div></div>
            <div class="stat-tile c-amber"><div class="label">SGK</div><div class="value">${UI.tl(ozet.sgk)}</div></div>
            <div class="stat-tile c-rose"><div class="label">${WebDil.t('Veresiye satış')}</div><div class="value">${UI.tl(ozet.veresiye_satis)}</div></div>
            ${ozet.tahsilat ? `<div class="stat-tile"><div class="label">${WebDil.t('Veresiye tahsilatı')}</div><div class="value">${UI.tl(ozet.tahsilat)}</div></div>` : ''}
            ${ozet.veresiye_borctan ? `<div class="stat-tile"><div class="label">${WebDil.t('İadede borçtan düşülen')}</div><div class="value">-${UI.tl(ozet.veresiye_borctan)}</div></div>` : ''}
            ${ozet.veresiye_nakit_iade ? `<div class="stat-tile"><div class="label">${WebDil.t('Veresiye iadesinde müşteriye verilen nakit')}</div><div class="value">-${UI.tl(ozet.veresiye_nakit_iade)}</div></div>` : ''}
            ${ozet.tahsilat_havale ? `<div class="stat-tile"><div class="label">${WebDil.t('Havale/EFT tahsilat (bankada)')}</div><div class="value">${UI.tl(ozet.tahsilat_havale)}</div></div>` : ''}
            ${ozet.tahsilat_cek ? `<div class="stat-tile"><div class="label">${WebDil.t('Çek/senet tahsilat (kasada değil)')}</div><div class="value">${UI.tl(ozet.tahsilat_cek)}</div></div>` : ''}
            ${ozet.iade > 0 ? `<div class="stat-tile c-amber"><div class="label">İadeler (cirodan düşüldü)</div><div class="value">-${UI.tl(ozet.iade)}</div></div>` : ''}
            ${ozet.iptal_adedi > 0 ? `<div class="stat-tile"><div class="label">${WebDil.t('İptal edilen satış')} (${ozet.iptal_adedi})</div><div class="value">${UI.tl(ozet.iptal_tutari)}</div></div>` : ''}
            ${ozet.ozel_sigorta ? `<div class="stat-tile"><div class="label">Özel sigorta payı (alacak)</div><div class="value">${UI.tl(ozet.ozel_sigorta)}</div></div>` : ''}
            ${(ozet.doviz || []).length ? `<div class="stat-tile"><div class="label">Kasada döviz</div><div class="value">${ozet.doviz.map((d) => `${d.tutar} ${UI.esc(d.cins)}`).join(' · ')}</div></div>` : ''}
            ${ozet.hediye_ceki ? `<div class="stat-tile"><div class="label">Hediye çekiyle ödenen</div><div class="value">${UI.tl(ozet.hediye_ceki)}</div></div>` : ''}
            <div class="stat-tile"><div class="label">Ciro, iadeler düşülmüş (${ozet.satis_adedi} satış)</div><div class="value">${UI.tl(ozet.toplam)}</div></div>
          </div>
          ${
            ozet.kasa_giris || ozet.kasa_cikis
              ? `<p class="form-ipucu">Beklenen nakde gün içi kasa hareketleri dahildir: giriş ${UI.tl(ozet.kasa_giris)}, çıkış ${UI.tl(ozet.kasa_cikis)}.</p>`
              : ''
          }
          ${
            (ozet.doviz || []).length
              ? `<p class="form-ipucu">Beklenen nakit yalnızca TL'dir. Dövizle alınan ödemelerin TL karşılığı (${UI.tl(ozet.doviz_tl)}, satış anındaki kurla) beklenen nakitten düşüldü; dövizi ayrıca sayın: ${ozet.doviz.map((d) => `${d.tutar} ${UI.esc(d.cins)}`).join(', ')}.</p>`
              : ''
          }
          ${
            ozet.cek_satis_nakit || ozet.cek_satis_kart
              ? `<p class="form-ipucu">Beklenen tutarlara hediye çeki satışları dahildir (ciroya sayılmaz): nakit ${UI.tl(ozet.cek_satis_nakit)}, kart ${UI.tl(ozet.cek_satis_kart)}. Çekle ödenen satışların o kısmı kasaya girmez.</p>`
              : ''
          }
          ${
            ozet.tahsilat
              ? `<p class="form-ipucu">Nakit ve kart tutarlarına veresiye tahsilatları dahildir (nakit ${UI.tl(ozet.tahsilat_nakit)}, kart ${UI.tl(ozet.tahsilat_kart)}).${ozet.tahsilat_havale ? ` ${WebDil.t('Havale/EFT ile alınan tahsilat kasaya ve karta eklenmez:')} ${UI.tl(ozet.tahsilat_havale)}.` : ''}${ozet.tahsilat_cek ? ` ${WebDil.t('Çek/senetle düşen borç kasaya ve karta eklenmez:')} ${UI.tl(ozet.tahsilat_cek)}.` : ''}</p>`
              : ''
          }
          ${ozet.veresiye_nakit_iade ? `<p class="form-ipucu" id="zr-veresiye-iade">${WebDil.t('Borcu ödenmiş veresiye satışların iadesinde kasadan verilen {tutar} beklenen nakitten düşüldü.', { tutar: UI.tl(ozet.veresiye_nakit_iade) })}</p>` : ''}
          ${ozet.hediye_ceki_nakit_iade ? `<p class="form-ipucu" id="zr-cek-iade">${WebDil.t('İadede hediye çeki payı olarak kasadan verilen {tutar} beklenen nakitten düşüldü.', { tutar: UI.tl(ozet.hediye_ceki_nakit_iade) })}</p>` : ''}
          ${oncekiSonrasiHtml(ozet.onceki_sonrasi)}${eskiKapanisHtml(ozet)}${acikGunlerHtml(ozet.acik_gunler)}
          <form id="zr-form">
            <div class="form-grid">
              <div><label for="zr-nakit-sayilan">Sayılan Nakit Tutarı (TL)</label><input id="zr-nakit-sayilan" name="nakit_sayilan" type="text" inputmode="decimal" data-sayi-alan="2" step="0.01" min="0" required /></div>
            </div>
            <div><label for="zr-not-metni">Not (opsiyonel)</label><textarea id="zr-not-metni" name="not_metni" rows="2"></textarea></div>
            ${kapatilanGun(tarih)}
            <button type="submit">Kasayı Kapat</button>
          </form>
        `;

        if (formuKoru(ozetDiv, tarih, eskiForm, odak)) return;
        container.querySelector('#zr-form').addEventListener('submit', UI.kilitli(async (e) => {
          e.preventDefault();
          const fd = new FormData(e.target);
          const nakitSayilan = Number(fd.get('nakit_sayilan'));
          // Kaydetmeden hemen önce yeniden okunur: ekran açıkken başka kasada satış yapılmış olabilir
          const onceki = gorunen;
          try {
            const taze = await Api.get('/api/kasa-kapanislari/ozet?tarih=' + tarih);
            if (container.querySelector('#zr-tarih').value !== tarih) return;
            ozetSirasi++;
            ozetCiz(tarih, taze);
            if (taze.zaten_kapatildi || taze.devredildi || taze.kor) return;
          } catch (err) {
            UI.toast(err.message, 'error');
            return;
          }
          const beklenen = gorunen;
          const tahminiFark = Math.round((nakitSayilan - beklenen) * 100) / 100;
          if (beklenen !== onceki) {
            const durum = tahminiFark === 0
              ? WebDil.t('Sayılan nakit yeni tutarla uyuşuyor.')
              : WebDil.t(tahminiFark > 0 ? 'Kasada {tutar} fazla görünüyor.' : 'Kasada {tutar} eksik görünüyor.', { tutar: UI.tl(Math.abs(tahminiFark)) });
            const degisim = WebDil.t('Ekran açıldıktan sonra beklenen nakit değişti: önce {onceki}, şimdi {yeni}. Sayılan: {sayilan}.', { onceki: UI.tl(onceki), yeni: UI.tl(beklenen), sayilan: UI.tl(nakitSayilan) });
            const onay = await UI.onay(`${degisim} ${durum} ${WebDil.t('Kasayı bu tutarla kapatmak istiyor musunuz?')}`, { onayMetni: 'Kasayı kapat', tehlikeli: false });
            if (!onay) return;
          } else if (Number.isFinite(tahminiFark) && tahminiFark !== 0) {
            const farkAciklama =
              tahminiFark > 0
                ? `Kasada ${UI.tl(tahminiFark)} fazla görünüyor`
                : `Kasada ${UI.tl(Math.abs(tahminiFark))} eksik görünüyor`;
            const onay = await UI.onay(
              `${farkAciklama} (beklenen: ${UI.tl(beklenen)}, sayılan: ${UI.tl(nakitSayilan)}). Yine de kasayı kapatmak istiyor musunuz?`,
              { onayMetni: 'Kasayı kapat', tehlikeli: false }
            );
            if (!onay) return;
          }
          try {
            const sonuc = await Api.post('/api/kasa-kapanislari', {
              tarih,
              nakit_sayilan: nakitSayilan,
              beklenen_nakit: beklenen,
              not_metni: fd.get('not_metni') || null
            });
            const farkMetni =
              sonuc.fark === 0
                ? 'Kasa tam uyuştu.'
                : sonuc.fark > 0
                  ? `Kasada ${UI.tl(sonuc.fark)} fazla var.`
                  : `Kasada ${UI.tl(Math.abs(sonuc.fark))} eksik var.`;
            UI.toast('Kasa kapatıldı. ' + farkMetni, sonuc.fark === 0 ? 'success' : 'error');
            ozetYukle();
            gecmisYukle();
            hareketleriYukle();
          } catch (err) {
            UI.toast(err.message, 'error');
            // Onay penceresi açıkken tutar yine değiştiyse yeni tutar gösterilir; yazılanlar durur
            if (err.status === 409) ozetYukle();
          }
        }));
      };

      const gecmisYukle = async () => {
        const rows = await Api.get('/api/kasa-kapanislari');
        UI.kasaUyarisiYukle?.(container.querySelector('#kh-kasa-uyari'), 'Bugünün kasası kapatıldı; hareket eklenemez');
        container.querySelector('#zr-gecmis').innerHTML = rows.length
          ? rows
              .map(
                (k) => `<tr>
                  <td>${UI.tarih(k.tarih)}</td>
                  <td>${UI.esc(k.sube_adi || '-')}</td>
                  <td class="num">${k.toplam_sistem === undefined ? '—' : UI.tl(k.toplam_sistem)}</td>
                  <td class="num">${UI.tl(k.nakit_sayilan)}</td>
                  <td class="num">${k.fark === undefined ? '—' : k.fark === 0 ? '<span class="badge ok">Tam</span>' : k.fark > 0 ? `<span class="badge warn">+${UI.tl(k.fark)}</span>` : `<span class="badge danger">${UI.tl(k.fark)}</span>`}</td>
                  <td>${UI.esc(k.kapatan || '-')}</td>
                </tr>${gecmisEkHtml(k)}`
              )
              .join('')
          : '<tr><td colspan="6" class="empty-state">Henüz kasa kapanışı yapılmadı</td></tr>';
        for (const kutu of container.querySelectorAll('#zr-gecmis [data-kapanis]')) {
          kutu.addEventListener('toggle', async () => {
            if (!kutu.open || kutu.querySelector('ul')) return;
            try {
              const s = await Api.get(`/api/kasa-kapanislari/${kutu.dataset.kapanis}/sonrasi`);
              if (s && !kutu.querySelector('ul')) kutu.innerHTML = sonrasiIcerik(s);
            } catch (err) {
              UI.toast(err.message, 'error');
            }
          });
        }
      };

      container.querySelector('#zr-tarih').addEventListener('change', ozetYukle);
      container.querySelector('#zr-ozet').addEventListener('click', async (e) => {
        const btn = e.target.closest('[data-gun-kapat]');
        if (!btn) return;
        container.querySelector('#zr-tarih').value = btn.dataset.gunKapat;
        try {
          await ozetYukle();
          container.querySelector('#zr-nakit-sayilan')?.focus();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      });

      await Promise.all([ozetYukle(), gecmisYukle()]);

      const hareketleriYukle = async () => {
        const [liste, { kapali }, ayar] = await Promise.all([Api.get('/api/kasa-kapanislari/hareketler'), Api.get('/api/kasa-kapanislari/durum'),
          ctx.user.rol === 'kasiyer' ? Api.get('/api/ayarlar').catch(() => null) : null]);
        const sinir = ayar?.kasiyer_kasa_cikis_limiti;
        const sinirNotu = container.querySelector('#kh-sinir');
        sinirNotu.hidden = sinir === undefined;
        if (sinir !== undefined) {
          sinirNotu.textContent = sinir > 0
            ? WebDil.t('Kasiyer olarak bir günde toplam en çok {tutar} kasa çıkışı yazabilirsiniz.', { tutar: UI.tl(sinir) })
            : WebDil.t('Kasiyer olarak kasadan çıkış yazamazsınız; eczacı ya da yönetici kaydedebilir.');
        }
        // Sunucu kapanmış günün hareketini silmez: düğme kapalı durur, nedeni tablonun altında yazar
        container.querySelector('#kh-sil-neden').hidden = !(kapali && liste.some((h) => !h.tedarikci_hareket_id && !h.gider_id));
        container.querySelector('#kh-tbody').innerHTML = liste.length
          ? liste
              .map(
                (h) => `<tr><td>${UI.tarih(h.tarih).slice(-5)}</td>
                  <td>${h.tip === 'giris' ? '<span class="badge ok">Giriş</span>' : '<span class="badge warn">Çıkış</span>'}</td>
                  <td class="num">${UI.tl(h.tutar)}</td><td>${UI.esc(h.aciklama)}</td><td>${UI.esc(h.kullanici_adi || '-')}</td>
                  <td class="actions-col">${h.tedarikci_hareket_id || h.gider_id ? '' : `<button class="secondary" data-kh-sil="${h.id}"${kapali ? ' disabled aria-describedby="kh-sil-neden"' : ''}>Sil</button>`}</td></tr>`
              )
              .join('')
          : '<tr><td colspan="6" class="empty-state">Bugün kasa hareketi yok</td></tr>';
      };
      container.querySelector('#kh-form').addEventListener('submit', UI.kilitli(async (e) => {
        e.preventDefault();
        const f = e.target;
        try {
          await Api.post('/api/kasa-kapanislari/hareketler', { tip: f.tip.value, tutar: Number(f.tutar.value), aciklama: f.aciklama.value });
          f.reset();
          UI.toast('Kasa hareketi eklendi', 'success');
          await Promise.all([hareketleriYukle(), ozetYukle()]);
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
      container.querySelector('#kh-tbody').addEventListener('click', UI.kilitli(async (e) => {
        const btn = e.target.closest('[data-kh-sil]');
        if (!btn || !(await UI.confirmSil('Bu kasa hareketi silinsin mi?'))) return;
        try {
          await Api.del('/api/kasa-kapanislari/hareketler/' + btn.dataset.khSil);
          await Promise.all([hareketleriYukle(), ozetYukle()]);
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
      // Saklanan sayfaya dönülünce rakamlar yeniden okunur; yazılan sayım ve not durur (formuKoru)
      container.addEventListener('eczam:sayfa-gosterildi', () => {
        Promise.all([ozetYukle(), gecmisYukle(), hareketleriYukle()]).catch((err) => UI.toast(err.message, 'error'));
      });
      // Ana sayfadaki "Kasayı kapat" kısayolu imleci sayılan nakit alanına getirir
      if (ctx?.sorgu?.get('kapat')) container.querySelector('#zr-nakit-sayilan')?.focus();
      container.querySelector('#x-raporu-btn').addEventListener('click', () => {
        SayfaIsleri.izle(container, async () => {
          const x = await Api.get('/api/kasa-kapanislari/x-raporu');
          const modal = SayfaIsleri.pencereAc(container, `
            <div class="modal-genis yazdirilabilir">
              <h3>X Raporu — ${UI.tarih(x.tarih)} ${new Date(x.olusturma).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' })}</h3>
              <p class="form-ipucu">Ara rapordur; kasayı kapatmaz.${x.zaten_kapatildi ? ' (Bugünün kasası kapatılmış.)' : ''}${x.eski_kapanis ? ` ${eskiKapanisMetni(x)}` : ''}</p>
              <table><tbody>
                <tr><td>Satış adedi</td><td class="num">${x.satis_adedi}</td></tr>
                <tr><td>Nakit (kasada olması gereken)</td><td class="num">${UI.tl(x.beklenen_nakit)}</td></tr>
                ${x.devir_nakit ? `<tr><td>${devirMetni(x.devir_nakit)} (${WebDil.t('yukarıdaki tutara dahil')})</td><td class="num">${UI.tl(x.devir_nakit)}</td></tr>` : ''}
                ${x.devir_acik_nakit ? `<tr><td>${acikDevirMetni(x.acik_gunler)} (${WebDil.t('yukarıdaki tutara dahil')})</td><td class="num">${UI.tl(x.devir_acik_nakit)}</td></tr>` : ''}
                <tr><td>Kredi kartı</td><td class="num">${UI.tl(x.kart)}</td></tr>
                <tr><td>SGK</td><td class="num">${UI.tl(x.sgk)}</td></tr>
                <tr><td>${WebDil.t('Veresiye satış')}</td><td class="num">${UI.tl(x.veresiye_satis)}</td></tr>
                ${x.veresiye_borctan ? `<tr><td>${WebDil.t('İadede borçtan düşülen')}</td><td class="num">-${UI.tl(x.veresiye_borctan)}</td></tr>` : ''}
                ${x.tahsilat ? `<tr><td>${WebDil.t('Veresiye tahsilatı: nakit / kart / havale-EFT')}</td><td class="num">${UI.tl(x.tahsilat_nakit)} / ${UI.tl(x.tahsilat_kart)} / ${UI.tl(x.tahsilat_havale)}</td></tr>` : ''}
                ${x.tahsilat_cek ? `<tr><td>${WebDil.t('Çek/senet tahsilat (kasada değil)')}</td><td class="num">${UI.tl(x.tahsilat_cek)}</td></tr>` : ''}
                <tr><td>İade</td><td class="num">${x.iade > 0 ? '-' + UI.tl(x.iade) : UI.tl(0)}</td></tr>
                ${x.veresiye_nakit_iade ? `<tr><td>${WebDil.t('Veresiye iadesinde müşteriye verilen nakit')}</td><td class="num">-${UI.tl(x.veresiye_nakit_iade)}</td></tr>` : ''}
                ${x.hediye_ceki_nakit_iade ? `<tr><td>${WebDil.t('Hediye çeki payı, nakit verilen')}</td><td class="num">-${UI.tl(x.hediye_ceki_nakit_iade)}</td></tr>` : ''}
                ${x.iptal_adedi > 0 ? `<tr><td>${WebDil.t('İptal edilen satış')} (${x.iptal_adedi}) — ${WebDil.t('tutarlara dahil değil')}</td><td class="num">${UI.tl(x.iptal_tutari)}</td></tr>` : ''}
                <tr><td>Kasa giriş / çıkış</td><td class="num">${UI.tl(x.kasa_giris)} / ${UI.tl(x.kasa_cikis)}</td></tr>
                <tr><td><b>Toplam ciro (iadeler düşülmüş)</b></td><td class="num"><b>${UI.tl(x.toplam)}</b></td></tr>
              </tbody></table>
              <h3 style="margin-top:16px">Saatlik</h3>
              <table><thead><tr><th>Saat</th><th class="num">Satış</th><th class="num">Ciro</th></tr></thead><tbody>
                ${x.saatlik.map((r) => `<tr><td>${String(r.saat).padStart(2, '0')}:00</td><td class="num">${r.adet}</td><td class="num">${UI.tl(r.ciro)}</td></tr>`).join('') || '<tr><td colspan="3" class="empty-state">Satış yok</td></tr>'}
              </tbody></table>
              <h3 style="margin-top:16px">Personel</h3>
              <table><thead><tr><th>Personel</th><th class="num">Satış</th><th class="num">Ciro</th></tr></thead><tbody>
                ${x.personel.map((r) => `<tr><td>${UI.esc(r.personel || '-')}</td><td class="num">${r.adet}</td><td class="num">${UI.tl(r.ciro)}</td></tr>`).join('') || '<tr><td colspan="3" class="empty-state">Satış yok</td></tr>'}
              </tbody></table>
            </div>
            <div class="modal-actions"><button type="button" class="secondary" data-action="kapat">Kapat</button><button type="button" data-action="yazdir">Yazdır</button></div>
          `);
          modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
          modal.querySelector('[data-action="yazdir"]').addEventListener('click', () => window.print());
        }).catch((err) => UI.toast(err.message, 'error'));
      });
      await hareketleriYukle();
    }
  };

  Views.kasaKapanisi = view;
})();
