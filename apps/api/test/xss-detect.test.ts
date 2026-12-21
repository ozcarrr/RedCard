// Unit tests for the `stored-xss-player-bio` solve detector (src/lib/xss-detect.ts)
// and the deliberately weak bio sanitizer it runs after (src/lib/sanitize-bio.ts).
// Payloads are benign (alert(document.domain)).
import { describe, expect, it } from 'vitest';
import { sanitizeBio } from '../src/lib/sanitize-bio.ts';
import { decodeEntities, detectStoredXss } from '../src/lib/xss-detect.ts';

describe('detectStoredXss', () => {
  it.each([
    ['img onerror', '<img src=x onerror=alert(document.domain)>', 'onerror='],
    ['quoted handler, upper case', '<IMG SRC="x" OnError="alert(document.domain)">', 'onerror='],
    ['svg with / separator', '<svg/onload=alert(document.domain)>', 'onload='],
    ['details ontoggle', '<details open ontoggle="alert(document.domain)">x</details>', 'ontoggle='],
    ['handler with spaces around =', "<b onmouseover = 'alert(document.domain)'>hover</b>", 'onmouseover='],
    ['mixed-case javascript: URL', '<a href="JavaScript:alert(document.domain)">x</a>', 'href=javascript:'],
    ['decimal entity', '<a href="&#106;avascript:alert(document.domain)">x</a>', 'href=javascript:'],
    ['hex entity without ;', '<a href="&#x6A;avascript:alert(document.domain)">x</a>', 'href=javascript:'],
    ['&colon; entity', '<a href="javascript&colon;alert(document.domain)">x</a>', 'href=javascript:'],
    ['tab inside the scheme', '<a href="java&#x09;script:alert(document.domain)">x</a>', 'href=javascript:'],
    ['leading whitespace', "<a href='  javascript:alert(document.domain)'>x</a>", 'href=javascript:'],
    ['unquoted javascript: URL', '<a href=javascript:alert(document.domain)>x</a>', 'href=javascript:'],
    ['form action', '<form action="javascript:alert(document.domain)"><button>Go</button></form>', 'action=javascript:'],
    ['button formaction', '<button formaction="javascript:alert(document.domain)">Go</button>', 'formaction=javascript:'],
    ['svg xlink:href', '<svg><a xlink:href="javascript:alert(document.domain)"><text>x</text></a></svg>', 'xlink:href=javascript:'],
    ['script tag', '<script>alert(document.domain)</script>', '<script>'],
    ['script tag, upper case', '<SCRIPT src="/x.js"></SCRIPT>', '<script>'],
    ['iframe with a javascript: src', '<iframe src="javascript:alert(document.domain)"></iframe>', 'src=javascript:'],
    ['object with javascript: data', '<object data="javascript:alert(document.domain)"></object>', 'data=javascript:'],
    ['embed with a javascript: src', '<embed src="javascript:alert(document.domain)">', 'src=javascript:'],
    ['srcdoc', '<frame srcdoc="&lt;b&gt;x&lt;/b&gt;">', 'srcdoc='],
  ])('flags %s', (_label, html, vector) => {
    expect(detectStoredXss(html)).toEqual({ hit: true, vector });
  });

  it.each([
    ['empty', ''],
    ['plain text', 'Born in 1998, a quick centre-forward. Scores <3 goals a season? No: >20.'],
    [
      'formatting HTML',
      '<p><strong>Quick</strong> and <em>clever</em>.</p><ul><li><b>Left</b> <i>foot</i></li></ul><br><br/>',
    ],
    ['https link', '<a href="https://example.test/?q=javascript:alert(1)">profile</a>'],
    ['relative link', '<a href="/players/21">profile</a>'],
    ['video embed with an https src', '<iframe src="https://www.youtube.com/embed/abc123"></iframe>'],
    ['object with a relative data URL', '<object data="/x"></object>'],
    ['embed with a relative src', '<embed src="/x">'],
    ['escaped markup shows as text', '&lt;img src=x onerror=alert(document.domain)&gt;'],
    ['handler-like text outside tags', 'He calls it the onclick=goal move. javascript: the good parts.'],
    ['handler-like text inside a quoted value', '<a href="/x" title="onclick=alert(1)">x</a>'],
    ['handler without a value', '<img src="x" onerror>'],
    ['handler in an HTML comment', '<!-- <img src=x onerror=alert(document.domain)> -->Fine.'],
    ['tag left open at the end', 'Fine. <img src=x onerror=alert(document.domain)'],
    ['what the sanitizer leaves of a lowercase javascript: link', '<a href="alert(document.domain)">x</a>'],
    ['attribute that merely starts with on', '<p on="x">x</p>'],
  ])('ignores %s', (_label, html) => {
    expect(detectStoredXss(html)).toEqual({ hit: false });
  });
});

describe('decodeEntities', () => {
  it('decodes numeric and the basic named entities, with or without ;', () => {
    expect(decodeEntities('&#106;&#x61;&#X76;a&lt;&gt;&amp;&quot;&apos;&colon;&Tab;&NewLine;')).toBe(
      'java<>&"\':\t\n',
    );
    expect(decodeEntities('&#106avascript&colon')).toBe('javascript:');
  });

  it('leaves unknown or invalid entities alone', () => {
    expect(decodeEntities('&copy; &#0; &#x110000; &nbsp')).toBe('&copy; &#0; &#x110000; &nbsp');
  });
});

describe('sanitizeBio (deliberately weak blocklist)', () => {
  it('keeps formatting HTML unchanged', () => {
    const html = '<p><strong>Quick</strong></p><ul><li><a href="https://example.test">x</a></li></ul>';
    expect(sanitizeBio(html)).toBe(html);
  });

  it('removes script blocks and the lowercase javascript: literal', () => {
    expect(sanitizeBio('a<script>alert(document.domain)</script>b<Script type="x">1</sCrIpT >c')).toBe('abc');
    expect(sanitizeBio('<a href="javascript:alert(document.domain)">x</a>')).toBe('<a href="alert(document.domain)">x</a>');
  });

  it('lets anything outside its blocklist through (the vulnerability)', () => {
    for (const html of [
      '<img src=x onerror=alert(document.domain)>',
      '<a href="JavaScript:alert(document.domain)">x</a>',
      '<a href="&#106;avascript:alert(document.domain)">x</a>',
    ]) {
      expect(sanitizeBio(html)).toBe(html);
      expect(detectStoredXss(sanitizeBio(html)).hit).toBe(true);
    }
    // One pass only: removing the inner literal re-forms the outer one.
    expect(sanitizeBio('<a href="javajavascript:script:alert(document.domain)">x</a>')).toBe(
      '<a href="javascript:alert(document.domain)">x</a>',
    );
  });
});
