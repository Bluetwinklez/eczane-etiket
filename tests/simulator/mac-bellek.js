// macOS'ta os.freemem() yalnız hiç kullanılmamış sayfaları sayar (geri alınabilir önbelleği saymaz), bu yüzden okuma
// gereksiz yere sıraya alınır. Yalnız simülatör sunucusunda, yalnız macOS'ta yüklenir; ürün kodu değişmez.
'use strict';
const os = require('node:os');
os.freemem = () => 1024 * 1024 * 1024;
