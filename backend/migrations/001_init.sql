-- Puente · esquema inicial
-- Montos siempre en centavos (bigint). Nunca floats para dinero.

CREATE TABLE issuer_keys (
  kid          text PRIMARY KEY,
  private_pem  text NOT NULL,          -- solo dev. En producción la llave vive en un KMS/HSM.
  public_jwk   jsonb NOT NULL,
  active       boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE merchants (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name          text NOT NULL,
  slug          text NOT NULL UNIQUE,
  api_key_hash  text NOT NULL UNIQUE,  -- sha256 del API key; el key en claro solo se muestra una vez
  pey_account   text,                  -- referencia de la cuenta pey del comercio (a su nombre)
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE wallets (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  phone         text,
  public_key    text NOT NULL UNIQUE,  -- punto P-256 sin comprimir (65 bytes) en base64url
  status        text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  created_at    timestamptz NOT NULL DEFAULT now()
);

-- Circuito cerrado: el saldo es por (cliente, comercio). Lo que cargas en la Tienda X solo se gasta en la Tienda X.
CREATE TABLE wallet_balances (
  wallet_id      uuid NOT NULL REFERENCES wallets(id),
  merchant_id    uuid NOT NULL REFERENCES merchants(id),
  balance_cents  bigint NOT NULL DEFAULT 0 CHECK (balance_cents >= 0),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (wallet_id, merchant_id)
);

CREATE TABLE charges (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id    uuid NOT NULL REFERENCES merchants(id),
  amount_cents   bigint NOT NULL CHECK (amount_cents > 0),
  description    text,
  nonce          text NOT NULL UNIQUE,
  status         text NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending', 'paid', 'expired', 'cancelled')),
  paid_via       text CHECK (paid_via IN ('codi', 'wallet')),
  wallet_id      uuid REFERENCES wallets(id),
  expires_at     timestamptz NOT NULL,
  paid_at        timestamptz,
  created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX charges_merchant_created ON charges (merchant_id, created_at DESC);

-- Cada Mensaje de Cobro CoDi creado en pey. purpose = charge (compra) | topup (recarga de saldo).
CREATE TABLE payment_requests (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  merchant_id    uuid NOT NULL REFERENCES merchants(id),
  purpose        text NOT NULL CHECK (purpose IN ('charge', 'topup')),
  charge_id      uuid REFERENCES charges(id),
  wallet_id      uuid REFERENCES wallets(id),
  amount_cents   bigint NOT NULL CHECK (amount_cents > 0),
  provider_ref   text NOT NULL UNIQUE,
  pay_url        text,
  status         text NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending', 'paid', 'rejected', 'expired', 'needs_refund')),
  created_at     timestamptz NOT NULL DEFAULT now(),
  settled_at     timestamptz
);

-- Pagos firmados por el celular del cliente (flujo sin internet).
CREATE TABLE wallet_payments (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_id      uuid NOT NULL REFERENCES wallets(id),
  charge_id      uuid NOT NULL UNIQUE REFERENCES charges(id),
  counter        bigint NOT NULL,
  jws            text NOT NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  UNIQUE (wallet_id, counter)            -- un contador nunca se acepta dos veces
);

-- Libro de movimientos: todo cambio de saldo deja rastro.
CREATE TABLE ledger_entries (
  id             bigserial PRIMARY KEY,
  wallet_id      uuid NOT NULL REFERENCES wallets(id),
  merchant_id    uuid NOT NULL REFERENCES merchants(id),
  kind           text NOT NULL CHECK (kind IN ('topup', 'spend', 'refund')),
  amount_cents   bigint NOT NULL,        -- positivo abona, negativo descuenta
  charge_id      uuid REFERENCES charges(id),
  payment_request_id uuid REFERENCES payment_requests(id),
  created_at     timestamptz NOT NULL DEFAULT now()
);

-- Idempotencia de webhooks: el mismo evento de pey nunca se procesa dos veces.
CREATE TABLE webhook_events (
  event_id      text PRIMARY KEY,
  payload       jsonb NOT NULL,
  received_at   timestamptz NOT NULL DEFAULT now()
);
