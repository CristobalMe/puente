/** Arranque local (`npm run dev` / docker compose). En AWS el punto de entrada es src/lambda.ts. */
import { buildApp } from "./app.js";
import { loadConfig } from "./config.js";
import { createDdb } from "./ddb.js";

const cfg = loadConfig();
const db = createDdb(cfg.TABLE_NAME, cfg.DDB_ENDPOINT || undefined);
const { app } = await buildApp(cfg, db);

const shutdown = async () => {
  await app.close();
  process.exit(0);
};
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

await app.listen({ host: "0.0.0.0", port: cfg.PORT });
