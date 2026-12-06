// Server-side run verification.
//
// A game that can re-simulate a run from its input log registers a loader
// here. POST /api/runs then ignores the time the client claims and records the
// time the replay reproduces. Games without an entry are stored unverified,
// as before.
//
// The verifier is the game's own ingested build, bundled at portal build time
// from apps/web/public/games/<slug>/, so the server always simulates the same
// version the site serves. A build that does not expose a headless entry point
// (an older ingest) yields `null` and the game falls back to unverified.

export interface ReplayVerdict {
  valid: boolean;
  result: string | null;
  ticks: number;
  ms: number;
  timedOut?: boolean;
}

export interface RunVerifier {
  version: string;
  replay(rep: unknown, opts?: { maxMs?: number }): ReplayVerdict;
}

export type VerifyOutcome =
  | { ok: true; ms: number; version: string }
  | { ok: false; status: number; error: string };

// Bounds on what one submission can make the server do.
const MAX_INPUTS = 20_000;
const MAX_INPUT_ARITY = 6;
const REPLAY_BUDGET_MS = 4_000;

function isVerifier(v: unknown): v is RunVerifier {
  if (!v || typeof v !== "object") return false;
  const o = v as { version?: unknown; replay?: unknown };
  return typeof o.version === "string" && typeof o.replay === "function";
}

const loaders: Record<string, () => Promise<unknown>> = {
  "line-tower-wars": async () => {
    // Plain browser script: it publishes globalThis.LTW and skips booting the
    // UI when there is no document.
    // @ts-expect-error -- not a module; imported only for that side effect.
    await import("../../public/games/line-tower-wars/main.js");
    return (globalThis as { LTW?: unknown }).LTW;
  },
};

const cache = new Map<string, Promise<RunVerifier | null>>();

/** The verifier for a game, or null when it has none (or its build predates one). */
export function getVerifier(slug: string): Promise<RunVerifier | null> {
  if (!Object.hasOwn(loaders, slug)) return Promise.resolve(null);
  let p = cache.get(slug);
  if (!p) {
    p = loaders[slug]()
      .then((v) => (isVerifier(v) ? v : null))
      .catch(() => null);
    cache.set(slug, p);
  }
  return p;
}

function wellFormed(rep: unknown): rep is { v: string; seed: number; ticks: number; inputs: unknown[][] } {
  if (!rep || typeof rep !== "object") return false;
  const r = rep as Record<string, unknown>;
  if (typeof r.v !== "string" || !Number.isInteger(r.seed) || !Number.isInteger(r.ticks)) return false;
  if ((r.ticks as number) <= 0) return false;
  if (!Array.isArray(r.inputs) || r.inputs.length > MAX_INPUTS) return false;
  return r.inputs.every(
    (a) =>
      Array.isArray(a) &&
      a.length >= 2 &&
      a.length <= MAX_INPUT_ARITY &&
      a.every((x) => typeof x === "number" || (typeof x === "string" && x.length <= 16)),
  );
}

/** Re-simulate a submitted replay. Only a reproduced win is accepted. */
export function verifyReplay(verifier: RunVerifier, replay: unknown): VerifyOutcome {
  if (replay == null) {
    return { ok: false, status: 400, error: "this game requires a replay with each run" };
  }
  if (!wellFormed(replay)) {
    return { ok: false, status: 400, error: "malformed replay" };
  }
  if (replay.v !== verifier.version) {
    return {
      ok: false,
      status: 409,
      error: `replay is from version ${replay.v.slice(0, 16)}; current is ${verifier.version}`,
    };
  }
  let verdict: ReplayVerdict;
  try {
    verdict = verifier.replay(
      { seed: replay.seed, ticks: replay.ticks, inputs: replay.inputs },
      { maxMs: REPLAY_BUDGET_MS },
    );
  } catch {
    return { ok: false, status: 422, error: "replay could not be simulated" };
  }
  if (verdict?.timedOut) {
    return { ok: false, status: 422, error: "replay took too long to verify" };
  }
  if (!verdict?.valid || verdict.result !== "won" || !Number.isFinite(verdict.ms) || verdict.ms <= 0) {
    return { ok: false, status: 422, error: "replay does not reproduce a win" };
  }
  return { ok: true, ms: verdict.ms, version: verifier.version };
}
