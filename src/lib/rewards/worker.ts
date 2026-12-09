/** Align hourly checks to India time without ever interrupting a running scan. */
export function nextRewardsWakeDelay(now: number): number {
  if (!Number.isFinite(now) || now < 0) throw new Error("Invalid worker clock");
  return 3600000 - (now + 330 * 60000) % 3600000;
}

export async function runRewardsWorker(deps: {
  run: () => Promise<void>; wait: (ms: number) => Promise<void>; now: () => number;
  reportError: (error: unknown) => void;
}, cycles = Infinity): Promise<void> {
  for (let i = 0; i < cycles; i++) {
    try { await deps.run(); }
    catch (error) { deps.reportError(error); }
    if (i + 1 < cycles) await deps.wait(nextRewardsWakeDelay(deps.now()));
  }
}
