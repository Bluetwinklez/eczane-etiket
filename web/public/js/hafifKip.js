try {
  if (localStorage.getItem('eczam_hafif') === '1') document.documentElement.setAttribute('data-hafif', '1');
} catch { /* Depolama kapalıysa normal görünüm kullanılır. */ }
