import { describe, expect, it } from 'vitest';
import { countSpokenWords, findSpokenLineProblems } from '../src/ai/spokenLine';

describe('spoken line check', () => {
  it.each([
    'We measured 94.5% fidelity. What would falsify it?',
    'Vous évitez la question. Quel est votre coût d’acquisition ?',
  ])('accepts %s', (line) => {
    expect(findSpokenLineProblems(line, 2)).toEqual([]);
  });

  it.each([
    ['', 'empty'],
    ['word '.repeat(46), '46 words (max 45)'],
    ['One. Two. Three.', '3 sentences (max 2)'],
    ['That is **weak**.', 'markdown'],
    ['- Prove it.', 'markdown'],
    ['Prove it 🔬', 'emoji'],
    ['(sighs) Prove it.', 'brackets (stage direction?)'],
  ])('flags %j', (line, problem) => {
    expect(findSpokenLineProblems(line, 2)).toContain(problem);
  });

  it('does not count detached French punctuation as words', () => {
    expect(countSpokenWords('Pourquoi donc ?')).toBe(2);
  });
});
