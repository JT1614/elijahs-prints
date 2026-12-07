// Which four products go on stickers 4-7 of the shipping sheet.
//
// John's rules (2026-12-07): only products that are on the shop right now; when a season
// is switched on, use that season's range; always a good spread, never chosen at random.
// So the same shop and order always give the same sheet.
//
// The caller passes `onShop`, already filtered to what a shopper can actually buy.

// What sort of thing a product is, read from its name. Two stickers never share one
// unless the range is too small to avoid it.
const KINDS = [
  "dragon", "clicker", "fidget", "key ?ring", "keychain", "ornament", "bauble", "lantern",
  "tealight", "house", "mug", "santa", "grinch", "snowman", "tree", "elf", "gingerbread",
  "poop", "skull", "skeleton", "bird feeder", "box", "bowl", "tray", "sign", "krampus",
  "coal", "puzzle", "globe", "topper", "alien", "pumpkin", "ghost", "witch", "plant pot",
].map((k) => new RegExp(`\\b${k}`, "i"));
const SAME_KIND = { keychain: "key ?ring", skeleton: "skull", tealight: "lantern", bauble: "ornament" };

export function kindsOf(product) {
  const found = KINDS.filter((re) => re.test(product.name || "")).map((re) => {
    const k = re.source.slice(2);
    return SAME_KIND[k] || k;
  });
  return new Set(found);
}

const catsOf = (p) => (Array.isArray(p.category) ? p.category : p.category ? [p.category] : []);
const naughtyOnly = (p) => catsOf(p).includes("Naughty List") && !catsOf(p).includes("Nice List");
const POCKET_MONEY = 3;
const SEASON_ICON = { Christmas: "🎄", Halloween: "🎃", Easter: "🐣" };

// Seasonal ranges are the categories whose launch switch is currently on.
export function activeSeasons(categoryMeta, featureFlags) {
  return Object.keys(categoryMeta || {}).filter((c) => {
    const m = categoryMeta[c] || {};
    return m.launchFlag && !m.paused && (featureFlags || {})[m.launchFlag];
  });
}

// A season's range is what is tagged with the season itself. NOT its sub-lists: Nice List
// and Naughty List also hold year-round things (name clickers, skull key rings).
const inSeason = (p, seasons) => catsOf(p).some((c) => seasons.includes(c));

export function pickStickerProducts({ onShop, order, orders, categoryMeta, featureFlags }) {
  const meta = categoryMeta || {};
  const inThisOrder = new Set((order.items || []).filter((i) => !i.isTip).map((i) => String(i.id)));
  const buyable = onShop.filter((p) => !inThisOrder.has(String(p.id)));

  // Popularity = how many separate orders include it (one bulk order can't dominate),
  // then units.
  const buyers = new Map();
  const units = new Map();
  for (const o of orders || []) {
    const seen = new Set();
    for (const i of o.items || []) {
      if (i.isTip) continue;
      const id = String(i.id);
      units.set(id, (units.get(id) || 0) + (Number(i.qty) || 1));
      if (!seen.has(id)) buyers.set(id, (buyers.get(id) || 0) + 1);
      seen.add(id);
    }
  }
  const n = (map, p) => map.get(String(p.id)) || 0;
  const newer = (a, b) => String(b.addedDate || "").localeCompare(String(a.addedDate || "")) || b.id - a.id;
  const popular = (a, b) => n(buyers, b) - n(buyers, a) || n(units, b) - n(units, a) || newer(a, b);
  const premium = (a, b) => (b.premiumOverride ? 1 : 0) - (a.premiumOverride ? 1 : 0) || b.price - a.price || newer(a, b);

  // Range to draw from: the season if one is on, otherwise the order's audience when that
  // range is big enough to be worth it.
  const seasons = activeSeasons(meta, featureFlags);
  const orderCats = (order.items || [])
    .filter((i) => !i.isTip)
    .flatMap((i) => {
      const p = onShop.find((x) => String(x.id) === String(i.id));
      return p ? catsOf(p) : [].concat(i.category || []);
    });
  const audience = orderCats.map((c) => (meta[c] || {}).audience).find(Boolean) || null;
  let range = seasons.length ? buyable.filter((p) => inSeason(p, seasons)) : [];
  const seasonal = range.length >= 4;
  if (!seasonal) {
    const matched = buyable.filter((p) => catsOf(p).some((c) => (meta[c] || {}).audience === audience));
    range = matched.length >= 8 ? matched : buyable;
  }

  const chosen = [];
  const usedKinds = new Set();
  const take = (sort, prefer) => {
    const free = range
      .filter((p) => !chosen.includes(p) && !(naughtyOnly(p) && chosen.some(naughtyOnly)))
      .sort(sort);
    const fresh = (p) => ![...kindsOf(p)].some((k) => usedKinds.has(k));
    const pick =
      free.find((p) => fresh(p) && (!prefer || prefer(p))) ||
      free.find(fresh) ||
      free[0] ||
      null;
    if (pick) {
      chosen.push(pick);
      kindsOf(pick).forEach((k) => usedKinds.add(k));
    }
    return pick;
  };

  // Strongest claim first, so "popular", "just arrived" and "premium" stay true.
  const best = take(popular);
  const newest = take(newer);
  const treat = take(premium);
  const also = seasonal
    ? take(popular, (p) => p.price <= POCKET_MONEY)
    : take(popular, (p) => catsOf(p).includes(orderCats[0]));

  const season = seasonal ? seasons[0] : null;
  const icon = season ? SEASON_ICON[season] || "✨" : "";
  const sold = best && n(buyers, best) > 0;
  return {
    season,
    stickers: [
      { heading: season ? `${icon} LITTLE EXTRA FOR ${season.toUpperCase()}` : "YOU MIGHT ALSO LIKE", product: also },
      {
        heading: season
          ? `${icon} ${season.toUpperCase()} ${sold ? "FAVOURITE" : "PICK"}`
          : sold ? "⭐ OUR MOST POPULAR" : "⭐ TAKE A LOOK",
        product: best,
      },
      { heading: "🆕 JUST ARRIVED", product: newest },
      { heading: "✨ PREMIUM PICK", product: treat },
    ],
  };
}
