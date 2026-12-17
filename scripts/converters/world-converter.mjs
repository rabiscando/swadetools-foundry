import { MODULE_ID, SERVER_PRESETS } from '../constants.mjs';
import {
  appendAuthorCreditHtml,
  buildSourceFlags,
  normalizeRichHtml,
  parseIntValue,
  randomId,
  resolveAuthorCredit,
  resolveImageUrl,
  slugify,
  stripHtml,
} from './utils.mjs';

const DEFAULT_SCENE_LEVEL_ID = 'defaultLevel0000';

const PART_TYPE_META = Object.freeze({
  story_part: { label: 'Cena Narrativa', icon: '📖' },
  encounter: { label: 'Encontro de Combate', icon: '⚔️' },
  hazard: { label: 'Perigo / Armadilha', icon: '⚠️' },
  location: { label: 'Local / Ponto de Interesse', icon: '📍' },
  chase: { label: 'Perseguição / Desafio', icon: '🐎' },
});

function escapeHtml(text) {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function convertSwadeToolsMarkdownToHtml(rawText, options = {}) {
  if (!rawText) return '';
  let out = String(rawText).replace(/\r\n/g, '\n');
  const baseUrl = options.baseUrl || SERVER_PRESETS.prod;

  // [audio:url] -> native HTML5 audio player
  out = out.replace(/\[audio:(.*?)\]/gi, (_m, url) => {
    const src = resolveImageUrl(url.trim(), baseUrl, url.trim());
    return `<p><audio controls src="${escapeHtml(src)}"></audio></p>`;
  });

  // Video markdown ![alt](*.mp4|webm|mov)
  out = out.replace(/!\[(.*?)\]\(([^)]+?\.(?:mp4|webm|mov)(?:\?[^)]*)?)\)/gi, (_m, _alt, url) => {
    const src = resolveImageUrl(url.trim(), baseUrl, url.trim());
    return `<p><video controls src="${escapeHtml(src)}" style="max-width:100%;"></video></p>`;
  });

  // Image markdown ![alt](url)
  out = out.replace(/!\[(.*?)\]\(([^)]+)\)/g, (_m, alt, url) => {
    const src = resolveImageUrl(url.trim(), baseUrl, url.trim());
    return `<p><img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" /></p>`;
  });

  // Secret blockquote -> Foundry native <section class="secret">
  out = out.replace(
    /^>\s*(?:🤫\s*)?\*\*\[SEGREDO DO MESTRE\]\*\*([\s\S]*?)(?=\n{2,}|$)/gmi,
    (_m, body) => {
      const clean = body.trim().replace(/^>\s*/gm, '');
      return `<section class="secret"><p><strong>🤫 Segredo do Mestre</strong></p><p>${clean.replace(/\n/g, '<br>')}</p></section>`;
    }
  );

  // Read-aloud narrative box
  out = out.replace(
    /^>\s*(?:📜\s*)?\*\*\[LER EM VOZ ALTA[^\]]*\]\*\*([\s\S]*?)(?=\n{2,}|$)/gmi,
    (_m, body) => {
      const clean = body.trim().replace(/^>\s*/gm, '');
      return `<blockquote><p><strong>📜 Ler em Voz Alta</strong></p><p>${clean.replace(/\n/g, '<br>')}</p></blockquote>`;
    }
  );

  // Standard blockquotes
  out = out.replace(/^>\s?(.*)$/gm, '<blockquote>$1</blockquote>');

  // Markdown headings
  out = out.replace(/^####\s+(.+)$/gm, '<h4>$1</h4>');
  out = out.replace(/^###\s+(.+)$/gm, '<h3>$1</h3>');
  out = out.replace(/^##\s+(.+)$/gm, '<h2>$1</h2>');
  out = out.replace(/^#\s+(.+)$/gm, '<h1>$1</h1>');
  out = out.replace(/^---$/gm, '<hr />');

  // Emphasis
  out = out.replace(/\*\*\*(.+?)\*\*\*/g, '<strong><em>$1</em></strong>');
  out = out.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
  out = out.replace(/\*([^\n*]+?)\*/g, '<em>$1</em>');

  // Markdown pipe tables
  out = out.replace(/((?:^\|.+\|\s*$\n?)+)/gm, (block) => {
    const rows = block
      .trim()
      .split('\n')
      .map((r) => r.trim())
      .filter((r) => r && !/^\|[\s:|-]+\|$/.test(r));
    if (!rows.length) return block;
    let html = '<table>';
    rows.forEach((row, idx) => {
      const cells = row
        .split('|')
        .slice(1, -1)
        .map((c) => c.trim());
      const tag = idx === 0 ? 'th' : 'td';
      if (idx === 0) html += '<thead>';
      if (idx === 1) html += '<tbody>';
      html += `<tr>${cells.map((c) => `<${tag}>${c}</${tag}>`).join('')}</tr>`;
      if (idx === 0) html += '</thead>';
    });
    if (rows.length > 1) html += '</tbody>';
    html += '</table>';
    return `${html}\n`;
  });

  // Unordered lists
  out = out.replace(/((?:^[-*]\s+.+$\n?)+)/gm, (block) => {
    const items = block
      .trim()
      .split('\n')
      .map((line) => `<li>${line.replace(/^[-*]\s+/, '').trim()}</li>`)
      .join('');
    return `<ul>${items}</ul>\n`;
  });

  // Wrap remaining plain text blocks in <p>
  const blocks = out
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => {
      if (/^<(?:h[1-6]|table|ul|ol|blockquote|section|div|hr|p|img|video|audio)\b/i.test(block)) {
        return block;
      }
      return `<p>${block.replace(/\n/g, '<br>')}</p>`;
    });

  return normalizeRichHtml(blocks.join('\n'), options);
}

function collectAudioTagsFromText(text, sessionName, audioMap, baseUrl) {
  if (!text) return;
  const regex = /\[audio:(.*?)\]/gi;
  let match;
  while ((match = regex.exec(String(text))) !== null) {
    const url = resolveImageUrl(match[1].trim(), baseUrl, match[1].trim());
    if (url && !audioMap.has(url)) {
      audioMap.set(url, { name: `${sessionName} — Áudio`, path: url });
    }
  }
}

export function extractPlannerTree(campaign = {}, legacyStories = [], { baseUrl = SERVER_PRESETS.prod } = {}) {
  const arcs = [];
  const chapters = [];
  const encounters = [];
  const audioMap = new Map();

  const rawPlannerCampaigns = Array.isArray(campaign?.planner?.campaigns) ? campaign.planner.campaigns : [];

  for (const arc of rawPlannerCampaigns) {
    if (!arc || typeof arc !== 'object') continue;
    arcs.push({ id: arc.id || randomId(8), name: arc.name || 'Campanha', description: arc.description || '' });

    for (const ch of arc.chapters || []) {
      if (!ch || typeof ch !== 'object') continue;
      const chapEntry = {
        id: String(ch.id || randomId(8)),
        arcName: arc.name || campaign.name || 'Campanha',
        name: ch.name || 'Capítulo Sem Nome',
        description: ch.description || '',
        sessions: [],
      };

      for (const sess of ch.sessions || []) {
        if (!sess || typeof sess !== 'object') continue;
        const audioUrl = sess.audioTrack ? resolveImageUrl(sess.audioTrack, baseUrl, sess.audioTrack) : '';
        if (audioUrl && !audioMap.has(audioUrl)) {
          audioMap.set(audioUrl, { name: sess.name || 'Trilha da Sessão', path: audioUrl });
        }
        collectAudioTagsFromText(sess.description, sess.name || 'Sessão', audioMap, baseUrl);

        const normParts = [];
        for (const part of sess.parts || []) {
          if (!part || typeof part !== 'object') continue;
          collectAudioTagsFromText(part.description, part.name || sess.name || 'Cena', audioMap, baseUrl);
          const partObj = {
            ...part,
            id: String(part.id || randomId(8)),
            type: part.type || 'story_part',
            name: part.name || 'Parte Sem Nome',
            description: part.description || '',
            monsters: Array.isArray(part.monsters) ? part.monsters : [],
          };
          normParts.push(partObj);

          if (partObj.type === 'encounter') {
            encounters.push({
              ...partObj,
              arcName: chapEntry.arcName,
              chapterId: chapEntry.id,
              chapterName: chapEntry.name,
              sessionId: String(sess.id || ''),
              sessionName: sess.name || 'Sessão',
            });
          }
        }

        chapEntry.sessions.push({
          id: String(sess.id || randomId(8)),
          name: sess.name || 'Sessão Sem Nome',
          description: sess.description || '',
          audioTrack: audioUrl,
          parts: normParts,
        });
      }

      chapters.push(chapEntry);
    }
  }

  // Also absorb legacy /stories tree when not already present in planner
  const existingChapterIds = new Set(chapters.map((c) => c.id));
  for (const story of Array.isArray(legacyStories) ? legacyStories : []) {
    if (!story || typeof story !== 'object') continue;
    const storyId = String(story.id || randomId(8));
    if (existingChapterIds.has(storyId)) continue;

    const legacyChapter = {
      id: `legacy_${storyId}`,
      arcName: campaign?.name || 'Histórias',
      name: story.name || 'História Sem Nome',
      description: story.description || '',
      sessions: (story.chapters || []).map((ch) => ({
        id: String(ch.id || randomId(8)),
        name: ch.name || 'Capítulo',
        description: ch.description || '',
        audioTrack: '',
        parts: (ch.encounters || []).map((enc) => {
          const monsters = Array.isArray(enc.monsters)
            ? enc.monsters
            : Array.isArray(enc.npcs)
              ? enc.npcs.map((n) => (typeof n === 'string' ? { name: n, source: campaign.setting || 'swade', qty: 1 } : n))
              : [];
          const encObj = {
            id: String(enc.id || randomId(8)),
            type: 'encounter',
            name: enc.name || 'Encontro',
            description: enc.description || '',
            hazards: enc.hazards || '',
            rewards: enc.rewards || '',
            monsters,
          };
          encounters.push({
            ...encObj,
            arcName: campaign?.name || 'Histórias',
            chapterId: `legacy_${storyId}`,
            chapterName: story.name || 'História',
            sessionId: String(ch.id || ''),
            sessionName: ch.name || 'Capítulo',
          });
          return encObj;
        }),
      })),
    };
    chapters.push(legacyChapter);
  }

  return {
    arcs,
    chapters,
    encounters,
    audioTracks: Array.from(audioMap.values()),
  };
}

export function buildEncounterPartHtml(enc, { actorLookup = new Map(), baseUrl = SERVER_PRESETS.prod } = {}) {
  const parts = [];
  if (enc.description) {
    parts.push(convertSwadeToolsMarkdownToHtml(enc.description, { baseUrl }));
  }

  const monsters = Array.isArray(enc.monsters) ? enc.monsters : [];
  if (monsters.length > 0) {
    const rows = monsters
      .map((m) => {
        const name = m?.name || 'Criatura';
        const qty = parseIntValue(m?.qty ?? m?.quantity, 1, { min: 1 });
        const src = String(m?.source || 'swade').toUpperCase();
        const actorDoc =
          actorLookup.get(`${String(m?.source || '').toLowerCase()}::${name.toLowerCase()}`) ||
          actorLookup.get(name.toLowerCase());
        const ref = actorDoc?.id ? `@UUID[Actor.${actorDoc.id}]{${escapeHtml(name)}}` : `<strong>${escapeHtml(name)}</strong>`;
        return `<tr><td>${qty}x</td><td>${ref}</td><td>${escapeHtml(src)}</td></tr>`;
      })
      .join('');
    parts.push(
      `<h3>Combatentes</h3><table><thead><tr><th>Qtd</th><th>Criatura</th><th>Fonte</th></tr></thead><tbody>${rows}</tbody></table>`
    );
  }

  if (enc.hazards) {
    parts.push(`<p><strong>⚠️ Perigos:</strong> ${convertSwadeToolsMarkdownToHtml(enc.hazards, { baseUrl })}</p>`);
  }
  if (enc.rewards) {
    parts.push(`<section class="secret"><p><strong>💰 Recompensas / Tesouro:</strong></p>${convertSwadeToolsMarkdownToHtml(enc.rewards, { baseUrl })}</section>`);
  }
  return parts.join('\n') || '<p>Encontro sem anotações.</p>';
}

function buildPartHtml(part, options) {
  if (part.type === 'encounter') {
    return buildEncounterPartHtml(part, options);
  }

  const sections = [];
  if (part.type === 'location') {
    const metaLines = [];
    if (part.atmosphere) metaLines.push(`<strong>Atmosfera:</strong> ${escapeHtml(part.atmosphere)}`);
    if (part.dangerLevel) metaLines.push(`<strong>Perigo / Medo:</strong> ${escapeHtml(part.dangerLevel)}`);
    if (part.clues) metaLines.push(`<strong>Pistas &amp; Testes:</strong> ${escapeHtml(part.clues)}`);
    if (metaLines.length) {
      sections.push(`<blockquote><p>${metaLines.join('<br>')}</p></blockquote>`);
    }
  }
  if (part.description) {
    sections.push(convertSwadeToolsMarkdownToHtml(part.description, options));
  }
  return sections.join('\n') || '<p><em>Sem anotações adicionais.</em></p>';
}

export function convertChapterToJournal(chapter, campaign = {}, options = {}) {
  const baseUrl = options.baseUrl || SERVER_PRESETS.prod;
  const actorLookup = options.actorLookup instanceof Map ? options.actorLookup : new Map();
  const convOpts = { baseUrl, actorLookup };
  const pages = [];
  let sortOrder = 1000;

  if (chapter.description || !(chapter.sessions || []).length) {
    pages.push({
      _id: randomId(),
      name: `${chapter.name} — Introdução`,
      type: 'text',
      title: { show: true, level: 1 },
      text: {
        content: convertSwadeToolsMarkdownToHtml(chapter.description || 'Capítulo importado do SWADEtools.', convOpts),
        format: 1,
      },
      sort: sortOrder,
      flags: { [MODULE_ID]: { chapterId: chapter.id } },
    });
    sortOrder += 1000;
  }

  for (const sess of chapter.sessions || []) {
    const sessSections = [];
    if (sess.audioTrack) {
      sessSections.push(`<p><strong>🎵 Trilha Sonora:</strong> <audio controls src="${escapeHtml(sess.audioTrack)}"></audio></p>`);
    }
    if (sess.description) {
      sessSections.push(convertSwadeToolsMarkdownToHtml(sess.description, convOpts));
    }

    pages.push({
      _id: randomId(),
      name: sess.name || 'Sessão',
      type: 'text',
      title: { show: true, level: 1 },
      text: {
        content: sessSections.join('\n') || '<p>Notas da sessão.</p>',
        format: 1,
      },
      sort: sortOrder,
      flags: { [MODULE_ID]: { sessionId: sess.id } },
    });
    sortOrder += 1000;

    for (const part of sess.parts || []) {
      const meta = PART_TYPE_META[part.type] || { label: part.type, icon: '📄' };
      pages.push({
        _id: randomId(),
        name: `${meta.icon} ${part.name}`,
        type: 'text',
        title: { show: true, level: 2 },
        text: {
          content: buildPartHtml(part, convOpts),
          format: 1,
        },
        sort: sortOrder,
        flags: { [MODULE_ID]: { partId: part.id, partType: part.type } },
      });
      sortOrder += 1000;
    }
  }

  const authorSource = {
    author: chapter.author || campaign.author || null,
    authorUsername: chapter.authorUsername || campaign.authorUsername || campaign.gmUsername || null,
  };
  if (pages.length > 0 && pages[0]?.text) {
    pages[0].text.content = appendAuthorCreditHtml(pages[0].text.content || '', authorSource);
  }
  const flags = buildSourceFlags(
    {
      id: `chapter_${campaign.id || 'world'}_${chapter.id}`,
      name: chapter.name,
      source: campaign.setting || 'custom',
      ...authorSource,
    },
    'campaignChapters'
  );
  flags[MODULE_ID].campaignId = campaign.id ? String(campaign.id) : null;
  flags[MODULE_ID].chapterId = String(chapter.id);

  return {
    _id: randomId(),
    name: chapter.name || 'Capítulo',
    pages,
    folder: null,
    sort: 0,
    flags,
  };
}

export function convertEncounterToJournal(encounter, campaign = {}, options = {}) {
  const baseUrl = options.baseUrl || SERVER_PRESETS.prod;
  const actorLookup = options.actorLookup instanceof Map ? options.actorLookup : new Map();
  const authorSource = {
    author: encounter.author || campaign.author || null,
    authorUsername: encounter.authorUsername || campaign.authorUsername || campaign.gmUsername || null,
  };
  const flags = buildSourceFlags(
    {
      id: `encounter_${campaign.id || 'world'}_${encounter.id}`,
      name: encounter.name,
      source: campaign.setting || 'custom',
      ...authorSource,
    },
    'campaignEncounters'
  );
  flags[MODULE_ID].encounterId = String(encounter.id);
  flags[MODULE_ID].campaignId = campaign.id ? String(campaign.id) : null;

  return {
    _id: randomId(),
    name: `⚔️ ${encounter.name}`,
    pages: [
      {
        _id: randomId(),
        name: encounter.name,
        type: 'text',
        title: { show: true, level: 1 },
        text: {
          content: appendAuthorCreditHtml(buildEncounterPartHtml(encounter, { actorLookup, baseUrl }), authorSource),
          format: 1,
        },
        sort: 1000,
        flags: { [MODULE_ID]: { encounterId: encounter.id } },
      },
    ],
    folder: null,
    sort: 0,
    flags,
  };
}

export function convertCampaignOverviewToJournal(campaign = {}, gmTools = {}, options = {}) {
  const baseUrl = options.baseUrl || SERVER_PRESETS.prod;
  const sources = Array.isArray(campaign.activeSources) ? campaign.activeSources.join(', ') : campaign.setting || 'swade';
  const authorSource = {
    author: campaign.author || null,
    authorUsername: campaign.authorUsername || campaign.gmUsername || null,
  };
  const authorCredit = resolveAuthorCredit(authorSource);
  const overviewLines = [
    `<p><strong>Cenário:</strong> ${escapeHtml(campaign.setting || 'swade')} | <strong>Fontes Ativas:</strong> ${escapeHtml(sources)}${authorCredit ? ` | <strong>Autor / Mestre:</strong> ${escapeHtml(authorCredit)}` : ''}</p>`,
  ];
  if (campaign.description) {
    overviewLines.push(`<h2>Sinopse / História do Mundo</h2>${convertSwadeToolsMarkdownToHtml(campaign.description, { baseUrl })}`);
  }
  if (Array.isArray(campaign.exclusions) && campaign.exclusions.length) {
    overviewLines.push(
      `<h3>Itens/Opções Restritos no Mundo</h3><ul>${campaign.exclusions.map((e) => `<li><code>${escapeHtml(e)}</code></li>`).join('')}</ul>`
    );
  }

  const pages = [
    {
      _id: randomId(),
      name: 'Visão Geral do Mundo',
      type: 'text',
      title: { show: true, level: 1 },
      text: { content: overviewLines.join('\n'), format: 1 },
      sort: 1000,
      flags: {},
    },
  ];

  if (gmTools?.diary) {
    pages.push({
      _id: randomId(),
      name: 'Diário do Mestre',
      type: 'text',
      title: { show: true, level: 1 },
      text: { content: convertSwadeToolsMarkdownToHtml(gmTools.diary, { baseUrl }), format: 1 },
      sort: 2000,
      ownership: { default: 0 },
      flags: {},
    });
  }

  const factions = Array.isArray(gmTools?.factions) ? gmTools.factions : [];
  const clocks = Array.isArray(gmTools?.clocks) ? gmTools.clocks : [];
  if (factions.length || clocks.length) {
    const parts = [];
    if (factions.length) {
      const fRows = factions
        .map((f) => {
          const name = typeof f === 'string' ? f : f?.name || 'Facção';
          const status = typeof f === 'object' ? f?.status || f?.disposition || '' : '';
          const notes = typeof f === 'object' ? f?.notes || f?.description || '' : '';
          return `<tr><td><strong>${escapeHtml(name)}</strong></td><td>${escapeHtml(status)}</td><td>${escapeHtml(stripHtml(notes))}</td></tr>`;
        })
        .join('');
      parts.push(`<h2>Facções</h2><table><thead><tr><th>Nome</th><th>Status</th><th>Notas</th></tr></thead><tbody>${fRows}</tbody></table>`);
    }
    if (clocks.length) {
      const cItems = clocks
        .map((c) => {
          const maxSeg = Math.max(1, parseIntValue(c?.segments ?? c?.max, 4, { min: 1 }));
          const curSeg = Math.max(0, Math.min(maxSeg, parseIntValue(c?.filled ?? c?.value ?? c?.current, 0)));
          const bar = '■'.repeat(curSeg) + '□'.repeat(maxSeg - curSeg);
          return `<li><strong>${escapeHtml(c?.name || 'Relógio')}</strong> [${bar}] (${curSeg}/${maxSeg})</li>`;
        })
        .join('');
      parts.push(`<h2>Relógios de Progresso</h2><ul>${cItems}</ul>`);
    }
    pages.push({
      _id: randomId(),
      name: 'Facções & Relógios (GM)',
      type: 'text',
      title: { show: true, level: 1 },
      text: { content: parts.join('\n'), format: 1 },
      sort: 3000,
      ownership: { default: 0 },
      flags: {},
    });
  }

  const flags = buildSourceFlags(
    {
      id: `overview_${campaign.id || 'world'}`,
      name: campaign.name || 'Mundo',
      source: campaign.setting || 'custom',
      ...authorSource,
    },
    'campaignOverview'
  );
  flags[MODULE_ID].campaignId = campaign.id ? String(campaign.id) : null;

  return {
    _id: randomId(),
    name: `🗺️ ${campaign.name || 'Campanha'} — Visão Geral & Notas`,
    pages,
    folder: null,
    sort: 0,
    flags,
  };
}

const FA_TO_FOUNDRY_ICON = Object.freeze({
  'fa-fort': 'icons/svg/castle.svg',
  'fa-chess-rook': 'icons/svg/castle.svg',
  'fa-castle': 'icons/svg/castle.svg',
  'fa-crown': 'icons/svg/tower-flag.svg',
  'fa-tower-observation': 'icons/svg/tower.svg',
  'fa-landmark': 'icons/svg/statue.svg',
  'fa-dungeon': 'icons/svg/ruins.svg',
  'fa-skull': 'icons/svg/skull.svg',
  'fa-skull-crossbones': 'icons/svg/skull.svg',
  'fa-biohazard': 'icons/svg/biohazard.svg',
  'fa-cross': 'icons/svg/temple.svg',
  'fa-church': 'icons/svg/temple.svg',
  'fa-campground': 'icons/svg/hanging-sign.svg',
  'fa-tent': 'icons/svg/hanging-sign.svg',
  'fa-city': 'icons/svg/village.svg',
  'fa-house': 'icons/svg/house.svg',
  'fa-anchor': 'icons/svg/anchor.svg',
  'fa-mountain': 'icons/svg/mountain.svg',
  'fa-tree': 'icons/svg/oak.svg',
  'fa-coins': 'icons/svg/coins.svg',
  'fa-shield': 'icons/svg/shield.svg',
  'fa-sword': 'icons/svg/sword.svg',
  'fa-book': 'icons/svg/book.svg',
  'fa-fire': 'icons/svg/fire.svg',
  'fa-beer-mug-empty': 'icons/svg/tankard.svg',
  'fa-bridge': 'icons/svg/bridge.svg',
  'fa-cave': 'icons/svg/cave.svg',
  'fa-location-dot': 'icons/svg/hanging-sign.svg',
  'fa-map-pin': 'icons/svg/hanging-sign.svg',
});

const CATEGORY_TO_FOUNDRY_ICON = Object.freeze({
  city: 'icons/svg/village.svg',
  capital: 'icons/svg/tower-flag.svg',
  dungeon: 'icons/svg/ruins.svg',
  danger: 'icons/svg/skull.svg',
  camp: 'icons/svg/hanging-sign.svg',
  poi: 'icons/svg/hanging-sign.svg',
});

export function resolveMapMarkerIcon(iconStr = '', category = '', baseUrl = SERVER_PRESETS.prod) {
  const rawIcon = String(iconStr || '').trim();
  if (rawIcon.startsWith('svg:') || rawIcon.toLowerCase().includes('.svg')) {
    let svgPath = rawIcon
      .replace(/^svg:/i, '')
      .replace(/game-assets\/icons\//g, 'game-icons/')
      .replace(/game-assets\//g, 'game-icons/');
    if (svgPath && !svgPath.startsWith('assets/') && !svgPath.startsWith('/') && !svgPath.startsWith('http') && !svgPath.startsWith('icons/')) {
      svgPath = `assets/game-icons/${svgPath.replace(/^.*?game-icons\//, '')}`;
    }
    svgPath = svgPath.replace(/^\/+/, '');
    return resolveImageUrl(svgPath, baseUrl, 'icons/svg/hanging-sign.svg');
  }

  const faTokens = rawIcon.split(/\s+/).map((t) => t.trim().toLowerCase()).filter(Boolean);
  for (const tok of faTokens) {
    if (FA_TO_FOUNDRY_ICON[tok]) return FA_TO_FOUNDRY_ICON[tok];
  }

  const catKey = String(category || '').trim().toLowerCase();
  return CATEGORY_TO_FOUNDRY_ICON[catKey] || 'icons/svg/hanging-sign.svg';
}

function resolvePinTextureTint(rawColor) {
  const hex = String(rawColor || '').trim();
  if (!/^#[0-9a-f]{6}$/i.test(hex)) return '#ffffff';
  const r = parseInt(hex.slice(1, 3), 16) / 255;
  const g = parseInt(hex.slice(3, 5), 16) / 255;
  const b = parseInt(hex.slice(5, 7), 16) / 255;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  // Blend overly dark marker badge backgrounds with white so ControlIcon stays visible against dark backing
  if (lum >= 0.38) return hex;
  const mix = (c) => Math.min(255, Math.round((c * 0.45 + 0.55) * 255)).toString(16).padStart(2, '0');
  return `#${mix(r)}${mix(g)}${mix(b)}`;
}

export function convertWorldMapToSceneAndJournal(campaign = {}, options = {}) {
  const mapData = campaign?.mapData;
  if (!mapData || !mapData.imageUrl) return null;

  const baseUrl = options.baseUrl || SERVER_PRESETS.prod;
  const imgUrl = resolveImageUrl(mapData.imageUrl, baseUrl, '');
  if (!imgUrl) return null;

  const width = parseIntValue(mapData.width, 1920, { min: 200 });
  const height = parseIntValue(mapData.height, 1080, { min: 200 });
  const markers = Array.isArray(mapData.markers) ? mapData.markers : [];

  const journalId = randomId();
  const pages = [];
  const notes = [];

  markers.forEach((m, idx) => {
    if (!m || !m.title) return;
    const pageId = randomId();
    const isSecret = Boolean(m.isSecret);
    const bodyParts = [
      `<p><strong>Categoria:</strong> ${escapeHtml(m.category || 'poi')}</p>`,
    ];
    if (m.description) bodyParts.push(convertSwadeToolsMarkdownToHtml(m.description, { baseUrl }));
    if (m.gmNotes) {
      bodyParts.push(`<section class="secret"><p><strong>🤫 Notas do Mestre</strong></p>${convertSwadeToolsMarkdownToHtml(m.gmNotes, { baseUrl })}</section>`);
    }

    pages.push({
      _id: pageId,
      name: String(m.title),
      type: 'text',
      title: { show: true, level: 1 },
      text: { content: bodyParts.join('\n'), format: 1 },
      sort: (idx + 1) * 1000,
      ownership: { default: isSecret ? 0 : 2 },
      flags: { [MODULE_ID]: { markerId: m.id || `marker_${idx}` } },
    });

    // Convert Leaflet L.CRS.Simple bottom-left [0,0] coordinates to Foundry top-left Scene coordinates
    const x = Math.min(width, Math.max(0, Math.round(Number(m.x) || 0)));
    const y = Math.min(height, Math.max(0, Math.round(height - (Number(m.y) || 0))));
    const markerIcon = resolveMapMarkerIcon(m.icon, m.category, baseUrl);
    const markerTint = resolvePinTextureTint(m.color);

    notes.push({
      _id: randomId(),
      entryId: journalId,
      pageId,
      x,
      y,
      elevation: 0,
      levels: [DEFAULT_SCENE_LEVEL_ID],
      sort: idx,
      texture: {
        src: markerIcon,
        anchorX: 0.5,
        anchorY: 0.5,
        fit: 'contain',
        scaleX: 1,
        scaleY: 1,
        tint: markerTint,
        alphaThreshold: 0,
      },
      iconSize: 40,
      text: String(m.title),
      fontFamily: 'Signika',
      fontSize: 28,
      textAnchor: 1,
      textColor: '#ffffff',
      global: !isSecret,
      flags: { [MODULE_ID]: { markerId: m.id || `marker_${idx}`, isSecret, originalColor: m.color || '' } },
    });
  });

  if (!pages.length) {
    pages.push({
      _id: randomId(),
      name: 'Sem Marcadores',
      type: 'text',
      title: { show: true, level: 1 },
      text: { content: '<p>Mapa importado do SWADEtools.</p>', format: 1 },
      sort: 1000,
      flags: {},
    });
  }

  const jFlags = buildSourceFlags(
    { id: `map_markers_${campaign.id || 'world'}`, name: `Marcadores: ${campaign.name || 'Mapa'}`, source: campaign.setting || 'custom' },
    'campaignMapMarkers'
  );
  jFlags[MODULE_ID].campaignId = campaign.id ? String(campaign.id) : null;

  const journal = {
    _id: journalId,
    name: `📌 Marcadores do Mapa — ${campaign.name || 'Mundo'}`,
    pages,
    ownership: { default: 2 },
    folder: null,
    sort: 0,
    flags: jFlags,
  };

  const sFlags = buildSourceFlags(
    { id: `world_map_${campaign.id || 'world'}`, name: `Mapa: ${campaign.name || 'Mundo'}`, source: campaign.setting || 'custom' },
    'campaignMapScene'
  );
  sFlags[MODULE_ID].campaignId = campaign.id ? String(campaign.id) : null;

  const scene = {
    _id: randomId(),
    name: `Mapa: ${campaign.name || 'Mundo'}`,
    navName: campaign.name || 'Mapa do Mundo',
    navigation: true,
    width,
    height,
    padding: 0,
    shiftX: 0,
    shiftY: 0,
    initial: {
      x: Math.round(width / 2),
      y: Math.round(height / 2),
      scale: 0.5,
    },
    initialLevel: DEFAULT_SCENE_LEVEL_ID,
    levels: [
      {
        _id: DEFAULT_SCENE_LEVEL_ID,
        name: 'Mapa Principal',
        elevation: { bottom: 0, top: 20 },
        background: { src: imgUrl, color: '#1b1612', tint: '#ffffff', alphaThreshold: 0.75 },
        foreground: { src: null, tint: '#ffffff', alphaThreshold: 0.75 },
        fog: { src: null },
        textures: { anchorX: 0.5, anchorY: 0.5, offsetX: 0, offsetY: 0, fit: 'fill', scaleX: 1, scaleY: 1, rotation: 0 },
        visibility: { levels: [DEFAULT_SCENE_LEVEL_ID] },
      },
    ],
    grid: { type: 0, size: 100, style: 'solidLines', thickness: 1, color: '#000000', alpha: 0.15, distance: 1, units: 'km' },
    tokenVision: false,
    fog: { mode: 0 },
    notes,
    journal: journalId,
    folder: null,
    flags: sFlags,
  };

  return { scene, journal };
}

export function convertCampaignAudioToPlaylist(campaign = {}, plannerTree = {}, options = {}) {
  const tracks = Array.isArray(plannerTree?.audioTracks) ? plannerTree.audioTracks : [];
  if (!tracks.length) return null;

  const sounds = tracks.map((t, idx) => ({
    _id: randomId(),
    name: t.name || `Faixa ${idx + 1}`,
    path: t.path,
    channel: 'music',
    playing: false,
    repeat: true,
    volume: 0.5,
    sort: (idx + 1) * 100,
    flags: {},
  }));

  const flags = buildSourceFlags(
    { id: `playlist_${campaign.id || 'world'}`, name: `Trilha: ${campaign.name || 'Campanha'}`, source: campaign.setting || 'custom' },
    'campaignPlaylist'
  );
  flags[MODULE_ID].campaignId = campaign.id ? String(campaign.id) : null;

  return {
    _id: randomId(),
    name: `🎵 ${campaign.name || 'Campanha'} — Trilhas`,
    description: `Áudios das sessões importados de ${campaign.name || 'SWADEtools'}.`,
    channel: 'music',
    mode: 0,
    sorting: 'm',
    sounds,
    folder: null,
    sort: 0,
    flags,
  };
}
