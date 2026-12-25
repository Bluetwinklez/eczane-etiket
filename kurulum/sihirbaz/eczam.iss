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
Name: "acilis"; Description: "Bilgisayar açılınca, oturum açılmadan Eczam sunucusunu başlat"; GroupDescription: "Başlangıç (görevi kaydetmek için yönetici onayı gerekebilir):"; Components: panel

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
Source: "{#Kaynak}\node\node.exe"; Flags: dontcopy
Source: "{#Kaynak}\web\server\guncelleme-yedegi.js"; Flags: dontcopy
Source: "{#Kaynak}\surum.json"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Kaynak}\CHANGELOG.md"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#Kaynak}\kurulum\*"; DestDir: "{app}\kurulum"; Flags: ignoreversion
Source: "{#Kaynak}\node\*"; DestDir: "{app}\node"; Flags: ignoreversion recursesubdirs createallsubdirs; Components: panel
Source: "{#Kaynak}\web\*"; DestDir: "{app}\web"; Excludes: "\data\*,\.env"; Flags: ignoreversion recursesubdirs createallsubdirs; Components: panel
Source: "{#Kaynak}\etiket\*"; DestDir: "{app}\etiket"; Flags: ignoreversion recursesubdirs createallsubdirs; Components: etiket

[Icons]
Name: "{autoprograms}\Eczam\Eczam"; Filename: "{app}\kurulum\eczam-baslat.bat"; WorkingDir: "{app}\kurulum"; IconFilename: "{app}\kurulum\eczam.ico"; Comment: "Eczam Programını aç"; Flags: runminimized; Components: panel
Name: "{autoprograms}\Eczam\Eczam Sunucusunu Durdur"; Filename: "{app}\kurulum\eczam-durdur.bat"; WorkingDir: "{app}\kurulum"; IconFilename: "{app}\kurulum\eczam.ico"; Components: panel
Name: "{autoprograms}\Eczam\Telefon Bağlantısına İzin Ver"; Filename: "{app}\kurulum\eczam-guvenlik-duvari.bat"; WorkingDir: "{app}\kurulum"; IconFilename: "{app}\kurulum\eczam.ico"; Comment: "Windows Güvenlik Duvarında Eczam portlarını yerel ağa açar"; Components: panel
Name: "{autoprograms}\Eczam\Yönetici Şifresini Sıfırla"; Filename: "{app}\kurulum\eczam-yonetici-sifre.bat"; WorkingDir: "{app}\kurulum"; IconFilename: "{app}\kurulum\eczam.ico"; Comment: "Şifresini unutan yöneticiye tek kullanımlık şifre verir"; Components: panel
Name: "{autoprograms}\Eczam\Eczam Güncelle"; Filename: "{app}\kurulum\eczam-guncelle.bat"; WorkingDir: "{app}\kurulum"; IconFilename: "{app}\kurulum\eczam.ico"; Components: panel
Name: "{autoprograms}\Eczam\Eczane Etiket"; Filename: "{app}\etiket\EczaneEtiket.exe"; WorkingDir: "{app}\etiket"; Comment: "İlaç etiketi programı"; Components: etiket
Name: "{autoprograms}\Eczam\Eczam'ı Kaldır"; Filename: "{uninstallexe}"
Name: "{autodesktop}\Eczam"; Filename: "{app}\kurulum\eczam-baslat.bat"; WorkingDir: "{app}\kurulum"; IconFilename: "{app}\kurulum\eczam.ico"; Comment: "Eczam Programını aç"; Flags: runminimized; Tasks: masaustu; Components: panel
Name: "{autodesktop}\Eczane Etiket"; Filename: "{app}\etiket\EczaneEtiket.exe"; WorkingDir: "{app}\etiket"; Comment: "İlaç etiketi programı"; Tasks: masaustu; Components: etiket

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
  TasimaYedegi: String;
  AcilisAyariBasarisiz: Boolean;

function GetUserNameExW(Bicim: Integer; Tampon: String; var Boyut: Cardinal): Boolean;
  external 'GetUserNameExW@secur32.dll stdcall';

{ Yükseltilen PowerShell komutuna kullanıcı ve yol bilgilerini yalnızca sayısal veri olarak aktar. }
function PowerShellMetin(Deger: String): String;
var
  I: Integer;
begin
  Result := '(-join [char[]]@(';
  for I := 1 to Length(Deger) do
  begin
    if I > 1 then Result := Result + ',';
    Result := Result + IntToStr(Ord(Deger[I]));
  end;
  Result := Result + '))';
end;

function AcilisGoreviniAyarla(Etkin, Sessiz: Boolean): Boolean;
var
  Hesap, Komut, PowerShell, Sistem: String;
  Boyut: Cardinal;
  Kod: Integer;
begin
  Result := False;
  Boyut := 1024;
  SetLength(Hesap, Boyut);
  { NameSamCompatible: UAC başka bir yönetici hesabı kullansa da görev kurulum hesabına ait. }
  if not GetUserNameExW(2, Hesap, Boyut) then
  begin
    Log('Açılış görevi için Windows hesabı bulunamadı.');
    Exit;
  end;
  SetLength(Hesap, Boyut);

  Sistem := ExpandConstant('{sys}');
  PowerShell := Sistem + '\WindowsPowerShell\v1.0\powershell.exe';
  Komut := '-NoProfile -NonInteractive -Command "' +
    '$ErrorActionPreference = ''Stop''; ' +
    '$account = [Security.Principal.NTAccount]::new(' + PowerShellMetin(Hesap) + '); ' +
    '$sid = $account.Translate([Security.Principal.SecurityIdentifier]).Value; ' +
    '$name = ''Eczam Sunucu - '' + $sid; ' +
    '$scheduler = [Activator]::CreateInstance([type]::GetTypeFromProgID(''Schedule.Service'')); ' +
    '$scheduler.Connect(); ' +
    '$folder = $scheduler.GetFolder(''\''); ' +
    '$task = $null; try { $task = $folder.GetTask($name) } catch { ' +
      'if ($_.Exception.GetBaseException().HResult -ne -2147024894) { throw } }; ';
  if Etkin then
    { BOOT=8, EXEC=0, S4U=2, LUA=0, IGNORE_NEW=2, CREATE_OR_UPDATE=6. }
    Komut := Komut +
      '$dir = ' + PowerShellMetin(ExpandConstant('{app}\kurulum')) + '; ' +
      '$cmd = ' + PowerShellMetin(Sistem + '\cmd.exe') + '; ' +
      '$argsForTask = ''/d /v:off /c .\eczam-sunucu.bat''; ' +
      'if ($task -and $task.Enabled) { ' +
        '$current = $task.Definition; ' +
        'if ($current.Actions.Count -eq 1 -and $current.Triggers.Count -eq 1 -and ' +
          '$current.Triggers.Item(1).Type -eq 8 -and $current.Triggers.Item(1).Enabled -and ' +
          '$current.Principal.LogonType -eq 2 -and $current.Principal.RunLevel -eq 0) { ' +
          '$action = $current.Actions.Item(1); ' +
          'if ($action.WorkingDirectory -ieq $dir -and $action.Path -ieq $cmd -and ' +
            '$action.Arguments -eq $argsForTask) { exit 0 } } }; ' +
      '$definition = $scheduler.NewTask(0); ' +
      '$definition.Principal.UserId = $sid; $definition.Principal.LogonType = 2; ' +
      '$definition.Principal.RunLevel = 0; ' +
      '$definition.Triggers.Create(8) | Out-Null; ' +
      '$action = $definition.Actions.Create(0); ' +
      '$action.Path = $cmd; $action.Arguments = $argsForTask; $action.WorkingDirectory = $dir; ' +
      '$definition.Settings.MultipleInstances = 2; $definition.Settings.ExecutionTimeLimit = ''PT0S''; ' +
      '$definition.Settings.DisallowStartIfOnBatteries = $false; ' +
      '$definition.Settings.StopIfGoingOnBatteries = $false; ' +
      '$acl = ''D:P(A;;GA;;;SY)(A;;GA;;;BA)(A;;GRGXSD;;;'' + $sid + '')''; ' +
      '$folder.RegisterTaskDefinition($name, $definition, 6, $sid, $null, 2, $acl) | Out-Null; '
  else
    Komut := Komut + 'if ($task) { $folder.DeleteTask($name, 0) }; ';
  Komut := Komut + 'exit 0"';

  { İlk kayıt yönetici onayı isteyebilir. Sessiz kurulum gerekirse önceden yükseltilmelidir. }
  Result := Exec(PowerShell, Komut, Sistem, SW_HIDE, ewWaitUntilTerminated, Kod) and (Kod = 0);
  if not Result and not Sessiz then
    Result := ShellExec('runas', PowerShell, Komut, Sistem, SW_HIDE, ewWaitUntilTerminated, Kod) and (Kod = 0);
  if not Result then Log('Açılış görevi ayarlanamadı. Çıkış kodu: ' + IntToStr(Kod));
end;

function GetCustomSetupExitCode(): Integer;
begin
  Result := 0;
  if AcilisAyariBasarisiz then Result := 10;
end;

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
function CalisanlariKapat(Klasor: String): Boolean;
var
  Kod: Integer;
begin
  Result := True;
  if FileExists(Klasor + '\kurulum\eczam-durdur.bat') then
  begin
    Result := Exec(ExpandConstant('{cmd}'), '/c ""' + Klasor + '\kurulum\eczam-durdur.bat" sessiz"',
      '', SW_HIDE, ewWaitUntilTerminated, Kod) and (Kod = 0);
  end;
  Calistir(ExpandConstant('{sys}\taskkill.exe'), '/F /IM EczaneEtiket.exe');
end;

function VeritabaniYedekle(Islem, Kaynak, Hedef: String): Boolean;
var
  Kod: Integer;
begin
  Result := False;
  Kod := -1;
  try
    if not FileExists(ExpandConstant('{tmp}\node.exe')) then
      ExtractTemporaryFile('node.exe');
    if not FileExists(ExpandConstant('{tmp}\guncelleme-yedegi.js')) then
      ExtractTemporaryFile('guncelleme-yedegi.js');
    Result := Exec(ExpandConstant('{tmp}\node.exe'),
      '--no-warnings=ExperimentalWarning "' + ExpandConstant('{tmp}\guncelleme-yedegi.js') +
      '" ' + Islem + ' "' + Kaynak + '" "' + Hedef + '"',
      '', SW_HIDE, ewWaitUntilTerminated, Kod) and (Kod = 0);
    if not Result then Log('SQLite yedekleme çıkış kodu: ' + IntToStr(Kod));
  except
    Log(GetExceptionMessage);
  end;
end;

function VeritabaniDosyasiVar(Dosya: String): Boolean;
begin
  Result := FileExists(Dosya) or FileExists(Dosya + '-wal') or FileExists(Dosya + '-shm');
end;

procedure EskiSunucuyuAc(Klasor: String);
begin
  if FileExists(Klasor + '\kurulum\eczam-gizli-baslat.vbs') then
    Calistir(ExpandConstant('{sys}\wscript.exe'), '"' + Klasor + '\kurulum\eczam-gizli-baslat.vbs"');
end;

{ Programın kendi node.exe dosyası başka bir süreçte açıksa [InstallDelete] eski dosyaları siler, kurulum yarıda kalır ve
  program açılmaz. Dosya bırakılana kadar en çok 20 sn beklenir; bırakılmazsa hiçbir şey silinmeden vazgeçilir. }
function DosyaSerbest(Dosya: String): Boolean;
var
  Akis: TFileStream;
  Deneme: Integer;
begin
  Result := not FileExists(Dosya);
  Deneme := 0;
  while not Result and (Deneme < 40) do
  begin
    try
      Akis := TFileStream.Create(Dosya, fmOpenReadWrite or fmShareExclusive);
      Akis.Free;
      Result := True;
    except
      Deneme := Deneme + 1;
      Sleep(500);
    end;
  end;
  if not Result then Log('Dosya kullanımda: ' + Dosya);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Kurulum, Veri: String;
begin
  Result := '';
  Kurulum := ExpandConstant('{app}');
  Veri := Kurulum + '\web\data';
  if not CalisanlariKapat(Kurulum) then
  begin
    Result := 'Eczam sunucusu durdurulamadı. Kuruluma devam edilmedi.';
    Exit;
  end;
  { Sunucunun yeniden başlatma döngüsü kapansın, dosya kilitleri bırakılsın. }
  Sleep(1500);
  if not DosyaSerbest(Kurulum + '\node\node.exe') then
  begin
    EskiSunucuyuAc(Kurulum);
    Result := 'Eczam dosyaları başka bir program tarafından kullanılıyor. Güncelleme durduruldu, ' +
      'eski sürüm çalışmaya devam ediyor. Biraz sonra yeniden deneyin.';
    Exit;
  end;
  if VeritabaniDosyasiVar(Veri + '\eczane.db') then
    if not VeritabaniYedekle('yedek', Veri + '\eczane.db', Veri + '\yedekler') then
    begin
      EskiSunucuyuAc(Kurulum);
      Result := 'Veritabanı yedeği alınamadı veya doğrulanamadı. Güncelleme durduruldu. ' +
        'Disk alanını ve veri klasörüne erişimi kontrol edip yeniden deneyin.';
      Exit;
    end;
  EskiKurulum := '';
  if WizardIsComponentSelected('panel') and TasimaGerekli() and TasimaSayfasi.Values[0] then
  begin
    EskiKurulum := ExpandConstant('{%USERPROFILE}') + '\Eczam';
    if not CalisanlariKapat(EskiKurulum) then
    begin
      Result := 'Eski Eczam sunucusu durdurulamadı. Veri taşıma yapılmadı.';
      Exit;
    end;
    Sleep(1500);
    TasimaYedegi := ExpandConstant('{tmp}\tasinacak-eczane.db');
    if not DeleteFile(TasimaYedegi) and FileExists(TasimaYedegi) then
    begin
      EskiSunucuyuAc(EskiKurulum);
      Result := 'Önceki geçici yedek kaldırılamadı. Veri taşıma durduruldu.';
      Exit;
    end;
    if VeritabaniDosyasiVar(Veri + '\eczane.db') or
      not VeritabaniYedekle('tasi', EskiVeriKlasoru() + '\eczane.db', TasimaYedegi) then
    begin
      EskiSunucuyuAc(EskiKurulum);
      Result := 'Eski veritabanı güvenle kopyalanamadı. Veri taşıma durduruldu.';
      Exit;
    end;
  end;
end;

{ Klasörü alt klasörleriyle kopyalar; var olan dosyanın üzerine yazmaz. }
function KlasorKopyala(Kaynak, Hedef: String; VeriKoku: Boolean): Boolean;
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
        if (Bulunan.Name <> '.') and (Bulunan.Name <> '..') and
          not (VeriKoku and ((CompareText(Bulunan.Name, 'eczane.db') = 0) or
            (CompareText(Bulunan.Name, 'eczane.db-wal') = 0) or
            (CompareText(Bulunan.Name, 'eczane.db-shm') = 0))) then
        begin
          if Bulunan.Attributes and FILE_ATTRIBUTE_DIRECTORY <> 0 then
          begin
            if not KlasorKopyala(Kaynak + '\' + Bulunan.Name, Hedef + '\' + Bulunan.Name, False) then
              Result := False;
          end
          else if (Bulunan.Name <> 'durdur.bayrak') and (Bulunan.Name <> 'sunucu.kilit') and not FileExists(Hedef + '\' + Bulunan.Name) then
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
  Yeni, EskiKisayol, Uyari: String;
  OturumsuzAcilis: Boolean;
begin
  if CurStep <> ssPostInstall then Exit;
  if EskiKurulum <> '' then
  begin
    Yeni := ExpandConstant('{app}');
    if VeritabaniDosyasiVar(Yeni + '\web\data\eczane.db') then
    begin
      EskiSunucuyuAc(EskiKurulum);
      RaiseException('Yeni klasörde veritabanı dosyaları bulundu. Eski veriler taşınmadı.');
    end;
    if not KlasorKopyala(EskiKurulum + '\web\data', Yeni + '\web\data', True) then
    begin
      EskiSunucuyuAc(EskiKurulum);
      RaiseException('Eski kurulumdaki veriler taşınamadı. Eski klasör yerinde duruyor: ' + EskiKurulum);
    end;
    if not FileCopy(TasimaYedegi, Yeni + '\web\data\eczane.db', True) then
    begin
      EskiSunucuyuAc(EskiKurulum);
      RaiseException('Veritabanı yeni klasöre yazılamadı. Eski klasör yerinde duruyor: ' + EskiKurulum);
    end;
    if FileExists(EskiKurulum + '\web\.env') and not FileExists(Yeni + '\web\.env') then
      FileCopy(EskiKurulum + '\web\.env', Yeni + '\web\.env', True);
    DeleteFile(ExpandConstant('{userdesktop}') + '\Eczam Güncelle.lnk');
  end;

  OturumsuzAcilis := WizardIsComponentSelected('panel') and WizardIsTaskSelected('acilis');
  Uyari := '';
  if not AcilisGoreviniAyarla(OturumsuzAcilis, WizardSilent()) then
  begin
    if OturumsuzAcilis then
      Uyari := 'Oturum açılmadan başlatma görevi kaydedilemedi. Yönetici onayıyla kurulumu yeniden deneyebilirsiniz.'
    else
      Uyari := 'Açılış görevi silinemedi. Görev Zamanlayıcı’da “Eczam Sunucu -” ile başlayan hesabınıza ait görevi kaldırın.';
  end
  else
  begin
    EskiKisayol := ExpandConstant('{userstartup}\Eczam Sunucu.lnk');
    if FileExists(EskiKisayol) and not DeleteFile(EskiKisayol) then
    begin
      Uyari := 'Eski Eczam Sunucu kısayolu silinemedi. Windows Başlangıç klasöründen kısayolu kaldırın.';
      if OturumsuzAcilis and not AcilisGoreviniAyarla(False, WizardSilent()) then
        Uyari := Uyari + ' Yeni görevi de Görev Zamanlayıcı’dan denetleyin.';
    end;
  end;
  AcilisAyariBasarisiz := Uyari <> '';
  if AcilisAyariBasarisiz then
  begin
    Log(Uyari);
    if not WizardSilent() then MsgBox(Uyari, mbError, MB_OK);
  end;
end;

{ Kaldırırken veriler sorulmadan silinmez. Sessiz kaldırmada hiç silinmez. }
procedure CurUninstallStepChanged(CurUninstallStep: TUninstallStep);
var
  Veri: String;
begin
  if CurUninstallStep = usUninstall then
    if not AcilisGoreviniAyarla(False, UninstallSilent()) then
    begin
      Veri := 'Açılış görevi silinemedi. Görev Zamanlayıcı’da “Eczam Sunucu -” ile başlayan hesabınıza ait görevi silip kaldırmayı yeniden deneyin.';
      Log(Veri);
      if not UninstallSilent() then MsgBox(Veri, mbError, MB_OK);
      Abort;
    end;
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
