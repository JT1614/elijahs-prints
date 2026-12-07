// One paid order must produce exactly ONE alert per mailbox.
//
// Runs the REAL Stripe webhook and the REAL /api/send-email against a fake database and a
// fake mail service, then makes the same request the shopper's browser makes when it comes
// back from Stripe. Nothing leaves the machine: any unexpected network call throws.
//
// Why: two senders existed (webhook + browser). The browser cannot see whether the webhook
// ran, so it always sent too. A test of /api/send-email alone can't catch that, which is
// how an earlier "fixed" was declared without being true.
//
//   node --test "test/*.test.mjs"

import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import admin from "firebase-admin";
import Stripe from "stripe";

process.env.STRIPE_SECRET_KEY = "sk_test_dummy";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_test";
process.env.EMAIL_API_TOKEN = "ep_email_2026_s3cure";
process.env.HAL_EXPORT_TOKEN = "hal_test";
process.env.RESEND_API_KEY = "re_test";
process.env.ORDER_NOTIFY_TO = "dad@example.test,elijah@example.test";
process.env.NTFY_TOPIC = "test-topic";
// Production sets this to a domain that redirects. The webhook must not depend on it.
process.env.VERCEL_PROJECT_PRODUCTION_URL = "etprintworld.com";

// ---- fake Firestore (installed before the handlers are imported) ----
const store = new Map();
const world = { readsFail: false, readsHang: false, dropAuthorization: false };
const ref = (path) => ({
  path,
  async get() {
    if (world.readsFail) throw new Error("store down");
    if (world.readsHang) return new Promise(() => {});
    const d = store.get(path);
    return { exists: d !== undefined, data: () => (d === undefined ? undefined : structuredClone(d)) };
  },
  async set(data, opts) {
    store.set(path, opts?.merge ? { ...(store.get(path) || {}), ...data } : { ...data });
  },
  async update(data) {
    if (!store.has(path)) throw new Error("no document to update");
    store.set(path, { ...store.get(path), ...data });
  },
});
const fakeDb = {
  collection: (c) => ({ doc: (id) => ref(`${c}/${id}`) }),
  async runTransaction(fn) {
    return fn({ get: (r) => r.get(), set: (r, d, o) => r.set(d, o), update: (r, d) => r.update(d) });
  },
};
const firestore = () => fakeDb;
firestore.FieldValue = { delete: () => undefined, increment: (n) => n };
if (!admin.apps.length) admin.initializeApp({ projectId: "test" });
Object.defineProperty(admin, "firestore", { value: firestore, configurable: true });

// ---- fake network ----
let sent = []; // every message the mail service accepted
let alarms = 0; // phone alarms (ntfy)
let webhookCalledUrl = null;
let mailFailFor = new Set(); // addresses whose NEXT send fails
let mailDelayMs = 0;
const reply = (status, obj) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => obj,
  text: async () => JSON.stringify(obj),
});

const sendEmailModule = await import("../api/send-email.js");
const sendEmail = sendEmailModule.default;
const { default: webhook } = await import("../api/stripe-webhook.js");
if (sendEmailModule._timing) Object.assign(sendEmailModule._timing, { waitMs: 400, pollMs: 20, readMs: 100 });

async function callSendEmail(body, headers = {}) {
  const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(o) { this.body = o; return this; }, setHeader() {} };
  await sendEmail({ method: "POST", body, headers }, res);
  return res;
}

globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.endsWith("/api/send-email")) {
    webhookCalledUrl = u;
    const headers = world.dropAuthorization ? {} : { authorization: init.headers.Authorization };
    const res = await callSendEmail(JSON.parse(init.body), headers);
    return reply(res.code, res.body);
  }
  if (u.startsWith("https://ntfy.sh/")) {
    alarms++;
    return reply(200, {});
  }
  if (u === "https://api.resend.com/emails") {
    const m = JSON.parse(init.body);
    const to = m.to[0];
    if (mailDelayMs) await new Promise((r) => setTimeout(r, mailDelayMs));
    if (mailFailFor.has(to)) {
      mailFailFor.delete(to); // fail once, then recover
      return reply(500, { message: "mail service error" });
    }
    sent.push({ to, subject: m.subject });
    return reply(200, { id: `msg_${sent.length}` });
  }
  throw new Error(`unexpected network call in test: ${u}`);
};

// ---- the two callers ----
const stripe = new Stripe("sk_test_dummy");
const orderData = (id) => ({
  orderId: id,
  customer: { name: "Test Buyer", email: "buyer@example.test", address1: "1 Test St", postcode: "AA1 1AA" },
  shipping: { id: "tracked48", name: "Royal Mail Tracked 48" },
  items: [{ id: 1, name: "Test Dragon", qty: 1, price: 5, selectedColors: ["Red"] }],
  subtotal: 5,
  shippingCost: 3,
  total: 8,
});

async function stripeDelivers(id) {
  const payload = JSON.stringify({
    id: "evt_1",
    type: "checkout.session.completed",
    data: {
      object: {
        id: `cs_test_${id}`,
        payment_status: "paid",
        amount_total: 800,
        metadata: { order_chunks: "1", order_data_0: JSON.stringify(orderData(id)), expected_total_pence: "800" },
      },
    },
  });
  const req = Readable.from([Buffer.from(payload)]);
  req.method = "POST";
  req.headers = { "stripe-signature": stripe.webhooks.generateTestHeaderString({ payload, secret: "whsec_test" }) };
  const res = { code: 200, body: null, status(c) { this.code = c; return this; }, json(o) { this.body = o; return this; }, setHeader() {} };
  await webhook(req, res);
  assert.equal(res.code, 200);
}

// Exactly what sendOrderEmail() in src/App.jsx posts: public token, no Authorization.
const browserReturns = (id) =>
  callSendEmail({
    type: "order",
    _tok: "ep_email_2026_s3cure",
    templateParams: {
      to_email: "someone@example.test, other@example.test",
      order_id: id,
      customer_name: "Test Buyer",
      customer_email: "buyer@example.test",
      items_list: "1× Test Dragon (Red)",
      subtotal: "£5.00",
      shipping_cost: "£3.00",
      total: "£8.00",
    },
  });

const reset = () => {
  store.clear();
  sent = [];
  mailFailFor = new Set();
  mailDelayMs = 0;
  alarms = 0;
  webhookCalledUrl = null;
  Object.assign(world, { readsFail: false, readsHang: false, dropAuthorization: false });
};
const copies = () => sent.reduce((m, s) => ((m[s.to] = (m[s.to] || 0) + 1), m), {});
const ONE_EACH = { "dad@example.test": 1, "elijah@example.test": 1 };

test("webhook first, then the shopper's browser: one copy each", async () => {
  reset();
  await stripeDelivers("EP-T1");
  await browserReturns("EP-T1");
  assert.deepEqual(copies(), ONE_EACH);
});

test("browser arrives BEFORE the webhook has saved the order: still one copy each", async () => {
  reset();
  const browser = browserReturns("EP-T2");
  await new Promise((r) => setTimeout(r, 60));
  await stripeDelivers("EP-T2");
  await browser;
  assert.deepEqual(copies(), ONE_EACH);
});

test("browser arrives while the webhook is still sending: one copy each", async () => {
  reset();
  mailDelayMs = 100;
  const hook = stripeDelivers("EP-T3");
  await new Promise((r) => setTimeout(r, 20));
  const browser = browserReturns("EP-T3");
  await Promise.all([hook, browser]);
  assert.deepEqual(copies(), ONE_EACH);
});

test("webhook misses one mailbox: the browser fills only that gap", async () => {
  reset();
  mailFailFor = new Set(["elijah@example.test"]);
  await stripeDelivers("EP-T4");
  await browserReturns("EP-T4");
  assert.deepEqual(copies(), ONE_EACH);
});

test("webhook reaches nobody: the browser is the backup", async () => {
  reset();
  mailFailFor = new Set(["dad@example.test", "elijah@example.test"]);
  await stripeDelivers("EP-T5");
  await browserReturns("EP-T5");
  assert.deepEqual(copies(), ONE_EACH);
});

test("webhook never runs: alert still arrives, flagged UNVERIFIED", async () => {
  reset();
  await browserReturns("EP-T6");
  assert.deepEqual(copies(), ONE_EACH);
  assert.ok(sent.every((s) => s.subject.startsWith("⚠️ UNVERIFIED")));
});

test("order store down: alert still arrives, flagged UNVERIFIED", async () => {
  reset();
  world.readsFail = true;
  await browserReturns("EP-T7");
  assert.deepEqual(copies(), ONE_EACH);
  assert.ok(sent.every((s) => s.subject.startsWith("⚠️ UNVERIFIED")));
});

test("order saved but webhook died before sending: backup sends, without claiming the webhook's record", async () => {
  reset();
  store.set("orders/EP-T8", { id: "EP-T8", status: { paid: true }, total: 8 });
  await browserReturns("EP-T8");
  assert.deepEqual(copies(), ONE_EACH);
  // A public caller must never be able to tell the webhook "already sent".
  assert.equal(store.get("orders/EP-T8")._emailSent, undefined);
});

test("junk order ids are not waited on and never reach the phone alarm", async () => {
  reset();
  mailFailFor = new Set(["elijah@example.test"]);
  const started = Date.now();
  await browserReturns("EP-<click here> now");
  assert.ok(Date.now() - started < 200);
  assert.equal(alarms, 0);
});

test("the backup leaves the order itself untouched", async () => {
  reset();
  await stripeDelivers("EP-T9");
  const before = structuredClone(store.get("orders/EP-T9"));
  await browserReturns("EP-T9");
  const { _browserAlert, ...after } = store.get("orders/EP-T9");
  assert.deepEqual(after, before);
  assert.deepEqual(_browserAlert.sentTo, []);
});

test("the webhook calls www directly, so no redirect can strip its identity", async () => {
  reset();
  await stripeDelivers("EP-T11");
  assert.equal(webhookCalledUrl, "https://www.etprintworld.com/api/send-email");
});

test("even with its Authorization header lost, the webhook never waits on itself", async () => {
  reset();
  world.dropAuthorization = true;
  const started = Date.now();
  await stripeDelivers("EP-T12");
  assert.ok(Date.now() - started < 300, "webhook waited for its own result");
  await browserReturns("EP-T12");
  assert.deepEqual(copies(), ONE_EACH);
  assert.equal(alarms, 0);
});

test("a database that never answers cannot swallow the alert", async () => {
  reset();
  world.readsHang = true;
  await browserReturns("EP-T13");
  assert.deepEqual(copies(), ONE_EACH);
  assert.ok(sent.every((s) => s.subject.startsWith("⚠️ UNVERIFIED")));
});

test("if the backup misses a mailbox, the phone alarm fires and the record says who got it", async () => {
  reset();
  store.set("orders/EP-T14", { id: "EP-T14", status: { paid: true }, total: 8 });
  mailFailFor = new Set(["elijah@example.test"]);
  await browserReturns("EP-T14");
  assert.equal(alarms, 1);
  const record = store.get("orders/EP-T14")._browserAlert;
  assert.deepEqual(record.sentTo, ["dad@example.test"]);
  assert.deepEqual(record.failed, ["elijah@example.test"]);
});

test("stock orders have one sender and still send", async () => {
  reset();
  await browserReturns("SO-T10");
  assert.deepEqual(copies(), ONE_EACH);
});
