import cron from 'node-cron';
import { getDb } from '../db/index.js';
import { generateDailySummary, generateCrisisForRoom } from './ai.js';

async function runForAllRooms(label: string, period: 'noon' | 'night'): Promise<void> {
  console.log(`[cron] ${label}`)
  const db = getDb()
  const rooms = db.prepare('SELECT id, setting, style FROM rooms').all() as any[]

  for (const room of rooms) {
    try {
      const result = await generateDailySummary(room.id, period)
      if (result?.message === 'already generated') continue
      console.log(`[cron] 房间 ${room.id} 归档完成 (${result?.events || 0}事件)`)

      // 30% chance to generate a crisis if no active one exists
      if (Math.random() < 0.3) {
        const existingCrisis = db.prepare('SELECT id FROM crises WHERE roomId = ? AND isResolved = 0 AND isFailed = 0').get(room.id) as any
        if (!existingCrisis) {
          const characters = db.prepare('SELECT name FROM characters WHERE roomId = ?').all(room.id) as any[]
          if (characters.length > 0) {
            try {
              const crisisData = await generateCrisisForRoom({
                worldSetting: room.setting || '未知世界',
                worldStyle: room.style || '未知',
                recentEvents: '每日归档',
                characterCount: characters.length,
              })
              if (crisisData) {
                const { v4: uuid } = await import('uuid')
                const crisisId = 'crs_' + uuid().slice(0, 8)
                const deadline = new Date()
                deadline.setDate(deadline.getDate() + crisisData.deadlineDays)
                const deadlineStr = deadline.toISOString().slice(0, 10)

                db.prepare(`INSERT INTO crises (id, roomId, title, description, crisisType, severity, requiredContributions, deadline, failureEffect, successReward) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
                  crisisId, room.id, crisisData.title, crisisData.description, crisisData.crisisType,
                  crisisData.severity, crisisData.requiredContributions, deadlineStr,
                  crisisData.failureEffect, JSON.stringify(crisisData.successReward)
                )

                // Notify all characters
                const today = new Date().toISOString().slice(0, 10)
                for (const c of characters) {
                  db.prepare(`INSERT INTO observations (id, roomId, characterId, text, date) VALUES (?, ?, ?, ?, ?)`).run(
                    'obs_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), room.id, c.id,
                    `⚠ 危机降临：「${crisisData.title}」——${crisisData.description.slice(0, 50)}……限期${crisisData.deadlineDays}天！`, today
                  )
                }

                db.prepare("UPDATE rooms SET crisisEvent = ?, crisisDeadline = ? WHERE id = ?").run(
                  crisisData.title, deadlineStr, room.id
                )

                console.log(`[cron] 为房间 ${room.id} 生成了危机「${crisisData.title}」`)
              }
            } catch (err: any) {
              console.error(`[cron] 房间 ${room.id} 危机生成失败:`, err.message)
            }
          }
        }
      }
    } catch (err: any) {
      console.error(`[cron] 房间 ${room.id} 归档失败:`, err.message)
    }
  }
  console.log(`[cron] ${label} 完成`)
}

// Check for expired crises and generate new ones
async function checkCrises(): Promise<void> {
  const db = getDb()
  const today = new Date().toISOString().slice(0, 10)

  // Find expired unresolved crises
  const expired = db.prepare(
    "SELECT * FROM crises WHERE isResolved = 0 AND isFailed = 0 AND deadline < ?"
  ).all(today) as any[]

  for (const crisis of expired) {
    db.prepare("UPDATE crises SET isFailed = 1 WHERE id = ?").run(crisis.id)

    // Apply failure effects to all characters in room
    const chars = db.prepare("SELECT id, status FROM characters WHERE roomId = ?").all(crisis.roomId) as any[]
    for (const c of chars) {
      let s: any = {}
      try { s = JSON.parse(c.status || '{}') } catch {}
      // Energy penalty
      if (s.energy === 'full') s.energy = 'drained'
      else if (s.energy === 'drained') s.energy = 'tired'
      else if (s.energy === 'tired') s.energy = 'exhausted'
      // Reputation penalty
      s.reputation = Math.max(0, (s.reputation || 0) - 5)
      db.prepare("UPDATE characters SET status = ? WHERE id = ?").run(JSON.stringify(s), c.id)

      db.prepare(`INSERT INTO observations (id, roomId, characterId, text, date) VALUES (?, ?, ?, ?, ?)`).run(
        'obs_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), crisis.roomId, c.id,
        `✗ 危机「${crisis.title}」未能及时化解！${crisis.failureEffect}`, today
      )
    }

    // Clear room crisis field
    db.prepare("UPDATE rooms SET crisisEvent = '', crisisDeadline = '' WHERE id = ?").run(crisis.roomId)
    console.log(`[cron] 危机「${crisis.title}」已过期，标记为失败`)
  }
}

// Generate mystery for rooms that don't have one
async function ensureMysteries(): Promise<void> {
  const db = getDb()
  const rooms = db.prepare('SELECT id, setting, style FROM rooms').all() as any[]

  for (const room of rooms) {
    const existing = db.prepare('SELECT id FROM world_mysteries WHERE roomId = ? AND isRevealed = 0').get(room.id) as any
    if (!existing) {
      try {
        // Trigger mystery generation via internal call
        const characters = db.prepare('SELECT name FROM characters WHERE roomId = ?').all(room.id) as any[]
        if (characters.length > 0) {
          // Only generate mystery if there are characters in the room
          const { generateMystery } = await import('./ai.js')
          const mysteryData = await generateMystery({
            worldSetting: room.setting || '未知世界',
            worldStyle: room.style || '未知',
            characterNames: characters.map(c => c.name),
          })
          if (mysteryData) {
            const { v4: uuid } = await import('uuid')
            const mysteryId = 'mys_' + uuid().slice(0, 8)
            db.prepare(`INSERT INTO world_mysteries (id, roomId, title, description, secret, totalClues, rewardItems) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
              mysteryId, room.id, mysteryData.title, mysteryData.description, mysteryData.secret, mysteryData.totalClues, JSON.stringify(mysteryData.rewardItems)
            )
            for (const clue of mysteryData.clues) {
              const clueId = 'clu_' + uuid().slice(0, 8)
              db.prepare(`INSERT INTO mystery_clues (id, mysteryId, roomId, clueText, hintLocation, requiredSkill) VALUES (?, ?, ?, ?, ?, ?)`).run(
                clueId, mysteryId, room.id, clue.clueText, clue.hintLocation, clue.requiredSkill
              )
            }
            console.log(`[cron] 为房间 ${room.id} 生成了世界之谜「${mysteryData.title}」`)
          }
        }
      } catch (err: any) {
        console.error(`[cron] 房间 ${room.id} 谜题生成失败:`, err.message)
      }
    }
  }
}

export function startCronJobs(): void {
  // 中午12:00 — 午间归档（记录上午发生的事）
  cron.schedule('0 12 * * *', async () => {
    await runForAllRooms('午间归档 (12:00)', 'noon')
    await checkCrises()
  })

  // 晚上22:00 — 夜间归档（记录全天事件）
  cron.schedule('0 22 * * *', async () => {
    await runForAllRooms('夜间归档 (22:00)', 'night')
    await checkCrises()
  })

  // Every 6 hours — check crises and ensure mysteries
  cron.schedule('0 */6 * * *', async () => {
    await checkCrises()
    await ensureMysteries()
  })

  console.log('[cron] 自动归档定时任务已启动: 每天 12:00, 22:00; 危机检查: 每6小时')
}
