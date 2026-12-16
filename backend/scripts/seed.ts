/**
 * Idempotent demo seed (sandbox only). Two closed-loop merchants that sign in with phone + PIN.
 * Never runs when SEED_DEMO_DATA=false (always false in production).
 */
import { randomBytes, scryptSync } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createDdb, K, type Ddb } from "../src/ddb.js";
import { merchantItem } from "../src/services/merchants.js";

export const DEMO_PIN = "1234";
export const DEMO_MERCHANTS = [
  { slug: "agua-esquina", name: "Agua Pura La Esquina", phone: "5500000001", owner: "María López" },
  { slug: "tortilleria-lupita", name: "Tortillería Lupita", phone: "5500000002", owner: "Guadalupe Ruiz" },
];

const pinHash = (pin: string) => {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("base64")}$${scryptSync(pin, salt, 32).toString("base64")}`;
};

/** El id del comercio demo se deriva del slug, así que volver a sembrar actualiza en vez de duplicar. */
export const demoId = (slug: string) => `00000000-0000-4000-8000-${Buffer.from(slug).toString("hex").slice(0, 12).padEnd(12, "0")}`;

export async function seed(db: Ddb, log = console.log) {
  for (const m of DEMO_MERCHANTS) {
    const id = demoId(m.slug);
    await db.put(
      merchantItem({
        id,
        name: m.name,
        slug: m.slug,
        phone: m.phone,
        pin_hash: pinHash(DEMO_PIN),
        owner_name: m.owner,
        clabe_last4: "0000",
        bank_account_id: `sbx_bank_${m.slug}`,
        bank_status: "ACTIVE",
        bank_error: null,
        created_at: new Date().toISOString(),
      }),
    );
    await db.put({ ...K.merchantPhone(m.phone), merchant_id: id });
    await db.put({ ...K.merchantSlug(m.slug), merchant_id: id });
    log(`demo merchant ${m.name}: celular ${m.phone}, PIN ${DEMO_PIN}`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  if (process.env.SEED_DEMO_DATA === "false" || process.env.PEY_MODE === "live") {
    console.log("seed skipped (SEED_DEMO_DATA=false or PEY_MODE=live)");
  } else {
    // Por defecto siembra en DynamoDB Local. `--remote` lo manda al DynamoDB de la cuenta de AWS,
    // para el despliegue en modo de prueba (nunca en vivo: el guardia de arriba lo impide).
    const remote = process.argv.includes("--remote");
    const table = process.env.TABLE_NAME ?? "puente";
    if (remote) console.log(`sembrando en AWS · tabla ${table} · región ${process.env.AWS_REGION ?? "us-east-1"}`);
    await seed(createDdb(table, remote ? undefined : process.env.DDB_ENDPOINT || "http://localhost:8001"));
  }
}
