import { MODULE_ID, SERVER_PRESETS } from './constants.mjs';
import { isLocalSwadeToolsUrl, resolveEffectiveBaseUrl } from './converters/utils.mjs';

export function registerSettings() {
  const notifyServerUrlChanged = () => {
    const api = globalThis.game?.swadetoolsApi;
    if (!api) return;
    const nextUrl = getActiveBaseUrl();
    api.getClient?.()?.setBaseUrl?.(nextUrl);
    api.getSync?.()?.connect?.();
    if (globalThis.game?.user?.isGM && !isLocalSwadeToolsUrl(nextUrl)) {
      api.getRulesBridge?.()?.migrateLegacyLocalhostMediaUrls?.(nextUrl)?.catch?.(() => {});
    }
  };

  game.settings.register(MODULE_ID, 'serverPreset', {
    name: 'SWADETOOLS_API.Login.Server',
    scope: 'client',
    config: true,
    type: String,
    choices: {
      prod: 'Produção (apiswadetools.rpgnautas.com.br)',
      local: 'Local (http://localhost:3030)',
      custom: 'Customizado',
    },
    default: 'prod',
    onChange: notifyServerUrlChanged,
  });

  game.settings.register(MODULE_ID, 'customBaseUrl', {
    name: 'SWADETOOLS_API.Login.CustomUrl',
    scope: 'client',
    config: true,
    type: String,
    default: SERVER_PRESETS.prod,
    onChange: notifyServerUrlChanged,
  });

  game.settings.register(MODULE_ID, 'authToken', {
    scope: 'client',
    config: false,
    type: String,
    default: '',
  });

  game.settings.register(MODULE_ID, 'authUser', {
    scope: 'client',
    config: false,
    type: Object,
    default: null,
  });

  game.settings.register(MODULE_ID, 'conflictPolicy', {
    name: 'SWADETOOLS_API.Import.ConflictPolicy',
    scope: 'client',
    config: true,
    type: String,
    choices: {
      update: 'Atualizar existente',
      skip: 'Pular existente',
      duplicate: 'Criar cópia',
    },
    default: 'update',
  });

  game.settings.register(MODULE_ID, 'defaultDestination', {
    name: 'SWADETOOLS_API.Import.Destination',
    scope: 'client',
    config: true,
    type: String,
    choices: {
      world: 'Pastas do Mundo',
      compendium: 'Compêndio do Mundo',
    },
    default: 'world',
  });

  game.settings.register(MODULE_ID, 'enableRealtimeSync', {
    name: 'SWADETOOLS_API.Sync.EnableSetting',
    hint: 'SWADETOOLS_API.Sync.EnableHint',
    scope: 'client',
    config: true,
    type: Boolean,
    default: true,
    onChange: (value) => {
      const sync = globalThis.game?.swadetoolsApi?.sync;
      if (!sync) return;
      if (value) sync.connect();
      else sync.disconnect('disabled');
    },
  });

  const notifyWorldRulesChanged = () => {
    globalThis.game?.swadetoolsApi?.rules?.onWorldSettingsChanged?.();
  };

  game.settings.register(MODULE_ID, 'linkedCampaignId', {
    scope: 'world',
    config: false,
    type: String,
    default: '',
  });

  game.settings.register(MODULE_ID, 'worldCurrencyConfig', {
    scope: 'world',
    config: false,
    type: Object,
    default: null,
  });

  game.settings.register(MODULE_ID, 'worldCampaignRules', {
    scope: 'world',
    config: false,
    type: Object,
    default: {},
  });

  game.settings.register(MODULE_ID, 'ruleComfortableContainer', {
    name: 'SWADETOOLS_API.Rules.ComfortableContainerName',
    hint: 'SWADETOOLS_API.Rules.ComfortableContainerHint',
    scope: 'world',
    config: true,
    type: Boolean,
    default: false,
    onChange: notifyWorldRulesChanged,
  });

  game.settings.register(MODULE_ID, 'ruleBankingSystem', {
    name: 'SWADETOOLS_API.Rules.BankingSystemName',
    hint: 'SWADETOOLS_API.Rules.BankingSystemHint',
    scope: 'world',
    config: true,
    type: Boolean,
    default: false,
    onChange: notifyWorldRulesChanged,
  });

  game.settings.register(MODULE_ID, 'ruleAmmoDie', {
    name: 'SWADETOOLS_API.Rules.AmmoDieName',
    hint: 'SWADETOOLS_API.Rules.AmmoDieHint',
    scope: 'world',
    config: true,
    type: Boolean,
    default: false,
    onChange: notifyWorldRulesChanged,
  });

  game.settings.register(MODULE_ID, 'ruleAllowBackgroundEdgesOnAdvance', {
    name: 'SWADETOOLS_API.Rules.BackgroundEdgesAdvanceName',
    hint: 'SWADETOOLS_API.Rules.BackgroundEdgesAdvanceHint',
    scope: 'world',
    config: true,
    type: Boolean,
    default: false,
    onChange: notifyWorldRulesChanged,
  });

  game.settings.register(MODULE_ID, 'rulePtBrCoreSkills', {
    name: 'SWADETOOLS_API.Rules.PtBrCoreSkillsName',
    hint: 'SWADETOOLS_API.Rules.PtBrCoreSkillsHint',
    scope: 'world',
    config: true,
    type: Boolean,
    default: true,
    onChange: notifyWorldRulesChanged,
  });

  game.settings.register(MODULE_ID, 'rulePhysicalCurrencyItems', {
    name: 'SWADETOOLS_API.Rules.PhysicalCoinsName',
    hint: 'SWADETOOLS_API.Rules.PhysicalCoinsHint',
    scope: 'world',
    config: true,
    type: Boolean,
    default: true,
    onChange: notifyWorldRulesChanged,
  });

  game.settings.register(MODULE_ID, 'ruleAutoConsumeAmmo', {
    name: 'SWADETOOLS_API.Rules.AutoConsumeAmmoName',
    hint: 'SWADETOOLS_API.Rules.AutoConsumeAmmoHint',
    scope: 'world',
    config: true,
    type: Boolean,
    default: true,
    onChange: notifyWorldRulesChanged,
  });

  game.settings.register(MODULE_ID, 'ruleTargetEffectsChat', {
    name: 'SWADETOOLS_API.Rules.TargetEffectsChatName',
    hint: 'SWADETOOLS_API.Rules.TargetEffectsChatHint',
    scope: 'world',
    config: true,
    type: Boolean,
    default: true,
    onChange: notifyWorldRulesChanged,
  });

  game.settings.register(MODULE_ID, 'ruleNativeAuraEngine', {
    name: 'SWADETOOLS_API.Rules.NativeAuraEngineName',
    hint: 'SWADETOOLS_API.Rules.NativeAuraEngineHint',
    scope: 'world',
    config: true,
    type: Boolean,
    default: true,
    onChange: notifyWorldRulesChanged,
  });

  game.settings.register(MODULE_ID, 'ruleAutoAnimationsFx', {
    name: 'SWADETOOLS_API.Rules.AutoAnimationsFxName',
    hint: 'SWADETOOLS_API.Rules.AutoAnimationsFxHint',
    scope: 'world',
    config: true,
    type: Boolean,
    default: true,
    onChange: notifyWorldRulesChanged,
  });

  game.settings.register(MODULE_ID, 'ruleSmartIcons', {
    name: 'SWADETOOLS_API.Rules.SmartIconsName',
    hint: 'SWADETOOLS_API.Rules.SmartIconsHint',
    scope: 'world',
    config: true,
    type: Boolean,
    default: true,
    onChange: notifyWorldRulesChanged,
  });

  game.settings.register(MODULE_ID, 'ruleSanitySystem', {
    name: 'SWADETOOLS_API.Rules.SanitySystemName',
    hint: 'SWADETOOLS_API.Rules.SanitySystemHint',
    scope: 'world',
    config: true,
    type: Boolean,
    default: false,
    onChange: notifyWorldRulesChanged,
  });

  game.settings.register(MODULE_ID, 'ruleWealthSystem', {
    name: 'SWADETOOLS_API.Rules.WealthSystemName',
    hint: 'SWADETOOLS_API.Rules.WealthSystemHint',
    scope: 'world',
    config: true,
    type: Boolean,
    default: false,
    onChange: notifyWorldRulesChanged,
  });
}

export function getActiveBaseUrl(locationObj = globalThis.window?.location) {
  const preset = game.settings.get(MODULE_ID, 'serverPreset');
  if (preset === 'custom') {
    const custom = (game.settings.get(MODULE_ID, 'customBaseUrl') || '').trim();
    return resolveEffectiveBaseUrl(custom || SERVER_PRESETS.prod, locationObj);
  }
  return resolveEffectiveBaseUrl(SERVER_PRESETS[preset] || SERVER_PRESETS.prod, locationObj);
}
