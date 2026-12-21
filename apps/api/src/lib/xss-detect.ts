// Solve detection for `stored-xss-player-bio`.
//
// Separate from (and much stricter than) sanitizeBio(): it does not decide what
// may be stored, it answers "would this stored markup run script when a browser
// renders it as HTML?". It works on what was actually stored, after the
// sanitizer, so a payload the sanitizer removed never counts. Formatting HTML
// (b, i, em, strong, p, br, ul, li, a href=https:…) never matches, and neither
// does text that only talks about HTML (escaped `&lt;img …&gt;`, "onclick=" in a
// sentence, markup inside an HTML comment).

/**
 * Tags counted by presence alone. `<script>` never runs when React inserts it with
 * innerHTML, but stored markup is still a stored XSS for any other HTML renderer
 * (see the spoiler). Embeds (`iframe`, `object`, `embed`) only count when they carry
 * `srcdoc` or a `javascript:` URL: a plain video embed runs nothing on our origin.
 */
const DANGEROUS_TAGS = new Set(['script']);

/** Attributes whose value is a URL a browser may navigate to or load. */
const URL_ATTRIBUTES = new Set(['href', 'src', 'data', 'action', 'formaction', 'xlink:href']);

/** The named entities attackers use to hide `javascript:` and friends. */
const NAMED_ENTITIES: Record<string, string> = {
  lt: '<',
  gt: '>',
  amp: '&',
  quot: '"',
  apos: "'",
  colon: ':',
  tab: '\t',
  newline: '\n',
  sol: '/',
  lpar: '(',
  rpar: ')',
};

/** Decodes numeric (`&#106;`, `&#x6a;`) and the named entities above; the `;` is optional, as in browsers. */
export function decodeEntities(text: string): string {
  return text.replace(/&(?:#x([0-9a-f]+)|#([0-9]+)|([a-z]+));?/gi, (match, hex?: string, dec?: string, name?: string) => {
    if (hex !== undefined || dec !== undefined) {
      const codePoint = hex !== undefined ? parseInt(hex, 16) : parseInt(dec!, 10);
      return codePoint > 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : match;
    }
    return NAMED_ENTITIES[name!.toLowerCase()] ?? match;
  });
}

// A start tag: name, then attributes (quoted values may contain `>`), then `>`.
// A tag left open at the end of the input is dropped by browsers, so it needs the `>`.
const TAG = /<([a-z][^\s/>]*)((?:"[^"]*"|'[^']*'|[^"'>])*)>/g;
// One attribute: name, optionally `=` and a double-quoted, single-quoted or bare value.
const ATTRIBUTE = /([^\s"'>/=]+)(?:\s*(=)\s*(?:"([^"]*)"|'([^']*)'|([^\s>]*)))?/g;

export type XssFinding = { hit: false } | { hit: true; vector: string };

/** Looks for markup in `html` that would execute script when rendered as HTML. */
export function detectStoredXss(html: string): XssFinding {
  // Tag, attribute and entity names, and URL schemes, are all case-insensitive.
  const text = html.toLowerCase().replace(/<!--[\s\S]*?(?:-->|$)/g, '');
  for (const tag of text.matchAll(TAG)) {
    const name = tag[1]!;
    if (DANGEROUS_TAGS.has(name)) return { hit: true, vector: `<${name}>` };
    for (const attr of tag[2]!.matchAll(ATTRIBUTE)) {
      const [, attrName, equals, dq, sq, bare] = attr;
      if (equals === undefined) continue; // a bare `onerror` with no value runs nothing
      if (attrName!.startsWith('on') && attrName!.length > 2) return { hit: true, vector: `${attrName}=` };
      if (attrName === 'srcdoc') return { hit: true, vector: 'srcdoc=' };
      if (URL_ATTRIBUTES.has(attrName!)) {
        // Browsers decode entities in attribute values and ignore ASCII whitespace
        // and control characters around and inside a URL scheme.
        const url = decodeEntities(dq ?? sq ?? bare ?? '').replace(/[\u0000-\u0020]/g, '');
        if (url.startsWith('javascript:')) return { hit: true, vector: `${attrName}=javascript:` };
      }
    }
  }
  return { hit: false };
}
