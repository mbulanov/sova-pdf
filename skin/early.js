// Sova PDF skin: runs in <head> before BentoPDF's scripts.
// BentoPDF's "Full Width Mode" is on unless stored otherwise. Sova starts with
// it off, so tool screens sit in the same centred column as the header; the
// setting keeps working and a stored choice is never changed.
try {
  if (localStorage.getItem('fullWidthMode') === null) localStorage.setItem('fullWidthMode', 'false');
} catch (_) { /* storage unavailable: BentoPDF's default applies */ }

// The text editor lists the installed fonts in Format > Font (Sova allows
// the local-fonts permission for that). On a Mac BentoPDF also loads every
// installed font from its list of fallbacks for other scripts (Arabic, Indic,
// Thai, Korean, Japanese, Chinese) into memory, about 340 MB per editor; Sova
// leaves those fonts out of the list. Their scripts then render with the
// system's own fallback fonts.
if (typeof window.queryLocalFonts === 'function') {
  const skip = new Set(['Geeza Pro', 'Al Nile', 'Damascus', 'Baghdad', 'Noto Naskh Arabic', 'Noto Sans Arabic',
    'Arial Unicode MS', 'Arial Hebrew', 'Lucida Grande', 'Kohinoor Devanagari', 'Devanagari MT', 'ITF Devanagari',
    'Kohinoor Bangla', 'Bangla MN', 'Gurmukhi MN', 'Kohinoor Gujarati', 'Gujarati MT', 'Tamil MN', 'InaiMathi',
    'Kohinoor Telugu', 'Telugu MN', 'Kannada MN', 'Malayalam MN', 'Thonburi', 'Sukhumvit Set', 'Apple SD Gothic Neo',
    'Hiragino Sans', 'PingFang SC']);
  const query = window.queryLocalFonts.bind(window);
  window.queryLocalFonts = async (...args) => (await query(...args)).filter(f => !skip.has(f.family));
}
