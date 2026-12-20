/** Typed error with a stable code shared by every surface. */
export class TramelaError extends Error {
  constructor(code, message, { status = 400, details } = {}) {
    super(message);
    this.code = code;
    this.status = status;
    this.details = details;
  }
  toJSON() {
    return { code: this.code, message: this.message, ...(this.details ? { details: this.details } : {}) };
  }
}

export const notFound = (what, id) => new TramelaError('not_found', `No ${what} ${id} in this workspace.`, { status: 404 });
export const invalidState = (msg) => new TramelaError('invalid_state', msg, { status: 409 });
export const validationFailed = (details) =>
  new TramelaError('validation_failed', 'The request is invalid. ' + details.map((d) => `${d.field}: ${d.message}`).join('; '), { status: 422, details });
