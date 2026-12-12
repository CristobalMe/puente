import type { FastifyRequest } from "fastify";
import type { Config } from "./config.js";

/**
 * Public origin for links we hand out (merchant QR, sandbox bank page). Behind a tunnel or proxy
 * (ngrok, Caddy) we answer with the origin the caller used, so a QR made through
 * https://xyz.ngrok-free.app points back there. Otherwise PUBLIC_API_URL.
 */
export function requestOrigin(req: FastifyRequest, cfg: Config): string {
  // In production a forwarded host is only believed behind a proxy we trust; otherwise anyone could craft the QR origin.
  if (cfg.ENVIRONMENT === "production" && !cfg.TRUST_PROXY) return cfg.PUBLIC_API_URL;
  const host = (req.headers["x-forwarded-host"] as string | undefined)?.split(",")[0]?.trim();
  if (!host || !/^[\w.-]+(:\d+)?$/.test(host)) return cfg.PUBLIC_API_URL;
  const proto = ((req.headers["x-forwarded-proto"] as string | undefined)?.split(",")[0]?.trim() || "https").toLowerCase();
  return `${proto === "http" ? "http" : "https"}://${host}`;
}
