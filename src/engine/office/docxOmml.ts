// OMML (Office Math Markup Language) → linearized text for the DOCX→PDF
// converter (tech-debt #11). Perfect math layout is OUT of scope: the honest
// deliverable is a readable, *extractable* text line that keeps the equation
// content. Encoding choices follow what the converter's Standard-14 Helvetica
// fonts can actually draw (pdf-lib throws "WinAnsi cannot encode" otherwise):
//   m:f    → "(numerator)/denominator" (parens only around non-atom parts)
//   m:sSup → base + ¹²³ (the ONLY superscript digits in CP1252; ⁰⁴-⁹ don't
//            exist there, so mixed exponents degrade to ^n)
//   m:sSub → base + _n (CP1252 has no subscript digits at all)
//   m:rad  → "sqrt(...)" / "rootN(...)" — U+221A is not WinAnsi-encodable
// Every other construct (m:d, m:nary, m:limLow, unknown tags, …) degrades to
// its plain text content in document order instead of being dropped.

import { sanitizeForWinAnsi } from './winAnsi';

// ¹ ² ³ are the only superscript codepoints CP1252 can encode (0xB9 0xB2 0xB3)
const SUPERSCRIPT_DIGITS: Record<string, string> = { '1': '¹', '2': '²', '3': '³' };

function childElements(el: Element): Element[] {
  const out: Element[] = [];
  for (let i = 0; i < el.childNodes.length; i++) {
    const n = el.childNodes[i];
    if (n.nodeType === 1) out.push(n as Element);
  }
  return out;
}

// The direct child with the given tag name — it is always the FIRST
// descendant with that tag, so getElementsByTagName()[0] is sufficient here.
function childNamed(el: Element, tag: string): Element | null {
  for (let i = 0; i < el.childNodes.length; i++) {
    const n = el.childNodes[i];
    if (n.nodeType === 1 && (n as Element).tagName === tag) return n as Element;
  }
  return null;
}

// Atoms (single letters/digits) go bare; anything with operators or spaces
// needs parens to stay unambiguous: "(a+b)/c" vs "a/b".
function wrapAtom(s: string): string {
  if (s === '') return '()';
  return /[^A-Za-z0-9_¹²³]/.test(s) ? `(${s})` : s;
}

function superscript(exp: string): string {
  if (/^[123]+$/.test(exp)) {
    // all digits encodable as Unicode superscripts in WinAnsi
    return exp.split('').map((d) => SUPERSCRIPT_DIGITS[d]).join('');
  }
  return exp ? `^${exp}` : '';
}

function subscript(sub: string): string {
  return sub ? `_${wrapAtom(sub)}` : '';
}

// n-ary operator glyphs (∑ ∏ ∫ …) are not WinAnsi-encodable either — spell
// the common ones out, fall back to nothing for exotic operators.
const NARY_FUNCTION_NAMES: Record<string, string> = {
  '∑': 'sum',
  '∏': 'prod',
  '∫': 'int',
  '∬': 'int',
  '∮': 'int',
  '⋃': 'union',
  '⋂': 'intersect',
};

function linearizeNode(el: Element): string {
  switch (el.tagName) {
    case 'm:r': {
      // math run — concatenate its m:t children (m:rPr styling is dropped)
      const ts = el.getElementsByTagName('m:t');
      let s = '';
      for (let i = 0; i < ts.length; i++) s += ts[i].textContent || '';
      return s;
    }
    case 'm:f': {
      const num = childNamed(el, 'm:num');
      const den = childNamed(el, 'm:den');
      return `${wrapAtom(num ? linearizeNode(num) : '')}/${wrapAtom(den ? linearizeNode(den) : '')}`;
    }
    case 'm:sSup': {
      const base = childNamed(el, 'm:e');
      const sup = childNamed(el, 'm:sup');
      return `${base ? linearizeNode(base) : ''}${superscript(sup ? linearizeNode(sup) : '')}`;
    }
    case 'm:sSub': {
      const base = childNamed(el, 'm:e');
      const sub = childNamed(el, 'm:sub');
      return `${base ? linearizeNode(base) : ''}${subscript(sub ? linearizeNode(sub) : '')}`;
    }
    case 'm:sSubSup': {
      const base = childNamed(el, 'm:e');
      const sub = childNamed(el, 'm:sub');
      const sup = childNamed(el, 'm:sup');
      return `${base ? linearizeNode(base) : ''}${subscript(sub ? linearizeNode(sub) : '')}${superscript(sup ? linearizeNode(sup) : '')}`;
    }
    case 'm:rad': {
      const e = childNamed(el, 'm:e');
      const deg = childNamed(el, 'm:deg');
      const degText = deg ? (deg.textContent || '').trim() : '';
      const inner = e ? linearizeNode(e) : '';
      // √ (U+221A) would make the Standard-14 fonts throw → ASCII spelling
      return degText ? `root${degText}(${inner})` : `sqrt(${inner})`;
    }
    case 'm:d': {
      // delimiter pair — parens by default, begChr/endChr/sepChr when set
      let beg = '(';
      let end = ')';
      let sep = ', ';
      const dPr = childNamed(el, 'm:dPr');
      if (dPr) {
        beg = childNamed(dPr, 'm:begChr')?.getAttribute('m:val') || '(';
        end = childNamed(dPr, 'm:endChr')?.getAttribute('m:val') || ')';
        const sepChr = childNamed(dPr, 'm:sepChr');
        sep = sepChr ? `${sepChr.getAttribute('m:val') || ','}` : ', ';
      }
      const operands = childElements(el)
        .filter((c) => c.tagName === 'm:e')
        .map(linearizeNode);
      return `${beg}${operands.join(sep)}${end}`;
    }
    case 'm:nary': {
      const pr = childNamed(el, 'm:naryPr');
      const chr = pr ? childNamed(pr, 'm:chr')?.getAttribute('m:val') || '' : '';
      const fn = NARY_FUNCTION_NAMES[chr] || '';
      const sub = childNamed(el, 'm:sub');
      const sup = childNamed(el, 'm:sup');
      const e = childNamed(el, 'm:e');
      let s = fn;
      if (sub) s += subscript(linearizeNode(sub));
      if (sup) s += superscript(linearizeNode(sup));
      if (e) s += ` ${wrapAtom(linearizeNode(e))}`;
      return s;
    }
    case 'm:limLow': {
      const base = childNamed(el, 'm:e');
      const lim = childNamed(el, 'm:lim');
      return `${base ? linearizeNode(base) : ''}${subscript(lim ? linearizeNode(lim) : '')}`;
    }
    case 'm:limUpp': {
      const base = childNamed(el, 'm:e');
      const lim = childNamed(el, 'm:lim');
      return `${base ? linearizeNode(base) : ''}${superscript(lim ? linearizeNode(lim) : '')}`;
    }
    case 'm:func': {
      const fName = childNamed(el, 'm:fName');
      const e = childNamed(el, 'm:e');
      return `${fName ? linearizeNode(fName) : ''}${wrapAtom(e ? linearizeNode(e) : '')}`;
    }
    // m:bar / m:acc / m:groupChr and unknown wrappers fall through: their
    // decorated content is kept, the decoration itself is dropped honestly.
    default: {
      const kids = childElements(el);
      if (kids.length > 0) return kids.map(linearizeNode).join('');
      return el.textContent || '';
    }
  }
}

/**
 * Linearizes one m:oMath element into a single readable text line.
 * Empty equations return '' (the caller skips them).
 */
export function linearizeOmml(oMath: Element): string {
  return sanitizeForWinAnsi(linearizeNode(oMath)).trim();
}
