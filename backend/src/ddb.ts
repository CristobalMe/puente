/**
 * Un solo tablero de DynamoDB para todo Puente (single-table design).
 *
 * Postgres guardaba las invariantes del dinero en el esquema (CHECK balance >= 0,
 * UNIQUE (wallet_id, counter), claves foráneas, transacciones). En DynamoDB esas mismas
 * invariantes viven en las escrituras: condiciones y TransactWriteItems. Las reglas:
 *
 *   - Unicidad  -> un item "puntero" aparte (teléfono, slug, llave pública, provider_ref,
 *                  transaction_id) escrito con `attribute_not_exists(PK)` dentro de la misma
 *                  transacción que el item principal. Dos registros con el mismo teléfono no caben.
 *   - Saldo     -> `ADD balance_cents :delta` con `ConditionExpression balance_cents >= :amt`.
 *                  Nunca se lee-modifica-escribe: el saldo no puede quedar negativo ni perder una resta.
 *   - Atomicidad-> TransactWriteItems. Si una condición falla, no se escribe nada.
 *   - Búsquedas por lista -> GSI1 y GSI2 (ver la tabla de claves abajo).
 *
 * | entidad            | PK                   | SK                  | GSI1PK / GSI1SK                 | GSI2PK / GSI2SK              |
 * |--------------------|----------------------|---------------------|---------------------------------|------------------------------|
 * | llave del emisor   | ISSUER               | ACTIVE              |                                 |                              |
 * | comercio           | MERCHANT#<id>        | PROFILE             | MERCHANTS / <nombre>#<id>       |                              |
 * | puntero celular    | MPHONE#<celular>     | POINTER             |                                 |                              |
 * | puntero slug       | MSLUG#<slug>         | POINTER             |                                 |                              |
 * | sesión de comercio | SESSION#<sha256>     | POINTER             |                                 |                              |
 * | monedero           | WALLET#<id>          | PROFILE             |                                 |                              |
 * | puntero llave pub. | WKEY#<pubkey>        | POINTER             |                                 |                              |
 * | saldo por comercio | WALLET#<wid>         | BAL#<mid>           |                                 |                              |
 * | contador usado     | WALLET#<wid>         | CTR#<n>             |                                 |                              |
 * | movimiento (libro) | WALLET#<wid>         | LEDGER#<iso>#<rnd>  |                                 |                              |
 * | cobro              | CHARGE#<id>          | CHARGE              | MCHARGE#<mid> / <iso>#<id>      | WCHARGE#<wid> / <iso>#<id>   |
 * | solicitud CoDi     | PR#<id>              | PR                  | PRPENDING / <iso>#<id>  (rala)  | CPR#<chargeId> / <iso> (rala)|
 * | puntero provider   | PREF#<provider_ref>  | POINTER             |                                 |                              |
 * | puntero pey tx     | PTX#<transaction_id> | POINTER             |                                 |                              |
 * | recarga            | TOPUP#<id>           | TOPUP               | MTOPUP#<mid> / <iso>#<id>       | WTOPUP#<wid> / <iso>#<id>    |
 * | límite por IP      | RL#<clave>           | W#<ventana>         |                                 |                              |
 *
 * Los índices rala (sparse) solo contienen lo que importa: una solicitud CoDi sale de PRPENDING
 * en cuanto se liquida, así que el poller recorre pocos items.
 */
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  DeleteCommand,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  UpdateCommand,
  type TransactWriteCommandInput,
} from "@aws-sdk/lib-dynamodb";

export type Item = Record<string, any>;
type TxItem = NonNullable<TransactWriteCommandInput["TransactItems"]>[number];

/** Claves de cada entidad. En un solo lugar para que nadie invente un prefijo nuevo a mano. */
export const K = {
  issuer: () => ({ PK: "ISSUER", SK: "ACTIVE" }),
  merchant: (id: string) => ({ PK: `MERCHANT#${id}`, SK: "PROFILE" }),
  merchantPhone: (phone: string) => ({ PK: `MPHONE#${phone}`, SK: "POINTER" }),
  merchantSlug: (slug: string) => ({ PK: `MSLUG#${slug}`, SK: "POINTER" }),
  session: (tokenHash: string) => ({ PK: `SESSION#${tokenHash}`, SK: "POINTER" }),
  wallet: (id: string) => ({ PK: `WALLET#${id}`, SK: "PROFILE" }),
  walletKey: (publicKey: string) => ({ PK: `WKEY#${publicKey}`, SK: "POINTER" }),
  balance: (walletId: string, merchantId: string) => ({ PK: `WALLET#${walletId}`, SK: `BAL#${merchantId}` }),
  counter: (walletId: string, counter: number) => ({ PK: `WALLET#${walletId}`, SK: `CTR#${counter}` }),
  ledger: (walletId: string, at: string, rnd: string) => ({ PK: `WALLET#${walletId}`, SK: `LEDGER#${at}#${rnd}` }),
  charge: (id: string) => ({ PK: `CHARGE#${id}`, SK: "CHARGE" }),
  paymentRequest: (id: string) => ({ PK: `PR#${id}`, SK: "PR" }),
  providerRef: (ref: string) => ({ PK: `PREF#${ref}`, SK: "POINTER" }),
  peyTx: (transactionId: string) => ({ PK: `PTX#${transactionId}`, SK: "POINTER" }),
  topup: (id: string) => ({ PK: `TOPUP#${id}`, SK: "TOPUP" }),
  rateLimit: (key: string, window: number) => ({ PK: `RL#${key}`, SK: `W#${window}` }),
};

/** Prefijos de los índices. `sort` ordena por tiempo y desempata con el id. */
export const GSI = {
  merchants: "MERCHANTS",
  merchantCharges: (merchantId: string) => `MCHARGE#${merchantId}`,
  walletCharges: (walletId: string) => `WCHARGE#${walletId}`,
  pendingRequests: "PRPENDING",
  chargeRequests: (chargeId: string) => `CPR#${chargeId}`,
  merchantTopups: (merchantId: string) => `MTOPUP#${merchantId}`,
  walletTopups: (walletId: string) => `WTOPUP#${walletId}`,
  sort: (at: string | number, id = "") => `${typeof at === "number" ? new Date(at).toISOString() : at}#${id}`,
};

export class Ddb {
  constructor(
    readonly doc: DynamoDBDocumentClient,
    readonly table: string,
  ) {}

  async get<T = Item>(key: Item, consistent = true): Promise<T | undefined> {
    const r = await this.doc.send(new GetCommand({ TableName: this.table, Key: key, ConsistentRead: consistent }));
    return r.Item as T | undefined;
  }

  async put(item: Item, condition?: string): Promise<void> {
    await this.doc.send(new PutCommand({ TableName: this.table, Item: item, ConditionExpression: condition }));
  }

  async delete(key: Item): Promise<void> {
    await this.doc.send(new DeleteCommand({ TableName: this.table, Key: key }));
  }

  /** UpdateItem con ReturnValues=ALL_NEW. Devuelve undefined si la condición no se cumplió. */
  async update<T = Item>(
    key: Item,
    expr: string,
    values?: Item,
    opts: { condition?: string; names?: Record<string, string> } = {},
  ): Promise<T | undefined> {
    try {
      const r = await this.doc.send(
        new UpdateCommand({
          TableName: this.table,
          Key: key,
          UpdateExpression: expr,
          ConditionExpression: opts.condition,
          ExpressionAttributeValues: values && Object.keys(values).length ? values : undefined,
          ExpressionAttributeNames: opts.names,
          ReturnValues: "ALL_NEW",
        }),
      );
      return r.Attributes as T;
    } catch (err) {
      if (isConditionFailed(err)) return undefined;
      throw err;
    }
  }

  async query<T = Item>(o: {
    index?: "GSI1" | "GSI2";
    pk: string;
    sk?: { op: "begins_with" | "<" | "<=" | ">" | ">="; value: string };
    filter?: string;
    values?: Item;
    names?: Record<string, string>;
    limit?: number;
    asc?: boolean;
  }): Promise<T[]> {
    const pkName = o.index ? `${o.index}PK` : "PK";
    const skName = o.index ? `${o.index}SK` : "SK";
    let cond = `#pk = :pk`;
    const names: Record<string, string> = { "#pk": pkName, ...o.names };
    const values: Item = { ":pk": o.pk, ...o.values };
    if (o.sk) {
      names["#sk"] = skName;
      values[":sk"] = o.sk.value;
      cond += o.sk.op === "begins_with" ? ` AND begins_with(#sk, :sk)` : ` AND #sk ${o.sk.op} :sk`;
    }
    const out: T[] = [];
    let last: Item | undefined;
    do {
      const r = await this.doc.send(
        new QueryCommand({
          TableName: this.table,
          IndexName: o.index,
          KeyConditionExpression: cond,
          FilterExpression: o.filter,
          ExpressionAttributeNames: names,
          ExpressionAttributeValues: values,
          ScanIndexForward: o.asc ?? false,
          Limit: o.limit,
          ExclusiveStartKey: last,
          // Los índices secundarios no admiten lectura consistente; la tabla base sí.
          ConsistentRead: o.index ? undefined : true,
        }),
      );
      out.push(...((r.Items ?? []) as T[]));
      last = r.LastEvaluatedKey;
    } while (last && (!o.limit || out.length < o.limit));
    return o.limit ? out.slice(0, o.limit) : out;
  }

  /**
   * Todo o nada. Si alguna condición falla devuelve los índices (0-based) de los items que la
   * rompieron, para que quien llama sepa *cuál* invariante se topó (saldo, contador, cobro ya pagado).
   */
  async transact(items: TxItem[]): Promise<{ ok: true } | { ok: false; failed: number[] }> {
    try {
      await this.doc.send(new TransactWriteCommand({ TransactItems: items }));
      return { ok: true };
    } catch (err) {
      const reasons = (err as { CancellationReasons?: { Code?: string }[] }).CancellationReasons;
      if (reasons) {
        const failed = reasons.map((r, i) => (r.Code === "ConditionalCheckFailed" ? i : -1)).filter((i) => i >= 0);
        if (failed.length) return { ok: false, failed };
      }
      throw err;
    }
  }

  /** Azúcar para armar los items de `transact` sin repetir TableName. */
  tx = {
    put: (item: Item, condition?: string): TxItem => ({ Put: { TableName: this.table, Item: item, ConditionExpression: condition } }),
    update: (key: Item, expr: string, values?: Item, opts: { condition?: string; names?: Record<string, string> } = {}): TxItem => ({
      Update: {
        TableName: this.table,
        Key: key,
        UpdateExpression: expr,
        ConditionExpression: opts.condition,
        ExpressionAttributeValues: values && Object.keys(values).length ? values : undefined,
        ExpressionAttributeNames: opts.names,
      },
    }),
    delete: (key: Item, condition?: string): TxItem => ({ Delete: { TableName: this.table, Key: key, ConditionExpression: condition } }),
  };
}

export const isConditionFailed = (err: unknown) => (err as { name?: string }).name === "ConditionalCheckFailedException";

export function createDdb(table: string, endpoint?: string): Ddb {
  const client = new DynamoDBClient({
    // DynamoDB Local (docker compose) para desarrollo y pruebas; en AWS va el endpoint real.
    ...(endpoint ? { endpoint, credentials: { accessKeyId: "local", secretAccessKey: "local" }, region: process.env.AWS_REGION ?? "us-east-1" } : {}),
    maxAttempts: 4,
  });
  const doc = DynamoDBDocumentClient.from(client, {
    marshallOptions: { removeUndefinedValues: true, convertClassInstanceToMap: false },
  });
  return new Ddb(doc, table);
}
