// npm run recover -- GENERATION_ID PREDICTION_ID
// Re-attaches a Pruna prediction that already exists (e.g. after provider_submit_unknown, found on
// the Pruna dashboard) to the generation's failed live attempt. This command sends NOTHING to Pruna:
// the running Tramela worker (npm start) then polls that prediction and downloads its result.
// It never creates a prediction and adds no spend (PRD v0.3 V11).
import { createApp } from './app.js';

const [genId, predictionId] = process.argv.slice(2);
if (!genId || !predictionId) {
  console.error('usage: npm run recover -- GENERATION_ID PREDICTION_ID');
  process.exit(2);
}
const app = createApp({}, { workerLabel: 'recover-cli' });
try {
  const g = app.services.generations.recoverPrediction(app.ctx('system', 'recover-cli'), genId, predictionId);
  console.log(`Generation ${g.id} is running again, linked to prediction ${g.provider.prediction_id}.`);
  console.log('Start or keep running `npm start`; its worker polls this prediction and downloads the result. No new prediction is created.');
} catch (err) {
  console.error(`recover failed: ${err.code ?? 'error'}: ${err.message}`);
  process.exitCode = 1;
} finally {
  await app.close();
}
