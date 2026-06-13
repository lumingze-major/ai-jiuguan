import { useState, useEffect } from 'react'
import { api, JoinByCodeResult } from '../api/client'
import type { Room, RoomSuggestion, CharacterSuggestion } from '../types'

interface RoomPageProps {
  onJoin: () => void
}

const GENDER_OPTIONS = ['男', '女', '其他']
const PERSONALITY_OPTIONS = ['谨慎', '好奇', '勇敢', '沉默', '健谈', '直觉敏锐', '孤僻', '活泼', '冷静', '暴躁', '善良', '精明', '浪漫', '务实']
const MAX_PERSONALITY = 4
const MAX_ROOM_NAME = 20
const MAX_CHAR_NAME = 10

export default function RoomPage({ onJoin }: RoomPageProps) {
  const [tab, setTab] = useState<'created' | 'joined'>('created')
  const [createdRooms, setCreatedRooms] = useState<Room[]>([])
  const [joinedRooms, setJoinedRooms] = useState<Room[]>([])
  const [loading, setLoading] = useState(true)
  const [showCreate, setShowCreate] = useState(false)
  const [nameInput, setNameInput] = useState('')
  const [generating, setGenerating] = useState(false)
  const [suggestions, setSuggestions] = useState<RoomSuggestion[]>([])
  const [selectedSuggestion, setSelectedSuggestion] = useState<RoomSuggestion | null>(null)
  const [creating, setCreating] = useState(false)

  // Join by code
  const [showJoin, setShowJoin] = useState(false)
  const [joinCodeInput, setJoinCodeInput] = useState('')
  const [joinError, setJoinError] = useState('')
  const [joinResult, setJoinResult] = useState<JoinByCodeResult | null>(null)

  // Char creation flow
  const [showCharForm, setShowCharForm] = useState(false)
  const [selectedRoom, setSelectedRoom] = useState<Room | null>(null)
  const [charStep, setCharStep] = useState<'input' | 'pick' | 'done'>('input')
  const [charName, setCharName] = useState('')
  const [charGender, setCharGender] = useState('男')
  const [charPersonality, setCharPersonality] = useState<string[]>([])
  const [charIdentity, setCharIdentity] = useState('')
  const [charSuggestions, setCharSuggestions] = useState<CharacterSuggestion[]>([])
  const [charGenerating, setCharGenerating] = useState(false)
  const [selectedCharSuggestion, setSelectedCharSuggestion] = useState<CharacterSuggestion | null>(null)
  const [charError, setCharError] = useState('')

  // Share code dialog
  const [shareCode, setShareCode] = useState('')
  const [showShare, setShowShare] = useState(false)
  const [copied, setCopied] = useState(false)

  const loadRooms = async () => {
    setLoading(true)
    try {
      const [created, joined] = await Promise.all([
        api.getMyRooms('created'),
        api.getMyRooms('joined'),
      ])
      setCreatedRooms(created)
      setJoinedRooms(joined)
    } catch { }
    setLoading(false)
  }

  useEffect(() => { loadRooms() }, [])

  // P0-4: Check if user already has a character in the room before forcing creation
  const handleJoinRoom = async (room: Room) => {
    localStorage.setItem('currentRoomId', room.id)
    localStorage.setItem('currentRoomName', room.name)

    try {
      const characters = await api.getMyCharacters()
      const existingChar = characters.find(c => c.roomId === room.id)
      if (existingChar) {
        // Already have a character in this room — switch directly
        localStorage.setItem('currentCharacterId', existingChar.id)
        localStorage.setItem('currentCharacterName', existingChar.name)
        onJoin()
        return
      }
    } catch { }

    // No existing character, show creation form
    setSelectedRoom(room)
    setCharStep('input')
    setCharName('')
    setCharGender('男')
    setCharPersonality([])
    setCharIdentity('')
    setCharSuggestions([])
    setSelectedCharSuggestion(null)
    setCharError('')
    setShowCharForm(true)
  }

  // P1-7: On character creation failure, show error instead of fake ID
  const handleCreateChar = async () => {
    if (!selectedCharSuggestion) return
    const name = charName.trim() || localStorage.getItem('userName') || '旅人'
    setCreating(true)
    setCharError('')
    try {
      const char = await api.createCharacter({
        roomId: selectedRoom!.id,
        name,
        gender: charGender,
        identity: selectedCharSuggestion.identity,
        personality: selectedCharSuggestion.personality,
        background: selectedCharSuggestion.background,
        goal: selectedCharSuggestion.goal,
        age: selectedCharSuggestion.age,
        appearance: selectedCharSuggestion.appearance,
        secrets: selectedCharSuggestion.secrets,
        initialItems: selectedCharSuggestion.initialItems,
      } as any)
      localStorage.setItem('currentCharacterId', char.id)
      localStorage.setItem('currentCharacterName', char.name)
      setShowCharForm(false)
      setSelectedRoom(null)
      setCharName('')
      setCreating(false)
      onJoin()
    } catch (e: any) {
      setCreating(false)
      setCharError(e?.message || '角色创建失败，请稍后重试')
    }
  }

  const generateCharSuggestions = async () => {
    if (!charName.trim()) { setCharError('请输入角色姓名'); return }
    if (charPersonality.length < 2) { setCharError('请至少选择2个性格特质'); return }
    setCharGenerating(true)
    setCharSuggestions([])
    setCharError('')
    try {
      const result = await api.generateCharacterSuggestions({
        roomId: selectedRoom!.id,
        name: charName.trim(),
        gender: charGender,
        personality: charPersonality,
        identity: charIdentity,
      })
      if (result && result.length > 0) {
        setCharSuggestions(result.slice(0, 3))
        setCharStep('pick')
      } else {
        setCharError('生成失败，请重试')
      }
    } catch (e: any) {
      // Fallback suggestions on API error
      setCharSuggestions([
        { personality: [...charPersonality, '沉默'], background: '来历不明的旅人，带着一封没有署名的信。', goal: '寻找解开信的秘密的人。', identity: '神秘旅人', appearance: '中等身材，眼神警惕。', age: '28岁', secrets: ['信中提到一个不该存在的名字'], brief: '一封匿名信，一个不该存在的名字' },
        { personality: [...charPersonality, '健谈'], background: '从远方来的行商，听说此地有奇特的货物。', goal: '打探关于一件失踪货物的消息。', identity: '游方商人', appearance: '衣着整洁，手指有薄茧。', age: '35岁', secrets: ['那件货物是一本禁书'], brief: '以经商为名，寻找一本禁书' },
        { personality: [...charPersonality, '孤僻'], background: '曾是某组织的信使，因任务失败流落至此。', goal: '找到组织留下的情报站。', identity: '落魄信使', appearance: '风尘仆仆，压低帽檐。', age: '42岁', secrets: ['任务失败是有人出卖了他'], brief: '一个等信的人，一个背叛的谜' },
      ])
      setCharStep('pick')
    }
    setCharGenerating(false)
  }

  // P1-9: Personality max limit
  const togglePersonality = (p: string) => {
    setCharPersonality(prev => {
      if (prev.includes(p)) return prev.filter(x => x !== p)
      if (prev.length >= MAX_PERSONALITY) return prev
      return [...prev, p]
    })
  }

  const startCreate = () => {
    setShowCreate(true)
    setShowJoin(false)
    setSuggestions([])
    setNameInput('')
    setSelectedSuggestion(null)
    setShareCode('')
  }

  const startJoin = () => {
    setShowJoin(true)
    setShowCreate(false)
    setJoinCodeInput('')
    setJoinError('')
    setJoinResult(null)
  }

  const confirmName = async () => {
    if (!nameInput.trim()) return
    setGenerating(true)
    setSuggestions([])
    try {
      const result = await api.generateRoomSuggestions(nameInput.trim())
      setSuggestions(result.slice(0, 3))
    } catch {
      setSuggestions([
        { name: nameInput + '·古风', setting: '一座繁华古城中的神秘客栈，各色人物在此交汇', style: '古风·悬疑', firstScene: '你推开雕花的木门，迎面而来的是热闹的人声和茶香。' },
        { name: nameInput + '·新界', setting: '未来都市边缘的秘密酒吧，藏匿着各方势力的暗流', style: '赛博朋克·谍影', firstScene: '霓虹灯在雨中闪烁，你推开金属门，低沉的电子音乐扑面而来。' },
        { name: nameInput + '·林间', setting: '幽深森林中的猎人小屋，迷雾中隐藏着古老的秘密', style: '西幻·探索', firstScene: '壁炉里的火焰噼啪作响，木屋外传来狼嚎声。' },
      ])
    }
    setGenerating(false)
  }

  const chooseSuggestion = async (s: RoomSuggestion) => {
    if (creating) return
    setSelectedSuggestion(s)
    setCreating(true)
    try {
      const room = await api.createRoom({ name: s.name, setting: s.setting, style: s.style, maxPlayers: 6 })
      setShareCode(room.joinCode || '')
      setCreatedRooms(prev => [room, ...prev])
      setShowCreate(false)
      setSuggestions([])
      setSelectedSuggestion(null)
      setNameInput('')
      setShowShare(true)
      setSelectedRoom(room)
    } catch { }
    setCreating(false)
  }

  const handleCloseShare = () => {
    setShowShare(false)
    setShareCode('')
    setShowCharForm(true)
  }

  // P2-18: Copy share code
  const copyShareCode = () => {
    navigator.clipboard.writeText(shareCode).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }).catch(() => {})
  }

  // P1-9: Join code validation
  const doJoinByCode = async () => {
    const code = joinCodeInput.trim()
    if (code.length !== 6) {
      setJoinError('加入码应为6位')
      return
    }
    setJoinError('')
    setJoinResult(null)
    try {
      const result = await api.joinByCode(code)
      setJoinResult(result)
    } catch (e: any) {
      setJoinError(e?.message || '加入码无效，请检查后重试')
    }
  }

  const handleJoinResult = async () => {
    if (!joinResult) return
    const room: Room = {
      id: joinResult.roomId,
      name: joinResult.roomName,
      setting: joinResult.roomSetting,
      style: joinResult.roomStyle,
      playerCount: joinResult.playerCount,
      maxPlayers: joinResult.maxPlayers,
      timezone: 'Asia/Shanghai',
      currentDate: new Date().toISOString().slice(0, 10),
      createdAt: new Date().toISOString()
    }
    localStorage.setItem('currentRoomId', room.id)
    localStorage.setItem('currentRoomName', room.name)

    // Check if user already has a character in this room
    if (joinResult.existingCharacterId) {
      localStorage.setItem('currentCharacterId', joinResult.existingCharacterId)
      // We don't have the name, but onJoin will re-sync from localStorage
      onJoin()
      return
    }

    setSelectedRoom(room)
    setShowCharForm(true)
    setShowJoin(false)
    setJoinResult(null)
  }

  if (loading) {
    return (
      <>
        {[1, 2, 3].map(i => (
          <div key={i} className="room-card skeleton" style={{ animation: `fadeUp 0.35s ease-out ${i * 0.1}s both` }}>
            <div className="skeleton-line" style={{ width: '40%', marginBottom: 8 }}></div>
            <div className="skeleton-line" style={{ width: '80%' }}></div>
            <div className="skeleton-line" style={{ width: '50%' }}></div>
          </div>
        ))}
      </>
    )
  }

  const currentRooms = tab === 'created' ? createdRooms : joinedRooms

  return (
    <>
      {/* Share code dialog with copy button */}
      {showShare && (
        <div className="result-overlay active" style={{ zIndex: 200 }}>
          <div className="result-backdrop" onClick={handleCloseShare}></div>
          <div className="result-panel" style={{ textAlign: 'center', paddingTop: 24 }}>
            <div className="result-handle"></div>
            <div className="result-header" style={{ justifyContent: 'center' }}>
              <span className="result-label">房间已创建</span>
            </div>
            <div style={{ padding: '10px 0', color: 'var(--text-secondary)', fontSize: 12 }}>
              分享加入码给你的朋友
            </div>
            <div style={{
              fontSize: 28, fontWeight: 700, letterSpacing: 6, padding: '16px 0',
              color: 'var(--accent)', fontFamily: 'monospace'
            }}>
              {shareCode}
            </div>
            {/* P2-18: Copy button */}
            <button className="copy-btn" onClick={copyShareCode}>
              {copied ? '已复制 ✓' : '复制加入码'}
            </button>
            <button className="result-continue" onClick={handleCloseShare} style={{ marginTop: 10 }}>创建角色，进入故事</button>
          </div>
        </div>
      )}

      {/* Character creation */}
      {showCharForm && selectedRoom && (
        <div className="result-overlay active" style={{ zIndex: 200 }}>
          <div className="result-backdrop" onClick={() => !creating && setShowCharForm(false)}></div>
          <div className="result-panel" style={{ paddingTop: 24 }}>
            <div className="result-handle"></div>

            {charStep === 'input' && (
              <>
                <div className="result-header" style={{ justifyContent: 'center', marginBottom: 10 }}>
                  <span className="result-label">塑造你的角色</span>
                </div>
                <div style={{ padding: '0 0 12px', color: 'var(--text-secondary)', fontSize: 11, textAlign: 'center' }}>
                  你即将进入「{selectedRoom.name}」
                </div>

                {/* Name with max length */}
                <input value={charName} onChange={e => setCharName(e.target.value.slice(0, MAX_CHAR_NAME))}
                  placeholder="角色姓名" autoFocus
                  style={{ width: '100%', padding: '10px 12px', borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)',
                    fontSize: 14, fontFamily: 'var(--font)', marginBottom: 10, outline: 'none' }}
                />

                {/* Gender */}
                <div style={{ fontSize: 10, color: 'var(--text-dim)', marginBottom: 6 }}>性别</div>
                <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}>
                  {GENDER_OPTIONS.map(g => (
                    <button key={g} onClick={() => setCharGender(g)} style={{
                      flex: 1, padding: '8px', fontSize: 12, cursor: 'pointer', fontFamily: 'var(--font)',
                      background: charGender === g ? 'var(--accent-dim)' : 'var(--bg)',
                      color: charGender === g ? 'var(--accent)' : 'var(--text-secondary)',
                      border: `1px solid ${charGender === g ? 'var(--accent-line)' : 'var(--border)'}`,
                      borderRadius: 'var(--radius-sm)', transition: 'all 0.15s'
                    }}>{g}</button>
                  ))}
                </div>

                {/* Personality with max limit */}
                <div style={{ fontSize: 10, color: 'var(--text-dim)', marginBottom: 6 }}>
                  性格（选择 2-{MAX_PERSONALITY} 个{charPersonality.length >= MAX_PERSONALITY ? '，已达上限' : ''}）
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 10 }}>
                  {PERSONALITY_OPTIONS.map(p => {
                    const isSelected = charPersonality.includes(p)
                    const isMaxed = charPersonality.length >= MAX_PERSONALITY && !isSelected
                    return (
                      <button key={p} onClick={() => togglePersonality(p)} style={{
                        padding: '4px 10px', fontSize: 10, cursor: isMaxed ? 'default' : 'pointer', fontFamily: 'var(--font)',
                        background: isSelected ? 'var(--accent-dim)' : 'var(--bg)',
                        color: isSelected ? 'var(--accent)' : isMaxed ? 'var(--text-dim)' : 'var(--text-secondary)',
                        border: `1px solid ${isSelected ? 'var(--accent-line)' : 'var(--border)'}`,
                        borderRadius: 12, transition: 'all 0.15s',
                        opacity: isMaxed ? 0.4 : 1,
                      }}>{p}</button>
                    )
                  })}
                </div>

                {/* Identity hint */}
                <input value={charIdentity} onChange={e => setCharIdentity(e.target.value)}
                  placeholder="身份来源（可选，如'退伍军人、游方郎中、落魄书生'）"
                  style={{ width: '100%', padding: '10px 12px', borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)',
                    fontSize: 12, fontFamily: 'var(--font)', marginBottom: 12, outline: 'none' }}
                />

                <button onClick={generateCharSuggestions}
                  style={{
                    width: '100%', padding: '10px', fontSize: 12, cursor: 'pointer', fontFamily: 'var(--font)',
                    background: charName.trim() && charPersonality.length >= 2 ? 'var(--accent-dim)' : 'var(--bg)',
                    color: charName.trim() && charPersonality.length >= 2 ? 'var(--accent)' : 'var(--text-dim)',
                    border: `1px solid ${charName.trim() && charPersonality.length >= 2 ? 'var(--accent-line)' : 'var(--border)'}`,
                    borderRadius: 'var(--radius-sm)', transition: 'all 0.15s'
                  }}
                  disabled={charGenerating}
                >{charGenerating ? '生成中...' : '生成角色背景'}</button>
                {charError && charStep === 'input' && (
                  <div style={{ fontSize: 10, color: '#e07050', textAlign: 'center', marginTop: 6 }}>{charError}</div>
                )}
              </>
            )}

            {charGenerating && (
              <div style={{ textAlign: 'center', padding: '30px 0' }}>
                <div style={{ display: 'inline-block', width: 28, height: 28, border: '2px solid var(--border)', borderTopColor: 'var(--accent)', borderRadius: '50%', animation: 'spin 0.9s linear infinite', marginBottom: 12 }}></div>
                <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>AI 正在为你设计角色...</div>
              </div>
            )}

            {!charGenerating && charStep === 'pick' && charSuggestions.length > 0 && (
              <>
                <div className="result-header" style={{ justifyContent: 'center', marginBottom: 8 }}>
                  <span className="result-label">选择你的角色设定</span>
                </div>
                <div style={{ maxHeight: 340, overflowY: 'auto', paddingRight: 4, marginBottom: 8 }}>
                  {charSuggestions.map((s, i) => (
                    <div key={i} onClick={() => setSelectedCharSuggestion(s)}
                      style={{
                        padding: '10px', marginBottom: 8, cursor: 'pointer', borderRadius: 'var(--radius-sm)',
                        background: selectedCharSuggestion === s ? 'var(--accent-dim)' : 'var(--bg)',
                        border: `1px solid ${selectedCharSuggestion === s ? 'var(--accent-line)' : 'var(--border)'}`,
                        transition: 'all 0.15s',
                        opacity: selectedCharSuggestion && selectedCharSuggestion !== s ? 0.4 : 1,
                      }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                        <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--accent)' }}>{s.identity}</span>
                        <span style={{ fontSize: 10, color: 'var(--text-dim)' }}>{s.age}</span>
                      </div>
                      <div style={{ fontSize: 10, color: 'var(--text-secondary)', marginBottom: 4, fontStyle: 'italic' }}>「{s.brief}」</div>
                      <div style={{ fontSize: 10, color: 'var(--text-dim)', lineHeight: 1.6, marginBottom: 4 }}>{s.appearance}</div>
                      <div style={{ fontSize: 10, color: 'var(--text-dim)', lineHeight: 1.6 }}>{s.background.slice(0, 100)}{s.background.length > 100 ? '...' : ''}</div>
                      <div style={{ display: 'flex', gap: 3, marginTop: 6 }}>
                        {s.personality.map(p => (
                          <span key={p} style={{ padding: '1px 6px', fontSize: 9, background: 'var(--accent-dim)', color: 'var(--accent)', borderRadius: 8 }}>{p}</span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
                {/* P1-7: Show error message instead of fake ID */}
                {charError && (
                  <div style={{ fontSize: 10, color: '#e07050', textAlign: 'center', marginBottom: 8, padding: '6px 10px', background: 'rgba(224,112,80,0.08)', borderRadius: 'var(--radius-sm)' }}>{charError}</div>
                )}
                <div style={{ display: 'flex', gap: 8 }}>
                  <button onClick={() => { setCharStep('input'); setCharSuggestions([]); setSelectedCharSuggestion(null); setCharError('') }}
                    style={{ flex: 1, padding: '10px', fontSize: 11, cursor: 'pointer', fontFamily: 'var(--font)',
                      background: 'transparent', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)',
                      color: 'var(--text-dim)' }}>返回修改</button>
                  <button onClick={handleCreateChar}
                    style={{
                      flex: 2, padding: '10px', fontSize: 11, cursor: selectedCharSuggestion && !creating ? 'pointer' : 'default', fontFamily: 'var(--font)',
                      background: selectedCharSuggestion ? 'var(--accent-dim)' : 'var(--bg)',
                      color: selectedCharSuggestion ? 'var(--accent)' : 'var(--text-dim)',
                      border: `1px solid ${selectedCharSuggestion ? 'var(--accent-line)' : 'var(--border)'}`,
                      borderRadius: 'var(--radius-sm)', transition: 'all 0.15s'
                    }}
                    disabled={!selectedCharSuggestion || creating}
                  >{creating ? '创建中...' : '确认选择，进入故事'}</button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Tabs */}
      <div style={{ display: 'flex', gap: 0, marginBottom: 16, background: 'var(--card)', borderRadius: 'var(--radius-sm)', overflow: 'hidden', border: '1px solid var(--border)' }}>
        <button onClick={() => setTab('created')} style={{
          flex: 1, padding: '10px', fontSize: 12, cursor: 'pointer', fontFamily: 'var(--font)',
          background: tab === 'created' ? 'var(--accent-dim)' : 'transparent',
          color: tab === 'created' ? 'var(--accent)' : 'var(--text-secondary)',
          border: 'none', fontWeight: tab === 'created' ? 600 : 400,
          transition: 'all 0.2s'
        }}>
          我的房间 {createdRooms.length > 0 && `(${createdRooms.length})`}
        </button>
        <button onClick={() => setTab('joined')} style={{
          flex: 1, padding: '10px', fontSize: 12, cursor: 'pointer', fontFamily: 'var(--font)',
          background: tab === 'joined' ? 'var(--accent-dim)' : 'transparent',
          color: tab === 'joined' ? 'var(--accent)' : 'var(--text-secondary)',
          border: 'none', fontWeight: tab === 'joined' ? 600 : 400,
          transition: 'all 0.2s'
        }}>
          已加入 {joinedRooms.length > 0 && `(${joinedRooms.length})`}
        </button>
      </div>

      <div className="section-sub" style={{ fontSize: 11, marginBottom: 12 }}>
        {tab === 'created' ? '你创建的房间，分享加入码给你的朋友' : '你通过加入码加入的房间'}
      </div>

      {currentRooms.length === 0 && (
        <div className="tl-empty" style={{ textAlign: 'center', padding: '30px 0' }}>
          <div style={{ fontSize: 12, color: 'var(--text-dim)', marginBottom: 16 }}>
            {tab === 'created' ? '你还没有创建过房间' : '还没有通过加入码加入房间'}
          </div>
        </div>
      )}
      {currentRooms.map((room, i) => (
        <div key={room.id} className="room-card" style={{ animation: `fadeUp 0.35s ease-out ${i * 0.08}s both` }} onClick={() => handleJoinRoom(room)}>
          <div className="room-name">{room.name}</div>
          <div className="room-setting">{room.setting}</div>
          <div className="room-meta">
            <span>{room.style}</span>
            <span>{room.playerCount}/{room.maxPlayers} 人</span>
            {tab === 'created' && room.joinCode && (
              <span style={{ fontFamily: 'monospace', fontSize: 10, color: 'var(--accent)' }}>加入码: {room.joinCode}</span>
            )}
          </div>
        </div>
      ))}

      {/* Create room flow */}
      {showCreate ? (
        <div style={{ animation: 'fadeUp 0.35s ease-out both' }}>
          {!generating && suggestions.length === 0 && (
            <div className="room-create" style={{ borderStyle: 'solid', cursor: 'default' }}>
              <input
                value={nameInput} onChange={e => setNameInput(e.target.value.slice(0, MAX_ROOM_NAME))}
                onKeyDown={e => e.key === 'Enter' && confirmName()}
                placeholder={`输入房间名（最多${MAX_ROOM_NAME}字），AI将为你生成世界...`} autoFocus
                style={{
                  width: '100%', padding: '8px 12px', borderRadius: 'var(--radius-sm)',
                  background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)',
                  fontSize: 14, fontFamily: 'var(--font)', outline: 'none', marginBottom: 8
                }}
              />
              <div style={{ display: 'flex', gap: 8 }}>
                <button onClick={confirmName} disabled={generating || !nameInput.trim()} style={{ flex: 1, padding: '8px', background: nameInput.trim() ? 'var(--accent-dim)' : 'var(--bg)', border: `1px solid ${nameInput.trim() ? 'var(--accent-line)' : 'var(--border)'}`, borderRadius: 'var(--radius-sm)', color: nameInput.trim() ? 'var(--accent)' : 'var(--text-dim)', fontSize: 12, cursor: nameInput.trim() ? 'pointer' : 'default', fontFamily: 'var(--font)' }}>生成世界观</button>
                <button onClick={() => { setShowCreate(false); setSuggestions([]); setNameInput('') }} style={{ flex: 1, padding: '8px', background: 'transparent', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)', color: 'var(--text-dim)', fontSize: 12, cursor: 'pointer', fontFamily: 'var(--font)' }}>取消</button>
              </div>
            </div>
          )}
          {generating && (
            <div className="room-create" style={{ borderStyle: 'solid', cursor: 'default', textAlign: 'center', padding: '20px' }}>
              <div style={{ display: 'inline-block', width: 24, height: 24, border: '2px solid var(--border)', borderTopColor: 'var(--accent)', borderRadius: '50%', animation: 'spin 0.9s linear infinite', marginBottom: 10 }}></div>
              <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>AI 正在为你设计世界...</div>
            </div>
          )}
          {suggestions.length > 0 && (
            <div style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 10, color: 'var(--text-secondary)', marginBottom: 8, letterSpacing: 0.5 }}>选择你喜欢的世界观</div>
              {suggestions.map((s, i) => (
                <div key={i} className="room-card" style={{
                  cursor: 'pointer',
                  border: selectedSuggestion === s ? '1px solid var(--accent-line)' : undefined,
                  animation: `fadeUp 0.35s ease-out ${i * 0.1}s both`,
                  opacity: selectedSuggestion && selectedSuggestion !== s ? 0.5 : 1,
                  transition: 'opacity 0.2s'
                }} onClick={() => !creating && chooseSuggestion(s)}>
                  <div className="room-name" style={{ fontSize: 14 }}>{s.name}</div>
                  <div className="room-setting" style={{ fontSize: 11 }}>{s.setting}</div>
                  <div className="room-meta" style={{ marginTop: 8 }}>
                    <span>{s.style}</span>
                    {selectedSuggestion === s && <span style={{ color: 'var(--accent)' }}>已选择 ✓</span>}
                  </div>
                  {s.firstScene && (
                    <div style={{ marginTop: 8, fontSize: 10, color: 'var(--text-dim)', lineHeight: 1.6, fontStyle: 'italic', borderTop: '1px solid var(--border)', paddingTop: 8 }}>
                      「{s.firstScene}」
                    </div>
                  )}
                </div>
              ))}
              <button onClick={() => { setSuggestions([]); setSelectedSuggestion(null) }}
                style={{ width: '100%', padding: '8px', background: 'transparent', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)', color: 'var(--text-dim)', fontSize: 12, cursor: 'pointer', fontFamily: 'var(--font)', marginTop: 6 }}>
                重新生成
              </button>
            </div>
          )}
        </div>
      ) : null}

      {/* Join by code */}
      {showJoin && (
        <div style={{ animation: 'fadeUp 0.35s ease-out both', marginBottom: 12 }}>
          <div className="room-create" style={{ borderStyle: 'solid', cursor: 'default' }}>
            {!joinResult ? (
              <>
                <input
                  value={joinCodeInput} onChange={e => setJoinCodeInput(e.target.value.toUpperCase().slice(0, 6))}
                  onKeyDown={e => e.key === 'Enter' && doJoinByCode()}
                  placeholder="输入6位加入码" autoFocus
                  maxLength={6}
                  style={{
                    width: '100%', padding: '8px 12px', borderRadius: 'var(--radius-sm)',
                    background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)',
                    fontSize: 16, fontFamily: 'monospace', outline: 'none', letterSpacing: 4,
                    marginBottom: 8, textAlign: 'center'
                  }}
                />
                {joinError && <div style={{ fontSize: 10, color: '#e07050', marginBottom: 8, textAlign: 'center' }}>{joinError}</div>}
                <div style={{ display: 'flex', gap: 8 }}>
                  <button onClick={doJoinByCode} disabled={joinCodeInput.trim().length !== 6} style={{ flex: 1, padding: '8px', background: joinCodeInput.trim().length === 6 ? 'var(--accent-dim)' : 'var(--bg)', border: `1px solid ${joinCodeInput.trim().length === 6 ? 'var(--accent-line)' : 'var(--border)'}`, borderRadius: 'var(--radius-sm)', color: joinCodeInput.trim().length === 6 ? 'var(--accent)' : 'var(--text-dim)', fontSize: 12, cursor: joinCodeInput.trim().length === 6 ? 'pointer' : 'default', fontFamily: 'var(--font)' }}>加入房间</button>
                  <button onClick={() => { setShowJoin(false); setJoinResult(null); setJoinCodeInput('') }} style={{ flex: 1, padding: '8px', background: 'transparent', border: '1px solid var(--border)', borderRadius: 'var(--radius-sm)', color: 'var(--text-dim)', fontSize: 12, cursor: 'pointer', fontFamily: 'var(--font)' }}>取消</button>
                </div>
              </>
            ) : (
              <div style={{ textAlign: 'center' }}>
                <div style={{ fontSize: 14, color: 'var(--accent)', marginBottom: 4 }}>{joinResult.roomName}</div>
                <div style={{ fontSize: 11, color: 'var(--text-dim)', marginBottom: 12 }}>{joinResult.roomSetting}</div>
                <div style={{ fontSize: 10, color: 'var(--text-secondary)', marginBottom: 12 }}>
                  {joinResult.playerCount}/{joinResult.maxPlayers} 人 · {joinResult.roomStyle}
                </div>
                <button onClick={handleJoinResult} style={{ width: '100%', padding: '10px', background: 'var(--accent-dim)', border: '1px solid var(--accent-line)', borderRadius: 'var(--radius-sm)', color: 'var(--accent)', fontSize: 12, cursor: 'pointer', fontFamily: 'var(--font)' }}>
                  {joinResult.existingCharacterId ? '直接进入' : '进入这个房间'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Bottom actions */}
      <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
        <div className="room-create" style={{ flex: 1, animation: 'fadeUp 0.35s ease-out 0.2s both' }} onClick={startCreate}>
          <span className="plus">+</span>
          <span className="label">创建房间</span>
        </div>
        <div className="room-create" style={{ flex: 1, animation: 'fadeUp 0.35s ease-out 0.25s both' }} onClick={startJoin}>
          <span className="plus" style={{ fontSize: 14 }}>⌂</span>
          <span className="label">加入码</span>
        </div>
      </div>
    </>
  )
}
