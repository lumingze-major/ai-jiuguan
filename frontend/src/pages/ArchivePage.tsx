import { useState, useEffect, useRef } from 'react'
import { api } from '../api/client'
import type { DailyStory } from '../types'

interface ArchivePageProps {
  roomId: string
  roomName: string
}

interface MonthGroup {
  key: string
  label: string
  stories: DailyStory[]
}

function groupByMonth(stories: DailyStory[]): MonthGroup[] {
  const map: Record<string, MonthGroup> = {}
  for (const s of stories) {
    const m = s.date.slice(0, 7)
    if (!map[m]) {
      const d = new Date(s.date)
      map[m] = { key: m, label: `${d.getFullYear()}年${d.getMonth() + 1}月`, stories: [] }
    }
    map[m].stories.push(s)
  }
  return Object.values(map).sort((a, b) => b.key.localeCompare(a.key))
}

function periodLabel(p?: string): string {
  if (p === 'noon') return '午间'
  return '夜间'
}

export default function ArchivePage({ roomId, roomName }: ArchivePageProps) {
  const [stories, setStories] = useState<DailyStory[]>([])
  const [loading, setLoading] = useState(true)
  const [openMonths, setOpenMonths] = useState<Record<string, boolean>>({})
  const [openDays, setOpenDays] = useState<Record<string, boolean>>({})
  const initialExpandDone = useRef(false)

  const loadStories = () => {
    if (!roomId) { setLoading(false); return }
    api.getStories(roomId)
      .then(data => {
        const mapped: DailyStory[] = (Array.isArray(data) ? data : []).map((s: any) => ({
          date: s.date || '',
          period: s.period,
          day: 0,
          title: (s.period === 'noon' ? '午间' : '夜间') + ' · ' + (s.date?.slice(5) || ''),
          realDate: s.date || '',
          summary: s.publicSummary || s.privateCanonSummary || '',
          excerpt: s.novelText || '',
          threads: (typeof s.unresolvedThreads === 'string' ? JSON.parse(s.unresolvedThreads || '[]') : (s.unresolvedThreads || [])) || [],
          keyFacts: (typeof s.keyFacts === 'string' ? JSON.parse(s.keyFacts || '[]') : (s.keyFacts || [])) || [],
        }))
        setStories(mapped)
      })
      .catch(() => setStories([]))
      .finally(() => setLoading(false))
  }

  useEffect(() => {
    loadStories()
    const interval = setInterval(loadStories, 60000)
    return () => clearInterval(interval)
  }, [roomId])

  // P2-14: Default expand latest month
  useEffect(() => {
    if (stories.length > 0 && !initialExpandDone.current) {
      initialExpandDone.current = true
      const groups = groupByMonth(stories)
      if (groups.length > 0) {
        setOpenMonths({ [groups[0].key]: true })
      }
    }
  }, [stories])

  const groups = groupByMonth(stories)

  const toggleMonth = (key: string) => {
    setOpenMonths(prev => ({ ...prev, [key]: !prev[key] }))
  }

  const toggleDay = (datePeriod: string) => {
    setOpenDays(prev => ({ ...prev, [datePeriod]: !prev[datePeriod] }))
  }

  if (!roomId) {
    return (
      <>
        <div className="section-title">故事归档</div>
        <div className="tl-empty" style={{ marginTop: 40, textAlign: 'center' }}>
          <div style={{ fontSize: 12, color: 'var(--text-dim)', lineHeight: 1.8 }}>
            请先选择一个房间<br />
            前往「房间」页面进入一个世界后<br />
            每天中午12:00和晚上22:00会自动生成故事归档
          </div>
        </div>
      </>
    )
  }

  if (loading) {
    return (
      <>
        <div className="section-title" style={{ animation: 'fadeUp 0.3s ease-out both' }}>{(roomName || '故事') + ' · 归档'}</div>
        <div className="section-sub" style={{ animation: 'fadeUp 0.3s ease-out 0.05s both' }}>自动记录，每日更新</div>
        {[1, 2, 3].map(i => (
          <div key={i} className="skeleton" style={{ marginBottom: 12, animation: `fadeUp 0.3s ease-out ${i * 0.08}s both` }}>
            <div className="skeleton-line" style={{ width: '35%', height: 14, marginBottom: 8 }}></div>
            <div className="skeleton-line" style={{ width: '50%', height: 10, marginLeft: 20 }}></div>
            <div className="skeleton-line" style={{ width: '40%', height: 10, marginLeft: 20 }}></div>
          </div>
        ))}
      </>
    )
  }

  return (
    <>
      <div style={{ marginBottom: 4 }}>
        <div className="section-title">{roomName || '故事'} · 归档</div>
        <div className="section-sub">自动记录，每日更新</div>
      </div>

      {stories.length === 0 ? (
        <div className="tl-empty" style={{ textAlign: 'center', padding: '40px 0' }}>
          <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 10, lineHeight: 1.8 }}>
            {roomName || '这个房间'}还没有故事记录
          </div>
          <div style={{ fontSize: 10, color: 'var(--text-dim)', lineHeight: 1.6 }}>
            系统会每天中午12:00和晚上22:00自动生成故事归档<br />
            届时所有玩家将收到通知
          </div>
        </div>
      ) : (
        <div className="timeline" style={{ animation: 'fadeUp 0.35s ease-out 0.1s both' }}>
          {groups.map((group, gi) => (
            <div key={group.key} className="tl-month" style={{ animation: `fadeUp 0.3s ease-out ${0.15 + gi * 0.1}s both` }}>
              <div className="tl-month-header" onClick={() => toggleMonth(group.key)}>
                <div className="tl-month-dot"></div>
                <span className="tl-month-label">{group.label}</span>
                <span className="tl-month-count">{group.stories.length} 篇</span>
                <span className={`tl-month-arrow ${openMonths[group.key] ? 'open' : ''}`}>▶</span>
              </div>
              <div className={`tl-month-days ${openMonths[group.key] ? 'open' : ''}`}>
                {group.stories.map((story, di) => {
                  const datePeriod = story.date + (story.period || 'night')
                  return (
                    <div
                      key={datePeriod}
                      className={`tl-day ${story.excerpt ? 'has-content' : ''}`}
                      style={{ animation: openMonths[group.key] ? `fadeUp 0.25s ease-out ${di * 0.05}s both` : undefined }}
                    >
                      <div className="tl-day-header" onClick={() => toggleDay(datePeriod)}>
                        <span className="tl-day-date">{story.date.slice(5)}</span>
                        <span style={{ fontSize: 10, color: 'var(--accent)', marginRight: 6 }}>{periodLabel(story.period)}</span>
                        <span className="tl-day-title" style={{ flex: 1 }}>{story.summary || story.date}</span>
                        <span className={`tl-day-arrow ${openDays[datePeriod] ? 'open' : ''}`}>▶</span>
                      </div>
                      <div className={`tl-day-body ${openDays[datePeriod] ? 'open' : ''}`}>
                        {story.excerpt && (
                          <div className="tl-day-excerpt" style={{ fontSize: 12, lineHeight: 1.9, whiteSpace: 'pre-wrap' }}>
                            {story.excerpt}
                          </div>
                        )}
                        {story.keyFacts && story.keyFacts.length > 0 && (
                          <div style={{ marginTop: 12, padding: '10px 12px', background: 'var(--accent-dim)', borderRadius: 'var(--radius-sm)' }}>
                            <div style={{ fontSize: 9, color: 'var(--accent)', marginBottom: 6, letterSpacing: 0.5 }}>关键发现</div>
                            {story.keyFacts.map((f: string, fi: number) => (
                              <div key={fi} style={{ fontSize: 10, color: 'var(--text-secondary)', marginBottom: 4, paddingLeft: 8, borderLeft: '2px solid var(--accent-line)' }}>{f}</div>
                            ))}
                          </div>
                        )}
                        {story.threads && story.threads.length > 0 && (
                          <div style={{ marginTop: 8 }}>
                            <div style={{ fontSize: 9, color: 'var(--text-dim)', marginBottom: 4 }}>未解线索</div>
                            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                              {(story.threads || []).map((t: string, i: number) => (
                                <span key={i} style={{ padding: '2px 8px', fontSize: 9, background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 10, color: 'var(--text-dim)' }}>{t}</span>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      )}
      <div style={{ textAlign: 'center', padding: '16px 0 8px', fontSize: 9, color: 'var(--text-dim)' }}>
        故事归档每天 12:00、22:00 自动生成 · 页面每 60 秒自动刷新
      </div>
    </>
  )
}
