import { TramelaError } from '../core/errors.js';
import { iso } from '../core/clock.js';
import { fromMicros } from '../core/canonical.js';

/** Live spend: budget from config, committed spend from the ledger (DATA-MODEL v0.3 §2). */
export function createSpend({ db, clock, config }) {
  const budgetMicros = Math.round(config.liveBudgetUsd * 1e6);
  const committedQ = db.prepare("SELECT COALESCE(SUM(estimated_micros), 0) AS m FROM spend_ledger WHERE workspace_id = ? AND status <> 'released'");

  const countQ = db.prepare("SELECT COUNT(*) AS n FROM spend_ledger WHERE workspace_id = ? AND status <> 'released'");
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
        predictions_committed: predictions(ws),
        note: 'Committed spend is Tramela\'s estimate from Pruna list prices, counting every attempt sent to Pruna (failed ones included). Reconcile with the Pruna dashboard.',
      };
    },
    /** Remaining budget after a hypothetical charge (micros, may be negative). */
    after(ws, micros) {
      return budgetMicros - committed(ws) - micros;
    },
    check(ws, micros) {
      if (!config.liveConfigured) throw new TramelaError('live_not_configured', 'No live provider is configured.', { status: 409 });
      if (config.liveMaxPredictions > 0 && predictions(ws) >= config.liveMaxPredictions) {
        throw new TramelaError('prediction_limit_reached', `The approved number of live predictions (${config.liveMaxPredictions}) has been used. No further Pruna request will be made.`, { status: 409 });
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
