import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Ctx } from "../context.js";
import { requestOrigin } from "../origin.js";
import { pageCsp } from "../security.js";
import { getCharge, publicCharge, pushForCharge } from "../services/charges.js";
import { esc, mxn, page } from "./html.js";

const idParams = z.object({ id: z.uuid() });

/**
 * Path A (both online), no app needed. Scanning the merchant's Puente QR with the phone camera lands here.
 * The customer types their number and gets a CoDi request in their bank app (pey push notification).
 * The #fragment of the QR (signed request for the Puente app) never reaches the server.
 */
export async function payRoutes(app: FastifyInstance, ctx: Ctx) {
  app.get("/p/:id", async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const charge = await getCharge(ctx, id);
    const merchant = (await ctx.db.query("SELECT name FROM merchants WHERE id = $1", [charge.merchant_id])).rows[0] as { name: string };
    const view = publicCharge(charge);

    const body = `
<div class="card blue">
  <p class="eyebrow">Cobro CoDi · ${esc(merchant.name)}</p>
  <h1>${mxn(view.amount_cents)}</h1>
  ${view.description ? `<p class="muted">${esc(view.description)}</p>` : ""}
  <span id="badge" class="badge b-amber">Pendiente</span>
</div>
<form id="form">
  <label class="eyebrow" for="phone" style="display:block;margin-top:20px">Tu celular (10 dígitos)</label>
  <input id="phone" class="input" inputmode="numeric" autocomplete="tel-national" maxlength="14" placeholder="55 1234 5678" required>
  <button id="pay" class="btn primary" type="submit">Enviar cobro a mi app bancaria</button>
  <p class="muted" style="font-size:14px">Te llega una solicitud CoDi en la app de tu banco. Sin comisión, directo de tu cuenta.</p>
</form>
<div id="sent" class="card amber" hidden><p class="eyebrow">Revisa tu app bancaria</p><p>Aprueba el cobro de <b>${mxn(view.amount_cents)}</b> y esta página se actualiza sola.</p><a id="sbx" class="btn secondary" hidden>Abrir banco de prueba</a></div>
<div id="done" class="card green" hidden><p class="eyebrow">Listo</p><h1 style="font-size:40px">Pagado</h1></div>
<div id="err" class="card red" hidden><p class="eyebrow">No se pudo</p><p id="errmsg"></p></div>`;

    const script = `
const id=${JSON.stringify(id)};
const $=(s)=>document.getElementById(s);
const msgs={"errors.charge_not_pending":"Este cobro ya no está pendiente.","errors.charge_expired":"El cobro venció. Pide uno nuevo.","errors.pey_rejected":"El banco rechazó la solicitud. Revisa el número.","errors.codi_not_registered":"Ese celular no tiene CoDi activo. Actívalo en la app de tu banco y vuelve a intentar.","errors.pey_unavailable":"CoDi no responde en este momento. Intenta de nuevo.","errors.pey_busy":"Demasiados intentos. Espera un momento.","errors.validation":"Revisa tu número: deben ser 10 dígitos.","errors.bank_not_active":"El comercio aún no puede recibir pagos."};
function show(st){
  if(st==='paid'){$('form').hidden=true;$('sent').hidden=true;$('done').hidden=false;$('badge').className='badge b-green';$('badge').textContent='Pagado';}
  if(st==='expired'||st==='cancelled'){$('form').hidden=true;$('badge').className='badge b-red';$('badge').textContent=st==='expired'?'Vencido':'Cancelado';}
}
show(${JSON.stringify(view.status)});
$('form').onsubmit=async(e)=>{
  e.preventDefault();$('pay').disabled=true;$('err').hidden=true;
  const r=await fetch('/p/'+id+'/push',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({phone:$('phone').value})});
  const j=await r.json();
  if(!r.ok){$('err').hidden=false;$('errmsg').textContent=msgs[j.error?.code]||'Algo falló. Intenta de nuevo.';$('pay').disabled=false;return;}
  $('form').hidden=true;$('sent').hidden=false;
  if(j.sandbox_url){$('sbx').href=j.sandbox_url;$('sbx').hidden=false;}
};
setInterval(async()=>{const r=await fetch('/p/'+id+'/status');if(r.ok)show((await r.json()).status);},2500);`;

    reply.header("content-security-policy", pageCsp(script)).type("text/html").send(page(`Pagar a ${merchant.name}`, body, script));
  });

  app.post("/p/:id/push", async (req) => {
    const { id } = idParams.parse(req.params);
    const body = z
      .object({ phone: z.string().transform((s) => s.replace(/\D/g, "")).pipe(z.string().regex(/^(52)?\d{10}$/)) })
      .parse(req.body ?? {});
    const out = await pushForCharge(ctx, id, body.phone, requestOrigin(req, ctx.cfg));
    return { sent: true, sandbox_url: out.sandbox_url };
  });

  app.get("/p/:id/status", async (req) => {
    const { id } = idParams.parse(req.params);
    const c = publicCharge(await getCharge(ctx, id));
    return { status: c.status, paid_via: c.paid_via };
  });
}
