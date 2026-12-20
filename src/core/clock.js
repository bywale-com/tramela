/** Injectable clock so tests can move time (quote expiry, mock timing). */
export function systemClock() {
  return { now: () => Date.now() };
}

export function manualClock(start = Date.parse('2026-12-20T12:00:00.000Z')) {
  let t = start;
  return {
    now: () => t,
    advance: (ms) => { t += ms; },
    set: (ms) => { t = ms; },
  };
}

export const iso = (ms) => new Date(ms).toISOString();
