"use strict";
/*
 * Green Circle TD — web tower defense for speedrungames.net.
 *
 * Faithful to classic WC3 Green Circle TD: creeps spawn from the FOUR CORNERS
 * and follow concentric square rings inward to the center (the "green circle").
 * Leak = a creep reaches the center. Place towers in the gaps between the
 * rings; match damage type to enemy armor. 30 escalating waves to multi-phase bosses.
 *
 * The world is larger than the viewport: pan (drag / WASD / arrows) and zoom
 * (wheel) the field, while the top bar + sidebar stay fixed. Balance tables and
 * path geometry must stay in sync with Brynrg/gctd-server (sim.js).
 *
 * VISUAL IDENTITY — "Iron Rain" (Red Rising / Golden Son inspired): Martian
 * dust & rust trenches, Gold-caste pulseArmor towers, Color-hierarchy units
 * (Red miners → Gray legion → Gold Peerless → Obsidian bosses). Alive FX use
 * a gold/ember ramp (Society power), never candy neon. HUD stays tactical —
 * brass + iron chrome, scarlet danger, gold timer.
 */

// ----------------------------------------------------------------- palette (Iron Rain — Red Rising / Golden Son)
// Tower-type hues remain the gameplay legend (11 distinct fills). World/FX
// chrome below is authored for Mars + Gold Society; enemy `color` is render-only.
const VOID_INNER = "#140806", VOID_OUTER = "#0a0504";                 // Martian night / deep shaft
const DECAY = { hot: "#ffe9a8", core: "#e8c547", mid: "#a67c2a", after: "#5c3d14" }; // Gold / ember "alive" ramp
const BEZEL = "#4a3a32", BRASS = "#c9a35c";                            // oxidized iron + Peerless gold
const RUST = "#8b3a2f", DUST = "#6b4e3d", SCARLET = "#c41e3a";         // Mars surface accents
const THREAT = { warn: "#d98a33", crit: "#a13a2e" };                   // armored/warning · boss/critical
const CALLSIGNS = ["HOWL", "GOLD", "IRON", "DUST"];                    // corner houses / co-op zones

// ----------------------------------------------------------------- data (ported)
// Divine waves take 5% from everything except chaos (the original's own value).
// Measured with a no-cheat bot: at 0.10 a build with no Void won on every
// difficulty and finished faster, because leaks are recoverable and laps grind
// divine creeps down. At 0.05 skipping Void costs time on Normal and loses on
// Intense. CHAOS_FLOOR is softer than the original's 0.02 so a Void still visibly
// contributes on ordinary waves; the bot was insensitive to it.
const DIVINE_FLOOR = 0.05, CHAOS_FLOOR = 0.35;
const ARMOR_MATRIX = {
  // Flattened to the WC3 original's real spread (war3mapMisc.txt, verified
  // byte-for-byte — see WC3-COMPARISON.md). Ordinary cells sit in 0.75-1.30, so
  // picking the wrong tower costs ~25%, not the 65% our old 0.35-2.00 table did.
  //
  // The two extremes carry the design. `divine` takes DIVINE_FLOOR from
  // everything, and `chaos` is the one key that opens it: full damage on divine,
  // CHAOS_FLOOR on everything else. Void stops being a generically strong late
  // tower and becomes a situational must-have on known waves.
  //            light  medium  heavy  fortified  hero   divine
  pierce: { light: 1.30, medium: 0.90, heavy: 1.00, fortified: 0.80, hero: 0.80, divine: DIVINE_FLOOR },
  siege:  { light: 0.95, medium: 0.90, heavy: 1.00, fortified: 1.25, hero: 0.90, divine: DIVINE_FLOOR },
  magic:  { light: 1.10, medium: 0.85, heavy: 1.30, fortified: 0.75, hero: 0.85, divine: DIVINE_FLOOR },
  normal: { light: 1.00, medium: 1.15, heavy: 0.95, fortified: 0.85, hero: 1.00, divine: DIVINE_FLOOR },
  chaos:  { light: CHAOS_FLOOR, medium: CHAOS_FLOOR, heavy: CHAOS_FLOOR, fortified: CHAOS_FLOOR, hero: CHAOS_FLOOR, divine: 1.00 },
};

// Enemy `color` = Color caste (render-only). Archetypes stay legible via shapes
// in drawCreep; hues echo Society hierarchy from Red Rising.
const ENEMIES = {
  Normal:    { color: "#c41e3a", count_bonus: 0,  health_mult: 1.0,  speed_mult: 1.0,  bounty_bonus: 0,  flags: [], armor: "medium" },      // Red
  Swift:     { color: "#e85d04", count_bonus: 1,  health_mult: 0.85, speed_mult: 1.34, bounty_bonus: 1,  flags: [], armor: "light" },       // Orange
  Armored:   { color: "#8a9299", count_bonus: -1, health_mult: 1.75, speed_mult: 0.82, bounty_bonus: 5,  flags: [], armor: "heavy" },       // Gray
  Swarm:     { color: "#9a3412", count_bonus: 5,  health_mult: 0.62, speed_mult: 1.08, bounty_bonus: 0,  flags: [], armor: "light" },       // Brown
  Air:       { color: "#3b82c4", count_bonus: 0,  health_mult: 0.95, speed_mult: 1.18, bounty_bonus: 3,  flags: ["air"], armor: "light" }, // Blue
  Immune:    { color: "#c8cdd4", count_bonus: -1, health_mult: 1.25, speed_mult: 0.95, bounty_bonus: 4,  flags: ["immune"], armor: "fortified" }, // Silver/White
  Invisible: { color: "#db7093", count_bonus: 0,  health_mult: 1.05, speed_mult: 1.04, bounty_bonus: 6,  flags: ["invisible"], armor: "medium" }, // Pink
  Hero:      { color: "#e8c547", count_bonus: -3, health_mult: 2.65, speed_mult: 0.82, bounty_bonus: 12, flags: ["hero"], armor: "hero" },  // Gold
  Boss:      { color: "#2a2428", count_bonus: -4, health_mult: 4.2,  speed_mult: 0.72, bounty_bonus: 20, flags: ["boss", "immune"], armor: "fortified" }, // Obsidian
};

const RANGE_SCALE = 0.78;
const T = (o) => ({ ...o, range: (o.range || 0) * RANGE_SCALE });
const TOWERS = {
  basic:    T({ name: "Basic",   key: "1", range: 200, damage: 25, cd: 30, cost: 100, color: "#6b8f71",  dtype: "normal", desc: "Normal dmg, cheap" }),
  sniper:   T({ name: "Sniper",  key: "2", range: 350, damage: 75, cd: 90, cost: 200, color: "#5eb0d4", dtype: "pierce", canAir: true, desc: "Long-range pierce · ✈" }),
  rapid:    T({ name: "Rapid",   key: "3", range: 120, damage: 10, cd: 10, cost: 150, color: "#e07a3a", dtype: "pierce", canAir: true, desc: "Fast pierce · ✈" }),
  splash:   T({ name: "Splash",  key: "4", range: 180, damage: 40, cd: 60, cost: 180, color: "#9b6bb8", dtype: "siege", splash: 80, desc: "Siege AoE" }),
  frost:    T({ name: "Frost",   key: "5", range: 175, damage: 14, cd: 34, cost: 165, color: "#7eb6d9",dtype: "magic", slow: 0.55, slowDur: 95, canAir: true, desc: "Magic · slows 55% · ✈" }),
  poison:   T({ name: "Poison",  key: "6", range: 185, damage: 12, cd: 36, cost: 145, color: "#6aab45", dtype: "magic", poison: 4, poisonDur: 140, desc: "Magic + poison DoT" }),
  detector: T({ name: "Detector",key: "7", range: 230, damage: 8,  cd: 24, cost: 125, color: "#e8c547", dtype: "normal", detect: true, desc: "Reveals invisible" }),
  damage_aura: T({ name: "Dmg Aura", key: "8", range: 0, damage: 0, cd: 0, cost: 220, color: "#c41e3a",   dtype: null, aura: { type: "dmg", radius: 160, value: 0.20 }, desc: "+20% dmg nearby" }),
  speed_aura:  T({ name: "Spd Aura", key: "9", range: 0, damage: 0, cd: 0, cost: 200, color: "#d4a84b",  dtype: null, aura: { type: "cd", radius: 150, value: 0.15 }, desc: "-15% cooldown nearby" }),
  mint:        T({ name: "Mint",    key: "0", range: 0, damage: 0, cd: 0, cost: 150, color: "#f0d060", dtype: null, income: 8, desc: "+8g per wave cleared" }),
  void:        T({ name: "Void",    key: "v", range: 155, damage: 32, cd: 50, cost: 240, color: "#8b5cf6", dtype: "chaos", desc: "Chaos — the key to divine waves" }),
};

// ---- tower progression: linear Lv1→2→3, then a 3-way specialization
const MAX_LEVEL = 3;
const AUTO_WAVE_DELAY = 2.5; // game-seconds after the last live wave clears before auto-send
const LVL = [null, { dmg: 1.0, rng: 1.0, cd: 1.0 }, { dmg: 1.7, rng: 1.08, cd: 0.88 }, { dmg: 2.6, rng: 1.16, cd: 0.80 }];
function scaled(base, level) {
  const m = LVL[level], k = level - 1, s = { ...base };
  if (s.damage) s.damage = Math.round(s.damage * m.dmg);
  if (s.range) s.range = Math.round(s.range * m.rng);
  if (s.cd) s.cd = Math.max(4, Math.round(s.cd * m.cd));
  if (s.splash) s.splash = Math.round(s.splash * (1 + k * 0.12));
  if (s.poison) s.poison = +(s.poison * (1 + k * 0.6)).toFixed(1);
  if (s.poisonDur) s.poisonDur = Math.round(s.poisonDur * (1 + k * 0.15));
  if (s.slowDur) s.slowDur = Math.round(s.slowDur * (1 + k * 0.15));
  if (s.aura) s.aura = { ...s.aura, radius: Math.round(s.aura.radius * (1 + k * 0.12)), value: +(s.aura.value * (1 + k * 0.45)).toFixed(3) };
  if (s.income) s.income = Math.round(s.income * (1 + k * 0.5)); // Lv1: 8g, Lv2: 12g, Lv3: 16g
  return s;
}
// each spec takes the Lv3 stat object and returns a specialized copy (3 niches per family)
const SPECS = {
  basic: [
    { id: "gatling", name: "Gatling", desc: "Pierce spray · high RoF", mod: (s) => ({ ...s, cd: Math.max(4, Math.round(s.cd * 0.38)), damage: Math.round(s.damage * 0.5), range: Math.round(s.range * 1.05), dtype: "pierce" }) },
    { id: "cannon", name: "Cannon", desc: "Siege splash shells", mod: (s) => ({ ...s, splash: 100, damage: Math.round(s.damage * 1.55), cd: Math.round(s.cd * 1.55), dtype: "siege" }) },
    { id: "bulwark", name: "Bulwark", desc: "Heavy normal punches", mod: (s) => ({ ...s, damage: Math.round(s.damage * 1.85), cd: Math.round(s.cd * 1.25), range: Math.round(s.range * 1.12), dtype: "normal" }) },
  ],
  sniper: [
    { id: "railgun", name: "Railgun", desc: "Massive single pierce", mod: (s) => ({ ...s, damage: Math.round(s.damage * 2.15), range: Math.round(s.range * 1.3), cd: Math.round(s.cd * 1.65) }) },
    { id: "marksman", name: "Marksman", desc: "3-target volley", mod: (s) => ({ ...s, multishot: 3, damage: Math.round(s.damage * 0.65), cd: Math.max(4, Math.round(s.cd * 0.8)) }) },
    { id: "falcon", name: "Falcon", desc: "AA hunter · faster fire · ✈", mod: (s) => ({ ...s, canAir: true, damage: Math.round(s.damage * 1.15), cd: Math.max(4, Math.round(s.cd * 0.7)), range: Math.round(s.range * 1.1) }) },
  ],
  rapid: [
    { id: "tempest", name: "Tempest", desc: "Dual-stream AA · ✈", mod: (s) => ({ ...s, multishot: 2, cd: Math.max(3, Math.round(s.cd * 0.65)), canAir: true }) },
    { id: "shredder", name: "Shredder", desc: "Siege AA shred · ✈", mod: (s) => ({ ...s, dtype: "siege", damage: Math.round(s.damage * 1.7), cd: Math.round(s.cd * 1.25), canAir: true }) },
    { id: "needle", name: "Needle", desc: "Ultra-fast pierce · ✈", mod: (s) => ({ ...s, cd: Math.max(2, Math.round(s.cd * 0.45)), damage: Math.round(s.damage * 0.75), range: Math.round(s.range * 1.2), canAir: true, dtype: "pierce" }) },
  ],
  splash: [
    { id: "mortar", name: "Mortar", desc: "Long-range artillery", mod: (s) => ({ ...s, splash: Math.round(s.splash * 1.55), range: Math.round(s.range * 1.4), damage: Math.round(s.damage * 1.15), cd: Math.round(s.cd * 1.15) }) },
    { id: "inferno", name: "Inferno", desc: "Napalm DoT splash", mod: (s) => ({ ...s, poison: 10, poisonDur: 160, damage: Math.round(s.damage * 0.9) }) },
    { id: "cluster", name: "Cluster", desc: "Wider softer blast", mod: (s) => ({ ...s, splash: Math.round(s.splash * 2.0), damage: Math.round(s.damage * 0.75), cd: Math.max(4, Math.round(s.cd * 0.85)) }) },
  ],
  frost: [
    { id: "glacier", name: "Glacier", desc: "AoE deep chill · ✈", mod: (s) => ({ ...s, splash: 130, slow: 0.65, slowDur: Math.round(s.slowDur * 1.2) }) },
    { id: "shatter", name: "Shatter", desc: "Heavy magic spike", mod: (s) => ({ ...s, damage: Math.round(s.damage * 2.5), slow: 0.4, cd: Math.round(s.cd * 1.2) }) },
    { id: "rime", name: "Rime", desc: "Longer freeze · less dmg · ✈", mod: (s) => ({ ...s, slow: 0.7, slowDur: Math.round(s.slowDur * 1.8), damage: Math.round(s.damage * 0.7), range: Math.round(s.range * 1.15) }) },
  ],
  poison: [
    { id: "plague", name: "Plague", desc: "Contagion splash", mod: (s) => ({ ...s, splash: 120, poison: +(s.poison * 1.2).toFixed(1) }) },
    { id: "venom", name: "Venom", desc: "Potent fast toxin", mod: (s) => ({ ...s, poison: +(s.poison * 2.5).toFixed(1), poisonDur: Math.round(s.poisonDur * 1.25), cd: Math.max(4, Math.round(s.cd * 0.85)) }) },
    { id: "blight", name: "Blight", desc: "Lingering cloud DoT", mod: (s) => ({ ...s, poison: +(s.poison * 1.4).toFixed(1), poisonDur: Math.round(s.poisonDur * 2.0), splash: 70 }) },
  ],
  void: [
    { id: "obliterator", name: "Obliterator", desc: "Massive chaos burst", mod: (s) => ({ ...s, damage: Math.round(s.damage * 2.5), cd: Math.round(s.cd * 1.7) }) },
    { id: "voidstorm", name: "Voidstorm", desc: "Rapid chaos barrage", mod: (s) => ({ ...s, cd: Math.max(3, Math.round(s.cd * 0.36)), damage: Math.round(s.damage * 0.55), multishot: 2 }) },
    { id: "rift", name: "Rift", desc: "Chaos splash nova", mod: (s) => ({ ...s, splash: 100, damage: Math.round(s.damage * 1.35), cd: Math.round(s.cd * 1.15) }) },
  ],
  detector: [
    { id: "sentinel", name: "Sentinel", desc: "Long detect + punch", mod: (s) => ({ ...s, range: Math.round(s.range * 1.4), detect: true, damage: Math.round(s.damage * 1.5) }) },
    { id: "pulse", name: "Pulse", desc: "Detect + splash ping", mod: (s) => ({ ...s, splash: 95, damage: Math.round(s.damage * 1.25), detect: true }) },
    { id: "oracle", name: "Oracle", desc: "Huge radius · soft hits", mod: (s) => ({ ...s, range: Math.round(s.range * 1.7), detect: true, damage: Math.round(s.damage * 0.85), cd: Math.max(4, Math.round(s.cd * 0.75)) }) },
  ],
  damage_aura: [
    { id: "warhorn", name: "Warhorn", desc: "Stronger wider dmg aura", mod: (s) => ({ ...s, aura: { ...s.aura, value: +(s.aura.value * 1.55).toFixed(3), radius: Math.round(s.aura.radius * 1.25) } }) },
    { id: "overcharge", name: "Overcharge", desc: "Aura + light shots", mod: (s) => ({ ...s, aura: { ...s.aura, value: +(s.aura.value * 1.25).toFixed(3) }, damage: 14, cd: 36, dtype: "normal", range: Math.round((s.aura?.radius || 160) * 0.7) }) },
    { id: "bloodlust", name: "Bloodlust", desc: "Tight high-fury aura", mod: (s) => ({ ...s, aura: { type: "dmg", radius: Math.round(s.aura.radius * 0.75), value: Math.min(0.45, +(s.aura.value * 1.75).toFixed(3)) } }) },
  ],
  speed_aura: [
    { id: "chrono", name: "Chrono", desc: "Stronger wider haste", mod: (s) => ({ ...s, aura: { ...s.aura, value: +(s.aura.value * 1.5).toFixed(3), radius: Math.round(s.aura.radius * 1.2) } }) },
    { id: "haste", name: "Haste", desc: "Tighter hotter haste", mod: (s) => ({ ...s, aura: { type: "cd", radius: Math.round(s.aura.radius * 0.85), value: Math.min(0.38, +(s.aura.value * 1.35).toFixed(3)) } }) },
    { id: "momentum", name: "Momentum", desc: "Haste + light AA ping · ✈", mod: (s) => ({ ...s, aura: { ...s.aura, value: +(s.aura.value * 1.2).toFixed(3) }, damage: 8, cd: 28, dtype: "pierce", range: Math.round((s.aura?.radius || 150) * 0.65), canAir: true }) },
  ],
  mint: [
    { id: "vault", name: "Vault", desc: "Big wave income", mod: (s) => ({ ...s, income: Math.round(s.income * 1.85) }) },
    { id: "bourse", name: "Bourse", desc: "Income + light defense", mod: (s) => ({ ...s, income: Math.round(s.income * 1.3), range: 145, damage: 12, cd: 32, dtype: "normal" }) },
    { id: "syndicate", name: "Syndicate", desc: "Income + pierce watch", mod: (s) => ({ ...s, income: Math.round(s.income * 1.4), range: 155, damage: 9, cd: 28, dtype: "pierce" }) },
  ],
};
function statsFor(type, level, spec) {
  let s = scaled(TOWERS[type], level);
  if (spec && SPECS[type]) { const sp = SPECS[type].find((x) => x.id === spec); if (sp) s = sp.mod(s); }
  return s;
}
const hasSpec = (type) => !!SPECS[type];
const upgradeCost = (type, level) => Math.round(TOWERS[type].cost * (level === 1 ? 0.8 : 1.3)); // level → level+1
const specCost = (type) => Math.round(TOWERS[type].cost * 2.0);

const WAVES = [
  { id: 1, name: "First Light", hint: "Light infantry. Build any tower.", reward: 50, spawns: [{ e: "Normal", n: 8, iv: 0.7, at: 0 }] },
  { id: 2, name: "Patrol", hint: "Two corners. Spread your defenses.", reward: 60, spawns: [{ e: "Normal", n: 10, iv: 0.7, at: 0 }, { e: "Normal", n: 10, iv: 0.7, at: 2 }] },
  { id: 3, name: "Swift Strike", hint: "Fast enemies. Freeze or pierce them.", reward: 55, spawns: [{ e: "Swift", n: 12, iv: 0.5, at: 0 }] },
  { id: 4, name: "First Mass", hint: "Swarm of small enemies. AoE shines.", reward: 55, spawns: [{ e: "Swarm", n: 18, iv: 0.3, at: 0 }] },
  { id: 5, name: "Iron Probe", hint: "DIVINE — Void does full damage. Everything else does 5%.", armor: "divine", reward: 70, spawns: [{ e: "Armored", n: 8, iv: 0.8, at: 0 }] },
  { id: 6, name: "Choirs", hint: "Mixed speed. Balance your army.", reward: 65, spawns: [{ e: "Normal", n: 10, iv: 0.7, at: 0 }, { e: "Swift", n: 4, iv: 0.4, at: 3 }] },
  { id: 7, name: "The Steel Tide", hint: "Heavy mass. Magic hits hardest.", reward: 80, spawns: [{ e: "Armored", n: 14, iv: 0.8, at: 0 }, { e: "Armored", n: 3, iv: 1.6, at: 5 }] },
  { id: 8, name: "Ghost Patrol", hint: "Invisible enemies. Build a Detector.", reward: 65, spawns: [{ e: "Invisible", n: 6, iv: 0.9, at: 0 }, { e: "Normal", n: 4, iv: 0.7, at: 2 }] },
  { id: 9, name: "Pyre Air", hint: "Flying enemies.", reward: 70, spawns: [{ e: "Air", n: 10, iv: 0.6, at: 0 }] },
  { id: 10, name: "First Sentinel", hint: "BOSS — a single powerful foe with escorts.", boss: true, reward: 250, spawns: [{ e: "Boss", n: 1, iv: 0, at: 0 }, { e: "Normal", n: 6, iv: 0.7, at: 0.5 }] },
  { id: 11, name: "Frost Burn", hint: "Immune to slow. Frost loses its edge.", reward: 75, spawns: [{ e: "Immune", n: 12, iv: 0.7, at: 0 }] },
  { id: 12, name: "Razor Wing", hint: "Fast flyers. Sniper/Frost help.", reward: 80, spawns: [{ e: "Air", n: 14, iv: 0.4, at: 0 }] },
  { id: 13, name: "Ghost Stampede", hint: "DIVINE — Void does full damage. Everything else does 5%.", armor: "divine", reward: 85, spawns: [{ e: "Invisible", n: 12, iv: 0.4, at: 0 }, { e: "Swift", n: 8, iv: 0.3, at: 2 }] },
  { id: 14, name: "Dread Cavalry", hint: "Heavy + swift. Diversify.", reward: 80, spawns: [{ e: "Armored", n: 8, iv: 0.8, at: 0 }, { e: "Swift", n: 4, iv: 0.4, at: 4 }] },
  { id: 15, name: "Bound Watchers", hint: "Flyer pairs. Anti-air mandatory.", reward: 90, spawns: [{ e: "Air", n: 8, iv: 0.7, at: 0 }, { e: "Air", n: 4, iv: 0.7, at: 0 }] },
  { id: 16, name: "The Pulse", hint: "Immune + invisible. Detector + non-slow.", reward: 85, spawns: [{ e: "Immune", n: 5, iv: 0.9, at: 0 }, { e: "Invisible", n: 3, iv: 0.9, at: 0 }] },
  { id: 17, name: "The Bound Flame", hint: "Hero creeps from many corners.", reward: 250, spawns: [{ e: "Hero", n: 4, iv: 4.0, at: 0 }, { e: "Hero", n: 4, iv: 4.0, at: 1 }] },
  { id: 18, name: "Ash Swarm", hint: "Swarm of flyers. AoE + anti-air.", reward: 90, spawns: [{ e: "Air", n: 24, iv: 0.25, at: 0 }] },
  { id: 19, name: "Iron Ghosts", hint: "Invisible mass. Detector + Normal damage.", reward: 95, spawns: [{ e: "Invisible", n: 10, iv: 0.7, at: 0 }] },
  { id: 20, name: "The Verdant Maw", hint: "MEGA BOSS.", boss: true, reward: 500, spawns: [{ e: "Armored", n: 6, iv: 0.6, at: 0 }, { e: "Invisible", n: 4, iv: 0.6, at: 0 }, { e: "Boss", n: 1, iv: 0, at: 4 }] },
  { id: 21, name: "Hollow March", hint: "DIVINE — Void does full damage. Everything else does 5%.", armor: "divine", reward: 100, spawns: [{ e: "Hero", n: 1, iv: 0, at: 0 }, { e: "Swarm", n: 18, iv: 0.25, at: 1 }] },
  { id: 22, name: "Spectral Wing", hint: "Flyers. Detector + Sniper.", reward: 95, spawns: [{ e: "Air", n: 12, iv: 0.5, at: 0 }] },
  { id: 23, name: "The Brand", hint: "Fortified and immune. Siege hits hardest; no slow or poison.", reward: 100, spawns: [{ e: "Immune", n: 10, iv: 0.7, at: 0 }] },
  { id: 24, name: "Storm Tide", hint: "All four corners flooding. Defend everywhere.", reward: 120, spawns: [{ e: "Normal", n: 8, iv: 0.5, at: 0 }, { e: "Swift", n: 8, iv: 0.5, at: 0 }, { e: "Armored", n: 8, iv: 0.5, at: 0 }, { e: "Swarm", n: 8, iv: 0.5, at: 0 }] },
  { id: 25, name: "The Crucible", hint: "Mixed armor, all corners. Raw damage beats matching here.", reward: 130, spawns: [{ e: "Normal", n: 6, iv: 0.5, at: 0 }, { e: "Swift", n: 6, iv: 0.5, at: 0 }, { e: "Armored", n: 6, iv: 0.5, at: 0 }, { e: "Immune", n: 6, iv: 0.5, at: 0 }] },
  { id: 26, name: "Final Sentinels", hint: "Heroes + escorts.", reward: 150, spawns: [{ e: "Hero", n: 4, iv: 3.0, at: 0 }, { e: "Hero", n: 4, iv: 3.0, at: 0 }, { e: "Armored", n: 8, iv: 0.5, at: 2 }] },
  { id: 27, name: "The Long Dark", hint: "DIVINE — Void does full damage. Everything else does 5%.", armor: "divine", reward: 120, spawns: [{ e: "Immune", n: 8, iv: 0.5, at: 0 }, { e: "Invisible", n: 8, iv: 0.4, at: 0 }] },
  { id: 28, name: "Sky Plague", hint: "Flyers + fast.", reward: 110, spawns: [{ e: "Air", n: 10, iv: 0.4, at: 0 }, { e: "Swift", n: 4, iv: 0.3, at: 2 }] },
  { id: 29, name: "The Coronation", hint: "Heroes from every corner + swarm.", reward: 200, spawns: [{ e: "Hero", n: 5, iv: 3.0, at: 0 }, { e: "Hero", n: 5, iv: 3.0, at: 0 }, { e: "Swarm", n: 20, iv: 0.2, at: 1 }] },
  { id: 30, name: "The Pale Crown", hint: "FINAL BOSS.", boss: true, reward: 1000, spawns: [{ e: "Boss", n: 1, iv: 0, at: 0 }, { e: "Armored", n: 6, iv: 0.5, at: 3 }, { e: "Invisible", n: 4, iv: 0.5, at: 3 }, { e: "Hero", n: 2, iv: 2.0, at: 5 }] },
];


// ----------------------------------------------------------------- world geometry
// TABLES: keep in sync with gctd-server/sim.js (path + economy + difficulty).
const WORLD = 1600;            // square world (px), larger than the viewport
const CENTER = { x: WORLD / 2, y: WORLD / 2 };
const CELL = 40, GRID = WORLD / CELL;
const PATH_W = 34;             // visual path width
const TOWER_PAD = 36;          // drawn pad size (CELL is 40 — leaves a 2px gutter)
const PATH_CLEAR = 28;         // min distance from any path to build
const BASE_SPEED = 145;        // px/s before speed_mult (~70s track after P2 tune)

// Protocol rules version — must equal gctd-server's RULES_VERSION. net.js sends
// it on create/join; a mismatch is refused with a "reload this page" message
// rather than letting a stale tab play by the old rules.
const RULES_VERSION = 4;
const START_GOLD = 250;
const SELL_RATE = 0.7;        // refund fraction of `invested` — keep in sync with gctd-server/sim.js

// ---- Overrun (replaces the old one-way lives counter) -----------------------
// Ported from the WC3 original, which has no lives at all: a creep that gets
// past you joins a shared pool and keeps circling, and KILLING it takes its
// weight back off the meter. A leak is a debt you can pay, not permanent damage.
// See WC3-COMPARISON.md. Keep every constant here in sync with gctd-server/sim.js.
const OVERRUN_MAX = 60;       // weights are the old leak costs, so this is ~4 waves of standing leaks
const LEAK_WEIGHT = { boss: 10, hero: 4, other: 1 };
const LAP_RAMP = 1.6;         // a creep you never kill gets heavier each lap...
const LAP_RAMP_CAP = OVERRUN_MAX; // ...uncapped in effect: ONE un-killable creep must be
                                  // able to end the run on its own, or a lone air leaker
                                  // with no AA hangs the game (never lost, never won).
                                  // Normal creep tops out on lap 10, boss on lap 5.
const LAP_DESPAWN = 12;       // pure array bound — the ramp ends the run before this
const leakWeight = (en) =>
  (en.flags.includes("boss") ? LEAK_WEIGHT.boss : en.flags.includes("hero") ? LEAK_WEIGHT.hero : LEAK_WEIGHT.other)
  // `laps` counts completed laps, so the FIRST leak is base weight and the
  // ramp only starts biting on the second time round.
  * Math.min(LAP_RAMP_CAP, Math.pow(LAP_RAMP, Math.max(0, (en.laps || 0) - 1)));
const PB_KEY = "speedrungames:green-circle-td:pb:v3";  // v3 rules — not comparable to v2 times
const SPEED_KEY = "speedrungames:green-circle-td:speed:v3";  // 1×/2×/3× chosen speed, restored on load
const MIN_ZOOM = 0.35, MAX_ZOOM = 2.2;

const DIFFICULTY = {
  normal:  { hp: 1.0, gold: 1.0, bounty: 1.0 },
  hard:    { hp: 1.25, gold: 0.9, bounty: 0.95 },
  intense: { hp: 1.55, gold: 0.8, bounty: 0.9 },
};
const PRIORITIES = ["furthest", "closest", "strongest", "weakest"];
// Armour legend, shared by the live wave pill and the next-wave preview.
// Distinct from PLAYER_COLORS and THREAT (never reuse those two families for an
// unrelated legend) — same tactical-instrument tonal family though.
const ARMOR_INFO = {
  light:     { color: "#8fd0c9", counter: "Pierce best" },
  medium:    { color: "#a8d98f", counter: "Normal best" },
  heavy:     { color: "#c9a35c", counter: "Magic best" },
  fortified: { color: "#9aa8c4", counter: "Siege best" },
  hero:      { color: "#e8c468", counter: "Normal best" },
  divine:    { color: "#e0a8d8", counter: "CHAOS ONLY" },
};
// Flag badges used wherever an enemy's special rules need to be glanceable.
const FLAG_BADGE = {
  air:       { icon: "✈", label: "Air — only Sniper / Rapid / Frost reach it" },
  invisible: { icon: "◌", label: "Invisible — needs a Detector in range" },
  immune:    { icon: "⊘", label: "Immune — ignores slow and poison" },
  hero:      { icon: "★", label: "Hero — adds 4 overrun if it gets past you" },
  boss:      { icon: "☠", label: "Boss — adds 10 overrun if it gets past you" },
};
function mulberry32(a) {
  return function () {
    a |= 0; a = a + 0x6D2B79F5 | 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
  };
}

// ---- The maze --------------------------------------------------------
// Concentric square rings: spawn at a corner, full lap, L-notch inward, repeat,
// then axis-aligned approach to the green circle. Fork 0 = CW, fork 1 = CCW
// (seeded junction variance). All streams share the same rings so every creep
// passes every player zone.
const MAZE_IN = 200;
const MAZE_STEP = 220;
const cornersAt = (i) => [[i, i], [WORLD - i, i], [WORLD - i, WORLD - i], [i, WORLD - i]]; // CW: NW,NE,SE,SW

function mazeInsets() {
  const out = [];
  for (let inset = MAZE_IN; WORLD - 2 * inset > MAZE_STEP * 1.4; inset += MAZE_STEP) out.push(inset);
  return out;
}

function loopPath(k, fork = 0) {
  const pts = [];
  const ins = mazeInsets();
  const dir = fork ? -1 : 1;
  for (let ri = 0; ri < ins.length; ri++) {
    const c = cornersAt(ins[ri]);
    for (let j = 0; j <= 4; j++) pts.push(c[((k + dir * j) % 4 + 4) % 4]);
    if (ri < ins.length - 1) {
      const at = c[k], from = c[((k - dir) % 4 + 4) % 4], next = cornersAt(ins[ri + 1])[k];
      const arrX = Math.sign(at[0] - from[0]);
      const dx = next[0] - at[0], dy = next[1] - at[1];
      const midH = [at[0] + dx, at[1]], midV = [at[0], at[1] + dy];
      const hRev = dx !== 0 && Math.sign(dx) === -arrX;
      pts.push(hRev ? midV : midH);
    }
  }
  const last = pts[pts.length - 1];
  const from = pts[pts.length - 2];
  const arrX = Math.sign(last[0] - from[0]);
  const dx = CENTER.x - last[0], dy = CENTER.y - last[1];
  const midH = [last[0] + dx, last[1]], midV = [last[0], last[1] + dy];
  const hRev = dx !== 0 && Math.sign(dx) === -arrX;
  const mid = hRev ? midV : midH;
  if (mid[0] !== last[0] || mid[1] !== last[1]) pts.push(mid);
  const p = pts[pts.length - 1];
  if (p[0] !== CENTER.x || p[1] !== CENTER.y) pts.push([CENTER.x, CENTER.y]);
  return pts;
}
const PATH_VARIANTS = [0, 1, 2, 3].map((k) => [loopPath(k, 0), loopPath(k, 1)]);
// A full run's worth of the server's raw `prog` units (it sends
// `wp * 10000 - distToNext`), used to turn netProg back into a 0..1 fraction.
const NET_PROG_FULL = Math.max(...PATH_VARIANTS.flat().map((p) => (p.length - 1) * 10000));
const PATHS = PATH_VARIANTS.map((v) => v[0]);
const ENTRIES = cornersAt(MAZE_IN);

function pathHash() {
  let h = 0;
  for (const variants of PATH_VARIANTS)
    for (const path of variants)
      for (const [x, y] of path)
        h = ((h * 31 + (x | 0)) * 31 + (y | 0)) | 0;
  return h >>> 0;
}

// Starter pockets + inner landmarks (WC3 "where your worker starts").
const POSITIONS = (() => {
  const oc = cornersAt(MAZE_IN), mid = MAZE_IN + MAZE_STEP, lo = mid, hi = WORLD - mid;
  return [
    { x: oc[0][0] + 70, y: oc[0][1] + 70 }, { x: oc[1][0] - 70, y: oc[1][1] + 70 },
    { x: oc[2][0] - 70, y: oc[2][1] - 70 }, { x: oc[3][0] + 70, y: oc[3][1] - 70 },
    { x: CENTER.x, y: lo + 80 }, { x: hi - 80, y: CENTER.y },
    { x: CENTER.x, y: hi - 80 }, { x: lo + 80, y: CENTER.y },
  ];
})();

// Motion tokens (Sector Scope) — wall-clock vs sim-tied handled at call sites.
const MOTION = { snap: 0.1, servo: 0.22, pulse: 1.1, sweep: 5, event: 0.7 };

// ----------------------------------------------------------------- helpers
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const nowMs = () => performance.now();
function fmt(ms) {
  if (ms < 0) ms = 0;
  const m = Math.floor(ms / 60000), s = Math.floor((ms % 60000) / 1000), x = Math.floor(ms % 1000);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${String(x).padStart(3, "0")}`;
}
function distToSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy || 1;
  let t = ((px - ax) * dx + (py - ay) * dy) / l2;
  t = clamp(t, 0, 1);
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}
function distToPaths(px, py) {
  let m = Infinity;
  for (const variants of PATH_VARIANTS)
    for (const path of variants)
      for (let i = 0; i < path.length - 1; i++)
        m = Math.min(m, distToSeg(px, py, path[i][0], path[i][1], path[i + 1][0], path[i + 1][1]));
  return m;
}
const loadPB = () => { try { const v = localStorage.getItem(PB_KEY); return v ? +v : null; } catch { return null; } };
const savePB = (ms) => { try { localStorage.setItem(PB_KEY, String(ms)); } catch {} };

// ----------------------------------------------------------------- multiplayer
// Player identity — ring/outline/corner-tick ONLY, never a fill (see palette).
const PLAYER_COLORS = ["#e8e3d3", "#5a7a9a", "#9a7bb0", "#6a9a7a"]; // chalk · china-blue · muted violet · muted sage
function cellOwner(c, r, numPlayers) {
  if (numPlayers <= 1) return 0;
  const half = GRID / 2;
  if (numPlayers === 2) return c < half ? 0 : 1;
  if (numPlayers === 3) return r < half ? (c < half ? 0 : 1) : 2;
  return r < half ? (c < half ? 0 : 1) : (c < half ? 3 : 2);
}

// ----------------------------------------------------------------- sfx
// Tiny WebAudio synth (game-feel layer): no assets, no network, all sounds are
// short envelope blips. Context is created lazily on the first user gesture
// (browser autoplay policy). M toggles mute (persisted). Kill blips are
// rate-limited so 3× speed doesn't turn mass kills into a buzz.
const SFX = (() => {
  let ac = null, master = null, lastKill = 0;
  let muted = false;
  try { muted = localStorage.getItem("gctd.muted") === "1"; } catch { /* private mode */ }
  const ensure = () => {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!ac) {
      ac = new AC();
      master = ac.createGain();
      master.gain.value = muted ? 0 : 0.5;
      master.connect(ac.destination);
    }
    if (ac.state === "suspended") ac.resume();
    return ac;
  };
  // One blip: pitch glides f0→f1 over dur with an exponential fade-out.
  const blip = (f0, f1, dur, type = "square", g = 0.2, delay = 0) => {
    if (muted || !ensure()) return;
    const t0 = ac.currentTime + delay;
    const o = ac.createOscillator(), gn = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(Math.max(1, f0), t0);
    o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t0 + dur);
    gn.gain.setValueAtTime(g, t0);
    gn.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    o.connect(gn); gn.connect(master);
    o.start(t0); o.stop(t0 + dur + 0.02);
  };
  window.addEventListener("pointerdown", ensure, { once: true });
  window.addEventListener("keydown", ensure, { once: true });
  return {
    toggleMute() {
      muted = !muted;
      try { localStorage.setItem("gctd.muted", muted ? "1" : "0"); } catch { /* ignore */ }
      if (master) master.gain.value = muted ? 0 : 0.5;
      return muted;
    },
    isMuted: () => muted,
    kill() {
      const n = performance.now();
      if (n - lastKill < 35) return; // rate-limit at high game speed
      lastKill = n;
      blip(620 + Math.random() * 160, 210, 0.09, "square", 0.09);
    },
    boss() { blip(170, 38, 0.5, "sawtooth", 0.3); blip(85, 30, 0.62, "triangle", 0.24, 0.05); },
    leak() { blip(460, 115, 0.26, "sawtooth", 0.24); blip(340, 85, 0.3, "sawtooth", 0.2, 0.12); },
    place() { blip(215, 340, 0.07, "triangle", 0.2); },
    deny() { blip(190, 120, 0.1, "square", 0.12); },
    upgrade() { blip(392, 659, 0.1, "triangle", 0.2); blip(523, 784, 0.12, "triangle", 0.14, 0.06); },
    wave() { blip(330, 494, 0.12, "square", 0.14); },
    win() { [523, 659, 784, 1047].forEach((f, i) => blip(f, f, 0.16, "triangle", 0.18, i * 0.12)); },
    lose() { [392, 330, 262, 196].forEach((f, i) => blip(f, f * 0.94, 0.2, "sawtooth", 0.18, i * 0.14)); },
  };
})();

// ----------------------------------------------------------------- game
class Game {
  get gold() { return this.players?.[this.activePlayer]?.gold ?? 0; }
  set gold(v) { if (this.players?.[this.activePlayer]) this.players[this.activePlayer].gold = v; }

  constructor() {
    this.canvas = document.getElementById("gameCanvas");
    this.ctx = this.canvas.getContext("2d");
    this.stage = document.getElementById("stage");
    this.dpr = 1; this.cssW = 0; this.cssH = 0;
    this.cam = { x: 0, y: 0, zoom: 1 };
    this.keys = new Set();
    this.hoverWorld = null;
    this.speed = 1;             // 1× / 2× / 3× game speed (persists across restarts)
    this.numPlayers = 1;
    this.difficulty = "normal";
    this.fixedPath = false;
    this.reducedMotion = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    try {
      const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
      if (mq.addEventListener) mq.addEventListener("change", (e) => { this.reducedMotion = e.matches; });
    } catch {}
    // Sector Scope rendering: a cached world-space layer for everything static
    // (rings/bezel/paths/border), a screen-space "trail" layer for phosphor
    // persistence (fed each frame, faded not cleared), and the global PPI
    // sweep angle. See buildStaticLayer()/drawTrailLayer().
    this.staticLayer = document.createElement("canvas");
    this.trailCanvas = document.createElement("canvas");
    this.trailCtx = this.trailCanvas.getContext("2d");
    this.sweepAngle = -Math.PI / 2;
    this._decayGrad = {};
    this._shellFlash = 0;
    this._centerThreat = 0;
    this.reset();
    this.pb = loadPB();
    this.selected = "basic";
    this.bindUI();
    this.bindInput();
    this.resize();
    this.centerCamera();
    this.renderPB();
    this.last = nowMs();
    this.showStart();
    window.addEventListener("resize", () => this.resize());
    if (window.ResizeObserver) new ResizeObserver(() => this.resize()).observe(this.stage);
    requestAnimationFrame(() => this.loop());
  }

  reset() {
    const n = this.numPlayers || 1;
    const diff = DIFFICULTY[this.difficulty] || DIFFICULTY.normal;
    const gold0 = Math.round(START_GOLD * diff.gold);
    this.players = Array.from({ length: n }, (_, i) => ({ gold: gold0, color: PLAYER_COLORS[i], name: `P${i + 1}` }));
    this.activePlayer = 0;
    this.overrun = 0;
    this.towers = [];
    this.selectedTower = null;
    this.occupied = new Set();
    this.enemies = [];
    this.bullets = [];
    this.fx = [];
    this._shake = null;
    this._shellFlash = 0;
    this._centerThreat = 0;
    this.waveIndex = 0;
    this.seed = (Date.now() >>> 0) ^ (n * 0x9E3779B9);
    this.rng = mulberry32(this.seed);
    this.waves = WAVES.slice();   // fixed, published order — see renderSchedule()
    this.spawnQueue = [];
    this.activeWaves = [];
    this.autoWaveAt = null; // gameTime when auto-start fires (null = none pending)
    this.state = "ready";
    this.started = false;
    this.runMs = 0;
    this.elapsed = 0;
    this.gameTime = 0;
    if (this.staticLayer) this.buildStaticLayer();
  }

  // ---- camera / viewport
  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = this.stage.clientWidth || 800, h = this.stage.clientHeight || 600;
    this.dpr = dpr; this.cssW = w; this.cssH = h;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.trailCanvas.width = this.canvas.width;
    this.trailCanvas.height = this.canvas.height;
    if (!this._zoomInit) {
      // fit a chunk of the world, but keep tiles big enough to tap on phones
      this.cam.zoom = clamp(Math.max(Math.min(w, h) / 1050, 0.55), MIN_ZOOM, MAX_ZOOM);
      this._zoomInit = true;
    }
    this.clampCamera();
  }
  centerCamera() {
    this.cam.x = CENTER.x - this.cssW / this.cam.zoom / 2;
    this.cam.y = CENTER.y - this.cssH / this.cam.zoom / 2;
    this.clampCamera();
  }
  clampCamera() {
    const vw = this.cssW / this.cam.zoom, vh = this.cssH / this.cam.zoom;
    this.cam.x = vw >= WORLD ? (WORLD - vw) / 2 : clamp(this.cam.x, 0, WORLD - vw);
    this.cam.y = vh >= WORLD ? (WORLD - vh) / 2 : clamp(this.cam.y, 0, WORLD - vh);
  }
  screenToWorld(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: this.cam.x + (clientX - rect.left) / this.cam.zoom,
      y: this.cam.y + (clientY - rect.top) / this.cam.zoom,
    };
  }
  zoomAt(clientX, clientY, factor) {
    const before = this.screenToWorld(clientX, clientY);
    this.cam.zoom = clamp(this.cam.zoom * factor, MIN_ZOOM, MAX_ZOOM);
    const after = this.screenToWorld(clientX, clientY);
    this.cam.x += before.x - after.x;
    this.cam.y += before.y - after.y;
    this.clampCamera();
  }
  /** Zoom toward stage center (UI +/- buttons). Camera only — never scales the DOM. */
  zoomBy(factor) {
    const rect = this.canvas.getBoundingClientRect();
    this.zoomAt(rect.left + rect.width / 2, rect.top + rect.height / 2, factor);
  }
  resetView() {
    this._zoomInit = false;
    this.resize();
    this.centerCamera();
  }

  // ---- buildable grid
  cellOf(wx, wy) { return { c: Math.floor(wx / CELL), r: Math.floor(wy / CELL) }; }
  cellCenter(c, r) { return { x: c * CELL + CELL / 2, y: r * CELL + CELL / 2 }; }
  cellBuildable(c, r) {
    return this.buildBlocker(c, r) === null;
  }
  /** Why a cell can't be built on, or null when it can. Drives the refusal toast. */
  buildBlocker(c, r) {
    if (c < 0 || c >= GRID || r < 0 || r >= GRID) return "Off the arena";
    if (this.occupied.has(c + "," + r)) return "Pad occupied";
    if (this.players.length > 1 && cellOwner(c, r, this.players.length) !== this.activePlayer) return "Not your zone";
    const ctr = this.cellCenter(c, r);
    if (distToPaths(ctr.x, ctr.y) <= PATH_CLEAR) return "On the lane";
    return null;
  }

  // ---- UI
  bindUI() {
    const tb = document.getElementById("towerButtons");
    tb.innerHTML = "";
    for (const [id, d] of Object.entries(TOWERS)) {
      const b = document.createElement("button");
      b.className = "gbtn"; b.dataset.tower = id;
      b.innerHTML =
        `<span class="dot" style="background:${d.color}"></span>` +
        `<span class="nm"><kbd>${d.key}</kbd>${d.name}<span class="ds">${d.desc}</span></span>` +
        `<span class="ct">${d.cost}</span>`;
      b.onclick = () => this.select(id);
      tb.appendChild(b);
    }
    document.getElementById("startWave").onclick = () => this.startNextWave();
    // Restore the last chosen speed so a refresh doesn't drop back to 1×.
    try {
      const v = +localStorage.getItem(SPEED_KEY);
      if (v === 1 || v === 2 || v === 3) this.speed = v;
    } catch { /* private mode */ }
    document.querySelectorAll("#speedSeg .seg-btn").forEach((b) => {
      b.onclick = () => {
        if (this.net) { this.net.send({ t: "speed", v: +b.dataset.speed }); return; } // host-only, server enforces
        this.speed = +b.dataset.speed; this.syncSpeedSeg();
        try { localStorage.setItem(SPEED_KEY, String(this.speed)); } catch {}
      };
    });
    this.syncSpeedSeg();
    const pauseBtn = document.getElementById("pauseBtn");
    if (pauseBtn) pauseBtn.onclick = () => this.togglePause();
    const restartBtn = document.getElementById("restartBtn");
    if (restartBtn) restartBtn.onclick = () => this.restart();
    const nextPlayerBtn = document.getElementById("nextPlayerBtn");
    if (nextPlayerBtn) nextPlayerBtn.onclick = () => this.cyclePlayer();
    const zoomIn = document.getElementById("zoomInBtn");
    const zoomOut = document.getElementById("zoomOutBtn");
    const zoomReset = document.getElementById("zoomResetBtn");
    if (zoomIn) zoomIn.onclick = () => this.zoomBy(1.2);
    if (zoomOut) zoomOut.onclick = () => this.zoomBy(1 / 1.2);
    if (zoomReset) zoomReset.onclick = () => this.resetView();
    const inspClose = document.getElementById("inspClose");
    if (inspClose) inspClose.onclick = () => this.deselectTower();
    const helpToggle = document.getElementById("helpToggle");
    if (helpToggle) {
      helpToggle.onclick = () => {
        const p = document.getElementById("helpPanel");
        if (!p) return;
        const open = p.classList.toggle("collapsed") === false;
        helpToggle.setAttribute("aria-expanded", open ? "true" : "false");
      };
    }
    const schedToggle = document.getElementById("schedToggle");
    if (schedToggle) {
      schedToggle.onclick = () => {
        const p = document.getElementById("schedulePanel");
        if (!p) return;
        const open = p.classList.toggle("collapsed") === false;
        schedToggle.setAttribute("aria-expanded", open ? "true" : "false");
        if (open) this.renderSchedule();
      };
    }
    this.refreshButtons();
  }

  /**
   * The whole 30-wave armour schedule, up front. The surviving WC3 forks print
   * exactly this on request (`-air`, `-divine`, `-heavy`…), and planning a
   * build against it is the original's actual skill expression — which is why
   * v3 drops the randomised wave order rather than keeping both.
   * Built once; the order no longer changes between runs.
   */
  renderSchedule() {
    const body = document.getElementById("schedBody");
    if (!body || body.dataset.built === "1") return;
    body.dataset.built = "1";
    body.innerHTML = WAVES.map((w) => {
      const classes = [...new Set(w.spawns.map((sp) => w.armor || ENEMIES[sp.e].armor))];
      const flags = [...new Set(w.spawns.flatMap((sp) => ENEMIES[sp.e].flags))]
        .filter((f) => FLAG_BADGE[f])
        .map((f) => `<span class="nwflag" title="${FLAG_BADGE[f].label}">${FLAG_BADGE[f].icon}</span>`).join("");
      const pills = classes.map((a) => {
        const info = ARMOR_INFO[a] || { color: "#e8f3ea" };
        return `<span class="schedarm" style="color:${info.color}">${a}</span>`;
      }).join(" ");
      return `<div class="schedrow${w.armor === "divine" ? " divine" : ""}${w.boss ? " boss" : ""}">
        <span class="schedn">${w.id}</span><span class="schedname">${w.name}</span>${flags}${pills}
      </div>`;
    }).join("");
  }

  syncSpeedSeg() {
    document.querySelectorAll("#speedSeg .seg-btn").forEach((b) => {
      const on = +b.dataset.speed === this.speed;
      b.classList.toggle("on", on);
      b.setAttribute("aria-pressed", on ? "true" : "false");
    });
  }
  select(id) { this.selected = id; this.refreshButtons(); }
  refreshButtons() {
    document.querySelectorAll("[data-tower]").forEach((b) => {
      b.classList.toggle("selected", b.dataset.tower === this.selected);
      b.disabled = this.gold < TOWERS[b.dataset.tower].cost;
    });
    const sw = document.getElementById("startWave");
    sw.disabled = (this.state !== "running" && this.state !== "paused") || this.waveIndex >= WAVES.length;
    const live = this.activeWaves.length;
    sw.textContent = this.waveIndex >= WAVES.length
      ? (live ? `Final waves live (${live})` : "All waves done")
      : `Send wave ${this.waveIndex + 1} ▶${live ? ` · ${live} live` : ""}`;
    document.getElementById("wave").textContent = `Wave ${Math.min(this.waveIndex, WAVES.length)} / ${WAVES.length}`;
    document.getElementById("gold").textContent = this.players.length > 1
      ? `${this.players[this.activePlayer].name} ${Math.floor(this.gold)}g`
      : `${Math.floor(this.gold)}g`;
    this.renderOverrun();
    if (this.selectedTower) this.renderInspector();
    if (this.renderPlayerPanel) this.renderPlayerPanel();
    this.renderNextWave();
  }
  /** True once the overrun pool is close enough to kill you. One definition,
   *  used by both the HUD tint and the centre beacon (they used to drift). */
  inDanger() { return this.overrun >= OVERRUN_MAX * 0.7 && this.state !== "won"; }

  /** The overrun meter. Unlike the lives counter it replaced, this moves in
   *  both directions, so it is a bar rather than a number — and it is the
   *  first HUD element with a real accessible description. */
  renderOverrun() {
    const el = document.getElementById("overrun");
    if (!el) return;
    const frac = clamp(this.overrun / OVERRUN_MAX, 0, 1);
    const pct = Math.round(frac * 100);
    const loose = this.enemies.reduce((s, e) => s + (e.lapped && e.hp > 0 ? 1 : 0), 0);
    el.style.setProperty("--fill", `${pct}%`);
    el.classList.toggle("warn", frac >= 0.4 && frac < 0.7);
    el.classList.toggle("crit", this.inDanger());
    el.setAttribute("aria-valuenow", String(pct));
    el.setAttribute("aria-valuetext", loose
      ? `Overrun ${pct} percent, ${loose} creep${loose === 1 ? "" : "s"} loose`
      : `Overrun ${pct} percent`);
    const label = el.querySelector(".meter-label");
    if (label) label.textContent = loose ? `${pct}% · ${loose} loose` : `${pct}%`;
  }

  renderPB() { document.getElementById("pb").textContent = this.pb == null ? "PB —" : "PB " + fmt(this.pb); }
  setWaveText(name, hint) {
    document.getElementById("waveName").textContent = name;
    document.getElementById("waveHint").textContent = hint;
  }
  setArmorPill(types, hasAir = false) {
    const el = document.getElementById("armorPill");
    if (!el) return;
    if (!types || !types.length) { el.classList.add("hidden"); return; }
    const unique = [...new Set(types)];
    el.innerHTML = unique.map((a) => {
      const info = ARMOR_INFO[a] || { color: "#e8f3ea", counter: "?" };
      return `<span class="apill" style="border-color:${info.color}77;color:${info.color};background:${info.color}18">${a[0].toUpperCase()}${a.slice(1)} · ${info.counter}</span>`;
    }).join("");
    if (hasAir) el.innerHTML += `<span class="apill" style="border-color:#8fd0c977;color:#8fd0c9;background:#8fd0c918">✈ Air · anti-air only</span>`;
    el.classList.remove("hidden");
  }

  /**
   * Scouting report for the wave you have NOT sent yet: composition, armour and
   * the flags that decide whether your current board can even touch it. The WC3
   * original made you learn this by leaking; here you can plan the buy.
   * Cheap to call — the body is only rebuilt when the described wave changes.
   */
  renderNextWave() {
    const panel = document.getElementById("nextPanel");
    if (!panel) return;
    const w = this.waves?.[this.waveIndex];
    // Shown in "ready" too — the pre-wave-1 buy is exactly when scouting pays.
    const playing = this.state === "ready" || this.state === "running" || this.state === "paused";
    if (!w || !playing) { panel.classList.add("hidden"); this._nextKey = null; return; }
    panel.classList.remove("hidden");
    if (this._nextKey === w.id) return;
    this._nextKey = w.id;

    document.getElementById("nextNum").textContent = `${w.id} · ${w.name}`;
    const diff = DIFFICULTY[this.difficulty] || DIFFICULTY.normal;
    const hpBase = Math.round(40 * Math.pow(1.1, this.waveIndex) * diff.hp);

    // Merge spawn groups of the same enemy so "8 + 8 Air" reads as "16 Air".
    const merged = new Map();
    for (const sp of w.spawns) {
      const e = ENEMIES[sp.e];
      const n = Math.max(1, sp.n + e.count_bonus);
      merged.set(sp.e, (merged.get(sp.e) || 0) + n);
    }
    const rows = [...merged].map(([name, n]) => {
      const e = ENEMIES[name];
      const badges = e.flags.map((f) => FLAG_BADGE[f]
        ? `<span class="nwflag" title="${FLAG_BADGE[f].label}">${FLAG_BADGE[f].icon}</span>` : "").join("");
      const info = ARMOR_INFO[e.armor] || { color: "#e8f3ea" };
      return `<div class="nwrow">
        <span class="nwdot" style="background:${e.color}"></span>
        <span class="nwn">${n}×</span>
        <span class="nwname">${name}</span>
        ${badges}
        <span class="nwarm" style="color:${info.color}">${e.armor}</span>
        <span class="nwhp">${Math.round(hpBase * e.health_mult)}hp</span>
      </div>`;
    }).join("");

    const armors = [...new Set(w.spawns.map((sp) => w.armor || ENEMIES[sp.e].armor))];
    const counters = [...new Set(armors.map((a) => (ARMOR_INFO[a] || {}).counter).filter(Boolean))];
    document.getElementById("nextBody").innerHTML =
      rows + `<div class="nwfoot">${counters.join(" · ")} · bounty pool ${w.reward}g</div>`;
  }

  hideOverlay() { const o = document.getElementById("overlay"); o.className = "overlay hidden"; o.innerHTML = ""; }
  overlay(html, stateClass = "") { const o = document.getElementById("overlay"); o.className = "overlay" + (stateClass ? " " + stateClass : ""); o.innerHTML = html; return o; }
  showStart() {
    this.numPlayers = this.numPlayers || 1;
    this.difficulty = this.difficulty || "normal";
    const mkpsb = (n) => `<button class="psb${n === this.numPlayers ? " psel" : ""}" data-n="${n}">${n}P</button>`;
    const mkdiff = (id, label) => `<button class="psb${id === this.difficulty ? " psel" : ""}" data-diff="${id}">${label}</button>`;
    const o = this.overlay(
      `<h2>Green Circle TD</h2>` +
      `<p>Creeps spawn at the four corners and circle inward. Build towers to stop them — match damage type to armor. Survive all 30 waves as fast as you can.</p>` +
      `<div class="prow"><span class="phint">Players:</span><div class="pbtns">${[1, 2, 3, 4].map(mkpsb).join("")}</div></div>` +
      `<div class="prow"><span class="phint">Difficulty:</span><div class="pbtns">${mkdiff("normal", "Normal")}${mkdiff("hard", "Hard")}${mkdiff("intense", "Intense")}</div></div>` +
      `<label class="prow pathopt"><input type="checkbox" id="fixedPathChk"${this.fixedPath ? " checked" : ""}/> Fixed Path <span class="phint">(speedrun — no fork variance)</span></label>` +
      `<button id="goBtn">Begin</button>` +
      `<button id="onlineBtn" class="nonline">Online Multiplayer</button>`,
    );
    o.querySelector("#onlineBtn").onclick = () => window.GCTDNet?.openLobby(this);
    o.querySelectorAll(".psb[data-n]").forEach(b => {
      b.onclick = () => { this.numPlayers = +b.dataset.n; o.querySelectorAll(".psb[data-n]").forEach(bb => bb.classList.toggle("psel", bb === b)); };
    });
    o.querySelectorAll(".psb[data-diff]").forEach(b => {
      b.onclick = () => { this.difficulty = b.dataset.diff; o.querySelectorAll(".psb[data-diff]").forEach(bb => bb.classList.toggle("psel", bb === b)); };
    });
    o.querySelector("#fixedPathChk").onchange = (e) => { this.fixedPath = !!e.target.checked; };
    o.querySelector("#goBtn").onclick = () => {
      this.numPlayers = this.numPlayers || 1;
      this.reset();
      this.hideOverlay();
      this.state = "running";
      this.shellEvent("ready");
      if (this.renderPlayerPanel) this.renderPlayerPanel();
    };
  }
  end(won) {
    this.state = won ? "won" : "lost";
    if (won) SFX.win(); else SFX.lose();
    this.elapsed = this.runMs;
    this.updatePauseBtn();
    let sub = "";
    if (won) {
      if (this.pb == null || this.elapsed < this.pb) { this.pb = this.elapsed; savePB(this.pb); this.renderPB(); sub = "🏆 New personal best!"; }
      else sub = this.pb != null ? `PB ${fmt(this.pb)}` : "";
    } else sub = `Reached wave ${Math.min(this.waveIndex, WAVES.length)} / ${WAVES.length}.`;
    const o = this.overlay(
      `<h2>${won ? "The Crown is Yours!" : "Overrun"}</h2><p>Time ${fmt(this.elapsed)}</p><p>${sub}</p><p id="lbStatus" class="hint"></p><button id="rsBtn">${won ? "Play again" : "Retry"}</button>`,
      won ? "state-won" : "state-lost",
    );
    o.querySelector("#rsBtn").onclick = () => this.restart();
    if (won) this.submitRun(o);
    this.refreshButtons();
  }
  // Fire-and-forget leaderboard submit to the portal (POST /api/runs).
  // Solo/local runs only: in online mode every client would double-submit the
  // same shared win. Standalone hosting (no portal API) fails silently.
  submitRun(overlayEl) {
    if (this.net) return;
    let runner = "";
    try { runner = (localStorage.getItem("gctd:name") || "").slice(0, 32); } catch {}
    const body = { slug: "green-circle-td", ms: Math.round(this.elapsed) };
    if (runner) body.runner = runner;
    fetch("/api/runs", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
      .then((res) => {
        const el = overlayEl?.querySelector("#lbStatus");
        if (el && res.ok) el.textContent = runner ? `Run submitted to the leaderboard as ${runner}.` : "Run submitted to the leaderboard.";
      })
      .catch(() => {});
  }
  restart() {
    if (this.net) { location.reload(); return; } // leave the online game
    this.reset();
    this.state = "running";
    this.hideOverlay();
    this.renderPB();
    this.updatePauseBtn();
    this.refreshButtons();
    this.setWaveText("Ready", "Build towers, then start the first wave.");
    const wavePanel = document.getElementById("wavePanel");
    if (wavePanel) wavePanel.classList.remove("boss-wave");
  }
  togglePause() {
    if (this.net) return; // no pausing an online game
    if (this.state === "running") this.state = "paused";
    else if (this.state === "paused") { this.state = "running"; this.last = nowMs(); }
    else return;
    this.updatePauseBtn();
    this.refreshButtons();
  }
  cyclePlayer() {
    if (this.net) return; // online: you ARE one fixed player
    if (this.players.length <= 1) return;
    this.activePlayer = (this.activePlayer + 1) % this.players.length;
    this.deselectTower();
    this.refreshButtons();
  }
  renderPlayerPanel() {
    const panel = document.getElementById("playerPanel");
    if (!panel) return;
    if (this.players.length <= 1) { panel.classList.add("hidden"); return; }
    panel.classList.remove("hidden");
    document.getElementById("playerGolds").innerHTML = this.players.map((p, i) =>
      `<div class="pgrow${i === this.activePlayer ? " pgactive" : ""}">` +
      `<span class="pgdot" style="border-color:${p.color}"></span>` +
      `<span class="pgcs" style="color:${p.color}">${CALLSIGNS[i] || ""}</span>` +
      `<span class="pgname">${p.name}</span>` +
      `<span class="pgcoin">${Math.floor(p.gold)}g</span></div>`
    ).join("");
  }
  shellEvent(kind) {
    const app = document.getElementById("app");
    if (!app) return;
    app.classList.remove("ev-wave", "ev-boss", "ev-phase", "ev-clear", "ev-leak");
    void app.offsetWidth;
    if (kind === "wave") app.classList.add("ev-wave");
    else if (kind === "boss") app.classList.add("ev-boss");
    else if (kind === "phase") app.classList.add("ev-phase");
    else if (kind === "clear") app.classList.add("ev-clear");
    else if (kind === "leak") app.classList.add("ev-leak");
    this._shellFlash = MOTION.event;
  }
  updatePauseBtn() {
    const b = document.getElementById("pauseBtn");
    if (b) { b.textContent = this.state === "paused" ? "Resume" : "Pause"; b.classList.toggle("active", this.state === "paused"); }
  }

  // ---- input (drag-to-pan vs click-to-build, wheel zoom, keyboard pan)
  bindInput() {
    const c = this.canvas;
    // Unified Pointer Events drive both mouse and touch. One pointer = tap
    // (build) / drag (pan); two pointers = pinch (zoom + pan). Mouse keeps its
    // exact desktop behaviour (drag-pan, click-build, wheel-zoom, right-click
    // sell); touch adds pinch-zoom and long-press-to-sell.
    const pointers = new Map(); // id -> {x, y}
    let mode = null;            // "tap" | "pan" | "pinch" | "done"
    let downX = 0, downY = 0, lastX = 0, lastY = 0;
    let pinchDist = 1, pinchMidX = 0, pinchMidY = 0;
    let longPress = null;
    const clearLong = () => { if (longPress) { clearTimeout(longPress); longPress = null; } };

    // Browser page-zoom (ctrl/cmd+wheel, Safari gesture) must NEVER scale the
    // HUD — only the canvas camera zooms. Block at window so trackpad pinch
    // can't resize the whole document.
    const blockPageZoom = (e) => {
      if (e.ctrlKey || e.metaKey) e.preventDefault();
    };
    window.addEventListener("wheel", blockPageZoom, { passive: false, capture: true });
    for (const ev of ["gesturestart", "gesturechange", "gestureend"]) {
      document.addEventListener(ev, (e) => e.preventDefault(), { passive: false });
    }

    c.addEventListener("pointerdown", (e) => {
      // Middle mouse = pan (RTS / map-camera convention)
      if (e.pointerType === "mouse" && e.button === 1) {
        e.preventDefault();
        try { c.setPointerCapture(e.pointerId); } catch {}
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        mode = "pan";
        downX = lastX = e.clientX; downY = lastY = e.clientY;
        c.classList.add("panning");
        return;
      }
      if (e.pointerType === "mouse" && e.button !== 0) return; // let right-click → contextmenu
      try { c.setPointerCapture(e.pointerId); } catch {} // can throw if already released
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pointers.size === 1) {
        mode = "tap";
        downX = lastX = e.clientX; downY = lastY = e.clientY;
        if (e.pointerType === "touch") {
          const sx = e.clientX, sy = e.clientY;
          longPress = setTimeout(() => {
            if (mode === "tap" && this.state === "running") {
              const w = this.screenToWorld(sx, sy);
              const { c: cc, r } = this.cellOf(w.x, w.y);
              this.sellAt(cc, r);
              mode = "done"; // consumed — don't also build on release
            }
          }, 500);
        }
      } else if (pointers.size === 2) {
        clearLong();
        mode = "pinch";
        const [a, b] = [...pointers.values()];
        pinchDist = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        pinchMidX = (a.x + b.x) / 2; pinchMidY = (a.y + b.y) / 2;
        c.classList.add("panning");
      }
    });

    c.addEventListener("pointermove", (e) => {
      if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size <= 1) this.hoverWorld = this.screenToWorld(e.clientX, e.clientY);

      if (mode === "pinch" && pointers.size >= 2) {
        const [a, b] = [...pointers.values()];
        const nd = Math.hypot(a.x - b.x, a.y - b.y) || 1;
        const nmx = (a.x + b.x) / 2, nmy = (a.y + b.y) / 2;
        this.cam.x -= (nmx - pinchMidX) / this.cam.zoom; // two-finger pan
        this.cam.y -= (nmy - pinchMidY) / this.cam.zoom;
        this.clampCamera();
        this.zoomAt(nmx, nmy, nd / pinchDist);           // pinch zoom toward midpoint
        pinchDist = nd; pinchMidX = nmx; pinchMidY = nmy;
        return;
      }
      if (mode === "tap" || mode === "pan") {
        if (mode === "tap" && Math.hypot(e.clientX - downX, e.clientY - downY) > 6) {
          mode = "pan"; clearLong(); c.classList.add("panning");
        }
        if (mode === "pan") {
          this.cam.x -= (e.clientX - lastX) / this.cam.zoom;
          this.cam.y -= (e.clientY - lastY) / this.cam.zoom;
          this.clampCamera();
        }
        lastX = e.clientX; lastY = e.clientY;
      }
    });

    const endPointer = (e) => {
      const wasTap = mode === "tap";
      const px = e.clientX, py = e.clientY;
      pointers.delete(e.pointerId);
      clearLong();
      if (mode === "pinch") {
        if (pointers.size === 1) {
          const p = [...pointers.values()][0]; lastX = p.x; lastY = p.y; mode = "pan";
        } else { mode = null; c.classList.remove("panning"); }
        return;
      }
      c.classList.remove("panning");
      if (pointers.size === 0) {
        if (wasTap) this.onClick(px, py); // a tap/click, not a drag → build
        mode = null;
      }
    };
    c.addEventListener("pointerup", endPointer);
    c.addEventListener("pointercancel", (e) => {
      pointers.delete(e.pointerId);
      clearLong();
      c.classList.remove("panning");
      mode = pointers.size ? mode : null;
    });
    c.addEventListener("mouseleave", () => { this.hoverWorld = null; });
    c.addEventListener("wheel", (e) => {
      e.preventDefault();
      e.stopPropagation();
      // Trackpad pinch arrives as ctrl+wheel — still zoom camera only
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      this.zoomAt(e.clientX, e.clientY, factor);
    }, { passive: false });
    c.addEventListener("auxclick", (e) => { if (e.button === 1) e.preventDefault(); });

    // right-click sells the hovered tower (keeps WASD free for panning)
    c.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      if (this.state !== "running") return;
      const w = this.screenToWorld(e.clientX, e.clientY);
      const { c: cc, r } = this.cellOf(w.x, w.y);
      this.sellAt(cc, r);
    });

    window.addEventListener("keydown", (e) => {
      if (e.target && (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA")) return;
      const k = e.key.toLowerCase();
      if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright"].includes(k)) this.keys.add(k);
      for (const [id, d] of Object.entries(TOWERS)) if (d.key === k) this.select(id);
      if (k === "escape") { this.selected = "basic"; this.deselectTower(); this.refreshButtons(); }
      else if (k === "p") this.togglePause();
      else if (k === "m") SFX.toggleMute();
      else if (k === "u") { e.preventDefault(); this.upgradeSelected(); }
      else if (k === "=" || k === "+" || e.code === "NumpadAdd") { e.preventDefault(); this.zoomBy(1.2); }
      else if (k === "-" || e.code === "NumpadSubtract") { e.preventDefault(); this.zoomBy(1 / 1.2); }
      else if (k === "tab") { e.preventDefault(); this.cyclePlayer(); }
      else if (k === " " || e.code === "Space") {
        e.preventDefault();
        if (this.state === "running") this.startNextWave();
        else if (this.state === "won" || this.state === "lost") this.restart();
      }
    });
    window.addEventListener("keyup", (e) => this.keys.delete(e.key.toLowerCase()));
  }

  onClick(clientX, clientY) {
    if (this.state === "ready") { this.hideOverlay(); this.state = "running"; return; }
    if (this.state !== "running" && this.state !== "paused") return;
    const w = this.screenToWorld(clientX, clientY);
    const { c, r } = this.cellOf(w.x, w.y);
    const existing = this.towers.find((t) => t.c === c && t.r === r);
    if (existing) { this.selectTower(existing); return; }  // click a tower → inspect/upgrade
    if (this.state === "running" && this.build(c, r, this.selected)) this.deselectTower();
  }

  panFromKeys(dt) {
    const v = 520 / this.cam.zoom * dt; // world px/s
    if (this.keys.has("w") || this.keys.has("arrowup")) this.cam.y -= v;
    if (this.keys.has("s") || this.keys.has("arrowdown")) this.cam.y += v;
    if (this.keys.has("a") || this.keys.has("arrowleft")) this.cam.x -= v;
    if (this.keys.has("d") || this.keys.has("arrowright")) this.cam.x += v;
    this.clampCamera();
  }

  build(c, r, type) {
    const def = TOWERS[type];
    const blocked = this.buildBlocker(c, r);
    if (blocked || this.gold < def.cost) {
      // Silent refusals used to look like a dead click — say why, at the cursor.
      const ctr = this.cellCenter(clamp(c, 0, GRID - 1), clamp(r, 0, GRID - 1));
      const why = blocked || `Need ${def.cost - this.gold}g more`;
      this.spawnFx(ctr.x, ctr.y - 14, THREAT.crit, "text", 0, { txt: why });
      SFX.deny();
      return false;
    }
    if (this.net) { this.net.send({ t: "build", c, r, tower: type }); return true; } // server confirms via towers sync
    const ctr = this.cellCenter(c, r);
    this.towers.push({ c, r, x: ctr.x, y: ctr.y, type, def, level: 1, spec: null, invested: def.cost, s: statsFor(type, 1, null), lastFire: -999, dmgMult: 1, cdMult: 1, angle: -Math.PI / 2, player: this.activePlayer, priority: "furthest", recoil: 0, pop: 0.25 });
    this.occupied.add(c + "," + r);
    this.players[this.activePlayer].gold -= def.cost;
    this.spawnFx(ctr.x, ctr.y, BRASS, "build");
    SFX.place();
    this.recomputeAuras();
    this.refreshButtons();
    return true;
  }
  // upgrade the selected tower: "level" (Lv+1) or a spec id at max level
  upgradeTower(tw, choice) {
    if (!tw || this.state !== "running") return;
    if (this.net) { this.net.send({ t: "upgrade", c: tw.c, r: tw.r, choice }); return; }
    if (this.players.length > 1 && tw.player !== this.activePlayer) return;
    const deny = (cost) => {
      this.spawnFx(tw.x, tw.y - 18, THREAT.crit, "text", 0, { txt: `Need ${cost - this.gold}g more` });
      SFX.deny();
    };
    if (choice === "level" && tw.level < MAX_LEVEL) {
      const cost = upgradeCost(tw.type, tw.level);
      if (this.gold < cost) return deny(cost);
      this.players[this.activePlayer].gold -= cost; tw.invested += cost; tw.level++;
    } else if (tw.level >= MAX_LEVEL && !tw.spec && hasSpec(tw.type) && SPECS[tw.type].some((x) => x.id === choice)) {
      const cost = specCost(tw.type);
      if (this.gold < cost) return deny(cost);
      this.players[this.activePlayer].gold -= cost; tw.invested += cost; tw.spec = choice;
    } else return;
    SFX.upgrade();
    tw.pop = 0.25;
    this.spawnFx(tw.x, tw.y, DECAY.hot, "build");
    tw.s = statsFor(tw.type, tw.level, tw.spec);
    this.recomputeAuras();
    this.refreshButtons();
    this.renderInspector();
  }
  /** Step a tower back one rung (spec first, then a level), refunding at
   *  SELL_RATE — the same rate as selling, so downgrade-then-sell can never
   *  beat selling outright. Mirrors gctd-server/sim.js downgrade(). */
  downgradeTower(tw) {
    if (!tw || this.state !== "running" || !this.towers.includes(tw)) return;
    if (this.net) { this.net.send({ t: "downgrade", c: tw.c, r: tw.r }); return; }
    if (this.players.length > 1 && tw.player !== this.activePlayer) return;
    let cost;
    if (tw.spec) { cost = specCost(tw.type); tw.spec = null; }
    else if (tw.level > 1) { cost = upgradeCost(tw.type, tw.level - 1); tw.level--; }
    else return;
    tw.invested = Math.max(0, tw.invested - cost);
    const refund = Math.floor(cost * SELL_RATE);
    this.players[tw.player ?? 0].gold += refund;
    tw.s = statsFor(tw.type, tw.level, tw.spec);
    this.spawnFx(tw.x, tw.y - 18, BRASS, "text", 0, { txt: `+${refund}g` });
    SFX.deny();
    this.recomputeAuras();
    this.refreshButtons();
    this.renderInspector();
  }
  sellAt(c, r) {
    const idx = this.towers.findIndex((t) => t.c === c && t.r === r);
    if (idx < 0) return;
    if (this.net) { this.net.send({ t: "sell", c, r }); return; }
    const tw = this.towers[idx];
    if (this.players.length > 1 && tw.player !== this.activePlayer) return;
    this.players[tw.player ?? 0].gold += Math.floor(tw.invested * SELL_RATE);
    this.occupied.delete(c + "," + r);
    if (this.selectedTower === tw) this.deselectTower();
    this.towers.splice(idx, 1);
    this.recomputeAuras();
    this.refreshButtons();
  }
  recomputeAuras() {
    for (const t of this.towers) { t.dmgMult = 1; t.cdMult = 1; }
    for (const a of this.towers) {
      if (!a.s.aura) continue;
      for (const t of this.towers) {
        if (t === a) continue;
        if (Math.hypot(t.x - a.x, t.y - a.y) <= a.s.aura.radius) {
          if (a.s.aura.type === "dmg") t.dmgMult += a.s.aura.value;
          else if (a.s.aura.type === "cd") t.cdMult = Math.max(0.3, t.cdMult - a.s.aura.value);
        }
      }
    }
  }
  // ---- tower inspect / upgrade panel (floating dock over the map)
  selectTower(tw) { this.selectedTower = tw; this.renderInspector(); }
  deselectTower() { this.selectedTower = null; this.renderInspector(); }
  /** Hotkey U — upgrade selected tower one step (Lv+1). Specs need a click (branch choice). */
  upgradeSelected() {
    const tw = this.selectedTower;
    if (!tw || !this.towers.includes(tw) || this.state !== "running") return;
    if (tw.level < MAX_LEVEL) this.upgradeTower(tw, "level");
  }
  renderInspector() {
    const panel = document.getElementById("towerDock");
    if (!panel) return;
    const tw = this.selectedTower;
    if (!tw || !this.towers.includes(tw)) { panel.classList.add("hidden"); return; }
    panel.classList.remove("hidden");
    const s = tw.s, specName = tw.spec ? SPECS[tw.type].find((x) => x.id === tw.spec)?.name : null;
    const tier = tw.spec ? specName : `Lv ${tw.level}`;
    document.getElementById("inspName").innerHTML = `<span class="idot" style="background:${tw.def.color}"></span>${tw.def.name} <span class="lvtag">${tier}</span>`;
    const rate = s.cd ? (60 / (s.cd * tw.cdMult)).toFixed(1) : "—";
    const dmg = s.damage ? Math.round(s.damage * tw.dmgMult) : "—";
    const rows = [];
    if (s.aura) rows.push([s.aura.type === "dmg" ? "Dmg aura" : "Speed aura", `${Math.round(s.aura.value * 100)}% · r${s.aura.radius}`]);
    else if (s.income) rows.push(["Income", `+${s.income}g/wave`], ["Type", "Economy"]);
    else { rows.push(["Damage", dmg], ["Range", Math.round(s.range)], ["Rate", `${rate}/s`]); }
    if (s.splash) rows.push(["Splash", `r${s.splash}`]);
    if (s.slow) rows.push(["Slow", `${Math.round(s.slow * 100)}%`]);
    if (s.poison) rows.push(["Poison", `${s.poison}/t`]);
    if (s.multishot) rows.push(["Targets", s.multishot]);
    if (s.canAir) rows.push(["Anti-Air", "✓"]);
    // Live effectiveness: the armour matrix is the heart of the game, but until
    // now you had to hold it in your head. Show what this tower's damage type is
    // actually worth against the creeps currently on the field.
    if (s.dtype) {
      const live = [...new Set(this.enemies.filter((e) => e.hp > 0).map((e) => e.armor))];
      if (live.length) {
        const mults = live.map((a) => ARMOR_MATRIX[s.dtype][a] ?? 1);
        const lo = Math.min(...mults), hi = Math.max(...mults);
        const tone = hi < 1 ? "bad" : lo >= 1.25 ? "good" : "";
        rows.push(["Vs field", lo === hi ? `×${lo}` : `×${lo}–${hi}`, tone]);
      }
    }
    if (tw.dealt > 0) rows.push(["Damage dealt", Math.round(tw.dealt).toLocaleString()]);
    rows.push(["Sell value", `${Math.floor(tw.invested * SELL_RATE)}g`]);
    document.getElementById("inspStats").innerHTML = rows
      .map(([k, v, tone]) => `<div><span>${k}</span><b${tone ? ` class="v-${tone}"` : ""}>${v}</b></div>`).join("");
    const actions = document.getElementById("inspActions");
    actions.innerHTML = "";
    const mkBtn = (label, cost, fn, sub, primary) => {
      const b = document.createElement("button");
      b.className = "ibtn" + (primary ? " upgrade-primary" : "");
      b.innerHTML = `<span>${label}${sub ? `<span class="isub">${sub}</span>` : ""}</span><span class="icost">${cost}g</span>`;
      b.disabled = this.gold < cost || this.state !== "running";
      b.onclick = fn;
      actions.appendChild(b);
    };
    if (tw.level < MAX_LEVEL) {
      mkBtn(`Upgrade → Lv ${tw.level + 1}`, upgradeCost(tw.type, tw.level), () => this.upgradeTower(tw, "level"), "Hotkey U", true);
    } else if (!tw.spec && hasSpec(tw.type)) {
      const label = document.createElement("div");
      label.className = "ispec-label";
      label.textContent = "Specialize — pick one path";
      actions.appendChild(label);
      const grid = document.createElement("div");
      grid.className = "ispec-grid";
      actions.appendChild(grid);
      const mkSpec = (label, cost, fn, sub, primary) => {
        const b = document.createElement("button");
        b.className = "ibtn" + (primary ? " upgrade-primary" : "");
        b.innerHTML = `<span>${label}${sub ? `<span class="isub">${sub}</span>` : ""}</span><span class="icost">${cost}g</span>`;
        b.disabled = this.gold < cost || this.state !== "running";
        b.onclick = fn;
        grid.appendChild(b);
      };
      for (const sp of SPECS[tw.type]) mkSpec(sp.name, specCost(tw.type), () => this.upgradeTower(tw, sp.id), sp.desc, true);
    } else {
      const max = document.createElement("div"); max.className = "imax"; max.textContent = "Fully upgraded"; actions.appendChild(max);
    }
    if (tw.s.dtype || tw.s.detect) {
      const row = document.createElement("div");
      row.className = "prio-row";
      row.innerHTML = `<span class="phint">Target</span>`;
      for (const p of PRIORITIES) {
        const b = document.createElement("button");
        b.className = "prio-btn" + ((tw.priority || "furthest") === p ? " on" : "");
        b.textContent = p[0].toUpperCase() + p.slice(1);
        b.onclick = () => this.setTowerPriority(tw, p);
        row.appendChild(b);
      }
      actions.appendChild(row);
    }
    // Downgrade sits OUTSIDE the upgrade/specialise/max branch above — those
    // three are mutually exclusive, and a tower can be rolled back from any of
    // them. Built from the Sell template rather than mkBtn, which hard-wires
    // `disabled = gold < cost` and cannot express a refund.
    if (tw.level > 1 || tw.spec) {
      const back = tw.spec ? specCost(tw.type) : upgradeCost(tw.type, tw.level - 1);
      const dn = document.createElement("button");
      dn.className = "ibtn sell";
      dn.innerHTML = `<span>Downgrade<span class="isub">${tw.spec ? "drop spec" : `to Lv ${tw.level - 1}`}</span></span>` +
                     `<span class="icost">+${Math.floor(back * SELL_RATE)}g</span>`;
      dn.disabled = this.state !== "running";
      dn.onclick = () => this.downgradeTower(tw);
      actions.appendChild(dn);
    }
    const sell = document.createElement("button");
    sell.className = "ibtn sell";
    sell.innerHTML = `<span>Sell</span><span class="icost">+${Math.floor(tw.invested * SELL_RATE)}g</span>`;
    sell.onclick = () => this.sellAt(tw.c, tw.r);
    actions.appendChild(sell);
  }
  setTowerPriority(tw, prio) {
    if (!tw || !PRIORITIES.includes(prio)) return;
    if (this.net) { this.net.send({ t: "priority", c: tw.c, r: tw.r, prio }); return; }
    if (this.players.length > 1 && tw.player !== this.activePlayer) return;
    tw.priority = prio;
    this.renderInspector();
  }

  // ---- effects (typed Sector Scope emitters)
  spawnFx(x, y, color, kind, angle = 0, extra = {}) {
    const cap = this.speed >= 3 ? 160 : this.speed >= 2 ? 220 : 280;
    if (this.fx.length > cap) return;
    const push = (o) => this.fx.push(o);
    if (kind === "muzzle") {
      const dtype = extra.dtype || "normal";
      const len = dtype === "siege" ? 10 : dtype === "magic" ? 6 : dtype === "chaos" ? 8 : 12;
      push({ x: x + Math.cos(angle) * 14, y: y + Math.sin(angle) * 14, vx: Math.cos(angle) * 55, vy: Math.sin(angle) * 55, t: MOTION.snap, max: MOTION.snap, color, r: len * 0.35, kind, angle, dtype });
    } else if (kind === "spark") {
      for (let i = 0; i < 4; i++) { const a = Math.random() * 7, sp = 45 + Math.random() * 70; push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, t: 0.18, max: 0.18, color, r: 2.4, kind }); }
    } else if (kind === "puff") {
      for (let i = 0; i < 8; i++) { const a = Math.random() * 7, sp = 25 + Math.random() * 80; push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, t: 0.32, max: 0.32, color, r: 3.6, kind }); }
    } else if (kind === "splash") {
      push({ x, y, vx: 0, vy: 0, t: 0.28, max: 0.28, color, r: extra.r || 40, kind });
    } else if (kind === "frost") {
      for (let i = 0; i < 5; i++) { const a = (i / 5) * Math.PI * 2; push({ x, y, vx: Math.cos(a) * 40, vy: Math.sin(a) * 40, t: 0.22, max: 0.22, color: "#67e8f9", r: 2.2, kind }); }
    } else if (kind === "ring") {
      push({ x, y, vx: 0, vy: 0, t: 0.45, max: 0.45, color, r: extra.r || 30, kind });
    } else if (kind === "build") {
      push({ x, y, vx: 0, vy: 0, t: 0.3, max: 0.3, color: BRASS, r: 18, kind });
    } else if (kind === "text") {
      // Floating number pop (game-feel): rises and fades; drag in the fx update
      // slows it near the top so it reads before it dies.
      push({ x, y, vx: 0, vy: -46, t: 0.7, max: 0.7, color, r: 0, kind, txt: extra.txt || "" });
    } else if (kind === "bossburst") {
      for (let i = 0; i < 16; i++) { const a = (i / 16) * Math.PI * 2, sp = 60 + Math.random() * 90; push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, t: 0.5, max: 0.5, color: THREAT.crit, r: 4, kind: "puff" }); }
      push({ x, y, vx: 0, vy: 0, t: 0.6, max: 0.6, color: THREAT.crit, r: 80, kind: "ring" });
    }
  }

  // ---- waves (multiple may run at once — Space / Send still stacks early)
  startNextWave() {
    if (this.state !== "running" || this.waveIndex >= WAVES.length) return;
    if (this.net) { this.net.send({ t: "wave" }); SFX.wave(); return; }
    this.autoWaveAt = null; // manual or auto start cancels a pending auto-send
    SFX.wave();
    // Aggressive-stacking bonus: +15g for sending while a wave is still live
    const stackBonus = this.activeWaves.length > 0 ? 15 : 0;
    if (stackBonus) this.players[this.activePlayer].gold += stackBonus;
    const w = this.waves[this.waveIndex];
    this.waveIndex++;
    this.started = true;
    const rec = { id: w.id, name: w.name, reward: w.reward, pending: 0, alive: 0, done: false };
    const diff = DIFFICULTY[this.difficulty] || DIFFICULTY.normal;
    const hpBase = Math.round(40 * Math.pow(1.1, this.waveIndex - 1) * diff.hp);
    w.spawns.forEach((sp, gi) => {
      const e = ENEMIES[sp.e];
      const count = Math.max(1, sp.n + e.count_bonus);
      const corner = (sp.corner ?? (w.id + gi)) % 4;
      for (let i = 0; i < count; i++) {
        this.spawnQueue.push({
          time: this.gameTime + sp.at + i * sp.iv,
          enemy: sp.e, def: e, corner, armor: w.armor || e.armor,
          hp: hpBase * e.health_mult,
          speed: BASE_SPEED * e.speed_mult,
          bounty: Math.max(1, Math.round((3 + Math.floor(this.waveIndex / 3) + e.bounty_bonus) * diff.bounty)),
          rec,
        });
        rec.pending++;
      }
    });
    this.activeWaves.push(rec);
    this.spawnQueue.sort((a, b) => a.time - b.time);
    const waveTitle = stackBonus ? `Wave ${w.id}: ${w.name}  +${stackBonus}g` : `Wave ${w.id}: ${w.name}`;
    this.setWaveText(waveTitle, w.hint);
    const armorTypes = [...new Set(w.spawns.map((sp) => w.armor || ENEMIES[sp.e].armor))];
    const hasAir = w.spawns.some(sp => ENEMIES[sp.e].flags?.includes("air"));
    this.setArmorPill(armorTypes, hasAir);
    const wavePanel = document.getElementById("wavePanel");
    if (wavePanel) wavePanel.classList.toggle("boss-wave", !!w.boss);
    if (w.boss) { this.shakeCamera(0.55, 10); this.shellEvent("boss"); }
    else this.shellEvent("wave");
    this.refreshButtons();
  }

  spawnEnemy(s) {
    const fork = this.fixedPath ? 0 : ((this.rng?.() ?? Math.random()) < 0.5 ? 0 : 1);
    const path = PATH_VARIANTS[s.corner][fork];
    s.rec.pending--; s.rec.alive++;
    const en = {
      x: path[0][0], y: path[0][1], wp: 0, path, fork, corner: s.corner,
      hp: s.hp, maxHp: s.hp, speed: s.speed, baseSpeed: s.speed,
      def: s.def, enemy: s.enemy, bounty: s.bounty, rec: s.rec,
      flags: s.def.flags, armor: s.armor || s.def.armor, color: s.def.color,
      slowUntil: 0, slowFactor: 0, poison: 0, poisonUntil: 0, revealed: false,
      laps: 0, lapped: false, weight: 0,
      phase: s.def.flags.includes("boss") ? 1 : 0,
      revealFlash: 0,
    };
    this.enemies.push(en);
  }

  // ---- simulation
  update(dt) {
    if (this.net) {
      // Online: the server simulates; this advances visuals only — enemy
      // positions ease toward the latest snapshot, tracers/fx decay locally.
      this.gameTime += dt;
      if (this.started && this.state === "running") this.runMs += dt * 1000; // smoothed; snapshots correct drift
      const k = Math.min(1, dt * 10);
      for (const en of this.enemies) { en.x += (en.tx - en.x) * k; en.y += (en.ty - en.y) * k; }
      for (const b of this.bullets) b.t -= dt;
      this.bullets = this.bullets.filter((b) => b.t > 0);
      for (const p of this.fx) { p.t -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.9; p.vy *= 0.9; }
      if (this.fx.length) this.fx = this.fx.filter((p) => p.t > 0);
      if (this._shake && this._shake.t > 0) { this._shake.t -= dt; if (this._shake.t <= 0) this._shake = null; }
      return;
    }
    if (this.state !== "running") return;
    this.gameTime += dt;
    if (this.started) this.runMs += dt * 1000; // score in sim-time, so game-speed never cheeses the PB
    while (this.spawnQueue.length && this.spawnQueue[0].time <= this.gameTime) this.spawnEnemy(this.spawnQueue.shift());

    const detectors = this.towers.filter((t) => t.s.detect);
    for (const en of this.enemies) {
      if (en.flags.includes("invisible")) {
        const was = en.revealed;
        en.revealed = detectors.some((d) => Math.hypot(d.x - en.x, d.y - en.y) <= d.s.range);
        if (en.revealed && !was) {
          en.revealFlash = this.gameTime + 0.4;
          const d0 = detectors.find((d) => Math.hypot(d.x - en.x, d.y - en.y) <= d.s.range);
          if (d0) this.spawnFx(d0.x, d0.y, DECAY.hot, "ring", 0, { r: 40 });
        }
      } else en.revealed = true;
    }

    this.moveEnemies(dt);
    this.fireTowers();
    for (const b of this.bullets) b.t -= dt;
    this.bullets = this.bullets.filter((b) => b.t > 0);
    for (const p of this.fx) { p.t -= dt; p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.9; p.vy *= 0.9; }
    if (this.fx.length) this.fx = this.fx.filter((p) => p.t > 0);

    for (const en of this.enemies) {
      if (en.hp <= 0) continue;
      if (en.poison > 0 && this.gameTime < en.poisonUntil) {
        en.hp -= en.poison * dt;
        this.checkBossPhase(en);
      }
      if (en.hp <= 0) this.onKill(en);
    }
    this.enemies = this.enemies.filter((e) => {
      const keep = e.hp > 0 && !e.leaked;   // `leaked` is now set only at LAP_DESPAWN
      if (!keep && e.rec) e.rec.alive--;   // released from its wave's live count
      return keep;
    });

    // a wave is cleared once all its creeps have spawned and are gone
    const cleared = this.activeWaves.filter((r) => !r.done && r.pending <= 0 && r.alive <= 0);
    if (cleared.length) {
      for (const r of cleared) {
        r.done = true;
        const share = Math.max(1, Math.floor(r.reward / this.players.length));
        this.players.forEach(p => p.gold += share);
      }
      this.activeWaves = this.activeWaves.filter((r) => !r.done);
      const reward = cleared.reduce((s, r) => s + r.reward, 0);
      const last = cleared[cleared.length - 1];

      // Mint income: each Mint tower pays out on wave clear (per-owner)
      const mintIncome = this.towers.reduce((s, tw) => s + (tw.s.income || 0), 0);
      if (mintIncome > 0) {
        for (const tw of this.towers) { if (tw.s.income) this.players[tw.player ?? 0].gold += tw.s.income; }
      }

      // Interest economy (2% of current gold, capped +80) — rewards saving
      let interest = 0;
      this.players.forEach(p => { const pi = Math.min(60, Math.floor(p.gold * 0.02)); if (pi > 0) { p.gold += pi; interest += pi; } });

      // Income benchmarks: show "on pace / behind" at key waves (per Legion TD design)
      const BENCHMARKS = { 5: 400, 10: 700, 15: 1000, 20: 1400 };
      const benchTarget = this.players.length === 1 ? BENCHMARKS[last.id] : null;
      let benchMsg = benchTarget ? (this.gold >= benchTarget ? " · ✦ On pace!" : ` · ⚠ Behind (target ${benchTarget}g)`) : "";

      // Build the extras string
      const extras = [];
      if (mintIncome > 0) extras.push(`+${mintIncome}g mint`);
      if (interest > 0) extras.push(`+${interest}g interest`);
      const extStr = extras.length ? ` · ${extras.join(", ")}` : "";

      const wavePanel = document.getElementById("wavePanel");
      if (wavePanel) wavePanel.classList.remove("boss-wave");
      const nextName = this.waves[this.waveIndex]?.name ?? "";
      // Auto-advance only when the battlefield has no remaining live waves (stacking still works via Space)
      const willAuto = this.activeWaves.length === 0 && this.waveIndex < WAVES.length;
      if (willAuto) this.autoWaveAt = this.gameTime + AUTO_WAVE_DELAY;
      else if (this.activeWaves.length > 0) this.autoWaveAt = null;
      const clearHint = this.waveIndex >= WAVES.length
        ? `+${reward}g${extStr}. Clear the board to win.`
        : willAuto
          ? `+${reward}g${extStr}. Next: ${nextName} in ${AUTO_WAVE_DELAY}s · Space early${benchMsg}`
          : `+${reward}g${extStr}. Next: ${nextName} · ${this.activeWaves.length} still live${benchMsg}`;
      this.setWaveText(`Wave ${last.id} cleared`, clearHint);
      this.setArmorPill([]);
      this.shellEvent("clear");
      this.refreshButtons();
    }
    if (this.autoWaveAt != null && this.gameTime >= this.autoWaveAt) {
      this.autoWaveAt = null;
      if (this.state === "running" && this.activeWaves.length === 0 && this.waveIndex < WAVES.length)
        this.startNextWave();
    }
    if (this.overrun >= OVERRUN_MAX) this.end(false);
    // Checked every tick, not only when a wave clears: lapped creeps belong to no
    // wave, so killing the last one clears nothing and the run would never end.
    else if (this.waveIndex >= WAVES.length && this.activeWaves.length === 0 && this.spawnQueue.length === 0 && this.enemies.length === 0) {
      this.autoWaveAt = null; this.setWaveText("All clear", "Final wave done!"); this.setArmorPill([]); this.end(true); return;
    }
    if (this._shake && this._shake.t > 0) { this._shake.t -= dt; if (this._shake.t <= 0) this._shake = null; }
  }

  moveEnemies(dt) {
    for (const en of this.enemies) {
      if (en.hp <= 0) continue;
      const speed = en.speed * (this.gameTime < en.slowUntil ? (1 - (en.slowFactor || 0)) : 1);
      let remaining = speed * dt;
      const path = en.path, last = path.length - 1;
      while (remaining > 0 && en.wp < last) {
        const tx = path[en.wp + 1][0], ty = path[en.wp + 1][1];
        const dx = tx - en.x, dy = ty - en.y, d = Math.hypot(dx, dy) || 1;
        if (d <= remaining) { en.x = tx; en.y = ty; en.wp++; remaining -= d; }
        else { en.x += (dx / d) * remaining; en.y += (dy / d) * remaining; remaining = 0; }
      }
      if (en.wp >= last) this.onLeak(en);   // re-paths onto a fresh lap rather than dying
    }
  }

  fireTowers() {
    const t = this.gameTime;
    for (const tw of this.towers) {
      const d = tw.s;
      if (!d.dtype && !d.detect) continue;
      const eff = (d.cd / 60) * tw.cdMult;
      if (t - tw.lastFire < eff) continue;
      const targets = this.pickTargets(tw, d.multishot || 1);
      if (!targets.length) continue;
      tw.lastFire = t;
      const base = d.damage * tw.dmgMult;
      if (d.dtype) this.spawnFx(tw.x, tw.y, DECAY.hot, "muzzle", Math.atan2(targets[0].y - tw.y, targets[0].x - tw.x), { dtype: d.dtype });
      tw.recoil = 1;
      for (const target of targets) {
        // Visual-only flight time: damage already resolved above, so this never
        // changes the sim (and so never diverges from the authoritative server).
        // It exists because an instant full-length beam reads as a static stick.
        const life = clamp(Math.hypot(target.x - tw.x, target.y - tw.y) / 1500, 0.06, 0.2);
        this.bullets.push({ x1: tw.x, y1: tw.y, x2: target.x, y2: target.y, color: tw.def.color, t: life, max: life, dtype: d.dtype });
        if (d.splash) {
          this.spawnFx(target.x, target.y, tw.def.color, "splash", 0, { r: d.splash });
          for (const en of this.enemies) {
            // Splash obeys the same targeting rules as a direct shot: a ground-only
            // tower never clips flyers, and un-revealed invisibles are untouchable.
            if (!this.canHit(tw, en)) continue;
            if (Math.hypot(en.x - target.x, en.y - target.y) <= d.splash) this.hit(en, base, d, tw);
          }
        } else this.hit(target, base, d, tw);
      }
    }
  }
  /** Single source of truth for "may this tower damage this enemy at all". */
  canHit(tw, en) {
    if (en.hp <= 0) return false;
    if (en.flags.includes("invisible") && !en.revealed) return false;
    if (en.flags.includes("air") && !tw.s.canAir) return false;
    return true;
  }
  pickTargets(tw, n) {
    const inRange = [];
    for (const en of this.enemies) {
      if (!this.canHit(tw, en)) continue;
      if (Math.hypot(en.x - tw.x, en.y - tw.y) > tw.s.range) continue;
      if (en.path) {
        const last = en.path.length - 1;
        const next = en.path[Math.min(en.wp + 1, last)];
        en._prog = en.wp * 10000 - Math.hypot(en.x - next[0], en.y - next[1]);
      } else en._prog = en.netProg ?? 0;
      en._dist = Math.hypot(en.x - tw.x, en.y - tw.y);
      inRange.push(en);
    }
    const prio = tw.priority || "furthest";
    if (inRange.length > 1) {
      inRange.sort((a, b) => {
        if (prio === "closest") return a._dist - b._dist;
        if (prio === "strongest") return b.hp - a.hp;
        if (prio === "weakest") return a.hp - b.hp;
        return b._prog - a._prog;
      });
    }
    return n <= 1 ? (inRange.length ? [inRange[0]] : []) : inRange.slice(0, n);
  }
  checkBossPhase(en) {
    if (!en.flags.includes("boss") || en.hp <= 0) return;
    const frac = en.hp / en.maxHp;
    if (en.phase < 2 && frac <= 0.6) {
      en.phase = 2;
      en.speed *= 1.25;
      this.shellEvent("phase");
      this.shakeCamera(0.35, 8);
      this.spawnFx(en.x, en.y, THREAT.crit, "bossburst");
      this.setWaveText("PHASE 2", "Boss accelerating — hold the line.");
    } else if (en.phase < 3 && frac <= 0.25) {
      en.phase = 3;
      en.speed *= 1.15;
      this.shellEvent("phase");
      this.shakeCamera(0.45, 10);
      this.spawnFx(en.x, en.y, THREAT.crit, "bossburst");
      this.setWaveText("PHASE 3", "Adds inbound — finish it.");
      const path = en.path || PATH_VARIANTS[en.corner || 0][en.fork || 0];
      const diff = DIFFICULTY[this.difficulty] || DIFFICULTY.normal;
      for (let i = 0; i < 2; i++) {
        const e = ENEMIES.Armored;
        const hp = Math.round(40 * Math.pow(1.1, Math.max(0, this.waveIndex - 1)) * diff.hp * e.health_mult);
        this.enemies.push({
          x: path[0][0], y: path[0][1], wp: 0, path, fork: en.fork || 0, corner: en.corner || 0,
          hp, maxHp: hp, speed: BASE_SPEED * e.speed_mult, baseSpeed: BASE_SPEED * e.speed_mult,
          def: e, enemy: "Armored", bounty: Math.round((3 + Math.floor(this.waveIndex / 3) + e.bounty_bonus) * diff.bounty),
          rec: en.rec, flags: e.flags, armor: en.armor, color: e.color,
          slowUntil: 0, slowFactor: 0, poison: 0, poisonUntil: 0, revealed: true, phase: 0, revealFlash: 0,
        });
        if (en.rec) en.rec.alive++;
      }
    }
  }
  hit(en, base, d, tw) {
    if (en.hp <= 0) return;
    const mult = d.dtype ? (ARMOR_MATRIX[d.dtype][en.armor] ?? 1) : 1;
    if (tw) {
      en.lastHitPlayer = tw.player ?? 0;
      // Effective damage, overkill excluded — this is the number the inspector
      // reports, so it has to mean "HP actually removed", not "HP swung at".
      tw.dealt = (tw.dealt || 0) + Math.min(en.hp, base * mult);
    }
    en.hp -= base * mult;
    const immune = en.flags.includes("immune");
    if (d.slow && !immune) {
      const activeSlow = (en.slowUntil > this.gameTime) ? (en.slowFactor || 0) : 0;
      en.slowFactor = Math.max(activeSlow, d.slow);
      en.slowUntil = this.gameTime + d.slowDur / 60;
      this.spawnFx(en.x, en.y, "#67e8f9", "frost");
    } else if (d.slow && immune) {
      // crossed frost glyph handled in draw
      en._immuneFlash = this.gameTime + 0.25;
    }
    if (d.poison && !immune) {
      const activePoison = (en.poisonUntil > this.gameTime) ? en.poison : 0;
      en.poison = Math.max(activePoison, d.poison);
      en.poisonUntil = this.gameTime + d.poisonDur / 60;
    }
    if (en.hp > 0) this.spawnFx(en.x, en.y, DECAY.hot, "spark");
    this.checkBossPhase(en);
    if (en.hp <= 0) this.onKill(en);
  }
  onKill(en) {
    if (en._dead) return; en._dead = true;
    // Clearing the backlog pays twice: the bounty, and the weight comes off.
    if (en.lapped && en.weight) {
      this.overrun = Math.max(0, this.overrun - en.weight);
      this.spawnFx(en.x, en.y - 18, "#a8d98f", "text", 0, { txt: `-${Math.round(en.weight)} overrun` });
    }
    this.players[en.lastHitPlayer ?? 0].gold += en.bounty;
    if (en.flags.includes("boss")) { this.spawnFx(en.x, en.y, en.color, "bossburst"); this.shakeCamera(0.38, 7); SFX.boss(); }
    else {
      this.spawnFx(en.x, en.y, en.color, "puff");
      if (en.flags.includes("hero")) this.shakeCamera(0.18, 3);
      SFX.kill();
    }
    if (en.bounty > 0) this.spawnFx(en.x, en.y - 10, BRASS, "text", 0, { txt: `+${en.bounty}` });
    this.refreshButtons();
  }
  shakeCamera(duration, intensity) {
    if (this.reducedMotion) { intensity *= 0.35; duration *= 0.7; }
    if (this._shake && this._shake.t > 0 && intensity < this._shake.intensity) return;
    this._shake = { t: duration, dur: duration, intensity };
  }
  /**
   * A creep reached the green circle. It does not die and you do not lose a
   * life: it joins the overrun pool and starts another lap, carrying a weight
   * you can take back off the meter by killing it. Each lap it survives makes
   * it heavier, so a leaker nobody can reach still ends the game eventually
   * rather than parking there forever.
   */
  onLeak(en) {
    if (en.rec) { en.rec.alive--; en.rec = null; }  // release it: its wave can still clear
    en.laps = (en.laps || 0) + 1;
    en.lapped = true;
    if (en.laps > LAP_DESPAWN) { en.leaked = true; return; }  // culled below; weight stays
    const prev = en.weight || 0;
    en.weight = leakWeight(en);
    this.overrun = Math.min(OVERRUN_MAX, this.overrun + (en.weight - prev));
    en.wp = 0; en.x = en.path[0][0]; en.y = en.path[0][1];
    this.shellEvent("leak");
    this.spawnFx(CENTER.x, CENTER.y, THREAT.crit, "ring", 0, { r: 60 });
    this.spawnFx(CENTER.x, CENTER.y - 28, THREAT.crit, "text", 0,
      { txt: en.laps === 1 ? `+${Math.round(en.weight)} overrun` : `lap ${en.laps} · +${Math.round(en.weight - prev)}` });
    SFX.leak();
    this.refreshButtons();
  }

  // ---- loop + render
  loop() {
    const t = nowMs();
    let dt = (t - this.last) / 1000; this.last = t;
    if (dt > 0.05) dt = 0.05;
    this.panFromKeys(dt);
    // Global PPI sweep — wall-clock. Reduced-motion: freeze sweep.
    if (!this.reducedMotion) this.sweepAngle = (this.sweepAngle + dt * (Math.PI * 2 / MOTION.sweep)) % (Math.PI * 2);
    if (this._shellFlash > 0) this._shellFlash -= dt;
    // Center threat: nearest enemy progress toward leak
    let threat = 0;
    for (const en of this.enemies) {
      if (en.hp <= 0) continue;
      // netProg is the server's RAW progress (`wp * 10000 - distToNext`), not a
      // fraction — feeding it in directly made `threat` tens of thousands, which
      // blew the centre beacon's radius up past the viewport and flooded the
      // whole field with THREAT.crit. Online-only, and broken since v2.0.0.
      const prog = en.path
        ? en.wp / Math.max(1, en.path.length - 1)
        : (en.netProg || 0) / (NET_PROG_FULL || 1);
      threat = Math.max(threat, clamp(prog, 0, 1));
      if (en.flags.includes("boss")) threat = Math.max(threat, 0.55 + (en.phase || 1) * 0.12);
    }
    this._centerThreat = clamp(threat, 0, 1);
    if (this.inDanger()) this._centerThreat = Math.max(this._centerThreat, 0.7);
    // 2×/3× = run the fixed-step sim multiple times per frame (keeps physics stable)
    const steps = this.net ? 1 : this.state === "running" ? this.speed : 1;
    for (let i = 0; i < steps; i++) this.update(dt);
    document.getElementById("timer").textContent = fmt(this.runMs);
    this.draw(dt);
    requestAnimationFrame(() => this.loop());
  }

  // Martian arena: dust field, rust trenches, Gold Society pit, Iron Rain pads.
  // Cached once into a world-space offscreen canvas and blitted every frame.
  buildStaticLayer() {
    const cv = this.staticLayer;
    cv.width = WORLD; cv.height = WORLD;
    const g = cv.getContext("2d");
    g.clearRect(0, 0, WORLD, WORLD);

    // Martian night — warm void radial. Values sit higher than the v2.3 field so
    // the lane trenches below can read as *darker* than the ground they cut through;
    // before this the lane and the ground were within a few points of luminance.
    const vg = g.createRadialGradient(CENTER.x, CENTER.y, 0, CENTER.x, CENTER.y, WORLD * 0.85);
    vg.addColorStop(0, "#241309"); vg.addColorStop(0.45, "#190d09"); vg.addColorStop(1, "#100706");
    g.fillStyle = vg; g.fillRect(0, 0, WORLD, WORLD);

    // Dust / regolith speckles (seeded, stable)
    let dustSeed = 0xC0FFEE ^ (this.seed || 1);
    const dustRand = () => { dustSeed |= 0; dustSeed = dustSeed + 0x6D2B79F5 | 0; let t = Math.imul(dustSeed ^ dustSeed >>> 15, 1 | dustSeed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    for (let i = 0; i < 900; i++) {
      const x = dustRand() * WORLD, y = dustRand() * WORLD, a = 0.04 + dustRand() * 0.1;
      g.fillStyle = dustRand() > 0.7 ? `rgba(201,163,92,${a})` : `rgba(107,78,61,${a + 0.05})`;
      g.fillRect(x, y, 1 + (dustRand() > 0.85 ? 1 : 0), 1);
    }
    // Soft crater scars
    for (let i = 0; i < 18; i++) {
      const x = 80 + dustRand() * (WORLD - 160), y = 80 + dustRand() * (WORLD - 160);
      const r = 18 + dustRand() * 55;
      g.strokeStyle = `rgba(139,58,47,${0.08 + dustRand() * 0.1})`; g.lineWidth = 2;
      g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.stroke();
    }

    // Concentric range rings — oxidized iron, faint gold numerals
    const ringCount = 5, maxR = WORLD * 0.7;
    g.lineWidth = 1; g.strokeStyle = BEZEL;
    g.font = "600 11px ui-monospace, SFMono-Regular, Menlo, monospace";
    g.textAlign = "left"; g.textBaseline = "middle";
    for (let i = 1; i <= ringCount; i++) {
      const r = (maxR / ringCount) * i;
      g.globalAlpha = 0.32;
      g.beginPath(); g.arc(CENTER.x, CENTER.y, r, 0, Math.PI * 2); g.stroke();
      g.globalAlpha = 0.5; g.fillStyle = BRASS;
      g.fillText(String(Math.round(r)), CENTER.x + 6, CENTER.y - r);
    }
    g.globalAlpha = 1;

    // Outer bezel ticks
    const bezelR = maxR;
    for (let deg = 0; deg < 360; deg += 10) {
      const a = (deg * Math.PI) / 180, long = deg % 30 === 0;
      const r0 = bezelR - (long ? 14 : 7);
      g.globalAlpha = long ? 0.55 : 0.25;
      g.lineWidth = long ? 1.6 : 1;
      g.strokeStyle = long ? BRASS : BEZEL;
      g.beginPath();
      g.moveTo(CENTER.x + Math.cos(a) * r0, CENTER.y + Math.sin(a) * r0);
      g.lineTo(CENTER.x + Math.cos(a) * bezelR, CENTER.y + Math.sin(a) * bezelR);
      g.stroke();
    }
    g.globalAlpha = 1;

    // World frame — iron double border + gold corner studs
    g.strokeStyle = BEZEL; g.lineWidth = 3;
    g.strokeRect(1.5, 1.5, WORLD - 3, WORLD - 3);
    g.strokeStyle = "rgba(139,58,47,.45)"; g.lineWidth = 1;
    g.strokeRect(6, 6, WORLD - 12, WORLD - 12);
    g.fillStyle = BRASS;
    for (const [cx, cy] of [[10, 10], [WORLD - 10, 10], [WORLD - 10, WORLD - 10], [10, WORLD - 10]]) {
      g.beginPath(); g.arc(cx, cy, 3, 0, Math.PI * 2); g.fill();
    }

    if (this.players.length > 1) {
      const half = WORLD / 2;
      g.save(); g.setLineDash([10, 6]); g.strokeStyle = "rgba(232,227,211,.12)"; g.lineWidth = 1.5;
      g.beginPath(); g.moveTo(half, 0); g.lineTo(half, WORLD); g.stroke();
      if (this.players.length >= 3) { g.beginPath(); g.moveTo(0, half); g.lineTo(WORLD, half); g.stroke(); }
      g.restore();
    }

    // Build plates — the single biggest readability fix. Before this, buildable
    // ground was indistinguishable from dead space, so players clicked blind.
    // Every legal pad gets a raised regolith plate; pads inside tower-range of a
    // lane are tinted warmer, so prime real estate is visible before you commit.
    this.buildableCells = [];
    for (let c = 0; c < GRID; c++) {
      for (let r = 0; r < GRID; r++) {
        const x = c * CELL + CELL / 2, y = r * CELL + CELL / 2;
        const d = distToPaths(x, y);
        if (d <= PATH_CLEAR) continue;
        this.buildableCells.push([c, r]);
        const prime = d < PATH_CLEAR + 60;              // inside most towers' first ring
        const px = c * CELL + 4, py = r * CELL + 4, pw = CELL - 8;
        g.fillStyle = prime ? "rgba(78,56,42,.34)" : "rgba(52,40,33,.26)";
        this.round(px, py, pw, pw, 4, g); g.fill();
        // top-left bevel so the plate reads as raised hardware, not a flat swatch
        g.strokeStyle = prime ? "rgba(201,163,92,.18)" : "rgba(170,140,100,.07)";
        g.lineWidth = 1;
        g.beginPath(); g.moveTo(px + 0.5, py + pw - 2); g.lineTo(px + 0.5, py + 0.5); g.lineTo(px + pw - 2, py + 0.5); g.stroke();
        g.strokeStyle = "rgba(8,4,3,.4)";
        g.beginPath(); g.moveTo(px + pw - 0.5, py + 2); g.lineTo(px + pw - 0.5, py + pw - 0.5); g.lineTo(px + 2, py + pw - 0.5); g.stroke();
      }
    }

    // Path trenches — mined shafts / Iron Rain approach lanes (rust floor + gold core)
    g.lineCap = "round"; g.lineJoin = "round";
    for (let k = 0; k < 4; k++) {
      for (let f = 0; f < 2; f++) {
        const path = PATH_VARIANTS[k][f];
        const alt = f === 1;
        const trace = () => {
          g.beginPath(); g.moveTo(path[0][0], path[0][1]);
          for (let i = 1; i < path.length; i++) g.lineTo(path[i][0], path[i][1]);
          g.stroke();
        };
        if (alt) {
          // Fork lane (seeded CCW variant) — dashed ghost so it never competes
          // with the primary lane for attention, but is still plainly a lane.
          g.setLineDash([9, 11]);
          g.strokeStyle = "rgba(14,7,5,.62)"; g.lineWidth = PATH_W; trace();
          g.strokeStyle = "rgba(139,58,47,.55)"; g.lineWidth = 1.6; trace();
          g.setLineDash([]);
          continue;
        }
        // Primary lane: bright kerb rail, then a much darker trench floor cut
        // into it. The kerb/floor value gap is what makes the lane legible.
        g.strokeStyle = "rgba(146,80,52,.80)"; g.lineWidth = PATH_W; trace();          // kerb
        g.strokeStyle = "rgba(10,5,4,.96)";   g.lineWidth = PATH_W - 7; trace();       // trench floor
        g.strokeStyle = "rgba(44,22,16,.9)";  g.lineWidth = PATH_W - 13; trace();      // worn centre
        g.strokeStyle = DECAY.after; g.globalAlpha = 0.5; g.lineWidth = 1.4; trace();  // hot core line
        g.globalAlpha = 1;
        // Sleepers across the trench — give the lane texture and a sense of travel
        g.strokeStyle = "rgba(201,163,92,.22)"; g.lineWidth = 1;
        for (let i = 0; i < path.length - 1; i++) {
          const ax = path[i][0], ay = path[i][1], bx = path[i + 1][0], by = path[i + 1][1];
          const len = Math.hypot(bx - ax, by - ay) || 1;
          const nx = -(by - ay) / len, ny = (bx - ax) / len;
          for (let d = 20; d < len; d += 36) {
            const x = ax + (bx - ax) * (d / len), y = ay + (by - ay) * (d / len);
            g.beginPath(); g.moveTo(x + nx * 9, y + ny * 9); g.lineTo(x - nx * 9, y - ny * 9); g.stroke();
          }
        }
      }
    }

    // Corner drop-pod pads (Iron Rain) + house call-signs
    g.font = "700 12px ui-monospace, SFMono-Regular, Menlo, monospace";
    g.textAlign = "center"; g.textBaseline = "middle";
    ENTRIES.forEach((c, i) => {
      const [sx, sy] = c;
      g.fillStyle = "rgba(40,16,12,.85)";
      g.beginPath();
      for (let h = 0; h < 6; h++) {
        const a = (h / 6) * Math.PI * 2 - Math.PI / 6;
        const px = sx + Math.cos(a) * 16, py = sy + Math.sin(a) * 16;
        h ? g.lineTo(px, py) : g.moveTo(px, py);
      }
      g.closePath(); g.fill();
      g.strokeStyle = BRASS; g.lineWidth = 1.6; g.globalAlpha = 0.85; g.stroke();
      g.fillStyle = SCARLET; g.globalAlpha = 0.9; g.beginPath(); g.arc(sx, sy, 4.5, 0, Math.PI * 2); g.fill();
      g.globalAlpha = 0.55; g.fillStyle = BRASS;
      const cOff = [[-30, -30], [30, -30], [30, 30], [-30, 30]];
      g.fillText(CALLSIGNS[i], sx + cOff[i][0], sy + cOff[i][1]);
      g.globalAlpha = 1;
    });

    // Starter pocket crosses
    g.strokeStyle = BRASS; g.globalAlpha = 0.45; g.lineWidth = 1.4;
    for (const p of POSITIONS) {
      g.beginPath();
      g.moveTo(p.x - 7, p.y); g.lineTo(p.x + 7, p.y);
      g.moveTo(p.x, p.y - 7); g.lineTo(p.x, p.y + 7);
      g.stroke();
      g.beginPath(); g.arc(p.x, p.y, 3, 0, 7); g.stroke();
    }
    g.globalAlpha = 1;

    // Center — Gold Society pit / Howler's circle (the leak landmark)
    const pit = g.createRadialGradient(CENTER.x, CENTER.y, 4, CENTER.x, CENTER.y, 42);
    pit.addColorStop(0, "rgba(232,197,71,.35)"); pit.addColorStop(0.5, "rgba(92,61,20,.4)"); pit.addColorStop(1, "rgba(20,8,6,0)");
    g.fillStyle = pit; g.beginPath(); g.arc(CENTER.x, CENTER.y, 42, 0, Math.PI * 2); g.fill();
    g.strokeStyle = BEZEL; g.lineWidth = 3;
    g.beginPath(); g.arc(CENTER.x, CENTER.y, 28, 0, Math.PI * 2); g.stroke();
    g.strokeStyle = BRASS; g.globalAlpha = 0.7; g.lineWidth = 2;
    g.beginPath(); g.arc(CENTER.x, CENTER.y, 34, 0, Math.PI * 2); g.stroke();
    // Laurel arcs
    g.lineWidth = 1.5; g.globalAlpha = 0.55;
    for (const side of [-1, 1]) {
      g.beginPath();
      g.arc(CENTER.x + side * 6, CENTER.y + 2, 20, side > 0 ? -1.35 : Math.PI - 1.35, side > 0 ? 1.35 : Math.PI + 1.35);
      g.stroke();
    }
    g.fillStyle = BRASS; g.globalAlpha = 0.75;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      g.beginPath(); g.arc(CENTER.x + Math.cos(a) * 28, CENTER.y + Math.sin(a) * 28, 2, 0, Math.PI * 2); g.fill();
    }
    g.globalAlpha = 1;
  }

  // Ember-trail layer: faded each frame so Gold/Scarlet marks persist like
  // heat shimmer over Mars dust. Composited under the sharp live-render layer.
  drawTrailLayer() {
    const tctx = this.trailCtx;
    tctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    tctx.fillStyle = "rgba(18,8,6,0.2)";
    tctx.fillRect(0, 0, this.cssW, this.cssH);

    tctx.save();
    tctx.scale(this.cam.zoom, this.cam.zoom);
    tctx.translate(-this.cam.x, -this.cam.y);
    if (this._shake && this._shake.t > 0) {
      const pct = this._shake.t / this._shake.dur;
      const s = this._shake.intensity * pct / this.cam.zoom;
      tctx.translate((Math.random() - 0.5) * s * 2, (Math.random() - 0.5) * s * 2);
    }
    tctx.globalCompositeOperation = "lighter";

    // Global sweep arm — Gold Society searchlight over the arena
    const slices = 14, sliceW = (Math.PI * 2) / 90, sweepR = WORLD * 0.78;
    tctx.fillStyle = DECAY.hot;
    for (let i = 0; i < slices; i++) {
      const a0 = this.sweepAngle - i * sliceW, a1 = a0 - sliceW;
      tctx.globalAlpha = 0.045 * (1 - i / slices);
      tctx.beginPath();
      tctx.moveTo(CENTER.x, CENTER.y);
      tctx.arc(CENTER.x, CENTER.y, sweepR, a0, a1, true);
      tctx.closePath(); tctx.fill();
    }

    for (const en of this.enemies) {
      if (en.hp <= 0) continue;
      tctx.globalAlpha = 0.45;
      tctx.fillStyle = en.color;
      tctx.beginPath(); tctx.arc(en.x, en.y, 3, 0, Math.PI * 2); tctx.fill();
    }

    tctx.globalAlpha = 0.4; tctx.strokeStyle = DECAY.hot; tctx.lineWidth = 3;
    for (const b of this.bullets) {
      // Burn only the stretch the bolt has actually flown, so the ember trail
      // grows behind it instead of flashing the whole line at once.
      const p = 1 - clamp(b.t / (b.max || 0.09), 0, 1);
      const tail = Math.max(0, p - 0.42);
      tctx.beginPath();
      tctx.moveTo(b.x1 + (b.x2 - b.x1) * tail, b.y1 + (b.y2 - b.y1) * tail);
      tctx.lineTo(b.x1 + (b.x2 - b.x1) * p, b.y1 + (b.y2 - b.y1) * p);
      tctx.stroke();
    }

    tctx.globalAlpha = 1;
    tctx.globalCompositeOperation = "source-over";
    tctx.restore();
  }

  draw(dt) {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = VOID_OUTER; ctx.fillRect(0, 0, this.cssW, this.cssH);

    this.drawTrailLayer();
    // composite the trail (device-pixel 1:1 blit, screen space) UNDER the sharp layer
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this.trailCanvas, 0, 0);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    ctx.save();
    ctx.scale(this.cam.zoom, this.cam.zoom);
    ctx.translate(-this.cam.x, -this.cam.y);
    // Screen shake — world-space offset only, HUD unaffected
    if (this._shake && this._shake.t > 0) {
      const pct = this._shake.t / this._shake.dur;
      const s = this._shake.intensity * pct / this.cam.zoom;
      ctx.translate((Math.random() - 0.5) * s * 2, (Math.random() - 0.5) * s * 2);
    }

    // cached static world layer (void gradient + range rings + bezel + paths + ticks)
    ctx.drawImage(this.staticLayer, 0, 0, WORLD, WORLD);
    this.drawLaneFlow(ctx);
    this.drawSpawnGates(ctx);

    // Gold Society pit beacon — intensity tracks leak threat / boss / overrun
    const threat = this._centerThreat || 0;
    const cpulse = this.reducedMotion ? 0.5 : (0.5 + 0.5 * Math.sin(this.gameTime * (2.4 + threat * 2)));
    const cr = 8 + cpulse * 3 + threat * 6;
    ctx.fillStyle = threat > 0.75 ? THREAT.crit : DECAY.hot;
    ctx.globalAlpha = 0.85 + threat * 0.15;
    ctx.beginPath(); ctx.arc(CENTER.x, CENTER.y, cr, 0, 7); ctx.fill();
    ctx.strokeStyle = DECAY.core; ctx.globalAlpha = 0.4 + threat * 0.4; ctx.lineWidth = 2.2;
    ctx.beginPath(); ctx.arc(CENTER.x, CENTER.y, 18 + cpulse * 4 + threat * 8, 0, 7); ctx.stroke();
    // Inner scarlet ring when under pressure
    if (threat > 0.35) {
      ctx.strokeStyle = SCARLET; ctx.globalAlpha = 0.25 + threat * 0.35; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(CENTER.x, CENTER.y, 12 + cpulse * 2, 0, 7); ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // multiplayer zone call-signs — live (active-player emphasis changes every frame)
    if (this.players.length > 1) {
      ctx.font = "700 20px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.textAlign = "center"; ctx.textBaseline = "middle";
      const lp = { 2: [[MAZE_IN + 70, WORLD / 2], [WORLD - MAZE_IN - 70, WORLD / 2]], 3: [[MAZE_IN + 70, MAZE_IN + 70], [WORLD - MAZE_IN - 70, MAZE_IN + 70], [WORLD / 2, WORLD - MAZE_IN - 70]], 4: [[MAZE_IN + 70, MAZE_IN + 70], [WORLD - MAZE_IN - 70, MAZE_IN + 70], [WORLD - MAZE_IN - 70, WORLD - MAZE_IN - 70], [MAZE_IN + 70, WORLD - MAZE_IN - 70]] }[this.players.length] || [];
      lp.forEach((pos, i) => {
        ctx.globalAlpha = i === this.activePlayer ? 0.92 : 0.28;
        ctx.fillStyle = this.players[i].color;
        ctx.fillText(CALLSIGNS[i] || this.players[i].name, pos[0], pos[1]);
      });
      ctx.globalAlpha = 1;
    }

    // build hover preview — a tower is always selected (digits 1-0 / Escape fall back to Basic),
    // so valid cells light up on hover as a placement affordance.
    if (this.hoverWorld && this.state === "running") {
      const { c, r } = this.cellOf(this.hoverWorld.x, this.hoverWorld.y);
      const def = TOWERS[this.selected];
      if (!def) return;
      const ok = this.gold >= def.cost && this.cellBuildable(c, r);
      ctx.fillStyle = ok ? "rgba(232,197,71,.22)" : "rgba(161,58,46,.28)";
      ctx.fillRect(c * CELL, r * CELL, CELL, CELL);
      ctx.strokeStyle = ok ? "rgba(232,197,71,.75)" : "rgba(161,58,46,.8)"; ctx.lineWidth = 1.5;
      ctx.strokeRect(c * CELL + 1.5, r * CELL + 1.5, CELL - 3, CELL - 3);
      const ctr = this.cellCenter(c, r);
      if (ok && def.range > 0) {
        ctx.strokeStyle = "rgba(232,197,71,.28)"; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(ctr.x, ctr.y, def.range, 0, 7); ctx.stroke();
      }
      if (ok && def.aura) {
        ctx.strokeStyle = "rgba(232,227,211,.16)"; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(ctr.x, ctr.y, def.aura.radius, 0, 7); ctx.stroke();
      }
    }

    // towers
    for (const tw of this.towers) this.drawTower(ctx, tw, dt || 0.016);
    // selected-tower highlight + range (classic TD: bright ring + upgrade cue)
    const sel = this.selectedTower;
    if (sel && this.towers.includes(sel)) {
      ctx.strokeStyle = DECAY.hot; ctx.lineWidth = 2.5;
      this.round(sel.c * CELL + 2, sel.r * CELL + 2, CELL - 4, CELL - 4, 6); ctx.stroke();
      ctx.strokeStyle = "rgba(232,227,211,.55)"; ctx.lineWidth = 1;
      this.round(sel.c * CELL + 5, sel.r * CELL + 5, CELL - 10, CELL - 10, 5); ctx.stroke();
      if (sel.s.range > 0) { ctx.strokeStyle = "rgba(232,197,71,.45)"; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(sel.x, sel.y, sel.s.range, 0, 7); ctx.stroke(); }
      if (sel.s.aura) { ctx.strokeStyle = "rgba(232,227,211,.25)"; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(sel.x, sel.y, sel.s.aura.radius, 0, 7); ctx.stroke(); }
      // Upgradeable cue — chevron above the pad so players see they can spend
      const canUp = sel.level < MAX_LEVEL || (!sel.spec && hasSpec(sel.type));
      if (canUp) {
        const cy = sel.r * CELL - 4;
        ctx.fillStyle = DECAY.core;
        ctx.beginPath();
        ctx.moveTo(sel.x, cy - 6); ctx.lineTo(sel.x + 7, cy + 2); ctx.lineTo(sel.x - 7, cy + 2);
        ctx.closePath(); ctx.fill();
      }
    }

    // bullets/beams — the decay ramp carries all "aliveness"; 'lighter' composite
    // makes overlapping shots accumulate into bright phosphor beams
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    for (const b of this.bullets) {
      const p = 1 - clamp(b.t / (b.max || 0.09), 0, 1);          // 0 → 1 along the shot
      const tail = Math.max(0, p - 0.42);
      const hx = b.x1 + (b.x2 - b.x1) * p,    hy = b.y1 + (b.y2 - b.y1) * p;
      const sx = b.x1 + (b.x2 - b.x1) * tail, sy = b.y1 + (b.y2 - b.y1) * tail;
      ctx.strokeStyle = b.color || DECAY.core; ctx.lineWidth = 4.5; ctx.globalAlpha = 0.34;
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(hx, hy); ctx.stroke();
      ctx.strokeStyle = DECAY.hot; ctx.lineWidth = 1.8; ctx.globalAlpha = 0.95;
      ctx.beginPath(); ctx.moveTo(sx, sy); ctx.lineTo(hx, hy); ctx.stroke();
      ctx.fillStyle = DECAY.hot; ctx.globalAlpha = 1;
      ctx.beginPath(); ctx.arc(hx, hy, 2.4, 0, 7); ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    // enemies
    for (const en of this.enemies) { if (en.hp > 0) this.drawCreep(ctx, en); }

    // effects on top — 'lighter' makes death puffs and muzzle flashes additively glow
    ctx.save();
    ctx.globalCompositeOperation = "lighter";
    this.drawFx(ctx);
    ctx.restore();

    ctx.restore(); // end world transform

    this.drawVignette(); // screen-space radial gradient — darkens edges, focuses center
    this.drawMinimap();  // minimap draws over vignette
    ctx.lineWidth = 1;
  }

  /**
   * Chevrons drifting along each primary lane toward the centre. The static
   * trench says "this is a road"; this says which way the road runs — which the
   * four-corner spiral badly needs, because a lane doubles back on itself.
   * Segments outside the camera are skipped, so cost tracks what you can see.
   */
  drawLaneFlow(ctx) {
    const SPACING = 130, SPEED = 42;
    const phase = this.reducedMotion ? 0 : (this.gameTime * SPEED) % SPACING;
    const vx0 = this.cam.x - 40, vy0 = this.cam.y - 40;
    const vx1 = this.cam.x + this.cssW / this.cam.zoom + 40, vy1 = this.cam.y + this.cssH / this.cam.zoom + 40;
    ctx.save();
    ctx.globalAlpha = 0.3;
    ctx.strokeStyle = DECAY.mid;
    ctx.lineWidth = 2;
    ctx.lineCap = "round";
    for (let k = 0; k < 4; k++) {
      const path = PATH_VARIANTS[k][0];
      let carried = 0;
      for (let i = 0; i < path.length - 1; i++) {
        const ax = path[i][0], ay = path[i][1], bx = path[i + 1][0], by = path[i + 1][1];
        const len = Math.hypot(bx - ax, by - ay) || 1;
        const visible = Math.max(ax, bx) >= vx0 && Math.min(ax, bx) <= vx1 &&
                        Math.max(ay, by) >= vy0 && Math.min(ay, by) <= vy1;
        if (visible) {
          const ux = (bx - ax) / len, uy = (by - ay) / len, nx = -uy, ny = ux;
          for (let d = ((SPACING - ((carried + phase) % SPACING)) % SPACING); d < len; d += SPACING) {
            const x = ax + ux * d, y = ay + uy * d;
            ctx.beginPath();
            ctx.moveTo(x - ux * 5 + nx * 5, y - uy * 5 + ny * 5);
            ctx.lineTo(x + ux * 5, y + uy * 5);
            ctx.lineTo(x - ux * 5 - nx * 5, y - uy * 5 - ny * 5);
            ctx.stroke();
          }
        }
        carried += len;
      }
    }
    ctx.restore();
  }

  /**
   * Corner gates light up while their lane is feeding creeps. In a four-corner
   * map the player otherwise has to scan the whole arena to find the pressure.
   */
  drawSpawnGates(ctx) {
    const hot = [false, false, false, false];
    for (const s of this.spawnQueue) if (s.corner != null) hot[s.corner] = true;
    for (const en of this.enemies) if (en.hp > 0 && en.corner != null && en.wp < 3) hot[en.corner] = true;
    const t = this.gameTime;
    ENTRIES.forEach(([sx, sy], i) => {
      const live = hot[i];
      const pulse = this.reducedMotion ? 0.6 : 0.5 + 0.5 * Math.sin(t * 4 - i);
      ctx.save();
      ctx.globalAlpha = live ? 0.5 + pulse * 0.45 : 0.22;
      ctx.strokeStyle = live ? SCARLET : BEZEL;
      ctx.lineWidth = live ? 2.6 : 1.4;
      ctx.beginPath(); ctx.arc(sx, sy, 20 + (live ? pulse * 5 : 0), 0, 7); ctx.stroke();
      if (live) {
        ctx.globalAlpha = 0.3 * pulse;
        ctx.fillStyle = SCARLET;
        ctx.beginPath(); ctx.arc(sx, sy, 16, 0, 7); ctx.fill();
      }
      ctx.restore();
    });
  }

  // ---- procedural sprites (Iron Rain / Society castes)
  // Unit fills use caste color with a light→dark radial so Red miners, Gray
  // legion, Gold Peerless, etc. read at a glance. Shape vocabulary unchanged.
  getCasteGradient(ctx, rad, hex) {
    const key = Math.round(rad * 4) + "|" + hex;
    let grad = this._decayGrad[key];
    if (!grad) {
      grad = ctx.createRadialGradient(0, 0, 0, 0, 0, rad);
      grad.addColorStop(0, "#fff6e0");
      grad.addColorStop(0.22, hex);
      grad.addColorStop(0.75, hex);
      grad.addColorStop(1, "#1a0a08");
      this._decayGrad[key] = grad;
    }
    return grad;
  }
  getDecayGradient(ctx, rad) { return this.getCasteGradient(ctx, rad, DECAY.core); }

  // PulseArmor housing — iron plate + gold studs (cached per tower instance)
  buildTowerBezel(col) {
    // Authored at 2× and drawn at PAD world px, so the pad stays crisp when the
    // player zooms in (the old 1:1 bitmap went soft past 1× zoom).
    // `col` is the tower's type hue, baked into the core: at the default zoom a
    // pad is ~15 screen px, far too small to identify from a thin accent rim, so
    // the type colour has to be the loudest thing on the pad.
    const SS = 2, S = TOWER_PAD, R = S / 2, k = S / 32;
    const cv = document.createElement("canvas"); cv.width = S * SS; cv.height = S * SS;
    const g = cv.getContext("2d");
    g.scale(SS, SS);
    // Grounding shadow so the pad sits on the plate instead of floating on it
    const sh = g.createRadialGradient(R, R + 1.5 * k, 6 * k, R, R + 1.5 * k, 17 * k);
    sh.addColorStop(0, "rgba(0,0,0,.65)"); sh.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = sh; g.fillRect(0, 0, S, S);
    g.fillStyle = "#0d0705";                               // darker than any build plate
    this.round(1, 1, S - 2, S - 2, 5 * k, g); g.fill();
    // Hex pad silhouette
    g.fillStyle = "#241611";
    g.beginPath();
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 - Math.PI / 6;
      const px = R + Math.cos(a) * 13 * k, py = R + Math.sin(a) * 13 * k;
      i ? g.lineTo(px, py) : g.moveTo(px, py);
    }
    g.closePath(); g.fill();
    g.strokeStyle = BEZEL; g.lineWidth = 1.5 * k; g.stroke();
    // Type-coloured core — the glanceable identity of the tower
    const core = g.createRadialGradient(R - 2.5 * k, R - 2.5 * k, 1, R, R, 9.5 * k);
    core.addColorStop(0, "#ffffff"); core.addColorStop(0.28, col); core.addColorStop(1, "#1b0f0b");
    g.fillStyle = core; g.beginPath(); g.arc(R, R, 9.5 * k, 0, Math.PI * 2); g.fill();
    g.strokeStyle = "rgba(0,0,0,.55)"; g.lineWidth = 1.2 * k;
    g.beginPath(); g.arc(R, R, 9.5 * k, 0, Math.PI * 2); g.stroke();
    g.strokeStyle = BRASS; g.lineWidth = 1.4 * k; g.globalAlpha = 0.9;
    g.beginPath(); g.arc(R, R, 12 * k, 0, Math.PI * 2); g.stroke();
    g.globalAlpha = 1; g.fillStyle = BRASS;
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 - Math.PI / 6;
      g.beginPath(); g.arc(R + Math.cos(a) * 13 * k, R + Math.sin(a) * 13 * k, 1.7 * k, 0, Math.PI * 2); g.fill();
    }
    return cv;
  }
  drawTower(ctx, tw, dt) {
    const x = tw.x, y = tw.y, s = tw.s, col = tw.def.color, t = this.gameTime;
    const kind = s.aura ? "aura" : s.income && !s.dtype ? "mint" : tw.type === "frost" ? "crystal" : (tw.type === "poison" && !s.splash) ? "orb" : tw.type === "detector" ? "radar" : tw.type === "void" ? "void" : "barrel";
    const selected = this.selectedTower === tw;
    let target = null;
    if (kind === "barrel" || kind === "crystal" || kind === "orb" || (kind === "void")) {
      target = this.pickTargets(tw, 1)[0];
      if (target) {
        let a = Math.atan2(target.y - y, target.x - x), d = a - tw.angle;
        while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
        tw.angle += d * (this.reducedMotion ? 1 : 0.28);
      }
    } else if (kind === "radar" && !this.reducedMotion) tw.angle += 0.06;
    if (tw.recoil > 0) tw.recoil = Math.max(0, tw.recoil - dt * 6);
    // Placement pop (game-feel): one quick scale pulse when the tower lands.
    // `pop` may be absent on server-mirrored towers (net.js) — guard with ??.
    if ((tw.pop ?? 0) > 0) tw.pop = Math.max(0, tw.pop - dt);

    if (!tw._bezel) tw._bezel = this.buildTowerBezel(col);
    const popSc = this.reducedMotion || !(tw.pop > 0) ? 1 : 1 + 0.22 * Math.sin((tw.pop / 0.25) * Math.PI);
    const half = (TOWER_PAD / 2) * popSc;
    ctx.drawImage(tw._bezel, x - half, y - half, TOWER_PAD * popSc, TOWER_PAD * popSc);

    const hover = this.hoverWorld && Math.hypot(this.hoverWorld.x - x, this.hoverWorld.y - y) < CELL;
    if (s.range > 0 && (selected || hover)) {
      if (target === null) target = this.pickTargets(tw, 1)[0];
      if (tw._wedgeAngle == null) tw._wedgeAngle = -Math.PI / 2;
      if (target) {
        let a = Math.atan2(target.y - y, target.x - x), d = a - tw._wedgeAngle;
        while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI;
        tw._wedgeAngle += d * 0.35;
      } else if (!this.reducedMotion) tw._wedgeAngle += dt * 0.7;
      const firing = t - tw.lastFire < MOTION.snap;
      const wedgeW = firing ? 0.28 : 0.48;
      ctx.save();
      ctx.globalAlpha = firing ? 0.24 : 0.12;
      ctx.fillStyle = DECAY.hot;
      ctx.beginPath(); ctx.moveTo(x, y);
      ctx.arc(x, y, s.range, tw._wedgeAngle - wedgeW / 2, tw._wedgeAngle + wedgeW / 2);
      ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    if (s.aura) {
      ctx.save();
      ctx.setLineDash([4, 6]);
      ctx.strokeStyle = col;
      ctx.globalAlpha = selected ? 0.35 : 0.14;
      ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(x, y, s.aura.radius, 0, 7); ctx.stroke();
      ctx.restore();
    }

    // PulseArmor rim (caste accent = tower type color)
    ctx.strokeStyle = col;
    ctx.globalAlpha = tw.spec ? 0.95 : tw.level === 3 ? 0.8 : tw.level === 2 ? 0.55 : 0.4;
    ctx.lineWidth = tw.spec ? 2.8 : 2.1;
    ctx.beginPath(); ctx.arc(x, y, 10.5, 0, 7); ctx.stroke();
    ctx.globalAlpha = 1;

    ctx.fillStyle = col;
    const recoil = (tw.recoil || 0) * 3;
    if (kind === "barrel") {
      // Slanted razor / pulse-cannon — Gold Society war engine
      ctx.save(); ctx.translate(x, y); ctx.rotate(tw.angle);
      const n = s.multishot || (tw.type === "rapid" ? 2 : 1), len = 10 + Math.min(16, s.range / 40) - recoil;
      ctx.fillStyle = "#2a1a14";
      ctx.beginPath(); ctx.moveTo(0, -5); ctx.lineTo(4, -5); ctx.lineTo(4, 5); ctx.lineTo(0, 5); ctx.closePath(); ctx.fill();
      for (let i = 0; i < n; i++) {
        const off = (i - (n - 1) / 2) * 4.5;
        ctx.fillStyle = col;
        ctx.beginPath();
        ctx.moveTo(3, off - 2); ctx.lineTo(3 + len, off - 1.2); ctx.lineTo(3 + len, off + 1.2); ctx.lineTo(3, off + 2);
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = DECAY.hot; ctx.globalAlpha = 0.55;
        ctx.fillRect(3 + len - 3, off - 0.8, 3, 1.6);
        ctx.globalAlpha = 1; ctx.fillStyle = col;
      }
      if (s.splash) {
        ctx.fillStyle = col;
        ctx.beginPath(); ctx.arc(3 + len + 1, 0, 4.5, 0, 7); ctx.fill();
        ctx.strokeStyle = BRASS; ctx.lineWidth = 1; ctx.stroke();
      }
      ctx.restore();
    } else if (kind === "crystal") {
      // Luna ice shard — Blue/Silver crystal
      ctx.save(); ctx.translate(x, y); ctx.rotate(this.reducedMotion ? 0 : t * 0.55);
      ctx.beginPath(); ctx.moveTo(0, -10); ctx.lineTo(5, -2); ctx.lineTo(7, 8); ctx.lineTo(0, 5); ctx.lineTo(-7, 8); ctx.lineTo(-5, -2); ctx.closePath(); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,.45)"; ctx.beginPath(); ctx.moveTo(0, -10); ctx.lineTo(3, -1); ctx.lineTo(0, 2); ctx.closePath(); ctx.fill();
      ctx.restore();
    } else if (kind === "orb") {
      // Carver toxin flask
      const swirl = this.reducedMotion ? 0 : Math.sin(t * 3) * 1.2;
      ctx.beginPath(); ctx.arc(x, y - 1 + swirl * 0.3, 6.5, 0, 7); ctx.fill();
      ctx.strokeStyle = BRASS; ctx.lineWidth = 1.2; ctx.stroke();
      ctx.fillStyle = "rgba(255,255,255,.35)"; ctx.beginPath(); ctx.arc(x - 2, y - 3, 2, 0, 7); ctx.fill();
    } else if (kind === "radar") {
      // Yellow scanner dish
      ctx.save(); ctx.translate(x, y); ctx.rotate(tw.angle);
      ctx.fillStyle = "#2a1a14"; ctx.beginPath(); ctx.arc(0, 0, 5, 0, 7); ctx.fill();
      ctx.strokeStyle = col; ctx.lineWidth = 2.2; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(14, 0); ctx.stroke();
      ctx.fillStyle = col; ctx.beginPath(); ctx.arc(14, 0, 3, 0, 7); ctx.fill();
      ctx.globalAlpha = 0.3; ctx.beginPath(); ctx.arc(0, 0, 12, -0.5, 0.5); ctx.stroke();
      ctx.restore();
    } else if (kind === "mint") {
      // Sovereign vault — stacked gold coins + eagle notch
      const coinColors = ["#7a4e12", "#c9a35c", "#f0d060"];
      for (let i = 0; i < 3; i++) {
        const cy = y + (1 - i) * 3.2;
        ctx.fillStyle = coinColors[i]; ctx.beginPath(); ctx.ellipse(x, cy, 7.5, 3.8, 0, 0, 7); ctx.fill();
        ctx.strokeStyle = "rgba(0,0,0,.35)"; ctx.lineWidth = 1; ctx.stroke();
      }
      ctx.fillStyle = "#5c3d14";
      ctx.beginPath(); ctx.moveTo(x, y - 7); ctx.lineTo(x + 3, y - 3); ctx.lineTo(x - 3, y - 3); ctx.closePath(); ctx.fill();
    } else if (kind === "void") {
      // Obsidian chaos core
      const pulse = this.reducedMotion ? 0.5 : (0.5 + 0.5 * Math.sin(t * 3.5));
      ctx.fillStyle = "#120810"; ctx.beginPath(); ctx.arc(x, y, 7.5 + pulse * 1.5, 0, 7); ctx.fill();
      ctx.fillStyle = col; ctx.globalAlpha = 0.85; ctx.beginPath(); ctx.arc(x, y, 5 + pulse, 0, 7); ctx.fill();
      ctx.globalAlpha = 1;
      ctx.save(); ctx.translate(x, y); ctx.rotate(this.reducedMotion ? 0 : t * 1.9);
      ctx.strokeStyle = col; ctx.globalAlpha = 0.8; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.ellipse(0, 0, 11, 3.8, 0, 0, 7); ctx.stroke();
      ctx.restore(); ctx.globalAlpha = 1;
    } else if (kind === "aura") {
      // Warhorn / Howler ring
      const pulse = this.reducedMotion ? 0.5 : (0.5 + 0.5 * Math.sin(t * 2.2));
      ctx.strokeStyle = col; ctx.globalAlpha = 0.35 + 0.4 * pulse; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.arc(x, y, 6.5, 0, 7); ctx.stroke();
      ctx.beginPath(); ctx.arc(x, y, 9 + pulse * 2, 0, 7); ctx.stroke();
      ctx.fillStyle = col; ctx.globalAlpha = 0.7;
      ctx.beginPath(); ctx.moveTo(x, y - 5); ctx.lineTo(x + 4, y + 3); ctx.lineTo(x - 4, y + 3); ctx.closePath(); ctx.fill();
      ctx.globalAlpha = 1;
    }
    const tx = tw.c * CELL, ty = tw.r * CELL;
    if (tw.spec) {
      // Peerless diamond
      ctx.fillStyle = DECAY.hot;
      ctx.beginPath(); ctx.moveTo(x, ty + 2); ctx.lineTo(x + 6, ty + 8); ctx.lineTo(x, ty + 14); ctx.lineTo(x - 6, ty + 8); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = "#1a0a08"; ctx.lineWidth = 1; ctx.stroke();
    } else {
      for (let i = 0; i < MAX_LEVEL; i++) {
        const filled = i < tw.level;
        ctx.fillStyle = filled ? DECAY.hot : "rgba(232,227,211,.15)";
        ctx.beginPath(); ctx.arc(tx + 8 + i * 8, ty + 8, 2.6, 0, 7); ctx.fill();
        if (filled) { ctx.strokeStyle = BRASS; ctx.lineWidth = 1; ctx.stroke(); }
      }
    }
  }

  drawCreep(ctx, en) {
    const t = this.gameTime, boss = en.flags.includes("boss"), hero = en.flags.includes("hero"), air = en.flags.includes("air");
    // Radii up ~20% over v2.3: at default zoom the old sizes rendered as specks
    // once the ground stopped being pure black.
    const rad = boss ? 21 : hero ? 15 : en.enemy === "Swarm" ? 7.5 : 11;
    const inv = en.flags.includes("invisible") && !en.revealed;
    const ang = en.path
      ? Math.atan2(en.path[Math.min(en.wp + 1, en.path.length - 1)][1] - en.y, en.path[Math.min(en.wp + 1, en.path.length - 1)][0] - en.x)
      : (en.netAng ?? 0);
    const bob = Math.sin(t * 6 + (en.x + en.y) * 0.05);
    const lift = air ? 7 + bob * 2 : 0;
    const tier = boss || hero ? "crit" : (en.flags.includes("immune") || en.enemy === "Armored") ? "warn" : "base";
    const rim = tier === "crit" ? (hero ? DECAY.core : THREAT.crit) : tier === "warn" ? THREAT.warn : en.color;
    if (air) { ctx.fillStyle = "rgba(0,0,0,.34)"; ctx.beginPath(); ctx.ellipse(en.x, en.y + rad + 4, rad * 0.9, rad * 0.4, 0, 0, 7); ctx.fill(); }
    // Contact shadow under every unit. The lit regolith plates mean a unit can no
    // longer rely on a black field for its silhouette — this is what separates it.
    if (!inv) {
      ctx.save();
      ctx.globalAlpha = air ? 0.3 : 0.5;
      const sh = ctx.createRadialGradient(en.x, en.y - lift, rad * 0.4, en.x, en.y - lift, rad * 1.5);
      sh.addColorStop(0, "rgba(0,0,0,.75)"); sh.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = sh;
      ctx.beginPath(); ctx.arc(en.x, en.y - lift, rad * 1.5, 0, 7); ctx.fill();
      ctx.restore();
    }
    ctx.save(); ctx.globalAlpha = inv ? 0.22 : 1; ctx.translate(en.x, en.y - lift);
    ctx.fillStyle = this.getCasteGradient(ctx, rad, en.color);
    if (en.enemy === "Swift") {
      // Orange Helldiver wedge
      ctx.rotate(ang); ctx.beginPath(); ctx.moveTo(rad * 1.15, 0); ctx.lineTo(-rad * 0.7, rad * 0.75); ctx.lineTo(-rad * 0.2, 0); ctx.lineTo(-rad * 0.7, -rad * 0.75); ctx.closePath(); ctx.fill();
      ctx.fillStyle = "rgba(0,0,0,.25)"; ctx.beginPath(); ctx.moveTo(rad * 0.3, 0); ctx.lineTo(-rad * 0.5, rad * 0.4); ctx.lineTo(-rad * 0.5, -rad * 0.4); ctx.closePath(); ctx.fill();
    } else if (air) {
      // Blue ripWing
      ctx.save(); ctx.rotate(ang);
      ctx.beginPath(); ctx.ellipse(0, 0, rad * 0.55, rad * 0.28, 0, 0, 7); ctx.fill();
      ctx.beginPath(); ctx.moveTo(-rad * 0.2, 0); ctx.lineTo(rad * 0.1, -rad * 1.2); ctx.lineTo(rad * 0.6, -rad * 0.2); ctx.lineTo(rad * 0.1, 0); ctx.closePath(); ctx.fill();
      ctx.beginPath(); ctx.moveTo(-rad * 0.2, 0); ctx.lineTo(rad * 0.1, rad * 1.2); ctx.lineTo(rad * 0.6, rad * 0.2); ctx.lineTo(rad * 0.1, 0); ctx.closePath(); ctx.fill();
      ctx.restore();
    } else if (en.enemy === "Swarm") {
      // Brown pit-viper diamond
      ctx.beginPath(); ctx.moveTo(0, -rad * 1.15); ctx.lineTo(rad * 0.85, 0); ctx.lineTo(0, rad * 1.15); ctx.lineTo(-rad * 0.85, 0); ctx.closePath(); ctx.fill();
    } else if (en.enemy === "Armored") {
      // Gray legion hex + iron spokes
      ctx.beginPath(); for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; const px = Math.cos(a) * rad, py = Math.sin(a) * rad; i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); } ctx.closePath(); ctx.fill();
      ctx.strokeStyle = "rgba(0,0,0,.45)"; ctx.lineWidth = 1.5;
      for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(a) * rad * 0.55, Math.sin(a) * rad * 0.55); ctx.stroke(); }
      { const ga = ctx.globalAlpha; ctx.strokeStyle = rim; ctx.globalAlpha = ga * 0.75; ctx.lineWidth = 1.8;
        ctx.beginPath(); for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2; i ? ctx.lineTo(Math.cos(a)*rad, Math.sin(a)*rad) : ctx.moveTo(Math.cos(a)*rad, Math.sin(a)*rad); } ctx.closePath(); ctx.stroke();
        ctx.globalAlpha = ga; }
    } else if (en.flags.includes("immune")) {
      // Silver/White shield
      ctx.beginPath(); ctx.moveTo(0, -rad * 1.2); ctx.lineTo(rad * 0.95, -rad * 0.45); ctx.lineTo(rad * 0.95, rad * 0.25); ctx.quadraticCurveTo(0, rad * 1.45, -rad * 0.95, rad * 0.25); ctx.lineTo(-rad * 0.95, -rad * 0.45); ctx.closePath(); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,.28)"; ctx.beginPath(); ctx.moveTo(0, -rad * 0.75); ctx.lineTo(rad * 0.55, -rad * 0.2); ctx.lineTo(rad * 0.55, rad * 0.1); ctx.quadraticCurveTo(0, rad * 0.85, -rad * 0.55, rad * 0.1); ctx.lineTo(-rad * 0.55, -rad * 0.2); ctx.closePath(); ctx.fill();
    } else if (hero) {
      // Gold Peerless star
      const r = rad * (1 + 0.05 * Math.sin(t * 4));
      ctx.beginPath(); for (let i = 0; i < 10; i++) { const a = i / 10 * Math.PI * 2 - Math.PI / 2; const rr = i % 2 === 0 ? r : r * 0.42; ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); } ctx.closePath(); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,.28)"; ctx.beginPath(); for (let i = 0; i < 10; i++) { const a = i / 10 * Math.PI * 2 - Math.PI / 2; const rr = i % 2 === 0 ? r * 0.52 : r * 0.22; ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); } ctx.closePath(); ctx.fill();
      ctx.strokeStyle = DECAY.hot; ctx.lineWidth = 1.4; ctx.stroke();
    } else if (boss) {
      // Obsidian Stained crown
      const r = rad * (1 + 0.07 * Math.sin(t * 3));
      ctx.beginPath(); for (let i = 0; i < 16; i++) { const a = i / 16 * Math.PI * 2; const rr = i % 2 === 0 ? r * 1.38 : r * 0.68; ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); } ctx.closePath(); ctx.fill();
      ctx.fillStyle = DECAY.core; ctx.globalAlpha = ctx.globalAlpha * 0.85;
      ctx.beginPath(); ctx.arc(0, 0, r * 0.4, 0, 7); ctx.fill();
      ctx.strokeStyle = DECAY.hot; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, r * 0.55, 0, 7); ctx.stroke();
      ctx.globalAlpha = inv ? 0.22 : 1;
    } else {
      // Red miner / Helldiver disc
      ctx.beginPath(); ctx.arc(0, 0, rad, 0, 7); ctx.fill();
      ctx.fillStyle = "rgba(255,255,255,.2)"; ctx.beginPath(); ctx.arc(-rad * 0.28, -rad * 0.28, rad * 0.35, 0, 7); ctx.fill();
      ctx.strokeStyle = "rgba(0,0,0,.3)"; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(-rad * 0.5, 0); ctx.lineTo(rad * 0.5, 0); ctx.stroke();
    }
    {
      const ga = ctx.globalAlpha, ringR = rad + (boss ? 3 : hero ? 2.5 : 1.8);
      ctx.strokeStyle = rim; ctx.lineWidth = tier === "base" ? 1.8 : 2.4;
      ctx.globalAlpha = ga * (tier === "base" ? 0.9 : 1);
      ctx.beginPath(); ctx.arc(0, 0, ringR, 0, 7); ctx.stroke();
      ctx.lineWidth = 1;
      for (const da of [-0.55, 0.55]) {
        const a = -Math.PI / 2 + da;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * ringR, Math.sin(a) * ringR);
        ctx.lineTo(Math.cos(a) * (ringR + 3.5), Math.sin(a) * (ringR + 3.5));
        ctx.stroke();
      }
      ctx.globalAlpha = ga;
    }
    if (tier !== "base") {
      const pr = tier === "crit" ? 5.5 : 3.2, p = 0.5 + 0.5 * Math.sin(t * pr);
      const ga = ctx.globalAlpha, cy = -(rad + 6.5);
      ctx.globalAlpha = ga * (0.45 + p * 0.5);
      ctx.fillStyle = rim;
      ctx.beginPath(); ctx.moveTo(-3.2, cy + 3.4); ctx.lineTo(0, cy); ctx.lineTo(3.2, cy + 3.4); ctx.lineTo(0, cy + 1.7); ctx.closePath(); ctx.fill();
      ctx.globalAlpha = ga;
    }
    ctx.restore();
    if (t < en.slowUntil) {
      ctx.strokeStyle = "#7eb6d9"; ctx.lineWidth = 1.6; ctx.globalAlpha = 0.85;
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2 + t;
        ctx.beginPath();
        ctx.arc(en.x, en.y - lift, rad + 3.5, a - 0.25, a + 0.25);
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    if (en.poison > 0 && t < en.poisonUntil) {
      ctx.fillStyle = "rgba(106,171,69,.8)";
      for (let i = 0; i < 3; i++) {
        const a = t * 2 + i * 2.1;
        const px = en.x + Math.cos(a) * rad * 0.7;
        const py = en.y - lift - rad - 2 - ((t * 20 + i * 5) % 10);
        ctx.fillRect(px - 1, py - 2, 2, 3);
      }
    }
    if (en.revealFlash && t < en.revealFlash) {
      ctx.strokeStyle = DECAY.hot; ctx.lineWidth = 2; ctx.globalAlpha = 0.9;
      ctx.beginPath(); ctx.arc(en.x, en.y - lift, rad + 2, 0, 7); ctx.stroke();
      ctx.globalAlpha = 1;
    } else if (inv) {
      ctx.setLineDash([3, 3]); ctx.strokeStyle = "rgba(214,175,255,.45)"; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.arc(en.x, en.y - lift, rad + 1.5, 0, 7); ctx.stroke(); ctx.setLineDash([]);
    }
    // Boss phase ring segments
    if (boss && en.phase >= 2) {
      ctx.strokeStyle = THREAT.crit; ctx.lineWidth = 2; ctx.globalAlpha = 0.7;
      const segs = en.phase >= 3 ? 3 : 2;
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2 + t * 0.8;
        ctx.beginPath(); ctx.arc(en.x, en.y - lift, rad + 6, a0, a0 + Math.PI / segs); ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    const hpf = clamp(en.hp / en.maxHp, 0, 1);
    if (hpf < 0.999) {
      const w = rad * 2 + 6, yb = en.y - lift - rad - 8;
      ctx.fillStyle = "rgba(0,0,0,.6)"; this.round(en.x - w / 2, yb, w, 3.6, 1.6); ctx.fill();
      if (boss) {
        // segmented phase bar
        ctx.fillStyle = hpf > 0.6 ? DECAY.core : hpf > 0.25 ? THREAT.warn : THREAT.crit;
        this.round(en.x - w / 2, yb, w * hpf, 3.6, 1.6); ctx.fill();
        ctx.strokeStyle = "rgba(0,0,0,.5)"; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(en.x - w / 2 + w * 0.6, yb); ctx.lineTo(en.x - w / 2 + w * 0.6, yb + 3.6); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(en.x - w / 2 + w * 0.25, yb); ctx.lineTo(en.x - w / 2 + w * 0.25, yb + 3.6); ctx.stroke();
      } else {
        ctx.fillStyle = hpf > 0.5 ? DECAY.core : hpf > 0.25 ? THREAT.warn : THREAT.crit;
        this.round(en.x - w / 2, yb, w * hpf, 3.6, 1.6); ctx.fill();
      }
    }
  }

  drawFx(ctx) {
    for (const p of this.fx) {
      const a = clamp(p.t / p.max, 0, 1);
      ctx.globalAlpha = a;
      if (p.kind === "splash" || p.kind === "ring" || p.kind === "build") {
        const r = p.r * (1.2 - a * 0.4);
        ctx.strokeStyle = p.color; ctx.lineWidth = p.kind === "build" ? 2 : 2.5;
        ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, 7); ctx.stroke();
      } else if (p.kind === "muzzle" && p.angle != null) {
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.angle);
        ctx.fillStyle = p.color;
        if (p.dtype === "chaos") {
          ctx.fillStyle = "#0a060c"; ctx.beginPath(); ctx.arc(0, 0, p.r * a + 3, 0, 7); ctx.fill();
          ctx.strokeStyle = DECAY.hot; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(0, 0, p.r * a + 4, 0, 7); ctx.stroke();
        } else {
          ctx.beginPath(); ctx.ellipse(0, 0, (p.r * a + 4) * (p.dtype === "siege" ? 1.4 : 1), p.r * a * 0.5 + 1.5, 0, 0, 7); ctx.fill();
        }
        ctx.restore();
      } else if (p.kind === "text") {
        ctx.fillStyle = p.color;
        ctx.font = "bold 13px system-ui, sans-serif";
        ctx.textAlign = "center";
        ctx.fillText(p.txt, p.x, p.y);
        ctx.textAlign = "left";
      } else {
        ctx.fillStyle = p.color;
        ctx.beginPath(); ctx.arc(p.x, p.y, p.kind === "muzzle" ? p.r * a + 2 : p.r * a, 0, 7); ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }

  // small fixed minimap so you always know where the action is while panning
  drawMinimap() {
    const ctx = this.ctx, S = 116, pad = 10;
    const x0 = this.cssW - S - pad, y0 = this.cssH - S - pad, k = S / WORLD;
    ctx.save();
    ctx.globalAlpha = 0.92;
    ctx.fillStyle = VOID_INNER; ctx.strokeStyle = BEZEL; ctx.lineWidth = 1;
    ctx.fillRect(x0, y0, S, S); ctx.strokeRect(x0, y0, S, S);
    ctx.strokeStyle = "rgba(139,58,47,.55)"; // rust trench on minimap
    for (const path of PATHS) {
      ctx.beginPath(); ctx.moveTo(x0 + path[0][0] * k, y0 + path[0][1] * k);
      for (let i = 1; i < path.length; i++) ctx.lineTo(x0 + path[i][0] * k, y0 + path[i][1] * k);
      ctx.stroke();
    }
    ctx.fillStyle = DECAY.hot; ctx.fillRect(x0 + CENTER.x * k - 2, y0 + CENTER.y * k - 2, 4, 4);
    // enemy dots already carry their threat-tier color — a quick-read legend for free
    for (const en of this.enemies) {
      if (en.hp <= 0) continue;
      ctx.fillStyle = en.color; ctx.fillRect(x0 + en.x * k - 1, y0 + en.y * k - 1, 2, 2);
    }
    // viewport rectangle
    const vw = this.cssW / this.cam.zoom, vh = this.cssH / this.cam.zoom;
    ctx.strokeStyle = "rgba(232,227,211,.5)";
    ctx.strokeRect(x0 + this.cam.x * k, y0 + this.cam.y * k, vw * k, vh * k);
    ctx.restore();
  }

  drawVignette() {
    // Screen-space vignette — Martian dust haze at the edges
    const ctx = this.ctx, W = this.cssW, H = this.cssH;
    const inner = Math.min(W, H) * 0.26, outer = Math.max(W, H) * 0.78;
    const g = ctx.createRadialGradient(W / 2, H / 2, inner, W / 2, H / 2, outer);
    g.addColorStop(0, "rgba(20,8,6,0)");
    g.addColorStop(1, "rgba(10,5,4,0.55)");
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
  }

  round(x, y, w, h, r, ctx = this.ctx) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
}

window.__gctd = new Game();
