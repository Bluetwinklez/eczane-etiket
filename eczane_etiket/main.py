"""Eczane İlaç Etiketi Programı — Hızlı Etiket ana ekranı (Tkinter).

Bu ekran günlük kullanım için hızlı, ergonomik, hatasız ve profesyonel
bir arayüz sunar. Tüm yönetimsel işler (profiller, ilaç listesi, şablonlar,
personel, geçmiş/raporlar, stok, yedekleme) Admin Panelinde toplanır.
"""

import datetime as _dt
import hashlib
import os
import re
import tempfile
import tkinter as tk
import uuid
from tkinter import filedialog, messagebox, simpledialog, ttk
import tkinter.font as tkfont
from typing import Optional

from . import (
    __version__,
    backup,
    clinical,
    counseling_msg,
    dashboard,
    data,
    diagnostics,
    history,
    medula_watcher,
    prescription_parser,
    pricing,
    profiles,
    rehber,
    rehber_ui,
    staff,
    theme,
    toast,
    translator,
    ui_extras,
)
from .label_pdf import LabelEntry, basilacak_doz_cizelgesi, build_label_pdf, drug_header, export_label_pdf, format_label_footer, get_system_printers, load_profile_logo, print_pdf
from .metin import tr_upper
from .toast import show_toast

RIGHT_PANEL_WIDTH = 400  # önizleme ve geçmiş sütunu
FORM_TWO_COLUMN_MIN = 820  # form bundan darsa alanlar tek sütuna iner
AUTOSAVE_MS = 15000  # yarım kalan form bu aralıkla taslağa yazılır
PREVIEW_DEBOUNCE_MS = 150  # önizleme yeniden çizim gecikmesi
DRUG_SEARCH_DEBOUNCE_MS = 150  # ilaç arama gecikmesi
DRUG_SEARCH_MIN_CHARS = 2  # ilaç araması için en az karakter
CLIPBOARD_POLL_ACTIVE_MS = 800  # pencere odaktayken pano yoklama aralığı
CLIPBOARD_POLL_IDLE_MS = 3000  # pencere simge durumunda/odak dışındayken pano yoklama aralığı

_ICON_PNG = os.path.join(os.path.dirname(__file__), "icons", "app_icon.png")
_END_DATE_RE = re.compile(r"^\d{2}\.\d{2}\.\d{4}$")


def _beep_success():
    try:
        import winsound
        winsound.MessageBeep(winsound.MB_ICONASTERISK)
    except Exception:
        pass


def _beep_warning():
    try:
        import winsound
        winsound.MessageBeep(winsound.MB_ICONEXCLAMATION)
    except Exception:
        pass


def _clean_patient_name(name: Optional[str]) -> str:
    """Hasta adını baştaki/sondaki ve yinelenen boşluklardan arındırır."""
    return " ".join(str(name or "").split())


def _normalize_patient_name(name: Optional[str]) -> str:
    """Hasta adını boşluk ve Türkçe büyük/küçük harf farkını yok sayacak şekilde normalize eder."""
    cleaned = _clean_patient_name(name)
    if not cleaned:
        return ""
    return tr_upper(cleaned.replace("i\u0307", "i"))


def _resolve_schedule_patient(entries) -> tuple[Optional[str], Optional[str]]:
    """Çizelge girdilerinden tek hasta kimliğini çözer; farklı kimlikler varsa uyarı mesajı döndürür."""
    named_patients: dict[str, str] = {}
    has_anonymous = False

    for entry in entries:
        cleaned = _clean_patient_name(getattr(entry, "patient_name", None))
        normalized = _normalize_patient_name(cleaned)
        if normalized:
            named_patients.setdefault(normalized, cleaned)
        else:
            has_anonymous = True

    if len(named_patients) > 1:
        labels = list(named_patients.values())
        if has_anonymous:
            labels.append("(Hasta adı boş)")
        return None, (
            "Hasta İlaç Kullanım Çizelgesi (A4) yalnızca tek bir hasta için oluşturulabilir.\n\n"
            f"Toplu listede birden fazla hasta kimliği bulunuyor: {', '.join(labels)}.\n\n"
            "Farklı hastaların ilaçlarını aynı çizelgede karıştırmamak için listeyi tek hastaya ait kayıtlarla güncelleyin."
        )

    if len(named_patients) == 1 and has_anonymous:
        patient_label = next(iter(named_patients.values()))
        return None, (
            "Hasta İlaç Kullanım Çizelgesi (A4) yalnızca tek bir hasta için oluşturulabilir.\n\n"
            f"Toplu listede '{patient_label}' adına kayıtlı ilaçlar ile hasta adı boş kayıtlar bir arada bulunuyor.\n\n"
            "Farklı hastaların ilaçlarını aynı çizelgede karıştırmamak için hasta adı boş kayıtları düzenleyin veya listeden çıkarın."
        )

    if len(named_patients) == 1:
        return next(iter(named_patients.values())), None

    return "", None


class App(tk.Tk):
    def __init__(self):
        super().__init__()
        self.title("Eczane İlaç Etiketi Programı")
        # Pencere ve yazı boyutu: son kullanılan hali hatırlanır; ilk açılışta ekranı kaplar
        self._ui_settings = ui_extras.load_ui_settings()
        self._apply_ui_scale(self._ui_settings["ui_scale"])
        self._apply_initial_geometry()
        self._last_cleared = None
        self._pending_draft = None
        self._draft_restore_checked = False
        self._draft_restore_after_id = None
        self._history_all = []
        self._preview_after_id = None
        self._drug_search_after_id = None
        self._drug_choices_filtered = False
        self._clipboard_after_id = None
        self._autosave_after_id = None
        self._closing = False

        self.active_profile = profiles.get_active_profile()
        saved_theme = self.active_profile.get("theme", theme.DEFAULT_THEME)

        # Modern tema ve stilleri uygula
        self.theme_colors = theme.apply_theme(self, saved_theme)
        self._set_app_icon()

        self.drug_list = data.load_drug_list()
        self.batch_mode = tk.BooleanVar(value=False)
        self.batch_entries = []  # list[LabelEntry]
        self._history_records = []

        # Yeni Eczane Özellikleri Durumları
        self.active_warning_tags = set()
        self.warning_chip_buttons = {}
        self.dose_times = {"sabah": False, "ogle": False, "aksam": False, "gece": False}
        self.dose_time_buttons = {}
        self.food_buttons = {}
        self.food_status = tk.StringVar(value="tok")
        self.print_barcode_var = tk.BooleanVar(value=False)
        self.pediatric_mode = tk.BooleanVar(value=False)
        self.print_dose_grid_var = tk.BooleanVar(value=False)
        self.print_refill_var = tk.BooleanVar(value=True)
        self.refill_date_var = tk.StringVar(value="")
        self.lot_var = tk.StringVar(value="")
        self.skt_var = tk.StringVar(value="")
        self.safety_warnings = []
        self.safety_banner_frame = None
        self.safety_banner_label = None
        saved_printer = self.active_profile.get("default_printer")
        self.selected_printer_var = tk.StringVar(value=saved_printer or "(Varsayılan Yazıcı)")

        # Medula Otomatik Reçete Servisi ve Akıllı Pano İzleyici
        self.auto_medula_var = tk.BooleanVar(value=True)
        self._last_clipboard_sequence = None
        self._last_medula_hash = ""
        self.medula_server = medula_watcher.MedulaServer(on_prescription_received=self._on_medula_webhook_received)
        self.medula_server.start()
        self.protocol("WM_DELETE_WINDOW", self._on_app_close)

        self._build_menubar()
        self._build_layout()
        self._refresh_instruction_buttons(data.DEFAULT_FORM)
        self._refresh_history_list()
        self._refresh_preview()
        self._barcode_entry.focus_set()

        # Medula panosunu arka planda sessizce izle (otomatik yakalama)
        self._clipboard_after_id = self.after(1000, self._poll_clipboard_for_medula)

        # Klavye kısayolları (POS Ergonomisi)
        self.bind("<F1>", lambda e: self._show_shortcut_help())
        self.bind("<F2>", lambda e: self._barcode_entry.focus_set())
        self.bind("<F3>", lambda e: self.drug_combo.focus_set())
        self.bind("<F4>", lambda e: self.patient_entry.focus_set() if hasattr(self, "patient_entry") else None)
        self.bind("<F5>", lambda e: self._refresh_preview())
        self.bind("<F6>", lambda e: self._cycle_quick_dose())
        self.bind("<F7>", lambda e: self._toggle_quick_food())
        self.bind("<F8>", lambda e: self._on_print_patient_schedule())
        self.bind("<F9>", lambda e: self._on_print_receipt())
        self.bind("<F10>", lambda e: self._add_to_batch() if self.batch_mode.get() else None)
        self.bind("<F11>", lambda e: self._open_dashboard())
        self.bind("<Control-d>", lambda e: self._open_dashboard())
        self.bind("<Control-D>", lambda e: self._open_dashboard())
        self.bind("<F12>", lambda e: self._on_print())
        self.bind("<Control-p>", lambda e: self._on_print())
        self.bind("<Control-P>", lambda e: self._on_print())
        self.bind("<Control-s>", lambda e: self._on_save_pdf())
        self.bind("<Control-S>", lambda e: self._on_save_pdf())
        self.bind("<Control-n>", lambda e: self._clear_form())
        self.bind("<Control-N>", lambda e: self._clear_form())
        self.bind("<Escape>", lambda e: self._clear_form())
        self.bind("<Control-Return>", lambda e: self._add_to_batch() if self.batch_mode.get() else None)
        self.bind("<Alt-Up>", lambda e: self._reorder_batch_item(-1))
        self.bind("<Alt-Down>", lambda e: self._reorder_batch_item(1))
        self.bind("<Control-m>", lambda e: self._quick_paste_from_clipboard())
        self.bind("<Control-M>", lambda e: self._quick_paste_from_clipboard())

        # Yeni kolaylık kısayolları
        for seq in ("<Control-k>", "<Control-K>"):
            self.bind(seq, lambda e: self._open_command_palette())
        for seq in ("<Control-l>", "<Control-L>"):
            self.bind(seq, lambda e: self._reprint_last())
        for seq in ("<Control-Shift-z>", "<Control-Shift-Z>"):
            self.bind(seq, lambda e: self._restore_last_cleared())
        self.bind("<Alt-Return>", lambda e: self._toggle_fullscreen())
        for seq in ("<Control-r>", "<Control-R>"):
            self.bind(seq, lambda e: self._open_rehber())

        self.after(150, self._maybe_first_run_setup)
        self._draft_restore_after_id = self.after(400, self._offer_draft_restore)
        self.after(3000, self._auto_backup)
        self._autosave_after_id = self.after(AUTOSAVE_MS, self._autosave_draft)

    def _set_app_icon(self):
        """Pencere ikonunu ayarlar."""
        try:
            icon_image = tk.PhotoImage(file=_ICON_PNG)
            self.iconphoto(True, icon_image)
            self._icon_image_ref = icon_image
        except Exception:
            pass

    def _maybe_first_run_setup(self):
        """İlk çalıştırmada temel eczane bilgilerini sorar."""
        profile = self.active_profile
        name_lower = (profile.get("name") or "").strip().lower()
        if (name_lower in ("eczanem", "") or not profile.get("phone")):
            self._open_first_run_dialog(profile)

    def _open_first_run_dialog(self, profile):
        top = tk.Toplevel(self)
        top.title("Eczane Bilgileri")
        top.geometry("480x250")
        top.transient(self)
        top.grab_set()
        top.configure(bg=theme.BG_CARD)

        card = ttk.Frame(top, style="Card.TFrame", padding=16)
        card.pack(fill="both", expand=True)

        ttk.Label(
            card,
            text="Eczane Bilgilerinizi Belirleyin",
            font=(theme.FONT_FAMILY, 12, "bold"),
            foreground=theme.PRIMARY,
        ).pack(anchor="w", pady=(0, 6))

        ttk.Label(
            card,
            text=(
                "Bu bilgiler etiketlerin alt bandında (sadece isim ve numara olarak) yer alacaktır.\n"
                "İstediğiniz zaman Admin Paneli → Eczane Profilleri sekmesinden değiştirebilirsiniz."
            ),
            justify="left",
            style="Muted.TLabel",
        ).pack(anchor="w", pady=(0, 12))

        form = ttk.Frame(card, style="Card.TFrame")
        form.pack(fill="x")
        ttk.Label(form, text="Eczane Adı:", style="CardBold.TLabel").grid(row=0, column=0, sticky="w", pady=6)
        init_name = "" if (profile.get("name") or "").strip().lower() in ("eczanem", "") else (profile.get("name") or "").strip()
        name_var = tk.StringVar(value=init_name)
        name_entry = ttk.Entry(form, textvariable=name_var, width=32)
        name_entry.grid(row=0, column=1, sticky="we", pady=6, padx=(8, 0))
        name_entry.focus_set()

        ttk.Label(form, text="Telefon:", style="CardBold.TLabel").grid(row=1, column=0, sticky="w", pady=6)
        phone_var = tk.StringVar(value=profile.get("phone", ""))
        ttk.Entry(form, textvariable=phone_var, width=32).grid(row=1, column=1, sticky="we", pady=6, padx=(8, 0))
        form.columnconfigure(1, weight=1)

        def save_and_close():
            name = name_var.get().strip()
            phone = phone_var.get().strip()
            if not name or not phone:
                messagebox.showwarning("Eksik bilgi", "Eczane adı ve telefon numarasını girin.", parent=top)
                return
            profiles.update_profile(profile["id"], name=name, phone=phone)
            self.active_profile = profiles.get_active_profile()
            self._update_profile_display()
            self._refresh_preview()
            top.destroy()

        btns = ttk.Frame(card, style="Card.TFrame")
        btns.pack(fill="x", pady=(16, 0))
        ttk.Button(btns, text="Kaydet ve Başla", style="Primary.TButton", command=save_and_close).pack(side="left")
        ttk.Button(btns, text="Daha Sonra", command=top.destroy).pack(side="left", padx=(8, 0))

    def _update_profile_display(self):
        """Karşılama başlığını ve altındaki eczane bilgisini günceller."""
        name = (self.active_profile.get("name") or "").strip()
        phone = (self.active_profile.get("phone") or "").strip()
        tanimsiz = name.lower() in ("eczanem", "")
        if hasattr(self, "hero_title"):
            self.hero_title.config(text="Merhaba!" if tanimsiz else f"Merhaba, {name}")
        if tanimsiz:
            info = "📍 Eczane Profili" + (f"  |  ☎ {phone}" if phone else "  |  (Ad & Tel Tanımlayınız)")
        else:
            info = f"📍 {name}" + (f"  |  ☎ {phone}" if phone else "")
        self.profile_badge.config(text=f"{info}   ·   v{__version__}")

    def _show_status(self, message: str, is_error: bool = False):
        """Alt durum çubuğuna bilgi veya uyarı mesajı yazar."""
        renk = theme.status_colors()
        color = renk["err_fg"] if is_error else renk["ok_fg"]
        self.status_label.config(text=message, foreground=color)
        self.after(5000, lambda: self.status_label.config(text="Hazır", foreground=theme.TEXT_SECONDARY))

    # ------------------------------------------------------------------
    # Düzen (Layout)
    # ------------------------------------------------------------------
    def _build_layout(self):
        # 1. Üst çubuk: solda ad, ortada hap şeklinde bölüm menüsü, sağda ayarlar
        header = ttk.Frame(self, style="Header.TFrame", padding=(16, 10))
        header.pack(fill="x")

        logo = ttk.Button(header, text="Eczane Etiket", style="Logo.TButton", command=self._show_about)
        logo.pack(side="left")

        right_box = ttk.Frame(header, style="Header.TFrame")
        right_box.pack(side="right")
        ttk.Button(right_box, text="⚙️ Ayarlar", style="Header.TButton", command=self._open_admin_panel).pack(side="right", padx=(4, 0))
        ttk.Button(right_box, text="🔎", width=3, style="Header.TButton", command=self._open_command_palette).pack(side="right", padx=(4, 0))

        nav = ttk.Frame(header, style="Header.TFrame")
        nav.pack(side="left", padx=(24, 0))
        ttk.Button(nav, text="Etiket", style="HeaderActive.TButton", command=lambda: self._barcode_entry.focus_set()).pack(side="left", padx=1)
        self._nav_items = []
        for text, command in (
            ("İlaç Rehberi", self._open_rehber),
            ("Rapor Kuralları", lambda: self._open_rehber("rapor")),
            ("Majistral", lambda: self._open_rehber("majistral")),
            ("Hesaplar", lambda: self._open_rehber("hesap")),
            ("Dashboard", self._open_dashboard),
            ("Gün Sonu", self._on_z_report),
        ):
            button = ttk.Button(nav, text=text, style="Header.TButton", command=command)
            button.pack(side="left", padx=1)
            self._nav_items.append((text, command, button))
        # Dar pencerede sığmayan bölümler yarım kesilmek yerine "⋯" menüsüne taşınır.
        self._nav_more_menu = tk.Menu(self, tearoff=0)
        self._nav_more = ttk.Menubutton(nav, text="⋯", style="Header.TButton", menu=self._nav_more_menu, width=2)
        self._nav_parts = (header, logo, right_box)
        header.bind("<Configure>", lambda e: self._reflow_nav())

        # 1.2. Karşılama satırı: büyük başlık ve günün sayıları
        hero = ttk.Frame(self, padding=(18, 2, 18, 6))
        hero.pack(fill="x")
        hero_left = ttk.Frame(hero)
        hero_left.pack(side="left")
        self.hero_title = ttk.Label(hero_left, text="", style="Hero.TLabel")
        self.hero_title.pack(anchor="w")
        self.profile_badge = ttk.Label(hero_left, text="", style="HeroSub.TLabel")
        self.profile_badge.pack(anchor="w")

        self.hero_numbers = {}
        for key, caption in (("drugs", "Kayıtlı ilaç"), ("patients", "Bugün hasta"), ("labels", "Bugün etiket")):
            box = ttk.Frame(hero)
            box.pack(side="right", padx=(26, 0))
            number = ttk.Label(box, text="0", style="HeroNum.TLabel")
            number.pack(anchor="e")
            ttk.Label(box, text=caption, style="HeroSub.TLabel").pack(anchor="e")
            self.hero_numbers[key] = number
        self._update_profile_display()

        # 1.5. Ayar satırı: etiket boyutu, dil, tema, yazı boyutu
        toolbar_host = ttk.Frame(self, padding=(10, 0, 10, 0))
        toolbar_host.pack(fill="x")
        toolbar = ttk.Frame(toolbar_host, style="RoundCard.TFrame", padding=(14, 8))
        toolbar.pack(fill="x")

        # Sağdaki düğmeler önce yerleşir: dar ekranda kesilen onlar olmasın
        ttk.Button(toolbar, text="⌨️ Kısayollar (F1)", command=self._show_shortcut_help).pack(side="right")
        ttk.Button(toolbar, text="🧪 Test Etiketi", command=self._print_test_label).pack(side="right", padx=(0, 6))

        template_names = list(profiles.LABEL_TEMPLATES.values())
        cur_tpl_key = self.active_profile.get("label_template", "thermal_50x30")
        self.header_template_var = tk.StringVar(value=profiles.LABEL_TEMPLATES.get(cur_tpl_key, template_names[0]))
        ttk.Label(toolbar, text="📏 Etiket boyutu:", style="Card.TLabel").pack(side="left")
        self.header_template_combo = ttk.Combobox(toolbar, textvariable=self.header_template_var, values=template_names, width=23, state="readonly")
        self.header_template_combo.pack(side="left", padx=(4, 14))
        self.header_template_combo.bind("<<ComboboxSelected>>", self._on_header_template_selected)

        self.header_lang_var = tk.StringVar(value="🇹🇷 Türkçe")
        ttk.Label(toolbar, text="🌐 Etiket dili:", style="Card.TLabel").pack(side="left")
        self.header_lang_combo = ttk.Combobox(
            toolbar,
            textvariable=self.header_lang_var,
            values=["🇹🇷 Türkçe", "🇬🇧 English", "🇸🇾 العربية", "🇩🇪 Deutsch", "🇷🇺 Русский"],
            width=10,
            state="readonly",
        )
        self.header_lang_combo.pack(side="left", padx=(4, 14))
        self.header_lang_combo.bind("<<ComboboxSelected>>", self._on_language_selected)

        theme_names_rev = theme.THEME_LABELS
        init_theme_name = theme_names_rev[theme.normalize_theme_key(self.active_profile.get("theme", theme.DEFAULT_THEME))]
        self.theme_var = tk.StringVar(value=init_theme_name)
        ttk.Label(toolbar, text="🎨 Tema:", style="Card.TLabel").pack(side="left")
        self.theme_combo = ttk.Combobox(toolbar, textvariable=self.theme_var, values=list(theme_names_rev.values()), width=13, state="readonly")
        self.theme_combo.pack(side="left", padx=(4, 14))
        self.theme_combo.bind("<<ComboboxSelected>>", self._on_theme_selected)

        self.ui_scale_var = tk.StringVar(value=f"%{self._ui_settings['ui_scale']}")
        ttk.Label(toolbar, text="🔠 Yazı boyutu:", style="Card.TLabel").pack(side="left")
        self.ui_scale_combo = ttk.Combobox(toolbar, textvariable=self.ui_scale_var, values=[f"%{v}" for v in ui_extras.UI_SCALES], width=6, state="readonly")
        self.ui_scale_combo.pack(side="left", padx=(4, 0))
        self.ui_scale_combo.bind("<<ComboboxSelected>>", self._on_ui_scale_selected)


        # 3. Alt Durum Çubuğu (gövdeden önce yerleştirilir ki küçük ekranda da görünür kalsın)
        status_bar = ttk.Frame(self, padding=(12, 4))
        status_bar.pack(fill="x", side="bottom")
        self.status_label = ttk.Label(status_bar, text="● Sistem Hazır", style="Status.TLabel", foreground=theme.status_colors()["ok_fg"])
        self.status_label.pack(side="left")

        shortcuts_hint = ttk.Label(
            status_bar,
            text="⌨️ F1: Kısayollar  |  Ctrl+K: Komut ara  |  F2: Barkod  |  F3: İlaç  |  F4: Hasta  |  F12: Yazdır",
            style="Status.TLabel",
            cursor="hand2",
        )
        shortcuts_hint.pack(side="right")
        shortcuts_hint.bind("<Button-1>", lambda e: self._show_shortcut_help())
        # Günlük sayaç: bugün kaç etiket, kaç hasta
        self.today_label = ttk.Label(status_bar, text="", style="Status.TLabel")
        self.today_label.pack(side="right", padx=(0, 18))

        # 2. Ana Gövde: solda kaydırılabilir form, sağda sabit genişlikte önizleme ve geçmiş
        body = ttk.Frame(self, padding=10)
        body.pack(fill="both", expand=True)

        body.columnconfigure(0, weight=1)
        body.columnconfigure(1, weight=0, minsize=RIGHT_PANEL_WIDTH)
        body.rowconfigure(0, weight=1)

        left = ttk.Frame(body)
        left.grid(row=0, column=0, sticky="nsew", padx=(0, 10))

        right = ttk.Frame(body, width=RIGHT_PANEL_WIDTH)
        right.grid(row=0, column=1, sticky="nsew")
        right.pack_propagate(False)

        self._build_form(left)
        self._build_preview_and_history(right)
        self._body, self._right_panel = body, right
        self._layout_mode = None
        body.bind("<Configure>", self._on_body_resize)

    def _build_form(self, parent):
        # Eylem çubuğu önce ayrılır: form ne kadar uzun olursa olsun Yazdır düğmesi görünür kalır
        self._action_bar_host = ttk.Frame(parent, style="RoundCard.TFrame", padding=(12, 4, 12, 8))
        self._action_bar_host.pack(side="bottom", fill="x", pady=(6, 0))
        parent = self._make_scrollable(parent)

        # 0. Yarım kalan etiket bandı (taslak varsa görünür)
        renk = theme.status_colors()
        self.draft_banner = tk.Frame(parent, bg=renk["info_bg"], highlightbackground=renk["info_border"], highlightthickness=1, padx=8, pady=5)
        self.draft_banner_label = tk.Label(self.draft_banner, text="", bg=renk["info_bg"], fg=renk["info_fg"], font=(theme.FONT_FAMILY, 9, "bold"), anchor="w")
        self.draft_banner_label.pack(side="left", fill="x", expand=True)
        ttk.Button(self.draft_banner, text="Sil", command=self._discard_draft).pack(side="right")
        ttk.Button(self.draft_banner, text="↩ Geri yükle", style="Primary.TButton", command=self._restore_draft).pack(side="right", padx=(0, 6))

        # 1. Mod Seçici Bar
        top_bar = ttk.Frame(parent, style="RoundCard.TFrame", padding=(12, 8))
        top_bar.pack(fill="x", pady=(0, 6))

        ttk.Radiobutton(
            top_bar, text="Tekli Etiket", value=False, variable=self.batch_mode, command=self._on_mode_change
        ).pack(side="left")
        ttk.Radiobutton(
            top_bar, text="Toplu Reçete Modu", value=True, variable=self.batch_mode, command=self._on_mode_change
        ).pack(side="left", padx=(12, 0))

        ttk.Button(
            top_bar, text="🧪 Majistral", style="Majistral.TButton", command=self._apply_majistral_mode
        ).pack(side="left", padx=(12, 0))

        self.pediatric_btn = ttk.Button(
            top_bar, text="👶 Pediatrik Mod", style="Pediatric.TButton", command=self._toggle_pediatric_mode
        )
        self.pediatric_btn.pack(side="left", padx=(8, 0))

        ttk.Button(
            top_bar, text="⚡ Medula Çekim", style="Accent.TButton", command=self._open_medula_bridge_dialog
        ).pack(side="right")
        ttk.Button(
            top_bar, text="📋 Panodan Çek (Ctrl+M)", command=self._quick_paste_from_clipboard
        ).pack(side="right", padx=(0, 6))

        # 1.2. Sık kullanılan ilaçlar (geçmişten; tek tıkla forma gelir)
        self.fav_frame = ttk.Frame(parent, style="RoundCard.TFrame", padding=(12, 6))
        self._fav_top_bar = top_bar

        # 1.5. Klinik İlaç Güvenlik & Etkileşim Uyarı Afişi (Dinamik)
        self.safety_banner_frame = tk.Frame(parent, bg=renk["warn_bg"], highlightbackground=renk["warn_border"], highlightthickness=1, padx=8, pady=5)
        self.safety_banner_label = tk.Label(
            self.safety_banner_frame,
            text="",
            bg=renk["warn_bg"],
            fg=renk["warn_fg"],
            font=(theme.FONT_FAMILY, 8, "bold"),
            justify="left",
            anchor="w",
            wraplength=460,
        )
        self.safety_banner_label.pack(side="left", fill="x", expand=True)
        self.safety_banner_frame.bind(
            "<Configure>", lambda e: self.safety_banner_label.configure(wraplength=max(200, e.width - 24))
        )

        # 2. Etiket Bilgileri Kartı (Ergonomik 2 Sütunlu Grid)
        form_card = ttk.LabelFrame(parent, text=" 🏷️ İlaç ve Hasta Bilgileri ", padding=10)
        form_card.pack(fill="x", pady=(0, 8))
        self.form_card = form_card

        # Satır 0: İlaç Adı & Barkod Oku
        ttk.Label(form_card, text="İlaç Adı *:", style="CardBold.TLabel").grid(row=0, column=0, sticky="w", pady=4)
        self.drug_var = tk.StringVar()
        self.drug_combo = ttk.Combobox(form_card, textvariable=self.drug_var, postcommand=self._prepare_drug_dropdown)
        self.drug_combo["values"] = [d["name"] for d in self.drug_list]
        self.drug_combo.grid(row=0, column=1, sticky="we", pady=4, padx=(6, 16))
        self.drug_combo.bind("<KeyRelease>", self._on_drug_typed)
        self.drug_combo.bind("<<ComboboxSelected>>", self._on_drug_selected)
        self.drug_combo.bind("<Return>", self._on_drug_enter_pressed)
        self.drug_combo.bind("<FocusOut>", self._on_drug_focus_out)

        ttk.Label(form_card, text="Barkod Oku:", style="CardBold.TLabel").grid(row=0, column=2, sticky="w", pady=4)
        self.barcode_var = tk.StringVar()
        barcode_frame = ttk.Frame(form_card, style="Card.TFrame")
        barcode_frame.grid(row=0, column=3, sticky="we", pady=4, padx=(6, 0))
        self._barcode_entry = ttk.Entry(barcode_frame, textvariable=self.barcode_var, width=16)
        self._barcode_entry.pack(side="left", fill="x", expand=True)
        self._barcode_entry.bind("<Return>", self._on_barcode_scanned)
        ttk.Label(barcode_frame, text="⏎", style="Muted.TLabel", font=(theme.FONT_FAMILY, 9, "bold")).pack(side="left", padx=(4, 0))

        # Satır 1: Hasta Adı (Otomatik Tamamlama) & Personel
        ttk.Label(form_card, text="Hasta Adı:", style="CardBold.TLabel").grid(row=1, column=0, sticky="w", pady=4)
        self.patient_var = tk.StringVar()
        patient_frame = ttk.Frame(form_card, style="Card.TFrame")
        patient_frame.grid(row=1, column=1, sticky="we", pady=4, padx=(6, 16))
        self.patient_combo = ttk.Combobox(patient_frame, textvariable=self.patient_var, values=history.get_recent_patients())
        self.patient_combo.pack(side="left", fill="x", expand=True)
        self.patient_combo.bind("<<ComboboxSelected>>", self._on_patient_selected)
        ttk.Button(patient_frame, text="🕘", width=3, command=self._open_patient_history).pack(side="left", padx=(3, 0))

        ttk.Label(form_card, text="Personel:", style="CardBold.TLabel").grid(row=1, column=2, sticky="w", pady=4)
        self.staff_var = tk.StringVar()
        self.staff_combo = ttk.Combobox(form_card, textvariable=self.staff_var, values=staff.load_staff(), width=16)
        self.staff_combo.grid(row=1, column=3, sticky="we", pady=4, padx=(6, 0))

        # Satır 2: Kullanım Amacı / Tanı & Tedavi Bitiş Tarihi + Adet
        ttk.Label(form_card, text="Kullanım Amacı / Tanı:", style="CardBold.TLabel").grid(row=2, column=0, sticky="w", pady=4)
        self.purpose_var = tk.StringVar()
        ttk.Entry(form_card, textvariable=self.purpose_var).grid(row=2, column=1, sticky="we", pady=4, padx=(6, 16))

        ttk.Label(form_card, text="Bitiş & Adet:", style="CardBold.TLabel").grid(row=2, column=2, sticky="w", pady=4)
        date_qty_frame = ttk.Frame(form_card, style="Card.TFrame")
        date_qty_frame.grid(row=2, column=3, sticky="we", pady=4, padx=(6, 0))
        self.end_date_var = tk.StringVar()
        ttk.Entry(date_qty_frame, textvariable=self.end_date_var, width=9).pack(side="left")

        # Hızlı tedavi süresi / bitiş tarihi ekleme menüsü (Kompakt 📅 butonu)
        date_menu_btn = ttk.Menubutton(date_qty_frame, text="📅", width=2)
        date_menu = tk.Menu(date_menu_btn, tearoff=0)

        def _set_end_days(days: int):
            target = _dt.date.today() + _dt.timedelta(days=days)
            self.end_date_var.set(target.strftime("%d.%m.%Y"))

        date_menu.add_command(label="+5 Gün", command=lambda: _set_end_days(5))
        date_menu.add_command(label="+7 Gün (1 Hafta)", command=lambda: _set_end_days(7))
        date_menu.add_command(label="+10 Gün", command=lambda: _set_end_days(10))
        date_menu.add_command(label="+14 Gün (2 Hafta)", command=lambda: _set_end_days(14))
        date_menu.add_command(label="+30 Gün (1 Ay)", command=lambda: _set_end_days(30))
        date_menu.add_separator()
        date_menu.add_command(label="Temizle", command=lambda: self.end_date_var.set(""))
        date_menu_btn["menu"] = date_menu
        date_menu_btn.pack(side="left", padx=(1, 3))

        ttk.Label(date_qty_frame, text="Adet:", style="Card.TLabel").pack(side="left", padx=(1, 2))
        self.copies_var = tk.IntVar(value=1)
        ttk.Spinbox(date_qty_frame, from_=1, to=50, textvariable=self.copies_var, width=2).pack(side="left")

        # Satır 3: Ambalaj Bilgisi & Hasta Notu / Alerji
        ttk.Label(form_card, text="Ambalaj (ör. 20 Tablet):", style="Card.TLabel").grid(row=3, column=0, sticky="w", pady=4)
        self.package_var = tk.StringVar()
        ttk.Entry(form_card, textvariable=self.package_var).grid(row=3, column=1, sticky="we", pady=4, padx=(6, 16))

        ttk.Label(form_card, text="Hasta Notu / Alerji:", style="Card.TLabel").grid(row=3, column=2, sticky="w", pady=4)
        self.note_var = tk.StringVar()
        ttk.Entry(form_card, textvariable=self.note_var).grid(row=3, column=3, sticky="we", pady=4, padx=(6, 0))

        # Satır 4: SGK Kutu Bitiş / Tekrar Alım Asistanı & Parti/SKT
        ttk.Label(form_card, text="SGK Kutu Bitiş:", style="CardBold.TLabel").grid(row=4, column=0, sticky="w", pady=4)
        refill_frame = ttk.Frame(form_card, style="Card.TFrame")
        refill_frame.grid(row=4, column=1, sticky="we", pady=4, padx=(6, 16))
        self.refill_entry = ttk.Entry(refill_frame, textvariable=self.refill_date_var, width=10)
        self.refill_entry.pack(side="left")
        ttk.Button(refill_frame, text="⚡", width=2, command=self._auto_calc_refill_date).pack(side="left", padx=(2, 0))
        ttk.Checkbutton(refill_frame, text="📅 Bitiş Bas", variable=self.print_refill_var, command=self._refresh_preview).pack(side="left", padx=(4, 0))

        ttk.Label(form_card, text="Parti / SKT:", style="Card.TLabel").grid(row=4, column=2, sticky="w", pady=4)
        lot_skt_frame = ttk.Frame(form_card, style="Card.TFrame")
        lot_skt_frame.grid(row=4, column=3, sticky="we", pady=4, padx=(6, 0))
        ttk.Entry(lot_skt_frame, textvariable=self.lot_var, width=8).pack(side="left")
        ttk.Label(lot_skt_frame, text="/", style="Card.TLabel").pack(side="left", padx=1)
        ttk.Entry(lot_skt_frame, textvariable=self.skt_var, width=8).pack(side="left")

        self.diagnosis_var = tk.StringVar()

        # Satır 5: seçili ilacın rehber özeti (reçete türü, rapor gerekliliği); tıklayınca rehber açılır
        self.rehber_hint = ttk.Label(form_card, text="", style="Muted.TLabel", cursor="hand2")
        self.rehber_hint.grid(row=5, column=0, columnspan=4, sticky="w", pady=(4, 0))
        self.rehber_hint.bind("<Button-1>", lambda e: self._open_rehber_for_drug())

        form_card.columnconfigure(1, weight=1)
        form_card.columnconfigure(3, weight=1)

        # 2.5. Doz Zamanı ve Açlık/Tokluk Asistanı Matrisi
        dose_box = ttk.LabelFrame(parent, text=" ⏰ Doz Zamanı & Açlık / Tokluk Asistanı ", padding=5)
        dose_box.pack(fill="x", pady=(0, 6))

        d_row = ttk.Frame(dose_box, style="Card.TFrame")
        d_row.pack(fill="x")

        ttk.Label(d_row, text="Zaman:", style="CardBold.TLabel").pack(side="left", padx=(0, 3))
        self.dose_time_buttons = {}
        for key, lbl in (("sabah", "☀️ Sabah"), ("ogle", "🌤️ Öğle"), ("aksam", "🌙 Akşam"), ("gece", "🛌 Gece")):
            btn = ttk.Button(d_row, text=lbl, style="TimeChip.TButton", command=lambda k=key: self._toggle_dose_time(k))
            btn.pack(side="left", padx=1)
            self.dose_time_buttons[key] = btn

        ttk.Label(d_row, text="Durum:", style="CardBold.TLabel").pack(side="left", padx=(6, 3))
        self.food_buttons = {}
        for key, lbl in (("tok", "🍽️ Tok"), ("ac", "🥣 Aç"), ("yemek_arasi", "🥪 Ara")):
            btn = ttk.Button(d_row, text=lbl, style="ActiveTimeChip.TButton" if key == "tok" else "TimeChip.TButton", command=lambda k=key: self._set_food_status(k))
            btn.pack(side="left", padx=1)
            self.food_buttons[key] = btn

        # İkinci satır: doz, saat ve besin uyarısı (dar ekranda taşmasın)
        d_row2 = ttk.Frame(dose_box, style="Card.TFrame")
        d_row2.pack(fill="x", pady=(4, 0))
        ttk.Label(d_row2, text="Doz:", style="CardBold.TLabel").pack(side="left", padx=(0, 3))
        for mult in ("1x1", "2x1", "3x1", "4x1"):
            ttk.Button(d_row2, text=mult, style="Pill.TButton", command=lambda m=mult: self._set_quick_dose_multiplier(m)).pack(side="left", padx=1)
        ttk.Button(d_row2, text="🕐 Saat Ekle", command=self._add_dose_clock).pack(side="left", padx=(8, 0))

        # Besin Etkileşim Menüsü
        food_hint_btn = ttk.Menubutton(d_row2, text="🍎 Besin Uyarısı")
        food_menu = tk.Menu(food_hint_btn, tearoff=0)
        for title, hint in data.FOOD_INTERACTIONS:
            food_menu.add_command(
                label=f"{title}: {hint[:34]}...",
                command=lambda h=hint: self._insert_food_interaction(h),
            )
        food_hint_btn["menu"] = food_menu
        food_hint_btn.pack(side="left", padx=(6, 2))

        # 3. Hızlı Talimatlar (Hap / Pill Butonları)
        self.instr_buttons_frame = ttk.LabelFrame(parent, text=" ⚡ Hızlı Talimatlar (İlaç Formuna Göre) ", padding=6)
        self.instr_buttons_frame.pack(fill="x", pady=(0, 6))

        # 4. Kullanım Talimatı (Ana Metin Kutusu)
        instr_card = ttk.LabelFrame(parent, text=" 📝 Kullanım Talimatı (Serbest Düzenlenebilir) ", padding=6)
        instr_card.pack(fill="x", pady=(0, 8))

        self.instructions_text = tk.Text(
            instr_card,
            height=2,
            wrap="word",
            font=(theme.FONT_FAMILY, 10, "bold"),
            # Zemin temadan gelir: sabit beyaz zeminde koyu temanın açık yazısı okunmuyordu
            bg=theme.BG_CARD,
            fg=theme.TEXT_PRIMARY,
            insertbackground=theme.TEXT_PRIMARY,
            relief="solid",
            borderwidth=1,
            highlightthickness=0,
        )
        self.instructions_text.pack(fill="x")
        self.instructions_text.bind("<KeyRelease>", lambda e: self._schedule_preview())

        def _handle_tab_key(event):
            event.widget.tk_focusNext().focus_set()
            return "break"

        def _handle_shift_tab_key(event):
            event.widget.tk_focusPrev().focus_set()
            return "break"

        self.instructions_text.bind("<Tab>", _handle_tab_key)
        self.instructions_text.bind("<Shift-Tab>", _handle_shift_tab_key)

        # Talimat etikete sığıyor mu + panoya kopyala
        instr_bar = ttk.Frame(instr_card, style="Card.TFrame")
        instr_bar.pack(fill="x", pady=(4, 0))
        self.fit_label = ttk.Label(instr_bar, text="", style="Muted.TLabel")
        self.fit_label.pack(side="left")
        ttk.Button(instr_bar, text="📋 Kopyala", command=self._copy_instruction).pack(side="right")

        # 4.5. Özel Eczane Uyarı Etiketleri Çipleri
        warn_card = ttk.LabelFrame(parent, text=" ⚠️ Özel Eczane Uyarı Etiketleri (Tıkla & Ekle) ", padding=4)
        warn_card.pack(fill="x", pady=(0, 6))

        self.warning_chip_buttons = {}
        warning_rows = [
            [
                ("Çalkalayınız", "⚠️ Çalkalayınız"),
                ("Uyku Yapabilir", "🚗 Uyku Yapabilir"),
                ("Sütle Almayınız", "🥛 Sütle Almayınız"),
                ("Bol Su İle", "💧 Bol Su İle"),
            ],
            [
                ("Kutuyu Bitiriniz", "⏳ Kutuyu Bitiriniz"),
                ("Işıktan Koruyunuz", "☀️ Işıktan Koruyunuz"),
                ("Soğuk Zincir", "🧊 Buzdolabında (2-8°C)"),
                ("15 Gün", "⏱️ Açıldıktan Sonra 15 Gün"),
            ],
        ]
        for row_items in warning_rows:
            w_row = ttk.Frame(warn_card, style="Card.TFrame")
            w_row.pack(fill="x", pady=1)
            for tag_key, lbl in row_items:
                btn = ttk.Button(w_row, text=lbl, style="WarningChip.TButton", command=lambda t=tag_key: self._toggle_warning_chip(t))
                btn.pack(side="left", expand=True, fill="x", padx=1)
                self.warning_chip_buttons[tag_key] = btn

        # 5. Kısa Prospektüs ve Saklama Koşulu (Yan Yana Kompakt Düzen)
        details_frame = ttk.Frame(parent)
        details_frame.pack(fill="x", pady=(0, 8))

        detail_card = ttk.LabelFrame(details_frame, text=" ℹ️ Neden Kullanılır? (Kısa Prospektüs) ", padding=6)
        detail_card.pack(side="left", fill="both", expand=True, padx=(0, 4))
        self.detail_text = tk.Text(
            detail_card,
            height=2,
            wrap="word",
            font=(theme.FONT_FAMILY, 9),
            bg=theme.BG_CARD,
            fg=theme.TEXT_SECONDARY,
            insertbackground=theme.TEXT_PRIMARY,
            relief="solid",
            borderwidth=1,
            highlightthickness=0,
        )
        self.detail_text.pack(fill="both", expand=True)
        self.detail_text.bind("<KeyRelease>", lambda e: self._schedule_preview())
        self.detail_text.bind("<Tab>", _handle_tab_key)
        self.detail_text.bind("<Shift-Tab>", _handle_shift_tab_key)

        storage_card = ttk.LabelFrame(details_frame, text=" ❄️ Saklama ", padding=6)
        storage_card.pack(side="right", fill="both", expand=True, padx=(4, 0))
        self.storage_var = tk.StringVar()
        self.storage_entry = ttk.Entry(storage_card, textvariable=self.storage_var)
        self.storage_entry.pack(fill="x", pady=4)

        # 6. Toplu Etiket Listesi (Sadece Toplu Mod Açıkken Görünür)
        self.batch_frame = ttk.LabelFrame(parent, text=" 📦 Toplu Etiket Listesi (Reçetedeki İlaçlar) ", padding=8)
        columns = ("drug", "instructions", "copies")
        self.batch_tree = ttk.Treeview(self.batch_frame, columns=columns, show="headings", height=4)
        for col, label, w in zip(columns, ("İlaç", "Kullanım Talimatı", "Adet"), (160, 200, 50)):
            self.batch_tree.heading(col, text=label)
            self.batch_tree.column(col, width=w)
        self.batch_tree.pack(fill="both", expand=True)
        self.batch_tree.bind("<Double-Button-1>", self._on_batch_double_click)

        batch_btns = ttk.Frame(self.batch_frame, style="Card.TFrame")
        batch_btns.pack(fill="x", pady=(6, 0))
        ttk.Button(batch_btns, text="➕ Ekle (F10)", style="Primary.TButton", command=self._add_to_batch).pack(side="left")
        ttk.Button(batch_btns, text="🧾 Fiş Bas (F9)", command=self._on_print_receipt).pack(side="left", padx=(4, 0))
        ttk.Button(batch_btns, text="📄 Çizelge (F8)", command=self._on_print_patient_schedule).pack(side="left", padx=(4, 0))
        ttk.Button(batch_btns, text="▲", width=3, command=lambda: self._reorder_batch_item(-1)).pack(side="left", padx=(4, 0))
        ttk.Button(batch_btns, text="▼", width=3, command=lambda: self._reorder_batch_item(1)).pack(side="left", padx=(2, 0))
        ttk.Button(batch_btns, text="🗑️ Sil", width=5, command=self._remove_from_batch).pack(side="left", padx=(4, 0))
        ttk.Button(batch_btns, text="🧹 Temizle", width=8, command=self._clear_batch).pack(side="left", padx=(4, 0))

        # 7. SABİT BİRİNCİL EYLEM ÇUBUĞU (ASLA EKRANDAN TAŞMAZ)
        action_bar = ttk.Frame(self._action_bar_host, style="Card.TFrame", padding=(0, 6, 0, 0))
        action_bar.pack(fill="x")

        self.print_btn = ttk.Button(
            action_bar,
            text="🖨️  Yazdır (F12)",
            style="Success.TButton",
            command=self._on_print,
        )
        self.print_btn.pack(side="left", fill="x", expand=True)

        ttk.Button(
            action_bar,
            text="🧾 Fiş (F9)",
            command=self._on_print_receipt,
        ).pack(side="left", padx=(6, 0))

        ttk.Button(
            action_bar,
            text="📄 Çizelge (F8)",
            command=self._on_print_patient_schedule,
        ).pack(side="left", padx=(6, 0))

        ttk.Button(
            action_bar,
            text="💾 PDF",
            style="Primary.TButton",
            command=self._on_save_pdf,
        ).pack(side="left", padx=(6, 0))

        ttk.Button(
            action_bar,
            text="🧹 Temizle",
            command=self._clear_form,
        ).pack(side="left", padx=(6, 0))

        # Sistem Yazıcısı Seçici
        sys_printers = ["(Varsayılan Yazıcı)"] + get_system_printers()
        ttk.Label(action_bar, text="🖨️", style="Card.TLabel").pack(side="left", padx=(8, 2))
        self.printer_combo = ttk.Combobox(
            action_bar,
            textvariable=self.selected_printer_var,
            values=sys_printers,
            width=14,
            state="readonly",
        )
        self.printer_combo.pack(side="left", padx=(0, 4))
        self.printer_combo.bind("<<ComboboxSelected>>", self._on_printer_selected)

        for var in (
            self.drug_var,
            self.purpose_var,
            self.diagnosis_var,
            self.patient_var,
            self.end_date_var,
            self.refill_date_var,
            self.storage_var,
            self.package_var,
            self.staff_var,
            self.note_var,
        ):
            var.trace_add("write", lambda *a: self._schedule_preview())

    def _build_preview_and_history(self, parent):
        # Koyu vurgu kartı: beyaz etiket önizlemesi koyu zeminde öne çıkar
        preview_card = ttk.LabelFrame(parent, text=" 👁️ Canlı Etiket Önizleme ", padding=10, style="Dark.TLabelframe")
        preview_card.pack(fill="both", expand=False)

        self.sticker_frame = tk.Frame(preview_card, bg="#ffffff", highlightthickness=0)
        self.sticker_frame.pack(fill="both", expand=True, padx=2, pady=2)

        self.preview_text = tk.Text(
            self.sticker_frame,
            width=40,
            height=13,
            wrap="word",
            bg="#ffffff",
            fg=theme.TEXT_PRIMARY,
            relief="flat",
            highlightthickness=0,
            padx=8,
            pady=6,
        )
        self.preview_text.pack(fill="both", expand=True)
        self._configure_preview_tags(self.preview_text)

        preview_btn_bar = ttk.Frame(preview_card, style="DarkCard.TFrame")
        preview_btn_bar.pack(fill="x", pady=(6, 0))
        ttk.Button(preview_btn_bar, text="🔍 Büyüt", style="OnDark.TButton", command=self._open_zoom_preview).pack(side="right")
        ttk.Label(preview_btn_bar, text="Yazdırmadan önce kontrol edin", style="OnDark.TLabel").pack(side="left")

        history_card = ttk.LabelFrame(parent, text=" 🕒 Son Yazdırılanlar ", padding=6)
        history_card.pack(fill="both", expand=True, pady=(6, 0))

        # Geçmişte arama: hasta ya da ilaç adı
        search_row = ttk.Frame(history_card, style="Card.TFrame")
        search_row.pack(fill="x", pady=(0, 4))
        ttk.Label(search_row, text="🔎", style="Card.TLabel").pack(side="left")
        self.history_search_var = tk.StringVar()
        self.history_search_entry = ttk.Entry(search_row, textvariable=self.history_search_var)
        self.history_search_entry.pack(side="left", fill="x", expand=True, padx=(4, 0))
        self.history_search_var.trace_add("write", lambda *a: self._apply_history_filter())

        columns = ("time", "patient", "drug")
        self.history_tree = ttk.Treeview(history_card, columns=columns, show="headings", height=8)
        self.history_tree.heading("time", text="Saat")
        self.history_tree.heading("patient", text="Hasta")
        self.history_tree.heading("drug", text="İlaç")
        self.history_tree.column("time", width=86, stretch=False)
        self.history_tree.column("patient", width=110)
        self.history_tree.column("drug", width=160)
        self.history_tree.bind("<Double-Button-1>", self._on_history_double_click)

        # Düğme satırı önce (alta) yerleşir: liste ne kadar uzun olursa olsun görünür kalır
        hist_btn_bar = ttk.Frame(history_card, style="Card.TFrame")
        hist_btn_bar.pack(fill="x", pady=(4, 0), side="bottom")
        self.history_tree.pack(fill="both", expand=True)
        ttk.Button(hist_btn_bar, text="🔁 Tekrar Yazdır", style="Primary.TButton", command=self._reprint_selected_history).pack(side="left")
        ttk.Label(
            hist_btn_bar,
            text="💡 Çift tıkla yükle",
            style="Muted.TLabel",
        ).pack(side="right")
        self.history_count_label = ttk.Label(hist_btn_bar, text="", style="Muted.TLabel")
        self.history_count_label.pack(side="right", padx=(0, 8))
        # Kısa ekranda (1366x768 dizüstü) sabit 13 satırlık önizleme bütün yeri alıyor, "Son Yazdırılanlar"
        # listesinde tek satır bile görünmüyordu: önizleme yüksekliği sağ sütunun boyuna göre ayarlanır
        self._preview_column = parent
        parent.bind("<Configure>", self._fit_preview_height, add="+")

    PREVIEW_MAX_LINES = 13
    PREVIEW_MIN_LINES = 5
    HISTORY_MIN_PX = 230  # arama + başlık + ~4 satır + düğmeler

    def _fit_preview_height(self, event=None):
        try:
            column_h = self._preview_column.winfo_height()
            line_px = max(12, tkfont.Font(font=self.preview_text.cget("font")).metrics("linespace"))
        except (tk.TclError, AttributeError):
            return
        if column_h < 50:
            return
        chrome_px = 110  # önizleme kartının başlığı, kenar boşlukları ve düğme satırı
        lines = (column_h - self.HISTORY_MIN_PX - chrome_px) // line_px
        lines = max(self.PREVIEW_MIN_LINES, min(self.PREVIEW_MAX_LINES, lines))
        if int(self.preview_text.cget("height")) != lines:
            self.preview_text.configure(height=lines)

    def _configure_preview_tags(self, widget):
        widget.tag_configure("banner", background=theme.LABEL_PAPER["banner"], foreground=theme.LABEL_PAPER["banner_text"], justify="center", font=(theme.FONT_FAMILY, 8, "bold"), spacing1=2, spacing3=2)
        widget.tag_configure("drug_header", font=(theme.FONT_FAMILY, 10, "bold"), foreground="#0e0e0d")
        widget.tag_configure("small_date", font=(theme.FONT_FAMILY, 8), foreground="#52564a")
        widget.tag_configure("patient_info", font=(theme.FONT_FAMILY, 8, "bold"), foreground="#0e0e0d")
        widget.tag_configure("warning", font=(theme.FONT_FAMILY, 8, "bold"), foreground="#9d3814")
        widget.tag_configure("warning_badge", background="#fee2e2", foreground="#991b1b", font=(theme.FONT_FAMILY, 8, "bold"), justify="center", spacing1=2, spacing3=2)
        widget.tag_configure("normal", font=(theme.FONT_FAMILY, 8), foreground="#31332c")
        widget.tag_configure("instructions_bold", font=(theme.FONT_FAMILY, 10, "bold"), justify="center", foreground="#0e0e0d", spacing1=3, spacing3=3)
        widget.tag_configure("dose_grid", font=("Cascadia Mono", 8, "bold"), justify="center", background="#f2f3ec", foreground="#0e0e0d", spacing1=2, spacing3=2)
        widget.tag_configure("refill_badge", background="#eef7cf", foreground="#355900", font=(theme.FONT_FAMILY, 8, "bold"), justify="center", spacing1=2, spacing3=2)
        widget.tag_configure("barcode_sim", font=("Courier New", 9, "bold"), justify="center", foreground="#0e0e0d")
        widget.tag_configure("barcode_code", font=("Courier New", 7), justify="center", foreground="#64685a")
        widget.tag_configure("footer_banner", background=theme.LABEL_PAPER["banner"], foreground=theme.LABEL_PAPER["banner_text"], justify="center", font=(theme.FONT_FAMILY, 8, "bold"), spacing1=2, spacing3=2)

    # ------------------------------------------------------------------
    # Etkileşim ve Olaylar
    # ------------------------------------------------------------------
    def _on_mode_change(self):
        if self.batch_mode.get():
            self.batch_frame.pack(fill="both", pady=(0, 8))
            self.print_btn.config(text="🖨️  Toplu Yazdır (F12)")
        else:
            self.batch_frame.pack_forget()
            self.print_btn.config(text="🖨️  Yazdır (F12)")

    def _clear_form(self):
        """Formdaki tüm girdi alanlarını sıfırlar."""
        # Yanlışlıkla temizlenen form Ctrl+Shift+Z ile geri gelir
        snapshot = self._form_snapshot()
        if not ui_extras.snapshot_is_empty(snapshot):
            self._last_cleared = snapshot
        self._cancel_draft_restore()
        self._draft_restore_checked = True
        self._pending_draft = None
        ui_extras.clear_draft()
        if hasattr(self, "draft_banner"):
            self.draft_banner.pack_forget()
        self.barcode_var.set("")
        self.patient_var.set("")
        self.drug_var.set("")
        self.package_var.set("")
        self.purpose_var.set("")
        self.diagnosis_var.set("")
        self.note_var.set("")
        self.end_date_var.set("")
        self.refill_date_var.set("")
        self.copies_var.set(1)
        self._talimat_cevirisi = None
        self.instructions_text.delete("1.0", "end")
        self.detail_text.delete("1.0", "end")
        self.storage_var.set("")

        # Doz zamanı ve açlık/tokluk sıfırlama
        for k in self.dose_times:
            self.dose_times[k] = False
            if k in self.dose_time_buttons:
                self.dose_time_buttons[k].configure(style="TimeChip.TButton")
        self.food_status.set("tok")
        for k, btn in self.food_buttons.items():
            btn.configure(style="ActiveTimeChip.TButton" if k == "tok" else "TimeChip.TButton")

        # Uyarı çipleri sıfırlama
        self.active_warning_tags.clear()
        for btn in self.warning_chip_buttons.values():
            btn.configure(style="WarningChip.TButton")

        if self.pediatric_mode.get():
            self._toggle_pediatric_mode()
        else:
            self._refresh_instruction_buttons(data.DEFAULT_FORM)

        self.print_barcode_var.set(False)
        self.lot_var.set("")
        self.skt_var.set("")
        if hasattr(self, "safety_banner_frame") and self.safety_banner_frame:
            self.safety_banner_frame.pack_forget()

        self._cancel_drug_search()
        self._restore_drug_choices()
        self._refresh_preview()
        self._barcode_entry.focus_set()
        self._show_status("Form temizlendi, yeni etiket için hazır." + (" (Geri al: Ctrl+Shift+Z)" if self._last_cleared else ""))

    def _on_patient_selected(self, event=None):
        """Kayıtlı hastalar combobox'ından bir hasta seçildiğinde geçmiş notları yükler."""
        name = self.patient_var.get().strip()
        if not name:
            return
        entries = history.get_patient_last_entries(name, limit=1)
        if entries:
            last = entries[0]
            if last.get("patient_note") and not self.note_var.get().strip():
                self.note_var.set(last["patient_note"])
        self._refresh_preview()

    def _update_safety_warnings(self):
        """Reçetedeki veya formdaki ilaçlar arasındaki klinik etkileşim, doz aşımı ve geriatrik riskleri kontrol eder."""
        if not hasattr(self, "safety_banner_frame") or self.safety_banner_frame is None:
            return

        current_drug = self.drug_var.get().strip()
        batch_drugs = [e.drug_name for e in self.batch_entries] if self.batch_entries else []

        all_warnings = []
        if current_drug and batch_drugs:
            all_warnings.extend(data.check_drug_safety_warnings(current_drug, batch_drugs))

        if len(batch_drugs) >= 2:
            # Her çift bir kez: aynı sorun ters sırayla ikinci kez yazılmaz
            for w in data.batch_safety_warnings(batch_drugs):
                if w not in all_warnings:
                    all_warnings.append(w)

        # Etkileşim, doz aşımı ve yaşlı hasta notları: yinelenenler atılır, en ağır uyarı başta.
        instr = self.instructions_text.get("1.0", "end").strip() if current_drug else ""
        warnings = clinical.collect_warnings(current_drug, batch_drugs, instr, all_warnings)
        msg = clinical.banner_text(warnings)

        if msg:
            # Her tuşta değil, yalnızca uyarı değiştiğinde sesle haber ver.
            if msg != getattr(self, "_last_safety_text", ""):
                _beep_warning()
            self.safety_banner_label.config(text=msg)
            if hasattr(self, "form_card") and self.form_card:
                self.safety_banner_frame.pack(fill="x", pady=(0, 6), before=self.form_card)
        else:
            self.safety_banner_frame.pack_forget()
        self._last_safety_text = msg

    def _on_print_patient_schedule(self):
        """Reçetedeki tüm ilaçlar için 'Hasta İlaç Kullanım Çizelgesi (A4)' oluşturur ve açar."""
        self._flush_pending_preview()
        entries = self._entries_to_print()
        if not entries:
            messagebox.showwarning("Eksik Bilgi", "Lütfen önce bir veya birden fazla ilaç girin veya toplu listeye ekleyin.")
            return

        resolved_patient, conflict_warning = _resolve_schedule_patient(entries)
        if conflict_warning is not None:
            messagebox.showwarning("Farklı Hastalar Karışamaz", conflict_warning)
            return

        form_patient = _clean_patient_name(self.patient_var.get()) if hasattr(self, "patient_var") and self.patient_var is not None else ""
        patient = resolved_patient or form_patient
        pharmacy_name = self.active_profile.get("name", "Eczanem")
        phone = self.active_profile.get("phone", "")

        tmp_path = None

        def _cleanup_tmp():
            if tmp_path:
                try:
                    os.unlink(tmp_path)
                except OSError:
                    pass

        try:
            tmp = tempfile.NamedTemporaryFile(suffix=".pdf", delete=False)
            try:
                tmp_path = tmp.name
            finally:
                tmp.close()

            from .label_pdf import build_patient_schedule_pdf
            build_patient_schedule_pdf(patient, pharmacy_name, phone, entries, tmp_path)
        except Exception as e:
            _cleanup_tmp()
            messagebox.showerror("Hata", f"Çizelge oluşturulamadı: {e}")
            return

        try:
            os.startfile(tmp_path)
        except Exception as e:
            _cleanup_tmp()
            messagebox.showerror("Hata", f"PDF açılamadı: {e}")
            return

        _beep_success()
        self._show_status("✓ Hasta İlaç Kullanım Çizelgesi (A4) açıldı.")

    def _open_dashboard(self):
        """Özet performans ve analitik dashboard penceresini açar."""
        from .dashboard import open_dashboard_dialog
        open_dashboard_dialog(self)

    def _show_shortcut_help(self):
        """POS ve tezgâh klavye kısayolları kılavuzu modal penceresi."""
        top = tk.Toplevel(self)
        top.title("⌨️ Hızlı POS & Klavye Kısayolları")
        top.geometry("620x560")
        top.minsize(500, 380)
        top.configure(bg=theme.BG_CARD)

        card = ttk.Frame(top, style="Card.TFrame", padding=16)
        card.pack(fill="both", expand=True)

        ttk.Label(card, text="⌨️ Eczane POS & Klavye Kısayolları", font=(theme.FONT_FAMILY, 12, "bold"), foreground=theme.PRIMARY).pack(anchor="w", pady=(0, 8))

        cols = ("key", "action", "scope")
        tree = ttk.Treeview(card, columns=cols, show="headings", height=12)
        for c, h, w in zip(cols, ("Kısayol Tuşu", "Eylem / Fonksiyon", "Kullanım"), (110, 260, 130)):
            tree.heading(c, text=h)
            tree.column(c, width=w)

        shortcuts = [
            ("F1", "Klavye Kısayolları Kılavuzu", "Yardım"),
            ("F2", "Barkod / Karekod Alanına Odaklan", "Hızlı Okuma"),
            ("F3", "İlaç Arama Alanına Odaklan", "Arama"),
            ("F4", "Hasta Adı Alanına Odaklan", "Hasta Girişi"),
            ("F5", "Önizleme ve Ekranı Yenile", "Önizleme"),
            ("F6", "Hızlı Doz Döngüsü (1x1, 2x1, 3x1, 4x1)", "Doz Seçimi"),
            ("F7", "Aç / Tok Durumu Değiştir", "Yemek Durumu"),
            ("F8", "Hasta İlaç Kullanım Çizelgesi (A4)", "Raporlama"),
            ("F9", "İlaç Teslim Fişi Bas", "80 mm termal fiş"),
            ("F10 / Ctrl+Enter", "Reçete Listesine Ekle", "Toplu Mod"),
            ("F11 / Ctrl+D", "Dashboard / Özet Gösterge Paneli", "Analiz"),
            ("F12 / Ctrl+P", "Etiketi Yazıcıya Gönder", "Yazdırma"),
            ("Ctrl+S", "Etiketi PDF Olarak Kaydet", "Dışa Aktarma"),
            ("Esc / Ctrl+N", "Formu Temizle ve Sıfırla", "Form İptal"),
            ("Ctrl+M", "Medula Reçetesini Panodan Aktar & Yazdır", "Medula Hızlı Aktarım"),
            ("Alt + Yukarı / Aşağı", "Reçete Listesi Satırını Sırala", "Toplu Mod"),
            ("Ctrl+K", "Komut Ara (tüm işlemler tek yerden)", "Hızlı Erişim"),
            ("Ctrl+L", "Son Basılan Etiketi Tekrar Yazdır", "Yazdırma"),
            ("Ctrl+Shift+Z", "Temizlenen Formu Geri Getir", "Geri Al"),
            ("Alt+Enter", "Tam Ekran Aç / Kapat", "Görünüm"),
            ("Ctrl+R", "İlaç Rehberi (bilgi, rapor, majistral, hesap)", "Rehber"),
        ]
        for key, act, scope in shortcuts:
            tree.insert("", "end", values=(key, act, scope))
        tree.pack(fill="both", expand=True)

        ttk.Button(card, text="Kapat", style="Primary.TButton", command=top.destroy).pack(pady=(10, 0))

    def _cycle_quick_dose(self):
        """F6: Doz çarpanını döngüsel olarak sıradaki seçeneğe geçirir."""
        multipliers = ["1x1", "2x1", "3x1", "4x1"]
        cur = getattr(self, "_last_dose_cycle", "1x1")
        try:
            nxt = multipliers[(multipliers.index(cur) + 1) % len(multipliers)]
        except Exception:
            nxt = "1x1"
        self._last_dose_cycle = nxt
        self._set_quick_dose_multiplier(nxt)
        show_toast(self, f"Doz ayarlandı: {nxt}", level="info", duration_ms=1600)

    def _toggle_quick_food(self):
        """F7: Açlık / tokluk durumunu hızlıca değiştirir."""
        new_val = "ac" if self.food_status.get() == "tok" else "tok"
        self._set_food_status(new_val)
        txt = "Aç karnına" if new_val == "ac" else "Tok karnına"
        show_toast(self, f"Yemek durumu: {txt}", level="info", duration_ms=1600)

    def _on_print_receipt(self):
        """F9: 80 mm ilaç teslim fişi üretir. Program fiyat tutmadığı için tutar yazılmaz."""
        self._flush_pending_preview()
        items = []
        if self.batch_mode.get() and self.batch_entries:
            for e in self.batch_entries:
                items.append({
                    "name": e.drug_name,
                    "instructions": e.instructions,
                    "quantity": getattr(e, "copies", 1),
                })
        else:
            drug = self.drug_var.get().strip() or "İlaç"
            instr = self.instructions_text.get("1.0", "end").strip()
            items.append({
                "name": drug,
                "instructions": instr,
                "quantity": 1,
            })

        patient = self.patient_var.get().strip() if hasattr(self, "patient_var") else ""
        staff_name = self.active_profile.get("name") or "Eczacı"

        tmp_fd, tmp_path = tempfile.mkstemp(suffix="_teslim_fisi.pdf")
        os.close(tmp_fd)

        try:
            from . import receipt_pdf

            receipt_pdf.build_receipt_pdf(
                filename=tmp_path,
                profile=self.active_profile,
                items=items,
                patient_name=patient,
                staff_name=staff_name,
                format_type="thermal_80",
            )
            _beep_success()
            show_toast(self, "🧾 Teslim fişi hazırlandı.", level="success")
            self._show_status("✓ Teslim fişi oluşturuldu.")
            try:
                os.startfile(tmp_path)
            except Exception:
                import subprocess
                subprocess.Popen(["xdg-open", tmp_path])
        except Exception as e:
            _beep_warning()
            show_toast(self, f"Fiş oluşturulamadı: {e}", level="error")

    def _reorder_batch_item(self, direction: int):
        """Alt+Up / Alt+Down: Seçili reçete satırını yukarı veya aşağı taşır."""
        if not self.batch_mode.get() or not hasattr(self, "batch_tree"):
            return
        sel = self.batch_tree.selection()
        if not sel:
            return
        iid = sel[0]
        idx = self.batch_tree.index(iid)
        new_idx = idx + direction
        if 0 <= new_idx < len(self.batch_entries):
            self.batch_entries[idx], self.batch_entries[new_idx] = self.batch_entries[new_idx], self.batch_entries[idx]
            self.batch_tree.delete(*self.batch_tree.get_children())
            for i, entry in enumerate(self.batch_entries):
                row_id = str(entry.id if hasattr(entry, "id") else i)
                self.batch_tree.insert("", "end", iid=row_id, values=(entry.drug_name, entry.instructions, getattr(entry, "copies", 1)))
            kids = self.batch_tree.get_children()
            if 0 <= new_idx < len(kids):
                self.batch_tree.selection_set(kids[new_idx])
            show_toast(self, f"İlaç sırası taşındı (#{new_idx + 1})", level="info", duration_ms=1200)

    def _on_language_selected(self, event=None):
        """Çoklu dil seçiciden dil seçildiğinde talimatı otomatik tercüme eder."""
        val = self.header_lang_var.get()
        mapping = {
            "🇹🇷 Türkçe": "tr",
            "🇬🇧 English": "en",
            "🇸🇾 العربية": "ar",
            "🇩🇪 Deutsch": "de",
            "🇷🇺 Русский": "ru",
        }
        code = mapping.get(val, "tr")
        self._translate_instructions(code)

    def _translate_instructions(self, lang_code: str):
        """Kullanım talimatını seçilen yabancı dile çevirir."""
        cur = self.instructions_text.get("1.0", "end-1c")
        if not cur.strip():
            self._talimat_cevirisi = None
            return
        onceki = getattr(self, "_talimat_cevirisi", None)
        if lang_code == "tr" and (not onceki or cur != onceki[1]):
            self._talimat_cevirisi = None
            return
        kaynak = onceki[0] if onceki and cur == onceki[1] else cur
        translated = kaynak if lang_code == "tr" else translator.translate_instruction(kaynak.strip(), target_lang=lang_code)
        self._talimat_cevirisi = None if lang_code == "tr" else (kaynak, translated)
        self.instructions_text.delete("1.0", "end")
        self.instructions_text.insert("1.0", translated)
        self._refresh_preview()
        show_toast(self, f"Talimat çevrildi: {lang_code.upper()}", level="info")

    def _open_counseling_dialog(self):
        """Hastaya WhatsApp veya SMS ile ilaç bilgilendirme metni hazırlama penceresi."""
        top = tk.Toplevel(self)
        top.title("💬 Hasta Bilgilendirme & WhatsApp / SMS")
        top.geometry("580x460")
        top.configure(bg=theme.BG_CARD)

        card = ttk.Frame(top, style="Card.TFrame", padding=14)
        card.pack(fill="both", expand=True)

        ttk.Label(card, text="💬 Hasta Danışmanlık ve Bilgilendirme Metni", font=(theme.FONT_FAMILY, 11, "bold"), foreground=theme.PRIMARY).pack(anchor="w", pady=(0, 6))

        items = []
        if self.batch_mode.get() and self.batch_entries:
            for e in self.batch_entries:
                items.append({
                    "name": e.drug_name,
                    "instructions": e.instructions,
                    "refill_date": getattr(e, "refill_date", ""),
                })
        else:
            items.append({
                "name": self.drug_var.get().strip() or "İlaç",
                "instructions": self.instructions_text.get("1.0", "end").strip(),
                "refill_date": self.refill_date_var.get().strip(),
            })

        patient = self.patient_var.get().strip() if hasattr(self, "patient_var") else ""
        pharmacy_name = self.active_profile.get("name") or "Eczanem"
        pharmacy_phone = self.active_profile.get("phone") or ""

        wa_text = counseling_msg.generate_patient_whatsapp_summary(
            patient_name=patient,
            pharmacy_name=pharmacy_name,
            pharmacy_phone=pharmacy_phone,
            items=items,
        )

        txt_box = tk.Text(card, font=(theme.FONT_FAMILY, 9), height=14, wrap="word", bg=theme.BG_CARD, fg=theme.TEXT_PRIMARY)
        txt_box.pack(fill="both", expand=True, pady=6)
        txt_box.insert("1.0", wa_text)

        def copy_to_clipboard():
            self.clipboard_clear()
            self.clipboard_append(txt_box.get("1.0", "end").strip())
            show_toast(top, "Metin panoya kopyalandı!", level="success")

        btn_box = ttk.Frame(card)
        btn_box.pack(fill="x", pady=(6, 0))
        ttk.Button(btn_box, text="📋 Panoya Kopyala", style="Primary.TButton", command=copy_to_clipboard).pack(side="left")
        ttk.Button(btn_box, text="Kapat", command=top.destroy).pack(side="right")

    def _open_cargo_label(self):
        """Kargo gönderi etiketi penceresini açar (alıcı adı formdaki hastadan gelir)."""
        from . import cargo_ui
        cargo_ui.open_cargo_dialog(self, self.active_profile, alici_adi=self.patient_var.get().strip())

    def _on_z_report(self):
        """Gün sonu özetini oluşturur ve açar (yazarkasa Z raporu değildir)."""
        import tempfile
        tmp_fd, tmp_path = tempfile.mkstemp(suffix="_gun_sonu.pdf")
        os.close(tmp_fd)
        try:
            from . import z_report

            z_report.build_z_report_pdf(tmp_path, self.active_profile)
            _beep_success()
            show_toast(self, "📑 Gün sonu özeti hazırlandı.", level="success")
            try:
                os.startfile(tmp_path)
            except Exception:
                import subprocess
                subprocess.Popen(["xdg-open", tmp_path])
        except Exception as e:
            messagebox.showerror("Hata", f"Gün sonu özeti oluşturulamadı: {e}")

    def _toggle_preview_zoom(self):
        """Önizleme metin boyutunu döngüsel olarak büyütüp küçültür."""
        scales = [10, 13, 16]
        cur = getattr(self, "_preview_zoom_font_size", 10)
        nxt = scales[(scales.index(cur) + 1) % len(scales)] if cur in scales else 10
        self._preview_zoom_font_size = nxt
        self.preview_text.configure(font=(theme.FONT_FAMILY, nxt))
        show_toast(self, f"Önizleme boyutu: {nxt} pt", level="info", duration_ms=1200)

    def _on_theme_selected(self, event=None):
        key = theme.theme_key_for_label(self.theme_var.get())
        self._switch_theme(key)

    def _switch_theme(self, theme_key: str):
        self._apply_profile_theme(theme_key)
        self._refresh_preview()
        if self.active_profile and self.active_profile.get("id"):
            self.active_profile["theme"] = theme_key
            profiles.update_profile(self.active_profile["id"], theme=theme_key)
        self._show_status(f"✓ Arayüz teması değiştirildi: {self.theme_var.get()}")

    def _apply_profile_theme(self, theme_key: str):
        self.theme_colors = theme.apply_theme(self, theme_key)
        self.configure(bg=self.theme_colors["bg_app"])
        self._reapply_native_widget_themes()
        self._configure_preview_tags(self.preview_text)

    def _on_printer_selected(self, event=None):
        val = self.selected_printer_var.get()
        printer_to_save = None if val == "(Varsayılan Yazıcı)" else val
        if self.active_profile and self.active_profile.get("id"):
            self.active_profile["default_printer"] = printer_to_save
            profiles.update_profile(self.active_profile["id"], default_printer=printer_to_save)
        self._show_status(f"✓ Tercih edilen yazıcı kaydedildi: {val}")

    def _reapply_native_widget_themes(self):
        bg_card = self.theme_colors["bg_card"]
        text_primary = self.theme_colors["text_primary"]
        text_sec = self.theme_colors["text_secondary"]
        border = self.theme_colors["border"]
        for txt in (self.instructions_text, self.detail_text):
            txt.configure(bg=bg_card, fg=text_primary, insertbackground=text_primary)
        if hasattr(self, "sticker_frame"):
            self.sticker_frame.configure(highlightbackground=border)
        if hasattr(self, "_form_canvas"):
            self._form_canvas.configure(bg=self.theme_colors.get("bg_app", bg_card))

    def _toggle_pediatric_mode(self):
        is_pediatric = not self.pediatric_mode.get()
        self.pediatric_mode.set(is_pediatric)
        if is_pediatric:
            self.pediatric_btn.configure(text="👶 Pediatrik [AÇIK]")
            self._show_status("👶 Pediatrik Mod aktif: Şurup ve damla ölçekleri yüklendi.")
            self._refresh_pediatric_instruction_buttons()
        else:
            self.pediatric_btn.configure(text="👶 Pediatrik Mod")
            self._show_status("Standart ilaç talimat modu etkin.")
            drug_rec = self._current_drug_record()
            form = drug_rec.get("form", "tablet") if drug_rec else "tablet"
            self._refresh_instruction_buttons(form)

    def _refresh_pediatric_instruction_buttons(self):
        self._instr_buttons_key = None
        for child in self.instr_buttons_frame.winfo_children():
            child.destroy()
        self.instr_buttons_frame.config(text=" 👶 Pediatrik Hızlı Doz Ölçekleri (Şurup / Damla / Süspansiyon) ")
        for i, tmpl in enumerate(data.PEDIATRIC_TEMPLATES):
            btn = ttk.Button(
                self.instr_buttons_frame,
                text=tmpl,
                style="Pediatric.TButton",
                command=lambda t=tmpl: self._append_instruction(t),
            )
            btn.grid(row=i // 2, column=i % 2, sticky="we", padx=3, pady=2)
        self.instr_buttons_frame.columnconfigure(0, weight=1)
        self.instr_buttons_frame.columnconfigure(1, weight=1)

    def _auto_calc_refill_date(self):
        pkg = self.package_var.get().strip()
        instr = self.instructions_text.get("1.0", "end").strip()
        if not pkg:
            messagebox.showinfo("Bilgi", "Lütfen ambalaj bilgisini girin (ör. '30 Tablet' veya '60 Kapsül').")
            return
        refill = data.calculate_refill_date(pkg, instr)
        if refill:
            self.refill_date_var.set(refill)
            self._refresh_preview()
            self._show_status(f"✓ SGK Kutu bitiş ve tekrar temin tarihi hesaplandı: {refill}")
        else:
            messagebox.showwarning("Hesaplama Uyarısı", "Ambalaj ve talimat metninden tablet sayısı ve günlük doz çıkarılamadı.\nÖrnek: '30 Tablet' ve '2x1'")

    def _insert_food_interaction(self, hint: str):
        current = self.detail_text.get("1.0", "end").strip()
        if hint in current:
            return
        new_val = f"{current} {hint}".strip()
        self.detail_text.delete("1.0", "end")
        self.detail_text.insert("1.0", new_val)
        self._refresh_preview()
        self._show_status(f"✓ Besin uyarısı eklendi: {hint}")

    def _toggle_dose_time(self, time_key: str):
        self.dose_times[time_key] = not self.dose_times[time_key]
        is_active = self.dose_times[time_key]
        if time_key in self.dose_time_buttons:
            self.dose_time_buttons[time_key].configure(
                style="ActiveTimeChip.TButton" if is_active else "TimeChip.TButton"
            )
        self._rebuild_instruction_from_matrix()

    def _set_food_status(self, status: str):
        self.food_status.set(status)
        for k, btn in self.food_buttons.items():
            btn.configure(style="ActiveTimeChip.TButton" if k == status else "TimeChip.TButton")
        self._rebuild_instruction_from_matrix()

    def _set_quick_dose_multiplier(self, multiplier: str):
        mapping = {
            "1x1": {"sabah": True, "ogle": False, "aksam": False, "gece": False},
            "2x1": {"sabah": True, "ogle": False, "aksam": True, "gece": False},
            "3x1": {"sabah": True, "ogle": True, "aksam": True, "gece": False},
            "4x1": {"sabah": True, "ogle": True, "aksam": True, "gece": True},
        }
        if multiplier in mapping:
            pattern = mapping[multiplier]
            for k, val in pattern.items():
                self.dose_times[k] = val
                if k in self.dose_time_buttons:
                    self.dose_time_buttons[k].configure(
                        style="ActiveTimeChip.TButton" if val else "TimeChip.TButton"
                    )
        self._rebuild_instruction_from_matrix(dose_prefix=f"Günde {multiplier}")

    def _rebuild_instruction_from_matrix(self, dose_prefix: Optional[str] = None):
        active_times = [k for k in ("sabah", "ogle", "aksam", "gece") if self.dose_times.get(k)]
        time_names = {
            "sabah": "Sabah",
            "ogle": "Öğle",
            "aksam": "Akşam",
            "gece": "Gece",
        }
        active_labels = [time_names[k] for k in active_times]

        food_labels = {
            "tok": "Tok karnına",
            "ac": "Aç karnına",
            "yemek_arasi": "Yemek aralarında",
        }
        food_str = food_labels.get(self.food_status.get(), "Tok karnına")

        if dose_prefix is None:
            count = len(active_times)
            if count > 0:
                dose_prefix = f"Günde {count}x1"
            else:
                dose_prefix = "Günde 1x1"

        if active_labels:
            times_str = "-".join(active_labels)
            instruction = f"{dose_prefix} ({times_str}) {food_str} alınız."
        else:
            instruction = f"{dose_prefix} {food_str} alınız."

        self.instructions_text.delete("1.0", "end")
        self.instructions_text.insert("1.0", instruction)
        pkg = self.package_var.get().strip()
        if pkg and self.print_refill_var.get():
            refill = data.calculate_refill_date(pkg, instruction)
            if refill:
                self.refill_date_var.set(refill)
        self._refresh_preview()

    def _toggle_warning_chip(self, tag_key: str):
        if tag_key in self.active_warning_tags:
            self.active_warning_tags.remove(tag_key)
            if tag_key in self.warning_chip_buttons:
                self.warning_chip_buttons[tag_key].configure(style="WarningChip.TButton")
        else:
            self.active_warning_tags.add(tag_key)
            if tag_key in self.warning_chip_buttons:
                self.warning_chip_buttons[tag_key].configure(style="ActiveWarningChip.TButton")
        self._refresh_preview()

    def _apply_majistral_mode(self):
        """Majistral (eczane yapımı) reçeteler için otomatik hazır alanları uygular."""
        if not self.drug_var.get().strip():
            self.drug_var.set("Majistral Formül / Yapma İlaç")
        if not self.package_var.get().strip():
            self.package_var.set("Şişe / Kutu")
        self.purpose_var.set("HARİCEN KULLANILIR - DOKTOR ÖNERİSİYLE")
        self.instructions_text.delete("1.0", "end")
        self.instructions_text.insert("1.0", "Günde 2x1 İlgili bölgeye haricen sürünüz.")
        self.storage_var.set("Serin ve ışıktan uzak yerde saklayınız")
        self.detail_text.delete("1.0", "end")
        self.detail_text.insert("1.0", "Eczanemizde hekim reçetesine uygun olarak taze hazırlanmıştır. Göze temas ettirmeyiniz.")

        target_date = _dt.date.today() + _dt.timedelta(days=30)
        self.end_date_var.set(target_date.strftime("%d.%m.%Y"))

        for tag in ("Çalkalayınız", "Işıktan Koruyunuz"):
            self.active_warning_tags.add(tag)
            if tag in self.warning_chip_buttons:
                self.warning_chip_buttons[tag].configure(style="ActiveWarningChip.TButton")

        self._refresh_preview()
        self._show_status("✓ Majistral (Yapma İlaç) modu uygulandı.")

    def _print_test_label(self):
        """Yazıcı kalibrasyonu ve hizalaması için tek tuşla test etiketi basar."""
        test_entry = LabelEntry(
            drug_name="TEST İLACI 500 MG",
            package_info="20 Tablet",
            kullanim_amaci_tani="YAZICI KALİBRASYON TESTİ",
            instructions="GÜNDE 2X1 TOK KARNINA (SABAH-AKŞAM)",
            detail_note="Bu bir test etiketidir. Yazıcı hizanızı, Türkçe karakterleri (ğ, ş, ı) ve baskı kalitesini kontrol ediniz.",
            storage_note="25°C altı oda sıcaklığında saklayınız",
            patient_name="TEST HASTASI",
            patient_note="Alerji Yok",
            end_date=_dt.date.today().strftime("%d.%m.%Y"),
            staff_name=self.staff_var.get().strip() or "Test",
            copies=1,
            warning_tags=["Çalkalayınız", "Bol Su İle"],
            print_barcode=True,
            barcode_value="8699500000001",
        )
        def _cleanup_temp(path: Optional[str]):
            if not path:
                return
            try:
                os.unlink(path)
            except OSError:
                pass

        tmp_path = None
        try:
            with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as tmp:
                tmp_path = tmp.name
            build_label_pdf(self.active_profile, [test_entry], tmp_path)
        except Exception as exc:
            _cleanup_temp(tmp_path)
            messagebox.showerror("Test Baskısı Hatası", f"Test etiketi PDF'i oluşturulamadı:\n{exc}")
            return

        target_printer = None
        if hasattr(self, "selected_printer_var") and self.selected_printer_var.get() != "(Varsayılan Yazıcı)":
            target_printer = self.selected_printer_var.get().strip()
        try:
            success, error = print_pdf(tmp_path, printer_name=target_printer)
        except Exception as exc:
            _cleanup_temp(tmp_path)
            messagebox.showerror("Test Baskısı Hatası", f"Test etiketi yazdırılamadı:\n{exc}")
            return
        if not success:
            open_anyway = messagebox.askyesno(
                "Test Baskısı Uyarısı",
                f"Test etiketi doğrudan yazıcıya gönderilemedi ({error}).\n\n"
                "Oluşturulan test PDF dosyasını görüntüleyicide açmak ister misiniz?",
            )
            if open_anyway:
                try:
                    os.startfile(tmp_path)
                except Exception as e:
                    _cleanup_temp(tmp_path)
                    messagebox.showerror("Hata", f"PDF açılamadı: {e}")
            else:
                _cleanup_temp(tmp_path)
            return
        self._show_status("✓ Test etiketi başarıyla yazıcıya gönderildi.")

    def _on_header_template_selected(self, event=None):
        """Header üstündeki etiket boyutu combobox'ından boyut değiştirildiğinde profili günceller."""
        sel_display = self.header_template_var.get()
        tpl_key = next((k for k, v in profiles.LABEL_TEMPLATES.items() if v == sel_display), "thermal_50x30")
        self.active_profile["label_template"] = tpl_key
        profiles.update_profile(self.active_profile["id"], label_template=tpl_key)
        self._show_status(f"✓ Etiket boyutu değiştirildi: {sel_display}")
        self._refresh_preview()

    def _current_drug_barcode(self) -> Optional[str]:
        raw = self.barcode_var.get().strip()
        if raw:
            return data.extract_gtin_from_karekod(raw)
        drug = self._current_drug_record()
        if drug and drug.get("barcode"):
            return drug.get("barcode")
        return None


    def _clear_batch(self):
        self.batch_entries.clear()
        self.batch_tree.delete(*self.batch_tree.get_children())
        self._update_safety_warnings()
        self._show_status("Toplu liste temizlendi.")

    _DRUG_SEARCH_IGNORED_KEYS = frozenset({
        "Up", "Down", "Left", "Right",
        "Return", "KP_Enter", "Escape",
        "Tab", "ISO_Left_Tab",
        "Shift_L", "Shift_R", "Control_L", "Control_R", "Alt_L", "Alt_R",
        "Home", "End", "Prior", "Next",
    })

    def _cancel_drug_search(self):
        """Bekleyen gecikmeli ilaç aramasını iptal eder."""
        if getattr(self, "_drug_search_after_id", None) is not None:
            try:
                self.after_cancel(self._drug_search_after_id)
            except tk.TclError:
                pass
            self._drug_search_after_id = None

    def _on_drug_typed(self, event=None):
        if event is not None and getattr(event, "keysym", "") in self._DRUG_SEARCH_IGNORED_KEYS:
            return
        self._cancel_drug_search()
        query = self.drug_var.get().strip()
        if len(query) < DRUG_SEARCH_MIN_CHARS:
            self._restore_drug_choices()
            return
        self._drug_search_after_id = self.after(DRUG_SEARCH_DEBOUNCE_MS, self._run_drug_search)

    def _restore_drug_choices(self):
        if self._drug_choices_filtered:
            self.drug_combo["values"] = [d["name"] for d in self.drug_list]
            self._drug_choices_filtered = False

    def _prepare_drug_dropdown(self):
        # Aşağı ok ya da fare listeyi açarken son aramayı hazırla.
        if self._drug_search_after_id is not None:
            self._cancel_drug_search()
            self._run_drug_search()

    def _run_drug_search(self):
        self._drug_search_after_id = None
        query = self.drug_var.get().strip()
        if len(query) < DRUG_SEARCH_MIN_CHARS:
            return
        matches = data.search_drugs(query, self.drug_list)
        self.drug_combo["values"] = [d["name"] for d in matches]
        self._drug_choices_filtered = True

    def _on_drug_enter_pressed(self, event=None):
        """İlaç combobox kutusunda Enter'a basıldığında ilk eşleşmeyi seçer."""
        self._cancel_drug_search()
        query = self.drug_var.get().strip()
        if not query:
            return
        matches = data.search_drugs(query, self.drug_list)
        if matches:
            self.drug_var.set(matches[0]["name"])
            self._on_drug_selected()
            self.instructions_text.focus_set()

    def _on_drug_focus_out(self, event=None):
        """İlaç combobox kutusundan çıkıldığında tam eşleşme varsa formu doldurur."""
        query = self.drug_var.get().strip()
        if query:
            drug = data.find_drug(query, self.drug_list)
            if drug:
                self._on_drug_selected()

    def _current_drug_record(self):
        return data.find_drug(self.drug_var.get(), self.drug_list)

    def _on_drug_selected(self, event=None):
        """İlaç seçildiğinde form alanlarını ilacın güncel bilgileriyle temiz bir şekilde doldurur."""
        self._cancel_drug_search()
        drug = self._current_drug_record()
        if not drug:
            query = self.drug_var.get().strip()
            matches = data.search_drugs(query, self.drug_list)
            if matches:
                drug = matches[0]
                self.drug_var.set(drug["name"])
            else:
                return

        # Seçilen ilacın güncel amacını koy (önceki ilacın amacını temizle)
        self.purpose_var.set(drug.get("kullanim_amaci") or "")

        # Seçilen ilacın prospektüsünü koy (önceki ilacın metnini sil)
        self.detail_text.delete("1.0", "end")
        if drug.get("kisa_prospektus"):
            self.detail_text.insert("1.0", drug["kisa_prospektus"])

        # Seçilen ilacın saklama koşulunu koy
        self.storage_var.set(drug.get("saklama_kosulu") or data.DEFAULT_SAKLAMA_KOSULU)

        form = drug.get("form", "tablet")
        self._refresh_instruction_buttons(form)

        # Eğer talimat boşsa veya başka bir formun genel standart şablonuysa, bu formun önerilen talimatını koy
        current_instr = self.instructions_text.get("1.0", "end").strip()
        all_default_templates = set()
        for t_list in data.INSTRUCTION_TEMPLATES_BY_FORM.values():
            all_default_templates.update(t_list)

        if not current_instr or current_instr in all_default_templates:
            templates = data.get_instruction_templates(form)
            if templates:
                self.instructions_text.delete("1.0", "end")
                self.instructions_text.insert("1.0", templates[0])

        # Otomatik ambalaj çıkarma ve kutu bitiş / SGK tekrar alım tarihi hesaplama
        extracted_pkg = data.extract_package_info(drug.get("name", ""))
        if extracted_pkg:
            self.package_var.set(extracted_pkg)
        pkg = self.package_var.get().strip() or extracted_pkg
        if pkg and self.print_refill_var.get():
            instr = self.instructions_text.get("1.0", "end").strip()
            refill = data.calculate_refill_date(pkg, instr)
            if refill:
                self.refill_date_var.set(refill)

        self._refresh_preview()
        self._update_safety_warnings()

    def _auto_calc_refill_date(self):
        """Ambalaj bilgisi (ör. 20 Tablet) ve kullanım talimatına (ör. 2x1) göre
        SGK kutu bitiş / tekrar reçete yazdırabilme tarihini otomatik hesaplar.
        """
        pkg = self.package_var.get().strip()
        if not pkg:
            drug_name = self.drug_var.get().strip()
            extracted = data.extract_package_info(drug_name)
            if extracted:
                pkg = extracted
                self.package_var.set(pkg)

        if not pkg:
            self._show_status("⚠️ Lütfen önce ambalaj miktarını (ör. 20 Tablet, 100ml) girin.")
            return

        instr = self.instructions_text.get("1.0", "end").strip()
        refill = data.calculate_refill_date(pkg, instr)
        if refill:
            self.refill_date_var.set(refill)
            self._show_status(f"✓ SGK tekrar alım tarihi hesaplandı: {refill}")
            self._refresh_preview()
        else:
            self._show_status("⚠️ Doz veya ambalaj bilgisi ayrıştırılamadı (ör. '20 Tablet' ve '2x1' giriniz).")

    def _on_barcode_scanned(self, event=None):
        """Barkod okuyucudan gelen EAN-13 veya 2D Karekod ile ilacı bulur."""
        raw_code = self.barcode_var.get().strip()
        self.barcode_var.set("")
        if not raw_code:
            if self.batch_mode.get() and self.drug_var.get().strip():
                self._add_to_batch()
            return

        # 2D Karekoddan SKT ve Parti No çıkar
        details = data.parse_datamatrix_details(raw_code)
        if details.get("expiry_date"):
            self.skt_var.set(details["expiry_date"])
        if details.get("lot_number"):
            self.lot_var.set(details["lot_number"])

        drug = data.find_drug_by_barcode(raw_code, self.drug_list)
        if not drug:
            _beep_warning()
            gtin = details.get("gtin") or data.extract_gtin_from_karekod(raw_code)
            answer = messagebox.askyesno(
                "Barkod Bulunamadı",
                f"'{gtin}' barkoduna ait kayıtlı ilaç bulunamadı.\n\n"
                "Bu barkod için şimdi hızlıca yeni bir ilaç kaydı oluşturmak ister misiniz?",
            )
            if answer:
                self._open_quick_add_drug_dialog(gtin)
            else:
                self._barcode_entry.focus_set()
            return

        _beep_success()
        self.drug_var.set(drug["name"])
        self._on_drug_selected()
        self._show_status(f"✓ Barkod okundu: {drug['name']}")
        show_toast(self, f"Barkod okundu: {drug['name']}", level="success", duration_ms=2200)
        self._barcode_entry.focus_set()

    def _open_quick_add_drug_dialog(self, barcode: str):
        """Bilinmeyen bir barkod okutulduğunda anında yeni ilaç ekleme penceresi."""
        top = tk.Toplevel(self)
        top.title("Hızlı İlaç Kaydı Ekle")
        top.geometry("480x360")
        top.configure(bg=theme.BG_CARD)

        card = ttk.Frame(top, style="Card.TFrame", padding=16)
        card.pack(fill="both", expand=True)

        ttk.Label(card, text="Hızlı İlaç Tanımlama", font=(theme.FONT_FAMILY, 11, "bold"), foreground=theme.PRIMARY).pack(anchor="w", pady=(0, 8))

        form = ttk.Frame(card, style="Card.TFrame")
        form.pack(fill="both", expand=True)

        ttk.Label(form, text="Barkod:", style="CardBold.TLabel").grid(row=0, column=0, sticky="w", pady=4)
        b_var = tk.StringVar(value=barcode)
        ttk.Entry(form, textvariable=b_var, width=28).grid(row=0, column=1, sticky="w", pady=4, padx=(8, 0))

        ttk.Label(form, text="İlaç Adı *:", style="CardBold.TLabel").grid(row=1, column=0, sticky="w", pady=4)
        n_var = tk.StringVar()
        name_entry = ttk.Entry(form, textvariable=n_var, width=32)
        name_entry.grid(row=1, column=1, sticky="we", pady=4, padx=(8, 0))
        name_entry.focus_set()

        ttk.Label(form, text="Form:", style="CardBold.TLabel").grid(row=2, column=0, sticky="w", pady=4)
        f_var = tk.StringVar(value="tablet")
        ttk.Combobox(form, textvariable=f_var, values=list(data.FORM_LABELS.keys()), state="readonly").grid(row=2, column=1, sticky="w", pady=4, padx=(8, 0))

        ttk.Label(form, text="Kullanım Amacı:", style="CardBold.TLabel").grid(row=3, column=0, sticky="w", pady=4)
        p_var = tk.StringVar()
        ttk.Entry(form, textvariable=p_var, width=32).grid(row=3, column=1, sticky="we", pady=4, padx=(8, 0))

        ttk.Label(form, text="Kısa Prospektüs:", style="CardBold.TLabel").grid(row=4, column=0, sticky="w", pady=4)
        pr_var = tk.StringVar()
        ttk.Entry(form, textvariable=pr_var, width=32).grid(row=4, column=1, sticky="we", pady=4, padx=(8, 0))
        form.columnconfigure(1, weight=1)

        def save_and_select():
            name = n_var.get().strip()
            if not name:
                messagebox.showwarning("Eksik Bilgi", "Lütfen ilaç adını girin.")
                return
            new_item = {
                "name": name,
                "form": f_var.get(),
                "barcode": b_var.get().strip() or barcode,
                "kullanim_amaci": p_var.get().strip() or None,
                "kisa_prospektus": pr_var.get().strip() or None,
                "saklama_kosulu": data.DEFAULT_SAKLAMA_KOSULU,
                "use_count": 0,
            }
            drugs = data.load_drug_list()
            drugs.append(new_item)
            data.save_drug_list(drugs)
            self.drug_list = data.load_drug_list()
            self.drug_combo["values"] = [d["name"] for d in self.drug_list]
            self.drug_var.set(name)
            self._on_drug_selected()
            top.destroy()
            self._show_status(f"✓ '{name}' sisteme eklendi ve seçildi.")

        btn_bar = ttk.Frame(card, style="Card.TFrame")
        btn_bar.pack(fill="x", pady=(12, 0))
        ttk.Button(btn_bar, text="💾 Kaydet ve Seç", style="Primary.TButton", command=save_and_select).pack(side="left")
        ttk.Button(btn_bar, text="İptal", command=top.destroy).pack(side="left", padx=(8, 0))
        top.grab_set()

    def _refresh_instruction_buttons(self, form):
        form_label = data.FORM_LABELS.get(form, form.capitalize())
        baslik = f" ⚡ Hızlı Talimatlar ({form_label}) "
        templates = list(data.get_instruction_templates(form))
        anahtar = ("form", baslik, tuple(templates))
        # Aynı formdaki ilaca geçişte düğmeler aynıdır. Düğmeleri silip yeniden kurmak tüm pencerenin
        # yerleşimini baştan hesaplatıyor (gizli pencerede ilaç seçimi başına yaklaşık 1 sn).
        if getattr(self, "_instr_buttons_key", None) == anahtar and self._instr_buttons_valid():
            return
        self.instr_buttons_frame.config(text=baslik)
        # Form değişince var olan düğmeler yeniden kullanılır; yalnızca eksik olan kurulur, fazlası silinir.
        mevcut = [c for c in self.instr_buttons_frame.winfo_children() if isinstance(c, ttk.Button)]
        for child in self.instr_buttons_frame.winfo_children():
            if child not in mevcut:
                child.destroy()
        for i, tmpl in enumerate(templates):
            komut = lambda t=tmpl: self._append_instruction(t)  # noqa: E731
            if i < len(mevcut):
                mevcut[i].configure(text=tmpl, style="Pill.TButton", command=komut)
            else:
                btn = ttk.Button(self.instr_buttons_frame, text=tmpl, style="Pill.TButton", command=komut)
                btn.grid(row=i // 2, column=i % 2, sticky="we", padx=3, pady=2)
        for fazla in mevcut[len(templates):]:
            fazla.destroy()
        self.instr_buttons_frame.columnconfigure(0, weight=1)
        self.instr_buttons_frame.columnconfigure(1, weight=1)
        self._instr_buttons_key = anahtar

    def _instr_buttons_valid(self) -> bool:
        """Son kurulan düğmeler hâlâ çerçevede mi (çerçeve dışarıdan boşaltılmadıysa)?"""
        try:
            sayi = len(self.instr_buttons_frame.winfo_children())
        except tk.TclError:
            return False
        return sayi == len(self._instr_buttons_key[2])

    def _append_instruction(self, text):
        """Dozaj butonuna tıklandığında talimatı akıllıca ayarlar.
        
        Eğer önceki talimat 'Günde 1x1' ise ve yeni tıklanan 'Günde 2x1' ise
        eski dozajı yenisiyle değiştirir. Ekstra talimatları sonuna ekler.
        """
        current = self.instructions_text.get("1.0", "end").strip()
        if not current:
            new_text = text
        elif current.startswith("Günde ") and text.startswith("Günde "):
            new_text = text
        elif text in current:
            new_text = current
        else:
            new_text = f"{current} {text}".strip()

        self.instructions_text.delete("1.0", "end")
        self.instructions_text.insert("1.0", new_text)
        pkg = self.package_var.get().strip()
        if pkg and self.print_refill_var.get():
            refill = data.calculate_refill_date(pkg, new_text)
            if refill:
                self.refill_date_var.set(refill)
        self._refresh_preview()

    def _build_current_entry(self) -> LabelEntry:
        purpose = self.purpose_var.get().strip()
        diagnosis = self.diagnosis_var.get().strip()
        banner_parts = [p for p in (purpose, diagnosis) if p]
        banner = " - ".join(banner_parts) if banner_parts else None
        try:
            copies = max(1, int(self.copies_var.get()))
        except Exception:
            copies = 1
        refill = self.refill_date_var.get().strip() if self.print_refill_var.get() else None
        instr_text = self.instructions_text.get("1.0", "end").strip()
        dose_grid = data.parse_dose_grid(instr_text) if self.print_dose_grid_var.get() else None
        return LabelEntry(
            drug_name=self.drug_var.get().strip(),
            package_info=self.package_var.get().strip(),
            kullanim_amaci_tani=banner,
            instructions=instr_text,
            detail_note=self.detail_text.get("1.0", "end").strip() or None,
            storage_note=self.storage_var.get().strip() or None,
            patient_name=self.patient_var.get().strip() or None,
            patient_note=self.note_var.get().strip() or None,
            end_date=self.end_date_var.get().strip() or None,
            refill_date=refill,
            dose_grid=dose_grid,
            print_dose_grid=self.print_dose_grid_var.get(),
            staff_name=self.staff_var.get().strip() or None,
            warning_tags=list(self.active_warning_tags) if self.active_warning_tags else None,
            print_barcode=self.print_barcode_var.get(),
            barcode_value=self._current_drug_barcode(),
            lot_number=self.lot_var.get().strip() or None,
            expiry_date=self.skt_var.get().strip() or None,
            copies=copies,
        )

    def _reflow_nav(self):
        """Üst menüde pencereye sığan bölümleri gösterir, kalanını "⋯" menüsüne koyar."""
        header, logo, right_box = self._nav_parts
        available = header.winfo_width() - logo.winfo_reqwidth() - right_box.winfo_reqwidth() - 24 - 32 - 16
        widths = [button.winfo_reqwidth() + 2 for _, _, button in self._nav_items]
        fixed = self.nametowidget(self._nav_items[0][2].winfo_parent()).winfo_children()[0].winfo_reqwidth() + 2
        shown = ui_extras.nav_fit(widths, available - fixed, self._nav_more.winfo_reqwidth() + 2)
        if shown == getattr(self, "_nav_shown", None):
            return
        self._nav_shown = shown
        self._nav_more.pack_forget()
        self._nav_more_menu.delete(0, "end")
        for index, (text, command, button) in enumerate(self._nav_items):
            button.pack_forget()
            if index < shown:
                button.pack(side="left", padx=1)
            else:
                self._nav_more_menu.add_command(label=text, command=command)
        if shown < len(self._nav_items):
            self._nav_more.pack(side="left", padx=1)

    def _schedule_preview(self):
        """Önizleme çizimini geciktirir; ardışık tuşlarda yalnızca son durum çizilir."""
        if getattr(self, "_preview_after_id", None) is not None:
            try:
                self.after_cancel(self._preview_after_id)
            except tk.TclError:
                pass
            self._preview_after_id = None
        self._preview_after_id = self.after(PREVIEW_DEBOUNCE_MS, self._run_scheduled_preview)

    def _run_scheduled_preview(self):
        self._preview_after_id = None
        self._refresh_preview()

    def _flush_pending_preview(self):
        """Yazdırma gibi anlık işlerden önce bekleyen önizleme çizimini tamamlar."""
        if getattr(self, "_preview_after_id", None) is not None:
            try:
                self.after_cancel(self._preview_after_id)
            except tk.TclError:
                pass
            self._preview_after_id = None
            self._refresh_preview()

    def _refresh_preview(self):
        if getattr(self, "_preview_after_id", None) is not None:
            try:
                self.after_cancel(self._preview_after_id)
            except tk.TclError:
                pass
            self._preview_after_id = None
        entry = self._build_current_entry()
        self._render_preview(self.preview_text, entry)
        self._update_fit_label()
        self._update_rehber_hint()
        # Kullanım şekli elle yazıldığında ya da doz düğmeleriyle değiştiğinde de doz aşımı denetlensin
        # (eskiden uyarı yalnızca ilaç seçilirken hesaplanıyordu).
        if hasattr(self, "instructions_text"):
            self._update_safety_warnings()

    @staticmethod
    def _doz_cizelgesi_kutusu(parent, grid: dict) -> tk.Frame:
        """Önizlemedeki 4 bölmeli doz çizelgesi; renkler etiket kağıdının renkleridir (temadan bağımsız)."""
        kagit = theme.LABEL_PAPER
        kutu = tk.Frame(parent, bg=kagit["ink"], padx=1, pady=1)
        for i, (baslik, anahtar) in enumerate(zip(("SABAH", "ÖĞLE", "AKŞAM", "GECE"), ("sabah", "öğle", "akşam", "gece"))):
            deger = str(grid.get(anahtar, "-")).strip()
            dolu = deger not in ("", "-", "—", "0")
            hucre = tk.Frame(kutu, bg=kagit["paper"])
            hucre.grid(row=0, column=i, padx=(0 if i == 0 else 1, 0), sticky="nsew")
            tk.Label(hucre, text=baslik, width=7, font=(theme.FONT_FAMILY, 7, "bold"),
                     bg=kagit["ink"] if dolu else kagit["paper"], fg=kagit["paper"] if dolu else kagit["muted"]).pack(fill="x")
            tk.Label(hucre, text=deger if dolu else "—", font=(theme.FONT_FAMILY, 9, "bold"),
                     bg=kagit["paper"], fg=kagit["ink"] if dolu else kagit["muted"]).pack(fill="x")
        return kutu

    def _render_preview(self, widget, entry: LabelEntry):
        widget.configure(state="normal")
        widget.delete("1.0", "end")

        if entry.patient_name:
            widget.insert("end", f"👤 Hasta: {entry.patient_name}\n", "patient_info")
        if entry.patient_note:
            widget.insert("end", f"⚠️ Not: {entry.patient_note}\n", "warning")

        header = drug_header(entry.drug_name, entry.package_info) or "(İlaç Seçilmedi)"
        date_str = _dt.datetime.now().strftime("%d.%m.%Y %H:%M")
        if entry.end_date:
            date_str += f"  Bitiş: {entry.end_date}"
        if entry.refill_date:
            date_str += f"  Tekrar: {entry.refill_date}"
        widget.insert("end", f"{header}\n", "drug_header")
        widget.insert("end", f"{date_str}\n\n", "small_date")

        if entry.kullanim_amaci_tani:
            # Renkli şerit yalnızca yazının satırını kaplar; ardındaki boş satır renksizdir
            widget.insert("end", f"  {tr_upper(entry.kullanim_amaci_tani)}  \n", "banner")
            widget.insert("end", "\n", "small_date")

        if entry.warning_tags:
            widget.insert("end", f" ⚠️  {' • '.join(entry.warning_tags)} \n", "warning_badge")
            widget.insert("end", "\n", "small_date")

        if entry.instructions:
            widget.insert("end", f"{tr_upper(entry.instructions)}\n\n", "instructions_bold")

        # Doz çizelgesi: PDF'teki 4 bölmeli çizelgenin aynısı (siyah çerçeve, dolu bölmede koyu başlık)
        cizelge = basilacak_doz_cizelgesi(entry)
        if cizelge:
            widget.window_create("end", window=self._doz_cizelgesi_kutusu(widget, cizelge))
            widget.insert("end", "\n\n", "small_date")

        if entry.detail_note:
            widget.insert("end", f"{entry.detail_note}\n\n", "normal")

        if entry.storage_note:
            widget.insert("end", f"❄️ Saklama: {entry.storage_note}\n\n", "small_date")

        lot_exp = []
        if entry.lot_number:
            lot_exp.append(f"Parti: {entry.lot_number}")
        if entry.expiry_date:
            lot_exp.append(f"SKT: {entry.expiry_date}")
        if lot_exp:
            widget.insert("end", f"📦 {' | '.join(lot_exp)}\n\n", "small_date")

        # Barkod PDF'te yalnızca barkod değeri varsa basılır; önizleme de uydurma numara göstermez
        if entry.print_barcode and entry.barcode_value:
            widget.insert("end", "||| | |||| | || ||| || |||||\n", "barcode_sim")
            widget.insert("end", f"*{entry.barcode_value}*\n\n", "barcode_code")

        footer = format_label_footer(self.active_profile)
        logo = load_profile_logo(self.active_profile)
        widget._label_logo = None
        if logo is not None:
            from PIL import ImageTk

            logo.thumbnail((64, 22))
            widget._label_logo = ImageTk.PhotoImage(logo, master=widget)
            widget.image_create("end", image=widget._label_logo, padx=4)
        if footer:
            widget.insert("end", f"  {footer}  ", "footer_banner")

        widget.configure(state="disabled")

    def _open_zoom_preview(self):
        top = tk.Toplevel(self)
        top.title("Büyütülmüş Etiket Önizleme")
        top.geometry("640x520")
        top.configure(bg=theme.BG_CARD)

        card = tk.Frame(top, bg="#ffffff", highlightbackground=theme.BORDER, highlightthickness=1)
        card.pack(fill="both", expand=True, padx=16, pady=16)

        text = tk.Text(
            card,
            wrap="word",
            font=(theme.FONT_FAMILY, 12),
            bg="#ffffff",
            fg=theme.TEXT_PRIMARY,
            padx=16,
            pady=16,
            relief="flat",
        )
        text.pack(fill="both", expand=True)
        self._configure_preview_tags(text)
        text.tag_configure("banner", background=theme.LABEL_PAPER["banner"], foreground=theme.LABEL_PAPER["banner_text"], justify="center", font=(theme.FONT_FAMILY, 11, "bold"), spacing1=4, spacing3=4)
        text.tag_configure("drug_header", font=(theme.FONT_FAMILY, 14, "bold"), foreground="#0f172a")
        text.tag_configure("instructions_bold", font=(theme.FONT_FAMILY, 14, "bold"), justify="center", foreground="#0f172a", spacing1=6, spacing3=6)
        text.tag_configure("footer_banner", background=theme.LABEL_PAPER["banner"], foreground=theme.LABEL_PAPER["banner_text"], justify="center", font=(theme.FONT_FAMILY, 11, "bold"), spacing1=4, spacing3=4)
        text.tag_configure("normal", font=(theme.FONT_FAMILY, 11))
        text.tag_configure("warning_badge", background="#fee2e2", foreground="#991b1b", font=(theme.FONT_FAMILY, 10, "bold"), justify="center", spacing1=3, spacing3=3)
        text.tag_configure("barcode_sim", font=("Courier New", 12, "bold"), justify="center", foreground="#334155")
        text.tag_configure("barcode_code", font=("Courier New", 9), justify="center", foreground="#64748b")

        shown_entry = self._build_current_entry()
        self._render_preview(text, shown_entry)

        renk = theme.status_colors()
        notice_label = tk.Label(
            top,
            text="",
            bg=renk["warn_bg"],
            fg=renk["warn_fg"],
            font=(theme.FONT_FAMILY, 9, "bold"),
            anchor="w",
            justify="left",
            padx=10,
            pady=6,
            highlightbackground=renk["warn_border"],
            highlightthickness=1,
        )

        btn_bar = ttk.Frame(top, style="Card.TFrame", padding=(16, 0, 16, 12))
        btn_bar.pack(fill="x")

        def print_and_close(_event=None):
            nonlocal shown_entry
            if not (self.batch_mode.get() and self.batch_entries):
                self._flush_pending_preview()
                current_entry = self._build_current_entry()
                if current_entry != shown_entry:
                    shown_entry = current_entry
                    self._render_preview(text, shown_entry)
                    msg = "Ana form değiştiği için önizleme güncellendi. Yazdırmak için tekrar Yazdır'a (Ctrl+P) basın."
                    notice_label.config(text=f"⚠️ {msg}")
                    if not notice_label.winfo_ismapped():
                        notice_label.pack(fill="x", padx=16, pady=(0, 8), before=btn_bar)
                    self._show_status(msg)
                    return "break"
            top.destroy()
            self._on_print()
            return "break"

        def close_preview(_event=None):
            top.destroy()
            return "break"

        print_btn = ttk.Button(btn_bar, text="🖨️ Yazdır (Ctrl+P)", style="Success.TButton", command=print_and_close)
        print_btn.pack(side="left")
        ttk.Button(btn_bar, text="Kapat", command=close_preview).pack(side="right")

        for seq in ("<Control-p>", "<Control-P>"):
            top.bind(seq, print_and_close)
            text.bind(seq, print_and_close)
        top.bind("<Escape>", close_preview)
        top.focus_set()


    def _build_entry_from_parsed(self, parsed: "prescription_parser.ParsedLine") -> LabelEntry:
        drug = parsed.matched_drug
        pkg = self.package_var.get().strip() or (data.extract_package_info(parsed.drug_name) or "")
        instr_text = parsed.instructions or ""
        refill = None
        if self.print_refill_var.get() and pkg:
            refill = data.calculate_refill_date(pkg, instr_text)
        dose_grid = data.parse_dose_grid(instr_text) if self.print_dose_grid_var.get() else None
        return LabelEntry(
            drug_name=parsed.drug_name,
            package_info=pkg,
            kullanim_amaci_tani=(drug.get("kullanim_amaci") if drug else self.purpose_var.get().strip() or None),
            instructions=instr_text,
            detail_note=(drug.get("kisa_prospektus") if drug else None),
            storage_note=(drug.get("saklama_kosulu") if drug else None),
            patient_name=self.patient_var.get().strip() or None,
            patient_note=self.note_var.get().strip() or None,
            end_date=self.end_date_var.get().strip() or None,
            refill_date=refill,
            dose_grid=dose_grid,
            print_dose_grid=self.print_dose_grid_var.get(),
            staff_name=self.staff_var.get().strip() or None,
            print_barcode=self.print_barcode_var.get(),
            barcode_value=(drug.get("barcode") if drug else None),
            copies=1,
        )

    def _open_quick_paste_dialog(self):
        """Medula veya reçete metnini ayrıştırma penceresi."""
        top = tk.Toplevel(self)
        top.title("Hızlı Yapıştır — Reçete Metni")
        top.geometry("700x540")
        top.configure(bg=theme.BG_APP)

        frame = ttk.Frame(top, padding=12)
        frame.pack(fill="both", expand=True)

        ttk.Label(
            frame,
            text=(
                "Medula veya sisteminizden kopyaladığınız reçete metnini aşağıya yapıştırın.\n"
                "Her satır ayrı bir ilaç olarak otomatik olarak ayrıştırılacaktır."
            ),
            justify="left",
            style="Muted.TLabel",
        ).pack(fill="x", pady=(0, 6))

        text_widget = tk.Text(frame, height=6, wrap="word", font=(theme.FONT_FAMILY, 9), bg="#ffffff", relief="solid", borderwidth=1)
        text_widget.pack(fill="x", pady=(0, 8))

        columns = ("line", "drug", "instructions", "status")
        tree = ttk.Treeview(frame, columns=columns, show="headings", height=9)
        for col, label in zip(columns, ("Yapıştırılan Satır", "İlaç", "Talimat", "Durum")):
            tree.heading(col, text=label)
        tree.column("line", width=180)
        tree.column("drug", width=140)
        tree.column("instructions", width=180)
        tree.column("status", width=100)
        tree.pack(fill="both", expand=True, pady=(0, 8))

        parsed_lines = []

        def do_parse():
            nonlocal parsed_lines
            tree.delete(*tree.get_children())
            raw_text = text_widget.get("1.0", "end")
            meta = prescription_parser.extract_prescription_metadata(raw_text)
            if meta.get("patient_name") and not self.patient_var.get().strip():
                self.patient_var.set(meta["patient_name"])
            if meta.get("diagnosis") and not self.purpose_var.get().strip():
                self.purpose_var.set(meta["diagnosis"])

            parsed_lines = prescription_parser.parse_prescription_text(raw_text, self.drug_list)
            for p in parsed_lines:
                status = "Eşleşti" if p.matched_drug else "Eşleşmedi"
                tree.insert("", "end", values=(p.raw_line, p.drug_name, p.instructions, status))
            if not parsed_lines:
                messagebox.showinfo("Boş", "Ayrıştırılacak bir satır bulunamadı.")

        def transfer_to_batch():
            if not parsed_lines:
                messagebox.showwarning("Önce Ayrıştırın", "Lütfen önce 'Ayrıştır' butonuna basın.")
                return
            self.batch_mode.set(True)
            self._on_mode_change()
            added = 0
            for p in parsed_lines:
                if not p.drug_name:
                    continue
                entry = self._build_entry_from_parsed(p)
                self.batch_entries.append(entry)
                iid = str(uuid.uuid4())
                self.batch_tree.insert("", "end", iid=iid, values=(entry.drug_name, entry.instructions, entry.copies))
                added += 1
            top.destroy()
            self._update_safety_warnings()
            self._show_status(f"✓ {added} ilaç toplu etiket listesine aktarıldı.")

            if added > 0:
                p_name = self.patient_var.get().strip()
                pat_info = f" (Hasta: {p_name})" if p_name else ""
                should_print = messagebox.askyesno(
                    "Medula Reçetesi Yazdırılsın mı?",
                    f"Medula'dan {added} adet ilaç başarıyla aktarıldı{pat_info}.\n\n"
                    "Etiketler hemen yazıcıya gönderilsin mi?",
                    parent=self,
                )
                if should_print:
                    self._on_print()

        btns = ttk.Frame(frame)
        btns.pack(fill="x")
        ttk.Button(btns, text="🔍 Ayrıştır", style="Primary.TButton", command=do_parse).pack(side="left")
        ttk.Button(btns, text="📦 Toplu Moda Aktar", style="Success.TButton", command=transfer_to_batch).pack(side="left", padx=(8, 0))
        ttk.Button(btns, text="Kapat", command=top.destroy).pack(side="right")

        # Otomatik panodan yapıştırma desteği
        try:
            clipboard_text = top.clipboard_get().strip()
            if clipboard_text:
                text_widget.insert("1.0", clipboard_text)
                top.after(100, do_parse)
        except Exception:
            pass
        text_widget.focus_set()

    def _on_app_close(self):
        """Program kapatılırken arka plan servislerini temizler."""
        self._closing = True
        for attr in ("_preview_after_id", "_drug_search_after_id", "_clipboard_after_id", "_autosave_after_id", "_draft_restore_after_id"):
            aid = getattr(self, attr, None)
            if aid is not None:
                try:
                    self.after_cancel(aid)
                except Exception:
                    pass
                setattr(self, attr, None)
        try:
            self._save_window_state()
            self._save_form_draft()
        except Exception:
            pass
        if hasattr(self, "medula_server") and self.medula_server:
            try:
                self.medula_server.stop()
            except Exception:
                pass
        self.destroy()

    def _on_medula_webhook_received(self, raw_text: str):
        """Yerel HTTP sunucusundan (127.0.0.1:18888) gelen Medula verisini ana döngüye iletir."""
        self.after(0, lambda: self._handle_auto_medula_rx(raw_text, source="Medula Tarayıcı Butonu"))

    def _clipboard_poll_interval_ms(self) -> int:
        """Pencere odaktayken 800 ms, simge durumundayken ya da odak dışındayken 3000 ms."""
        try:
            if self.state() in ("iconic", "withdrawn"):
                return CLIPBOARD_POLL_IDLE_MS
            if self.focus_displayof() is None:
                return CLIPBOARD_POLL_IDLE_MS
        except KeyError:
            # Tk'nin açılır listesi gibi Python karşılığı olmayan bir öğe odakta.
            return CLIPBOARD_POLL_ACTIVE_MS
        except tk.TclError:
            return CLIPBOARD_POLL_IDLE_MS
        return CLIPBOARD_POLL_ACTIVE_MS

    def _poll_clipboard_for_medula(self):
        """Arka planda panoyu dinler; Medula reçetesi kopyalandığında otomatik olarak yakalar."""
        self._clipboard_after_id = None
        try:
            if getattr(self, "auto_medula_var", None) and self.auto_medula_var.get():
                sequence = medula_watcher.clipboard_sequence_number()
                if sequence is not None and sequence == self._last_clipboard_sequence:
                    return

                clip_text = self.clipboard_get().strip()
                self._last_clipboard_sequence = sequence
                # Çok büyük pano metni (Excel sayfası vb.) her yoklamada özetlenip taranmaz
                if 15 <= len(clip_text) <= medula_watcher.MAX_CLIPBOARD_CHARS:
                    text_hash = hashlib.md5(clip_text.encode("utf-8", errors="ignore")).hexdigest()
                    if text_hash != self._last_medula_hash:
                        self._last_medula_hash = text_hash
                        if not clip_text.startswith(medula_watcher.LABEL_PREFIX) and medula_watcher.is_medula_prescription_text(clip_text):
                            self._handle_auto_medula_rx(clip_text, source="Canlı Pano (Otomatik)")
        except Exception:
            pass
        finally:
            # Medula onayı açıkken pencere kapanmış olabilir.
            if not self._closing:
                try:
                    self._clipboard_after_id = self.after(
                        self._clipboard_poll_interval_ms(),
                        self._poll_clipboard_for_medula,
                    )
                except Exception:
                    pass

    def _handle_auto_medula_rx(self, raw_text: str, source: str = "Medula") -> bool:
        """Medula reçetesini otomatik ayrıştırır, batch listesine ekler ve yazdırma onayını sorar."""
        if not raw_text or len(raw_text.strip()) < 10:
            return False

        # İşlenen metni pano izleyicisine bildir: Ctrl+M ile çekilen reçete,
        # arka plandaki izleyici tarafından bir kez daha içeri alınmasın.
        self._last_medula_hash = hashlib.md5(raw_text.strip().encode("utf-8", errors="ignore")).hexdigest()

        parsed_lines = [p for p in prescription_parser.parse_prescription_text(raw_text, self.drug_list) if p.drug_name]
        if not parsed_lines:
            return False

        try:
            # Uygulama penceresini öne getir
            self.deiconify()
            self.lift()
            self.attributes("-topmost", True)
            self.after(150, lambda: self.attributes("-topmost", False))
            self.focus_force()
        except Exception:
            pass

        meta = prescription_parser.extract_prescription_metadata(raw_text)
        if meta.get("patient_name") and not self.patient_var.get().strip():
            self.patient_var.set(meta["patient_name"])
        if meta.get("diagnosis") and not self.purpose_var.get().strip():
            self.purpose_var.set(meta["diagnosis"])

        # Eğer listede önceki reçeteden kalan ilaçlar varsa sor
        if len(self.batch_entries) > 0:
            clear_prev = messagebox.askyesno(
                "Yeni Medula Reçetesi",
                f"Listede {len(self.batch_entries)} adet önceki ilaç bulunuyor.\n\n"
                "Yeni reçete için liste temizlensin mi?\n\n"
                "(Evet: Önceki ilaçları temizler, Hayır: Mevcut listeye ekler)",
                parent=self,
            )
            if clear_prev:
                self.batch_entries.clear()
                self.batch_tree.delete(*self.batch_tree.get_children())

        self.batch_mode.set(True)
        self._on_mode_change()

        for p in parsed_lines:
            entry = self._build_entry_from_parsed(p)
            self.batch_entries.append(entry)
            iid = str(uuid.uuid4())
            self.batch_tree.insert("", "end", iid=iid, values=(entry.drug_name, entry.instructions, entry.copies))

        added = len(parsed_lines)
        self._update_safety_warnings()
        self._refresh_preview()
        _beep_success()
        self._show_status(f"✓ {source}: {added} adet Medula ilacı otomatik aktarıldı.")
        show_toast(self, f"Medula: {added} ilaç çekildi", level="success")

        p_name = self.patient_var.get().strip()
        pat_info = f" (Hasta: {p_name})" if p_name else ""

        # Kullanıcı kuralı: Otomatik medulada reçete girildiğinde yazdırılsın mı diye sorsun
        should_print = messagebox.askyesno(
            "Medula Reçetesi Yazdırılsın mı?",
            f"Medula'dan {added} adet ilaç başarıyla çekildi{pat_info}.\n\n"
            "Etiketler hemen yazıcıya gönderilsin mi?",
            parent=self,
        )
        if should_print:
            self._on_print()

        return True

    def _quick_paste_from_clipboard(self):
        """Panodan (Ctrl+M) Medula reçetesini okur, ayrıştırır ve yazdırılsın mı diye sorar."""
        try:
            clipboard_text = self.clipboard_get().strip()
        except Exception:
            clipboard_text = ""

        if not clipboard_text:
            self._open_quick_paste_dialog()
            return

        if clipboard_text.startswith(medula_watcher.LABEL_PREFIX):
            try:
                rows = medula_watcher.label_rows(clipboard_text)
            except ValueError as exc:
                messagebox.showerror("Web etiketi", str(exc), parent=self)
                return
            if self.batch_entries and not messagebox.askyesno("Web etiketi", "Mevcut etiket listesini web satırlarıyla değiştirmek istiyor musunuz?", parent=self):
                return
            self.batch_entries.clear()
            self.batch_tree.delete(*self.batch_tree.get_children())
            self.batch_mode.set(True)
            self._on_mode_change()
            for row in rows:
                entry = LabelEntry(drug_name=row["ad"], instructions=row["kullanim"], copies=row["adet"])
                self.batch_entries.append(entry)
                self.batch_tree.insert("", "end", iid=str(uuid.uuid4()), values=(entry.drug_name, entry.instructions, entry.copies))
            self._update_safety_warnings()
            self._refresh_preview()
            self._show_status("Web satışının etiketleri önizlemeye alındı.")
            return

        handled = self._handle_auto_medula_rx(clipboard_text, source="Pano (Ctrl+M)")
        if not handled:
            self._open_quick_paste_dialog()

    def _open_medula_bridge_dialog(self):
        """Medula otomatik reçete çekme ve tarayıcı entegrasyonu merkezi penceresi."""
        top = tk.Toplevel(self)
        top.title("⚡ Medula Otomatik Reçete Çekme Merkezi")
        top.geometry("640x530")
        top.configure(bg=theme.BG_APP)
        top.transient(self)

        content = ttk.Frame(top, padding=16)
        content.pack(fill="both", expand=True)

        ttk.Label(
            content,
            text="⚡ Medula Otomatik Reçete Entegrasyonu",
            style="Title.TLabel",
        ).pack(anchor="w", pady=(0, 4))

        ttk.Label(
            content,
            text=(
                "Medula Eczane portalındaki reçeteleri hiçbir zahmete girmeden\n"
                "otomatik olarak programa aktarabilir ve tek tıkla yazdırabilirsiniz."
            ),
            style="Muted.TLabel",
            justify="left",
        ).pack(anchor="w", pady=(0, 12))

        # 1. Durum Kartı
        status_card = ttk.LabelFrame(content, text=" 📡 Canlı Dinleyici Durumu ", padding=10)
        status_card.pack(fill="x", pady=(0, 12))

        is_running = hasattr(self, "medula_server") and self.medula_server and self.medula_server.is_running
        port = self.medula_server.port if is_running else 18888
        status_text = f"🟢 AKTİF — Yerel Dinleyici Portu: {port}" if is_running else "🔴 PASİF"
        ttk.Label(status_card, text=status_text, font=(theme.FONT_FAMILY, 10, "bold")).pack(anchor="w", pady=(0, 6))

        ttk.Checkbutton(
            status_card,
            text="⚡ Akıllı Pano İzleyiciyi Etkinleştir (Medula'dan kopyalanan reçeteleri otomatik yakalar)",
            variable=self.auto_medula_var,
        ).pack(anchor="w")

        # 2. Seçenekler Kartı
        opts_card = ttk.LabelFrame(content, text=" 🚀 Reçete Çekme Yöntemleri ", padding=10)
        opts_card.pack(fill="x", pady=(0, 12))

        # Yöntem 1
        m1_frame = ttk.Frame(opts_card)
        m1_frame.pack(fill="x", pady=(0, 8))
        ttk.Label(
            m1_frame,
            text="1. Yöntem: Otomatik Pano Algılama (Kurulumsuz En Kolay Yol)",
            font=(theme.FONT_FAMILY, 9, "bold"),
        ).pack(anchor="w")
        ttk.Label(
            m1_frame,
            text="Medula reçete ekranındayken reçeteyi seçip kopyalamanız (Ctrl+C) yeterlidir. Program arka planda otomatik yakalar ve yazdırma onayını açar.",
            style="Muted.TLabel",
            wraplength=580,
            justify="left",
        ).pack(anchor="w", padx=(10, 0), pady=(2, 0))

        # Yöntem 2
        m2_frame = ttk.Frame(opts_card)
        m2_frame.pack(fill="x", pady=(0, 4))
        ttk.Label(
            m2_frame,
            text="2. Yöntem: Tarayıcı 1-Tık Butonu (Bookmarklet / Yer İmi)",
            font=(theme.FONT_FAMILY, 9, "bold"),
        ).pack(anchor="w")
        ttk.Label(
            m2_frame,
            text="Chrome veya Edge tarayıcınızın yer imleri çubuğuna ekleyeceğiniz butonla Medula sayfasındayken tek tıkla buraya aktarın.",
            style="Muted.TLabel",
            wraplength=580,
            justify="left",
        ).pack(anchor="w", padx=(10, 0), pady=(2, 4))

        def copy_bm_code():
            bm_code = medula_watcher.get_bookmarklet_code(port)
            self.clipboard_clear()
            self.clipboard_append(bm_code)
            show_toast(self, "✓ Yer İmi kodu panoya kopyalandı!", level="success")
            messagebox.showinfo(
                "Yer İmi Kodu Kopyalandı",
                "Yer İmi (Bookmarklet) JavaScript kodu panoya kopyalandı!\n\n"
                "Kurulum:\n"
                "1. Chrome veya Edge'de Yer İmleri Çubuğuna sağ tıklayıp 'Sayfa Ekle' (veya 'Yer İmi Ekle') deyin.\n"
                "2. İsim olarak '🏷️ Medula Etiket' yazın.\n"
                "3. URL / Adres kısmına panodaki kodu yapıştırın (Ctrl+V) ve kaydedin.\n\n"
                "Artık Medula reçete sayfasındayken bu butona bastığınızda reçete anında buraya aktarılacaktır!",
                parent=top,
            )

        def copy_userscript():
            web_pair = simpledialog.askstring("Web kasasına aktarım", "Web → Reçete Oku ekranındaki eşleştirme bağlantısını yapıştırın. Yalnızca masaüstü için boş bırakın.", parent=top, show="*")
            if web_pair is None:
                return
            try:
                us_code = medula_watcher.get_userscript_code(port, web_pair.strip())
            except ValueError as exc:
                messagebox.showerror("Eşleştirme", str(exc), parent=top)
                return
            self.clipboard_clear()
            self.clipboard_append(us_code)
            show_toast(self, "✓ Tampermonkey eklenti kodu kopyalandı!", level="success")
            messagebox.showinfo(
                "Eklenti Kodu Kopyalandı",
                "Tampermonkey / Violentmonkey eklenti kodu panoya kopyalandı.\n"
                "Tarayıcınızdaki Tampermonkey eklentisine yeni betik olarak yapıştırıp kaydedebilirsiniz.",
                parent=top,
            )

        def send_test_rx():
            test_text = (
                "T.C. Kimlik: 12345678901\n"
                "Hasta Adı: Ayşe Yılmaz\n"
                "E-Reçete No: TEST1234\n"
                "1- PAROL 500MG 20 TABLET - Günde 3x1 Tok\n"
                "2- AUGMENTIN BID 1000MG 14 TABLET - 2x1 Tok\n"
            )
            top.destroy()
            self._handle_auto_medula_rx(test_text, source="Medula Test")

        btn_grid = ttk.Frame(opts_card)
        btn_grid.pack(fill="x", pady=(6, 2))
        ttk.Button(btn_grid, text="📋 Yer İmi Kodunu Kopyala", command=copy_bm_code).pack(side="left", padx=(0, 6))
        ttk.Button(btn_grid, text="📜 Tampermonkey Kodu", command=copy_userscript).pack(side="left", padx=(0, 6))
        ttk.Button(btn_grid, text="🧪 Test Reçetesi Gönder", command=send_test_rx).pack(side="left")

        # Alt Butonlar
        bottom_bar = ttk.Frame(content)
        bottom_bar.pack(fill="x", side="bottom", pady=(12, 0))
        ttk.Button(bottom_bar, text="Kapat", command=top.destroy).pack(side="right")
        ttk.Button(
            bottom_bar,
            text="📋 Şimdi Panoyu Tara (Ctrl+M)",
            command=lambda: [top.destroy(), self._quick_paste_from_clipboard()],
        ).pack(side="right", padx=(0, 8))

    def _add_to_batch(self):
        """Mevcut ilacı toplu listeye ekler ve formdaki ilaç alanını bir sonraki ilaç için temizler."""
        entry = self._build_current_entry()
        if not entry.drug_name:
            messagebox.showwarning("Eksik Bilgi", "Lütfen önce bir ilaç adı seçin veya girin.")
            return
        self.batch_entries.append(entry)
        iid = str(uuid.uuid4())
        self.batch_tree.insert("", "end", iid=iid, values=(entry.drug_name, entry.instructions, entry.copies))

        # Hasta adı ve personel KORUNUR, sadece ilaç ve talimat alanları sıfırlanır
        self.drug_var.set("")
        self.package_var.set("")
        self.purpose_var.set("")
        self.refill_date_var.set("")
        self.lot_var.set("")
        self.skt_var.set("")
        self.instructions_text.delete("1.0", "end")
        self.detail_text.delete("1.0", "end")
        self.storage_var.set("")
        self.copies_var.set(1)
        self._refresh_instruction_buttons(data.DEFAULT_FORM)
        self._refresh_preview()
        self._update_safety_warnings()
        self.drug_combo.focus_set()
        self._show_status(f"✓ '{entry.drug_name}' listeye eklendi ({len(self.batch_entries)} ilaç kuyrukta).")
        show_toast(self, f"'{entry.drug_name}' reçeteye eklendi.", level="success", duration_ms=2000)

    def _remove_from_batch(self):
        selected = self.batch_tree.selection()
        for iid in selected:
            index = self.batch_tree.index(iid)
            self.batch_tree.delete(iid)
            if 0 <= index < len(self.batch_entries):
                del self.batch_entries[index]
        self._update_safety_warnings()
        self._show_status(f"Seçili ilaç çıkarıldı ({len(self.batch_entries)} ilaç kaldı).")

    def _on_batch_double_click(self, event=None):
        """Toplu listedeki bir öğeye çift tıklandığında düzenlenmek üzere forma geri yükler."""
        sel = self.batch_tree.selection()
        if not sel:
            return
        iid = sel[0]
        index = self.batch_tree.index(iid)
        if 0 <= index < len(self.batch_entries):
            entry = self.batch_entries[index]
            self.drug_var.set(entry.drug_name)
            self.package_var.set(entry.package_info or "")
            self.purpose_var.set(entry.kullanim_amaci_tani or "")
            self.refill_date_var.set(entry.refill_date or "")
            self.print_dose_grid_var.set(bool(entry.print_dose_grid))
            self.instructions_text.delete("1.0", "end")
            if entry.instructions:
                self.instructions_text.insert("1.0", entry.instructions)
            self.detail_text.delete("1.0", "end")
            if entry.detail_note:
                self.detail_text.insert("1.0", entry.detail_note)
            self.storage_var.set(entry.storage_note or "")
            self.copies_var.set(entry.copies)
            self._remove_from_batch()
            self._refresh_preview()
            self._show_status(f"'{entry.drug_name}' düzenlenmek üzere forma aktarıldı.")

    def _entries_to_print(self):
        if self.batch_mode.get() and self.batch_entries:
            return list(self.batch_entries)
        entry = self._build_current_entry()
        if not entry.drug_name:
            return []
        return [entry]

    def _invalid_end_dates(self, entries):
        return [e.drug_name for e in entries if e.end_date and not _END_DATE_RE.match(e.end_date)]

    def _confirm_or_warn_invalid_dates(self, entries) -> bool:
        invalid = self._invalid_end_dates(entries)
        if not invalid:
            return True
        return messagebox.askyesno(
            "Tarih Formatı",
            "Şu ilaç(lar)da tedavi bitiş tarihi 'GG.AA.YYYY' formatında görünmüyor:\n\n"
            + "\n".join(invalid)
            + "\n\nYine de devam edilsin mi?",
        )

    def _log_and_bump(self, entries):
        for entry in entries:
            history.log_label(
                {
                    "patient_name": entry.patient_name,
                    "drug_name": entry.drug_name,
                    "package_info": entry.package_info,
                    "kullanim_amaci_tani": entry.kullanim_amaci_tani,
                    "instructions": entry.instructions,
                    "detail_note": entry.detail_note,
                    "storage_note": entry.storage_note,
                    "patient_note": entry.patient_note,
                    "end_date": entry.end_date,
                    "refill_date": entry.refill_date,
                    "staff_name": entry.staff_name,
                    "warning_tags": entry.warning_tags,
                    "print_barcode": entry.print_barcode,
                    "barcode_value": entry.barcode_value,
                }
            )
            data.bump_use_count(entry.drug_name)
        if entries and entries[0].staff_name:
            staff.add_staff(entries[0].staff_name)
        self.drug_list = data.load_drug_list()
        self._refresh_history_list()
        # Etiket basıldı: yarım kalan taslak artık gerekmez
        self._cancel_draft_restore()
        self._draft_restore_checked = True
        self._pending_draft = None
        ui_extras.clear_draft()
        self.draft_banner.pack_forget()

    def _on_print(self):
        self._flush_pending_preview()
        entries = self._entries_to_print()
        if not entries:
            messagebox.showwarning("Eksik Bilgi", "Lütfen önce bir ilaç adı girin veya toplu listeye ekleyin.")
            return
        if not self._confirm_or_warn_invalid_dates(entries):
            return

        def _cleanup_temp(path: Optional[str]):
            if not path:
                return
            try:
                os.unlink(path)
            except OSError:
                pass

        tmp_path = None
        try:
            with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as tmp:
                tmp_path = tmp.name
            build_label_pdf(self.active_profile, entries, tmp_path)
        except Exception as exc:
            _cleanup_temp(tmp_path)
            messagebox.showerror("Yazdırma Hatası", f"Etiket PDF'i oluşturulamadı:\n{exc}")
            return

        target_printer = None
        if hasattr(self, "selected_printer_var") and self.selected_printer_var.get() != "(Varsayılan Yazıcı)":
            target_printer = self.selected_printer_var.get().strip()
        success, error = print_pdf(tmp_path, printer_name=target_printer)
        if not success:
            open_anyway = messagebox.askyesno(
                "Yazdırma Uyarısı",
                f"Etiket doğrudan yazıcıya gönderilemedi ({error}).\n\n"
                "PDF belgesini varsayılan görüntüleyicide açıp oradan yazdırmak ister misiniz?",
            )
            if open_anyway:
                try:
                    os.startfile(tmp_path)
                except Exception as e:
                    _cleanup_temp(tmp_path)
                    messagebox.showerror("Hata", f"PDF açılamadı: {e}")
            else:
                _cleanup_temp(tmp_path)
            return

        _beep_success()
        self._log_and_bump(entries)
        count = len(entries)
        if self.batch_mode.get():
            self._clear_batch()
            self._show_status(f"✓ {count} adet toplu etiket yazıcıya gönderildi.")
            show_toast(self, f"✓ {count} adet toplu etiket yazdırıldı.", level="success")
        else:
            self._show_status(f"✓ '{entries[0].drug_name}' etiketi yazdırıldı.")
            show_toast(self, f"✓ '{entries[0].drug_name}' etiketi yazdırıldı.", level="success")
            self._barcode_entry.focus_set()

    def _on_save_pdf(self):
        self._flush_pending_preview()
        entries = self._entries_to_print()
        if not entries:
            messagebox.showwarning("Eksik Bilgi", "Lütfen önce bir ilaç adı girin veya toplu listeye ekleyin.")
            return
        if not self._confirm_or_warn_invalid_dates(entries):
            return
        path = filedialog.asksaveasfilename(defaultextension=".pdf", filetypes=[("PDF Dosyası", "*.pdf")])
        if not path:
            return
        try:
            export_label_pdf(self.active_profile, entries, path)
        except (OSError, ValueError) as exc:
            messagebox.showerror("PDF kaydedilemedi", f"Etiket PDF'i kaydedilemedi:\n{exc}")
            return
        _beep_success()
        self._log_and_bump(entries)
        count = len(entries)
        if self.batch_mode.get():
            self._clear_batch()
            self._show_status(f"✓ {count} adet toplu etiket PDF olarak kaydedildi: {os.path.basename(path)}")
            show_toast(self, f"✓ {count} adet etiket PDF'e aktarıldı.", level="info")
        else:
            self._show_status(f"✓ Etiket PDF olarak kaydedildi: {os.path.basename(path)}")
            show_toast(self, f"✓ Etiket PDF kaydedildi: {os.path.basename(path)}", level="info")
            self._barcode_entry.focus_set()
        messagebox.showinfo("Kaydedildi", f"Etiket PDF olarak kaydedildi:\n{path}")

    def _refresh_history_list(self):
        full = history.load_history(include_archived=False)
        self._history_all = full[:300]
        ozet = ui_extras.today_summary(full)
        if hasattr(self, "today_label"):
            self.today_label.config(text="📅 " + ui_extras.summary_text(ozet))
        if hasattr(self, "hero_numbers"):
            self.hero_numbers["labels"].config(text=str(ozet["labels"]))
            self.hero_numbers["patients"].config(text=str(ozet["patients"]))
            self.hero_numbers["drugs"].config(text=str(len(self.drug_list)))
        self._refresh_favorites(full)
        self._apply_history_filter()

    def _apply_history_filter(self):
        """Arama kutusuna göre geçmiş listesini doldurur (boşsa son 50 kayıt)."""
        query = self.history_search_var.get() if hasattr(self, "history_search_var") else ""
        matches = ui_extras.filter_history(self._history_all, query)
        self.history_tree.delete(*self.history_tree.get_children())
        self._history_records = matches[:50]
        if hasattr(self, "history_count_label"):
            self.history_count_label.config(text=f"{len(matches)} kayıt" if query.strip() else "")
        for r in self._history_records:
            ts = r.get("timestamp", "")
            time_display = ts
            if "T" in ts:
                try:
                    dt = _dt.datetime.fromisoformat(ts)
                    time_display = dt.strftime("%d.%m %H:%M")
                except Exception:
                    time_display = ts[:16].replace("T", " ")
            patient = r.get("patient_name") or "-"
            drug = r.get("drug_name", "")
            self.history_tree.insert("", "end", values=(time_display, patient, drug))

    def _on_history_double_click(self, event):
        selection = self.history_tree.selection()
        if not selection:
            return
        index = self.history_tree.index(selection[0])
        if 0 <= index < len(self._history_records):
            self._load_record_into_form(self._history_records[index])

    def _load_record_into_form(self, record: dict):
        """Bir geçmiş kaydını forma yükler (geçmiş listesi ve hasta geçmişi penceresi kullanır)."""
        self.diagnosis_var.set("")
        self.purpose_var.set("")
        self.note_var.set("")
        self.storage_var.set("")
        self.package_var.set("")
        self.detail_text.delete("1.0", "end")

        self.patient_var.set(record.get("patient_name") or "")
        self.drug_var.set(record.get("drug_name") or "")
        self.package_var.set(record.get("package_info") or "")
        self._on_drug_selected()

        self.purpose_var.set(record.get("kullanim_amaci_tani") or self.purpose_var.get())
        if record.get("instructions"):
            self.instructions_text.delete("1.0", "end")
            self.instructions_text.insert("1.0", record.get("instructions"))
        if record.get("detail_note"):
            self.detail_text.delete("1.0", "end")
            self.detail_text.insert("1.0", record.get("detail_note"))
        if record.get("storage_note"):
            self.storage_var.set(record.get("storage_note"))
        self.note_var.set(record.get("patient_note") or "")
        self.end_date_var.set(record.get("end_date") or "")
        if record.get("refill_date"):
            self.refill_date_var.set(record.get("refill_date"))
        self.staff_var.set(record.get("staff_name") or "")

        # Uyarı çipleri ve barkod ayarlarını geri yükle
        self.active_warning_tags.clear()
        saved_tags = record.get("warning_tags") or []
        for t in saved_tags:
            self.active_warning_tags.add(t)
        for k, btn in self.warning_chip_buttons.items():
            btn.configure(style="ActiveWarningChip.TButton" if k in self.active_warning_tags else "WarningChip.TButton")

        if "print_barcode" in record:
            self.print_barcode_var.set(bool(record["print_barcode"]))

        self._refresh_preview()
        self._show_status(f"✓ '{record.get('drug_name')}' geçmiş kaydı yüklendi.")

    def _reprint_selected_history(self):
        """Geçmiş listesinden seçilen kaydı doğrudan tekrar yazdırır."""
        selection = self.history_tree.selection()
        if not selection:
            messagebox.showwarning("Seçim Yapılmadı", "Lütfen önce geçmiş listesinden yazdırmak istediğiniz bir kayda tıklayın.")
            return
        index = self.history_tree.index(selection[0])
        if 0 <= index < len(self._history_records):
            record = self._history_records[index]
            entry = LabelEntry(
                drug_name=record.get("drug_name", ""),
                package_info=record.get("package_info", ""),
                kullanim_amaci_tani=record.get("kullanim_amaci_tani"),
                instructions=record.get("instructions", ""),
                detail_note=record.get("detail_note"),
                storage_note=record.get("storage_note"),
                patient_name=record.get("patient_name"),
                patient_note=record.get("patient_note"),
                end_date=record.get("end_date"),
                refill_date=record.get("refill_date"),
                staff_name=record.get("staff_name"),
                warning_tags=record.get("warning_tags"),
                print_barcode=bool(record.get("print_barcode")),
                barcode_value=record.get("barcode_value"),
                copies=1,
            )
            def _cleanup_temp(path: Optional[str]):
                if not path:
                    return
                try:
                    os.unlink(path)
                except OSError:
                    pass

            tmp_path = None
            try:
                with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as tmp:
                    tmp_path = tmp.name
                build_label_pdf(self.active_profile, [entry], tmp_path)
            except Exception as exc:
                _cleanup_temp(tmp_path)
                messagebox.showerror("Yazdırma Hatası", f"Etiket PDF'i oluşturulamadı:\n{exc}")
                return

            try:
                target_printer = None
                if hasattr(self, "selected_printer_var") and self.selected_printer_var.get() != "(Varsayılan Yazıcı)":
                    target_printer = self.selected_printer_var.get().strip()
                success, error = print_pdf(tmp_path, printer_name=target_printer)
            except Exception as exc:
                _cleanup_temp(tmp_path)
                messagebox.showerror("Yazdırma Hatası", f"Etiket yazıcıya gönderilemedi:\n{exc}")
                return

            if not success:
                _cleanup_temp(tmp_path)
                messagebox.showerror("Yazdırma Hatası", f"Etiket yazıcıya gönderilemedi: {error}")
                return
            self._log_and_bump([entry])
            self._show_status(f"✓ '{entry.drug_name}' etiketi geçmişten tekrar yazdırıldı.")

    # ------------------------------------------------------------------
    # Pencere, yazı boyutu ve menü
    # ------------------------------------------------------------------
    def _apply_ui_scale(self, percent: int):
        """Yazı boyutunu ayarlar (Tk ölçeği). Pencere kurulmadan önce çağrılır."""
        try:
            if not hasattr(self, "_base_tk_scaling"):
                self._base_tk_scaling = float(self.tk.call("tk", "scaling"))
            self.tk.call("tk", "scaling", self._base_tk_scaling * ui_extras.normalize_ui_scale(percent) / 100.0)
        except tk.TclError:
            pass

    def _apply_initial_geometry(self):
        screen_w, screen_h = self.winfo_screenwidth(), self.winfo_screenheight()
        self.minsize(*ui_extras.minimum_geometry_size(screen_w, screen_h))
        saved = self._ui_settings.get("geometry")
        if saved and ui_extras.valid_geometry(saved, screen_w, screen_h):
            self.geometry(saved)
        else:
            self.geometry(ui_extras.initial_geometry(screen_w, screen_h))
        if self._ui_settings.get("maximized"):
            self._set_maximized(True)

    def _set_maximized(self, on: bool):
        try:
            self.state("zoomed" if on else "normal")  # Windows / macOS
        except tk.TclError:
            try:
                self.attributes("-zoomed", bool(on))  # Linux
            except tk.TclError:
                pass

    def _is_maximized(self) -> bool:
        try:
            if self.state() == "zoomed":
                return True
        except tk.TclError:
            pass
        try:
            return bool(self.attributes("-zoomed"))
        except tk.TclError:
            return False

    def _save_window_state(self):
        maximized = self._is_maximized()
        changes = {"maximized": maximized}
        if not maximized and not self.attributes("-fullscreen"):
            changes["geometry"] = self.geometry()
        self._ui_settings = ui_extras.save_ui_settings(**changes)

    def _toggle_fullscreen(self):
        try:
            self.attributes("-fullscreen", not self.attributes("-fullscreen"))
        except tk.TclError:
            pass

    def _on_ui_scale_selected(self, event=None):
        percent = ui_extras.normalize_ui_scale(self.ui_scale_var.get().lstrip("%"))
        self._ui_settings = ui_extras.save_ui_settings(ui_scale=percent)
        self.ui_scale_var.set(f"%{percent}")
        self._show_status(f"Yazı boyutu %{percent} olarak kaydedildi; program yeniden açıldığında uygulanır.")

    def _build_menubar(self):
        """Üst menü: bütün işlemler düzenli başlıklar altında."""
        bar = tk.Menu(self, tearoff=0)

        dosya = tk.Menu(bar, tearoff=0)
        dosya.add_command(label="Etiketi Yazdır", accelerator="F12", command=self._on_print)
        dosya.add_command(label="PDF Olarak Kaydet", accelerator="Ctrl+S", command=self._on_save_pdf)
        dosya.add_command(label="Son Etiketi Tekrar Yazdır", accelerator="Ctrl+L", command=self._reprint_last)
        dosya.add_separator()
        dosya.add_command(label="Teslim Fişi Bas", accelerator="F9", command=self._on_print_receipt)
        dosya.add_command(label="Hasta Kullanım Çizelgesi (A4)", accelerator="F8", command=self._on_print_patient_schedule)
        dosya.add_command(label="Gün Sonu Özeti", command=self._on_z_report)
        dosya.add_command(label="Kargo Etiketi…", command=self._open_cargo_label)
        dosya.add_command(label="Test Etiketi Bas", command=self._print_test_label)
        dosya.add_separator()
        dosya.add_command(label="Çıkış", command=self._on_app_close)
        bar.add_cascade(label="Dosya", menu=dosya)

        duzen = tk.Menu(bar, tearoff=0)
        duzen.add_command(label="Formu Temizle", accelerator="Esc", command=self._clear_form)
        duzen.add_command(label="Temizlenen Formu Geri Getir", accelerator="Ctrl+Shift+Z", command=self._restore_last_cleared)
        duzen.add_command(label="Talimatı Panoya Kopyala", command=self._copy_instruction)
        duzen.add_command(label="Talimata Doz Saati Ekle", command=self._add_dose_clock)
        duzen.add_separator()
        duzen.add_command(label="Reçeteyi Panodan Çek", accelerator="Ctrl+M", command=self._quick_paste_from_clipboard)
        duzen.add_command(label="Medula Çekim Penceresi", command=self._open_medula_bridge_dialog)
        bar.add_cascade(label="Düzen", menu=duzen)

        gorunum = tk.Menu(bar, tearoff=0)
        gorunum.add_command(label="Önizlemeyi Büyüt", command=self._open_zoom_preview)
        gorunum.add_command(label="Tam Ekran", accelerator="Alt+Enter", command=self._toggle_fullscreen)
        gorunum.add_command(label="Ekranı Kapla", command=lambda: self._set_maximized(True))
        bar.add_cascade(label="Görünüm", menu=gorunum)

        araclar = tk.Menu(bar, tearoff=0)
        araclar.add_command(label="Komut Ara…", accelerator="Ctrl+K", command=self._open_command_palette)
        araclar.add_command(label="Hastanın Önceki İlaçları", command=self._open_patient_history)
        araclar.add_separator()
        araclar.add_command(label="İlaç Rehberi", accelerator="Ctrl+R", command=self._open_rehber)
        araclar.add_command(label="Rapor Kuralları", command=lambda: self._open_rehber("rapor"))
        araclar.add_command(label="Majistral Formüller", command=lambda: self._open_rehber("majistral"))
        araclar.add_command(label="Eczacılık Hesapları", command=lambda: self._open_rehber("hesap"))
        araclar.add_command(label="Etkileşim Kontrolü", command=lambda: self._open_rehber("etkilesim"))
        araclar.add_separator()
        araclar.add_command(label="Dashboard", accelerator="F11", command=self._open_dashboard)
        araclar.add_command(label="WhatsApp / SMS Danışmanlık Metni", command=self._open_counseling_dialog)
        araclar.add_command(label="Admin Paneli", command=self._open_admin_panel)
        bar.add_cascade(label="Araçlar", menu=araclar)

        yardim = tk.Menu(bar, tearoff=0)
        yardim.add_command(label="Klavye Kısayolları", accelerator="F1", command=self._show_shortcut_help)
        yardim.add_command(label="Hakkında", command=self._show_about)
        bar.add_cascade(label="Yardım", menu=yardim)

        self.config(menu=bar)
        self.menubar = bar

    def _on_body_resize(self, event=None):
        """Pencere daralınca sağ sütunu küçültür, form alanlarını tek sütuna indirir (hiçbir alan kesilmesin)."""
        width = self._body.winfo_width()
        if width <= 1:
            return
        right = RIGHT_PANEL_WIDTH if width >= 1340 else 340 if width >= 1180 else 300
        narrow = (width - right - 30) < FORM_TWO_COLUMN_MIN
        mode = (right, narrow)
        if mode == self._layout_mode:
            return
        self._layout_mode = mode
        self._right_panel.configure(width=right)
        self._body.columnconfigure(1, minsize=right)
        self._reflow_form(narrow)

    def _reflow_form(self, narrow: bool):
        """İlaç/hasta formunu geniş ekranda iki, dar ekranda tek sütunlu dizer."""
        if not hasattr(self, "_form_grid_original"):
            self._form_grid_original = {w: w.grid_info() for w in self.form_card.grid_slaves()}
        for widget, info in self._form_grid_original.items():
            row, column = int(info["row"]), int(info["column"])
            if narrow and int(info.get("columnspan", 1)) == 1:
                row, column = row * 2 + (1 if column >= 2 else 0), column % 2
            elif narrow:
                row = row * 2
            widget.grid_configure(row=row, column=column)
        self.form_card.columnconfigure(3, weight=0 if narrow else 1)

    def _make_scrollable(self, parent):
        """Formu kaydırılabilir yapar: küçük ekranda alt bölümler kesilmez. İçerik çerçevesini döndürür."""
        canvas = tk.Canvas(parent, highlightthickness=0, borderwidth=0, bg=theme.BG_APP)
        bar = ttk.Scrollbar(parent, orient="vertical", command=canvas.yview)
        inner = ttk.Frame(canvas)
        window = canvas.create_window((0, 0), window=inner, anchor="nw")
        canvas.configure(yscrollcommand=bar.set)
        canvas.pack(side="left", fill="both", expand=True)
        self._form_canvas = canvas
        self._form_scrollbar = bar

        def _sync(_event=None):
            canvas.configure(scrollregion=canvas.bbox("all"))
            # Kaydırma çubuğu yalnızca içerik sığmadığında görünür
            needs = inner.winfo_reqheight() > canvas.winfo_height() + 2
            if needs and not bar.winfo_ismapped():
                bar.pack(side="right", fill="y")
            elif not needs and bar.winfo_ismapped():
                bar.pack_forget()
                canvas.yview_moveto(0)

        inner.bind("<Configure>", _sync)
        canvas.bind("<Configure>", lambda e: (canvas.itemconfigure(window, width=e.width), _sync()))

        def _wheel(event):
            # Liste, metin ve açılır kutular kendi kaydırmasını yapar
            try:
                if event.widget.winfo_class() in ("Treeview", "Text", "Listbox", "TCombobox"):
                    return
                if event.widget.winfo_toplevel() is not self or not bar.winfo_ismapped():
                    return
            except (AttributeError, tk.TclError):
                return
            step = -1 if (getattr(event, "num", 0) == 4 or getattr(event, "delta", 0) > 0) else 1
            canvas.yview_scroll(step * 2, "units")

        for seq in ("<MouseWheel>", "<Button-4>", "<Button-5>"):
            self.bind_all(seq, _wheel, add="+")
        return inner

    # ------------------------------------------------------------------
    # Sık kullanılanlar, hasta geçmişi, doz saati, kopyalama, sığma
    # ------------------------------------------------------------------
    def _refresh_favorites(self, records=None):
        if not hasattr(self, "fav_frame"):
            return
        names = ui_extras.top_drugs(records if records is not None else history.load_history(include_archived=False), limit=6)
        for child in self.fav_frame.winfo_children():
            child.destroy()
        if not names:
            self.fav_frame.pack_forget()
            return
        ttk.Label(self.fav_frame, text="⭐ Sık kullanılan:", style="CardBold.TLabel").pack(side="left", padx=(0, 6))
        for name in names:
            short = name if len(name) <= 24 else name[:23] + "…"
            ttk.Button(self.fav_frame, text=short, style="Pill.TButton", command=lambda n=name: self._pick_favorite(n)).pack(side="left", padx=1)
        if not self.fav_frame.winfo_ismapped():
            self.fav_frame.pack(fill="x", pady=(0, 6), after=self._fav_top_bar)

    def _pick_favorite(self, name: str):
        self.drug_var.set(name)
        self._on_drug_selected()
        self._show_status(f"✓ '{name}' seçildi.")

    def _open_patient_history(self):
        """Hastanın önceki etiketlerini listeler; çift tıkla forma yükler."""
        name = self.patient_var.get().strip()
        if not name:
            self._show_status("Önce hasta adını yazın ya da seçin.", is_error=True)
            self.patient_combo.focus_set()
            return
        records = history.get_patient_last_entries(name, limit=40)
        if not records:
            self._show_status(f"'{name}' için önceki etiket bulunamadı.", is_error=True)
            return
        top = tk.Toplevel(self)
        top.title(f"{name} — önceki ilaçlar")
        top.geometry("760x420")
        top.transient(self)
        card = ttk.Frame(top, style="Card.TFrame", padding=12)
        card.pack(fill="both", expand=True)
        ttk.Label(card, text=f"🕘 {name}: son {len(records)} etiket", font=(theme.FONT_FAMILY, 11, "bold"), style="Card.TLabel").pack(anchor="w", pady=(0, 8))
        cols = ("date", "drug", "instr")
        tree = ttk.Treeview(card, columns=cols, show="headings", height=12)
        for col, title, width in zip(cols, ("Tarih", "İlaç", "Kullanım Talimatı"), (110, 240, 360)):
            tree.heading(col, text=title)
            tree.column(col, width=width)
        for record in records:
            ts = str(record.get("timestamp") or "")
            tree.insert("", "end", values=(ts[:16].replace("T", " "), record.get("drug_name") or "", record.get("instructions") or ""))
        tree.pack(fill="both", expand=True)

        def _load(_event=None):
            selected = tree.selection()
            if not selected:
                return
            self._load_record_into_form(records[tree.index(selected[0])])
            top.destroy()

        tree.bind("<Double-Button-1>", _load)
        tree.bind("<Return>", _load)
        buttons = ttk.Frame(card, style="Card.TFrame")
        buttons.pack(fill="x", pady=(8, 0))
        ttk.Button(buttons, text="Forma Yükle", style="Primary.TButton", command=_load).pack(side="left")
        ttk.Button(buttons, text="Kapat", command=top.destroy).pack(side="right")
        self._patient_history_window = top

    def _add_dose_clock(self):
        """Talimata saat bilgisini ekler: seçili zamanlara ya da "2x1" gibi doz sayısına göre."""
        current = self.instructions_text.get("1.0", "end").strip()
        clock = ui_extras.dose_clock_text(self.dose_times, ui_extras.doses_per_day(current))
        if not clock:
            self._show_status("Saat eklemek için doz zamanı seçin ya da talimata '2x1' gibi bir doz yazın.", is_error=True)
            return
        self.instructions_text.delete("1.0", "end")
        self.instructions_text.insert("1.0", ui_extras.with_dose_clock(current, clock))
        self._refresh_preview()
        self._show_status(f"✓ {clock} talimata eklendi.")

    def _copy_instruction(self):
        text = self.instructions_text.get("1.0", "end").strip()
        if not text:
            self._show_status("Kopyalanacak talimat yok.", is_error=True)
            return
        self.clipboard_clear()
        self.clipboard_append(text)
        # Medula pano izleyicisi kendi kopyaladığımız metni reçete sanıp "yazdırılsın mı?" diye sormasın
        # (izleyiciyle aynı özet: _poll_clipboard_for_medula)
        self._last_medula_hash = hashlib.md5(text.encode("utf-8", errors="ignore")).hexdigest()
        self._show_status("✓ Talimat panoya kopyalandı.")

    def _update_fit_label(self):
        if not hasattr(self, "fit_label"):
            return
        status = ui_extras.fit_status(self.instructions_text.get("1.0", "end"), self.active_profile.get("label_template"))
        renk = theme.status_colors()
        colors = {"ok": theme.TEXT_MUTED, "warn": renk["warn_text"], "over": renk["err_fg"]}
        self.fit_label.config(text=ui_extras.fit_text(status), foreground=colors[status["level"]])

    # ------------------------------------------------------------------
    # İlaç Rehberi
    # ------------------------------------------------------------------
    def _open_rehber(self, sekme: str = "ilac", sorgu: str = ""):
        return rehber_ui.ac(self, sekme, sorgu)

    def _open_rehber_for_drug(self):
        """Formdaki ilacın bilgi kartını açar; ilaç yoksa rehberin ilk sayfasını."""
        return rehber_ui.ac(self, "ilac", self.drug_var.get().strip())

    def _update_rehber_hint(self):
        """İlaç seçilince altında kısa bilgi: etken madde, reçete türü, rapor gerekliliği."""
        if not hasattr(self, "rehber_hint"):
            return
        ad = self.drug_var.get().strip()
        kart = rehber.etken_madde_bul(ad) if ad else None
        if not kart:
            self.rehber_hint.config(text="")
            return
        tur = rehber.recete_turu(kart.get("recete"))
        kural = rehber.rapor_kurali(kart.get("rapor"))
        parcalar = [f"ℹ️ {kart['ad']}"]
        if kart.get("recete") != "normal":
            parcalar.append(f"⚠ {tur['ad']}")
        parcalar.append(f"📋 Rapor: {kural['sut']}" if kural else "Rapor gerekmez")
        self.rehber_hint.config(text="   ·   ".join(parcalar) + "   (ayrıntı için tıklayın)")

    # ------------------------------------------------------------------
    # Taslak ve geri alma
    # ------------------------------------------------------------------
    def _form_snapshot(self) -> dict:
        return {
            "patient": self.patient_var.get(),
            "drug": self.drug_var.get(),
            "package": self.package_var.get(),
            "purpose": self.purpose_var.get(),
            "note": self.note_var.get(),
            "end_date": self.end_date_var.get(),
            "refill_date": self.refill_date_var.get(),
            "storage": self.storage_var.get(),
            "staff": self.staff_var.get(),
            "lot": self.lot_var.get(),
            "skt": self.skt_var.get(),
            "instructions": self.instructions_text.get("1.0", "end").strip(),
            "detail": self.detail_text.get("1.0", "end").strip(),
            "copies": self._safe_copies(),
            "warning_tags": sorted(self.active_warning_tags),
            "dose_times": dict(self.dose_times),
            "food_status": self.food_status.get(),
            "print_barcode": bool(self.print_barcode_var.get()),
        }

    def _safe_copies(self) -> int:
        try:
            return int(self.copies_var.get())
        except (tk.TclError, ValueError):
            return 1

    def _apply_form_snapshot(self, snapshot: dict):
        snap = ui_extras.clean_snapshot(snapshot)
        if snap is None:
            return False
        for var, key in (
            (self.patient_var, "patient"), (self.drug_var, "drug"), (self.package_var, "package"),
            (self.purpose_var, "purpose"), (self.note_var, "note"), (self.end_date_var, "end_date"),
            (self.refill_date_var, "refill_date"), (self.storage_var, "storage"), (self.staff_var, "staff"),
            (self.lot_var, "lot"), (self.skt_var, "skt"),
        ):
            var.set(snap[key])
        self.copies_var.set(snap["copies"])
        for widget, key in ((self.instructions_text, "instructions"), (self.detail_text, "detail")):
            widget.delete("1.0", "end")
            widget.insert("1.0", snap[key])
        self.active_warning_tags = set(t for t in snap["warning_tags"] if t in self.warning_chip_buttons)
        for key, btn in self.warning_chip_buttons.items():
            btn.configure(style="ActiveWarningChip.TButton" if key in self.active_warning_tags else "WarningChip.TButton")
        for key, btn in self.dose_time_buttons.items():
            self.dose_times[key] = snap["dose_times"].get(key, False)
            btn.configure(style="ActiveTimeChip.TButton" if self.dose_times[key] else "TimeChip.TButton")
        self.food_status.set(snap["food_status"])
        for key, btn in self.food_buttons.items():
            btn.configure(style="ActiveTimeChip.TButton" if key == snap["food_status"] else "TimeChip.TButton")
        self.print_barcode_var.set(snap["print_barcode"])
        self._refresh_preview()
        return True

    def _auto_backup(self):
        """Günde bir kez sessizce yedek alır (son 7 gün saklanır); hata olursa program etkilenmez."""
        try:
            if backup.auto_backup():
                self._show_status("✓ Günlük otomatik yedek alındı (Ayarlar → Yedekleme).")
        except Exception:
            pass

    def _cancel_draft_restore(self):
        """Açılışta planlanan taslak geri yükleme kontrolünü iptal eder."""
        aid = getattr(self, "_draft_restore_after_id", None)
        if aid is not None:
            try:
                self.after_cancel(aid)
            except Exception:
                pass
            self._draft_restore_after_id = None

    def _has_pending_draft_decision(self) -> bool:
        """Kullanıcı bekleyen taslak geri yükleme kararını henüz vermediyse True."""
        return getattr(self, "_pending_draft", None) is not None

    def _save_form_draft(self):
        """Bekleyen karar veya tamamlanmamış açılış kontrolü varken mevcut taslağı korur."""
        if self._has_pending_draft_decision():
            return
        snapshot = self._form_snapshot()
        if not getattr(self, "_draft_restore_checked", True) and ui_extras.snapshot_is_empty(snapshot):
            return
        ui_extras.save_draft(snapshot)

    def _autosave_draft(self):
        """Yarım kalan formu belirli aralıklarla diske yazar (elektrik kesilse de kaybolmasın)."""
        self._autosave_after_id = None
        try:
            self._save_form_draft()
        except Exception:
            pass
        if not getattr(self, "_closing", False):
            self._autosave_after_id = self.after(AUTOSAVE_MS, self._autosave_draft)

    def _offer_draft_restore(self):
        self._draft_restore_after_id = None
        if getattr(self, "_closing", False):
            return
        self._draft_restore_checked = True
        draft = ui_extras.load_draft()
        if not draft or not ui_extras.snapshot_is_empty(self._form_snapshot()):
            return
        self._pending_draft = draft
        self.draft_banner_label.config(text=f"📝 Yarım kalan etiket bulundu: {ui_extras.draft_title(draft)}")
        self.draft_banner.pack(fill="x", pady=(0, 6), before=self._fav_top_bar)

    def _restore_draft(self):
        self._cancel_draft_restore()
        self._draft_restore_checked = True
        draft = getattr(self, "_pending_draft", None)
        self._pending_draft = None
        self.draft_banner.pack_forget()
        if draft and self._apply_form_snapshot(draft):
            self._show_status("✓ Yarım kalan etiket geri yüklendi.")

    def _discard_draft(self):
        self._cancel_draft_restore()
        self._draft_restore_checked = True
        self._pending_draft = None
        ui_extras.clear_draft()
        self.draft_banner.pack_forget()
        self._show_status("Yarım kalan etiket silindi.")

    def _restore_last_cleared(self):
        if not self._last_cleared:
            self._show_status("Geri getirilecek temizlenmiş form yok.", is_error=True)
            return
        snapshot, self._last_cleared = self._last_cleared, None
        self._apply_form_snapshot(snapshot)
        self._show_status("✓ Temizlenen form geri getirildi.")

    def _reprint_last(self):
        """En son basılan etiketi tekrar yazdırır."""
        if hasattr(self, "history_search_var") and self.history_search_var.get():
            self.history_search_var.set("")
        items = self.history_tree.get_children()
        if not items:
            self._show_status("Henüz basılmış etiket yok.", is_error=True)
            return
        self.history_tree.selection_set(items[0])
        self._reprint_selected_history()

    # ------------------------------------------------------------------
    # Komut arama (Ctrl+K)
    # ------------------------------------------------------------------
    def _command_list(self) -> list:
        return [
            ("Etiketi yazdır", "F12", self._on_print),
            ("PDF olarak kaydet", "Ctrl+S", self._on_save_pdf),
            ("Son etiketi tekrar yazdır", "Ctrl+L", self._reprint_last),
            ("Formu temizle", "Esc", self._clear_form),
            ("Temizlenen formu geri getir", "Ctrl+Shift+Z", self._restore_last_cleared),
            ("Teslim fişi bas", "F9", self._on_print_receipt),
            ("Hasta kullanım çizelgesi (A4)", "F8", self._on_print_patient_schedule),
            ("Gün sonu özeti", "", self._on_z_report),
            ("Kargo etiketi", "", self._open_cargo_label),
            ("Test etiketi bas", "", self._print_test_label),
            ("Reçeteyi panodan çek (Medula)", "Ctrl+M", self._quick_paste_from_clipboard),
            ("Medula çekim penceresi", "", self._open_medula_bridge_dialog),
            ("Hastanın önceki ilaçları", "", self._open_patient_history),
            ("İlaç rehberi (ilaç bilgisi)", "Ctrl+R", self._open_rehber),
            ("Seçili ilacın bilgisi ve rapor kuralı", "", self._open_rehber_for_drug),
            ("Rapor kuralları (SUT özeti)", "", lambda: self._open_rehber("rapor")),
            ("Reçete türleri (yeşil, kırmızı, turuncu, mor)", "", lambda: self._open_rehber("recete")),
            ("Majistral formüller ve hazırlama", "", lambda: self._open_rehber("majistral")),
            ("Eczacılık hesapları (yüzde, seyreltme, çocuk dozu)", "", lambda: self._open_rehber("hesap")),
            ("Etkileşim kontrolü", "", lambda: self._open_rehber("etkilesim")),
            ("Talimata doz saati ekle", "", self._add_dose_clock),
            ("Talimatı panoya kopyala", "", self._copy_instruction),
            ("WhatsApp / SMS danışmanlık metni", "", self._open_counseling_dialog),
            ("Majistral (eczanede hazırlanan) mod", "", self._apply_majistral_mode),
            ("Pediatrik (çocuk) modu aç / kapat", "", self._toggle_pediatric_mode),
            ("Önizlemeyi büyüt", "", self._open_zoom_preview),
            ("Tam ekran aç / kapat", "Alt+Enter", self._toggle_fullscreen),
            ("Dashboard (özet panel)", "F11", self._open_dashboard),
            ("Admin paneli (ilaç listesi, stok, yedek, profil)", "", self._open_admin_panel),
            ("Klavye kısayolları", "F1", self._show_shortcut_help),
            ("Hakkında", "", self._show_about),
        ]

    def _open_command_palette(self):
        """Bütün işlemleri yazarak bulup çalıştırmak için küçük arama penceresi."""
        existing = getattr(self, "_palette", None)
        if existing is not None and existing.winfo_exists():
            existing.lift()
            return
        top = tk.Toplevel(self)
        top.title("Komut Ara")
        top.transient(self)
        top.geometry(f"520x380+{self.winfo_rootx() + max(40, (self.winfo_width() - 520) // 2)}+{self.winfo_rooty() + 90}")
        card = ttk.Frame(top, style="Card.TFrame", padding=12)
        card.pack(fill="both", expand=True)
        ttk.Label(card, text="🔎 Ne yapmak istiyorsunuz?", font=(theme.FONT_FAMILY, 11, "bold"), style="Card.TLabel").pack(anchor="w")
        query = tk.StringVar()
        entry = ttk.Entry(card, textvariable=query)
        entry.pack(fill="x", pady=(6, 6))
        box = tk.Listbox(card, activestyle="none", font=(theme.FONT_FAMILY, 10), height=12, exportselection=False)
        box.pack(fill="both", expand=True)
        ttk.Label(card, text="↑↓ seç · Enter çalıştır · Esc kapat", style="Muted.TLabel").pack(anchor="w", pady=(6, 0))
        commands = self._command_list()
        shown = []

        def _fill(*_):
            shown[:] = ui_extras.filter_commands(commands, query.get())
            box.delete(0, "end")
            for name, key, _fn in shown:
                box.insert("end", f"{name}   [{key}]" if key else name)
            if shown:
                box.selection_set(0)

        def _move(delta):
            if not shown:
                return "break"
            current = box.curselection()
            index = min(len(shown) - 1, max(0, (current[0] if current else 0) + delta))
            box.selection_clear(0, "end")
            box.selection_set(index)
            box.see(index)
            return "break"

        def _run(_event=None):
            current = box.curselection()
            if not shown or not current:
                return "break"
            action = shown[current[0]][2]
            top.destroy()
            self.after(10, action)
            return "break"

        query.trace_add("write", _fill)
        entry.bind("<Down>", lambda e: _move(1))
        entry.bind("<Up>", lambda e: _move(-1))
        entry.bind("<Return>", _run)
        box.bind("<Double-Button-1>", _run)
        box.bind("<Return>", _run)
        top.bind("<Escape>", lambda e: top.destroy())
        _fill()
        entry.focus_set()
        self._palette = top
        self._palette_query = query
        self._palette_run = _run

    def _show_about(self):
        messagebox.showinfo(
            "Hakkında",
            f"Eczane İlaç Etiketi Programı — Sürüm {__version__}\n\n"
            "Bağımsız, ücretsiz ve açık kaynak (MIT) bir masaüstü uygulamasıdır.\n"
            "Hesap, bulut, abonelik gerektirmez — tüm veriler yerel bilgisayarınızda saklanır.\n\n"
            "Kaynak Kod ve Güncellemeler:\n"
            "https://github.com/Bluetwinklez/eczane-etiket",
        )

    def _open_admin_panel(self):
        if self.active_profile.get("pin_hash"):
            pin = simpledialog.askstring("Admin Paneli", "PIN girin:", show="*")
            if pin is None:
                return
            if not profiles.verify_pin(self.active_profile, pin):
                messagebox.showerror("Hatalı PIN", "Girilen PIN yanlış.")
                return
        from .admin_panel import open_admin_panel

        open_admin_panel(self, on_close=self._on_admin_panel_closed)

    def _on_admin_panel_closed(self):
        self.active_profile = profiles.get_active_profile()
        self._update_profile_display()
        self.selected_printer_var.set(self.active_profile.get("default_printer") or "(Varsayılan Yazıcı)")
        sablon = self.active_profile.get("label_template", "thermal_50x30")
        self.header_template_var.set(profiles.LABEL_TEMPLATES.get(sablon, profiles.LABEL_TEMPLATES["thermal_50x30"]))
        tema = theme.normalize_theme_key(self.active_profile.get("theme", theme.DEFAULT_THEME))
        self.theme_var.set(theme.THEME_LABELS[tema])
        self._apply_profile_theme(tema)
        self.drug_list = data.load_drug_list()
        self.drug_combo["values"] = [d["name"] for d in self.drug_list]
        self.staff_combo["values"] = staff.load_staff()
        self._refresh_preview()


def main():
    app = App()
    app.mainloop()


if __name__ == "__main__":
    main()
