import { Router, Request, Response } from 'express'
import { v4 as uuid } from 'uuid'
import { getDb } from '../db/index.js'
import { generateScene, generateActionResult, generateRandomEvent, generateDream, generateNpcDialogue, generateQuestSuggestions, inferFreeAction, generateFreeActionResult, generateMystery, generateCrisisForRoom } from '../services/ai.js'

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

// Auto-archive: reset action count, restore energy, mark observations read
// Returns updated status and new action limits
function performAutoArchive(db: any, characterId: string, roomId: string, char: any): { currentStatus: any, actionCount: number, maxActions: number, archivedEventCount: number } {
  const today = new Date().toISOString().slice(0, 10)

  // Already archived today — just return current state
  if (char.archivedToday && char.lastActionDate === today) {
    const status = typeof char?.status === 'string' ? JSON.parse(char.status || '{}') : (char?.status || {})
    return { currentStatus: status, actionCount: 0, maxActions: MAX_ACTIONS_PER_DAY * 2, archivedEventCount: 0 }
  }

  // Gather today's event count for notification
  const myEvents = db.prepare(
    "SELECT COUNT(*) as cnt FROM world_events WHERE actorCharacterId = ? AND date = ?"
  ).get(characterId, today) as any
  const archivedEventCount = myEvents?.cnt || 0

  // Create observation for other characters
  const otherChars = db.prepare(
    "SELECT id, name FROM characters WHERE roomId = ? AND id != ?"
  ).all(roomId, characterId) as any[]
  for (const oc of otherChars) {
    const obsText = archivedEventCount > 0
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

  // Restore some energy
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

  return { currentStatus: status, actionCount: 0, maxActions: MAX_ACTIONS_PER_DAY * 2, archivedEventCount }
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

// Update relationship between characters
function updateRelationship(db: any, roomId: string, fromCharId: string, toCharId: string, bondDelta: number, trustDelta: number) {
  // Ensure both directions exist
  for (const [from, to, bDelta, tDelta] of [[fromCharId, toCharId, bondDelta, trustDelta], [toCharId, fromCharId, Math.floor(bondDelta * 0.6), Math.floor(trustDelta * 0.5)]] as [string, string, number, number][]) {
    const existing = db.prepare('SELECT id, bondStrength, trustLevel, interactions FROM relationships WHERE fromCharacterId = ? AND toCharacterId = ?').get(from, to) as any
    if (existing) {
      const newBond = Math.max(-100, Math.min(100, (existing.bondStrength || 0) + bDelta))
      const newTrust = Math.max(0, Math.min(100, (existing.trustLevel || 0) + tDelta))
      const newInteractions = (existing.interactions || 0) + 1
      let bondType = 'neutral'
      if (newBond >= 50) bondType = 'ally'
      else if (newBond >= 20) bondType = 'friend'
      else if (newBond <= -50) bondType = 'enemy'
      else if (newBond <= -20) bondType = 'rival'
      db.prepare("UPDATE relationships SET bondType = ?, bondStrength = ?, trustLevel = ?, interactions = ?, updatedAt = datetime('now') WHERE id = ?").run(
        bondType, newBond, newTrust, newInteractions, existing.id
      )
    } else {
      let bondType = 'neutral'
      if (bondDelta >= 50) bondType = 'ally'
      else if (bondDelta >= 20) bondType = 'friend'
      else if (bondDelta <= -50) bondType = 'enemy'
      else if (bondDelta <= -20) bondType = 'rival'
      db.prepare(`INSERT INTO relationships (id, roomId, fromCharacterId, toCharacterId, bondType, bondStrength, trustLevel, interactions) VALUES (?, ?, ?, ?, ?, ?, ?, 1)`).run(
        'rel_' + uuid().slice(0, 8), roomId, from, to, bondType, Math.max(-100, Math.min(100, bDelta)), Math.max(0, Math.min(100, 50 + tDelta))
      )
    }
  }
}

// Check and update crisis contribution
function checkCrisisContribution(db: any, roomId: string, characterId: string, tone: string, actionText: string): { contributed: boolean, crisisResolved: boolean, crisisTitle: string, rewardItems: string[] } {
  const crisis = db.prepare('SELECT * FROM crises WHERE roomId = ? AND isResolved = 0 AND isFailed = 0 ORDER BY createdAt DESC LIMIT 1').get(roomId) as any
  if (!crisis) return { contributed: false, crisisResolved: false, crisisTitle: '', rewardItems: [] }

  // Check if the action tone matches the crisis type
  const toneToCrisisMap: Record<string, string> = {
    '对抗': 'combat', '格斗': 'combat', '勇气': 'combat',
    '交际': 'social',
    '调查': 'explore', '洞察': 'explore', '轻功': 'explore',
    '巧手': 'craft', '创造': 'craft',
  }
  const mappedCrisisType = toneToCrisisMap[tone] || ''
  if (!mappedCrisisType || mappedCrisisType !== crisis.crisisType) {
    return { contributed: false, crisisResolved: false, crisisTitle: crisis.title, rewardItems: [] }
  }

  // Calculate contribution value based on skill level
  const skillMap: Record<string, string> = {
    '调查': '洞察', '社交': '交际', '冒险': '勇气', '隐藏': '潜行',
    '对抗': '格斗', '创造': '巧手', '移动': '轻功',
  }
  const skillName = skillMap[tone] || tone
  const skill = db.prepare('SELECT level FROM skills WHERE characterId = ? AND name = ?').get(characterId, skillName) as any
  const contributionValue = skill?.level || 1

  // Record contribution
  db.prepare(`INSERT INTO crisis_contributions (id, crisisId, characterId, actionText, contributionValue, skillUsed) VALUES (?, ?, ?, ?, ?, ?)`).run(
    'ccb_' + uuid().slice(0, 8), crisis.id, characterId, actionText, contributionValue, skillName
  )

  // Update crisis progress
  const newContributions = (crisis.currentContributions || 0) + contributionValue
  db.prepare("UPDATE crises SET currentContributions = ? WHERE id = ?").run(newContributions, crisis.id)

  // Check if crisis is resolved
  if (newContributions >= (crisis.requiredContributions || 10)) {
    db.prepare("UPDATE crises SET isResolved = 1, resolvedAt = datetime('now') WHERE id = ?").run(crisis.id)
    db.prepare("UPDATE rooms SET crisisEvent = '', crisisDeadline = '' WHERE id = ?").run(roomId)

    // Get contributors for this crisis
    const contributors = db.prepare('SELECT DISTINCT characterId FROM crisis_contributions WHERE crisisId = ?').all(crisis.id) as any[]
    const contributorIds = new Set(contributors.map(c => c.characterId))

    // Give rewards — contributors get full rewards + bonus, non-contributors get partial
    let rewardItems: string[] = []
    try { rewardItems = JSON.parse(crisis.successReward || '[]') } catch {}
    const allChars = db.prepare("SELECT id, inventory, status FROM characters WHERE roomId = ?").all(roomId) as any[]
    const today = new Date().toISOString().slice(0, 10)
    for (const c of allChars) {
      const isContributor = contributorIds.has(c.id)
      let inv: string[] = []
      try { inv = JSON.parse(c.inventory || '[]') } catch {}

      if (isContributor) {
        // Contributors get full reward + extra reputation
        if (rewardItems.length > 0) inv.push(...rewardItems)
        let s: any = {}
        try { s = JSON.parse(c.status || '{}') } catch {}
        s.reputation = (s.reputation || 0) + 10
        db.prepare("UPDATE characters SET status = ? WHERE id = ?").run(JSON.stringify(s), c.id)
        db.prepare(`INSERT INTO observations (id, roomId, characterId, text, date) VALUES (?, ?, ?, ?, ?)`).run(
          'obs_' + uuid().slice(0, 8), roomId, c.id,
          `✓ 危机「${crisis.title}」已被化解！作为贡献者，你获得了额外声望${rewardItems.length > 0 ? '和奖励：' + rewardItems.join('、') : ''}`, today
        )
      } else {
        // Non-contributors get half reward + small reputation
        if (rewardItems.length > 0) inv.push(rewardItems[0])
        let s: any = {}
        try { s = JSON.parse(c.status || '{}') } catch {}
        s.reputation = (s.reputation || 0) + 3
        db.prepare("UPDATE characters SET status = ? WHERE id = ?").run(JSON.stringify(s), c.id)
        db.prepare(`INSERT INTO observations (id, roomId, characterId, text, date) VALUES (?, ?, ?, ?, ?)`).run(
          'obs_' + uuid().slice(0, 8), roomId, c.id,
          `✓ 危机「${crisis.title}」已被化解！但你并未参与应对……`, today
        )
      }

      if (inv.length > 0) {
        db.prepare("UPDATE characters SET inventory = ? WHERE id = ?").run(JSON.stringify(inv), c.id)
      }
    }

    return { contributed: true, crisisResolved: true, crisisTitle: crisis.title, rewardItems }
  }

  return { contributed: true, crisisResolved: false, crisisTitle: crisis.title, rewardItems: [] }
}

// Check and discover mystery clues
function checkMysteryClueDiscovery(db: any, roomId: string, characterId: string, locationId: string): { discovered: boolean, clueText: string, mysteryTitle: string, progress: string } {
  const mystery = db.prepare('SELECT id, title, totalClues, foundClueCount FROM world_mysteries WHERE roomId = ? AND isRevealed = 0 ORDER BY createdAt DESC LIMIT 1').get(roomId) as any
  if (!mystery) return { discovered: false, clueText: '', mysteryTitle: '', progress: '' }

  // Find unfound clues at this location
  const location = db.prepare('SELECT name FROM locations WHERE id = ?').get(locationId) as any
  if (!location) return { discovered: false, clueText: '', mysteryTitle: mystery.title, progress: `${mystery.foundClueCount}/${mystery.totalClues}` }

  const unfoundClues = db.prepare('SELECT * FROM mystery_clues WHERE mysteryId = ? AND isFound = 0 AND hintLocation = ?').all(mystery.id, location.name) as any[]
  if (unfoundClues.length === 0) return { discovered: false, clueText: '', mysteryTitle: mystery.title, progress: `${mystery.foundClueCount}/${mystery.totalClues}` }

  // Check if character has the required skill
  for (const clue of unfoundClues) {
    const reqSkill = clue.requiredSkill || ''
    if (!reqSkill) {
      // No skill requirement — discover
      markClueFound(db, clue, characterId, roomId, mystery)
      return { discovered: true, clueText: clue.clueText, mysteryTitle: mystery.title, progress: `${mystery.foundClueCount + 1}/${mystery.totalClues}` }
    }
    // Parse "技能LvX" format
    const match = reqSkill.match(/^(.+?)Lv(\d+)$/)
    if (match) {
      const reqName = match[1]
      const reqLevel = parseInt(match[2])
      const skill = db.prepare('SELECT level FROM skills WHERE characterId = ? AND name = ?').get(characterId, reqName) as any
      if (skill && skill.level >= reqLevel) {
        markClueFound(db, clue, characterId, roomId, mystery)
        return { discovered: true, clueText: clue.clueText, mysteryTitle: mystery.title, progress: `${mystery.foundClueCount + 1}/${mystery.totalClues}` }
      }
    }
  }

  return { discovered: false, clueText: '', mysteryTitle: mystery.title, progress: `${mystery.foundClueCount}/${mystery.totalClues}` }
}

function markClueFound(db: any, clue: any, characterId: string, roomId: string, mystery: any) {
  const today = new Date().toISOString().slice(0, 10)
  db.prepare("UPDATE mystery_clues SET isFound = 1, foundByCharacterId = ?, foundAt = datetime('now') WHERE id = ?").run(characterId, clue.id)
  db.prepare("UPDATE world_mysteries SET foundClueCount = foundClueCount + 1 WHERE id = ?").run(mystery.id)

  // Notify all characters in room
  const charName = (db.prepare('SELECT name FROM characters WHERE id = ?').get(characterId) as any)?.name || '某人'
  const allChars = db.prepare("SELECT id FROM characters WHERE roomId = ?").all(roomId) as any[]
  for (const c of allChars) {
    db.prepare(`INSERT INTO observations (id, roomId, characterId, text, date) VALUES (?, ?, ?, ?, ?)`).run(
      'obs_' + uuid().slice(0, 8), roomId, c.id,
      `🔮 新线索发现！${charName}在「${clue.hintLocation}」发现了关于「${mystery.title}」的线索——${clue.clueText}`, today
    )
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

// Apply permanent consequences: damage_item, permanent_injury, permanent_world_change
function applyPermanentConsequences(db: any, characterId: string, roomId: string, locationId: string, patch: any[]): { damagedItems: string[], injuries: string[], worldChanges: string[] } {
  const damagedItems: string[] = []
  const injuries: string[] = []
  const worldChanges: string[] = []

  for (const p of patch) {
    if (p.op === 'damage_item' && p.text) {
      const parts = p.text.split('::')
      const itemName = parts[0]?.trim()
      const damageType = parts[1]?.trim() || 'partial'
      if (!itemName) continue

      const char = db.prepare('SELECT inventory FROM characters WHERE id = ?').get(characterId) as any
      let inv: string[] = []
      try { inv = JSON.parse(char?.inventory || '[]') } catch {}

      if (damageType === 'destroyed') {
        const idx = inv.indexOf(itemName)
        if (idx >= 0) {
          inv.splice(idx, 1)
          db.prepare("UPDATE characters SET inventory = ? WHERE id = ?").run(JSON.stringify(inv), characterId)
          damagedItems.push(`${itemName}(已损毁)`)
        }
      } else {
        // Partial damage: rename to "损坏的XXX"
        const idx = inv.indexOf(itemName)
        if (idx >= 0) {
          inv[idx] = `损坏的${itemName}`
          db.prepare("UPDATE characters SET inventory = ? WHERE id = ?").run(JSON.stringify(inv), characterId)
          damagedItems.push(`${itemName}(已损坏)`)
        }
      }
    }

    if (p.op === 'permanent_injury' && p.text) {
      injuries.push(p.text)
      // Store in character status
      const char = db.prepare('SELECT status FROM characters WHERE id = ?').get(characterId) as any
      let status: any = {}
      try { status = JSON.parse(char?.status || '{}') } catch {}
      if (!status.permanentInjuries) status.permanentInjuries = []
      if (!status.permanentInjuries.includes(p.text)) {
        status.permanentInjuries.push(p.text)
        db.prepare("UPDATE characters SET status = ? WHERE id = ?").run(JSON.stringify(status), characterId)
      }
    }

    if (p.op === 'permanent_world_change' && p.text && locationId) {
      worldChanges.push(p.text)
      // Store in location state as permanent marker
      const loc = db.prepare('SELECT state FROM locations WHERE id = ?').get(locationId) as any
      let state: any = {}
      try { state = JSON.parse(loc?.state || '{}') } catch {}
      if (!state.permanentChanges) state.permanentChanges = []
      state.permanentChanges.push(p.text)
      state.permanentlyAltered = 'true'
      db.prepare("UPDATE locations SET state = ?, updatedAt = datetime('now') WHERE id = ?").run(
        JSON.stringify(state), locationId
      )
    }
  }

  return { damagedItems, injuries, worldChanges }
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

  // Get active mystery
  const mystery = db.prepare('SELECT title, description, foundClueCount, totalClues FROM world_mysteries WHERE roomId = ? AND isRevealed = 0 ORDER BY createdAt DESC LIMIT 1').get(roomId) as any

  // Get active crisis
  const crisis = db.prepare('SELECT title, description, crisisType, severity, requiredContributions, currentContributions, deadline FROM crises WHERE roomId = ? AND isResolved = 0 AND isFailed = 0 ORDER BY createdAt DESC LIMIT 1').get(roomId) as any

  let last7Summary = stories.map((s: any) => s.privateCanonSummary).join('\n')
  if (!last7Summary) last7Summary = '这是故事的第一天，一切刚刚开始。'

  if (lastActText) {
    last7Summary = `[刚刚发生的行动（场景必须反映此行动的后果）]\n${lastActText}\n\n[剧情摘要]\n${last7Summary}`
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
    mysteryTitle: mystery?.title || '',
    mysteryDescription: mystery?.description || '',
    mysteryProgress: mystery ? `${mystery.foundClueCount}/${mystery.totalClues}` : '',
    crisisTitle: crisis?.title || '',
    crisisDescription: crisis?.description || '',
    crisisType: crisis?.crisisType || '',
    crisisProgress: crisis ? `${crisis.currentContributions}/${crisis.requiredContributions}` : '',
    relationships: (() => {
      try {
        const rels = db.prepare('SELECT r.bondType, r.bondStrength, c.name as toName FROM relationships r LEFT JOIN characters c ON c.id = r.toCharacterId WHERE r.fromCharacterId = ?').all(characterId) as any[]
        return rels.map(r => `${r.toName}(${r.bondType},好感${r.bondStrength})`).join('、')
      } catch { return '' }
    })(),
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
    "SELECT actionText, truth, publicText, date FROM world_events WHERE roomId = ? ORDER BY createdAt DESC LIMIT 5"
  ).all(roomId) as any[]

  // Build rich last7Summary for action result (same quality as generate-options)
  const stories = db.prepare("SELECT privateCanonSummary FROM daily_stories WHERE roomId = ? ORDER BY date DESC LIMIT 3").all(roomId) as any[]
  let actLast7Summary = stories.map((s: any) => s.privateCanonSummary).join('\n')
  if (!actLast7Summary) actLast7Summary = '这是故事的第一天，一切刚刚开始。'
  if (recentEvents.length > 0) {
    actLast7Summary = `[最近发生的事件]\n${recentEvents.map((e: any) => `${e.actionText}：${e.publicText || e.truth}`).join('\n')}\n\n[剧情摘要]\n${actLast7Summary}`
  }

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
    last7Summary: actLast7Summary,
    worldState: JSON.stringify({ date: today }),
    characterGender: char?.gender,
    characterIdentity: char?.identity,
    characterBackground: char?.background,
    characterInventory: inventory,
    otherCharacters: otherChars.map(c => `${c.name}（${c.identity || '旅人'}，在${c.locationName || '某处'}）`),
    currentLocation: currentLocation?.name || '',
    locationItems: currentLocation ? (() => { try { return JSON.parse(currentLocation.items || '[]') } catch { return [] } })() : [],
    relationships: (() => {
      try {
        const rels = db.prepare('SELECT r.bondType, r.bondStrength, c.name as toName FROM relationships r LEFT JOIN characters c ON c.id = r.toCharacterId WHERE r.fromCharacterId = ?').all(characterId) as any[]
        return rels.map(r => `${r.toName}(${r.bondType},好感${r.bondStrength})`).join('、')
      } catch { return '' }
    })(),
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

  // Apply permanent consequences
  const permanentResult = applyPermanentConsequences(db, characterId, roomId, char?.locationId, allStatePatch)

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
        // Update relationship
        updateRelationship(db, roomId, characterId, patch.targetId, 3, 2)
      }
    }
  }

  // Handle betray_character statePatch
  for (const patch of allStatePatch) {
    if (patch.op === 'betray_character' && patch.targetId) {
      updateRelationship(db, roomId, characterId, patch.targetId, -20, -30)
      createTargetedObservation(db, roomId, patch.targetId, '',
        `${charName}背叛了你——${patch.text || '你感到了深深的失望'}`, today)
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

  // Check crisis contribution
  const crisisResult = checkCrisisContribution(db, roomId, characterId, optionTone, optionText || '行动')
  if (crisisResult.contributed) {
    createTargetedObservation(db, roomId, characterId, '', `你为化解危机「${crisisResult.crisisTitle}」做出了贡献！`, today)
  }

  // Check mystery clue discovery
  const clueResult = checkMysteryClueDiscovery(db, roomId, characterId, char?.locationId)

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

  // Auto-archive when actions exhausted
  const newActionCount = actionCount + 1
  let autoArchived = false
  let finalActionCount = newActionCount
  let finalMaxActions = effectiveMax
  let finalStatus = newStatus || charStatus

  if (newActionCount >= effectiveMax) {
    const archiveResult = performAutoArchive(db, characterId, roomId, char)
    autoArchived = true
    finalActionCount = archiveResult.actionCount
    finalMaxActions = archiveResult.maxActions
    finalStatus = archiveResult.currentStatus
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
      actionCount: finalActionCount,
      maxActions: finalMaxActions,
      currentStatus: finalStatus,
      createdObservationCount: result.statePatch.filter(p => p.op === 'add_observation').length,
      questCompleted: newlyCompleted.length > 0 ? newlyCompleted.map(q => q.title) : [],
      questRewards,
      autoArchived,
      crisisContributed: crisisResult.contributed,
      crisisResolved: crisisResult.crisisResolved,
      crisisTitle: crisisResult.crisisTitle,
      clueDiscovered: clueResult.discovered,
      clueText: clueResult.clueText,
      mysteryTitle: clueResult.mysteryTitle,
      mysteryProgress: clueResult.progress,
      permanentConsequences: permanentResult,
    }
  })
}))

// ============================================================
// ROUTE: Execute free-text action
// ============================================================
router.post('/free-act', asyncHandler(async (req: Request, res: Response) => {
  const { roomId, characterId, actionText } = req.body
  if (!roomId || !characterId || !actionText?.trim()) {
    res.status(400).json({ success: false, error: '缺少参数' })
    return
  }
  if (actionText.trim().length > 100) {
    res.status(400).json({ success: false, error: '行动描述不能超过100字' })
    return
  }

  const db = getDb()
  const today = new Date().toISOString().slice(0, 10)

  const char = db.prepare('SELECT * FROM characters WHERE id = ?').get(characterId) as any
  const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId) as any

  const actionCount = getDailyActionCount(db, characterId, char)
  const effectiveMax = getEffectiveMaxActions(char)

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

  const currentLocation = char ? db.prepare('SELECT * FROM locations WHERE id = ?').get(char.locationId) as any : null
  const otherChars = db.prepare(
    "SELECT c.id, c.name, c.identity, l.name as locationName FROM characters c LEFT JOIN locations l ON l.id = c.locationId WHERE c.roomId = ? AND c.id != ?"
  ).all(roomId, characterId) as any[]

  const quests = db.prepare('SELECT title, progress, targetCount, isCompleted FROM quests WHERE characterId = ? AND isCompleted = 0').all(characterId) as any[]
  const skills = db.prepare('SELECT name, level, xp FROM skills WHERE characterId = ?').all(characterId) as any[]

  // Step 1: Infer risk level, tone, and estimated time
  const inferred = await inferFreeAction({
    actionText: actionText.trim(),
    characterName: charName,
    characterIdentity: char?.identity || '',
    currentLocation: currentLocation?.name || '',
    characterInventory: inventory,
    otherCharacters: otherChars.map(c => `${c.name}（${c.identity || '旅人'}）`),
    currentEnergy: charStatus.energy,
    activeQuests: quests.map(q => `${q.title}(${q.progress}/${q.targetCount})`),
  })

  const riskLevel = inferred.riskLevel
  const optionTone = inferred.tone

  // Step 2: Invalidate option cache
  try { db.prepare('UPDATE option_cache SET used = 1 WHERE characterId = ? AND date = ?').run(characterId, today) } catch {}

  const lastEvent = db.prepare(
    "SELECT id FROM world_events WHERE roomId = ? ORDER BY createdAt DESC LIMIT 1"
  ).get(roomId) as any
  const causedByEventId = lastEvent?.id || null

  // Build rich last7Summary for free action (same quality as generate-options)
  const stories = db.prepare("SELECT privateCanonSummary FROM daily_stories WHERE roomId = ? ORDER BY date DESC LIMIT 3").all(roomId) as any[]
  const recentEvents = db.prepare(
    "SELECT actionText, truth, publicText, date FROM world_events WHERE roomId = ? ORDER BY createdAt DESC LIMIT 5"
  ).all(roomId) as any[]

  let last7Summary = stories.map((s: any) => s.privateCanonSummary).join('\n')
  if (!last7Summary) last7Summary = '这是故事的第一天，一切刚刚开始。'
  if (recentEvents.length > 0) {
    last7Summary = `[最近发生的事件]\n${recentEvents.map((e: any) => `${e.actionText}：${e.publicText || e.truth}`).join('\n')}\n\n[剧情摘要]\n${last7Summary}`
  }

  // Get private memories for context
  let privateMemories: string[] = []
  try { privateMemories = JSON.parse(char?.privateMemory || '[]') } catch {}

  // Step 3: Generate action result using free action prompt
  const result = await generateFreeActionResult({
    characterName: charName,
    personality: charPersonality,
    actionText: actionText.trim(),
    riskLevel,
    tone: optionTone,
    last7Summary,
    worldState: JSON.stringify({ date: today }),
    characterGender: char?.gender,
    characterIdentity: char?.identity,
    characterBackground: char?.background,
    characterInventory: inventory,
    otherCharacters: otherChars.map(c => `${c.name}（${c.identity || '旅人'}，在${c.locationName || '某处'}）`),
    currentLocation: currentLocation?.name || '',
    locationItems: currentLocation ? (() => { try { return JSON.parse(currentLocation.items || '[]') } catch { return [] } })() : [],
    relationships: (() => {
      try {
        const rels = db.prepare('SELECT r.bondType, r.bondStrength, c.name as toName FROM relationships r LEFT JOIN characters c ON c.id = r.toCharacterId WHERE r.fromCharacterId = ?').all(characterId) as any[]
        return rels.map(r => `${r.toName}(${r.bondType},好感${r.bondStrength})`).join('、')
      } catch { return '' }
    })(),
    recentMemories: privateMemories.slice(-5),
  })

  // Step 4: Apply all state changes (same as /act)
  db.prepare("UPDATE characters SET todayActionCount = todayActionCount + 1, updatedAt = datetime('now') WHERE id = ?").run(characterId)

  const newStatus = consumeEnergy(db, characterId, riskLevel)
  updateSkillXp(db, characterId, optionTone)

  const allStatePatch = result.statePatch || []
  const { added: inventoryAdded, removed: inventoryRemoved } = applyInventoryPatch(db, characterId, allStatePatch)
  const { picked: pickedItems, dropped: droppedItems } = applyLocationItemPatch(db, roomId, char?.locationId, allStatePatch)

  if (pickedItems.length > 0) {
    const curChar = db.prepare('SELECT inventory FROM characters WHERE id = ?').get(characterId) as any
    let inv: string[] = []
    try { inv = JSON.parse(curChar?.inventory || '[]') } catch {}
    inv.push(...pickedItems)
    db.prepare("UPDATE characters SET inventory = ? WHERE id = ?").run(JSON.stringify(inv), characterId)
    inventoryAdded.push(...pickedItems)
  }

  applyLocationStatePatch(db, char?.locationId, allStatePatch)

  // Apply permanent consequences (free-act)
  const freePermanentResult = applyPermanentConsequences(db, characterId, roomId, char?.locationId, allStatePatch)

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

  updatePrivateMemory(db, characterId, actionText.trim(), result.resultTextForActor)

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
        const curStatus = db.prepare('SELECT status FROM characters WHERE id = ?').get(characterId) as any
        let s: any = {}
        try { s = JSON.parse(curStatus?.status || '{}') } catch {}
        s.reputation = (s.reputation || 0) + 1
        db.prepare("UPDATE characters SET status = ? WHERE id = ?").run(JSON.stringify(s), characterId)
        // Update relationship (free-act)
        updateRelationship(db, roomId, characterId, patch.targetId, 3, 2)
      }
    }
  }

  // Handle betray_character statePatch (free-act)
  for (const patch of allStatePatch) {
    if (patch.op === 'betray_character' && patch.targetId) {
      updateRelationship(db, roomId, characterId, patch.targetId, -20, -30)
      createTargetedObservation(db, roomId, patch.targetId, '',
        `${charName}背叛了你——${patch.text || '你感到了深深的失望'}`, today)
    }
  }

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
      actionText.trim(), result.truth, result.resultTextForActor, result.visibility, today, JSON.stringify(allStatePatch),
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

  checkQuestProgress(db, roomId, characterId, allStatePatch)
  resolveKeyFacts(db, roomId, characterId, allStatePatch)

  // Check crisis contribution (free-act)
  const freeCrisisResult = checkCrisisContribution(db, roomId, characterId, optionTone, actionText.trim())
  if (freeCrisisResult.contributed) {
    createTargetedObservation(db, roomId, characterId, '', `你为化解危机「${freeCrisisResult.crisisTitle}」做出了贡献！`, today)
  }

  // Check mystery clue discovery (free-act)
  const freeClueResult = checkMysteryClueDiscovery(db, roomId, characterId, char?.locationId)

  for (const patch of allStatePatch) {
    if (patch.op === 'add_key_fact' && patch.text) {
      try {
        db.prepare(`INSERT INTO key_facts (id, roomId, date, fact, relatedCharacterIds, isResolved) VALUES (?, ?, ?, ?, ?, 0)`).run(
          'kf_' + uuid().slice(0, 8), roomId, today, patch.text, JSON.stringify([characterId])
        )
      } catch {}
    }
  }

  // Random event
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

      if (re.newLocationHint && re.impactLevel === 'major') {
        const newLocId = createOrGetLocation(db, roomId, re.newLocationHint, `${room?.setting || '未知世界'}中新出现的${re.newLocationHint}。`, 'outdoor')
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

  const updatedQuests = db.prepare('SELECT title, progress, targetCount, isCompleted, rewardItems FROM quests WHERE characterId = ? ORDER BY createdAt DESC LIMIT 5').all(characterId) as any[]
  const newlyCompleted = updatedQuests.filter(q => q.isCompleted)
  let questRewards: string[] = []
  for (const q of newlyCompleted) {
    try { questRewards.push(...JSON.parse(q.rewardItems || '[]')) } catch {}
  }

  // Auto-archive when actions exhausted
  const newActionCount = actionCount + 1
  let autoArchived = false
  let finalActionCount = newActionCount
  let finalMaxActions = effectiveMax
  let finalStatus = newStatus || charStatus

  if (newActionCount >= effectiveMax) {
    const archiveResult = performAutoArchive(db, characterId, roomId, char)
    autoArchived = true
    finalActionCount = archiveResult.actionCount
    finalMaxActions = archiveResult.maxActions
    finalStatus = archiveResult.currentStatus
  }

  res.json({
    success: true,
    data: {
      resultText: result.resultTextForActor,
      inferredRisk: riskLevel,
      inferredTone: optionTone,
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
      actionCount: finalActionCount,
      maxActions: finalMaxActions,
      currentStatus: finalStatus,
      createdObservationCount: result.statePatch.filter(p => p.op === 'add_observation').length,
      questCompleted: newlyCompleted.length > 0 ? newlyCompleted.map(q => q.title) : [],
      questRewards,
      autoArchived,
      crisisContributed: freeCrisisResult.contributed,
      crisisResolved: freeCrisisResult.crisisResolved,
      crisisTitle: freeCrisisResult.crisisTitle,
      clueDiscovered: freeClueResult.discovered,
      clueText: freeClueResult.clueText,
      mysteryTitle: freeClueResult.mysteryTitle,
      mysteryProgress: freeClueResult.progress,
      permanentConsequences: freePermanentResult,
    }
  })
}))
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
// ROUTE: What happened while you were away
// ============================================================
router.get('/catch-up/:characterId', (req: Request, res: Response) => {
  try {
    const db = getDb()
    const char = db.prepare('SELECT id, roomId, lastActionDate, name FROM characters WHERE id = ?').get(req.params.characterId) as any
    if (!char) return res.status(404).json({ success: false, error: '角色不存在' })

    const today = new Date().toISOString().slice(0, 10)
    const lastDate = char.lastActionDate || today

    // If acted today already, no catch-up needed
    if (lastDate === today) {
      return res.json({ success: true, data: { needed: false, summary: '', events: [], unreadObs: 0, unreadMsgs: 0 } })
    }

    // Gather events since last action
    const events = db.prepare(
      "SELECT we.actionText, we.publicText, we.eventSize, we.impactLevel, c.name as actorName, we.date FROM world_events we LEFT JOIN characters c ON c.id = we.actorCharacterId WHERE we.roomId = ? AND we.date > ? ORDER BY we.occurredAt ASC LIMIT 20"
    ).all(char.roomId, lastDate) as any[]

    // Unread observations
    const unreadObs = db.prepare("SELECT COUNT(*) as cnt FROM observations WHERE characterId = ? AND readAt IS NULL").get(char.id) as any

    // Unread messages
    const unreadMsgs = db.prepare("SELECT COUNT(*) as cnt FROM messages WHERE toCharacterId = ? AND readAt IS NULL").get(char.id) as any

    // Active crisis
    const crisis = db.prepare('SELECT title, description, deadline FROM crises WHERE roomId = ? AND isResolved = 0 AND isFailed = 0').get(char.roomId) as any

    // New clues found by others
    const newClues = db.prepare(
      "SELECT mc.clueText, mc.hintLocation, c.name as foundByName FROM mystery_clues mc LEFT JOIN characters c ON c.id = mc.foundByCharacterId LEFT JOIN world_mysteries wm ON wm.id = mc.mysteryId WHERE wm.roomId = ? AND wm.isRevealed = 0 AND mc.isFound = 1 AND mc.foundAt > ?"
    ).all(char.roomId, lastDate) as any[]

    // Build summary
    const daysAway = Math.max(1, Math.round((new Date(today).getTime() - new Date(lastDate).getTime()) / 86400000))
    const eventCount = events.length
    const notableEvents = events.filter(e => e.impactLevel === 'major' || e.impactLevel === 'notable')

    let summary = `你离开了${daysAway}天。`
    if (eventCount > 0) summary += `期间发生了${eventCount}件事。`
    if (notableEvents.length > 0) summary += `其中${notableEvents.length}件特别重要。`
    if (crisis) summary += `⚠ 危机「${crisis.title}」仍在持续。`
    if (newClues.length > 0) summary += `🔮 有人发现了${newClues.length}条新线索。`

    res.json({
      success: true,
      data: {
        needed: true,
        summary,
        events: events.map(e => ({
          text: e.publicText || e.actionText,
          actor: e.actorName,
          date: e.date,
          impact: e.impactLevel,
        })),
        notableEvents: notableEvents.map(e => ({
          text: e.publicText || e.actionText,
          actor: e.actorName,
          date: e.date,
        })),
        unreadObs: unreadObs?.cnt || 0,
        unreadMsgs: unreadMsgs?.cnt || 0,
        crisis: crisis ? { title: crisis.title, deadline: crisis.deadline } : null,
        newClues: newClues.map(c => ({ text: c.clueText, foundBy: c.foundByName, location: c.hintLocation })),
        daysAway,
      }
    })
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

  // Auto-archive when actions exhausted
  const newActionCount = actionCount + 1
  let autoArchived = false
  let finalActionCount = newActionCount
  let finalMaxActions = effectiveMax
  let finalStatus = status

  if (newActionCount >= effectiveMax) {
    const archiveResult = performAutoArchive(db, characterId, roomId, char)
    autoArchived = true
    finalActionCount = archiveResult.actionCount
    finalMaxActions = archiveResult.maxActions
    finalStatus = archiveResult.currentStatus
  }

  res.json({ success: true, data: {
    resultText: restText,
    dreamText,
    changedState: { inventoryAdded: [], inventoryRemoved: [], locationChanged: false, newLocationName: '', interactedCharName: '', pickedItems: [], droppedItems: [] },
    actionCount: finalActionCount,
    maxActions: finalMaxActions,
    currentStatus: finalStatus,
    autoArchived,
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
  const { fromCharacterId, toCharacterId, text, roomId, giftItem, replyToId, shareClueId } = req.body
  if (!fromCharacterId || !toCharacterId || !roomId) {
    res.status(400).json({ success: false, error: '缺少参数' })
    return
  }
  if (!text?.trim() && !giftItem && !shareClueId) {
    res.status(400).json({ success: false, error: '消息内容或赠送物品不能为空' })
    return
  }

  const db = getDb()
  const fromChar = db.prepare('SELECT name, inventory FROM characters WHERE id = ?').get(fromCharacterId) as any
  if (!fromChar) { res.status(404).json({ success: false, error: '发送角色不存在' }); return }

  // Handle clue sharing
  let sharedClueText = ''
  if (shareClueId) {
    const clue = db.prepare('SELECT * FROM mystery_clues WHERE id = ? AND isFound = 1').get(shareClueId) as any
    if (clue) {
      sharedClueText = `[线索分享] 关于「${clue.clueText}」（发现于${clue.hintLocation}）`
    }
  }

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
  const msgType = actualGiftItem ? 'gift' : shareClueId ? 'clue_share' : 'message'
  const fullText = [text?.trim(), sharedClueText].filter(Boolean).join('\n') || (actualGiftItem ? `赠送了「${actualGiftItem}」` : '')

  db.prepare(`INSERT INTO messages (id, roomId, fromCharacterId, fromCharacterName, toCharacterId, text, type, replyToId, giftItem) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    msgId, roomId, fromCharacterId, fromChar.name, toCharacterId, fullText, msgType, replyToId || '', actualGiftItem
  )

  const today = new Date().toISOString().slice(0, 10)
  let obsText = ''
  if (actualGiftItem) {
    obsText = `${fromChar.name}送给你一件礼物：「${actualGiftItem}」${text?.trim() ? '——"' + text.trim().slice(0, 30) + '"' : ''}`
  } else if (shareClueId) {
    obsText = `${fromChar.name}与你分享了一条关于世界之谜的线索！`
  } else {
    obsText = `${fromChar.name}给你留了一条信息："${fullText.slice(0, 50)}"`
  }
  db.prepare(`INSERT INTO observations (id, roomId, characterId, text, date) VALUES (?, ?, ?, ?, ?)`).run(
    'obs_' + uuid().slice(0, 8), roomId, toCharacterId, obsText, today
  )

  // When sharing a clue, boost relationship more
  const isGift = !!actualGiftItem
  const isClueShare = !!shareClueId
  updateRelationship(db, roomId, fromCharacterId, toCharacterId, isGift ? 8 : isClueShare ? 10 : 5, isGift ? 5 : isClueShare ? 8 : 3)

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
  const effectiveMax = getEffectiveMaxActions(char)
  if (actionCnt < effectiveMax) {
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
// ROUTE: Archive — legacy endpoint, now uses auto-archive logic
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

  // Use shared auto-archive function
  const archiveResult = performAutoArchive(db, characterId, roomId, char)

  // Build narrative summary for response
  const myEvents = db.prepare(
    "SELECT actionText, truth, publicText, eventSize, impactLevel FROM world_events WHERE actorCharacterId = ? AND date = ? ORDER BY occurredAt ASC"
  ).all(characterId, today) as any[]

  const roomEvents = db.prepare(
    "SELECT actionText, truth, publicText, eventSize, impactLevel FROM world_events WHERE roomId = ? AND date = ? AND actorCharacterId != ? ORDER BY occurredAt ASC"
  ).all(roomId, today, characterId) as any[]

  const otherChars = db.prepare(
    "SELECT c.id, c.name, c.identity, c.status, l.name as locationName FROM characters c LEFT JOIN locations l ON l.id = c.locationId WHERE c.roomId = ? AND c.id != ?"
  ).all(roomId, characterId) as any[]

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
    myEventCount: archiveResult.archivedEventCount,
    worldEventCount: roomEvents.filter(e => e.impactLevel !== 'none').length,
    actionCount: archiveResult.actionCount,
    maxActions: archiveResult.maxActions,
    currentStatus: archiveResult.currentStatus,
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

// ============================================================
// ROUTE: World Mystery — get active mystery for a room
// ============================================================
router.get('/mystery/:roomId', (req: Request, res: Response) => {
  try {
    const db = getDb()
    const mystery = db.prepare(
      'SELECT id, title, description, totalClues, foundClueCount, isRevealed, rewardItems FROM world_mysteries WHERE roomId = ? AND isRevealed = 0 ORDER BY createdAt DESC LIMIT 1'
    ).get(req.params.roomId) as any

    if (!mystery) {
      res.json({ success: true, data: null })
      return
    }

    const clues = db.prepare(
      'SELECT id, clueText, hintLocation, requiredSkill, isFound, foundByCharacterId FROM mystery_clues WHERE mysteryId = ? ORDER BY createdAt'
    ).all(mystery.id) as any[]

    res.json({ success: true, data: {
      ...mystery,
      rewardItems: (() => { try { return JSON.parse(mystery.rewardItems || '[]') } catch { return [] } })(),
      clues: clues.map(c => ({
        ...c,
        found: !!c.isFound,
        foundByName: c.foundByCharacterId ? (() => { const ch = db.prepare('SELECT name FROM characters WHERE id = ?').get(c.foundByCharacterId) as any; return ch?.name || '' })() : '',
      })),
    } })
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message })
  }
})

// ============================================================
// ROUTE: World Mystery — generate mystery for a room
// ============================================================
router.post('/mystery/generate', asyncHandler(async (req: Request, res: Response) => {
  const { roomId } = req.body
  if (!roomId) { res.status(400).json({ success: false, error: '缺少参数' }); return }

  const db = getDb()
  // Check if there's already an active mystery
  const existing = db.prepare('SELECT id FROM world_mysteries WHERE roomId = ? AND isRevealed = 0').get(roomId) as any
  if (existing) { res.json({ success: true, data: { message: '已有未解之谜' } }); return }

  const room = db.prepare('SELECT setting, style FROM rooms WHERE id = ?').get(roomId) as any
  const characters = db.prepare('SELECT name FROM characters WHERE roomId = ?').all(roomId) as any[]

  const mysteryData = await generateMystery({
    worldSetting: room?.setting || '未知世界',
    worldStyle: room?.style || '未知',
    characterNames: characters.map(c => c.name),
  })

  if (!mysteryData) { res.status(500).json({ success: false, error: '谜题生成失败' }); return }

  const mysteryId = 'mys_' + uuid().slice(0, 8)
  db.prepare(`INSERT INTO world_mysteries (id, roomId, title, description, secret, totalClues, rewardItems) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
    mysteryId, roomId, mysteryData.title, mysteryData.description, mysteryData.secret, mysteryData.totalClues, JSON.stringify(mysteryData.rewardItems)
  )

  // Ensure locations exist for clue hints
  for (const clue of mysteryData.clues) {
    let locId = ''
    const existingLoc = db.prepare('SELECT id FROM locations WHERE roomId = ? AND name = ?').get(roomId, clue.hintLocation) as any
    if (existingLoc) {
      locId = existingLoc.id
    } else {
      locId = createOrGetLocation(db, roomId, clue.hintLocation, `${room?.setting || '未知'}的${clue.hintLocation}`, 'indoor')
    }
    const clueId = 'clu_' + uuid().slice(0, 8)
    db.prepare(`INSERT INTO mystery_clues (id, mysteryId, roomId, clueText, hintLocation, requiredSkill) VALUES (?, ?, ?, ?, ?, ?)`).run(
      clueId, mysteryId, roomId, clue.clueText, clue.hintLocation, clue.requiredSkill
    )
  }

  // Notify all characters
  const today = new Date().toISOString().slice(0, 10)
  const allChars = db.prepare("SELECT id FROM characters WHERE roomId = ?").all(roomId) as any[]
  for (const c of allChars) {
    db.prepare(`INSERT INTO observations (id, roomId, characterId, text, date) VALUES (?, ?, ?, ?, ?)`).run(
      'obs_' + uuid().slice(0, 8), roomId, c.id,
      `🔮 世界之谜浮现：「${mysteryData.title}」——${mysteryData.description.slice(0, 40)}……`, today
    )
  }

  res.json({ success: true, data: { id: mysteryId, title: mysteryData.title, clueCount: mysteryData.clues.length } })
}))

// ============================================================
// ROUTE: World Mystery — attempt to solve
// ============================================================
router.post('/mystery/attempt-solve', asyncHandler(async (req: Request, res: Response) => {
  const { roomId, characterId, answer } = req.body
  if (!roomId || !characterId || !answer?.trim()) {
    res.status(400).json({ success: false, error: '缺少参数' })
    return
  }

  const db = getDb()
  const mystery = db.prepare('SELECT * FROM world_mysteries WHERE roomId = ? AND isRevealed = 0 ORDER BY createdAt DESC LIMIT 1').get(roomId) as any
  if (!mystery) { res.status(404).json({ success: false, error: '没有未解之谜' }); return }

  // Check if all clues found
  const foundCount = db.prepare('SELECT COUNT(*) as cnt FROM mystery_clues WHERE mysteryId = ? AND isFound = 1').get(mystery.id) as any
  if (foundCount.cnt < mystery.totalClues) {
    res.json({ success: true, data: { solved: false, message: `还有线索未发现（${foundCount.cnt}/${mystery.totalClues}）` } })
    return
  }

  // Fuzzy match the answer against the secret
  const secretLower = mystery.secret.toLowerCase().replace(/[，。、！？：；""''（）\s]/g, '')
  const answerLower = answer.trim().toLowerCase().replace(/[，。、！？：；""''（）\s]/g, '')
  const isCorrect = secretLower.includes(answerLower) || answerLower.includes(secretLower) ||
    (answerLower.length >= 4 && secretLower.length >= 4 && levenshtein(answerLower, secretLower) <= Math.max(2, Math.floor(secretLower.length * 0.3)))

  if (isCorrect) {
    const today = new Date().toISOString().slice(0, 10)
    db.prepare("UPDATE world_mysteries SET isRevealed = 1, revealedAt = datetime('now') WHERE id = ?").run(mystery.id)

    // Give rewards to all characters in room
    let rewardItems: string[] = []
    try { rewardItems = JSON.parse(mystery.rewardItems || '[]') } catch {}

    const allChars = db.prepare("SELECT id, name, inventory FROM characters WHERE roomId = ?").all(roomId) as any[]
    for (const c of allChars) {
      if (rewardItems.length > 0) {
        let inv: string[] = []
        try { inv = JSON.parse(c.inventory || '[]') } catch {}
        inv.push(...rewardItems)
        db.prepare("UPDATE characters SET inventory = ? WHERE id = ?").run(JSON.stringify(inv), c.id)
      }
      // Reputation boost
      const curStatus = db.prepare('SELECT status FROM characters WHERE id = ?').get(c.id) as any
      let s: any = {}
      try { s = JSON.parse(curStatus?.status || '{}') } catch {}
      s.reputation = (s.reputation || 0) + 10
      db.prepare("UPDATE characters SET status = ? WHERE id = ?").run(JSON.stringify(s), c.id)

      db.prepare(`INSERT INTO observations (id, roomId, characterId, text, date) VALUES (?, ?, ?, ?, ?)`).run(
        'obs_' + uuid().slice(0, 8), roomId, c.id,
        `🌟 世界之谜「${mystery.title}」已被解开！真相是——${mystery.secret}${rewardItems.length > 0 ? '。获得奖励：' + rewardItems.join('、') : ''}`, today
      )
    }

    // Auto-generate a new mystery to keep the game going
    try {
      const room = db.prepare('SELECT setting, style FROM rooms WHERE id = ?').get(roomId) as any
      const newMysteryData = await generateMystery({
        worldSetting: room?.setting || '未知世界',
        worldStyle: room?.style || '未知',
        characterNames: allChars.map(c => c.name),
      })
      if (newMysteryData) {
        const newMysteryId = 'mys_' + uuid().slice(0, 8)
        db.prepare(`INSERT INTO world_mysteries (id, roomId, title, description, secret, totalClues, rewardItems) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
          newMysteryId, roomId, newMysteryData.title, newMysteryData.description, newMysteryData.secret, newMysteryData.totalClues, JSON.stringify(newMysteryData.rewardItems)
        )
        for (const clue of newMysteryData.clues) {
          const clueId = 'clu_' + uuid().slice(0, 8)
          db.prepare(`INSERT INTO mystery_clues (id, mysteryId, roomId, clueText, hintLocation, requiredSkill) VALUES (?, ?, ?, ?, ?, ?)`).run(
            clueId, newMysteryId, roomId, clue.clueText, clue.hintLocation, clue.requiredSkill
          )
        }
        // Notify about new mystery
        for (const c of allChars) {
          db.prepare(`INSERT INTO observations (id, roomId, characterId, text, date) VALUES (?, ?, ?, ?, ?)`).run(
            'obs_' + uuid().slice(0, 8), roomId, c.id,
            `🔮 新的世界之谜浮现：「${newMysteryData.title}」——${newMysteryData.description.slice(0, 40)}……`, today
          )
        }
      }
    } catch (err) {
      console.error('[game] Auto-generate new mystery failed:', err)
    }

    res.json({ success: true, data: { solved: true, secret: mystery.secret, rewardItems } })
  } else {
    res.json({ success: true, data: { solved: false, message: '这个答案似乎不对……再想想？' } })
  }
}))

// Simple Levenshtein distance helper
function levenshtein(a: string, b: string): number {
  const m = a.length, n = b.length
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0))
  for (let i = 0; i <= m; i++) dp[i][0] = i
  for (let j = 0; j <= n; j++) dp[0][j] = j
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i][j] = a[i-1] === b[j-1] ? dp[i-1][j-1] : 1 + Math.min(dp[i-1][j-1], dp[i-1][j], dp[i][j-1])
    }
  }
  return dp[m][n]
}

// ============================================================
// ROUTE: Crisis — get active crisis for a room
// ============================================================
router.get('/crisis/:roomId', (req: Request, res: Response) => {
  try {
    const db = getDb()
    const crisis = db.prepare(
      'SELECT * FROM crises WHERE roomId = ? AND isResolved = 0 AND isFailed = 0 ORDER BY createdAt DESC LIMIT 1'
    ).get(req.params.roomId) as any

    if (!crisis) { res.json({ success: true, data: null }); return }

    const contributions = db.prepare(
      'SELECT cc.*, c.name as characterName FROM crisis_contributions cc LEFT JOIN characters c ON c.id = cc.characterId WHERE cc.crisisId = ? ORDER BY cc.createdAt DESC LIMIT 10'
    ).all(crisis.id) as any[]

    res.json({ success: true, data: {
      ...crisis,
      successReward: (() => { try { return JSON.parse(crisis.successReward || '[]') } catch { return [] } })(),
      contributions: contributions.map(c => ({ characterName: c.characterName, actionText: c.actionText, contributionValue: c.contributionValue, skillUsed: c.skillUsed })),
    } })
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message })
  }
})

// ============================================================
// ROUTE: Crisis — generate crisis for a room
// ============================================================
router.post('/crisis/generate', asyncHandler(async (req: Request, res: Response) => {
  const { roomId } = req.body
  if (!roomId) { res.status(400).json({ success: false, error: '缺少参数' }); return }

  const db = getDb()
  const existing = db.prepare('SELECT id, title FROM crises WHERE roomId = ? AND isResolved = 0 AND isFailed = 0').get(roomId) as any
  if (existing) { res.json({ success: true, data: { message: '已有活跃危机', id: existing.id } }); return }

  const room = db.prepare('SELECT setting, style FROM rooms WHERE id = ?').get(roomId) as any
  const characters = db.prepare('SELECT name FROM characters WHERE roomId = ?').all(roomId) as any[]
  const today = new Date().toISOString().slice(0, 10)
  const recentEvents = db.prepare("SELECT actionText FROM world_events WHERE roomId = ? AND date = ? ORDER BY createdAt DESC LIMIT 5").all(roomId, today) as any[]

  const crisisData = await generateCrisisForRoom({
    worldSetting: room?.setting || '未知世界',
    worldStyle: room?.style || '未知',
    recentEvents: recentEvents.map(e => e.actionText).join('；') || '暂无',
    characterCount: characters.length || 1,
  })

  if (!crisisData) { res.status(500).json({ success: false, error: '危机生成失败' }); return }

  const crisisId = 'crs_' + uuid().slice(0, 8)
  const deadline = new Date()
  deadline.setDate(deadline.getDate() + crisisData.deadlineDays)
  const deadlineStr = deadline.toISOString().slice(0, 10)

  db.prepare(`INSERT INTO crises (id, roomId, title, description, crisisType, severity, requiredContributions, deadline, failureEffect, successReward) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    crisisId, roomId, crisisData.title, crisisData.description, crisisData.crisisType,
    crisisData.severity, crisisData.requiredContributions, deadlineStr,
    crisisData.failureEffect, JSON.stringify(crisisData.successReward)
  )

  // Notify all characters
  for (const c of characters) {
    db.prepare(`INSERT INTO observations (id, roomId, characterId, text, date) VALUES (?, ?, ?, ?, ?)`).run(
      'obs_' + uuid().slice(0, 8), roomId, c.id,
      `⚠ 危机降临：「${crisisData.title}」——${crisisData.description.slice(0, 50)}……限期${crisisData.deadlineDays}天！`, today
    )
  }

  // Also update room's crisisEvent field for backward compat
  db.prepare("UPDATE rooms SET crisisEvent = ?, crisisDeadline = ? WHERE id = ?").run(
    crisisData.title, deadlineStr, roomId
  )

  res.json({ success: true, data: { id: crisisId, title: crisisData.title, deadline: deadlineStr } })
}))

// ============================================================
// ROUTE: Relationships — get all relationships for a character
// ============================================================
router.get('/relationships/:characterId', (req: Request, res: Response) => {
  try {
    const db = getDb()
    const relationships = db.prepare(
      `SELECT r.*, c.name as toCharacterName, c.identity as toCharacterIdentity
       FROM relationships r
       LEFT JOIN characters c ON c.id = r.toCharacterId
       WHERE r.fromCharacterId = ?
       ORDER BY r.updatedAt DESC`
    ).all(req.params.characterId) as any[]

    const parsed = relationships.map(r => ({
      ...r,
      sharedSecrets: (() => { try { return JSON.parse(r.sharedSecrets || '[]') } catch { return [] } })(),
    }))

    res.json({ success: true, data: parsed })
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message })
  }
})

export default router
