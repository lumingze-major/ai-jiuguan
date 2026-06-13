import { Router, Request, Response } from 'express'
import { v4 as uuid } from 'uuid'
import { getDb } from '../db/index.js'
import { generateRoomSuggestions } from '../services/ai.js'

const router = Router()

function generateJoinCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let code = ''
  for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)]
  return code
}

router.get('/my', (req: Request, res: Response) => {
  try {
    const userId = (req.query.userId as string) || ''
    const type = (req.query.type as string) || 'all'
    const db = getDb()

    let rooms: any[]
    if (type === 'created') {
      rooms = db.prepare(`
        SELECT r.*, (SELECT COUNT(*) FROM characters c WHERE c.roomId = r.id) as playerCount
        FROM rooms r WHERE r.creatorUserId = ? ORDER BY r.createdAt DESC
      `).all(userId)
    } else if (type === 'joined') {
      rooms = db.prepare(`
        SELECT DISTINCT r.*, (SELECT COUNT(*) FROM characters c WHERE c.roomId = r.id) as playerCount
        FROM rooms r
        INNER JOIN characters c ON c.roomId = r.id
        WHERE c.userId = ? AND r.creatorUserId != ?
        ORDER BY r.createdAt DESC
      `).all(userId, userId)
    } else {
      rooms = db.prepare(`
        SELECT r.*, (SELECT COUNT(*) FROM characters c WHERE c.roomId = r.id) as playerCount
        FROM rooms r
        WHERE r.creatorUserId = ?
        UNION
        SELECT DISTINCT r.*, (SELECT COUNT(*) FROM characters c WHERE c.roomId = r.id) as playerCount
        FROM rooms r
        INNER JOIN characters c ON c.roomId = r.id
        WHERE c.userId = ? AND r.creatorUserId != ?
        ORDER BY createdAt DESC
      `).all(userId, userId, userId)
    }
    res.json({ success: true, data: rooms })
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message })
  }
})

router.get('/:roomId', (req: Request, res: Response) => {
  try {
    const db = getDb()
    const room = db.prepare(`
      SELECT r.*, (SELECT COUNT(*) FROM characters c WHERE c.roomId = r.id) as playerCount
      FROM rooms r WHERE r.id = ?
    `).get(req.params.roomId)
    if (!room) return res.status(404).json({ success: false, error: '房间不存在' })
    res.json({ success: true, data: room })
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message })
  }
})

router.post('/generate-suggestions', async (req: Request, res: Response) => {
  try {
    const { name } = req.body
    if (!name?.trim()) return res.status(400).json({ success: false, error: '房间名不能为空' })
    const suggestions = await generateRoomSuggestions(name.trim())
    res.json({ success: true, data: suggestions })
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message })
  }
})

router.post('/', (req: Request, res: Response) => {
  try {
    const { name, setting, style, maxPlayers, timezone, userId } = req.body
    if (!name?.trim()) return res.status(400).json({ success: false, error: '房间名不能为空' })

    const db = getDb()
    const id = 'room_' + uuid().slice(0, 8)
    const today = new Date().toISOString().slice(0, 10)
    let joinCode = generateJoinCode()
    // Ensure unique join code
    while (db.prepare('SELECT id FROM rooms WHERE joinCode = ?').get(joinCode)) {
      joinCode = generateJoinCode()
    }

    db.prepare(`INSERT INTO rooms (id, name, setting, style, timezone, currentDate, maxPlayers, creatorUserId, joinCode)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, name.trim(), setting || '', style || '', timezone || 'Asia/Shanghai', today, maxPlayers || 8, userId || '', joinCode)

    const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(id)
    res.json({ success: true, data: room })
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message })
  }
})

router.post('/join-by-code', (req: Request, res: Response) => {
  try {
    const { joinCode, userId } = req.body
    if (!joinCode?.trim()) return res.status(400).json({ success: false, error: '请输入加入码' })

    const db = getDb()
    const room = db.prepare('SELECT * FROM rooms WHERE joinCode = ?').get(joinCode.toUpperCase().trim()) as any
    if (!room) return res.status(404).json({ success: false, error: '加入码无效，房间不存在' })

    // Check if already has a character
    const existing = userId ? db.prepare('SELECT id FROM characters WHERE roomId = ? AND userId = ?').get(room.id, userId) : null

    res.json({
      success: true,
      data: {
        roomId: room.id,
        roomName: room.name,
        roomSetting: room.setting,
        roomStyle: room.style,
        playerCount: (db.prepare('SELECT COUNT(*) as count FROM characters WHERE roomId = ?').get(room.id) as any)?.count || 0,
        maxPlayers: room.maxPlayers,
        existingCharacterId: (existing as any)?.id || null
      }
    })
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message })
  }
})

export default router
