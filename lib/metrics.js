// Lightweight per-process HTTP metrics. For multi-instance/global metrics, export logs to an external collector.
const WINDOW_MS = 5 * 60_000;
const MAX_SAMPLES = 3000;
const samples = [];
const SKIP = /\.(?:js|css|png|jpe?g|webp|ico|svg|woff2?)$/i;
function routeKey(req) {
  const p = String(req.path || req.originalUrl || "/").split("?")[0];
  return p.replace(/\/[0-9a-f]{8,}(?=\/|$)/gi, "/:id").replace(/\/\d+(?=\/|$)/g, "/:id").slice(0, 100);
}
function middleware(req, res, next) {
  const path = req.path || "";
  if (SKIP.test(path) || path.startsWith("/images/") || path === "/api/presence") return next();
  const started = process.hrtime.bigint();
  res.on("finish", () => {
    const now = Date.now(), latency = Number(process.hrtime.bigint() - started) / 1e6;
    samples.push({ at: now, status: res.statusCode, latency_ms: latency, method: req.method, route: routeKey(req) });
    while (samples.length > MAX_SAMPLES || (samples[0] && now - samples[0].at > WINDOW_MS)) samples.shift();
  });
  next();
}
function snapshot() {
  const now = Date.now(), rows = samples.filter(x => now - x.at <= WINDOW_MS);
  const sorted = rows.map(x => x.latency_ms).sort((a,b)=>a-b);
  const errors = rows.filter(x => x.status >= 500).length;
  const routes = new Map();
  for (const x of rows) { const r=routes.get(x.route)||{route:x.route,count:0,errors:0};r.count++;if(x.status>=500)r.errors++;routes.set(x.route,r); }
  return { window_seconds: 300, requests: rows.length, errors_5xx: errors, error_rate_percent: rows.length ? Number((errors/rows.length*100).toFixed(2)) : 0,
    avg_latency_ms: sorted.length ? Number((sorted.reduce((a,b)=>a+b,0)/sorted.length).toFixed(1)) : null,
    p95_latency_ms: sorted.length ? Number(sorted[Math.min(sorted.length-1,Math.ceil(sorted.length*.95)-1)].toFixed(1)) : null,
    top_routes: [...routes.values()].sort((a,b)=>b.count-a.count).slice(0,8) };
}
module.exports = { middleware, snapshot };
