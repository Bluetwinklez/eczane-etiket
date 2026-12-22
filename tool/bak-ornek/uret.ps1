# Creates SQL Server backups from fictional data plus the expected rows as JSON (run on a machine with LocalDB).
param([string]$Cikti)
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force $Cikti | Out-Null
$exe = (Get-Command sqllocaldb -ErrorAction SilentlyContinue).Source
if (!$exe) { $exe = Get-ChildItem 'C:\Program Files\Microsoft SQL Server\*\Tools\Binn\SqlLocalDB.exe' | Select-Object -Last 1 -Expand FullName }
& $exe versions; & $exe create bakornek; & $exe start bakornek
function Baglan($db) { $c = New-Object System.Data.SqlClient.SqlConnection "Server=(localdb)\bakornek;Database=$db;Integrated Security=true;Connect Timeout=60;Pooling=false"; $c.Open(); $c }
function Calistir($cn, $sql) { foreach ($p in [regex]::Split($sql, '(?m)^GO\s*$')) { if ($p.Trim()) { $k = $cn.CreateCommand(); $k.CommandTimeout = 300; $k.CommandText = $p; [void]$k.ExecuteNonQuery() } } }
function Dok($cn, $dosya) {
  $k = $cn.CreateCommand(); $k.CommandText = "SELECT s.name, o.name, (SELECT SUM(p.rows) FROM sys.partitions p WHERE p.object_id=o.object_id AND p.index_id IN (0,1)) FROM sys.tables o JOIN sys.schemas s ON s.schema_id=o.schema_id ORDER BY 1,2"
  $r = $k.ExecuteReader(); $t = @(while ($r.Read()) { ,@($r.GetString(0), $r.GetString(1)) }); $r.Close()
  $son = [ordered]@{}; $ic = [Globalization.CultureInfo]::InvariantCulture
  foreach ($x in $t) {
    $k = $cn.CreateCommand(); $k.CommandText = "SELECT * FROM [$($x[0])].[$($x[1].Replace(']',']]'))]"; $r = $k.ExecuteReader()
    $b = @(for ($i=0;$i -lt $r.FieldCount;$i++) { @{ ad = $r.GetName($i); tur = $r.GetDataTypeName($i) } }); $s = New-Object System.Collections.ArrayList
    while ($r.Read()) { $z = New-Object object[] $r.FieldCount
      for ($i=0;$i -lt $r.FieldCount;$i++) { if ($r.IsDBNull($i)) { continue }; if ($b[$i].tur -eq 'decimal') { $z[$i] = $r.GetSqlDecimal($i).ToString(); continue }; $v = $r.GetValue($i)
        $z[$i] = if ($v -is [byte[]]) { '0x' + [BitConverter]::ToString($v).Replace('-','') } elseif ($v -is [datetime]) { $v.ToString('yyyy-MM-dd HH:mm:ss.fffffff',$ic) } elseif ($v -is [double] -or $v -is [single]) { $v.ToString('R',$ic) } elseif ($v -is [IFormattable]) { $v.ToString($null,$ic) } else { [string]$v } }
      [void]$s.Add($z) }
    $r.Close(); $son["$($x[0]).$($x[1])"] = @{ sutunlar = $b; satirlar = $s.ToArray() }
  }
  [IO.File]::WriteAllText($dosya, (ConvertTo-Json $son -Depth 6 -Compress), (New-Object Text.UTF8Encoding $false))
}
$m = Baglan 'master'
$k = $m.CreateCommand(); $k.CommandText = 'SELECT @@VERSION'; $k.ExecuteScalar() | Tee-Object "$Cikti\surum.txt"
Calistir $m "CREATE DATABASE EczaneOrnek COLLATE Turkish_CI_AS; ALTER DATABASE EczaneOrnek SET RECOVERY FULL"
$d = Baglan 'EczaneOrnek'
Calistir $d (Get-Content "$PSScriptRoot\ornek.sql" -Raw -Encoding UTF8)
Dok $d "$Cikti\tam-beklenen.json"
Calistir $m "BACKUP DATABASE EczaneOrnek TO DISK='$Cikti\tam.bak' WITH INIT"
Calistir $m "BACKUP DATABASE EczaneOrnek TO DISK='$Cikti\iki.bak' WITH INIT"
Calistir $d "INSERT INTO dbo.TEDARIKCI (UNVAN, VERGINO) VALUES (N'Sonradan Eklenen Depo', '1112223334'); UPDATE dbo.STOK SET STOKMIKTAR = STOKMIKTAR + 1 WHERE ID <= 5"
Dok $d "$Cikti\iki-beklenen-son.json"
Calistir $m "BACKUP DATABASE EczaneOrnek TO DISK='$Cikti\fark.bak' WITH INIT, DIFFERENTIAL; BACKUP LOG EczaneOrnek TO DISK='$Cikti\log.trn' WITH INIT"
Calistir $m "BACKUP DATABASE EczaneOrnek TO DISK='$Cikti\iki.bak' WITH NOINIT; BACKUP DATABASE EczaneOrnek TO DISK='$Cikti\parca1.bak', DISK='$Cikti\parca2.bak' WITH INIT, FORMAT; BACKUP DATABASE EczaneOrnek TO DISK='$Cikti\saglama.bak' WITH INIT, CHECKSUM"
try { Calistir $m "BACKUP DATABASE EczaneOrnek TO DISK='$Cikti\sikistirilmis.bak' WITH INIT, COMPRESSION" } catch { "sikistirma yok: $($_.Exception.Message)" | Tee-Object "$Cikti\sikistirma.txt" }
Calistir $m "CREATE DATABASE SurumluOrnek COLLATE Turkish_CI_AS; ALTER DATABASE SurumluOrnek SET ALLOW_SNAPSHOT_ISOLATION ON; ALTER DATABASE SurumluOrnek SET READ_COMMITTED_SNAPSHOT ON; ALTER DATABASE SurumluOrnek SET COMPATIBILITY_LEVEL = 100"
$v = Baglan 'SurumluOrnek'
Calistir $v "CREATE TABLE dbo.URUN (ID int IDENTITY PRIMARY KEY, AD nvarchar(60), FIYAT decimal(18,2)); INSERT dbo.URUN (AD, FIYAT) VALUES (N'Örnek Şurup',12.5),(N'Deneme Tablet',30); UPDATE dbo.URUN SET FIYAT = 31, AD = N'Deneme Tablet Güncel' WHERE ID = 2; DELETE dbo.URUN WHERE ID = 1; INSERT dbo.URUN (AD, FIYAT) VALUES (N'Iğdır Krem', 7.25)"
Dok $v "$Cikti\surumlu-beklenen.json"
Calistir $m "BACKUP DATABASE SurumluOrnek TO DISK='$Cikti\surumlu.bak' WITH INIT"
# Second file group and data file, alias types, typed XML and a shrunk primary file; two appended full sets with CHECKSUM.
Calistir $m "CREATE DATABASE CokluOrnek ON PRIMARY (NAME = Coklu1, FILENAME = '$Cikti\coklu1.mdf'), FILEGROUP IKINCI (NAME = Coklu2, FILENAME = '$Cikti\coklu2.ndf') LOG ON (NAME = CokluLog, FILENAME = '$Cikti\coklu.ldf') COLLATE Turkish_CI_AS; ALTER DATABASE CokluOrnek SET RECOVERY SIMPLE"
$c = Baglan 'CokluOrnek'
Calistir $c (Get-Content "$PSScriptRoot\coklu.sql" -Raw -Encoding UTF8)
Calistir $m "BACKUP DATABASE CokluOrnek TO DISK='$Cikti\coklu.bak' WITH INIT, FORMAT, CHECKSUM"
Calistir $c "UPDATE dbo.URUN SET FIYAT = 99.9900 WHERE ID <= 10; DELETE satis.YIGIN WHERE KOD = 'K7'; INSERT satis.YIGIN VALUES ('SON', N'Sonradan eklendi', 1.5)"
Dok $c "$Cikti\coklu-beklenen.json"
Calistir $m "BACKUP DATABASE CokluOrnek TO DISK='$Cikti\coklu.bak' WITH NOINIT, CHECKSUM"
$c.Close()
$d.Close(); $v.Close()
Calistir $m "ALTER DATABASE EczaneOrnek SET OFFLINE WITH ROLLBACK IMMEDIATE"
$k = $m.CreateCommand(); $k.CommandText = "SELECT physical_name FROM sys.master_files WHERE database_id = DB_ID('EczaneOrnek') AND type = 0"
Copy-Item $k.ExecuteScalar() "$Cikti\EczaneOrnek.mdf"
Get-ChildItem $Cikti | Format-Table Name, Length -Auto
