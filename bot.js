const mineflayer = require('mineflayer');
const { startHudServer, updateHudState } = require('./hud');
const { Vec3 } = require('vec3');
const {
  pathfinder,
  Movements,
  goals: { GoalNear, GoalXZ, GoalFollow }
} = require('mineflayer-pathfinder');

const host = process.env.MC_HOST || process.argv[2] || 'cuddleneed.aternos.me';
const port = parseInt(process.env.MC_PORT || process.argv[3], 10) || 48623;
const username = process.env.MC_USERNAME || process.argv[4] || 'MyBot';
const version = process.env.MC_VERSION || process.argv[5] || '26.1';
const reconnectMs = parseInt(process.env.RECONNECT_MS, 10) || 20000;
const COMBAT_RANGE = parseFloat(process.env.COMBAT_RANGE) || 4;
const isCloud = !process.stdout.isTTY || !!process.env.RAILWAY_ENVIRONMENT || !!process.env.PORT;

if (isCloud) startHudServer();

const HOSTILES = new Set([
  'zombie', 'zombie_villager', 'husk', 'drowned', 'skeleton', 'stray',
  'bogged', 'creeper', 'spider', 'cave_spider', 'witch', 'pillager',
  'vindicator', 'slime', 'phantom', 'enderman'
]);
const PREY = new Set(['cow', 'pig', 'sheep', 'chicken']);
const COOKED_FOOD = ['cooked_beef', 'cooked_porkchop', 'cooked_mutton', 'cooked_chicken', 'bread', 'baked_potato', 'apple'];
const RAW_MEAT = ['beef', 'porkchop', 'mutton', 'chicken'];

const TRASH_EXACT = new Set([
  'dirt', 'coarse_dirt', 'rooted_dirt', 'grass_block', 'podzol', 'mycelium',
  'mud', 'gravel', 'sand', 'red_sand', 'clay_ball', 'snowball',
  'diorite', 'granite', 'andesite', 'tuff', 'calcite', 'dripstone_block',
  'deepslate', 'cobbled_deepslate', 'rotten_flesh', 'spider_eye',
  'poisonous_potato', 'wheat_seeds', 'beetroot_seeds', 'melon_seeds',
  'pumpkin_seeds', 'torchflower_seeds', 'pitcher_pod', 'bone', 'string',
  'feather', 'egg', 'leather', 'ink_sac', 'glow_ink_sac', 'kelp',
  'seagrass', 'lily_pad', 'vine', 'moss_block', 'moss_carpet', 'azalea',
  'flowering_azalea', 'short_grass', 'tall_grass', 'fern', 'large_fern',
  'dead_bush', 'poppy', 'dandelion', 'blue_orchid', 'allium', 'azure_bluet',
  'red_tulip', 'orange_tulip', 'white_tulip', 'pink_tulip', 'oxeye_daisy',
  'cornflower', 'lily_of_the_valley', 'sunflower', 'lilac', 'rose_bush',
  'peony', 'bamboo', 'sugar_cane', 'cactus', 'sweet_berries', 'glow_berries',
  'raw_copper', 'copper_ingot', 'lapis_lazuli', 'redstone', 'bowl', 'glass_bottle',
  'leaf_litter', 'pink_petals', 'wildflowers', 'bush', 'short_dry_grass',
  'tall_dry_grass', 'firefly_bush', 'cactus_flower', 'pale_hanging_moss',
  'hanging_roots', 'glow_lichen', 'cobweb'
]);

const TRASH_SUFFIXES = ['_sapling', '_leaves', '_wool', '_carpet', '_banner', '_stained_glass'];

const ITEM_CAPS = {
  cobblestone: 64,
  stick: 32,
  coal: 32,
  charcoal: 32,
  flint: 4,
  crafting_table: 1,
  furnace: 1,
  bucket: 2
};

const TOOL_TIERS = [
  ['netherite_pickaxe', 'diamond_pickaxe', 'iron_pickaxe', 'stone_pickaxe', 'wooden_pickaxe'],
  ['netherite_sword', 'diamond_sword', 'iron_sword', 'stone_sword', 'wooden_sword'],
  ['netherite_axe', 'diamond_axe', 'iron_axe', 'stone_axe', 'wooden_axe'],
  ['netherite_shovel', 'diamond_shovel', 'iron_shovel', 'stone_shovel', 'wooden_shovel']
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const C = {
  reset: '\x1b[0m',
  bold: '\x1b[1m',
  dim: '\x1b[2m',
  cyan: '\x1b[36m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  red: '\x1b[31m',
  magenta: '\x1b[35m'
};

process.on('SIGINT', () => {
  if (!isCloud) process.stdout.write('\x1b[?25h\nStopped bot.\n');
  process.exit(0);
});

process.on('SIGTERM', () => {
  console.log('Received SIGTERM, shutting down cleanly...');
  process.exit(0);
});

function createBot() {
  const logs = [];
  const plainLogs = [];
  const addLog = (msg) => {
    const t = new Date().toTimeString().slice(0, 8);
    logs.push(`${C.dim}[${t}]${C.reset} ${msg}`);
    plainLogs.push(`[${t}] ${msg}`);
    if (logs.length > 6) logs.shift();
    if (plainLogs.length > 12) plainLogs.shift();
    if (isCloud) console.log(`[${t}] ${msg}`);
  };

  addLog(`Connecting to ${host}:${port} as "${username}" (version: ${version})...`);

  const bot = mineflayer.createBot({
    host,
    port,
    username,
    version,
    auth: 'offline',
    hideErrors: false
  });

  bot.loadPlugin(pathfinder);

  // Minecraft 26.3+ / 26.4 tick_end fix
  const origWrite = bot._client.write.bind(bot._client);
  bot._client.write = (name, packet) => {
    const res = origWrite(name, packet);
    if (name === 'position' || name === 'position_look' || name === 'look' || name === 'flying') {
      try { origWrite('tick_end', {}); } catch (_) {}
    }
    return res;
  };

  let running = true;
  let paused = false;
  let stage = 'Connecting...';
  let phase1Announced = false;
  let digMovements = null;
  let safeMovements = null;
  let hudTimer = null;
  let isTossing = false;
  let lastTrashTime = 0;
  let lastCleanRun = 0;
  const CLEAN_INTERVAL_MS = 10 * 60 * 1000;

  const ignoredDrops = new Map();
  const failedBlocks = new Map();
  const trashZones = [];
  const activeEffects = new Map();

  function isFailedBlock(pos) {
    if (!pos) return false;
    const key = pos.toString();
    const until = failedBlocks.get(key);
    if (!until) return false;
    if (Date.now() > until) {
      failedBlocks.delete(key);
      return false;
    }
    return true;
  }

  function markFailedBlock(pos, ms = 60000) {
    if (!pos) return;
    failedBlocks.set(pos.toString(), Date.now() + ms);
  }

  function isTrashName(name) {
    if (!name) return false;
    if (TRASH_EXACT.has(name)) return true;
    return TRASH_SUFFIXES.some((s) => name.endsWith(s));
  }

  function isDroppedItem(e) {
    if (!e || !e.position) return false;
    const name = (e.name || '').toLowerCase();
    return name === 'item' || e.displayName === 'Item';
  }

  function getDroppedItemName(e) {
    try {
      if (typeof e.getDroppedItem === 'function') {
        const dropped = e.getDroppedItem();
        if (dropped && dropped.name) return dropped.name;
      }
    } catch (_) {}
    return null;
  }

  function isIgnoredDrop(e) {
    const now = Date.now();
    const exp = ignoredDrops.get(e.id);
    if (exp && now < exp) return true;
    if (exp && now >= exp) ignoredDrops.delete(e.id);

    for (let i = trashZones.length - 1; i >= 0; i--) {
      if (now > trashZones[i].expires) {
        trashZones.splice(i, 1);
      } else if (e.position.distanceTo(trashZones[i].pos) <= 3.5) {
        return true;
      }
    }

    const itemName = getDroppedItemName(e);
    if (itemName && isTrashName(itemName)) return true;
    return false;
  }

  bot.on('entitySpawn', (entity) => {
    if (!bot.entity || !isDroppedItem(entity)) return;
    if ((isTossing || Date.now() - lastTrashTime < 2000) &&
        entity.position.distanceTo(bot.entity.position) <= 5) {
      ignoredDrops.set(entity.id, Date.now() + 60000);
    }
  });

  bot.on('playerCollect', (collector, collected) => {
    if (bot.entity && collector && collector.id === bot.entity.id) {
      const name = getDroppedItemName(collected);
      if (name) addLog(`📦 Claimed ${name}`);
    }
  });

  function effectName(id) {
    const entry = bot.registry?.effects?.[id];
    if (entry) return entry.displayName || entry.name;
    return `Effect #${id}`;
  }

  function formatDuration(eff) {
    if (eff.duration < 0 || eff.duration >= 1000000) return '∞';
    const elapsedTicks = Math.floor((Date.now() - eff.updatedAt) / 50);
    const remTicks = Math.max(0, eff.duration - elapsedTicks);
    const secs = Math.ceil(remTicks / 20);
    const m = Math.floor(secs / 60);
    const s = String(secs % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  function syncEffects() {
    if (bot.entity && bot.entity.effects) {
      for (const eff of Object.values(bot.entity.effects)) {
        if (!activeEffects.has(eff.id)) {
          activeEffects.set(eff.id, { ...eff, updatedAt: Date.now() });
        }
      }
    }
    for (const [id, eff] of activeEffects.entries()) {
      if (eff.duration >= 0 && eff.duration < 1000000) {
        const elapsedTicks = Math.floor((Date.now() - eff.updatedAt) / 50);
        if (eff.duration - elapsedTicks <= 0) activeEffects.delete(id);
      }
    }
  }

  function hasGodMode() {
    syncEffects();
    let hasRes = false;
    let hasStr = false;
    for (const eff of activeEffects.values()) {
      const name = effectName(eff.id).toLowerCase();
      if (name.includes('resist') && eff.amplifier >= 4) hasRes = true;
      if (name.includes('strength') && eff.amplifier >= 10) hasStr = true;
    }
    return hasRes || hasStr;
  }

  function renderHud() {
    syncEffects();
    const width = Math.min(process.stdout.columns || 48, 56);
    const line = `${C.dim}${'─'.repeat(width)}${C.reset}`;
    const p = bot.entity?.position;
    const coords = p ? `${Math.floor(p.x)}, ${Math.floor(p.y)}, ${Math.floor(p.z)}` : 'loading...';
    const hp = bot.health != null ? Math.round(bot.health) : '--';
    const food = bot.food != null ? Math.round(bot.food) : '--';
    const held = bot.heldItem ? `${bot.heldItem.name} x${bot.heldItem.count}` : 'empty';
    const godTag = hasGodMode() ? ` ${C.magenta}${C.bold}[GOD MODE]${C.reset}` : '';

    const items = bot.inventory ? bot.inventory.items() : [];
    const grouped = new Map();
    for (const item of items) {
      grouped.set(item.name, (grouped.get(item.name) || 0) + item.count);
    }
    const invEntries = [...grouped.entries()].sort((a, b) => b[1] - a[1]);

    const out = [];
    out.push(`${C.cyan}${C.bold}■ ${bot.username || username}${C.reset}${godTag} ${C.dim}(${host})${C.reset}`);
    out.push(line);
    out.push(`${C.bold}Stage:${C.reset} ${paused ? `${C.yellow}PAUSED${C.reset}` : `${C.green}${stage}${C.reset}`}`);
    out.push(`${C.red}HP:${C.reset} ${hp}/20  ${C.yellow}Food:${C.reset} ${food}/20  ${C.cyan}XYZ:${C.reset} ${coords}`);
    out.push(`${C.bold}Hand:${C.reset}  ${held}`);
    out.push(line);

    out.push(`${C.magenta}${C.bold}ACTIVE EFFECTS (${activeEffects.size})${C.reset}`);
    if (activeEffects.size === 0) {
      out.push(`  ${C.dim}None${C.reset}`);
    } else {
      for (const eff of activeEffects.values()) {
        const name = effectName(eff.id);
        const lvl = eff.amplifier + 1;
        const dur = formatDuration(eff);
        out.push(`  • ${name} ${C.yellow}Lvl ${lvl}${C.reset} ${C.dim}[${dur}]${C.reset}`);
      }
    }
    out.push(line);

    out.push(`${C.cyan}${C.bold}INVENTORY (${items.length}/36 slots)${C.reset}`);
    if (invEntries.length === 0) {
      out.push(`  ${C.dim}Empty${C.reset}`);
    } else {
      const shown = invEntries.slice(0, 12);
      for (let i = 0; i < shown.length; i += 2) {
        const left = `${shown[i][0]} x${shown[i][1]}`.padEnd(24);
        const right = shown[i + 1] ? `${shown[i + 1][0]} x${shown[i + 1][1]}` : '';
        out.push(`  ${left}${right}`);
      }
      if (invEntries.length > 12) {
        out.push(`  ${C.dim}+${invEntries.length - 12} more item types...${C.reset}`);
      }
    }
    out.push(line);

    out.push(`${C.dim}RECENT ACTIVITY (!clean | !pause | Ctrl+C)${C.reset}`);
    for (const entry of logs) out.push(`  ${entry}`);

    process.stdout.write('\x1b[H\x1b[J' + out.join('\n') + '\n');
  }

  bot.on('entityEffect', (entity, effect) => {
    if (bot.entity && entity.id === bot.entity.id) {
      activeEffects.set(effect.id, { ...effect, updatedAt: Date.now() });
      addLog(`✨ Effect: ${effectName(effect.id)} Lvl ${effect.amplifier + 1}`);
    }
  });

  bot.on('entityEffectEnd', (entity, effect) => {
    if (bot.entity && entity.id === bot.entity.id) {
      activeEffects.delete(effect.id);
      addLog(`💨 Effect ended: ${effectName(effect.id)}`);
    }
  });

  bot.on('death', () => {
    activeEffects.clear();
    addLog('💀 Bot died — effects cleared');
  });

  const countItem = (name) =>
    bot.inventory.items().filter((i) => i.name === name).reduce((s, i) => s + i.count, 0);

  const countSuffix = (suffix) =>
    bot.inventory.items().filter((i) => i.name.endsWith(suffix)).reduce((s, i) => s + i.count, 0);

  const countFood = () =>
    bot.inventory.items().filter((i) => COOKED_FOOD.includes(i.name) || RAW_MEAT.includes(i.name))
      .reduce((s, i) => s + i.count, 0);

  const hasAny = (names) => names.some((n) => countItem(n) > 0);

  function getNearestHostile(maxDist = 11) {
    return bot.nearestEntity((e) => {
      if (!e || !e.position || !bot.entity) return false;
      if (e.position.distanceTo(bot.entity.position) > maxDist) return false;
      return HOSTILES.has((e.name || '').toLowerCase());
    });
  }

  async function equipBest(names) {
    for (const name of names) {
      const item = bot.inventory.items().find((i) => i.name === name);
      if (item) {
        try { await bot.equip(item, 'hand'); return item; } catch (_) {}
      }
    }
    return null;
  }

  async function gotoSafe(goal, allowDig = false, timeoutMs = 15000, abortOnCloseMob = true) {
    bot.pathfinder.setMovements(allowDig ? digMovements : safeMovements);
    let aborted = false;
    const watcher = abortOnCloseMob
      ? setInterval(() => {
          if (getNearestHostile(COMBAT_RANGE)) {
            aborted = true;
            bot.pathfinder.setGoal(null);
          }
        }, 300)
      : null;
    const timer = setTimeout(() => bot.pathfinder.setGoal(null), timeoutMs);
    try {
      await bot.pathfinder.goto(goal);
      return !aborted;
    } catch (_) {
      return false;
    } finally {
      if (watcher) clearInterval(watcher);
      clearTimeout(timer);
    }
  }

  async function collectNearbyDrops(centerPos = null, radius = 6) {
    if (!bot.entity) return 0;
    const origin = centerPos || bot.entity.position;
    let claimed = 0;

    for (let attempt = 0; attempt < 5; attempt++) {
      if (!running || paused) break;

      const drops = Object.values(bot.entities)
        .filter((e) =>
          isDroppedItem(e) &&
          !isIgnoredDrop(e) &&
          e.position.distanceTo(origin) <= radius &&
          Math.abs(e.position.y - bot.entity.position.y) <= 4
        )
        .sort((a, b) =>
          a.position.distanceTo(bot.entity.position) -
          b.position.distanceTo(bot.entity.position)
        );

      if (drops.length === 0) break;

      const drop = drops[0];
      const dropPos = drop.position.clone();
      stage = `Claiming ${getDroppedItemName(drop) || 'drop'}`;

      await gotoSafe(new GoalNear(dropPos.x, dropPos.y, dropPos.z, 0), false, 3500);
      await sleep(250);

      if (!bot.entities[drop.id]) {
        claimed++;
      } else {
        try {
          await bot.lookAt(drop.position, true);
          bot.setControlState('forward', true);
          await sleep(450);
          bot.setControlState('forward', false);
        } catch (_) {}

        if (!bot.entities[drop.id]) {
          claimed++;
        } else {
          ignoredDrops.set(drop.id, Date.now() + 15000);
        }
      }
    }

    return claimed;
  }

  async function manageInventory(force = false) {
    if (!force && Date.now() - lastCleanRun < CLEAN_INTERVAL_MS) return false;
    const items = bot.inventory.items();
    if (!force && items.length < 3) return false;

    const toDrop = [];
    const god = hasGodMode();

    for (const item of items) {
      if (isTrashName(item.name) || (god && RAW_MEAT.includes(item.name))) {
        toDrop.push({ item, amount: null });
      }
    }

    for (const group of TOOL_TIERS) {
      let bestFound = false;
      for (const toolName of group) {
        const matches = items.filter((i) => i.name === toolName);
        if (matches.length === 0) continue;
        if (!bestFound) {
          bestFound = true;
          for (let i = 1; i < matches.length; i++) {
            toDrop.push({ item: matches[i], amount: null });
          }
        } else {
          for (const weaker of matches) {
            toDrop.push({ item: weaker, amount: null });
          }
        }
      }
    }

    for (const [name, cap] of Object.entries(ITEM_CAPS)) {
      let excess = countItem(name) - cap;
      if (excess <= 0) continue;
      for (const item of items.filter((i) => i.name === name)) {
        if (excess <= 0) break;
        const dropAmt = Math.min(item.count, excess);
        toDrop.push({ item, amount: dropAmt === item.count ? null : dropAmt });
        excess -= dropAmt;
      }
    }

    for (const [suffix, cap] of [['_log', 32], ['_planks', 64]]) {
      let excess = countSuffix(suffix) - cap;
      if (excess <= 0) continue;
      for (const item of items.filter((i) => i.name.endsWith(suffix))) {
        if (excess <= 0) break;
        const dropAmt = Math.min(item.count, excess);
        toDrop.push({ item, amount: dropAmt === item.count ? null : dropAmt });
        excess -= dropAmt;
      }
    }

    if (toDrop.length === 0) return false;

    lastCleanRun = Date.now();
    stage = 'Cleaning inventory';
    bot.pathfinder.setGoal(null);
    bot.clearControlStates();

    let firePos = null;
    const awayYaw = bot.entity.yaw + Math.PI;
    const flint = bot.inventory.items().find((i) => i.name === 'flint_and_steel');

    if (flint) {
      const p = bot.entity.position.floored();
      outer:
      for (let dx = -2; dx <= 2; dx++) {
        for (let dz = -2; dz <= 2; dz++) {
          const dist = Math.hypot(dx, dz);
          if (dist < 1.8 || dist > 2.6) continue;
          for (let dy = -1; dy <= 1; dy++) {
            const ground = bot.blockAt(p.offset(dx, dy - 1, dz));
            const above = bot.blockAt(p.offset(dx, dy, dz));
            if (
              ground && ground.boundingBox === 'block' &&
              !ground.name.endsWith('_log') && !ground.name.endsWith('_leaves') && !ground.name.endsWith('_planks') &&
              above && (above.name === 'air' || above.name === 'cave_air')
            ) {
              try {
                await bot.equip(flint, 'hand');
                await bot.lookAt(ground.position.offset(0.5, 1, 0.5), true);
                await bot.activateBlock(ground, new Vec3(0, 1, 0));
                await sleep(300);
                const check = bot.blockAt(above.position);
                if (check && check.name === 'fire') {
                  firePos = above.position.clone();
                  stage = 'Burning junk';
                  addLog('🔥 Lit trash fire');
                  break outer;
                }
              } catch (_) {}
            }
          }
        }
      }
    }

    isTossing = true;
    try {
      if (firePos) {
        await bot.lookAt(firePos.offset(0.5, 0.5, 0.5), true);
        trashZones.push({ pos: firePos, expires: Date.now() + 120000 });
      } else {
        await bot.look(awayYaw, 0.45, true);
        const dropZone = bot.entity.position.offset(
          -Math.sin(awayYaw) * 3.5,
          0,
          -Math.cos(awayYaw) * 3.5
        );
        trashZones.push({ pos: dropZone, expires: Date.now() + 120000 });
      }

      for (const entry of toDrop) {
        const live = bot.inventory.items().find(
          (i) => i.slot === entry.item.slot && i.type === entry.item.type
        );
        if (!live) continue;

        try {
          if (entry.amount == null || entry.amount >= live.count) {
            await bot.tossStack(live);
            addLog((firePos ? '🔥 Burned ' : '🗑️ Threw ') + live.name + ' x' + live.count);
          } else {
            await bot.toss(live.type, null, entry.amount);
            addLog((firePos ? '🔥 Burned ' : '🗑️ Threw ') + live.name + ' x' + entry.amount);
          }
          lastTrashTime = Date.now();
          await sleep(180);
        } catch (err) {
          addLog('⚠ Toss skip (' + live.name + '): ' + err.message);
        }
      }
    } finally {
      lastTrashTime = Date.now();
      isTossing = false;
    }

    if (firePos) {
      await sleep(900);
      const fb = bot.blockAt(firePos);
      if (fb && fb.name === 'fire') {
        try { await bot.dig(fb); } catch (_) {}
      }
    } else {
      const runX = Math.floor(bot.entity.position.x + Math.sin(awayYaw) * 14);
      const runZ = Math.floor(bot.entity.position.z + Math.cos(awayYaw) * 14);
      bot.setControlState('sprint', true);
      await gotoSafe(new GoalXZ(runX, runZ), false, 4500);
      bot.setControlState('sprint', false);
    }
    return true;
  }

  async function autoEat() {
    if (bot.food >= 16) return false;
    const preferred = bot.food <= 10 ? [...COOKED_FOOD, ...RAW_MEAT] : COOKED_FOOD;
    const food = await equipBest(preferred);
    if (!food) return false;
    stage = `Eating ${food.name}`;
    addLog(`🍖 ${stage}`);
    try {
      bot.pathfinder.setGoal(null);
      await bot.consume();
      return true;
    } catch (_) {
      return false;
    }
  }

  async function handleDanger() {
    const god = hasGodMode();

    // Only fight/kill hostile mobs when they come very close (within COMBAT_RANGE blocks)
    const closeThreat = getNearestHostile(COMBAT_RANGE);
    if (closeThreat) {
      const canFight = god || (hasAny(['iron_sword', 'stone_sword']) && bot.health >= 13 && closeThreat.name !== 'creeper');
      if (canFight) {
        stage = `Defending vs ${closeThreat.name}`;
        addLog(`⚔️ Close mob: ${closeThreat.name}`);
        bot.pathfinder.setGoal(null);
        bot.clearControlStates();
        await equipBest(['iron_sword', 'stone_sword']);

        const start = Date.now();
        let lastHit = 0;
        while (running && !paused && Date.now() - start < 5000 && closeThreat.isValid && bot.entities[closeThreat.id]) {
          if (!god && bot.health < 10) break;
          const dist = bot.entity.position.distanceTo(closeThreat.position);
          // Stop fighting immediately if the mob moves away — never chase far
          if (dist > COMBAT_RANGE + 1) break;

          if (dist <= 3.6 && Date.now() - lastHit > 600) {
            try {
              await bot.lookAt(closeThreat.position.offset(0, (closeThreat.height || 1.5) * 0.6, 0), true);
              bot.attack(closeThreat);
              lastHit = Date.now();
            } catch (_) {}
          } else if (dist > 3.6) {
            try {
              await bot.lookAt(closeThreat.position.offset(0, (closeThreat.height || 1.5) * 0.6, 0), true);
              bot.setControlState('forward', true);
              await sleep(180);
              bot.setControlState('forward', false);
            } catch (_) {}
          }
          await sleep(150);
        }
        bot.clearControlStates();
        return true;
      }
    }

    // Outside God Mode, still flee if an un-fightable threat gets nearby
    if (!god) {
      const threat = closeThreat || getNearestHostile(10);
      if (threat) {
        const canFight = hasAny(['iron_sword', 'stone_sword']) && bot.health >= 13 && threat.name !== 'creeper';
        if (!canFight) {
          stage = `Fleeing ${threat.name}`;
          addLog(`🏃 ${stage}`);
          try { bot.stopDigging(); } catch (_) {}
          const pos = bot.entity.position;
          let dx = pos.x - threat.position.x;
          let dz = pos.z - threat.position.z;
          const len = Math.hypot(dx, dz) || 1;
          bot.setControlState('sprint', true);
          await gotoSafe(new GoalXZ(Math.floor(pos.x + (dx / len) * 20), Math.floor(pos.z + (dz / len) * 20)), false, 5000, false);
          bot.setControlState('sprint', false);
          return true;
        }
      }
    }

    return false;
  }

  async function craftPlanks(needed) {
    while (countSuffix('_planks') < needed) {
      const log = bot.inventory.items().find((i) => i.name.endsWith('_log'));
      if (!log) return false;
      const plankName = log.name.replace('_log', '_planks');
      const plankItem = bot.registry.itemsByName[plankName];
      if (!plankItem) return false;
      const recipe = bot.recipesFor(plankItem.id, null, 1, null)[0];
      if (!recipe) return false;
      await bot.craft(recipe, 1, null);
    }
    return true;
  }

  async function craftItem(itemName, count = 1, table = null) {
    const item = bot.registry.itemsByName[itemName];
    if (!item) return false;
    const recipe = bot.recipesFor(item.id, null, 1, table)[0];
    if (!recipe) return false;
    try {
      await bot.craft(recipe, count, table);
      addLog(`🛠️ Crafted ${itemName} x${count}`);
      return true;
    } catch (err) {
      addLog(`⚠ Craft failed (${itemName}): ${err.message}`);
      return false;
    }
  }

  async function placeNearby(blockName) {
    const existing = bot.findBlock({ matching: (b) => b.name === blockName, maxDistance: 20 });
    if (existing) {
      await gotoSafe(new GoalNear(existing.position.x, existing.position.y, existing.position.z, 3), true, 8000);
      return existing;
    }
    const item = bot.inventory.items().find((i) => i.name === blockName);
    if (!item) return null;

    const p = bot.entity.position.floored();
    for (let r = 1; r <= 3; r++) {
      for (let dx = -r; dx <= r; dx++) {
        for (let dz = -r; dz <= r; dz++) {
          if (dx === 0 && dz === 0) continue;
          for (let dy = -1; dy <= 1; dy++) {
            const ground = bot.blockAt(p.offset(dx, dy - 1, dz));
            const above = bot.blockAt(p.offset(dx, dy, dz));
            if (ground && ground.boundingBox === 'block' && above && above.name === 'air') {
              try {
                await bot.equip(item, 'hand');
                await bot.placeBlock(ground, new Vec3(0, 1, 0));
                await sleep(300);
                return bot.blockAt(above.position);
              } catch (_) {}
            }
          }
        }
      }
    }
    return null;
  }

  async function mineBlock(matchFn, label, tools, allowDigPath = true, maxDist = 36, requireTool = false) {
    const foundPos = bot.findBlocks({
      matching: matchFn,
      maxDistance: maxDist,
      count: 25
    }).find((p) => !isFailedBlock(p));
    if (!foundPos) return false;

    const targetPos = foundPos.clone();
    stage = `Mining ${label}`;
    addLog(`⛏️ Mining ${label} (${targetPos.x},${targetPos.y},${targetPos.z})`);

    const reached = await gotoSafe(new GoalNear(targetPos.x, targetPos.y, targetPos.z, 2), allowDigPath, 15000);
    if (!reached) {
      markFailedBlock(targetPos, 60000);
      addLog(`⚠ Couldn't reach ${label}, skipping`);
      return false;
    }

    bot.pathfinder.setGoal(null);
    bot.clearControlStates();
    await sleep(150);

    const target = bot.blockAt(targetPos);
    if (!target || !matchFn(target)) {
      markFailedBlock(targetPos, 30000);
      return false;
    }

    const equipped = await equipBest(tools);
    if (requireTool && !equipped) {
      addLog(`⚠ Need tool before mining ${label}`);
      return false;
    }

    try {
      await bot.lookAt(targetPos.offset(0.5, 0.5, 0.5), true);
      await bot.dig(target);
      await sleep(400);
      await collectNearbyDrops(targetPos, 6);
      return true;
    } catch (err) {
      markFailedBlock(targetPos, 60000);
      addLog(`⚠ Dig skipped (${label}): ${err.message}`);
      return false;
    }
  }

  async function huntFood() {
    const prey = bot.nearestEntity((e) =>
      e && e.position && bot.entity &&
      e.position.distanceTo(bot.entity.position) <= 32 &&
      PREY.has((e.name || '').toLowerCase())
    );
    if (!prey) return false;

    stage = `Hunting ${prey.name}`;
    addLog(`🥩 ${stage}`);
    await equipBest(['iron_sword', 'stone_sword', 'wooden_sword', 'stone_axe', 'wooden_axe']);
    bot.pathfinder.setMovements(safeMovements);
    bot.pathfinder.setGoal(new GoalFollow(prey, 1.5), true);

    const start = Date.now();
    let lastHit = 0;
    let lastPos = prey.position.clone();
    while (running && !paused && Date.now() - start < 14000) {
      if (!hasGodMode() && getNearestHostile(10)) break;
      if (!prey.isValid || !bot.entities[prey.id]) break;
      lastPos = prey.position.clone();
      if (bot.entity.position.distanceTo(prey.position) <= 3.2 && Date.now() - lastHit > 650) {
        try {
          await bot.lookAt(prey.position.offset(0, (prey.height || 1) * 0.5, 0), true);
          bot.attack(prey);
          lastHit = Date.now();
        } catch (_) {}
      }
      await sleep(200);
    }
    bot.pathfinder.setGoal(null);
    await sleep(350);
    await collectNearbyDrops(lastPos, 6);
    return true;
  }

  async function smeltItems(inputName, maxCount = 8) {
    const input = bot.inventory.items().find((i) => i.name === inputName);
    if (!input) return false;
    const furnaceBlock = await placeNearby('furnace');
    if (!furnaceBlock) return false;

    const fuel = bot.inventory.items().find((i) =>
      i.name === 'coal' || i.name === 'charcoal' || i.name.endsWith('_planks') || i.name.endsWith('_log')
    );
    if (!fuel) return false;

    stage = `Smelting ${inputName}`;
    addLog(`🔥 ${stage}`);
    const toSmelt = Math.min(input.count, maxCount);
    let furnace;
    try {
      furnace = await bot.openFurnace(furnaceBlock);
      await furnace.putFuel(fuel.type, null, Math.min(fuel.count, fuel.name === 'coal' ? 2 : 6));
      await furnace.putInput(input.type, null, toSmelt);

      const start = Date.now();
      while (running && !paused && Date.now() - start < toSmelt * 11500 + 4000) {
        if (!hasGodMode() && getNearestHostile(9)) break;
        const out = furnace.outputItem();
        if (out && out.count >= toSmelt) {
          await furnace.takeOutput();
          break;
        }
        await sleep(1500);
      }
      if (furnace.outputItem()) await furnace.takeOutput();
      addLog(`✔ Smelted ${inputName}`);
      return true;
    } catch (err) {
      addLog(`⚠ Smelt error: ${err.message}`);
      return false;
    } finally {
      try { if (furnace) furnace.close(); } catch (_) {}
    }
  }

  async function wander(radius = 35) {
    stage = 'Exploring';
    const p = bot.entity.position;
    const tx = Math.floor(p.x + (Math.random() - 0.5) * radius * 2);
    const tz = Math.floor(p.z + (Math.random() - 0.5) * radius * 2);
    addLog(`🧭 Exploring (${tx}, ${tz})`);
    await gotoSafe(new GoalXZ(tx, tz), true, 10000);
  }

  async function ensureTableAndSticks(minSticks = 4) {
    if (countItem('stick') < minSticks) {
      await craftPlanks(2);
      await craftItem('stick', 1, null);
    }
    const hasTableNearby = bot.findBlock({ matching: (b) => b.name === 'crafting_table', maxDistance: 20 });
    if (!hasTableNearby && countItem('crafting_table') === 0) {
      await craftPlanks(4);
      await craftItem('crafting_table', 1, null);
    }
    return placeNearby('crafting_table');
  }

  async function progressionStep() {
    if (await autoEat()) return;
    if (await handleDanger()) return;
    if (await manageInventory(false)) return;

    if (await collectNearbyDrops(bot.entity.position, 4) > 0) return;

    const hasWoodPick = hasAny(['wooden_pickaxe', 'stone_pickaxe', 'iron_pickaxe', 'diamond_pickaxe']);
    const hasStonePick = hasAny(['stone_pickaxe', 'iron_pickaxe', 'diamond_pickaxe']);
    const hasStoneSword = hasAny(['stone_sword', 'iron_sword', 'diamond_sword']);
    const hasIronPick = hasAny(['iron_pickaxe', 'diamond_pickaxe']);
    const hasIronSword = hasAny(['iron_sword', 'diamond_sword']);
    const hasBucket = hasAny(['bucket', 'water_bucket', 'lava_bucket']);
    const hasFurnace = countItem('furnace') > 0 || !!bot.findBlock({ matching: (b) => b.name === 'furnace', maxDistance: 20 });

    if (!hasWoodPick) {
      if (countSuffix('_log') < 3 && countSuffix('_planks') < 10) {
        const ok = await mineBlock((b) => b.name.endsWith('_log'), 'wood', ['iron_axe', 'stone_axe', 'wooden_axe'], true, 36, false);
        if (!ok) await wander(30);
        return;
      }
      await craftPlanks(8);
      const table = await ensureTableAndSticks(4);
      if (table) {
        await craftPlanks(3);
        await craftItem('wooden_pickaxe', 1, table);
      }
      return;
    }

    if (!hasStonePick || !hasStoneSword || !hasFurnace) {
      const neededCobble = (!hasStonePick ? 3 : 0) + (!hasStoneSword ? 2 : 0) + (!hasFurnace ? 8 : 0);
      if (countItem('cobblestone') < neededCobble) {
        const ok = await mineBlock(
          (b) => b.name === 'stone' || b.name === 'cobblestone',
          'cobblestone',
          ['iron_pickaxe', 'stone_pickaxe', 'wooden_pickaxe'],
          true,
          36,
          true
        );
        if (!ok) await wander(30);
        return;
      }
      if (countSuffix('_log') === 0 && countSuffix('_planks') < 4 && countItem('stick') < 4) {
        const ok = await mineBlock((b) => b.name.endsWith('_log'), 'wood', ['iron_axe', 'stone_axe', 'wooden_axe'], true, 36, false);
        if (!ok) await wander(25);
        return;
      }
      const table = await ensureTableAndSticks(4);
      if (table) {
        if (!hasStonePick) await craftItem('stone_pickaxe', 1, table);
        if (!hasStoneSword) await craftItem('stone_sword', 1, table);
        if (!hasFurnace) await craftItem('furnace', 1, table);
      }
      return;
    }

    if (!hasGodMode() && countFood() < 4) {
      const hunted = await huntFood();
      if (!hunted) await wander(35);
      return;
    }

    const ironNeeded = (!hasIronPick ? 3 : 0) + (!hasIronSword ? 2 : 0) + (!hasBucket ? 3 : 0);
    if (ironNeeded > 0) {
      const totalIron = countItem('iron_ingot') + countItem('raw_iron');

      if (countItem('coal') < 2 && countSuffix('_log') < 4) {
        const gotCoal = await mineBlock(
          (b) => b.name === 'coal_ore' || b.name === 'deepslate_coal_ore',
          'coal',
          ['iron_pickaxe', 'stone_pickaxe', 'wooden_pickaxe'],
          true,
          36,
          true
        );
        if (!gotCoal) {
          const gotWood = await mineBlock((b) => b.name.endsWith('_log'), 'wood fuel', ['iron_axe', 'stone_axe', 'wooden_axe'], true, 36, false);
          if (!gotWood) await wander(30);
        }
        return;
      }

      if (totalIron < ironNeeded) {
        const gotIron = await mineBlock(
          (b) => b.name === 'iron_ore' || b.name === 'deepslate_iron_ore',
          'iron ore',
          ['iron_pickaxe', 'stone_pickaxe'],
          true,
          48,
          true
        );
        if (!gotIron) await wander(45);
        return;
      }

      if (countItem('raw_iron') > 0 && countItem('iron_ingot') < ironNeeded) {
        await smeltItems('raw_iron', Math.min(8, countItem('raw_iron')));
        return;
      }

      const table = await ensureTableAndSticks(4);
      if (table) {
        if (!hasIronPick && countItem('iron_ingot') >= 3) await craftItem('iron_pickaxe', 1, table);
        if (!hasIronSword && countItem('iron_ingot') >= 2) await craftItem('iron_sword', 1, table);
        if (!hasBucket && countItem('iron_ingot') >= 3) await craftItem('bucket', 1, table);
      }
      return;
    }

    if (!phase1Announced) {
      phase1Announced = true;
      stage = 'Phase 1 Complete! Ready for Phase 2';
      addLog('🎉 Phase 1 Complete!');
      bot.chat('Phase 1 Complete! Iron pickaxe, sword, and bucket ready.');
    } else {
      await wander(25);
    }
  }

  async function aiLoop() {
    while (running) {
      try {
        if (!paused && bot.entity) await progressionStep();
      } catch (err) {
        addLog(`⚠ AI error: ${err.message}`);
      }
      await sleep(700);
    }
  }

  if (!isCloud) {
    process.stdout.write('\x1b[?25l\x1b[2J\x1b[H');
    hudTimer = setInterval(renderHud, 500);
  } else {
    hudTimer = setInterval(() => {
      syncEffects();
      const p = bot.entity?.position;
      const items = bot.inventory ? bot.inventory.items() : [];
      const grouped = new Map();
      for (const i of items) grouped.set(i.name, (grouped.get(i.name) || 0) + i.count);
      updateHudState({
        username: bot.username || username,
        host: `${host}:${port}`,
        godMode: hasGodMode(),
        stage: paused ? 'PAUSED' : stage,
        hp: bot.health != null ? Math.round(bot.health) : null,
        food: bot.food != null ? Math.round(bot.food) : null,
        xyz: p ? `${Math.floor(p.x)}, ${Math.floor(p.y)}, ${Math.floor(p.z)}` : 'loading...',
        hand: bot.heldItem ? `${bot.heldItem.name} x${bot.heldItem.count}` : 'empty',
        effects: [...activeEffects.values()].map((e) => ({
          name: effectName(e.id),
          level: e.amplifier + 1,
          duration: formatDuration(e)
        })),
        slotsUsed: items.length,
        inventory: [...grouped.entries()].sort((a, b) => b[1] - a[1]),
        logs: plainLogs.slice()
      });
    }, 1000);
  }

  bot.once('spawn', () => {
    stage = 'Spawned';
    addLog('✔ Spawned into server!');
    safeMovements = new Movements(bot);
    safeMovements.canDig = false;
    safeMovements.allow1by1towers = false;

    digMovements = new Movements(bot);
    digMovements.canDig = true;
    digMovements.allow1by1towers = true;
    digMovements.dontCreateFlow = true;
    digMovements.dontMineUnderFallingBlock = true;
    digMovements.maxDropDown = 3;

    bot.pathfinder.setMovements(safeMovements);
    aiLoop();
  });

  bot.on('chat', async (user, msg) => {
    if (user === bot.username) return;
    addLog(`<${user}> ${msg}`);
    const text = msg.trim().toLowerCase();
    if (text === '!pause') {
      paused = true;
      bot.pathfinder.setGoal(null);
      bot.chat('Paused.');
    } else if (text === '!resume') {
      paused = false;
      bot.chat('Resumed!');
    } else if (text === '!clean') {
      const cleaned = await manageInventory(true);
      bot.chat(cleaned ? 'Cleaned unwanted items!' : 'Inventory is already clean.');
    } else if (text === '!stage') {
      bot.chat(`Stage: ${paused ? 'PAUSED' : stage} | HP: ${Math.round(bot.health)} | Food: ${Math.round(bot.food)}`);
    } else if (text === '!inv') {
      const items = bot.inventory.items().map((i) => `${i.name}x${i.count}`).slice(0, 7);
      bot.chat(items.length ? items.join(', ') : 'Inventory empty.');
    } else if (text === '!come') {
      const target = bot.players[user]?.entity;
      if (!target) return bot.chat('Too far to see you.');
      paused = true;
      bot.chat('Coming! Type !resume to continue.');
      bot.pathfinder.setMovements(safeMovements);
      bot.pathfinder.setGoal(new GoalNear(target.position.x, target.position.y, target.position.z, 2));
    }
  });

  bot.on('kicked', (reason) => addLog(`❌ Kicked: ${JSON.stringify(reason)}`));
  bot.on('error', (err) => addLog(`⚠ Error: ${err.code || err.message}`));
  bot.on('end', (reason) => {
    running = false;
    if (hudTimer) clearInterval(hudTimer);
    stage = `Disconnected (${reason})`;
    addLog(`🔌 Reconnecting in ${Math.round(reconnectMs / 1000)}s...`);
    if (!isCloud) {
      renderHud();
    } else {
      updateHudState({ stage, logs: plainLogs.slice() });
    }
    setTimeout(createBot, reconnectMs);
  });
}

createBot();
