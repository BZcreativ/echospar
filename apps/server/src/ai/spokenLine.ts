const MAX_SPOKEN_WORDS = 45;

/** Lists what would sound wrong if this reply were read aloud on a phone call. Empty means it is fine. */
export function findSpokenLineProblems(line: string, maxSentences: number): string[] {
  const problems: string[] = [];
  const words = countSpokenWords(line);
  if (words === 0) problems.push('empty');
  if (words > MAX_SPOKEN_WORDS) problems.push(`${words} words (max ${MAX_SPOKEN_WORDS})`);
  const sentences = line.split(/[.!?…]+(?:\s|$)/).filter((s) => countSpokenWords(s) > 0).length;
  if (sentences > maxSentences) problems.push(`${sentences} sentences (max ${maxSentences})`);
  if (/[*_#`]|^\s*[-•]\s/m.test(line)) problems.push('markdown');
  if (/\p{Extended_Pictographic}/u.test(line)) problems.push('emoji');
  if (/[([]/.test(line)) problems.push('brackets (stage direction?)');
  return problems;
}

/** Ignores standalone punctuation, which French sets off with spaces ("Pourquoi ?"). */
export function countSpokenWords(line: string): number {
  return line.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}
