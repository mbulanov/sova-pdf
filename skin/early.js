// Sova PDF skin: runs in <head> before BentoPDF's scripts.
// BentoPDF's "Full Width Mode" is on unless stored otherwise. Sova starts with
// it off, so tool screens sit in the same centred column as the header; the
// setting keeps working and a stored choice is never changed.
try {
  if (localStorage.getItem('fullWidthMode') === null) localStorage.setItem('fullWidthMode', 'false');
} catch (_) { /* storage unavailable: BentoPDF's default applies */ }
