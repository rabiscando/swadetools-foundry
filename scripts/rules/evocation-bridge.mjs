import { MODULE_ID } from '../constants.mjs';
import { normalizeLookupKey } from '../converters/item-hydrator.mjs';

export const SUMMON_ANIMATION_BY_TAG = Object.freeze({
  fire: 'fire',
  air: 'air',
  water: 'water',
  ice: 'ice1',
  lightning: 'lightning',
  undead: 'darkness',
  darkness: 'darkness',
  nature: 'energy1',
  arcane: 'magic1',
  divine: 'magic2',
});

export const SUMMON_CATALOG_SPECS = Object.freeze([
  {
    match: /\b(zumbi|zombie|morto[- ]?vivo|animar mortos)\b/i,
    animation: 'darkness',
    count: 1,
    creatureTerms: ['zumbi', 'esqueleto', 'zombie', 'skeleton'],
    roleTag: 'undead',
  },
  {
    match: /\b(elo animal|animal bond|companheiro animal|montaria|familiar)\b/i,
    animation: 'energy1',
    count: 1,
    creatureTerms: ['lobo', 'cavalo', 'falcao', 'cão', 'corvo', 'urso', 'animal', 'familiar'],
    roleTag: 'beast',
  },
  {
    match: /\b(aliado|conjurar aliado|invocar aliado|summon ally|servo|fantoche)\b/i,
    animation: 'magic1',
    count: 1,
    creatureTerms: ['aliado', 'espirito', 'servo', 'elemental', 'soldado'],
    roleTag: 'ally',
  },
  {
    match: /\b(elemental|invocar elemental)\b/i,
    animation: 'fire',
    count: 1,
    creatureTerms: ['elemental'],
    roleTag: 'elemental',
  },
]);

export function inferEvocationConfig(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (raw.summon && typeof raw.summon === 'object') {
    const anim = raw.summon.animation || SUMMON_ANIMATION_BY_TAG[raw.summon.theme] || 'magic1';
    return {
      animation: anim,
      count: Math.max(1, Number(raw.summon.count || 1)),
      creatureTerms: Array.isArray(raw.summon.creatureTerms) ? raw.summon.creatureTerms : [],
      roleTag: String(raw.summon.roleTag || 'ally'),
    };
  }

  const name = String(raw.name || '');
  const text = `${name} ${raw.category || ''}`;
  for (const spec of SUMMON_CATALOG_SPECS) {
    if (spec.match.test(text)) {
      return {
        animation: spec.animation,
        count: spec.count,
        creatureTerms: [...spec.creatureTerms],
        roleTag: spec.roleTag,
      };
    }
  }
  return null;
}

export function buildAutomatedEvocationsFlag(summonSpec, worldActors = [], ownerActorRemoteId = '') {
  if (!summonSpec) return null;
  const matched = findSummonableActors(worldActors, summonSpec, ownerActorRemoteId);
  if (!matched.length) return null;
  return {
    companions: matched.slice(0, 8).map((actor) => ({
      id: String(actor.id || actor._id),
      number: summonSpec.count || 1,
      animation: summonSpec.animation || 'magic1',
    })),
  };
}

export function findSummonableActors(actors = [], summonSpec = {}, ownerRemoteId = '') {
  const list = Array.isArray(actors) ? actors : Array.from(actors || []);
  const terms = (summonSpec.creatureTerms || []).map((t) => normalizeLookupKey(t)).filter(Boolean);
  const scored = [];

  for (const actor of list) {
    if (!actor || actor.type === 'group') continue;
    const flags = actor.flags?.[MODULE_ID] || {};
    const nameKey = normalizeLookupKey(actor.name || '');
    const summonTags = Array.isArray(flags.summonTags)
      ? flags.summonTags.map((t) => normalizeLookupKey(t))
      : [];
    let score = 0;
    if (ownerRemoteId && String(flags.companionOfActorId || '') === String(ownerRemoteId)) {
      score += 50;
    }
    if (summonSpec.roleTag && summonTags.includes(normalizeLookupKey(summonSpec.roleTag))) {
      score += 40;
    }
    if (terms.some((t) => nameKey.includes(t) || summonTags.some((st) => st.includes(t)))) {
      score += 30;
    }
    if (score > 0) scored.push({ actor, score });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.map((s) => s.actor);
}

export async function summonCompanionActor(casterActor, item, targetActor, { count = 1, animation = 'magic1' } = {}) {
  if (!targetActor) return { summoned: false, reason: 'no-target-actor' };
  const scene = globalThis.canvas?.scene;
  if (!scene) return { summoned: false, reason: 'no-active-scene' };

  const activeToken =
    casterActor?.getActiveTokens?.()?.[0] ||
    globalThis.canvas?.tokens?.controlled?.[0] ||
    null;

  if (globalThis.Portal) {
    try {
      const portal = new globalThis.Portal()
        .addCreature(targetActor)
        .range(15)
        .origin(activeToken || casterActor);
      const created = await portal.spawn();
      return { summoned: true, via: 'portal-lib', tokens: created || [] };
    } catch (err) {
      console.warn('SwadeTools | Portal summon fallback acionado:', err);
    }
  }

  const gridSize = Number(scene.grid?.size || 100);
  const baseX = Number(activeToken?.x ?? gridSize * 2);
  const baseY = Number(activeToken?.y ?? gridSize * 2);
  const tokenDocs = [];

  for (let i = 0; i < Math.max(1, count); i += 1) {
    const tokenProto =
      typeof targetActor.getTokenDocument === 'function'
        ? await targetActor.getTokenDocument({
            x: baseX + gridSize * (i + 1),
            y: baseY,
          })
        : {
            name: targetActor.name,
            actorId: targetActor.id,
            x: baseX + gridSize * (i + 1),
            y: baseY,
          };
    tokenDocs.push(typeof tokenProto.toObject === 'function' ? tokenProto.toObject() : tokenProto);
  }

  const created = await scene.createEmbeddedDocuments('Token', tokenDocs);

  // Play optional Sequencer portal effect when available
  if (globalThis.Sequence && created?.length) {
    try {
      const aeAnimFn = globalThis.AECONSTS?.animationFunctions?.[animation]?.fn;
      if (typeof aeAnimFn === 'function') {
        for (const tok of created) {
          await aeAnimFn({ x: tok.x + gridSize / 2, y: tok.y + gridSize / 2 }, tok.object || tok);
        }
      }
    } catch {}
  }

  return { summoned: true, via: 'scene-token', tokens: created || [] };
}

export class EvocationBridge {
  async promptAndSummon(casterActor, item) {
    const summonSpec = item?.flags?.[MODULE_ID]?.summon || inferEvocationConfig({ name: item?.name });
    const ownerRemoteId = casterActor?.flags?.[MODULE_ID]?.actorId
      ? String(casterActor.flags[MODULE_ID].actorId)
      : '';
    const allActors = globalThis.game?.actors ? Array.from(globalThis.game.actors) : [];
    const matches = findSummonableActors(allActors, summonSpec || {}, ownerRemoteId);
    const pool = matches.length ? matches : allActors.filter((a) => a.id !== casterActor?.id && a.type !== 'group');

    if (!pool.length) {
      globalThis.ui?.notifications?.warn?.('Nenhum ator compatível disponível no mundo para invocação.');
      return null;
    }

    if (pool.length === 1) {
      return summonCompanionActor(casterActor, item, pool[0], summonSpec || {});
    }

    const DialogV2 = globalThis.foundry?.applications?.api?.DialogV2;
    if (!DialogV2) {
      return summonCompanionActor(casterActor, item, pool[0], summonSpec || {});
    }

    const opts = pool
      .slice(0, 40)
      .map((a) => `<option value="${a.id}">${a.name} (${a.type})</option>`)
      .join('');

    const pickedId = await DialogV2.wait({
      window: { title: `Invocar — ${item.name}` },
      content: `
        <div class="form-group">
          <label>Escolha a criatura / aliado a invocar:</label>
          <select name="actorId" style="width:100%;margin-top:6px;">${opts}</select>
        </div>
      `,
      buttons: [
        {
          action: 'summon',
          label: 'Invocar',
          default: true,
          callback: (_ev, btn, dlg) => dlg.element.querySelector('select[name="actorId"]')?.value || '',
        },
        { action: 'cancel', label: 'Cancelar', callback: () => '' },
      ],
    });

    if (!pickedId) return null;
    const chosen = globalThis.game?.actors?.get?.(pickedId);
    if (!chosen) return null;
    return summonCompanionActor(casterActor, item, chosen, summonSpec || {});
  }
}
