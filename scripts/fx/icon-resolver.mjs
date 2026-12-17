import { SERVER_PRESETS } from '../constants.mjs';
import { normalizeFoundryBuiltinIconPath, resolveImageUrl } from '../converters/utils.mjs';

export const DEFAULT_POWER_ICON = 'icons/magic/symbols/runes-star-orange.webp';

export const VERIFIED_POWER_ICON_RULES = Object.freeze([
  { match: /\b(ressurrei[cç][aã]o|reviver)\b/i, path: 'icons/magic/life/ankh-gold-blue.webp' },
  { match: /\b(cura|curar|elixir da vida|vida\b|regenera)/i, path: 'icons/magic/life/heart-cross-green.webp' },
  { match: /\b(limpeza mental)\b/i, path: 'icons/magic/life/heart-cross-blue.webp' },
  { match: /\b(ajuda|entorpecimento)\b/i, path: 'icons/magic/life/heart-hand-gold-green-light.webp' },
  { match: /\b(empatia)\b/i, path: 'icons/magic/life/heart-glowing-red.webp' },
  { match: /\b(s[ií]mbolo sagrado|santu[aá]rio|consagrar)\b/i, path: 'icons/magic/holy/barrier-shield-winged-cross.webp' },
  { match: /\b(santificar|exorcismo|cl[eé]rigo)\b/i, path: 'icons/magic/holy/prayer-hands-glowing-yellow.webp' },
  { match: /\b(banir|banimento)\b/i, path: 'icons/magic/holy/barrier-shield-winged-blue.webp' },
  { match: /\b(aspecto do loa rada|aspecto de loa rada|medita[cç][aã]o)\b/i, path: 'icons/magic/holy/meditation-chi-focus-blue.webp' },
  { match: /\b(prote[cç][aã]o arcana|resili[eê]ncia)\b/i, path: 'icons/magic/defensive/armor-shield-barrier-steel.webp' },
  { match: /\b(prote[cç][aã]o ambiental|abrigo)\b/i, path: 'icons/magic/defensive/barrier-shield-dome-deflect-teal.webp' },
  { match: /\b(prote[cç][aã]o|armadura)\b/i, path: 'icons/magic/defensive/barrier-shield-dome-blue-purple.webp' },
  { match: /\b(deflex[aã]o|me erra)\b/i, path: 'icons/magic/defensive/barrier-shield-dome-deflect-blue.webp' },
  { match: /\b(ilus[aã]o|horrores ilus[oó]rios|hiperfase)\b/i, path: 'icons/magic/defensive/illusion-evasion-echo-purple.webp' },
  { match: /\b(disfarce)\b/i, path: 'icons/magic/symbols/mask-metal-silver-white.webp' },
  { match: /\b(explos[aã]o|bola de fogo|fogo)\b/i, path: 'icons/magic/fire/explosion-fireball-medium-orange.webp' },
  { match: /\b(rajada|jato|cone|sopro)\b/i, path: 'icons/magic/fire/beam-jet-stream-trails-orange.webp' },
  { match: /\b(devasta[cç][aã]o|destrui[cç][aã]o)\b/i, path: 'icons/magic/fire/blast-jet-stream-embers-red.webp' },
  { match: /\b(campo de dano)\b/i, path: 'icons/magic/fire/barrier-wall-flame-ring-yellow.webp' },
  { match: /\b(ferir|arma m[aá]gica|enfeiti[cç]ar muni[cç][aã]o|l[aâ]mina)\b/i, path: 'icons/magic/fire/dagger-rune-enchant-flame-orange.webp' },
  { match: /\b(atordoar|choque|eletric)\b/i, path: 'icons/magic/lightning/bolt-forked-large-blue-yellow.webp' },
  { match: /\b(raio|rel[aâ]mpago|descarga|trov[aã]o|lightning)\b/i, path: 'icons/magic/lightning/bolt-blue.webp' },
  { match: /\b(medo|pavor|terr[oó]r|p[aâ]nico|assustar)\b/i, path: 'icons/magic/control/fear-fright-monster-green.webp' },
  { match: /\b(zumbi)\b/i, path: 'icons/magic/death/undead-zombie-grave-green.webp' },
  { match: /\b(mortalha|morte|cad[aá]ver)\b/i, path: 'icons/magic/death/grave-tombstone-glow-teal.webp' },
  { match: /\b(veneno)\b/i, path: 'icons/magic/death/skull-poison-green.webp' },
  { match: /\b(maldi[cç][aã]o)\b/i, path: 'icons/magic/control/voodoo-doll-pain-damage-red.webp' },
  { match: /\b(drenar|draining)\b/i, path: 'icons/magic/unholy/orb-collecting-energy-green.webp' },
  { match: /\b(tangibilidade|intangibilidade|fantasma|forma et[eé]rea)\b/i, path: 'icons/creatures/magical/spirit-undead-ghost-blue.webp' },
  { match: /\b(convocar|invocar|vincular|entidade|divindade)\b/i, path: 'icons/magic/unholy/hands-praying-fire-green.webp' },
  { match: /\b(conjurar aliado|aliado|companheiro animal|amigo das feras|controle animal)\b/i, path: 'icons/magic/nature/wolf-paw-glow-green.webp' },
  { match: /\b(enredar|vinha|planta)\b/i, path: 'icons/magic/nature/root-vine-entangled-humanoid.webp' },
  { match: /\b(dissipar|desfazer|quebrar|pane|mau funcionamento)\b/i, path: 'icons/magic/light/beam-impact-deflect-teal.webp' },
  { match: /\b(iluminar|obscurecer|luz|sol|aura)\b/i, path: 'icons/magic/light/beam-rays-yellow.webp' },
  { match: /\b(morosidade|velocidade|lentid[aã]o|rea[cç][aã]o|caminhada)\b/i, path: 'icons/magic/movement/acceleration-speed-tech-blue.webp' },
  { match: /\b(teleporte|portal|viagem planar|atravessar|viagem)\b/i, path: 'icons/magic/movement/portal-vortex-orange.webp' },
  { match: /\b(andar nas paredes)\b/i, path: 'icons/creatures/invertebrates/spider-web-black.webp' },
  { match: /\b(voar|voo|asa)\b/i, path: 'icons/magic/control/buff-flight-wings-blue.webp' },
  { match: /\b(tempo)\b/i, path: 'icons/magic/time/hourglass-tilted-glowing-gold.webp' },
  { match: /\b(detectar|ocultar|an[aá]lise)\b/i, path: 'icons/magic/perception/third-eye-blue-red.webp' },
  { match: /\b(adivinha[cç][aã]o|vid[eê]ncia|clarivid[eê]ncia|localizar|contatar)\b/i, path: 'icons/magic/perception/orb-crystal-ball-scrying.webp' },
  { match: /\b(invisibilidade|sombra|escurid[aã]o)\b/i, path: 'icons/magic/perception/shadow-stealth-eyes-purple.webp' },
  { match: /\b(vis[aã]o sombria|sentidos|vis[aã]o)\b/i, path: 'icons/magic/perception/eye-ringed-green.webp' },
  { match: /\b(vis[aã]o distante|sensor|interface)\b/i, path: 'icons/magic/perception/eye-winged-pink.webp' },
  { match: /\b(cegar|olho)\b/i, path: 'icons/creatures/eyes/humanoid-single-blind.webp' },
  { match: /\b(leitura mental|invadir os sentidos|fechar mente)\b/i, path: 'icons/skills/wounds/anatomy-organ-brain-pink-red.webp' },
  { match: /\b(leitura de objeto)\b/i, path: 'icons/magic/perception/hand-eye-fire-blue.webp' },
  { match: /\b(fantoche|marionete|iludir|comando|despertar|trapa[cç]a)\b/i, path: 'icons/magic/control/control-influence-puppet.webp' },
  { match: /\b(elo mental)\b/i, path: 'icons/magic/control/energy-stream-link-blue.webp' },
  { match: /\b(confus[aã]o)\b/i, path: 'icons/magic/control/hypnosis-mesmerism-swirl.webp' },
  { match: /\b(sono)\b/i, path: 'icons/magic/control/sleep-bubble-purple.webp' },
  { match: /\b(som|sil[eê]ncio)\b/i, path: 'icons/magic/sonic/projectile-sound-rings-wave.webp' },
  { match: /\b(crescimento|encolhimento)\b/i, path: 'icons/magic/control/silhouette-grow-shrink-blue.webp' },
  { match: /\b(mudan[cç]a de forma|polimorfia|transformar|deforma[cç][aã]o|chifres)\b/i, path: 'icons/magic/control/silhouette-hold-change-blue.webp' },
  { match: /\b(f[uú]ria|d[aá]diva do guerreiro|m[aã]os assassinas|consci[eê]ncia de batalha|guerra)\b/i, path: 'icons/magic/control/buff-strength-muscle-damage-red.webp' },
  { match: /\b(aumentar\/reduzir|atributo f[ií]sico|per[ií]cia amplificada)\b/i, path: 'icons/magic/control/buff-strength-muscle-damage-orange.webp' },
  { match: /\b(telecinese)\b/i, path: 'icons/magic/control/debuff-energy-hold-levitate-blue-yellow.webp' },
  { match: /\b(barreira|cavar)\b/i, path: 'icons/magic/earth/barrier-stone-brown-green.webp' },
  { match: /\b(reparar|construto|criar\/remodelar|artif[ií]cio)\b/i, path: 'icons/magic/earth/construct-stone.webp' },
  { match: /\b(clima|nuvem|ar)\b/i, path: 'icons/magic/air/weather-clouds-sunlight.webp' },
  { match: /\b(profundezas|[aá]gua|gelo|frio|geada|nevasca)\b/i, path: 'icons/magic/water/orb-water-bubbles-blue.webp' },
  { match: /\b(elemental)\b/i, path: 'icons/magic/symbols/elements-air-earth-fire-water.webp' },
  { match: /\b([aâ]ncora planar|tranca|travamento|selo)\b/i, path: 'icons/magic/symbols/rune-sigil-hook-white-red.webp' },
  { match: /\b(falar idioma)\b/i, path: 'icons/skills/social/diplomacy-handshake-blue.webp' },
  { match: /\b(sorte)\b/i, path: 'icons/magic/control/buff-luck-fortune-clover-green.webp' },
]);

// Verified relative paths from E:/xampp/htdocs/SWADEtools/data/game-icons-index.json
export const VERIFIED_SMART_ICON_RULES = Object.freeze([
  // Weapons
  { match: /\b(adaga|faca|punhal|estilete|dagger|knife)\b/i, types: ['weapon'], path: 'assets/game-icons/ffffff/transparent/1x1/lorc/broad-dagger.svg' },
  { match: /\b(espada|montante|katana|sabre|florete|claymore|sword)\b/i, types: ['weapon'], path: 'assets/game-icons/ffffff/transparent/1x1/lorc/broadsword.svg' },
  { match: /\b(machado|machadinha|alabarda|axe)\b/i, types: ['weapon'], path: 'assets/game-icons/ffffff/transparent/1x1/lorc/battle-axe.svg' },
  { match: /\b(martelo|ma[cç]a|clava|marreta|porrete|hammer|mace)\b/i, types: ['weapon'], path: 'assets/game-icons/ffffff/transparent/1x1/delapouite/warhammer.svg' },
  { match: /\b(lan[cç]a|pique|tridente|azagaia|spear)\b/i, types: ['weapon'], path: 'assets/game-icons/ffffff/transparent/1x1/delapouite/spear-feather.svg' },
  { match: /\b(arco|longbow|shortbow|bow)\b/i, types: ['weapon'], path: 'assets/game-icons/ffffff/transparent/1x1/delapouite/bow-arrow.svg' },
  { match: /\b(besta|balestra|crossbow)\b/i, types: ['weapon'], path: 'assets/game-icons/ffffff/transparent/1x1/carl-olsen/crossbow.svg' },
  { match: /\b(rev[oó]lver|pistola|garrucha|peacemaker|colt|pistol)\b/i, types: ['weapon'], path: 'assets/game-icons/ffffff/transparent/1x1/skoll/revolver.svg' },
  { match: /\b(escopeta|ca[cç]adeira|shotgun)\b/i, types: ['weapon'], path: 'assets/game-icons/ffffff/transparent/1x1/sbed/shotgun.svg' },
  { match: /\b(rifle|fuzil|carabina|mosquete|metralhadora|submetralhadora)\b/i, types: ['weapon'], path: 'assets/game-icons/ffffff/transparent/1x1/sbed/rifle.svg' },
  { match: /\b(canh[aã]o|artilharia|morteiro|bazuca|lan[cç]a[-\s]?foguetes|cannon|howitzer|launcher)\b/i, types: ['weapon'], path: 'assets/game-icons/ffffff/transparent/1x1/delapouite/pirate-cannon.svg' },
  { match: /\b(laser|blaster|plasma|energia)\b/i, types: ['weapon'], path: 'assets/game-icons/ffffff/transparent/1x1/lorc/laser-blast.svg' },
  { match: /\b(garra|claws)\b/i, types: ['weapon', 'ability'], path: 'assets/game-icons/ffffff/transparent/1x1/delapouite/claws.svg' },
  { match: /\b(soco|desarmado|punho|artes marciais)\b/i, types: ['weapon', 'edge'], path: 'assets/game-icons/ffffff/transparent/1x1/skoll/fist.svg' },

  // Shields & Armor
  { match: /\b(escudo|broquel|shield)\b/i, types: ['shield', 'armor'], path: 'assets/game-icons/ffffff/transparent/1x1/sbed/shield.svg' },
  { match: /\b(capacete|elmo|gorjal|helm(?:et)?)\b/i, types: ['armor'], path: 'assets/game-icons/ffffff/transparent/1x1/delapouite/light-helm.svg' },
  { match: /\b(couro|jaqueta|gib[aã]o|colete leve|leather)\b/i, types: ['armor'], path: 'assets/game-icons/ffffff/transparent/1x1/lorc/leather-vest.svg' },
  { match: /\b(placa|cota|peitoral|armadura|traje|mail|plate)\b/i, types: ['armor'], path: 'assets/game-icons/ffffff/transparent/1x1/lorc/breastplate.svg' },

  // Ammo, Containers, Coins & Gear
  { match: /\b(flecha|virote|aljava|arrow|bolt)\b/i, types: ['gear', 'consumable'], path: 'assets/game-icons/ffffff/transparent/1x1/delapouite/quiver.svg' },
  { match: /\b(bala|cartucho|muni[cç][aã]o|polvora|p[oó]lvora|bullet|ammo)\b/i, types: ['gear', 'consumable'], path: 'assets/game-icons/ffffff/transparent/1x1/delapouite/heavy-bullets.svg' },
  { match: /\b(mochila|bolsa|saco|alforje|ba[uú]|caixa|recipiente|sacola)\b/i, types: ['gear', 'consumable'], path: 'assets/game-icons/ffffff/transparent/1x1/delapouite/backpack.svg' },
  { match: /\b(cavalo|montaria|mula|ponei|p[oô]nei|corcel)\b/i, types: ['gear'], path: 'assets/game-icons/ffffff/transparent/1x1/lorc/horse-head.svg' },
  { match: /\b(moeda|ouro|prata|cobre|platina|dinheiro|coin)\b/i, types: ['gear'], path: 'assets/game-icons/ffffff/transparent/1x1/delapouite/coins.svg' },
  { match: /\b(tocha|lanterna|lampi[aã]o|lamp)\b/i, types: ['gear'], path: 'assets/game-icons/ffffff/transparent/1x1/lorc/lantern.svg' },
  { match: /\b(chave|gazua|lockpick|key)\b/i, types: ['gear'], path: 'assets/game-icons/ffffff/transparent/1x1/sbed/key.svg' },
  { match: /\b(grim[oó]rio|livro|tomo|manual)\b/i, types: ['gear', 'edge'], path: 'assets/game-icons/ffffff/transparent/1x1/lorc/book-cover.svg' },
  { match: /\b(pergaminho|mapa|carta|scroll)\b/i, types: ['gear', 'consumable'], path: 'assets/game-icons/ffffff/transparent/1x1/lorc/scroll-unfurled.svg' },
  { match: /\b(fogueira|acampamento|ra[cç][aã]o)\b/i, types: ['gear', 'consumable'], path: 'assets/game-icons/ffffff/transparent/1x1/lorc/campfire.svg' },

  // Edges & Abilities (note: power rules moved to VERIFIED_POWER_ICON_RULES -> Foundry built-in icons/)
  { match: /\b(cura|reparar|reviver|sa[uú]de|healing)\b/i, types: ['edge'], path: 'assets/game-icons/ffffff/transparent/1x1/delapouite/healing.svg' },
  { match: /\b(medo|p[aã]nico|horror|assustar|terr[oó]r|zumbi|morte)\b/i, types: ['hindrance'], path: 'assets/game-icons/ffffff/transparent/1x1/lorc/skull-crossed-bones.svg' },
  { match: /\b(aliado|invocar|conjurar|convocar)\b/i, types: ['edge'], path: 'assets/game-icons/ffffff/transparent/1x1/lorc/wolf-howl.svg' },
  { match: /\b(luz|iluminar|vis[aã]o|detectar|b[eê]n[cç][aã]o|aura)\b/i, types: ['edge'], path: 'assets/game-icons/ffffff/transparent/1x1/lorc/aura.svg' },
  { match: /\b(antecedente arcano|arcano|mago|bruxo|feiti[cç]aria|mana)\b/i, types: ['edge', 'ability'], path: 'assets/game-icons/ffffff/transparent/1x1/delapouite/wizard-face.svg' },
  { match: /\b(musculoso|for[cç]a|brutal|f[uú]ria|furioso|coragem|nervos)\b/i, types: ['edge', 'ability'], path: 'assets/game-icons/ffffff/transparent/1x1/lorc/muscle-up.svg' },
  { match: /\b(p[eé]s ligeiros|esquiva|acrobata|furtiv|correr|velocidade)\b/i, types: ['edge'], path: 'assets/game-icons/ffffff/transparent/1x1/darkzaitzev/running-ninja.svg' },
  { match: /\b(comando|fervor|inspira[cç][aã]o|l[ií]der|segurar a linha)\b/i, types: ['edge'], path: 'assets/game-icons/ffffff/transparent/1x1/lorc/aura.svg' },
]);

export function isGenericPlaceholderIcon(imgPath) {
  const s = String(imgPath || '').trim().toLowerCase();
  if (!s) return true;
  if (s.startsWith('systems/swade/assets/icons/')) return true;
  return (
    s === 'icons/svg/mystery-man.svg' ||
    s === 'icons/svg/item-bag.svg' ||
    s === 'icons/svg/aura.svg' ||
    s === 'icons/svg/sword.svg'
  );
}

export function isLegacyGameIconPath(imgPath) {
  const s = String(imgPath || '').trim().toLowerCase();
  return Boolean(s && (s.includes('assets/game-icons/') || s.startsWith('game-icons/')));
}

export function matchSmartIconRelativePath(raw, swadeType = '') {
  const name = String(raw?.name || '');
  const text = `${name} ${raw?.category || ''} ${raw?.subCategory || ''} ${raw?.trapping || ''}`;
  if (swadeType === 'power') {
    for (const rule of VERIFIED_POWER_ICON_RULES) {
      if (rule.match.test(text)) return rule.path;
    }
    return DEFAULT_POWER_ICON;
  }
  for (const rule of VERIFIED_SMART_ICON_RULES) {
    if (rule.types && swadeType && !rule.types.includes(swadeType)) continue;
    if (rule.match.test(text)) return rule.path;
  }
  if (raw?.aura) return 'assets/game-icons/ffffff/transparent/1x1/lorc/aura.svg';
  return null;
}

export function resolveSmartIconUrl(raw, swadeType, { baseUrl = SERVER_PRESETS.prod, fallback = 'icons/svg/item-bag.svg', enabled = true } = {}) {
  const explicitRaw = String(raw?.customImg || raw?.img || raw?.image || '').trim();
  const explicit = normalizeFoundryBuiltinIconPath(explicitRaw);
  const overrideLegacyPowerIcon =
    swadeType === 'power' &&
    !raw?.customImg &&
    !raw?.isCustom &&
    isLegacyGameIconPath(explicit);

  if (explicit && !isGenericPlaceholderIcon(explicit) && !overrideLegacyPowerIcon) {
    const resolvedExplicit = resolveImageUrl(explicit, baseUrl, '');
    if (resolvedExplicit) return resolvedExplicit;
  }
  if (enabled) {
    const smartRel = matchSmartIconRelativePath(raw, swadeType);
    if (smartRel) {
      return resolveImageUrl(smartRel, baseUrl, fallback);
    }
  }
  if (swadeType === 'power') {
    return DEFAULT_POWER_ICON;
  }
  return resolveImageUrl(explicit, baseUrl, fallback);
}

const LOCAL_FOUNDRY_ICON_RULES = Object.freeze([
  { match: /\b(canh[aã]o|artilharia|morteiro|bazuca|lan[cç]a[-\s]?foguetes|cannon|howitzer|launcher)\b/i, types: ['weapon'], path: 'icons/weapons/artillery/cannon-simple.webp' },
  { match: /\b(capacete|elmo|gorjal|helm(?:et)?)\b/i, types: ['armor'], path: 'icons/equipment/head/helmet-military-green.webp' },
]);

const CATEGORY_DEFAULT_LOCAL_ICONS = Object.freeze({
  weapon: 'icons/svg/sword.svg',
  armor: 'icons/svg/shield.svg',
  shield: 'icons/svg/shield.svg',
  gear: 'icons/svg/item-bag.svg',
  consumable: 'icons/svg/item-bag.svg',
  equipment: 'icons/svg/item-bag.svg',
  power: DEFAULT_POWER_ICON,
  powers: DEFAULT_POWER_ICON,
  edge: 'icons/svg/upgrade.svg',
  edges: 'icons/svg/upgrade.svg',
  hindrance: 'icons/svg/downgrade.svg',
  hindrances: 'icons/svg/downgrade.svg',
  skill: 'icons/svg/dice-target.svg',
  skills: 'icons/svg/dice-target.svg',
  ancestry: 'icons/svg/oak.svg',
  races: 'icons/svg/oak.svg',
  ability: 'icons/svg/aura.svg',
  abilities: 'icons/svg/aura.svg',
  character: 'systems/swade/assets/ui/wildcard.svg',
  characters: 'systems/swade/assets/ui/wildcard.svg',
  npc: 'systems/swade/assets/ui/wildcard.svg',
  bestiary: 'systems/swade/assets/ui/wildcard.svg',
  vehicle: 'icons/svg/direction.svg',
  vehicles: 'icons/svg/direction.svg',
  tables: 'icons/svg/d20-grey.svg',
  rules: 'icons/svg/book.svg',
  decks: 'systems/swade/assets/actionDeck/Action_Deck_Cards_Back.png',
});

export function inferFallbackSwadeType(raw, categoryOrType = '') {
  const hint = String(categoryOrType || '').toLowerCase();
  if (hint && hint !== 'equipment' && hint !== 'homebrew' && hint !== 'campaignitems') {
    if (hint === 'powers') return 'power';
    if (hint === 'edges') return 'edge';
    if (hint === 'hindrances') return 'hindrance';
    if (hint === 'skills') return 'skill';
    if (hint === 'races') return 'ancestry';
    if (hint === 'abilities') return 'ability';
    return hint;
  }
  const catText = `${raw?.type || ''} ${raw?.category || ''} ${raw?.subCategory || ''}`.toLowerCase();
  if (/\bescudo|shield\b/.test(catText) || (Number(raw?.parry) > 0 && Number(raw?.cover) > 0)) return 'shield';
  if (/\barmadura|armor|capacete|elmo|traje|colete\b/.test(catText) || Number(raw?.armor) > 0) return 'armor';
  if (/\barma|weapon|pistola|rifle|espada|canh[aã]o|adaga|arco\b/.test(catText) || raw?.damage || raw?.range || raw?.rof) return 'weapon';
  if (/\bpower|poder\b/.test(catText)) return 'power';
  if (/\bedge|vantag\b/.test(catText)) return 'edge';
  if (/\bhindrance|complica\b/.test(catText)) return 'hindrance';
  return 'gear';
}

export function resolveLocalCategoryIcon(raw, categoryOrType = '') {
  const swadeType = inferFallbackSwadeType(raw, categoryOrType);
  if (swadeType === 'power') {
    return matchSmartIconRelativePath(raw, 'power') || DEFAULT_POWER_ICON;
  }
  const text = `${raw?.name || ''} ${raw?.category || ''} ${raw?.subCategory || ''}`;
  for (const rule of LOCAL_FOUNDRY_ICON_RULES) {
    if (rule.types && !rule.types.includes(swadeType)) continue;
    if (rule.match.test(text)) return rule.path;
  }
  return CATEGORY_DEFAULT_LOCAL_ICONS[swadeType] || CATEGORY_DEFAULT_LOCAL_ICONS[String(categoryOrType || '').toLowerCase()] || 'icons/svg/item-bag.svg';
}

export function resolveCategoryFallbackIcon(raw, categoryOrType = '', { baseUrl = SERVER_PRESETS.prod, localOnly = false } = {}) {
  const swadeType = inferFallbackSwadeType(raw, categoryOrType);
  const localDefault = resolveLocalCategoryIcon(raw, swadeType);
  if (localOnly) return localDefault;
  return resolveSmartIconUrl(
    { ...(raw || {}), img: '', image: '', customImg: '' },
    swadeType,
    { baseUrl, fallback: localDefault }
  );
}
