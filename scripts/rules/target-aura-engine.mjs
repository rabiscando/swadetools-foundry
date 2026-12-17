import { MODULE_ID } from '../constants.mjs';
import {
  buildActiveAurasFlag,
  modifierToSwadeChange,
  normalizeAuraSpec,
  randomId,
} from '../converters/utils.mjs';

const VALID_SWADE_STATUSES = new Set([
  'shaken',
  'incapacitated',
  'dead',
  'aiming',
  'berserk',
  'wild-attack',
  'defending',
  'holding',
  'bound',
  'entangled',
  'frightened',
  'distracted',
  'vulnerable',
  'stunned',
  'prone',
  'bleeding-out',
]);

export function buildEffectChangesFromList(modifiers = []) {
  if (!Array.isArray(modifiers)) return [];
  const changes = [];
  for (const mod of modifiers) {
    if (!mod || !mod.type) continue;
    const ch = modifierToSwadeChange(mod);
    if (ch) changes.push(ch);
  }
  return changes;
}

export function buildTargetEffectDocumentData(
  targetSpec,
  {
    originUuid = '',
    itemName = 'Efeito SWADEtools',
    itemImg = 'icons/svg/aura.svg',
    isRaise = false,
  } = {}
) {
  if (!targetSpec || typeof targetSpec !== 'object') return null;

  const mods =
    isRaise && Array.isArray(targetSpec.raiseModifiers) && targetSpec.raiseModifiers.length
      ? targetSpec.raiseModifiers
      : Array.isArray(targetSpec.modifiers)
        ? targetSpec.modifiers
        : [];
  const changes = buildEffectChangesFromList(mods);

  const rawStatuses =
    isRaise && Array.isArray(targetSpec.raiseStatuses) && targetSpec.raiseStatuses.length
      ? targetSpec.raiseStatuses
      : Array.isArray(targetSpec.statuses)
        ? targetSpec.statuses
        : [];
  const statuses = rawStatuses.filter((s) => VALID_SWADE_STATUSES.has(String(s)));

  if (!changes.length && !statuses.length && !targetSpec.aura) return null;

  const durSpec = targetSpec.duration && typeof targetSpec.duration === 'object' ? targetSpec.duration : {};
  const rounds = Number(durSpec.rounds ?? durSpec.value ?? 0);
  const duration =
    rounds > 0
      ? {
          units: durSpec.units || 'rounds',
          value: rounds,
          expiry: durSpec.expiry || 'turnStart',
        }
      : undefined;

  const auraSpec = targetSpec.aura ? normalizeAuraSpec(targetSpec.aura, itemName) : null;
  const activeAurasFlag = auraSpec ? buildActiveAurasFlag(auraSpec, itemName) : null;

  return {
    name: isRaise ? `${targetSpec.name || itemName} (Ampliação)` : targetSpec.name || itemName,
    img: itemImg,
    type: 'base',
    origin: originUuid || null,
    transfer: false,
    disabled: false,
    ...(statuses.length ? { statuses } : {}),
    ...(duration ? { duration } : {}),
    system: {
      changes,
    },
    flags: {
      swadetools: {
        managedEffect: true,
        generated: true,
        targetOriginUuid: originUuid || null,
        isRaise: Boolean(isRaise),
        ...(auraSpec ? { aura: auraSpec } : {}),
      },
      ...(activeAurasFlag ? { ActiveAuras: activeAurasFlag } : {}),
    },
  };
}

export async function applyTargetEffectToActor(targetActor, targetSpec, opts = {}) {
  if (!targetActor) return { applied: false, reason: 'no-actor' };
  const effectData = buildTargetEffectDocumentData(targetSpec, opts);
  if (!effectData) return { applied: false, reason: 'empty-effect' };

  const originUuid = opts.originUuid || '';
  const stack = Boolean(targetSpec.stack);
  const existingEffects = Array.isArray(targetActor.effects)
    ? targetActor.effects
    : Array.from(targetActor.effects || []);

  if (!stack && originUuid) {
    const existing = existingEffects.find(
      (ef) => ef.flags?.[MODULE_ID]?.targetOriginUuid === originUuid
    );
    if (existing) {
      if (typeof targetActor.updateEmbeddedDocuments === 'function') {
        await targetActor.updateEmbeddedDocuments('ActiveEffect', [{ _id: existing.id, ...effectData }]);
      } else if (typeof existing.update === 'function') {
        await existing.update(effectData);
      }
      return { applied: true, updated: true, effect: existing };
    }
  }

  if (typeof targetActor.createEmbeddedDocuments === 'function') {
    const created = await targetActor.createEmbeddedDocuments('ActiveEffect', [{ _id: randomId(), ...effectData }]);
    return { applied: true, created: true, effect: created?.[0] || null };
  }
  return { applied: false, reason: 'no-create-api' };
}

function getTokenCenterCoords(token, gridSize = 100) {
  const w = (Number(token.document?.width ?? token.width ?? 1) * gridSize) / 2;
  const h = (Number(token.document?.height ?? token.height ?? 1) * gridSize) / 2;
  const x = Number(token.x ?? token.document?.x ?? 0) + w;
  const y = Number(token.y ?? token.document?.y ?? 0) + h;
  return { x, y };
}

function matchesAuraAlignment(sourceToken, targetToken, alignment = 'Ally') {
  const mode = String(alignment || 'All').toLowerCase();
  if (mode === 'all' || mode === 'todos' || mode === '') return true;
  const sDisp = Number(sourceToken.document?.disposition ?? sourceToken.disposition ?? 0);
  const tDisp = Number(targetToken.document?.disposition ?? targetToken.disposition ?? 0);
  if (mode === 'ally' || mode === 'allies' || mode === 'aliados') {
    return sDisp === tDisp;
  }
  if (mode === 'enemy' || mode === 'enemies' || mode === 'inimigos') {
    return sDisp !== tDisp;
  }
  return true;
}

export function evaluateSceneAuras(tokens = [], { gridSize = 100, gridDistance = 1 } = {}) {
  const validTokens = Array.isArray(tokens) ? tokens.filter((t) => t?.actor) : [];
  const desiredByActorId = new Map();
  const auraSourceKeys = new Set();

  for (const src of validTokens) {
    const srcActor = src.actor;
    const srcEffects = Array.isArray(srcActor.effects)
      ? srcActor.effects
      : Array.from(srcActor.effects || []);

    for (const ef of srcEffects) {
      if (ef.disabled) continue;
      if (ef.flags?.[MODULE_ID]?.appliedByAura) continue;
      const aaFlag = ef.flags?.ActiveAuras;
      const swAura = ef.flags?.[MODULE_ID]?.aura;
      if (!aaFlag?.isAura && !swAura?.isAura) continue;

      const radius = Number(swAura?.radius ?? aaFlag?.radius ?? 5) || 5;
      const alignment = String(swAura?.alignment ?? aaFlag?.aura ?? 'All');
      const ignoreSelf = swAura?.ignoreSelf ?? aaFlag?.ignoreSelf ?? true;
      const auraKey = `${src.id || srcActor.id}:${ef.id || ef.name}`;
      auraSourceKeys.add(auraKey);

      const sPos = getTokenCenterCoords(src, gridSize);
      const changes = ef.system?.changes?.length
        ? ef.system.changes
        : buildEffectChangesFromList(swAura?.modifiers || []);
      const statuses = Array.isArray(ef.statuses)
        ? Array.from(ef.statuses)
        : Array.isArray(swAura?.statuses)
          ? swAura.statuses
          : [];

      if (!changes.length && !statuses.length) continue;

      for (const target of validTokens) {
        if (ignoreSelf && (target === src || target.id === src.id)) continue;
        if (!matchesAuraAlignment(src, target, alignment)) continue;

        const tPos = getTokenCenterCoords(target, gridSize);
        const pixelDist = Math.hypot(tPos.x - sPos.x, tPos.y - sPos.y);
        const gridSquares = pixelDist / Math.max(1, gridSize);
        const distUnits = gridSquares * Math.max(1, gridDistance);
        if (distUnits > radius + 0.05) continue;

        const targetActorId = String(target.actor.id || target.actor._id);
        if (!desiredByActorId.has(targetActorId)) {
          desiredByActorId.set(targetActorId, { actor: target.actor, map: new Map() });
        }
        desiredByActorId.get(targetActorId).map.set(auraKey, {
          name: `${swAura?.name || aaFlag?.nameOverride || ef.name} (Aura)`,
          img: ef.img || 'icons/svg/aura.svg',
          type: 'base',
          origin: srcActor.uuid || null,
          transfer: false,
          disabled: false,
          ...(statuses.length ? { statuses } : {}),
          system: { changes },
          flags: {
            swadetools: {
              managedEffect: true,
              appliedByAura: true,
              auraKey,
              sourceTokenId: src.id || null,
            },
          },
        });
      }
    }
  }

  const toApply = [];
  const toRemove = [];

  for (const token of validTokens) {
    const actor = token.actor;
    const actorId = String(actor.id || actor._id || '');
    const desiredMap = desiredByActorId.get(actorId)?.map || new Map();
    const actorEffects = Array.isArray(actor.effects)
      ? actor.effects
      : Array.from(actor.effects || []);

    const activeAuraKeys = new Set();
    for (const ef of actorEffects) {
      const auraKey = ef.flags?.[MODULE_ID]?.auraKey;
      if (!ef.flags?.[MODULE_ID]?.appliedByAura || !auraKey) continue;
      if (!desiredMap.has(auraKey)) {
        toRemove.push({ actor, effectId: ef.id || ef._id, auraKey });
      } else {
        activeAuraKeys.add(auraKey);
      }
    }

    for (const [auraKey, payload] of desiredMap.entries()) {
      if (!activeAuraKeys.has(auraKey)) {
        toApply.push({ actor, auraKey, effectData: { _id: randomId(), ...payload } });
      }
    }
  }

  return { toApply, toRemove };
}

export class SwadeToolsAuraRuntime {
  #rulesBridge;
  #debounceTimer = null;

  constructor(rulesBridge) {
    this.#rulesBridge = rulesBridge;
  }

  isExternalAuraModuleActive() {
    const modA = globalThis.game?.modules?.get?.('ActiveAuras');
    const modB = globalThis.game?.modules?.get?.('auraeffects');
    return Boolean(modA?.active || modB?.active);
  }

  registerHooks() {
    const trigger = () => this.scheduleEvaluate();
    Hooks.on('canvasReady', trigger);
    Hooks.on('updateToken', trigger);
    Hooks.on('deleteToken', trigger);
    Hooks.on('createActiveEffect', (ef) => {
      if (!ef?.flags?.[MODULE_ID]?.appliedByAura) trigger();
    });
    Hooks.on('updateActiveEffect', (ef) => {
      if (!ef?.flags?.[MODULE_ID]?.appliedByAura) trigger();
    });
    Hooks.on('deleteActiveEffect', (ef) => {
      if (!ef?.flags?.[MODULE_ID]?.appliedByAura) trigger();
    });
    Hooks.on('updateCombat', trigger);
  }

  scheduleEvaluate() {
    if (this.#debounceTimer) clearTimeout(this.#debounceTimer);
    this.#debounceTimer = setTimeout(() => {
      this.#debounceTimer = null;
      this.evaluateNow().catch((err) => {
        console.error('SwadeTools | Falha ao avaliar auras nativas:', err);
      });
    }, 80);
  }

  async evaluateNow() {
    if (!globalThis.game?.user?.isGM) return { skipped: 'not-gm' };
    if (this.isExternalAuraModuleActive()) return { skipped: 'external-aura-active' };
    const state = this.#rulesBridge?.getWorldRulesState?.();
    if (state?.houseRules?.nativeAuraEngine === false) return { skipped: 'disabled' };

    const scene = globalThis.canvas?.scene;
    const tokens = globalThis.canvas?.tokens?.placeables;
    if (!scene || !Array.isArray(tokens) || tokens.length === 0) return { skipped: 'no-scene' };

    const gridSize = Number(scene.grid?.size || globalThis.canvas?.dimensions?.size || 100);
    const gridDistance = Number(scene.grid?.distance || globalThis.canvas?.dimensions?.distance || 1);
    const { toApply, toRemove } = evaluateSceneAuras(tokens, { gridSize, gridDistance });

    const removesByActor = new Map();
    for (const r of toRemove) {
      if (!removesByActor.has(r.actor)) removesByActor.set(r.actor, []);
      removesByActor.get(r.actor).push(r.effectId);
    }
    for (const [actor, ids] of removesByActor.entries()) {
      await actor.deleteEmbeddedDocuments('ActiveEffect', ids, { swadetoolsSync: true });
    }

    const appliesByActor = new Map();
    for (const a of toApply) {
      if (!appliesByActor.has(a.actor)) appliesByActor.set(a.actor, []);
      appliesByActor.get(a.actor).push(a.effectData);
    }
    for (const [actor, docs] of appliesByActor.entries()) {
      await actor.createEmbeddedDocuments('ActiveEffect', docs, { swadetoolsSync: true });
    }

    return { applied: toApply.length, removed: toRemove.length };
  }
}

export class TargetEffectEngine {
  #rulesBridge;
  #evocationBridge;

  constructor(rulesBridge, evocationBridge = null) {
    this.#rulesBridge = rulesBridge;
    this.#evocationBridge = evocationBridge;
  }

  registerHooks() {
    Hooks.on('renderChatMessageHTML', (message, html) => {
      try {
        this.#onRenderChatMessage(message, html);
      } catch (err) {
        console.error('SwadeTools | Falha ao injetar ações no chat:', err);
      }
    });
  }

  #resolveChatItem(message, root) {
    const itemUuid =
      message?.system?.uuid ||
      root?.querySelector?.('[data-item-uuid]')?.dataset?.itemUuid ||
      message?.flags?.swade?.itemUuid;
    if (itemUuid) {
      const doc = globalThis.fromUuidSync?.(itemUuid);
      if (doc?.documentName === 'Item') return doc;
    }
    const actorId = message?.speaker?.actor;
    const itemId = root?.querySelector?.('[data-item-id]')?.dataset?.itemId || message?.flags?.swade?.itemId;
    if (actorId && itemId) {
      return globalThis.game?.actors?.get?.(actorId)?.items?.get?.(itemId) || null;
    }
    return null;
  }

  #onRenderChatMessage(message, html) {
    const root = html instanceof globalThis.HTMLElement ? html : html?.[0];
    if (!root || root.querySelector('.swadetools-chat-automation-bar')) return;

    const state = this.#rulesBridge?.getWorldRulesState?.();
    if (state?.houseRules?.targetEffectsChat === false) return;

    const item = this.#resolveChatItem(message, root);
    if (!item) return;

    const sw = item.flags?.[MODULE_ID] || {};
    const targetEffect = sw.targetEffect || null;
    const selfEffect = sw.selfEffect || null;
    const aura = sw.aura || null;
    const summon = sw.summon || null;

    if (!targetEffect && !selfEffect && !aura && !summon) return;

    const bar = document.createElement('div');
    bar.className = 'swadetools-chat-automation-bar';

    const makeBtn = (label, iconCls, onClick, extraCls = '') => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `swadetools-chat-btn ${extraCls}`.trim();
      btn.innerHTML = `<i class="fa-solid ${iconCls}"></i> ${label}`;
      btn.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        onClick();
      });
      return btn;
    };

    if (targetEffect) {
      bar.appendChild(
        makeBtn('Aplicar nos Alvos', 'fa-crosshairs', async () => {
          const targets = Array.from(globalThis.game?.user?.targets || []);
          if (!targets.length) {
            globalThis.ui?.notifications?.warn?.('Selecione ao menos um token alvo (tecla T) primeiro.');
            return;
          }
          for (const t of targets) {
            if (!t.actor) continue;
            await applyTargetEffectToActor(t.actor, targetEffect, {
              originUuid: item.uuid,
              itemName: item.name,
              itemImg: item.img,
            });
          }
          globalThis.ui?.notifications?.info?.(`${item.name}: efeito aplicado em ${targets.length} alvo(s).`);
        })
      );

      if (targetEffect.raiseModifiers?.length || targetEffect.raiseStatuses?.length) {
        bar.appendChild(
          makeBtn('Ampliação', 'fa-angles-up', async () => {
            const targets = Array.from(globalThis.game?.user?.targets || []);
            if (!targets.length) {
              globalThis.ui?.notifications?.warn?.('Selecione ao menos um token alvo (tecla T) primeiro.');
              return;
            }
            for (const t of targets) {
              if (!t.actor) continue;
              await applyTargetEffectToActor(t.actor, targetEffect, {
                originUuid: item.uuid,
                itemName: item.name,
                itemImg: item.img,
                isRaise: true,
              });
            }
            globalThis.ui?.notifications?.info?.(`${item.name} (Ampliação): aplicado em ${targets.length} alvo(s).`);
          })
        );
      }
    }

    if (selfEffect && item.actor) {
      bar.appendChild(
        makeBtn('Aplicar em Si', 'fa-shield-halved', async () => {
          await applyTargetEffectToActor(item.actor, selfEffect, {
            originUuid: `${item.uuid}#self`,
            itemName: item.name,
            itemImg: item.img,
          });
          globalThis.ui?.notifications?.info?.(`${item.name}: aplicado em ${item.actor.name}.`);
        })
      );
    }

    if (aura && item.actor) {
      bar.appendChild(
        makeBtn('Ativar Aura', 'fa-circle-radiation', async () => {
          await applyTargetEffectToActor(
            item.actor,
            {
              name: `${item.name} (Aura)`,
              modifiers: aura.modifiers || [],
              statuses: aura.statuses || [],
              duration: aura.duration || { rounds: 5, expiry: 'turnStart' },
              aura,
            },
            {
              originUuid: `${item.uuid}#aura`,
              itemName: item.name,
              itemImg: item.img,
            }
          );
          globalThis.ui?.notifications?.info?.(`Aura de ${item.name} ativada em ${item.actor.name}.`);
        })
      );
    }

    if (summon && this.#evocationBridge && item.actor) {
      bar.appendChild(
        makeBtn('Invocar Aliado', 'fa-wand-sparkles', async () => {
          await this.#evocationBridge.promptAndSummon(item.actor, item);
        })
      );
    }

    if (bar.children.length > 0) {
      const body = root.querySelector('.message-content') || root;
      body.appendChild(bar);
    }
  }
}
