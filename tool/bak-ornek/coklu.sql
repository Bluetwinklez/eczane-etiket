CREATE SCHEMA satis;
GO
CREATE TYPE dbo.Ad FROM nvarchar(50) NULL;
CREATE TYPE dbo.Isaret FROM bit NOT NULL;
CREATE TYPE dbo.Oran FROM decimal(9,4) NULL;
GO
CREATE XML SCHEMA COLLECTION satis.UrunSema AS N'<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns="urn:ornek" targetNamespace="urn:ornek" elementFormDefault="qualified"><xsd:element name="Urun"><xsd:complexType><xsd:sequence><xsd:element name="Ad" type="xsd:string"/><xsd:element name="Fiyat" type="xsd:decimal"/><xsd:element name="Adet" type="xsd:integer"/></xsd:sequence></xsd:complexType></xsd:element></xsd:schema>';
GO
CREATE TABLE dbo.GEREKSIZ (ID int IDENTITY PRIMARY KEY, DOLGU char(4000) NOT NULL DEFAULT 'x') ON [PRIMARY];
INSERT dbo.GEREKSIZ (DOLGU) SELECT TOP 1500 'x' FROM sys.all_columns;
CREATE TABLE dbo.URUN (ID int IDENTITY(1,1) PRIMARY KEY, URUNADI dbo.Ad, AKTIF dbo.Isaret, KDVORANI dbo.Oran, FIYAT money NULL, KIMLIK uniqueidentifier NOT NULL, IKIKATI AS (FIYAT * 2), SAKLIKAT AS (ID * 3) PERSISTED, KAYIT datetime NULL) ON [PRIMARY];
INSERT dbo.URUN (URUNADI, AKTIF, KDVORANI, FIYAT, KIMLIK, KAYIT) SELECT TOP 3000 N'Uydurma ürün ğş ' + CAST(i AS nvarchar), i % 2, CASE WHEN i % 5 = 0 THEN NULL ELSE i * 0.0101 END, CASE WHEN i % 7 = 0 THEN NULL ELSE i * -1.2345 END, NEWID(), DATEADD(minute, i, '2025-03-01T09:00:00') FROM (SELECT TOP 3000 ROW_NUMBER() OVER (ORDER BY (SELECT 1)) i FROM sys.all_columns a CROSS JOIN sys.all_columns b) n;
GO
CREATE TABLE satis.HAREKET (ID bigint IDENTITY PRIMARY KEY, URUNID int NOT NULL, ACIKLAMA dbo.Ad, TUTAR money NOT NULL, IADE dbo.Isaret, RESIM varbinary(max) NULL, NOTLAR nvarchar(max) NULL) ON IKINCI TEXTIMAGE_ON IKINCI;
INSERT satis.HAREKET (URUNID, ACIKLAMA, TUTAR, IADE, RESIM, NOTLAR) SELECT ID, URUNADI, ID * 0.5, 1 - AKTIF, CASE WHEN ID % 50 = 0 THEN CAST(REPLICATE(CAST('resim' AS varchar(max)), ID * 4) AS varbinary(max)) END, CASE WHEN ID % 40 = 0 THEN REPLICATE(CAST(N'uzun açıklama ' AS nvarchar(max)), ID) END FROM dbo.URUN;
CREATE TABLE satis.YIGIN (KOD varchar(12) NOT NULL, AD dbo.Ad, MIKTAR dbo.Oran) ON IKINCI;
INSERT satis.YIGIN SELECT 'K' + CAST(ID AS varchar), URUNADI, KDVORANI FROM dbo.URUN;
CREATE TABLE satis.BELGE (ID int PRIMARY KEY, BELGE xml(satis.UrunSema) NULL, SERBEST xml NULL) ON IKINCI TEXTIMAGE_ON IKINCI;
INSERT satis.BELGE VALUES
(1, N'<?xml-stylesheet href="urun.xsl" type="text/xsl"?><u:Urun xmlns:u="urn:ornek"><u:Ad>Şurup ğı</u:Ad><u:Fiyat>12.50</u:Fiyat><u:Adet>118</u:Adet></u:Urun>', N'<a:x xmlns:a="urn:b" a:n="1"><!-- not --><y>ç &amp; d</y></a:x>'),
(2, N'<Urun xmlns="urn:ornek"><Ad/><Fiyat>-0.001</Fiyat><Adet>0</Adet></Urun>', NULL),
(3, NULL, N'<z/>');
GO
DROP TABLE dbo.GEREKSIZ;
DBCC SHRINKFILE (Coklu1) WITH NO_INFOMSGS;
