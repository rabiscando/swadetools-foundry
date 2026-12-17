import { MODULE_ID } from '../constants.mjs';
import {
  addCoinsToMap,
  applyCoinsUpdateToActor,
  computeTotalCoinsWeight,
  computeTotalCurrencyValue,
  consolidateCoinsOptimal,
  convertBetweenCurrencies,
  findBaseCurrency,
  getActiveCurrenciesList,
  nativeActorCoinsToSwadeTools,
  normalizeCoinMapToWorld,
  previewCurrencyConversion,
  removeCoinsFromMap,
  syncActorPhysicalCurrencyItems,
} from './currency-engine.mjs';

const BaseDialog = globalThis.foundry?.applications?.api
  ? foundry.applications.api.HandlebarsApplicationMixin(foundry.applications.api.ApplicationV2)
  : class {};

export class SwadeToolsCurrencyDialog extends BaseDialog {
  static DEFAULT_OPTIONS = {
    id: 'swadetools-currency-manager',
    classes: ['swadetools-bank-dialog', 'swadetools-currency-dialog'],
    tag: 'div',
    window: {
      title: 'Gerenciador & Conversor de Moedas — SwadeTools',
      icon: 'fa-solid fa-coins',
      resizable: true,
    },
    position: {
      width: 540,
      height: 'auto',
    },
    actions: {
      switchTab: SwadeToolsCurrencyDialog.#onSwitchTab,
      setManageMode: SwadeToolsCurrencyDialog.#onSetManageMode,
      addCoins: SwadeToolsCurrencyDialog.#onAddCoins,
      removeCoins: SwadeToolsCurrencyDialog.#onRemoveCoins,
      convertCoins: SwadeToolsCurrencyDialog.#onConvertCoins,
      setMaxExchange: SwadeToolsCurrencyDialog.#onSetMaxExchange,
      consolidateAll: SwadeToolsCurrencyDialog.#onConsolidateAll,
      syncPhysicalItems: SwadeToolsCurrencyDialog.#onSyncPhysicalItems,
    },
  };

  static PARTS = {
    body: {
      template: `modules/${MODULE_ID}/templates/currency-manager-dialog.hbs`,
    },
  };

  #actor;
  #rulesBridge;
  #tab = 'manage';
  #manageMode = 'coins';
  #exchangeFromId = '';
  #exchangeToId = '';
  #exchangeAmount = 10;

  constructor({ actor, rulesBridge, initialTab = 'manage', ...options } = {}) {
    super(options);
    this.#actor = actor;
    this.#rulesBridge = rulesBridge;
    this.#tab = initialTab;
  }

  _getActorCoinsAndConfig() {
    const state = this.#rulesBridge?.getWorldRulesState?.() || {};
    const cfg = state.worldCurrencyConfig || null;
    const currencies = getActiveCurrenciesList(cfg);
    const rawCoins = nativeActorCoinsToSwadeTools(this.#actor, cfg) || {};
    const coins = normalizeCoinMapToWorld(rawCoins, cfg);
    return { state, cfg, currencies, coins };
  }

  async _prepareContext() {
    const { state, cfg, currencies, coins } = this._getActorCoinsAndConfig();
    const baseCurr = findBaseCurrency(currencies) || currencies[0];
    const bankFlags = this.#actor?.flags?.[MODULE_ID]?.bankBalance || {};

    if (!this.#exchangeFromId || !currencies.some((c) => c.id === this.#exchangeFromId)) {
      this.#exchangeFromId = currencies[0]?.id || '';
    }
    if (!this.#exchangeToId || !currencies.some((c) => c.id === this.#exchangeToId) || this.#exchangeToId === this.#exchangeFromId) {
      const other = currencies.find((c) => c.id !== this.#exchangeFromId) || currencies[0];
      this.#exchangeToId = other?.id || '';
    }

    const fromCurr = currencies.find((c) => c.id === this.#exchangeFromId);
    const toCurr = currencies.find((c) => c.id === this.#exchangeToId);
    const preview = previewCurrencyConversion(fromCurr, toCurr, this.#exchangeAmount, coins[this.#exchangeFromId] || 0);

    let exchangePreviewText = 'Selecione moedas diferentes para converter.';
    if (fromCurr && toCurr && fromCurr.id !== toCurr.id) {
      if (preview.valid) {
        exchangePreviewText = `${preview.consumedFromAmount} ${fromCurr.symbol} → ${preview.outputAmount} ${toCurr.symbol}${preview.remainderFromAmount > 0 ? ` (sobra: ${preview.remainderFromAmount} ${fromCurr.symbol})` : ''}`;
      } else if (preview.reason === 'insufficient-funds') {
        exchangePreviewText = `Saldo insuficiente de ${fromCurr.name} (${coins[fromCurr.id] || 0} disponível).`;
      } else if (preview.reason === 'rate-too-small') {
        exchangePreviewText = `Quantidade insuficiente de ${fromCurr.symbol} para gerar pelo menos 1 ${toCurr.symbol}.`;
      }
    }

    const currRows = currencies.map((c) => {
      const carried = Number(coins[c.id] || 0) || 0;
      const banked = Number(bankFlags[c.id] || 0) || 0;
      return {
        ...c,
        carried,
        banked,
        subtotalValue: Number((carried * c.value).toFixed(2)),
        totalWeight: Number((carried * c.weight).toFixed(3)),
        isFromSelected: c.id === this.#exchangeFromId,
        isToSelected: c.id === this.#exchangeToId,
      };
    });

    return {
      actorName: this.#actor?.name || 'Personagem',
      baseSymbol: baseCurr?.symbol || '$',
      totalCurrency: computeTotalCurrencyValue(coins, cfg),
      totalWeight: computeTotalCoinsWeight(coins, cfg),
      hasWeightedCoins: currencies.some((c) => Number(c.weight) > 0),
      canConvert: currencies.length > 1,
      isManageTab: this.#tab === 'manage',
      isConvertTab: this.#tab === 'convert',
      isSummaryTab: this.#tab === 'summary',
      isCoinsInputMode: this.#manageMode === 'coins',
      isTotalInputMode: this.#manageMode === 'currency',
      currencies: currRows,
      exchangeAmount: this.#exchangeAmount,
      exchangePreviewValid: Boolean(preview.valid),
      exchangePreviewText,
    };
  }

  _onRender(_context, _options) {
    const root = this.element;
    if (!root) return;
    root.querySelector('select[data-role="exchange-from"]')?.addEventListener('change', (ev) => {
      this.#exchangeFromId = ev.target.value;
      this.render({ force: true });
    });
    root.querySelector('select[data-role="exchange-to"]')?.addEventListener('change', (ev) => {
      this.#exchangeToId = ev.target.value;
      this.render({ force: true });
    });
    root.querySelector('input[data-role="exchange-amount"]')?.addEventListener('change', (ev) => {
      this.#exchangeAmount = Math.max(0, Number(ev.target.value) || 0);
      this.render({ force: true });
    });
  }

  _readManageInputs() {
    const root = this.element;
    const deltas = {};
    for (const inp of root?.querySelectorAll('.st-coin-delta-input') || []) {
      const id = inp.dataset.currencyId;
      if (id) deltas[id] = Math.max(0, Number(inp.value) || 0);
    }
    const currencyAmount = Math.max(0, Number(root?.querySelector('[data-role="currency-total-delta"]')?.value || 0) || 0);
    return { deltas, currencyAmount };
  }

  static #onSwitchTab(_ev, target) {
    this.#tab = String(target.dataset.tab || 'manage');
    this.render({ force: true });
  }

  static #onSetManageMode(_ev, target) {
    this.#manageMode = String(target.dataset.mode || 'coins');
    this.render({ force: true });
  }

  async _commitCoins(nextCoins) {
    const { state, cfg } = this._getActorCoinsAndConfig();
    return applyCoinsUpdateToActor(this.#actor, nextCoins, cfg, {
      usePhysicalCoins: state.usePhysicalCoins !== false,
      syncOpts: { swadetoolsCurrencySync: true },
    });
  }

  static async #onAddCoins() {
    const { cfg, coins } = this._getActorCoinsAndConfig();
    const { deltas, currencyAmount } = this._readManageInputs();
    const res = addCoinsToMap(coins, cfg, { mode: this.#manageMode, deltas, currencyAmount });
    if (!res.success) {
      globalThis.ui?.notifications?.warn('Informe uma quantidade positiva para adicionar.');
      return;
    }
    await this._commitCoins(res.coins);
    globalThis.ui?.notifications?.info(`Saldo atualizado: ${res.totalCurrency}.`);
    this.render({ force: true });
  }

  static async #onRemoveCoins() {
    const { cfg, coins } = this._getActorCoinsAndConfig();
    const { deltas, currencyAmount } = this._readManageInputs();
    const res = removeCoinsFromMap(coins, cfg, { mode: this.#manageMode, deltas, currencyAmount });
    if (!res.success) {
      globalThis.ui?.notifications?.warn(
        res.reason === 'insufficient-funds'
          ? 'Saldo total insuficiente para remover esse valor.'
          : 'Informe uma quantidade positiva válida para remover.'
      );
      return;
    }
    await this._commitCoins(res.coins);
    globalThis.ui?.notifications?.info(`Saldo atualizado: ${res.totalCurrency}.`);
    this.render({ force: true });
  }

  static #onSetMaxExchange() {
    const { coins } = this._getActorCoinsAndConfig();
    this.#exchangeAmount = Number(coins[this.#exchangeFromId] || 0) || 0;
    this.render({ force: true });
  }

  static async #onConvertCoins() {
    const { cfg, coins } = this._getActorCoinsAndConfig();
    const root = this.element;
    const fromId = root?.querySelector('select[data-role="exchange-from"]')?.value || this.#exchangeFromId;
    const toId = root?.querySelector('select[data-role="exchange-to"]')?.value || this.#exchangeToId;
    const amount = Number(root?.querySelector('input[data-role="exchange-amount"]')?.value ?? this.#exchangeAmount) || 0;
    const res = convertBetweenCurrencies(coins, cfg, fromId, toId, amount);
    if (!res.success) {
      globalThis.ui?.notifications?.warn('Não foi possível converter com as quantidades/taxas informadas.');
      return;
    }
    await this._commitCoins(res.coins);
    globalThis.ui?.notifications?.info(
      `Convertido ${res.consumedFromAmount} ${res.fromCurr.symbol} → ${res.outputAmount} ${res.toCurr.symbol}.`
    );
    this.render({ force: true });
  }

  static async #onConsolidateAll() {
    const { cfg, coins } = this._getActorCoinsAndConfig();
    const res = consolidateCoinsOptimal(coins, cfg);
    await this._commitCoins(res.coins);
    globalThis.ui?.notifications?.info(`Moedas otimizadas para a menor quantidade de peças (Total: ${res.totalCurrency}).`);
    this.render({ force: true });
  }

  static async #onSyncPhysicalItems() {
    const { state, cfg, coins } = this._getActorCoinsAndConfig();
    await syncActorPhysicalCurrencyItems(this.#actor, coins, cfg, { usePhysicalCoins: state.usePhysicalCoins });
    globalThis.ui?.notifications?.info('Itens físicos de moeda sincronizados com o inventário.');
    this.render({ force: true });
  }
}
