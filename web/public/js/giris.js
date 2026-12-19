const loginForm = document.getElementById('login-form');
const sifreForm = document.getElementById('sifre-form');
const errorBox = document.getElementById('error');

function hataGoster(mesaj) {
  errorBox.textContent = mesaj;
  errorBox.hidden = false;
}

function sifreDegisimiGoster(mevcutSifre) {
  loginForm.hidden = true;
  sifreForm.hidden = false;
  document.getElementById('demo-hints').hidden = true;
  document.getElementById('alt-baslik').textContent =
    'Güvenliğiniz için devam etmeden önce şifrenizi değiştirmeniz gerekiyor.';
  if (mevcutSifre) document.getElementById('mevcut_sifre').value = mevcutSifre;
  document.getElementById(mevcutSifre ? 'yeni_sifre' : 'mevcut_sifre').focus();
}

const adresSorgusu = new URLSearchParams(location.search);
// Oturum kapandığı için gelindiyse (başka sekmede çıkış, süre doldu) girişten sonra kalınan sayfaya dönülür
function donusAdresi() {
  try {
    const hash = sessionStorage.getItem('eczam:donus') || '';
    return /^#[a-z0-9-]+$/.test(hash) ? hash : '';
  } catch {
    return '';
  }
}
const hedef = adresSorgusu.get('mobil') === '1' ? 'mobil/' : 'index.html' + donusAdresi();
if (adresSorgusu.get('oturum') === 'kapandi') hataGoster('Oturumunuz kapandı. Devam etmek için yeniden giriş yapın.');
const ikiAdimFormu = document.getElementById('iki-adim-form');

async function girisiTamamla(user, sifre) {
  // Sifre dogrulandi: oturum ekran kilitliyken bittiyse kilit bayragi kalkar (yoksa ana sayfa sifreyi ikinci kez sorar).
  // Bayrak yalnizca basarili giristen sonra silinir; giris sayfasini acmak kilidi atlatmaz.
  try {
    sessionStorage.removeItem('eczanem-kilitli');
    sessionStorage.removeItem('eczam:donus');
  } catch { /* Depolama erisimi yoksa akis devam eder. */ }
  if (user.sifre_degistirilmeli) return sifreDegisimiGoster(sifre);
  if (!user.iki_adim_kurulum_gerekli) {
    window.location.href = hedef;
    return;
  }
  loginForm.hidden = true;
  sifreForm.hidden = true;
  document.getElementById('demo-hints').hidden = true;
  document.getElementById('alt-baslik').textContent = 'Yöneticiler için iki adımlı giriş zorunlu';
  document.getElementById('iki-adim-kurulum').hidden = false;
  const { sir } = await Api.post('/api/auth/iki-adim/baslat');
  document.getElementById('iki-adim-anahtar').textContent = sir;
  document.getElementById('iki-adim-kod').focus();
}

ikiAdimFormu.addEventListener('submit', async (e) => {
  e.preventDefault();
  errorBox.hidden = true;
  const dugme = ikiAdimFormu.querySelector('button');
  dugme.disabled = true;
  try {
    const { yedek_kodlar } = await Api.post('/api/auth/iki-adim/etkinlestir', { kod: document.getElementById('iki-adim-kod').value });
    ikiAdimFormu.hidden = true;
    document.getElementById('iki-adim-anahtar').parentElement.hidden = true;
    document.getElementById('iki-adim-kodlar').textContent = yedek_kodlar.join('\n');
    document.getElementById('iki-adim-yedek').hidden = false;
  } catch (err) {
    hataGoster(err.message);
    dugme.disabled = false;
  }
});
document.getElementById('iki-adim-devam').addEventListener('click', () => { window.location.href = hedef; });

// Demo sunucusu: sabit demo hesabi gosterilir ve tek tikla girilir (veriler sahtedir)
fetch('api/health', { cache: 'no-store' })
  .then((r) => r.json())
  .then((h) => {
    if (!h || !h.demo) return;
    const ipucu = document.getElementById('demo-hints');
    ipucu.textContent = '';
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'secondary';
    b.id = 'demo-gir';
    b.textContent = 'Demo hesabıyla gir';
    const not = document.createElement('div');
    not.style.marginTop = '8px';
    not.textContent = `Demo: ${h.demo.kullanici} / ${h.demo.sifre} · örnek verilerle (gerçek veri değildir)`;
    ipucu.append(b, not);
    b.addEventListener('click', () => {
      document.getElementById('kullanici_adi').value = h.demo.kullanici;
      document.getElementById('sifre').value = h.demo.sifre;
      loginForm.requestSubmit();
    });
  })
  .catch(() => {});

(async function init() {
  try {
    const durum = await Api.get('/api/auth/me?yoklama=1');
    if (durum?.user) await girisiTamamla(durum.user);
  } catch {
    // Oturum yok, giriş formunda kal.
  }
})();

loginForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  errorBox.hidden = true;
  const kullanici_adi = document.getElementById('kullanici_adi').value.trim();
  const sifre = document.getElementById('sifre').value;
  const kodAlan = document.getElementById('kod-alan');
  const kod = kodAlan.hidden ? undefined : document.getElementById('kod').value.trim();
  try {
    // Iki adimli dogrulama yanitini (kod istendi) ayirt etmek icin dogrudan istek
    const res = await fetch('/api/auth/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kullanici_adi, sifre, kod }) });
    const v = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (v.iki_adim) {
        kodAlan.hidden = false;
        document.getElementById('kod').focus();
        if (kod) hataGoster(v.error);
        return;
      }
      throw new Error(v.error || 'Giriş başarısız');
    }
    await girisiTamamla(v.user, sifre);
  } catch (err) {
    hataGoster(err.message || 'Giriş başarısız');
  }
});

sifreForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  errorBox.hidden = true;
  const mevcut_sifre = document.getElementById('mevcut_sifre').value;
  const yeni_sifre = document.getElementById('yeni_sifre').value;
  if (yeni_sifre !== document.getElementById('yeni_sifre2').value) {
    hataGoster('Yeni şifreler eşleşmiyor');
    return;
  }
  try {
    const { user } = await Api.post('/api/auth/sifre-degistir', { mevcut_sifre, yeni_sifre });
    await girisiTamamla(user);
  } catch (err) {
    hataGoster(err.message || 'Şifre değiştirilemedi');
  }
});

async function cikis() {
  await Api.post('/api/auth/logout');
  window.location.reload();
}
document.getElementById('vazgec-btn').addEventListener('click', cikis);
document.getElementById('iki-adim-cikis').addEventListener('click', cikis);
