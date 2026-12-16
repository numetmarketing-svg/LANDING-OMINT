// Configurar ambos webhooks en Vercel, nunca en el HTML.
const allowed = {
  OMINT_N8N_WEBHOOK: "numet.app.n8n.cloud",
  OMINT_GHL_WEBHOOK: "services.leadconnectorhq.com",
};
const maxBody = 16000;
const reply = (saved, status) => Response.json({saved}, {
  status, headers: {"cache-control":"no-store","x-content-type-options":"nosniff"},
});
function target(env, key) {
  const url = new URL(env[key]);
  if (url.protocol !== "https:" || url.hostname !== allowed[key] ||
      url.username || url.password || url.port || url.hash) throw new Error("Invalid destination");
  return url;
}
async function forward(url, params, fetcher) {
  return fetcher(url, {method:"POST", body:params, redirect:"error",
    signal:AbortSignal.timeout(8000), headers:{accept:"application/json"}});
}

export function createHandler({env=process.env, fetcher=fetch}={}) {
  return async function handler(req) {
    if (req.method !== "POST") return reply(false,405);
    const origin=req.headers.get("origin");
    if (origin !== new URL(req.url).origin) return reply(false,403);
    if (!/^application\/x-www-form-urlencoded(?:;|$)/i.test(req.headers.get("content-type")||"")) return reply(false,415);
    if (Number(req.headers.get("content-length")) > maxBody) return reply(false,413);
    let n8n, ghl;
    try { n8n=target(env,"OMINT_N8N_WEBHOOK"); ghl=target(env,"OMINT_GHL_WEBHOOK"); }
    catch { return reply(false,503); }
    let raw;
    try { raw=await req.text(); } catch { return reply(false,400); }
    if (new TextEncoder().encode(raw).length > maxBody) return reply(false,413);
    const params=new URLSearchParams(raw);
    if (!params.get("nombre")?.trim() ||
        !/^[0-9+().\s-]{8,30}$/.test(params.get("telefono")||"") ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(params.get("email")||"")) return reply(false,400);
    // Un HTTP 200 de GoHighLevel no confirma que se creó el contacto.
    // Solo n8n reconoce la escritura en el destino definitivo con {saved:true}.
    const [primary, secondary] = await Promise.allSettled([
      forward(n8n,params,fetcher).then(async r => r.ok && (await r.json()).saved === true),
      forward(ghl,params,fetcher).then(r => r.body?.cancel()),
    ]);
    const saved = primary.status==="fulfilled" && primary.value===true;
    return reply(saved, saved ? 200 : 502);
  };
}
const fetchHandler=createHandler();
export default { fetch: fetchHandler };
