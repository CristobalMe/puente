import type { FastifyInstance } from "fastify";
import { ZodError } from "zod";

/** Errors carry a stable `code` so the app can translate them (es-MX / en-US). Same contract as ROSS. */
export class AppError extends Error {
  constructor(
    public code: string,
    public statusCode = 400,
    public params: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

export const notFound = (entity = "resource") => new AppError("errors.not_found", 404, { entity });
export const unauthorized = (code = "errors.unauthorized") => new AppError(code, 401);
export const conflict = (code: string, params: Record<string, unknown> = {}) => new AppError(code, 409, params);

export function installErrorHandlers(app: FastifyInstance) {
  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) {
      return reply.status(err.statusCode).send({ error: { code: err.code, params: err.params } });
    }
    if (err instanceof ZodError) {
      const fields = err.issues.map((i) => ({ loc: i.path.map(String), type: i.code, msg: i.message }));
      return reply.status(422).send({ error: { code: "errors.validation", params: { fields } } });
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status && status < 500) {
      return reply.status(status).send({ error: { code: "errors.bad_request", params: {} } });
    }
    req.log.error(err);
    return reply.status(500).send({ error: { code: "errors.internal", params: {} } });
  });
}
