/**
 * Puente en AWS, lo más barato que da el servicio: todo es por uso, nada prendido de más.
 *
 *   Cloudflare (DNS) ──► CloudFront ──┬── /            S3 privado (la app de Expo, export web)
 *                                     └── /v1 /p ...   API Gateway (HTTP API) ──► Lambda ──► DynamoDB
 *                                                                                    ▲
 *                                            EventBridge, cada minuto ────────────────┘  (confirma con pey)
 *
 * Un solo dominio para la web y la API: así la cookie de sesión es del mismo sitio (y `__Host-`
 * funciona), no hace falta CORS, y Cloudflare solo necesita un registro CNAME.
 *
 * Lo que cuesta: peticiones de Lambda/API Gateway/CloudFront, lo que ocupe DynamoDB y S3, y los logs.
 * En reposo (sin tráfico) se queda en centavos: no hay nada por hora.
 */
import {
  CfnOutput,
  Duration,
  RemovalPolicy,
  Stack,
  type StackProps,
  aws_apigatewayv2 as apigwv2,
  aws_certificatemanager as acm,
  aws_cloudfront as cloudfront,
  aws_cloudfront_origins as origins,
  aws_dynamodb as dynamodb,
  aws_events as events,
  aws_events_targets as targets,
  aws_iam as iam,
  aws_lambda as lambda,
  aws_lambda_nodejs as nodejs,
  aws_logs as logs,
  aws_s3 as s3,
  aws_s3_deployment as s3deploy,
} from "aws-cdk-lib";
import { HttpLambdaIntegration } from "aws-cdk-lib/aws-apigatewayv2-integrations";
import type { Construct } from "constructs";
import { existsSync } from "node:fs";
import { join } from "node:path";

export type PuenteStackProps = StackProps & {
  /** Dominio público (web y API). Los QR de cobro apuntan aquí, así que se fija desde el primer día. */
  domain: string;
  /** Certificado de ACM en us-east-1, ya validado. Sin él la distribución sirve en *.cloudfront.net. */
  certificateArn?: string;
  /** Ruta del export web de Expo (app/dist). Si no existe, el stack sube solo la API. */
  siteDir: string;
  /** `test` usa el banco simulado (no mueve dinero); `live` llama a pey de verdad. */
  mode: "test" | "live";
  peyApiKeyParam: string;
  peyWebhookSecretParam: string;
};

export class PuenteStack extends Stack {
  constructor(scope: Construct, id: string, props: PuenteStackProps) {
    super(scope, id, props);
    const publicUrl = `https://${props.domain}`;

    // ---------------------------------------------------------------------------------------
    // Datos. Un solo tablero (ver backend/src/ddb.ts). Por uso: sin tráfico no se paga capacidad.
    // ---------------------------------------------------------------------------------------
    const table = new dynamodb.Table(this, "Table", {
      partitionKey: { name: "PK", type: dynamodb.AttributeType.STRING },
      sortKey: { name: "SK", type: dynamodb.AttributeType.STRING },
      billingMode: dynamodb.BillingMode.PAY_PER_REQUEST,
      // Sesiones y contadores de límite se borran solos.
      timeToLiveAttribute: "ttl",
      // Es dinero: se puede restaurar a cualquier segundo de los últimos 35 días.
      pointInTimeRecoverySpecification: { pointInTimeRecoveryEnabled: true },
      // Nunca se borra con el stack: aquí viven los saldos.
      removalPolicy: RemovalPolicy.RETAIN,
    });
    for (const n of ["GSI1", "GSI2"]) {
      table.addGlobalSecondaryIndex({
        indexName: n,
        partitionKey: { name: `${n}PK`, type: dynamodb.AttributeType.STRING },
        sortKey: { name: `${n}SK`, type: dynamodb.AttributeType.STRING },
        projectionType: dynamodb.ProjectionType.ALL,
      });
    }

    // ---------------------------------------------------------------------------------------
    // La API: la misma app de Fastify dentro de una Lambda (backend/src/lambda.ts).
    // ---------------------------------------------------------------------------------------
    const backend = join(__dirname, "..", "..", "backend");
    const fn = new nodejs.NodejsFunction(this, "Api", {
      entry: join(backend, "src", "lambda.ts"),
      projectRoot: backend,
      depsLockFilePath: join(backend, "package-lock.json"),
      handler: "handler",
      runtime: lambda.Runtime.NODEJS_22_X,
      // Graviton: ~20% más barato por milisegundo que x86.
      architecture: lambda.Architecture.ARM_64,
      memorySize: 512,
      timeout: Duration.seconds(20),
      // Dos semanas de logs: suficiente para depurar un pago, y los logs son de lo poco que cuesta fijo.
      logGroup: new logs.LogGroup(this, "ApiLogs", {
        retention: logs.RetentionDays.TWO_WEEKS,
        removalPolicy: RemovalPolicy.DESTROY,
      }),
      environment: {
        ENVIRONMENT: "production",
        TABLE_NAME: table.tableName,
        PUBLIC_API_URL: publicUrl,
        CORS_ORIGINS: publicUrl,
        // La IP real llega en este encabezado, que una función de CloudFront reescribe en cada
        // petición (ver ClientIp abajo); la conexión que ve la Lambda es la del borde, no la del cliente.
        TRUST_PROXY: "false",
        CLIENT_IP_HEADER: "x-puente-ip",
        RATE_LIMIT: "true",
        SEED_DEMO_DATA: "false",
        // Producción endurecida en los dos casos; lo único que cambia es quién hace de banco.
        TEST_MODE: props.mode === "test" ? "true" : "false",
        PEY_MODE: props.mode === "test" ? "sandbox" : "live",
        PEY_API_KEY_PARAM: props.peyApiKeyParam,
        PEY_WEBHOOK_SECRET_PARAM: props.peyWebhookSecretParam,
        NODE_OPTIONS: "--enable-source-maps",
        AWS_NODEJS_CONNECTION_REUSE_ENABLED: "1",
      },
      bundling: {
        format: nodejs.OutputFormat.ESM,
        target: "node22",
        minify: true,
        sourceMap: true,
        // El runtime de Node ya no trae el SDK de AWS: se empaqueta.
        externalModules: [],
        // Fastify y el SDK traen require() por dentro; en un paquete ESM hay que dárselo.
        banner: "import{createRequire}from'module';const require=createRequire(import.meta.url);",
      },
    });
    table.grantReadWriteData(fn);
    // Los secretos de pey (SecureString) se leen al arrancar cada contenedor.
    fn.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["ssm:GetParameters"],
        resources: [props.peyApiKeyParam, props.peyWebhookSecretParam].map(
          (p) => `arn:aws:ssm:${this.region}:${this.account}:parameter${p}`,
        ),
      }),
    );

    const api = new apigwv2.HttpApi(this, "HttpApi", {
      // Una sola ruta: Fastify resuelve el resto.
      defaultIntegration: new HttpLambdaIntegration("Fastify", fn),
      // CORS lo contesta la propia app (app.ts); aquí no hace falta.
    });

    // Respaldo del webhook: cada minuto se le pregunta a pey por los cobros que siguen pendientes.
    new events.Rule(this, "PeyPoller", {
      schedule: events.Schedule.rate(Duration.minutes(1)),
      targets: [new targets.LambdaFunction(fn, { event: events.RuleTargetInput.fromObject({ source: "puente.poller" }) })],
    });

    // ---------------------------------------------------------------------------------------
    // La web (export de Expo) en S3 privado: solo CloudFront puede leerlo.
    // ---------------------------------------------------------------------------------------
    const site = new s3.Bucket(this, "Site", {
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      encryption: s3.BucketEncryption.S3_MANAGED,
      enforceSSL: true,
      removalPolicy: RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    const apiOrigin = new origins.HttpOrigin(`${api.apiId}.execute-api.${this.region}.amazonaws.com`, {
      protocolPolicy: cloudfront.OriginProtocolPolicy.HTTPS_ONLY,
    });
    /**
     * La IP real del visitante, puesta por el borde en cada petición: CloudFront no reenvía
     * `CloudFront-Viewer-Address` junto con «todos los encabezados del visitante», y de
     * X-Forwarded-For el primer valor lo elige quien llama (se podría falsificar y esquivar los
     * límites). Esta función la escribe siempre, así que no se puede mentir.
     */
    const clientIpFn = new cloudfront.Function(this, "ClientIp", {
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      code: cloudfront.FunctionCode.fromInline(`
function handler(event) {
  event.request.headers['x-puente-ip'] = { value: event.viewer.ip };
  return event.request;
}`),
    });

    // Nada de caché para la API. `ALL_VIEWER_EXCEPT_HOST_HEADER` le pasa todo lo que necesita
    // (Authorization, cookies, X-Wallet-Auth, las firmas del webhook) y deja el Host de API Gateway.
    const apiBehavior: cloudfront.BehaviorOptions = {
      origin: apiOrigin,
      allowedMethods: cloudfront.AllowedMethods.ALLOW_ALL,
      cachePolicy: cloudfront.CachePolicy.CACHING_DISABLED,
      originRequestPolicy: cloudfront.OriginRequestPolicy.ALL_VIEWER_EXCEPT_HOST_HEADER,
      viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
      // Los encabezados de seguridad (y el CSP de la página de pago) los pone la propia app.
      functionAssociations: [{ function: clientIpFn, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST }],
    };

    /**
     * La app de Expo es una sola página: cualquier ruta que no sea un archivo se sirve con
     * index.html para que el router la resuelva en el navegador. Va solo en el comportamiento de
     * S3, nunca en el de la API (un 404 de la API debe seguir siendo un 404 con su código).
     */
    const spaRouting = new cloudfront.Function(this, "SpaRouting", {
      runtime: cloudfront.FunctionRuntime.JS_2_0,
      code: cloudfront.FunctionCode.fromInline(`
function handler(event) {
  var uri = event.request.uri;
  if (uri.endsWith('/')) { event.request.uri = uri + 'index.html'; }
  else if (!uri.split('/').pop().includes('.')) { event.request.uri = '/index.html'; }
  return event.request;
}`),
    });

    const distribution = new cloudfront.Distribution(this, "Cdn", {
      comment: `Puente · ${props.domain}${props.mode === "test" ? " (modo de prueba)" : ""}`,
      defaultRootObject: "index.html",
      ...(props.certificateArn
        ? {
            domainNames: [props.domain],
            certificate: acm.Certificate.fromCertificateArn(this, "Cert", props.certificateArn),
          }
        : {}),
      // Solo Norteamérica y Europa: la clase más barata (México entra en la de Norteamérica).
      priceClass: cloudfront.PriceClass.PRICE_CLASS_100,
      httpVersion: cloudfront.HttpVersion.HTTP2_AND_3,
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(site),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
        responseHeadersPolicy: cloudfront.ResponseHeadersPolicy.SECURITY_HEADERS,
        functionAssociations: [{ function: spaRouting, eventType: cloudfront.FunctionEventType.VIEWER_REQUEST }],
      },
      additionalBehaviors: {
        "/v1/*": apiBehavior,
        "/p/*": apiBehavior,
        "/health": apiBehavior,
        "/health/*": apiBehavior,
        "/sandbox/*": apiBehavior,
      },
    });

    // El export de Expo (`npm run build:web`). Si todavía no existe, se despliega solo la API.
    if (existsSync(join(props.siteDir, "index.html"))) {
      new s3deploy.BucketDeployment(this, "SiteFiles", {
        sources: [s3deploy.Source.asset(props.siteDir)],
        destinationBucket: site,
        distribution,
        distributionPaths: ["/*"],
        prune: true,
      });
    }

    new CfnOutput(this, "CloudFrontDomain", { value: distribution.distributionDomainName, description: "Destino del CNAME en Cloudflare" });
    new CfnOutput(this, "PublicUrl", { value: publicUrl });
    new CfnOutput(this, "Mode", { value: props.mode, description: "test = banco simulado, live = pey de verdad" });
    new CfnOutput(this, "ApiEndpoint", { value: api.apiEndpoint, description: "API Gateway directo (sin CloudFront)" });
    new CfnOutput(this, "TableName", { value: table.tableName });
    new CfnOutput(this, "SiteBucket", { value: site.bucketName });
  }
}
