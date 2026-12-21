/**
 * Number grounding: the guardrail that stops AI output from inventing stats.
 * Every number in a generated answer must appear in the data the model was given.
 */

const canon = (n: string) => String(Number(n));

/** Canonical numbers in a text: "8.50" → "8.5", "45/2" → {"45","2"}, "12.3" → {"12.3"}. */
export function numbersIn(text: string): Set<string> {
  return new Set((text.match(/\d+(?:\.\d+)?/g) ?? []).map(canon));
}

/**
 * Numbers a model may legitimately say given `facts`. Decimals also allow their whole part
 * ("12.3 overs" lets the model say "12 overs"), but not the fraction ("3" would be unbacked). Nothing is allowed for free: even "3" must
 * be in the facts, or "hit 3 sixes" could slip through unbacked.
 */
export function allowedNumbers(facts: unknown): Set<string> {
  const out = numbersIn(JSON.stringify(facts));
  for (const n of [...out]) if (n.includes('.')) out.add(canon(n.split('.')[0]));
  return out;
}

/** Numbers in `answer` that are not backed by the facts. Empty array = grounded. */
export function ungroundedNumbers(answer: string, allowed: Set<string>): string[] {
  return [...numbersIn(answer)].filter((n) => !allowed.has(n));
}
