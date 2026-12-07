// Stickers 4-7 of the shipping sheet: seasonal, varied, and the same every time.
//   node --test "test/*.test.mjs"

import test from "node:test";
import assert from "node:assert/strict";
import { activeSeasons, kindsOf, pickStickerProducts } from "../src/stickerPicks.js";

const meta = {
  Christmas: { launchFlag: "christmasEnabled", audience: "kids" },
  "Nice List": { parent: "Christmas", audience: "kids" },
  "Naughty List": { parent: "Christmas", audience: "kids" },
  Halloween: { launchFlag: "halloweenEnabled", audience: "kids" },
  Clickers: { audience: "kids" },
  Household: { audience: "adult" },
};
const p = (id, name, price, category, extra = {}) => ({ id, name, price, category, addedDate: `2026-01-${String(id).padStart(2, "0")}`, ...extra });
const shop = [
  p(1, "Village Houses", 7.5, ["Christmas", "Nice List"]),
  p(2, "Winter House", 5, ["Christmas", "Nice List"]),
  p(3, "Santa Hat Fidget", 1, ["Christmas", "Nice List"]),
  p(4, "Gingerbread Dragon", 7.5, ["Christmas", "Nice List"], { premiumOverride: true }),
  p(5, "Moose Mug", 4, ["Christmas", "Nice List"]),
  p(6, "Grinch Sign", 2, ["Christmas", "Naughty List"]),
  p(7, "Prank Poop", 2.5, ["Christmas", "Naughty List"]),
  p(8, "Name Clicker", 4, ["Clickers", "Nice List"]),
  p(9, "Plain Clicker", 3, "Clickers"),
  p(10, "Moo Box", 6, "Household"),
];
const sale = (...ids) => ({ items: ids.map((id) => ({ id, qty: 1 })) });
const orders = [sale(1), sale(1), sale(8), sale(8), sale(8), sale(3)];
const on = { christmasEnabled: true };
const run = (over = {}) =>
  pickStickerProducts({ onShop: shop, order: { items: [{ id: 9, qty: 1 }] }, orders, categoryMeta: meta, featureFlags: on, ...over });
const ids = (r) => r.stickers.map((s) => s.product?.id);

test("the season is whichever launch switch is on", () => {
  assert.deepEqual(activeSeasons(meta, on), ["Christmas"]);
  assert.deepEqual(activeSeasons(meta, {}), []);
});

test("with Christmas on, all four are tagged Christmas, not just on a list", () => {
  const r = run();
  assert.equal(r.season, "Christmas");
  for (const s of r.stickers) assert.ok([].concat(s.product.category).includes("Christmas"), s.product.name);
});

test("the claims are true: real best seller, newest, premium, pocket-money extra", () => {
  const [extra, best, newest, premium] = run().stickers.map((s) => s.product);
  assert.equal(best.id, 1); // most separate orders in the Christmas range
  assert.equal(newest.id, 7); // newest that adds something different
  assert.equal(premium.id, 4);
  assert.ok(extra.price <= 3);
});

test("a good spread: four different products, no repeated kind, at most one naughty-only", () => {
  const picked = run().stickers.map((s) => s.product);
  assert.equal(new Set(picked.map((x) => x.id)).size, 4);
  const kinds = picked.flatMap((x) => [...kindsOf(x)]);
  assert.equal(new Set(kinds).size, kinds.length);
  assert.ok(picked.filter((x) => x.category.includes("Naughty List") && !x.category.includes("Nice List")).length <= 1);
});

test("not random: the same order gives the same sheet every time", () => {
  const first = ids(run());
  for (let i = 0; i < 20; i++) assert.deepEqual(ids(run()), first);
});

test("never offers what is already in the order", () => {
  assert.ok(!ids(run({ order: { items: [{ id: 1, qty: 1 }, { id: 4, qty: 1 }] } })).some((id) => id === 1 || id === 4));
});

test("only offers what the caller says is on the shop", () => {
  const some = shop.filter((x) => ![1, 4, 8].includes(x.id));
  assert.ok(ids(run({ onShop: some })).every((id) => some.some((x) => x.id === id)));
});

test("with no season on, ordinary headings and the whole shop", () => {
  const r = run({ featureFlags: {} });
  assert.equal(r.season, null);
  assert.equal(r.stickers[0].heading, "YOU MIGHT ALSO LIKE");
  assert.equal(r.stickers[1].heading, "⭐ OUR MOST POPULAR");
  assert.equal(new Set(ids(r)).size, 4);
});

test("nothing sold yet: it does not claim a favourite", () => {
  assert.equal(run({ orders: [] }).stickers[1].heading, "🎄 CHRISTMAS PICK");
});

test("an empty shop gives empty stickers, not a crash", () => {
  assert.deepEqual(ids(run({ onShop: [] })), [undefined, undefined, undefined, undefined]);
});
