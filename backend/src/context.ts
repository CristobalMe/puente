import type { FastifyBaseLogger } from "fastify";
import type { Config } from "./config.js";
import type { Issuer } from "./crypto/issuer.js";
import type { Ddb } from "./ddb.js";
import type { PeyClient } from "./pey/types.js";
import type { Limiter } from "./security.js";

export type Ctx = {
  cfg: Config;
  db: Ddb;
  issuer: Issuer;
  pey: PeyClient;
  limiter: Limiter;
  log: FastifyBaseLogger;
};
