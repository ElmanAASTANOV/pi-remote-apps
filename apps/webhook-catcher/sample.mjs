/** What other services could send, for ./try. */
const SAMPLES = [
  ['POST', '/github', { 'User-Agent': 'GitHub-Hookshot/9f3a1c2', 'X-GitHub-Event': 'push', 'X-GitHub-Delivery': '72d3162e-cc78-11e3-81ab-4c9367dc0958', 'X-Hub-Signature-256': 'sha256=7d38cdd689735b008b3c702edd92eea23791c5f6', 'Content-Type': 'application/json' }, { ref: 'refs/heads/main', repository: { full_name: 'lena/weather-station', private: false, stargazers_count: 42 }, pusher: { name: 'lena' }, commits: [{ id: '8a3f0c1', message: 'Read the sensor twice', added: [], modified: ['src/sensor.py'] }], forced: false }],
  ['POST', '/payments', { 'User-Agent': 'Stripe/1.0 (+https://stripe.com/docs/webhooks)', 'Stripe-Signature': 't=1798700000,v1=5257a869e7ecebeda32affa62cdca3fa51cad7e77a0e56ff536d0ce8e108d8bd', 'Content-Type': 'application/json' }, { type: 'payment_intent.succeeded', livemode: false, data: { object: { amount: 1999, currency: 'eur', customer: null, metadata: { order: '1042' } } } }],
  ['POST', '/doorbell', { 'User-Agent': 'ESP8266HTTPClient', Authorization: 'Bearer 3b1f0a9e77', 'Content-Type': 'application/x-www-form-urlencoded' }, 'button=front&pressed=1&battery=87'],
  ['GET', '/health?from=uptime&try=1', { 'User-Agent': 'Uptime-Kuma/2.0' }, null],
  ['PUT', '/home/lamp', { 'User-Agent': 'HomeAssistant/2026.12', 'Content-Type': 'application/json' }, { entity: 'light.desk', state: 'on', brightness: 180, colour: [255, 214, 170] }],
  ['DELETE', '/shop/cart/77', { 'User-Agent': 'Shop/4.2', 'X-Api-Key': 'shop_live_51H' }, null],
]
let next = 0
export async function send(address) {
  const [method, path, headers, body] = SAMPLES[next++ % SAMPLES.length]
  await fetch(address + path, { method, headers, body: body && typeof body === 'object' ? JSON.stringify(body) : body })
}
