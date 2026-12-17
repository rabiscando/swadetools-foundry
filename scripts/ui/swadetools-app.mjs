import { isCampaignMaster, isCreatorOfResource, SwadeToolsAuthError } from '../api/swadetools-client.mjs';
import { COMPENDIUM_TYPES, MODULE_ID, SERVER_PRESETS } from '../constants.mjs';
import { ItemHydrator } from '../converters/item-hydrator.mjs';
import { bindImageFallbackListener, isLocalSwadeToolsUrl, resolveAuthorCredit, resolveImageUrl, stripHtml } from '../converters/utils.mjs';
import { resolveCategoryFallbackIcon, resolveLocalCategoryIcon } from '../fx/icon-resolver.mjs';
import { extractPlannerTree } from '../converters/world-converter.mjs';
import { CampaignBundleImporter, launchEncounterOnTable } from '../importers/campaign-bundle-importer.mjs';
import { convertRawDocument, DocumentImporter } from '../importers/document-importer.mjs';
import { getActiveBaseUrl } from '../settings.mjs';

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class SwadeToolsApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: 'swadetools-importer-app',
    classes: ['swadetools-app'],
    tag: 'div',
    window: {
      title: 'RPGnautas - SWADETools — Importador SWADE v6+',
      icon: 'fa-solid fa-cloud-arrow-down',
      resizable: true,
    },
    position: {
      width: 1100,
      height: 740,
    },
    actions: {
      switchTab: SwadeToolsApp.#onSwitchTab,
      selectSource: SwadeToolsApp.#onSelectSource,
      selectType: SwadeToolsApp.#onSelectType,
      selectCampaign: SwadeToolsApp.#onSelectCampaign,
      setSubFilter: SwadeToolsApp.#onSetSubFilter,
      toggleSelectItem: SwadeToolsApp.#onToggleSelectItem,
      selectAllVisible: SwadeToolsApp.#onSelectAllVisible,
      clearActiveTypeSelection: SwadeToolsApp.#onClearActiveTypeSelection,
      clearQueue: SwadeToolsApp.#onClearQueue,
      previewItem: SwadeToolsApp.#onPreviewItem,
      importSingle: SwadeToolsApp.#onImportSingle,
      importSelected: SwadeToolsApp.#onImportSelected,
      logout: SwadeToolsApp.#onLogout,
      refreshData: SwadeToolsApp.#onRefreshData,
      testConnection: SwadeToolsApp.#onTestConnection,
      reconnectSync: SwadeToolsApp.#onReconnectSync,
      reconcileSync: SwadeToolsApp.#onReconcileSync,
      pullCampaignRules: SwadeToolsApp.#onPullCampaignRules,
      importFullCampaign: SwadeToolsApp.#onImportFullCampaign,
      launchEncounter: SwadeToolsApp.#onLaunchEncounter,
      saveWorldRules: SwadeToolsApp.#onSaveWorldRules,
      openCharacterBuilder: SwadeToolsApp.#onOpenCharacterBuilder,
    },
  };

  static PARTS = {
    shell: {
      template: `modules/${MODULE_ID}/templates/app-shell.hbs`,
    },
  };

  #client;
  #sync;
  #rulesBridge;
  #unsubSync = null;
  #scrollMemory = { sources: 0, items: 0 };
  #state = {
    activeTab: 'compendiums',
    loading: false,
    errorMsg: '',
    statusMsg: '',
    sources: [],
    selectedSource: 'swade',
    selectedType: 'equipment',
    items: [],
    existingSet: new Set(),
    subFilter: 'all',
    searchQuery: '',
    sourceSearchQuery: '',
    campaigns: [],
    campaignBundles: new Map(),
    selectedCampaignId: '',
    campaignSection: 'actors', // 'actors' | 'items' | 'chapters' | 'encounters' | 'world'
    actorFilter: 'all', // 'all' | 'character' | 'npc' | 'extra'
    homebrewFilter: 'all',
    selectedQueue: new Map(), // uniqueKey -> { key, category, sourceLabel, categoryLabel, raw }
    previewEntry: null,
    destination: 'world',
    compendiumId: '__auto__',
    conflictPolicy: 'update',
    progress: null, // { index, total, currentName }
  };

  constructor({ client, sync = null, rulesBridge = null, ...options } = {}) {
    super(options);
    this.#client = client;
    this.#sync = sync || globalThis.game?.swadetoolsApi?.sync || null;
    this.#rulesBridge = rulesBridge || globalThis.game?.swadetoolsApi?.rules || null;
    this.#state.destination = game.settings.get(MODULE_ID, 'defaultDestination') || 'world';
    this.#state.conflictPolicy = game.settings.get(MODULE_ID, 'conflictPolicy') || 'update';
  }

  _getSyncInstance() {
    if (!this.#sync) this.#sync = globalThis.game?.swadetoolsApi?.sync || null;
    return this.#sync;
  }

  _getRulesBridge() {
    if (!this.#rulesBridge) this.#rulesBridge = globalThis.game?.swadetoolsApi?.rules || null;
    return this.#rulesBridge;
  }

  _getCurrentUsername() {
    const fromClient = this.#client?.getCurrentUsername?.();
    if (fromClient) return fromClient;
    try {
      const authUser = game.settings.get(MODULE_ID, 'authUser');
      return String(authUser?.username || authUser?.name || '').trim();
    } catch {
      return '';
    }
  }

  _isCampaignMaster(campaign) {
    return isCampaignMaster(campaign, this._getCurrentUsername());
  }

  _findCampaignById(campaignId) {
    if (!campaignId) return null;
    return this.#state.campaigns.find((c) => String(c.id) === String(campaignId)) || null;
  }

  _formatSyncMeta(statusObj) {
    const labelMap = {
      connected: game.i18n?.localize('SWADETOOLS_API.Sync.StatusConnected') || 'Sync ao vivo',
      connecting: game.i18n?.localize('SWADETOOLS_API.Sync.StatusConnecting') || 'Conectando sync...',
      disconnected: game.i18n?.localize('SWADETOOLS_API.Sync.StatusDisconnected') || 'Sync offline',
      disabled: game.i18n?.localize('SWADETOOLS_API.Sync.StatusDisabled') || 'Sync desativado',
      error: game.i18n?.localize('SWADETOOLS_API.Sync.StatusError') || 'Erro no sync',
    };
    const label = labelMap[statusObj?.status] || labelMap.disconnected;
    const titleParts = [`${label} — ${statusObj?.linkedCount || 0} ficha(s)`];
    if (statusObj?.lastSyncAt) titleParts.push(`Último: ${statusObj.lastSyncAt}`);
    if (statusObj?.lastError) titleParts.push(`Erro: ${statusObj.lastError}`);
    return { label, title: titleParts.join(' | ') };
  }

  _updateSyncBadgeDom(statusObj) {
    const root = this.element;
    if (!root) return;
    const pill = root.querySelector('.st-sync-pill');
    const txt = root.querySelector('.st-sync-pill-text');
    if (!pill || !txt) return;
    const { label, title } = this._formatSyncMeta(statusObj);
    pill.className = `st-sync-pill st-sync-${statusObj.status}`;
    pill.title = title;
    txt.textContent = `${label} (${statusObj.linkedCount || 0})`;
  }

  async close(options = {}) {
    this.#unsubSync?.();
    this.#unsubSync = null;
    return super.close(options);
  }

  _entryKey(raw, category, sourceCode = '') {
    const id = String(raw?.id || raw?._id || raw?.name || Math.random());
    return `${category}::${sourceCode || raw?.source || 'custom'}::${id}`;
  }

  _getCurrentSourceLabel() {
    const src = this.#state.sources.find((s) => s.code === this.#state.selectedSource);
    return src?.name || this.#state.selectedSource || 'SWADEtools';
  }

  _getCurrentCategoryLabel(cat = this.#state.selectedType) {
    const t = COMPENDIUM_TYPES.find((c) => c.key === cat);
    if (t) return t.fallbackLabel;
    if (cat === 'characters') return 'Personagens & NPCs';
    if (cat === 'campaignItems') return 'Itens da Campanha';
    if (cat === 'homebrew') return 'Homebrew';
    return cat;
  }

  async _ensureInitialData() {
    if (!this.#client.isAuthenticated) return;
    if (this.#state.sources.length === 0) {
      await this._loadSourcesAndCurrentType();
    }
  }

  async _loadSourcesAndCurrentType() {
    this.#state.loading = true;
    this.#state.errorMsg = '';
    try {
      await this.#client.verifySession();
      this.#state.sources = await this.#client.getSources();
      if (!this.#state.sources.some((s) => s.code === this.#state.selectedSource) && this.#state.sources.length > 0) {
        this.#state.selectedSource = this.#state.sources[0].code;
      }
      await this._loadActiveTabData();
    } catch (err) {
      this._handleApiError(err);
    } finally {
      this.#state.loading = false;
    }
  }

  async _loadActiveTabData() {
    this.#state.loading = true;
    this.#state.errorMsg = '';
    try {
      const tab = this.#state.activeTab;
      if (tab === 'compendiums') {
        const rawList = await this.#client.getCompendium(this.#state.selectedType, this.#state.selectedSource);
        await this._setDisplayItems(rawList, this.#state.selectedType, this._getCurrentSourceLabel());
      } else if (tab === 'actors') {
        const rawActors = await this.#client.getMyActors();
        await this._setDisplayItems(rawActors, 'characters', 'Minha Conta');
      } else if (tab === 'campaigns') {
        this.#state.campaigns = await this.#client.getCampaigns();
        if (!this.#state.selectedCampaignId && this.#state.campaigns.length > 0) {
          this.#state.selectedCampaignId = this.#state.campaigns[0].id;
        }
        if (this.#state.selectedCampaignId) {
          const campId = this.#state.selectedCampaignId;
          const camp = this.#state.campaigns.find((c) => c.id === campId) || {};
          const bundle = await this.#client.getCampaignBundle(campId);
          this.#state.campaignBundles.set(campId, bundle);
          const campaign = bundle.campaign || camp;
          const isCampGm = Boolean(bundle?.isGm && this._isCampaignMaster(campaign));

          if (!isCampGm) {
            this.#state.campaignSection = 'actors';
            const username = this._getCurrentUsername();
            const ownActors = (bundle.actors || []).filter((a) => isCreatorOfResource(a, username));
            const ownItems = (bundle.items || [])
              .filter((i) => isCreatorOfResource(i, username))
              .map((i) => ({ ...i, _categoryOverride: 'campaignItems' }));
            await this._setDisplayItems(
              [...ownActors, ...ownItems],
              'characters',
              campaign.name || 'Campanha'
            );
          } else {
            const plannerTree = extractPlannerTree(campaign, bundle.stories, { baseUrl: this.#client.baseUrl });
            const sec = this.#state.campaignSection;

            if (sec === 'items') {
              await this._setDisplayItems(bundle.items, 'campaignItems', campaign.name || 'Campanha');
            } else if (sec === 'chapters') {
              const chapterList = plannerTree.chapters.map((ch) => ({
                ...ch,
                id: `chapter_${campId}_${ch.id}`,
                _campaign: campaign,
                subCategory: `${ch.arcName} (${(ch.sessions || []).length} sessões)`,
              }));
              await this._setDisplayItems(chapterList, 'campaignChapters', campaign.name || 'Campanha');
            } else if (sec === 'encounters') {
              const encList = plannerTree.encounters.map((enc) => ({
                ...enc,
                id: `encounter_${campId}_${enc.id}`,
                _campaign: campaign,
                subCategory: `${enc.chapterName} > ${enc.sessionName} (${(enc.monsters || []).length} tipos)`,
              }));
              await this._setDisplayItems(encList, 'campaignEncounters', campaign.name || 'Campanha');
            } else if (sec === 'world') {
              const worldEntries = [
                {
                  id: `overview_${campId}`,
                  name: `${campaign.name || 'Campanha'} — Visão Geral & GM Tools`,
                  description: campaign.description || bundle.gmTools?.diary || 'Sinopse, Diário do Mestre, Facções e Relógios.',
                  subCategory: `Diário, ${(bundle.gmTools?.factions || []).length} facções, ${(bundle.gmTools?.clocks || []).length} relógios`,
                  img: 'icons/svg/book.svg',
                  _campaign: campaign,
                  _gmTools: bundle.gmTools,
                  _categoryOverride: 'campaignOverview',
                },
              ];
              if (campaign.mapData?.imageUrl) {
                worldEntries.push({
                  id: `world_map_${campId}`,
                  name: `Mapa: ${campaign.name || 'Mundo'}`,
                  description: `Mapa interativo (${campaign.mapData.width || 1920}x${campaign.mapData.height || 1080}) com ${(campaign.mapData.markers || []).length} marcadores (pins).`,
                  subCategory: `${(campaign.mapData.markers || []).length} marcadores`,
                  img: campaign.mapData.imageUrl,
                  _campaign: campaign,
                  _categoryOverride: 'campaignMapScene',
                });
              }
              if (plannerTree.audioTracks.length) {
                worldEntries.push({
                  id: `playlist_${campId}`,
                  name: `Trilhas Sonoras (${campaign.name || 'Campanha'})`,
                  description: `${plannerTree.audioTracks.length} faixa(s) de áudio das sessões.`,
                  subCategory: `${plannerTree.audioTracks.length} faixas`,
                  img: 'icons/svg/sound.svg',
                  _campaign: campaign,
                  _plannerTree: plannerTree,
                  _categoryOverride: 'campaignPlaylist',
                });
              }
              await this._setDisplayItems(worldEntries, 'campaignOverview', campaign.name || 'Campanha');
            } else {
              await this._setDisplayItems(bundle.actors, 'characters', campaign.name || 'Campanha');
            }
          }
        } else {
          this.#state.items = [];
        }
      } else if (tab === 'homebrew') {
        const rawHb = await this.#client.getHomebrew();
        await this._setDisplayItems(rawHb, 'homebrew', 'Homebrew');
      }
    } catch (err) {
      this._handleApiError(err);
    } finally {
      this.#state.loading = false;
    }
  }

  async _setDisplayItems(rawList, category, sourceLabel) {
    const baseUrl = this.#client.baseUrl;
    const categoryLabel = this._getCurrentCategoryLabel(category);
    const sourceCode = this.#state.activeTab === 'compendiums' ? this.#state.selectedSource : sourceLabel;

    this.#state.existingSet = await DocumentImporter.findExistingIdsInWorld(rawList, category, {
      destination: this.#state.destination,
      compendiumId: this.#state.compendiumId,
    });

    this.#state.items = (rawList || []).map((raw) => {
      const effectiveCat = raw?._categoryOverride || category;
      const key = this._entryKey(raw, effectiveCat, sourceCode);
      const sid = String(raw.id || raw._id || '');
      const exists =
        (sid && this.#state.existingSet.has(`id:${sid}`)) ||
        (raw.name && this.#state.existingSet.has(`name:${raw.name.toLowerCase()}`));

      const fallbackImg = resolveCategoryFallbackIcon(raw, effectiveCat, { baseUrl });
      const secondaryFallback = resolveLocalCategoryIcon(raw, effectiveCat);
      const explicitThumb = raw.img || raw.avatar || raw.tokenImg || raw.backImg;
      const thumbImg = explicitThumb ? resolveImageUrl(explicitThumb, baseUrl, fallbackImg) : fallbackImg;

      return {
        key,
        category: effectiveCat,
        sourceCode,
        sourceLabel: stripHtml(raw.sourceName || sourceLabel),
        categoryLabel,
        name: raw.name || 'Sem Nome',
        subCategory: raw.subCategory || raw.category || raw.rank || raw._swadeRole || raw.type || '',
        thumbImg,
        fallbackImg,
        secondaryFallback,
        exists,
        raw,
      };
    });

    if (this.#state.items.length > 0 && !this.#state.previewEntry) {
      this.#state.previewEntry = this.#state.items[0];
    }
  }

  _handleApiError(err) {
    if (err instanceof SwadeToolsAuthError) {
      this.#client.setToken('');
      game.settings.set(MODULE_ID, 'authToken', '');
      game.settings.set(MODULE_ID, 'authUser', null);
      this.#state.errorMsg = err.message;
    } else {
      console.error('SwadeTools | API Error:', err);
      this.#state.errorMsg = err.message || 'Erro de comunicação com a API SWADEtools.';
    }
  }

  _getFilteredItems() {
    const q = this.#state.searchQuery.trim().toLowerCase();
    const sub = this.#state.subFilter;
    const tab = this.#state.activeTab;

    return this.#state.items.filter((item) => {
      if (tab === 'actors' && this.#state.actorFilter !== 'all') {
        const role = item.raw._swadeRole || (item.raw.isNpc ? 'npc' : 'character');
        if (role !== this.#state.actorFilter) return false;
      }
      if (tab === 'homebrew' && this.#state.homebrewFilter !== 'all') {
        const t = String(item.raw.type || '').toLowerCase();
        if (t !== this.#state.homebrewFilter) return false;
      }
      if (tab === 'compendiums' && sub !== 'all') {
        if (String(item.subCategory || '').toLowerCase() !== sub.toLowerCase()) return false;
      }
      if (q) {
        const hay = `${item.name} ${item.subCategory} ${stripHtml(item.raw.description || item.raw.biography || '')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  _buildPreviewContext() {
    const entry = this.#state.previewEntry;
    if (!entry) return null;
    const raw = entry.raw || {};
    const converted = convertRawDocument(raw, entry.category, { baseUrl: this.#client.baseUrl });
    const sys = converted.system || {};
    const props = [];

    if (converted.type === 'weapon') {
      if (sys.damage) props.push({ label: 'Dano', value: sys.damage });
      if (sys.ap) props.push({ label: 'PA', value: sys.ap });
      if (sys.range) props.push({ label: 'Alcance', value: sys.range });
      if (sys.rof) props.push({ label: 'CdT', value: sys.rof });
      if (sys.shots) props.push({ label: 'Tiros', value: sys.shots });
      if (sys.minStr) props.push({ label: 'Força Mín.', value: sys.minStr });
    } else if (converted.type === 'armor') {
      props.push({ label: 'Armadura', value: `+${sys.armor || 0}` });
      if (sys.minStr) props.push({ label: 'Força Mín.', value: sys.minStr });
    } else if (converted.type === 'shield') {
      props.push({ label: 'Aparar', value: `+${sys.parry || 0}` });
      props.push({ label: 'Cobertura', value: `${sys.cover || 0}` });
    } else if (converted.type === 'power') {
      if (sys.rank) props.push({ label: 'Estágio', value: sys.rank });
      props.push({ label: 'PP', value: sys.pp ?? 0 });
      if (sys.range) props.push({ label: 'Alcance', value: sys.range });
      if (sys.duration) props.push({ label: 'Duração', value: sys.duration });
      if (sys.trapping) props.push({ label: 'Manifestação', value: sys.trapping });
    } else if (converted.type === 'edge') {
      if (sys.category) props.push({ label: 'Categoria', value: sys.category });
      if (raw.requirements) props.push({ label: 'Requisitos', value: raw.requirements });
    } else if (converted.type === 'hindrance') {
      props.push({ label: 'Gravidade', value: sys.major ? 'Maior' : 'Menor' });
    } else if (converted.type === 'vehicle') {
      props.push({ label: 'Tamanho', value: sys.size });
      props.push({ label: 'Manobrabilidade', value: sys.handling });
      props.push({ label: 'Vel. Máxima', value: `${sys.topspeed?.value ?? 0} ${sys.topspeed?.unit || ''}`.trim() });
      props.push({ label: 'Resistência', value: `${sys.toughness?.total ?? 0} (${sys.toughness?.armor ?? 0})` });
      props.push({ label: 'Tripulação', value: `${sys.crew?.required?.max ?? 1}+${sys.crew?.optional?.max ?? 0}` });
    } else if (converted.type === 'character' || converted.type === 'npc') {
      props.push({ label: 'Tipo', value: converted.type === 'character' ? 'Personagem (PJ)' : sys.wildcard ? 'NPC (Carta Selvagem)' : 'Extra' });
      props.push({ label: 'Movimentação', value: sys.pace?.ground ?? 6 });
      props.push({ label: 'Aparar / Resist.', value: `${sys.stats?.parry?.value ?? 2} / ${sys.stats?.toughness?.value ?? 4}` });
      props.push({ label: 'Itens embutidos', value: converted.items?.length ?? 0 });
    } else if (converted.type === 'skill') {
      props.push({ label: 'Atributo', value: sys.attribute || '—' });
      props.push({ label: 'Dado', value: `d${sys.die?.sides ?? 4}${sys.die?.modifier ? (sys.die.modifier > 0 ? `+${sys.die.modifier}` : sys.die.modifier) : ''}` });
    } else if (entry.category === 'campaignMapScene') {
      props.push({ label: 'Destino no Foundry', value: 'Cenas (Scenes)' });
      props.push({ label: 'Dimensões', value: `${converted.width} x ${converted.height}px` });
      props.push({ label: 'Marcadores (Pins)', value: `${converted.notes?.length || 0}` });
    } else if (entry.category === 'campaignPlaylist') {
      props.push({ label: 'Destino no Foundry', value: 'Listas de Reprodução' });
      props.push({ label: 'Faixas de Áudio', value: `${converted.sounds?.length || 0}` });
    }

    const authorCredit = resolveAuthorCredit(raw);
    if (authorCredit) {
      props.push({ label: 'Autor', value: authorCredit });
    }
    if (converted.effects?.length) {
      props.push({ label: 'Efeitos / Modif.', value: `${converted.effects.length}` });
    }

    const descriptionHtml =
      sys.description ||
      sys.details?.biography?.value ||
      converted.description ||
      (converted.pages?.length
        ? converted.pages.map((p) => `<h4>${p.name}</h4>${p.text?.content || ''}`).join('<hr/>')
        : '') ||
      (converted.notes?.length ? `${converted.notes.length} marcador(es) no mapa` : '') ||
      (converted.sounds?.length ? `${converted.sounds.length} faixa(s) de áudio` : '') ||
      (converted.results?.length ? `${converted.results.length} resultado(s) na tabela (${converted.formula})` : '') ||
      (converted.cards?.length ? `${converted.cards.length} carta(s) no baralho` : '');

    const fallbackImg = resolveCategoryFallbackIcon(raw, entry.category, { baseUrl: this.#client.baseUrl });
    const secondaryFallback = resolveLocalCategoryIcon(raw, entry.category);

    return {
      key: entry.key,
      name: converted.name || raw.name || 'Documento',
      img: resolveImageUrl(converted.img || raw.img, this.#client.baseUrl, fallbackImg),
      fallbackImg,
      secondaryFallback,
      foundryType: converted.type || entry.category,
      sourceLabel: entry.sourceLabel,
      props,
      descriptionHtml,
      isEncounter: entry.category === 'campaignEncounters',
      isEditableActor: entry.category === 'characters' && Boolean(raw?.id || raw?._id),
      remoteActorId: entry.category === 'characters' ? String(raw?.id || raw?._id || '') : '',
      actorCampaignId: entry.category === 'characters' ? String(raw?.campaignId || '') : '',
      inQueue: this.#state.selectedQueue.has(entry.key),
    };
  }

  async _prepareContext(_options) {
    if (this.#client.isAuthenticated && this.#state.sources.length === 0 && !this.#state.loading) {
      await this._ensureInitialData();
    }

    const preset = game.settings.get(MODULE_ID, 'serverPreset') || 'prod';
    const customBaseUrl = game.settings.get(MODULE_ID, 'customBaseUrl') || SERVER_PRESETS.prod;
    const authUser = game.settings.get(MODULE_ID, 'authUser');

    if (!this.#client.isAuthenticated) {
      return {
        isAuthenticated: false,
        serverPreset: preset,
        isServerProd: preset === 'prod',
        isServerLocal: preset === 'local',
        isServerCustom: preset === 'custom',
        customBaseUrl,
        errorMsg: this.#state.errorMsg,
        statusMsg: this.#state.statusMsg,
        baseUrl: this.#client.baseUrl,
      };
    }

    const sourceQ = this.#state.sourceSearchQuery.trim().toLowerCase();
    const sources = this.#state.sources
      .filter((s) => !sourceQ || s.name.toLowerCase().includes(sourceQ) || s.code.toLowerCase().includes(sourceQ))
      .map((s) => ({
        ...s,
        active: s.code === this.#state.selectedSource,
      }));

    const types = COMPENDIUM_TYPES.map((t) => ({
      ...t,
      active: t.key === this.#state.selectedType,
    }));

    const subCategories = Array.from(
      new Set(this.#state.items.map((i) => String(i.subCategory || '').trim()).filter(Boolean))
    )
      .sort((a, b) => a.localeCompare(b))
      .map((name) => ({
        name,
        selected: name === this.#state.subFilter,
      }));

    const filteredItems = this._getFilteredItems().map((item) => ({
      ...item,
      selected: this.#state.selectedQueue.has(item.key),
      activePreview: this.#state.previewEntry?.key === item.key,
    }));

    const worldCompendiums = Array.from(game.packs.values())
      .filter((p) => !p.locked)
      .map((p) => ({
        collection: p.collection,
        label: `${p.metadata.label} (${p.documentName})`,
        selected: p.collection === this.#state.compendiumId,
      }));

    const campaigns = this.#state.campaigns.map((c) => ({
      ...c,
      isGm: this._isCampaignMaster(c),
      active: c.id === this.#state.selectedCampaignId,
    }));
    const selectedCampaign = campaigns.find((c) => c.active) || null;
    const selectedCampaignIsGm = Boolean(selectedCampaign?.isGm);

    const homebrewTypes = Array.from(
      new Set(this.#state.items.map((i) => String(i.raw?.type || '').toLowerCase()).filter(Boolean))
    ).map((name) => ({
      name,
      active: name === this.#state.homebrewFilter,
    }));

    const isCompendiumsTab = this.#state.activeTab === 'compendiums';
    const isCampaignsTab = this.#state.activeTab === 'campaigns';

    const syncObj = this._getSyncInstance();
    const syncStatus = syncObj
      ? syncObj.getStatus()
      : { status: 'disconnected', linkedCount: 0, lastSyncAt: null, lastError: null, campaignsJoined: 0, connected: false };
    const syncMeta = this._formatSyncMeta(syncStatus);
    const enableRealtimeSync = game.settings.get(MODULE_ID, 'enableRealtimeSync') !== false;
    const rulesBridge = this._getRulesBridge();
    const worldRules = rulesBridge
      ? rulesBridge.getWorldRulesState()
      : {
          linkedCampaignId: '',
          sfcConflictActive: false,
          isMultiCurrency: false,
          currencyMode: 'single',
          usePhysicalCoins: true,
          activeCurrencies: [],
          houseRules: {
            comfortableContainer: false,
            bankingSystem: false,
            ammoDie: false,
            allowBackgroundEdgesOnAdvance: false,
            physicalCurrencyItems: true,
            sanitySystem: false,
            wealthSystem: false,
          },
          swadeRules: {},
        };
    const masterCampaigns = this.#state.campaigns.filter((c) => this._isCampaignMaster(c));
    const linkableCampaigns = masterCampaigns.map((c) => ({
      ...c,
      selected: String(c.id) === String(worldRules.linkedCampaignId || ''),
    }));
    const canPullLinkedCampaign = linkableCampaigns.some((c) => c.selected);

    return {
      isAuthenticated: true,
      activeTab: this.#state.activeTab,
      isCompendiumsTab,
      isActorsTab: this.#state.activeTab === 'actors',
      isCampaignsTab,
      isHomebrewTab: this.#state.activeTab === 'homebrew',
      isSettingsTab: this.#state.activeTab === 'settings',
      isTwoColLayout: !isCompendiumsTab && !isCampaignsTab,
      loading: this.#state.loading,
      errorMsg: this.#state.errorMsg,
      statusMsg: this.#state.statusMsg,
      authUsername: authUser?.displayName || authUser?.username || 'Usuário',
      baseUrl: this.#client.baseUrl,
      syncStatus,
      syncStatusLabel: syncMeta.label,
      syncStatusTitle: syncMeta.title,
      enableRealtimeSync,
      worldRules,
      linkableCampaigns,
      canPullLinkedCampaign,
      selectedCampaignId: this.#state.selectedCampaignId,
      selectedCampaignIsGm,
      serverPreset: preset,
      isServerProd: preset === 'prod',
      isServerLocal: preset === 'local',
      isServerCustom: preset === 'custom',
      customBaseUrl,
      sources,
      sourceSearchQuery: this.#state.sourceSearchQuery,
      types,
      subCategories,
      isSubFilterAll: this.#state.subFilter === 'all',
      searchQuery: this.#state.searchQuery,
      items: filteredItems,
      campaigns,
      isCampActors: this.#state.campaignSection === 'actors',
      isCampItems: this.#state.campaignSection === 'items',
      isCampChapters: this.#state.campaignSection === 'chapters',
      isCampEncounters: this.#state.campaignSection === 'encounters',
      isCampWorld: this.#state.campaignSection === 'world',
      isActorAll: this.#state.actorFilter === 'all',
      isActorChar: this.#state.actorFilter === 'character',
      isActorNpc: this.#state.actorFilter === 'npc',
      isActorExtra: this.#state.actorFilter === 'extra',
      homebrewTypes,
      isHomebrewAll: this.#state.homebrewFilter === 'all',
      preview: this._buildPreviewContext(),
      queueCount: this.#state.selectedQueue.size,
      isDestWorld: this.#state.destination === 'world',
      isDestCompendium: this.#state.destination === 'compendium',
      worldCompendiums,
      isAutoCompendium: this.#state.compendiumId === '__auto__',
      isPolicyUpdate: this.#state.conflictPolicy === 'update',
      isPolicySkip: this.#state.conflictPolicy === 'skip',
      isPolicyDuplicate: this.#state.conflictPolicy === 'duplicate',
      progress: this.#state.progress,
    };
  }

  async _preRender(context, options) {
    await super._preRender(context, options);
    const root = this.element;
    if (root) {
      const srcList = root.querySelector('.st-source-list');
      const itemList = root.querySelector('.st-item-list');
      this.#scrollMemory.sources = srcList ? srcList.scrollTop : 0;
      this.#scrollMemory.items = itemList ? itemList.scrollTop : 0;
    }
  }

  _onRender(_context, _options) {
    const root = this.element;
    if (!root) return;
    bindImageFallbackListener(root);

    const srcList = root.querySelector('.st-source-list');
    const itemList = root.querySelector('.st-item-list');
    if (srcList) srcList.scrollTop = this.#scrollMemory.sources;
    if (itemList) itemList.scrollTop = this.#scrollMemory.items;

    const loginForm = root.querySelector('form[data-role="login-form"]');
    if (loginForm) {
      loginForm.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        await this.#handleLoginSubmit(loginForm);
      });
    }

    const serverSelect = root.querySelector('select[data-role="server-preset"]');
    if (serverSelect) {
      serverSelect.addEventListener('change', async (ev) => {
        const preset = ev.target.value;
        await game.settings.set(MODULE_ID, 'serverPreset', preset);
        const customInput = root.querySelector('input[data-role="custom-url"]');
        if (preset === 'custom' && customInput) {
          await game.settings.set(MODULE_ID, 'customBaseUrl', customInput.value.trim());
        }
        this.#client.setBaseUrl(getActiveBaseUrl());
        this._getSyncInstance()?.connect?.();
        if (this.#client.isAuthenticated) {
          await this._loadActiveTabData().catch(() => {});
        }
        this.render({ force: true });
      });
    }

    const customUrlInput = root.querySelector('input[data-role="custom-url"]');
    if (customUrlInput) {
      customUrlInput.addEventListener('change', async (ev) => {
        await game.settings.set(MODULE_ID, 'customBaseUrl', ev.target.value.trim());
        this.#client.setBaseUrl(getActiveBaseUrl());
        this._getSyncInstance()?.connect?.();
        if (this.#client.isAuthenticated) {
          await this._loadActiveTabData().catch(() => {});
          this.render({ force: true });
        }
      });
    }

    const syncToggle = root.querySelector('input[data-role="toggle-realtime-sync"]');
    if (syncToggle) {
      syncToggle.addEventListener('change', async (ev) => {
        await game.settings.set(MODULE_ID, 'enableRealtimeSync', Boolean(ev.target.checked));
        this.render({ force: true });
      });
    }

    const linkedCampSelect = root.querySelector('select[data-role="linked-campaign-id"]');
    if (linkedCampSelect) {
      linkedCampSelect.addEventListener('change', async (ev) => {
        await game.settings.set(MODULE_ID, 'linkedCampaignId', String(ev.target.value || ''));
        this.render({ force: true });
      });
    }

    if (!this.#unsubSync) {
      const syncObj = this._getSyncInstance();
      if (syncObj?.onStatusChange) {
        this.#unsubSync = syncObj.onStatusChange((statusObj) => {
          this._updateSyncBadgeDom(statusObj);
        });
      }
    }

    const sourceSearch = root.querySelector('input[data-role="source-search"]');
    if (sourceSearch) {
      sourceSearch.addEventListener('input', (ev) => {
        this.#state.sourceSearchQuery = ev.target.value;
        const q = this.#state.sourceSearchQuery.trim().toLowerCase();
        root.querySelectorAll('.st-source-btn').forEach((btn) => {
          const text = (btn.dataset.search || '').toLowerCase();
          btn.style.display = !q || text.includes(q) ? '' : 'none';
        });
      });
    }

    const itemSearch = root.querySelector('input[data-role="item-search"]');
    if (itemSearch) {
      itemSearch.addEventListener('input', (ev) => {
        this.#state.searchQuery = ev.target.value;
        const q = this.#state.searchQuery.trim().toLowerCase();
        root.querySelectorAll('.st-item-row').forEach((row) => {
          const hay = (row.dataset.search || '').toLowerCase();
          row.style.display = !q || hay.includes(q) ? '' : 'none';
        });
      });
    }

    const destSelect = root.querySelector('select[data-role="destination"]');
    if (destSelect) {
      destSelect.addEventListener('change', async (ev) => {
        this.#state.destination = ev.target.value;
        await game.settings.set(MODULE_ID, 'defaultDestination', this.#state.destination);
        this.render({ force: true });
      });
    }

    const compSelect = root.querySelector('select[data-role="compendium-id"]');
    if (compSelect) {
      compSelect.addEventListener('change', (ev) => {
        this.#state.compendiumId = ev.target.value;
        this.render({ force: true });
      });
    }

    const conflictSelect = root.querySelector('select[data-role="conflict-policy"]');
    if (conflictSelect) {
      conflictSelect.addEventListener('change', async (ev) => {
        this.#state.conflictPolicy = ev.target.value;
        await game.settings.set(MODULE_ID, 'conflictPolicy', this.#state.conflictPolicy);
      });
    }

    const subFilterSelect = root.querySelector('select[data-role="sub-filter"]');
    if (subFilterSelect) {
      subFilterSelect.addEventListener('change', (ev) => {
        this.#state.subFilter = ev.target.value;
        this.render({ force: true });
      });
    }
  }

  async #handleLoginSubmit(form) {
    const formData = new FormData(form);
    const username = String(formData.get('username') || '').trim();
    const password = String(formData.get('password') || '');
    if (!username || !password) {
      this.#state.errorMsg = 'Informe usuário/e-mail e senha.';
      this.render({ force: true });
      return;
    }

    this.#state.loading = true;
    this.#state.errorMsg = '';
    this.render({ force: true });

    try {
      this.#client.setBaseUrl(getActiveBaseUrl());
      const res = await this.#client.login(username, password, true);
      await game.settings.set(MODULE_ID, 'authToken', res.token);
      await game.settings.set(MODULE_ID, 'authUser', res.user || { username });
      await this._loadSourcesAndCurrentType();
      this._getSyncInstance()?.connect?.();
    } catch (err) {
      this.#state.errorMsg = err.message || 'Falha no login.';
      this.#state.loading = false;
    }
    this.render({ force: true });
  }

  static async #onSwitchTab(_event, target) {
    const tab = target.dataset.tab;
    if (!tab || tab === this.#state.activeTab) return;
    this.#state.activeTab = tab;
    this.#state.searchQuery = '';
    this.#state.subFilter = 'all';
    this.#state.previewEntry = null;
    this.#state.statusMsg = '';
    if (tab === 'settings') {
      if (this.#client.isAuthenticated) {
        this.#state.campaigns = await this.#client.getCampaigns().catch(() => []);
      }
    } else {
      await this._loadActiveTabData();
    }
    this.render({ force: true });
  }

  static async #onSelectSource(_event, target) {
    const code = target.dataset.source;
    if (!code) return;
    this.#state.selectedSource = code;
    this.#state.subFilter = 'all';
    this.#state.searchQuery = '';
    this.#state.previewEntry = null;
    await this._loadActiveTabData();
    this.render({ force: true });
  }

  static async #onSelectType(_event, target) {
    const typeKey = target.dataset.type;
    if (!typeKey) return;
    this.#state.selectedType = typeKey;
    this.#state.subFilter = 'all';
    this.#state.searchQuery = '';
    this.#state.previewEntry = null;
    await this._loadActiveTabData();
    this.render({ force: true });
  }

  static async #onSelectCampaign(_event, target) {
    const campId = target.dataset.campaignId;
    if (!campId) return;
    this.#state.selectedCampaignId = campId;
    this.#state.previewEntry = null;
    await this._loadActiveTabData();
    this.render({ force: true });
  }

  static async #onSetSubFilter(_event, target) {
    const scope = target.dataset.scope;
    const val = target.dataset.value;
    if (scope === 'campaignSection') {
      const selectedCamp = this._findCampaignById(this.#state.selectedCampaignId);
      const isCampGm = this._isCampaignMaster(selectedCamp);
      this.#state.campaignSection = isCampGm ? val : 'actors';
      this.#state.previewEntry = null;
      await this._loadActiveTabData();
    } else if (scope === 'actorFilter') {
      this.#state.actorFilter = val;
    } else if (scope === 'homebrewFilter') {
      this.#state.homebrewFilter = val;
    }
    this.render({ force: true });
  }

  static #onToggleSelectItem(event, target) {
    event.stopPropagation();
    const key = target.dataset.key;
    const entry = this.#state.items.find((i) => i.key === key);
    if (!entry) return;
    if (this.#state.selectedQueue.has(key)) {
      this.#state.selectedQueue.delete(key);
    } else {
      this.#state.selectedQueue.set(key, entry);
    }
    this.render({ force: true });
  }

  static #onSelectAllVisible(_event, target) {
    const mode = target.dataset.mode || 'filtered';
    const list = mode === 'all' ? this.#state.items : this._getFilteredItems();
    for (const item of list) {
      this.#state.selectedQueue.set(item.key, item);
    }
    this.render({ force: true });
  }

  static #onClearActiveTypeSelection() {
    for (const item of this.#state.items) {
      this.#state.selectedQueue.delete(item.key);
    }
    this.render({ force: true });
  }

  static #onClearQueue() {
    this.#state.selectedQueue.clear();
    this.render({ force: true });
  }

  static async #onPreviewItem(_event, target) {
    const key = target.dataset.key;
    let entry = this.#state.items.find((i) => i.key === key);
    if (!entry) return;

    // Fetch complete actor payload if it came from a summary listing
    if (entry.category === 'characters' && entry.raw?.id && !entry.raw._hydratedFullActor) {
      const campId = entry.raw?.campaignId ? String(entry.raw.campaignId) : '';
      const camp = campId ? this._findCampaignById(campId) : null;
      const isCampGm = camp ? this._isCampaignMaster(camp) : false;
      const scope = campId && !isCampGm ? 'creator' : '';
      try {
        const full = await this.#client.getActor(entry.raw.id, { scope });
        entry.raw = { ...entry.raw, ...full, _hydratedFullActor: true };
      } catch (_e) {
        // Keep summary if full fetch is restricted
      }
    }

    const rawType = String(entry.raw?.type || '').toLowerCase();
    const isActorEntry =
      entry.category === 'bestiary' ||
      entry.category === 'characters' ||
      (entry.category === 'homebrew' && (rawType === 'npc' || rawType === 'character' || rawType === 'extra'));

    if (isActorEntry && !entry.raw?._hydrated) {
      try {
        entry.raw = await ItemHydrator.hydrateActor(entry.raw, this.#client, {
          defaultSource: entry.sourceCode || entry.raw?.source || '',
        });
      } catch (_e) {
        // Preview falls back to non-hydrated entry
      }
    }

    this.#state.previewEntry = entry;
    this.render({ force: true });
  }

  static async #onImportSingle(_event, target) {
    const key = target.dataset.key;
    const entry = this.#state.items.find((i) => i.key === key) || this.#state.previewEntry;
    if (!entry) return;
    await this._runImportQueue([entry]);
  }

  static async #onImportSelected() {
    const queue = Array.from(this.#state.selectedQueue.values());
    if (queue.length === 0) {
      ui.notifications?.warn('Selecione ao menos um item para importar.');
      return;
    }
    await this._runImportQueue(queue);
  }

  async _runImportQueue(queue) {
    this.#state.errorMsg = '';
    this.#state.statusMsg = '';

    const WORLD_CATS = new Set([
      'campaignChapters',
      'campaignEncounters',
      'campaignOverview',
      'campaignMapScene',
      'campaignPlaylist',
    ]);
    const username = this._getCurrentUsername();
    if (!this.#state.campaigns.length && this.#client.isAuthenticated) {
      this.#state.campaigns = await this.#client.getCampaigns().catch(() => []);
    }
    const isEntryAllowedForImport = (entry) => {
      if (!entry) return false;
      if (WORLD_CATS.has(entry.category)) {
        const camp = entry.raw?._campaign || this._findCampaignById(entry.raw?.campaignId || this.#state.selectedCampaignId);
        return this._isCampaignMaster(camp);
      }
      if (entry.category === 'campaignItems' || (entry.category === 'characters' && entry.raw?.campaignId)) {
        const camp = this._findCampaignById(entry.raw?.campaignId || this.#state.selectedCampaignId);
        if (this._isCampaignMaster(camp)) return true;
        return isCreatorOfResource(entry.raw, username);
      }
      return true;
    };

    const allowedQueue = [];
    const blockedErrors = [];
    for (const entry of queue) {
      if (isEntryAllowedForImport(entry)) {
        allowedQueue.push(entry);
      } else {
        blockedErrors.push({
          name: entry?.name || 'Conteúdo do Mundo',
          message: 'Apenas o Mestre deste mundo no SWADEtools pode importar este conteúdo.',
        });
      }
    }
    if (!allowedQueue.length) {
      this.#state.errorMsg = blockedErrors[0]?.message || 'Sem permissão para importar os itens selecionados.';
      ui.notifications?.error(`SwadeTools | ${this.#state.errorMsg}`);
      this.render({ force: true });
      return;
    }

    const worldQueue = allowedQueue.filter((e) => WORLD_CATS.has(e.category));
    const stdQueue = allowedQueue.filter((e) => !WORLD_CATS.has(e.category));

    // Fetch full remote character sheets before batch hydration & conversion
    for (const entry of stdQueue) {
      if (entry.category === 'characters' && entry.raw?.id && !entry.raw._hydratedFullActor) {
        const camp = entry.raw?.campaignId ? this._findCampaignById(entry.raw.campaignId) : null;
        const isCampGm = camp ? this._isCampaignMaster(camp) : false;
        try {
          const full = await this.#client.getActor(entry.raw.id, {
            scope: entry.raw?.campaignId && !isCampGm ? 'creator' : '',
          });
          entry.raw = { ...entry.raw, ...full, _hydratedFullActor: true };
        } catch (_e) {
          // Proceed with available data
        }
      }
    }

    const syncObj = this._getSyncInstance();
    const summary = stdQueue.length
      ? await DocumentImporter.importBatch(stdQueue, {
          destination: this.#state.destination,
          compendiumId: this.#state.compendiumId,
          conflictPolicy: this.#state.conflictPolicy,
          baseUrl: this.#client.baseUrl,
          client: this.#client,
          sync: syncObj,
          onSyncedActor: (rawActor, savedDoc) => syncObj?.seedActorSyncState?.(rawActor, savedDoc),
          onProgress: (prog) => {
            this.#state.progress = prog;
            const bar = this.element?.querySelector('.st-progress-text');
            if (bar) {
              bar.textContent = `Importando ${prog.index}/${prog.total}: ${prog.currentName}`;
            }
          },
        })
      : { created: 0, updated: 0, skipped: 0, failed: 0, errors: [] };

    for (let i = 0; i < worldQueue.length; i++) {
      const entry = worldQueue[i];
      const bar = this.element?.querySelector('.st-progress-text');
      if (bar) bar.textContent = `Importando ${i + 1}/${worldQueue.length}: ${entry.name}`;
      try {
        const res = await CampaignBundleImporter.importSingleWorldEntry(entry, {
          client: this.#client,
          baseUrl: this.#client.baseUrl,
          conflictPolicy: this.#state.conflictPolicy,
        });
        const st = res?.status || 'created';
        summary[st] = (summary[st] || 0) + 1;
      } catch (err) {
        summary.failed += 1;
        summary.errors.push({ name: entry.name || 'Conteúdo do Mundo', message: err.message });
      }
    }

    if (blockedErrors.length) {
      summary.failed += blockedErrors.length;
      summary.errors.push(...blockedErrors);
    }

    this.#state.progress = null;
    const msg = `Importação concluída: ${summary.created} criado(s), ${summary.updated} atualizado(s), ${summary.skipped} pulado(s), ${summary.failed} falha(s).`;
    this.#state.statusMsg = msg;

    if (summary.failed > 0) {
      const detail = summary.errors
        .slice(0, 3)
        .map((e) => `${e.name}: ${e.message}`)
        .join(' | ');
      this.#state.errorMsg = detail || `${summary.failed} item(ns) falharam na validação do Foundry.`;
      ui.notifications?.error(`SwadeTools | ${msg}${detail ? ` — ${detail}` : ''}`);
    } else {
      ui.notifications?.info(`SwadeTools | ${msg}`);
      const campId = this.#state.activeTab === 'campaigns' ? String(this.#state.selectedCampaignId || '') : '';
      const linkedCamp = this._getRulesBridge()?.getWorldRulesState?.().linkedCampaignId;
      if (
        campId &&
        campId !== linkedCamp &&
        this._isCampaignMaster(this._findCampaignById(campId)) &&
        allowedQueue.some((e) => e.category === 'characters')
      ) {
        this.#state.statusMsg = `${msg} Dica: clique em "Aplicar Regras & Moedas ao Mundo" para sincronizar as regras e moedas desta campanha.`;
      }
    }

    await this._loadActiveTabData();
    this.render({ force: true });
  }

  static async #onLogout() {
    this.#client.setToken('');
    await game.settings.set(MODULE_ID, 'authToken', '');
    await game.settings.set(MODULE_ID, 'authUser', null);
    this._getSyncInstance()?.disconnect?.('disconnected');
    this.#state.sources = [];
    this.#state.campaigns = [];
    this.#state.selectedCampaignId = '';
    this.#state.items = [];
    this.#state.campaignBundles.clear();
    this.#state.selectedQueue.clear();
    this.#state.previewEntry = null;
    this.render({ force: true });
  }

  static async #onRefreshData() {
    this.#client.clearCache();
    this.#state.campaignBundles.clear();
    const activeUrl = getActiveBaseUrl();
    this.#client.setBaseUrl(activeUrl);
    if (globalThis.game?.user?.isGM && !isLocalSwadeToolsUrl(activeUrl)) {
      await this._getRulesBridge()?.migrateLegacyLocalhostMediaUrls?.(activeUrl)?.catch?.(() => {});
    }
    await this._loadSourcesAndCurrentType();
    this.render({ force: true });
  }

  static async #onTestConnection() {
    this.#state.errorMsg = '';
    this.#state.statusMsg = '';
    try {
      this.#client.setBaseUrl(getActiveBaseUrl());
      const me = await this.#client.verifySession();
      this.#state.statusMsg = `Conexão OK em ${this.#client.baseUrl} (${me.username || me.email || 'autenticado'}).`;
    } catch (err) {
      this._handleApiError(err);
    }
    this.render({ force: true });
  }

  static async #onReconnectSync() {
    const syncObj = this._getSyncInstance();
    if (!syncObj) return;
    await syncObj.connect();
    this.render({ force: true });
  }

  static async #onReconcileSync() {
    const syncObj = this._getSyncInstance();
    if (!syncObj) return;
    if (syncObj.status !== 'connected') {
      await syncObj.connect();
    } else {
      await syncObj.reconcileLinkedActors();
    }
    this.#state.statusMsg = 'Reconciliação de fichas vinculadas executada.';
    this.render({ force: true });
  }

  static async #onPullCampaignRules(_event, target) {
    const rulesBridge = this._getRulesBridge();
    if (!rulesBridge) return;
    this.#state.errorMsg = '';
    this.#state.statusMsg = '';

    try {
      const root = this.element;
      const selectVal = root?.querySelector('select[data-role="linked-campaign-id"]')?.value;
      const campaignId = String(
        target?.dataset?.campaignId ||
          selectVal ||
          rulesBridge.getWorldRulesState().linkedCampaignId ||
          this.#state.selectedCampaignId ||
          ''
      );
      if (!campaignId) {
        this.#state.errorMsg = 'Selecione uma campanha SWADEtools para importar regras e moedas.';
        this.render({ force: true });
        return;
      }

      if (!this.#state.campaigns.length) {
        this.#state.campaigns = await this.#client.getCampaigns();
      }
      const campaign = this.#state.campaigns.find((c) => String(c.id) === campaignId);
      if (!campaign) {
        this.#state.errorMsg = 'Campanha não encontrada na conta conectada.';
        this.render({ force: true });
        return;
      }
      if (!this._isCampaignMaster(campaign)) {
        this.#state.errorMsg = 'Acesso negado: apenas o Mestre deste mundo no SWADEtools pode vincular ou importar regras da campanha.';
        ui.notifications?.error(`SwadeTools | ${this.#state.errorMsg}`);
        this.render({ force: true });
        return;
      }

      await rulesBridge.applyCampaignConfigToFoundry(campaign);
      const msg = `Regras da casa, ambientação e moedas (${campaign.name}) aplicadas ao Mundo do Foundry.`;
      this.#state.statusMsg = msg;
      ui.notifications?.info(`SwadeTools | ${msg}`);
    } catch (err) {
      this._handleApiError(err);
    }
    this.render({ force: true });
  }

  static async #onImportFullCampaign(_event, target) {
    const campId = String(target?.dataset?.campaignId || this.#state.selectedCampaignId || '');
    if (!campId) return;
    this.#state.errorMsg = '';
    this.#state.statusMsg = '';

    const campaign = this._findCampaignById(campId);
    if (!this._isCampaignMaster(campaign)) {
      this.#state.errorMsg = 'Acesso negado: apenas o Mestre deste mundo no SWADEtools pode importar a campanha completa.';
      ui.notifications?.error(`SwadeTools | ${this.#state.errorMsg}`);
      this.render({ force: true });
      return;
    }

    try {
      const res = await CampaignBundleImporter.importFullCampaign(campId, {
        client: this.#client,
        rulesBridge: this._getRulesBridge(),
        sync: this._getSyncInstance(),
        baseUrl: this.#client.baseUrl,
        conflictPolicy: this.#state.conflictPolicy,
        onProgress: (prog) => {
          this.#state.progress = prog;
          const bar = this.element?.querySelector('.st-progress-text');
          if (bar) bar.textContent = `(${prog.index}/${prog.total}) ${prog.currentName}`;
        },
      });
      this.#state.progress = null;
      const ws = res.worldStats || {};
      const msg = `Campanha "${res.campaignName}" importada: ${res.actorsCreatedOrUpdated} PJ/NPC (+aliados), ${res.itemsCreatedOrUpdated} itens, ${ws.actors || 0} bestiário(s), ${ws.journals || 0} diário(s), ${ws.scenes || 0} mapa(s), ${ws.playlists || 0} playlist(s).`;
      this.#state.statusMsg = msg;
      ui.notifications?.info(`SwadeTools | ${msg}`);
      await this._loadActiveTabData();
    } catch (err) {
      this.#state.progress = null;
      this._handleApiError(err);
    }
    this.render({ force: true });
  }

  static async #onLaunchEncounter(_event, target) {
    const key = target?.dataset?.key;
    const entry = this.#state.items.find((i) => i.key === key) || this.#state.previewEntry;
    if (!entry || entry.category !== 'campaignEncounters') return;

    this.#state.errorMsg = '';
    this.#state.statusMsg = '';
    try {
      const campaign = entry.raw?._campaign || this._findCampaignById(this.#state.selectedCampaignId) || { id: this.#state.selectedCampaignId, name: entry.sourceLabel };
      if (!this._isCampaignMaster(campaign)) {
        throw new Error('Acesso negado: apenas o Mestre deste mundo no SWADEtools pode lançar encontros.');
      }
      const res = await launchEncounterOnTable(entry.raw, campaign, {
        client: this.#client,
        baseUrl: this.#client.baseUrl,
      });
      this.#state.statusMsg = res.message;
      ui.notifications?.info(`SwadeTools | ${res.message}`);
    } catch (err) {
      this._handleApiError(err);
    }
    this.render({ force: true });
  }

  static async #onSaveWorldRules() {
    const rulesBridge = this._getRulesBridge();
    const root = this.element;
    if (!rulesBridge || !root) return;

    this.#state.errorMsg = '';
    this.#state.statusMsg = '';
    const isChecked = (role) => Boolean(root.querySelector(`input[data-role="${role}"]`)?.checked);
    const linkedCampaignId = String(
      root.querySelector('select[data-role="linked-campaign-id"]')?.value || ''
    );

    try {
      const result = await rulesBridge.saveWorldRulesAndPush({
        linkedCampaignId,
        pushToCampaign: Boolean(linkedCampaignId),
        ptBrCoreSkills: isChecked('rule-ptbr-coreskills'),
        houseRules: {
          comfortableContainer: isChecked('rule-comfortable-container'),
          bankingSystem: isChecked('rule-banking-system'),
          ammoDie: isChecked('rule-ammo-die'),
          allowBackgroundEdgesOnAdvance: isChecked('rule-allow-background-edges'),
          physicalCurrencyItems: isChecked('rule-physical-coins'),
          autoConsumeAmmo: isChecked('rule-auto-consume-ammo'),
          targetEffectsChat: isChecked('rule-target-effects-chat'),
          nativeAuraEngine: isChecked('rule-native-aura-engine'),
          autoAnimationsFx: isChecked('rule-auto-animations-fx'),
          smartIcons: isChecked('rule-smart-icons'),
        },
        swadeRules: {
          noPowerPoints: isChecked('swade-no-power-points'),
          jokersWild: isChecked('swade-jokers-wild'),
          conviction: isChecked('swade-conviction'),
          grittyDamage: isChecked('swade-gritty-damage'),
          woundCap: isChecked('swade-wound-cap'),
          enableWoundPace: isChecked('swade-enable-wound-pace'),
          applyEncumbrance: isChecked('swade-apply-encumbrance'),
          hardChoices: isChecked('swade-hard-choices'),
          dumbLuck: isChecked('swade-dumb-luck'),
          unarmoredHero: isChecked('swade-unarmored-hero'),
          heroesNeverDie: isChecked('swade-heroes-never-die'),
          alwaysGeneralPP: isChecked('swade-always-general-pp'),
        },
        campaignRules: {
          bloodGuts: isChecked('camp-blood-guts'),
          hardToKill: isChecked('camp-hard-to-kill'),
          fanatics: isChecked('camp-fanatics'),
          noBennies: isChecked('camp-no-bennies'),
          highAdventure: isChecked('camp-high-adventure'),
          duels: isChecked('camp-duels'),
          shoddyEquipment: isChecked('camp-shoddy-equipment'),
          sanitySystem: isChecked('camp-sanity-system'),
          wealthSystem: isChecked('camp-wealth-system'),
          knockback: isChecked('camp-knockback'),
          swpfClassFeatures: isChecked('camp-swpf-classes'),
        },
      });

      const msg = result.pushed
        ? 'Regras salvas no Foundry VTT e sincronizadas na campanha do SWADEtools.'
        : 'Regras salvas localmente no Mundo do Foundry VTT.';
      this.#state.statusMsg = msg;
      ui.notifications?.info(`SwadeTools | ${msg}`);
    } catch (err) {
      this._handleApiError(err);
    }
    this.render({ force: true });
  }

  static async #onOpenCharacterBuilder(_event, target) {
    const mode = String(target?.dataset?.mode || 'create');
    const remoteActorId = target?.dataset?.actorId || null;
    const campaignId =
      target?.dataset?.campaignId ||
      (this.#state.activeTab === 'campaigns' ? this.#state.selectedCampaignId : null) ||
      null;
    await globalThis.game?.swadetoolsApi?.openBuilder?.({ mode, remoteActorId, campaignId });
  }
}
