import { EQUIP_STATE, MODULE_ID } from '../constants.mjs';
import { parseEquipmentPlacement, randomId, slugify } from '../converters/utils.mjs';

const LEGACY_SFC_SLOTS = Object.freeze(['copper', 'silver', 'gold', 'plat']);
const LEGACY_SFC_COUNT_KEYS = Object.freeze({
  copper: 'copperCount',
  silver: 'silverCount',
  gold: 'goldCount',
  plat: 'platCount',
});
const LEGACY_PTBR_KEYS = Object.freeze({
  copper: 'pc',
  silver: 'pp',
  gold: 'po',
  plat: 'pl',
});

export const COIN_TIER_ICONS = Object.freeze({
  copper: 'icons/commodities/currency/coins-wheat-stack-copper.webp',
  silver: 'icons/commodities/currency/coins-shield-sword-stack-silver.webp',
  gold: 'icons/commodities/currency/coins-crown-stack-gold.webp',
  plat: 'icons/commodities/currency/coins-assorted-mix-platinum.webp',
});

const VALUE_SCALE = 10000;

function toScaledInt(val) {
  const num = Number(String(val ?? 0).replace(',', '.'));
  if (!Number.isFinite(num)) return 0;
  return Math.round(num * VALUE_SCALE);
}

function fromScaledInt(scaled, decimals = 4) {
  return Number((scaled / VALUE_SCALE).toFixed(decimals));
}

function getItemsArray(actor) {
  if (!actor?.items) return [];
  if (Array.isArray(actor.items)) return actor.items;
  if (Array.isArray(actor.items.contents)) return actor.items.contents;
  return Array.from(actor.items);
}

export function resolveCoinIcon(curr = {}) {
  if (curr.img && typeof curr.img === 'string') return curr.img;
  const sym = String(curr.symbol || curr.id || '').trim().toLowerCase();
  if (/^(pc|cp|c|copper|cobre|bronze)$/.test(sym)) return COIN_TIER_ICONS.copper;
  if (/^(pp|sp|s|silver|prata)$/.test(sym)) return COIN_TIER_ICONS.silver;
  if (/^(pl|pt|plat|platinum|platina)$/.test(sym)) return COIN_TIER_ICONS.plat;
  if (/^(po|gp|g|gold|ouro|money|\$)$/.test(sym)) return COIN_TIER_ICONS.gold;

  const val = Number(curr.value ?? 1) || 1;
  if (val < 0.08) return COIN_TIER_ICONS.copper;
  if (val < 0.5) return COIN_TIER_ICONS.silver;
  if (val >= 5) return COIN_TIER_ICONS.plat;
  return COIN_TIER_ICONS.gold;
}

export function getActiveCurrenciesList(worldCurrencyConfig = null) {
  const rawList = Array.isArray(worldCurrencyConfig?.currencies)
    ? worldCurrencyConfig.currencies.filter((c) => c && (c.id || c.name || c.symbol))
    : [];

  if (rawList.length > 0) {
    const seenIds = new Set();
    return rawList.map((c, idx) => {
      let id = String(c.id || c.symbol || c.name || `curr_${idx}`).trim();
      if (seenIds.has(id)) id = `${id}_${idx}`;
      seenIds.add(id);
      const parsedVal = Number(String(c.value ?? 1).replace(',', '.'));
      const value = Number.isFinite(parsedVal) && parsedVal > 0 ? parsedVal : 1;
      const parsedWeight = Number(String(c.weight ?? 0).replace(',', '.'));
      const weight = Number.isFinite(parsedWeight) && parsedWeight >= 0 ? parsedWeight : 0;
      const symbol = String(c.symbol || c.name || '$').trim().slice(0, 12);
      const name = String(c.name || symbol || id).trim();
      return {
        id,
        name,
        symbol,
        value,
        weight,
        img: resolveCoinIcon({ ...c, id, name, symbol, value }),
      };
    });
  }

  return [
    {
      id: 'money',
      name: 'Dinheiro',
      symbol: '$',
      value: 1,
      weight: 0,
      img: COIN_TIER_ICONS.gold,
    },
  ];
}

export function isMultiCurrencyMode(worldCurrencyConfig = null) {
  if (!worldCurrencyConfig || typeof worldCurrencyConfig !== 'object') return false;
  if (worldCurrencyConfig.system === 'multi') return true;
  if (worldCurrencyConfig.system === 'single') return false;
  const list = getActiveCurrenciesList(worldCurrencyConfig);
  return list.length > 1;
}

export function findBaseCurrency(currencies = []) {
  if (!Array.isArray(currencies) || !currencies.length) return null;
  return (
    currencies.find((c) => Math.abs((Number(c.value) || 0) - 1) < 1e-6) ||
    [...currencies].sort((a, b) => Math.abs((Number(a.value) || 1) - 1) - Math.abs((Number(b.value) || 1) - 1))[0] ||
    currencies[0]
  );
}

export function normalizeCoinMapToWorld(coinsObj = {}, worldCurrencyConfig = null) {
  const currencies = getActiveCurrenciesList(worldCurrencyConfig);
  const byExactId = new Map(currencies.map((c) => [c.id, c]));
  const byLowerId = new Map(currencies.map((c) => [c.id.toLowerCase(), c]));
  const byLowerSym = new Map(currencies.map((c) => [c.symbol.toLowerCase(), c]));
  const byLowerName = new Map(currencies.map((c) => [c.name.toLowerCase(), c]));
  const normalized = {};

  for (const c of currencies) {
    normalized[c.id] = 0;
  }

  if (coinsObj && typeof coinsObj === 'object') {
    for (const [rawKey, rawQty] of Object.entries(coinsObj)) {
      const qty = Math.max(0, Number(rawQty) || 0);
      const key = String(rawKey || '').trim();
      if (!key) continue;
      const lower = key.toLowerCase();
      let target =
        byExactId.get(key) ||
        byLowerId.get(lower) ||
        byLowerSym.get(lower) ||
        byLowerName.get(lower) ||
        null;

      // Single-currency alias fallback (default / money / po -> base currency)
      if (!target && currencies.length === 1 && /^(default|money|po|gold|\$)$/i.test(lower)) {
        target = currencies[0];
      }
      // Legacy PT-BR 4-coin keys fallback if exact id/symbol changed
      if (!target && currencies.length > 1) {
        const sortedAsc = [...currencies].sort((a, b) => a.value - b.value);
        const slotIdx = { pc: 0, copper: 0, pp: 1, silver: 1, po: 2, gold: 2, pl: 3, plat: 3 }[lower];
        if (slotIdx !== undefined && sortedAsc[slotIdx]) {
          target = sortedAsc[slotIdx];
        }
      }

      if (target) {
        normalized[target.id] = Number(((normalized[target.id] || 0) + qty).toFixed(4));
      } else {
        normalized[key] = Number(qty.toFixed(4));
      }
    }
  }

  return normalized;
}

export function computeTotalCurrencyValue(coinsObj = {}, worldCurrencyConfig = null) {
  const currencies = getActiveCurrenciesList(worldCurrencyConfig);
  const byId = new Map(currencies.map((c) => [c.id, c]));
  let totalScaled = 0;

  if (coinsObj && typeof coinsObj === 'object') {
    const normalized = normalizeCoinMapToWorld(coinsObj, worldCurrencyConfig);
    for (const [id, qty] of Object.entries(normalized)) {
      const curr = byId.get(id);
      const val = curr ? Number(curr.value) || 1 : 1;
      totalScaled += Math.round((Number(qty) || 0) * toScaledInt(val));
    }
  }

  return Number((totalScaled / VALUE_SCALE).toFixed(2));
}

export function computeTotalCoinsWeight(coinsObj = {}, worldCurrencyConfig = null) {
  const currencies = getActiveCurrenciesList(worldCurrencyConfig);
  const normalized = normalizeCoinMapToWorld(coinsObj, worldCurrencyConfig);
  let totalWeight = 0;
  for (const c of currencies) {
    const qty = Number(normalized[c.id] || 0) || 0;
    if (qty > 0 && c.weight > 0) {
      totalWeight += qty * c.weight;
    }
  }
  return Number(totalWeight.toFixed(3));
}

export function isCurrencyPhysicalItem(item) {
  if (!item || typeof item !== 'object') return false;
  return Boolean(item.flags?.[MODULE_ID]?.isCurrencyItem || item.flags?.sfc?.type);
}

export function legacySfcToCoinsMap(actor, worldCurrencyConfig = null, baseCoinsHint = null) {
  const sfcFlags = actor?.flags?.sfc;
  const items = getItemsArray(actor);
  const legacyItems = items.filter((it) => Boolean(it?.flags?.sfc?.type));

  const hasFlagCounts =
    sfcFlags &&
    typeof sfcFlags === 'object' &&
    LEGACY_SFC_SLOTS.some((slot) => sfcFlags[LEGACY_SFC_COUNT_KEYS[slot]] !== undefined);

  if (!hasFlagCounts && !legacyItems.length) return null;

  const currencies = getActiveCurrenciesList(worldCurrencyConfig);
  const sortedAsc = [...currencies].sort((a, b) => a.value - b.value);
  const hasExplicitConfig = Array.isArray(worldCurrencyConfig?.currencies) && worldCurrencyConfig.currencies.length > 0;
  const usePtBrKeys =
    !hasExplicitConfig &&
    baseCoinsHint &&
    typeof baseCoinsHint === 'object' &&
    ['pc', 'pp', 'po', 'pl'].some((k) => k in baseCoinsHint);

  const rawBySlot = {};
  for (const slot of LEGACY_SFC_SLOTS) {
    const flagKey = LEGACY_SFC_COUNT_KEYS[slot];
    if (hasFlagCounts && sfcFlags[flagKey] !== undefined) {
      rawBySlot[slot] = Math.max(0, Number(sfcFlags[flagKey]) || 0);
    } else {
      const it = legacyItems.find((x) => x.flags?.sfc?.type === slot);
      if (it) rawBySlot[slot] = Math.max(0, Number(it.system?.quantity ?? 0) || 0);
    }
  }

  const coins = {};
  if (hasExplicitConfig) {
    if (currencies.length === 1) {
      let totalVal = 0;
      const baseVal = Number(currencies[0].value) || 1;
      const slotFallbackVal = { copper: 0.01, silver: 0.1, gold: 1, plat: 10 };
      for (const [slot, qty] of Object.entries(rawBySlot)) {
        totalVal += qty * (slotFallbackVal[slot] || 1);
      }
      coins[currencies[0].id] = Number((totalVal / baseVal).toFixed(4));
      return coins;
    }

    sortedAsc.slice(0, LEGACY_SFC_SLOTS.length).forEach((curr, idx) => {
      const slot = LEGACY_SFC_SLOTS[idx];
      if (rawBySlot[slot] !== undefined) {
        coins[curr.id] = rawBySlot[slot];
      } else {
        coins[curr.id] = 0;
      }
    });
    for (const curr of sortedAsc.slice(LEGACY_SFC_SLOTS.length)) {
      if (coins[curr.id] === undefined) coins[curr.id] = 0;
    }
    return coins;
  }

  for (const [slot, qty] of Object.entries(rawBySlot)) {
    const key = usePtBrKeys ? LEGACY_PTBR_KEYS[slot] : slot;
    coins[key] = qty;
  }
  return coins;
}

export function swadeToolsCoinsToNativeState(rawActor, worldCurrencyConfig = null) {
  const effectiveCfg = worldCurrencyConfig || rawActor?.currencyConfig || null;
  const currencies = getActiveCurrenciesList(effectiveCfg);
  const isMulti = isMultiCurrencyMode(effectiveCfg);
  const baseCurr = findBaseCurrency(currencies) || currencies[0];

  let coins = {};
  if (rawActor?.coins && typeof rawActor.coins === 'object') {
    coins = normalizeCoinMapToWorld(rawActor.coins, effectiveCfg);
  } else {
    const legacy = Number(rawActor?.details?.currency ?? rawActor?.currency ?? rawActor?.money ?? 0) || 0;
    const rawSingle =
      rawActor?.startingGold !== undefined
        ? Math.max(0, (Number(rawActor.startingGold) || 0) - (Number(rawActor.goldSpent) || 0))
        : legacy;
    // Money already stored in bankBalance must never count as carried pocket money
    const bankSum =
      !isMulti && rawActor?.bankBalance && typeof rawActor.bankBalance === 'object'
        ? Object.values(rawActor.bankBalance).reduce((s, v) => s + Math.max(0, Number(v) || 0), 0)
        : 0;
    const singleAmount = Math.max(0, rawSingle - bankSum);
    for (const c of currencies) coins[c.id] = 0;
    if (baseCurr) coins[baseCurr.id] = Number(singleAmount.toFixed(4));
  }

  return {
    coins,
    currencies,
    isMulti,
    totalCurrency: computeTotalCurrencyValue(coins, effectiveCfg),
  };
}

export function nativeActorCoinsToSwadeTools(actor, worldCurrencyConfig = null, baseCoinsHint = null) {
  const effectiveCfg = worldCurrencyConfig || null;
  const isMulti = isMultiCurrencyMode(effectiveCfg);
  const currencies = getActiveCurrenciesList(effectiveCfg);
  const baseCurr = findBaseCurrency(currencies) || currencies[0];

  const swCoins = actor?.flags?.[MODULE_ID]?.coins;
  if (swCoins && typeof swCoins === 'object' && Object.keys(swCoins).length > 0) {
    if (effectiveCfg && Array.isArray(effectiveCfg.currencies) && effectiveCfg.currencies.length > 0) {
      return normalizeCoinMapToWorld(swCoins, effectiveCfg);
    }
    return { ...swCoins };
  }

  const migratedSfc = legacySfcToCoinsMap(actor, effectiveCfg, baseCoinsHint);
  if (migratedSfc) {
    return migratedSfc;
  }

  const actorCurrency =
    actor?.type === 'group'
      ? Number(actor?.system?.currency ?? 0) || 0
      : Number(actor?.system?.details?.currency ?? 0) || 0;

  if (!isMulti && (baseCurr || baseCoinsHint)) {
    if (baseCoinsHint && typeof baseCoinsHint === 'object' && Object.keys(baseCoinsHint).length > 0) {
      const out = { ...baseCoinsHint };
      const targetKey = baseCurr && baseCurr.id in out ? baseCurr.id : Object.keys(out)[0];
      if (targetKey) out[targetKey] = actorCurrency;
      return out;
    }
    if (baseCurr) return { [baseCurr.id]: actorCurrency };
  }

  if (baseCoinsHint && typeof baseCoinsHint === 'object' && Object.keys(baseCoinsHint).length > 0) {
    return { ...baseCoinsHint };
  }

  return undefined;
}

export function resolveWalletPlacement(walletStatus = '') {
  const raw = String(walletStatus || '').trim();
  const placement = parseEquipmentPlacement({ status: raw || 'carried' });
  return {
    ...placement,
    isStored: raw.toLowerCase() === 'stored',
  };
}

export function buildPhysicalCurrencyItemData(currency, quantity = 0, options = {}) {
  const existing = options.existingItem || null;
  const qty = Math.max(0, Number(quantity) || 0);
  const existingFlags = existing?.flags?.[MODULE_ID] || {};
  const hasExplicitContainer = Object.prototype.hasOwnProperty.call(options, 'containerId');
  const existingContainerId = hasExplicitContainer
    ? (options.containerId ? String(options.containerId) : '')
    : (existingFlags.containerId ? String(existingFlags.containerId) : '');
  const resolvedStatus =
    options.walletStatus !== undefined
      ? String(options.walletStatus || '').trim()
      : String(existingFlags.status || '').trim();
  const equipStatus =
    options.equipStatus !== undefined
      ? options.equipStatus
      : existing?.system?.equipStatus !== undefined
        ? existing.system.equipStatus
        : EQUIP_STATE.CARRIED;

  return {
    _id: existing?.id || existing?._id || randomId(),
    name: `${currency.name}`,
    type: 'gear',
    img: currency.img || resolveCoinIcon(currency),
    system: {
      description: `<p>Moeda de campanha: <strong>${currency.name} (${currency.symbol})</strong> · Valor unitário: ${currency.value} · Peso unitário: ${currency.weight} kg.</p>`,
      quantity: qty,
      weight: Number(currency.weight || 0),
      price: Number(currency.value || 1),
      equipStatus,
      isPack: false,
      swid: slugify(`coin-${currency.id}`),
    },
    effects: [],
    flags: {
      [MODULE_ID]: {
        isCurrencyItem: true,
        currencyId: currency.id,
        currencySymbol: currency.symbol,
        baseName: currency.name,
        ...(resolvedStatus ? { status: resolvedStatus } : {}),
        ...(existingContainerId ? { containerId: existingContainerId } : {}),
      },
    },
  };
}

export function collectPhysicalCurrencyItems(coinsObj = {}, worldCurrencyConfig = null, options = {}) {
  if (options.usePhysicalCoins === false) return [];
  const effectiveCfg = worldCurrencyConfig || null;
  if (!isMultiCurrencyMode(effectiveCfg) && !options.forceInSingleMode) return [];

  const currencies = getActiveCurrenciesList(effectiveCfg);
  const hasWeighted = currencies.some((c) => Number(c.weight) > 0);
  if (!hasWeighted && !options.forceAllCurrencies) return [];

  const normalized = normalizeCoinMapToWorld(coinsObj, effectiveCfg);
  const itemOpts = {};
  if (Object.prototype.hasOwnProperty.call(options, 'containerId')) itemOpts.containerId = options.containerId;
  if (options.equipStatus !== undefined) itemOpts.equipStatus = options.equipStatus;
  if (options.walletStatus !== undefined) itemOpts.walletStatus = options.walletStatus;

  const docs = [];
  for (const curr of currencies) {
    const qty = Math.max(0, Number(normalized[curr.id] || 0) || 0);
    if (qty <= 0) continue;
    if (Number(curr.weight) <= 0 && !options.forceAllCurrencies) continue;
    docs.push(buildPhysicalCurrencyItemData(curr, qty, itemOpts));
  }
  return docs;
}

export function computePhysicalCurrencyItemPlan(existingItems = [], coinsObj = {}, worldCurrencyConfig = null, options = {}) {
  const effectiveCfg = worldCurrencyConfig || null;
  const isMulti = isMultiCurrencyMode(effectiveCfg);
  const currencies = getActiveCurrenciesList(effectiveCfg);
  const hasWeighted = currencies.some((c) => Number(c.weight) > 0);
  const shouldKeepItems =
    options.usePhysicalCoins !== false &&
    (isMulti || options.forceInSingleMode) &&
    (hasWeighted || options.forceAllCurrencies);

  const itemsList = Array.isArray(existingItems) ? existingItems : Array.from(existingItems || []);
  const legacySfcItems = itemsList.filter((it) => Boolean(it?.flags?.sfc?.type) && !it?.flags?.[MODULE_ID]?.isCurrencyItem);
  const currentNativeItems = itemsList.filter((it) => Boolean(it?.flags?.[MODULE_ID]?.isCurrencyItem));

  const deleteIds = new Set(legacySfcItems.map((it) => String(it.id || it._id)).filter(Boolean));
  const createDocs = [];
  const updateDocs = [];

  if (!shouldKeepItems) {
    for (const it of currentNativeItems) {
      const id = String(it.id || it._id || '');
      if (id) deleteIds.add(id);
    }
    return {
      deleteIds: Array.from(deleteIds),
      createDocs,
      updateDocs,
    };
  }

  const normalized = normalizeCoinMapToWorld(coinsObj, effectiveCfg);
  const matchedItemIds = new Set();

  for (const curr of currencies) {
    const qty = Math.max(0, Number(normalized[curr.id] || 0) || 0);
    const matchesCoin = Number(curr.weight) > 0 || options.forceAllCurrencies;
    const existing = currentNativeItems.find(
      (it) =>
        !matchedItemIds.has(String(it.id || it._id)) &&
        String(it.flags?.[MODULE_ID]?.currencyId || '') === String(curr.id)
    );

    if (!matchesCoin || qty <= 0) {
      if (existing) {
        const id = String(existing.id || existing._id || '');
        if (id) deleteIds.add(id);
      }
      continue;
    }

    const patchOpts = {};
    if (Object.prototype.hasOwnProperty.call(options, 'containerId')) patchOpts.containerId = options.containerId;
    if (options.equipStatus !== undefined) patchOpts.equipStatus = options.equipStatus;
    if (options.walletStatus !== undefined) patchOpts.walletStatus = options.walletStatus;

    if (existing) {
      const id = String(existing.id || existing._id || '');
      matchedItemIds.add(id);
      const patch = {};
      if (existing.name !== curr.name) patch.name = curr.name;
      if (existing.img !== curr.img) patch.img = curr.img;
      if (Number(existing.system?.quantity ?? 0) !== qty) patch['system.quantity'] = qty;
      if (Number(existing.system?.weight ?? 0) !== Number(curr.weight)) patch['system.weight'] = Number(curr.weight);
      if (Number(existing.system?.price ?? 0) !== Number(curr.value)) patch['system.price'] = Number(curr.value);
      if (
        options.equipStatus !== undefined &&
        Number(existing.system?.equipStatus ?? EQUIP_STATE.CARRIED) !== Number(options.equipStatus)
      ) {
        patch['system.equipStatus'] = options.equipStatus;
      }
      if (Object.prototype.hasOwnProperty.call(options, 'containerId')) {
        const nextCid = options.containerId ? String(options.containerId) : '';
        const prevCid = String(existing.flags?.[MODULE_ID]?.containerId || '');
        if (nextCid && prevCid !== nextCid) {
          patch[`flags.${MODULE_ID}.containerId`] = nextCid;
        } else if (!nextCid && prevCid) {
          patch[`flags.${MODULE_ID}.-=containerId`] = null;
        }
      }
      if (
        options.walletStatus !== undefined &&
        String(existing.flags?.[MODULE_ID]?.status || '') !== String(options.walletStatus || '')
      ) {
        patch[`flags.${MODULE_ID}.status`] = String(options.walletStatus || '');
      }
      if (Object.keys(patch).length > 0) {
        updateDocs.push({ _id: id, ...patch });
      }
    } else {
      createDocs.push(buildPhysicalCurrencyItemData(curr, qty, patchOpts));
    }
  }

  for (const it of currentNativeItems) {
    const id = String(it.id || it._id || '');
    if (id && !matchedItemIds.has(id)) {
      deleteIds.add(id);
    }
  }

  return {
    deleteIds: Array.from(deleteIds),
    createDocs,
    updateDocs,
  };
}

export function convertCurrencyValueToCoins(totalAmount, worldCurrencyConfig = null) {
  const currencies = getActiveCurrenciesList(worldCurrencyConfig);
  const sortedDesc = [...currencies].sort((a, b) => b.value - a.value);
  const result = {};
  for (const c of currencies) result[c.id] = 0;

  let remaining = Math.max(0, toScaledInt(totalAmount));
  for (let i = 0; i < sortedDesc.length; i++) {
    const curr = sortedDesc[i];
    const unitInt = Math.max(1, toScaledInt(curr.value));
    const isLowest = i === sortedDesc.length - 1;
    if (isLowest) {
      if (remaining > 0) {
        result[curr.id] = Number((remaining / unitInt).toFixed(4));
      }
      break;
    }
    const whole = Math.floor(remaining / unitInt);
    if (whole > 0) {
      result[curr.id] = whole;
      remaining -= whole * unitInt;
    }
    if (remaining <= 0) break;
  }

  return result;
}

export function addCoinsToMap(currentCoins = {}, worldCurrencyConfig = null, { mode = 'coins', deltas = {}, currencyAmount = 0 } = {}) {
  const currencies = getActiveCurrenciesList(worldCurrencyConfig);
  const coins = normalizeCoinMapToWorld(currentCoins, worldCurrencyConfig);

  if (mode === 'currency') {
    const amt = Number(currencyAmount) || 0;
    if (amt <= 0) return { success: false, reason: 'invalid-amount', coins };
    const dist = convertCurrencyValueToCoins(amt, worldCurrencyConfig);
    for (const c of currencies) {
      coins[c.id] = Number(((coins[c.id] || 0) + (dist[c.id] || 0)).toFixed(4));
    }
    return {
      success: true,
      coins,
      added: dist,
      totalCurrency: computeTotalCurrencyValue(coins, worldCurrencyConfig),
    };
  }

  let anyAdded = false;
  const added = {};
  for (const c of currencies) {
    const delta = Math.max(0, Number(deltas?.[c.id] || 0) || 0);
    if (delta > 0) {
      coins[c.id] = Number(((coins[c.id] || 0) + delta).toFixed(4));
      added[c.id] = delta;
      anyAdded = true;
    }
  }
  if (!anyAdded) return { success: false, reason: 'invalid-amount', coins };
  return {
    success: true,
    coins,
    added,
    totalCurrency: computeTotalCurrencyValue(coins, worldCurrencyConfig),
  };
}

export function deductValueWithChange(currentCoins = {}, worldCurrencyConfig = null, totalValueToSpend = 0) {
  const currencies = getActiveCurrenciesList(worldCurrencyConfig);
  const coins = normalizeCoinMapToWorld(currentCoins, worldCurrencyConfig);
  const spendScaled = Math.max(0, toScaledInt(totalValueToSpend));
  if (spendScaled <= 0) return { success: false, reason: 'invalid-amount', coins };

  let totalOwnedScaled = 0;
  for (const c of currencies) {
    totalOwnedScaled += Math.round((coins[c.id] || 0) * toScaledInt(c.value));
  }

  if (spendScaled > totalOwnedScaled + 1) {
    return { success: false, reason: 'insufficient-funds', coins };
  }

  const sortedAsc = [...currencies].sort((a, b) => a.value - b.value);
  let remainingToPay = spendScaled;

  for (let i = 0; i < sortedAsc.length; i++) {
    const curr = sortedAsc[i];
    const unitInt = Math.max(1, toScaledInt(curr.value));
    const availableQty = coins[curr.id] || 0;
    const availableScaled = Math.round(availableQty * unitInt);

    if (availableScaled <= 0) continue;

    if (availableScaled >= remainingToPay) {
      const remainingScaledInTier = availableScaled - remainingToPay;
      const wholeKeep = Math.floor(remainingScaledInTier / unitInt);
      const changeScaled = remainingScaledInTier - wholeKeep * unitInt;
      coins[curr.id] = wholeKeep;
      remainingToPay = 0;

      // Distribute leftover change down to lower tiers
      if (changeScaled > 0) {
        let changeLeft = changeScaled;
        for (let j = i - 1; j >= 0; j--) {
          const lowCurr = sortedAsc[j];
          const lowUnit = Math.max(1, toScaledInt(lowCurr.value));
          const isLowest = j === 0;
          if (isLowest) {
            coins[lowCurr.id] = Number(((coins[lowCurr.id] || 0) + changeLeft / lowUnit).toFixed(4));
            changeLeft = 0;
          } else {
            const count = Math.floor(changeLeft / lowUnit);
            if (count > 0) {
              coins[lowCurr.id] = Number(((coins[lowCurr.id] || 0) + count).toFixed(4));
              changeLeft -= count * lowUnit;
            }
          }
          if (changeLeft <= 0) break;
        }
      }
      break;
    }

    remainingToPay -= availableScaled;
    coins[curr.id] = 0;
  }

  return {
    success: remainingToPay <= 1,
    coins,
    totalCurrency: computeTotalCurrencyValue(coins, worldCurrencyConfig),
  };
}

export function removeCoinsFromMap(currentCoins = {}, worldCurrencyConfig = null, { mode = 'coins', deltas = {}, currencyAmount = 0 } = {}) {
  const currencies = getActiveCurrenciesList(worldCurrencyConfig);
  const coins = normalizeCoinMapToWorld(currentCoins, worldCurrencyConfig);

  if (mode === 'currency') {
    return deductValueWithChange(coins, worldCurrencyConfig, currencyAmount);
  }

  let exactPossible = true;
  let totalValueToRemove = 0;
  let anyDelta = false;
  for (const c of currencies) {
    const delta = Math.max(0, Number(deltas?.[c.id] || 0) || 0);
    if (delta > 0) {
      anyDelta = true;
      totalValueToRemove += delta * c.value;
      if (delta > (coins[c.id] || 0) + 1e-6) exactPossible = false;
    }
  }

  if (!anyDelta) return { success: false, reason: 'invalid-amount', coins };

  if (exactPossible) {
    for (const c of currencies) {
      const delta = Math.max(0, Number(deltas?.[c.id] || 0) || 0);
      if (delta > 0) {
        coins[c.id] = Number(Math.max(0, (coins[c.id] || 0) - delta).toFixed(4));
      }
    }
    return {
      success: true,
      coins,
      totalCurrency: computeTotalCurrencyValue(coins, worldCurrencyConfig),
    };
  }

  return deductValueWithChange(coins, worldCurrencyConfig, totalValueToRemove);
}

export function previewCurrencyConversion(fromCurrency, toCurrency, amount, availableFromQty = Infinity) {
  if (!fromCurrency || !toCurrency || fromCurrency.id === toCurrency.id) {
    return { valid: false, reason: 'same-or-missing-currency', outputAmount: 0, consumedFromAmount: 0 };
  }
  const reqAmount = Math.max(0, Number(amount) || 0);
  const usable = Math.min(reqAmount, Math.max(0, Number(availableFromQty) || 0));
  if (usable <= 0) {
    return { valid: false, reason: 'insufficient-funds', outputAmount: 0, consumedFromAmount: 0 };
  }

  const fromUnit = Math.max(1, toScaledInt(fromCurrency.value));
  const toUnit = Math.max(1, toScaledInt(toCurrency.value));
  const totalValueScaled = Math.round(usable * fromUnit);
  const outputAmount = Math.floor(totalValueScaled / toUnit);
  if (outputAmount <= 0) {
    return { valid: false, reason: 'rate-too-small', outputAmount: 0, consumedFromAmount: 0 };
  }

  const consumedScaled = outputAmount * toUnit;
  const consumedFromAmount = Number((consumedScaled / fromUnit).toFixed(4));
  return {
    valid: true,
    outputAmount,
    consumedFromAmount,
    remainderFromAmount: Number(Math.max(0, usable - consumedFromAmount).toFixed(4)),
  };
}

export function convertBetweenCurrencies(currentCoins = {}, worldCurrencyConfig = null, fromId, toId, amount) {
  const currencies = getActiveCurrenciesList(worldCurrencyConfig);
  const coins = normalizeCoinMapToWorld(currentCoins, worldCurrencyConfig);
  const fromCurr = currencies.find((c) => c.id === fromId);
  const toCurr = currencies.find((c) => c.id === toId);

  const preview = previewCurrencyConversion(fromCurr, toCurr, amount, coins[fromId] || 0);
  if (!preview.valid) {
    return { success: false, reason: preview.reason, coins, preview };
  }

  coins[fromId] = Number(Math.max(0, (coins[fromId] || 0) - preview.consumedFromAmount).toFixed(4));
  coins[toId] = Number(((coins[toId] || 0) + preview.outputAmount).toFixed(4));

  return {
    success: true,
    coins,
    fromCurr,
    toCurr,
    outputAmount: preview.outputAmount,
    consumedFromAmount: preview.consumedFromAmount,
    totalCurrency: computeTotalCurrencyValue(coins, worldCurrencyConfig),
  };
}

export function consolidateCoinsOptimal(currentCoins = {}, worldCurrencyConfig = null) {
  const total = computeTotalCurrencyValue(currentCoins, worldCurrencyConfig);
  const coins = convertCurrencyValueToCoins(total, worldCurrencyConfig);
  return {
    success: true,
    coins,
    totalCurrency: computeTotalCurrencyValue(coins, worldCurrencyConfig),
  };
}

export async function syncActorPhysicalCurrencyItems(
  actor,
  coinsObj,
  worldCurrencyConfig,
  {
    usePhysicalCoins = true,
    syncOpts = { swadetoolsSync: true, swadetoolsCurrencySync: true },
    ...placementOpts
  } = {}
) {
  if (!actor || actor.type === 'vehicle') return false;
  const existingItems = getItemsArray(actor);
  const plan = computePhysicalCurrencyItemPlan(existingItems, coinsObj, worldCurrencyConfig, {
    usePhysicalCoins,
    ...placementOpts,
  });

  if (plan.deleteIds.length && actor.deleteEmbeddedDocuments) {
    await actor.deleteEmbeddedDocuments('Item', plan.deleteIds, syncOpts);
  }
  if (plan.updateDocs.length && actor.updateEmbeddedDocuments) {
    await actor.updateEmbeddedDocuments('Item', plan.updateDocs, syncOpts);
  }
  if (plan.createDocs.length && actor.createEmbeddedDocuments) {
    await actor.createEmbeddedDocuments('Item', plan.createDocs, syncOpts);
  }
  return Boolean(plan.deleteIds.length || plan.updateDocs.length || plan.createDocs.length);
}

export async function applyCoinsUpdateToActor(
  actor,
  nextCoins,
  worldCurrencyConfig = null,
  {
    usePhysicalCoins = true,
    extraFlags = {},
    syncOpts = { swadetoolsSync: true, swadetoolsCurrencySync: true },
  } = {}
) {
  if (!actor) return null;
  const normalized = normalizeCoinMapToWorld(nextCoins, worldCurrencyConfig);
  const totalCurrency = computeTotalCurrencyValue(normalized, worldCurrencyConfig);
  const currencyField = actor.type === 'group' ? 'system.currency' : 'system.details.currency';

  const patch = {
    [currencyField]: totalCurrency,
    [`flags.${MODULE_ID}.coins`]: normalized,
    ...extraFlags,
  };
  if (actor.flags?.sfc !== undefined) {
    patch['flags.-=sfc'] = null;
  }

  await actor.update(patch, syncOpts);
  await syncActorPhysicalCurrencyItems(actor, normalized, worldCurrencyConfig, {
    usePhysicalCoins,
    syncOpts,
  });

  return { coins: normalized, totalCurrency };
}

export async function migrateActorLegacySfcToNative(actor, worldCurrencyConfig = null, { usePhysicalCoins = true } = {}) {
  if (!actor || (actor.type !== 'character' && actor.type !== 'npc' && actor.type !== 'group')) {
    return { migrated: false };
  }
  const hasSfcFlags = Boolean(actor.flags?.sfc && typeof actor.flags.sfc === 'object');
  const items = getItemsArray(actor);
  const hasSfcItems = items.some((it) => Boolean(it?.flags?.sfc?.type));
  if (!hasSfcFlags && !hasSfcItems) return { migrated: false };

  const existingNativeCoins = actor.flags?.[MODULE_ID]?.coins;
  const hasNativeCoins = Boolean(
    existingNativeCoins &&
      typeof existingNativeCoins === 'object' &&
      Object.keys(existingNativeCoins).length > 0
  );

  const migratedCoins = hasNativeCoins
    ? normalizeCoinMapToWorld(existingNativeCoins, worldCurrencyConfig)
    : legacySfcToCoinsMap(actor, worldCurrencyConfig) || swadeToolsCoinsToNativeState(actor, worldCurrencyConfig).coins;

  const result = await applyCoinsUpdateToActor(actor, migratedCoins, worldCurrencyConfig, {
    usePhysicalCoins,
    extraFlags: { [`flags.${MODULE_ID}.migratedFromSfc`]: true },
    syncOpts: { swadetoolsSync: true, swadetoolsCurrencySync: true },
  });

  return { migrated: true, ...result };
}
