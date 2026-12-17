import { DEFAULT_SOURCE_NAMES, MODULE_ID, SERVER_PRESETS } from '../constants.mjs';

export function extractUserUsername(userOrUsername) {
  if (!userOrUsername) return '';
  if (typeof userOrUsername === 'string') return userOrUsername.trim();
  return String(userOrUsername.username || userOrUsername.name || '').trim();
}

export function decodeJwtUsername(token) {
  try {
    const raw = String(token || '').trim();
    const parts = raw.split('.');
    if (parts.length < 2) return '';
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const jsonStr =
      typeof globalThis.atob === 'function'
        ? globalThis.atob(padded)
        : typeof Buffer !== 'undefined'
          ? Buffer.from(padded, 'base64').toString('utf8')
          : '';
    if (!jsonStr) return '';
    const payload = JSON.parse(jsonStr);
    return extractUserUsername(payload);
  } catch {
    return '';
  }
}

export function isCampaignMaster(campaign, userOrUsername) {
  if (!campaign || typeof campaign !== 'object') return false;
  if (campaign.currentUserIsGm === false) return false;
  const gmLower = String(campaign.gmUsername || '').trim().toLowerCase();
  const userLower = extractUserUsername(userOrUsername).toLowerCase();
  if (!gmLower || !userLower) return false;
  return gmLower === userLower;
}

export function isCreatorOfResource(resource, userOrUsername) {
  const userLower = extractUserUsername(userOrUsername).toLowerCase();
  if (!resource || typeof resource !== 'object' || !userLower) return false;
  const candidates = [];
  for (const field of [resource.ownerUsername, resource.createdBy, resource.authorUsername]) {
    if (Array.isArray(field)) candidates.push(...field);
    else if (typeof field === 'string' && field.trim()) candidates.push(field);
  }
  return candidates.some((entry) => String(entry || '').trim().toLowerCase() === userLower);
}

export function sanitizeCampaignForPlayer(campaign) {
  if (!campaign || typeof campaign !== 'object') return campaign;
  const {
    planner: _planner,
    stories: _stories,
    chapters: _chapters,
    encounters: _encounters,
    gmTools: _gmTools,
    diary: _diary,
    factions: _factions,
    clocks: _clocks,
    gmNotes: _gmNotes,
    gmSecrets: _gmSecrets,
    secrets: _secrets,
    mapData: _mapData,
    ...rest
  } = campaign;
  if (rest.combat && typeof rest.combat === 'object') {
    const { deck: _deck, discard: _discard, ...pubCombat } = rest.combat;
    rest.combat = pubCombat;
  }
  rest.currentUserIsGm = false;
  return rest;
}

export class SwadeToolsAuthError extends Error {
  constructor(message = 'Sessão inválida ou expirada.') {
    super(message);
    this.name = 'SwadeToolsAuthError';
  }
}

export class SwadeToolsApiClient {
  #baseUrl;
  #token;
  #currentUser;
  #cache = new Map();

  constructor({ baseUrl = SERVER_PRESETS.prod, token = '', currentUser = null, fetchImpl = null } = {}) {
    this.#baseUrl = String(baseUrl || SERVER_PRESETS.prod).replace(/\/+$/, '');
    this.#token = token || '';
    this.#currentUser = currentUser && typeof currentUser === 'object' ? currentUser : null;
    this._fetch = fetchImpl || globalThis.fetch.bind(globalThis);
  }

  get baseUrl() {
    return this.#baseUrl;
  }

  get token() {
    return this.#token;
  }

  get isAuthenticated() {
    return Boolean(this.#token);
  }

  get currentUser() {
    return this.#currentUser;
  }

  setCurrentUser(user) {
    this.#currentUser = user && typeof user === 'object' ? user : null;
  }

  getCurrentUsername() {
    const direct = extractUserUsername(this.#currentUser);
    if (direct) return direct;
    const fromJwt = decodeJwtUsername(this.#token);
    if (fromJwt) return fromJwt;
    try {
      const fromSetting = globalThis.game?.settings?.get?.(MODULE_ID, 'authUser');
      return extractUserUsername(fromSetting);
    } catch {
      return '';
    }
  }

  setBaseUrl(url) {
    const normalized = String(url || SERVER_PRESETS.prod).replace(/\/+$/, '');
    if (normalized !== this.#baseUrl) {
      this.#baseUrl = normalized;
      this.clearCache();
    }
  }

  setToken(token) {
    this.#token = token || '';
    if (!this.#token) {
      this.#currentUser = null;
    }
    this.clearCache();
  }

  clearCache() {
    this.#cache.clear();
  }

  async _request(path, { method = 'GET', body = null, auth = true, cacheKey = null } = {}) {
    if (cacheKey && this.#cache.has(cacheKey)) {
      return this.#cache.get(cacheKey);
    }

    const headers = { Accept: 'application/json' };
    if (body !== null) headers['Content-Type'] = 'application/json';
    if (auth) {
      if (!this.#token) {
        throw new SwadeToolsAuthError('Autenticação obrigatória para acessar a API do SWADEtools.');
      }
      headers.Authorization = `Bearer ${this.#token}`;
    }

    const url = path.startsWith('http') ? path : `${this.#baseUrl}${path.startsWith('/') ? '' : '/'}${path}`;
    const response = await this._fetch(url, {
      method,
      headers,
      body: body !== null ? JSON.stringify(body) : undefined,
    });

    if (response.status === 401) {
      throw new SwadeToolsAuthError('Sessão expirada ou credenciais inválidas (HTTP 401).');
    }

    const contentType = response.headers?.get?.('content-type') || '';
    const payload = contentType.includes('application/json')
      ? await response.json()
      : await response.text();

    if (!response.ok) {
      const msg = typeof payload === 'object' && payload?.error
        ? payload.error
        : `Erro HTTP ${response.status} ao acessar ${path}`;
      throw new Error(msg);
    }

    if (cacheKey) {
      this.#cache.set(cacheKey, payload);
    }
    return payload;
  }

  async login(username, password, rememberMe = true) {
    const data = await this._request('/api/v1/auth/login', {
      method: 'POST',
      auth: false,
      body: { username, password, rememberMe },
    });
    if (!data?.token) {
      throw new Error('Resposta de login não retornou token JWT.');
    }
    this.setToken(data.token);
    this.setCurrentUser(data.user || { username });
    return data;
  }

  async verifySession() {
    if (!this.#token) throw new SwadeToolsAuthError();
    const user = await this._request('/api/v1/auth/me', { auth: true });
    if (user && typeof user === 'object') {
      this.setCurrentUser(user);
    }
    return user;
  }

  async getBuilderConfig(campaignId = null, setting = 'swade') {
    const qs = new URLSearchParams();
    if (campaignId) qs.set('campaignId', String(campaignId));
    if (setting) qs.set('setting', String(setting));
    const query = qs.toString();
    return this._request(`/api/v1/builder/config${query ? `?${query}` : ''}`, {
      auth: true,
    });
  }

  async validateBuilderCharacter(charData, { campaignId = null, setting = 'swade', compendiums = {} } = {}) {
    return this._request('/api/v1/builder/validate', {
      method: 'POST',
      auth: true,
      body: { charData, campaignId, setting, compendiums },
    });
  }

  async getSources() {
    const cacheKey = `${this.#baseUrl}::sources`;
    if (this.#cache.has(cacheKey)) return this.#cache.get(cacheKey);

    const [settingsRes, metaRes] = await Promise.allSettled([
      this._request('/api/v1/compendiums/settings', { auth: true }),
      this._request('/data/sources.json', { auth: false }),
    ]);

    const rawSettings = settingsRes.status === 'fulfilled' && Array.isArray(settingsRes.value)
      ? settingsRes.value
      : [];
    const metaList = metaRes.status === 'fulfilled' && Array.isArray(metaRes.value)
      ? metaRes.value
      : [];

    const metaMap = new Map(metaList.map((s) => [s.code, s]));
    const skipCodes = new Set([
      'definitions',
      'index',
      'icons-index',
      'achievements',
      'adventures',
      'adventure-crystal-heart',
      'characters',
      'equipment-compendium',
      'powers-compendium',
    ]);
    const shouldSkipCode = (code) =>
      !code || skipCodes.has(code) || code.startsWith('adventures-');

    const sources = [];
    const seen = new Set();

    for (const entry of metaList) {
      if (shouldSkipCode(entry?.code) || seen.has(entry.code)) continue;
      seen.add(entry.code);
      sources.push({
        code: entry.code,
        name: entry.name || DEFAULT_SOURCE_NAMES[entry.code] || entry.code,
        abbrev: entry.abbrev || entry.code.toUpperCase(),
        official: entry.official ?? true,
      });
    }

    for (const code of rawSettings) {
      if (shouldSkipCode(code) || seen.has(code)) continue;
      seen.add(code);
      const meta = metaMap.get(code);
      sources.push({
        code,
        name: meta?.name || DEFAULT_SOURCE_NAMES[code] || this._humanizeSlug(code),
        abbrev: meta?.abbrev || code.toUpperCase(),
        official: meta?.official ?? true,
      });
    }

    this.#cache.set(cacheKey, sources);
    return sources;
  }

  async getCompendium(type, setting) {
    const cacheKey = `${this.#baseUrl}::compendium::${type}::${setting}`;
    const data = await this._request(
      `/api/v1/compendiums/${encodeURIComponent(type)}/${encodeURIComponent(setting)}`,
      { auth: true, cacheKey }
    );
    return Array.isArray(data) ? data : [];
  }

  async getCampaignAvailableDecks(campaignId, { includeCards = false } = {}) {
    if (!campaignId) return [];
    const qs = includeCards ? '?includeCards=1' : '';
    const data = await this._request(
      `/api/v1/campaigns/${encodeURIComponent(campaignId)}/decks/available${qs}`,
      { auth: true }
    );
    return Array.isArray(data?.decks) ? data.decks : [];
  }

  async getMyActors() {
    const cacheKey = `${this.#baseUrl}::actors::me`;
    if (this.#cache.has(cacheKey)) return this.#cache.get(cacheKey);

    const [pcs, npcs, extras] = await Promise.all([
      this._request('/api/v1/actors/me', { auth: true }).catch(() => []),
      this._request('/api/v1/actors/me?type=npc', { auth: true }).catch(() => []),
      this._request('/api/v1/actors/me?type=extra', { auth: true }).catch(() => []),
    ]);

    const byId = new Map();
    const register = (list, roleTag) => {
      if (!Array.isArray(list)) return;
      for (const actor of list) {
        if (!actor?.id || byId.has(actor.id)) continue;
        byId.set(actor.id, { ...actor, _swadeRole: roleTag });
      }
    };

    register(pcs, 'character');
    register(npcs, 'npc');
    register(extras, 'extra');

    const result = Array.from(byId.values());
    this.#cache.set(cacheKey, result);
    return result;
  }

  async getActor(id, { scope = '' } = {}) {
    const qs = scope ? `?scope=${encodeURIComponent(scope)}` : '';
    return this._request(`/api/v1/actors/${encodeURIComponent(id)}${qs}`, { auth: true });
  }

  async updateActor(id, payload) {
    const result = await this._request(`/api/v1/actors/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: payload,
      auth: true,
    });
    this.invalidateActorCaches();
    return result;
  }

  async createActor(payload) {
    const result = await this._request('/api/v1/actors', {
      method: 'POST',
      body: payload,
      auth: true,
    });
    this.invalidateActorCaches();
    return result;
  }

  invalidateActorCaches() {
    for (const key of Array.from(this.#cache.keys())) {
      if (key.includes('::actors::') || key.includes('::campaign::')) {
        this.#cache.delete(key);
      }
    }
  }

  async getCatalogsForSources(sources = [], types = [], { includeHomebrew = true } = {}) {
    const cleanSources = Array.from(new Set((sources || []).filter(Boolean)));
    const cleanTypes = Array.from(new Set((types || []).filter(Boolean)));

    const jobs = [];
    const byType = Object.fromEntries(cleanTypes.map((type) => [type, []]));

    for (const source of cleanSources) {
      for (const type of cleanTypes) {
        jobs.push(
          this.getCompendium(type, source)
            .then((items) => ({ type, source, items }))
            .catch(() => ({ type, source, items: [] }))
        );
      }
    }

    const homebrewPromise = includeHomebrew
      ? this.getHomebrew().catch(() => [])
      : Promise.resolve([]);

    const [catalogResults, homebrew] = await Promise.all([
      Promise.all(jobs),
      homebrewPromise,
    ]);

    for (const res of catalogResults) {
      if (!Array.isArray(res.items) || !res.items.length) continue;
      for (const item of res.items) {
        if (!item || typeof item !== 'object') continue;
        byType[res.type].push(item.source ? item : { ...item, source: res.source });
      }
    }

    return {
      byType,
      homebrew: Array.isArray(homebrew) ? homebrew : [],
    };
  }

  async getCampaigns({ gmOnly = false } = {}) {
    const username = this.getCurrentUsername();
    const cacheKey = `${this.#baseUrl}::campaigns::${username.toLowerCase()}`;
    const data = await this._request('/api/v1/campaigns', { auth: true, cacheKey });
    const list = Array.isArray(data) ? data : [];
    const safeList = list.map((c) => (isCampaignMaster(c, username) ? c : sanitizeCampaignForPlayer(c)));
    if (gmOnly) {
      return safeList.filter((c) => isCampaignMaster(c, username));
    }
    return safeList;
  }

  async _resolveCampaignMasterState(campaignId, campaignHint = null, explicitIsGm = null) {
    if (typeof explicitIsGm === 'boolean') {
      return { isGm: explicitIsGm, campaign: campaignHint };
    }
    const username = this.getCurrentUsername();
    if (campaignHint && typeof campaignHint === 'object' && (campaignHint.gmUsername || campaignHint.currentUserIsGm !== undefined)) {
      return { isGm: isCampaignMaster(campaignHint, username), campaign: campaignHint };
    }
    const list = await this.getCampaigns().catch(() => []);
    const found = list.find((c) => String(c.id) === String(campaignId)) || campaignHint || null;
    return { isGm: isCampaignMaster(found, username), campaign: found };
  }

  async getCampaignDetail(id) {
    const username = this.getCurrentUsername();
    const cacheKey = `${this.#baseUrl}::campaignDetail::${id}::${username.toLowerCase()}`;
    const detail = await this._request(`/api/v1/campaigns/${encodeURIComponent(id)}`, { auth: true, cacheKey });
    if (detail && !isCampaignMaster(detail, username)) {
      return sanitizeCampaignForPlayer(detail);
    }
    return detail;
  }

  async getCampaignStories(campaignId, { isGm = null, campaign = null } = {}) {
    const role = await this._resolveCampaignMasterState(campaignId, campaign, isGm);
    if (!role.isGm) return [];
    const username = this.getCurrentUsername();
    const cacheKey = `${this.#baseUrl}::campaignStories::${campaignId}::${username.toLowerCase()}`;
    const data = await this._request(`/api/v1/campaigns/${encodeURIComponent(campaignId)}/stories`, {
      auth: true,
      cacheKey,
    }).catch(() => []);
    return Array.isArray(data) ? data : [];
  }

  async getCampaignGmTools(campaignId, { isGm = null, campaign = null } = {}) {
    const role = await this._resolveCampaignMasterState(campaignId, campaign, isGm);
    if (!role.isGm) return { clocks: [], diary: '', factions: [] };
    const username = this.getCurrentUsername();
    const cacheKey = `${this.#baseUrl}::campaignGmTools::${campaignId}::${username.toLowerCase()}`;
    const data = await this._request(`/api/v1/campaigns/${encodeURIComponent(campaignId)}/gm-tools`, {
      auth: true,
      cacheKey,
    }).catch(() => ({ clocks: [], diary: '', factions: [] }));
    return data && typeof data === 'object' ? data : { clocks: [], diary: '', factions: [] };
  }

  async getCampaignBundle(campaignId) {
    const [detail, list] = await Promise.all([
      this.getCampaignDetail(campaignId).catch(() => null),
      this.getCampaigns().catch(() => []),
    ]);
    const listMatch = list.find((c) => String(c.id) === String(campaignId)) || null;
    const rawCampaign = detail || listMatch || null;
    const username = this.getCurrentUsername();
    const isGm = isCampaignMaster(rawCampaign, username);
    const campaign = isGm ? rawCampaign : sanitizeCampaignForPlayer(rawCampaign);

    if (!isGm) {
      const contents = await this.getCampaignContents(campaignId, { isGm: false, campaign });
      return {
        campaign,
        actors: contents.actors || [],
        items: contents.items || [],
        stories: [],
        gmTools: { clocks: [], diary: '', factions: [] },
        isGm: false,
      };
    }

    const [contents, stories, gmTools] = await Promise.all([
      this.getCampaignContents(campaignId, { isGm: true, campaign }),
      this.getCampaignStories(campaignId, { isGm: true, campaign }),
      this.getCampaignGmTools(campaignId, { isGm: true, campaign }),
    ]);
    return {
      campaign,
      actors: contents.actors || [],
      items: contents.items || [],
      stories,
      gmTools,
      isGm: true,
    };
  }

  async updateCampaign(id, payload) {
    const result = await this._request(`/api/v1/campaigns/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: payload,
      auth: true,
    });
    for (const key of Array.from(this.#cache.keys())) {
      if (
        key.includes('::campaigns') ||
        key.includes(`::campaign::${id}`) ||
        key.includes(`::campaignDetail::${id}`)
      ) {
        this.#cache.delete(key);
      }
    }
    return result;
  }

  async getCampaignContents(campaignId, { isGm = null, campaign = null } = {}) {
    const role = await this._resolveCampaignMasterState(campaignId, campaign, isGm);
    const username = this.getCurrentUsername();
    const roleKey = role.isGm ? 'gm' : `player::${username.toLowerCase()}`;
    const cacheKey = `${this.#baseUrl}::campaign::${campaignId}::${roleKey}`;
    if (this.#cache.has(cacheKey)) return this.#cache.get(cacheKey);

    const scopeQs = role.isGm ? '' : '?scope=creator';
    const [actors, items] = await Promise.all([
      this._request(`/api/v1/actors/campaign/${encodeURIComponent(campaignId)}${scopeQs}`, { auth: true }).catch(
        () => []
      ),
      role.isGm
        ? this._request(`/api/v1/items/campaign/${encodeURIComponent(campaignId)}`, { auth: true }).catch(() => [])
        : this._request(`/api/v1/items/campaign/${encodeURIComponent(campaignId)}${scopeQs}`, { auth: true }).catch(
            () => []
          ),
    ]);

    const rawActors = Array.isArray(actors) ? actors : [];
    const rawItems = Array.isArray(items) ? items : [];
    const result = role.isGm
      ? { actors: rawActors, items: rawItems }
      : {
          actors: rawActors.filter((a) => isCreatorOfResource(a, username)),
          items: rawItems.filter((i) => isCreatorOfResource(i, username)),
        };

    this.#cache.set(cacheKey, result);
    return result;
  }

  async getHomebrew() {
    const cacheKey = `${this.#baseUrl}::homebrew`;
    const data = await this._request('/api/v1/custom-content', { auth: true, cacheKey });
    return Array.isArray(data) ? data : [];
  }

  _humanizeSlug(slug) {
    return String(slug || '')
      .split('-')
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ');
  }
}
