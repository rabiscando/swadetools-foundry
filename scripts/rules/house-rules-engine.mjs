import { EQUIP_STATE, MODULE_ID } from '../constants.mjs';
import { normalizeLookupKey } from '../converters/item-hydrator.mjs';
import { parseDie } from '../converters/utils.mjs';
import { SwadeToolsCurrencyDialog } from './currency-dialog.mjs';
import {
  calculateSanityInfo,
  calculateWealthTraits,
  foundryWealthToSwadeTools,
  stepFoundryWealthData,
} from './sanity-wealth-engine.mjs';
import {
  applyCoinsUpdateToActor,
  computeTotalCoinsWeight,
  computeTotalCurrencyValue,
  getActiveCurrenciesList,
  isCurrencyPhysicalItem,
  nativeActorCoinsToSwadeTools,
  normalizeCoinMapToWorld,
} from './currency-engine.mjs';
import {
  bindWeaponToAmmoItem,
  findLinkedAmmoItem,
  formatWeaponAmmoSummary,
  getActorAmmoCandidates,
  handleWeaponAttackAmmoConsumption,
  markNativeAmmoConsume,
} from './ammo-engine.mjs';
import { EvocationBridge } from './evocation-bridge.mjs';
import {
  collectContainerSubtree,
  isItemContainerHost,
  moveItemsBetweenActors,
  moveItemWithinActorContainer,
  parseDragDropItemPayload,
  resolveDroppedItemDocument,
} from './inventory-dnd-engine.mjs';
import { SwadeToolsAuraRuntime, TargetEffectEngine } from './target-aura-engine.mjs';

export const AMMO_DIE_STEPS = Object.freeze(['Vazio', 'd4', 'd6', 'd8', 'd10', 'd12']);

const PHYSICAL_ITEM_TYPES = new Set(['weapon', 'armor', 'shield', 'gear', 'consumable']);
const CONTAINER_HOST_TYPES = new Set(['gear', 'consumable']);

function getItemsArray(actor) {
  if (!actor?.items) return [];
  if (Array.isArray(actor.items)) return actor.items;
  if (Array.isArray(actor.items.contents)) return actor.items.contents;
  return Array.from(actor.items);
}

export function stepDownAmmoDie(currentDie = 'd12') {
  const normalized = String(currentDie || 'd12').trim();
  const idx = AMMO_DIE_STEPS.findIndex((s) => s.toLowerCase() === normalized.toLowerCase());
  if (idx <= 0) return 'Vazio';
  return AMMO_DIE_STEPS[idx - 1];
}

export function resolveAmmoDieTarget(actor, weapon) {
  if (!actor || !weapon) return weapon || null;
  const ammoName = String(weapon.system?.ammo || '').trim();
  if (ammoName) {
    const items = getItemsArray(actor);
    const key = normalizeLookupKey(ammoName);
    const matchedAmmo = items.find(
      (i) =>
        i.id !== weapon.id &&
        (i.type === 'gear' || i.type === 'consumable') &&
        normalizeLookupKey(i.name) === key
    );
    if (matchedAmmo) return matchedAmmo;
  }
  return weapon;
}

export function calculateComfortableWeightSavings(actor, { enabled = true } = {}) {
  if (!enabled || !actor) return 0;
  const items = getItemsArray(actor);
  if (!items.length) return 0;
  const isVehicle = actor.type === 'vehicle';

  const byId = new Map();
  for (const item of items) {
    const id = item.id || item._id;
    if (id) byId.set(String(id), item);
    const instId = item.flags?.swadetools?.instanceId;
    if (instId) byId.set(String(instId), item);
  }

  let totalSavings = 0;
  for (const item of items) {
    if (!PHYSICAL_ITEM_TYPES.has(item.type)) continue;
    const equipStatus = Number(item.system?.equipStatus ?? EQUIP_STATE.CARRIED);
    if (!isVehicle && equipStatus === EQUIP_STATE.STORED) continue;

    const rawContainerId = item.flags?.swadetools?.containerId;
    if (!rawContainerId) continue;

    // Walk up container hierarchy (guard against cycles) to check if inside a comfortable non-stored container
    let cursorId = String(rawContainerId);
    const visited = new Set([String(item.id || item._id || '')]);
    let insideComfortable = false;

    while (cursorId && !visited.has(cursorId) && visited.size < 12) {
      visited.add(cursorId);
      const container = byId.get(cursorId);
      if (!container) break;
      const cStatus = Number(container.system?.equipStatus ?? EQUIP_STATE.CARRIED);
      if (!isVehicle && cStatus === EQUIP_STATE.STORED) {
        insideComfortable = false;
        break;
      }
      const cFlags = container.flags?.swadetools || {};
      if (cFlags.isContainer !== false && cFlags.isComfortable) {
        insideComfortable = true;
        break;
      }
      cursorId = cFlags.containerId ? String(cFlags.containerId) : '';
    }

    if (insideComfortable) {
      const weight = Number(item.system?.weight ?? 0) || 0;
      const qty = Number(item.system?.quantity ?? 1) || 1;
      if (weight > 0 && qty > 0) {
        totalSavings += weight * qty * 0.5;
      }
    }
  }

  return Number(totalSavings.toFixed(3));
}

export function calculateStoredContainerWeightDeduction(actor) {
  if (!actor || actor.type === 'vehicle') return 0;
  const items = getItemsArray(actor);
  if (!items.length) return 0;

  const byId = new Map();
  for (const item of items) {
    const id = item.id || item._id;
    if (id) byId.set(String(id), item);
    const instId = item.flags?.[MODULE_ID]?.instanceId;
    if (instId) byId.set(String(instId), item);
  }

  let totalDeduction = 0;
  for (const item of items) {
    if (!PHYSICAL_ITEM_TYPES.has(item.type)) continue;
    const equipStatus = Number(item.system?.equipStatus ?? EQUIP_STATE.CARRIED);
    if (equipStatus === EQUIP_STATE.STORED) continue;

    const rawContainerId = item.flags?.[MODULE_ID]?.containerId;
    if (!rawContainerId) continue;

    let cursorId = String(rawContainerId);
    const visited = new Set([String(item.id || item._id || '')]);
    let insideStoredAncestor = false;

    while (cursorId && !visited.has(cursorId) && visited.size < 12) {
      visited.add(cursorId);
      const container = byId.get(cursorId);
      if (!container) break;
      const cStatus = Number(container.system?.equipStatus ?? EQUIP_STATE.CARRIED);
      if (cStatus === EQUIP_STATE.STORED) {
        insideStoredAncestor = true;
        break;
      }
      const cFlags = container.flags?.[MODULE_ID] || {};
      cursorId = cFlags.containerId ? String(cFlags.containerId) : '';
    }

    if (insideStoredAncestor) {
      const weight = Number(item.system?.weight ?? 0) || 0;
      const qty = Number(item.system?.quantity ?? 1) || 1;
      if (weight > 0 && qty > 0) {
        totalDeduction += weight * qty;
      }
    }
  }

  return Number(totalDeduction.toFixed(3));
}

export function resolveItemContainerInfo(item, itemsById, { comfortableRuleEnabled = true, isVehicle = false } = {}) {
  const sw = item?.flags?.[MODULE_ID] || {};
  const chain = [];
  const visited = new Set([String(item?.id || item?._id || '')]);
  let cursorId = sw.containerId ? String(sw.containerId) : '';
  let insideComfortable = false;
  let storedBlocked = !isVehicle && Number(item?.system?.equipStatus ?? EQUIP_STATE.CARRIED) === EQUIP_STATE.STORED;

  while (cursorId && !visited.has(cursorId) && visited.size < 12) {
    visited.add(cursorId);
    const parent = itemsById.get(cursorId);
    if (!parent) break;
    chain.unshift(parent);
    const pStatus = Number(parent.system?.equipStatus ?? EQUIP_STATE.CARRIED);
    if (!isVehicle && pStatus === EQUIP_STATE.STORED) {
      storedBlocked = true;
    }
    const pFlags = parent.flags?.[MODULE_ID] || {};
    if (pFlags.isContainer !== false && pFlags.isComfortable) {
      insideComfortable = true;
    }
    cursorId = pFlags.containerId ? String(pFlags.containerId) : '';
  }

  const directParent = chain.length ? chain[chain.length - 1] : null;
  const rawWeight = Number(item?.system?.weight ?? 0) || 0;
  const qty = Math.max(0, Number(item?.system?.quantity ?? 1) || 0);
  const totalRawWeight = Number((rawWeight * qty).toFixed(3));
  const isComfortApplied = Boolean(comfortableRuleEnabled && insideComfortable && !storedBlocked && chain.length > 0);
  const effectiveWeight = isComfortApplied ? Number((totalRawWeight * 0.5).toFixed(3)) : totalRawWeight;

  return {
    directParent,
    chain,
    depth: chain.length,
    chainPath: chain.map((c) => c.name).join(' › '),
    insideComfortable,
    isComfortApplied,
    storedBlocked,
    totalRawWeight,
    effectiveWeight,
  };
}

export function applyComfortableContainerWeight(actor, rulesBridge) {
  const hasEncumbrance = Boolean(actor?.system?.details?.encumbrance);
  const hasCargo = actor?.type === 'vehicle' && actor?.system?.cargo && typeof actor.system.cargo.value === 'number';
  if (!hasEncumbrance && !hasCargo) return 0;

  const state = rulesBridge?.getWorldRulesState?.();
  const comfortEnabled = Boolean(state?.houseRules?.comfortableContainer);
  const storedDeduction = hasEncumbrance ? calculateStoredContainerWeightDeduction(actor) : 0;
  const savings = comfortEnabled ? calculateComfortableWeightSavings(actor, { enabled: true }) : 0;

  if (hasEncumbrance) {
    if (savings > 0 || storedDeduction > 0) {
      const current = Number(actor.system.details.encumbrance.value ?? 0) || 0;
      actor.system.details.encumbrance.value = Number(
        Math.max(0, current - storedDeduction - savings).toFixed(3)
      );
    }
    actor.system.details.encumbrance._swadetoolsSavings = savings;
    actor.system.details.encumbrance._swadetoolsStoredDeduction = storedDeduction;
  }

  if (hasCargo) {
    if (savings > 0) {
      const currentCargo = Number(actor.system.cargo.value ?? 0) || 0;
      actor.system.cargo.value = Number(Math.max(0, currentCargo - savings).toFixed(3));
    }
    actor.system.cargo._swadetoolsSavings = savings;
  }

  return savings;
}

export function applySanityAndWealthDerivedData(actor, rulesBridge) {
  if (!actor || (actor.type !== 'character' && actor.type !== 'npc')) return null;
  const state = rulesBridge?.getWorldRulesState?.() || {};
  const result = { sanity: null, wealth: null };

  if (state.houseRules?.sanitySystem) {
    const sanityInfo = calculateSanityInfo(actor);
    if (actor.system) {
      actor.system._swadetoolsSanity = sanityInfo;
      if (actor.system.additionalStats?.sanity) {
        actor.system.additionalStats.sanity.max = sanityInfo.max;
        const curVal = Number(actor.system.additionalStats.sanity.value);
        if (!Number.isFinite(curVal) || curVal > sanityInfo.max || curVal < 0) {
          actor.system.additionalStats.sanity.value = sanityInfo.current;
        }
      }
    }
    result.sanity = sanityInfo;
  }

  if (state.houseRules?.wealthSystem) {
    const traits = calculateWealthTraits(actor);
    const detailsWealth = actor.system?.details?.wealth || {};
    const die = detailsWealth.die !== undefined && detailsWealth.die !== null ? Number(detailsWealth.die) : traits.baseSides;
    const modifier = detailsWealth.modifier !== undefined && detailsWealth.modifier !== null ? Number(detailsWealth.modifier) : traits.rollBonus;
    const wealthData = { ...traits, die, modifier };
    if (actor.system) actor.system._swadetoolsWealth = wealthData;
    result.wealth = wealthData;
  }

  return result;
}

export async function adjustActorSanity(actor, nextValue) {
  if (!actor) return null;
  const info = calculateSanityInfo(actor);
  const clamped = Math.max(0, Math.min(info.max, Math.trunc(Number(nextValue) || 0)));
  const patch = {
    [`flags.${MODULE_ID}.sanityCurrent`]: clamped,
    [`flags.${MODULE_ID}.maxSanity`]: info.max,
  };
  if (actor.system?.additionalStats?.sanity) {
    patch['system.additionalStats.sanity.value'] = clamped;
    patch['system.additionalStats.sanity.max'] = info.max;
  }
  await actor.update(patch);
  return clamped;
}

export async function rollActorSanityCheck(actor) {
  if (!actor || typeof actor.rollAttribute !== 'function') return null;
  const info = calculateSanityInfo(actor);
  const additionalMods = info.hasWellGrounded
    ? [{ label: 'Bem Resolvido (Recuperação)', value: 2, ignore: true }]
    : [];
  const labelSuffix = info.hasWellGrounded ? ' [Bem Resolvido: +2 p/ recuperar]' : '';
  return actor.rollAttribute('spirit', {
    title: `Teste de Sanidade / Medo (Espírito)${labelSuffix}`,
    flavour: `Teste de Sanidade / Medo — Sanidade ${info.current}/${info.max}${labelSuffix}`,
    additionalMods,
  });
}

export function getActorBankSummary(actor, rulesBridge) {
  const state = rulesBridge?.getWorldRulesState?.() || {};
  const currencies = getActiveCurrenciesList(state.worldCurrencyConfig);
  const bankFlags = actor?.flags?.[MODULE_ID]?.bankBalance || {};
  const carriedCoins = nativeActorCoinsToSwadeTools(actor, state.worldCurrencyConfig) || {};

  return currencies.map((curr) => ({
    ...curr,
    carried: Number(carriedCoins[curr.id] ?? 0) || 0,
    banked: Number(bankFlags[curr.id] ?? 0) || 0,
  }));
}

async function adjustVirtualBank(actor, currencyId, amount, direction, { rulesBridge } = {}) {
  const numericAmount = Number(amount);
  if (!actor || !Number.isFinite(numericAmount) || numericAmount <= 0) {
    return { success: false, reason: 'invalid-amount' };
  }

  const summary = getActorBankSummary(actor, rulesBridge);
  const entry = summary.find((c) => c.id === currencyId) || summary[0];
  if (!entry) return { success: false, reason: 'currency-not-found' };

  const isDeposit = direction === 'deposit';
  const available = isDeposit ? entry.carried : entry.banked;
  if (numericAmount > available + 1e-6) {
    return {
      success: false,
      reason: isDeposit ? 'insufficient-carried' : 'insufficient-banked',
      available,
    };
  }

  const delta = isDeposit ? -numericAmount : numericAmount;
  const nextCarried = Number(Math.max(0, entry.carried + delta).toFixed(4));
  const nextBanked = Number(Math.max(0, entry.banked - delta).toFixed(4));
  const prevBank = actor.flags?.[MODULE_ID]?.bankBalance || {};
  const state = rulesBridge?.getWorldRulesState?.() || {};

  const nextCoins = Object.fromEntries(
    summary.map((c) => [c.id, c.id === entry.id ? nextCarried : c.carried])
  );
  await applyCoinsUpdateToActor(actor, nextCoins, state.worldCurrencyConfig, {
    usePhysicalCoins: state.usePhysicalCoins !== false,
    extraFlags: {
      [`flags.${MODULE_ID}.bankBalance`]: {
        ...prevBank,
        [entry.id]: nextBanked,
      },
    },
    syncOpts: { swadetoolsCurrencySync: true },
  });

  return { success: true, currency: entry, carried: nextCarried, banked: nextBanked };
}

export async function depositToVirtualBank(actor, currencyId, amount, opts = {}) {
  return adjustVirtualBank(actor, currencyId, amount, 'deposit', opts);
}

export async function withdrawFromVirtualBank(actor, currencyId, amount, opts = {}) {
  return adjustVirtualBank(actor, currencyId, amount, 'withdraw', opts);
}

async function defaultFoundryAmmoRoll(dieStr, weapon, target) {
  const RollCls = globalThis.Roll;
  if (!RollCls) {
    const sides = parseInt(String(dieStr).replace(/[^0-9]/g, ''), 10) || 12;
    return { total: Math.floor(Math.random() * sides) + 1 };
  }
  const roll = new RollCls(`1${dieStr}`);
  await roll.evaluate();
  if (typeof roll.toMessage === 'function') {
    const speaker = globalThis.ChatMessage?.getSpeaker?.({ actor: weapon.actor }) || {};
    await roll.toMessage({
      speaker,
      flavor: `<i class="fa-solid fa-bullseye"></i> <strong>Dado de Munição</strong> (${target.name})`,
    });
  }
  return roll;
}

export async function handleAmmoDieReload(
  weapon,
  {
    rulesBridge,
    rollDieFn = defaultFoundryAmmoRoll,
    notifier = globalThis.ui?.notifications,
    chatCreator = (content, actor) =>
      globalThis.ChatMessage?.create?.({
        speaker: globalThis.ChatMessage?.getSpeaker?.({ actor }) || {},
        content,
      }),
  } = {}
) {
  const state = rulesBridge?.getWorldRulesState?.();
  if (!state?.houseRules?.ammoDie) return { handled: false, reason: 'rule-disabled' };

  const actor = weapon?.actor || weapon?.parent;
  const target = resolveAmmoDieTarget(actor, weapon);
  const currentDie = String(target?.flags?.swadetools?.ammoDie || 'd12');

  if (currentDie.toLowerCase() === 'vazio') {
    const msg = `${weapon.name}: Dado de Munição está <strong>Vazio</strong> — sem suprimento para recarregar.`;
    notifier?.warn?.(msg.replace(/<[^>]*>/g, ''));
    await chatCreator?.(msg, actor);
    return { handled: true, empty: true, previousDie: currentDie, nextDie: 'Vazio', permitDefault: false };
  }

  const rollResult = await rollDieFn(currentDie, weapon, target);
  const total = Number(rollResult?.total ?? 0);
  let nextDie = currentDie;

  if (total > 0 && total <= 2) {
    nextDie = stepDownAmmoDie(currentDie);
    await target.update({ 'flags.swadetools.ammoDie': nextDie });
    const dropMsg = `O Dado de Munição de <strong>${target.name}</strong> caiu de ${currentDie} para <strong>${nextDie}</strong>!`;
    notifier?.warn?.(dropMsg.replace(/<[^>]*>/g, ''));
    await chatCreator?.(dropMsg, actor);
  }

  const maxShots = Number(weapon.system?.shots ?? 0) || 0;
  if (maxShots > 0) {
    await weapon.update({ 'system.currentShots': maxShots });
  }

  notifier?.info?.(`${weapon.name} recarregada (Dado de Munição: ${nextDie}).`);
  return {
    handled: true,
    empty: false,
    rolled: total,
    previousDie: currentDie,
    nextDie,
    permitDefault: false,
  };
}

export function isBackgroundEdge(item) {
  if (!item || item.type !== 'edge') return false;
  const cat = normalizeLookupKey(item.system?.category || '');
  return cat === 'antecedente' || cat === 'background' || cat.includes('antecedente');
}

export function checkBackgroundEdgeOnAdvance(
  item,
  options = {},
  {
    rulesBridge,
    notifier = globalThis.ui?.notifications,
    chatCreator = (content, actor) =>
      globalThis.ChatMessage?.create?.({
        speaker: globalThis.ChatMessage?.getSpeaker?.({ actor }) || {},
        content,
      }),
  } = {}
) {
  if (options?.swadetoolsSync) return { warned: false, reason: 'sync-bypass' };
  const state = rulesBridge?.getWorldRulesState?.();
  if (state?.houseRules?.allowBackgroundEdgesOnAdvance) {
    return { warned: false, reason: 'rule-allowed' };
  }

  const actor = item?.parent;
  if (!actor || actor.documentName !== 'Actor' || !isBackgroundEdge(item)) {
    return { warned: false, reason: 'not-applicable' };
  }

  const advList = actor.system?.advances?.list;
  const listCount = typeof advList?.size === 'number' ? advList.size : Array.isArray(advList) ? advList.length : 0;
  const advValue = Number(actor.system?.advances?.value ?? 0) || listCount;
  if (advValue <= 0) return { warned: false, reason: 'creation-stage' };

  const text =
    `SwadeTools: A Vantagem de Antecedente "${item.name}" foi adicionada a ${actor.name} após a criação do personagem (${advValue} avanço(s)). ` +
    'A regra da casa "Vantagens de Antecedente nos Avanços" está desativada — confirme com o Mestre se há justificativa narrativa.';
  notifier?.warn?.(text);
  chatCreator?.(`<div class="swadetools-rule-alert"><i class="fa-solid fa-triangle-exclamation"></i> ${text}</div>`, actor);
  return { warned: true, advances: advValue };
}

const BaseBankDialog = globalThis.foundry?.applications?.api
  ? foundry.applications.api.HandlebarsApplicationMixin(foundry.applications.api.ApplicationV2)
  : class {};

export class SwadeToolsBankDialog extends BaseBankDialog {
  static DEFAULT_OPTIONS = {
    id: 'swadetools-virtual-bank',
    classes: ['swadetools-bank-dialog'],
    tag: 'div',
    window: {
      title: 'Banco Virtual — SWADEtools',
      icon: 'fa-solid fa-landmark',
      resizable: true,
    },
    position: {
      width: 480,
      height: 'auto',
    },
    actions: {
      deposit: SwadeToolsBankDialog.#onDeposit,
      withdraw: SwadeToolsBankDialog.#onWithdraw,
    },
  };

  static PARTS = {
    body: {
      template: `modules/${MODULE_ID}/templates/bank-dialog.hbs`,
    },
  };

  #actor;
  #rulesBridge;

  constructor({ actor, rulesBridge, ...options } = {}) {
    super(options);
    this.#actor = actor;
    this.#rulesBridge = rulesBridge;
  }

  async _prepareContext() {
    const currencies = getActorBankSummary(this.#actor, this.#rulesBridge);
    return {
      actorName: this.#actor.name,
      currencies,
    };
  }

  static async #onDeposit(_event, target) {
    const currId = target.dataset.currencyId;
    const row = target.closest('.st-bank-row');
    const amount = Number(row?.querySelector('.st-bank-amount')?.value || 0);
    const res = await depositToVirtualBank(this.#actor, currId, amount, { rulesBridge: this.#rulesBridge });
    if (!res.success) {
      globalThis.ui?.notifications?.warn(
        res.reason === 'insufficient-carried'
          ? `Saldo insuficiente em mãos (disponível: ${res.available}).`
          : 'Informe um valor positivo válido.'
      );
      return;
    }
    globalThis.ui?.notifications?.info(`Depositado ${amount} ${res.currency.symbol} no banco.`);
    this.render({ force: true });
  }

  static async #onWithdraw(_event, target) {
    const currId = target.dataset.currencyId;
    const row = target.closest('.st-bank-row');
    const amount = Number(row?.querySelector('.st-bank-amount')?.value || 0);
    const res = await withdrawFromVirtualBank(this.#actor, currId, amount, { rulesBridge: this.#rulesBridge });
    if (!res.success) {
      globalThis.ui?.notifications?.warn(
        res.reason === 'insufficient-banked'
          ? `Saldo insuficiente no banco (disponível: ${res.available}).`
          : 'Informe um valor positivo válido.'
      );
      return;
    }
    globalThis.ui?.notifications?.info(`Sacado ${amount} ${res.currency.symbol} do banco.`);
    this.render({ force: true });
  }
}

export class HouseRulesEngine {
  #rulesBridge;
  #pendingDropContext = null;
  #evocationBridge;
  #targetEngine;
  #auraRuntime;

  constructor(rulesBridge) {
    this.#rulesBridge = rulesBridge;
    this.#evocationBridge = new EvocationBridge();
    this.#targetEngine = new TargetEffectEngine(rulesBridge, this.#evocationBridge);
    this.#auraRuntime = new SwadeToolsAuraRuntime(rulesBridge);
  }

  registerHooks() {
    this.#targetEngine.registerHooks();
    this.#auraRuntime.registerHooks();

    Hooks.on('swadeActorPrepareDerivedData', (actor) => {
      applyComfortableContainerWeight(actor, this.#rulesBridge);
      applySanityAndWealthDerivedData(actor, this.#rulesBridge);
    });

    Hooks.on('dropActorSheetData', (targetActor, _sheet, dropData) => {
      if (!targetActor || !dropData || dropData.type !== 'Item') return true;
      const ctx =
        this.#pendingDropContext &&
        this.#pendingDropContext.targetActorId === targetActor.id &&
        Date.now() - this.#pendingDropContext.ts < 800
          ? this.#pendingDropContext
          : null;
      this.#pendingDropContext = null;

      const srcItem = dropData.uuid ? globalThis.fromUuidSync?.(dropData.uuid) : null;
      const srcActor = srcItem?.parent?.documentName === 'Actor' ? srcItem.parent : null;

      if (srcActor && srcActor.uuid !== targetActor.uuid) {
        moveItemsBetweenActors(srcActor, srcItem, targetActor, {
          targetContainerId: ctx?.targetContainerId || null,
          copyOnly: Boolean(ctx?.copyOnly),
          rulesBridge: this.#rulesBridge,
        }).catch((err) => {
          console.error('SwadeTools | Falha ao mover item entre fichas:', err);
        });
        return false;
      }

      if (srcActor && srcActor.uuid === targetActor.uuid && ctx?.hadExplicitZone) {
        const curCid = srcItem.flags?.[MODULE_ID]?.containerId
          ? String(srcItem.flags[MODULE_ID].containerId)
          : null;
        if (curCid !== (ctx.targetContainerId || null)) {
          moveItemWithinActorContainer(targetActor, srcItem, ctx.targetContainerId || null).catch((err) => {
            console.error('SwadeTools | Falha ao mover item para recipiente:', err);
          });
          return false;
        }
      }

      if (!srcActor && ctx?.targetContainerId) {
        resolveDroppedItemDocument(dropData)
          .then((itemDoc) => {
            if (!itemDoc) return null;
            return moveItemsBetweenActors(null, itemDoc, targetActor, {
              targetContainerId: ctx.targetContainerId,
              copyOnly: true,
              rulesBridge: this.#rulesBridge,
            });
          })
          .catch((err) => {
            console.error('SwadeTools | Falha ao soltar item em recipiente:', err);
          });
        return false;
      }

      return true;
    });

    Hooks.on('swadePreReloadWeapon', (weapon) => {
      const state = this.#rulesBridge.getWorldRulesState();
      if (!state?.houseRules?.ammoDie) return true;
      const reloadType = weapon?.system?.reloadType;
      if (reloadType === 'none' || reloadType === 'self' || reloadType === 'pp') return true;
      if (!(Number(weapon?.system?.shots || 0) > 0)) return true;

      handleAmmoDieReload(weapon, { rulesBridge: this.#rulesBridge }).catch((err) => {
        console.error('SwadeTools | Falha ao rolar Dado de Munição:', err);
      });
      return false;
    });

    Hooks.on('swadeConsumeItem', (item, charges) => {
      if (item?.type === 'weapon') {
        markNativeAmmoConsume(item, charges);
      }
    });

    Hooks.on('swadeAction', (actor, item, action, roll, userId) => {
      if (userId && globalThis.game?.user?.id && userId !== globalThis.game.user.id) return;
      if (item?.type === 'weapon') {
        handleWeaponAttackAmmoConsumption(actor, item, action, roll, { rulesBridge: this.#rulesBridge }).catch((err) => {
          console.error('SwadeTools | Falha ao consumir munição no ataque:', err);
        });
      }
    });

    Hooks.on('createItem', (item, options, userId) => {
      if (globalThis.game?.user?.id !== userId) return;
      checkBackgroundEdgeOnAdvance(item, options, { rulesBridge: this.#rulesBridge });
      if (!options?.swadetoolsSync && !options?.swadetoolsCurrencySync && isCurrencyPhysicalItem(item)) {
        this.#syncCoinsFromPhysicalItemChange(item.parent, item).catch((err) => {
          console.error('SwadeTools | Falha ao sincronizar moeda física criada:', err);
        });
      }
    });

    Hooks.on('preUpdateItem', (item, changed, options) => {
      if (options?.swadetoolsSync) return;
      if (item?.type !== 'skill' || changed?.system?.die?.sides === undefined) return;
      if (normalizeLookupKey(item.name) !== 'ocultismo') return;
      const prevSides = parseDie(item.system?.die, 4).sides || 4;
      options._swadetoolsPrevOcultSides = prevSides;
    });

    Hooks.on('updateItem', (item, changed, options, userId) => {
      if (globalThis.game?.user?.id !== userId) return;
      if (!options?.swadetoolsSync && options?._swadetoolsPrevOcultSides && item?.type === 'skill' && item.parent?.documentName === 'Actor') {
        const state = this.#rulesBridge.getWorldRulesState();
        if (state?.houseRules?.sanitySystem) {
          const newSides = parseDie(changed?.system?.die ?? item.system?.die, 4).sides || 4;
          const prevSides = Number(options._swadetoolsPrevOcultSides) || 4;
          if (newSides > prevSides) {
            const steps = Math.max(1, Math.floor((newSides - prevSides) / 2));
            const curAdj = Number(item.parent.flags?.[MODULE_ID]?.sanityMaxAdjustment || 0) || 0;
            item.parent
              .update({ [`flags.${MODULE_ID}.sanityMaxAdjustment`]: curAdj - steps }, { swadetoolsSanityAdj: true })
              .catch((err) => console.error('SwadeTools | Falha ao ajustar Sanidade por Ocultismo:', err));
          }
        }
      }
      if (!options?.swadetoolsSync && !options?.swadetoolsDndTransfer && changed?.system?.equipStatus === EQUIP_STATE.STORED) {
        const actor = item?.parent;
        if (actor?.documentName === 'Actor' && actor.type !== 'vehicle' && isItemContainerHost(item)) {
          const subtree = collectContainerSubtree(actor, item).slice(1);
          const patches = subtree
            .filter((child) => Number(child.system?.equipStatus ?? EQUIP_STATE.CARRIED) !== EQUIP_STATE.STORED)
            .map((child) => ({ _id: child.id || child._id, 'system.equipStatus': EQUIP_STATE.STORED }));
          if (patches.length && typeof actor.updateEmbeddedDocuments === 'function') {
            actor.updateEmbeddedDocuments('Item', patches, { swadetoolsSync: true, swadetoolsDndTransfer: true }).catch((err) => {
              console.error('SwadeTools | Falha ao propagar estado guardado aos itens do recipiente:', err);
            });
          }
        }
      }
      if (options?.swadetoolsSync || options?.swadetoolsCurrencySync) return;
      if (!isCurrencyPhysicalItem(item)) return;
      if (changed?.system?.quantity === undefined && changed?.flags?.[MODULE_ID]?.currencyId === undefined) return;
      this.#syncCoinsFromPhysicalItemChange(item.parent, item).catch((err) => {
        console.error('SwadeTools | Falha ao sincronizar quantidade de moeda física:', err);
      });
    });

    Hooks.on('deleteItem', (item, options, userId) => {
      if (globalThis.game?.user?.id !== userId) return;
      if (options?.swadetoolsSync || options?.swadetoolsCurrencySync) return;
      if (!isCurrencyPhysicalItem(item)) return;
      this.#syncCoinsFromPhysicalItemChange(item.parent, item, item.id).catch((err) => {
        console.error('SwadeTools | Falha ao remover moeda física:', err);
      });
    });

    Hooks.on('updateActor', (actor, changed, options, userId) => {
      if (globalThis.game?.user?.id !== userId) return;
      if (options?.swadetoolsSync || options?.swadetoolsCurrencySync) return;
      if (actor.type !== 'character' && actor.type !== 'npc' && actor.type !== 'group') return;

      if (changed?.system?.details?.wealth !== undefined) {
        const nextWealthStr = foundryWealthToSwadeTools(actor.system?.details?.wealth, actor);
        if (nextWealthStr && actor.flags?.[MODULE_ID]?.wealthDie !== nextWealthStr) {
          actor.update({ [`flags.${MODULE_ID}.wealthDie`]: nextWealthStr }, { swadetoolsSync: true }).catch(() => {});
        }
      }
      if (changed?.system?.additionalStats?.sanity?.value !== undefined && !options?.swadetoolsSanityAdj) {
        const val = Number(changed.system.additionalStats.sanity.value);
        if (Number.isFinite(val) && actor.flags?.[MODULE_ID]?.sanityCurrent !== val) {
          actor.update({ [`flags.${MODULE_ID}.sanityCurrent`]: val }, { swadetoolsSync: true }).catch(() => {});
        }
      }

      const hasCoinsChange = changed?.flags?.[MODULE_ID]?.coins !== undefined;
      const hasNativeCurrencyChange =
        changed?.system?.details?.currency !== undefined || changed?.system?.currency !== undefined;
      if (!hasCoinsChange && !hasNativeCurrencyChange) return;

      this.#syncActorFromSheetCurrencyChange(actor, { hasCoinsChange, hasNativeCurrencyChange }).catch((err) => {
        console.error('SwadeTools | Falha ao sincronizar moedas do ator:', err);
      });
    });

    Hooks.on('getHeaderControlsApplicationV2', (app, controls) => {
      const actor = app?.document;
      if (actor?.documentName !== 'Actor') return;
      if (actor.type !== 'character' && actor.type !== 'npc' && actor.type !== 'group') return;
      if (!Array.isArray(controls)) return;

      const state = this.#rulesBridge.getWorldRulesState();
      if (state?.isMultiCurrency && !controls.some((c) => c.swadetoolsCurrency)) {
        controls.unshift({
          label: 'SWADETOOLS_API.Currency.OpenTitle',
          icon: 'fa-solid fa-coins',
          swadetoolsCurrency: true,
          onClick: () => this.openCurrencyManager(actor, 'manage'),
        });
      }

      if ((actor.type === 'character' || actor.type === 'npc') && state?.houseRules?.bankingSystem && !controls.some((c) => c.swadetoolsBank)) {
        controls.unshift({
          label: 'SWADETOOLS_API.Bank.OpenButton',
          icon: 'fa-solid fa-landmark',
          swadetoolsBank: true,
          onClick: () => this.openBankDialog(actor),
        });
      }
    });

    Hooks.on('renderApplicationV2', (app, html) => {
      const root = html instanceof HTMLElement ? html : html?.[0];
      if (!root) return;
      const doc = app?.document;
      if (!doc) return;

      if (doc.documentName === 'Item') {
        this.#injectItemSheetUI(doc, root);
      } else if (doc.documentName === 'Actor') {
        this.#injectActorSheetUI(doc, root);
      }
    });
  }

  openBankDialog(actor) {
    if (!actor) return null;
    const dlg = new SwadeToolsBankDialog({ actor, rulesBridge: this.#rulesBridge });
    dlg.render({ force: true });
    return dlg;
  }

  openCurrencyManager(actor, initialTab = 'manage') {
    if (!actor) return null;
    const dlg = new SwadeToolsCurrencyDialog({ actor, rulesBridge: this.#rulesBridge, initialTab });
    dlg.render({ force: true });
    return dlg;
  }

  async #syncCoinsFromPhysicalItemChange(actor, item, deletedItemId = null) {
    const currencyId = item?.flags?.[MODULE_ID]?.currencyId;
    if (!actor || !currencyId) return;
    const state = this.#rulesBridge.getWorldRulesState();
    const qty = getItemsArray(actor).reduce((sum, it) => {
      if ((deletedItemId && String(it.id || it._id) === String(deletedItemId))) return sum;
      if (it.flags?.[MODULE_ID]?.isCurrencyItem && it.flags?.[MODULE_ID]?.currencyId === currencyId) {
        return sum + Math.max(0, Number(it.system?.quantity ?? 0) || 0);
      }
      return sum;
    }, 0);

    const currentCoins = nativeActorCoinsToSwadeTools(actor, state.worldCurrencyConfig) || {};
    const nextCoins = normalizeCoinMapToWorld(
      { ...currentCoins, [currencyId]: Number(qty.toFixed(4)) },
      state.worldCurrencyConfig
    );
    const totalCurrency = computeTotalCurrencyValue(nextCoins, state.worldCurrencyConfig);
    const currencyField = actor.type === 'group' ? 'system.currency' : 'system.details.currency';

    await actor.update(
      {
        [currencyField]: totalCurrency,
        [`flags.${MODULE_ID}.coins`]: nextCoins,
      },
      { swadetoolsCurrencySync: true }
    );
  }

  async #syncActorFromSheetCurrencyChange(actor, { hasCoinsChange, hasNativeCurrencyChange }) {
    const state = this.#rulesBridge.getWorldRulesState();
    if (hasCoinsChange) {
      await applyCoinsUpdateToActor(actor, actor.flags?.[MODULE_ID]?.coins || {}, state.worldCurrencyConfig, {
        usePhysicalCoins: state.usePhysicalCoins !== false,
        syncOpts: { swadetoolsCurrencySync: true },
      });
      return;
    }

    if (hasNativeCurrencyChange && !state.isMultiCurrency) {
      const currencies = getActiveCurrenciesList(state.worldCurrencyConfig);
      const baseCurr = currencies[0];
      if (!baseCurr) return;
      const rawVal =
        actor.type === 'group'
          ? Number(actor.system?.currency ?? 0) || 0
          : Number(actor.system?.details?.currency ?? 0) || 0;
      await actor.update(
        {
          [`flags.${MODULE_ID}.coins`]: { [baseCurr.id]: Number(rawVal.toFixed(4)) },
        },
        { swadetoolsCurrencySync: true }
      );
    }
  }

  #injectItemSheetUI(item, root) {
    const state = this.#rulesBridge.getWorldRulesState();
    const flags = item.flags?.[MODULE_ID] || {};
    const isContainerType = CONTAINER_HOST_TYPES.has(item.type);
    const showContainerBox =
      isContainerType &&
      (state.houseRules.comfortableContainer || Boolean(flags.isContainer));
    const showParentContainerSelect =
      PHYSICAL_ITEM_TYPES.has(item.type) &&
      (state.houseRules.comfortableContainer || Boolean(flags.containerId)) &&
      Boolean(item.actor);
    const showAmmoSelect =
      state.houseRules.ammoDie &&
      ((item.type === 'weapon' && Number(item.system?.shots || 0) > 0) ||
        Boolean(item.system?.isAmmo));
    const showLinkedAmmoSelect =
      item.type === 'weapon' &&
      Boolean(item.actor) &&
      item.system?.reloadType !== 'pp' &&
      item.system?.reloadType !== 'self' &&
      (Number(item.system?.shots || 0) > 0 || Boolean(item.system?.ammo));

    if (!showContainerBox && !showParentContainerSelect && !showAmmoSelect && !showLinkedAmmoSelect) return;
    root.querySelector('.swadetools-item-rules-box')?.remove();

    const targetContainer =
      root.querySelector('section[data-tab="properties"]') ||
      root.querySelector('.tab[data-tab="properties"]') ||
      root.querySelector('.sheet-body') ||
      root.querySelector('.window-content');
    if (!targetContainer) return;

    const box = document.createElement('div');
    box.className = 'swadetools-item-rules-box';

    let html = '<h4><i class="fa-solid fa-house"></i> SwadeTools — Regras da Casa</h4>';

    if (showContainerBox) {
      html += `
        <div class="form-group">
          <label>É Recipiente?</label>
          <input type="checkbox" name="flags.${MODULE_ID}.isContainer" ${flags.isContainer ? 'checked' : ''} />
        </div>
        <div class="form-group">
          <label>Recipiente Confortável (-50% peso)</label>
          <input type="checkbox" name="flags.${MODULE_ID}.isComfortable" ${flags.isComfortable ? 'checked' : ''} />
        </div>
      `;
    }

    if (showParentContainerSelect) {
      const actorItems = getItemsArray(item.actor);
      const itemsById = new Map();
      for (const it of actorItems) {
        const id = it.id || it._id;
        if (id) itemsById.set(String(id), it);
        const inst = it.flags?.[MODULE_ID]?.instanceId;
        if (inst) itemsById.set(String(inst), it);
      }

      const info = resolveItemContainerInfo(item, itemsById, {
        comfortableRuleEnabled: Boolean(state.houseRules.comfortableContainer),
        isVehicle: item.actor?.type === 'vehicle',
      });

      const currentParent = String(flags.containerId || '');
      const containers = actorItems.filter(
        (c) => CONTAINER_HOST_TYPES.has(c.type) && c.id !== item.id && c.flags?.[MODULE_ID]?.isContainer
      );
      const opts = ['<option value="">— Nenhum —</option>']
        .concat(
          containers.map((c) => {
            const val = String(c.flags?.[MODULE_ID]?.instanceId || c.id);
            const selected = currentParent === val || currentParent === c.id ? 'selected' : '';
            const comfortLabel = c.flags?.[MODULE_ID]?.isComfortable ? ' (Confortável -50%)' : '';
            return `<option value="${c.id}" ${selected}>${c.name}${comfortLabel}</option>`;
          })
        )
        .join('');
      html += `
        <div class="form-group">
          <label>Armazenado em Recipiente</label>
          <select name="flags.${MODULE_ID}.containerId">${opts}</select>
        </div>
      `;

      if (info.depth > 0) {
        const comfortNotice = info.isComfortApplied
          ? `<span class="swadetools-rule-pill is-active"><i class="fa-solid fa-feather"></i> Regra Item Confortável ativa (-50% peso: ${info.totalRawWeight} → ${info.effectiveWeight})</span>`
          : info.insideComfortable
            ? '<span class="swadetools-rule-pill is-inactive">Recipiente confortável (regra desativada nas configurações do mundo)</span>'
            : '<span class="swadetools-rule-pill">Recipiente comum (peso integral)</span>';
        html += `<p class="notes swadetools-item-container-summary">↳ Dentro de: <strong>${info.chainPath}</strong><br>${comfortNotice}</p>`;
      }
    }

    if (showLinkedAmmoSelect) {
      const candidates = getActorAmmoCandidates(item.actor);
      const linked = findLinkedAmmoItem(item.actor, item);
      const linkedId = linked ? String(linked.id || linked._id || '') : '';
      const ammoOpts = ['<option value="">— Auto / Nenhuma —</option>']
        .concat(
          candidates.map((cand) => {
            const cid = String(cand.id || cand._id || '');
            const qty = cand.type === 'consumable'
              ? Number(cand.system?.charges?.default?.value ?? cand.system?.charges?.value ?? 0)
              : Number(cand.system?.quantity ?? 0);
            const sel = cid && cid === linkedId ? 'selected' : '';
            return `<option value="${this.#escapeHtml(cid)}" ${sel}>${this.#escapeHtml(cand.name)} (×${qty})</option>`;
          })
        )
        .join('');
      html += `
        <div class="form-group">
          <label>Munição Vinculada (Inventário)</label>
          <select class="swadetools-linked-ammo-select">${ammoOpts}</select>
        </div>
      `;
    }

    if (showAmmoSelect) {
      const currentDie = String(flags.ammoDie || 'd12');
      const opts = AMMO_DIE_STEPS.map(
        (step) => `<option value="${step}" ${step === currentDie ? 'selected' : ''}>${step}</option>`
      ).join('');
      html += `
        <div class="form-group">
          <label>Dado de Munição</label>
          <select name="flags.${MODULE_ID}.ammoDie">${opts}</select>
        </div>
      `;
    }

    box.innerHTML = html;
    box.querySelector('.swadetools-linked-ammo-select')?.addEventListener('change', (ev) => {
      const cid = String(ev.target.value || '');
      const selectedAmmo = cid ? item.actor?.items?.get?.(cid) : null;
      bindWeaponToAmmoItem(item, selectedAmmo).catch((err) => {
        console.error('SwadeTools | Falha ao vincular munição à arma:', err);
      });
    });
    targetContainer.appendChild(box);
  }

  #escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  #injectSanityAndWealthUI(actor, root, state) {
    if (!actor || (actor.type !== 'character' && actor.type !== 'npc')) return;
    const isEditable = Boolean(actor.isOwner || globalThis.game?.user?.isGM);
    const derivedTarget =
      root.querySelector('.attributes.derived .derived-list') ||
      root.querySelector('.attributes.secondary .attributes-list');
    if (!derivedTarget) return;
    const isNpc = actor.type === 'npc';

    if (state.houseRules?.sanitySystem) {
      const info = calculateSanityInfo(actor);
      const breakdown = [
        `Base: 2 + Espírito(d${info.spiritSides})/2 = ${info.base}`,
        info.corruptionPenalty ? `Corrupção: -${info.corruptionPenalty}` : '',
        info.occultAdvancePenalty ? `Ocultismo (avanços): -${info.occultAdvancePenalty}` : '',
        info.manualAdjustment ? `Ajuste: ${info.manualAdjustment > 0 ? '+' : ''}${info.manualAdjustment}` : '',
        info.hasWellGrounded ? 'Bem Resolvido (+2 p/ recuperar)' : '',
      ]
        .filter(Boolean)
        .join(' | ');

      const statEl = document.createElement('div');
      statEl.className = isNpc ? 'attribute flex2 swadetools-sanity-stat' : 'stat swadetools-sanity-stat';
      statEl.dataset.stat = 'sanity';
      statEl.title = breakdown;
      const labelEl = isNpc
        ? `<div class="attribute-label">Sanidade</div>`
        : `<span class="stat-label">Sanidade</span>`;
      const controlsHtml = `
        <div class="${isNpc ? '' : 'stat-value flexrow '}swadetools-sanity-controls">
          ${isEditable ? `<button type="button" class="swadetools-sanity-btn" data-swadetools-sanity-delta="-1" title="Reduzir Sanidade">−</button>` : ''}
          <span class="swadetools-sanity-value">${info.current}/${info.max}</span>
          ${isEditable ? `<button type="button" class="swadetools-sanity-btn" data-swadetools-sanity-delta="1" title="Recuperar Sanidade">+</button>` : ''}
          ${isEditable ? `<button type="button" class="swadetools-sanity-roll-btn" title="Rolar Sanidade / Medo (Espírito)"><i class="fa-solid fa-dice-d20"></i></button>` : ''}
        </div>
      `;
      statEl.innerHTML = `${labelEl}${controlsHtml}`;
      statEl.querySelectorAll('[data-swadetools-sanity-delta]').forEach((btn) => {
        btn.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const delta = Number(btn.dataset.swadetoolsSanityDelta) || 0;
          adjustActorSanity(actor, info.current + delta).catch((err) => {
            console.error('SwadeTools | Falha ao ajustar Sanidade:', err);
          });
        });
      });
      statEl.querySelector('.swadetools-sanity-roll-btn')?.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        rollActorSanityCheck(actor).catch((err) => {
          console.error('SwadeTools | Falha ao rolar Sanidade:', err);
        });
      });
      derivedTarget.appendChild(statEl);
    }

    if (state.houseRules?.wealthSystem || state.swadeRules?.wealthType === 'wealthDie') {
      const traits = calculateWealthTraits(actor);
      const dw = actor.system?.details?.wealth || {};
      const die = dw.die !== undefined && dw.die !== null ? Number(dw.die) : traits.baseSides;
      const mod = dw.modifier !== undefined && dw.modifier !== null ? Number(dw.modifier) : traits.rollBonus;
      const isBroke = !Number.isFinite(die) || die < 4;
      const modStr = mod > 0 ? `+${mod}` : mod < 0 ? `${mod}` : '';
      const displayWealth = isBroke ? 'Falência' : `d${die}${modStr}`;
      const wealthTitle = `Sistema de Riqueza (Base ${traits.baseDie}${traits.isVeryFamous ? ', +2 Muito Famoso' : traits.isFamous ? ', +1 Famoso' : ''})`;

      const wealthEl = document.createElement('div');
      wealthEl.className = isNpc ? 'attribute flex2 swadetools-sanity-stat swadetools-wealth-npc-box' : 'stat swadetools-sanity-stat';
      wealthEl.dataset.stat = 'wealth';
      wealthEl.title = wealthTitle;
      const labelEl = isNpc
        ? `<div class="attribute-label">Riqueza</div>`
        : `<span class="stat-label">Riqueza</span>`;
      wealthEl.innerHTML = `
        ${labelEl}
        <div class="${isNpc ? '' : 'stat-value flexrow '}swadetools-sanity-controls">
          ${isEditable ? `<button type="button" class="swadetools-sanity-btn" data-swadetools-wealth-step="-1" title="Reduzir Dado de Riqueza">−</button>` : ''}
          <span class="swadetools-sanity-value">${this.#escapeHtml(displayWealth)}</span>
          ${isEditable ? `<button type="button" class="swadetools-sanity-btn" data-swadetools-wealth-step="1" title="Aumentar Dado de Riqueza">+</button>` : ''}
          ${isEditable && !isBroke ? `<button type="button" class="swadetools-wealth-roll-btn" title="Rolar Dado de Riqueza (${this.#escapeHtml(displayWealth)})"><i class="fa-solid fa-coins"></i></button>` : ''}
        </div>
      `;
      wealthEl.querySelectorAll('[data-swadetools-wealth-step]').forEach((btn) => {
        btn.addEventListener('click', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          const step = Number(btn.dataset.swadetoolsWealthStep) || 0;
          const next = stepFoundryWealthData(actor.system?.details?.wealth, step, actor);
          actor
            .update({
              'system.details.wealth': { die: next.die, modifier: next.modifier, 'wild-die': next['wild-die'] },
              [`flags.${MODULE_ID}.wealthDie`]: next.wealthDieStr,
            })
            .catch((err) => console.error('SwadeTools | Falha ao ajustar Dado de Riqueza:', err));
        });
      });
      wealthEl.querySelector('.swadetools-wealth-roll-btn')?.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        if (typeof actor.rollWealthDie === 'function') {
          actor.rollWealthDie().catch((err) => console.error('SwadeTools | Falha ao rolar Riqueza:', err));
        }
      });
      derivedTarget.appendChild(wealthEl);
    }
  }

  #injectCurrencyUI(actor, root, state) {
    const sfcDisplays = Array.from(root.querySelectorAll('.sfc-currency-display'));
    const currencyAnchor =
      root.querySelector('.form-group.currency') ||
      root
        .querySelector(
          'input[name="system.details.currency"], input[name="system.currency"], input#currency'
        )
        ?.closest('.form-group') ||
      sfcDisplays[0] ||
      root.querySelector('.currency-section');

    // Remove duplicate/conflicting SFC containers when external sfc module runs
    for (const el of sfcDisplays) {
      if (el !== currencyAnchor) el.remove();
    }

    if (actor.type === 'vehicle') {
      sfcDisplays[0]?.remove();
      return;
    }

    const buildBankButton = () => {
      if (
        (actor.type !== 'character' && actor.type !== 'npc') ||
        !state.houseRules?.bankingSystem
      ) {
        return null;
      }
      const bankFlags = actor.flags?.[MODULE_ID]?.bankBalance || {};
      const totalBanked = Object.values(bankFlags).reduce(
        (sum, v) => sum + (Number(v) || 0),
        0
      );
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'swadetools-bank-btn';
      btn.innerHTML = `<i class="fa-solid fa-landmark"></i> Banco Virtual (${Number(totalBanked.toFixed(2))})`;
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.openBankDialog(actor);
      });
      return btn;
    };

    if (state.houseRules?.wealthSystem || state.swadeRules?.wealthType === 'wealthDie') {
      if (actor.type === 'character' || actor.type === 'npc') {
        const traits = calculateWealthTraits(actor);
        const notes = [];
        if (traits.baseDie !== 'd6') notes.push(`Base ${traits.baseDie}`);
        if (traits.isVeryFamous) notes.push('+2 Muito Famoso');
        else if (traits.isFamous) notes.push('+1 Famoso');
        if (currencyAnchor && notes.length && !currencyAnchor.querySelector('.swadetools-wealth-hint')) {
          const hint = document.createElement('span');
          hint.className = 'swadetools-wealth-hint';
          hint.textContent = `(${notes.join(' · ')})`;
          currencyAnchor.appendChild(hint);
        }
      }
      return;
    }

    if (!state.isMultiCurrency) {
      // Single-currency mode: keep SWADE's native field intact; only recover if external sfc replaced it
      if (!currencyAnchor) return;
      if (currencyAnchor.classList?.contains('sfc-currency-display')) {
        const panel = document.createElement('div');
        panel.className = 'swadetools-currency-panel is-single';
        const fieldName =
          actor.type === 'group' ? 'system.currency' : 'system.details.currency';
        const rawAmount =
          actor.type === 'group'
            ? Number(actor.system?.currency ?? 0) || 0
            : Number(actor.system?.details?.currency ?? 0) || 0;
        const currLabel = state.activeCurrencies?.[0]?.name || 'Dinheiro';
        const currSym = state.activeCurrencies?.[0]?.symbol || '$';
        panel.innerHTML = `
          <div class="swadetools-currency-header">
            <span class="swadetools-currency-title"><i class="fa-solid fa-coins"></i> ${this.#escapeHtml(currLabel)} (${this.#escapeHtml(currSym)})</span>
            <input type="number" min="0" step="any" class="swadetools-currency-single-input" value="${rawAmount}" aria-label="${this.#escapeHtml(currLabel)}">
          </div>
        `;
        const singleInput = panel.querySelector('.swadetools-currency-single-input');
        singleInput?.addEventListener('click', (ev) => ev.stopPropagation());
        singleInput?.addEventListener('change', async (ev) => {
          ev.stopPropagation();
          const val = Math.max(0, Number(ev.target.value) || 0);
          const baseId = state.activeCurrencies?.[0]?.id || 'money';
          await actor.update(
            {
              [fieldName]: val,
              [`flags.${MODULE_ID}.coins`]: { [baseId]: val },
            },
            { swadetoolsCurrencySync: true }
          );
        });
        const bankBtn = buildBankButton();
        if (bankBtn) panel.querySelector('.swadetools-currency-header')?.appendChild(bankBtn);
        currencyAnchor.replaceWith(panel);
      } else {
        const bankBtn = buildBankButton();
        if (bankBtn) currencyAnchor.appendChild(bankBtn);
      }
      return;
    }

    // Multi-currency native panel
    const currencies = state.activeCurrencies?.length
      ? state.activeCurrencies
      : getActiveCurrenciesList(state.worldCurrencyConfig);
    const coins = normalizeCoinMapToWorld(
      nativeActorCoinsToSwadeTools(actor, state.worldCurrencyConfig) || {},
      state.worldCurrencyConfig
    );
    const totalValue = computeTotalCurrencyValue(coins, state.worldCurrencyConfig);
    const totalWeight = computeTotalCoinsWeight(coins, state.worldCurrencyConfig);
    const usePhysical = state.usePhysicalCoins !== false;

    const panel = document.createElement('div');
    panel.className = 'swadetools-currency-panel';

    const titleText = actor.type === 'group' ? 'Tesouraria' : 'Moedas';
    const weightBadge =
      usePhysical && totalWeight > 0
        ? `<span class="swadetools-currency-weight" title="Peso total das moedas carregadas"><i class="fa-solid fa-weight-hanging"></i> ${totalWeight} kg</span>`
        : '';

    const chipsHtml = currencies
      .map((curr) => {
        const qty = Number(coins[curr.id] ?? 0) || 0;
        const tip = `${curr.name} (${curr.symbol}) · Valor: ${curr.value}${curr.weight ? ` · Peso: ${curr.weight} kg/un` : ''}`;
        return `
          <label class="swadetools-currency-chip" title="${this.#escapeHtml(tip)}">
            <img src="${this.#escapeHtml(curr.img)}" alt="${this.#escapeHtml(curr.symbol)}">
            <span class="swadetools-currency-symbol">${this.#escapeHtml(curr.symbol)}</span>
            <input type="number" min="0" step="any" class="swadetools-currency-chip-input" data-currency-id="${this.#escapeHtml(curr.id)}" value="${qty}">
          </label>
        `;
      })
      .join('');

    panel.innerHTML = `
      <div class="swadetools-currency-header">
        <div class="swadetools-currency-title-wrap">
          <span class="swadetools-currency-title"><i class="fa-solid fa-coins"></i> ${titleText}</span>
          <span class="swadetools-currency-total" title="Valor consolidado na moeda base">Total: ${totalValue}</span>
          ${weightBadge}
        </div>
        <div class="swadetools-currency-actions">
          <button type="button" class="swadetools-currency-manage-btn" title="Adicionar, remover, converter ou otimizar moedas">
            <i class="fa-solid fa-arrow-right-arrow-left"></i> Gerenciar / Câmbio
          </button>
        </div>
      </div>
      <div class="swadetools-currency-grid">${chipsHtml}</div>
    `;

    const actionsWrap = panel.querySelector('.swadetools-currency-actions');
    const manageBtn = panel.querySelector('.swadetools-currency-manage-btn');
    manageBtn?.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      this.openCurrencyManager(actor, 'manage');
    });

    const bankBtn = buildBankButton();
    if (bankBtn && actionsWrap) {
      actionsWrap.appendChild(bankBtn);
    }

    for (const input of panel.querySelectorAll('.swadetools-currency-chip-input')) {
      input.addEventListener('click', (ev) => ev.stopPropagation());
      input.addEventListener('change', async (ev) => {
        ev.stopPropagation();
        const nextCoins = {};
        for (const el of panel.querySelectorAll('.swadetools-currency-chip-input')) {
          const cid = el.dataset.currencyId;
          if (cid) nextCoins[cid] = Math.max(0, Number(el.value) || 0);
        }
        await applyCoinsUpdateToActor(actor, nextCoins, state.worldCurrencyConfig, {
          usePhysicalCoins: usePhysical,
          syncOpts: { swadetoolsCurrencySync: true },
        });
      });
    }

    if (currencyAnchor) {
      currencyAnchor.replaceWith(panel);
    } else {
      const invTarget =
        root.querySelector('section[data-tab="inventory"] .tab-body') ||
        root.querySelector('section[data-tab="inventory"]') ||
        root.querySelector('.inventory');
      invTarget?.prepend(panel);
    }
  }

  #wireInventoryDragAndDrop(actor, root) {
    root._swadetoolsActorRef = actor;
    if (root.dataset.swadetoolsDndBound === '1') return;
    root.dataset.swadetoolsDndBound = '1';

    const clearHover = () => {
      root
        .querySelectorAll('.swadetools-drop-hover-container, .swadetools-drop-hover-companion')
        .forEach((el) => el.classList.remove('swadetools-drop-hover-container', 'swadetools-drop-hover-companion'));
    };

    const findDropZone = (target, currentActor) => {
      if (!(target instanceof globalThis.Element)) return null;
      const compBadge = target.closest('.swadetools-mount-badge[data-swadetools-open-actor]');
      if (compBadge) {
        return {
          kind: 'companion',
          el: compBadge,
          targetActorId: String(compBadge.dataset.swadetoolsOpenActor || ''),
        };
      }
      const row = target.closest('li[data-item-id], [data-item-id]');
      if (row?.dataset?.itemId) {
        const hoveredItem = currentActor?.items?.get?.(row.dataset.itemId);
        if (hoveredItem && isItemContainerHost(hoveredItem)) {
          return {
            kind: 'container',
            el: row,
            containerId: String(hoveredItem.id || hoveredItem._id || row.dataset.itemId),
          };
        }
        if (hoveredItem) {
          const cid = hoveredItem.flags?.[MODULE_ID]?.containerId
            ? String(hoveredItem.flags[MODULE_ID].containerId)
            : null;
          return { kind: 'item-row', el: row, itemId: String(hoveredItem.id), rowContainerId: cid };
        }
      }
      if (target.closest('.inventory, section[data-tab="inventory"], ul.item-list, .quickaccess-list')) {
        return { kind: 'list-root', el: target };
      }
      return null;
    };

    root.addEventListener(
      'dragover',
      (ev) => {
        const types = ev.dataTransfer?.types ? Array.from(ev.dataTransfer.types) : [];
        if (types.length && !types.includes('text/plain')) return;
        const currentActor = root._swadetoolsActorRef || actor;
        const zone = findDropZone(ev.target, currentActor);
        clearHover();
        if (zone?.kind === 'companion') {
          ev.preventDefault();
          if (ev.dataTransfer) ev.dataTransfer.dropEffect = ev.ctrlKey ? 'copy' : 'move';
          zone.el.classList.add('swadetools-drop-hover-companion');
        } else if (zone?.kind === 'container') {
          zone.el.classList.add('swadetools-drop-hover-container');
        }
      },
      true
    );

    root.addEventListener(
      'dragleave',
      (ev) => {
        if (ev.relatedTarget && root.contains(ev.relatedTarget)) return;
        clearHover();
      },
      true
    );

    root.addEventListener('dragend', clearHover, true);

    root.addEventListener(
      'drop',
      (ev) => {
        const currentActor = root._swadetoolsActorRef || actor;
        const zone = findDropZone(ev.target, currentActor);
        clearHover();

        const payload = parseDragDropItemPayload(ev.dataTransfer);
        if (!payload) {
          this.#pendingDropContext = null;
          return;
        }

        const copyOnly = Boolean(ev.ctrlKey);
        const srcItem = payload.uuid ? globalThis.fromUuidSync?.(payload.uuid) : null;
        const srcActor = srcItem?.parent?.documentName === 'Actor' ? srcItem.parent : null;

        if (zone?.kind === 'companion') {
          ev.preventDefault();
          ev.stopPropagation();
          const compActor = globalThis.game?.actors?.get?.(zone.targetActorId);
          if (!compActor) return;
          if (srcItem) {
            moveItemsBetweenActors(srcActor, srcItem, compActor, {
              targetContainerId: null,
              copyOnly,
              rulesBridge: this.#rulesBridge,
            }).catch((err) => console.error('SwadeTools | Falha ao mover item para montaria/veículo:', err));
          } else {
            resolveDroppedItemDocument(payload)
              .then((doc) =>
                doc
                  ? moveItemsBetweenActors(null, doc, compActor, {
                      targetContainerId: null,
                      copyOnly: true,
                      rulesBridge: this.#rulesBridge,
                    })
                  : null
              )
              .catch((err) => console.error('SwadeTools | Falha ao soltar item em montaria/veículo:', err));
          }
          return;
        }

        const desiredContainerId =
          zone?.kind === 'container'
            ? zone.containerId
            : zone?.kind === 'item-row'
              ? zone.rowContainerId
              : null;

        if (srcItem && srcActor && srcActor.uuid === currentActor.uuid && !copyOnly) {
          const currentContainerId = srcItem.flags?.[MODULE_ID]?.containerId
            ? String(srcItem.flags[MODULE_ID].containerId)
            : null;
          const canMoveInSameActor =
            (zone?.kind === 'container' && desiredContainerId && desiredContainerId !== srcItem.id) ||
            (currentContainerId && (zone?.kind === 'list-root' || zone?.kind === 'item-row'));
          if (canMoveInSameActor && desiredContainerId !== currentContainerId) {
            ev.preventDefault();
            ev.stopPropagation();
            moveItemWithinActorContainer(currentActor, srcItem, desiredContainerId || null).catch((err) => {
              console.error('SwadeTools | Falha ao mover item no inventário:', err);
            });
            return;
          }
        }

        this.#pendingDropContext = {
          targetActorId: currentActor.id,
          targetContainerId: zone?.kind === 'container' ? zone.containerId : null,
          hadExplicitZone: zone?.kind === 'container' || zone?.kind === 'list-root',
          copyOnly,
          ts: Date.now(),
        };
      },
      true
    );
  }

  #injectActorSheetUI(actor, root) {
    if (
      actor.type !== 'character' &&
      actor.type !== 'npc' &&
      actor.type !== 'vehicle' &&
      actor.type !== 'group'
    ) {
      return;
    }
    const state = this.#rulesBridge.getWorldRulesState();

    // Clean stale injections on partial AppV2 re-renders
    root
      .querySelectorAll(
        '.swadetools-item-submeta, .swadetools-comfort-badge, .swadetools-container-badge, .swadetools-mount-badge, .swadetools-weight-adjusted, .swadetools-enc-savings, .swadetools-currency-panel, .swadetools-bank-btn, .swadetools-coin-item-badge, .swadetools-sanity-stat, .swadetools-wealth-hint, .swadetools-wealth-npc-box'
      )
      .forEach((el) => el.remove());
    root.querySelectorAll('.swadetools-nested-row, .swadetools-nested-comfortable, .swadetools-has-submeta').forEach((el) => {
      el.classList.remove('swadetools-nested-row', 'swadetools-nested-comfortable', 'swadetools-has-submeta');
      el.style.removeProperty('--st-depth');
    });

    // Wire atomic drag & drop on inventory rows and companion badges
    this.#wireInventoryDragAndDrop(actor, root);

    // 1. Native currency panel (multi mode) or Virtual Bank button (single mode)
    this.#injectCurrencyUI(actor, root, state);

    // 1b. Sanity derived stat tracker & NPC Wealth Die fallback controls
    this.#injectSanityAndWealthUI(actor, root, state);

    // 2. Container hierarchy tree, comfortable weight discount banners, and linked Mount/Vehicle sheet shortcuts
    const ownerRemoteId = actor.flags?.[MODULE_ID]?.actorId ? String(actor.flags[MODULE_ID].actorId) : '';
    const isVehicleActor = actor.type === 'vehicle';
    const comfortActive = Boolean(state.houseRules.comfortableContainer);
    const itemsList = getItemsArray(actor);
    const itemsMap = new Map();
    for (const it of itemsList) {
      const id = it.id || it._id;
      if (id) itemsMap.set(String(id), it);
      const inst = it.flags?.[MODULE_ID]?.instanceId;
      if (inst) itemsMap.set(String(inst), it);
    }

    const containerStats = new Map();
    const resolvedByItemId = new Map();
    for (const it of itemsList) {
      const info = resolveItemContainerInfo(it, itemsMap, {
        comfortableRuleEnabled: comfortActive,
        isVehicle: isVehicleActor,
      });
      const itemId = String(it.id || it._id || '');
      if (itemId) resolvedByItemId.set(itemId, info);
      if (info.directParent) {
        const pid = String(info.directParent.id || info.directParent._id || '');
        if (pid) {
          const prev = containerStats.get(pid) || { count: 0, savings: 0 };
          prev.count += 1;
          if (info.isComfortApplied) {
            prev.savings = Number((prev.savings + (info.totalRawWeight - info.effectiveWeight)).toFixed(3));
          }
          containerStats.set(pid, prev);
        }
      }
    }

    // Reorder <li> elements inside each inventory list so contained items nest directly beneath their container
    for (const listEl of root.querySelectorAll('.inventory ul, .quickaccess-list ol, ul.item-list')) {
      const directRows = Array.from(listEl.children).filter((el) => el.matches?.('li[data-item-id]'));
      if (directRows.length < 2) continue;
      const rowById = new Map(directRows.map((li) => [String(li.dataset.itemId), li]));
      const childrenByParent = new Map();
      const topRows = [];

      for (const li of directRows) {
        const item = actor.items?.get?.(li.dataset.itemId);
        const info = item ? resolvedByItemId.get(String(item.id)) : null;
        const pid = info?.directParent ? String(info.directParent.id || info.directParent._id || '') : '';
        if (pid && pid !== String(li.dataset.itemId) && rowById.has(pid)) {
          if (!childrenByParent.has(pid)) childrenByParent.set(pid, []);
          childrenByParent.get(pid).push(li);
        } else {
          topRows.push(li);
        }
      }

      if (childrenByParent.size > 0) {
        const appendSubtree = (li, depth) => {
          const rowId = String(li.dataset.itemId);
          li.classList.toggle('swadetools-nested-row', depth > 0);
          li.style.setProperty('--st-depth', String(Math.min(depth, 4)));
          const info = resolvedByItemId.get(rowId);
          li.classList.toggle('swadetools-nested-comfortable', Boolean(depth > 0 && info?.isComfortApplied));
          listEl.appendChild(li);
          const kids = childrenByParent.get(rowId) || [];
          for (const kid of kids) appendSubtree(kid, depth + 1);
        };
        for (const top of topRows) appendSubtree(top, 0);
      }
    }

    for (const row of root.querySelectorAll('[data-item-id]')) {
      const item = actor.items?.get?.(row.dataset.itemId);
      if (!item) continue;
      const flags = item.flags?.[MODULE_ID] || {};
      const info = resolvedByItemId.get(String(item.id));
      const cStats = containerStats.get(String(item.id));

      // Clear previous row styling on partial renders
      row.classList.remove('swadetools-has-submeta');

      const subParts = [];

      if (flags.isCurrencyItem) {
        const wUnit = Number(item.system?.weight || 0);
        const wInfo = wUnit > 0 ? ` (${wUnit} kg/un)` : '';
        subParts.push(
          `<span class="swadetools-coin-item-badge"><i class="fa-solid fa-coins"></i> Moeda física${wInfo}</span>`
        );
      }

      if (item.type === 'weapon' && (Number(item.system?.shots || 0) > 0 || Boolean(item.system?.ammo)) && item.system?.reloadType !== 'pp') {
        const ammoSummary = formatWeaponAmmoSummary(actor, item);
        if (ammoSummary) {
          subParts.push(
            `<span class="swadetools-ammo-link-badge" title="Munição vinculada / carregador"><i class="fa-solid fa-bullseye"></i> ${this.#escapeHtml(ammoSummary)}</span>`
          );
        }
      }

      if (info && info.depth > 0) {
        const weightDiffHtml =
          info.isComfortApplied && info.totalRawWeight > 0
            ? `: ${info.totalRawWeight} → ${info.effectiveWeight}`
            : '';
        const ruleTag = info.isComfortApplied
          ? `<span class="swadetools-rule-pill is-active"><i class="fa-solid fa-feather"></i> Item Confortável (-50% peso${weightDiffHtml})</span>`
          : info.insideComfortable && !comfortActive
            ? '<span class="swadetools-rule-pill is-inactive">(Recipiente confortável — regra desativada)</span>'
            : info.storedBlocked
              ? '<span class="swadetools-rule-pill is-inactive">(Guardado: 0 peso)</span>'
              : '';
        subParts.push(
          `<span class="swadetools-nest-label">↳ Dentro de: <strong>${this.#escapeHtml(info.chainPath)}</strong></span>` +
            `<button type="button" class="swadetools-extract-container-btn" data-swadetools-extract-item="${this.#escapeHtml(item.id)}" title="Retirar item de dentro do recipiente">` +
            `<i class="fa-solid fa-arrow-up-from-bracket"></i> Retirar</button>${ruleTag}`
        );

        // Update visible weight column to reflect effective halved weight
        if (info.isComfortApplied && info.totalRawWeight > 0) {
          const weightCell = row.querySelector('.weight');
          if (weightCell) {
            const effBadge = document.createElement('span');
            effBadge.className = 'swadetools-weight-adjusted';
            effBadge.title = `Peso original: ${info.totalRawWeight} — Reduzido pela metade (-50%) em recipiente confortável`;
            effBadge.textContent = `→${info.effectiveWeight}`;
            weightCell.appendChild(effBadge);
          }
        }
      }

      if (flags.isContainer) {
        const countTxt = cStats?.count ? `${cStats.count} item(ns)` : 'vazio';
        if (flags.isComfortable) {
          const savTxt = comfortActive && cStats?.savings > 0 ? ` • economia -${cStats.savings}` : '';
          const stateTxt = comfortActive ? '-50% peso' : 'regra desativada';
          subParts.push(
            `<span class="swadetools-container-summary is-comfortable"><i class="fa-solid fa-box-open"></i> <strong>Recipiente Confortável</strong> (${stateTxt} • ${countTxt}${savTxt})</span>`
          );
        } else {
          subParts.push(
            `<span class="swadetools-container-summary"><i class="fa-solid fa-box-open"></i> Recipiente (${countTxt})</span>`
          );
        }
      }

      let linkedActorForMount = null;
      if (flags.isMount || flags.isVehicle) {
        const itemRefs = [flags.instanceId, flags.swadetoolsItemId, flags.sourceId].filter(Boolean).map(String);
        linkedActorForMount =
          ownerRemoteId && globalThis.game?.actors
            ? Array.from(globalThis.game.actors).find((a) => {
                if (String(a.flags?.[MODULE_ID]?.companionOfActorId || '') !== ownerRemoteId) return false;
                const li = String(a.flags?.[MODULE_ID]?.linkedItemId || '');
                if (li && itemRefs.includes(li)) return true;
                return normalizeLookupKey(a.name) === normalizeLookupKey(item.name);
              })
            : null;
        if (linkedActorForMount) {
          const carriedOnCompanion = getItemsArray(linkedActorForMount).filter(
            (ci) => PHYSICAL_ITEM_TYPES.has(ci.type) && !ci.flags?.[MODULE_ID]?.isCompanionInnate
          ).length;
          const iconCls = flags.isVehicle ? 'fa-caravan' : 'fa-horse';
          subParts.push(
            `<button type="button" class="swadetools-mount-badge" data-swadetools-open-actor="${linkedActorForMount.id}" title="Abrir ficha de ${linkedActorForMount.name}"><i class="fa-solid ${iconCls}"></i> Ficha: ${linkedActorForMount.name} (${carriedOnCompanion} itens)</button>`
          );
        }
      }

      if (subParts.length && row.tagName === 'LI') {
        const bar = document.createElement('div');
        bar.className = 'swadetools-item-submeta';
        bar.innerHTML = subParts.join(' ');
        bar.querySelectorAll('[data-swadetools-open-actor]').forEach((btn) => {
          btn.addEventListener('click', (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            const targetActor = globalThis.game?.actors?.get?.(btn.dataset.swadetoolsOpenActor);
            targetActor?.sheet?.render?.(true);
          });
        });
        bar.querySelectorAll('[data-swadetools-extract-item]').forEach((btn) => {
          btn.addEventListener('click', (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            const targetItem = actor.items?.get?.(btn.dataset.swadetoolsExtractItem);
            if (!targetItem) return;
            moveItemWithinActorContainer(actor, targetItem, null).catch((err) => {
              console.error('SwadeTools | Falha ao retirar item do recipiente:', err);
            });
          });
        });

        const npcHeader = row.querySelector(':scope > header.card-header');
        if (npcHeader) {
          npcHeader.insertAdjacentElement('afterend', bar);
        } else {
          row.appendChild(bar);
        }
        row.classList.add('swadetools-has-submeta');
      }
    }

    if (comfortActive) {
      const savings = Number(
        actor.system?.details?.encumbrance?._swadetoolsSavings ??
        actor.system?.cargo?._swadetoolsSavings ??
        0
      );
      if (savings > 0 && !root.querySelector('.swadetools-enc-savings')) {
        const encEl = root.querySelector('.encumbrance, .carry-weight, .cargo-weight, [data-tooltip*="Encumbrance"]');
        if (encEl) {
          const note = document.createElement('span');
          note.className = 'swadetools-enc-savings';
          note.textContent = ` (-${savings} conf.)`;
          encEl.appendChild(note);
        }
      }
    }

    // 3. Ammo Die badge/selector on ranged weapons or ammo items
    if (state.houseRules.ammoDie) {
      for (const row of root.querySelectorAll('[data-item-id]')) {
        const item = actor.items?.get?.(row.dataset.itemId);
        if (!item) continue;
        const isAmmoTracked = (item.type === 'weapon' && Number(item.system?.shots || 0) > 0) || Boolean(item.system?.isAmmo);
        if (!isAmmoTracked || row.querySelector('.swadetools-ammo-die-select')) continue;

        const nameTarget = row.querySelector('.item-name, .name-link, .item-title');
        if (!nameTarget) continue;

        const currentDie = String(item.flags?.[MODULE_ID]?.ammoDie || 'd12');
        const sel = document.createElement('select');
        sel.className = 'swadetools-ammo-die-select';
        sel.title = 'Dado de Munição (SWADEtools)';
        for (const step of AMMO_DIE_STEPS) {
          const opt = document.createElement('option');
          opt.value = step;
          opt.textContent = step;
          if (step === currentDie) opt.selected = true;
          sel.appendChild(opt);
        }
        sel.addEventListener('click', (ev) => ev.stopPropagation());
        sel.addEventListener('change', async (ev) => {
          ev.stopPropagation();
          await item.update({ [`flags.${MODULE_ID}.ammoDie`]: ev.target.value });
        });
        nameTarget.appendChild(sel);
      }
    }
  }
}
