import type { FastifyReply, FastifyRequest } from "fastify";
import type { Config } from "./config.js";

/**
 * Browser sessions live in an HttpOnly cookie, so page scripts (and any XSS) can never read the token.
 * Native apps keep sending `Authorization: Bearer` from Keychain / Keystore and never see this.
 *
 * - SameSite=Lax: other sites cannot make the browser send it on a POST.
 * - Mutating requests that come with the cookie must also send `X-Puente-Csrf: 1` (see merchants.ts):
 *   a custom header forces a CORS preflight that foreign origins fail.
 * - Production: `__Host-` prefix (browser enforces Secure, Path=/ and no Domain) and Secure always.
 *   Elsewhere Secure follows the request, so plain http://localhost keeps working for development.
 */
export const wantsCookie = (req: FastifyRequest) => req.headers["x-puente-session"] === "cookie";

const prod = (cfg: Config) => cfg.ENVIRONMENT === "production";
export const cookieName = (cfg: Config) => (prod(cfg) ? "__Host-puente_session" : "puente_session");
const secure = (cfg: Config, req: FastifyRequest) => prod(cfg) || req.protocol === "https";

export function readSessionCookie(cfg: Config, req: FastifyRequest): string {
  const name = cookieName(cfg);
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return "";
}

function write(cfg: Config, req: FastifyRequest, reply: FastifyReply, value: string, maxAgeS: number) {
  const attrs = ["Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${maxAgeS}`];
  if (secure(cfg, req)) attrs.push("Secure");
  reply.header("set-cookie", `${cookieName(cfg)}=${value}; ${attrs.join("; ")}`);
}

export const setSessionCookie = (cfg: Config, req: FastifyRequest, reply: FastifyReply, token: string) =>
  write(cfg, req, reply, token, cfg.SESSION_TTL_DAYS * 86_400);

export const clearSessionCookie = (cfg: Config, req: FastifyRequest, reply: FastifyReply) => write(cfg, req, reply, "", 0);
