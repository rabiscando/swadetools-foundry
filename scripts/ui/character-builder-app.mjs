import { SwadeToolsAuthError } from '../api/swadetools-client.mjs';
import { MODULE_ID, SERVER_PRESETS } from '../constants.mjs';
import { convertFoundryActorToSwadeTools } from '../converters/reverse-actor-converter.mjs';
import {
  bindImageFallbackListener,
  decodeHtmlEntities,
  isUnskilledSkillName,
  normalizeRichHtml,
  resolveImageUrl,
  stripHtml,
} from '../converters/utils.mjs';
import { DocumentImporter } from '../importers/document-importer.mjs';
import { RemoteBuilderEngine, SwadeToolsServerUnavailableError } from '../rules/remote-builder-engine.mjs';
import { getActiveBaseUrl } from '../settings.mjs';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const BUILDER_STEPS = Object.freeze([
  { id: 'concept', label: '1. Conceito & Mundo', icon: 'fa-compass' },
  { id: 'race', label: '2. Ancestralidade', icon: 'fa-users' },
  { id: 'hindrances', label: '3. Complicações', icon: 'fa-scale-balanced' },
  { id: 'attributes', label: '4. Atributos', icon: 'fa-dumbbell' },
  { id: 'skills', label: '5. Perícias', icon: 'fa-graduation-cap' },
  { id: 'edges', label: '6. Vantagens', icon: 'fa-bolt' },
  { id: 'powers', label: '7. Poderes', icon: 'fa-wand-sparkles' },
  { id: 'equipment', label: '8. Equipamentos', icon: 'fa-bag-shopping' },
  { id: 'advances', label: '9. Avanços & Validação', icon: 'fa-angles-up' },
]);

function toRichHtml(raw, baseUrl) {
  if (!raw) return '';
  let str = decodeHtmlEntities(String(raw)).trim();
  if (!str) return '';
  str = str
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/\son\w+=(["'])[\s\S]*?\1/gi, '');
  str = normalizeRichHtml(str, { baseUrl });
  if (!/<(?:p|div|ul|ol|li|table|br|h[1-6]|blockquote)\b/i.test(str)) {
    str = `<p>${str.replace(/\n{2,}/g, '</p><p>').replace(/\n/g, '<br>')}</p>`;
  }
  return str;
}

function classifyEquipType(eq) {
  const t = String(eq?.type || eq?.category || eq?.tipo || '').toLowerCase();
  if (/ve[ií]culo|vehicle|montaria|mount|barco|nave|carro/.test(t) || eq?.topSpeed || eq?.crew) return 'Veículo';
  if (/escudo|shield/.test(t) || eq?.parry || eq?.cover) return 'Escudo';
  if (/armadura|armor/.test(t) || (eq?.armor !== undefined && eq?.armor !== null && eq?.armor !== '')) return 'Armadura';
  if (/arma|weapon|melee|ranged|fogo/.test(t) || eq?.damage) return 'Arma';
  return 'Geral';
}

function formatEdgeRequirementsText(edge) {
  if (!edge) return '';
  const reqs = edge.requirements ?? edge.requisites ?? edge.req;
  if (!reqs) return '';
  if (typeof reqs === 'string') return decodeHtmlEntities(stripHtml(reqs));
  if (Array.isArray(reqs)) {
    return reqs
      .map((r) => (typeof r === 'string' ? r : r?.label || `${r?.type || ''} ${r?.selector || ''} ${r?.value || ''}`.trim()))
      .filter(Boolean)
      .join(', ');
  }
  return '';
}

function extractPowerModifiers(power) {
  const mods = power?.modifiers || power?.modificadores || power?.powerModifiers || [];
  if (!Array.isArray(mods)) return [];
  return mods
    .map((m) => {
      if (typeof m === 'string') return { name: decodeHtmlEntities(m), cost: '', desc: '' };
      if (!m || typeof m !== 'object') return null;
      return {
        name: decodeHtmlEntities(m.name || m.nome || ''),
        cost: m.cost || m.pp || m.custo || '',
        desc: decodeHtmlEntities(stripHtml(m.description || m.desc || m.effect || '')),
      };
    })
    .filter((m) => m && m.name);
}

const ADVANCE_PICKER_TYPES = Object.freeze([
  { id: 'edge', label: 'Nova Vantagem' },
  { id: 'attribute', label: 'Aumentar Atributo' },
  { id: 'skill_single', label: 'Elevar 1 Perícia (> Atr.)' },
  { id: 'skill_dual', label: 'Elevar 2 Perícias (≤ Atr.)' },
  { id: 'hindrance', label: 'Remover Complicação' },
]);

function clone(v) {
  return typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v));
}

export class SwadeToolsCharacterBuilderApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: 'swadetools-character-builder',
    classes: ['swadetools-app', 'swadetools-builder-app'],
    window: {
      title: 'RPGnautas - SWADETools — Construtor & Progressão de Personagens',
      icon: 'fa-solid fa-wand-magic-sparkles',
      resizable: true,
    },
    position: {
      width: 1120,
      height: 760,
    },
    actions: {
      switchStep: SwadeToolsCharacterBuilderApp.#onSwitchStep,
      prevStep: SwadeToolsCharacterBuilderApp.#onPrevStep,
      nextStep: SwadeToolsCharacterBuilderApp.#onNextStep,
      toggleWorldRacesFilter: SwadeToolsCharacterBuilderApp.#onToggleWorldRacesFilter,
      retryServerLoad: SwadeToolsCharacterBuilderApp.#onRetryServerLoad,
      selectRace: SwadeToolsCharacterBuilderApp.#onSelectRace,
      selectRaceChoice: SwadeToolsCharacterBuilderApp.#onSelectRaceChoice,
      inspectItem: SwadeToolsCharacterBuilderApp.#onInspectItem,
      setEquipCategory: SwadeToolsCharacterBuilderApp.#onSetEquipCategory,
      setPowerRank: SwadeToolsCharacterBuilderApp.#onSetPowerRank,
      autoAddMandatoryPowers: SwadeToolsCharacterBuilderApp.#onAutoAddMandatoryPowers,
      goToPowersStep: SwadeToolsCharacterBuilderApp.#onGoToPowersStep,
      addHindrance: SwadeToolsCharacterBuilderApp.#onAddHindrance,
      removeHindrance: SwadeToolsCharacterBuilderApp.#onRemoveHindrance,
      adjustBenefit: SwadeToolsCharacterBuilderApp.#onAdjustBenefit,
      adjustAttr: SwadeToolsCharacterBuilderApp.#onAdjustAttr,
      addSkill: SwadeToolsCharacterBuilderApp.#onAddSkill,
      adjustSkill: SwadeToolsCharacterBuilderApp.#onAdjustSkill,
      removeSkill: SwadeToolsCharacterBuilderApp.#onRemoveSkill,
      addEdge: SwadeToolsCharacterBuilderApp.#onAddEdge,
      removeEdge: SwadeToolsCharacterBuilderApp.#onRemoveEdge,
      openCompanionPicker: SwadeToolsCharacterBuilderApp.#onOpenCompanionPicker,
      generateFollowers: SwadeToolsCharacterBuilderApp.#onGenerateFollowers,
      drawVeteranResult: SwadeToolsCharacterBuilderApp.#onDrawVeteranResult,
      reviewVeteranResult: SwadeToolsCharacterBuilderApp.#onReviewVeteranResult,
      addPower: SwadeToolsCharacterBuilderApp.#onAddPower,
      removePower: SwadeToolsCharacterBuilderApp.#onRemovePower,
      buyEquipment: SwadeToolsCharacterBuilderApp.#onBuyEquipment,
      toggleEquipStatus: SwadeToolsCharacterBuilderApp.#onToggleEquipStatus,
      removeEquipment: SwadeToolsCharacterBuilderApp.#onRemoveEquipment,
      setAdvanceType: SwadeToolsCharacterBuilderApp.#onSetAdvanceType,
      addPlannedAdvance: SwadeToolsCharacterBuilderApp.#onAddPlannedAdvance,
      applyNextPlannedAdvance: SwadeToolsCharacterBuilderApp.#onApplyNextPlannedAdvance,
      discardPlannedAdvance: SwadeToolsCharacterBuilderApp.#onDiscardPlannedAdvance,
      revertAdvance: SwadeToolsCharacterBuilderApp.#onRevertAdvance,
      saveCharacter: SwadeToolsCharacterBuilderApp.#onSaveCharacter,
      logoutBuilder: SwadeToolsCharacterBuilderApp.#onLogoutBuilder,
    },
  };

  static PARTS = {
    shell: {
      template: `modules/${MODULE_ID}/templates/character-builder.hbs`,
    },
  };

  #client;
  #sync;
  #engineLoader;
  #advanceSelection = { type: 'edge', value: '', secondValue: '', selectedPowers: [] };
  #pendingFocusFilter = null;
  #autoShownVeteranKeys = new Set();
  #state = {
    mode: 'create', // 'create' | 'edit' | 'advance'
    step: 'concept',
    loading: false,
    saving: false,
    offlineBlocked: false,
    errorMsg: '',
    statusMsg: '',
    actorDoc: null,
    remoteActorId: null,
    campaigns: [],
    selectedCampaignId: '',
    selectedSetting: 'swade',
    customSources: null,
    builderCtx: null,
    char: null,
    advanceType: 'edge',
    filters: {
      race: '',
      worldRacesOnly: true,
      hindrance: '',
      hindranceSeverity: '',
      skill: '',
      edge: '',
      power: '',
      powerRank: '',
      equipment: '',
      equipCategory: 'all',
      edgeMetOnly: true,
    },
    inspected: {
      race: '',
      hindrance: '',
      skill: '',
      edge: '',
      power: '',
      equipment: '',
    },
  };

  constructor({ client, sync = null, ...options } = {}) {
    super(options);
    this.#client = client;
    this.#sync = sync;
    this.#engineLoader = new RemoteBuilderEngine({ client });
  }

  async openFlow({ mode = 'create', actorDoc = null, remoteActorId = null, campaignId = null } = {}) {
    this.#state.mode = mode;
    this.#state.step = mode === 'advance' ? 'advances' : 'concept';
    this.#state.actorDoc = actorDoc || null;
    this.#state.remoteActorId =
      remoteActorId || actorDoc?.flags?.[MODULE_ID]?.actorId || null;
    this.#state.errorMsg = '';
    this.#state.statusMsg = '';
    this.#state.offlineBlocked = false;
    this.#state.char = null;
    this.#state.builderCtx = null;

    if (campaignId !== null && campaignId !== undefined) {
      this.#state.selectedCampaignId = String(campaignId);
    } else if (actorDoc?.flags?.[MODULE_ID]?.campaignId) {
      this.#state.selectedCampaignId = String(actorDoc.flags[MODULE_ID].campaignId);
    } else if (mode === 'create') {
      const linked = game.settings.settings.has(`${MODULE_ID}.linkedCampaignId`)
        ? String(game.settings.get(MODULE_ID, 'linkedCampaignId') || '')
        : '';
      this.#state.selectedCampaignId = linked;
    } else {
      this.#state.selectedCampaignId = '';
    }

    this.render({ force: true });
    if (this.#client.isAuthenticated) {
      await this._initializeSession({ forceReload: true });
    }
    return this;
  }

  async _initializeSession({ forceReload = false, preserveDraft = false } = {}) {
    this.#state.loading = true;
    this.#state.errorMsg = '';
    this.#state.offlineBlocked = false;
    const prevDraft = preserveDraft && this.#state.char ? clone(this.#state.char) : null;
    this.render({ force: true });

    try {
      this.#state.campaigns = await this.#client.getCampaigns().catch(() => []);

      let remoteActor = null;
      if (this.#state.mode !== 'create' && this.#state.remoteActorId && !prevDraft) {
        remoteActor = await this.#client.getActor(this.#state.remoteActorId);
        if (remoteActor?.campaignId) {
          this.#state.selectedCampaignId = String(remoteActor.campaignId);
        }
        if (remoteActor?.setting) {
          this.#state.selectedSetting = String(remoteActor.setting);
        }
      }

      const ctx = await this.#engineLoader.loadBuilderContext({
        campaignId: this.#state.selectedCampaignId || null,
        setting: this.#state.selectedSetting || 'swade',
        customSources: this.#state.customSources,
        forceReload,
      });
      this.#state.builderCtx = ctx;
      this.#state.selectedSetting = ctx.effectiveConfig.setting || this.#state.selectedSetting || 'swade';

      const authUser = game.settings.get(MODULE_ID, 'authUser');
      const playerName = authUser?.username || authUser?.displayName || game.user?.name || '';
      const rules = ctx.engines.SWADE_BUILDER_RULES;
      const ce = ctx.engines.CharEngine;

      let workingChar;
      if (prevDraft) {
        workingChar = prevDraft;
        if (workingChar.race) {
          const catalogRaces = ctx.catalogs.races || [];
          const matchedRace =
            catalogRaces.find((r) => r.name === workingChar.race.name) ||
            (rules.isHumanRaceName?.(workingChar.race.name, ce)
              ? catalogRaces.find((r) => rules.isHumanRaceName?.(r.name, ce))
              : null);
          if (matchedRace) {
            workingChar.race = matchedRace;
          } else {
            rules.applyRaceToCharacter(workingChar, null, ce);
          }
        }
        if (!Array.isArray(workingChar.equipment) || workingChar.equipment.length === 0) {
          workingChar.startingGold = ctx.effectiveConfig.startingGold;
          workingChar.coins = rules.buildInitialCoins(
            ctx.effectiveConfig.startingGold,
            ctx.effectiveConfig.currencyConfig,
            ctx.effectiveConfig.setting
          );
        }
      } else if (remoteActor) {
        const base = remoteActor.sheetData && typeof remoteActor.sheetData === 'object'
          ? { ...remoteActor, ...clone(remoteActor.sheetData), id: remoteActor.id }
          : clone(remoteActor);
        workingChar = ce?.hydrateCharacter ? await ce.hydrateCharacter(base) : base;
      } else if (this.#state.actorDoc) {
        workingChar = convertFoundryActorToSwadeTools(this.#state.actorDoc, null, {
          baseUrl: this.#client.baseUrl,
        });
      } else {
        workingChar = rules.createBlankCharacter({
          setting: ctx.effectiveConfig.setting,
          campaignConfig: ctx.effectiveConfig,
          playerName,
        });
      }

      this._normalizeWorkingChar(workingChar, ctx);
      this.#state.char = workingChar;
      this._recalculate();
    } catch (err) {
      if (err instanceof SwadeToolsAuthError) {
        this.#client.setToken('');
        await game.settings.set(MODULE_ID, 'authToken', '');
        await game.settings.set(MODULE_ID, 'authUser', null);
        this.#state.errorMsg = err.message;
      } else if (err instanceof SwadeToolsServerUnavailableError) {
        this.#state.offlineBlocked = true;
        this.#state.errorMsg = err.message;
      } else {
        this.#state.offlineBlocked = true;
        this.#state.errorMsg = `Servidor SWADEtools indisponível (${this.#client.baseUrl}): ${err?.message || 'falha de comunicação'}.`;
      }
    } finally {
      this.#state.loading = false;
      this.render({ force: true });
    }
  }

  _normalizeWorkingChar(char, ctx) {
    const cfg = ctx.effectiveConfig;
    const blank = ctx.engines.SWADE_BUILDER_RULES.createBlankCharacter({
      setting: cfg.setting,
      campaignConfig: cfg,
      playerName: char.playerName || '',
    });

    char.attributes = { ...blank.attributes, ...(char.attributes || {}) };
    char.racialAttributes = { ...blank.racialAttributes, ...(char.racialAttributes || {}) };
    char.benefits = { ...blank.benefits, ...(char.benefits || char.hindranceBenefits || {}) };
    const rawSkillsMap = {};
    if (Array.isArray(char.skills)) {
      for (const s of char.skills) {
        if (!s) continue;
        const sName = typeof s === 'string' ? s : s.name || s.skillName;
        if (!sName || isUnskilledSkillName(sName)) continue;
        const rawDie = typeof s === 'object' ? (s.die ?? s.level ?? 4) : 4;
        const sides = Number(String(typeof rawDie === 'object' ? rawDie?.sides : rawDie).match(/d?(\d+)/i)?.[1] || 4);
        rawSkillsMap[sName] = Math.max(4, Math.min(12, sides));
      }
    } else if (char.skills && typeof char.skills === 'object') {
      Object.assign(rawSkillsMap, char.skills);
    }
    const rawBlankSkills = { ...blank.skills };
    const initDisabledCore = new Set(
      (Array.isArray(char.disabledCoreSkills) ? char.disabledCoreSkills : []).map((x) => String(x || '').toLowerCase().trim())
    );
    for (const coreKey of Object.keys(rawBlankSkills)) {
      if (initDisabledCore.has(coreKey.toLowerCase())) delete rawBlankSkills[coreKey];
    }
    const mergedSkills = { ...rawBlankSkills, ...rawSkillsMap };
    char.skills = ctx.engines.SWADE_BUILDER_RULES?.ensureUnskilledSkill
      ? ctx.engines.SWADE_BUILDER_RULES.ensureUnskilledSkill(mergedSkills)
      : { ...mergedSkills, 'Testes Sem Perícias': 4 };
    char.racialSkills = char.racialSkills || {};
    char.racialAttributeMax = char.racialAttributeMax || {};
    char.racialSkillMax = char.racialSkillMax || {};
    char.disabledCoreSkills = Array.isArray(char.disabledCoreSkills) ? char.disabledCoreSkills : [];
    char.hindrances = Array.isArray(char.hindrances) ? char.hindrances : [];
    char.edges = Array.isArray(char.edges) ? char.edges : [];
    char.powers = Array.isArray(char.powers) ? char.powers : [];
    char.equipment = Array.isArray(char.equipment) ? char.equipment : [];
    char.advances = Array.isArray(char.advances) ? char.advances : [];
    if (ctx.engines.SWADE_BUILDER_RULES?.stripVeteranAutoAdvances) {
      ctx.engines.SWADE_BUILDER_RULES.stripVeteranAutoAdvances(char);
    } else {
      char.advances = char.advances.filter((a) => {
        if (!a) return false;
        const idStr = String(a.id || '').trim();
        const nameStr = String(a.name || '').trim();
        if (/^adv_(?:veterano|vet_horror)_\d+$/i.test(idStr)) return false;
        if (/^Progresso\s*\(Veterano\s+d[eo]\s+(?:Oeste Estranho|Velho Oeste|Mundo Sombrio)\)$/i.test(nameStr)) {
          return false;
        }
        return a.auto !== true || (!/^adv_(?:veterano|vet_horror)_/i.test(idStr) && !/progresso\s*\(veterano/i.test(nameStr));
      });
    }
    char.plannedAdvances = Array.isArray(char.plannedAdvances) ? char.plannedAdvances : [];
    char.companions = Array.isArray(char.companions) ? char.companions : [];
    char.edgeChoices = char.edgeChoices && typeof char.edgeChoices === 'object' ? char.edgeChoices : {};
    char.edgesStage = char.edgesStage || {};
    char.campaignId = cfg.campaignId || null;
    char.setting = cfg.setting;
    char.activeSources = [...cfg.activeSources];
    char.currencyName = cfg.currencyName;
    char.currencySymbol = cfg.currencySymbol;
    char.currencyConfig = cfg.currencyConfig;
    char.campaignActiveSources = [...cfg.activeSources];
    char.campaignExcludedItems = [...(cfg.excludedItems || [])];
    char.campaignRulesConfig = { ...(cfg.rulesConfig || {}) };
    if (char.startingGold === undefined || this.#state.mode === 'create') {
      char.startingGold = cfg.startingGold;
    }
    if (!char.coins || typeof char.coins !== 'object') {
      char.coins = { ...blank.coins };
    }
    const rules = ctx.engines.SWADE_BUILDER_RULES;
    const ce = ctx.engines.CharEngine;
    if (char.race && !(Number(char.freeEdgesFromRace) > 0)) {
      const rName = typeof char.race === 'string' ? char.race : char.race?.name || '';
      const dMods = typeof char.race === 'object' ? ce?.extractDataModifiers?.(char.race, false, char) : null;
      const tMods = ce?.parseModifiers?.(
        typeof char.race === 'object' ? char.race.description || '' : '',
        rName,
        char
      );
      const freeEdgeCount = Math.max(
        Number(dMods?.freeEdges) || 0,
        Number(tMods?.freeEdges) || 0,
        rules?.isHumanRaceName?.(rName, ce) ? 1 : 0
      );
      if (freeEdgeCount > 0) char.freeEdgesFromRace = freeEdgeCount;
    }
  }

  _recalculate() {
    const ctx = this.#state.builderCtx;
    const char = this.#state.char;
    if (!ctx || !char) return;
    const { CharEngine, SWADE_PLANNED_ADVANCES } = ctx.engines;
    if (CharEngine?.recalculate) {
      try {
        CharEngine.recalculate(char, {
          applyConditions: false,
          applyWounds: false,
          applyEncumbrance: true,
          applyActiveEffects: false,
        });
      } catch {}
    }
    if (SWADE_PLANNED_ADVANCES?.simulateAndValidateChain) {
      try {
        SWADE_PLANNED_ADVANCES.simulateAndValidateChain(char, ctx.catalogs);
      } catch {}
    }
  }

  async _prepareContext() {
    const preset = game.settings.get(MODULE_ID, 'serverPreset') || 'prod';
    const customBaseUrl = game.settings.get(MODULE_ID, 'customBaseUrl') || SERVER_PRESETS.prod;

    if (!this.#client.isAuthenticated) {
      return {
        isAuthenticated: false,
        loading: this.#state.loading,
        errorMsg: this.#state.errorMsg,
        serverPreset: preset,
        isServerProd: preset === 'prod',
        isServerLocal: preset === 'local',
        isServerCustom: preset === 'custom',
        customBaseUrl,
      };
    }

    const ctx = this.#state.builderCtx;
    const char = this.#state.char;
    const baseUrl = this.#client.baseUrl;
    const authUser = game.settings.get(MODULE_ID, 'authUser');

    if (this.#state.offlineBlocked || !ctx || !char) {
      return {
        isAuthenticated: true,
        offlineBlocked: this.#state.offlineBlocked,
        loading: this.#state.loading,
        saving: this.#state.saving,
        errorMsg: this.#state.errorMsg,
        statusMsg: this.#state.statusMsg,
        baseUrl,
        authUsername: authUser?.displayName || authUser?.username || 'Usuário',
      };
    }

    const rules = ctx.engines.SWADE_BUILDER_RULES;
    const ce = ctx.engines.CharEngine;
    const pa = ctx.engines.SWADE_PLANNED_ADVANCES;
    const cfg = ctx.effectiveConfig;
    const budgets = rules.calculateBuilderBudgets(char, {
      builderConfig: cfg,
      compendiums: ctx.catalogs,
      charEngine: ce,
    });

    const q = (key) => String(this.#state.filters[key] || '').trim().toLowerCase();
    const matchQ = (item, key) => {
      const needle = q(key);
      if (!needle) return true;
      return `${item.name || ''} ${item.category || ''} ${item.source || ''} ${stripHtml(item.description || '')}`
        .toLowerCase()
        .includes(needle);
    };

    const abInfo = ce?.getArcanePowerRestrictions
      ? ce.getArcanePowerRestrictions(char, ctx.catalogs.edges || [])
      : { hasArcane: false, abEdges: [], pmEdges: [] };
    const missingMandatory = ce?.getMissingMandatoryPowers
      ? ce.getMissingMandatoryPowers(char, ctx.catalogs.edges || [])
      : [];
    const maxPowers = rules.getStartingPowerLimit
      ? rules.getStartingPowerLimit(char, ctx.catalogs.edges || [], ce)
      : abInfo?.hasArcane ? 3 : 0;
    const hasArcane = Boolean(abInfo?.hasArcane);
    const abNamesList = [
      ...((abInfo?.abEdges || []).map((e) => e.name)),
      ...((abInfo?.pmEdges || []).map((e) => e.name)),
    ].filter(Boolean);
    const abNamesLabel = abNamesList.join(', ');
    const mandatoryNameSet = new Set(missingMandatory.map((m) => String(m.name || '').trim().toLowerCase()));

    const stepIds = BUILDER_STEPS.map((s) => s.id);
    const completionMap = rules.getStepCompletionMap
      ? rules.getStepCompletionMap(stepIds, char, {
          builderConfig: cfg,
          compendiums: ctx.catalogs,
          charEngine: ce,
          budgets,
        })
      : Object.fromEntries(stepIds.map((id) => [id, { valid: true, reason: '', unlocked: true }]));

    const isCreate = this.#state.mode === 'create';
    const steps = BUILDER_STEPS.map((s) => {
      const st = completionMap[s.id] || { valid: true, reason: '', unlocked: true };
      const isPowersTab = s.id === 'powers';
      const isSkipped = isPowersTab && !hasArcane;
      const unlocked = (!isCreate || st.unlocked) && !isSkipped;
      let badgeText = '';
      if (isPowersTab && hasArcane) {
        badgeText = `${char.powers?.length || 0}/${maxPowers}`;
      }
      return {
        ...s,
        active: s.id === this.#state.step,
        valid: st.valid,
        isSkipped,
        unlocked,
        badgeText,
        lockReason: isSkipped
          ? 'Selecione um Antecedente Arcano ou Poderes Místicos na etapa Vantagens para liberar Poderes.'
          : !unlocked
            ? st.reason || 'Complete as etapas anteriores'
            : st.reason || '',
      };
    });

    const curStepIdx = stepIds.indexOf(this.#state.step);
    const curStepCheck = completionMap[this.#state.step] || { valid: true, reason: '' };
    const isFirstStep = curStepIdx <= 0;
    const isLastStep = curStepIdx === stepIds.length - 1;
    const canAdvanceStep = !isCreate || curStepCheck.valid;
    const canSaveCharacter = isCreate
      ? Object.values(completionMap).every((st) => st.valid)
      : Boolean(String(char.name || '').trim());

    const campaigns = (this.#state.campaigns || []).map((c) => ({
      ...c,
      selected: String(c.id) === String(this.#state.selectedCampaignId || ''),
    }));
    const settingsList = Object.keys(rules.SETTING_CORE_SOURCES || { swade: ['swade'] }).map((code) => ({
      code,
      label: ctx.sources?.find((s) => s.code === code)?.name || code.toUpperCase(),
      selected: code === this.#state.selectedSetting,
    }));
    const activeSet = new Set(cfg.activeSources || []);
    const selectableSources = (ctx.sources || []).map((s) => ({
      ...s,
      checked: activeSet.has(s.code),
      locked: s.code === 'swade' || cfg.restrictBooks,
    }));

    const resolveInspected = (key, filteredList, fullCatalog, formatDetailFn) => {
      const targetKey = String(this.#state.inspected[key] || '');
      let rawOrMapped = targetKey
        ? filteredList.find((item) => String(item.id ?? item.name) === targetKey || item.name === targetKey)
        : null;
      if (!rawOrMapped && targetKey && Array.isArray(fullCatalog)) {
        const rawMatch = fullCatalog.find(
          (item) => String(item.id ?? item.name) === targetKey || item.name === targetKey
        );
        if (rawMatch) rawOrMapped = rawMatch;
      }
      if (!rawOrMapped && filteredList.length > 0) {
        rawOrMapped = filteredList[0];
      }
      const chosenKey = rawOrMapped ? String(rawOrMapped.id ?? rawOrMapped.name) : '';
      for (const item of filteredList) {
        item.isInspected = Boolean(chosenKey && String(item.id ?? item.name) === chosenKey);
      }
      return rawOrMapped ? formatDetailFn(rawOrMapped) : null;
    };

    const allRaces = ctx.catalogs.races || [];
    const hasNonSwadeRace = allRaces.some((r) => {
      const s = String(r.source || 'swade').toLowerCase();
      return s !== 'swade';
    });
    const worldRacesOnly = Boolean(this.#state.filters.worldRacesOnly);
    const racesFilteredByWorld =
      worldRacesOnly && hasNonSwadeRace && cfg.setting !== 'swade' && !cfg.allowedAncestries?.length
        ? allRaces.filter((r) => {
            const s = String(r.source || 'swade').toLowerCase();
            const n = String(r.name || '').toLowerCase().trim();
            return s !== 'swade' || ['humano', 'humanos', 'human', 'humans'].includes(n);
          })
        : allRaces;

    const races = (racesFilteredByWorld.length ? racesFilteredByWorld : allRaces)
      .filter((r) => matchQ(r, 'race'))
      .slice(0, 80)
      .map((r) => ({
        ...r,
        key: String(r.id ?? r.name),
        selected: Boolean(char.race && (char.race.id === r.id || char.race.name === r.name)),
        shortDesc: decodeHtmlEntities(stripHtml(r.description || r.summary || '')).slice(0, 120),
      }));

    const inspectedRace = resolveInspected('race', races, allRaces, (r) => {
      const abilities = Array.isArray(r.abilities)
        ? r.abilities
            .map((ab) => ({
              name: decodeHtmlEntities(ab.name || ab.title || ''),
              desc: decodeHtmlEntities(stripHtml(ab.description || ab.desc || '')),
            }))
            .filter((ab) => ab.name || ab.desc)
        : [];
      const rawChoices = Array.isArray(r.choices) ? r.choices : [];
      const activeChoice = char.raceChoice || (char.meioElfoChoice === 'agility' ? 'heritage_agility' : char.meioElfoChoice === 'edge' ? 'heritage_edge' : rawChoices[0]?.id || '');
      const raceChoices = rawChoices.map((ch) => ({
        id: ch.id,
        label: ch.label,
        selected: Boolean(char.race && (char.race.id === r.id || char.race.name === r.name) && activeChoice === ch.id),
      }));
      return {
        ...r,
        key: String(r.id ?? r.name),
        selected: Boolean(char.race && (char.race.id === r.id || char.race.name === r.name)),
        sourceLabel: String(r.source || 'swade').toUpperCase(),
        imgUrl: r.img ? resolveImageUrl(r.img, baseUrl, '') : '',
        abilities,
        choices: raceChoices,
        hasChoices: Boolean(char.race && (char.race.id === r.id || char.race.name === r.name) && raceChoices.length > 0),
        descriptionHtml: toRichHtml(r.description || r.summary || '', baseUrl),
      };
    });

    const worldRaceFilterLabel = cfg.allowedAncestries?.length
      ? `Ancestralidades definidas pelo Mundo (${cfg.campaignName || 'Campanha'})`
      : (rules.HUMAN_ONLY_SETTINGS || []).includes(cfg.setting)
        ? `Filtro ativo do cenário (${cfg.setting}): Humanos e raças específicas`
        : cfg.mode === 'world'
          ? `Filtro ativo do Mundo (${cfg.campaignName || cfg.setting})`
          : `Fontes ativas: ${(cfg.activeSources || ['swade']).join(', ')}`;

    const resolveHindSeverity = (h) => {
      if (rules.getHindranceSeverityInfo) return rules.getHindranceSeverityInfo(h);
      const sev = String(h?.severity || h?.type || '').toLowerCase();
      if (/amb[ao]s|both|either|menor\s*(?:ou|\/)\s*maior/.test(sev)) {
        return { type: 'Ambos', canMinor: true, canMajor: true, label: 'Ambos', shortLabel: 'Ambos (Menor / Maior)' };
      }
      if (/maior|major/.test(sev) || h?.major === true) {
        return { type: 'Maior', canMinor: false, canMajor: true, label: 'Maior', shortLabel: 'Maior (2 pts)' };
      }
      return { type: 'Menor', canMinor: true, canMajor: false, label: 'Menor', shortLabel: 'Menor (1 pt)' };
    };

    const hindranceSevFilter = String(this.#state.filters.hindranceSeverity || '').trim();
    const hindranceSeverityOptions = [
      { value: '', label: 'Todas as Gravidades', selected: hindranceSevFilter === '' },
      { value: 'Menor', label: 'Menor (1 pt)', selected: hindranceSevFilter === 'Menor' },
      { value: 'Maior', label: 'Maior (2 pts)', selected: hindranceSevFilter === 'Maior' },
      { value: 'Ambos', label: 'Ambos (Menor / Maior)', selected: hindranceSevFilter === 'Ambos' },
    ];

    const hindrances = (ctx.catalogs.hindrances || [])
      .filter((h) => matchQ(h, 'hindrance'))
      .map((h) => {
        const sevInfo = resolveHindSeverity(h);
        const alreadyAdded = (char.hindrances || []).some((ch) => ch.name === h.name);
        return {
          ...h,
          key: String(h.id ?? h.name),
          canMinor: sevInfo.canMinor && !alreadyAdded,
          canMajor: sevInfo.canMajor && !alreadyAdded,
          alreadyAdded,
          severityType: sevInfo.type,
          severityLabel: sevInfo.shortLabel,
          shortDesc: decodeHtmlEntities(stripHtml(h.description || '')).slice(0, 110),
        };
      })
      .filter((h) => {
        if (!hindranceSevFilter) return true;
        if (hindranceSevFilter === 'Ambos') return h.severityType === 'Ambos';
        if (hindranceSevFilter === 'Menor') return h.severityType === 'Menor' || h.severityType === 'Ambos';
        if (hindranceSevFilter === 'Maior') return h.severityType === 'Maior' || h.severityType === 'Ambos';
        return true;
      })
      .slice(0, 160);

    const inspectedHindrance = resolveInspected('hindrance', hindrances, ctx.catalogs.hindrances, (h) => {
      const sevInfo = resolveHindSeverity(h);
      const alreadyAdded = (char.hindrances || []).some((ch) => ch.name === h.name);
      return {
        ...h,
        key: String(h.id ?? h.name),
        alreadyAdded,
        canMinor: sevInfo.canMinor && !alreadyAdded,
        canMajor: sevInfo.canMajor && !alreadyAdded,
        severityType: sevInfo.type,
        severityLabel: sevInfo.shortLabel,
        sourceLabel: String(h.source || 'swade').toUpperCase(),
        descriptionHtml: toRichHtml(h.description || '', baseUrl),
      };
    });

    const selectedHindrances = (char.hindrances || []).map((h, idx) => ({
      ...h,
      index: idx,
      type: h.type || (h.major || h.severity === 'major' ? 'Maior' : 'Menor'),
      isRaceLocked: Boolean(rules.isFromRaceItem ? rules.isFromRaceItem(h) : h.fromRace || h.isRacial),
      isVeteranLocked: Boolean(rules.isFromVeteranHindrance ? rules.isFromVeteranHindrance(h) : h.fromVeteran || h.permanent),
      isLocked: Boolean(
        (rules.isFromRaceItem ? rules.isFromRaceItem(h) : h.fromRace || h.isRacial) ||
        (rules.isFromVeteranHindrance ? rules.isFromVeteranHindrance(h) : h.fromVeteran || h.permanent)
      ),
    }));

    const remHindPts = budgets.remainingHindrancePoints;
    const ben = char.benefits || { attributes: 0, edges: 0, skills: 0, gold: 0 };
    const benefitRows = [
      { key: 'attributes', label: '+1 Atributo (2 pts)', current: ben.attributes || 0, canDec: (ben.attributes || 0) > 0, canInc: remHindPts >= 2 },
      { key: 'edges', label: '+1 Vantagem (2 pts)', current: ben.edges || 0, canDec: (ben.edges || 0) > 0, canInc: remHindPts >= 2 },
      { key: 'skills', label: '+1 Perícia (1 pt)', current: ben.skills || 0, canDec: (ben.skills || 0) > 0, canInc: remHindPts >= 1 },
      { key: 'gold', label: '+100% Dinheiro Inicial (1 pt)', current: ben.gold || 0, canDec: (ben.gold || 0) > 0, canInc: remHindPts >= 1 },
    ];

    const ATTR_DESC_PT = {
      agility: 'Destreza, coordenação motora, reflexos e combate.',
      smarts: 'Inteligência, percepção, conhecimento técnico e raciocínio.',
      spirit: 'Força de vontade, autocontrole, carisma e coragem.',
      strength: 'Poder físico, capacidade de carga e dano corpo a corpo.',
      vigor: 'Saúde, resistência física, absorção de ferimentos e fadiga.',
    };
    const fmtDieStr = (n) => (rules.formatStepDie ? rules.formatStepDie(n) : n > 12 ? `d12+${Math.round((n - 12) / 2)}` : `d${n}`);
    const attributes = rules.ATTR_KEYS.map((key) => {
      const sides = rules.parseDieSides ? rules.parseDieSides(char.attributes?.[key], 4) : Number(char.attributes?.[key] || 4);
      const bounds = rules.getRaceAttributeBounds
        ? rules.getRaceAttributeBounds(char, key)
        : { min: 4 + Number(char.racialAttributes?.[key] || 0) * 2, max: 12 + Number(char.racialAttributes?.[key] || 0) * 2, raceSteps: Number(char.racialAttributes?.[key] || 0) };
      const minSides = bounds.min;
      const maxSides = bounds.max;
      return {
        key,
        label: rules.ATTR_NAMES_PT[key] || key,
        desc: ATTR_DESC_PT[key] || '',
        die: fmtDieStr(sides),
        raceNote: bounds.raceSteps ? `+${bounds.raceSteps} raça (Máx ${fmtDieStr(maxSides)})` : maxSides < 12 ? `Máx ${fmtDieStr(maxSides)}` : '',
        canDec: sides > minSides,
        canInc: sides < maxSides && budgets.remainingAttributesPoints > 0,
      };
    });

    const isUnskilled = (x) =>
      rules.isUnskilledSkillName ? rules.isUnskilledSkillName(x) : isUnskilledSkillName(x);
    const unskilledSpec = rules.getUnskilledRollSpec
      ? rules.getUnskilledRollSpec(char, ctx.effectiveConfig)
      : { name: 'Testes Sem Perícias', sides: 4, modifier: -2, label: 'd4-2' };
    const fixedUnskilledSkill = {
      name: 'Testes Sem Perícias',
      key: '__unskilled__',
      die: unskilledSpec.label || 'd4-2',
      linkedLabel: 'Sem atributo',
      isFixed: true,
      isInspected: String(this.#state.inspected?.skill || '') === '__unskilled__',
    };
    const disabledCoreSet = new Set(
      (Array.isArray(char.disabledCoreSkills) ? char.disabledCoreSkills : []).map((s) => String(s || '').toLowerCase().trim())
    );
    const currentSkills = Object.entries(char.skills || {})
      .filter(([name]) => !isUnskilled(name))
      .map(([name, val]) => {
        const sides = rules.parseDieSides
          ? rules.parseDieSides(val, 4)
          : typeof val === 'object'
            ? val.sides || 4
            : Number(val) || 4;
        const skBounds = rules.getRaceSkillBounds
          ? rules.getRaceSkillBounds(char, name)
          : {
              min: (rules.CORE_SKILL_NAMES.includes(name) && !disabledCoreSet.has(name.toLowerCase())) ? 4 : 0,
              max: 12,
              isCore: rules.CORE_SKILL_NAMES.includes(name) && !disabledCoreSet.has(name.toLowerCase()),
              racialStart: Number(char.racialSkills?.[name] || 0),
            };
        const isCore = Boolean(skBounds.isCore);
        const lockedByRace = Number(skBounds.racialStart) >= 4;
        const linked = rules.getSkillLinkedAttr(name, ctx.catalogs.skills);
        const nextCost = sides < skBounds.max ? rules.getSkillCost(char, name, sides + 2, ctx.catalogs.skills) : null;
        return {
          name,
          key: name,
          die: fmtDieStr(sides),
          linkedLabel: rules.ATTR_NAMES_PT[linked] || linked,
          isCore,
          lockedByRace,
          nextCost,
          canDec: (isCore || lockedByRace) ? sides > skBounds.min : sides >= 4,
          canInc: sides < skBounds.max && budgets.remainingSkillsPoints >= (nextCost || 99),
          canRemove: !isCore && !lockedByRace,
          isInspected: String(this.#state.inspected.skill || '') === name,
        };
      });

    const ownedSkillSet = new Set(currentSkills.map((s) => s.name.toLowerCase()));
    const availableSkills = (ctx.catalogs.skills || [])
      .filter((s) => s.name && !isUnskilled(s) && !ownedSkillSet.has(s.name.toLowerCase()) && matchQ(s, 'skill'))
      .slice(0, 80)
      .map((s) => {
        const linkedKey = rules.getSkillLinkedAttr(s.name, ctx.catalogs.skills);
        const linkedLabel = rules.ATTR_NAMES_PT[linkedKey] || 'Astúcia';
        const buyCost = rules.getSkillCost(char, s.name, 4, ctx.catalogs.skills);
        return {
          ...s,
          key: String(s.id ?? s.name),
          linkedAttr: linkedLabel,
          buyCost,
          canBuy: budgets.remainingSkillsPoints >= buyCost,
          shortDesc: decodeHtmlEntities(stripHtml(s.description || '')).slice(0, 90),
        };
      });

    const inspectedSkill = resolveInspected('skill', availableSkills, ctx.catalogs.skills, (s) => {
      const linkedKey = rules.getSkillLinkedAttr(s.name, ctx.catalogs.skills);
      const linkedLabel = rules.ATTR_NAMES_PT[linkedKey] || 'Astúcia';
      const ownedEntry = currentSkills.find((cs) => cs.name.toLowerCase() === String(s.name || '').toLowerCase());
      const buyCost = rules.getSkillCost(char, s.name, 4, ctx.catalogs.skills);
      return {
        ...s,
        key: String(s.id ?? s.name),
        linkedAttr: linkedLabel,
        sourceLabel: String(s.source || 'swade').toUpperCase(),
        owned: Boolean(ownedEntry),
        currentDie: ownedEntry?.die || null,
        isCore: Boolean(ownedEntry?.isCore || rules.CORE_SKILL_NAMES.includes(s.name)),
        buyCost,
        canBuy: !ownedEntry && budgets.remainingSkillsPoints >= buyCost,
        descriptionHtml: toRichHtml(s.description || '', baseUrl),
      };
    });
    if (fixedUnskilledSkill.isInspected) {
      for (const s of availableSkills) s.isInspected = false;
      inspectedSkill = {
        name: fixedUnskilledSkill.name,
        key: fixedUnskilledSkill.key,
        linkedAttr: 'Nenhum',
        sourceLabel: 'SWADE',
        owned: true,
        isFixed: true,
        isCore: false,
        canBuy: false,
        currentDie: fixedUnskilledSkill.die,
        buyCost: 0,
        descriptionHtml:
          '<div class="swade-core"><p>Se uma personagem n&atilde;o tem uma per&iacute;cia para uma a&ccedil;&atilde;o que est&aacute; tentando realizar, ela rola um <strong>d4</strong> como seu dado de per&iacute;cia (e um Dado Selvagem se for um Carta Selvagem) e subtrai <strong>2</strong> do total (em ambos os dados).</p><p>O Mestre pode decidir que certas tarefas n&atilde;o podem ser tentadas sem possuir a per&iacute;cia, como realizar uma cirurgia complexa ou pilotar um jato comercial.</p><p><em>Per&iacute;cia fixa em todas as fichas: n&atilde;o pode ser comprada, melhorada nem piorada.</em></p></div>',
      };
    }

    const fullEdgeSimState = {
      attributes: char.attributes,
      skills: char.skills,
      edges: char.edges,
      hindrances: char.hindrances || [],
      powers: char.powers || [],
      race: char.race || null,
      raceChoice: char.raceChoice || null,
      meioElfoChoice: char.meioElfoChoice || null,
      edgeChoices: char.edgeChoices || {},
      wildCard: char.isWildCard !== false,
    };
    const isSigWeaponFn = (eObj) =>
      Boolean(
        rules.isSignatureWeaponEdge
          ? rules.isSignatureWeaponEdge(eObj)
          : pa?.isEdgeInstanceSignatureWeapon?.(eObj)
      );
    const getMultiplicity = (eObj) => {
      if (rules.getEdgeMultiplicityInfo) {
        return rules.getEdgeMultiplicityInfo(eObj);
      }
      const n = String(eObj?.name || '').toLowerCase();
      return {
        canBeMultiple:
          eObj?.repeatable === true ||
          isSigWeaponFn(eObj) ||
          n.includes('novos poderes') ||
          n.includes('novo poder') ||
          n.includes('pontos de poder') ||
          n === 'profissional' ||
          n === 'especialista' ||
          n === 'mestre' ||
          n.includes('artes marciais') ||
          n.includes('cultura rica'),
        isOncePerRank: false,
      };
    };

    const edgeMetOnly = this.#state.filters.edgeMetOnly;
    const edges = (ctx.catalogs.edges || [])
      .filter((e) => matchQ(e, 'edge'))
      .map((e) => {
        const simForEdge = {
          ...fullEdgeSimState,
          edges: (char.edges || []).filter((ceItem) => ceItem && ceItem.name !== e.name),
        };
        const chk = pa?.checkEdgeRequirementsAgainstSimState
          ? pa.checkEdgeRequirementsAgainstSimState(e, budgets.stage?.name || 'Novato', simForEdge, ctx.catalogs.edges || [], {
              ignoreDuplicateCheck: true,
            })
          : { valid: true, reason: '' };
        const ownedCount = (char.edges || []).filter((ceItem) => ceItem.name === e.name).length;
        const owned = ownedCount > 0;
        const mult = getMultiplicity(e);
        const repeatable = mult.canBeMultiple;
        const alreadyAtThisRank = Boolean(mult.isOncePerRank && ownedCount >= 1);
        const canAdd = Boolean(chk?.valid) && (!owned || (repeatable && !alreadyAtThisRank)) && budgets.remainingEdges > 0;
        const isArcaneGrant = Boolean(
          ce?.isArcaneBackgroundEdge?.(e, ctx.catalogs.edges || []) || /novos poderes/i.test(e.name || '')
        );
        const dupReason = alreadyAtThisRank ? 'Já adquirida no Estágio atual (1× por Estágio).' : '';
        return {
          ...e,
          key: String(e.id ?? e.name),
          rankLabel: e.rank || e.stage || 'Novato',
          categoryLabel: e.category || e.type || 'Vantagem',
          reqValid: Boolean(chk?.valid) && !alreadyAtThisRank,
          reqReason: chk?.reason || dupReason || ((!owned || (repeatable && !alreadyAtThisRank)) && budgets.remainingEdges <= 0 ? 'Sem pontos de Vantagem disponíveis' : ''),
          reqSummary: formatEdgeRequirementsText(e),
          owned,
          repeatable,
          isOncePerRank: Boolean(mult.isOncePerRank),
          canAdd,
          isArcaneGrant,
          shortDesc: decodeHtmlEntities(stripHtml(e.description || '')).slice(0, 110),
        };
      })
      .filter((e) => !edgeMetOnly || e.reqValid || e.owned)
      .slice(0, 80);

    const inspectedEdge = resolveInspected('edge', edges, ctx.catalogs.edges, (e) => {
      const simForEdge = {
        ...fullEdgeSimState,
        edges: (char.edges || []).filter((ceItem) => ceItem && ceItem.name !== e.name),
      };
      const chk = pa?.checkEdgeRequirementsAgainstSimState
        ? pa.checkEdgeRequirementsAgainstSimState(e, budgets.stage?.name || 'Novato', simForEdge, ctx.catalogs.edges || [], {
            ignoreDuplicateCheck: true,
          })
        : { valid: true, reason: '' };
      const ownedCount = (char.edges || []).filter((ceItem) => ceItem.name === e.name).length;
      const owned = ownedCount > 0;
      const mult = getMultiplicity(e);
      const repeatable = mult.canBeMultiple;
      const alreadyAtThisRank = Boolean(mult.isOncePerRank && ownedCount >= 1);
      const canAdd = Boolean(chk?.valid) && (!owned || (repeatable && !alreadyAtThisRank)) && budgets.remainingEdges > 0;
      const isArcaneGrant = Boolean(
        ce?.isArcaneBackgroundEdge?.(e, ctx.catalogs.edges || []) || /novos poderes/i.test(e.name || '')
      );
      let grantHint = '';
      if (isArcaneGrant) {
        const cnt = /novos poderes/i.test(e.name || '')
          ? 2
          : rules.getSingleArcaneEdgePowerCount
            ? rules.getSingleArcaneEdgePowerCount(e, char)
            : 3;
        grantHint = cnt > 0
          ? `Concede ${cnt} poder(es) na etapa 7. Poderes.`
          : 'Libera acesso à etapa 7. Poderes.';
      }
      const dupReason = alreadyAtThisRank ? 'Já adquirida no Estágio atual (1× por Estágio).' : '';
      return {
        ...e,
        key: String(e.id ?? e.name),
        rankLabel: e.rank || e.stage || 'Novato',
        categoryLabel: e.category || e.type || 'Vantagem',
        sourceLabel: String(e.source || 'swade').toUpperCase(),
        reqValid: Boolean(chk?.valid) && !alreadyAtThisRank,
        reqReason: chk?.reason || dupReason || '',
        reqSummary: formatEdgeRequirementsText(e),
        owned,
        repeatable,
        isOncePerRank: Boolean(mult.isOncePerRank),
        canAdd,
        isArcaneGrant,
        grantHint,
        descriptionHtml: toRichHtml(e.description || '', baseUrl),
      };
    });

    const weaponSkillsCatalog = (rules.getWeaponSkillChoices
      ? rules.getWeaponSkillChoices(char)
      : ['Lutar', 'Atirar', 'Atletismo'].map((sk) => {
          const die = pa?.getSimSkillDie ? pa.getSimSkillDie(char.skills, sk) : Number(char.skills?.[sk] || 0);
          return { skill: sk, die, met: die >= 8 };
        })
    ).map((s) => ({
      ...s,
      dieLabel: s.die > 0 ? `d${s.die}` : 'não possui',
    }));
    const invWeaponSuggestions = Array.from(
      new Set(
        (char.equipment || [])
          .filter((eq) => eq && (eq.damage || eq.range || /arma|weapon/i.test(String(eq.type || ''))))
          .map((eq) => String(eq.customName || eq.name || '').trim())
          .filter(Boolean)
      )
    );
    const specialOpts = rules.SPECIAL_EDGE_CHOICE_OPTIONS || {};
    const sortedSkillNames = Array.from(
      new Set((ctx.catalogs.skills || []).map((s) => String(s.name || '').trim()).filter((n) => n && !isUnskilled(n)))
    ).sort((a, b) => a.localeCompare(b, 'pt-BR'));
    const majorHindranceList = (ctx.catalogs.hindrances || [])
      .filter((h) => {
        const sev = String(h?.severity || h?.type || '').toLowerCase();
        const isAlready = (char.hindrances || []).some(
          (ch) => ch.name === h.name && ch.instanceId !== 'hind_vet_horror'
        );
        return !isAlready && (!sev || sev === 'either' || sev === 'major' || sev === 'ambas' || sev === 'maior');
      })
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'pt-BR'));
    const signatureGearWeaponList = Array.from(
      new Set([...invWeaponSuggestions, ...(specialOpts.defaultWeapons || [])])
    );
    const mentalMinorHindranceList = rules.getVeteranMentalMinorOptions
      ? rules.getVeteranMentalMinorOptions(ctx.catalogs.hindrances || [], char)
      : (ctx.catalogs.hindrances || [])
          .filter((h) => {
            const sev = String(h?.severity || h?.type || '').toLowerCase();
            return h?.name && (!sev || sev === 'either' || sev === 'minor' || sev === 'ambas' || sev === 'menor');
          })
          .map((h) => h.name)
          .sort((a, b) => String(a).localeCompare(String(b), 'pt-BR'));
    const selectedEdges = (char.edges || []).map((e, idx) => {
      const instId = e.instanceId || `${e.id || e.name}_${idx}`;
      const isSig = isSigWeaponFn(e);
      const specialKind = rules.getSpecialEdgeKind ? rules.getSpecialEdgeKind(e) : (isSig ? 'signature_weapon' : null);
      const ec = e.instanceId && char.edgeChoices?.[e.instanceId] !== undefined ? char.edgeChoices[e.instanceId] : null;
      const weaponChoice =
        ec && typeof ec === 'object' && !Array.isArray(ec)
          ? String(ec.weapon || '')
          : Array.isArray(ec)
            ? String(ec[0] || '')
            : String(ec || '');
      const skillChoice =
        ec && typeof ec === 'object' && !Array.isArray(ec)
          ? String(ec.skill || '')
          : Array.isArray(ec)
            ? String(ec[1] || '')
            : '';
      const arr0 = Array.isArray(ec) ? String(ec[0] || '') : '';
      const arr1 = Array.isArray(ec) ? String(ec[1] || '') : '';
      const singleVal = Array.isArray(ec) ? String(ec[0] || '') : typeof ec === 'object' && ec ? String(ec.value || '') : String(ec || '');

      const isOracle = specialKind === 'oracle_mystery';
      const isVeteranCard = specialKind === 'veteran_card';
      const isVeteranHorror = specialKind === 'veteran_horror';
      const isCompanionCreature = specialKind === 'companion_creature';
      const isFollowers = specialKind === 'followers';
      const isScholar = specialKind === 'scholar_skills';
      const isExpert = specialKind === 'expert_skill';
      const isFavoredEnemy = specialKind === 'favored_enemy';
      const isFavoredTerrain = specialKind === 'favored_terrain';
      const isSignatureGearWeapon = specialKind === 'signature_gear_weapon';
      const isLanguages = specialKind === 'languages';
      const isPatronSpirit = specialKind === 'patron_spirit';

      if (isVeteranCard && !char.veteranoResult && !e.veteranoResult) {
        const shouldOpen = this.#state.step === 'edges' && !this.#autoShownVeteranKeys.has(instId);
        this.#autoShownVeteranKeys.add(instId);
        this.#applyVeteranForEdgeInstance(char, e, ctx, { showModal: shouldOpen });
      } else if (isVeteranHorror && !char.veteranoMundoSombrioResult && !e.veteranoMundoSombrioResult) {
        const shouldOpen = this.#state.step === 'edges' && !this.#autoShownVeteranKeys.has(instId);
        this.#autoShownVeteranKeys.add(instId);
        this.#applyVeteranForEdgeInstance(char, e, ctx, { showModal: shouldOpen });
      }

      const companionEntry = isCompanionCreature
        ? (char.companions || []).find((c) => c.linkedEdgeInstanceId === instId)
        : null;
      const followersList = isFollowers
        ? (char.companions || []).filter((c) => c.linkedEdgeInstanceId === instId)
        : [];
      const vrCard = isVeteranCard ? char.veteranoResult || e.veteranoResult || null : null;
      const vrHorror = isVeteranHorror ? char.veteranoMundoSombrioResult || e.veteranoMundoSombrioResult || null : null;

      const skEntry = weaponSkillsCatalog.find((s) => s.skill === skillChoice);
      let choiceValid = true;
      if (isSig) choiceValid = Boolean(weaponChoice.trim()) && Boolean(skEntry?.met);
      else if (isOracle) choiceValid = Boolean(String(char.oracleMystery || '').trim());
      else if (isVeteranCard) {
        choiceValid = Boolean(vrCard) && (!vrCard.needsMentalMinorChoice || Boolean(String(vrCard.chosenMentalMinorHindranceName || '').trim()));
      } else if (isVeteranHorror) {
        choiceValid = Boolean(vrHorror) && (!vrHorror.needsMajorChoice || Boolean(String(vrHorror.chosenMajorHindranceName || '').trim()));
      } else if (isScholar || isLanguages) choiceValid = Boolean(arr0.trim() && arr1.trim());
      else if (isExpert || isFavoredEnemy || isFavoredTerrain || isPatronSpirit || isSignatureGearWeapon) {
        choiceValid = Boolean(singleVal.trim());
      }

      let summaryHint = '';
      if (isSig && weaponChoice) summaryHint = `${weaponChoice}${skillChoice ? ` · ${skillChoice}` : ''}`;
      else if (isOracle && char.oracleMystery) {
        const mo = (specialOpts.oracleMysteries || []).find((m) => m.value === char.oracleMystery);
        summaryHint = mo ? `Mistério: ${mo.label}` : `Mistério: ${char.oracleMystery}`;
      } else if (isVeteranCard && vrCard) {
        const cardTxt = /coringa/i.test(String(vrCard.card?.val || '')) ? '★ Coringa' : `${vrCard.card?.val}${vrCard.card?.suit}`;
        summaryHint = `[${cardTxt}] ${vrCard.effect?.name || ''}`;
      } else if (isVeteranHorror && vrHorror) {
        summaryHint = `[d20: ${vrHorror.roll}] ${vrHorror.effect?.name || ''}`;
      } else if (isCompanionCreature && companionEntry) {
        summaryHint = companionEntry.name;
      } else if (isFollowers && followersList.length) {
        summaryHint = `${followersList.length} Seguidores`;
      } else if ((isScholar || isLanguages) && (arr0 || arr1)) {
        summaryHint = [arr0, arr1].filter(Boolean).join(', ');
      } else if (singleVal) {
        summaryHint = singleVal;
      }

      const veteranSummary = vrCard
        ? `Sacou [${vrCard.card?.val}${vrCard.card?.suit}] — ${vrCard.effect?.name}: ${vrCard.effect?.desc}`
        : vrHorror
          ? `Rolou 1d20 [${vrHorror.roll}] — ${vrHorror.effect?.name}: ${vrHorror.effect?.desc}`
          : '';
      const activeVr = vrCard || vrHorror;
      const veteranCardLabel = vrCard
        ? (/coringa/i.test(String(vrCard.card?.val || '')) ? `★ ${vrCard.card.val}` : `${vrCard.card?.val}${vrCard.card?.suit}`)
        : '';
      const veteranRollLabel = vrHorror ? `1d20 = ${vrHorror.roll}` : '';
      const veteranHindranceSummary = activeVr?.resolvedHindranceName
        ? `Complicação permanente: ${activeVr.resolvedHindranceName} (${activeVr.resolvedMajor ? 'Maior' : 'Menor'}, 0 pts)`
        : '';

      return {
        index: idx,
        instanceId: instId,
        name: e.name,
        fromRace: Boolean(e.fromRace || e.isRacial),
        specialKind,
        isSignatureWeapon: isSig,
        isOracle,
        isVeteranCard,
        isVeteranHorror,
        isCompanionCreature,
        isFollowers,
        isScholar,
        isExpert,
        isFavoredEnemy,
        isFavoredTerrain,
        isSignatureGearWeapon,
        isLanguages,
        isPatronSpirit,
        weaponChoice,
        skillChoice,
        arr0,
        arr1,
        singleVal,
        summaryHint,
        veteranSummary,
        veteranHasResult: Boolean(activeVr),
        veteranCardLabel,
        veteranRollLabel,
        veteranOutcomeName: activeVr?.effect?.name || '',
        veteranOutcomeDesc: activeVr?.effect?.desc || '',
        veteranHindranceSummary,
        veteranNeedsMentalMinorChoice: Boolean(isVeteranCard && vrCard?.needsMentalMinorChoice),
        veteranMentalMinorChosen: String(vrCard?.chosenMentalMinorHindranceName || ''),
        mentalMinorHindranceOptions: mentalMinorHindranceList.map((n) => ({
          value: n,
          label: n,
          selected: n === String(vrCard?.chosenMentalMinorHindranceName || ''),
        })),
        veteranNeedsMajorChoice: Boolean(isVeteranHorror && vrHorror?.needsMajorChoice),
        veteranMajorChosen: String(vrHorror?.chosenMajorHindranceName || ''),
        companionName: companionEntry?.name || '',
        followersCount: followersList.length,
        choiceValid,
        invWeapons: invWeaponSuggestions.map((w) => ({ name: w, selected: w === weaponChoice })),
        weaponSkills: weaponSkillsCatalog.map((s) => ({ ...s, selected: s.skill === skillChoice })),
        oracleMysteryOptions: (specialOpts.oracleMysteries || []).map((m) => ({
          ...m,
          selected: m.value === String(char.oracleMystery || ''),
        })),
        scholarSkill0Options: sortedSkillNames.map((n) => ({ value: n, label: n, selected: n === arr0 })),
        scholarSkill1Options: sortedSkillNames.map((n) => ({ value: n, label: n, selected: n === arr1 })),
        singleSkillOptions: sortedSkillNames.map((n) => ({ value: n, label: n, selected: n === singleVal })),
        enemyOptions: (specialOpts.enemyTypes || []).map((n) => ({ value: n, label: n, selected: n === singleVal })),
        terrainOptions: (specialOpts.terrains || []).map((n) => ({ value: n, label: n, selected: n === singleVal })),
        gearWeaponOptions: signatureGearWeaponList.map((n) => ({ value: n, label: n, selected: n === singleVal })),
        language0Options: (specialOpts.languages || []).map((n) => ({ value: n, label: n, selected: n === arr0 })),
        language1Options: (specialOpts.languages || []).map((n) => ({ value: n, label: n, selected: n === arr1 })),
        patronOptions: (specialOpts.patrons || []).map((n) => ({ value: n, label: n, selected: n === singleVal })),
        majorHindranceOptions: majorHindranceList.map((h) => ({
          value: h.name,
          label: h.name,
          selected: h.name === String(vrHorror?.chosenMajorHindranceName || ''),
        })),
      };
    });

    const powerRankFilter = String(this.#state.filters.powerRank || '').trim().toLowerCase();
    const powerRanksRaw = ['Novato', 'Experiente', 'Veterano', 'Heroico', 'Lendário'];
    const powerRankOptions = powerRanksRaw.map((r) => ({
      value: r.toLowerCase(),
      label: r,
      selected: powerRankFilter === r.toLowerCase(),
    }));

    const curPowersLen = char.powers?.length || 0;
    const powers = (ctx.catalogs.powers || [])
      .filter((p) => {
        if (!matchQ(p, 'power')) return false;
        if (!powerRankFilter) return true;
        const pr = String(p.rank || p.stage || 'Novato').toLowerCase();
        return pr.includes(powerRankFilter);
      })
      .map((p) => {
        const chk = ce?.checkArcanePowerAllowed
          ? ce.checkArcanePowerAllowed(p, char, ctx.catalogs.edges || [])
          : { allowed: true, reasons: [] };
        const owned = (char.powers || []).some((cp) => cp.name === p.name);
        const atLimit = maxPowers > 0 && curPowersLen >= maxPowers;
        const isMandatory = mandatoryNameSet.has(String(p.name || '').trim().toLowerCase());
        return {
          ...p,
          key: String(p.id ?? p.name),
          rankLabel: p.rank || p.stage || 'Novato',
          ppLabel: p.pp ?? p.powerPoints ?? p.custo ?? '-',
          rangeLabel: p.range || p.alcance || '-',
          durationLabel: p.duration || p.duracao || '-',
          allowed: Boolean(chk?.allowed),
          denyReason: chk?.reasons?.[0] || (atLimit && !owned ? `Limite de poderes atingido (${maxPowers})` : ''),
          owned,
          isMandatory,
          canAdd: Boolean(chk?.allowed) && !owned && !atLimit && hasArcane,
          shortDesc: decodeHtmlEntities(stripHtml(p.description || '')).slice(0, 110),
        };
      })
      .sort((a, b) => {
        const score = (x) => (x.isMandatory && !x.owned ? 0 : x.allowed && !x.owned ? 1 : x.owned ? 2 : 3);
        return score(a) - score(b);
      })
      .slice(0, 100);

    const inspectedPower = resolveInspected('power', powers, ctx.catalogs.powers, (p) => {
      const chk = ce?.checkArcanePowerAllowed
        ? ce.checkArcanePowerAllowed(p, char, ctx.catalogs.edges || [])
        : { allowed: true, reasons: [] };
      const owned = (char.powers || []).some((cp) => cp.name === p.name);
      const atLimit = maxPowers > 0 && curPowersLen >= maxPowers;
      return {
        ...p,
        key: String(p.id ?? p.name),
        rankLabel: p.rank || p.stage || 'Novato',
        ppLabel: p.pp ?? p.powerPoints ?? p.custo ?? '-',
        rangeLabel: p.range || p.alcance || '-',
        durationLabel: p.duration || p.duracao || '-',
        sourceLabel: String(p.source || 'swade').toUpperCase(),
        trappingText: decodeHtmlEntities(stripHtml(p.trapping || p.trappings || p.manifestacoes || '')),
        modifiers: extractPowerModifiers(p),
        allowed: Boolean(chk?.allowed),
        denyReasons: chk?.reasons || [],
        denyReason: chk?.reasons?.[0] || (atLimit && !owned ? `Limite de poderes atingido (${maxPowers})` : ''),
        owned,
        isMandatory: mandatoryNameSet.has(String(p.name || '').trim().toLowerCase()),
        canAdd: Boolean(chk?.allowed) && !owned && !atLimit && hasArcane,
        descriptionHtml: toRichHtml(p.description || '', baseUrl),
      };
    });

    const selectedPowerItems = (char.powers || []).map((p, idx) => ({
      index: idx,
      key: String(p.id ?? p.name),
      name: p.name,
      rankLabel: p.rank || p.stage || 'Novato',
      ppLabel: p.pp ?? p.powerPoints ?? p.custo ?? '-',
    }));

    const equipCategory = String(this.#state.filters.equipCategory || 'all');
    const equipSearchMatches = (ctx.catalogs.equipment || [])
      .filter((eq) => matchQ(eq, 'equipment'))
      .map((eq) => ({
        ...eq,
        equipCat: classifyEquipType(eq),
      }));
    const catCounts = { all: equipSearchMatches.length, Arma: 0, Armadura: 0, Escudo: 0, Geral: 0, Veículo: 0 };
    for (const eq of equipSearchMatches) {
      if (catCounts[eq.equipCat] !== undefined) catCounts[eq.equipCat] += 1;
    }
    const equipCategories = [
      { id: 'all', label: 'Todos', count: catCounts.all, active: equipCategory === 'all' },
      { id: 'Arma', label: 'Armas', count: catCounts.Arma, active: equipCategory === 'Arma' },
      { id: 'Armadura', label: 'Armaduras', count: catCounts.Armadura, active: equipCategory === 'Armadura' },
      { id: 'Escudo', label: 'Escudos', count: catCounts.Escudo, active: equipCategory === 'Escudo' },
      { id: 'Geral', label: 'Geral', count: catCounts.Geral, active: equipCategory === 'Geral' },
      { id: 'Veículo', label: 'Veículos', count: catCounts.Veículo, active: equipCategory === 'Veículo' },
    ];

    const shopEquipment = equipSearchMatches
      .filter((eq) => equipCategory === 'all' || eq.equipCat === equipCategory)
      .slice(0, 80)
      .map((eq) => {
        const basePrice = Number(eq.price ?? 0) || 0;
        const unitPrice = Number((basePrice * budgets.shopPriceMultiplier).toFixed(2));
        return {
          ...eq,
          key: String(eq.id ?? eq.name),
          unitPrice,
          basePrice,
          canBuy: unitPrice <= budgets.remainingGold,
          discounted: budgets.shoddyEquipment && basePrice > 0,
          shortDesc: decodeHtmlEntities(stripHtml(eq.description || eq.notes || '')).slice(0, 95),
        };
      });

    const inspectedEquipment = resolveInspected('equipment', shopEquipment, ctx.catalogs.equipment, (eq) => {
      const basePrice = Number(eq.price ?? 0) || 0;
      const unitPrice = Number((basePrice * budgets.shopPriceMultiplier).toFixed(2));
      const statPairs = [
        ['Dano', eq.damage],
        ['PA', eq.ap],
        ['Alcance', eq.range],
        ['CdT', eq.rof],
        ['Tiros', eq.shots],
        ['Força Mín.', eq.minStr || eq.minStrength],
        ['Armadura', eq.armor],
        ['Aparar', eq.parry],
        ['Cobertura', eq.cover],
        ['Vel. Máx.', eq.topSpeed],
        ['Resistência', eq.toughness],
        ['Tripulação', eq.crew],
        ['Peso', eq.weight !== undefined && eq.weight !== '' ? `${eq.weight} kg` : ''],
      ]
        .filter(([, val]) => val !== undefined && val !== null && String(val).trim() !== '' && String(val) !== '-')
        .map(([label, val]) => ({ label, value: decodeHtmlEntities(String(val)) }));
      return {
        ...eq,
        key: String(eq.id ?? eq.name),
        equipCat: eq.equipCat || classifyEquipType(eq),
        unitPrice,
        basePrice,
        canBuy: unitPrice <= budgets.remainingGold,
        discounted: budgets.shoddyEquipment && basePrice > 0,
        sourceLabel: String(eq.source || 'swade').toUpperCase(),
        stats: statPairs,
        descriptionHtml: toRichHtml(eq.description || eq.notes || '', baseUrl),
      };
    });

    const ownedEquipment = (char.equipment || []).map((eq, idx) => ({
      index: idx,
      key: String(eq.id ?? eq.name),
      name: eq.customName || eq.name,
      qty: eq.quantity || 1,
      weight: eq.weight || 0,
      status: eq.status || 'carried',
      price: eq.price ?? 0,
      isShoddy: Boolean(eq.isShoddy),
      isComfortable: Boolean(eq.isComfortable),
    }));

    const maxStageIdx = cfg.maxRankIndex ?? 4;
    const reqAdvs = budgets.requiredAdvances;
    const curAdvs = char.advances?.length || 0;
    const remainingRequiredAdvances = reqAdvs !== null && reqAdvs !== undefined
      ? Math.max(0, reqAdvs - curAdvs)
      : null;
    const atCreationAdvanceCap =
      this.#state.mode === 'create' && reqAdvs !== null && reqAdvs !== undefined && curAdvs >= reqAdvs;
    const nextAdvanceStage = pa?.getStageName
      ? pa.getStageName(curAdvs + 1)
      : 'Novato';
    const atMaxRank = pa?.getStageIndex
      ? pa.getStageIndex(curAdvs + 1) > maxStageIdx
      : false;

    const plannedList = (char.plannedAdvances || []).map((p, idx) => ({
      index: idx,
      name: p.name || p.edgeName || p.type,
      stage: p.stage || '',
      advanceNumber: p.advanceNumber || (char.advances?.length || 0) + idx + 1,
      isValid: p.isValid !== false,
      invalidReason: p.invalidReason || '',
    }));

    const appliedAdvances = (char.advances || []).map((a, idx) => ({
      index: idx,
      displayNumber: idx + 1,
      stageLabel: pa?.getStageName ? pa.getStageName(idx + 1) : 'Novato',
      id: a.id,
      name: a.name || a.type,
      type: a.type,
      isAuto: Boolean(a.auto),
    }));

    const isConceptStep = this.#state.step === 'concept';
    return {
      isAuthenticated: true,
      offlineBlocked: false,
      loading: this.#state.loading,
      saving: this.#state.saving,
      errorMsg: this.#state.errorMsg,
      statusMsg: this.#state.statusMsg,
      baseUrl,
      authUsername: authUser?.displayName || authUser?.username || 'Usuário',
      mode: this.#state.mode,
      isCreateMode: this.#state.mode === 'create',
      step: this.#state.step,
      steps,
      isFirstStep,
      isLastStep,
      canAdvanceStep,
      canSaveCharacter,
      curStepReason: curStepCheck.reason || '',
      isConceptStep,
      isRaceStep: this.#state.step === 'race',
      isHindrancesStep: this.#state.step === 'hindrances',
      isAttributesStep: this.#state.step === 'attributes',
      isSkillsStep: this.#state.step === 'skills',
      isEdgesStep: this.#state.step === 'edges',
      isPowersStep: this.#state.step === 'powers',
      isEquipmentStep: this.#state.step === 'equipment',
      isAdvancesStep: this.#state.step === 'advances',
      campaigns,
      hasCampaign: cfg.mode === 'world',
      cfg,
      settingsList,
      selectableSources,
      char,
      avatarPreview: resolveImageUrl(char.avatar, baseUrl, 'systems/swade/assets/ui/wildcard.svg'),
      budgets,
      filters: this.#state.filters,
      worldRaceFilterLabel,
      canToggleWorldRaces: Boolean(hasNonSwadeRace && cfg.setting !== 'swade' && !cfg.allowedAncestries?.length),
      races,
      inspectedRace,
      hindrances,
      hindranceSeverityOptions,
      selectedHindrances,
      inspectedHindrance,
      benefitRows,
      attributes,
      currentSkills,
      fixedUnskilledSkill,
      availableSkills,
      inspectedSkill,
      hasArcane,
      abNamesLabel,
      maxPowers,
      powersCount: curPowersLen,
      remainingPowers: Math.max(0, maxPowers - curPowersLen),
      powersComplete: !hasArcane || (curPowersLen === maxPowers && missingMandatory.length === 0),
      missingMandatory,
      missingMandatoryLabel: missingMandatory.map((m) => m.name).join(', '),
      hasMissingMandatory: missingMandatory.length > 0,
      edges,
      selectedEdges,
      inspectedEdge,
      powers,
      selectedPowerItems,
      inspectedPower,
      powerRankOptions,
      equipCategories,
      shopEquipment,
      inspectedEquipment,
      ownedEquipment,
      advanceTypes: ADVANCE_PICKER_TYPES.map((t) => ({ ...t, active: t.id === this.#state.advanceType })),
      nextAdvanceStage,
      atMaxRank,
      atCreationAdvanceCap,
      remainingRequiredAdvances,
      hasRequiredAdvances: reqAdvs !== null && reqAdvs !== undefined && reqAdvs > 0,
      plannedList,
      appliedAdvances,
    };
  }

  _onRender(_context, _options) {
    const root = this.element;
    if (!root) return;
    bindImageFallbackListener(root, 'systems/swade/assets/ui/wildcard.svg');

    const loginForm = root.querySelector('form[data-role="builder-login-form"]');
    if (loginForm) {
      loginForm.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        await this.#handleLogin(loginForm);
      });
      return;
    }

    const bindInput = (sel, key, liveValidate = false) => {
      const el = root.querySelector(sel);
      if (!el) return;
      el.addEventListener('input', (ev) => {
        if (!this.#state.char) return;
        this.#state.char[key] = ev.target.value;
        if (liveValidate && this.#state.builderCtx) {
          const rules = this.#state.builderCtx.engines.SWADE_BUILDER_RULES;
          const chk = rules?.validateBuilderStep?.(this.#state.step, this.#state.char, {
            builderConfig: this.#state.builderCtx.effectiveConfig,
            compendiums: this.#state.builderCtx.catalogs,
            charEngine: this.#state.builderCtx.engines.CharEngine,
          });
          const nextBtn = root.querySelector('[data-action="nextStep"]');
          const msgEl = root.querySelector('[data-role="step-validation-hint"]');
          if (nextBtn && this.#state.mode === 'create') {
            nextBtn.disabled = Boolean(chk && !chk.valid);
          }
          if (msgEl && chk) {
            msgEl.textContent = chk.valid ? 'Etapa concluída' : chk.reason;
            msgEl.classList.toggle('is-valid', chk.valid);
          }
        }
      });
      el.addEventListener('change', (ev) => {
        if (!this.#state.char) return;
        this.#state.char[key] = ev.target.value;
      });
    };
    bindInput('[data-field="name"]', 'name', true);
    bindInput('[data-field="concept"]', 'concept', true);
    bindInput('[data-field="biography"]', 'biography');
    bindInput('[data-field="appearance"]', 'appearance');
    bindInput('[data-field="notes"]', 'notes');
    bindInput('[data-field="goals"]', 'goals');

    const campSel = root.querySelector('select[data-role="builder-campaign"]');
    if (campSel) {
      campSel.addEventListener('change', async (ev) => {
        this.#state.selectedCampaignId = String(ev.target.value || '');
        this.#state.customSources = null;
        await this._initializeSession({ preserveDraft: true, forceReload: false });
      });
    }

    const setSel = root.querySelector('select[data-role="builder-setting"]');
    if (setSel) {
      setSel.addEventListener('change', async (ev) => {
        this.#state.selectedSetting = String(ev.target.value || 'swade');
        this.#state.customSources = null;
        await this._initializeSession({ preserveDraft: true, forceReload: false });
      });
    }

    root.querySelectorAll('input[data-role="builder-source"]').forEach((cb) => {
      cb.addEventListener('change', async () => {
        const checked = Array.from(root.querySelectorAll('input[data-role="builder-source"]:checked'))
          .map((x) => x.value);
        this.#state.customSources = checked;
        await this._initializeSession({ preserveDraft: true, forceReload: false });
      });
    });

    root.querySelectorAll('input[data-filter]').forEach((inp) => {
      inp.addEventListener('input', (ev) => {
        const fKey = inp.dataset.filter;
        this.#state.filters[fKey] = ev.target.value;
        this.#pendingFocusFilter = {
          key: fKey,
          pos: inp.selectionStart ?? ev.target.value.length,
        };
        this.render({ force: true });
      });
    });

    if (this.#pendingFocusFilter) {
      const { key, pos } = this.#pendingFocusFilter;
      this.#pendingFocusFilter = null;
      const targetInp = root.querySelector(`input[data-filter="${key}"]`);
      if (targetInp) {
        targetInp.focus();
        try {
          targetInp.setSelectionRange(pos, pos);
        } catch {}
      }
    }

    const metCb = root.querySelector('input[data-role="edge-met-only"]');
    if (metCb) {
      metCb.addEventListener('change', (ev) => {
        this.#state.filters.edgeMetOnly = Boolean(ev.target.checked);
        this.render({ force: true });
      });
    }

    const powerRankSel = root.querySelector('select[data-filter="powerRank"]');
    if (powerRankSel) {
      powerRankSel.addEventListener('change', (ev) => {
        this.#state.filters.powerRank = String(ev.target.value || '');
        this.render({ force: true });
      });
    }

    const hindSevSel = root.querySelector('select[data-filter="hindranceSeverity"]');
    if (hindSevSel) {
      hindSevSel.addEventListener('change', (ev) => {
        this.#state.filters.hindranceSeverity = String(ev.target.value || '');
        this.render({ force: true });
      });
    }

    const updateEdgeChoice = (instId, patch) => {
      const char = this.#state.char;
      if (!char || !instId) return;
      char.edgeChoices = char.edgeChoices || {};
      const prev =
        char.edgeChoices[instId] && typeof char.edgeChoices[instId] === 'object' && !Array.isArray(char.edgeChoices[instId])
          ? { ...char.edgeChoices[instId] }
          : { weapon: '', skill: '' };
      char.edgeChoices[instId] = { ...prev, ...patch };
    };

    root.querySelectorAll('select[data-edge-choice="weaponSelect"]').forEach((sel) => {
      sel.addEventListener('change', (ev) => {
        const instId = sel.dataset.instanceId;
        if (!ev.target.value) return;
        updateEdgeChoice(instId, { weapon: ev.target.value });
        this._recalculate();
        this.render({ force: true });
      });
    });

    root.querySelectorAll('input[data-edge-choice="weapon"]').forEach((inp) => {
      inp.addEventListener('input', (ev) => {
        const instId = inp.dataset.instanceId;
        updateEdgeChoice(instId, { weapon: ev.target.value });
        this._pendingFocusSelector = {
          sel: `input[data-edge-choice="weapon"][data-instance-id="${instId}"]`,
          pos: inp.selectionStart ?? ev.target.value.length,
        };
        this._recalculate();
        this.render({ force: true });
      });
    });

    root.querySelectorAll('select[data-edge-choice="skill"]').forEach((sel) => {
      sel.addEventListener('change', (ev) => {
        const instId = sel.dataset.instanceId;
        updateEdgeChoice(instId, { skill: ev.target.value });
        this._recalculate();
        this.render({ force: true });
      });
    });

    root.querySelectorAll('select[data-edge-choice="oracleMystery"]').forEach((sel) => {
      sel.addEventListener('change', (ev) => {
        const char = this.#state.char;
        const instId = sel.dataset.instanceId;
        if (!char) return;
        const val = ev.target.value || '';
        char.oracleMystery = val || null;
        char.edgeChoices = char.edgeChoices || {};
        if (instId) char.edgeChoices[instId] = val;
        this._recalculate();
        this.render({ force: true });
      });
    });

    root.querySelectorAll('select[data-edge-choice="singleChoice"]').forEach((sel) => {
      sel.addEventListener('change', (ev) => {
        const char = this.#state.char;
        const instId = sel.dataset.instanceId;
        if (!char || !instId) return;
        char.edgeChoices = char.edgeChoices || {};
        char.edgeChoices[instId] = ev.target.value || '';
        this._recalculate();
        this.render({ force: true });
      });
    });

    root.querySelectorAll('select[data-edge-choice="arraySkill0"], select[data-edge-choice="arraySkill1"]').forEach((sel) => {
      sel.addEventListener('change', (ev) => {
        const char = this.#state.char;
        const instId = sel.dataset.instanceId;
        if (!char || !instId) return;
        char.edgeChoices = char.edgeChoices || {};
        const prev = Array.isArray(char.edgeChoices[instId]) ? [...char.edgeChoices[instId]] : ['', ''];
        const slot = sel.dataset.edgeChoice === 'arraySkill1' ? 1 : 0;
        prev[slot] = ev.target.value || '';
        char.edgeChoices[instId] = prev;
        this._recalculate();
        this.render({ force: true });
      });
    });

    root.querySelectorAll('select[data-edge-choice="veteranMentalMinorHindrance"]').forEach((sel) => {
      sel.addEventListener('change', (ev) => {
        this._applyVeteranHindranceChoice('card', ev.target.value || '');
        this._recalculate();
        this.render({ force: true });
      });
    });

    root.querySelectorAll('select[data-edge-choice="veteranMajorHindrance"]').forEach((sel) => {
      sel.addEventListener('change', (ev) => {
        this._applyVeteranHindranceChoice('horror', ev.target.value || '');
        this._recalculate();
        this.render({ force: true });
      });
    });

    if (this._pendingFocusSelector) {
      const { sel, pos } = this._pendingFocusSelector;
      this._pendingFocusSelector = null;
      const targetInp = root.querySelector(sel);
      if (targetInp) {
        targetInp.focus();
        try {
          targetInp.setSelectionRange(pos, pos);
        } catch {}
      }
    }

    if (this._pendingVeteranModal) {
      const payload = this._pendingVeteranModal;
      this._pendingVeteranModal = null;
      this._showVeteranRevealOverlay(root, payload);
    } else if (this._pendingCompanionModalEdgeId) {
      const edgeInstId = this._pendingCompanionModalEdgeId;
      this._pendingCompanionModalEdgeId = null;
      this._showCompanionPickerOverlay(root, edgeInstId);
    }

    if (this.#state.step === 'advances') {
      this._mountRemoteAdvancePicker(root);
    }
  }

  _mountRemoteAdvancePicker(root) {
    const host = root.querySelector('[data-role="remote-advance-picker"]');
    const ctx = this.#state.builderCtx;
    const char = this.#state.char;
    if (!host || !ctx || !char) return;
    const picker = ctx.engines.SWADE_ADVANCE_PICKER;
    const pa = ctx.engines.SWADE_PLANNED_ADVANCES;
    if (!picker?.renderAdvancePicker || !pa) return;

    const simRes = pa.simulateAndValidateChain ? pa.simulateAndValidateChain(char, ctx.catalogs) : { simState: null };
    const simState = Object.assign(
      {
        attributes: char.attributes,
        skills: char.skills,
        edges: char.edges,
        hindrances: char.hindrances,
        powers: char.powers,
        advancesCount: char.advances?.length || 0,
      },
      simRes?.simState || {},
      {
        race: char.race || null,
        meioElfoChoice: char.meioElfoChoice || null,
        edgeChoices: char.edgeChoices || {},
        wildCard: char.isWildCard !== false,
      }
    );

    const nextCount = (char.advances?.length || 0) + (char.plannedAdvances?.length || 0) + 1;
    const stage = pa.getStageName ? pa.getStageName(nextCount) : 'Novato';

    const attrRaisesByStage = {};
    [...(char.advances || []), ...(char.plannedAdvances || [])].forEach((adv, idx) => {
      const stg = pa.getStageName ? pa.getStageName(idx + 1) : 'Novato';
      if (adv && adv.type === 'attribute') {
        attrRaisesByStage[stg] = (attrRaisesByStage[stg] || 0) + 1;
      }
    });

    picker.renderAdvancePicker(host, {
      type: this.#state.advanceType,
      initialValue: this.#advanceSelection?.type === this.#state.advanceType ? this.#advanceSelection.value : '',
      initialSecondValue: this.#advanceSelection?.type === this.#state.advanceType ? this.#advanceSelection.secondValue : '',
      initialPowers: this.#advanceSelection?.selectedPowers || [],
      initialEdgeChoice: this.#advanceSelection?.edgeChoice || null,
      ctx: {
        targetStage: stage,
        state: simState,
        compendium: ctx.catalogs,
        scope: {
          allowedSources: ctx.effectiveConfig.activeSources,
          excludedList: ctx.effectiveConfig.excludedItems || [],
          allowBgEdges: Boolean(ctx.effectiveConfig?.rulesConfig?.allowBackgroundEdgesOnAdvance),
          isSourceAllowedFn: pa.isItemSourceAllowed,
        },
        attrRaisesByStage,
        char,
      },
      onSelectionChange: (sel) => {
        this.#advanceSelection = {
          type: this.#state.advanceType,
          value: sel?.value || '',
          secondValue: sel?.secondValue || '',
          selectedPowers: sel?.selectedPowers || [],
          edgeChoice: sel?.edgeChoice || null,
        };
      },
    });
  }

  async #handleLogin(form) {
    const fd = new FormData(form);
    const username = String(fd.get('username') || '').trim();
    const password = String(fd.get('password') || '');
    const preset = String(fd.get('serverPreset') || 'prod');
    const customUrl = String(fd.get('customBaseUrl') || '').trim();
    if (!username || !password) {
      this.#state.errorMsg = 'Informe usuário e senha do SWADEtools.';
      this.render({ force: true });
      return;
    }

    await game.settings.set(MODULE_ID, 'serverPreset', preset);
    if (preset === 'custom' && customUrl) {
      await game.settings.set(MODULE_ID, 'customBaseUrl', customUrl);
    }
    this.#client.setBaseUrl(getActiveBaseUrl());

    this.#state.loading = true;
    this.#state.errorMsg = '';
    this.render({ force: true });

    try {
      const data = await this.#client.login(username, password, true);
      await game.settings.set(MODULE_ID, 'authToken', data.token);
      await game.settings.set(MODULE_ID, 'authUser', data.user || { username });
      game.swadetoolsApi?.sync?.connect?.();
      await this._initializeSession({ forceReload: true });
    } catch (err) {
      this.#state.errorMsg = err?.message || 'Falha no login.';
      this.#state.loading = false;
      this.render({ force: true });
    }
  }

  static async #onSwitchStep(_ev, target) {
    const nextStep = String(target.dataset.step || 'concept');
    const ctx = this.#state.builderCtx;
    const char = this.#state.char;
    if (ctx && char) {
      const abInfo = ctx.engines.CharEngine?.getArcanePowerRestrictions
        ? ctx.engines.CharEngine.getArcanePowerRestrictions(char, ctx.catalogs.edges || [])
        : { hasArcane: false };
      if (nextStep === 'powers' && !abInfo?.hasArcane) {
        this.#state.errorMsg =
          'Selecione um Antecedente Arcano ou Poderes Místicos na etapa Vantagens para escolher Poderes.';
        this.render({ force: true });
        return;
      }
      if (this.#state.mode === 'create') {
        const stepIds = BUILDER_STEPS.map((s) => s.id);
        const map = ctx.engines.SWADE_BUILDER_RULES.getStepCompletionMap(stepIds, char, {
          builderConfig: ctx.effectiveConfig,
          compendiums: ctx.catalogs,
          charEngine: ctx.engines.CharEngine,
        });
        if (!map[nextStep]?.unlocked) {
          this.#state.errorMsg = map[nextStep]?.reason || 'Complete as etapas obrigatórias anteriores antes de avançar.';
          this.render({ force: true });
          return;
        }
      }
    }
    this.#state.errorMsg = '';
    this.#state.step = nextStep;
    this.render({ force: true });
  }

  static #onPrevStep() {
    const ctx = this.#state.builderCtx;
    const char = this.#state.char;
    const stepIds = BUILDER_STEPS.map((s) => s.id);
    let idx = stepIds.indexOf(this.#state.step);
    if (idx <= 0) return;
    idx -= 1;
    const hasArcane = Boolean(
      ctx && char && ctx.engines.CharEngine?.getArcanePowerRestrictions?.(char, ctx.catalogs.edges || [])?.hasArcane
    );
    if (stepIds[idx] === 'powers' && !hasArcane && idx > 0) {
      idx -= 1;
    }
    this.#state.errorMsg = '';
    this.#state.step = stepIds[idx];
    this.render({ force: true });
  }

  static #onNextStep() {
    const ctx = this.#state.builderCtx;
    const char = this.#state.char;
    const stepIds = BUILDER_STEPS.map((s) => s.id);
    const idx = stepIds.indexOf(this.#state.step);
    if (idx < 0 || idx >= stepIds.length - 1) return;
    if (this.#state.mode === 'create' && ctx && char) {
      const chk = ctx.engines.SWADE_BUILDER_RULES.validateBuilderStep(this.#state.step, char, {
        builderConfig: ctx.effectiveConfig,
        compendiums: ctx.catalogs,
        charEngine: ctx.engines.CharEngine,
      });
      if (!chk.valid) {
        this.#state.errorMsg = chk.reason;
        this.render({ force: true });
        return;
      }
    }
    let nextIdx = idx + 1;
    const hasArcane = Boolean(
      ctx && char && ctx.engines.CharEngine?.getArcanePowerRestrictions?.(char, ctx.catalogs.edges || [])?.hasArcane
    );
    if (stepIds[nextIdx] === 'powers' && !hasArcane && nextIdx < stepIds.length - 1) {
      nextIdx += 1;
    }
    this.#state.errorMsg = '';
    this.#state.step = stepIds[nextIdx];
    this.render({ force: true });
  }

  static #onInspectItem(_ev, target) {
    const type = String(target.dataset.type || '');
    const key = String(target.dataset.key || target.dataset.id || target.dataset.name || '');
    if (!type || !(type in this.#state.inspected)) return;
    this.#state.inspected[type] = key;
    this.render({ force: true });
  }

  static #onSetEquipCategory(_ev, target) {
    this.#state.filters.equipCategory = String(target.dataset.cat || 'all');
    this.#state.inspected.equipment = '';
    this.render({ force: true });
  }

  static #onSetPowerRank(_ev, target) {
    this.#state.filters.powerRank = String(target.dataset.rank || '');
    this.#state.inspected.power = '';
    this.render({ force: true });
  }

  static #onGoToPowersStep() {
    const ctx = this.#state.builderCtx;
    const char = this.#state.char;
    if (!ctx || !char) return;
    const hasArcane = Boolean(
      ctx.engines.CharEngine?.getArcanePowerRestrictions?.(char, ctx.catalogs.edges || [])?.hasArcane
    );
    if (!hasArcane) return;
    if (this.#state.mode === 'create') {
      const chk = ctx.engines.SWADE_BUILDER_RULES.validateBuilderStep('edges', char, {
        builderConfig: ctx.effectiveConfig,
        compendiums: ctx.catalogs,
        charEngine: ctx.engines.CharEngine,
      });
      if (!chk.valid) {
        this.#state.errorMsg = chk.reason;
        this.render({ force: true });
        return;
      }
    }
    this.#state.errorMsg = '';
    this.#state.step = 'powers';
    this.render({ force: true });
  }

  static #onAutoAddMandatoryPowers() {
    const ctx = this.#state.builderCtx;
    const char = this.#state.char;
    if (!ctx || !char) return;
    const ce = ctx.engines.CharEngine;
    const rules = ctx.engines.SWADE_BUILDER_RULES;
    const edgesCat = ctx.catalogs.edges || [];
    const powersCat = ctx.catalogs.powers || [];
    const missing = ce?.getMissingMandatoryPowers ? ce.getMissingMandatoryPowers(char, edgesCat) : [];
    const maxP = rules.getStartingPowerLimit(char, edgesCat, ce);
    let added = 0;
    for (const m of missing) {
      if (maxP > 0 && char.powers.length >= maxP) break;
      const mNorm = String(m.name || '').trim().toLowerCase();
      if (char.powers.some((p) => String(p.name || '').trim().toLowerCase() === mNorm)) continue;
      const found =
        powersCat.find((p) => String(p.name || '').trim().toLowerCase() === mNorm) || {
          id: `mand_${foundry.utils.randomID(6)}`,
          name: m.name,
          rank: 'Novato',
          pp: '0',
          range: '-',
          duration: '-',
          description: '',
        };
      char.powers.push({ ...found, instanceId: `power_${foundry.utils.randomID(8)}` });
      added += 1;
    }
    if (added > 0) {
      this.#state.errorMsg = '';
      this._recalculate();
      this.render({ force: true });
    }
  }

  static #onToggleWorldRacesFilter() {
    this.#state.filters.worldRacesOnly = !this.#state.filters.worldRacesOnly;
    this.#state.inspected.race = '';
    this.render({ force: true });
  }

  static async #onRetryServerLoad() {
    await this._initializeSession({ forceReload: true });
  }

  static #onSelectRace(_ev, target) {
    const ctx = this.#state.builderCtx;
    const char = this.#state.char;
    if (!ctx || !char) return;
    const key = String(target.dataset.key || '').trim();
    const id = String(target.dataset.id || '').trim();
    const lookup = id || key;
    const races = ctx.catalogs.races || [];
    const race = lookup
      ? races.find(
          (r) =>
            String(r.id ?? '') === lookup ||
            String(r._id ?? '') === lookup ||
            String(r.name ?? '') === lookup
        ) || null
      : null;
    ctx.engines.SWADE_BUILDER_RULES.applyRaceToCharacter(
      char,
      race,
      ctx.engines.CharEngine,
      ctx.catalogs
    );
    this._recalculate();
    this.render({ force: true });
  }

  static #onSelectRaceChoice(_ev, target) {
    const ctx = this.#state.builderCtx;
    const char = this.#state.char;
    if (!ctx || !char || !char.race) return;
    const choiceId = String(target.dataset.choiceId || '').trim();
    if (!choiceId) return;
    char.raceChoice = choiceId;
    if (choiceId === 'heritage_edge' || choiceId === 'edge') char.meioElfoChoice = 'edge';
    else if (choiceId === 'heritage_agility' || choiceId === 'agility') char.meioElfoChoice = 'agility';
    ctx.engines.SWADE_BUILDER_RULES.applyRaceToCharacter(
      char,
      char.race,
      ctx.engines.CharEngine,
      ctx.catalogs
    );
    this._recalculate();
    this.render({ force: true });
  }

  static #onAddHindrance(_ev, target) {
    const ctx = this.#state.builderCtx;
    const char = this.#state.char;
    if (!ctx || !char) return;
    const id = target.dataset.id;
    const major = target.dataset.major === 'true';
    const raw = (ctx.catalogs.hindrances || []).find((h) => String(h.id) === String(id));
    if (!raw || (char.hindrances || []).some((ch) => ch.name === raw.name)) return;
    const rules = ctx.engines.SWADE_BUILDER_RULES;
    if (rules.getHindranceSeverityInfo) {
      const sevInfo = rules.getHindranceSeverityInfo(raw);
      if ((major && !sevInfo.canMajor) || (!major && !sevInfo.canMinor)) {
        this.#state.errorMsg = `A complicação "${raw.name}" não permite seleção como ${major ? 'Maior' : 'Menor'} (gravidade oficial: ${sevInfo.shortLabel}).`;
        this.render({ force: true });
        return;
      }
    }
    char.hindrances.push({
      ...raw,
      originalId: raw.id || undefined,
      major,
      severity: major ? 'Maior' : 'Menor',
      type: major ? 'Maior' : 'Menor',
    });
    this.#state.errorMsg = '';
    this._recalculate();
    this.render({ force: true });
  }

  static #onRemoveHindrance(_ev, target) {
    const ctx = this.#state.builderCtx;
    const char = this.#state.char;
    const idx = Number(target.dataset.index);
    if (!char || Number.isNaN(idx)) return;
    const h = char.hindrances[idx];
    const rules = ctx?.engines?.SWADE_BUILDER_RULES;
    const locked = Boolean(
      (rules?.isFromRaceItem ? rules.isFromRaceItem(h) : h?.fromRace || h?.isRacial) ||
      (rules?.isFromVeteranHindrance ? rules.isFromVeteranHindrance(h) : h?.fromVeteran || h?.permanent)
    );
    if (locked) {
      this.#state.errorMsg = `A complicação "${h?.name || 'Racial / Veterano'}" é permanente e não pode ser removida.`;
      this.render({ force: true });
      return;
    }
    char.hindrances.splice(idx, 1);
    this._recalculate();
    this.render({ force: true });
  }

  static #onAdjustBenefit(_ev, target) {
    const char = this.#state.char;
    const ctx = this.#state.builderCtx;
    if (!char || !ctx) return;
    const key = target.dataset.benefit;
    const delta = Number(target.dataset.delta || 0);
    const rules = ctx.engines.SWADE_BUILDER_RULES;
    const cost = key === 'attributes' || key === 'edges' ? 2 : 1;
    const rem = rules.getHindrancePoints(char, ctx.engines.CharEngine) - rules.getSpentHindrancePoints(char);
    if (delta > 0 && rem < cost) return;
    const cur = Number(char.benefits?.[key] || 0);
    if (delta < 0 && cur <= 0) return;
    char.benefits[key] = cur + delta;
    this._recalculate();
    this.render({ force: true });
  }

  static #onAdjustAttr(_ev, target) {
    const char = this.#state.char;
    const ctx = this.#state.builderCtx;
    if (!char || !ctx) return;
    const key = target.dataset.attr;
    const delta = Number(target.dataset.delta || 0);
    const rules = ctx.engines.SWADE_BUILDER_RULES;
    const bounds = rules.getRaceAttributeBounds
      ? rules.getRaceAttributeBounds(char, key)
      : { min: 4 + Number(char.racialAttributes?.[key] || 0) * 2, max: 12 + Number(char.racialAttributes?.[key] || 0) * 2 };
    const cur = rules.parseDieSides ? rules.parseDieSides(char.attributes?.[key], 4) : Number(char.attributes?.[key] || 4);
    const next = cur + delta * 2;
    if (next < bounds.min || next > bounds.max) return;
    if (delta > 0) {
      const b = ctx.engines.SWADE_BUILDER_RULES.calculateBuilderBudgets(char, {
        builderConfig: ctx.effectiveConfig,
        compendiums: ctx.catalogs,
        charEngine: ctx.engines.CharEngine,
      });
      if (b.remainingAttributesPoints <= 0) return;
    }
    char.attributes[key] = next;
    this._recalculate();
    this.render({ force: true });
  }

  static #onAddSkill(_ev, target) {
    const char = this.#state.char;
    const ctx = this.#state.builderCtx;
    if (!char || !ctx) return;
    const name = target.dataset.name;
    const isUnskilled = ctx.engines.SWADE_BUILDER_RULES?.isUnskilledSkillName || isUnskilledSkillName;
    if (!name || isUnskilled(name) || char.skills[name]) return;
    const b = ctx.engines.SWADE_BUILDER_RULES.calculateBuilderBudgets(char, {
      builderConfig: ctx.effectiveConfig,
      compendiums: ctx.catalogs,
      charEngine: ctx.engines.CharEngine,
    });
    const cost = ctx.engines.SWADE_BUILDER_RULES.getSkillCost(char, name, 4, ctx.catalogs.skills);
    if (b.remainingSkillsPoints < cost) return;
    char.skills[name] = 4;
    this._recalculate();
    this.render({ force: true });
  }

  static #onAdjustSkill(_ev, target) {
    const char = this.#state.char;
    const ctx = this.#state.builderCtx;
    if (!char || !ctx) return;
    const name = target.dataset.name;
    const delta = Number(target.dataset.delta || 0);
    const rules = ctx.engines.SWADE_BUILDER_RULES;
    const isUnskilled = rules?.isUnskilledSkillName || isUnskilledSkillName;
    if (!name || isUnskilled(name)) return;
    const cur = rules.parseDieSides ? rules.parseDieSides(char.skills?.[name], 0) : Number(char.skills?.[name] || 0);
    if (!cur) return;
    const skBounds = rules.getRaceSkillBounds
      ? rules.getRaceSkillBounds(char, name)
      : { min: rules.CORE_SKILL_NAMES.includes(name) ? 4 : 0, max: 12, isCore: rules.CORE_SKILL_NAMES.includes(name), racialStart: 0 };
    if (delta > 0) {
      if (cur >= skBounds.max) return;
      const cost = rules.getSkillCost(char, name, cur + 2, ctx.catalogs.skills);
      const b = rules.calculateBuilderBudgets(char, {
        builderConfig: ctx.effectiveConfig,
        compendiums: ctx.catalogs,
        charEngine: ctx.engines.CharEngine,
      });
      if (b.remainingSkillsPoints < cost) return;
      char.skills[name] = cur + 2;
    } else if (delta < 0) {
      const keepFloor = skBounds.isCore || skBounds.racialStart >= 4;
      if (cur <= skBounds.min) {
        if (!keepFloor) delete char.skills[name];
      } else if (cur - 2 < 4 && !keepFloor) {
        delete char.skills[name];
      } else {
        char.skills[name] = Math.max(skBounds.min || 4, cur - 2);
      }
    }
    this._recalculate();
    this.render({ force: true });
  }

  static #onRemoveSkill(_ev, target) {
    const char = this.#state.char;
    const ctx = this.#state.builderCtx;
    const name = target.dataset.name;
    const rules = ctx.engines.SWADE_BUILDER_RULES;
    const isUnskilled = rules?.isUnskilledSkillName || isUnskilledSkillName;
    if (!char || !ctx || !name || isUnskilled(name)) return;
    const skBounds = rules.getRaceSkillBounds
      ? rules.getRaceSkillBounds(char, name)
      : { isCore: rules.CORE_SKILL_NAMES.includes(name), racialStart: 0 };
    if (skBounds.isCore || skBounds.racialStart >= 4) return;
    delete char.skills[name];
    this._recalculate();
    this.render({ force: true });
  }

  static #onAddEdge(_ev, target) {
    const ctx = this.#state.builderCtx;
    const char = this.#state.char;
    if (!ctx || !char) return;
    const rules = ctx.engines.SWADE_BUILDER_RULES;
    const pa = ctx.engines.SWADE_PLANNED_ADVANCES;
    const b = rules.calculateBuilderBudgets(char, {
      builderConfig: ctx.effectiveConfig,
      compendiums: ctx.catalogs,
      charEngine: ctx.engines.CharEngine,
    });
    if (b.remainingEdges <= 0) {
      this.#state.errorMsg = 'Você não possui pontos de Vantagem disponíveis.';
      this.render({ force: true });
      return;
    }
    const id = target.dataset.id;
    const edge = (ctx.catalogs.edges || []).find((e) => String(e.id) === String(id));
    if (!edge) return;

    const mult = rules.getEdgeMultiplicityInfo ? rules.getEdgeMultiplicityInfo(edge) : { canBeMultiple: false, isOncePerRank: false };
    const ownedCount = (char.edges || []).filter((e) => e.name === edge.name).length;
    if (ownedCount > 0 && !mult.canBeMultiple) {
      this.#state.errorMsg = `A vantagem "${edge.name}" já foi adicionada.`;
      this.render({ force: true });
      return;
    }
    if (mult.isOncePerRank && ownedCount >= 1) {
      this.#state.errorMsg = `"${edge.name}" pode ser adquirida apenas uma vez por Estágio.`;
      this.render({ force: true });
      return;
    }

    if (pa?.checkEdgeRequirementsAgainstSimState) {
      const simState = {
        attributes: char.attributes,
        skills: char.skills,
        edges: (char.edges || []).filter((ceItem) => ceItem && ceItem.name !== edge.name),
        hindrances: char.hindrances || [],
        powers: char.powers || [],
        race: char.race || null,
        meioElfoChoice: char.meioElfoChoice || null,
        edgeChoices: char.edgeChoices || {},
        wildCard: char.isWildCard !== false,
      };
      const chk = pa.checkEdgeRequirementsAgainstSimState(edge, b.stage?.name || 'Novato', simState, ctx.catalogs.edges || [], {
        ignoreDuplicateCheck: true,
      });
      if (chk && !chk.valid) {
        this.#state.errorMsg = chk.reason || `Pré-requisitos de "${edge.name}" não atendidos.`;
        this.render({ force: true });
        return;
      }
    }

    const instanceId = `edge_${foundry.utils.randomID(8)}`;
    const edgeInstance = { ...edge, instanceId };
    char.edges.push(edgeInstance);
    char.edgeChoices = char.edgeChoices || {};

    const specialKind = rules.getSpecialEdgeKind ? rules.getSpecialEdgeKind(edgeInstance) : null;
    if (specialKind === 'signature_weapon' || mult.isSignatureWeapon) {
      const skOpts = rules.getWeaponSkillChoices ? rules.getWeaponSkillChoices(char) : [];
      const metSk = skOpts.filter((s) => s.met);
      char.edgeChoices[instanceId] = { weapon: '', skill: metSk.length === 1 ? metSk[0].skill : '' };
    } else if (specialKind === 'veteran_card' || specialKind === 'veteran_horror') {
      this.#autoShownVeteranKeys.add(instanceId);
      this.#applyVeteranForEdgeInstance(char, edgeInstance, ctx, { showModal: true });
    } else if (specialKind === 'companion_creature') {
      this._pendingCompanionModalEdgeId = instanceId;
    }

    this.#state.errorMsg = '';
    this._recalculate();
    this.render({ force: true });
  }

  static #onRemoveEdge(_ev, target) {
    const ctx = this.#state.builderCtx;
    const char = this.#state.char;
    const idx = Number(target.dataset.index);
    if (!char || Number.isNaN(idx)) return;
    const edgeItem = char.edges[idx];
    if (edgeItem?.fromRace || edgeItem?.isRacial) {
      this.#state.errorMsg = `A vantagem "${edgeItem?.name || 'Racial'}" é concedida pela ancestralidade e não pode ser removida.`;
      this.render({ force: true });
      return;
    }
    const [removed] = char.edges.splice(idx, 1);
    if (!removed) return;
    const rules = ctx?.engines?.SWADE_BUILDER_RULES;
    const specialKind = rules?.getSpecialEdgeKind ? rules.getSpecialEdgeKind(removed) : null;

    if (removed.instanceId && char.edgeChoices && typeof char.edgeChoices === 'object') {
      delete char.edgeChoices[removed.instanceId];
    }
    if (specialKind === 'veteran_card' || specialKind === 'veteran_horror') {
      rules?.revertVeteranEdgeFromCharacter?.(char);
      const msg = `"${removed.name}" removida: o bônus de +4 Progressos iniciais foi removido (ajuste seus progressos na etapa 9 se necessário), mas o sorteio e a complicação permanecem permanentes.`;
      this.#state.statusMsg = msg;
      ui.notifications?.info(`SwadeTools | ${msg}`);
    } else if (specialKind === 'oracle_mystery') {
      char.oracleMystery = null;
      char.powers = [];
    } else if (specialKind === 'companion_creature' || specialKind === 'followers') {
      if (Array.isArray(char.companions) && removed.instanceId) {
        char.companions = char.companions.filter((c) => c.linkedEdgeInstanceId !== removed.instanceId);
      }
    }

    if (ctx) {
      const ce = ctx.engines.CharEngine;
      const maxP = rules.getStartingPowerLimit(char, ctx.catalogs.edges || [], ce);
      if (maxP <= 0 && Array.isArray(char.powers) && char.powers.length > 0) {
        char.powers = [];
      }
    }
    this.#state.errorMsg = '';
    this._recalculate();
    this.render({ force: true });
  }

  static #onAddPower(_ev, target) {
    const ctx = this.#state.builderCtx;
    const char = this.#state.char;
    if (!ctx || !char) return;
    const ce = ctx.engines.CharEngine;
    const maxP = ctx.engines.SWADE_BUILDER_RULES.getStartingPowerLimit(char, ctx.catalogs.edges || [], ce);
    if (maxP <= 0 || char.powers.length >= maxP) {
      this.#state.errorMsg = `Limite de poderes iniciais (${maxP}) atingido.`;
      this.render({ force: true });
      return;
    }
    const id = target.dataset.id;
    const name = target.dataset.name;
    const power = (ctx.catalogs.powers || []).find(
      (p) => (id && String(p.id) === String(id)) || (name && p.name === name)
    );
    if (!power || char.powers.some((p) => p.name === power.name)) return;
    if (ce?.checkArcanePowerAllowed) {
      const chk = ce.checkArcanePowerAllowed(power, char, ctx.catalogs.edges || []);
      if (chk && !chk.allowed) {
        this.#state.errorMsg = chk.reasons?.[0] || `O poder "${power.name}" não é permitido para seu Antecedente Arcano.`;
        this.render({ force: true });
        return;
      }
    }
    char.powers.push({ ...power, instanceId: `power_${foundry.utils.randomID(8)}` });
    this.#state.inspected.power = String(power.id ?? power.name);
    this.#state.errorMsg = '';
    this._recalculate();
    this.render({ force: true });
  }

  static #onRemovePower(_ev, target) {
    const char = this.#state.char;
    const idx = Number(target.dataset.index);
    if (!char || Number.isNaN(idx)) return;
    char.powers.splice(idx, 1);
    this._recalculate();
    this.render({ force: true });
  }

  static #onBuyEquipment(_ev, target) {
    const ctx = this.#state.builderCtx;
    const char = this.#state.char;
    if (!ctx || !char) return;
    const id = target.dataset.id;
    const item = (ctx.catalogs.equipment || []).find((e) => String(e.id) === String(id));
    if (!item) return;
    const shoddy = Boolean(ctx.effectiveConfig?.rulesConfig?.settingRules?.shoddyEquipment === true);
    const unitPrice = Number(((Number(item.price ?? 0) || 0) * (shoddy ? 0.5 : 1)).toFixed(2));
    const b = ctx.engines.SWADE_BUILDER_RULES.calculateBuilderBudgets(char, {
      builderConfig: ctx.effectiveConfig,
      compendiums: ctx.catalogs,
      charEngine: ctx.engines.CharEngine,
    });
    if (unitPrice > b.remainingGold) {
      this.#state.errorMsg = `Fundos insuficientes para comprar "${item.name}".`;
      this.render({ force: true });
      return;
    }
    char.equipment.push({
      ...item,
      instanceId: `eq_${foundry.utils.randomID(8)}`,
      quantity: 1,
      status: 'carried',
      price: unitPrice,
      isShoddy: shoddy,
    });
    char.goldSpent = Number(((Number(char.goldSpent || 0) + unitPrice)).toFixed(2));
    this.#state.errorMsg = '';
    this._recalculate();
    this.render({ force: true });
  }

  static #onToggleEquipStatus(_ev, target) {
    const char = this.#state.char;
    const idx = Number(target.dataset.index);
    const eq = char?.equipment?.[idx];
    if (!eq) return;
    const order = ['carried', 'equipped', 'stored'];
    const cur = order.indexOf(eq.status || 'carried');
    eq.status = order[(cur + 1) % order.length];
    this._recalculate();
    this.render({ force: true });
  }

  static #onRemoveEquipment(_ev, target) {
    const char = this.#state.char;
    const idx = Number(target.dataset.index);
    const eq = char?.equipment?.[idx];
    if (!eq) return;
    const refund = Number(eq.price ?? 0) || 0;
    char.equipment.splice(idx, 1);
    char.goldSpent = Math.max(0, Number(((Number(char.goldSpent || 0) - refund)).toFixed(2)));
    this._recalculate();
    this.render({ force: true });
  }

  static #onSetAdvanceType(_ev, target) {
    this.#state.advanceType = String(target.dataset.type || 'edge');
    this.#advanceSelection = { type: this.#state.advanceType, value: '', secondValue: '', selectedPowers: [], edgeChoice: null };
    this.render({ force: true });
  }

  _buildPlannedAdvancePayload() {
    const ctx = this.#state.builderCtx;
    const sel = this.#advanceSelection;
    if (!ctx || !sel?.value) return null;
    if (sel.type === 'attribute') {
      return { id: `plan_${foundry.utils.randomID(8)}`, type: 'attribute', key: sel.value };
    }
    if (sel.type === 'edge') {
      const edgeObj = (ctx.catalogs.edges || []).find((e) => String(e.id) === String(sel.value) || e.name === sel.value);
      if (!edgeObj) return null;
      return {
        id: `plan_${foundry.utils.randomID(8)}`,
        type: 'edge',
        edgeId: edgeObj.id,
        edgeName: edgeObj.name,
        edgeObj,
        selectedPowers: sel.selectedPowers || [],
        edgeChoice: sel.edgeChoice || null,
      };
    }
    if (sel.type === 'skill_single') {
      return {
        id: `plan_${foundry.utils.randomID(8)}`,
        type: 'skill_single',
        skillsChanged: [{ name: sel.value }],
      };
    }
    if (sel.type === 'skill_dual') {
      const skillsChanged = [{ name: sel.value }];
      if (sel.secondValue) skillsChanged.push({ name: sel.secondValue });
      return { id: `plan_${foundry.utils.randomID(8)}`, type: 'skill_dual', skillsChanged };
    }
    if (sel.type === 'hindrance') {
      const hObj = (this.#state.char?.hindrances || []).find((h) => String(h.id) === String(sel.value) || h.name === sel.value);
      return {
        id: `plan_${foundry.utils.randomID(8)}`,
        type: 'hindrance',
        hindranceId: hObj?.id || sel.value,
        hindranceName: hObj?.name || sel.value,
        hindranceObj: hObj || null,
      };
    }
    return null;
  }

  static #onAddPlannedAdvance(_ev, target) {
    const ctx = this.#state.builderCtx;
    const char = this.#state.char;
    const plan = this._buildPlannedAdvancePayload();
    if (!ctx || !char || !plan) {
      this.#state.errorMsg = 'Selecione uma opção válida de progresso no seletor antes de adicionar.';
      this.render({ force: true });
      return;
    }
    const rules = ctx.engines.SWADE_BUILDER_RULES;
    const pa = ctx.engines.SWADE_PLANNED_ADVANCES;
    const applyNow = target.dataset.applyNow === 'true';
    const nextIdx = applyNow
      ? (char.advances?.length || 0) + 1
      : (char.advances?.length || 0) + (char.plannedAdvances?.length || 0) + 1;
    if (pa?.getStageIndex && pa.getStageIndex(nextIdx) > (ctx.effectiveConfig.maxRankIndex ?? 4)) {
      this.#state.errorMsg = `Limite máximo de estágio desta campanha (${ctx.effectiveConfig.maxRank}) atingido.`;
      this.render({ force: true });
      return;
    }
    if (applyNow && this.#state.mode === 'create') {
      const req = rules.getRequiredAdvances?.(char, ctx.effectiveConfig, ctx.catalogs.edges || []);
      if (req !== null && req !== undefined && (char.advances?.length || 0) >= req) {
        this.#state.errorMsg = `Esta campanha exige exatos ${req} progresso(s) inicial(is) na criação.`;
        this.render({ force: true });
        return;
      }
    }

    char.plannedAdvances.push(plan);
    this.#state.errorMsg = '';
    if (applyNow && pa?.applyPlannedAdvanceToActor) {
      const res = pa.applyPlannedAdvanceToActor(char, char.plannedAdvances.length - 1, ctx.catalogs);
      if (res && !res.success) {
        char.plannedAdvances.pop();
        this.#state.errorMsg = res.error || 'Não foi possível aplicar o avanço (verifique pré-requisitos).';
      } else if (plan.type === 'edge' && plan.edgeObj) {
        const addedEdge = [...(char.edges || [])].reverse().find((e) => e.name === plan.edgeObj.name);
        const vKind = rules.getSpecialEdgeKind?.(plan.edgeObj);
        if (addedEdge && (vKind === 'veteran_card' || vKind === 'veteran_horror')) {
          this.#applyVeteranForEdgeInstance(char, addedEdge, ctx, { showModal: true });
        }
      }
    }
    this._recalculate();
    this.render({ force: true });
  }

  static #onApplyNextPlannedAdvance(_ev, target) {
    const ctx = this.#state.builderCtx;
    const char = this.#state.char;
    const idx = Number(target.dataset.index || 0);
    if (!ctx?.engines?.SWADE_PLANNED_ADVANCES?.applyPlannedAdvanceToActor || !char) return;
    const res = ctx.engines.SWADE_PLANNED_ADVANCES.applyPlannedAdvanceToActor(char, idx, ctx.catalogs);
    if (res && !res.success) {
      this.#state.errorMsg = res.error || 'Progresso inválido ou com pré-requisito pendente.';
    } else {
      this.#state.errorMsg = '';
    }
    this._recalculate();
    this.render({ force: true });
  }

  static #onDiscardPlannedAdvance(_ev, target) {
    const ctx = this.#state.builderCtx;
    const char = this.#state.char;
    const idx = Number(target.dataset.index || 0);
    ctx?.engines?.SWADE_PLANNED_ADVANCES?.discardPlannedAdvance?.(char, idx, ctx.catalogs);
    this._recalculate();
    this.render({ force: true });
  }

  static #onRevertAdvance(_ev, target) {
    const ctx = this.#state.builderCtx;
    const char = this.#state.char;
    const id = target.dataset.id ?? Number(target.dataset.index);
    const res = ctx?.engines?.SWADE_PLANNED_ADVANCES?.revertAdvanceFromActor?.(char, id, ctx.catalogs);
    if (res && !res.success) {
      this.#state.errorMsg = res.error || 'Não foi possível reverter o avanço.';
    }
    this._recalculate();
    this.render({ force: true });
  }

  static async #onLogoutBuilder() {
    this.#client.setToken('');
    await game.settings.set(MODULE_ID, 'authToken', '');
    await game.settings.set(MODULE_ID, 'authUser', null);
    game.swadetoolsApi?.sync?.disconnect?.('disconnected');
    this.#state.builderCtx = null;
    this.#state.char = null;
    this.#state.offlineBlocked = false;
    this.#state.errorMsg = '';
    this.#state.statusMsg = '';
    this.render({ force: true });
  }

  #applyVeteranForEdgeInstance(char, edgeInstance, ctx, { showModal = true } = {}) {
    if (!char || !edgeInstance || !ctx) return null;
    const rules = ctx.engines?.SWADE_BUILDER_RULES;
    let applied = rules?.applyVeteranEdgeToCharacter?.(char, edgeInstance, ctx.catalogs?.hindrances || [], {
      addAutoAdvances: false,
    });
    if (rules?.stripVeteranAutoAdvances) {
      rules.stripVeteranAutoAdvances(char);
    }
    if (!applied && rules?.getSpecialEdgeKind) {
      const kind = rules.getSpecialEdgeKind(edgeInstance);
      if (kind === 'veteran_card' && rules.drawVeteranWeirdWestCard) {
        if (!char.veteranoResult) char.veteranoResult = rules.drawVeteranWeirdWestCard();
        edgeInstance.veteranoResult = char.veteranoResult;
        applied = { kind: 'card', result: char.veteranoResult, hindranceAdded: null };
      } else if (kind === 'veteran_horror' && rules.rollVeteranDarkWorld) {
        if (!char.veteranoMundoSombrioResult) char.veteranoMundoSombrioResult = rules.rollVeteranDarkWorld();
        edgeInstance.veteranoMundoSombrioResult = char.veteranoMundoSombrioResult;
        applied = { kind: 'horror', result: char.veteranoMundoSombrioResult, hindranceAdded: null };
      }
    }
    if (applied && showModal) {
      this._pendingVeteranModal = {
        kind: applied.kind,
        edgeName: edgeInstance.name,
        result: applied.result,
        hindranceAdded: applied.hindranceAdded || null,
      };
    }
    return applied;
  }

  static #onDrawVeteranResult(_ev, target) {
    const ctx = this.#state.builderCtx;
    const char = this.#state.char;
    const instId = String(target.dataset.instanceId || '');
    const kind = String(target.dataset.kind || 'card');
    if (!ctx || !char) return;
    const edgeInstance =
      (char.edges || []).find((e) => e.instanceId === instId) ||
      (char.edges || []).find((e) => ctx.engines.SWADE_BUILDER_RULES?.getSpecialEdgeKind?.(e) === (kind === 'horror' ? 'veteran_horror' : 'veteran_card'));
    if (!edgeInstance) return;
    this.#applyVeteranForEdgeInstance(char, edgeInstance, ctx, { showModal: true });
    this._recalculate();
    this.render({ force: true });
  }

  static #onReviewVeteranResult(_ev, target) {
    const ctx = this.#state.builderCtx;
    const char = this.#state.char;
    const kind = String(target.dataset.kind || 'card');
    if (!char) return;
    let result = kind === 'horror' ? char.veteranoMundoSombrioResult : char.veteranoResult;
    if (!result && ctx) {
      return SwadeToolsCharacterBuilderApp.#onDrawVeteranResult.call(this, _ev, target);
    }
    if (!result) return;
    this._showVeteranRevealOverlay(this.element, {
      kind,
      edgeName: target.dataset.edgeName || (kind === 'horror' ? 'Veterano Do Mundo Sombrio' : 'Veterano do Oeste Estranho'),
      result,
    });
  }

  static #onOpenCompanionPicker(_ev, target) {
    const instId = target.dataset.instanceId;
    if (!instId) return;
    this._showCompanionPickerOverlay(this.element, instId);
  }

  static #onGenerateFollowers(_ev, target) {
    const char = this.#state.char;
    const instId = target.dataset.instanceId;
    if (!char || !instId) return;
    if (!Array.isArray(char.companions)) char.companions = [];
    char.companions = char.companions.filter((c) => c.linkedEdgeInstanceId !== instId);
    const pool = [
      'Lucas, o Escudeiro',
      'Elena, a Batedora',
      'Marcos, o Veterano',
      'Clara, a Curandeira',
      'Dante, o Lanceiro',
      'Soraia, a Patrulheira',
      'Heitor, o Guarda-Costas',
      'Mateus, o Atirador',
    ];
    for (let i = 0; i < 5; i++) {
      const fName = pool[(i + Math.floor(Math.random() * pool.length)) % pool.length];
      char.companions.push({
        id: `companion_${foundry.utils.randomID(7)}`,
        name: fName,
        type: 'Aliado',
        pace: '6',
        parry: '5',
        toughness: '5',
        size: '0',
        wounds: 0,
        fatigue: 0,
        powerPoints: 0,
        linkedEdgeInstanceId: instId,
        notes: 'Seguidor (Soldado Aliado · d6 em Atributos/Perícias principais).',
      });
    }
    char.edgeChoices = char.edgeChoices || {};
    char.edgeChoices[instId] = '5 Seguidores';
    this.#state.statusMsg = '5 Seguidores aliados gerados e vinculados à vantagem.';
    this._recalculate();
    this.render({ force: true });
  }

  _applyVeteranHindranceChoice(kind, hindranceName) {
    const ctx = this.#state.builderCtx;
    const char = this.#state.char;
    if (!ctx || !char) return;
    const rules = ctx.engines.SWADE_BUILDER_RULES;
    if (rules?.applyVeteranHindranceChoice) {
      rules.applyVeteranHindranceChoice(char, kind, hindranceName, ctx.catalogs.hindrances || []);
      return;
    }
    const isHorror = kind === 'horror';
    const vr = isHorror ? char.veteranoMundoSombrioResult : char.veteranoResult;
    if (!vr) return;
    const instId = isHorror ? 'hind_vet_horror' : 'hind_veterano';
    char.hindrances = (char.hindrances || []).filter((h) => h?.instanceId !== instId);
    const cleanName = String(hindranceName || '').trim();
    if (!cleanName) {
      if (isHorror) vr.chosenMajorHindranceName = '';
      else vr.chosenMentalMinorHindranceName = '';
      vr.resolvedHindranceName = '';
      return;
    }
    const hindDoc = rules.resolveVeteranHindranceDoc?.(
      cleanName,
      isHorror,
      vr.effect?.desc || '',
      instId,
      ctx.catalogs.hindrances || [],
      isHorror ? 'Veterano Do Mundo Sombrio' : 'Veterano do Oeste Estranho'
    );
    if (hindDoc) char.hindrances.push(hindDoc);
    if (isHorror) vr.chosenMajorHindranceName = cleanName;
    else vr.chosenMentalMinorHindranceName = cleanName;
    vr.resolvedHindranceName = cleanName;
  }

  _showVeteranRevealOverlay(root, payload) {
    const host = this.element || root;
    if (!host || !payload?.result) return;
    host.querySelectorAll('.veterano-modal-overlay').forEach((el) => el.remove());

    const esc = (v) =>
      String(v ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    const { kind, edgeName, result } = payload;
    const char = this.#state.char;
    const ctx = this.#state.builderCtx;
    const rules = ctx?.engines?.SWADE_BUILDER_RULES;
    const overlay = document.createElement('div');
    overlay.className = 'veterano-modal-overlay';

    const buildChoicePickerHtml = (choiceKind) => {
      const isHorrorChoice = choiceKind === 'horror';
      const needsChoice = isHorrorChoice ? Boolean(result.needsMajorChoice) : Boolean(result.needsMentalMinorChoice);
      if (!needsChoice) return '';
      const chosen = String(
        isHorrorChoice ? result.chosenMajorHindranceName || '' : result.chosenMentalMinorHindranceName || ''
      );
      const optionNames = isHorrorChoice
        ? (rules?.getVeteranMajorOptions
            ? rules.getVeteranMajorOptions(ctx?.catalogs?.hindrances || [], char)
            : (ctx?.catalogs?.hindrances || [])
                .filter((h) => {
                  const sev = String(h?.severity || h?.type || '').toLowerCase();
                  const already = (char?.hindrances || []).some((ch) => ch.name === h.name && ch.instanceId !== 'hind_vet_horror');
                  return !already && (!sev || sev === 'either' || sev === 'major' || sev === 'ambas' || sev === 'maior');
                })
                .map((h) => h.name)
                .sort((a, b) => String(a).localeCompare(String(b), 'pt-BR')))
        : (rules?.getVeteranMentalMinorOptions
            ? rules.getVeteranMentalMinorOptions(ctx?.catalogs?.hindrances || [], char)
            : []);
      const label = isHorrorChoice
        ? 'Escolha sua Complicação Maior permanente:'
        : 'Escolha a Complicação Menor mental permanente:';
      return `
        <div class="st-veteran-major-picker">
          <label for="st-modal-veteran-hindrance"><strong>${label}</strong></label>
          <select id="st-modal-veteran-hindrance" class="st-select" data-role="modal-veteran-hindrance">
            <option value="">-- Selecione uma Complicação --</option>
            ${optionNames.map((n) => `<option value="${esc(n)}" ${n === chosen ? 'selected' : ''}>${esc(n)}</option>`).join('')}
          </select>
        </div>
      `;
    };

    const bindModalActions = (choiceKind, closeSelector) => {
      const sel = overlay.querySelector('[data-role="modal-veteran-hindrance"]');
      const closeBtn = overlay.querySelector(closeSelector);
      const syncCloseState = () => {
        if (!closeBtn || !sel) return;
        const missing = !String(sel.value || '').trim();
        closeBtn.disabled = missing;
        closeBtn.title = missing ? 'Selecione uma Complicação antes de confirmar' : '';
      };
      if (sel) {
        syncCloseState();
        sel.addEventListener('change', (ev) => {
          this._applyVeteranHindranceChoice(choiceKind, ev.target.value || '');
          this._recalculate();
          const tag = overlay.querySelector('[data-role="modal-veteran-hind-tag"]');
          if (tag) {
            const chosenName = String(ev.target.value || '').trim();
            tag.innerHTML = chosenName
              ? `Complicação permanente aplicada: <strong>${esc(chosenName)}</strong> (${choiceKind === 'horror' ? 'Maior' : 'Menor'}, 0 pts)`
              : `Escolha pendente: selecione uma Complicação ${choiceKind === 'horror' ? 'Maior' : 'Menor mental'} para concluir.`;
          }
          syncCloseState();
        });
      }
      closeBtn?.addEventListener('click', () => {
        overlay.remove();
        this.render({ force: true });
      });
    };

    if (kind === 'horror') {
      const majorPickerHtml = buildChoicePickerHtml('horror');
      overlay.innerHTML = `
        <div class="veterano-horror-dialog">
          <div class="veterano-horror-badge">
            <i class="fa-solid fa-dice-d20"></i>
            <span>${esc(result.roll)}</span>
          </div>
          <h3 class="veterano-horror-title">${esc(edgeName || 'Veterano Do Mundo Sombrio')}</h3>
          <div class="veterano-text-box is-visible">
            <h4>${esc(result.effect?.name)}</h4>
            <p>${esc(result.effect?.desc)}</p>
            ${
              result.resolvedHindranceName
                ? `<div class="veterano-hindrance-tag" data-role="modal-veteran-hind-tag">Complicação permanente aplicada: <strong>${esc(result.resolvedHindranceName)}</strong> (${result.resolvedMajor ? 'Maior' : 'Menor'}, 0 pts)</div>`
                : majorPickerHtml
                  ? `<div class="veterano-hindrance-tag" data-role="modal-veteran-hind-tag">Escolha pendente: selecione uma Complicação Maior para concluir.</div>`
                  : ''
            }
            ${majorPickerHtml}
            <div class="veterano-advance-tag"><i class="fa-solid fa-star"></i> +4 Progressos imediatos liberados — aplique na etapa 9. Avanços!</div>
            <button type="button" class="veterano-close-btn" data-role="close-veteran-modal">Aceitar Meu Infortúnio</button>
          </div>
        </div>
      `;
      bindModalActions('horror', '[data-role="close-veteran-modal"]');
    } else {
      const suit = String(result.card?.suit || '♠');
      const val = String(result.card?.val || '?');
      const isRed = suit === '♥' || suit === '♦' || /vermelho/i.test(val);
      const isJoker = suit === '★' || /coringa/i.test(val);
      const mentalPickerHtml = buildChoicePickerHtml('card');
      overlay.innerHTML = `
        <div class="veterano-card-container">
          <div class="veterano-card ${isRed ? 'is-red' : 'is-black'}">
            <div class="veterano-card-face veterano-card-back">
              <div class="veterano-card-back-inner">
                <i class="fa-solid fa-hat-cowboy-side"></i>
                <span>Baralho de Ação</span>
              </div>
            </div>
            <div class="veterano-card-face veterano-card-front">
              <span class="veterano-card-corner top">${esc(isJoker ? '★' : val)}${esc(isJoker ? '' : suit)}</span>
              <span class="veterano-card-center">${esc(isJoker ? '★ CORINGA' : val + suit)}</span>
              <span class="veterano-card-corner bottom">${esc(isJoker ? '★' : val)}${esc(isJoker ? '' : suit)}</span>
            </div>
          </div>
          <div class="veterano-text-box">
            <h4>${esc(edgeName || 'Veterano do Oeste Estranho')} — ${esc(result.effect?.name)}</h4>
            <p>${esc(result.effect?.desc)}</p>
            ${
              result.resolvedHindranceName
                ? `<div class="veterano-hindrance-tag" data-role="modal-veteran-hind-tag">Complicação permanente aplicada: <strong>${esc(result.resolvedHindranceName)}</strong> (${result.resolvedMajor ? 'Maior' : 'Menor'}, 0 pts)</div>`
                : mentalPickerHtml
                  ? `<div class="veterano-hindrance-tag" data-role="modal-veteran-hind-tag">Escolha pendente: selecione uma Complicação Menor mental para concluir.</div>`
                  : ''
            }
            ${mentalPickerHtml}
            <div class="veterano-advance-tag"><i class="fa-solid fa-star"></i> +4 Progressos imediatos liberados — aplique na etapa 9. Avanços!</div>
            <button type="button" class="veterano-close-btn" data-role="close-veteran-modal">Aceitar Meu Destino</button>
          </div>
        </div>
      `;

      const cardEl = overlay.querySelector('.veterano-card');
      const textBox = overlay.querySelector('.veterano-text-box');
      cardEl?.addEventListener('click', () => cardEl.classList.toggle('flipped'));
      setTimeout(() => cardEl?.classList.add('flipped'), 160);
      setTimeout(() => textBox?.classList.add('is-visible'), 420);
      bindModalActions('card', '[data-role="close-veteran-modal"]');
    }

    host.appendChild(overlay);
  }

  _showCompanionPickerOverlay(root, edgeInstanceId) {
    const host = this.element || root;
    const ctx = this.#state.builderCtx;
    const char = this.#state.char;
    if (!host || !ctx || !char || !edgeInstanceId) return;
    const edgeInstance = (char.edges || []).find((e) => e.instanceId === edgeInstanceId);
    if (!edgeInstance) return;
    host.querySelectorAll('.veterano-modal-overlay').forEach((el) => el.remove());

    const esc = (v) =>
      String(v ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    const eNameLower = String(edgeInstance.name || '').toLowerCase();
    const isBeastMaster = eNameLower.includes('senhor das feras') || eNameLower.includes('senhor dos animais');

    const familiarPresets = [
      { name: 'Gato Pequeno', type: 'Animal', pace: '6', parry: '4', toughness: '2', size: '-3', sourceName: 'SWADE', description: 'Gato ágil, furto noturno e sentido apurado (Tamanho -3).' },
      { name: 'Corvo', type: 'Animal', pace: '4 / Voo 12', parry: '4', toughness: '2', size: '-3', sourceName: 'SWADE', description: 'Ave mensageira com voo e Visão aguçada (Tamanho -3).' },
      { name: 'Coruja', type: 'Animal', pace: '4 / Voo 12', parry: '4', toughness: '2', size: '-3', sourceName: 'SWADE', description: 'Predadora noturna silenciosa (Tamanho -3).' },
      { name: 'Rato', type: 'Animal', pace: '4', parry: '4', toughness: '2', size: '-3', sourceName: 'SWADE', description: 'Pequeno roedor discreto para espionagem (Tamanho -3).' },
      { name: 'Cão / Lobo Pequeno', type: 'Animal', pace: '8', parry: '5', toughness: '4', size: '-1', sourceName: 'SWADE', description: 'Guardião leal com Faro apurado.' },
      { name: 'Imp / Demônio Menor', type: 'Criatura', pace: '6 / Voo 8', parry: '5', toughness: '3', size: '-3', sourceName: 'Horror', description: 'Familiar arcano diminuto (Tamanho -3).' },
      { name: 'Sapo / Familiar Tóxico', type: 'Animal', pace: '4', parry: '4', toughness: '2', size: '-3', sourceName: 'Horror', description: 'Anfíbio pequeno e discreto (Tamanho -3).' },
    ];
    const beastMasterPresets = [
      { name: 'Cão / Lobo', type: 'Animal', pace: '8', parry: '5', toughness: '4', size: '-1', sourceName: 'SWADE', description: 'Companheiro de caça leal com Mordida.' },
      { name: 'Falcão / Águia', type: 'Animal', pace: '2 / Voo 16', parry: '4', toughness: '3', size: '-2', sourceName: 'SWADE', description: 'Ave de rapina veloz para reconhecimento e ataque aéreo.' },
      { name: 'Pantera / Puma', type: 'Animal', pace: '8', parry: '6', toughness: '5', size: '0', sourceName: 'SWADE', description: 'Felino furtivo com Bote e Garras.' },
      { name: 'Urso Pardo', type: 'Animal', pace: '6', parry: '6', toughness: '8', size: '1', sourceName: 'SWADE', description: 'Fera poderosa e resistente.' },
      { name: 'Cavalo de Guerra', type: 'Montaria', pace: '8', parry: '5', toughness: '8', size: '2', sourceName: 'SWADE', description: 'Montaria treinada para combate (Coice).' },
    ];

    const presetList = isBeastMaster ? beastMasterPresets : familiarPresets;
    const bestiaryCatalog = Array.isArray(ctx.catalogs.bestiary) ? ctx.catalogs.bestiary : [];
    const seen = new Set();
    const allOptions = [...presetList, ...bestiaryCatalog].filter((c) => {
      const k = String(c?.name || '').trim().toLowerCase();
      if (!k || seen.has(k)) return false;
      seen.add(k);
      return true;
    });

    const overlay = document.createElement('div');
    overlay.className = 'veterano-modal-overlay';
    overlay.innerHTML = `
      <div class="st-companion-modal">
        <div class="st-companion-modal-head">
          <h3><i class="fa-solid fa-paw"></i> ${esc(edgeInstance.name)} — Escolher Companheiro</h3>
          <button type="button" class="st-btn-xs" data-role="close-companion-modal">Fechar</button>
        </div>
        <input type="search" class="st-input" data-role="companion-search" placeholder="Buscar criatura ou familiar..." />
        <div class="st-companion-modal-list" data-role="companion-list"></div>
      </div>
    `;

    const listEl = overlay.querySelector('[data-role="companion-list"]');
    const renderRows = (q = '') => {
      const needle = q.trim().toLowerCase();
      const filtered = allOptions
        .filter((c) => !needle || `${c.name} ${c.type || ''} ${c.description || ''}`.toLowerCase().includes(needle))
        .slice(0, 60);
      if (!filtered.length) {
        listEl.innerHTML = '<div class="st-empty">Nenhuma criatura encontrada.</div>';
        return;
      }
      listEl.innerHTML = filtered
        .map(
          (c, i) => `
          <div class="st-companion-row">
            <div class="st-companion-row-info">
              <strong>${esc(c.name)}</strong>
              <span class="st-badge">${esc(c.sourceName || c.source || 'SWADE')}</span>
              <div class="st-muted">Mov: ${esc(c.pace ?? 6)} · Aparar: ${esc(c.parry ?? 4)} · Res: ${esc(c.toughness ?? 4)} · Tam: ${esc(c.size ?? 0)}</div>
              ${c.description ? `<div class="st-companion-row-desc">${esc(String(c.description).replace(/<[^>]*>/g, ' ').slice(0, 140))}</div>` : ''}
            </div>
            <button type="button" class="st-btn-xs st-btn-accent" data-pick-idx="${i}">Escolher</button>
          </div>
        `
        )
        .join('');

      listEl.querySelectorAll('button[data-pick-idx]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const picked = filtered[Number(btn.dataset.pickIdx)];
          if (!picked) return;
          if (!Array.isArray(char.companions)) char.companions = [];
          char.companions = char.companions.filter((c) => c.linkedEdgeInstanceId !== edgeInstanceId);
          char.companions.push({
            id: `companion_${foundry.utils.randomID(7)}`,
            name: picked.name,
            type: picked.type || (isBeastMaster ? 'Animal' : 'Familiar'),
            pace: String(picked.pace ?? '6'),
            parry: String(picked.parry ?? '4'),
            toughness: String(picked.toughness ?? '4'),
            size: String(picked.size ?? '0'),
            wounds: 0,
            fatigue: 0,
            powerPoints: Number(picked.powerPoints ?? 0) || 0,
            linkedEdgeInstanceId: edgeInstanceId,
            bestiaryLink: picked.id || picked._id || null,
            source: picked.source || undefined,
            attributes: picked.attributes || undefined,
            skills: picked.skills || undefined,
            specialAbilities: picked.specialAbilities || picked.abilities || undefined,
            powers: picked.powers || undefined,
            notes: String(picked.description || '').replace(/<[^>]*>/g, ' ').trim(),
          });
          char.edgeChoices = char.edgeChoices || {};
          char.edgeChoices[edgeInstanceId] = picked.name;
          this.#state.statusMsg = `Companheiro "${picked.name}" vinculado à vantagem ${edgeInstance.name}.`;
          overlay.remove();
          this._recalculate();
          this.render({ force: true });
        });
      });
    };

    renderRows('');
    overlay.querySelector('[data-role="companion-search"]')?.addEventListener('input', (ev) => renderRows(ev.target.value));
    overlay.querySelector('[data-role="close-companion-modal"]')?.addEventListener('click', () => overlay.remove());
    host.appendChild(overlay);
  }

  static async #onSaveCharacter() {
    const ctx = this.#state.builderCtx;
    const char = this.#state.char;
    if (!ctx || !char) return;
    if (!String(char.name || '').trim()) {
      this.#state.errorMsg = 'Informe o nome do personagem antes de salvar.';
      this.render({ force: true });
      return;
    }
    if (this.#state.mode === 'create') {
      const stepIds = BUILDER_STEPS.map((s) => s.id);
      const map = ctx.engines.SWADE_BUILDER_RULES.getStepCompletionMap(stepIds, char, {
        builderConfig: ctx.effectiveConfig,
        compendiums: ctx.catalogs,
        charEngine: ctx.engines.CharEngine,
      });
      const failed = stepIds.find((id) => !map[id]?.valid);
      if (failed) {
        this.#state.step = failed;
        this.#state.errorMsg = map[failed]?.reason || 'Existem etapas obrigatórias pendentes.';
        this.render({ force: true });
        return;
      }
    }

    this.#state.saving = true;
    this.#state.errorMsg = '';
    this.#state.statusMsg = '';
    this.render({ force: true });

    try {
      const ce = ctx.engines.CharEngine;
      const rules = ctx.engines.SWADE_BUILDER_RULES;
      if (rules?.ensureUnskilledSkill) {
        char.skills = rules.ensureUnskilledSkill(char.skills);
      } else {
        char.skills = { ...(char.skills || {}), 'Testes Sem Perícias': 4 };
      }
      const dehydrated = ce?.dehydrateCharacter ? ce.dehydrateCharacter(clone(char)) : clone(char);
      const campaignId = ctx.effectiveConfig.campaignId || null;
      const payload = {
        ...dehydrated,
        campaignId,
        sheetData: dehydrated,
      };

      let saved;
      if (this.#state.remoteActorId) {
        saved = await this.#client.updateActor(this.#state.remoteActorId, payload);
      } else {
        saved = await this.#client.createActor(payload);
        this.#state.remoteActorId = String(saved.id || saved._id);
      }

      const fullRemote = await this.#client.getActor(this.#state.remoteActorId).catch(() => saved);
      const syncObj = game.swadetoolsApi?.sync || this.#sync;

      // Auto-import/reconcile on Foundry VTT when permission allows (GM or Player with ACTOR_CREATE / OWNER)
      let foundryNote = '';
      if (this.#state.actorDoc && (game.user?.isGM || this.#state.actorDoc.isOwner)) {
        if (!this.#state.actorDoc.flags?.[MODULE_ID]?.actorId) {
          await this.#state.actorDoc
            .update(
              {
                [`flags.${MODULE_ID}.actorId`]: this.#state.remoteActorId,
                [`flags.${MODULE_ID}.syncEnabled`]: true,
              },
              { swadetoolsSync: true }
            )
            .catch(() => {});
        }
        if (syncObj?.isActive?.() && syncObj?.handleRemoteActorUpdated) {
          await syncObj.handleRemoteActorUpdated(this.#state.remoteActorId);
        } else {
          await DocumentImporter.importEntry(
            {
              category: 'characters',
              sourceCode: ctx.effectiveConfig.setting || 'swade',
              sourceLabel: ctx.effectiveConfig.campaignName || 'Personalizado',
              raw: { ...fullRemote, _hydratedFullActor: true },
            },
            {
              destination: 'world',
              conflictPolicy: 'update',
              baseUrl: this.#client.baseUrl,
              client: this.#client,
              onSyncedActor: (rawA, docData) => syncObj?.seedActorSyncState?.(rawA, docData),
            }
          );
        }
        foundryNote = ' e sincronizado com a ficha do Foundry VTT';
      } else if (game.user?.isGM || game.user?.can?.('ACTOR_CREATE')) {
        const importRes = await DocumentImporter.importEntry(
          {
            category: 'characters',
            sourceCode: ctx.effectiveConfig.setting || 'swade',
            sourceLabel: ctx.effectiveConfig.campaignName || 'Personalizado',
            raw: { ...fullRemote, _hydratedFullActor: true },
          },
          {
            destination: 'world',
            conflictPolicy: 'update',
            baseUrl: this.#client.baseUrl,
            client: this.#client,
            onSyncedActor: (rawA, docData) => syncObj?.seedActorSyncState?.(rawA, docData),
          }
        );
        this.#state.actorDoc = importRes.doc || null;
        foundryNote = ' e importado automaticamente para o Foundry VTT';
      } else {
        foundryNote = ' (salvo na sua conta SWADEtools; peça ao GM para sincronizar na mesa ou conceder permissão de criar Atores)';
      }

      this.#state.mode = 'edit';
      this.#state.statusMsg = `Personagem "${char.name}" salvo no SWADEtools${foundryNote}!`;
      ui.notifications?.info(`SwadeTools | ${this.#state.statusMsg}`);
    } catch (err) {
      if (err instanceof SwadeToolsAuthError) {
        this.#client.setToken('');
        await game.settings.set(MODULE_ID, 'authToken', '');
        this.#state.errorMsg = err.message;
      } else {
        this.#state.errorMsg = err?.message || 'Erro ao salvar personagem no SWADEtools.';
      }
    } finally {
      this.#state.saving = false;
      this.render({ force: true });
    }
  }
}
