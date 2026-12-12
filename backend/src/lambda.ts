/**
 * Punto de entrada en AWS: la misma app de Fastify, servida por API Gateway (HTTP API).
 *
 * La función atiende dos cosas:
 *   - peticiones HTTP (API Gateway, formato de carga 2.0)
 *   - el reloj del poller: EventBridge la invoca cada minuto con `{"source":"puente.poller"}`
 *     para confirmar con pey los cobros cuyo webhook no llegó (ver services/poller.ts).
 *
 * Todo lo caro (leer los secretos de SSM, generar/leer la llave del emisor, construir Fastify)
 * pasa una sola vez por contenedor y se reusa en las siguientes invocaciones.
 */
import awsLambdaFastify from "@fastify/aws-lambda";
import { GetParametersCommand, SSMClient } from "@aws-sdk/client-ssm";
import type { FastifyInstance } from "fastify";
import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import type { Ctx } from "./context.js";
import { createDdb } from "./ddb.js";
import { pollOnce } from "./services/poller.js";

/**
 * La llave de pey y el secreto del webhook viven en SSM Parameter Store como SecureString (cifrados
 * con KMS, gratis). No van en variables de entorno: ahí se verían en la consola de Lambda y en la
 * plantilla de CloudFormation. Se ponen con `pey-key.command` después de desplegar; mientras tanto
 * la API arranca igual, pey contesta errors.pey_unauthorized y /health lo muestra.
 *
 * Parameter Store no acepta valores vacíos, así que "pendiente" significa «todavía no hay llave».
 */
const UNSET = "pendiente";

async function loadSecrets() {
  const wanted = Object.entries({
    PEY_API_KEY: process.env.PEY_API_KEY_PARAM,
    PEY_WEBHOOK_SECRET: process.env.PEY_WEBHOOK_SECRET_PARAM,
  }).filter((e): e is [string, string] => !!e[1]);
  if (!wanted.length) return;
  const ssm = new SSMClient({});
  const out = await ssm.send(new GetParametersCommand({ Names: wanted.map(([, p]) => p), WithDecryption: true }));
  for (const [env, param] of wanted) {
    const value = out.Parameters?.find((p) => p.Name === param)?.Value?.trim() ?? "";
    if (value && value !== UNSET) process.env[env] = value;
  }
}

type Proxy = (event: unknown, context: unknown) => Promise<unknown>;

let started: Promise<{ app: FastifyInstance; ctx: Ctx; proxy: Proxy }> | undefined;

function start() {
  started ??= (async () => {
    await loadSecrets();
    const cfg = loadConfig();
    const db = createDdb(cfg.TABLE_NAME, cfg.DDB_ENDPOINT || undefined);
    const { app, ctx } = await buildApp(cfg, db, { noPoller: true });
    // El adaptador decora la petición, así que se engancha antes de `ready()`.
    const proxy = awsLambdaFastify(app, { serializeLambdaArguments: false }) as unknown as Proxy;
    await app.ready();
    return { app, ctx, proxy };
  })();
  return started;
}

export const handler = async (event: any, context: any) => {
  const { ctx, proxy } = await start();
  if (event?.source === "puente.poller") {
    const settled = await pollOnce(ctx, (o, msg) => ctx.log.info(o, msg));
    return { settled };
  }
  return proxy(event, context);
};
