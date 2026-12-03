/**
 * Server-rendered pages (pay page + sandbox bank) in the ROSS flat style:
 * no shadows, no gradients, solid color blocks, Outfit 800 headings, uppercase eyebrows.
 */
export const esc = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

export const mxn = (cents: number) =>
  new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN" }).format(cents / 100);

const css = `
:root{--bg:#fff;--ink:#111827;--ink-soft:#1f2937;--primary:#3b82f6;--primary-strong:#2563eb;--primary-deep:#1d4ed8;
--primary-tint:#eff6ff;--secondary:#10b981;--secondary-tint:#ecfdf5;--accent:#f59e0b;--accent-tint:#fffbeb;
--danger-strong:#dc2626;--danger-tint:#fef2f2;--muted:#f3f4f6;--muted-strong:#e5e7eb;--muted-fg:#4b5563;--r:8px}
*{box-sizing:border-box;box-shadow:none!important}
body{margin:0;background:var(--bg);color:var(--ink);font-family:Outfit,ui-sans-serif,system-ui,sans-serif;-webkit-font-smoothing:antialiased}
main{max-width:440px;margin:0 auto;padding:24px 20px 40px}
h1{font-weight:800;letter-spacing:-.02em;line-height:1.05;font-size:56px;margin:8px 0 4px}
.eyebrow{font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:.08em;margin:0}
.card{border-radius:var(--r);padding:24px;margin-top:16px}
.gray{background:var(--muted)}.blue{background:var(--primary-tint)}.green{background:var(--secondary);color:var(--ink)}
.amber{background:var(--accent-tint)}.red{background:var(--danger-tint)}.dark{background:var(--ink);color:#fff}
.btn{display:flex;align-items:center;justify-content:center;width:100%;height:64px;border:0;border-radius:6px;
font:600 18px Outfit,system-ui,sans-serif;cursor:pointer;transition:all .2s;margin-top:12px;text-decoration:none}
.btn:hover{transform:scale(1.03)}.btn:active{transform:scale(1)}
.primary{background:var(--primary-strong);color:#fff}.primary:hover{background:var(--primary-deep)}
.success{background:var(--secondary);color:var(--ink)}.danger{background:var(--danger-strong);color:#fff}
.secondary{background:var(--muted);color:var(--ink)}
.badge{display:inline-block;border-radius:999px;padding:4px 12px;font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:.08em}
.b-amber{background:var(--accent);color:var(--ink)}.b-green{background:var(--secondary);color:var(--ink)}.b-red{background:var(--danger-strong);color:#fff}
.brand{display:flex;align-items:center;gap:12px;font-weight:800;font-size:22px;letter-spacing:-.02em}
.muted{color:var(--muted-fg)}
.input{display:block;width:100%;height:56px;border:0;border-radius:6px;background:var(--muted);padding:0 16px;font:400 20px Outfit,system-ui,sans-serif;margin-top:8px;color:var(--ink)}
:focus-visible{outline:2px solid var(--primary-strong);outline-offset:2px}
@media (prefers-reduced-motion:reduce){*{transition-duration:0ms!important}}
`;

export const brandSvg = `<svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true">
<rect width="40" height="40" rx="8" fill="#2563EB"/>
<path d="M9 27 Q20 9 31 27" stroke="#FFFFFF" stroke-width="3.5" fill="none" stroke-linecap="square"/>
<rect x="5" y="25" width="8" height="8" rx="1.5" fill="#F59E0B"/>
<rect x="27" y="25" width="8" height="8" rx="1.5" fill="#10B981"/>
</svg>`;

export function page(title: string, body: string, script = "") {
  return `<!doctype html><html lang="es-MX"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;600;800&display=swap" rel="stylesheet">
<style>${css}</style></head><body><main>
<div class="brand">${brandSvg}<span>Puente</span></div>
${body}
</main>${script ? `<script>${script}</script>` : ""}</body></html>`;
}
