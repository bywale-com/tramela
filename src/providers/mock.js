import { readFixtureBytes, FIXTURE_MANIFEST } from '../services/assets.js';
import { sha256Hex } from '../core/ids.js';
import { MOCK_MODEL } from '../capabilities/object-swap.js';

export const MOCK_NOTICE = 'Mock output: not a character replacement and not evidence of output quality or fidelity.';

/**
 * Deterministic, time-based mock provider (PRD D6). Progress is derived from
 * the attempt's started_at, so a worker restart simply continues.
 */
export function createMockProvider({ runMs }) {
  const template = FIXTURE_MANIFEST.provider_templates['mock-output-template'];
  const templateBytes = readFixtureBytes(template.file);
  const posterBytes = readFixtureBytes(template.poster);
  const templateSha = sha256Hex(templateBytes);

  return {
    name: 'mock',
    model: MOCK_MODEL,
    /** Returns { status: 'running', progress } | { status: 'failed', code, message } | { status: 'succeeded' } */
    advance({ attempt, source, now }) {
      const elapsed = Math.max(0, now - Date.parse(attempt.started_at));
      const failFirst = source?.metadata?.mock_behavior === 'fail_first_attempt' && attempt.number === 1;
      if (failFirst && elapsed >= runMs * 0.5) {
        return { status: 'failed', code: 'mock_provider_unavailable', message: 'The mock provider reported it was unavailable (scripted failure drill). Retry to run attempt 2.' };
      }
      if (elapsed >= runMs) return { status: 'succeeded' };
      return { status: 'running', progress: Math.min(99, Math.floor((elapsed / runMs) * 100)) };
    },
    /** Deterministic outputs for a generation attempt. */
    produce({ generation, attempt, inputs }) {
      const manifest = {
        is_mock: true,
        notice: MOCK_NOTICE,
        generation_id: generation.id,
        attempt_number: attempt.number,
        request_hash: generation.request_hash,
        inputs: inputs.map((i) => ({ asset_id: i.asset_id, role: i.role, figure: i.figure || null, sha256: i.sha256 })),
        provider: 'mock',
        provider_model: MOCK_MODEL,
        template_sha256: templateSha,
      };
      return {
        video: templateBytes,
        poster: posterBytes,
        manifest: Buffer.from(JSON.stringify(manifest, null, 2) + '\n'),
      };
    },
  };
}
