import { Router, Request, Response } from 'express'
import { getDb } from '../db/index.js'

const router = Router()

router.get('/', (req: Request, res: Response) => {
  try {
    const db = getDb()
    const roomId = req.query.roomId as string

    let stories: any[]
    if (roomId) {
      stories = db.prepare('SELECT * FROM daily_stories WHERE roomId = ? ORDER BY date DESC, period DESC LIMIT 50').all(roomId)
    } else {
      stories = db.prepare('SELECT * FROM daily_stories ORDER BY date DESC, period DESC LIMIT 50').all()
    }

    const parsed = (stories as any[]).map(s => {
      const room = roomId ? null : db.prepare('SELECT name, setting FROM rooms WHERE id = ?').get(s.roomId) as any
      return {
        ...s,
        keyFacts: JSON.parse(s.keyFacts || '[]'),
        unresolvedThreads: JSON.parse(s.unresolvedThreads || '[]'),
        roomName: room?.name || undefined,
        roomSetting: room?.setting || undefined,
      }
    })
    res.json({ success: true, data: parsed })
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message })
  }
})

export default router
