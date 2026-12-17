import { EQUIP_STATE, MODULE_ID } from '../constants.mjs';
import { randomId } from '../converters/utils.mjs';
import { applyCoinsUpdateToActor, isCurrencyPhysicalItem, normalizeCoinMapToWorld } from './currency-engine.mjs';

export const PHYSICAL_ITEM_TYPES = new Set(['weapon', 'armor', 'shield', 'gear', 'consumable']);
export const CONTAINER_HOST_TYPES = new Set(['gear', 'consumable']);

const CONTAINER_NAME_HINT_RE =
  /\b(mochila|alforge|alforje|algibeira|bolsa|saco|sacola|ba[uú]|arca|cofre|caixa|mala|estojo|cinto|cartucheira|aljava|pochete|backpack|pack|pouch|bag|sack|chest|saddlebag|quiver|case|satchel)\b/i;

function getItemsArray(actor) {
  if (!actor?.items) return [];
  if (Array.isArray(actor.items)) return actor.items;
  if (Array.isArray(actor.items.contents)) return actor.items.contents;
  return Array.from(actor.items);
}

function getDocId(doc) {
  return doc?.id || doc?._id ? String(doc.id || doc._id) : '';
}

function clonePlain(obj) {
  if (globalThis.foundry?.utils?.deepClone) {
    return globalThis.foundry.utils.deepClone(obj);
  }
  return JSON.parse(JSON.stringify(obj));
}

export function isItemContainerHost(item) {
  if (!item || !CONTAINER_HOST_TYPES.has(item.type)) return false;
  if (isCurrencyPhysicalItem(item)) return false;
  const sw = item.flags?.[MODULE_ID] || {};
  if (sw.isContainer === false) return false;
  if (sw.isContainer === true) return true;
  return CONTAINER_NAME_HINT_RE.test(String(item.name || ''));
}

export function wouldCreateContainerCycle(actorOrItems, movingItemId, targetContainerId) {
  const srcId = String(movingItemId || '');
  const dstId = String(targetContainerId || '');
  if (!srcId || !dstId) return false;
  if (srcId === dstId) return true;

  const list = Array.isArray(actorOrItems)
    ? actorOrItems
    : actorOrItems?.items
      ? getItemsArray(actorOrItems)
      : Array.from(actorOrItems || []);

  const byId = new Map();
  for (const it of list) {
    const id = getDocId(it);
    if (id) byId.set(id, it);
  }

  let cursor = dstId;
  const visited = new Set();
  while (cursor && !visited.has(cursor) && visited.size < 16) {
    if (cursor === srcId) return true;
    visited.add(cursor);
    const cur = byId.get(cursor);
    if (!cur) break;
    cursor = cur.flags?.[MODULE_ID]?.containerId ? String(cur.flags[MODULE_ID].containerId) : '';
  }
  return false;
}

export function collectContainerSubtree(actor, rootItemOrId) {
  const items = getItemsArray(actor);
  const byId = new Map(items.map((it) => [getDocId(it), it]));
  const rootId = typeof rootItemOrId === 'object' ? getDocId(rootItemOrId) : String(rootItemOrId || '');
  const root = byId.get(rootId);
  if (!root) return [];

  const childrenByParent = new Map();
  for (const it of items) {
    const pid = it.flags?.[MODULE_ID]?.containerId ? String(it.flags[MODULE_ID].containerId) : '';
    if (!pid) continue;
    if (!childrenByParent.has(pid)) childrenByParent.set(pid, []);
    childrenByParent.get(pid).push(it);
  }

  const collected = [];
  const seen = new Set();
  const walk = (node, depth) => {
    const nid = getDocId(node);
    if (!nid || seen.has(nid) || depth > 12) return;
    seen.add(nid);
    collected.push(node);
    for (const child of childrenByParent.get(nid) || []) {
      walk(child, depth + 1);
    }
  };
  walk(root, 0);
  return collected;
}

export function parseDragDropItemPayload(dataTransfer) {
  if (!dataTransfer) return null;
  let rawText = '';
  try {
    rawText = dataTransfer.getData('text/plain') || '';
  } catch {
    return null;
  }
  if (!rawText || rawText[0] !== '{') return null;
  try {
    const parsed = JSON.parse(rawText);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

export async function resolveDroppedItemDocument(dropData, { resolveUuid = null } = {}) {
  if (!dropData || dropData.type !== 'Item') return null;
  const uuidFn = resolveUuid || globalThis.fromUuidSync || globalThis.fromUuid;
  if (dropData.uuid && typeof uuidFn === 'function') {
    try {
      const resolved = await uuidFn(dropData.uuid);
      if (resolved) return resolved;
    } catch {}
  }
  const ItemCls = globalThis.Item?.implementation || globalThis.Item;
  if (typeof ItemCls?.fromDropData === 'function') {
    try {
      return await ItemCls.fromDropData(dropData);
    } catch {}
  }
  return null;
}

export async function moveItemWithinActorContainer(
  actor,
  item,
  targetContainerId = null,
  { notifier = globalThis.ui?.notifications } = {}
) {
  if (!actor || !item || !PHYSICAL_ITEM_TYPES.has(item.type)) {
    return { moved: false, reason: 'invalid-item' };
  }

  const itemId = getDocId(item);
  const currentContainerId = item.flags?.[MODULE_ID]?.containerId
    ? String(item.flags[MODULE_ID].containerId)
    : null;
  const nextContainerId = targetContainerId ? String(targetContainerId) : null;

  if (currentContainerId === nextContainerId) {
    return { moved: false, reason: 'same-container' };
  }

  const items = getItemsArray(actor);
  if (nextContainerId) {
    if (wouldCreateContainerCycle(items, itemId, nextContainerId)) {
      notifier?.warn?.('Não é possível mover um recipiente para dentro dele mesmo.');
      return { moved: false, reason: 'cycle-blocked' };
    }
    const targetContainer = items.find((i) => getDocId(i) === nextContainerId);
    if (!targetContainer || !isItemContainerHost(targetContainer)) {
      return { moved: false, reason: 'invalid-container' };
    }

    const patch = {
      [`flags.${MODULE_ID}.containerId`]: nextContainerId,
    };
    const isVehicle = actor.type === 'vehicle';
    const parentStatus = Number(targetContainer.system?.equipStatus ?? EQUIP_STATE.CARRIED);
    const currentStatus = Number(item.system?.equipStatus ?? EQUIP_STATE.CARRIED);
    if (!isVehicle && parentStatus === EQUIP_STATE.STORED) {
      patch['system.equipStatus'] = EQUIP_STATE.STORED;
    } else if (!isVehicle && currentStatus === EQUIP_STATE.STORED) {
      patch['system.equipStatus'] = EQUIP_STATE.CARRIED;
    }

    if (!targetContainer.flags?.[MODULE_ID]?.isContainer && typeof targetContainer.update === 'function') {
      await targetContainer.update({ [`flags.${MODULE_ID}.isContainer`]: true }, { swadetoolsDndTransfer: true });
    }
    await item.update(patch, { swadetoolsDndTransfer: true });
    return { moved: true, containerId: nextContainerId };
  }

  const removePatch = {
    [`flags.${MODULE_ID}.-=containerId`]: null,
  };
  await item.update(removePatch, { swadetoolsDndTransfer: true });
  return { moved: true, containerId: null };
}

export function buildTransferredItemDocs(subtreeItems, targetContainerId = null, { isTargetVehicle = false } = {}) {
  if (!Array.isArray(subtreeItems) || subtreeItems.length === 0) return [];
  const rootOldId = getDocId(subtreeItems[0]);
  const idMap = new Map();

  for (const it of subtreeItems) {
    const oldId = getDocId(it);
    if (oldId) idMap.set(oldId, randomId());
  }

  return subtreeItems.map((it, idx) => {
    const raw = typeof it.toObject === 'function' ? it.toObject() : clonePlain(it);
    const oldId = getDocId(it);
    const newId = idMap.get(oldId) || randomId();
    raw._id = newId;
    raw.flags = raw.flags || {};
    raw.flags[MODULE_ID] = { ...(raw.flags[MODULE_ID] || {}) };
    delete raw.flags[MODULE_ID].mountId;
    delete raw.flags[MODULE_ID].vehicleId;

    if (idx === 0 || oldId === rootOldId) {
      if (targetContainerId) {
        raw.flags[MODULE_ID].containerId = String(targetContainerId);
      } else {
        delete raw.flags[MODULE_ID].containerId;
      }
    } else {
      const oldParent = raw.flags[MODULE_ID].containerId ? String(raw.flags[MODULE_ID].containerId) : '';
      if (oldParent && idMap.has(oldParent)) {
        raw.flags[MODULE_ID].containerId = idMap.get(oldParent);
      }
    }

    // Items transferred to another actor default to CARRIED unless stored inside a stored container
    if (idx === 0 && raw.system && !isTargetVehicle && Number(raw.system.equipStatus ?? 1) > EQUIP_STATE.CARRIED) {
      raw.system.equipStatus = EQUIP_STATE.CARRIED;
    }
    return raw;
  });
}

async function syncCoinsForActorFromCurrencyItems(actor, worldCurrencyConfig, options = {}) {
  if (!actor || actor.type === 'vehicle') return;
  const items = getItemsArray(actor);
  const currentCoins = actor.flags?.[MODULE_ID]?.coins || {};
  const nextCoins = { ...currentCoins };
  const byCurr = new Map();

  for (const it of items) {
    const sw = it.flags?.[MODULE_ID];
    if (!sw?.isCurrencyItem || !sw.currencyId) continue;
    const cid = String(sw.currencyId);
    byCurr.set(cid, (byCurr.get(cid) || 0) + Math.max(0, Number(it.system?.quantity ?? 0) || 0));
  }
  for (const cid of Object.keys(nextCoins)) {
    nextCoins[cid] = byCurr.get(cid) ?? 0;
  }
  for (const [cid, qty] of byCurr.entries()) {
    nextCoins[cid] = qty;
  }

  const normalized = normalizeCoinMapToWorld(nextCoins, worldCurrencyConfig);
  await applyCoinsUpdateToActor(actor, normalized, worldCurrencyConfig, {
    usePhysicalCoins: options.usePhysicalCoins !== false,
    syncOpts: { swadetoolsCurrencySync: true },
  });
}

export async function moveItemsBetweenActors(
  sourceActor,
  rootItem,
  targetActor,
  {
    targetContainerId = null,
    copyOnly = false,
    rulesBridge = null,
    notifier = globalThis.ui?.notifications,
  } = {}
) {
  if (!rootItem || !targetActor) {
    return { moved: false, reason: 'missing-actor-or-item' };
  }

  if (sourceActor && getDocId(sourceActor) === getDocId(targetActor)) {
    return moveItemWithinActorContainer(targetActor, rootItem, targetContainerId, { notifier });
  }

  if (!PHYSICAL_ITEM_TYPES.has(rootItem.type)) {
    return { moved: false, reason: 'non-physical-item' };
  }

  const targetItems = getItemsArray(targetActor);
  let resolvedContainerId = targetContainerId ? String(targetContainerId) : null;
  let targetContainerDoc = null;
  if (resolvedContainerId) {
    targetContainerDoc = targetItems.find((i) => getDocId(i) === resolvedContainerId) || null;
    if (!targetContainerDoc || !isItemContainerHost(targetContainerDoc)) {
      resolvedContainerId = null;
    }
  }

  const rootItemId = getDocId(rootItem);
  const subtree = sourceActor ? collectContainerSubtree(sourceActor, rootItemId) : [rootItem];
  const docsToCreate = buildTransferredItemDocs(subtree.length ? subtree : [rootItem], resolvedContainerId, {
    isTargetVehicle: targetActor.type === 'vehicle',
  });

  if (targetContainerDoc && targetActor.type !== 'vehicle') {
    const parentStatus = Number(targetContainerDoc.system?.equipStatus ?? EQUIP_STATE.CARRIED);
    if (parentStatus === EQUIP_STATE.STORED) {
      for (const doc of docsToCreate) {
        if (doc.system) doc.system.equipStatus = EQUIP_STATE.STORED;
      }
    }
    if (!targetContainerDoc.flags?.[MODULE_ID]?.isContainer && typeof targetContainerDoc.update === 'function') {
      await targetContainerDoc.update({ [`flags.${MODULE_ID}.isContainer`]: true }, { swadetoolsDndTransfer: true });
    }
  }

  const created = await targetActor.createEmbeddedDocuments('Item', docsToCreate, {
    swadetoolsDndTransfer: true,
    keepId: true,
  });

  if (!created || (Array.isArray(created) && created.length === 0)) {
    return { moved: false, reason: 'create-failed' };
  }

  let deletedIds = [];
  if (!copyOnly && sourceActor && !sourceActor.pack && sourceActor.isOwner !== false) {
    deletedIds = subtree.map((it) => getDocId(it)).filter(Boolean);
    if (deletedIds.length && typeof sourceActor.deleteEmbeddedDocuments === 'function') {
      await sourceActor.deleteEmbeddedDocuments('Item', deletedIds, { swadetoolsDndTransfer: true });
    }
  }

  // Re-sync physical currency counters if moved item(s) are currency gear
  const movedCurrency = docsToCreate.some((d) => Boolean(d.flags?.[MODULE_ID]?.isCurrencyItem));
  if (movedCurrency) {
    const worldCfg = rulesBridge?.getWorldRulesState?.()?.worldCurrencyConfig || null;
    const usePhysical = rulesBridge?.getWorldRulesState?.()?.usePhysicalCoins !== false;
    await syncCoinsForActorFromCurrencyItems(targetActor, worldCfg, { usePhysicalCoins: usePhysical });
    if (sourceActor && deletedIds.length) {
      await syncCoinsForActorFromCurrencyItems(sourceActor, worldCfg, { usePhysicalCoins: usePhysical });
    }
  }

  return {
    moved: true,
    copied: Boolean(copyOnly || !sourceActor),
    movedCount: created.length,
    createdIds: created.map((c) => getDocId(c)).filter(Boolean),
    deletedIds,
    targetContainerId: resolvedContainerId,
  };
}
