// MOCK hotel inventory provider (channel manager). Simulates an external allotment feed.
// Mode via INVENTORY_PROVIDER_MODE: ok (default) | down | slow — used for the provider-outage drill.
const crypto = require('crypto');

const TIMEOUT_MS = 1500;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchAllotments({ roomTypeIds, from, days = 14 }) {
  const mode = process.env.INVENTORY_PROVIDER_MODE || 'ok';
  const call = (async () => {
    if (mode === 'down') throw Object.assign(new Error('Inventory provider unreachable (ECONNREFUSED)'), { code: 'PROVIDER_DOWN' });
    if (mode === 'slow') await sleep(TIMEOUT_MS * 2);
    // Deterministic pseudo-random "channel manager" updates: occasional stop-sell nights
    const updates = [];
    for (const id of roomTypeIds) {
      for (let i = 0; i < days; i++) {
        const d = new Date(`${from}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + i);
        const date = d.toISOString().slice(0, 10);
        const h = crypto.createHash('md5').update(id + date).digest()[0];
        if (h < 12) updates.push({ roomTypeId: id, date, stopSell: true });
      }
    }
    return { provider: 'mock-channel-manager', fetchedAt: new Date().toISOString(), updates };
  })();
  const timeout = new Promise((_, rej) => setTimeout(() => rej(Object.assign(new Error('Inventory provider timed out'), { code: 'PROVIDER_TIMEOUT' })), TIMEOUT_MS));
  return Promise.race([call, timeout]);
}

module.exports = { fetchAllotments, TIMEOUT_MS };
