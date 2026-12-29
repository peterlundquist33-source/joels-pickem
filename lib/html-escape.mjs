/* Tiny shared HTML-escaping helper. The only free-text field this site ever
 * renders is a user's displayName (handicapperUsers) — everything else
 * (team abbreviations, spreads, gameIds) is commissioner- or ESPN-derived,
 * not arbitrary user input. Kept in one place so every page that prints a
 * displayName into innerHTML escapes it the same way. */
export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
