import { CARD_SUIT_NUMBER, SERVER_PRESETS } from '../constants.mjs';
import {
  appendAuthorCreditHtml,
  buildSourceFlags,
  normalizeRichHtml,
  parseIntValue,
  randomId,
  resolveImageUrl,
  stripHtml,
} from './utils.mjs';

export function convertToRollTable(raw, options = {}) {
  const baseUrl = options.baseUrl || SERVER_PRESETS.prod;
  const img = resolveImageUrl(raw.img, baseUrl, 'icons/svg/d20-grey.svg');

  const results = (raw.results || []).map((res) => {
    const min = parseIntValue(res.range?.[0], 1, { min: 1 });
    const max = parseIntValue(res.range?.[1], min, { min });
    const htmlDesc = normalizeRichHtml(res.description || res.text || '', options);
    const shortName = stripHtml(res.name || htmlDesc).slice(0, 80) || 'Resultado';

    return {
      _id: randomId(),
      type: 'text',
      name: shortName,
      description: htmlDesc,
      img: resolveImageUrl(res.img, baseUrl, 'icons/svg/d20-black.svg'),
      weight: Math.max(1, max - min + 1),
      range: [min, max],
      drawn: false,
      flags: {},
    };
  });

  return {
    _id: randomId(),
    name: raw.name || 'Tabela Sem Nome',
    img,
    description: appendAuthorCreditHtml(normalizeRichHtml(raw.description || '', options), raw),
    formula: String(raw.formula || '1d20'),
    replacement: raw.replacement ?? true,
    displayRoll: raw.displayRoll ?? true,
    results,
    folder: null,
    sort: 0,
    flags: buildSourceFlags(raw, 'tables'),
  };
}

export function convertToJournalEntry(raw, options = {}) {
  const pages = (raw.pages || []).map((page, idx) => ({
    _id: randomId(),
    name: page.name || `Página ${idx + 1}`,
    type: 'text',
    text: {
      content: normalizeRichHtml(page.text || page.content || '', options),
      format: 1,
    },
    sort: (idx + 1) * 1000,
    flags: {},
  }));

  if (pages.length === 0 && raw.description) {
    pages.push({
      _id: randomId(),
      name: raw.name || 'Conteúdo',
      type: 'text',
      text: {
        content: normalizeRichHtml(raw.description, options),
        format: 1,
      },
      sort: 1000,
      flags: {},
    });
  }
  if (pages.length > 0 && pages[0]?.text) {
    pages[0].text.content = appendAuthorCreditHtml(pages[0].text.content || '', raw);
  }

  return {
    _id: randomId(),
    name: raw.name || 'Diário Sem Nome',
    pages,
    folder: null,
    sort: 0,
    flags: buildSourceFlags(raw, 'rules'),
  };
}

const CARD_FACE_VALUES = Object.freeze({
  j: 11,
  valete: 11,
  jack: 11,
  q: 12,
  dama: 12,
  rainha: 12,
  queen: 12,
  k: 13,
  rei: 13,
  king: 13,
  a: 14,
  as: 14,
  'ás': 14,
  ace: 14,
});

function resolveCardNumericValue(rawVal, fallback = 0) {
  if (typeof rawVal === 'number' && Number.isFinite(rawVal)) return Math.trunc(rawVal);
  const str = String(rawVal ?? '').trim().toLowerCase();
  if (str && CARD_FACE_VALUES[str] !== undefined) return CARD_FACE_VALUES[str];
  return parseIntValue(rawVal, fallback);
}

export function convertToCardsDeck(raw, options = {}) {
  const baseUrl = options.baseUrl || SERVER_PRESETS.prod;
  const fallbackBack = 'systems/swade/assets/actionDeck/Action_Deck_Cards_Back.png';
  const deckImg = resolveImageUrl(raw.img || raw.backImg, baseUrl, fallbackBack);
  const backImg = resolveImageUrl(raw.backImg || raw.img, baseUrl, fallbackBack);
  const explicitDeckType = String(raw.deckType || raw.type || '').trim().toLowerCase();
  const isAdventure =
    explicitDeckType === 'adventure' ||
    (explicitDeckType !== 'action' &&
      explicitDeckType !== 'status' &&
      /aventura|adventure/i.test(`${raw.name || ''} ${raw.id || ''} ${raw.source || ''}`));
  const cardType = isAdventure ? 'adventure' : 'poker';

  const cards = (raw.cards || []).map((card, idx) => {
    const suitRaw = String(card.suit || '').trim().toLowerCase();
    const isJoker = Boolean(card.isJoker) || /coring|curing|joker/i.test(`${card.name || ''} ${suitRaw}`);
    const suitNumber = CARD_SUIT_NUMBER[suitRaw] || 4;
    const faceImg = resolveImageUrl(card.img, baseUrl, 'icons/svg/card-joker.svg');
    const cardBackImg = resolveImageUrl(card.backImg, baseUrl, backImg);
    const cardOrder = Number.isFinite(Number(card.order)) ? Number(card.order) : idx;

    const cardDoc = {
      _id: randomId(),
      name: card.name || `Carta ${idx + 1}`,
      description: normalizeRichHtml(card.description || '', options),
      type: cardType,
      suit: suitRaw || '',
      value: resolveCardNumericValue(card.value, 0),
      back: {
        name: raw.name || 'Verso',
        text: '',
        img: cardBackImg,
      },
      faces: [
        {
          name: card.name || '',
          text: normalizeRichHtml(card.description || '', options),
          img: faceImg,
        },
      ],
      face: 0,
      drawn: false,
      rotation: 0,
      sort: cardOrder,
      flags: {},
    };

    if (cardType === 'poker') {
      cardDoc.system = {
        isJoker,
        suit: suitNumber,
      };
    }

    return cardDoc;
  });

  return {
    _id: randomId(),
    name: raw.name || 'Baralho Sem Nome',
    type: 'deck',
    description: appendAuthorCreditHtml(normalizeRichHtml(raw.description || '', options), raw),
    img: deckImg,
    cards,
    folder: null,
    sort: 0,
    flags: buildSourceFlags(raw, 'decks'),
  };
}
