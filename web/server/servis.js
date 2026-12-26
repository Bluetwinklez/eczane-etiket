// Rota kuralının HTTP'den bağımsız hali: işlev { kod, veri } döner, rota onu yanıta yazar.
// Asistan aynı işlevi çağırır; doğrulama, dönem kilidi ve sınırlar tek yerde kalır.
const servisYaniti = (kod, veri) => ({ kod, veri });
const yanitla = (res, { kod, veri }) => res.status(kod).json(veri);

module.exports = { servisYaniti, yanitla };
