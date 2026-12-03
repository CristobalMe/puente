-- Puente · de demo a producción
-- Comercios sin API key: se registran con celular + PIN y su CLABE se da de alta en pey (bank account),
-- así cada cobro CoDi llega directo a la cuenta del comercio.

ALTER TABLE merchants ALTER COLUMN api_key_hash DROP NOT NULL;
ALTER TABLE merchants
  ADD COLUMN phone            text UNIQUE,
  ADD COLUMN pin_hash         text,
  ADD COLUMN owner_name       text,
  ADD COLUMN entity           text CHECK (entity IN ('PERSON', 'BUSINESS')),
  ADD COLUMN tax_id           text,
  ADD COLUMN clabe_last4      text,
  ADD COLUMN bank_account_id  text UNIQUE,     -- ULID de pey
  ADD COLUMN bank_status      text NOT NULL DEFAULT 'NONE'
                              CHECK (bank_status IN ('NONE', 'PENDING', 'PROCESSING', 'ACTIVE', 'ERROR')),
  ADD COLUMN bank_error       text;

-- Comercios de la versión demo (con API key) siguen funcionando en sandbox.
UPDATE merchants SET bank_status = 'ACTIVE' WHERE api_key_hash IS NOT NULL;

CREATE TABLE merchant_sessions (
  token_hash    text PRIMARY KEY,                -- sha256 del token; el token en claro solo lo tiene el celular
  merchant_id   uuid NOT NULL REFERENCES merchants(id) ON DELETE CASCADE,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_used_at  timestamptz NOT NULL DEFAULT now()
);

-- qr: QR CoDi de pey (se escanea con la app del banco) · push: notificación CoDi al celular del cliente.
ALTER TABLE payment_requests
  ADD COLUMN kind            text NOT NULL DEFAULT 'push' CHECK (kind IN ('qr', 'push')),
  ADD COLUMN qr_string       text,
  ADD COLUMN transaction_id  text UNIQUE;        -- transactionId de pey cuando ya se pagó (o desde el push)

ALTER TABLE payment_requests ALTER COLUMN pay_url DROP NOT NULL;

ALTER TABLE wallets ADD COLUMN name text;
