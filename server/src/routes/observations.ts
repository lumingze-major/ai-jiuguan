import { Router, Request, Response } from 'express'
import { getDb } from '../db/index.js'

const router = Router()

router.get('/unread', (_req: Request, res: Response) => {
  try {
    const db = getDb()
    const obs = db.prepare("SELECT * FROM observations WHERE readAt IS NULL ORDER BY createdAt DESC LIMIT 20").all()
    res.json({ success: true, data: obs })
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message })
  }
})

router.post('/:id/read', (req: Request, res: Response) => {
  try {
    const db = getDb()
    db.prepare("UPDATE observations SET readAt = datetime('now') WHERE id = ?").run(req.params.id)
    res.json({ success: true, data: { ok: true } })
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message })
  }
})

export default router
