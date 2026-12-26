import { describe, expect, it } from 'vitest';
import { routeFromUtterance } from '../src/state/machine';

describe('the Switchboard', () => {
  it.each([
    ['Je veux parler d’éthique', 'socrates', 'pressure'],
    ['On va chercher la vérité', 'socrates', 'pressure'],
    ['Ma thèse, sans pitié', 'curie', 'ruthless'],
    ['Je prépare ma soutenance de biologie', 'curie', 'pressure'],
    ['I want to pitch one of these apps', 'investor', 'pressure'],
  ])('routes "%s" to %s (%s)', (utterance, persona, difficulty) => {
    expect(routeFromUtterance(utterance)).toMatchObject({ persona, difficulty });
  });
});
