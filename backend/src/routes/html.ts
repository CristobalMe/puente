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

/** Marca renderizada en Blender: tools/logo/render.py. La misma que app/src/components/brand.tsx. */
export const brandSvg = `<svg viewBox="0 0 40 40" width="40" height="40" aria-hidden="true">
<rect width="40" height="40" rx="8" fill="#2563EB"/>
<path d="M11.87 25.12L11.51 25.50L11.19 25.89L10.89 26.32L10.62 26.77L10.39 27.24L10.19 27.73L10.03 28.24L9.90 28.76L9.81 29.30L9.75 29.85L9.74 30.41L13.06 27.38L13.07 26.82L13.13 26.27L13.22 25.73L13.35 25.20L13.51 24.69L13.71 24.20L13.94 23.73L14.21 23.28L14.51 22.86L14.83 22.46L15.19 22.09Z" fill="#93C5FD"/>
<path d="M4.00 29.37L4.00 16.18L32.68 21.37L32.68 34.57L26.94 33.53L26.93 32.96L26.87 32.39L26.78 31.82L26.65 31.25L26.49 30.68L26.29 30.12L26.06 29.56L25.79 29.02L25.49 28.48L25.17 27.97L24.81 27.47L24.42 26.99L24.01 26.53L23.58 26.09L23.12 25.68L22.64 25.30L22.15 24.94L21.63 24.62L21.11 24.32L20.57 24.06L20.02 23.83L19.46 23.64L18.90 23.49L18.34 23.36L17.78 23.28L17.22 23.24L16.66 23.23L16.11 23.25L15.57 23.32L15.05 23.42L14.53 23.56L14.04 23.74L13.56 23.95L13.10 24.19L12.67 24.47L12.26 24.78L11.87 25.12L11.51 25.50L11.19 25.89L10.89 26.32L10.62 26.77L10.39 27.24L10.19 27.73L10.03 28.24L9.90 28.76L9.81 29.30L9.75 29.85L9.74 30.41Z" fill="#FFFFFF"/>
<path d="M4.00 16.18L32.68 21.37L36.00 18.34L7.32 13.15Z" fill="#DBEAFE"/>
<path d="M32.68 34.57L36.00 31.53L36.00 18.34L32.68 21.37Z" fill="#93C5FD"/>
<path d="M4.19 14.71L10.79 15.91L10.79 9.31L4.19 8.12Z" fill="#F59E0B"/>
<path d="M4.19 8.12L10.79 9.31L13.72 6.63L7.13 5.43Z" fill="#FCD34D"/>
<path d="M10.79 15.91L13.72 13.23L13.72 6.63L10.79 9.31Z" fill="#D97706"/>
<path d="M26.28 18.71L32.87 19.91L32.87 13.31L26.28 12.12Z" fill="#10B981"/>
<path d="M26.28 12.12L32.87 13.31L35.81 10.63L29.21 9.43Z" fill="#6EE7B7"/>
<path d="M32.87 19.91L35.81 17.22L35.81 10.63L32.87 13.31Z" fill="#059669"/>
</svg>`;

export function page(title: string, body: string, script = "") {
  return `<!doctype html><html lang="es-MX"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,${encodeURIComponent(brandSvg.replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" '))}">
<link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;600;800&display=swap" rel="stylesheet">
<style>${css}</style></head><body><main>
<div class="brand">${brandSvg}<span>Puente</span></div>
${body}
</main>${script ? `<script>${script}</script>` : ""}</body></html>`;
}
