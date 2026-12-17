import { isCampaignMaster, isCreatorOfResource } from '../api/swadetools-client.mjs';
import { convertToSwadeActor } from '../converters/actor-converter.mjs';
import { ItemHydrator, normalizeLookupKey } from '../converters/item-hydrator.mjs';
import { computeActorSyncHash, convertFoundryActorToSwadeTools } from '../converters/reverse-actor-converter.mjs';
import {
  isUnskilledSkillName,
  mergeNonDestructiveEffects,
  mergeNonDestructiveItemFlags,
  reconcileManagedActiveEffects,
} from '../converters/utils.mjs';

const DEFAULT_DEBOUNCE_MS = 800;

export function shouldSyncFoundryActor(actor) {
  if (!actor || typeof actor !== 'object') return false;
  if (actor.pack || actor.isToken) return false;
  if (actor.type !== 'character' && actor.type !== 'npc') return false;
  const swFlags = actor.flags?.swadetools;
  return Boolean(swFlags?.syncEnabled === true && swFlags?.actorId);
}

function getCollectionItems(collection) {
  if (!collection) return [];
  if (Array.isArray(collection)) return collection;
  if (Array.isArray(collection.contents)) return collection.contents;
  if (typeof collection[Symbol.iterator] === 'function') return Array.from(collection);
  return [];
}

function defaultLoadSocketIoScript(baseUrl) {
  if (typeof globalThis.io === 'function') {
    return Promise.resolve(globalThis.io);
  }
  if (typeof document === 'undefined') {
    return Promise.reject(new Error('Socket.IO indisponível neste ambiente.'));
  }

  const normalizedBase = String(baseUrl || '').replace(/\/+$/, '');
  const src = `${normalizedBase}/socket.io/socket.io.js`;
  const existing = document.querySelector(`script[data-swadetools-io="true"]`);
  if (existing && existing.getAttribute('src') === src && typeof globalThis.io === 'function') {
    return Promise.resolve(globalThis.io);
  }

  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.dataset.swadetoolsIo = 'true';
    script.onload = () => {
      if (typeof globalThis.io === 'function') resolve(globalThis.io);
      else reject(new Error('Cliente Socket.IO não inicializado após carregar script.'));
    };
    script.onerror = () => reject(new Error(`Falha ao carregar Socket.IO de ${src}`));
    document.head.appendChild(script);
  });
}

export function matchExistingItem(targetDoc, candidates, usedIds) {
  const targetFlags = targetDoc.flags?.swadetools || {};
  const targetInstanceId = targetFlags.instanceId ? String(targetFlags.instanceId) : '';
  const targetCatalogId = targetFlags.swadetoolsItemId ? String(targetFlags.swadetoolsItemId) : '';
  const targetNameKey = normalizeLookupKey(targetFlags.baseName || targetDoc.name);

  if (targetFlags.isCurrencyItem && targetFlags.currencyId) {
    const hit = candidates.find(
      (c) =>
        !usedIds.has(c.id) &&
        c.type === 'gear' &&
        c.flags?.swadetools?.isCurrencyItem === true &&
        String(c.flags?.swadetools?.currencyId || '') === String(targetFlags.currencyId)
    );
    if (hit) return hit;
  }

  if (targetInstanceId) {
    const hit = candidates.find(
      (c) =>
        !usedIds.has(c.id) &&
        c.type === targetDoc.type &&
        String(c.flags?.swadetools?.instanceId || '') === targetInstanceId
    );
    if (hit) return hit;
  }

  if (targetCatalogId) {
    const hit = candidates.find(
      (c) =>
        !usedIds.has(c.id) &&
        c.type === targetDoc.type &&
        String(c.flags?.swadetools?.swadetoolsItemId || c.flags?.swadetools?.sourceId || '') === targetCatalogId
    );
    if (hit) return hit;
  }

  if (targetDoc.type === 'skill' && (targetDoc.system?.swid === 'unskilled-attempt' || isUnskilledSkillName(targetDoc))) {
    const hit = candidates.find(
      (c) =>
        !usedIds.has(c.id) &&
        c.type === 'skill' &&
        (c.swid === 'unskilled-attempt' || isUnskilledSkillName(c))
    );
    if (hit) return hit;
  }

  if (targetNameKey) {
    const hit = candidates.find(
      (c) =>
        !usedIds.has(c.id) &&
        c.type === targetDoc.type &&
        normalizeLookupKey(c.flags?.swadetools?.baseName || c.name) === targetNameKey
    );
    if (hit) return hit;
  }

  return null;
}

export async function reconcileActorEmbeddedItems(
  actorDoc,
  targetItems = [],
  { syncOpts = { swadetoolsSync: true, keepId: true }, logger = console } = {}
) {
  const existingItems = getCollectionItems(actorDoc?.items).map((item) => {
    const rawEffects = getCollectionItems(item.effects).map((ef) =>
      typeof ef?.toObject === 'function' ? ef.toObject() : ef
    );
    return {
      id: item.id || item._id,
      type: item.type,
      name: item.name,
      swid: item.system?.swid || '',
      equipStatus: item.system?.equipStatus,
      flags: item.flags,
      effects: rawEffects,
      effectsCount: rawEffects.length,
    };
  });

  const usedIds = new Set();
  const matchedPairs = [];
  const idRemap = new Map();

  for (const rawTarget of targetItems || []) {
    const targetDoc =
      globalThis.foundry?.utils?.deepClone
        ? globalThis.foundry.utils.deepClone(rawTarget)
        : JSON.parse(JSON.stringify(rawTarget));
    const match = matchExistingItem(targetDoc, existingItems, usedIds);
    const resolvedId = match ? String(match.id) : String(targetDoc._id || '');
    if (match) usedIds.add(match.id);
    if (targetDoc._id && resolvedId) {
      idRemap.set(String(targetDoc._id), resolvedId);
    }
    if (match && targetDoc.flags?.swadetools?.isCurrencyItem) {
      const explicitStatus = String(targetDoc.flags?.swadetools?.status || '').trim();
      if (!explicitStatus) {
        const prevContainerId = match.flags?.swadetools?.containerId;
        if (prevContainerId && !targetDoc.flags.swadetools.containerId) {
          targetDoc.flags.swadetools.containerId = prevContainerId;
        }
        if (match.equipStatus !== undefined) {
          targetDoc.system = targetDoc.system || {};
          targetDoc.system.equipStatus = match.equipStatus;
        }
      }
    }
    matchedPairs.push({ targetDoc, match });
  }

  // Remap Foundry containerId references before splitting update/create so existing containers preserve children
  for (const { targetDoc } of matchedPairs) {
    const sw = targetDoc.flags?.swadetools;
    if (!sw?.containerId) continue;
    const remapped = idRemap.get(String(sw.containerId));
    if (remapped) sw.containerId = remapped;
  }

  const toUpdate = [];
  const toCreate = [];
  const pendingEffectReconciles = [];

  for (const { targetDoc, match } of matchedPairs) {
    if (match) {
      const { _id, type: _immutableType, folder: _noFolder, effects, ...rest } = targetDoc;
      if (rest.flags) {
        rest.flags = mergeNonDestructiveItemFlags(match.flags, rest.flags);
      }
      const desiredEffects = Array.isArray(effects) ? effects : [];
      const updateObj = { _id: match.id, ...rest };
      const liveItem = getCollectionItems(actorDoc?.items).find((i) => (i.id || i._id) === match.id);
      if (typeof liveItem?.deleteEmbeddedDocuments === 'function' && typeof liveItem?.createEmbeddedDocuments === 'function') {
        pendingEffectReconciles.push({ itemId: match.id, desiredEffects });
      } else {
        const mergedEffects = mergeNonDestructiveEffects(match.effects || [], desiredEffects);
        if (mergedEffects.length > 0 || match.effectsCount > 0) {
          updateObj.effects = mergedEffects;
        }
      }
      toUpdate.push(updateObj);
    } else {
      toCreate.push(targetDoc);
    }
  }

  const toDeleteIds = existingItems
    .filter((item) => !usedIds.has(item.id))
    .map((item) => item.id);

  let updatedCount = 0;
  let createdCount = 0;
  let deletedCount = 0;
  const failedItems = [];

  if (toUpdate.length) {
    await actorDoc.updateEmbeddedDocuments('Item', toUpdate, syncOpts);
    updatedCount = toUpdate.length;
    for (const rec of pendingEffectReconciles) {
      const liveItem =
        actorDoc?.items?.get?.(rec.itemId) ||
        getCollectionItems(actorDoc?.items).find((i) => (i.id || i._id) === rec.itemId);
      if (liveItem) {
        await reconcileManagedActiveEffects(liveItem, rec.desiredEffects, { syncOpts });
      }
    }
  }

  if (toCreate.length) {
    let batchCreated = [];
    try {
      batchCreated = (await actorDoc.createEmbeddedDocuments('Item', toCreate, syncOpts)) || [];
    } catch (err) {
      logger?.warn?.('[SwadeTools Sync] Falha em lote ao criar itens embutidos, tentando individualmente:', err?.message || err);
      batchCreated = [];
    }
    createdCount = Array.isArray(batchCreated) ? batchCreated.length : 0;

    if (createdCount < toCreate.length) {
      const createdIds = new Set(
        (Array.isArray(batchCreated) ? batchCreated : []).map((d) => String(d?.id || d?._id || '')).filter(Boolean)
      );
      const remaining = toCreate.filter((cand) => !createdIds.has(String(cand?._id || '')));
      for (const cand of remaining) {
        try {
          const single = await actorDoc.createEmbeddedDocuments('Item', [cand], syncOpts);
          if (Array.isArray(single) && single.length > 0) {
            createdCount += single.length;
          } else {
            failedItems.push({ name: cand?.name || 'Item', type: cand?.type || 'gear', reason: 'validation-skipped' });
          }
        } catch (err) {
          failedItems.push({ name: cand?.name || 'Item', type: cand?.type || 'gear', reason: err?.message || 'validation-error' });
        }
      }
    }
  }

  const incomplete = failedItems.length > 0 || createdCount < toCreate.length;
  if (incomplete) {
    logger?.error?.('[SwadeTools Sync] Reconciliação incompleta de itens — exclusões abortadas para proteger dados:', {
      actor: actorDoc?.name,
      expectedCreates: toCreate.length,
      createdCount,
      failedItems,
    });
  } else if (toDeleteIds.length) {
    await actorDoc.deleteEmbeddedDocuments('Item', toDeleteIds, syncOpts);
    deletedCount = toDeleteIds.length;
  }

  return {
    updatedCount,
    createdCount,
    deletedCount,
    incomplete,
    failedItems,
    expectedItems: (targetItems || []).length,
  };
}

export class SwadeToolsRealtimeSync {
  #client;
  #rulesBridge;
  #ioLoader;
  #getActors;
  #isEnabled;
  #isGM;
  #debounceMs;
  #logger;
  #syncCompanions;

  #socket = null;
  #status = 'disconnected';
  #lastSyncAt = null;
  #lastError = null;
  #campaignsJoined = 0;

  #debounceTimers = new Map();
  #localEditAt = new Map();
  #actorState = new Map();
  #remoteSnapshots = new Map();
  #applyingRemote = new Set();
  #importGuards = new Map();
  #intentionalDeletions = new Map();
  #inflightPulls = new Set();
  #listeners = new Set();

  constructor({
    client,
    rulesBridge = null,
    ioLoader = defaultLoadSocketIoScript,
    getActors = () => (globalThis.game?.actors ? Array.from(globalThis.game.actors) : []),
    isEnabled = () => true,
    isGM = () => Boolean(globalThis.game?.user?.isGM),
    debounceMs = DEFAULT_DEBOUNCE_MS,
    logger = console,
    syncCompanions = null,
  } = {}) {
    this.#client = client;
    this.#rulesBridge = rulesBridge;
    this.#ioLoader = ioLoader;
    this.#getActors = getActors;
    this.#isEnabled = isEnabled;
    this.#isGM = isGM;
    this.#debounceMs = debounceMs;
    this.#logger = logger;
    this.#syncCompanions = syncCompanions;
  }

  get status() {
    return this.#status;
  }

  getStatus() {
    const linked = this.getLinkedActors();
    return {
      status: this.#status,
      linkedCount: linked.length,
      lastSyncAt: this.#lastSyncAt,
      lastError: this.#lastError,
      campaignsJoined: this.#campaignsJoined,
      connected: this.#status === 'connected',
    };
  }

  onStatusChange(fn) {
    if (typeof fn !== 'function') return () => {};
    this.#listeners.add(fn);
    return () => this.#listeners.delete(fn);
  }

  #emitStatus(status = this.#status, error = this.#lastError) {
    this.#status = status;
    this.#lastError = error;
    const snap = this.getStatus();
    for (const fn of this.#listeners) {
      try {
        fn(snap);
      } catch {}
    }
  }

  getLinkedActors() {
    return (this.#getActors() || []).filter((a) => shouldSyncFoundryActor(a));
  }

  findFoundryActorsByRemoteId(remoteActorId) {
    const key = String(remoteActorId || '');
    if (!key) return [];
    return this.getLinkedActors().filter((a) => String(a.flags?.swadetools?.actorId || '') === key);
  }

  getCompanionActorsForOwner(ownerRemoteId) {
    const key = String(ownerRemoteId || '');
    if (!key) return [];
    return (this.#getActors() || []).filter(
      (a) => !a?.pack && !a?.isToken && String(a?.flags?.swadetools?.companionOfActorId || '') === key
    );
  }

  isActive() {
    return Boolean(this.#isGM() && this.#isEnabled() && this.#client?.isAuthenticated);
  }

  beginImportGuard(key, durationMs = 60000) {
    if (!key) return;
    const k = String(key);
    this.#importGuards.set(k, Date.now() + Math.max(1000, durationMs));
    const timer = this.#debounceTimers.get(k);
    if (timer) {
      clearTimeout(timer);
      this.#debounceTimers.delete(k);
    }
  }

  endImportGuard(key, cooldownMs = 3000) {
    if (!key) return;
    const k = String(key);
    if (cooldownMs > 0) {
      this.#importGuards.set(k, Date.now() + cooldownMs);
    } else {
      this.#importGuards.delete(k);
    }
  }

  isImportGuarded(actor) {
    if (!actor || this.#importGuards.size === 0) return false;
    const now = Date.now();
    const keys = [
      actor.id,
      actor.flags?.swadetools?.actorId,
      actor.flags?.swadetools?.companionOfActorId,
    ]
      .filter(Boolean)
      .map((v) => String(v));
    for (const k of keys) {
      const exp = this.#importGuards.get(k);
      if (!exp) continue;
      if (now < exp) return true;
      this.#importGuards.delete(k);
    }
    return false;
  }

  markLocalItemDeleted(actor, _itemDoc = null, options = {}) {
    if (!actor?.id) return;
    if (
      options?.swadetoolsSync ||
      options?.swadetoolsDndTransfer ||
      options?.swadetoolsCurrencySync ||
      options?.swadetoolsSanityAdj ||
      this.#applyingRemote.has(actor.id) ||
      this.isImportGuarded(actor)
    ) {
      return;
    }
    this.#intentionalDeletions.set(String(actor.id), Date.now());
  }

  seedActorSyncState(remoteActor, payloadOrDoc = null) {
    const actorId = String(remoteActor?.id || remoteActor?._id || '');
    if (!actorId) return;
    this.#remoteSnapshots.set(actorId, remoteActor);
    let stateSource = payloadOrDoc || remoteActor;
    const looksLikeFoundryActorDoc =
      payloadOrDoc &&
      typeof payloadOrDoc === 'object' &&
      (payloadOrDoc.documentName === 'Actor' ||
        Array.isArray(payloadOrDoc.items) ||
        payloadOrDoc.items?.contents !== undefined ||
        payloadOrDoc.system?.attributes !== undefined);
    if (looksLikeFoundryActorDoc) {
      const worldCurrencyConfig = this.#rulesBridge?.getWorldRulesState?.()?.worldCurrencyConfig ?? undefined;
      const companionActors = this.getCompanionActorsForOwner(actorId);
      stateSource = convertFoundryActorToSwadeTools(payloadOrDoc, remoteActor, {
        baseUrl: this.#client?.baseUrl,
        worldCurrencyConfig,
        companionActors,
      });
    }
    const hash = computeActorSyncHash(stateSource);
    this.#actorState.set(actorId, {
      lastSyncedHash: hash,
      remoteUpdatedAt: remoteActor?.updatedAt || null,
    });
  }

  async connect() {
    if (!this.#isGM()) {
      this.#emitStatus('disconnected', null);
      return false;
    }
    if (!this.#isEnabled()) {
      this.disconnect('disabled');
      return false;
    }
    if (!this.#client?.isAuthenticated) {
      this.disconnect('disconnected');
      return false;
    }

    this.disconnect('connecting');
    this.#emitStatus('connecting', null);

    try {
      const ioFactory = await this.#ioLoader(this.#client.baseUrl);
      if (typeof ioFactory !== 'function') {
        throw new Error('Fábrica Socket.IO inválida.');
      }

      const socket = ioFactory(this.#client.baseUrl, {
        auth: { token: this.#client.token },
        transports: ['websocket', 'polling'],
        reconnection: true,
        reconnectionDelay: 2000,
        reconnectionDelayMax: 15000,
      });

      this.#socket = socket;

      socket.on('connect', async () => {
        this.#emitStatus('connected', null);
        await this.#joinUserCampaignRooms(socket);
        await this.reconcileLinkedActors().catch((err) => {
          this.#logger.warn?.('[SwadeTools Sync] Falha na reconciliação pós-conexão:', err);
        });
      });

      socket.on('disconnect', () => {
        if (this.#socket === socket) {
          this.#emitStatus(this.isActive() ? 'connecting' : 'disconnected', this.#lastError);
        }
      });

      socket.on('connect_error', (err) => {
        this.#emitStatus('error', err?.message || 'Erro de conexão Socket.IO');
      });

      socket.on('actor_updated', (payload) => {
        if (payload?.actorId) {
          this.handleRemoteActorUpdated(payload.actorId, payload).catch((err) => {
            this.#logger.warn?.('[SwadeTools Sync] Erro ao processar actor_updated:', err);
          });
        }
      });

      socket.on('campaign_updated', (campaign) => {
        if (campaign?.id && this.#rulesBridge?.handleRemoteCampaignUpdated) {
          this.#rulesBridge.handleRemoteCampaignUpdated(campaign).catch((err) => {
            this.#logger.warn?.('[SwadeTools Sync] Erro ao processar campaign_updated:', err);
          });
        }
      });

      return true;
    } catch (err) {
      this.#emitStatus('error', err?.message || 'Erro ao conectar sincronização.');
      return false;
    }
  }

  disconnect(nextStatus = 'disconnected') {
    for (const timer of this.#debounceTimers.values()) {
      clearTimeout(timer);
    }
    this.#debounceTimers.clear();
    if (this.#socket) {
      try {
        this.#socket.removeAllListeners?.();
        this.#socket.disconnect?.();
      } catch {}
      this.#socket = null;
    }
    this.#campaignsJoined = 0;
    this.#emitStatus(nextStatus, nextStatus === 'error' ? this.#lastError : null);
  }

  async #joinUserCampaignRooms(socket) {
    try {
      const [session, campaigns] = await Promise.all([
        this.#client.verifySession().catch(() => null),
        this.#client.getCampaigns().catch(() => []),
      ]);
      const username = session?.username || '';
      const campaignIds = new Set();

      for (const camp of campaigns || []) {
        if (camp?.id) campaignIds.add(String(camp.id));
      }
      for (const actor of this.getLinkedActors()) {
        const cId = actor.flags?.swadetools?.campaignId;
        if (cId) campaignIds.add(String(cId));
      }

      for (const campaignId of campaignIds) {
        socket.emit('join_campaign', { campaignId, username });
      }
      this.#campaignsJoined = campaignIds.size;
      this.#emitStatus(this.#status, this.#lastError);
    } catch (err) {
      this.#logger.warn?.('[SwadeTools Sync] Erro ao entrar nas salas de campanha:', err);
    }
  }

  async reconcileLinkedActors() {
    if (!this.isActive()) return;
    const linked = this.getLinkedActors();
    const seenIds = new Set();
    for (const actor of linked) {
      const remoteId = String(actor.flags?.swadetools?.actorId || '');
      if (!remoteId || seenIds.has(remoteId)) continue;
      seenIds.add(remoteId);
      await this.handleRemoteActorUpdated(remoteId);
    }
  }

  async handleRemoteActorUpdated(remoteActorId, eventPayload = null) {
    if (!this.isActive()) return { applied: false, reason: 'inactive' };
    const actorId = String(remoteActorId || '');
    if (!actorId) return { applied: false, reason: 'missing-id' };

    const foundryActors = this.findFoundryActorsByRemoteId(actorId);
    if (!foundryActors.length) return { applied: false, reason: 'not-linked-in-world' };
    if (this.#inflightPulls.has(actorId)) return { applied: false, reason: 'inflight' };

    this.#inflightPulls.add(actorId);
    try {
      const remoteActor = await this.#client.getActor(actorId);
      if (!remoteActor) return { applied: false, reason: 'not-found' };

      const activeUsername = this.#client?.getCurrentUsername?.() || '';
      if (activeUsername && remoteActor.ownerUsername && !isCreatorOfResource(remoteActor, activeUsername)) {
        let isRemoteMaster = false;
        if (remoteActor.campaignId && typeof this.#client.getCampaigns === 'function') {
          const camps = await this.#client.getCampaigns().catch(() => []);
          const camp = camps.find((c) => String(c.id) === String(remoteActor.campaignId));
          isRemoteMaster = isCampaignMaster(camp, activeUsername);
        }
        if (!isRemoteMaster) {
          return { applied: false, reason: 'forbidden-not-owner-or-gm' };
        }
      }

      const hydrated = await ItemHydrator.hydrateActor(remoteActor, this.#client);
      const remoteHash = computeActorSyncHash(hydrated);
      const remoteTs = Date.parse(remoteActor.updatedAt || eventPayload?.updatedAt || 0) || 0;
      const pendingLocalTs = this.#localEditAt.get(actorId) || 0;

      // Last-Write-Wins: if there is a newer pending local edit waiting in debounce queue, local wins
      if (this.#debounceTimers.has(actorId) && pendingLocalTs > remoteTs) {
        return { applied: false, reason: 'local-newer' };
      }

      const state = this.#actorState.get(actorId);
      if (state?.lastSyncedHash && state.lastSyncedHash === remoteHash) {
        this.#remoteSnapshots.set(actorId, remoteActor);
        return { applied: false, reason: 'no-semantic-change' };
      }

      const rulesState = this.#rulesBridge?.getWorldRulesState?.() || {};
      const worldCurrencyConfig = rulesState.worldCurrencyConfig ?? undefined;
      const usePhysicalCoins = rulesState.usePhysicalCoins ?? true;
      const converted = convertToSwadeActor(hydrated, 'characters', {
        baseUrl: this.#client.baseUrl,
        syncEnabled: true,
        worldCurrencyConfig,
        usePhysicalCoins,
        sanitySystem: Boolean(rulesState.houseRules?.sanitySystem),
        wealthSystem: Boolean(rulesState.houseRules?.wealthSystem),
      });

      let appliedAny = false;
      const companionActors = this.getCompanionActorsForOwner(actorId);
      for (const foundryActor of foundryActors) {
        const localPayload = convertFoundryActorToSwadeTools(foundryActor, remoteActor, {
          baseUrl: this.#client.baseUrl,
          worldCurrencyConfig,
          companionActors,
        });
        const localHash = computeActorSyncHash(localPayload);
        const localSavedTs = Date.parse(foundryActor.flags?.swadetools?.remoteUpdatedAt || 0) || 0;

        if (localHash === remoteHash) {
          await foundryActor.update(
            {
              'flags.swadetools.remoteUpdatedAt': remoteActor.updatedAt || null,
              'flags.swadetools.lastSyncHash': remoteHash,
            },
            { swadetoolsSync: true }
          );
          continue;
        }

        // Last-Write-Wins guard against offline newer local edits
        if (pendingLocalTs > remoteTs && remoteTs > 0 && pendingLocalTs > localSavedTs) {
          continue;
        }
        if (pendingLocalTs > 0 && Date.now() - pendingLocalTs <= 15000 && remoteTs >= pendingLocalTs) {
          const msg = `SwadeTools Sync | Conflito LWW em "${foundryActor.name}": edição remota mais recente sobrescreveu alteração local recente.`;
          this.#logger.warn?.(msg, { actorId, pendingLocalTs, remoteTs });
          globalThis.ui?.notifications?.warn?.(msg);
        }

        await this.#applyConvertedToFoundryActor(foundryActor, converted, remoteActor, remoteHash);
        if (typeof this.#syncCompanions === 'function') {
          await this.#syncCompanions(hydrated, foundryActor, {
            baseUrl: this.#client.baseUrl,
            conflictPolicy: 'update',
            client: this.#client,
          }).catch((err) => {
            this.#logger.warn?.('[SwadeTools Sync] Falha ao sincronizar companheiros vinculados:', err);
          });
        }
        appliedAny = true;
      }

      this.#remoteSnapshots.set(actorId, remoteActor);
      this.#actorState.set(actorId, {
        lastSyncedHash: remoteHash,
        remoteUpdatedAt: remoteActor.updatedAt || null,
      });
      if (appliedAny) {
        this.#lastSyncAt = new Date().toISOString();
        this.#emitStatus(this.#status, null);
      }

      return { applied: appliedAny };
    } finally {
      this.#inflightPulls.delete(actorId);
    }
  }

  async #applyConvertedToFoundryActor(foundryActor, converted, remoteActor, remoteHash) {
    this.#applyingRemote.add(foundryActor.id);
    try {
      const sys = converted.system || {};
      const actorPatch = {
        name: converted.name,
        img: converted.img,
        'prototypeToken.name': converted.prototypeToken?.name || converted.name,
        'prototypeToken.texture.src': converted.prototypeToken?.texture?.src || converted.img,
        'system.attributes': sys.attributes,
        'system.pace': sys.pace,
        'system.details.autoCalcParry': sys.details?.autoCalcParry ?? true,
        'system.details.parryBaseSwid': sys.details?.parryBaseSwid ?? '',
        'system.details.archetype': sys.details?.archetype ?? '',
        'system.details.appearance': sys.details?.appearance ?? '',
        'system.details.notes': sys.details?.notes ?? '',
        'system.details.goals': sys.details?.goals ?? '',
        'system.details.biography': sys.details?.biography ?? { value: '' },
        'system.details.species': sys.details?.species ?? { name: '' },
        'system.details.currency': sys.details?.currency ?? 0,
        ...(sys.details?.wealth ? { 'system.details.wealth': sys.details.wealth } : {}),
        ...(sys.additionalStats ? { 'system.additionalStats': sys.additionalStats } : {}),
        'system.powerPoints': sys.powerPoints,
        'system.bennies': sys.bennies,
        'system.wounds': sys.wounds,
        'system.fatigue': sys.fatigue,
        'system.advances': sys.advances,
        'flags.swadetools': {
          ...(foundryActor.flags?.swadetools || {}),
          ...(converted.flags?.swadetools || {}),
          actorId: String(remoteActor.id),
          syncEnabled: true,
          remoteUpdatedAt: remoteActor.updatedAt || null,
          lastSyncHash: remoteHash,
          lastSyncedAt: Date.now(),
        },
      };

      if (foundryActor.type === 'npc') {
        actorPatch['system.wildcard'] = Boolean(sys.wildcard);
      }
      if (foundryActor.flags?.sfc !== undefined) {
        actorPatch['flags.-=sfc'] = null;
      }

      await foundryActor.update(actorPatch, { swadetoolsSync: true });
      const rec = await reconcileActorEmbeddedItems(foundryActor, converted.items || [], {
        syncOpts: { swadetoolsSync: true, keepId: true },
        logger: this.#logger,
      });
      await foundryActor.update(
        rec?.incomplete
          ? { 'flags.swadetools.importIncomplete': true }
          : { 'flags.swadetools.-=importIncomplete': null },
        { swadetoolsSync: true }
      ).catch(() => {});
    } finally {
      this.#applyingRemote.delete(foundryActor.id);
    }
  }

  scheduleLocalPush(actor, options = {}) {
    if (!this.isActive()) return false;
    if (
      options?.swadetoolsSync ||
      options?.swadetoolsDndTransfer ||
      options?.swadetoolsCurrencySync ||
      options?.swadetoolsSanityAdj
    ) {
      return false;
    }
    if (!actor || this.#applyingRemote.has(actor.id) || this.isImportGuarded(actor)) return false;
    if (actor.flags?.swadetools?.importIncomplete === true) return false;

    // Companion / mount / vehicle edits route push to their synced owner character
    if (!shouldSyncFoundryActor(actor)) {
      const ownerRemoteId = !actor.pack && !actor.isToken ? actor.flags?.swadetools?.companionOfActorId : null;
      if (!ownerRemoteId) return false;
      const ownerActor = this.findFoundryActorsByRemoteId(ownerRemoteId)[0];
      return ownerActor ? this.scheduleLocalPush(ownerActor, options) : false;
    }

    const actorId = String(actor.flags.swadetools.actorId);
    this.#localEditAt.set(actorId, Date.now());

    const prevTimer = this.#debounceTimers.get(actorId);
    if (prevTimer) clearTimeout(prevTimer);

    const timer = setTimeout(() => {
      this.#debounceTimers.delete(actorId);
      this.pushActorToRemote(actor).catch((err) => {
        this.#lastError = err?.message || 'Erro ao enviar atualização para SWADEtools';
        this.#emitStatus(this.#status, this.#lastError);
        this.#logger.warn?.('[SwadeTools Sync] Erro no push para SWADEtools:', err);
      });
    }, this.#debounceMs);

    this.#debounceTimers.set(actorId, timer);
    return true;
  }

  async pushActorToRemote(actor, { force = false } = {}) {
    if (!this.isActive()) return { pushed: false, reason: 'inactive' };
    if (!shouldSyncFoundryActor(actor)) return { pushed: false, reason: 'not-linked' };
    if (!force && this.isImportGuarded(actor)) {
      return { pushed: false, reason: 'import-guard-active' };
    }
    if (!force && actor.flags?.swadetools?.importIncomplete === true) {
      return { pushed: false, reason: 'import-incomplete-blocked' };
    }

    const actorId = String(actor.flags.swadetools.actorId);
    const localEditTs = this.#localEditAt.get(actorId) || Date.now();
    let baseSnapshot = this.#remoteSnapshots.get(actorId);
    if (!baseSnapshot) {
      baseSnapshot = await this.#client.getActor(actorId).catch(() => ({}));
      if (baseSnapshot?.id) {
        this.#remoteSnapshots.set(actorId, baseSnapshot);
        const actorKnownRemoteTs = Date.parse(actor.flags?.swadetools?.remoteUpdatedAt || 0) || 0;
        const freshRemoteTs = Date.parse(baseSnapshot.updatedAt || 0) || 0;
        if (freshRemoteTs > actorKnownRemoteTs && freshRemoteTs > localEditTs) {
          return this.handleRemoteActorUpdated(actorId);
        }
      }
    }

    const worldCurrencyConfig = this.#rulesBridge?.getWorldRulesState?.()?.worldCurrencyConfig ?? undefined;
    const companionActors = this.getCompanionActorsForOwner(actorId);
    const payload = convertFoundryActorToSwadeTools(actor, baseSnapshot, {
      baseUrl: this.#client.baseUrl,
      worldCurrencyConfig,
      companionActors,
    });
    const localHash = computeActorSyncHash(payload);
    const state = this.#actorState.get(actorId);

    if (state?.lastSyncedHash && state.lastSyncedHash === localHash) {
      return { pushed: false, reason: 'no-semantic-change' };
    }

    if (!force && baseSnapshot && typeof baseSnapshot === 'object') {
      const actorKnownRemoteTs = Date.parse(actor.flags?.swadetools?.remoteUpdatedAt || 0) || 0;
      const cachedRemoteTs = Date.parse(baseSnapshot.updatedAt || 0) || 0;
      if (cachedRemoteTs > actorKnownRemoteTs && actorKnownRemoteTs > 0) {
        if (cachedRemoteTs > localEditTs) {
          const msg = `SwadeTools Sync | Conflito LWW em "${actor.name}": edição remota mais recente foi priorizada sobre push local.`;
          this.#logger.warn?.(msg, { actorId, actorKnownRemoteTs, cachedRemoteTs, localEditTs });
          globalThis.ui?.notifications?.warn?.(msg);
          return this.handleRemoteActorUpdated(actorId);
        }
        const warnOverlap = `SwadeTools Sync | Conflito LWW em "${actor.name}": alteração local mais recente sobrescreveu edição simultânea no SWADEtools.`;
        this.#logger.warn?.(warnOverlap, { actorId, actorKnownRemoteTs, cachedRemoteTs, localEditTs });
        globalThis.ui?.notifications?.warn?.(warnOverlap);
      }

      const baseEquipList = [
        ...(Array.isArray(baseSnapshot.equipment) ? baseSnapshot.equipment : []),
        ...(Array.isArray(baseSnapshot.weapons) ? baseSnapshot.weapons : []),
      ].filter((e) => e && typeof e === 'object' && !e.isMount && !e.isVehicle && !String(e.status || '').startsWith('mount_') && !String(e.status || '').startsWith('vehicle_'));
      const baseWeapons = baseEquipList.filter((e) => /^(arma|weapon)$/i.test(String(e.type || ''))).length;
      const nextEquipList = Array.isArray(payload.equipment)
        ? payload.equipment.filter((e) => e && typeof e === 'object' && !e.isMount && !e.isVehicle && !String(e.status || '').startsWith('mount_') && !String(e.status || '').startsWith('vehicle_'))
        : [];
      const nextWeapons = nextEquipList.filter((e) => /^(arma|weapon)$/i.test(String(e.type || ''))).length;

      const lastManualDelete = this.#intentionalDeletions.get(String(actor.id)) || 0;
      const hadRecentManualDelete = Date.now() - lastManualDelete <= 60000;
      if (!hadRecentManualDelete && ((baseWeapons > 0 && nextWeapons === 0) || (baseEquipList.length >= 2 && nextEquipList.length === 0))) {
        const warnMsg = `SwadeTools Sync | Push bloqueado para "${actor.name}" para evitar perda de armas/equipamentos no servidor.`;
        this.#logger.warn?.(warnMsg, { actorId, baseWeapons, nextWeapons, baseEquip: baseEquipList.length, nextEquip: nextEquipList.length });
        globalThis.ui?.notifications?.warn?.(warnMsg);
        return { pushed: false, reason: 'destructive-wipe-blocked' };
      }
    }

    const updatedRemote = await this.#client.updateActor(actorId, payload);
    const nextRemoteSnapshot = updatedRemote && typeof updatedRemote === 'object' ? updatedRemote : { ...baseSnapshot, ...payload, id: actorId };

    this.#remoteSnapshots.set(actorId, nextRemoteSnapshot);
    this.#actorState.set(actorId, {
      lastSyncedHash: localHash,
      remoteUpdatedAt: nextRemoteSnapshot.updatedAt || null,
    });

    this.#applyingRemote.add(actor.id);
    try {
      await actor.update(
        {
          'flags.swadetools.remoteUpdatedAt': nextRemoteSnapshot.updatedAt || null,
          'flags.swadetools.lastSyncHash': localHash,
          'flags.swadetools.lastSyncedAt': Date.now(),
        },
        { swadetoolsSync: true }
      );
    } finally {
      this.#applyingRemote.delete(actor.id);
    }

    this.#lastSyncAt = new Date().toISOString();
    this.#emitStatus(this.#status, null);
    return { pushed: true, hash: localHash };
  }
}
