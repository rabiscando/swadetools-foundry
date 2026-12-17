import { SwadeToolsAuthError } from '../api/swadetools-client.mjs';

const ENGINE_SCRIPTS = Object.freeze([
  { file: 'js/char-engine.js', globalKey: 'CharEngine' },
  { file: 'js/planned-advances.js', globalKey: 'SWADE_PLANNED_ADVANCES' },
  { file: 'js/advance-picker.js', globalKey: 'SWADE_ADVANCE_PICKER' },
  { file: 'js/builder-rules.js', globalKey: 'SWADE_BUILDER_RULES' },
]);

const BUILDER_CATALOG_TYPES = Object.freeze([
  'races',
  'skills',
  'edges',
  'hindrances',
  'powers',
  'equipment',
]);

const HOMEBREW_TYPE_BUCKET = Object.freeze({
  race: 'races',
  ancestry: 'races',
  ancestralidade: 'races',
  skill: 'skills',
  pericia: 'skills',
  'perícia': 'skills',
  edge: 'edges',
  vantagem: 'edges',
  hindrance: 'hindrances',
  complicacao: 'hindrances',
  'complicação': 'hindrances',
  power: 'powers',
  poder: 'powers',
  equipment: 'equipment',
  equipamento: 'equipment',
  weapon: 'equipment',
  arma: 'equipment',
  armor: 'equipment',
  armadura: 'equipment',
  shield: 'equipment',
  escudo: 'equipment',
  gear: 'equipment',
  consumable: 'equipment',
});

export class SwadeToolsServerUnavailableError extends Error {
  constructor(message) {
    super(message);
    this.name = 'SwadeToolsServerUnavailableError';
  }
}

function defaultLoadScript(url, key, baseUrl) {
  if (typeof document === 'undefined') {
    return Promise.reject(new SwadeToolsServerUnavailableError(`Ambiente sem DOM para carregar ${url}`));
  }

  const prev = document.querySelector(`script[data-swadetools-engine="${key}"]`);
  if (prev && prev.dataset.baseUrl === baseUrl && prev.dataset.loaded === 'true') {
    return Promise.resolve();
  }
  if (prev) prev.remove();

  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = `${url}?ts=${Date.now()}`;
    script.async = false;
    script.dataset.swadetoolsEngine = key;
    script.dataset.baseUrl = baseUrl;
    script.onload = () => {
      script.dataset.loaded = 'true';
      resolve();
    };
    script.onerror = () => {
      reject(
        new SwadeToolsServerUnavailableError(
          `Servidor SWADEtools inacessível (${baseUrl}): falha ao carregar ${key}.`
        )
      );
    };
    document.head.appendChild(script);
  });
}

export class RemoteBuilderEngine {
  #client;
  #loadScript;
  #loadedBaseUrl = '';

  constructor({ client, loadScript = null } = {}) {
    this.#client = client;
    this.#loadScript = loadScript || defaultLoadScript;
  }

  getEngines() {
    return {
      CharEngine: globalThis.CharEngine || null,
      SWADE_PLANNED_ADVANCES: globalThis.SWADE_PLANNED_ADVANCES || null,
      SWADE_ADVANCE_PICKER: globalThis.SWADE_ADVANCE_PICKER || null,
      SWADE_BUILDER_RULES: globalThis.SWADE_BUILDER_RULES || null,
    };
  }

  async ensureLoaded({ forceReload = false } = {}) {
    const baseUrl = String(this.#client?.baseUrl || '').replace(/\/+$/, '');
    if (!baseUrl) {
      throw new SwadeToolsServerUnavailableError('URL do servidor SWADEtools não configurada.');
    }

    const current = this.getEngines();
    const alreadyReady =
      !forceReload &&
      this.#loadedBaseUrl === baseUrl &&
      ENGINE_SCRIPTS.every((s) => Boolean(current[s.globalKey]));
    if (alreadyReady) return current;

    for (const spec of ENGINE_SCRIPTS) {
      if (forceReload && typeof document !== 'undefined') {
        document.querySelector(`script[data-swadetools-engine="${spec.globalKey}"]`)?.remove();
      }
      const url = `${baseUrl}/${spec.file}`;
      try {
        await this.#loadScript(url, spec.globalKey, baseUrl);
      } catch (err) {
        if (err instanceof SwadeToolsServerUnavailableError) throw err;
        throw new SwadeToolsServerUnavailableError(
          `Servidor SWADEtools inacessível (${baseUrl}). A criação, edição e progressão exigem conexão ativa com o SWADEtools.`
        );
      }
      if (!globalThis[spec.globalKey]) {
        throw new SwadeToolsServerUnavailableError(
          `Engine "${spec.globalKey}" não foi inicializada a partir de ${baseUrl}.`
        );
      }
    }

    this.#loadedBaseUrl = baseUrl;
    return this.getEngines();
  }

  async loadBuilderContext({ campaignId = null, setting = 'swade', customSources = null, forceReload = false } = {}) {
    const engines = await this.ensureLoaded({ forceReload });

    let remoteCfg;
    try {
      remoteCfg = await this.#client.getBuilderConfig(campaignId || null, setting || 'swade');
    } catch (err) {
      if (err instanceof SwadeToolsAuthError) throw err;
      throw new SwadeToolsServerUnavailableError(
        `Servidor SWADEtools inacessível (${this.#client?.baseUrl}): ${err?.message || 'sem resposta'}. A criação, edição e progressão ficam bloqueadas até a conexão ser restabelecida.`
      );
    }

    const effectiveConfig = remoteCfg?.effectiveConfig ||
      engines.SWADE_BUILDER_RULES.resolveEffectiveBuilderConfig(
        remoteCfg?.campaign || null,
        setting || 'swade',
        remoteCfg?.sources || null
      );

    // In unrestricted mode, user can override active sources (preserving default core)
    const activeSources =
      !effectiveConfig.restrictBooks && Array.isArray(customSources) && customSources.length > 0
        ? Array.from(new Set(['swade', ...customSources]))
        : effectiveConfig.activeSources;

    let rawCatalogs;
    try {
      rawCatalogs = await this.#client.getCatalogsForSources(
        activeSources,
        [...BUILDER_CATALOG_TYPES, 'vehicles', 'bestiary'],
        { includeHomebrew: false }
      );
    } catch (err) {
      if (err instanceof SwadeToolsAuthError) throw err;
      throw new SwadeToolsServerUnavailableError(
        `Falha ao baixar compêndios do SWADEtools (${this.#client?.baseUrl}): ${err?.message || 'erro de rede'}.`
      );
    }

    const hbByBucket = Object.fromEntries(BUILDER_CATALOG_TYPES.map((t) => [t, []]));
    for (const item of remoteCfg?.prioritizedHomebrew || []) {
      const t = String(item?.type || '').trim().toLowerCase();
      const bucket = HOMEBREW_TYPE_BUCKET[t];
      if (bucket) hbByBucket[bucket].push(item);
    }

    const mappedVehicles = (rawCatalogs.byType?.vehicles || []).map((v) => ({
      ...v,
      type: 'Veículo',
      isVehicle: true,
      weight: 0,
      price: typeof v.price === 'string' ? v.price.replace(/^\$+/g, '$').trim() : (v.price ?? 0),
    }));
    const rawByType = {
      ...(rawCatalogs.byType || {}),
      equipment: [...(rawCatalogs.byType?.equipment || []), ...mappedVehicles],
    };

    const filterCfg = {
      ...effectiveConfig,
      activeSources,
      strictSelectedSources: true,
    };
    const catalogs = {};
    for (const type of BUILDER_CATALOG_TYPES) {
      catalogs[type] = engines.SWADE_BUILDER_RULES.filterCatalogByBuilderConfig(
        rawByType[type] || [],
        filterCfg,
        hbByBucket[type],
        type
      );
    }
    catalogs.bestiary = engines.SWADE_BUILDER_RULES.filterCatalogByBuilderConfig(
      rawByType.bestiary || [],
      filterCfg,
      [],
      'bestiary'
    );

    return {
      engines,
      rulesVersion: remoteCfg?.rulesVersion || '1.0.0',
      sources: remoteCfg?.sources || [],
      campaign: remoteCfg?.campaign || null,
      effectiveConfig: filterCfg,
      catalogs,
    };
  }
}
