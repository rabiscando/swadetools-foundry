import { isCampaignMaster } from '../api/swadetools-client.mjs';
import { MODULE_ID, SERVER_PRESETS } from '../constants.mjs';
import { resolvePowerSkillForItems } from '../converters/actor-converter.mjs';
import {
  buildPowerModifierEffects,
  filterApplicablePowerModifiers,
  isNonFirearmMeleeOrThrownWeapon,
  resolvePowerModifiers,
} from '../converters/item-converter.mjs';
import { convertToCardsDeck } from '../converters/misc-converter.mjs';
import {
  computeManagedEffectDiff,
  isLocalSwadeToolsUrl,
  mergeNonDestructiveEffects,
  normalizeFoundryBuiltinIconPath,
  reconcileManagedActiveEffects,
  resolveEffectiveBaseUrl,
  rewriteLegacyLocalSwadeToolsUrl,
} from '../converters/utils.mjs';
import { buildAutoAnimationsFlag } from '../fx/aa-preset-builder.mjs';
import {
  DEFAULT_POWER_ICON,
  isGenericPlaceholderIcon,
  isLegacyGameIconPath,
  resolveSmartIconUrl,
} from '../fx/icon-resolver.mjs';
import {
  applyCoinsUpdateToActor,
  computeTotalCurrencyValue,
  findBaseCurrency,
  getActiveCurrenciesList,
  isMultiCurrencyMode,
  migrateActorLegacySfcToNative,
  nativeActorCoinsToSwadeTools,
  normalizeCoinMapToWorld,
  swadeToolsCoinsToNativeState,
  syncActorPhysicalCurrencyItems,
} from './currency-engine.mjs';

export const EXTERNAL_SFC_MODULE_ID = 'sfc';

export {
  applyCoinsUpdateToActor,
  computeTotalCurrencyValue,
  getActiveCurrenciesList,
  isMultiCurrencyMode,
  migrateActorLegacySfcToNative,
  nativeActorCoinsToSwadeTools,
  swadeToolsCoinsToNativeState,
};

export const PTBR_CORE_SKILLS = 'Atletismo, Conhecimento Comum, Perceber, Persuasão, Furtividade';

export const ACTION_DECK_SOURCES = Object.freeze({
  default: { source: 'swade', id: 'PgR4z8eSTmv06nKY', nameMatch: /swade|padr[aã]o|baralho de a[cç][aã]o/i },
  swade: { source: 'swade', id: 'PgR4z8eSTmv06nKY', nameMatch: /swade|padr[aã]o|baralho de a[cç][aã]o/i },
  pgr4z8estmv06nky: { source: 'swade', id: 'PgR4z8eSTmv06nKY', nameMatch: /swade|baralho de a[cç][aã]o/i },
  deadlands: { source: 'deadlands', id: 'psZsEuSCiMBHEBUf', nameMatch: /deadlands|faroeste/i },
  pszseuscimbhebuf: { source: 'deadlands', id: 'psZsEuSCiMBHEBUf', nameMatch: /deadlands/i },
  swpf: { source: 'swpf', id: 'mCvaVL1A7Cc7dHix', nameMatch: /pathfinder|swpf/i },
  'savage-pathfinder': { source: 'swpf', id: 'mCvaVL1A7Cc7dHix', nameMatch: /pathfinder|swpf/i },
  mcvavl1a7cc7dhix: { source: 'swpf', id: 'mCvaVL1A7Cc7dHix', nameMatch: /pathfinder|swpf/i },
  sprawlrunners: { source: 'sprawlrunners', nameMatch: /sprawlrunner/i },
  'sprawlrunners-action': { source: 'sprawlrunners', id: 'sprawlrunners-action', nameMatch: /baralho de a[cç][aã]o de sprawlrunners/i },
  cejgq7dxvupyskt7: { source: 'sprawlrunners', id: 'cEJgQ7DXvuPYSkT7', nameMatch: /sprawlrunner/i },
  'crystal-heart': { source: 'crystal-heart', id: 'ch_action_deck_001', nameMatch: /crystal heart/i },
  ch_action_deck_001: { source: 'crystal-heart', id: 'ch_action_deck_001', nameMatch: /crystal heart/i },
  'sombras-de-cthulhu': { source: 'sombras-de-cthulhu', id: 'sombras-de-cthulhu-action', nameMatch: /sombras de cthulhu/i },
  'sombras-de-cthulhu-action': { source: 'sombras-de-cthulhu', id: 'sombras-de-cthulhu-action', nameMatch: /sombras de cthulhu/i },
  wiseguys: { source: 'wiseguys', id: 'wiseguys-action', nameMatch: /wiseguys/i },
  'wiseguys-action': { source: 'wiseguys', id: 'wiseguys-action', nameMatch: /wiseguys/i },
  'sol-a-vapor': { source: 'sol-a-vapor', id: 'sol-a-vapor-action', nameMatch: /sol a vapor/i },
  'sol-a-vapor-action': { source: 'sol-a-vapor', id: 'sol-a-vapor-action', nameMatch: /sol a vapor/i },
  shadowrun: { source: 'shadowrun', id: 'shadowrun-action', nameMatch: /shadowrun/i },
  'shadowrun-action': { source: 'shadowrun', id: 'shadowrun-action', nameMatch: /shadowrun/i },
  'mergulhadores-de-fendas': { source: 'mergulhadores-de-fendas', id: 'mergulhadores-de-fendas-action', nameMatch: /mergulhadores de fendas/i },
  'mergulhadores-de-fendas-action': { source: 'mergulhadores-de-fendas', id: 'mergulhadores-de-fendas-action', nameMatch: /mergulhadores de fendas/i },
});

const ADVENTURE_DECK_SOURCES = Object.freeze({
  base: { source: 'aventura-swade', fallbackSource: 'swade', id: 'adv_swade_deck', nameMatch: /baralho de aventura swade|aventura.*(b[aá]sic|swade)|swade.*adventure/i },
  exp_br: { source: 'aventura-expansao-br', id: 'adv_expbr_deck', nameMatch: /expans[aã]o.*br|adventure.*br/i },
  deadlands: { source: 'aventura-deadlands', fallbackSource: 'deadlands', id: 'adv_dl_deck', nameMatch: /deadlands.*aventura|aventura.*deadlands/i },
  'mergulhadores-de-fendas': { source: 'mergulhadores-de-fendas', id: 'mergulhadores-de-fendas-aventura', nameMatch: /mergulhadores/i },
  shadowrun: { source: 'shadowrun', id: 'shadowrun-aventura', nameMatch: /shadowrun/i },
  'sol-a-vapor': { source: 'sol-a-vapor', id: 'sol-a-vapor-aventura', nameMatch: /sol a vapor/i },
  'sombras-de-cthulhu': { source: 'sombras-de-cthulhu', id: 'sombras-de-cthulhu-aventura', nameMatch: /sombras de cthulhu/i },
  sprawlrunners: { source: 'sprawlrunners', id: 'sprawlrunners-aventura', nameMatch: /sprawlrunners/i },
  wiseguys: { source: 'wiseguys', id: 'wiseguys-aventura', nameMatch: /wiseguys/i },
});

const EXTRA_SWADE_SETTING_MAP = Object.freeze([
  ['hardChoices', 'hardChoices'],
  ['dumbLuck', 'dumbLuck'],
  ['unarmoredHero', 'unarmoredHero'],
  ['heroesNeverDie', 'heroesNeverDie'],
  ['alwaysGeneralPP', 'alwaysGeneralPP'],
  ['applyEncumbrance', 'applyEncumbrance'],
]);

export class WorldRulesBridge {
  #client;
  #settings;
  #actors;
  #cards;
  #modules;
  #isGM;
  #onChanged;
  #createCardsDoc;
  #lastRulesHash = '';

  constructor({
    client = null,
    settings = globalThis.game?.settings,
    actors = () => (globalThis.game?.actors ? Array.from(globalThis.game.actors) : []),
    cards = () => (globalThis.game?.cards ? Array.from(globalThis.game.cards) : []),
    modules = globalThis.game?.modules,
    isGM = () => Boolean(globalThis.game?.user?.isGM),
    onChanged = null,
    createCardsDoc = null,
  } = {}) {
    this.#client = client;
    this.#settings = settings;
    this.#actors = actors;
    this.#cards = cards;
    this.#modules = modules;
    this.#isGM = isGM;
    this.#onChanged = onChanged;
    this.#createCardsDoc = createCardsDoc;
  }

  isConflictingSfcActive() {
    return Boolean(this.#modules?.get?.(EXTERNAL_SFC_MODULE_ID)?.active);
  }

  _hasSetting(namespace, key) {
    const map = this.#settings?.settings;
    if (map && typeof map.has === 'function') return map.has(`${namespace}.${key}`);
    return false;
  }

  _getSetting(namespace, key, fallback = null) {
    try {
      if (this.#settings?.settings && !this._hasSetting(namespace, key)) return fallback;
      const val = this.#settings?.get?.(namespace, key);
      return val === undefined ? fallback : val;
    } catch {
      return fallback;
    }
  }

  async _setSetting(namespace, key, value) {
    if (!this.#isGM()) return false;
    if (this.#settings?.settings && !this._hasSetting(namespace, key)) return false;
    const current = this._getSetting(namespace, key, undefined);
    if (JSON.stringify(current) === JSON.stringify(value)) return false;
    await this.#settings.set(namespace, key, value);
    return true;
  }

  getWorldRulesState() {
    const linkedCampaignId = String(this._getSetting(MODULE_ID, 'linkedCampaignId', '') || '');
    const worldCurrencyConfig = this._getSetting(MODULE_ID, 'worldCurrencyConfig', null);
    const campaignRulesRaw = this._getSetting(MODULE_ID, 'worldCampaignRules', {}) || {};
    const sfcConflictActive = this.isConflictingSfcActive();
    const activeCurrencies = getActiveCurrenciesList(worldCurrencyConfig);
    const isMultiCurrency = isMultiCurrencyMode(worldCurrencyConfig);
    const usePhysicalCoins = Boolean(this._getSetting(MODULE_ID, 'rulePhysicalCurrencyItems', true));

    const actionDeckId = String(this._getSetting('swade', 'actionDeck', '') || '');
    const cardsList = typeof this.#cards === 'function' ? this.#cards() : [];
    const activeDeck = actionDeckId ? cardsList.find((c) => c.id === actionDeckId || c._id === actionDeckId) : null;

    return {
      linkedCampaignId,
      sfcConflictActive,
      worldCurrencyConfig,
      activeCurrencies,
      isMultiCurrency,
      currencyMode: isMultiCurrency ? 'multi' : 'single',
      usePhysicalCoins,
      ptBrCoreSkills: Boolean(this._getSetting(MODULE_ID, 'rulePtBrCoreSkills', true)),
      actionDeckId,
      actionDeckName: activeDeck?.name || '',
      houseRules: {
        comfortableContainer: Boolean(this._getSetting(MODULE_ID, 'ruleComfortableContainer', false)),
        bankingSystem: Boolean(this._getSetting(MODULE_ID, 'ruleBankingSystem', false)),
        ammoDie: Boolean(this._getSetting(MODULE_ID, 'ruleAmmoDie', false)),
        allowBackgroundEdgesOnAdvance: Boolean(
          this._getSetting(MODULE_ID, 'ruleAllowBackgroundEdgesOnAdvance', false)
        ),
        physicalCurrencyItems: usePhysicalCoins,
        autoConsumeAmmo: Boolean(this._getSetting(MODULE_ID, 'ruleAutoConsumeAmmo', true)),
        targetEffectsChat: Boolean(this._getSetting(MODULE_ID, 'ruleTargetEffectsChat', true)),
        nativeAuraEngine: Boolean(this._getSetting(MODULE_ID, 'ruleNativeAuraEngine', true)),
        autoAnimationsFx: Boolean(this._getSetting(MODULE_ID, 'ruleAutoAnimationsFx', true)),
        smartIcons: Boolean(this._getSetting(MODULE_ID, 'ruleSmartIcons', true)),
        sanitySystem: Boolean(
          this._hasSetting(MODULE_ID, 'ruleSanitySystem')
            ? this._getSetting(MODULE_ID, 'ruleSanitySystem', false)
            : campaignRulesRaw.sanitySystem
        ),
        wealthSystem: Boolean(
          this._hasSetting(MODULE_ID, 'ruleWealthSystem')
            ? this._getSetting(MODULE_ID, 'ruleWealthSystem', false)
            : (campaignRulesRaw.wealthSystem || this._getSetting('swade', 'wealthType', 'currency') === 'wealthDie')
        ),
      },
      swadeRules: {
        noPowerPoints: Boolean(this._getSetting('swade', 'noPowerPoints', false)),
        jokersWild: Boolean(this._getSetting('swade', 'jokersWild', true)),
        conviction: Boolean(this._getSetting('swade', 'enableConviction', false)),
        grittyDamage: Boolean(this._getSetting('swade', 'grittyDamage', false)),
        woundCap: Boolean(this._getSetting('swade', 'woundCap', false)),
        enableWoundPace: Boolean(this._getSetting('swade', 'enableWoundPace', true)),
        applyEncumbrance: Boolean(this._getSetting('swade', 'applyEncumbrance', false)),
        hardChoices: Boolean(this._getSetting('swade', 'hardChoices', false)),
        dumbLuck: Boolean(this._getSetting('swade', 'dumbLuck', false)),
        unarmoredHero: Boolean(this._getSetting('swade', 'unarmoredHero', false)),
        heroesNeverDie: Boolean(this._getSetting('swade', 'heroesNeverDie', false)),
        alwaysGeneralPP: Boolean(this._getSetting('swade', 'alwaysGeneralPP', false)),
        armorStacking: String(this._getSetting('swade', 'armorStacking', 'core') || 'core'),
        wealthType: String(this._getSetting('swade', 'wealthType', 'currency') || 'currency'),
      },
      campaignRules: {
        bloodGuts: campaignRulesRaw.bloodGuts !== undefined ? Boolean(campaignRulesRaw.bloodGuts) : true,
        hardToKill: campaignRulesRaw.hardToKill !== undefined ? Boolean(campaignRulesRaw.hardToKill) : true,
        fanatics: Boolean(campaignRulesRaw.fanatics),
        noBennies: Boolean(campaignRulesRaw.noBennies),
        highAdventure: Boolean(campaignRulesRaw.highAdventure),
        duels: Boolean(campaignRulesRaw.duels),
        shoddyEquipment: Boolean(campaignRulesRaw.shoddyEquipment),
        sanitySystem: Boolean(
          this._hasSetting(MODULE_ID, 'ruleSanitySystem')
            ? this._getSetting(MODULE_ID, 'ruleSanitySystem', false)
            : campaignRulesRaw.sanitySystem
        ),
        wealthSystem: Boolean(
          this._hasSetting(MODULE_ID, 'ruleWealthSystem')
            ? this._getSetting(MODULE_ID, 'ruleWealthSystem', false)
            : (campaignRulesRaw.wealthSystem || this._getSetting('swade', 'wealthType', 'currency') === 'wealthDie')
        ),
        knockback: Boolean(campaignRulesRaw.knockback),
        swpfClassFeatures: Boolean(campaignRulesRaw.swpfClassFeatures),
        riftDiverSystem: Boolean(campaignRulesRaw.riftDiverSystem),
        adventureCards: Boolean(campaignRulesRaw.adventureCards),
        adventureDecks: Array.isArray(campaignRulesRaw.adventureDecks) ? campaignRulesRaw.adventureDecks : [],
      },
    };
  }

  async _ensureActionDiscardPile(cardsList = []) {
    const currentPileId = String(this._getSetting('swade', 'actionDeckDiscardPile', '') || '');
    if (currentPileId && cardsList.some((c) => c.id === currentPileId || c._id === currentPileId)) {
      return currentPileId;
    }
    const existingPile = cardsList.find(
      (c) => c.type === 'pile' && /action.*discard|descarte/i.test(String(c.name || ''))
    );
    if (existingPile) {
      const id = String(existingPile.id || existingPile._id);
      await this._setSetting('swade', 'actionDeckDiscardPile', id);
      return id;
    }
    const creator =
      this.#createCardsDoc ||
      ((data) => (globalThis.CONFIG?.Cards?.documentClass || globalThis.Cards)?.create?.(data));
    if (!creator) return null;
    try {
      const pile = await creator({ name: 'Action Cards Discard Pile', type: 'pile' });
      const pileId = pile?.id || pile?._id;
      if (pileId) {
        await this._setSetting('swade', 'actionDeckDiscardPile', String(pileId));
        return String(pileId);
      }
    } catch {}
    return null;
  }

  async syncAdventureDecksToFoundry(adventureDecks = []) {
    if (!this.#isGM() || !Array.isArray(adventureDecks) || !adventureDecks.length) return [];
    const cardsList = typeof this.#cards === 'function' ? this.#cards() : [];
    const creator =
      this.#createCardsDoc ||
      ((data) => (globalThis.CONFIG?.Cards?.documentClass || globalThis.Cards)?.create?.(data));
    const synced = [];

    for (const key of adventureDecks) {
      const rawKey = String(key || '').trim();
      const normKey = rawKey.toLowerCase();
      if (!normKey) continue;
      const canonicalMatch = rawKey.match(/^decks:([a-z0-9-]+):(.+)$/i);
      const spec = canonicalMatch
        ? {
            source: canonicalMatch[1].toLowerCase(),
            id: canonicalMatch[2],
            nameMatch: /baralho|aventura|adventure/i,
          }
        : ADVENTURE_DECK_SOURCES[normKey] || { source: normKey, nameMatch: /aventura|adventure/i };
      let deck = cardsList.find(
        (c) =>
          c.type === 'deck' &&
          (c.flags?.[MODULE_ID]?.adventureDeckKey === normKey ||
            (spec.id && c.flags?.[MODULE_ID]?.sourceId === spec.id) ||
            (/aventura|adventure/i.test(String(c.name || '')) && spec.nameMatch.test(String(c.name || ''))))
      );

      if (!deck && creator && this.#client?.isAuthenticated && typeof this.#client.getCompendium === 'function') {
        try {
          const filterAdventure = (list = []) => (list || []).filter((d) => {
            if (!d || d.deleted || d.archived) return false;
            const dType = String(d.deckType || d.type || '').toLowerCase();
            if (dType === 'action' || dType === 'status') return false;
            return dType === 'adventure' || /aventura|adventure/i.test(`${d.name || ''} ${d.id || ''}`);
          });
          const pickMatched = (candidates = []) =>
            (spec.id && candidates.find((d) => String(d.id || '').toLowerCase() === String(spec.id).toLowerCase())) ||
            candidates.find((d) => spec.nameMatch.test(`${d.name || ''} ${d.id || ''}`)) ||
            null;

          let usedSource = spec.source;
          const rawDecks = await this.#client.getCompendium('decks', spec.source).catch(() => []);
          const advCandidates = filterAdventure(rawDecks);
          let targetRaw = pickMatched(advCandidates);
          if (!targetRaw && spec.fallbackSource) {
            const fallbackRaw = await this.#client.getCompendium('decks', spec.fallbackSource).catch(() => []);
            const fallbackCandidates = filterAdventure(fallbackRaw);
            const fallbackMatched = pickMatched(fallbackCandidates);
            if (fallbackMatched || (!advCandidates.length && fallbackCandidates.length)) {
              targetRaw = fallbackMatched || fallbackCandidates[0];
              usedSource = spec.fallbackSource;
            }
          }
          if (!targetRaw) {
            targetRaw = advCandidates[0] || null;
          }
          if (targetRaw) {
            const deckDocData = convertToCardsDeck(
              { ...targetRaw, source: targetRaw.source || usedSource },
              { baseUrl: this.#client.baseUrl }
            );
            deckDocData.flags = deckDocData.flags || {};
            deckDocData.flags[MODULE_ID] = { ...(deckDocData.flags[MODULE_ID] || {}), adventureDeckKey: normKey };
            deck = await creator(deckDocData);
            if (deck) cardsList.push(deck);
          }
        } catch {}
      }

      if (deck) synced.push(deck.name || normKey);
    }
    return synced;
  }

  _repairCoreSkillsCompendiumIfMissing() {
    const packs = globalThis.game?.packs;
    if (!packs || typeof packs.get !== 'function') return null;
    const current = String(this._getSetting('swade', 'coreSkillsCompendium', '') || '');
    if (current && packs.get(current)) return null;
    const candidates = ['swade-core-rules-ptbr.swade-skills', 'swpf-core-rules-ptbr.swpf-skills', 'swade.skills'];
    const fallback = candidates.find((id) => packs.get(id)) || null;
    return fallback ? this._setSetting('swade', 'coreSkillsCompendium', fallback) : null;
  }

  async syncPtBrCoreSkillsIfEnabled(forceValue = null) {
    if (!this.#isGM()) return false;
    await this._repairCoreSkillsCompendiumIfMissing();
    const enabled =
      forceValue !== null ? Boolean(forceValue) : Boolean(this._getSetting(MODULE_ID, 'rulePtBrCoreSkills', true));
    if (!enabled) return false;

    await this._setSetting('swade', 'coreSkills', PTBR_CORE_SKILLS);
    await this._setSetting('swade', 'parryBaseSkill', 'Lutar');
    await this._setSetting('swade', 'parryBaseSwid', 'lutar');
    return true;
  }

  async syncActionDeckToFoundry(actionDeckKey, campaignId = null) {
    if (!this.#isGM() || !actionDeckKey) return null;
    const rawKey = String(actionDeckKey).trim();
    const normKey = rawKey.toLowerCase();
    const canonicalMatch = rawKey.match(/^decks:([a-z0-9-]+):(.+)$/i);
    const spec = canonicalMatch
      ? {
          source: canonicalMatch[1].toLowerCase(),
          id: canonicalMatch[2],
          nameMatch: /baralho de a[cç][aã]o|action/i,
        }
      : ACTION_DECK_SOURCES[normKey] || null;

    const cardsList = typeof this.#cards === 'function' ? this.#cards() : [];
    const findDeck = (arr, targetSpec, targetRaw = null) =>
      arr.find((c) => {
        if (c.type !== 'deck') return false;
        const sid = String(c.flags?.[MODULE_ID]?.sourceId || '');
        if (targetRaw?.id && sid && sid === String(targetRaw.id)) return true;
        if (targetSpec?.id && sid && sid.toLowerCase() === String(targetSpec.id).toLowerCase()) return true;
        if (targetSpec?.source && c.flags?.[MODULE_ID]?.source === targetSpec.source && targetSpec.nameMatch?.test(String(c.name || ''))) {
          return true;
        }
        if (targetRaw?.name && String(c.name || '').toLowerCase() === String(targetRaw.name).toLowerCase()) return true;
        return Boolean(targetSpec?.nameMatch?.test(String(c.name || '')) && !/aventura|adventure/i.test(String(c.name || '')));
      });

    let deck = spec ? findDeck(cardsList, spec) : findDeck(cardsList, { id: rawKey });
    if (!deck && this.#client?.isAuthenticated) {
      let targetRaw = null;
      const effCampaignId = campaignId || String(this._getSetting(MODULE_ID, 'linkedCampaignId', '') || '');
      if (effCampaignId && typeof this.#client.getCampaignAvailableDecks === 'function') {
        try {
          const available = await this.#client.getCampaignAvailableDecks(effCampaignId, { includeCards: true });
          targetRaw = (available || []).find((d) => {
            if (!d || d.deleted) return false;
            const dType = String(d.deckType || d.type || '').toLowerCase();
            if (dType && dType !== 'action') return false;
            return (
              String(d.selectorValue || '').toLowerCase() === normKey ||
              String(d.id || '').toLowerCase() === normKey ||
              (spec?.id && String(d.id || '').toLowerCase() === String(spec.id).toLowerCase()) ||
              (!spec?.id && spec?.source && String(d.setting || '').toLowerCase() === spec.source && !/aventura|adventure/i.test(String(d.name || '')))
            );
          }) || null;
        } catch {}
      }

      if (!targetRaw && spec && typeof this.#client.getCompendium === 'function') {
        try {
          const rawDecks = await this.#client.getCompendium('decks', spec.source);
          const candidates = (rawDecks || []).filter((d) => {
            if (!d || d.deleted || d.archived) return false;
            const dType = String(d.deckType || d.type || '').toLowerCase();
            if (dType === 'adventure' || dType === 'status') return false;
            return dType === 'action' || !/aventura|adventure/i.test(`${d.name || ''} ${d.id || ''}`);
          });
          targetRaw =
            (spec.id && candidates.find((d) => String(d.id || '').toLowerCase() === String(spec.id).toLowerCase())) ||
            candidates.find((d) => spec.nameMatch?.test(`${d.name || ''} ${d.id || ''}`)) ||
            candidates[0] ||
            null;
        } catch {}
      }

      if (targetRaw) {
        deck = findDeck(cardsList, spec, targetRaw);
      }
      if (!deck && targetRaw) {
        const deckDocData = convertToCardsDeck(
          { ...targetRaw, source: targetRaw.source || spec?.source || 'swade' },
          { baseUrl: this.#client.baseUrl }
        );
        const creator =
          this.#createCardsDoc ||
          ((data) => (globalThis.CONFIG?.Cards?.documentClass || globalThis.Cards)?.create?.(data));
        if (creator) deck = await creator(deckDocData);
      }
    }

    const deckId = deck?.id || deck?._id;
    if (deckId) {
      await this._setSetting('swade', 'actionDeck', String(deckId));
      await this._ensureActionDiscardPile(cardsList);
      return { deckId: String(deckId), deckName: deck.name || '' };
    }
    return null;
  }

  async _ensureSanitySettingField(enabled) {
    if (!enabled || !this.#isGM() || !this._hasSetting('swade', 'settingFields')) return false;
    const raw = this._getSetting('swade', 'settingFields', null) || {};
    const actorFields = raw.actor && typeof raw.actor === 'object' ? { ...raw.actor } : {};
    if (actorFields.sanity) return false;
    actorFields.sanity = { label: 'Sanidade', dtype: 'Number', hasMaxValue: true };
    const nextFields = { ...raw, actor: actorFields };
    return this._setSetting('swade', 'settingFields', nextFields);
  }

  async onWorldSettingsChanged() {
    if (!this.#isGM()) return;
    await this._repairCoreSkillsCompendiumIfMissing();
    const state = this.getWorldRulesState();
    if (state.houseRules.ammoDie) {
      await this._setSetting('swade', 'ammoManagement', true);
      await this._setSetting('swade', 'ammoFromInventory', false);
    } else if (state.houseRules.autoConsumeAmmo) {
      await this._setSetting('swade', 'ammoManagement', true);
      await this._setSetting('swade', 'ammoFromInventory', true);
      await this._setSetting('swade', 'npcAmmo', true);
    }

    const prevCampaignRules = this._getSetting(MODULE_ID, 'worldCampaignRules', {}) || {};
    const nextCampaignRules = {
      ...prevCampaignRules,
      sanitySystem: Boolean(state.houseRules.sanitySystem),
      wealthSystem: Boolean(state.houseRules.wealthSystem),
    };
    await this._setSetting(MODULE_ID, 'worldCampaignRules', nextCampaignRules);

    if (state.houseRules.wealthSystem) {
      await this._setSetting('swade', 'wealthType', 'wealthDie');
    } else if (this._getSetting('swade', 'wealthType', 'currency') === 'wealthDie') {
      await this._setSetting('swade', 'wealthType', 'currency');
    }
    if (state.houseRules.sanitySystem) {
      await this._ensureSanitySettingField(true);
    }
    this.#onChanged?.(this.getWorldRulesState());
  }

  async applyRulesConfigToFoundry(rulesConfig = {}) {
    if (!rulesConfig || typeof rulesConfig !== 'object' || !this.#isGM()) return false;

    const prevCampaignRules = this._getSetting(MODULE_ID, 'worldCampaignRules', {}) || {};
    const sr = rulesConfig.settingRules && typeof rulesConfig.settingRules === 'object' ? rulesConfig.settingRules : {};
    const nextSanity =
      sr.sanitySystem !== undefined
        ? Boolean(sr.sanitySystem)
        : rulesConfig.sanitySystem !== undefined
          ? Boolean(rulesConfig.sanitySystem)
          : undefined;
    const nextWealth =
      sr.wealthSystem !== undefined
        ? Boolean(sr.wealthSystem)
        : rulesConfig.wealthSystem !== undefined
          ? Boolean(rulesConfig.wealthSystem)
          : undefined;

    const houseUpdates = [
      ['ruleComfortableContainer', Boolean(rulesConfig.comfortableContainer === true)],
      ['ruleBankingSystem', Boolean(rulesConfig.bankingSystem === true)],
      ['ruleAmmoDie', Boolean(rulesConfig.ammoDie === true)],
      ['ruleAllowBackgroundEdgesOnAdvance', Boolean(rulesConfig.allowBackgroundEdgesOnAdvance === true)],
      ...(nextSanity !== undefined ? [['ruleSanitySystem', nextSanity]] : []),
      ...(nextWealth !== undefined ? [['ruleWealthSystem', nextWealth]] : []),
      ...(rulesConfig.physicalCurrencyItems !== undefined
        ? [['rulePhysicalCurrencyItems', Boolean(rulesConfig.physicalCurrencyItems !== false)]]
        : []),
      ...(rulesConfig.autoConsumeAmmo !== undefined
        ? [['ruleAutoConsumeAmmo', Boolean(rulesConfig.autoConsumeAmmo !== false)]]
        : []),
      ...(rulesConfig.targetEffectsChat !== undefined
        ? [['ruleTargetEffectsChat', Boolean(rulesConfig.targetEffectsChat !== false)]]
        : []),
      ...(rulesConfig.nativeAuraEngine !== undefined
        ? [['ruleNativeAuraEngine', Boolean(rulesConfig.nativeAuraEngine !== false)]]
        : []),
      ...(rulesConfig.autoAnimationsFx !== undefined
        ? [['ruleAutoAnimationsFx', Boolean(rulesConfig.autoAnimationsFx !== false)]]
        : []),
      ...(rulesConfig.smartIcons !== undefined
        ? [['ruleSmartIcons', Boolean(rulesConfig.smartIcons !== false)]]
        : []),
    ];

    for (const [key, val] of houseUpdates) {
      await this._setSetting(MODULE_ID, key, val);
    }

    const nextCampaignRules = {
      ...prevCampaignRules,
      ...(rulesConfig.bloodGuts !== undefined ? { bloodGuts: Boolean(rulesConfig.bloodGuts) } : {}),
      ...(rulesConfig.hardToKill !== undefined ? { hardToKill: Boolean(rulesConfig.hardToKill) } : {}),
      ...(rulesConfig.fanatics !== undefined ? { fanatics: Boolean(rulesConfig.fanatics) } : {}),
      ...(rulesConfig.noBennies !== undefined ? { noBennies: Boolean(rulesConfig.noBennies) } : {}),
      ...(rulesConfig.adventureCards !== undefined ? { adventureCards: Boolean(rulesConfig.adventureCards) } : {}),
      ...(Array.isArray(rulesConfig.adventureDecks) ? { adventureDecks: rulesConfig.adventureDecks } : {}),
      ...(sr.highAdventure !== undefined ? { highAdventure: Boolean(sr.highAdventure) } : {}),
      ...(sr.duels !== undefined ? { duels: Boolean(sr.duels) } : {}),
      ...(sr.shoddyEquipment !== undefined ? { shoddyEquipment: Boolean(sr.shoddyEquipment) } : {}),
      ...(nextSanity !== undefined ? { sanitySystem: nextSanity } : {}),
      ...(nextWealth !== undefined ? { wealthSystem: nextWealth } : {}),
      ...(sr.knockback !== undefined ? { knockback: Boolean(sr.knockback) } : {}),
      ...(sr.swpfClassFeatures !== undefined ? { swpfClassFeatures: Boolean(sr.swpfClassFeatures) } : {}),
      ...(sr.riftDiverSystem !== undefined ? { riftDiverSystem: Boolean(sr.riftDiverSystem) } : {}),
    };
    await this._setSetting(MODULE_ID, 'worldCampaignRules', nextCampaignRules);

    if (nextWealth === true) {
      await this._setSetting('swade', 'wealthType', 'wealthDie');
    } else if (nextWealth === false && this._getSetting('swade', 'wealthType', 'currency') === 'wealthDie') {
      await this._setSetting('swade', 'wealthType', 'currency');
    }
    if (nextSanity === true) {
      await this._ensureSanitySettingField(true);
    }

    if (sr.noPowerPoints !== undefined) await this._setSetting('swade', 'noPowerPoints', Boolean(sr.noPowerPoints));
    if (sr.jokersWild !== undefined) await this._setSetting('swade', 'jokersWild', Boolean(sr.jokersWild));
    if (sr.conviction !== undefined) await this._setSetting('swade', 'enableConviction', Boolean(sr.conviction));
    if (sr.grittyDamage !== undefined) await this._setSetting('swade', 'grittyDamage', Boolean(sr.grittyDamage));
    if (rulesConfig.woundLimit !== undefined) await this._setSetting('swade', 'woundCap', Boolean(rulesConfig.woundLimit));
    if (rulesConfig.woundPenalties !== undefined) {
      await this._setSetting('swade', 'enableWoundPace', Boolean(rulesConfig.woundPenalties));
    }
    for (const [srcKey, swadeKey] of EXTRA_SWADE_SETTING_MAP) {
      if (sr[srcKey] !== undefined) await this._setSetting('swade', swadeKey, Boolean(sr[srcKey]));
    }
    if (sr.swpfClassFeatures === true) {
      await this._setSetting('swade', 'armorStacking', 'swpf');
    } else if (sr.armorStacking !== undefined) {
      await this._setSetting('swade', 'armorStacking', String(sr.armorStacking || 'core'));
    }

    if (rulesConfig.noBennies === true) {
      await this._setSetting('swade', 'staticGmBennies', true);
      await this._setSetting('swade', 'gmBennies', 0);
    } else if (rulesConfig.noBennies === false && prevCampaignRules.noBennies === true) {
      await this._setSetting('swade', 'staticGmBennies', false);
    }

    if (rulesConfig.ammoDie === true) {
      await this._setSetting('swade', 'ammoManagement', true);
      await this._setSetting('swade', 'ammoFromInventory', false);
    } else if (rulesConfig.ammoDie === false && this._getSetting('swade', 'ammoManagement', false) === true && this._getSetting('swade', 'ammoFromInventory', false) === false) {
      // Leave SWADE's ammoFromInventory untouched if GM uses manual inventory tracking, only disable automatic ammoManagement if previously enabled without inventory tracking
      await this._setSetting('swade', 'ammoManagement', false);
    }

    if (rulesConfig.ptBrCoreSkills !== undefined) {
      await this._setSetting(MODULE_ID, 'rulePtBrCoreSkills', Boolean(rulesConfig.ptBrCoreSkills));
    }
    await this.syncPtBrCoreSkillsIfEnabled(rulesConfig.ptBrCoreSkills ?? null);

    const linkedCampaignId = String(this._getSetting(MODULE_ID, 'linkedCampaignId', '') || '') || null;
    if (rulesConfig.actionDeck) {
      await this.syncActionDeckToFoundry(rulesConfig.actionDeck, linkedCampaignId);
    }
    if (rulesConfig.adventureCards === true && Array.isArray(rulesConfig.adventureDecks) && rulesConfig.adventureDecks.length) {
      await this.syncAdventureDecksToFoundry(rulesConfig.adventureDecks);
    }

    const actorList = typeof this.#actors === 'function' ? this.#actors() : [];
    for (const actor of actorList) {
      if (!actor || actor.pack || actor.isToken) continue;
      if (actor.type !== 'character' && actor.type !== 'npc' && actor.type !== 'vehicle') continue;
      try {
        actor.prepareData?.();
        if (actor.sheet?.rendered) actor.sheet.render({ force: false });
      } catch {}
    }

    this.#onChanged?.(this.getWorldRulesState());
    return true;
  }

  async applyCurrencyConfigToFoundry(currencyConfig = {}) {
    if (!currencyConfig || typeof currencyConfig !== 'object' || !this.#isGM()) return null;

    const rawCurrencies = Array.isArray(currencyConfig.currencies)
      ? currencyConfig.currencies.filter((c) => c && (c.id || c.name || c.symbol))
      : [];
    const normalizedCurrencies = getActiveCurrenciesList({
      ...currencyConfig,
      currencies: rawCurrencies,
    });
    const isMulti =
      currencyConfig.system === 'multi' ||
      (currencyConfig.system !== 'single' && normalizedCurrencies.length > 1);

    const normalizedWorldConfig = {
      system: isMulti ? 'multi' : 'single',
      currencies: normalizedCurrencies,
      startingGoldType: currencyConfig.startingGoldType || 'default',
      startingGoldCustom: Number(currencyConfig.startingGoldCustom || 0),
      goldPerAdvance: Number(currencyConfig.goldPerAdvance || 0),
    };

    await this._setSetting(MODULE_ID, 'worldCurrencyConfig', normalizedWorldConfig);

    // Configure native SWADE wealth settings (preserve wealthDie when Wealth System is enabled)
    const activeWorldState = this.getWorldRulesState();
    if (!activeWorldState?.houseRules?.wealthSystem) {
      await this._setSetting('swade', 'wealthType', 'currency');
    }
    const baseCurrency = findBaseCurrency(normalizedCurrencies) || normalizedCurrencies[0];
    if (baseCurrency?.name || baseCurrency?.symbol) {
      await this._setSetting('swade', 'currencyName', String(baseCurrency.name || baseCurrency.symbol));
    }
    if (normalizedWorldConfig.startingGoldType === 'custom') {
      await this._setSetting('swade', 'pcStartingCurrency', normalizedWorldConfig.startingGoldCustom);
    }

    const usePhysicalCoins = Boolean(this._getSetting(MODULE_ID, 'rulePhysicalCurrencyItems', true));
    const actorList = typeof this.#actors === 'function' ? this.#actors() : [];
    for (const actor of actorList) {
      if (!actor || actor.pack || actor.isToken) continue;
      if (actor.type !== 'character' && actor.type !== 'npc' && actor.type !== 'group') continue;
      const mig = await migrateActorLegacySfcToNative(actor, normalizedWorldConfig, {
        usePhysicalCoins,
      }).catch(() => ({ migrated: false }));
      if (!mig?.migrated && (actor.flags?.[MODULE_ID]?.coins || isMulti)) {
        const currentCoins = actor.flags?.[MODULE_ID]?.coins
          ? normalizeCoinMapToWorld(actor.flags[MODULE_ID].coins, normalizedWorldConfig)
          : swadeToolsCoinsToNativeState(
              { details: { currency: actor.type === 'group' ? actor.system?.currency : actor.system?.details?.currency } },
              normalizedWorldConfig
            ).coins;
        await applyCoinsUpdateToActor(actor, currentCoins, normalizedWorldConfig, {
          usePhysicalCoins,
        }).catch(() => {});
      }
    }

    this.#onChanged?.(this.getWorldRulesState());
    return {
      normalizedWorldConfig,
      currencies: normalizedCurrencies,
      isMulti,
      sfcConflictActive: this.isConflictingSfcActive(),
    };
  }

  async migrateLegacySfcActors() {
    if (!this.#isGM()) return { migratedCount: 0 };
    const worldCurrencyConfig = this._getSetting(MODULE_ID, 'worldCurrencyConfig', null);
    const usePhysicalCoins = Boolean(this._getSetting(MODULE_ID, 'rulePhysicalCurrencyItems', true));
    const actorList = typeof this.#actors === 'function' ? this.#actors() : [];
    let migratedCount = 0;

    for (const actor of actorList) {
      if (!actor || actor.pack || actor.isToken) continue;
      const res = await migrateActorLegacySfcToNative(actor, worldCurrencyConfig, { usePhysicalCoins }).catch(() => ({
        migrated: false,
      }));
      if (res?.migrated) migratedCount += 1;
    }

    return { migratedCount };
  }

  async migrateLegacyLocalhostMediaUrls(targetBaseUrl = null) {
    const summary = {
      actorsUpdated: 0,
      itemsUpdated: 0,
      cardsUpdated: 0,
      tablesUpdated: 0,
      playlistsUpdated: 0,
      macrosUpdated: 0,
      tokensUpdated: 0,
      journalsUpdated: 0,
      messagesUpdated: 0,
      packsUpdated: 0,
    };
    if (!this.#isGM()) return summary;

    const effectiveBase = resolveEffectiveBaseUrl(targetBaseUrl || this.#client?.baseUrl || SERVER_PRESETS.prod);
    if (isLocalSwadeToolsUrl(effectiveBase)) return summary;

    const rewriteIfChanged = (val) => {
      if (typeof val !== 'string' || !val) return null;
      const next = rewriteLegacyLocalSwadeToolsUrl(val, effectiveBase);
      return next && next !== val ? next : null;
    };

    const clonePlain = (obj) => {
      if (!obj || typeof obj !== 'object') return obj;
      if (typeof obj.toObject === 'function') return obj.toObject();
      if (globalThis.foundry?.utils?.deepClone) return globalThis.foundry.utils.deepClone(obj);
      return structuredClone(obj);
    };

    const rewriteCardFaces = (faces) => {
      if (!Array.isArray(faces) || !faces.length) return null;
      let dirty = false;
      const nextFaces = faces.map((f) => {
        const plain = clonePlain(f) || {};
        const nextImg = rewriteIfChanged(plain.img);
        if (nextImg) {
          plain.img = nextImg;
          dirty = true;
        }
        const nextText = rewriteIfChanged(plain.text);
        if (nextText) {
          plain.text = nextText;
          dirty = true;
        }
        return plain;
      });
      return dirty ? nextFaces : null;
    };

    const syncOpts = { swadetoolsSync: true };
    const safeUpdate = async (doc, patch) => {
      if (!doc?.update || !patch || !Object.keys(patch).length) return false;
      try {
        await doc.update(patch, syncOpts);
        return true;
      } catch {
        return false;
      }
    };
    const safeUpdateEmbedded = async (parent, embeddedName, patches) => {
      if (!parent?.updateEmbeddedDocuments || !patches?.length) return 0;
      try {
        await parent.updateEmbeddedDocuments(embeddedName, patches, syncOpts);
        return patches.length;
      } catch {
        return 0;
      }
    };

    const migrateEffectCollection = async (parent) => {
      const patches = [];
      for (const ef of parent?.effects ? Array.from(parent.effects) : []) {
        const patch = {};
        const nextImg = rewriteIfChanged(ef?.img);
        if (nextImg) patch.img = nextImg;
        const nextDesc = rewriteIfChanged(ef?.description);
        if (nextDesc) patch.description = nextDesc;
        if (Object.keys(patch).length && (ef.id || ef._id)) {
          patches.push({ _id: ef.id || ef._id, ...patch });
        }
      }
      return safeUpdateEmbedded(parent, 'ActiveEffect', patches);
    };

    const migrateActorDoc = async (actor) => {
      if (!actor || actor.isToken) return;
      const actorPatch = {};
      const nextImg = rewriteIfChanged(actor.img);
      if (nextImg) actorPatch.img = nextImg;
      const nextTok = rewriteIfChanged(actor.prototypeToken?.texture?.src);
      if (nextTok) actorPatch['prototypeToken.texture.src'] = nextTok;
      const nextBio = rewriteIfChanged(actor.system?.details?.biography?.value);
      if (nextBio) actorPatch['system.details.biography.value'] = nextBio;
      if (await safeUpdate(actor, actorPatch)) summary.actorsUpdated += 1;

      const itemPatches = [];
      for (const item of actor.items ? Array.from(actor.items) : []) {
        const patch = {};
        const itemImg = rewriteIfChanged(item?.img);
        if (itemImg) patch.img = itemImg;
        const itemDesc = rewriteIfChanged(item?.system?.description);
        if (itemDesc) patch['system.description'] = itemDesc;
        if (Object.keys(patch).length && (item.id || item._id)) {
          patch._id = item.id || item._id;
          itemPatches.push(patch);
        }
        await migrateEffectCollection(item);
      }
      summary.itemsUpdated += await safeUpdateEmbedded(actor, 'Item', itemPatches);
      await migrateEffectCollection(actor);
    };

    const migrateItemDoc = async (item) => {
      if (!item) return;
      const patch = {};
      const itemImg = rewriteIfChanged(item.img);
      if (itemImg) patch.img = itemImg;
      const itemDesc = rewriteIfChanged(item.system?.description);
      if (itemDesc) patch['system.description'] = itemDesc;
      if (await safeUpdate(item, patch)) summary.itemsUpdated += 1;
      await migrateEffectCollection(item);
    };

    const migrateCardsDoc = async (cardsDoc) => {
      if (!cardsDoc) return;
      const stackPatch = {};
      const nextStackImg = rewriteIfChanged(cardsDoc.img);
      if (nextStackImg) stackPatch.img = nextStackImg;
      const nextStackDesc = rewriteIfChanged(cardsDoc.description);
      if (nextStackDesc) stackPatch.description = nextStackDesc;
      if (await safeUpdate(cardsDoc, stackPatch)) summary.cardsUpdated += 1;

      const cardPatches = [];
      for (const card of cardsDoc.cards ? Array.from(cardsDoc.cards) : []) {
        const patch = {};
        const nextCardDesc = rewriteIfChanged(card?.description);
        if (nextCardDesc) patch.description = nextCardDesc;
        const nextBackImg = rewriteIfChanged(card?.back?.img);
        if (nextBackImg) patch['back.img'] = nextBackImg;
        const nextBackText = rewriteIfChanged(card?.back?.text);
        if (nextBackText) patch['back.text'] = nextBackText;
        const nextFaces = rewriteCardFaces(Array.from(card?.faces || []));
        if (nextFaces) patch.faces = nextFaces;
        if (Object.keys(patch).length && (card.id || card._id)) {
          cardPatches.push({ _id: card.id || card._id, ...patch });
        }
      }
      summary.cardsUpdated += await safeUpdateEmbedded(cardsDoc, 'Card', cardPatches);
    };

    const migrateTableDoc = async (table) => {
      if (!table) return;
      const tablePatch = {};
      const nextImg = rewriteIfChanged(table.img);
      if (nextImg) tablePatch.img = nextImg;
      const nextDesc = rewriteIfChanged(table.description);
      if (nextDesc) tablePatch.description = nextDesc;
      if (await safeUpdate(table, tablePatch)) summary.tablesUpdated += 1;

      const resultPatches = [];
      for (const res of table.results ? Array.from(table.results) : []) {
        const patch = {};
        const nextResImg = rewriteIfChanged(res?.img);
        if (nextResImg) patch.img = nextResImg;
        const nextResDesc = rewriteIfChanged(res?.description);
        if (nextResDesc) patch.description = nextResDesc;
        const nextResText = rewriteIfChanged(res?.text);
        if (nextResText) patch.text = nextResText;
        if (Object.keys(patch).length && (res.id || res._id)) {
          resultPatches.push({ _id: res.id || res._id, ...patch });
        }
      }
      summary.tablesUpdated += await safeUpdateEmbedded(table, 'TableResult', resultPatches);
    };

    const migratePlaylistDoc = async (playlist) => {
      if (!playlist) return;
      const plPatch = {};
      const nextDesc = rewriteIfChanged(playlist.description);
      if (nextDesc) plPatch.description = nextDesc;
      if (await safeUpdate(playlist, plPatch)) summary.playlistsUpdated += 1;

      const soundPatches = [];
      for (const sound of playlist.sounds ? Array.from(playlist.sounds) : []) {
        const patch = {};
        const nextPath = rewriteIfChanged(sound?.path);
        if (nextPath) patch.path = nextPath;
        const nextSDesc = rewriteIfChanged(sound?.description);
        if (nextSDesc) patch.description = nextSDesc;
        if (Object.keys(patch).length && (sound.id || sound._id)) {
          soundPatches.push({ _id: sound.id || sound._id, ...patch });
        }
      }
      summary.playlistsUpdated += await safeUpdateEmbedded(playlist, 'PlaylistSound', soundPatches);
    };

    const migrateSceneDoc = async (scene) => {
      if (!scene) return;
      const scenePatch = {};
      const nextBg = rewriteIfChanged(scene.background?.src);
      if (nextBg) scenePatch['background.src'] = nextBg;
      const nextFg = rewriteIfChanged(scene.foreground);
      if (nextFg) scenePatch.foreground = nextFg;
      await safeUpdate(scene, scenePatch);

      for (const [embeddedName, col] of [
        ['Token', scene.tokens],
        ['Tile', scene.tiles],
        ['Note', scene.notes],
      ]) {
        const patches = [];
        for (const doc of col ? Array.from(col) : []) {
          const nextSrc = rewriteIfChanged(doc?.texture?.src);
          if (nextSrc && (doc.id || doc._id)) {
            patches.push({ _id: doc.id || doc._id, 'texture.src': nextSrc });
          }
        }
        const updated = await safeUpdateEmbedded(scene, embeddedName, patches);
        if (embeddedName === 'Token') summary.tokensUpdated += updated;
      }
    };

    const migrateJournalDoc = async (journal) => {
      if (!journal) return;
      const pagePatches = [];
      for (const page of journal.pages ? Array.from(journal.pages) : []) {
        const patch = {};
        const nextSrc = rewriteIfChanged(page?.src);
        if (nextSrc) patch.src = nextSrc;
        const nextText = rewriteIfChanged(page?.text?.content);
        if (nextText) patch['text.content'] = nextText;
        if (Object.keys(patch).length && (page.id || page._id)) {
          pagePatches.push({ _id: page.id || page._id, ...patch });
        }
      }
      summary.journalsUpdated += await safeUpdateEmbedded(journal, 'JournalEntryPage', pagePatches);
    };

    const migrateMacroDoc = async (macro) => {
      const nextImg = rewriteIfChanged(macro?.img);
      if (nextImg && (await safeUpdate(macro, { img: nextImg }))) summary.macrosUpdated += 1;
    };

    for (const actor of typeof this.#actors === 'function' ? this.#actors() : []) {
      if (actor && !actor.pack) await migrateActorDoc(actor);
    }
    for (const item of globalThis.game?.items ? Array.from(globalThis.game.items) : []) {
      if (item && !item.pack) await migrateItemDoc(item);
    }
    const cardStacks = typeof this.#cards === 'function' ? this.#cards() : [];
    for (const cardsDoc of cardStacks) {
      if (cardsDoc && !cardsDoc.pack) await migrateCardsDoc(cardsDoc);
    }
    for (const table of globalThis.game?.tables ? Array.from(globalThis.game.tables) : []) {
      if (table && !table.pack) await migrateTableDoc(table);
    }
    for (const playlist of globalThis.game?.playlists ? Array.from(globalThis.game.playlists) : []) {
      if (playlist && !playlist.pack) await migratePlaylistDoc(playlist);
    }
    for (const macro of globalThis.game?.macros ? Array.from(globalThis.game.macros) : []) {
      if (macro && !macro.pack) await migrateMacroDoc(macro);
    }
    for (const scene of globalThis.game?.scenes ? Array.from(globalThis.game.scenes) : []) {
      if (scene && !scene.pack) await migrateSceneDoc(scene);
    }
    for (const journal of globalThis.game?.journal ? Array.from(globalThis.game.journal) : []) {
      if (journal && !journal.pack) await migrateJournalDoc(journal);
    }
    for (const combat of globalThis.game?.combats ? Array.from(globalThis.game.combats) : []) {
      const combPatches = [];
      for (const combatant of combat?.combatants ? Array.from(combat.combatants) : []) {
        const nextImg = rewriteIfChanged(combatant?.img);
        if (nextImg && (combatant.id || combatant._id)) {
          combPatches.push({ _id: combatant.id || combatant._id, img: nextImg });
        }
      }
      summary.tokensUpdated += await safeUpdateEmbedded(combat, 'Combatant', combPatches);
    }
    for (const msg of globalThis.game?.messages ? Array.from(globalThis.game.messages) : []) {
      const patch = {};
      const nextContent = rewriteIfChanged(msg?.content);
      if (nextContent) patch.content = nextContent;
      const rawSwadeCards = msg?.flags?.swade?.cards;
      if (Array.isArray(rawSwadeCards) && rawSwadeCards.length) {
        let cardsDirty = false;
        const nextSwadeCards = rawSwadeCards.map((c) => {
          const plain = clonePlain(c) || {};
          const nextDesc = rewriteIfChanged(plain.description);
          if (nextDesc) {
            plain.description = nextDesc;
            cardsDirty = true;
          }
          if (plain.back && typeof plain.back === 'object') {
            const bImg = rewriteIfChanged(plain.back.img);
            if (bImg) {
              plain.back.img = bImg;
              cardsDirty = true;
            }
            const bText = rewriteIfChanged(plain.back.text);
            if (bText) {
              plain.back.text = bText;
              cardsDirty = true;
            }
          }
          const nextFaces = rewriteCardFaces(plain.faces);
          if (nextFaces) {
            plain.faces = nextFaces;
            cardsDirty = true;
          }
          return plain;
        });
        if (cardsDirty) patch['flags.swade.cards'] = nextSwadeCards;
      }
      if (await safeUpdate(msg, patch)) summary.messagesUpdated += 1;
    }

    const packHandlers = {
      Actor: migrateActorDoc,
      Item: migrateItemDoc,
      Cards: migrateCardsDoc,
      RollTable: migrateTableDoc,
      Playlist: migratePlaylistDoc,
      Scene: migrateSceneDoc,
      JournalEntry: migrateJournalDoc,
      Macro: migrateMacroDoc,
    };
    for (const pack of globalThis.game?.packs ? Array.from(globalThis.game.packs) : []) {
      if (!pack || pack.locked || pack.metadata?.packageType !== 'world') continue;
      const handler = packHandlers[pack.documentName];
      if (!handler || typeof pack.getDocuments !== 'function') continue;
      try {
        const docs = await pack.getDocuments();
        const before =
          summary.actorsUpdated +
          summary.itemsUpdated +
          summary.cardsUpdated +
          summary.tablesUpdated +
          summary.playlistsUpdated +
          summary.macrosUpdated +
          summary.tokensUpdated +
          summary.journalsUpdated;
        for (const doc of docs || []) {
          await handler(doc);
        }
        const after =
          summary.actorsUpdated +
          summary.itemsUpdated +
          summary.cardsUpdated +
          summary.tablesUpdated +
          summary.playlistsUpdated +
          summary.macrosUpdated +
          summary.tokensUpdated +
          summary.journalsUpdated;
        if (after > before) summary.packsUpdated += after - before;
      } catch {}
    }

    return summary;
  }

  async repairActorMissingPowerSkills() {
    let powersUpdated = 0;
    if (!this.#isGM()) return { powersUpdated };

    const syncOpts = { swadetoolsSync: true };
    const actorList = typeof this.#actors === 'function' ? this.#actors() : [];
    for (const actor of actorList) {
      if (!actor || actor.pack || actor.isToken) continue;
      if (!actor.flags?.[MODULE_ID]) continue;
      const items = actor.items ? Array.from(actor.items) : [];
      const patches = [];
      for (const item of items) {
        if (item?.type !== 'power') continue;
        const skillName = resolvePowerSkillForItems(item, items, actor);
        if (skillName && (item.id || item._id)) {
          patches.push({ _id: item.id || item._id, 'system.actions.trait': skillName });
        }
      }
      if (patches.length > 0 && typeof actor.updateEmbeddedDocuments === 'function') {
        try {
          await actor.updateEmbeddedDocuments('Item', patches, syncOpts);
          powersUpdated += patches.length;
        } catch {}
      }
    }

    return { powersUpdated };
  }

  async repairManagedAutoAnimationsFlags() {
    let itemsUpdated = 0;
    if (!this.#isGM()) return { itemsUpdated };
    const aaEnabled = Boolean(this._getSetting(MODULE_ID, 'ruleAutoAnimationsFx', true));

    const syncOpts = { swadetoolsSync: true };
    const shouldRepairAA = (currentAA, nextAA) => {
      if (!currentAA || typeof currentAA !== 'object') return true;
      if (currentAA.menu !== nextAA.menu) return true;
      if (!currentAA.primary?.video && !currentAA.primary?.sound) return false;
      const curSwitchType = currentAA.meleeSwitch?.options?.switchType ?? currentAA.meleeSwitch?.switchType ?? 'off';
      const nextSwitchType = nextAA.meleeSwitch?.options?.switchType ?? nextAA.meleeSwitch?.switchType ?? 'off';
      const hasLegacyMeleeSchema =
        nextAA.menu === 'melee' &&
        (currentAA.meleeSwitch?.options?.detect === 'off' ||
          'switchType' in (currentAA.meleeSwitch || {}) ||
          'returning' in (currentAA.meleeSwitch?.options || {}));
      return (
        currentAA.primary?.video?.customPath !== nextAA.primary?.video?.customPath ||
        currentAA.primary?.video?.animation !== nextAA.primary?.video?.animation ||
        currentAA.primary?.video?.menuType !== nextAA.primary?.video?.menuType ||
        currentAA.primary?.sound?.file !== nextAA.primary?.sound?.file ||
        curSwitchType !== nextSwitchType ||
        hasLegacyMeleeSchema ||
        (nextSwitchType === 'on' &&
          (currentAA.meleeSwitch?.video?.customPath !== nextAA.meleeSwitch?.video?.customPath ||
            currentAA.meleeSwitch?.sound?.file !== nextAA.meleeSwitch?.sound?.file))
      );
    };
    const buildItemPatch = (item) => {
      if (!item) return null;
      const patch = {};
      const sys = item.system || {};
      const isMeleeThrownBug =
        item.type === 'weapon' &&
        isNonFirearmMeleeOrThrownWeapon({ name: item.name, ...sys }) &&
        (Number(sys.shots || 0) > 0 ||
          Number(sys.currentShots || 0) > 0 ||
          (sys.reloadType && sys.reloadType !== 'none'));
      if (isMeleeThrownBug) {
        patch['system.shots'] = 0;
        patch['system.currentShots'] = 0;
        patch['system.reloadType'] = 'none';
      }

      if (aaEnabled) {
        const currentAA = item.flags?.autoanimations;
        const aaOptedOut = item.flags?.[MODULE_ID]?.managedFlags?.autoanimations === false;
        const hasManagedAA = Boolean(item.flags?.[MODULE_ID]?.managedFlags?.autoanimations);
        const isUserCustomized = Boolean(currentAA?.isCustomized) && !hasManagedAA;
        if (!aaOptedOut && !isUserCustomized && (hasManagedAA || (!currentAA && Boolean(item.flags?.[MODULE_ID])))) {
          const nextAA = buildAutoAnimationsFlag(
            {
              name: item.name,
              ...sys,
              ...(isMeleeThrownBug ? { shots: 0, currentShots: 0, reloadType: 'none' } : {}),
              aura: item.flags?.[MODULE_ID]?.aura || null,
              fxHint: item.flags?.[MODULE_ID]?.fxHint || null,
              flags: item.flags,
            },
            item.type,
            { enabled: true }
          );
          if (nextAA && shouldRepairAA(currentAA, nextAA)) {
            patch['flags.autoanimations'] = nextAA;
            if (!hasManagedAA) {
              patch[`flags.${MODULE_ID}.managedFlags.autoanimations`] = true;
            }
          }
        }
      }

      return Object.keys(patch).length ? patch : null;
    };

    for (const actor of typeof this.#actors === 'function' ? this.#actors() : []) {
      if (!actor || actor.pack || actor.isToken) continue;
      const patches = [];
      for (const item of actor.items ? Array.from(actor.items) : []) {
        const itemPatch = buildItemPatch(item);
        const itemId = item?.id || item?._id;
        if (itemPatch && itemId) {
          patches.push({ _id: itemId, ...itemPatch });
        }
      }
      if (patches.length && typeof actor.updateEmbeddedDocuments === 'function') {
        try {
          await actor.updateEmbeddedDocuments('Item', patches, syncOpts);
          itemsUpdated += patches.length;
        } catch {}
      }
    }

    for (const item of globalThis.game?.items ? Array.from(globalThis.game.items) : []) {
      if (!item || item.pack) continue;
      const itemPatch = buildItemPatch(item);
      if (itemPatch && typeof item.update === 'function') {
        try {
          await item.update(itemPatch, syncOpts);
          itemsUpdated += 1;
        } catch {}
      }
    }

    return { itemsUpdated };
  }

  async repairImportedPowers({ client = null } = {}) {
    const summary = { iconsUpdated: 0, modifiersUpdated: 0, effectsUpdated: 0, itemsChecked: 0 };
    if (!this.#isGM()) return summary;

    const normNameKey = (val) =>
      String(val || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();

    const activeClient = client || this.#client;
    const catalogById = new Map();
    const catalogByName = new Map();
    if (activeClient?.isAuthenticated) {
      try {
        const powerSources = new Set(['swade', 'deadlands', 'swpf', 'mergulhadores-de-fendas', 'sol-a-vapor']);
        for (const actor of typeof this.#actors === 'function' ? this.#actors() : []) {
          for (const it of actor?.items ? Array.from(actor.items) : []) {
            if (it?.type === 'power' && it.flags?.[MODULE_ID]?.source) {
              powerSources.add(String(it.flags[MODULE_ID].source).toLowerCase());
            }
          }
        }
        for (const it of globalThis.game?.items ? Array.from(globalThis.game.items) : []) {
          if (it?.type === 'power' && it.flags?.[MODULE_ID]?.source) {
            powerSources.add(String(it.flags[MODULE_ID].source).toLowerCase());
          }
        }
        let list = [];
        if (typeof activeClient.getCatalogsForSources === 'function') {
          const catRes = await activeClient.getCatalogsForSources(Array.from(powerSources), ['powers'], {
            includeHomebrew: true,
          });
          list = [...(catRes?.byType?.powers || []), ...(catRes?.homebrew || []).filter((h) => /power|poder/i.test(String(h?.type || '')))];
        } else if (typeof activeClient.getCompendium === 'function') {
          list = await activeClient.getCompendium('powers', 'swade');
        }
        for (const p of Array.isArray(list) ? list : []) {
          if (p?.id) catalogById.set(String(p.id), p);
          if (p?.name) {
            const k = normNameKey(p.name);
            if (k && !catalogByName.has(k)) catalogByName.set(k, p);
          }
        }
      } catch {}
    }

    const baseUrl = activeClient?.baseUrl || SERVER_PRESETS.prod;
    const syncOpts = { swadetoolsSync: true };

    const buildPowerRepairPatch = (item, parentDoc = null) => {
      if (!item || item.type !== 'power') return null;
      const swFlags = item.flags?.[MODULE_ID];
      const isSwadeToolsOwned = Boolean(swFlags || parentDoc?.flags?.[MODULE_ID]);
      if (!isSwadeToolsOwned) return null;

      summary.itemsChecked += 1;
      const catalogMatch =
        catalogById.get(String(swFlags?.swadetoolsItemId || '')) ||
        catalogByName.get(normNameKey(swFlags?.baseName || item.name)) ||
        null;

      const curImg = String(item.img || '').trim();
      const normCur = normalizeFoundryBuiltinIconPath(curImg);
      const isUpdatableIcon =
        !curImg ||
        isGenericPlaceholderIcon(curImg) ||
        isLegacyGameIconPath(curImg) ||
        (Boolean(normCur) && normCur !== curImg);

      let nextImg = curImg;
      if (normCur && normCur !== curImg) {
        nextImg = normCur;
      } else if (isUpdatableIcon) {
        const resolved = resolveSmartIconUrl(
          {
            name: swFlags?.baseName || item.name,
            category: item.system?.category || catalogMatch?.category || '',
            trapping: item.system?.trapping || catalogMatch?.trapping || '',
            img: catalogMatch?.img || '',
            isCustom: Boolean(swFlags?.isCustom),
          },
          'power',
          { baseUrl, fallback: DEFAULT_POWER_ICON, enabled: true }
        );
        if (resolved) nextImg = resolved;
      }

      const rawForPower = {
        name: swFlags?.baseName || item.name,
        description: item.system?.description || catalogMatch?.description || '',
        damage: item.system?.damage || catalogMatch?.damage || '',
        range: item.system?.range || catalogMatch?.range || '',
        templates: item.system?.templates || catalogMatch?.templates || null,
        modifiers:
          Array.isArray(catalogMatch?.modifiers) && catalogMatch.modifiers.length > 0
            ? catalogMatch.modifiers
            : Array.isArray(item.system?.modifiers)
              ? item.system.modifiers
              : [],
        powerModifiers: Array.isArray(swFlags?.powerModifiers) ? swFlags.powerModifiers : [],
      };

      const nextModifiers = filterApplicablePowerModifiers(resolvePowerModifiers(rawForPower), rawForPower);
      const nextManagedEffects = buildPowerModifierEffects(
        nextModifiers,
        item.name,
        nextImg || curImg || DEFAULT_POWER_ICON
      );
      const currentEffects = (item.effects ? Array.from(item.effects) : []).map((ef) =>
        typeof ef?.toObject === 'function' ? ef.toObject() : ef
      );
      const effectDiff = computeManagedEffectDiff(currentEffects, nextManagedEffects);

      const patch = {};
      const imgChanged = Boolean(nextImg && nextImg !== curImg);
      if (imgChanged) patch.img = nextImg;

      const curModsArr = Array.isArray(item.system?.modifiers) ? item.system.modifiers : [];
      const modsChanged =
        (nextModifiers.length > 0 || curModsArr.length > 0) &&
        JSON.stringify(curModsArr) !== JSON.stringify(nextModifiers);
      if (modsChanged) patch['system.modifiers'] = nextModifiers;

      const effectsChanged = Boolean(effectDiff.changed);
      const canUseEmbeddedEffectApi =
        typeof item.deleteEmbeddedDocuments === 'function' &&
        typeof item.createEmbeddedDocuments === 'function';
      if (effectsChanged && !canUseEmbeddedEffectApi) {
        patch.effects = effectDiff.mergedAll;
      }

      if (!Object.keys(patch).length && !effectsChanged) return null;
      return {
        patch,
        nextManagedEffects,
        imgChanged,
        modsChanged,
        effectsChanged,
        reconcileEffectsViaApi: effectsChanged && canUseEmbeddedEffectApi,
      };
    };

    for (const actor of typeof this.#actors === 'function' ? this.#actors() : []) {
      if (!actor || actor.pack || actor.isToken) continue;
      const patches = [];
      const embeddedEffectTargets = [];
      let actorIcons = 0;
      let actorMods = 0;
      let actorEffects = 0;
      for (const item of actor.items ? Array.from(actor.items) : []) {
        const res = buildPowerRepairPatch(item, actor);
        if (!res) continue;
        const itemId = item.id || item._id;
        if (Object.keys(res.patch).length && itemId) {
          patches.push({ _id: itemId, ...res.patch });
        }
        if (res.reconcileEffectsViaApi) {
          embeddedEffectTargets.push({ item, nextManagedEffects: res.nextManagedEffects });
        }
        if (res.imgChanged) actorIcons += 1;
        if (res.modsChanged) actorMods += 1;
        if (res.effectsChanged) actorEffects += 1;
      }
      if (patches.length && typeof actor.updateEmbeddedDocuments === 'function') {
        try {
          await actor.updateEmbeddedDocuments('Item', patches, syncOpts);
          summary.iconsUpdated += actorIcons;
          summary.modifiersUpdated += actorMods;
        } catch {}
      } else if (!patches.length) {
        summary.iconsUpdated += actorIcons;
        summary.modifiersUpdated += actorMods;
      }
      for (const target of embeddedEffectTargets) {
        try {
          const efRes = await reconcileManagedActiveEffects(target.item, target.nextManagedEffects, { syncOpts });
          if (efRes.changed) summary.effectsUpdated += 1;
        } catch {}
      }
      if (!embeddedEffectTargets.length && actorEffects > 0 && patches.length) {
        summary.effectsUpdated += actorEffects;
      }
    }

    for (const item of globalThis.game?.items ? Array.from(globalThis.game.items) : []) {
      if (!item || item.pack) continue;
      const res = buildPowerRepairPatch(item, null);
      if (!res) continue;
      try {
        if (Object.keys(res.patch).length && typeof item.update === 'function') {
          await item.update(res.patch, syncOpts);
        }
        if (res.reconcileEffectsViaApi) {
          await reconcileManagedActiveEffects(item, res.nextManagedEffects, { syncOpts });
        }
        if (res.imgChanged) summary.iconsUpdated += 1;
        if (res.modsChanged) summary.modifiersUpdated += 1;
        if (res.effectsChanged) summary.effectsUpdated += 1;
      } catch {}
    }

    return summary;
  }

  async applyCampaignConfigToFoundry(campaign) {
    if (!campaign || typeof campaign !== 'object') return false;
    const activeUsername = this.#client?.getCurrentUsername?.() || '';
    if (
      campaign.currentUserIsGm === false ||
      ((campaign.gmUsername || activeUsername) && !isCampaignMaster(campaign, activeUsername))
    ) {
      throw new Error(
        'Acesso negado: apenas o Mestre deste mundo no SWADEtools pode importar ou vincular regras desta campanha.'
      );
    }
    if (campaign.id) {
      await this._setSetting(MODULE_ID, 'linkedCampaignId', String(campaign.id));
    }
    const rulesConfig = campaign.rulesConfig || {};
    const currencyConfig = campaign.currencyConfig || null;
    this.#lastRulesHash = JSON.stringify({ rulesConfig, currencyConfig });

    await this.applyRulesConfigToFoundry(rulesConfig);
    if (currencyConfig && Array.isArray(currencyConfig.currencies) && currencyConfig.currencies.length) {
      await this.applyCurrencyConfigToFoundry(currencyConfig);
    }
    return true;
  }

  async saveWorldRulesAndPush({
    houseRules = {},
    swadeRules = {},
    campaignRules = null,
    ptBrCoreSkills = null,
    linkedCampaignId = null,
    pushToCampaign = true,
  } = {}) {
    if (!this.#isGM()) return { pushed: false };

    if (linkedCampaignId !== null) {
      await this._setSetting(MODULE_ID, 'linkedCampaignId', String(linkedCampaignId || ''));
    }

    const activeCampaignId = String(this._getSetting(MODULE_ID, 'linkedCampaignId', '') || '');
    const cr = campaignRules && typeof campaignRules === 'object' ? campaignRules : {};

    const prevPhysical = Boolean(this._getSetting(MODULE_ID, 'rulePhysicalCurrencyItems', true));

    await this.applyRulesConfigToFoundry({
      comfortableContainer: houseRules.comfortableContainer,
      bankingSystem: houseRules.bankingSystem,
      ammoDie: houseRules.ammoDie,
      allowBackgroundEdgesOnAdvance: houseRules.allowBackgroundEdgesOnAdvance,
      ...(houseRules.physicalCurrencyItems !== undefined
        ? { physicalCurrencyItems: houseRules.physicalCurrencyItems }
        : {}),
      ...(houseRules.autoConsumeAmmo !== undefined ? { autoConsumeAmmo: houseRules.autoConsumeAmmo } : {}),
      ...(houseRules.targetEffectsChat !== undefined ? { targetEffectsChat: houseRules.targetEffectsChat } : {}),
      ...(houseRules.nativeAuraEngine !== undefined ? { nativeAuraEngine: houseRules.nativeAuraEngine } : {}),
      ...(houseRules.autoAnimationsFx !== undefined ? { autoAnimationsFx: houseRules.autoAnimationsFx } : {}),
      ...(houseRules.smartIcons !== undefined ? { smartIcons: houseRules.smartIcons } : {}),
      woundLimit: swadeRules.woundCap,
      woundPenalties: swadeRules.enableWoundPace,
      ...(cr.bloodGuts !== undefined ? { bloodGuts: cr.bloodGuts } : {}),
      ...(cr.hardToKill !== undefined ? { hardToKill: cr.hardToKill } : {}),
      ...(cr.fanatics !== undefined ? { fanatics: cr.fanatics } : {}),
      ...(cr.noBennies !== undefined ? { noBennies: cr.noBennies } : {}),
      ptBrCoreSkills,
      settingRules: {
        noPowerPoints: swadeRules.noPowerPoints,
        jokersWild: swadeRules.jokersWild,
        conviction: swadeRules.conviction,
        grittyDamage: swadeRules.grittyDamage,
        hardChoices: swadeRules.hardChoices,
        dumbLuck: swadeRules.dumbLuck,
        unarmoredHero: swadeRules.unarmoredHero,
        heroesNeverDie: swadeRules.heroesNeverDie,
        alwaysGeneralPP: swadeRules.alwaysGeneralPP,
        applyEncumbrance: swadeRules.applyEncumbrance,
        ...(cr.highAdventure !== undefined ? { highAdventure: cr.highAdventure } : {}),
        ...(cr.duels !== undefined ? { duels: cr.duels } : {}),
        ...(cr.shoddyEquipment !== undefined ? { shoddyEquipment: cr.shoddyEquipment } : {}),
        ...(cr.sanitySystem !== undefined ? { sanitySystem: cr.sanitySystem } : {}),
        ...(cr.wealthSystem !== undefined ? { wealthSystem: cr.wealthSystem } : {}),
        ...(cr.knockback !== undefined ? { knockback: cr.knockback } : {}),
        ...(cr.swpfClassFeatures !== undefined ? { swpfClassFeatures: cr.swpfClassFeatures } : {}),
        ...(cr.riftDiverSystem !== undefined ? { riftDiverSystem: cr.riftDiverSystem } : {}),
      },
    });

    const nextPhysical = Boolean(this._getSetting(MODULE_ID, 'rulePhysicalCurrencyItems', true));
    if (houseRules.physicalCurrencyItems !== undefined && prevPhysical !== nextPhysical) {
      const worldCurrencyConfig = this._getSetting(MODULE_ID, 'worldCurrencyConfig', null);
      if (worldCurrencyConfig?.currencies?.length) {
        await this.applyCurrencyConfigToFoundry(worldCurrencyConfig);
      }
    }

    let pushed = false;
    if (pushToCampaign && activeCampaignId && this.#client?.isAuthenticated) {
      const campaigns = await this.#client.getCampaigns().catch(() => []);
      const target = campaigns.find((c) => String(c.id) === activeCampaignId);
      const activeUsername = this.#client?.getCurrentUsername?.() || '';
      if (
        target &&
        (target.currentUserIsGm === false ||
          ((target.gmUsername || activeUsername) && !isCampaignMaster(target, activeUsername)))
      ) {
        throw new Error(
          'Acesso negado: apenas o Mestre deste mundo no SWADEtools pode sincronizar regras desta campanha.'
        );
      }
      const prevRules = target?.rulesConfig && typeof target.rulesConfig === 'object' ? target.rulesConfig : {};
      const prevSr = prevRules.settingRules && typeof prevRules.settingRules === 'object' ? prevRules.settingRules : {};
      const state = this.getWorldRulesState();

      const nextRulesConfig = {
        ...prevRules,
        comfortableContainer: state.houseRules.comfortableContainer,
        bankingSystem: state.houseRules.bankingSystem,
        ammoDie: state.houseRules.ammoDie,
        allowBackgroundEdgesOnAdvance: state.houseRules.allowBackgroundEdgesOnAdvance,
        physicalCurrencyItems: state.houseRules.physicalCurrencyItems,
        autoConsumeAmmo: state.houseRules.autoConsumeAmmo,
        targetEffectsChat: state.houseRules.targetEffectsChat,
        nativeAuraEngine: state.houseRules.nativeAuraEngine,
        autoAnimationsFx: state.houseRules.autoAnimationsFx,
        smartIcons: state.houseRules.smartIcons,
        woundLimit: state.swadeRules.woundCap,
        ...(swadeRules.enableWoundPace !== undefined ? { woundPenalties: state.swadeRules.enableWoundPace } : {}),
        ...(cr.bloodGuts !== undefined ? { bloodGuts: state.campaignRules.bloodGuts } : {}),
        ...(cr.hardToKill !== undefined ? { hardToKill: state.campaignRules.hardToKill } : {}),
        ...(cr.fanatics !== undefined ? { fanatics: state.campaignRules.fanatics } : {}),
        ...(cr.noBennies !== undefined ? { noBennies: state.campaignRules.noBennies } : {}),
        settingRules: {
          ...prevSr,
          noPowerPoints: state.swadeRules.noPowerPoints,
          jokersWild: state.swadeRules.jokersWild,
          conviction: state.swadeRules.conviction,
          grittyDamage: state.swadeRules.grittyDamage,
          ...(cr.highAdventure !== undefined ? { highAdventure: state.campaignRules.highAdventure } : {}),
          ...(cr.duels !== undefined ? { duels: state.campaignRules.duels } : {}),
          ...(cr.shoddyEquipment !== undefined ? { shoddyEquipment: state.campaignRules.shoddyEquipment } : {}),
          ...(cr.sanitySystem !== undefined ? { sanitySystem: state.campaignRules.sanitySystem } : {}),
          ...(cr.wealthSystem !== undefined ? { wealthSystem: state.campaignRules.wealthSystem } : {}),
          ...(cr.knockback !== undefined ? { knockback: state.campaignRules.knockback } : {}),
          ...(cr.swpfClassFeatures !== undefined ? { swpfClassFeatures: state.campaignRules.swpfClassFeatures } : {}),
          ...(cr.riftDiverSystem !== undefined ? { riftDiverSystem: state.campaignRules.riftDiverSystem } : {}),
        },
      };

      this.#lastRulesHash = JSON.stringify({
        rulesConfig: nextRulesConfig,
        currencyConfig: target?.currencyConfig || null,
      });

      await this.#client.updateCampaign(activeCampaignId, { rulesConfig: nextRulesConfig });
      pushed = true;
    }

    return { pushed, state: this.getWorldRulesState() };
  }

  async handleRemoteCampaignUpdated(campaign) {
    if (!campaign || !this.#isGM()) return { applied: false, reason: 'ignored' };
    const activeUsername = this.#client?.getCurrentUsername?.() || '';
    if (
      campaign.currentUserIsGm === false ||
      ((campaign.gmUsername || activeUsername) && !isCampaignMaster(campaign, activeUsername))
    ) {
      return { applied: false, reason: 'not-campaign-gm' };
    }
    const linkedId = String(this._getSetting(MODULE_ID, 'linkedCampaignId', '') || '');
    if (!linkedId || String(campaign.id) !== linkedId) {
      return { applied: false, reason: 'not-linked-campaign' };
    }

    const nextHash = JSON.stringify({
      rulesConfig: campaign.rulesConfig || {},
      currencyConfig: campaign.currencyConfig || null,
    });
    if (nextHash === this.#lastRulesHash) {
      return { applied: false, reason: 'no-change' };
    }

    await this.applyCampaignConfigToFoundry(campaign);
    return { applied: true };
  }
}
