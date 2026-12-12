import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Ctx } from "../context.js";
import { K } from "../ddb.js";
import { notFound } from "../errors.js";
import { getPaymentRequest, settlePayment } from "../services/charges.js";
import { getMerchant } from "../services/merchants.js";
import { esc, mxn, page } from "./html.js";

/**
 * Sandbox only (PEY_MODE=sandbox): a fake "bank app" so the whole CoDi loop runs on a laptop.
 * Approving settles the payment through the same function the pey webhook and poller use.
 */
export async function sandboxRoutes(app: FastifyInstance, ctx: Ctx) {
  const refParams = z.object({ ref: z.string().regex(/^sbx_[\w-]+$/) });

  app.get("/sandbox/codi/:ref", async (req, reply) => {
    const { ref } = refParams.parse(req.params);
    const pr = await getPaymentRequest(ctx, { providerRef: ref });
    if (!pr) throw notFound("payment_request");
    const merchant = await getMerchant(ctx, pr.merchant_id);
    const estado = { pending: "Pendiente", paid: "Pagado", rejected: "Rechazado", expired: "Vencido", needs_refund: "Por devolver" }[pr.status] ?? pr.status;

    const body = `
<div class="card dark"><p class="eyebrow">Banco de prueba · CoDi</p>
<p style="margin:8px 0 0">${esc(merchant.name)} te envía un cobro${pr.purpose === "topup" ? " (recarga de saldo)" : ""}</p>
<h1>${mxn(pr.amount_cents)}</h1><span class="badge b-amber">${esc(estado)}</span></div>
<form method="post" action="/sandbox/codi/${esc(ref)}/approve"><button class="btn success">Aprobar pago</button></form>
<form method="post" action="/sandbox/codi/${esc(ref)}/reject"><button class="btn secondary">Rechazar</button></form>
<p class="muted" style="font-size:14px">Simulación local. En producción esta pantalla es la app real del banco del cliente.</p>`;
    reply.type("text/html").send(page("Banco de prueba", body));
  });

  app.post("/sandbox/codi/:ref/:action", async (req, reply) => {
    const { ref } = refParams.parse(req.params);
    const { action } = z.object({ action: z.enum(["approve", "reject"]) }).parse(req.params);
    let ok = true;
    if (action === "approve") {
      const out = await settlePayment(ctx, { providerRef: ref }, `sbx_tx_${randomUUID()}`);
      ok = out.outcome !== "unknown_ref";
    } else {
      const pr = await getPaymentRequest(ctx, { providerRef: ref });
      if (pr) {
        await ctx.db.update(
          K.paymentRequest(pr.id),
          "SET #s = :rejected, settled_at = :at REMOVE GSI1PK, GSI1SK",
          { ":rejected": "rejected", ":at": new Date().toISOString(), ":pending": "pending" },
          { names: { "#s": "status" }, condition: "#s = :pending" },
        );
      }
    }
    const body = `<div class="card ${ok && action === "approve" ? "green" : "gray"}"><p class="eyebrow">Banco de prueba</p>
<h1 style="font-size:40px">${action === "approve" ? "Pago enviado" : "Cobro rechazado"}</h1>
<p>Ya puedes regresar a la app o a la página del comercio.</p></div>`;
    reply.type("text/html").send(page("Banco de prueba", body));
  });
}
