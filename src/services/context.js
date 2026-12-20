const SURFACES = new Set(['ui', 'mcp', 'worker', 'system']);

/** Builds the service context. `client` is redacted per DATA-MODEL §10. */
export function makeCtx(workspaceId, surface, client) {
  if (!SURFACES.has(surface)) throw new Error(`unknown surface ${surface}`);
  return { workspaceId, surface, client: sanitizeClient(client) };
}

export function sanitizeClient(client) {
  if (client === undefined || client === null) return null;
  const s = String(client).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 100);
  return s || null;
}
