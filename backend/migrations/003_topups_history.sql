-- Puente · recargas aprobadas por el comercio + historial
-- Una recarga ya no se cobra en cuanto el cliente la pide: el comercio la acepta (o la rechaza) desde su app.
-- Solo al aceptar se manda el cobro CoDi al celular del cliente.

CREATE TABLE topup_requests (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  wallet_id           uuid NOT NULL REFERENCES wallets(id),
  merchant_id         uuid NOT NULL REFERENCES merchants(id),
  amount_cents        bigint NOT NULL CHECK (amount_cents > 0),
  status              text NOT NULL DEFAULT 'awaiting_merchant'
                      CHECK (status IN ('awaiting_merchant', 'approved', 'rejected', 'cancelled', 'paid', 'expired')),
  payment_request_id  uuid UNIQUE REFERENCES payment_requests(id),
  created_at          timestamptz NOT NULL DEFAULT now(),
  decided_at          timestamptz,
  paid_at             timestamptz
);
CREATE INDEX topup_requests_merchant ON topup_requests (merchant_id, status, created_at DESC);
CREATE INDEX topup_requests_wallet ON topup_requests (wallet_id, created_at DESC);

-- Historial del cliente: cobros que pagó con su saldo o con CoDi desde la app.
CREATE INDEX charges_wallet ON charges (wallet_id, paid_at DESC);
CREATE INDEX payment_requests_wallet ON payment_requests (wallet_id, created_at DESC);
