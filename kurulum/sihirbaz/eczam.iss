; Eczam kurulum sihirbazı (Inno Setup 6.3+).
; Tek dosya: Eczam-Kurulum.exe. İçinde Eczam Programı (web paneli + gömülü Node.js) ve
; Eczane Etiket programı bulunur. İnternet, Python, Node.js ya da Git gerekmez.
;
; Derleme (Windows):  kurulum\sihirbaz\paket-hazirla.ps1  ardından
;   iscc /DSurum=2026.12.8 /DSurumSayi=2026.12.8.0 kurulum\sihirbaz\eczam.iss
; Paket klasörü "paket", çıktı "cikti\Eczam-Kurulum.exe" (ikisi de depo kökünde, depoya girmez).

#ifndef Surum
  #define Surum "0.0.0"
#endif
#ifndef SurumSayi
  #define SurumSayi "0.0.0.0"
#endif
#ifndef Kaynak
  #define Kaynak "..\..\paket"
#endif

[Setup]
AppId={{1A8B31AA-6576-4F25-9BAA-F4C2EDEE943A}
AppName=Eczam
AppVersion={#Surum}
AppVerName=Eczam {#Surum}
AppPublisher=Eczam
AppPublisherURL=https://github.com/Bluetwinklez/eczane-etiket
AppSupportURL=https://github.com/Bluetwinklez/eczane-etiket
AppUpdatesURL=https://github.com/Bluetwinklez/eczane-etiket/releases/latest
VersionInfoVersion={#SurumSayi}
VersionInfoProductName=Eczam
VersionInfoDescription=Eczam Kurulum Sihirbazı
; Yönetici yetkisi istemez: yalnızca bu kullanıcı için kurar (veritabanı program klasöründe yazılabilir kalır).
PrivilegesRequired=lowest
DefaultDirName={autopf}\Eczam
DefaultGroupName=Eczam
DisableProgramGroupPage=yes
DisableWelcomePage=no
UsePreviousAppDir=yes
WizardStyle=modern
WizardImageFile=buyuk.bmp,buyuk-2x.bmp
WizardSmallImageFile=kucuk.bmp,kucuk-2x.bmp
SetupIconFile=..\eczam.ico
UninstallDisplayIcon={app}\kurulum\eczam.ico
UninstallDisplayName=Eczam
InfoBeforeFile=bilgi.txt
OutputDir=..\..\cikti
OutputBaseFilename=Eczam-Kurulum
Compression=lzma2/max
SolidCompression=yes
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
ShowLanguageDialog=no
; Çalışan sunucu ve etiket programı kurulumdan önce kod bölümünde kapatılır.
CloseApplications=no

[Languages]
Name: "tr"; MessagesFile: "compiler:Languages\Turkish.isl"

[Messages]
tr.WelcomeLabel1=Eczam kurulumuna hoş geldiniz
tr.WelcomeLabel2=Bu sihirbaz Eczam {#Surum} sürümünü bilgisayarınıza kurar.%n%nİnternet bağlantısı ya da başka bir program gerekmez; gereken her şey bu dosyanın içindedir.%n%nDaha önce kurduysanız üzerine kurabilirsiniz: verileriniz korunur.
tr.FinishedHeadingLabel=Eczam kuruldu
tr.FinishedLabel=Kurulum tamamlandı. Programı masaüstündeki ya da Başlat menüsündeki Eczam simgesiyle açabilirsiniz.%n%nİlk açılışta Windows Güvenlik Duvarı izin sorarsa "İzin ver" deyin; telefondan bağlanmak için gerekir.

[Types]
Name: "tam"; Description: "Tam kurulum (önerilen)"
Name: "ozel"; Description: "Özel kurulum"; Flags: iscustom

[Components]
Name: "panel"; Description: "Eczam Programı: satış, stok, reçete, raporlar (tarayıcıda açılır)"; Types: tam ozel
Name: "etiket"; Description: "Eczane Etiket: ilaç etiketi, teslim fişi ve İlaç Rehberi"; Types: tam ozel

[Tasks]
Name: "masaustu"; Description: "Masaüstüne kısayol koy"; GroupDescription: "Kısayollar:"
Name: "acilis"; Description: "Bilgisayar açılınca Eczam sunucusunu arka planda başlat (önerilen)"; GroupDescription: "Başlangıç:"; Components: panel

[Dirs]
; Veriler (veritabanı, yedekler, sertifika) kaldırma sırasında kendiliğinden silinmez.
Name: "{app}\web\data"; Flags: uninsneveruninstall; Components: panel

[InstallDelete]
; Üzerine kurulumda eski sürümün program dosyaları temizlenir; web\data ve web\.env dokunulmadan kalır.
Type: filesandordirs; Name: "{app}\web\node_modules"
Type: filesandordirs; Name: "{app}\web\server"
Type: filesandordirs; Name: "{app}\web\public"
Type: filesandordirs; Name: "{app}\node"
Type: filesandordirs; Name: "{app}\etiket"

[Files]
Source: "{#Kaynak}\surum.json"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Kaynak}\kurulum\*"; DestDir: "{app}\kurulum"; Flags: ignoreversion
Source: "{#Kaynak}\node\*"; DestDir: "{app}\node"; Flags: ignoreversion recursesubdirs createallsubdirs; Components: panel
Source: "{#Kaynak}\web\*"; DestDir: "{app}\web"; Excludes: "\data\*,\.env"; Flags: ignoreversion recursesubdirs createallsubdirs; Components: panel
Source: "{#Kaynak}\etiket\*"; DestDir: "{app}\etiket"; Flags: ignoreversion recursesubdirs createallsubdirs; Components: etiket

[Icons]
Name: "{autoprograms}\Eczam\Eczam"; Filename: "{app}\kurulum\eczam-baslat.bat"; WorkingDir: "{app}\kurulum"; IconFilename: "{app}\kurulum\eczam.ico"; Comment: "Eczam Programını aç"; Flags: runminimized; Components: panel
Name: "{autoprograms}\Eczam\Eczam Sunucusunu Durdur"; Filename: "{app}\kurulum\eczam-durdur.bat"; WorkingDir: "{app}\kurulum"; IconFilename: "{app}\kurulum\eczam.ico"; Components: panel
Name: "{autoprograms}\Eczam\Telefon Bağlantısına İzin Ver"; Filename: "{app}\kurulum\eczam-guvenlik-duvari.bat"; WorkingDir: "{app}\kurulum"; IconFilename: "{app}\kurulum\eczam.ico"; Comment: "Windows Güvenlik Duvarında Eczam portlarını yerel ağa açar"; Components: panel
Name: "{autoprograms}\Eczam\Eczam Güncelle"; Filename: "{app}\kurulum\eczam-guncelle.bat"; WorkingDir: "{app}\kurulum"; IconFilename: "{app}\kurulum\eczam.ico"; Components: panel
Name: "{autoprograms}\Eczam\Eczane Etiket"; Filename: "{app}\etiket\EczaneEtiket.exe"; WorkingDir: "{app}\etiket"; Comment: "İlaç etiketi programı"; Components: etiket
Name: "{autoprograms}\Eczam\Eczam'ı Kaldır"; Filename: "{uninstallexe}"
Name: "{autodesktop}\Eczam"; Filename: "{app}\kurulum\eczam-baslat.bat"; WorkingDir: "{app}\kurulum"; IconFilename: "{app}\kurulum\eczam.ico"; Comment: "Eczam Programını aç"; Flags: runminimized; Tasks: masaustu; Components: panel
Name: "{autodesktop}\Eczane Etiket"; Filename: "{app}\etiket\EczaneEtiket.exe"; WorkingDir: "{app}\etiket"; Comment: "İlaç etiketi programı"; Tasks: masaustu; Components: etiket
Name: "{userstartup}\Eczam Sunucu"; Filename: "{sys}\wscript.exe"; Parameters: """{app}\kurulum\eczam-gizli-baslat.vbs"""; WorkingDir: "{app}\kurulum"; IconFilename: "{app}\kurulum\eczam.ico"; Comment: "Eczam sunucusu (arka plan)"; Tasks: acilis; Components: panel

[Run]
Filename: "{app}\kurulum\eczam-guvenlik-duvari.bat"; Parameters: "sessiz"; WorkingDir: "{app}\kurulum"; Description: "Telefonun bağlanabilmesi için Windows Güvenlik Duvarında izin ver (yönetici onayı istenir)"; Flags: postinstall waituntilterminated skipifsilent runhidden; Components: panel
Filename: "{app}\kurulum\eczam-baslat.bat"; WorkingDir: "{app}\kurulum"; Description: "Eczam Programını şimdi aç"; Flags: postinstall nowait skipifsilent shellexec runminimized; Components: panel
Filename: "{app}\etiket\EczaneEtiket.exe"; WorkingDir: "{app}\etiket"; Description: "Eczane Etiket programını şimdi aç"; Flags: postinstall nowait skipifsilent unchecked; Components: etiket

[UninstallRun]
Filename: "{app}\kurulum\eczam-guvenlik-duvari.bat"; Parameters: "kaldir"; Flags: runhidden waituntilterminated; RunOnceId: "EczamGuvenlikDuvari"
Filename: "{cmd}"; Parameters: "/c """"{app}\kurulum\eczam-durdur.bat"" sessiz"""; Flags: runhidden; RunOnceId: "EczamDurdur"

[Code]
var
  TasimaSayfasi: TInputOptionWizardPage;
  EskiKurulum: String;

{ Daha önce PowerShell betiğiyle (git ile) yapılmış kurulumun veri klasörü: %USERPROFILE%\Eczam\web\data }
function EskiVeriKlasoru(): String;
begin
  Result := ExpandConstant('{%USERPROFILE}') + '\Eczam\web\data';
end;

function EskiKurulumVar(): Boolean;
begin
  Result := FileExists(EskiVeriKlasoru() + '\eczane.db');
end;

{ Yeni kurulum klasöründe henüz veritabanı yoksa ve eski kurulum başka bir klasördeyse taşıma önerilir. }
function TasimaGerekli(): Boolean;
begin
  Result := EskiKurulumVar()
    and (CompareText(RemoveBackslash(ExpandConstant('{app}')), ExpandConstant('{%USERPROFILE}') + '\Eczam') <> 0)
    and not FileExists(ExpandConstant('{app}') + '\web\data\eczane.db');
end;

procedure InitializeWizard();
begin
  TasimaSayfasi := CreateInputOptionPage(wpSelectTasks,
    'Eski kurulum bulundu',
    'Bu bilgisayarda daha önce kurulmuş bir Eczam var.',
    'Eski kurulumdaki veriler (veritabanı, yedekler, ayarlar) yeni kuruluma kopyalanabilir. ' +
    'Eski klasör silinmez; her şey yolunda gidince kendiniz silebilirsiniz.',
    False, False);
  TasimaSayfasi.Add('Verilerimi yeni kuruluma taşı (önerilen)');
  TasimaSayfasi.Values[0] := True;
end;

function ShouldSkipPage(PageID: Integer): Boolean;
begin
  Result := False;
  if PageID = TasimaSayfasi.ID then
    Result := not (WizardIsComponentSelected('panel') and TasimaGerekli());
end;

function NextButtonClick(CurPageID: Integer): Boolean;
begin
  Result := True;
  if CurPageID = wpSelectComponents then
    if not (WizardIsComponentSelected('panel') or WizardIsComponentSelected('etiket')) then
    begin
      MsgBox('En az bir program seçmelisiniz.', mbError, MB_OK);
      Result := False;
    end;
end;

procedure Calistir(Dosya, Parametre: String);
var
  Kod: Integer;
begin
  Exec(Dosya, Parametre, '', SW_HIDE, ewWaitUntilTerminated, Kod);
end;

{ Çalışan sunucuyu ve etiket programını kapatır; yoksa dosyalar kilitli kalır ve kurulum yarım kalır. }
procedure CalisanlariKapat(Klasor: String);
begin
  if FileExists(Klasor + '\kurulum\eczam-durdur.bat') then
    Calistir(ExpandConstant('{cmd}'), '/c ""' + Klasor + '\kurulum\eczam-durdur.bat" sessiz"');
  Calistir(ExpandConstant('{sys}\taskkill.exe'), '/F /IM EczaneEtiket.exe');
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := '';
  CalisanlariKapat(ExpandConstant('{app}'));
  { Sunucunun yeniden başlatma döngüsü kapansın, dosya kilitleri bırakılsın. }
  Sleep(1500);
  EskiKurulum := '';
  if WizardIsComponentSelected('panel') and TasimaGerekli() and TasimaSayfasi.Values[0] then
  begin
    EskiKurulum := ExpandConstant('{%USERPROFILE}') + '\Eczam';
    { Kopyalama sırasında veritabanı değişmesin diye eski sunucu da durdurulur. }
    CalisanlariKapat(EskiKurulum);
    Sleep(1500);
  end;
end;

{ Klasörü alt klasörleriyle kopyalar; var olan dosyanın üzerine yazmaz. }
function KlasorKopyala(Kaynak, Hedef: String): Boolean;
var
  Bulunan: TFindRec;
begin
  Result := True;
  if not ForceDirectories(Hedef) then
  begin
    Result := False;
    Exit;
  end;
  if FindFirst(Kaynak + '\*', Bulunan) then
  begin
    try
      repeat
        if (Bulunan.Name <> '.') and (Bulunan.Name <> '..') then
        begin
          if Bulunan.Attributes and FILE_ATTRIBUTE_DIRECTORY <> 0 then
          begin
            if not KlasorKopyala(Kaynak + '\' + Bulunan.Name, Hedef + '\' + Bulunan.Name) then
              Result := False;
          end
          else if (Bulunan.Name <> 'durdur.bayrak') and not FileExists(Hedef + '\' + Bulunan.Name) then
          begin
            if not FileCopy(Kaynak + '\' + Bulunan.Name, Hedef + '\' + Bulunan.Name, True) then
              Result := False;
          end;
        end;
      until not FindNext(Bulunan);
    finally
      FindClose(Bulunan);
    end;
  end;
end;

procedure CurStepChanged(CurStep: TSetupStep);
var
  Yeni: String;
begin
  if (CurStep = ssPostInstall) and (EskiKurulum <> '') then
  begin
    Yeni := ExpandConstant('{app}');
    if KlasorKopyala(EskiKurulum + '\web\data', Yeni + '\web\data') then
    begin
      if FileExists(EskiKurulum + '\web\.env') and not FileExists(Yeni + '\web\.env') then
        FileCopy(EskiKurulum + '\web\.env', Yeni + '\web\.env', True);
      { Eski kurulumun açılış kısayolu eski klasörü gösterir; iki sunucu birden açılmasın. }
      if not WizardIsTaskSelected('acilis') then
        DeleteFile(ExpandConstant('{userstartup}') + '\Eczam Sunucu.lnk');
      DeleteFile(ExpandConstant('{userdesktop}') + '\Eczam Güncelle.lnk');
    end
    else
      MsgBox('Eski kurulumdaki veriler kopyalanamadı. Eski klasör yerinde duruyor: ' + EskiKurulum + #13#10 +
        'Kurulum tamamlandıktan sonra "web\data" klasörünü elle kopyalayabilirsiniz.', mbError, MB_OK);
  end;
end;

{ Kaldırırken veriler sorulmadan silinmez. Sessiz kaldırmada hiç silinmez. }
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  Veri: String;
begin
  if CurUninstallStep = usPostUninstall then
  begin
    Veri := ExpandConstant('{app}') + '\web\data';
    if DirExists(Veri) and not UninstallSilent() then
    begin
      if MsgBox('Eczane verileriniz (veritabanı, yedekler, ayarlar) şu klasörde duruyor:' + #13#10 + Veri + #13#10#13#10 +
        'Bu veriler de silinsin mi?' + #13#10 + '"Hayır" derseniz veriler korunur; programı yeniden kurunca kaldığınız yerden devam edersiniz.',
        mbConfirmation, MB_YESNO or MB_DEFBUTTON2) = IDYES then
        DelTree(ExpandConstant('{app}'), True, True, True);
    end;
  end;
end;
