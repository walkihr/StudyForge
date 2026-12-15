export const RELIC_STAGES = [
  { id: "rough", phase: "hearthstone", minXp: 0, maxXp: 2000, icon: "🪨", name: "Rough Runestone", lore: "A raw slab of Azerothian slate awaits your first chisel strikes." },
  { id: "chiseled", phase: "hearthstone", minXp: 2000, maxXp: 4000, icon: "⚒️", name: "Chiseled Stone", lore: "Clean edges emerge as core concepts lock into memory." },
  { id: "etched", phase: "hearthstone", minXp: 4000, maxXp: 6000, icon: "🌀", name: "Spiral Etched", lore: "The ancient recall spiral is carved deep into the stone face." },
  { id: "infused", phase: "hearthstone", minXp: 6000, maxXp: 8000, icon: "💠", name: "Arcane Infused", lore: "Mana light hums within the etched spiral." },
  { id: "awakened", phase: "hearthstone", minXp: 8000, maxXp: 10000, icon: "🩵", name: "Awakened Hearthstone", lore: "Radiant arcane power swirls—almost bound and forged!" },
  { id: "seed", phase: "worldtree", minXp: 10000, maxXp: 15000, icon: "🌱", name: "Seed of Nordrassil", lore: "Your forged Hearthstone anchors a glowing World Tree sprout." },
  { id: "sapling", phase: "worldtree", minXp: 15000, maxXp: 25000, icon: "🌿", name: "Sapling of Ashenvale", lore: "Emerald leaves unfurl above the runed stone at its roots." },
  { id: "bough", phase: "worldtree", minXp: 25000, maxXp: 40000, icon: "🌳", name: "Ancient Bough", lore: "Golden wisps gather around your widening canopy." },
  { id: "crown", phase: "worldtree", minXp: 40000, maxXp: 60000, icon: "✨", name: "Crown of the World Tree", lore: "A towering sanctuary powered by your forged Hearthstone." }
];

export function getRelicState(xp = 0) {
  const totalXp = Math.max(0, Number(xp) || 0);

  if (totalXp < 60000) {
    let idx = RELIC_STAGES.findIndex((s) => totalXp >= s.minXp && totalXp < s.maxXp);
    if (idx < 0) idx = 0;
    const st = RELIC_STAGES[idx];
    const span = st.maxXp - st.minXp;
    const currentInStage = totalXp - st.minXp;
    const pct = Math.min(100, Math.round((currentInStage / span) * 100));
    const phasePct = st.phase === "hearthstone"
      ? Math.min(100, Math.round((totalXp / 1000) * 100))
      : Math.min(100, Math.round(((totalXp - 10000) / 50000) * 100));

    return {
      ...st,
      stageIndex: idx,
      totalStages: RELIC_STAGES.length + 1,
      totalXp,
      currentInStage,
      neededForStage: span,
      xpToNext: st.maxXp - totalXp,
      pct,
      phasePct,
      astralRank: 0
    };
  }

  // Infinite World Tree Prestige Tiers (+20,000 XP per Astral Rank)
  const extra = totalXp - 60000;
  const astralRank = Math.floor(extra / 20000) + 1;
  const currentInStage = extra % 20000;
  const pct = Math.round((currentInStage / 20000) * 100);
  return {
    id: "eternal",
    phase: "worldtree",
    minXp: 60000 + (astralRank - 1) * 20000,
    maxXp: 60000 + astralRank * 20000,
    icon: "🌟",
    name: `Eternal World Tree · Rank ${astralRank}`,
    lore: "Your Hearthstone blazes at the roots while starlight rings crown Nordrassil.",
    stageIndex: 9,
    totalStages: 10,
    totalXp,
    currentInStage,
    neededForStage: 20000,
    xpToNext: 20000 - currentInStage,
    pct,
    phasePct: 100,
    astralRank
  };
}

export function renderRelicSvg(xp = 0) {
  const r = getRelicState(xp);

  if (r.phase === "hearthstone") {
    const lvl = r.stageIndex; // 0..4
    const glowOpacity = lvl === 3 ? 0.45 : lvl >= 4 ? 0.9 : 0;
    const strokeCol = lvl >= 4 ? "#ffd100" : lvl >= 1 ? "#8b7355" : "#4b5563";
    const stoneFill = lvl >= 1 ? "#2b3245" : "#222733";
    const runeColor = lvl >= 4 ? "#5ce1ff" : lvl === 3 ? "#0088ff" : "#56637a";

    return `
      <svg viewBox="0 0 220 170" style="width:100%; max-width:240px; height:auto;">
        <defs>
          <radialGradient id="hs-aura" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="${lvl >= 3 ? "#0099ff" : "#c88a1e"}" stop-opacity="${0.15 + lvl * 0.1}"/>
            <stop offset="100%" stop-color="#0b0d13" stop-opacity="0"/>
          </radialGradient>
        </defs>
        <circle cx="110" cy="86" r="76" fill="url(#hs-aura)" />
        <!-- Stone Body -->
        ${lvl === 0
          ? `<polygon points="62,48 118,30 162,56 154,126 108,144 58,118" fill="${stoneFill}" stroke="${strokeCol}" stroke-width="3" />`
          : `<path d="M110 24 C146 26, 166 56, 162 96 C158 130, 134 146, 110 148 C86 146, 62 130, 58 96 C54 56, 74 26, 110 24 Z" fill="${stoneFill}" stroke="${strokeCol}" stroke-width="3.5" />`
        }
        ${lvl >= 1 ? `<path d="M110 34 C138 36, 154 60, 150 94 C146 122, 128 136, 110 138 C92 136, 74 122, 70 94 C66 60, 82 36, 110 34 Z" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="1.5" />` : ""}
        <!-- Carved Spiral Rune -->
        ${lvl >= 2 ? `
          <path d="M110 86 C110 78, 120 78, 120 86 C120 98, 98 100, 96 86 C94 68, 126 64, 132 84 C138 108, 94 118, 84 94 C76 70, 98 48, 122 52"
                fill="none" stroke="${runeColor}" stroke-width="${lvl >= 3 ? 4.5 : 3.2}" stroke-linecap="round"
                opacity="${lvl === 2 ? 0.75 : 1}" />
        ` : ""}
        ${glowOpacity > 0 ? `
          <circle cx="110" cy="86" r="10" fill="#5ce1ff" opacity="${glowOpacity * 0.45}" />
          <circle cx="80" cy="52" r="2.5" fill="#ffd100" opacity="${glowOpacity}" />
          <circle cx="140" cy="52" r="2.5" fill="#ffd100" opacity="${glowOpacity}" />
          <circle cx="110" cy="130" r="2.5" fill="#ffd100" opacity="${glowOpacity}" />
        ` : ""}
      </svg>
    `;
  }

  // Phase 2: World Tree growing out of the forged Hearthstone
  const treeLvl = r.stageIndex - 5; // 0: Seed, 1: Sapling, 2: Bough, 3: Crown, 4: Eternal
  const stars = Math.min(8, r.astralRank || 0);
  const starDots = Array.from({ length: stars }, (_, i) => {
    const angle = (i / Math.max(1, stars)) * Math.PI * 2 - Math.PI / 2;
    const x = 110 + Math.cos(angle) * 78;
    const y = 66 + Math.sin(angle) * 50;
    return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3" fill="#ffd100" />`;
  }).join("");

  return `
    <svg viewBox="0 0 220 170" style="width:100%; max-width:240px; height:auto;">
      <defs>
        <radialGradient id="wt-aura" cx="50%" cy="45%" r="55%">
          <stop offset="0%" stop-color="${treeLvl >= 3 ? "#1eff00" : "#00a8ff"}" stop-opacity="0.22"/>
          <stop offset="100%" stop-color="#0b0d13" stop-opacity="0"/>
        </radialGradient>
      </defs>
      <circle cx="110" cy="76" r="82" fill="url(#wt-aura)" />
      <!-- Mound & Roots -->
      <ellipse cx="110" cy="148" rx="68" ry="12" fill="#182b20" stroke="#2c4a36" stroke-width="1.5" />
      ${treeLvl === 0 ? `
        <!-- Sprout -->
        <path d="M110 132 C110 112, 108 102, 110 92" stroke="#22c55e" stroke-width="4" fill="none" stroke-linecap="round"/>
        <path d="M110 108 C94 102, 90 90, 106 96" fill="#1eff00" opacity="0.85"/>
        <path d="M110 100 C126 94, 130 82, 114 88" fill="#22c55e" opacity="0.9"/>
      ` : ""}
      ${treeLvl === 1 ? `
        <!-- Sapling -->
        <path d="M104 142 Q108 110 110 80 Q112 110 116 142 Z" fill="#6b4c35" />
        <path d="M110 100 L90 84 M110 94 L130 78" stroke="#6b4c35" stroke-width="4" stroke-linecap="round" />
        <circle cx="88" cy="78" r="18" fill="#15803d" opacity="0.9"/>
        <circle cx="132" cy="74" r="18" fill="#16a34a" opacity="0.9"/>
        <circle cx="110" cy="64" r="24" fill="#22c55e" opacity="0.85"/>
      ` : ""}
      ${treeLvl >= 2 ? `
        <!-- Ancient Trunk & Boughs -->
        <path d="M92 146 Q102 114 102 82 L118 82 Q118 114 128 146 Z" fill="#6b4c35" stroke="#4a3321" stroke-width="1.5"/>
        <path d="M104 94 Q78 82 64 74 M116 94 Q142 82 156 74 M110 84 L110 56" stroke="#6b4c35" stroke-width="6" fill="none" stroke-linecap="round"/>
        <circle cx="64" cy="70" r="26" fill="#14532d" />
        <circle cx="156" cy="70" r="26" fill="#14532d" />
        <circle cx="86" cy="56" r="28" fill="#15803d" />
        <circle cx="134" cy="56" r="28" fill="#15803d" />
        <circle cx="110" cy="46" r="32" fill="#16a34a" />
        <circle cx="110" cy="52" r="18" fill="#1eff00" opacity="0.18" />
      ` : ""}
      ${treeLvl >= 3 ? `
        <!-- Glowing Wisps & Canopy Crown -->
        <circle cx="56" cy="46" r="3" fill="#7dd3fc" />
        <circle cx="164" cy="48" r="3" fill="#7dd3fc" />
        <circle cx="110" cy="20" r="3.5" fill="#ffd100" />
        <circle cx="76" cy="88" r="2.5" fill="#ffd100" />
        <circle cx="144" cy="88" r="2.5" fill="#ffd100" />
      ` : ""}
      ${treeLvl >= 4 ? `<ellipse cx="110" cy="64" rx="76" ry="48" fill="none" stroke="rgba(255,209,0,0.28)" stroke-dasharray="5 5" />${starDots}` : ""}
      <!-- Forged Hearthstone glowing at the World Tree roots -->
      <path d="M110 124 C120 125, 125 133, 124 143 C122 151, 116 155, 110 156 C104 155, 98 151, 96 143 C95 133, 100 125, 110 124 Z"
            fill="#1e293b" stroke="#ffd100" stroke-width="1.8" />
      <path d="M110 140 C110 137, 114 137, 114 140 C114 145, 105 146, 105 140 C105 133, 117 132, 118 140"
            fill="none" stroke="#5ce1ff" stroke-width="2" stroke-linecap="round" />
    </svg>
  `;
}
