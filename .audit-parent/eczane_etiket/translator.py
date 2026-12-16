"""Çoklu Dil Etiket Talimatı Çeviri Motoru (Multi-language Prescription Engine).

Türkçe yazılmış kullanım talimatlarını (ör. "Günde 2x1 Aç Karnına Yutulacak")
yabancı hastalar ve turistler için 4 ana dile hatasız ve klinik standartlarda çevirir:
- 🇬🇧 İngilizce (EN)
- 🇸🇾 Arapça (AR)
- 🇩🇪 Almanca (DE)
- 🇷🇺 Rusça (RU)
"""

import re
from typing import Dict, Optional

from .metin import tr_fold

# Sözlük tabanlı klinik talimat çevirileri
TRANSLATIONS: Dict[str, Dict[str, str]] = {
    # Açlık / Tokluk
    "tok": {
        "en": "After meals (Full stomach)",
        "ar": "بعد الأكل (على معدة ممتلئة)",
        "de": "Nach den Mahlzeiten (nach dem Essen)",
        "ru": "После еды",
    },
    "aç": {
        "en": "Before meals (Empty stomach)",
        "ar": "قبل الأكل (على معدة فارغة)",
        "de": "Vor den Mahlzeiten (nüchtern)",
        "ru": "До еды (натощак)",
    },
    "fark etmez": {
        "en": "With or without food",
        "ar": "مع أو بدون طعام",
        "de": "Mit oder ohne Nahrung",
        "ru": "Независимо от приема пищи",
    },
    # Doz Zamanları
    "sabah": {"en": "Morning", "ar": "صباحاً", "de": "Morgens", "ru": "Утром"},
    "öğle": {"en": "Noon", "ar": "ظهراً", "de": "Mittags", "ru": "В обед"},
    "akşam": {"en": "Evening", "ar": "مساءً", "de": "Abends", "ru": "Вечером"},
    "gece": {"en": "Night / Bedtime", "ar": "ليلاً / قبل النوم", "de": "Nachts / Vor dem Schlafen", "ru": "На ночь / Перед сном"},
    # Uygulama Şekilleri
    "yutulacak": {"en": "to be swallowed with water", "ar": "يُبلع بالماء", "de": "mit Wasser schlucken", "ru": "проглатывать, запивая водой"},
    "emilecek": {"en": "to be dissolved in mouth", "ar": "يُمص في الفم", "de": "im Mund zergehen lassen", "ru": "рассасывать во рту"},
    "çiğnenecek": {"en": "to be chewed", "ar": "يُمضغ جيدا", "de": "kauen", "ru": "разжевывать"},
    "içilecek": {"en": "to be taken orally", "ar": "يُشرب عن طريق الفم", "de": "einnehmen", "ru": "принимать внутрь"},
    "sürülecek": {"en": "apply externally to skin", "ar": "يُدهن موضعياً على الجلد", "de": "äußerlich auf die Haut auftragen", "ru": "наносить наружно на кожу"},
    "damlatılacak": {"en": "instill drops", "ar": "يُقطر", "de": "einträufeln", "ru": "закапывать"},
    "solunacak": {"en": "to be inhaled", "ar": "يُستنشق", "de": "inhalieren", "ru": "ингалировать"},
    "çalkalayınız": {"en": "Shake well before use", "ar": "رج العبوة جيداً قبل الاستعمال", "de": "Vor Gebrauch gut schütteln", "ru": "Хорошо встряхнуть перед употреблением"},
}

# Birimler: clinical.parse_daily_dose birim kodlari ("" = birimsiz doz)
_UNITS = {
    "": {"en": "dose", "de": "Dosis", "ru": "доза", "ar": "جرعة"},
    "tablet": {"en": "tablet", "de": "Tablette", "ru": "таблетка", "ar": "قرص"},
    "tb": {"en": "tablet", "de": "Tablette", "ru": "таблетка", "ar": "قرص"},
    "kapsul": {"en": "capsule", "de": "Kapsel", "ru": "капсула", "ar": "كبسولة"},
    "kap": {"en": "capsule", "de": "Kapsel", "ru": "капсула", "ar": "كبسولة"},
    "draje": {"en": "coated tablet", "de": "Dragee", "ru": "драже", "ar": "حبة"},
    "ml": {"en": "ml", "de": "ml", "ru": "мл", "ar": "مل"},
    "olcek": {"en": "measuring spoon (5 ml)", "de": "Messlöffel (5 ml)", "ru": "мерная ложка (5 мл)", "ar": "ملعقة قياس (5 مل)"},
    "kasik": {"en": "spoon (5 ml)", "de": "Löffel (5 ml)", "ru": "ложка (5 мл)", "ar": "ملعقة (5 مل)"},
    "damla": {"en": "drops", "de": "Tropfen", "ru": "капли", "ar": "قطرات"},
    "puf": {"en": "puffs", "de": "Hübe", "ru": "вдохи", "ar": "بخات"},
    "adet": {"en": "unit", "de": "Stück", "ru": "шт.", "ar": "وحدة"},
}


def _number(value: float, lang: str) -> str:
    if abs(value - 0.5) < 1e-9:
        return "1/2"
    if abs(value - 0.25) < 1e-9:
        return "1/4"
    if abs(value - round(value)) < 1e-9:
        return str(int(round(value)))
    text = f"{value:.2f}".rstrip("0").rstrip(".")
    return text if lang == "en" else text.replace(".", ",")


def _frequency(freq: float, lang: str) -> str:
    """Günde kaç kez; tam sayı değilse "her N saatte bir"."""
    if abs(freq - round(freq)) > 1e-9:
        hours = _number(24 / freq, lang)
        return {"en": f"every {hours} hours", "de": f"alle {hours} Stunden", "ru": f"каждые {hours} ч", "ar": f"كل {hours} ساعات"}[lang]
    n = int(round(freq))
    every = f" (every {24 // n} hours)" if lang == "en" and n > 1 and 24 % n == 0 else ""
    if lang == "en":
        return ("1 time a day" if n == 1 else f"{n} times a day") + every
    if lang == "de":
        return f"{n}-mal täglich" + (f" (alle {24 // n} Stunden)" if n > 1 and 24 % n == 0 else "")
    if lang == "ru":
        word = "раз" if n == 1 or n >= 5 else "раза"
        return f"{n} {word} в день" + (f" (каждые {24 // n} часов)" if n > 1 and 24 % n == 0 else "")
    return "مرة واحدة يومياً" if n == 1 else "مرتين يومياً" if n == 2 else f"{n} مرات يومياً"


def _dose_text(instruction: str, lang: str) -> Optional[str]:
    """"2x1,5", "3x1/2", "günde 3 kez 2 tablet", "8 saatte bir", "3x5 ml" → hedef dilde doz.

    Doz okunamazsa None (yanlış doz yazmaktansa doz hiç yazılmaz)."""
    from .clinical import parse_daily_dose

    parsed = parse_daily_dose(instruction)
    if not parsed:
        return None
    unit = _UNITS.get(parsed["unit"], _UNITS[""])[lang]
    amount = _number(parsed["per_dose"], lang)
    freq = _frequency(parsed["freq"], lang)
    # Miktar talimatta yazmıyorsa ("günde 2 kez") uydurulmaz: yalnızca sıklık
    folded = tr_fold(instruction)
    explicit = re.search(r"\d+\s*[x*]\s*\S", folded) or re.search(r"(kez|defa|kere|sefer|saatte bir|saatte 1)\s*(\d|yarim|ceyrek|½|¼)", folded)
    if not explicit:
        return freq
    if lang == "en":
        plural = "s" if parsed["unit"] in ("", "tablet", "tb", "kapsul", "kap", "draje", "adet") and parsed["per_dose"] > 1 else ""
        return f"{freq}, {amount} {unit}{plural} each time"
    if lang == "de":
        return f"{freq}, je {amount} {unit}"
    if lang == "ru":
        return f"{freq}, разовая доза: {amount} ({unit})"
    return f"{freq}، الجرعة: {amount} ({unit})"


def _has_word(folded: str, word: str) -> bool:
    """Türkçe harf kuralıyla sadeleştirilmiş metinde tam sözcük (ör. "tok" "doktor" içinde sayılmaz)."""
    return re.search(r"(?<![0-9a-z])" + re.escape(tr_fold(word)) + r"(?![0-9a-z])", folded) is not None


def translate_instruction(text: str, target_lang: str = "en") -> str:
    """Verilen Türkçe talimat metnini hedef dile çevirir.

    Desteklenen diller: 'en' (İngilizce), 'ar' (Arapça), 'de' (Almanca), 'ru' (Rusça).
    Hedef dil 'tr' ise metin aynen döner. Doz kesirli ve birimli okunur ("2x1,5", "3x1/2", "3x5 ml");
    okunamayan doz yazılmaz. Sözcükler Türkçe harf kuralıyla ve tam sözcük olarak aranır
    ("DOKTOR" içindeki "tok" ya da "İLAÇ" içindeki "aç" tokluk/açlık sayılmaz; "İÇİLECEK" tanınır).
    """
    if not text:
        return text

    target_lang = str(target_lang or "en").strip().lower()
    if target_lang == "tr":
        return text
    if target_lang not in ("en", "ar", "de", "ru"):
        target_lang = "en"

    folded = tr_fold(text)
    translated_parts = []

    # 1. Doz (sıklık ve her seferde ne kadar)
    dose = _dose_text(text, target_lang)
    if dose:
        translated_parts.append(dose)

    # 2. Doz zamanları
    times = [TRANSLATIONS[k][target_lang] for k in ("sabah", "öğle", "akşam", "gece") if _has_word(folded, k)]
    if times:
        translated_parts.append(" + ".join(times))

    # 3. Açlık / Tokluk ("aç karnına", "tok karnına", "açken", "tokken", "yemekten önce/sonra")
    tok = _has_word(folded, "tok") or _has_word(folded, "tokken") or "yemekten sonra" in folded
    ac = _has_word(folded, "aç") or _has_word(folded, "açken") or "yemekten once" in folded
    if _has_word(folded, "fark etmez") or (tok and ac):
        translated_parts.append(TRANSLATIONS["fark etmez"][target_lang])
    elif tok:
        translated_parts.append(TRANSLATIONS["tok"][target_lang])
    elif ac:
        translated_parts.append(TRANSLATIONS["aç"][target_lang])

    # 4. Uygulama Şekli
    for method_key in ("yutulacak", "emilecek", "çiğnenecek", "içilecek", "sürülecek", "damlatılacak", "solunacak"):
        if _has_word(folded, method_key):
            translated_parts.append(TRANSLATIONS[method_key][target_lang])
            break

    # 5. Özel ikazlar
    if re.search(r"(?<![a-z])calkala", folded):
        translated_parts.append(TRANSLATIONS["çalkalayınız"][target_lang])

    if not translated_parts:
        # Eşleşme yoksa: hekim/eczacı talimatı + özgün metin
        prefix = {
            "en": "Take as directed by doctor/pharmacist: ",
            "ar": "حسب تعليمات الطبيب أو الصيدلي: ",
            "de": "Gemäß ärztlicher Anweisung einnehmen: ",
            "ru": "Принимать по назначению врача: ",
        }
        return prefix.get(target_lang, "") + text

    return " - ".join(translated_parts)


def get_supported_languages() -> dict:
    return {
        "tr": "🇹🇷 Türkçe",
        "en": "🇬🇧 English",
        "ar": "🇸🇾 العربية",
        "de": "🇩🇪 Deutsch",
        "ru": "🇷🇺 Русский",
    }
