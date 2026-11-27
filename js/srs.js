/**
 * SM-2 Spaced Repetition Algorithm
 * Ratings: 1 = Again, 2 = Hard, 3 = Good, 4 = Easy
 */

const DAY_MS = 24 * 60 * 60 * 1000;

export function createInitialCardState() {
  return {
    reps: 0,
    interval: 0, // days
    ease: 2.5,
    lapses: 0,
    due: 0,      // timestamp ms (0 = due immediately)
    lastReviewed: 0
  };
}

export function reviewCard(prevState, rating, now = Date.now()) {
  const s = { ...createInitialCardState(), ...(prevState || {}) };
  let { reps, interval, ease, lapses } = s;

  if (rating === 1) {
    // Again: reset streak, review in 10 minutes
    reps = 0;
    interval = 0;
    lapses += 1;
    ease = Math.max(1.3, ease - 0.2);
    return {
      reps,
      interval,
      ease: Number(ease.toFixed(2)),
      lapses,
      due: now + 10 * 60 * 1000,
      lastReviewed: now
    };
  }

  // Successful recall (Hard / Good / Easy)
  if (reps === 0) {
    interval = rating === 4 ? 4 : rating === 3 ? 1 : 0.5;
  } else if (reps === 1) {
    interval = rating === 4 ? 7 : rating === 3 ? 4 : 2;
  } else {
    const mult = rating === 2 ? 1.2 : rating === 4 ? ease * 1.3 : ease;
    interval = Math.max(1, Math.round(interval * mult));
  }

  reps += 1;

  if (rating === 2) ease = Math.max(1.3, ease - 0.15);
  if (rating === 4) ease = Math.min(3.2, ease + 0.15);

  return {
    reps,
    interval,
    ease: Number(ease.toFixed(2)),
    lapses,
    due: now + interval * DAY_MS,
    lastReviewed: now
  };
}

export function getCardMaturity(state) {
  if (!state || state.lastReviewed === 0) return "new";
  if ((state.interval || 0) >= 14) return "mature";
  return "learning";
}

export function formatNextInterval(prevState, rating) {
  if (rating === 1) return "10m";
  const next = reviewCard(prevState, rating, 0);
  if (next.interval < 1) return `${Math.round(next.interval * 24)}h`;
  return `${next.interval}d`;
}
