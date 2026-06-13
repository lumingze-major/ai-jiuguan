import { useState, useEffect } from 'react'
import { api } from '../api/client'
import type { GameMessage, Quest, KeyFact, DailyStory } from '../types'

interface LogPageProps {
  charId: string
  roomId: string
  roomName: string
}

function formatTime(dateStr: string): string {
  const d = new Date(dateStr)
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0')
}

export default function LogPage({ charId, roomId, roomName }: LogPageProps) {
  const [logTab, setLogTab] = useState<'log' | 'mail' | 'archive'>('log')
  const [loading, setLoading] = useState(true)

  // Log data
  const [entries, setEntries] = useState<{ id: string; type: string; text: string; time: string; createdAt: string; readAt?: string; eventSize?: string }[]>([])
  const [messages, setMessages] = useState<GameMessage[]>([])
  const [quests, setQuests] = useState<Quest[]>([])
  const [keyFacts, setKeyFacts] = useState<KeyFact[]>([])

  // Archive data
  const [stories, setStories] = useState<DailyStory[]>([])
  const [openMonths, setOpenMonths] = useState<Record<string, boolean>>({})
  const [openDays, setOpenDays] = useState<Record<string, boolean>>({})

  useEffect(() => {
    if (!charId) { setLoading(false); return }
    api.getLogs(charId)
      .then(data => {
        const list: typeof entries = []
        for (const o of data.observations || []) {
          list.push({ id: o.id, type: 'observation', text: o.text, time: formatTime(o.createdAt), createdAt: o.createdAt, readAt: o.readAt, eventSize: o.eventSize || 'small' })
        }
        for (const a of data.myActions || []) {
          list.push({ id: a.eventId, type: 'action', text: a.text, time: formatTime(a.occurredAt), createdAt: a.occurredAt, eventSize: a.eventSize || 'small' })
        }
        for (const w of data.worldEvents || []) {
          list.push({ id: w.eventId, type: 'world_event', text: w.text + (w.description ? ` — ${w.description}` : ''), time: formatTime(w.occurredAt), createdAt: w.occurredAt, eventSize: w.eventSize || 'small' })
        }
        list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        setEntries(list.slice(0, 80))
        setMessages(data.messages || [])
        setQuests(data.quests || [])
        setKeyFacts(data.keyFacts || [])
      })
      .catch(() => setEntries([]))
      .finally(() => setLoading(false))
  }, [charId])

  // Archive
  useEffect(() => {
    if (!roomId) return
    api.getStories(roomId)
      .then(data => {
        const mapped: DailyStory[] = (Array.isArray(data) ? data : []).map((s: any) => ({
          date: s.date || '', period: s.period, day: 0,
          title: (s.period === 'noon' ? '午间' : '夜间') + ' · ' + (s.date?.slice(5) || ''),
          realDate: s.date || '',
          summary: s.publicSummary || s.privateCanonSummary || '',
          excerpt: s.novelText || '',
          threads: (typeof s.unresolvedThreads === 'string' ? JSON.parse(s.unresolvedThreads || '[]') : (s.unresolvedThreads || [])) || [],
          keyFacts: (typeof s.keyFacts === 'string' ? JSON.parse(s.keyFacts || '[]') : (s.keyFacts || [])) || [],
        }))
        setStories(mapped)
        // Auto-expand latest month
        if (mapped.length > 0) {
          const latest = mapped[0].date.slice(0, 7)
          setOpenMonths({ [latest]: true })
        }
      })
      .catch(() => setStories([]))
  }, [roomId])

  const markEntryRead = async (entry: typeof entries[0]) => {
    if (entry.type !== 'observation' || entry.readAt) return
    try {
      await api.markRead(entry.id)
      setEntries(prev => prev.map(e => e.id === entry.id ? { ...e, readAt: 'read' } : e))
    } catch {}
  }

  const markAllRead = async () => {
    const unread = entries.filter(e => e.type === 'observation' && !e.readAt)
    if (unread.length === 0) return
    for (const entry of unread) { api.markRead(entry.id).catch(() => {}) }
    setEntries(prev => prev.map(e => e.type === 'observation' && !e.readAt ? { ...e, readAt: 'read' } : e))
  }

  if (loading) {
    return <div className="scene-card skeleton"><div className="skeleton-line" style={{ width: '30%' }}></div><div className="skeleton-line"></div><div className="skeleton-line"></div></div>
  }

  const unreadCount = entries.filter(e => e.type === 'observation' && !e.readAt).length
  const unreadMsgs = messages.filter(m => !m.readAt).length

  const tabs = [
    { key: 'log' as const, label: '记录', badge: unreadCount || undefined },
    { key: 'mail' as const, label: '信箱', badge: unreadMsgs || undefined },
    { key: 'archive' as const, label: '归档', badge: undefined },
  ]

  const toggleMonth = (key: string) => setOpenMonths(prev => ({ ...prev, [key]: !prev[key] }))
  const toggleDay = (dp: string) => setOpenDays(prev => ({ ...prev, [dp]: !prev[dp] }))

  // Group stories by month
  const monthGroups: { key: string; label: string; stories: DailyStory[] }[] = []
  const monthMap: Record<string, typeof monthGroups[0]> = {}
  for (const s of stories) {
    const m = s.date.slice(0, 7)
    if (!monthMap[m]) {
      const d = new Date(s.date)
      monthMap[m] = { key: m, label: `${d.getFullYear()}年${d.getMonth() + 1}月`, stories: [] }
      monthGroups.push(monthMap[m])
    }
    monthMap[m].stories.push(s)
  }

  return (
    <>
      {/* Tab bar */}
      <div style={{ display: 'flex', gap: 0, marginBottom: 12, background: 'var(--card)', borderRadius: 'var(--radius-sm)', overflow: 'hidden', border: '1px solid var(--border)' }}>
        {tabs.map(t => (
          <button key={t.key} onClick={() => setLogTab(t.key)} style={{
            flex: 1, padding: '8px 4px', fontSize: 11, cursor: 'pointer', fontFamily: 'var(--font)',
            background: logTab === t.key ? 'var(--accent-dim)' : 'transparent',
            color: logTab === t.key ? 'var(--accent)' : 'var(--text-secondary)',
            border: 'none', fontWeight: logTab === t.key ? 600 : 400,
          }}>{t.label}{t.badge ? ` (${t.badge})` : ''}</button>
        ))}
      </div>

      {/* Log tab */}
      {logTab === 'log' && (
        <>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
            <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>
              {unreadCount > 0 ? `${unreadCount} 未读` : '全部已读'}
            </div>
            {unreadCount > 0 && <button onClick={markAllRead} style={{ fontSize: 10, border: '1px solid var(--border)', background: 'transparent', color: 'var(--accent)', borderRadius: 8, padding: '2px 10px', cursor: 'pointer' }}>全部已读</button>}
          </div>

          {/* Quests inline */}
          {quests.length > 0 && (
            <div style={{ marginBottom: 10, padding: '8px 10px', background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)' }}>
              <div style={{ fontSize: 9, color: '#8090c0', marginBottom: 4 }}>任务</div>
              {quests.map(q => (
                <div key={q.id} style={{ fontSize: 10, color: q.isCompleted ? 'var(--text-dim)' : 'var(--text-secondary)', marginBottom: 2, textDecoration: q.isCompleted ? 'line-through' : 'none' }}>
                  {q.isCompleted ? '✓' : `◆ ${q.progress}/${q.targetCount}`} {q.title}
                </div>
              ))}
            </div>
          )}

          {/* Key facts inline */}
          {keyFacts.length > 0 && (
            <div style={{ marginBottom: 10, padding: '8px 10px', background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)' }}>
              <div style={{ fontSize: 9, color: '#b09060', marginBottom: 4 }}>已知真相</div>
              {keyFacts.map(f => (
                <div key={f.id} style={{ fontSize: 10, color: f.isResolved ? '#60c080' : 'var(--text-dim)', marginBottom: 2 }}>
                  {f.isResolved ? '✓' : '◇'} {f.fact}
                </div>
              ))}
            </div>
          )}

          {entries.length === 0 ? (
            <div className="tl-empty">{charId ? '暂无记录' : '请先选择角色'}</div>
          ) : entries.map((entry, i) => {
            const isUnread = entry.type === 'observation' && !entry.readAt
            return (
              <div key={entry.id || i} className={`log-item ${isUnread ? 'unread' : ''}`}
                style={{ animation: `fadeUp 0.25s ease-out ${i * 0.03}s both`, cursor: isUnread ? 'pointer' : 'default' }}
                onClick={() => markEntryRead(entry)}>
                <div className={`log-dot ${entry.type === 'action' ? 'event' : entry.type === 'world_event' ? 'system' : 'obs'} ${isUnread ? 'pulse' : ''}`}></div>
                <div className="log-body">
                  <div className="log-time">
                    {entry.time}
                    {entry.eventSize && entry.eventSize !== 'small' && <span style={{ marginLeft: 6, fontSize: 9, color: entry.eventSize === 'large' ? 'var(--accent)' : 'var(--text-secondary)' }}>{entry.eventSize === 'large' ? '重要' : '注意'}</span>}
                    {isUnread && <span className="unread-dot"></span>}
                  </div>
                  <div className="log-text">{entry.text}</div>
                </div>
              </div>
            )
          })}
        </>
      )}

      {/* Mail tab */}
      {logTab === 'mail' && (
        messages.length > 0 ? messages.map((msg, i) => (
          <div key={msg.id} className="log-item" style={{ animation: `fadeUp 0.25s ease-out ${i * 0.04}s both` }}>
            <div className={`log-dot ${msg.type === 'gift' ? 'event' : 'system'}`}></div>
            <div className="log-body">
              <div className="log-time" style={{ color: '#8090c0' }}>
                {formatTime(msg.createdAt)} · {msg.fromCharacterName}
                {msg.type === 'gift' && <span style={{ color: 'var(--accent)', marginLeft: 4 }}>赠礼</span>}
                {msg.giftItem && <span style={{ color: 'var(--accent)', marginLeft: 4 }}>「{msg.giftItem}」</span>}
              </div>
              <div className="log-text" style={{ color: 'var(--text-secondary)', fontSize: 12, lineHeight: 1.7 }}>"{msg.text}"</div>
            </div>
          </div>
        )) : <div className="tl-empty">暂无消息</div>
      )}

      {/* Archive tab */}
      {logTab === 'archive' && (
        !roomId ? (
          <div className="tl-empty">请先进入一个房间</div>
        ) : stories.length === 0 ? (
          <div className="tl-empty" style={{ textAlign: 'center', padding: '30px 0' }}>
            <div style={{ fontSize: 12, color: 'var(--text-dim)' }}>{roomName}还没有故事归档</div>
            <div style={{ fontSize: 10, color: 'var(--text-dim)', marginTop: 8, lineHeight: 1.6 }}>每天 12:00 和 22:00 自动生成</div>
          </div>
        ) : (
          <>
            {monthGroups.map(group => (
              <div key={group.key} style={{ marginBottom: 8 }}>
                <div onClick={() => toggleMonth(group.key)} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 0', cursor: 'pointer' }}>
                  <div style={{ width: 6, height: 6, borderRadius: '50%', background: 'var(--accent)' }}></div>
                  <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--text)', flex: 1 }}>{group.label}</span>
                  <span style={{ fontSize: 9, color: 'var(--text-dim)' }}>{group.stories.length}篇</span>
                  <span style={{ fontSize: 9, color: 'var(--text-dim)', transition: 'transform 0.2s', transform: openMonths[group.key] ? 'rotate(90deg)' : '' }}>▶</span>
                </div>
                {openMonths[group.key] && group.stories.map(story => {
                  const dp = story.date + (story.period || 'night')
                  return (
                    <div key={dp} style={{ marginLeft: 14, marginBottom: 4 }}>
                      <div onClick={() => toggleDay(dp)} style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '4px 0', cursor: 'pointer' }}>
                        <span style={{ fontSize: 10, color: 'var(--accent)' }}>{story.date.slice(5)}</span>
                        <span style={{ fontSize: 10, color: 'var(--text-secondary)', flex: 1 }}>{story.summary || story.date}</span>
                        <span style={{ fontSize: 9, color: 'var(--text-dim)', transition: 'transform 0.2s', transform: openDays[dp] ? 'rotate(90deg)' : '' }}>▶</span>
                      </div>
                      {openDays[dp] && (
                        <div style={{ padding: '6px 8px', fontSize: 11, lineHeight: 1.8, color: 'var(--text-secondary)', whiteSpace: 'pre-wrap' }}>
                          {story.excerpt || '暂无内容'}
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            ))}
          </>
        )
      )}

      <style>{`
        .log-item.unread { background: var(--accent-dim); border-radius: var(--radius-sm); padding: 10px 12px; margin: 0 -12px; }
        .log-dot.pulse { animation: pulseDot 2s ease-in-out infinite; }
        @keyframes pulseDot { 0%, 100% { opacity: 1; } 50% { opacity: 0.3; } }
        .unread-dot { display: inline-block; width: 5px; height: 5px; border-radius: 50%; background: var(--accent); margin-left: 6px; vertical-align: middle; }
      `}</style>
    </>
  )
}
