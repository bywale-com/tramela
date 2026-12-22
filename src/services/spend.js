import { TramelaError } from '../core/errors.js';
import { iso } from '../core/clock.js';
import { fromMicros } from '../core/canonical.js';

/** Live spend: budget from config, committed spend from the ledger (DATA-MODEL v0.3 §2). */
export function createSpend({ db, clock, config }) {
  const budgetMicros = Math.round(config.liveBudgetUsd * 1e6);
  const committedQ = db.prepare("SELECT COALESCE(SUM(estimated_micros), 0) AS m FROM spend_ledger WHERE workspace_id = ? AND status <> 'released'");

  // Attempt allowance and money are separate (PRD v0.3 E11): every ledger row is an attempt that
  // reached the create step and consumes the allowance for good, even when its estimated money is
  // released after a definitive rejection. An upload failure never writes a row, so it uses nothing.
  const countQ = db.prepare('SELECT COUNT(*) AS n FROM spend_ledger WHERE workspace_id = ?');
  const committed = (ws) => Number(committedQ.get(ws).m);
  const predictions = (ws) => Number(countQ.get(ws).n);
  return {
    budgetMicros,
    committed,
    view(ws) {
      const c = committed(ws);
      return {
        configured: config.liveConfigured,
        provider: 'pruna',
        budget_usd: fromMicros(budgetMicros),
        committed_usd: fromMicros(c),
        remaining_usd: fromMicros(Math.max(0, budgetMicros - c)),
        engines_enabled: config.liveEngines.length ? config.liveEngines : null,
        max_predictions: config.liveMaxPredictions || null,
        predictions_sent: predictions(ws),
        note: 'Committed spend is Tramela\'s estimate from Pruna list prices for attempts that may have been charged (released when Pruna definitively rejected the request). Predictions sent counts every create request, rejected ones included, and never goes down. Reconcile with the Pruna dashboard.',
      };
    },
    /** Remaining budget after a hypothetical charge (micros, may be negative). */
    after(ws, micros) {
      return budgetMicros - committed(ws) - micros;
    },
    check(ws, micros) {
      if (!config.liveConfigured) throw new TramelaError('live_not_configured', 'No live provider is configured.', { status: 409 });
      if (config.liveMaxPredictions > 0 && predictions(ws) >= config.liveMaxPredictions) {
        throw new TramelaError('prediction_limit_reached', `The approved number of live prediction requests (${config.liveMaxPredictions}) has been used, rejected requests included. No further Pruna request will be made.`, { status: 409 });
      }
      const left = budgetMicros - committed(ws);
      if (micros > left) {
        throw new TramelaError('budget_exceeded', `This would exceed the live budget: about $${fromMicros(micros)} needed, $${fromMicros(Math.max(0, left))} of $${fromMicros(budgetMicros)} left.`, { status: 409 });
      }
    },
    /** Called inside the transaction that marks an attempt as submitting. */
    commit({ workspaceId, attemptId, generationId, engine, resolution, billableSeconds, unitMicros, estimatedMicros }) {
      const now = iso(clock.now());
      db.prepare(`INSERT INTO spend_ledger (workspace_id, attempt_id, generation_id, provider, model, resolution, billable_seconds, unit_price_micros, estimated_micros, status, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'committed', ?, ?) ON CONFLICT (attempt_id) DO NOTHING`)
        .run(workspaceId, attemptId, generationId, engine.provider, engine.model, resolution, billableSeconds, unitMicros, estimatedMicros, now, now);
    },
    release(attemptId) {
      db.prepare("UPDATE spend_ledger SET status = 'released', updated_at = ? WHERE attempt_id = ? AND status = 'committed'").run(iso(clock.now()), attemptId);
    },
  };
}
