/**
 * Idempotent demo seed. Two closed-loop merchants with fixed dev API keys.
 * Never runs when SEED_DEMO_DATA=false.
 */
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import pg from "pg";

export const DEMO_MERCHANTS = [
  { slug: "agua-esquina", name: "Agua Pura La Esquina", apiKey: "dev-agua-esquina-key" },
  { slug: "tortilleria-lupita", name: "Tortillería Lupita", apiKey: "dev-tortilleria-lupita-key" },
];

export async function seed(url: string, log = console.log) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    for (const m of DEMO_MERCHANTS) {
      const hash = createHash("sha256").update(m.apiKey).digest("hex");
      await client.query(
        `INSERT INTO merchants (slug, name, api_key_hash) VALUES ($1, $2, $3)
         ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name, api_key_hash = EXCLUDED.api_key_hash`,
        [m.slug, m.name, hash],
      );
      log(`merchant ${m.slug}  api key: ${m.apiKey}`);
    }
  } finally {
    await client.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (process.env.SEED_DEMO_DATA === "false") {
    console.log("SEED_DEMO_DATA=false, skipping seed");
  } else {
    await seed(process.env.DATABASE_URL ?? "postgres://puente:puente@localhost:5432/puente");
  }
}
