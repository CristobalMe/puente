import type { FastifyBaseLogger } from "fastify";
import type { Config } from "./config.js";
import type { Issuer } from "./crypto/issuer.js";
import type { Db } from "./db.js";
import type { PeyClient } from "./pey/types.js";
import type { ChargeEvents } from "./services/events.js";

export type Ctx = {
  cfg: Config;
  db: Db;
  issuer: Issuer;
  pey: PeyClient;
  events: ChargeEvents;
  log: FastifyBaseLogger;
};
