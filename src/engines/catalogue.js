// Object Swap engines. Live prices are Pruna's published list prices
// (docs.api.pruna.ai, read 20 Dec 2026). They are estimates of Pruna's
// charge, not Tramela prices. Update here when Pruna changes them.
const PRICE_SOURCE_AS_OF = '2026-12-20';

export const ENGINES = {
  mock: {
    id: 'mock',
    label: 'Mock',
    provider: 'mock',
    model: 'mock-object-swap-v0',
    live: false,
    resolutions: { '720p': 50_000 }, // MOCK-USD micros per second (PRD v0.1 D8)
    default_resolution: '720p',
    max_replacements: 3,
    currency: 'MOCK-USD',
    description: 'No charge · fixture output, not a real swap',
  },
  'pruna:p-video-replace': {
    id: 'pruna:p-video-replace',
    label: 'Pruna p-video-replace',
    provider: 'pruna',
    model: 'p-video-replace',
    live: true,
    resolutions: { '720p': 30_000, '1080p': 60_000 },
    default_resolution: '720p',
    max_replacements: 3,
    currency: 'USD',
    images_param: 'images',
    description: 'Places the referenced person or people into the video, keeping motion and audio.',
    price_source: 'https://docs.api.pruna.ai/guides/models/p-video-replace',
    price_as_of: PRICE_SOURCE_AS_OF,
  },
  'pruna:p-video-2-pro-replace': {
    id: 'pruna:p-video-2-pro-replace',
    label: 'Pruna p-video-2-pro-replace',
    provider: 'pruna',
    model: 'p-video-2-pro-replace',
    live: true,
    resolutions: { '480p': 50_000, '768p': 100_000, '1080p': 120_000 },
    default_resolution: '768p',
    max_replacements: 2,
    currency: 'USD',
    images_param: 'images',
    description: 'Replaces one or two people; keeps camera, background, other people and audio (lips follow audio).',
    price_source: 'https://docs.api.pruna.ai/guides/models/p-video-2-pro-replace',
    price_as_of: PRICE_SOURCE_AS_OF,
  },
};

/** `config` is the runtime config (liveConfigured, liveEngineEnabled). */
export function engineView(e, config) {
  const enabled = !e.live || config.liveEngineEnabled(e.id);
  const reason = enabled ? null : !config.liveConfigured
    ? 'Live provider not configured (set PRUNA_API_KEY and TRAMELA_LIVE_BUDGET_USD).'
    : 'Not enabled for this run (TRAMELA_LIVE_ENGINES).';
  return {
    id: e.id,
    label: e.label,
    provider: e.provider,
    model: e.model,
    live: e.live,
    available: enabled,
    unavailable_reason: reason,
    resolutions: Object.entries(e.resolutions).map(([r, micros]) => ({ resolution: r, price_per_second: (micros / 1e6).toFixed(2), currency: e.currency, enabled: !e.live || config.liveResolutionEnabled(e.id, r) })),
    default_resolution: e.default_resolution,
    max_replacements: e.max_replacements,
    description: e.description,
    ...(e.price_source ? { price_source: e.price_source, price_as_of: e.price_as_of } : {}),
  };
}
