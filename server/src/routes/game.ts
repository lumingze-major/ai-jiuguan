import { Router, Request, Response } from 'express'
import { v4 as uuid } from 'uuid'
import { getDb } from '../db/index.js'
import { generateScene, generateActionResult, generateRandomEvent, generateDream, generateNpcDialogue, generateQuestSuggestions } from '../services/ai.js'

const router = Router()

const MAX_ACTIONS_PER_DAY = 5

function getEffectiveMaxActions(char: any): number {
  const today = new Date().toISOString().slice(0, 10)
  const isArchivedToday = char.archivedToday && char.lastActionDate === today
  return isArchivedToday ? MAX_ACTIONS_PER_DAY * 2 : MAX_ACTIONS_PER_DAY
}

function asyncHandler(fn: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response) => {
    fn(req, res).catch((err: any) => {
      console.error('[game] Error:', err)
      res.status(500).json({ success: false, error: err.message || '服务器错误' })
    })
  }
}

function getDailyActionCount(db: any, characterId: string, char: any): number {
  const today = new Date().toISOString().slice(0, 10)
  if (char.lastActionDate !== today) {
    db.prepare("UPDATE characters SET todayActionCount = 0, lastActionDate = ?, archivedToday = 0 WHERE id = ?").run(today, characterId)
    return 0
  }
  // If archived today, action count was reset to 0 — return 0
  if (char.archivedToday) return 0
  return char.todayActionCount || 0
}

function createOrGetLocation(db: any, roomId: string, locName: string, locDesc: string, locType: string): string {
  const existing = db.prepare('SELECT id FROM locations WHERE roomId = ? AND name = ?').get(roomId, locName) as any
  if (existing) return existing.id
  const locId = 'loc_' + uuid().slice(0, 8)
  db.prepare(`INSERT INTO locations (id, roomId, name, description, locationType) VALUES (?, ?, ?, ?, ?)`).run(
    locId, roomId, locName, locDesc, locType
  )
  return locId
}

function applyInventoryPatch(db: any, characterId: string, patch: any): { added: string[], removed: string[] } {
  const char = db.prepare('SELECT inventory FROM characters WHERE id = ?').get(characterId) as any
  if (!char) return { added: [], removed: [] }
  let inventory: string[] = []
  try { inventory = JSON.parse(char.inventory || '[]') } catch { inventory = [] }

  const added: string[] = []
  const removed: string[] = []

  for (const p of patch) {
    if (p.op === 'add_item' && p.text) {
      if (!inventory.includes(p.text)) {
        inventory.push(p.text)
        added.push(p.text)
      }
    } else if (p.op === 'remove_item' && p.text) {
      const idx = inventory.indexOf(p.text)
      if (idx >= 0) {
        inventory.splice(idx, 1)
        removed.push(p.text)
      }
    }
  }

  if (added.length > 0 || removed.length > 0) {
    db.prepare("UPDATE characters SET inventory = ?, updatedAt = datetime('now') WHERE id = ?").run(
      JSON.stringify(inventory), characterId
    )
  }
  return { added, removed }
}

function consumeEnergy(db: any, characterId: string, riskLevel: string): { health: string; energy: string; mood?: string; reputation?: number; physique?: number } | null {
  const char = db.prepare('SELECT status FROM characters WHERE id = ?').get(characterId) as any
  if (!char) return null
  let status: any = { health: 'healthy', energy: 'full', mood: '平静', reputation: 0, physique: 80 }
  try { status = JSON.parse(char.status || '{}') } catch {}

  // Even low-risk actions consume a tiny bit of energy now
  const energyCost: Record<string, string> = {
    low: 'full→drained,drained→drained,tired→tired,exhausted→exhausted',
    medium: 'full→drained,drained→tired,tired→exhausted',
    high: 'full→tired,drained→exhausted,tired→exhausted',
  }
  const costMap = energyCost[riskLevel] || energyCost.low
  const transitions: Record<string, string> = {}
  costMap.split(',').forEach(t => { const [from, to] = t.split('→'); transitions[from] = to })
  if (transitions[status.energy]) {
    status.energy = transitions[status.energy]
  }

  // Risk-based health effects
  if (riskLevel === 'high') {
    if (Math.random() < 0.3) {
      if (status.health === 'healthy') status.health = 'worn'
      else if (status.health === 'worn') status.health = 'injured'
    }
  } else if (riskLevel === 'medium') {
    if (Math.random() < 0.15 && status.health === 'healthy') {
      status.health = 'worn'
    }
  }

  db.prepare("UPDATE characters SET status = ?, updatedAt = datetime('now') WHERE id = ?").run(
    JSON.stringify(status), characterId
  )
  return status
}

function updatePrivateMemory(db: any, characterId: string, actionText: string, resultText: string) {
  const char = db.prepare('SELECT privateMemory FROM characters WHERE id = ?').get(characterId) as any
  if (!char) return
  let memories: string[] = []
  try { memories = JSON.parse(char.privateMemory || '[]') } catch { memories = [] }

  memories.push(`[${new Date().toISOString().slice(0, 10)}] ${actionText}: ${resultText.slice(0, 80)}`)
  if (memories.length > 20) memories = memories.slice(-20)

  db.prepare("UPDATE characters SET privateMemory = ?, updatedAt = datetime('now') WHERE id = ?").run(
    JSON.stringify(memories), characterId
  )
}

function createTargetedObservation(db: any, roomId: string, targetCharId: string, sourceEventId: string, text: string, date: string) {
  db.prepare(`INSERT INTO observations (id, roomId, characterId, sourceEventId, text, date) VALUES (?, ?, ?, ?, ?, ?)`).run(
    'obs_' + uuid().slice(0, 8), roomId, targetCharId, sourceEventId, text, date
  )
}

// Update skill XP when character takes actions
function updateSkillXp(db: any, characterId: string, tone: string) {
  const skillMap: Record<string, string> = {
    '调查': '洞察', '社交': '交际', '冒险': '勇气', '隐藏': '潜行',
    '对抗': '格斗', '创造': '巧手', '移动': '轻功',
  }
  const skillName = skillMap[tone] || '洞察'

  let skill = db.prepare('SELECT * FROM skills WHERE characterId = ? AND name = ?').get(characterId, skillName) as any
  if (!skill) {
    db.prepare(`INSERT INTO skills (id, characterId, name, level, xp, maxLevel) VALUES (?, ?, ?, 1, 1, 5)`).run(
      'skill_' + uuid().slice(0, 8), characterId, skillName
    )
  } else {
    const newXp = (skill.xp || 0) + 1
    const newLevel = skill.level || 1
    // Level up every 5 xp
    if (newXp >= newLevel * 5 && newLevel < (skill.maxLevel || 5)) {
      db.prepare("UPDATE skills SET xp = ?, level = ? WHERE id = ?").run(newXp, newLevel + 1, skill.id)
    } else {
      db.prepare("UPDATE skills SET xp = ? WHERE id = ?").run(newXp, skill.id)
    }
  }
}

// Update quest progress
function checkQuestProgress(db: any, roomId: string, characterId: string, patch: any[]) {
  for (const p of patch) {
    if (p.op === 'add_key_fact' && p.text) {
      // Check if any active quest relates to this key fact
      const quests = db.prepare('SELECT * FROM quests WHERE characterId = ? AND isCompleted = 0').all(characterId) as any[]
      for (const q of quests) {
        if (q.relatedKeyFactId && p.text.includes(q.title.slice(0, 4))) {
          const newProgress = (q.progress || 0) + 1
          if (newProgress >= (q.targetCount || 1)) {
            // Quest completed!
            const rewards: string[] = []
            try { rewards.push(...JSON.parse(q.rewardItems || '[]')) } catch {}
            db.prepare("UPDATE quests SET isCompleted = 1, progress = ?, completedAt = datetime('now') WHERE id = ?").run(newProgress, q.id)
            // Give reward items
            if (rewards.length > 0) {
              const char = db.prepare('SELECT inventory FROM characters WHERE id = ?').get(characterId) as any
              let inv: string[] = []
              try { inv = JSON.parse(char?.inventory || '[]') } catch {}
              inv.push(...rewards)
              db.prepare("UPDATE characters SET inventory = ? WHERE id = ?").run(JSON.stringify(inv), characterId)
            }
            // Create completion observation
            const today = new Date().toISOString().slice(0, 10)
            db.prepare(`INSERT INTO observations (id, roomId, characterId, text, date) VALUES (?, ?, ?, ?, ?)`).run(
              'obs_' + uuid().slice(0, 8), roomId, characterId,
              `任务完成：「${q.title}」${rewards.length > 0 ? '——获得奖励：' + rewards.join('、') : ''}`, today
            )
          } else {
            db.prepare("UPDATE quests SET progress = ? WHERE id = ?").run(newProgress, q.id)
          }
        }
      }
    }
  }
}

// Resolve key_facts when relevant actions occur
function resolveKeyFacts(db: any, roomId: string, characterId: string, patch: any[]) {
  const today = new Date().toISOString().slice(0, 10)
  for (const p of patch) {
    if (p.op === 'add_key_fact' && p.text) {
      // Check if any unresolved key_fact matches this discovery
      const facts = db.prepare('SELECT * FROM key_facts WHERE roomId = ? AND isResolved = 0').all(roomId) as any[]
      for (const f of facts) {
        if (p.text.includes(f.fact.slice(0, 6)) || f.fact.includes(p.text.slice(0, 6))) {
          db.prepare("UPDATE key_facts SET isResolved = 1, resolvedAt = datetime('now'), resolvedByEventId = ? WHERE id = ?").run(
            characterId, f.id
          )
          db.prepare(`INSERT INTO observations (id, roomId, characterId, text, date) VALUES (?, ?, ?, ?, ?)`).run(
            'obs_' + uuid().slice(0, 8), roomId, characterId,
            `真相大白：「${f.fact}」已被确认。`, today
          )
        }
      }
    }
  }
}

// Apply location item changes (drop_item / pick_item)
function applyLocationItemPatch(db: any, roomId: string, locationId: string, patch: any[]): { picked: string[], dropped: string[] } {
  if (!locationId) return { picked: [], dropped: [] }
  const loc = db.prepare('SELECT items FROM locations WHERE id = ?').get(locationId) as any
  if (!loc) return { picked: [], dropped: [] }
  let items: string[] = []
  try { items = JSON.parse(loc.items || '[]') } catch { items = [] }

  const picked: string[] = []
  const dropped: string[] = []

  for (const p of patch) {
    if (p.op === 'pick_item' && p.text) {
      const idx = items.indexOf(p.text)
      if (idx >= 0) { items.splice(idx, 1); picked.push(p.text) }
    } else if (p.op === 'drop_item' && p.text) {
      items.push(p.text)
      dropped.push(p.text)
    }
  }

  if (picked.length > 0 || dropped.length > 0) {
    db.prepare("UPDATE locations SET items = ?, updatedAt = datetime('now') WHERE id = ?").run(
      JSON.stringify(items), locationId
    )
  }
  return { picked, dropped }
}

// Update location state
function applyLocationStatePatch(db: any, locationId: string, patch: any[]) {
  if (!locationId) return
  const loc = db.prepare('SELECT state FROM locations WHERE id = ?').get(locationId) as any
  if (!loc) return
  let state: any = {}
  try { state = JSON.parse(loc.state || '{}') } catch {}

  for (const p of patch) {
    if (p.op === 'set_location_state' && p.text) {
      const [key, val] = p.text.split('=')
      if (key && val) state[key.trim()] = val.trim()
    }
  }

  db.prepare("UPDATE locations SET state = ?, updatedAt = datetime('now') WHERE id = ?").run(
    JSON.stringify(state), locationId
  )
}

// ============================================================
// ROUTE: Generate scene options
// ============================================================
router.post('/generate-options', asyncHandler(async (req: Request, res: Response) => {
  const { roomId, characterId, forceRefresh, lastActText } = req.body
  if (!roomId || !characterId) {
    res.status(400).json({ success: false, error: '缺少参数' })
    return
  }

  const db = getDb()
  const today = new Date().toISOString().slice(0, 10)

  if (!forceRefresh) {
    const cached = db.prepare(
      `SELECT * FROM option_cache WHERE characterId = ? AND date = ? AND used = 0 AND expiresAt > datetime('now') ORDER BY createdAt DESC LIMIT 1`
    ).get(characterId, today) as any
    if (cached) {
      const parsedOptions = JSON.parse(cached.options)
      const char = db.prepare('SELECT todayActionCount, lastActionDate, status FROM characters WHERE id = ?').get(characterId) as any
      const actionCount = getDailyActionCount(db, characterId, char)
      const status = typeof char?.status === 'string' ? JSON.parse(char.status || '{}') : (char?.status || {})

      // Get active quests for context
      const quests = db.prepare('SELECT title, progress, targetCount, isCompleted FROM quests WHERE characterId = ? ORDER BY createdAt DESC LIMIT 5').all(characterId) as any[]
      // Get location items
      const loc = char ? db.prepare('SELECT items, state FROM locations WHERE id = ?').get((db.prepare('SELECT locationId FROM characters WHERE id = ?').get(characterId) as any)?.locationId) as any : null
      const locationItems: string[] = loc ? (() => { try { return JSON.parse(loc.items || '[]') } catch { return [] } })() : []
      const locationState: any = loc ? (() => { try { return JSON.parse(loc.state || '{}') } catch { return {} } })() : {}
      // Get skills
      const skills = db.prepare('SELECT name, level, xp FROM skills WHERE characterId = ?').all(characterId) as any[]

      res.json({ success: true, data: {
        sceneText: cached.sceneText,
        observations: JSON.parse(cached.observations),
        options: parsedOptions,
        actionCount,
        maxActions: getEffectiveMaxActions(char),
        currentStatus: status,
        quests,
        locationItems,
        locationState,
        skills,
      } })
      return
    }
  }

  const char = db.prepare('SELECT * FROM characters WHERE id = ?').get(characterId) as any
  const location = char ? db.prepare('SELECT * FROM locations WHERE id = ?').get(char.locationId) as any : null
  const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId) as any
  const observations = db.prepare("SELECT text FROM observations WHERE characterId = ? AND readAt IS NULL ORDER BY createdAt DESC LIMIT 10").all(characterId) as any[]
  const stories = db.prepare("SELECT privateCanonSummary FROM daily_stories WHERE roomId = ? ORDER BY date DESC LIMIT 3").all(roomId) as any[]

  const events = db.prepare(
    "SELECT actionText, truth, date FROM world_events WHERE roomId = ? AND date = ? ORDER BY createdAt DESC LIMIT 5"
  ).all(roomId, today) as any[]

  const otherChars = db.prepare(
    "SELECT c.id, c.name, c.identity, c.publicProfile, c.status, l.name as locationName FROM characters c LEFT JOIN locations l ON l.id = c.locationId WHERE c.roomId = ? AND c.id != ?"
  ).all(roomId, characterId) as any[]

  let privateMemories: string[] = []
  try { privateMemories = JSON.parse(char?.privateMemory || '[]') } catch {}

  const connectedLocs = location ? (() => {
    try {
      const ids: string[] = JSON.parse(location.connectedLocationIds || '[]')
      if (ids.length === 0) return []
      return db.prepare(`SELECT id, name, description, locationType, items, state FROM locations WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids) as any[]
    } catch { return [] }
  })() : []

  const roomLocations = db.prepare('SELECT id, name, description, locationType, items, state, npcId FROM locations WHERE roomId = ?').all(roomId) as any[]

  const actionCount = getDailyActionCount(db, characterId, char)

  const causalEvents = db.prepare(
    "SELECT id, actionText, impactLevel FROM world_events WHERE roomId = ? AND date = ? AND impactLevel != 'none' ORDER BY createdAt DESC LIMIT 8"
  ).all(roomId, today) as any[]

  // Get location items and NPC
  const locationItems: string[] = location ? (() => { try { return JSON.parse(location.items || '[]') } catch { return [] } })() : []
  const locationState: any = location ? (() => { try { return JSON.parse(location.state || '{}') } catch { return {} } })() : {}
  const locationNpc = location?.npcId ? db.prepare('SELECT id, name, identity FROM npcs WHERE id = ?').get(location.npcId) as any : null

  // Get active quests
  const quests = db.prepare('SELECT title, progress, targetCount, isCompleted FROM quests WHERE characterId = ? ORDER BY createdAt DESC LIMIT 5').all(characterId) as any[]

  // Get skills
  const skills = db.prepare('SELECT name, level, xp FROM skills WHERE characterId = ?').all(characterId) as any[]

  // Get faction info
  const faction = char?.factionId ? db.prepare('SELECT name, reputation FROM factions WHERE id = ?').get(char.factionId) as any : null

  let last7Summary = stories.map((s: any) => s.privateCanonSummary).join('\n')
  if (!last7Summary) last7Summary = '这是故事的第一天，一切刚刚开始。'

  if (lastActText) {
    last7Summary = `[刚刚发生的行动]\n${lastActText}\n\n[剧情摘要]\n${last7Summary}`
  } else if (events.length > 0) {
    last7Summary = `[最近发生的事件]\n${events.map((e: any) => `${e.actionText}：${e.truth}`).join('\n')}\n\n[剧情摘要]\n${last7Summary}`
  }

  const charStatus = typeof char?.status === 'string' ? JSON.parse(char.status || '{}') : (char?.status || {})
  const energyNote = charStatus.energy === 'exhausted' ? '角色精力已耗尽，应当生成休息选项。' :
    charStatus.energy === 'tired' ? '角色精力不足，选项应偏保守。' : ''

  const result = await generateScene({
    characterName: char?.name || '旅人',
    personality: char ? JSON.parse(char.personality || '[]').join('、') : '沉默寡言、直觉敏锐',
    locationDesc: location?.description || (room?.setting ? room.setting + '的某个角落' : '一座古老的小镇旅店'),
    locationName: location?.name || '起点',
    observations: observations.map((o: any) => o.text),
    last7Summary,
    worldState: JSON.stringify({ date: today, energyNote }),
    worldSetting: room?.setting,
    worldStyle: room?.style,
    characterGender: char?.gender,
    characterIdentity: char?.identity,
    characterBackground: char?.background,
    characterInventory: char ? JSON.parse(char.inventory || '[]') : [],
    otherCharacters: otherChars.map(c => {
      const s = typeof c.status === 'string' ? JSON.parse(c.status || '{}') : (c.status || {})
      return `${c.name}（${c.identity || '旅人'}，在${c.locationName || '某处'}，${s.energy === 'exhausted' ? '精疲力竭' : s.health === 'injured' ? '负伤' : '状态尚可'}）`
    }),
    connectedLocations: connectedLocs.map(l => `${l.name}（${l.description?.slice(0, 30) || ''}，${(() => { try { const it = JSON.parse(l.items || '[]'); return it.length > 0 ? '物品:' + it.join(',') : '' } catch { return '' } })()})`),
    roomLocations: roomLocations.map(l => `${l.name}（${l.locationType}${l.npcId ? '，有人' : ''}）`),
    recentMemories: privateMemories.slice(-5),
    causalEvents: causalEvents.map(e => `${e.actionText}[${e.impactLevel}]`),
    actionCount,
    maxActions: getEffectiveMaxActions(char),
    locationItems,
    locationNpc: locationNpc ? `${locationNpc.name}（${locationNpc.identity}）` : '',
    activeQuests: quests.filter(q => !q.isCompleted).map(q => `${q.title}(${q.progress}/${q.targetCount})`),
    skills: skills.map(s => `${s.name}Lv${s.level}`),
    crisisEvent: room?.crisisEvent || '',
    factionName: faction?.name || '',
  })

  try {
    const cacheId = 'cache_' + uuid().slice(0, 8)
    const expiresAt = today + 'T21:59:59'
    db.prepare(`INSERT INTO option_cache VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'), ?, 0)`).run(
      cacheId, characterId, roomId, today, result.sceneText, JSON.stringify(result.observations), JSON.stringify(result.options), expiresAt
    )
  } catch (e) { /* non-fatal */ }

  res.json({ success: true, data: {
    ...result,
    actionCount,
    maxActions: getEffectiveMaxActions(char),
    currentStatus: charStatus,
    quests,
    locationItems,
    locationState,
    skills,
  } })
}))

// ============================================================
// ROUTE: Execute action
// ============================================================
router.post('/act', asyncHandler(async (req: Request, res: Response) => {
  const { roomId, characterId, optionId, optionText } = req.body
  if (!roomId || !characterId || !optionId) {
    res.status(400).json({ success: false, error: '缺少参数' })
    return
  }

  const db = getDb()
  const today = new Date().toISOString().slice(0, 10)

  const char = db.prepare('SELECT * FROM characters WHERE id = ?').get(characterId) as any
  const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId) as any

  const actionCount = getDailyActionCount(db, characterId, char)
  const effectiveMax = char.archivedToday ? MAX_ACTIONS_PER_DAY * 2 : MAX_ACTIONS_PER_DAY
  if (actionCount >= effectiveMax) {
    res.json({ success: true, data: {
      resultText: '',
      actionsExhausted: true,
      randomEvent: null,
      changedState: { inventoryAdded: [], inventoryRemoved: [], locationChanged: false, newLocationName: '', interactedCharName: '', pickedItems: [], droppedItems: [] },
      actionCount,
      maxActions: effectiveMax,
      currentStatus: typeof char?.status === 'string' ? JSON.parse(char.status || '{}') : (char?.status || {}),
      createdObservationCount: 0,
      questCompleted: [],
      questRewards: [],
    } })
    return
  }

  const charStatus = typeof char?.status === 'string' ? JSON.parse(char.status || '{}') : (char?.status || {})
  if (charStatus.energy === 'exhausted') {
    res.status(429).json({ success: false, error: '精力已耗尽，无法行动。请选择休息恢复精力。' })
    return
  }

  const charName = char?.name || '旅人'
  let charPersonality = '沉默寡言、好奇'
  try { charPersonality = char ? JSON.parse(char.personality || '[]').join('、') : '沉默寡言、好奇' } catch {}

  let inventory: string[] = []
  try { inventory = JSON.parse(char?.inventory || '[]') } catch {}

  let riskLevel = 'low'
  let matchedOption: any = null
  let preDefinedStatePatch: any[] = []
  let optionTone = '调查'
  try {
    const cached = db.prepare(`SELECT options FROM option_cache WHERE characterId = ? AND date = ? ORDER BY createdAt DESC LIMIT 1`).get(characterId, today) as any
    if (cached) {
      const opts = JSON.parse(cached.options)
      matchedOption = opts.find((o: any) => o.id === optionId || o.title === optionText)
      if (matchedOption) {
        riskLevel = matchedOption.riskLevel || 'low'
        preDefinedStatePatch = matchedOption.statePatch || []
        optionTone = matchedOption.tone || '调查'
      }
    }
  } catch {}

  try { db.prepare('UPDATE option_cache SET used = 1 WHERE characterId = ? AND date = ?').run(characterId, today) } catch {}

  const lastEvent = db.prepare(
    "SELECT id FROM world_events WHERE roomId = ? ORDER BY createdAt DESC LIMIT 1"
  ).get(roomId) as any
  const causedByEventId = lastEvent?.id || null

  const recentEvents = db.prepare(
    "SELECT actionText, truth FROM world_events WHERE roomId = ? AND date = ? ORDER BY createdAt DESC LIMIT 3"
  ).all(roomId, today) as any[]

  const otherChars = db.prepare(
    "SELECT c.id, c.name, c.identity, l.name as locationName FROM characters c LEFT JOIN locations l ON l.id = c.locationId WHERE c.roomId = ? AND c.id != ?"
  ).all(roomId, characterId) as any[]

  // Get current location for location items
  const currentLocation = char ? db.prepare('SELECT * FROM locations WHERE id = ?').get(char.locationId) as any : null

  const result = await generateActionResult({
    characterName: charName,
    personality: charPersonality,
    optionTitle: optionText || '未知行动',
    optionDesc: matchedOption?.description || '',
    riskLevel,
    last7Summary: recentEvents.map((e: any) => `${e.actionText}：${e.truth}`).join('\n') || '',
    worldState: JSON.stringify({ date: today }),
    characterGender: char?.gender,
    characterIdentity: char?.identity,
    characterBackground: char?.background,
    characterInventory: inventory,
    otherCharacters: otherChars.map(c => `${c.name}（${c.identity || '旅人'}，在${c.locationName || '某处'}）`),
    currentLocation: currentLocation?.name || '',
    locationItems: currentLocation ? (() => { try { return JSON.parse(currentLocation.items || '[]') } catch { return [] } })() : [],
  })

  // P0-3: Increment action count
  db.prepare("UPDATE characters SET todayActionCount = todayActionCount + 1, updatedAt = datetime('now') WHERE id = ?").run(characterId)

  // Consume energy
  const newStatus = consumeEnergy(db, characterId, riskLevel)

  // Update skill XP
  updateSkillXp(db, characterId, optionTone)

  // Apply all state patches
  const allStatePatch = [...preDefinedStatePatch, ...result.statePatch]
  const { added: inventoryAdded, removed: inventoryRemoved } = applyInventoryPatch(db, characterId, allStatePatch)

  // Apply location item changes
  const { picked: pickedItems, dropped: droppedItems } = applyLocationItemPatch(db, roomId, char?.locationId, allStatePatch)

  // If items were picked from location, add to character inventory
  if (pickedItems.length > 0) {
    const curChar = db.prepare('SELECT inventory FROM characters WHERE id = ?').get(characterId) as any
    let inv: string[] = []
    try { inv = JSON.parse(curChar?.inventory || '[]') } catch {}
    inv.push(...pickedItems)
    db.prepare("UPDATE characters SET inventory = ? WHERE id = ?").run(JSON.stringify(inv), characterId)
    inventoryAdded.push(...pickedItems)
  }

  // Apply location state changes
  applyLocationStatePatch(db, char?.locationId, allStatePatch)

  // Handle location change
  let locationChanged = false
  let newLocationName = ''
  for (const patch of allStatePatch) {
    if (patch.op === 'move_to' && patch.text) {
      const parts = patch.text.split('::')
      const locName = parts[0].trim()
      const locDesc = parts[1]?.trim() || `${room?.setting || '未知'}的${locName}`
      const locType = parts[2]?.trim() || 'indoor'
      const newLocId = createOrGetLocation(db, roomId, locName, locDesc, locType)

      if (char.locationId && char.locationId !== newLocId) {
        const oldLoc = db.prepare('SELECT connectedLocationIds FROM locations WHERE id = ?').get(char.locationId) as any
        let oldConnected: string[] = []
        try { oldConnected = JSON.parse(oldLoc?.connectedLocationIds || '[]') } catch {}
        if (!oldConnected.includes(newLocId)) {
          oldConnected.push(newLocId)
          db.prepare("UPDATE locations SET connectedLocationIds = ? WHERE id = ?").run(JSON.stringify(oldConnected), char.locationId)
        }
        let newConnected: string[] = []
        const newLoc = db.prepare('SELECT connectedLocationIds FROM locations WHERE id = ?').get(newLocId) as any
        try { newConnected = JSON.parse(newLoc?.connectedLocationIds || '[]') } catch {}
        if (!newConnected.includes(char.locationId)) {
          newConnected.push(char.locationId)
          db.prepare("UPDATE locations SET connectedLocationIds = ? WHERE id = ?").run(JSON.stringify(newConnected), newLocId)
        }
      }

      db.prepare("UPDATE characters SET locationId = ?, updatedAt = datetime('now') WHERE id = ?").run(newLocId, characterId)
      locationChanged = true
      newLocationName = locName
      break
    }
  }

  // Update private memory
  updatePrivateMemory(db, characterId, optionText || '行动', result.resultTextForActor)

  // Handle character interaction
  let interactedCharName = ''
  for (const patch of allStatePatch) {
    if (patch.op === 'interact_character' && patch.targetId && patch.text) {
      const targetChar = db.prepare('SELECT id, name FROM characters WHERE id = ?').get(patch.targetId) as any
      if (targetChar) {
        interactedCharName = targetChar.name
        const interactEventId = 'int_' + uuid().slice(0, 8)
        db.prepare(`INSERT INTO world_events (id, roomId, actorCharacterId, targetCharacterIds, actionText, truth, publicText, visibility, date, statePatch, eventSize, impactLevel, statChanges, causedByEventId)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
          interactEventId, roomId, characterId, JSON.stringify([patch.targetId]),
          `与${targetChar.name}互动`, result.truth, patch.text, 'public', today, '[]',
          'small', 'minor', '{}', causedByEventId
        )
        createTargetedObservation(db, roomId, patch.targetId, interactEventId,
          `${charName}与你产生了交集——${patch.text}`, today
        )
        // Update reputation on interaction
        const curStatus = db.prepare('SELECT status FROM characters WHERE id = ?').get(characterId) as any
        let s: any = {}
        try { s = JSON.parse(curStatus?.status || '{}') } catch {}
        s.reputation = (s.reputation || 0) + 1
        db.prepare("UPDATE characters SET status = ? WHERE id = ?").run(JSON.stringify(s), characterId)
      }
    }
  }

  // Store world event
  try {
    const eventId = 'evt_' + uuid().slice(0, 8)
    let targetIds: string[] = []
    for (const patch of allStatePatch) {
      if (patch.op === 'interact_character' && patch.targetId) {
        targetIds.push(patch.targetId)
      }
    }

    db.prepare(`INSERT INTO world_events (id, roomId, actorCharacterId, targetCharacterIds, actionText, truth, publicText, visibility, date, statePatch, eventSize, impactLevel, statChanges, causedByEventId)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      eventId, roomId, characterId, JSON.stringify(targetIds),
      optionText || '玩家执行了行动', result.truth, result.resultTextForActor, result.visibility, today, JSON.stringify(allStatePatch),
      'small', result.riskOutcome === 'complication' ? 'minor' : 'none', '{}', causedByEventId
    )
    for (const patch of allStatePatch) {
      if (patch.op === 'add_observation') {
        db.prepare(`INSERT INTO observations (id, roomId, characterId, sourceEventId, text, date) VALUES (?, ?, ?, ?, ?, ?)`).run(
          'obs_' + uuid().slice(0, 8), roomId, characterId, eventId, patch.text, today
        )
      }
    }
  } catch {}

  // Check quest progress and resolve key facts
  checkQuestProgress(db, roomId, characterId, allStatePatch)
  resolveKeyFacts(db, roomId, characterId, allStatePatch)

  // Write key facts
  for (const patch of allStatePatch) {
    if (patch.op === 'add_key_fact' && patch.text) {
      try {
        db.prepare(`INSERT INTO key_facts (id, roomId, date, fact, relatedCharacterIds, isResolved) VALUES (?, ?, ?, ?, ?, 0)`).run(
          'kf_' + uuid().slice(0, 8), roomId, today, patch.text, JSON.stringify([characterId])
        )
      } catch {}
    }
  }

  // Generate random event
  let randomEvent = null
  try {
    const actionCountToday = db.prepare(
      "SELECT COUNT(*) as count FROM world_events WHERE roomId = ? AND date = ? AND actorCharacterId = ?"
    ).get(roomId, today, characterId) as any
    const shouldGuarantee = actionCountToday && actionCountToday.count > 0 && actionCountToday.count % 3 === 0
    if (Math.random() < 0.5 || shouldGuarantee) {
      const recentEvtList = db.prepare("SELECT actionText, truth, eventSize, impactLevel FROM world_events WHERE roomId = ? AND date = ? ORDER BY createdAt DESC LIMIT 5").all(roomId, today) as any[]
      const re = await generateRandomEvent(
        room?.setting || '未知世界',
        room?.style || '未知',
        recentEvtList.map((e: any) => `${e.actionText}`)
      )
      randomEvent = re

      const randEventId = 'rand_' + uuid().slice(0, 8)
      db.prepare(`INSERT INTO world_events (id, roomId, actorCharacterId, targetCharacterIds, actionText, truth, publicText, visibility, date, statePatch, eventSize, impactLevel, statChanges, causedByEventId)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
        randEventId, roomId, characterId, '[]', re.eventTitle, JSON.stringify(re.statChanges || {}), re.publicText, 'public', today, '[]',
        re.eventSize, re.impactLevel, JSON.stringify(re.statChanges || {}), causedByEventId
      )

      if (re.impactLevel === 'notable' || re.impactLevel === 'major') {
        const statChanges = re.statChanges || {}
        let currentStatus = { health: 'healthy', energy: 'full', mood: '平静', reputation: 0, physique: 80 }
        try { currentStatus = JSON.parse(char?.status || '{}') } catch {}
        if (statChanges.health) {
          const healthVal = statChanges.health
          if (healthVal <= -20) currentStatus.health = 'injured'
          else if (healthVal <= -10) currentStatus.health = 'worn'
        }
        if (statChanges.energy) {
          const energyVal = statChanges.energy
          if (energyVal <= -20) currentStatus.energy = 'tired'
          else if (energyVal <= -10) currentStatus.energy = 'drained'
        }
        if (statChanges.mood) currentStatus.mood = statChanges.mood
        db.prepare("UPDATE characters SET status = ?, updatedAt = datetime('now') WHERE id = ?").run(JSON.stringify(currentStatus), characterId)
      }

      // Create observations for other characters
      const otherCharsForEvent = db.prepare("SELECT id, name, locationId FROM characters WHERE roomId = ? AND id != ?").all(roomId, characterId) as any[]
      for (const oc of otherCharsForEvent) {
        if (re.impactLevel !== 'none') {
          const obsText = re.impactLevel === 'major'
            ? `${re.publicText}——这件事与你息息相关。`
            : re.impactLevel === 'notable'
            ? `${re.publicText}——你可能需要关注此事。`
            : re.publicText || `你注意到周围有些动静——${re.eventTitle}`
          createTargetedObservation(db, roomId, oc.id, randEventId, obsText, today)
        }
      }

      // Create new location from random event hint
      if (re.newLocationHint && re.impactLevel === 'major') {
        const newLocId = createOrGetLocation(db, roomId, re.newLocationHint, `${room?.setting || '未知世界'}中新出现的${re.newLocationHint}。`, 'outdoor')
        // Connect to current location
        if (char?.locationId) {
          const curLoc = db.prepare('SELECT connectedLocationIds FROM locations WHERE id = ?').get(char.locationId) as any
          let conns: string[] = []
          try { conns = JSON.parse(curLoc?.connectedLocationIds || '[]') } catch {}
          if (!conns.includes(newLocId)) {
            conns.push(newLocId)
            db.prepare("UPDATE locations SET connectedLocationIds = ? WHERE id = ?").run(JSON.stringify(conns), char.locationId)
          }
        }
      }
    }
  } catch (err) {
    console.error('[game] Random event error:', err)
  }

  // Get updated quests
  const updatedQuests = db.prepare('SELECT title, progress, targetCount, isCompleted, rewardItems FROM quests WHERE characterId = ? ORDER BY createdAt DESC LIMIT 5').all(characterId) as any[]
  const newlyCompleted = updatedQuests.filter(q => q.isCompleted)
  let questRewards: string[] = []
  for (const q of newlyCompleted) {
    try { questRewards.push(...JSON.parse(q.rewardItems || '[]')) } catch {}
  }

  res.json({
    success: true,
    data: {
      resultText: result.resultTextForActor,
      randomEvent: randomEvent ? {
        eventTitle: randomEvent.eventTitle,
        eventSize: randomEvent.eventSize,
        publicText: randomEvent.publicText,
        impactLevel: randomEvent.impactLevel,
        statChanges: randomEvent.statChanges,
      } : null,
      changedState: {
        inventoryAdded,
        inventoryRemoved,
        locationChanged,
        newLocationName,
        interactedCharName,
        pickedItems,
        droppedItems,
      },
      actionCount: actionCount + 1,
      maxActions: effectiveMax,
      currentStatus: newStatus || charStatus,
      createdObservationCount: result.statePatch.filter(p => p.op === 'add_observation').length,
      questCompleted: newlyCompleted.length > 0 ? newlyCompleted.map(q => q.title) : [],
      questRewards,
    }
  })
}))

// ============================================================
// ROUTE: Get current status
// ============================================================
router.get('/status/:characterId', (req: Request, res: Response) => {
  try {
    const db = getDb()
    const char = db.prepare('SELECT status, todayActionCount, lastActionDate FROM characters WHERE id = ?').get(req.params.characterId) as any
    if (!char) return res.status(404).json({ success: false, error: '角色不存在' })
    const status = typeof char.status === 'string' ? JSON.parse(char.status || '{}') : char.status
    const today = new Date().toISOString().slice(0, 10)
    const actionCount = char.lastActionDate === today ? (char.todayActionCount || 0) : 0
    // Get skills
    const skills = db.prepare('SELECT name, level, xp FROM skills WHERE characterId = ?').all(req.params.characterId) as any[]
    res.json({ success: true, data: { ...status, actionCount, maxActions: getEffectiveMaxActions(char), skills } })
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message })
  }
})

// ============================================================
// ROUTE: Rest action (with dream)
// ============================================================
router.post('/rest', asyncHandler(async (req: Request, res: Response) => {
  const { characterId, roomId } = req.body
  if (!characterId || !roomId) {
    res.status(400).json({ success: false, error: '缺少参数' })
    return void 0
  }

  const db = getDb()
  const char = db.prepare('SELECT * FROM characters WHERE id = ?').get(characterId) as any
  if (!char) { res.status(404).json({ success: false, error: '角色不存在' }); return void 0 }

  const actionCount = getDailyActionCount(db, characterId, char)
  const effectiveMax = getEffectiveMaxActions(char)
  if (actionCount >= effectiveMax) {
    res.json({ success: true, data: {
      resultText: '你已经精疲力竭，需要归档今日经历来恢复。',
      actionsExhausted: true,
      changedState: { inventoryAdded: [], inventoryRemoved: [], locationChanged: false, newLocationName: '', interactedCharName: '', pickedItems: [], droppedItems: [] },
      actionCount,
      maxActions: effectiveMax,
      currentStatus: typeof char?.status === 'string' ? JSON.parse(char.status || '{}') : (char?.status || {}),
    } })
    return void 0
  }

  let status: any = { health: 'healthy', energy: 'full', mood: '平静', reputation: 0, physique: 80 }
  try { status = JSON.parse(char.status || '{}') } catch {}

  if (status.energy === 'exhausted') status.energy = 'tired'
  else if (status.energy === 'tired') status.energy = 'drained'
  else if (status.energy === 'drained') status.energy = 'full'

  if (status.health === 'injured') status.health = 'worn'
  else if (status.health === 'worn') status.health = 'healthy'

  status.mood = '平静'
  // Slowly recover physique
  if (typeof status.physique === 'number' && status.physique < 90) status.physique = Math.min(90, status.physique + 3)

  db.prepare("UPDATE characters SET status = ?, todayActionCount = todayActionCount + 1, updatedAt = datetime('now') WHERE id = ?").run(
    JSON.stringify(status), characterId
  )

  const today = new Date().toISOString().slice(0, 10)
  try { db.prepare('UPDATE option_cache SET used = 1 WHERE characterId = ? AND date = ?').run(characterId, today) } catch {}

  const locName = (db.prepare('SELECT name FROM locations WHERE id = ?').get(char.locationId) as any)?.name || '某处'
  const room = db.prepare('SELECT setting, style FROM rooms WHERE id = ?').get(char.roomId) as any

  // Generate dream
  let dreamText = ''
  let memories: string[] = []
  try { memories = JSON.parse(char.privateMemory || '[]') } catch {}
  if (memories.length > 0 || room?.setting) {
    try {
      const dream = await generateDream({
        characterName: char.name || '旅人',
        recentMemories: memories.slice(-5),
        worldSetting: room?.setting || '未知',
        worldStyle: room?.style || '未知',
        currentMood: status.mood || '平静',
      })
      dreamText = dream
    } catch {}
  }

  const restText = dreamText
    ? `你找了一处安静的地方歇息。疲劳渐渐消散，伤口也不再那么疼痛了。${locName}的宁静让你感到一丝安慰。\n\n在半梦半醒之间，你似乎看到了什么——\n「${dreamText}」`
    : `你找了一处安静的地方歇息。疲劳渐渐消散，伤口也不再那么疼痛了。${locName}的宁静让你感到一丝安慰。`

  db.prepare(`INSERT INTO observations (id, roomId, characterId, text, date) VALUES (?, ?, ?, ?, ?)`).run(
    'obs_' + uuid().slice(0, 8), roomId, characterId,
    dreamText ? `你在${locName}休息了一阵，精力有所恢复。梦中的一幕让你若有所思……` : `你在${locName}休息了一阵，精力有所恢复。`, today
  )

  res.json({ success: true, data: {
    resultText: restText,
    dreamText,
    changedState: { inventoryAdded: [], inventoryRemoved: [], locationChanged: false, newLocationName: '', interactedCharName: '', pickedItems: [], droppedItems: [] },
    actionCount: actionCount + 1,
    maxActions: getEffectiveMaxActions(char),
    currentStatus: status,
  } })
}))

// ============================================================
// ROUTE: Get today info
// ============================================================
router.get('/today', (_req: Request, res: Response) => {
  const db = getDb()
  const today = new Date().toISOString().slice(0, 10)
  const stories = db.prepare("SELECT publicSummary, date FROM daily_stories ORDER BY date DESC LIMIT 3").all()
  res.json({ success: true, data: { today, recentStories: stories } })
})

// ============================================================
// ROUTE: Get logs
// ============================================================
router.get('/logs/:characterId', (req: Request, res: Response) => {
  try {
    const db = getDb()
    const characterId = req.params.characterId
    const char = db.prepare('SELECT roomId FROM characters WHERE id = ?').get(characterId) as any
    if (!char) { res.status(404).json({ success: false, error: '角色不存在' }); return }

    const obs = db.prepare(`
      SELECT o.*, we.actionText as sourceAction
      FROM observations o
      LEFT JOIN world_events we ON we.id = o.sourceEventId
      WHERE o.characterId = ?
      ORDER BY o.createdAt DESC LIMIT 50
    `).all(characterId) as any[]

    const myEvents = db.prepare(`
      SELECT id as eventId, actionText as text, truth, eventSize, impactLevel, occurredAt, 'action' as logType
      FROM world_events WHERE actorCharacterId = ? AND date = ?
      ORDER BY occurredAt DESC LIMIT 10
    `).all(characterId, new Date().toISOString().slice(0, 10)) as any[]

    const worldEvents = db.prepare(`
      SELECT id as eventId, actionText as text, publicText as description, eventSize, impactLevel, occurredAt, 'world' as logType
      FROM world_events WHERE roomId = ? AND actorCharacterId != ? AND impactLevel != 'none' AND date = ?
      ORDER BY occurredAt DESC LIMIT 10
    `).all(char.roomId, characterId, new Date().toISOString().slice(0, 10)) as any[]

    const messages = db.prepare(
      "SELECT * FROM messages WHERE toCharacterId = ? ORDER BY createdAt DESC LIMIT 20"
    ).all(characterId) as any[]

    // Get active quests
    const quests = db.prepare('SELECT * FROM quests WHERE characterId = ? ORDER BY createdAt DESC').all(characterId) as any[]

    // Get skills
    const skills = db.prepare('SELECT name, level, xp FROM skills WHERE characterId = ?').all(characterId) as any[]

    // Get key facts
    const keyFacts = db.prepare('SELECT * FROM key_facts WHERE roomId = ? ORDER BY createdAt DESC LIMIT 20').all(char.roomId) as any[]

    res.json({ success: true, data: { observations: obs, myActions: myEvents, worldEvents, messages, quests, skills, keyFacts } })
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message })
  }
})

// ============================================================
// ROUTE: Send message (with gift support)
// ============================================================
router.post('/message', asyncHandler(async (req: Request, res: Response) => {
  const { fromCharacterId, toCharacterId, text, roomId, giftItem, replyToId } = req.body
  if (!fromCharacterId || !toCharacterId || !roomId) {
    res.status(400).json({ success: false, error: '缺少参数' })
    return
  }
  if (!text?.trim() && !giftItem) {
    res.status(400).json({ success: false, error: '消息内容或赠送物品不能为空' })
    return
  }

  const db = getDb()
  const fromChar = db.prepare('SELECT name, inventory FROM characters WHERE id = ?').get(fromCharacterId) as any
  if (!fromChar) { res.status(404).json({ success: false, error: '发送角色不存在' }); return }

  // Handle gift item
  let actualGiftItem = giftItem || ''
  if (actualGiftItem) {
    let fromInv: string[] = []
    try { fromInv = JSON.parse(fromChar.inventory || '[]') } catch {}
    const idx = fromInv.indexOf(actualGiftItem)
    if (idx < 0) {
      res.status(400).json({ success: false, error: '你没有这个物品' })
      return
    }
    fromInv.splice(idx, 1)
    db.prepare("UPDATE characters SET inventory = ? WHERE id = ?").run(JSON.stringify(fromInv), fromCharacterId)

    // Add to recipient inventory
    const toChar = db.prepare('SELECT inventory FROM characters WHERE id = ?').get(toCharacterId) as any
    if (toChar) {
      let toInv: string[] = []
      try { toInv = JSON.parse(toChar.inventory || '[]') } catch {}
      toInv.push(actualGiftItem)
      db.prepare("UPDATE characters SET inventory = ? WHERE id = ?").run(JSON.stringify(toInv), toCharacterId)
    }
  }

  const msgId = 'msg_' + uuid().slice(0, 8)
  const msgType = actualGiftItem ? 'gift' : 'message'
  const displayText = text?.trim() || (actualGiftItem ? `赠送了「${actualGiftItem}」` : '')

  db.prepare(`INSERT INTO messages (id, roomId, fromCharacterId, fromCharacterName, toCharacterId, text, type, replyToId, giftItem) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    msgId, roomId, fromCharacterId, fromChar.name, toCharacterId, displayText, msgType, replyToId || '', actualGiftItem
  )

  const today = new Date().toISOString().slice(0, 10)
  const obsText = actualGiftItem
    ? `${fromChar.name}送给你一件礼物：「${actualGiftItem}」${text?.trim() ? '——"' + text.trim().slice(0, 30) + '"' : ''}`
    : `${fromChar.name}给你留了一条信息："${displayText.slice(0, 50)}"`
  db.prepare(`INSERT INTO observations (id, roomId, characterId, text, date) VALUES (?, ?, ?, ?, ?)`).run(
    'obs_' + uuid().slice(0, 8), roomId, toCharacterId, obsText, today
  )

  // Update reputation for both parties
  const updateRep = (charId: string, delta: number) => {
    const c = db.prepare('SELECT status FROM characters WHERE id = ?').get(charId) as any
    if (!c) return
    let s: any = {}
    try { s = JSON.parse(c.status || '{}') } catch {}
    s.reputation = (s.reputation || 0) + delta
    db.prepare("UPDATE characters SET status = ? WHERE id = ?").run(JSON.stringify(s), charId)
  }
  updateRep(fromCharacterId, 2)
  updateRep(toCharacterId, 1)

  res.json({ success: true, data: { id: msgId, sent: true, giftTransferred: !!actualGiftItem } })
}))

// ============================================================
// ROUTE: Mark messages read
// ============================================================
router.post('/messages/read', (req: Request, res: Response) => {
  try {
    const { characterId, messageIds } = req.body
    if (!characterId) { res.status(400).json({ success: false, error: '缺少参数' }); return }
    const db = getDb()
    if (messageIds && Array.isArray(messageIds)) {
      for (const id of messageIds) {
        db.prepare("UPDATE messages SET readAt = datetime('now') WHERE id = ? AND toCharacterId = ?").run(id, characterId)
      }
    } else {
      db.prepare("UPDATE messages SET readAt = datetime('now') WHERE toCharacterId = ? AND readAt IS NULL").run(characterId)
    }
    res.json({ success: true })
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message })
  }
})

// ============================================================
// ROUTE: Get room locations (with items and NPC)
// ============================================================
router.get('/locations/:roomId', (req: Request, res: Response) => {
  try {
    const db = getDb()
    const locations = db.prepare(
      'SELECT id, name, description, locationType, connectedLocationIds, items, state, npcId FROM locations WHERE roomId = ? ORDER BY createdAt'
    ).all(req.params.roomId) as any[]

    const parsed = locations.map(l => ({
      ...l,
      connectedLocationIds: (() => { try { return JSON.parse(l.connectedLocationIds || '[]') } catch { return [] } })(),
      items: (() => { try { return JSON.parse(l.items || '[]') } catch { return [] } })(),
      state: (() => { try { return JSON.parse(l.state || '{}') } catch { return {} } })(),
    }))

    res.json({ success: true, data: parsed })
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message })
  }
})

// ============================================================
// ROUTE: Get room characters (for multiplayer awareness)
// ============================================================
router.get('/characters/:roomId', (req: Request, res: Response) => {
  try {
    const db = getDb()
    const characters = db.prepare(`
      SELECT c.id, c.name, c.identity, c.gender, c.publicProfile, c.locationId, c.status, c.factionId, l.name as locationName
      FROM characters c
      LEFT JOIN locations l ON l.id = c.locationId
      WHERE c.roomId = ?
      ORDER BY c.updatedAt DESC
    `).all(req.params.roomId) as any[]

    const parsed = characters.map(c => ({
      ...c,
      status: (() => { try { return JSON.parse(c.status || '{}') } catch { return {} } })(),
    }))

    res.json({ success: true, data: parsed })
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message })
  }
})

// ============================================================
// ROUTE: Create/join faction
// ============================================================
router.post('/faction', asyncHandler(async (req: Request, res: Response) => {
  const { roomId, characterId, name, description } = req.body
  if (!roomId || !characterId || !name?.trim()) {
    res.status(400).json({ success: false, error: '缺少参数' })
    return
  }

  const db = getDb()
  const char = db.prepare('SELECT factionId FROM characters WHERE id = ?').get(characterId) as any
  if (char?.factionId) {
    res.status(400).json({ success: false, error: '你已经属于一个势力' })
    return
  }

  const factionId = 'fac_' + uuid().slice(0, 8)
  db.prepare(`INSERT INTO factions (id, roomId, name, description, leaderCharacterId) VALUES (?, ?, ?, ?, ?)`).run(
    factionId, roomId, name.trim(), description?.trim() || '', characterId
  )
  db.prepare("UPDATE characters SET factionId = ? WHERE id = ?").run(factionId, characterId)

  // Notify other characters
  const today = new Date().toISOString().slice(0, 10)
  const others = db.prepare("SELECT id FROM characters WHERE roomId = ? AND id != ?").all(roomId, characterId) as any[]
  for (const oc of others) {
    createTargetedObservation(db, roomId, oc.id, '', `新势力「${name.trim()}」成立了！`, today)
  }

  res.json({ success: true, data: { id: factionId, name: name.trim() } })
}))

router.post('/faction/join', asyncHandler(async (req: Request, res: Response) => {
  const { characterId, factionId } = req.body
  if (!characterId || !factionId) {
    res.status(400).json({ success: false, error: '缺少参数' })
    return
  }

  const db = getDb()
  const faction = db.prepare('SELECT * FROM factions WHERE id = ?').get(factionId) as any
  if (!faction) { res.status(404).json({ success: false, error: '势力不存在' }); return }

  db.prepare("UPDATE characters SET factionId = ? WHERE id = ?").run(factionId, characterId)

  const today = new Date().toISOString().slice(0, 10)
  const char = db.prepare('SELECT name, roomId FROM characters WHERE id = ?').get(characterId) as any
  createTargetedObservation(db, faction.roomId, faction.leaderCharacterId, '', `${char?.name || '有人'}加入了你的势力「${faction.name}」！`, today)

  res.json({ success: true, data: { factionId, factionName: faction.name } })
}))

router.get('/factions/:roomId', (req: Request, res: Response) => {
  try {
    const db = getDb()
    const factions = db.prepare(`
      SELECT f.*, 
        (SELECT COUNT(*) FROM characters WHERE factionId = f.id) as memberCount
      FROM factions f WHERE f.roomId = ?
    `).all(req.params.roomId) as any[]
    res.json({ success: true, data: factions })
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message })
  }
})

// ============================================================
// ROUTE: NPC dialogue
// ============================================================
router.post('/npc-talk', asyncHandler(async (req: Request, res: Response) => {
  const { characterId, npcId, roomId, topic } = req.body
  if (!characterId || !npcId || !roomId) {
    res.status(400).json({ success: false, error: '缺少参数' })
    return
  }

  const db = getDb()
  const npc = db.prepare('SELECT * FROM npcs WHERE id = ?').get(npcId) as any
  if (!npc) { res.status(404).json({ success: false, error: 'NPC不存在' }); return }

  const char = db.prepare('SELECT * FROM characters WHERE id = ?').get(characterId) as any
  const room = db.prepare('SELECT setting, style FROM rooms WHERE id = ?').get(roomId) as any

  let inventory: string[] = []
  try { inventory = JSON.parse(char?.inventory || '[]') } catch {}

  const dialogue = await generateNpcDialogue({
    npcName: npc.name,
    npcIdentity: npc.identity,
    npcPersonality: (() => { try { return JSON.parse(npc.personality || '[]').join('、') } catch { return '友善' } })(),
    npcSecrets: (() => { try { return JSON.parse(npc.secrets || '[]') } catch { return [] } })(),
    characterName: char?.name || '旅人',
    characterIdentity: char?.identity || '',
    characterInventory: inventory,
    topic: topic || '日常闲聊',
    worldSetting: room?.setting || '未知',
  })

  const today = new Date().toISOString().slice(0, 10)
  // Consume an action for NPC dialogue
  const actionCnt = getDailyActionCount(db, characterId, char)
  if (actionCnt < MAX_ACTIONS_PER_DAY) {
    db.prepare("UPDATE characters SET todayActionCount = todayActionCount + 1, updatedAt = datetime('now') WHERE id = ?").run(characterId)
  }

  // Create observation for the dialogue
  db.prepare(`INSERT INTO observations (id, roomId, characterId, text, date) VALUES (?, ?, ?, ?, ?)`).run(
    'obs_' + uuid().slice(0, 8), roomId, characterId,
    `与${npc.name}的对话——${dialogue.response.slice(0, 60)}`, today
  )

  // Apply any items from dialogue
  if (dialogue.giftItem) {
    let inv: string[] = []
    try { inv = JSON.parse(char?.inventory || '[]') } catch {}
    inv.push(dialogue.giftItem)
    db.prepare("UPDATE characters SET inventory = ? WHERE id = ?").run(JSON.stringify(inv), characterId)
  }

  res.json({ success: true, data: {
    response: dialogue.response,
    mood: dialogue.mood || '友善',
    hint: dialogue.hint || '',
    giftItem: dialogue.giftItem || '',
    tradeOffer: dialogue.tradeOffer || '',
  } })
}))

// ============================================================
// ROUTE: Archive — reset action count, generate daily summary
// ============================================================
router.post('/archive', asyncHandler(async (req: Request, res: Response) => {
  const { characterId, roomId } = req.body
  if (!characterId || !roomId) {
    res.status(400).json({ success: false, error: '缺少参数' })
    return
  }

  const db = getDb()
  const today = new Date().toISOString().slice(0, 10)
  const char = db.prepare('SELECT * FROM characters WHERE id = ?').get(characterId) as any
  if (!char) { res.status(404).json({ success: false, error: '角色不存在' }); return }

  // Already archived today
  if (char.archivedToday && char.lastActionDate === today) {
    res.json({ success: true, data: { message: 'already archived', actionCount: 0, maxActions: MAX_ACTIONS_PER_DAY * 2 } })
    return
  }

  // Gather today's events for the summary
  const myEvents = db.prepare(
    "SELECT actionText, truth, publicText, eventSize, impactLevel FROM world_events WHERE actorCharacterId = ? AND date = ? ORDER BY occurredAt ASC"
  ).all(characterId, today) as any[]

  const roomEvents = db.prepare(
    "SELECT actionText, truth, publicText, eventSize, impactLevel FROM world_events WHERE roomId = ? AND date = ? AND actorCharacterId != ? ORDER BY occurredAt ASC"
  ).all(roomId, today, characterId) as any[]

  // Other characters' recent activity (for cross-influence)
  const otherChars = db.prepare(
    "SELECT c.id, c.name, c.identity, c.status, l.name as locationName FROM characters c LEFT JOIN locations l ON l.id = c.locationId WHERE c.roomId = ? AND c.id != ?"
  ).all(roomId, characterId) as any[]

  // Cross-influence: generate observation for other characters about this archiving
  for (const oc of otherChars) {
    const obsText = myEvents.length > 0
      ? `你注意到${char.name}似乎停下脚步，在整理今天的经历。也许TA发现了什么……`
      : `${char.name}在某个角落安静地歇了下来。`
    db.prepare(`INSERT INTO observations (id, roomId, characterId, text, date) VALUES (?, ?, ?, ?, ?)`).run(
      'obs_' + uuid().slice(0, 8), roomId, oc.id, obsText, today
    )
  }

  // Reset action count, mark as archived
  db.prepare("UPDATE characters SET todayActionCount = 0, archivedToday = 1, lastActionDate = ?, updatedAt = datetime('now') WHERE id = ?").run(
    today, characterId
  )

  // Restore some energy on archive
  let status: any = { health: 'healthy', energy: 'full', mood: '平静', reputation: 0, physique: 80 }
  try { status = JSON.parse(char.status || '{}') } catch {}
  if (status.energy === 'exhausted') status.energy = 'tired'
  else if (status.energy === 'tired') status.energy = 'drained'
  else if (status.energy === 'drained') status.energy = 'full'
  if (status.health === 'injured') status.health = 'worn'
  else if (status.health === 'worn') status.health = 'healthy'
  status.mood = '平静'
  db.prepare("UPDATE characters SET status = ?, updatedAt = datetime('now') WHERE id = ?").run(
    JSON.stringify(status), characterId
  )

  // Clear option cache so new options are generated
  try { db.prepare('UPDATE option_cache SET used = 1 WHERE characterId = ? AND date = ?').run(characterId, today) } catch {}

  // Mark observations as read
  db.prepare("UPDATE observations SET readAt = datetime('now') WHERE characterId = ? AND readAt IS NULL").run(characterId)

  // Build narrative summary
  let summaryParts: string[] = []
  if (myEvents.length > 0) {
    summaryParts.push('◆ 你的经历')
    for (const e of myEvents) {
      summaryParts.push(`  ${e.actionText || '某事'}${e.publicText ? ' — ' + e.publicText : ''}`)
    }
  }
  if (roomEvents.length > 0) {
    summaryParts.push('◆ 世间传闻')
    for (const e of roomEvents) {
      if (e.impactLevel !== 'none') {
        summaryParts.push(`  ${e.publicText || e.actionText}`)
      }
    }
  }
  if (otherChars.length > 0) {
    summaryParts.push('◆ 同行之人')
    for (const c of otherChars) {
      const s = typeof c.status === 'string' ? JSON.parse(c.status || '{}') : (c.status || {})
      summaryParts.push(`  ${c.name}（${c.identity || '旅人'}，${c.locationName || '某处'}，${s.energy === 'exhausted' ? '精疲力竭' : s.health === 'injured' ? '负伤' : '状态尚可'}）`)
    }
  }

  res.json({ success: true, data: {
    message: 'archived',
    summary: summaryParts.join('\n'),
    myEventCount: myEvents.length,
    worldEventCount: roomEvents.filter(e => e.impactLevel !== 'none').length,
    actionCount: 0,
    maxActions: MAX_ACTIONS_PER_DAY * 2,
    currentStatus: status,
  } })
}))

// ============================================================
// ROUTE: Get today summary (for showing before archive)
// ============================================================
router.get('/today-summary/:characterId', (req: Request, res: Response) => {
  try {
    const db = getDb()
    const characterId = req.params.characterId
    const char = db.prepare('SELECT roomId, name FROM characters WHERE id = ?').get(characterId) as any
    if (!char) { res.status(404).json({ success: false, error: '角色不存在' }); return }

    const today = new Date().toISOString().slice(0, 10)
    const myEvents = db.prepare(
      "SELECT actionText, publicText, eventSize, impactLevel FROM world_events WHERE actorCharacterId = ? AND date = ? ORDER BY occurredAt ASC"
    ).all(characterId, today) as any[]

    const roomEvents = db.prepare(
      "SELECT actionText, publicText, eventSize, impactLevel FROM world_events WHERE roomId = ? AND date = ? AND actorCharacterId != ? AND impactLevel != 'none' ORDER BY occurredAt ASC"
    ).all(char.roomId, today, characterId) as any[]

    const otherChars = db.prepare(
      "SELECT c.name, c.identity, l.name as locationName, c.status FROM characters c LEFT JOIN locations l ON l.id = c.locationId WHERE c.roomId = ? AND c.id != ?"
    ).all(char.roomId, characterId) as any[]

    const quests = db.prepare('SELECT title, progress, targetCount, isCompleted FROM quests WHERE characterId = ? ORDER BY isCompleted, createdAt DESC').all(characterId) as any[]

    res.json({ success: true, data: {
      myEvents: myEvents.map(e => ({ action: e.actionText, detail: e.publicText, size: e.eventSize, impact: e.impactLevel })),
      worldEvents: roomEvents.map(e => ({ action: e.actionText, detail: e.publicText, size: e.eventSize, impact: e.impactLevel })),
      otherCharacters: otherChars.map(c => {
        const s = typeof c.status === 'string' ? JSON.parse(c.status || '{}') : (c.status || {})
        return { name: c.name, identity: c.identity, location: c.locationName, status: s.energy || 'full' }
      }),
      quests: quests.map(q => ({ title: q.title, progress: q.progress, target: q.targetCount, done: !!q.isCompleted })),
    } })
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message })
  }
})

// ============================================================
// ROUTE: Get/set character quests
// ============================================================
router.get('/quests/:characterId', (req: Request, res: Response) => {
  try {
    const db = getDb()
    const quests = db.prepare('SELECT * FROM quests WHERE characterId = ? ORDER BY isCompleted, createdAt DESC').all(req.params.characterId) as any[]
    res.json({ success: true, data: quests })
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message })
  }
})

router.post('/quests/generate', asyncHandler(async (req: Request, res: Response) => {
  const { characterId, roomId } = req.body
  if (!characterId || !roomId) {
    res.status(400).json({ success: false, error: '缺少参数' })
    return
  }

  const db = getDb()
  const char = db.prepare('SELECT * FROM characters WHERE id = ?').get(characterId) as any
  const room = db.prepare('SELECT setting, style FROM rooms WHERE id = ?').get(roomId) as any
  const existingQuests = db.prepare('SELECT title FROM quests WHERE characterId = ? AND isCompleted = 0').all(characterId) as any[]

  // Only generate if fewer than 3 active quests
  if (existingQuests.length >= 3) {
    res.json({ success: true, data: { message: '当前任务已满，完成一些再来' } })
    return
  }

  const suggestions = await generateQuestSuggestions({
    characterName: char?.name || '旅人',
    characterIdentity: char?.identity || '',
    characterGoal: char?.goal || '寻找某个答案',
    worldSetting: room?.setting || '未知',
    worldStyle: room?.style || '未知',
    existingQuests: existingQuests.map(q => q.title),
  })

  const quests = (suggestions || []).slice(0, 2 - existingQuests.length)
  for (const q of quests) {
    const questId = 'quest_' + uuid().slice(0, 8)
    db.prepare(`INSERT INTO quests (id, roomId, characterId, title, description, progress, targetCount, rewardItems) VALUES (?, ?, ?, ?, ?, 0, ?, ?)`).run(
      questId, roomId, characterId, q.title, q.description || '', q.targetCount || 1, JSON.stringify(q.rewardItems || [])
    )
  }

  res.json({ success: true, data: quests })
}))

// ============================================================
// ROUTE: Get skills
// ============================================================
router.get('/skills/:characterId', (req: Request, res: Response) => {
  try {
    const db = getDb()
    const skills = db.prepare('SELECT * FROM skills WHERE characterId = ?').all(req.params.characterId) as any[]
    res.json({ success: true, data: skills })
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message })
  }
})

export default router
