import { SwadeToolsApiClient } from './api/swadetools-client.mjs';
import { API_NAMESPACE, MODULE_ID, MODULE_TITLE, SERVER_PRESETS } from './constants.mjs';
import * as actorConverters from './converters/actor-converter.mjs';
import * as itemConverters from './converters/item-converter.mjs';
import { ItemHydrator } from './converters/item-hydrator.mjs';
import * as miscConverters from './converters/misc-converter.mjs';
import * as reverseConverters from './converters/reverse-actor-converter.mjs';
import * as converterUtils from './converters/utils.mjs';
import * as worldConverters from './converters/world-converter.mjs';
import { CampaignBundleImporter, launchEncounterOnTable } from './importers/campaign-bundle-importer.mjs';
import { DocumentImporter } from './importers/document-importer.mjs';
import * as currencyEngine from './rules/currency-engine.mjs';
import { registerAaBabeleBridge } from './fx/aa-babele-bridge.mjs';
import * as aaPresetBuilder from './fx/aa-preset-builder.mjs';
import * as fxRegistry from './fx/fx-registry.mjs';
import * as iconResolver from './fx/icon-resolver.mjs';
import { HouseRulesEngine } from './rules/house-rules-engine.mjs';
import { WorldRulesBridge } from './rules/world-rules-bridge.mjs';
import { getActiveBaseUrl, registerSettings } from './settings.mjs';
import { shouldSyncFoundryActor, SwadeToolsRealtimeSync } from './sync/realtime-sync.mjs';
import { SwadeToolsCharacterBuilderApp } from './ui/character-builder-app.mjs';
import { SwadeToolsApp } from './ui/swadetools-app.mjs';

let singletonApp = null;
let singletonBuilderApp = null;
let sharedClient = null;
let sharedSync = null;
let sharedRulesBridge = null;
let sharedHouseRules = null;

function getClient() {
  if (!sharedClient) {
    sharedClient = new SwadeToolsApiClient({
      baseUrl: getActiveBaseUrl(),
      token: game.settings.get(MODULE_ID, 'authToken') || '',
    });
  }
  return sharedClient;
}

function getRulesBridge() {
  if (!sharedRulesBridge) {
    sharedRulesBridge = new WorldRulesBridge({
      client: getClient(),
      onChanged: () => {
        if (singletonApp?.rendered) singletonApp.render({ force: true });
      },
    });
  }
  return sharedRulesBridge;
}

function getHouseRulesEngine() {
  if (!sharedHouseRules) {
    sharedHouseRules = new HouseRulesEngine(getRulesBridge());
  }
  return sharedHouseRules;
}

function getSync() {
  if (!sharedSync) {
    sharedSync = new SwadeToolsRealtimeSync({
      client: getClient(),
      rulesBridge: getRulesBridge(),
      isEnabled: () => game.settings.get(MODULE_ID, 'enableRealtimeSync') !== false,
      isGM: () => Boolean(game.user?.isGM),
      syncCompanions: (rawActor, ownerDoc, opts) =>
        DocumentImporter.importActorCompanions(rawActor, ownerDoc, opts),
    });
  }
  return sharedSync;
}

export function openSwadeToolsApp() {
  if (!game.user?.isGM) {
    ui.notifications?.warn(game.i18n.localize('SWADETOOLS_API.GMOnly'));
    return null;
  }
  if (!singletonApp) {
    singletonApp = new SwadeToolsApp({
      client: getClient(),
      sync: getSync(),
      rulesBridge: getRulesBridge(),
    });
  }
  singletonApp.render({ force: true });
  return singletonApp;
}

export async function openCharacterBuilder({
  mode = 'create',
  actorDoc = null,
  remoteActorId = null,
  campaignId = null,
} = {}) {
  if ((mode === 'edit' || mode === 'advance') && actorDoc && !game.user?.isGM && !actorDoc.isOwner) {
    ui.notifications?.warn(game.i18n.localize('SWADETOOLS_API.Builder.OwnerOnly'));
    return null;
  }
  if (!singletonBuilderApp) {
    singletonBuilderApp = new SwadeToolsCharacterBuilderApp({
      client: getClient(),
      sync: getSync(),
    });
  }
  await singletonBuilderApp.openFlow({ mode, actorDoc, remoteActorId, campaignId });
  return singletonBuilderApp;
}

function resolveActorParent(doc) {
  if (!doc) return null;
  if (doc.documentName === 'Actor') return doc;
  if (doc.parent?.documentName === 'Actor') return doc.parent;
  if (doc.parent?.parent?.documentName === 'Actor') return doc.parent.parent;
  return null;
}

function registerSyncHooks() {
  Hooks.on('updateActor', (actor, _changed, options) => {
    getSync().scheduleLocalPush(actor, options);
  });

  for (const hookName of ['createItem', 'deleteItem', 'createActiveEffect', 'deleteActiveEffect']) {
    Hooks.on(hookName, (doc, options) => {
      const actor = resolveActorParent(doc);
      if (!actor) return;
      if (hookName === 'deleteItem') {
        getSync().markLocalItemDeleted(actor, doc, options);
      }
      getSync().scheduleLocalPush(actor, options);
    });
  }

  for (const hookName of ['updateItem', 'updateActiveEffect']) {
    Hooks.on(hookName, (doc, _changed, options) => {
      const actor = resolveActorParent(doc);
      if (actor) getSync().scheduleLocalPush(actor, options);
    });
  }

  Hooks.on('getHeaderControlsApplicationV2', (app, controls) => {
    const actor = app?.document;
    if (actor?.documentName !== 'Actor' || !Array.isArray(controls)) return;

    if ((actor.type === 'character' || actor.type === 'npc') && (game.user?.isGM || actor.isOwner)) {
      if (!controls.some((c) => c.swadetoolsBuilder)) {
        controls.unshift(
          {
            label: game.i18n.localize('SWADETOOLS_API.Builder.EditInBuilder'),
            icon: 'fa-solid fa-pen-to-square',
            swadetoolsBuilder: true,
            onClick: () => openCharacterBuilder({ mode: 'edit', actorDoc: actor }),
          },
          {
            label: game.i18n.localize('SWADETOOLS_API.Builder.AdvanceInBuilder'),
            icon: 'fa-solid fa-angles-up',
            swadetoolsBuilder: true,
            onClick: () => openCharacterBuilder({ mode: 'advance', actorDoc: actor }),
          }
        );
      }
    }

    if (!game.user?.isGM || !shouldSyncFoundryActor(actor)) return;
    if (controls.some((c) => c.swadetools)) return;

    controls.unshift(
      {
        label: game.i18n.localize('SWADETOOLS_API.Sync.PushToSwadeTools'),
        icon: 'fa-solid fa-cloud-arrow-up',
        swadetools: true,
        onClick: () => getSync().pushActorToRemote(actor).then(() => {
          ui.notifications?.info(`SwadeTools | ${actor.name} enviado ao SWADEtools.`);
        }),
      },
      {
        label: game.i18n.localize('SWADETOOLS_API.Sync.PullFromSwadeTools'),
        icon: 'fa-solid fa-cloud-arrow-down',
        swadetools: true,
        onClick: () => getSync().handleRemoteActorUpdated(actor.flags.swadetools.actorId).then(() => {
          ui.notifications?.info(`SwadeTools | ${actor.name} atualizado do SWADEtools.`);
        }),
      }
    );
  });
}

function injectDirectoryButton(app, html) {
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!root) return;

  const target =
    root.querySelector('.header-actions') ||
    root.querySelector('.directory-footer') ||
    root.querySelector('.directory-header');
  if (!target) return;

  if (game.user?.isGM && !root.querySelector('.swadetools-api-dir-btn:not(.swadetools-api-builder-btn)')) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'swadetools-api-dir-btn';
    btn.innerHTML = `<i class="fa-solid fa-cloud-arrow-down"></i> ${game.i18n.localize('SWADETOOLS_API.OpenImporter')}`;
    btn.addEventListener('click', (ev) => {
      ev.preventDefault();
      openSwadeToolsApp();
    });
    target.appendChild(btn);
  }

  const isActorDir =
    app?.documentName === 'Actor' ||
    app?.collection?.documentName === 'Actor' ||
    app?.id === 'actors' ||
    app?.options?.id === 'actors';
  if (isActorDir && !root.querySelector('.swadetools-api-builder-btn')) {
    const builderBtn = document.createElement('button');
    builderBtn.type = 'button';
    builderBtn.className = 'swadetools-api-dir-btn swadetools-api-builder-btn';
    builderBtn.innerHTML = `<i class="fa-solid fa-wand-magic-sparkles"></i> ${game.i18n.localize('SWADETOOLS_API.Builder.CreateActorBtn')}`;
    builderBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      openCharacterBuilder({ mode: 'create' });
    });
    target.appendChild(builderBtn);
  }

  if (target.querySelector('.swadetools-api-dir-btn')) {
    target.classList.add('swadetools-dir-actions-grid');
    const btnCount = target.querySelectorAll(':scope > button').length;
    target.classList.toggle('is-odd-count', btnCount % 2 === 1);
  }
}

Hooks.once('init', () => {
  console.log(`${MODULE_TITLE} | Inicializando módulo ${MODULE_ID} (Foundry v14 / SWADE v6+)`);
  registerSettings();

  // Namespace próprio (game.swadetoolsApi) para não colidir com game.swadetools do módulo comunitário swade-tools
  game[API_NAMESPACE] = {
    version: '1.1.0',
    moduleId: MODULE_ID,
    open: openSwadeToolsApp,
    openBuilder: openCharacterBuilder,
    getClient,
    getSync,
    getRulesBridge,
    getHouseRulesEngine,
    get sync() {
      return getSync();
    },
    get rules() {
      return getRulesBridge();
    },
    get houseRules() {
      return getHouseRulesEngine();
    },
    currency: currencyEngine,
    fx: {
      ...fxRegistry,
      ...aaPresetBuilder,
      ...iconResolver,
    },
    DocumentImporter,
    CampaignBundleImporter,
    launchEncounterOnTable,
    ItemHydrator,
    converters: {
      ...itemConverters,
      ...actorConverters,
      ...miscConverters,
      ...reverseConverters,
      ...worldConverters,
      utils: converterUtils,
    },
  };
});

function enhanceCharacterSheetVisuals(root) {
  const el = root instanceof HTMLElement ? root : root?.[0];
  if (!el) return;

  const compactActive = Boolean(game.modules?.get('swade-compact-sheet')?.active);
  document.body?.classList?.toggle('swadetools-compact-compat', compactActive);
  el.classList?.toggle('swadetools-compact-compat', compactActive);
  if (!compactActive || !el.classList?.contains('swade-official')) return;

  // Compact sheet hides primary tab text via font-size: 0; expose label as tooltip/aria-label.
  for (const tabBtn of el.querySelectorAll('.tabs [data-action="tab"][data-group="primary"], .tabs a.item[data-group="primary"]')) {
    const label = tabBtn.querySelector('span')?.textContent?.trim();
    if (!label) continue;
    if (!tabBtn.getAttribute('data-tooltip')) tabBtn.setAttribute('data-tooltip', label);
    if (!tabBtn.getAttribute('aria-label')) tabBtn.setAttribute('aria-label', label);
  }

  for (const badge of el.querySelectorAll('.summary .status label.check-container')) {
    const label = Array.from(badge.childNodes)
      .filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.textContent?.trim())
      .filter(Boolean)
      .join(' ');
    if (!label) continue;
    if (!badge.getAttribute('data-tooltip')) badge.setAttribute('data-tooltip', label);
    if (!badge.getAttribute('aria-label')) badge.setAttribute('aria-label', label);
  }
}

Hooks.once('ready', () => {
  const client = getClient();
  const rawPreset = game.settings.get(MODULE_ID, 'serverPreset');
  const activeUrl = getActiveBaseUrl();
  client.setBaseUrl(activeUrl);
  if (game.user?.isGM && rawPreset === 'local' && activeUrl === SERVER_PRESETS.prod) {
    console.info(
      `${MODULE_TITLE} | Preset "local" redirecionado para ${activeUrl} em Foundry HTTPS para evitar bloqueio ERR_BLOCKED_BY_CLIENT.`
    );
  } else if (
    game.user?.isGM &&
    globalThis.window?.location?.protocol === 'https:' &&
    /^http:\/\/(localhost|127\.0\.0\.1)\b/i.test(activeUrl)
  ) {
    const urlWarn = `${MODULE_TITLE} | Servidor configurado como Local (${activeUrl}) em Foundry HTTPS — navegadores bloqueiam imagens HTTP (ERR_BLOCKED_BY_CLIENT). Altere para Produção nas Configurações do Módulo.`;
    console.warn(urlWarn);
    ui?.notifications?.warn?.(urlWarn);
  }
  registerSyncHooks();
  registerAaBabeleBridge();
  getHouseRulesEngine().registerHooks();
  getRulesBridge().onWorldSettingsChanged().catch(() => {});

  const compactActive = Boolean(game.modules?.get('swade-compact-sheet')?.active);
  document.body?.classList?.toggle('swadetools-compact-compat', compactActive);

  if (game.user?.isGM) {
    const bridge = getRulesBridge();
    if (bridge.isConflictingSfcActive()) {
      const msg = `${MODULE_TITLE} | O módulo externo "SWADE Fantasy Currencies (sfc)" está ativo. Desative-o para evitar conflito — o sistema de moedas agora é nativo do SWADEtools.`;
      console.warn(msg);
      ui?.notifications?.warn?.(msg);
    }
    bridge.migrateLegacySfcActors().catch((err) => {
      console.warn(`${MODULE_TITLE} | Aviso na migração automática de moedas legadas:`, err?.message || err);
    });
    bridge
      .migrateLegacyLocalhostMediaUrls(activeUrl)
      .then((res) => {
        const total = Object.values(res || {}).reduce((acc, n) => acc + Number(n || 0), 0);
        if (total > 0) {
          console.info(`${MODULE_TITLE} | URLs legadas localhost:3030 migradas para ${activeUrl}:`, res);
        }
      })
      .catch((err) => {
        console.warn(`${MODULE_TITLE} | Aviso na migração de URLs legadas:`, err?.message || err);
      });
    bridge
      .repairActorMissingPowerSkills()
      .then((res) => {
        if (res?.powersUpdated > 0) {
          console.info(`${MODULE_TITLE} | Perícia de conjuração vinculada em ${res.powersUpdated} poder(es).`);
        }
      })
      .catch((err) => {
        console.warn(`${MODULE_TITLE} | Aviso ao vincular perícias de poderes:`, err?.message || err);
      });
    bridge
      .repairManagedAutoAnimationsFlags()
      .then((res) => {
        if (res?.itemsUpdated > 0) {
          console.info(`${MODULE_TITLE} | Presets AutoAnimations ajustados em ${res.itemsUpdated} item(ns).`);
        }
      })
      .catch((err) => {
        console.warn(`${MODULE_TITLE} | Aviso ao ajustar presets AutoAnimations:`, err?.message || err);
      });
    bridge
      .repairImportedPowers({ client })
      .then((res) => {
        if (res && (res.iconsUpdated > 0 || res.modifiersUpdated > 0 || res.effectsUpdated > 0)) {
          console.info(`${MODULE_TITLE} | Poderes importados atualizados automaticamente:`, res);
        }
      })
      .catch((err) => {
        console.warn(`${MODULE_TITLE} | Aviso ao atualizar ícones/modificadores de poderes:`, err?.message || err);
      });
  }

  if (game.user?.isGM && client.isAuthenticated && game.settings.get(MODULE_ID, 'enableRealtimeSync') !== false) {
    getSync().connect();
  }
});

Hooks.on('sequencer.ready', () => {
  fxRegistry.registerSwadeToolsSequencerDatabase().catch((err) => {
    console.warn(`${MODULE_TITLE} | Aviso ao registrar assets no Sequencer:`, err?.message || err);
  });
});

for (const hookName of [
  'renderActorDirectory',
  'renderItemDirectory',
  'renderSceneDirectory',
  'renderPlaylistDirectory',
  'renderCompendiumDirectory',
  'renderRollTableDirectory',
  'renderJournalDirectory',
  'renderCardsDirectory',
]) {
  Hooks.on(hookName, injectDirectoryButton);
}

Hooks.on('getSceneControlButtons', (controls) => {
  if (!game.user?.isGM) return;
  const tokenControls = controls?.tokens || controls?.token;
  if (!tokenControls?.tools || Array.isArray(tokenControls.tools)) return;

  tokenControls.tools.swadetoolsApi = {
    name: 'swadetoolsApi',
    title: game.i18n.localize('SWADETOOLS_API.OpenImporter'),
    icon: 'fa-solid fa-cloud-arrow-down',
    order: Object.keys(tokenControls.tools).length + 1,
    button: true,
    visible: Boolean(game.user?.isGM),
    onChange: () => openSwadeToolsApp(),
  };
});

Hooks.on('renderCharacterSheet', (_app, element) => {
  enhanceCharacterSheetVisuals(element);
});

Hooks.on('renderDialogV2', (app, element) => {
  converterUtils.sanitizeDialogV2ButtonHtml(element || app?.element);
});

function isLockedUnskilledItem(item) {
  if (!item || item.type !== 'skill') return false;
  if (!item.parent || (item.parent.type !== 'character' && item.parent.type !== 'npc')) return false;
  const hasSwadeToolsContext =
    Boolean(item.parent.flags?.[MODULE_ID]) || Boolean(item.flags?.[MODULE_ID]?.isUnskilledFixed);
  if (!hasSwadeToolsContext) return false;
  return (
    Boolean(item.flags?.[MODULE_ID]?.isUnskilledFixed) ||
    String(item.system?.swid || '').toLowerCase() === 'unskilled-attempt' ||
    converterUtils.isUnskilledSkillName(item.name)
  );
}

Hooks.on('preDeleteItem', (item, options) => {
  if (options?.swadetoolsSync) return true;
  if (isLockedUnskilledItem(item)) {
    ui.notifications?.warn('Testes Sem Perícias está presente em todas as fichas e não pode ser removida.');
    return false;
  }
  return true;
});

Hooks.on('preUpdateItem', (item, changes, options) => {
  if (options?.swadetoolsSync) return true;
  if (item?.flags?.swadetools && changes && typeof changes === 'object') {
    const flagChanges = changes.flags;
    const touchesAA =
      (flagChanges &&
        typeof flagChanges === 'object' &&
        ('autoanimations' in flagChanges || '-=autoanimations' in flagChanges)) ||
      'flags.autoanimations' in changes ||
      'flags.-=autoanimations' in changes;
    if (touchesAA) {
      if (foundry.utils?.setProperty) {
        foundry.utils.setProperty(changes, 'flags.swadetools.managedFlags.autoanimations', false);
      } else {
        changes.flags = changes.flags || {};
        changes.flags.swadetools = changes.flags.swadetools || {};
        changes.flags.swadetools.managedFlags = changes.flags.swadetools.managedFlags || {};
        changes.flags.swadetools.managedFlags.autoanimations = false;
      }
    }
  }
  if (!isLockedUnskilledItem(item)) return true;
  const flat = foundry.utils?.flattenObject ? foundry.utils.flattenObject(changes || {}) : changes || {};
  const touchesProtected =
    'name' in flat ||
    'system.die' in flat ||
    'system.die.sides' in flat ||
    'system.die.modifier' in flat ||
    'system.attribute' in flat ||
    'system.isCoreSkill' in flat;
  if (touchesProtected) {
    ui.notifications?.warn('Testes Sem Perícias não pode ser melhorada nem piorada.');
    return false;
  }
  return true;
});
