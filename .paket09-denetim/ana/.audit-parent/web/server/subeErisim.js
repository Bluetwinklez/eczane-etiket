// Subeye ait kayitlara erisim: yonetici tum subeleri, digerleri yalnizca kendi subesini gorur.
// Baska subenin kaydi icin "bulunamadi" doner (kaydin varligi da sizdirilmaz).
function subeErisimi(req, kayit, alan = 'sube_id') {
  if (!kayit) return false;
  if (req.user && req.user.rol === 'admin') return true;
  return kayit[alan] === req.user.sube_id;
}

module.exports = { subeErisimi };
