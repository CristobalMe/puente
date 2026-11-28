/**
 * One table holding both languages so keys never drift (same idea as ROSS scripts/messages.py).
 * es-MX is the default; en-US is used when the phone is set to English.
 */
import { getLocales } from "expo-localization";

const messages = {
  "home.tagline": ["Paga con CoDi. Aunque no tengas datos.", "Pay with CoDi. Even with no data."],
  "home.client": ["Soy cliente", "I'm a customer"],
  "home.client_hint": ["Paga, recarga saldo y revisa tus recibos.", "Pay, top up and check your receipts."],
  "home.merchant": ["Soy comercio", "I'm a merchant"],
  "home.merchant_hint": ["Cobra con un solo QR, con o sin datos del cliente.", "Charge with one QR, whether or not the customer has data."],
  "home.server": ["Servidor", "Server"],

  "net.online": ["Con internet", "Online"],
  "net.offline": ["Sin internet", "Offline"],

  "client.title": ["Mi saldo", "My balance"],
  "client.activate": ["Activar mi monedero", "Activate my wallet"],
  "client.activate_hint": ["Se necesita internet una sola vez.", "Needs internet only once."],
  "client.no_balance": ["Aún no tienes saldo. Recarga en un comercio para pagar sin datos.", "No balance yet. Top up at a merchant to pay with no data."],
  "client.pay": ["Pagar", "Pay"],
  "client.topup": ["Recargar", "Top up"],
  "client.synced": ["Actualizado", "Updated"],
  "client.cached": ["Saldo guardado (sin conexión)", "Cached balance (offline)"],

  "scan.title": ["Escanea el QR", "Scan the QR"],
  "scan.permission": ["Puente necesita la cámara para leer el QR.", "Puente needs the camera to read the QR."],
  "scan.allow": ["Permitir cámara", "Allow camera"],
  "scan.unknown": ["Este QR no es de Puente.", "This QR isn't a Puente code."],

  "pay.eyebrow": ["Cobro verificado", "Verified charge"],
  "pay.with_codi": ["Pagar con la app de mi banco", "Pay with my bank app"],
  "pay.with_codi_hint": ["CoDi directo de tu cuenta. Sin comisión.", "CoDi straight from your account. No fee."],
  "pay.with_balance": ["Pagar con mi saldo", "Pay with my balance"],
  "pay.balance_left": ["Saldo en este comercio", "Balance at this merchant"],
  "pay.confirm_prompt": ["Confirma el pago", "Confirm the payment"],
  "pay.show_merchant": ["Muestra este QR al comercio", "Show this QR to the merchant"],
  "pay.scan_receipt": ["Escanear recibo", "Scan receipt"],
  "pay.offline_note": ["No tienes internet: el comercio valida el pago con el suyo.", "You're offline: the merchant validates the payment online."],

  "receipt.title": ["Pagado", "Paid"],
  "receipt.left": ["Te quedan", "You have left"],

  "topup.title": ["Recargar saldo", "Top up"],
  "topup.where": ["¿En qué comercio?", "Which merchant?"],
  "topup.amount": ["¿Cuánto?", "How much?"],
  "topup.go": ["Recargar con CoDi", "Top up with CoDi"],
  "topup.hint": ["El saldo solo se usa en ese comercio.", "Balance can only be spent at that merchant."],
  "topup.back": ["Ya pagué, actualizar", "I paid, refresh"],

  "merchant.title": ["Cobrar", "Charge"],
  "merchant.api_key": ["API key del comercio", "Merchant API key"],
  "merchant.sign_in": ["Entrar", "Sign in"],
  "merchant.demo_hint": ["Demo: dev-agua-esquina-key", "Demo: dev-agua-esquina-key"],
  "merchant.charge": ["Cobrar", "Charge"],
  "merchant.sign_out": ["Salir", "Sign out"],
  "merchant.waiting": ["Esperando pago", "Waiting for payment"],
  "merchant.scan_hint": ["El cliente escanea este QR. Si no tiene datos, escanea el QR de su pago.", "The customer scans this QR. If they have no data, scan their payment QR."],
  "merchant.scan_payment": ["Cliente sin datos: escanear su pago", "Customer offline: scan their payment"],
  "merchant.paid": ["Pagado", "Paid"],
  "merchant.paid_codi": ["Con CoDi", "Via CoDi"],
  "merchant.paid_wallet": ["Con saldo", "Via balance"],
  "merchant.show_receipt": ["Que el cliente escanee su recibo", "Let the customer scan their receipt"],
  "merchant.new": ["Nuevo cobro", "New charge"],
  "merchant.expired": ["Vencido", "Expired"],

  "common.cancel": ["Cancelar", "Cancel"],
  "common.retry": ["Reintentar", "Retry"],
  "common.save": ["Guardar", "Save"],

  "errors.network": ["Sin conexión con el servidor.", "Can't reach the server."],
  "errors.internal": ["Algo falló. Intenta de nuevo.", "Something went wrong. Try again."],
  "errors.unauthorized": ["API key inválida.", "Invalid API key."],
  "errors.validation": ["Revisa los datos.", "Check the data."],
  "errors.not_found": ["No encontrado.", "Not found."],
  "errors.charge_expired": ["El cobro venció. Pide uno nuevo.", "The charge expired. Ask for a new one."],
  "errors.charge_not_pending": ["Este cobro ya no está pendiente.", "This charge is no longer pending."],
  "errors.insufficient_balance": ["Saldo insuficiente en este comercio.", "Not enough balance at this merchant."],
  "errors.counter_reused": ["Pago repetido. Genera uno nuevo.", "Repeated payment. Create a new one."],
  "errors.payment_mismatch": ["El pago no corresponde a este cobro.", "The payment doesn't match this charge."],
  "errors.payment_bad_signature": ["Firma del pago inválida.", "Invalid payment signature."],
  "errors.payment_malformed": ["QR de pago inválido.", "Invalid payment QR."],
  "errors.wallet_unknown": ["Monedero no registrado.", "Unknown wallet."],
  "errors.wallet_revoked": ["Monedero bloqueado.", "Wallet blocked."],
  "errors.wallet_missing": ["Activa tu monedero primero (con internet).", "Activate your wallet first (online)."],
  "errors.auth_cancelled": ["Pago cancelado.", "Payment cancelled."],
  "jws.bad_signature": ["Este QR no es auténtico.", "This QR isn't genuine."],
  "jws.unknown_key": ["QR firmado por otra llave. Conéctate para actualizar.", "QR signed by another key. Go online to refresh."],
} as const satisfies Record<string, readonly [string, string]>;

export type MessageKey = keyof typeof messages;

const lang = getLocales()[0]?.languageCode === "en" ? 1 : 0;

export function t(key: MessageKey | string): string {
  const entry = (messages as Record<string, readonly [string, string]>)[key];
  return entry ? entry[lang] : (messages["errors.internal"][lang] as string);
}

/** Error -> translated message (backend codes, jws.* errors, network). */
export function errorText(err: unknown): string {
  const code = (err as { code?: string; message?: string })?.code ?? (err as Error)?.message ?? "errors.internal";
  return t(code);
}
