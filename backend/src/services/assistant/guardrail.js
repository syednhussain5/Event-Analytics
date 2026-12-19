// Number-faithfulness guardrail.
// After the LLM answers, every number it used is checked against the data it was
// given (snapshot + rule-engine findings + the user's message). A number that
// appears nowhere in that data is reported as unverified, so a hallucinated
// figure is caught instead of shown as fact.

const NUMBER = /(?<![\w.])-?\d{1,3}(?:,\d{3})+(?:\.\d+)?|(?<![\w.])-?\d+(?:\.\d+)?/g;

// Small counts in general advice ("2-3 channels", "24 hours", "3 weeks before")
// are common knowledge, not data claims.
const GENERIC = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 14, 15, 20, 21, 24, 25, 30, 48, 50, 60, 90, 100]);

const toNumber = (s) => Number(String(s).replace(/,/g, ''));

function numbersIn(text) {
  return (String(text).match(NUMBER) || []).map(toNumber).filter((n) => Number.isFinite(n));
}

/**
 * Strips things that look like numbers but aren't claims:
 * list markers ("1."), markdown headings, and placeholders in brackets.
 */
function claimText(answer) {
  return String(answer)
    .replace(/^\s*\d+\.\s/gm, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/```[\s\S]*?```/g, (block) => block.replace(/\{[^}]*\}/g, ' '));
}

function buildAllowed(sources) {
  const allowed = new Set();
  for (const src of sources) {
    const text = typeof src === 'string' ? src : JSON.stringify(src);
    for (const n of numbersIn(text)) {
      allowed.add(n);
      allowed.add(Math.round(n)); // "171.8 views" may be written as "172"
      allowed.add(Math.round(n * 10) / 10);
      if (n > 0 && n <= 1) allowed.add(Math.round(n * 100)); // 0.25 -> 25%
    }
  }
  return allowed;
}

/**
 * @returns {{ checked:number, verified:number, unverified:number[], grounded:boolean }}
 */
function checkNumbers(answer, sources) {
  const allowed = buildAllowed(sources);
  const claims = numbersIn(claimText(answer)).filter((n) => !GENERIC.has(Math.abs(n)));
  const unverified = [];
  for (const n of claims) {
    const ok = allowed.has(n) || allowed.has(Math.round(n)) || [...allowed].some((a) => Math.abs(a - n) <= 0.05 * Math.max(1, Math.abs(a)) && Math.abs(a - n) <= 1);
    if (!ok) unverified.push(n);
  }
  const unique = [...new Set(unverified)];
  return { checked: claims.length, verified: claims.length - unverified.length, unverified: unique, grounded: unique.length === 0 };
}

module.exports = { checkNumbers, numbersIn };
