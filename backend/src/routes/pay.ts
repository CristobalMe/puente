import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { Ctx } from "../context.js";
import { requestOrigin } from "../origin.js";
import { codiForCharge, getCharge, publicCharge } from "../services/charges.js";
import { esc, mxn, page } from "./html.js";

const idParams = z.object({ id: z.uuid() });

/**
 * Path A (both online). Anyone who scans the merchant QR with the phone camera lands here,
 * no app needed. The #fragment of the QR (signed request for the app) never reaches the server.
 */
export async function payRoutes(app: FastifyInstance, ctx: Ctx) {
  app.get("/p/:id", async (req, reply) => {
    const { id } = idParams.parse(req.params);
    const charge = await getCharge(ctx, id);
    const merchant = (await ctx.db.query("SELECT name FROM merchants WHERE id = $1", [charge.merchant_id])).rows[0] as { name: string };
    const view = publicCharge(charge);

    const body = `
<div class="card blue">
  <p class="eyebrow">Pago con CoDi · ${esc(merchant.name)}</p>
  <h1>${mxn(view.amount_cents)}</h1>
  ${view.description ? `<p class="muted">${esc(view.description)}</p>` : ""}
  <span id="badge" class="badge b-amber">Pendiente</span>
</div>
<div id="action">
  <button id="pay" class="btn primary">Pagar con la app de mi banco</button>
  <p class="muted" style="font-size:14px">Sin comisión. El dinero sale de tu cuenta y llega al instante.</p>
</div>
<div id="done" class="card green" hidden><p class="eyebrow">Listo</p><h1 style="font-size:40px">Pagado</h1></div>
<div id="err" class="card red" hidden><p class="eyebrow">No se pudo</p><p id="errmsg"></p></div>`;

    const script = `
const id=${JSON.stringify(id)};
const $=(s)=>document.getElementById(s);
function show(st){
  if(st==='paid'){$('action').hidden=true;$('done').hidden=false;$('badge').className='badge b-green';$('badge').textContent='Pagado';}
  if(st==='expired'||st==='cancelled'){$('action').hidden=true;$('badge').className='badge b-red';$('badge').textContent=st==='expired'?'Vencido':'Cancelado';}
}
show(${JSON.stringify(view.status)});
$('pay').onclick=async()=>{
  $('pay').disabled=true;
  const r=await fetch('/p/'+id+'/codi',{method:'POST',headers:{'content-type':'application/json'},body:'{}'});
  const j=await r.json();
  if(!r.ok){$('err').hidden=false;$('errmsg').textContent=j.error?.code||'error';$('pay').disabled=false;return;}
  location.href=j.pay_url;
};
setInterval(async()=>{const r=await fetch('/p/'+id+'/status');if(r.ok)show((await r.json()).status);},2000);`;

    reply.type("text/html").send(page(`Pagar a ${merchant.name}`, body, script));
  });

  app.post("/p/:id/codi", async (req) => {
    const { id } = idParams.parse(req.params);
    const body = z.object({ phone: z.string().regex(/^\+?\d{10,13}$/).optional() }).parse(req.body ?? {});
    const out = await codiForCharge(ctx, id, body.phone, requestOrigin(req, ctx.cfg));
    return { payment_request_id: out.payment_request_id, pay_url: out.pay_url };
  });

  app.get("/p/:id/status", async (req) => {
    const { id } = idParams.parse(req.params);
    const c = publicCharge(await getCharge(ctx, id));
    return { status: c.status, paid_via: c.paid_via };
  });
}
