import {
  CallStateEnum,
  DIFFICULTY_CONFIG,
  type CallLanguage,
  type Difficulty,
  type SessionState,
  type SparringPersonaId,
  type TurnEval,
} from '@echospar/shared';

export interface RouteDecision {
  persona: SparringPersonaId;
  difficulty: Difficulty;
  topic: string;
}

/**
 * 1-turn Switchboard router (EN + FR): infers persona and difficulty from a single caller
 * utterance so the 0:00–0:15 demo hook never devolves into a 3-turn IVR.
 */
export function routeFromUtterance(utterance: string, defaultDifficulty: Difficulty = 'pressure'): RouteDecision {
  const lower = utterance.toLowerCase();

  let difficulty: Difficulty = defaultDifficulty;
  if (/\b(practice|easy|warm.?up|gentle|slow|entraînement|entrainement|facile|doucement)\b/.test(lower)) {
    difficulty = 'practice';
  } else if (/\b(ruthless|brutal|hardcore|no mercy|harsh|impitoyable|sans pitié|sans pitie)\b/.test(lower)) {
    difficulty = 'ruthless';
  } else if (/\b(pressure|tough|hard|strict|interrupt|pression|difficile|exigeant)\b/.test(lower)) {
    difficulty = 'pressure';
  }

  let persona: SparringPersonaId = 'investor';
  if (
    /\b(curie|thesis|thèse|these|physics|physique|chemistry|chimie|science|stem|exam|examen|paper|research|recherche|biology|math|equation|algorithm|quantum|quantique)\b/.test(
      lower,
    )
  ) {
    persona = 'curie';
  } else if (
    /\b(socrates|socrate|philosophy|philosophie|ethics|éthique|ethique|debate|débat|debat|moral|truth|vérité|justice|policy|society|argument|free will|consciousness)\b/.test(
      lower,
    )
  ) {
    persona = 'socrates';
  } else if (
    /\b(investor|investisseur|pitch|startup|founder|fondateur|saas|revenue|revenus|moat|pricing|seed|fundrais|levée|levee|market|marché|b2b|customers?|clients?)\b/.test(
      lower,
    )
  ) {
    persona = 'investor';
  }

  return {
    persona,
    difficulty,
    topic: utterance.trim().slice(0, 280),
  };
}

export function detectLanguageSwitchRequest(utterance: string): CallLanguage | null {
  const lower = utterance.toLowerCase();
  if (/\b(switch to french|speak french|in french|en français|en francais|parle français|passe en français)\b/.test(lower)) {
    return 'fr';
  }
  if (/\b(switch to english|speak english|in english|en anglais|parle anglais|passe en anglais)\b/.test(lower)) {
    return 'en';
  }
  return null;
}

export function isForgetMeRequest(utterance: string): boolean {
  return /\b(forget me|oublie[- ]moi)\b|\b(delete my (data|history|memory)|efface mes (données|donnees|notes))\b/i.test(
    utterance,
  );
}

export function isEndRequest(utterance: string): boolean {
  return /\b(end call|wrap up|i('?m| am) done|that'?s all|goodbye|hang up|give me the verdict|terminer|c'?est fini|au revoir|raccrocher|le verdict)\b/i.test(
    utterance,
  );
}

/** Turns a spoken number into E.164, reading a national number as one of the call language's country. */
function toE164(digits: string, language: CallLanguage): string {
  if (digits.startsWith('+')) return digits;
  if (digits.startsWith('00')) return `+${digits.slice(2)}`;
  if (digits.startsWith('0')) return `${language === 'fr' ? '+33' : '+44'}${digits.slice(1)}`;
  return `+${digits}`;
}

export function parseSmsConsent(utterance: string, fallbackE164?: string, language: CallLanguage = 'en'): {
  decided: boolean;
  granted: boolean;
  number?: string;
} {
  const lower = utterance.toLowerCase();
  if (/\b(no|nope|don'?t|skip|pass|not now|cancel|non|pas maintenant|annule)\b/.test(lower)) {
    return { decided: true, granted: false };
  }
  const phoneMatch = utterance.replace(/[\s().-]/g, '').match(/\+?\d{9,15}/);
  if (/\b(yes|yeah|yep|sure|please|send|text|oui|d'?accord|envoie|vas[- ]y)\b/.test(lower) || phoneMatch) {
    return {
      decided: true,
      granted: true,
      number: phoneMatch ? toE164(phoneMatch[0], language) : fallbackE164,
    };
  }
  return { decided: false, granted: false };
}

export interface EvalStepOutcome {
  issueRuthlessWarning: boolean;
  triggerRuthlessHangup: boolean;
}

/**
 * Deterministic Ruthless final-warning rules (P1-7):
 *  - Warning fires at most once.
 *  - Cannot fire before turn 3.
 *  - Triggers on `warning_flag === true` OR two consecutive turns with `resilience < 40 && evidence < 40`.
 *  - Hang-up triggers only on a subsequent `warning_flag === true` turn after warning was issued.
 */
export function applyEvalToState(state: SessionState, evalResult: TurnEval): EvalStepOutcome {
  state.lastEval = evalResult;
  state.evalDegraded = false;

  const isLowTurn = evalResult.scores.resilience < 40 && evalResult.scores.evidence < 40;
  state.consecutiveLowTurns = isLowTurn ? state.consecutiveLowTurns + 1 : 0;

  if (!DIFFICULTY_CONFIG[state.difficulty].allowEarlyHangup) {
    return { issueRuthlessWarning: false, triggerRuthlessHangup: false };
  }

  if (state.warningIssued && state.warningTurn !== undefined && evalResult.turn_index > state.warningTurn) {
    if (evalResult.warning_flag) {
      return { issueRuthlessWarning: false, triggerRuthlessHangup: true };
    }
    return { issueRuthlessWarning: false, triggerRuthlessHangup: false };
  }

  if (!state.warningIssued && evalResult.turn_index >= 3) {
    if (evalResult.warning_flag || state.consecutiveLowTurns >= 2) {
      state.warningIssued = true;
      state.warningTurn = evalResult.turn_index;
      return { issueRuthlessWarning: true, triggerRuthlessHangup: false };
    }
  }

  return { issueRuthlessWarning: false, triggerRuthlessHangup: false };
}

export function transitionState(state: SessionState, next: SessionState['state']): boolean {
  if (state.state === CallStateEnum.ENDED) return false;
  state.state = next;
  return true;
}
