import { Router, Request, Response } from 'express'
import { v4 as uuid } from 'uuid'
import { getDb } from '../db/index.js'
import { generateCharacterSuggestions } from '../services/ai.js'

const router = Router()

function parseChar(c: any) {
  if (!c) return c
  return {
    ...c,
    gender: c.gender || '未知',
    identity: c.identity || '',
    personality: typeof c.personality === 'string' ? JSON.parse(c.personality || '[]') : (c.personality || []),
    secrets: typeof c.secrets === 'string' ? JSON.parse(c.secrets || '[]') : (c.secrets || []),
    inventory: typeof c.inventory === 'string' ? JSON.parse(c.inventory || '[]') : (c.inventory || []),
    status: typeof c.status === 'string' ? JSON.parse(c.status || '{}') : (c.status || {}),
    privateMemory: typeof c.privateMemory === 'string' ? JSON.parse(c.privateMemory || '[]') : (c.privateMemory || []),
  }
}

router.post('/generate-suggestions', async (req: Request, res: Response) => {
  try {
    const { name, gender, personality, identity, roomId } = req.body
    if (!name?.trim() || !gender) return res.status(400).json({ success: false, error: '缺少角色名或性别' })

    const db = getDb()
    const room = db.prepare('SELECT setting, style FROM rooms WHERE id = ?').get(roomId) as any

    const suggestions = await generateCharacterSuggestions({
      name: name.trim(),
      gender,
      personality: Array.isArray(personality) ? personality.join('、') : personality || '未知',
      identity: identity || '',
      worldSetting: room?.setting || '一个神秘的幻想世界',
      worldStyle: room?.style || '未知',
    })
    res.json({ success: true, data: suggestions })
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message })
  }
})

router.post('/', (req: Request, res: Response) => {
  try {
    const { roomId, name, gender, identity, personality, background, goal, age, appearance, secrets, userId } = req.body
    if (!roomId || !name?.trim()) return res.status(400).json({ success: false, error: '参数不完整' })

    const db = getDb()
    const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId)
    if (!room) return res.status(404).json({ success: false, error: '房间不存在' })

    const charId = 'char_' + uuid().slice(0, 8)

    const roomData = db.prepare('SELECT setting, style FROM rooms WHERE id = ?').get(roomId) as any
    const roomSetting = roomData?.setting || '一家边陲小镇的旧旅店'

    // P0-1: Check if room already has locations (from previous character creation)
    let locId: string
    const existingLocs = db.prepare('SELECT id FROM locations WHERE roomId = ? ORDER BY createdAt LIMIT 1').get(roomId) as any

    if (existingLocs) {
      // Room already has locations - use the first one as spawn point
      locId = existingLocs.id
    } else {
      // First character in room - create initial locations
      locId = 'loc_' + uuid().slice(0, 8)
      const defaultLocDesc = `${roomSetting}——你抵达的第一个地点，一切故事的起点。`

      db.prepare(`INSERT INTO locations (id, roomId, name, description, locationType) VALUES (?, ?, ?, ?, ?)`).run(locId, roomId, '起点', defaultLocDesc, 'indoor')

      // Create additional locations for exploration
      const loc2Id = 'loc_' + uuid().slice(0, 8)
      const loc2Name = ['集市', '街道', '花园', '码头', '营地'][Math.floor(Math.random() * 5)]
      const loc2Desc = `${roomSetting}的${loc2Name}，人来人往，各怀心事。`
      db.prepare(`INSERT INTO locations (id, roomId, name, description, locationType, connectedLocationIds) VALUES (?, ?, ?, ?, ?, ?)`).run(
        loc2Id, roomId, loc2Name, loc2Desc, 'outdoor', JSON.stringify([locId])
      )

      const loc3Id = 'loc_' + uuid().slice(0, 8)
      const loc3Name = ['暗巷', '阁楼', '地下室', '密道', '围墙角落'][Math.floor(Math.random() * 5)]
      const loc3Desc = `一条不为人知的${loc3Name}，似乎隐藏着什么秘密。`
      db.prepare(`INSERT INTO locations (id, roomId, name, description, locationType, connectedLocationIds) VALUES (?, ?, ?, ?, ?, ?)`).run(
        loc3Id, roomId, loc3Name, loc3Desc, 'indoor', JSON.stringify([locId])
      )

      // Update starting location with connections
      db.prepare("UPDATE locations SET connectedLocationIds = ? WHERE id = ?").run(JSON.stringify([loc2Id, loc3Id]), locId)
    }

    // P0-2: Initial items (from AI suggestion or default)
    const charInventory = Array.isArray((req.body as any).initialItems) ? (req.body as any).initialItems : ['一壶清水', '干粮袋']

    db.prepare(`INSERT INTO characters (id, roomId, userId, name, gender, identity, age, appearance, personality, background, goal, secrets, inventory, locationId, homeLocationId)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      charId, roomId, userId || '', name.trim(),
      gender || '未知', identity || '',
      age || null, appearance || null,
      JSON.stringify(personality || ['谨慎', '好奇']),
      background || '来历不明的旅人。',
      goal || '寻找某个答案。',
      JSON.stringify(secrets || []),
      JSON.stringify(charInventory),
      locId, locId
    )

    const character = parseChar(db.prepare('SELECT * FROM characters WHERE id = ?').get(charId))
    res.json({ success: true, data: character })
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message })
  }
})

router.get('/my', (req: Request, res: Response) => {
  try {
    const userId = (req.query.userId as string) || ''
    const db = getDb()
    const characters = db.prepare(`
      SELECT c.*, l.name as locationName FROM characters c
      LEFT JOIN locations l ON l.id = c.locationId
      WHERE c.userId = ?
      ORDER BY c.updatedAt DESC
    `).all(userId)
    res.json({ success: true, data: characters.map(parseChar) })
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message })
  }
})

export default router
