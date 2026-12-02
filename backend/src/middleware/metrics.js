// Minimal Prometheus-style metrics (request counts + latency sums per route/status).
const counters = new Map();
const business = { holds_created: 0, reservations_confirmed: 0, payments_failed: 0, holds_expired: 0, double_booking_prevented: 0 };

function middleware(req, res, next) {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const route = (req.baseUrl || '') + (req.route ? req.route.path : '');
    const key = `${req.method} ${route || 'unmatched'} ${res.statusCode}`;
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    const c = counters.get(key) || { count: 0, totalMs: 0 };
    c.count += 1; c.totalMs += ms;
    counters.set(key, c);
  });
  next();
}

function render() {
  const lines = ['# TYPE http_requests_total counter'];
  for (const [k, v] of counters) {
    const [method, route, status] = k.split(' ');
    lines.push(`http_requests_total{method="${method}",route="${route}",status="${status}"} ${v.count}`);
    lines.push(`http_request_duration_ms_sum{method="${method}",route="${route}",status="${status}"} ${v.totalMs.toFixed(1)}`);
  }
  lines.push('# TYPE tripsphere_business_events counter');
  for (const [k, v] of Object.entries(business)) lines.push(`tripsphere_${k}_total ${v}`);
  return lines.join('\n') + '\n';
}

const inc = (name, n = 1) => { business[name] = (business[name] || 0) + n; };

module.exports = { middleware, render, inc };
