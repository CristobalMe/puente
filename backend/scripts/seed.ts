/**
 * Idempotent demo seed (sandbox only). Two closed-loop merchants that sign in with phone + PIN.
 * Never runs when SEED_DEMO_DATA=false (always false in production).
 */
import { randomBytes, scryptSync } from "node:crypto";
import { fileURLToPath } from "node:url";
import pg from "pg";

export const DEMO_PIN = "1234";
export const DEMO_MERCHANTS = [
  { slug: "agua-esquina", name: "Agua Pura La Esquina", phone: "5500000001", owner: "María López" },
  { slug: "tortilleria-lupita", name: "Tortillería Lupita", phone: "5500000002", owner: "Guadalupe Ruiz" },
];

const pinHash = (pin: string) => {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("base64")}$${scryptSync(pin, salt, 32).toString("base64")}`;
};

export async function seed(url: string, log = console.log) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    for (const m of DEMO_MERCHANTS) {
      await client.query(
        `INSERT INTO merchants (slug, name, phone, pin_hash, owner_name, entity, clabe_last4, bank_account_id, bank_status, api_key_hash)
         VALUES ($1, $2, $3, $4, $5, 'PERSON', '0000', $6, 'ACTIVE', NULL)
         ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name, phone = EXCLUDED.phone, pin_hash = EXCLUDED.pin_hash,
           owner_name = EXCLUDED.owner_name, bank_status = 'ACTIVE', api_key_hash = NULL,
           bank_account_id = COALESCE(merchants.bank_account_id, EXCLUDED.bank_account_id)`,
        [m.slug, m.name, m.phone, pinHash(DEMO_PIN), m.owner, `sbx_bank_${m.slug}`],
      );
      log(`demo merchant ${m.name}: celular ${m.phone}, PIN ${DEMO_PIN}`);
    }
  } finally {
    await client.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (process.env.SEED_DEMO_DATA === "false" || process.env.PEY_MODE === "live") {
    console.log("seed skipped (SEED_DEMO_DATA=false or PEY_MODE=live)");
  } else {
    await seed(process.env.DATABASE_URL ?? "postgres://puente:puente@localhost:5432/puente");
  }
}
