import { useState, useEffect, useCallback, useRef } from 'react'
import { api } from '../api/client'
import type { SceneData, ActionOption, Character, Quest, Skill, RoomCharacter, Faction, WorldMystery, CrisisData, Relationship } from '../types'

interface StoryPageProps {
  charId: string
  charName: string
  onSwitchChar: (id: string, name: string) => void
}

const energyColorMap: Record<string, string> = { full: 'var(--accent)', drained: '#b09060', tired: '#c08040', exhausted: '#e07050' }

function useTypeWriter(text: string, speed = 12) {
  const [chars, setChars] = useState<string[]>([])
  const [done, setDone] = useState(false)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const skip = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current)
    setChars(text.split(''))
    setDone(true)
  }, [text])

  useEffect(() => {
    setChars([])
    setDone(false)
    if (!text) return
    let i = 0
    timerRef.current = setInterval(() => {
      if (i < text.length) {
        setChars(text.slice(0, i + 1).split(''))
        i++
      } else {
        setDone(true)
        if (timerRef.current) clearInterval(timerRef.current)
      }
    }, speed)
    return () => { if (timerRef.current) clearInterval(timerRef.current) }
  }, [text, speed])

  return { chars, done, skip }
}

interface Toast {
  id: number
  text: string
  color: string
}

export default function StoryPage({ charId, charName, onSwitchChar }: StoryPageProps) {
  const [sceneData, setSceneData] = useState<SceneData | null>(null)
  const [loading, setLoading] = useState(true)
  const [generating, setGenerating] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [acting, setActing] = useState(false)
  const [stats, setStats] = useState<{ health: string; energy: string; reputation?: number; physique?: number; actionCount: number; maxActions: number } | null>(null)
  const [myChars, setMyChars] = useState<Character[]>([])
  const [showCharPicker, setShowCharPicker] = useState(false)
  const [isDegraded, setIsDegraded] = useState(false)
  const [actionsVisible, setActionsVisible] = useState(false)
  const scrollRef = useRef<HTMLDivElement | null>(null)

  // Game state
  const [currentLocation, setCurrentLocation] = useState<string>('')
  const [inventory, setInventory] = useState<string[]>([])
  const [quests, setQuests] = useState<Quest[]>([])
  const [skills, setSkills] = useState<Skill[]>([])
  const [roomChars, setRoomChars] = useState<RoomCharacter[]>([])
  const [factions, setFactions] = useState<Faction[]>([])
  const [mystery, setMystery] = useState<WorldMystery | null>(null)
  const [crisis, setCrisis] = useState<CrisisData | null>(null)
  const [relationships, setRelationships] = useState<Relationship[]>([])
  const [solveAnswer, setSolveAnswer] = useState('')
  // Toasts
  const [toasts, setToasts] = useState<Toast[]>([])
  const toastIdRef = useRef(0)

  // Modal: message only
  const [showMsgModal, setShowMsgModal] = useState(false)
  const [msgTarget, setMsgTarget] = useState<RoomCharacter | null>(null)
  const [msgText, setMsgText] = useState('')
  const [msgGiftItem, setMsgGiftItem] = useState('')
  const [msgShareClueId, setMsgShareClueId] = useState('')

  // Free action input
  const [freeActionText, setFreeActionText] = useState('')

  // Catch-up modal
  const [catchUpData, setCatchUpData] = useState<any>(null)
  const [showCatchUp, setShowCatchUp] = useState(false)

  const roomId = localStorage.getItem('currentRoomId')

  const addToast = useCallback((text: string, color = 'var(--accent)') => {
    const id = ++toastIdRef.current
    setToasts(prev => [...prev.slice(-2), { id, text, color }])
    setTimeout(() => setToasts(prev => prev.filter(t => t.id !== id)), 3500)
  }, [])

  useEffect(() => { const el = document.getElementById('main-scroll'); if (el) scrollRef.current = el as HTMLDivElement }, [])

  useEffect(() => {
    api.getMyCharacters().then(chars => {
      setMyChars(chars)
      const current = chars.find(c => c.id === charId)
      if (current) setInventory(current.inventory || [])
    }).catch(() => {})
  }, [charId])

  // Periodic room data
  useEffect(() => {
    if (!roomId) return
    const load = () => {
      api.getRoomCharacters(roomId).then(setRoomChars).catch(() => {})
      api.getFactions(roomId).then(setFactions).catch(() => {})
      api.getMystery(roomId).then(setMystery).catch(() => {})
      api.getCrisis(roomId).then(setCrisis).catch(() => {})
    }
    load()
    const interval = setInterval(load, 15000)
    return () => clearInterval(interval)
  }, [roomId])

  // Fetch relationships when character changes
  useEffect(() => {
    if (!charId) return
    api.getRelationships(charId).then(setRelationships).catch(() => {})
  }, [charId])

  useEffect(() => {
    if (!charId) return
    api.getQuests(charId).then(setQuests).catch(() => {})
    api.getSkills(charId).then(setSkills).catch(() => {})
  }, [charId])

  useEffect(() => {
    setActionsVisible(false)
    if (sceneData) {
      const timer = setTimeout(() => setActionsVisible(true), 800)
      return () => clearTimeout(timer)
    }
  }, [sceneData])

  const fetchScene = useCallback(async (forceRefresh?: boolean, keepContent?: boolean, lastActText?: string) => {
    if (!roomId || !charId) { setLoading(false); setSceneData(null); return }
    if (!keepContent) setLoading(true)
    if (keepContent) setGenerating(true)
    if (forceRefresh) setRefreshing(true)
    try {
      setIsDegraded(false)
      const data = await api.generateOptions(roomId, charId, forceRefresh, lastActText)
      setSceneData(data)
      if (data.currentStatus) {
        setStats({ ...data.currentStatus, actionCount: data.actionCount ?? 0, maxActions: data.maxActions ?? 5 })
      } else {
        api.getCharacterStatus(charId).then(setStats).catch(() => {})
      }
    } catch {
      setIsDegraded(true)
      setSceneData(null)
    } finally {
      setLoading(false)
      setGenerating(false)
      setRefreshing(false)
    }
  }, [roomId, charId])

  useEffect(() => { fetchScene() }, [fetchScene])

  // Catch-up check on first load
  useEffect(() => {
    if (!charId) return
    api.getCatchUp(charId).then(data => {
      if (data.needed) {
        setCatchUpData(data)
        setShowCatchUp(true)
      }
    }).catch(() => {})
  }, [charId])

  useEffect(() => {
    if (scrollRef.current && (sceneData || loading)) {
      scrollRef.current.scrollTo({ top: 0, behavior: 'smooth' })
    }
  }, [sceneData])

  const { chars: displayedChars, done: typingDone, skip: skipTyping } = useTypeWriter(sceneData?.sceneText || '', 12)

  const handleAct = async (option: ActionOption) => {
    if (acting || refreshing || generating) return
    // Irreversible action confirmation
    if (option.irreversible && !window.confirm('此行动不可逆，执行后无法撤回。确定要继续吗？')) return
    setActing(true)
    try {
      const res = await api.act(roomId!, charId!, option.id, option.title)

      // Toasts for state changes
      if (res.changedState?.inventoryAdded?.length > 0 || res.changedState?.pickedItems?.length > 0) {
        const items = [...(res.changedState.inventoryAdded || []), ...(res.changedState.pickedItems || [])]
        addToast(`获得：${items.join('、')}`, 'var(--accent)')
        setInventory(prev => [...prev, ...items])
      }
      if (res.changedState?.inventoryRemoved?.length > 0) {
        addToast(`失去：${res.changedState.inventoryRemoved.join('、')}`, '#b09060')
        setInventory(prev => prev.filter(item => !res.changedState.inventoryRemoved.includes(item)))
      }
      if (res.changedState?.locationChanged && res.changedState.newLocationName) {
        addToast(`◆ 移动到「${res.changedState.newLocationName}」`, 'var(--accent)')
        setCurrentLocation(res.changedState.newLocationName)
      }
      if (res.changedState?.interactedCharName) {
        addToast(`↔ 与「${res.changedState.interactedCharName}」交集`, '#8090c0')
      }
      if (res.questCompleted?.length) {
        const rewardStr = res.questRewards?.length ? ` — 获得${res.questRewards.join('、')}` : ''
        addToast(`✓ 任务完成：${res.questCompleted.join('、')}${rewardStr}`, '#60c080')
      }
      if (res.randomEvent) {
        const tag = res.randomEvent.impactLevel === 'major' ? '⚠ 重大事件' : res.randomEvent.impactLevel === 'notable' ? '⚡ 重要事件' : '事件'
        addToast(`${tag}：${res.randomEvent.eventTitle}`, res.randomEvent.impactLevel === 'major' ? '#e07050' : '#b09060')
      }

      // Auto-archive notification
      if ((res as any).autoArchived) {
        addToast('今日行动已尽，已自动归档并恢复行动次数', '#60c080')
      }

      // Crisis contribution notification
      if (res.crisisContributed) {
        addToast(`⚔ 为危机「${res.crisisTitle || ''}」做出了贡献`, '#b09060')
      }
      if (res.crisisResolved) {
        addToast(`✓ 危机「${res.crisisTitle || ''}」已被化解！`, '#60c080')
        api.getCrisis(roomId!).then(setCrisis).catch(() => {})
      }

      // Clue discovery notification
      if (res.clueDiscovered) {
        addToast(`🔮 发现线索：${res.clueText || ''}`, '#8090c0')
        api.getMystery(roomId!).then(setMystery).catch(() => {})
      }

      // Permanent consequences notification
      if ((res as any).permanentConsequences) {
        const pc = (res as any).permanentConsequences
        if (pc.damagedItems?.length > 0) {
          addToast(`💔 物品损坏：${pc.damagedItems.join('、')}`, '#e07050')
          // Refresh inventory
          api.getMyCharacters().then(chars => {
            const current = chars.find(c => c.id === charId)
            if (current) setInventory(current.inventory || [])
          }).catch(() => {})
        }
        if (pc.injuries?.length > 0) {
          addToast(`🩹 永久伤痕：${pc.injuries.join('、')}`, '#e07050')
        }
        if (pc.worldChanges?.length > 0) {
          addToast(`🌍 世界变更：${pc.worldChanges.join('、')}`, '#b09060')
        }
      }

      if (res.actionCount !== undefined) {
        setStats(prev => prev ? { ...prev, actionCount: res.actionCount!, maxActions: res.maxActions ?? 5 } : prev)
      }
      if (res.currentStatus) {
        setStats(prev => prev ? { ...prev, ...res.currentStatus } : prev)
      }

      setActing(false)
      api.getQuests(charId!).then(setQuests).catch(() => {})
      api.getSkills(charId!).then(setSkills).catch(() => {})
      fetchScene(true, true, res.resultText)
    } catch {
      addToast('行动似乎没有产生预期效果……', '#e07050')
      setActing(false)
      fetchScene(true, true, '')
    }
  }

  const handleRest = async () => {
    if (acting || refreshing || generating) return
    setActing(true)
    try {
      const res = await api.rest(roomId!, charId!)
      if (res.resultText) addToast(res.resultText, 'var(--accent)')

      // Auto-archive notification
      if ((res as any).autoArchived) {
        addToast('今日行动已尽，已自动归档并恢复行动次数', '#60c080')
      }

      if (res.actionCount !== undefined) {
        setStats(prev => prev ? { ...prev, actionCount: res.actionCount!, maxActions: res.maxActions ?? 5 } : prev)
      }
      if (res.currentStatus) {
        setStats(prev => prev ? { ...prev, ...res.currentStatus } : prev)
      }
      setActing(false)
      fetchScene(true, true, res.resultText)
    } catch {
      setActing(false)
    }
  }

  const handleFreeAct = async () => {
    if (acting || refreshing || generating) return
    if (!freeActionText.trim() || freeActionText.trim().length > 100) return
    setActing(true)
    const userActionText = freeActionText.trim()
    setFreeActionText('')
    try {
      const res = await api.freeAct(roomId!, charId!, userActionText)

      if ((res as any).inferredRisk) {
        const riskMap: Record<string, string> = { low: '安全', medium: '中等', high: '危险' }
        addToast(`行动判定：${riskMap[(res as any).inferredRisk] || '中等'} · ${(res as any).inferredTone || '冒险'}`, 'var(--accent)')
      }

      if (res.changedState?.inventoryAdded?.length > 0 || res.changedState?.pickedItems?.length > 0) {
        const items = [...(res.changedState.inventoryAdded || []), ...(res.changedState.pickedItems || [])]
        addToast(`获得：${items.join('、')}`, 'var(--accent)')
        setInventory(prev => [...prev, ...items])
      }
      if (res.changedState?.inventoryRemoved?.length > 0) {
        addToast(`失去：${res.changedState.inventoryRemoved.join('、')}`, '#b09060')
        setInventory(prev => prev.filter(item => !res.changedState.inventoryRemoved.includes(item)))
      }
      if (res.changedState?.locationChanged && res.changedState.newLocationName) {
        addToast(`◆ 移动到「${res.changedState.newLocationName}」`, 'var(--accent)')
        setCurrentLocation(res.changedState.newLocationName)
      }
      if (res.changedState?.interactedCharName) {
        addToast(`↔ 与「${res.changedState.interactedCharName}」交集`, '#8090c0')
      }
      if (res.questCompleted?.length) {
        const rewardStr = res.questRewards?.length ? ` — 获得${res.questRewards.join('、')}` : ''
        addToast(`✓ 任务完成：${res.questCompleted.join('、')}${rewardStr}`, '#60c080')
      }
      if (res.randomEvent) {
        const tag = res.randomEvent.impactLevel === 'major' ? '⚠ 重大事件' : res.randomEvent.impactLevel === 'notable' ? '⚡ 重要事件' : '事件'
        addToast(`${tag}：${res.randomEvent.eventTitle}`, res.randomEvent.impactLevel === 'major' ? '#e07050' : '#b09060')
      }

      if ((res as any).autoArchived) {
        addToast('今日行动已尽，已自动归档并恢复行动次数', '#60c080')
      }

      // Crisis contribution notification (free act)
      if (res.crisisContributed) {
        addToast(`⚔ 为危机「${res.crisisTitle || ''}」做出了贡献`, '#b09060')
      }
      if (res.crisisResolved) {
        addToast(`✓ 危机「${res.crisisTitle || ''}」已被化解！`, '#60c080')
        api.getCrisis(roomId!).then(setCrisis).catch(() => {})
      }

      // Clue discovery notification (free act)
      if (res.clueDiscovered) {
        addToast(`🔮 发现线索：${res.clueText || ''}`, '#8090c0')
        api.getMystery(roomId!).then(setMystery).catch(() => {})
      }

      // Permanent consequences notification (free act)
      if ((res as any).permanentConsequences) {
        const pc = (res as any).permanentConsequences
        if (pc.damagedItems?.length > 0) {
          addToast(`💔 物品损坏：${pc.damagedItems.join('、')}`, '#e07050')
          api.getMyCharacters().then(chars => {
            const current = chars.find(c => c.id === charId)
            if (current) setInventory(current.inventory || [])
          }).catch(() => {})
        }
        if (pc.injuries?.length > 0) {
          addToast(`🩹 永久伤痕：${pc.injuries.join('、')}`, '#e07050')
        }
        if (pc.worldChanges?.length > 0) {
          addToast(`🌍 世界变更：${pc.worldChanges.join('、')}`, '#b09060')
        }
      }

      if (res.actionCount !== undefined) {
        setStats(prev => prev ? { ...prev, actionCount: res.actionCount!, maxActions: res.maxActions ?? 5 } : prev)
      }
      if (res.currentStatus) {
        setStats(prev => prev ? { ...prev, ...res.currentStatus } : prev)
      }

      setActing(false)
      api.getQuests(charId!).then(setQuests).catch(() => {})
      api.getSkills(charId!).then(setSkills).catch(() => {})
      api.getRelationships(charId!).then(setRelationships).catch(() => {})
      fetchScene(true, true, `【自由行动】${userActionText}——${res.resultText}`)
    } catch {
      addToast('行动似乎没有产生预期效果……', '#e07050')
      setActing(false)
      fetchScene(true, true, '')
    }
  }

  const handleSendMessage = async () => {
    if (!msgTarget || (!msgText.trim() && !msgGiftItem && !msgShareClueId)) return
    try {
      await api.sendMessage({
        fromCharacterId: charId!,
        toCharacterId: msgTarget.id,
        text: msgText.trim(),
        roomId: roomId!,
        giftItem: msgGiftItem || undefined,
        shareClueId: msgShareClueId || undefined,
      } as any)
      setMsgText('')
      setMsgGiftItem('')
      setMsgShareClueId('')
      setShowMsgModal(false)
      if (msgGiftItem) {
        setInventory(prev => prev.filter(i => i !== msgGiftItem))
        addToast(`已将「${msgGiftItem}」赠予${msgTarget.name}`, 'var(--accent)')
      } else if (msgShareClueId) {
        addToast(`已将线索分享给${msgTarget.name}`, '#8090c0')
      } else {
        addToast(`信已送达${msgTarget.name}`, 'var(--accent)')
      }
      setMsgTarget(null)
      api.getRelationships(charId!).then(setRelationships).catch(() => {})
    } catch {}
  }

  const switchCharacter = (char: Character) => {
    onSwitchChar(char.id, char.name)
    setInventory(char.inventory || [])
    setShowCharPicker(false)
  }

  const riskLabel = (r: string) => r === 'low' ? '安全' : r === 'medium' ? '中等' : '危险'
  const riskColor = (r: string) => r === 'low' ? 'var(--accent)' : r === 'medium' ? '#b09060' : '#e07050'

  if (!roomId || !charId) {
    return (
      <div style={{ textAlign: 'center', padding: '60px 20px' }}>
        <div style={{ fontSize: 32, marginBottom: 16, opacity: 0.3 }}>◇</div>
        <div style={{ fontSize: 14, color: 'var(--text-secondary)', marginBottom: 8 }}>欢迎来到浮生剧场</div>
        <div style={{ fontSize: 12, color: 'var(--text-dim)', lineHeight: 1.8 }}>
          前往「房间」页面选择一个世界，开始书写你的故事。
        </div>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="scene-card skeleton">
        <div className="skeleton-line" style={{ width: '30%' }}></div>
        <div className="skeleton-line"></div>
        <div className="skeleton-line"></div>
        <div className="skeleton-line" style={{ width: '75%' }}></div>
      </div>
    )
  }

  if (!sceneData) return null

  const physiqueVal = stats?.physique ?? 80
  const actionCount = stats?.actionCount ?? sceneData.actionCount ?? 0
  const maxActions = stats?.maxActions ?? sceneData.maxActions ?? 5
  const isExhausted = stats?.energy === 'exhausted'
  const isBusy = acting || refreshing || generating
  const canAct = !isBusy && !isExhausted
  const activeQuests = quests.filter(q => !q.isCompleted)
  const sameLocationChars = roomChars.filter(c => c.id !== charId)
  const myFaction = factions.find(f => roomChars.find(c => c.id === charId)?.factionId === f.id)

  return (
    <>
      {isDegraded && <div className="degradation-notice">AI 暂时不可用</div>}

      {/* Toasts */}
      {toasts.length > 0 && (
        <div style={{ position: 'sticky', top: 0, zIndex: 50, display: 'flex', flexDirection: 'column', gap: 4, padding: '4px 0', pointerEvents: 'none' }}>
          {toasts.map(t => (
            <div key={t.id} style={{
              fontSize: 11, color: t.color, background: 'var(--card)', border: `1px solid ${t.color}30`,
              borderRadius: 8, padding: '6px 12px', animation: 'fadeUp 0.25s ease-out',
              boxShadow: `0 2px 8px ${t.color}15`,
            }}>
              {t.text}
            </div>
          ))}
        </div>
      )}

      {/* Crisis banner */}
      {crisis && !crisis.isResolved && !crisis.isFailed && (
        <div style={{
          marginBottom: 6, padding: '8px 10px', background: '#2a1520', border: '1px solid #e0705050',
          borderRadius: 'var(--radius-sm)', animation: 'fadeUp 0.4s ease-out 0.05s both',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
            <span style={{ fontSize: 11, color: '#e07050', fontWeight: 600 }}>⚠ 危机：{crisis.title}</span>
            <span style={{ fontSize: 9, color: '#e0705080' }}>期限 {crisis.deadline}</span>
          </div>
          <div style={{ fontSize: 10, color: '#e0705090', marginBottom: 4 }}>{crisis.description.slice(0, 60)}</div>
          <div style={{ background: '#1a0a10', borderRadius: 4, height: 6, overflow: 'hidden' }}>
            <div style={{ background: '#e07050', height: '100%', width: `${Math.min(100, (crisis.currentContributions / crisis.requiredContributions) * 100)}%`, transition: 'width 0.3s' }}></div>
          </div>
          <div style={{ fontSize: 9, color: '#e0705070', marginTop: 2 }}>贡献 {crisis.currentContributions}/{crisis.requiredContributions} · 需要{crisis.crisisType === 'combat' ? '战斗' : crisis.crisisType === 'social' ? '交际' : crisis.crisisType === 'explore' ? '探索' : '制作'}技能</div>
        </div>
      )}

      {/* Mystery card */}
      {mystery && !mystery.isRevealed && (
        <div style={{
          marginBottom: 6, padding: '8px 10px', background: '#151a28', border: '1px solid #8090c040',
          borderRadius: 'var(--radius-sm)', animation: 'fadeUp 0.4s ease-out 0.05s both',
        }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
            <span style={{ fontSize: 11, color: '#8090c0', fontWeight: 600 }}>🔮 {mystery.title}</span>
            <span style={{ fontSize: 9, color: '#8090c080' }}>线索 {mystery.foundClueCount}/{mystery.totalClues}</span>
          </div>
          <div style={{ fontSize: 10, color: '#8090c090', marginBottom: 4 }}>{mystery.description.slice(0, 60)}</div>
          <div style={{ background: '#0a0f1a', borderRadius: 4, height: 5, overflow: 'hidden', marginBottom: 4 }}>
            <div style={{ background: '#8090c0', height: '100%', width: `${(mystery.foundClueCount / mystery.totalClues) * 100}%`, transition: 'width 0.3s' }}></div>
          </div>
          {mystery.clues.filter(c => c.found).length > 0 && (
            <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}>
              {mystery.clues.filter(c => c.found).map(c => (
                <span key={c.id} style={{ fontSize: 9, padding: '1px 5px', background: '#1a2040', color: '#8090c0', borderRadius: 4 }}>
                  {c.clueText.slice(0, 20)}
                </span>
              ))}
            </div>
          )}
          {mystery.foundClueCount >= mystery.totalClues && (
            <div style={{ marginTop: 6, display: 'flex', gap: 4, alignItems: 'center' }}>
              <input type="text" value={solveAnswer} onChange={e => setSolveAnswer(e.target.value)}
                placeholder="输入你的答案..." maxLength={50}
                onKeyDown={e => { if (e.key === 'Enter' && solveAnswer.trim()) {
                  api.attemptMysterySolve(roomId!, charId!, solveAnswer.trim()).then(res => {
                    if (res.solved) {
                      addToast(`🌟 谜题已解开！真相：${res.secret || ''}`, '#60c080')
                      if (res.rewardItems?.length) addToast(`获得奖励：${res.rewardItems.join('、')}`, 'var(--accent)')
                      api.getMystery(roomId!).then(setMystery).catch(() => {})
                    } else {
                      addToast(res.message || '答案不对……', '#e07050')
                    }
                    setSolveAnswer('')
                  }).catch(() => {})
                }}}
                style={{ flex: 1, background: '#0a0f1a', color: '#8090c0', border: '1px solid #8090c040', borderRadius: 4, padding: '4px 8px', fontSize: 10, outline: 'none' }}
              />
              <button onClick={() => {
                if (!solveAnswer.trim()) return
                api.attemptMysterySolve(roomId!, charId!, solveAnswer.trim()).then(res => {
                  if (res.solved) {
                    addToast(`🌟 谜题已解开！真相：${res.secret || ''}`, '#60c080')
                    if (res.rewardItems?.length) addToast(`获得奖励：${res.rewardItems.join('、')}`, 'var(--accent)')
                    api.getMystery(roomId!).then(setMystery).catch(() => {})
                  } else {
                    addToast(res.message || '答案不对……', '#e07050')
                  }
                  setSolveAnswer('')
                }).catch(() => {})
              }} style={{ padding: '4px 10px', fontSize: 9, border: 'none', background: '#8090c0', color: '#0a0f1a', borderRadius: 4, cursor: 'pointer' }}>解谜</button>
            </div>
          )}
        </div>
      )}

      {/* Scene card */}
      <div className="scene-card" style={{ animation: 'fadeUp 0.4s ease-out' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {currentLocation && <span style={{ fontSize: 11, color: 'var(--accent)' }}>◆ {currentLocation}</span>}
          </div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <div style={{ position: 'relative', fontSize: 11, color: 'var(--text-secondary)', cursor: 'pointer', padding: '2px 8px', border: '1px solid var(--border)', borderRadius: 14 }}
              onClick={() => setShowCharPicker(!showCharPicker)}>
              {charName}
              {showCharPicker && myChars.length > 0 && (
                <div style={{ position: 'absolute', top: '100%', right: 0, marginTop: 4, background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)', overflow: 'hidden', zIndex: 10, minWidth: 120 }}>
                  {myChars.map(c => (<div key={c.id} style={{ padding: '8px 12px', fontSize: 12, cursor: 'pointer', borderBottom: '1px solid var(--border)', color: c.id === charId ? 'var(--accent)' : 'var(--text)' }} onClick={() => switchCharacter(c)}>{c.name}</div>))}
                </div>
              )}
            </div>
            <button onClick={() => fetchScene(true, true)} disabled={refreshing}
              style={{ fontSize: 10, border: 'none', background: 'var(--accent-dim)', color: 'var(--accent)', borderRadius: 12, padding: '2px 10px', cursor: 'pointer', opacity: refreshing ? 0.5 : 1 }}>刷新</button>
          </div>
        </div>
        <div className="scene-text" onClick={skipTyping} style={{ cursor: typingDone ? 'default' : 'pointer' }}>
          {displayedChars.map((ch, i) => (<span key={i} className="char">{ch === ' ' ? '\u00A0' : ch}</span>))}
          {!typingDone && <span className="cursor"></span>}
        </div>
        {!typingDone && <div className="skip-hint" onClick={skipTyping}>点击跳过</div>}
      </div>

      {/* Compact status bar */}
      <div style={{
        display: 'flex', gap: 6, marginBottom: 6, animation: 'fadeUp 0.4s ease-out 0.08s both',
        padding: '6px 10px', background: 'var(--card)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border)',
        alignItems: 'center', flexWrap: 'wrap',
      }}>
        <span style={{ fontSize: 10, color: (stats?.health === 'healthy') ? 'var(--accent)' : '#e07050' }}>
          {stats?.health === 'healthy' ? '健康' : stats?.health === 'worn' ? '轻伤' : stats?.health === 'injured' ? '受伤' : stats?.health === 'critical' ? '危重' : '健康'}
        </span>
        <span style={{ color: 'var(--border)' }}>|</span>
        <span style={{ fontSize: 10, color: energyColorMap[stats?.energy || ''] || 'var(--accent)' }}>
          {stats?.energy === 'full' ? '精力充沛' : stats?.energy === 'drained' ? '精力不足' : stats?.energy === 'tired' ? '疲惫' : stats?.energy === 'exhausted' ? '虚脱' : '精力充沛'}
        </span>
        <span style={{ color: 'var(--border)' }}>|</span>
        <span style={{ fontSize: 10, color: 'var(--text-secondary)' }}>
          行动 {actionCount}/{maxActions}
          {maxActions > 5 && <span style={{ fontSize: 8, color: '#60c080', marginLeft: 3 }}>已归档</span>}
        </span>
        {physiqueVal !== 80 && <><span style={{ color: 'var(--border)' }}>|</span><span style={{ fontSize: 10, color: 'var(--accent)' }}>体魄 {physiqueVal}</span></>}
        {stats?.reputation && stats.reputation > 0 && <><span style={{ color: 'var(--border)' }}>|</span><span style={{ fontSize: 10, color: 'var(--accent)' }}>声望 {stats.reputation}</span></>}
        {myFaction && <><span style={{ color: 'var(--border)' }}>|</span><span style={{ fontSize: 10, color: '#8090c0' }}>{myFaction.name}</span></>}
        {skills.length > 0 && <><span style={{ color: 'var(--border)' }}>|</span><span style={{ fontSize: 9, color: 'var(--text-secondary)', display: 'flex', gap: 3, alignItems: 'center' }}>{skills.slice(0, 4).map(s => (
          <span key={s.id} style={{ padding: '0 3px', background: 'var(--accent-dim)', color: 'var(--accent)', borderRadius: 4 }}>{s.name}{s.level}</span>
        ))}</span></>}
        {stats && (stats as any).permanentInjuries && (stats as any).permanentInjuries.length > 0 && (
          <><span style={{ color: 'var(--border)' }}>|</span><span style={{ fontSize: 10, color: '#e07050' }}>伤痕</span></>
        )}
      </div>

      {/* Compact info row */}
      {(inventory.length > 0 || (sceneData.observations && sceneData.observations.length > 0) || activeQuests.length > 0) && (
        <div style={{
          marginBottom: 6, animation: 'fadeUp 0.4s ease-out 0.12s both',
          padding: '6px 10px', background: 'var(--card)', borderRadius: 'var(--radius-sm)', border: '1px solid var(--border)',
          fontSize: 10, lineHeight: 1.8,
        }}>
          {inventory.length > 0 && (
            <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap', alignItems: 'center', marginBottom: inventory.length > 0 && (sceneData.observations?.length > 0 || activeQuests.length > 0) ? 4 : 0 }}>
              <span style={{ color: 'var(--text-dim)', marginRight: 2 }}>物品</span>
              {inventory.map((item, i) => (<span key={i} style={{ padding: '0 5px', background: 'var(--accent-dim)', color: 'var(--accent)', borderRadius: 6, fontSize: 9 }}>{item}</span>))}
            </div>
          )}
          {sceneData.observations && sceneData.observations.length > 0 && (
            <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap', alignItems: 'center', marginBottom: sceneData.observations.length > 0 && activeQuests.length > 0 ? 4 : 0 }}>
              <span style={{ color: 'var(--text-dim)', marginRight: 2 }}>线索</span>
              {sceneData.observations.map((obs, i) => (<span key={i} style={{ padding: '0 5px', background: '#1a1a28', color: '#8090c0', borderRadius: 6, fontSize: 9 }}>{obs}</span>))}
            </div>
          )}
          {activeQuests.length > 0 && (
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              <span style={{ color: 'var(--text-dim)', marginRight: 2 }}>任务</span>
              {activeQuests.map(q => (
                <span key={q.id} style={{ padding: '0 5px', background: '#1a2540', color: '#8090c0', borderRadius: 6, fontSize: 9 }}>
                  {q.title} {q.progress}/{q.targetCount}
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Companion row */}
      {sameLocationChars.length > 0 && (
        <div style={{
          marginBottom: 6, animation: 'fadeUp 0.4s ease-out 0.15s both',
          display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center',
        }}>
          <span style={{ fontSize: 9, color: 'var(--text-dim)' }}>同伴</span>
          {sameLocationChars.map(c => {
            const charFaction = factions.find(f => f.id === c.factionId)
            const rel = relationships.find(r => r.toCharacterId === c.id)
            const bondLabel: Record<string, { text: string; color: string }> = {
              ally: { text: '盟友', color: '#60c080' },
              friend: { text: '朋友', color: '#80c0a0' },
              neutral: { text: '', color: '' },
              rival: { text: '对手', color: '#c09040' },
              enemy: { text: '敌人', color: '#e07050' },
            }
            const bond = rel ? bondLabel[rel.bondType] || bondLabel.neutral : bondLabel.neutral
            return (
              <div key={c.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '2px 8px', background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 10, fontSize: 10 }}>
                <div style={{ width: 5, height: 5, borderRadius: '50%', background: c.status?.energy === 'exhausted' ? '#e07050' : 'var(--accent)' }}></div>
                <span style={{ color: 'var(--text)' }}>{c.name}</span>
                {charFaction && <span style={{ fontSize: 8, color: '#8090c0' }}>[{charFaction.name}]</span>}
                {bond.text && <span style={{ fontSize: 8, color: bond.color }}>{bond.text}</span>}
                <span style={{ color: 'var(--accent)', cursor: 'pointer', fontSize: 9 }} onClick={() => { setMsgTarget(c); setShowMsgModal(true); setMsgGiftItem('') }}>✉</span>
              </div>
            )
          })}
        </div>
      )}

      {/* === NORMAL VIEW: action options === */}
      <>
        {/* Exhausted warning */}
        {isExhausted && <div style={{ textAlign: 'center', padding: '6px 0', fontSize: 11, color: '#e07050' }}>精力耗尽，需要休息</div>}

        {/* Action options */}
          <div style={{ marginTop: 4 }}>
            <div className="scene-actions-header" style={{ animation: 'fadeUp 0.4s ease-out 0.2s both' }}>
              <span className="scene-actions-title">{acting ? '执行中...' : generating ? '更新中...' : '选择行动'}</span>
            </div>
            {acting ? (
              <div style={{ textAlign: 'center', padding: '24px 0' }}>
                <div className="acting-spinner"></div>
              </div>
            ) : generating ? (
              <div style={{ textAlign: 'center', padding: '20px 0' }}>
                <div style={{ display: 'inline-block', width: 20, height: 20, border: '2px solid var(--border)', borderTopColor: 'var(--accent)', borderRadius: '50%', animation: 'spin 0.9s linear infinite', verticalAlign: 'middle', marginRight: 8 }}></div>
                <span style={{ color: 'var(--text-dim)', fontSize: 11 }}>编织下一段故事...</span>
              </div>
            ) : actionsVisible && canAct ? (
              <>
                {sceneData.options.map((opt, i) => {
                  const hasRequiredItem = !opt.requiresItem || inventory.includes(opt.requiresItem)
                  const isDisabled = !canAct || !hasRequiredItem
                  return (
                    <div key={opt.id} className={`action-card ${isDisabled ? 'disabled' : ''}`} style={{ animation: `fadeUp 0.3s ease-out ${0.25 + i * 0.06}s both`, ...(opt.irreversible ? { borderLeft: '3px solid #e07050' } : {}) }}
                      onClick={() => !isDisabled && handleAct(opt)} role="button" tabIndex={isDisabled ? -1 : 0} onKeyDown={e => e.key === 'Enter' && !isDisabled && handleAct(opt)}>
                      <div className="action-tags">
                        <span className={`action-tag ${opt.riskLevel === 'high' ? 'caution' : ''}`} style={opt.riskLevel === 'high' ? { color: riskColor(opt.riskLevel) } : undefined}>{riskLabel(opt.riskLevel)}</span>
                        <span className="action-tag">{opt.tone}</span>
                        {opt.requiresItem && <span className="action-tag" style={{ color: hasRequiredItem ? 'var(--accent)' : '#e07050', fontSize: 9 }}>需要: {opt.requiresItem}</span>}
                        {opt.irreversible && <span className="action-tag" style={{ color: '#e07050', fontSize: 9, fontWeight: 600 }}>⚠ 不可逆</span>}
                      </div>
                      <div className="action-title">{opt.title}</div>
                      <div className="action-desc">{opt.description}</div>
                    </div>
                  )
                })}
                {canAct && (
                  <div key="__rest" className="action-card" style={{ animation: 'fadeUp 0.3s ease-out 0.5s both', borderStyle: 'dashed' }}
                    onClick={handleRest} role="button" tabIndex={0} onKeyDown={e => e.key === 'Enter' && handleRest()}>
                    <div className="action-tags"><span className="action-tag">安全</span><span className="action-tag">休息</span></div>
                    <div className="action-title">休息片刻</div>
                    <div className="action-desc">找个地方歇息，恢复精力（可能梦到什么）</div>
                  </div>
                )}
                {/* Free action input */}
                {canAct && (
                  <div style={{ animation: 'fadeUp 0.3s ease-out 0.55s both', marginTop: 6, display: 'flex', gap: 6, alignItems: 'center' }}>
                    <input
                      type="text"
                      value={freeActionText}
                      onChange={e => setFreeActionText(e.target.value.slice(0, 100))}
                      onKeyDown={e => { if (e.key === 'Enter' && freeActionText.trim()) handleFreeAct() }}
                      placeholder="描述你想做的事..."
                      maxLength={100}
                      style={{
                        flex: 1, background: 'var(--bg)', color: 'var(--text)', border: '1px solid var(--border)',
                        borderRadius: 'var(--radius-sm)', padding: '8px 10px', fontSize: 11, fontFamily: 'var(--font)',
                        outline: 'none', opacity: acting ? 0.5 : 1,
                      }}
                    />
                    <button
                      onClick={handleFreeAct}
                      disabled={!freeActionText.trim() || acting}
                      style={{
                        padding: '8px 14px', fontSize: 11, border: 'none', background: freeActionText.trim() ? 'var(--accent)' : 'var(--border)',
                        color: freeActionText.trim() ? 'var(--bg)' : 'var(--text-dim)', borderRadius: 'var(--radius-sm)',
                        cursor: freeActionText.trim() ? 'pointer' : 'default', opacity: acting ? 0.5 : 1,
                        whiteSpace: 'nowrap', fontWeight: 600,
                      }}
                    >自由行动</button>
                  </div>
                )}
              </>
            ) : actionsVisible && !canAct ? (
              <div style={{ textAlign: 'center', padding: '20px 0', color: 'var(--text-dim)', fontSize: 11 }}>
                {isExhausted ? '精力耗尽，需要休息' : '暂无可用行动'}
              </div>
            ) : (
              <div style={{ textAlign: 'center', padding: '12px 0', color: 'var(--text-dim)', fontSize: 11 }}>...</div>
            )}
          </div>
        </>

      {/* Catch-up Modal */}
      {showCatchUp && catchUpData && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.6)', zIndex: 100, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          onClick={() => { setShowCatchUp(false); setCatchUpData(null) }}>
          <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)', padding: 16, width: '90%', maxWidth: 360, maxHeight: '80vh', overflowY: 'auto' }}
            onClick={e => e.stopPropagation()}>
            <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 10, color: 'var(--text)' }}>你不在的{catchUpData.daysAway}天</div>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)', marginBottom: 10, lineHeight: 1.6 }}>{catchUpData.summary}</div>
            {catchUpData.notableEvents?.length > 0 && (
              <div style={{ marginBottom: 8 }}>
                <div style={{ fontSize: 10, color: 'var(--text-dim)', marginBottom: 4 }}>重要事件：</div>
                {catchUpData.notableEvents.slice(0, 5).map((e: any, i: number) => (
                  <div key={i} style={{ fontSize: 10, color: '#e07050', marginBottom: 2, paddingLeft: 8 }}>• {e.text?.slice(0, 50)}</div>
                ))}
              </div>
            )}
            {catchUpData.crisis && (
              <div style={{ padding: '4px 8px', background: '#2a1520', border: '1px solid #e0705030', borderRadius: 6, marginBottom: 8, fontSize: 10, color: '#e07050' }}>
                ⚠ 危机持续：「{catchUpData.crisis.title}」期限 {catchUpData.crisis.deadline}
              </div>
            )}
            {catchUpData.newClues?.length > 0 && (
              <div style={{ marginBottom: 8 }}>
                <div style={{ fontSize: 10, color: 'var(--text-dim)', marginBottom: 4 }}>新线索发现：</div>
                {catchUpData.newClues.slice(0, 5).map((c: any, i: number) => (
                  <div key={i} style={{ fontSize: 10, color: '#8090c0', marginBottom: 2, paddingLeft: 8 }}>🔮 {c.foundBy}在{c.location}发现了线索</div>
                ))}
              </div>
            )}
            {(catchUpData.unreadObs > 0 || catchUpData.unreadMsgs > 0) && (
              <div style={{ fontSize: 10, color: 'var(--text-secondary)', marginBottom: 8 }}>
                {catchUpData.unreadObs > 0 && `${catchUpData.unreadObs}条未读观察 `}
                {catchUpData.unreadMsgs > 0 && `${catchUpData.unreadMsgs}条未读消息`}
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}>
              <button onClick={() => { setShowCatchUp(false); setCatchUpData(null) }}
                style={{ padding: '6px 16px', fontSize: 11, border: 'none', background: 'var(--accent)', color: 'var(--bg)', borderRadius: 8, cursor: 'pointer' }}>我知道了</button>
            </div>
          </div>
        </div>
      )}

      {/* Message Modal */}
      {showMsgModal && msgTarget && (
        <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'rgba(0,0,0,0.5)', zIndex: 100, display: 'flex', alignItems: 'center', justifyContent: 'center' }}
          onClick={() => setShowMsgModal(false)}>
          <div style={{ background: 'var(--card)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)', padding: 16, width: '90%', maxWidth: 340 }}
            onClick={e => e.stopPropagation()}>
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 12, color: 'var(--text)' }}>传信给 {msgTarget.name}</div>
            <textarea value={msgText} onChange={e => setMsgText(e.target.value)} placeholder="写点什么..." autoFocus
              style={{ width: '100%', height: 60, background: 'var(--bg)', color: 'var(--text)', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)', padding: 8, fontSize: 12, resize: 'none', fontFamily: 'var(--font)', outline: 'none' }} />
            {inventory.length > 0 && (
              <div style={{ marginTop: 8 }}>
                <div style={{ fontSize: 9, color: 'var(--text-dim)', marginBottom: 4 }}>附带物品：</div>
                <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}>
                  <span onClick={() => setMsgGiftItem('')} style={{ padding: '2px 6px', fontSize: 9, cursor: 'pointer', background: !msgGiftItem ? 'var(--accent-dim)' : 'transparent', color: !msgGiftItem ? 'var(--accent)' : 'var(--text-dim)', border: '1px solid var(--border)', borderRadius: 8 }}>无</span>
                  {inventory.map((item, i) => (
                    <span key={i} onClick={() => setMsgGiftItem(item)} style={{ padding: '2px 6px', fontSize: 9, cursor: 'pointer', background: msgGiftItem === item ? 'var(--accent-dim)' : 'transparent', color: msgGiftItem === item ? 'var(--accent)' : 'var(--text-dim)', border: '1px solid var(--border)', borderRadius: 8 }}>{item}</span>
                  ))}
                </div>
              </div>
            )}
            {mystery && mystery.clues.filter(c => c.found).length > 0 && (
              <div style={{ marginTop: 8 }}>
                <div style={{ fontSize: 9, color: 'var(--text-dim)', marginBottom: 4 }}>分享线索：</div>
                <div style={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}>
                  <span onClick={() => setMsgShareClueId('')} style={{ padding: '2px 6px', fontSize: 9, cursor: 'pointer', background: !msgShareClueId ? 'var(--accent-dim)' : 'transparent', color: !msgShareClueId ? 'var(--accent)' : 'var(--text-dim)', border: '1px solid var(--border)', borderRadius: 8 }}>无</span>
                  {mystery.clues.filter(c => c.found).map(c => (
                    <span key={c.id} onClick={() => setMsgShareClueId(c.id)} style={{ padding: '2px 6px', fontSize: 9, cursor: 'pointer', background: msgShareClueId === c.id ? '#8090c030' : 'transparent', color: msgShareClueId === c.id ? '#8090c0' : 'var(--text-dim)', border: '1px solid var(--border)', borderRadius: 8 }}>{c.clueText.slice(0, 12)}</span>
                  ))}
                </div>
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, marginTop: 12, justifyContent: 'flex-end' }}>
              <button onClick={() => setShowMsgModal(false)} style={{ padding: '6px 16px', fontSize: 11, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-secondary)', borderRadius: 8, cursor: 'pointer' }}>取消</button>
              <button onClick={handleSendMessage} disabled={!msgText.trim() && !msgGiftItem} style={{ padding: '6px 16px', fontSize: 11, border: 'none', background: 'var(--accent)', color: 'var(--bg)', borderRadius: 8, cursor: 'pointer', opacity: (!msgText.trim() && !msgGiftItem) ? 0.4 : 1 }}>发送</button>
            </div>
          </div>
        </div>
      )}

      <style>{`
        .acting-spinner { width: 36px; height: 36px; margin: 0 auto; border: 2px solid var(--border); border-top-color: var(--accent); border-radius: 50%; animation: spin 0.8s linear infinite; }
        @keyframes fadeOut { from { opacity: 1; } to { opacity: 0; } }
      `}</style>
    </>
  )
}
