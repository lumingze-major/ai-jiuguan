import { Router, Request, Response } from 'express'
import { generateDailySummary } from '../services/ai.js'

const router = Router()

router.post('/run-daily-summary', async (_req: Request, res: Response) => {
  try {
    const roomsModule = await import('../db/index.js')
    const db = roomsModule.getDb()
    const rooms = db.prepare('SELECT id FROM rooms').all() as any[]
    for (const room of rooms) {
      await generateDailySummary(room.id)
    }
    res.json({ success: true, data: { message: '汇总完成', count: rooms.length } })
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message })
  }
})

export default router
