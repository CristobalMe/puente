#!/usr/bin/env node
/**
 * Despliegue de Puente. Dos pasos, porque el certificado necesita un registro DNS en Cloudflare:
 *
 *   1) cdk deploy                       -> todo arriba, sirviendo en https://<id>.cloudfront.net
 *   2) cdk deploy -c certArn=arn:...    -> ya con el dominio, cuando ACM dice ISSUED
 *
 * `-c mode=test` cambia el banco de pey por el simulado (/sandbox/codi/<ref>) sin aflojar nada más:
 * las cookies, HSTS, el CORS y los límites por IP siguen como en producción.
 */
import { App } from "aws-cdk-lib";
import { join } from "node:path";
import { PuenteStack } from "../lib/puente-stack";

const app = new App();
const domain = app.node.tryGetContext("domain") ?? "puente.cmm.fyi";
const certificateArn = app.node.tryGetContext("certArn");
// -c mode=test levanta el banco simulado (nada de dinero real). Sin la bandera, va en vivo con pey.
const mode = app.node.tryGetContext("mode") === "test" ? "test" : "live";

new PuenteStack(app, "Puente", {
  domain,
  certificateArn,
  siteDir: join(__dirname, "..", "..", "app", "dist"),
  mode,
  peyApiKeyParam: "/puente/pey/api-key",
  peyWebhookSecretParam: "/puente/pey/webhook-secret",
  // us-east-2 (Ohio): la tarifa más baja, y CloudFront ya pone el borde cerca de México. Cambiar a
  // "mx-central-1" acerca el origen (menos latencia) a cambio de ~15% más caro.
  env: { account: process.env.CDK_DEFAULT_ACCOUNT, region: process.env.AWS_REGION ?? "us-east-2" },
  description: "Puente · CoDi para comercios (Lambda + API Gateway + DynamoDB + CloudFront)",
});
