import cron from 'node-cron';
import { getDb } from '../db/index.js';
import { generateDailySummary } from './ai.js';

async function runForAllRooms(label: string, period: 'noon' | 'night'): Promise<void> {
  console.log(`[cron] ${label}`)
  const db = getDb()
  const rooms = db.prepare('SELECT id FROM rooms').all() as any[]

  for (const room of rooms) {
    try {
      const result = await generateDailySummary(room.id, period)
      if (result?.message === 'already generated') continue
      console.log(`[cron] 房间 ${room.id} 归档完成 (${result?.events || 0}事件)`)
    } catch (err: any) {
      console.error(`[cron] 房间 ${room.id} 归档失败:`, err.message)
    }
  }
  console.log(`[cron] ${label} 完成`)
}

export function startCronJobs(): void {
  // 中午12:00 — 午间归档（记录上午发生的事）
  cron.schedule('0 12 * * *', async () => {
    await runForAllRooms('午间归档 (12:00)', 'noon')
  })

  // 晚上22:00 — 夜间归档（记录全天事件）
  cron.schedule('0 22 * * *', async () => {
    await runForAllRooms('夜间归档 (22:00)', 'night')
  })

  console.log('[cron] 自动归档定时任务已启动: 每天 12:00, 22:00')
}
