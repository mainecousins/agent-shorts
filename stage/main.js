const mode = new URLSearchParams(location.search).get('mode');
window.failed = null;
addEventListener('error', (e) => {
  window.failed = String(e.message);
});
addEventListener('unhandledrejection', (e) => {
  window.failed = String(e.reason?.stack || e.reason);
});
if (mode === 'sheet') (await import('./sheet.js')).default();
else if (mode === 'look') await (await import('./look.js')).default();
else if (mode === 'review') await (await import('./review.js')).default();
else if (mode === 'show') await import('./show.js');
window.booted = true;
