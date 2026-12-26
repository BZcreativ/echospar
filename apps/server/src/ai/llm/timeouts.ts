/** A stuck evaluation would hold up every later one of the same call. */
export const EVALUATE_TIMEOUT_MS = 10_000;

/** Healthy first tokens take about half a second; past this the caller hears dead air. */
export const FIRST_TOKEN_TIMEOUT_MS = 4000;
