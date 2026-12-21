// Clean-up for the community-edited player bios.
//
// Bios are "rich text": managers may use a little HTML for formatting (b, i, em,
// strong, p, br, ul, li and links with href). The player page renders the stored
// bio as HTML, so this function is what keeps scripts out of it.

const SCRIPT_BLOCK = /<script\b[^>]*>[\s\S]*?<\/script\s*>/gi;

// VULN(stored-xss-player-bio): a blocklist, not an allow-list (CWE-79 / A05:2025).
// It removes <script>…</script> blocks and the literal, lowercase `javascript:`
// in a single pass, and keeps everything else: any other tag, any attribute
// (event handlers such as on…= included), upper/mixed-case or entity-encoded
// `javascript:` URLs, and whatever a single pass leaves behind when the removed
// text was nested inside itself. The SPA renders the result as raw HTML, so
// markup that survives here runs in the browser of everyone who opens the
// player. A safe version parses the HTML and keeps only allowed tags, attributes
// and URL schemes (e.g. DOMPurify), or renders the bio as text.
export function sanitizeBio(html: string): string {
  return html.replace(SCRIPT_BLOCK, '').replaceAll('javascript:', '');
}
