"""İlaç Rehberi penceresi: ilaç bilgisi, rapor kuralları, reçete türleri, majistral, hesaplar, etkileşim.

Bilgiler ve hesaplar `rehber.py` içindedir; burada yalnızca ekran vardır.
"""

import datetime as _dt
import tkinter as tk
from tkinter import ttk

from . import clinical, rehber, theme

SEKMELER = ("ilac", "rapor", "recete", "majistral", "hesap", "etkilesim")


def _metin_kutusu(parent, height=18):
    """Salt okunur, kaydırılabilir, biçimli metin kutusu."""
    cerceve = ttk.Frame(parent, style="Card.TFrame")
    kutu = tk.Text(
        cerceve, wrap="word", height=height, relief="flat", highlightthickness=0, padx=12, pady=10,
        bg=theme.BG_CARD, fg=theme.TEXT_PRIMARY, font=(theme.FONT_FAMILY, 10), spacing3=3,
    )
    cubuk = ttk.Scrollbar(cerceve, orient="vertical", command=kutu.yview)
    kutu.configure(yscrollcommand=cubuk.set)
    kutu.pack(side="left", fill="both", expand=True)
    cubuk.pack(side="right", fill="y")
    kutu.tag_configure("baslik", font=(theme.FONT_FAMILY, 15, "bold"), spacing3=6)
    kutu.tag_configure("alt", font=(theme.FONT_FAMILY, 9), foreground=theme.TEXT_SECONDARY, spacing3=8)
    kutu.tag_configure("etiket", font=(theme.FONT_FAMILY, 10, "bold"), spacing1=6)
    kutu.tag_configure("madde", lmargin1=14, lmargin2=28)
    kutu.tag_configure("dikkat", background="#fef3c7", foreground="#78350f", lmargin1=8, lmargin2=8, spacing1=4, spacing3=4)
    kutu.tag_configure("uyari", font=(theme.FONT_FAMILY, 8), foreground=theme.TEXT_MUTED, spacing1=10)
    kutu.tag_configure("kritik", foreground="#b91c1c", font=(theme.FONT_FAMILY, 10, "bold"))
    kutu.configure(state="disabled")
    return cerceve, kutu


def _yaz(kutu, parcalar):
    """parcalar: [(metin, etiket), ...] — kutuyu temizleyip yazar."""
    kutu.configure(state="normal")
    kutu.delete("1.0", "end")
    for metin, etiket in parcalar:
        kutu.insert("end", metin, etiket)
    kutu.configure(state="disabled")
    kutu.yview_moveto(0)


def _kaydirilabilir(parent):
    """Dikey kaydırılabilir alan: içindeki çerçeveyi döndürür. Küçük ekranda içerik kesilmez, kaydırılır."""
    dis = ttk.Frame(parent, style="Card.TFrame")
    dis.pack(fill="both", expand=True)
    tuval = tk.Canvas(dis, highlightthickness=0, borderwidth=0, bg=theme.BG_CARD)
    cubuk = ttk.Scrollbar(dis, orient="vertical", command=tuval.yview)
    tuval.configure(yscrollcommand=cubuk.set)
    cubuk.pack(side="right", fill="y")
    tuval.pack(side="left", fill="both", expand=True)
    ic = ttk.Frame(tuval, style="Card.TFrame")
    pencere_id = tuval.create_window(0, 0, window=ic, anchor="nw")
    ic.bind("<Configure>", lambda e: tuval.configure(scrollregion=tuval.bbox("all")))
    tuval.bind("<Configure>", lambda e: tuval.itemconfigure(pencere_id, width=e.width))

    def tekerlek(e):
        # Ana penceredeki tekerlek bağlamasını bozmamak için genel bağlamaya EKLENİR; yalnızca bu alanın
        # içindeki (giriş kutusu dışındaki) olaylar kaydırılır. Pencere kapanınca hiçbir şey yapmaz.
        try:
            if not tuval.winfo_exists() or not str(e.widget).startswith(str(dis)):
                return
            if e.widget.winfo_class() in ("Text", "Listbox", "TCombobox"):
                return
        except (AttributeError, tk.TclError):
            return
        if tuval.yview() != (0.0, 1.0):
            tuval.yview_scroll(-1 if (getattr(e, "delta", 0) > 0 or getattr(e, "num", 0) == 4) else 1, "units")

    for olay in ("<MouseWheel>", "<Button-4>", "<Button-5>"):
        tuval.bind_all(olay, tekerlek, add="+")
    ic.tuval = tuval
    return ic


def _liste_detay(parent, sol_genislik=30):
    """Solda arama + liste, sağda ayrıntı. (arama_var, liste, sag_cerceve) döndürür."""
    govde = ttk.Frame(parent, style="Card.TFrame", padding=10)
    govde.pack(fill="both", expand=True)
    sol = ttk.Frame(govde, style="Card.TFrame")
    sol.pack(side="left", fill="y", padx=(0, 10))
    arama = tk.StringVar()
    giris = ttk.Entry(sol, textvariable=arama, width=sol_genislik)
    giris.pack(fill="x", pady=(0, 6))
    liste = tk.Listbox(
        sol, width=sol_genislik, activestyle="none", exportselection=False, highlightthickness=0, relief="flat",
        font=(theme.FONT_FAMILY, 10), bg=theme.BG_CARD, fg=theme.TEXT_PRIMARY,
        selectbackground=theme.PRIMARY, selectforeground=theme.readable_text(theme.PRIMARY),
    )
    liste.pack(fill="both", expand=True)
    sag = ttk.Frame(govde, style="Card.TFrame")
    sag.pack(side="left", fill="both", expand=True)
    return arama, giris, liste, sag


class RehberPenceresi(tk.Toplevel):
    def __init__(self, app, sekme: str = "ilac", sorgu: str = ""):
        super().__init__(app)
        self.app = app
        self.title("📚 İlaç Rehberi")
        # Küçük ekranda (ör. 1024x600) pencere ekrandan taşmasın
        genislik = max(640, min(1040, self.winfo_screenwidth() - 40))
        yukseklik = max(480, min(680, self.winfo_screenheight() - 80))
        self.geometry(f"{genislik}x{yukseklik}")
        self.minsize(min(860, genislik), min(560, yukseklik))
        self.configure(bg=theme.BG_APP)

        ust = ttk.Frame(self, style="Header.TFrame", padding=(14, 10))
        ust.pack(fill="x")
        ttk.Label(ust, text="📚 İlaç Rehberi", style="HeaderTitle.TLabel").pack(side="left")
        ttk.Label(ust, text="  ilaç bilgisi · rapor kuralları · majistral · hesaplar", style="HeaderMuted.TLabel").pack(side="left")

        # Genel uyarı en altta ve sekmelerden ÖNCE yerleştirilir: pencere küçülünce sekmeler daralır, uyarı kaybolmaz
        self.uyari_etiketi = ttk.Label(self, text="ℹ️ " + rehber.GENEL_UYARI, style="Status.TLabel", wraplength=1000, justify="left")
        self.uyari_etiketi.pack(side="bottom", fill="x", padx=12, pady=(0, 8))
        self.uyari_etiketi.bind("<Configure>", lambda e: self.uyari_etiketi.configure(wraplength=max(200, e.width - 8)))

        self.defter = ttk.Notebook(self)
        self.defter.pack(fill="both", expand=True, padx=10, pady=(10, 4))
        self._sekme = {}
        for anahtar, baslik, kur in (
            ("ilac", "💊 İlaç Bilgisi", self._kur_ilac),
            ("rapor", "📋 Rapor Kuralları", self._kur_rapor),
            ("recete", "🎨 Reçete Türleri", self._kur_recete),
            ("majistral", "🧪 Majistral", self._kur_majistral),
            ("hesap", "🧮 Hesaplar", self._kur_hesap),
            ("etkilesim", "⚠️ Etkileşim", self._kur_etkilesim),
        ):
            cerceve = ttk.Frame(self.defter, style="Card.TFrame")
            self.defter.add(cerceve, text=f"  {baslik}  ")
            self._sekme[anahtar] = cerceve
            kur(cerceve)

        self.bind("<Escape>", lambda e: self.destroy())
        self.goster(sekme, sorgu)

    # ------------------------------------------------------------------
    def goster(self, sekme: str = "ilac", sorgu: str = ""):
        """Sekmeyi seçer; sorgu verildiyse o sekmede arar ve ilk sonucu açar."""
        if sekme not in self._sekme:
            sekme = "ilac"
        self.defter.select(self._sekme[sekme])
        if sekme == "ilac":
            kart = rehber.etken_madde_bul(sorgu) if sorgu else None
            self.ilac_arama.set(kart["ad"] if kart else (sorgu or ""))
            self._ilac_doldur()
        elif sekme == "rapor":
            kural = rehber.rapor_kurali_bul(sorgu) if sorgu else None
            self.rapor_arama.set("")
            self._rapor_doldur()
            if kural:
                self._sec(self.rapor_liste, self._rapor_kayitlar.index(kural))
                self._rapor_goster()
        elif sekme == "majistral":
            self.maj_arama.set(sorgu or "")
            self._maj_doldur()
        self.lift()

    @staticmethod
    def _sec(liste, sira):
        liste.selection_clear(0, "end")
        if 0 <= sira < liste.size():
            liste.selection_set(sira)
            liste.see(sira)

    # ------------------------------------------------------------------
    # 1. İlaç bilgisi
    # ------------------------------------------------------------------
    def _kur_ilac(self, parent):
        self.ilac_arama, giris, self.ilac_liste, sag = _liste_detay(parent)
        self.ilac_giris = giris
        cerceve, self.ilac_metin = _metin_kutusu(sag, height=16)
        cerceve.pack(fill="both", expand=True)

        alt = ttk.Frame(sag, style="Card.TFrame")
        alt.pack(fill="x", pady=(8, 0))
        ttk.Label(alt, text="📝 Eczane notum (yalnızca bu bilgisayarda saklanır):", style="CardBold.TLabel").pack(anchor="w")
        self.ilac_not = tk.Text(alt, height=2, wrap="word", font=(theme.FONT_FAMILY, 10), relief="solid", borderwidth=1, highlightthickness=0)
        self.ilac_not.pack(fill="x", pady=(4, 6))
        dugmeler = ttk.Frame(alt, style="Card.TFrame")
        dugmeler.pack(fill="x")
        ttk.Button(dugmeler, text="Notu Kaydet", style="Primary.TButton", command=self._ilac_not_kaydet).pack(side="left")
        self.ilac_rapor_dugme = ttk.Button(dugmeler, text="📋 Rapor kuralını göster", command=self._ilac_rapora_git)
        self.ilac_rapor_dugme.pack(side="left", padx=(8, 0))
        self.ilac_durum = ttk.Label(dugmeler, text="", style="Muted.TLabel")
        self.ilac_durum.pack(side="right")

        self._ilac_kayitlar = []
        self.ilac_arama.trace_add("write", lambda *a: self._ilac_doldur())
        self.ilac_liste.bind("<<ListboxSelect>>", lambda e: self._ilac_goster())
        self._ilac_doldur()

    def _ilac_doldur(self):
        self._ilac_kayitlar = rehber.ara(rehber.ETKEN_MADDELER, self.ilac_arama.get())
        self.ilac_liste.delete(0, "end")
        for kart in self._ilac_kayitlar:
            self.ilac_liste.insert("end", kart["ad"])
        if self._ilac_kayitlar:
            self._sec(self.ilac_liste, 0)
        self._ilac_goster()

    def _ilac_secili(self):
        secim = self.ilac_liste.curselection()
        return self._ilac_kayitlar[secim[0]] if secim and secim[0] < len(self._ilac_kayitlar) else None

    def _ilac_goster(self):
        kart = self._ilac_secili()
        self.ilac_not.delete("1.0", "end")
        self.ilac_durum.config(text="")
        if not kart:
            _yaz(self.ilac_metin, [("Sonuç bulunamadı\n", "baslik"), ("Etken madde ya da piyasa adıyla arayın (ör. parol, statin, tansiyon).", "alt")])
            self.ilac_rapor_dugme.state(["disabled"])
            return
        parcalar = [(kart["ad"] + "\n", "baslik")]
        for baslik, metin in rehber.etken_madde_metni(kart):
            if baslik == "Dikkat":
                parcalar.append(("⚠️ " + metin + "\n", "dikkat"))
            else:
                parcalar.append((baslik + ": ", "etiket"))
                parcalar.append((metin + "\n", ""))
        parcalar.append((rehber.GENEL_UYARI, "uyari"))
        _yaz(self.ilac_metin, parcalar)
        self.ilac_not.insert("1.0", rehber.notlari_oku().get("ilac:" + kart["ad"], ""))
        self.ilac_rapor_dugme.state(["!disabled"] if kart.get("rapor") else ["disabled"])

    def _ilac_not_kaydet(self):
        kart = self._ilac_secili()
        if not kart:
            return
        rehber.not_kaydet("ilac:" + kart["ad"], self.ilac_not.get("1.0", "end"))
        self.ilac_durum.config(text="✓ Not kaydedildi")

    def _ilac_rapora_git(self):
        kart = self._ilac_secili()
        if kart and kart.get("rapor"):
            self.goster("rapor", kart["ad"])

    # ------------------------------------------------------------------
    # 2. Rapor kuralları
    # ------------------------------------------------------------------
    def _kur_rapor(self, parent):
        self.rapor_arama, _giris, self.rapor_liste, sag = _liste_detay(parent, sol_genislik=38)
        cerceve, self.rapor_metin = _metin_kutusu(sag)
        cerceve.pack(fill="both", expand=True)
        self._rapor_kayitlar = []
        self.rapor_arama.trace_add("write", lambda *a: self._rapor_doldur())
        self.rapor_liste.bind("<<ListboxSelect>>", lambda e: self._rapor_goster())
        self._rapor_doldur()

    def _rapor_doldur(self):
        self._rapor_kayitlar = rehber.ara(rehber.RAPOR_KURALLARI, self.rapor_arama.get())
        self.rapor_liste.delete(0, "end")
        for kural in self._rapor_kayitlar:
            self.rapor_liste.insert("end", kural["ad"])
        if self._rapor_kayitlar:
            self._sec(self.rapor_liste, 0)
        self._rapor_goster()

    def _rapor_goster(self):
        secim = self.rapor_liste.curselection()
        if not secim or secim[0] >= len(self._rapor_kayitlar):
            _yaz(self.rapor_metin, [("Sonuç bulunamadı\n", "baslik"), ("İlaç grubu ya da etken madde adıyla arayın (ör. statin, klopidogrel, insülin).", "alt")])
            return
        kural = self._rapor_kayitlar[secim[0]]
        parcalar = [(kural["ad"] + "\n", "baslik"), (kural["sut"] + "\n", "alt")]
        parcalar += [("Rapor: ", "etiket"), (kural["rapor"] + "\n", "")]
        if kural["ilaclar"]:
            parcalar += [("Kapsadığı etken maddeler: ", "etiket"), (", ".join(kural["ilaclar"]) + "\n", "")]
        parcalar.append(("Koşullar ve dikkat edilecekler:\n", "etiket"))
        for kosul in kural["kosullar"]:
            parcalar.append(("•  " + kosul + "\n", "madde"))
        parcalar.append(("⚠️ Bu bir genel özettir. Tahlil sınır değerleri, rapor süreleri ve raporu düzenleyebilecek uzmanlık dalları SUT ile sık değişir; reçeteyi karşılamadan önce Medula provizyon sonucunu ve güncel SUT metnini esas alın.\n", "dikkat"))
        _yaz(self.rapor_metin, parcalar)

    # ------------------------------------------------------------------
    # 3. Reçete türleri
    # ------------------------------------------------------------------
    def _kur_recete(self, parent):
        govde = ttk.Frame(parent, style="Card.TFrame", padding=10)
        govde.pack(fill="both", expand=True)
        cerceve, kutu = _metin_kutusu(govde)
        cerceve.pack(fill="both", expand=True)
        parcalar = []
        for tur in rehber.RECETE_TURLERI:
            etiket = "tur_" + tur["anahtar"]
            kutu.tag_configure(etiket, background=tur["renk"], foreground="#1f1f22", font=(theme.FONT_FAMILY, 12, "bold"), spacing1=10, spacing3=4, lmargin1=8)
            parcalar.append(("  " + tur["ad"] + "  \n", etiket))
            parcalar.append((tur["ozet"] + "\n", ""))
            for kural in tur["kurallar"]:
                parcalar.append(("•  " + kural + "\n", "madde"))
        parcalar.append((rehber.GENEL_UYARI, "uyari"))
        _yaz(kutu, parcalar)
        self.recete_metin = kutu

    # ------------------------------------------------------------------
    # 4. Majistral
    # ------------------------------------------------------------------
    def _kur_majistral(self, parent):
        self.maj_arama, _giris, self.maj_liste, sag = _liste_detay(parent, sol_genislik=34)
        ust = ttk.Frame(sag, style="Card.TFrame")
        ust.pack(fill="x", pady=(0, 6))
        ttk.Label(ust, text="Hazırlanacak toplam miktar (g / ml):", style="CardBold.TLabel").pack(side="left")
        self.maj_miktar = tk.StringVar(value="100")
        ttk.Entry(ust, textvariable=self.maj_miktar, width=8).pack(side="left", padx=(6, 10))
        ttk.Button(ust, text="🏷️ Etikete Aktar", style="Success.TButton", command=self._maj_etikete_aktar).pack(side="right")
        cerceve, self.maj_metin = _metin_kutusu(sag)
        cerceve.pack(fill="both", expand=True)
        self._maj_kayitlar = []
        self.maj_arama.trace_add("write", lambda *a: self._maj_doldur())
        self.maj_miktar.trace_add("write", lambda *a: self._maj_goster())
        self.maj_liste.bind("<<ListboxSelect>>", lambda e: self._maj_goster())
        self._maj_doldur()

    def _maj_doldur(self):
        self._maj_kayitlar = rehber.ara(rehber.MAJISTRAL_FORMULLER, self.maj_arama.get())
        self.maj_liste.delete(0, "end")
        for formul in self._maj_kayitlar:
            self.maj_liste.insert("end", formul["ad"])
        if self._maj_kayitlar:
            self._sec(self.maj_liste, 0)
        self._maj_goster()

    def _maj_secili(self):
        secim = self.maj_liste.curselection()
        return self._maj_kayitlar[secim[0]] if secim and secim[0] < len(self._maj_kayitlar) else None

    def _maj_goster(self):
        formul = self._maj_secili()
        if not formul:
            _yaz(self.maj_metin, [("Sonuç bulunamadı\n", "baslik")])
            return
        parcalar = [(formul["ad"] + "\n", "baslik"), (f"{formul['tur']} · {formul['kullanim']}\n", "alt")]
        try:
            toplam = float(self.maj_miktar.get().replace(",", "."))
            satirlar = rehber.majistral_olcekle(formul, toplam)
            parcalar.append((f"Bileşim ({toplam:g} g/ml için):\n", "etiket"))
            for madde, miktar, birim in satirlar:
                parcalar.append((f"•  {madde}: {miktar:g} {birim}\n", "madde"))
        except ValueError:
            parcalar.append(("Geçerli bir toplam miktar yazın (ör. 50).\n", "kritik"))
        parcalar.append(("Hazırlama:\n", "etiket"))
        for sira, adim in enumerate(formul["hazirlama"], 1):
            parcalar.append((f"{sira}. {adim}\n", "madde"))
        gun, aciklama = rehber.raf_omru(formul)
        parcalar += [
            ("Kullanım talimatı: ", "etiket"), (formul["talimat"] + "\n", ""),
            ("Saklama: ", "etiket"), (formul["saklama"] + "\n", ""),
            ("Önerilen son kullanma: ", "etiket"), (f"{aciklama}\n", ""),
            ("Etiket uyarıları: ", "etiket"), (", ".join(formul["uyari"]) + "\n", ""),
            ("⚠️ Oranlar yaygın örnek formüllerdir; hekimin reçetesindeki oran ve miktarlar esastır. Tartımı hazırlamadan önce ikinci kez kontrol edin.\n", "dikkat"),
        ]
        _yaz(self.maj_metin, parcalar)

    def _maj_etikete_aktar(self):
        """Seçili formülü ana ekrandaki etiket formuna yazar."""
        formul = self._maj_secili()
        app = self.app
        if not formul or not hasattr(app, "drug_var"):
            return
        gun, _aciklama = rehber.raf_omru(formul)
        try:
            toplam = float(self.maj_miktar.get().replace(",", "."))
            rehber.majistral_olcekle(formul, toplam)
            ambalaj = f"{toplam:g} g/ml"
        except ValueError:
            ambalaj = ""
        app.drug_var.set(formul["ad"])
        app.package_var.set(ambalaj)
        app.purpose_var.set(("HARİCEN KULLANILIR - " if "Haricen kullanılır" in formul["uyari"] else "") + formul["kullanim"][:80])
        app.instructions_text.delete("1.0", "end")
        app.instructions_text.insert("1.0", formul["talimat"])
        app.storage_var.set(formul["saklama"])
        app.detail_text.delete("1.0", "end")
        app.detail_text.insert("1.0", "Eczanemizde hekim reçetesine uygun olarak hazırlanmıştır. " + ". ".join(u for u in formul["uyari"] if u != "Haricen kullanılır") + ".")
        app.end_date_var.set((_dt.date.today() + _dt.timedelta(days=gun)).strftime("%d.%m.%Y"))
        for anahtar, dugme in app.warning_chip_buttons.items():
            acik = (anahtar == "Çalkalayınız" and "Çalkalayınız" in formul["uyari"]) or (anahtar == "Işıktan Koruyunuz" and "Işıktan koruyunuz" in formul["uyari"])
            if acik:
                app.active_warning_tags.add(anahtar)
            else:
                app.active_warning_tags.discard(anahtar)
            dugme.configure(style="ActiveWarningChip.TButton" if anahtar in app.active_warning_tags else "WarningChip.TButton")
        app._refresh_preview()
        app._show_status(f"✓ '{formul['ad']}' etikete aktarıldı; son kullanma {gun} gün sonrası olarak yazıldı.")
        self.destroy()

    # ------------------------------------------------------------------
    # 5. Hesaplar
    # ------------------------------------------------------------------
    def _kur_hesap(self, parent):
        ic = _kaydirilabilir(parent)
        self.hesap_tuval = ic.tuval
        govde = ttk.Frame(ic, style="Card.TFrame", padding=14)
        govde.pack(fill="both", expand=True)
        govde.columnconfigure(0, weight=1)
        govde.columnconfigure(1, weight=1)
        self.hesap = {}

        def kart(satir, sutun, anahtar, baslik, aciklama, alanlar, hesapla, bicim):
            cerceve = ttk.LabelFrame(govde, text=f" {baslik} ", padding=10)
            cerceve.grid(row=satir, column=sutun, sticky="nsew", padx=6, pady=6)
            ttk.Label(cerceve, text=aciklama, style="Muted.TLabel", wraplength=420, justify="left").grid(row=0, column=0, columnspan=2, sticky="w", pady=(0, 6))
            degiskenler = []
            for i, (etiket, varsayilan) in enumerate(alanlar, 1):
                ttk.Label(cerceve, text=etiket, style="Card.TLabel").grid(row=i, column=0, sticky="w", pady=2)
                var = tk.StringVar(value=varsayilan)
                ttk.Entry(cerceve, textvariable=var, width=12).grid(row=i, column=1, sticky="w", padx=(8, 0), pady=2)
                degiskenler.append(var)
            sonuc = ttk.Label(cerceve, text="", style="CardBold.TLabel", wraplength=420, justify="left")
            sonuc.grid(row=len(alanlar) + 1, column=0, columnspan=2, sticky="w", pady=(8, 0))

            def calistir(*_):
                try:
                    sonuc.config(text=bicim(hesapla(*[v.get() for v in degiskenler])), foreground=theme.TEXT_PRIMARY)
                except ValueError as hata:
                    sonuc.config(text="⚠ " + str(hata), foreground="#b91c1c")

            for var in degiskenler:
                var.trace_add("write", calistir)
            calistir()
            self.hesap[anahtar] = (degiskenler, sonuc)

        kart(0, 0, "yuzde", "Yüzde hesabı", "İstenen yüzdede preparat için etken madde ve sıvağ miktarı.",
             [("Yüzde (%)", "2"), ("Toplam miktar (g/ml)", "50")], rehber.yuzde_hesapla,
             lambda r: f"Etken madde: {r['etken']:g}   ·   Sıvağ: {r['sivag']:g}")
        kart(0, 1, "seyreltme", "Seyreltme (C1×V1 = C2×V2)", "Derişik çözeltiden istenen derişimde çözelti hazırlama.",
             [("Stok derişimi (%)", "70"), ("İstenen derişim (%)", "35"), ("İstenen miktar (ml)", "100")], rehber.seyreltme_hesapla,
             lambda r: f"Stok çözeltiden: {r['stok']:g} ml   ·   Çözücü: {r['cozucu']:g} ml")
        kart(1, 0, "alligasyon", "Alligasyon (iki derişimi karıştırma)", "Elinizdeki iki farklı yüzdeyi karıştırarak ara bir yüzde elde etme.",
             [("Yüksek derişim (%)", "10"), ("Düşük derişim (%)", "2"), ("Hedef derişim (%)", "5"), ("Toplam miktar (g/ml)", "80")], rehber.alligasyon_hesapla,
             lambda r: f"Yüksek derişimliden: {r['yuksek']:g}   ·   Düşük derişimliden: {r['dusuk']:g}")
        kart(1, 1, "cocuk", "Çocuk dozu (kiloya göre şurup)", "Hekimin yazdığı mg/kg dozu için tek seferde verilecek ml. Tek doz üst sınırı boş bırakılabilir.",
             [("Kilo (kg)", "20"), ("Bir doz (mg/kg)", "15"), ("Şurup: mg", "250"), ("Şurup: ml'de", "5"), ("Günde kaç doz", "3"), ("Tek doz üst sınırı (mg)", "")],
             rehber.cocuk_dozu_hesapla,
             lambda r: f"Tek doz: {r['tek_doz_mg']:g} mg = {r['tek_doz_ml']:g} ml   ·   Günlük: {r['gunluk_mg']:g} mg = {r['gunluk_ml']:g} ml"
             + ("   (üst sınıra göre azaltıldı)" if r["sinirlandi"] else ""))

    # ------------------------------------------------------------------
    # 6. Etkileşim kontrolü
    # ------------------------------------------------------------------
    def _kur_etkilesim(self, parent):
        govde = ttk.Frame(parent, style="Card.TFrame", padding=10)
        govde.pack(fill="both", expand=True)
        ttk.Label(govde, text="İlaçları virgülle ya da alt alta yazın (piyasa adı ya da etken madde):", style="CardBold.TLabel").pack(anchor="w")
        self.etk_giris = tk.Text(govde, height=3, wrap="word", font=(theme.FONT_FAMILY, 10), relief="solid", borderwidth=1, highlightthickness=0)
        self.etk_giris.pack(fill="x", pady=(4, 6))
        dugmeler = ttk.Frame(govde, style="Card.TFrame")
        dugmeler.pack(fill="x", pady=(0, 6))
        ttk.Button(dugmeler, text="Kontrol Et", style="Primary.TButton", command=self._etk_kontrol).pack(side="left")
        ttk.Button(dugmeler, text="Reçete listesindeki ilaçları al", command=self._etk_listeden_al).pack(side="left", padx=(8, 0))
        cerceve, self.etk_metin = _metin_kutusu(govde, height=14)
        cerceve.pack(fill="both", expand=True)
        _yaz(self.etk_metin, [("İlaçları yazıp Kontrol Et'e basın.\n", "alt")])

    def _etk_ilaclar(self) -> list:
        ham = self.etk_giris.get("1.0", "end").replace("\n", ",")
        return [p.strip() for p in ham.split(",") if p.strip()][:30]

    def _etk_listeden_al(self):
        app = self.app
        adlar = [e.drug_name for e in getattr(app, "batch_entries", []) if getattr(e, "drug_name", "")]
        if hasattr(app, "drug_var") and app.drug_var.get().strip():
            adlar.append(app.drug_var.get().strip())
        self.etk_giris.delete("1.0", "end")
        self.etk_giris.insert("1.0", ", ".join(dict.fromkeys(adlar)))
        self._etk_kontrol()

    def _etk_kontrol(self):
        ilaclar = self._etk_ilaclar()
        if not ilaclar:
            _yaz(self.etk_metin, [("Önce en az bir ilaç yazın.\n", "kritik")])
            return
        # Piyasa adı etken maddeye çevrilerek de denetlenir (kurallar her iki adı da tanıyabilsin)
        genis = []
        for ad in ilaclar:
            kart = rehber.etken_madde_bul(ad)
            genis.append(f"{ad} {kart['ad']}" if kart else ad)
        parcalar = [("Kontrol edilen ilaçlar\n", "baslik"), (", ".join(ilaclar) + "\n", "alt")]
        etkilesimler = clinical.check_clinical_interactions(genis)
        if etkilesimler:
            parcalar.append(("İlaç–ilaç etkileşimleri:\n", "etiket"))
            for e in etkilesimler:
                seviye = "kritik" if e["level"] == "CRITICAL" else "madde"
                parcalar.append((f"•  [{e['level']}] {e['message']}\n", seviye))
        besin = clinical.get_food_interactions(genis)
        if besin:
            parcalar.append(("Besin etkileşimleri:\n", "etiket"))
            for b in besin:
                parcalar.append((f"•  {b['warning']}\n", "madde"))
        yasli = [r for r in (clinical.check_geriatric_beers_risk(g) for g in genis) if r]
        if yasli:
            parcalar.append(("65 yaş üstü için:\n", "etiket"))
            for r in dict.fromkeys(yasli):
                parcalar.append((f"•  {r}\n", "madde"))
        kartlar = [(ad, rehber.etken_madde_bul(ad)) for ad in ilaclar]
        bilinen = [(ad, k) for ad, k in kartlar if k]
        if bilinen:
            parcalar.append(("Etken maddeye göre bilinen önemli etkileşimler:\n", "etiket"))
            for ad, k in bilinen:
                parcalar.append((f"•  {ad} ({k['ad']}): {k['etkilesim']}\n", "madde"))
        if not etkilesimler and not besin and not yasli:
            parcalar.append(("Kayıtlı kurallarda bu ilaçlar arasında bir etkileşim bulunamadı.\n", "etiket"))
        parcalar.append(("⚠️ Bu denetim sınırlı sayıda kurala dayanır; bulunamaması etkileşim olmadığı anlamına gelmez. Şüphede güncel bir etkileşim kaynağına bakın.\n", "dikkat"))
        _yaz(self.etk_metin, parcalar)


def ac(app, sekme: str = "ilac", sorgu: str = ""):
    """Rehber penceresini açar; açıksa öne getirip istenen sekmeye gider."""
    mevcut = getattr(app, "_rehber_penceresi", None)
    if mevcut is not None and mevcut.winfo_exists():
        mevcut.goster(sekme, sorgu)
        return mevcut
    pencere = RehberPenceresi(app, sekme, sorgu)
    app._rehber_penceresi = pencere
    return pencere
