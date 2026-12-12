/**
 * Crea (o reinicia) el tablero de DynamoDB para desarrollo y pruebas, contra DynamoDB Local.
 * En AWS el tablero lo crea el stack de CDK: si cambias las claves o los índices aquí,
 * cámbialos también en `infra/lib/puente-stack.ts` (son el mismo esquema).
 */
import {
  CreateTableCommand,
  DeleteTableCommand,
  DescribeTableCommand,
  DynamoDBClient,
  UpdateTimeToLiveCommand,
} from "@aws-sdk/client-dynamodb";
import { fileURLToPath } from "node:url";

export const TABLE_SCHEMA = {
  BillingMode: "PAY_PER_REQUEST" as const,
  AttributeDefinitions: [
    { AttributeName: "PK", AttributeType: "S" as const },
    { AttributeName: "SK", AttributeType: "S" as const },
    { AttributeName: "GSI1PK", AttributeType: "S" as const },
    { AttributeName: "GSI1SK", AttributeType: "S" as const },
    { AttributeName: "GSI2PK", AttributeType: "S" as const },
    { AttributeName: "GSI2SK", AttributeType: "S" as const },
  ],
  KeySchema: [
    { AttributeName: "PK", KeyType: "HASH" as const },
    { AttributeName: "SK", KeyType: "RANGE" as const },
  ],
  GlobalSecondaryIndexes: [
    {
      IndexName: "GSI1",
      KeySchema: [
        { AttributeName: "GSI1PK", KeyType: "HASH" as const },
        { AttributeName: "GSI1SK", KeyType: "RANGE" as const },
      ],
      Projection: { ProjectionType: "ALL" as const },
    },
    {
      IndexName: "GSI2",
      KeySchema: [
        { AttributeName: "GSI2PK", KeyType: "HASH" as const },
        { AttributeName: "GSI2SK", KeyType: "RANGE" as const },
      ],
      Projection: { ProjectionType: "ALL" as const },
    },
  ],
};

export async function createTable(table: string, endpoint: string, { reset = false } = {}, log = console.log) {
  const client = new DynamoDBClient({
    endpoint,
    region: process.env.AWS_REGION ?? "us-east-1",
    credentials: { accessKeyId: "local", secretAccessKey: "local" },
  });
  const exists = async () => {
    try {
      await client.send(new DescribeTableCommand({ TableName: table }));
      return true;
    } catch (err) {
      if ((err as { name?: string }).name === "ResourceNotFoundException") return false;
      throw err;
    }
  };

  if (reset && (await exists())) await client.send(new DeleteTableCommand({ TableName: table }));
  if (!reset && (await exists())) {
    log(`tabla ${table} lista`);
    return;
  }
  await client.send(new CreateTableCommand({ TableName: table, ...TABLE_SCHEMA }));
  // Sesiones y contadores de límite se borran solos.
  await client.send(
    new UpdateTimeToLiveCommand({ TableName: table, TimeToLiveSpecification: { AttributeName: "ttl", Enabled: true } }),
  );
  log(`tabla ${table} creada`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const endpoint = process.env.DDB_ENDPOINT || "http://localhost:8001";
  await createTable(process.env.TABLE_NAME ?? "puente", endpoint, { reset: process.argv.includes("--reset") });
}
