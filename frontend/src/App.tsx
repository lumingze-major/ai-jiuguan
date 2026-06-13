import { useState, useEffect } from 'react'
import StoryPage from './pages/StoryPage'
import RoomPage from './pages/RoomPage'
import LogPage from './pages/LogPage'
import './App.css'

type Page = 'story' | 'room' | 'log'

function genId(): string {
  return Math.random().toString(36).slice(2, 10)
}

function ensureUser(): { id: string; name: string } {
  let id = localStorage.getItem('userId')
  if (!id) {
    id = 'user_' + genId()
    localStorage.setItem('userId', id)
  }
  const name = localStorage.getItem('userName') || ''
  return { id, name }
}

export default function App() {
  const [page, setPage] = useState<Page>('story')
  const [time, setTime] = useState('')
  const [userName, setUserName] = useState(localStorage.getItem('userName') || '')
  const [showNameDialog, setShowNameDialog] = useState(!userName)
  const [nameInput, setNameInput] = useState('')

  const [charId, setCharId] = useState(localStorage.getItem('currentCharacterId') || '')
  const [charName, setCharName] = useState(localStorage.getItem('currentCharacterName') || '')
  const [roomId, setRoomId] = useState(localStorage.getItem('currentRoomId') || '')
  const [roomName, setRoomName] = useState(localStorage.getItem('currentRoomName') || '浮生剧场')

  useEffect(() => {
    ensureUser()
    const update = () => {
      const now = new Date()
      setTime(String(now.getHours()).padStart(2,'0') + ':' + String(now.getMinutes()).padStart(2,'0'))
    }
    update()
    const id = setInterval(update, 1000)
    return () => clearInterval(id)
  }, [])

  const handleSetName = () => {
    const name = nameInput.trim() || '旅人'
    localStorage.setItem('userName', name)
    setUserName(name)
    setShowNameDialog(false)
  }

  const switchChar = (id: string, name: string) => {
    localStorage.setItem('currentCharacterId', id)
    localStorage.setItem('currentCharacterName', name)
    setCharId(id)
    setCharName(name)
  }

  const handleRoomJoin = () => {
    setRoomId(localStorage.getItem('currentRoomId') || '')
    setRoomName(localStorage.getItem('currentRoomName') || '浮生剧场')
    setCharId(localStorage.getItem('currentCharacterId') || '')
    setCharName(localStorage.getItem('currentCharacterName') || '')
    setPage('story')
  }

  const displayName = userName || '旅人'

  const navItems: { key: Page; icon: string; label: string }[] = [
    { key: 'story', icon: '◇', label: '故事' },
    { key: 'room', icon: '□', label: '房间' },
    { key: 'log', icon: '○', label: '记录' },
  ]

  return (
    <>
      {showNameDialog && (
        <div className="result-overlay active" style={{ zIndex: 200 }}>
          <div className="result-backdrop"></div>
          <div className="result-panel" style={{ textAlign: 'center', paddingTop: 24 }}>
            <div className="result-handle"></div>
            <div style={{ padding: '10px 0 16px', color: 'var(--text-secondary)', fontSize: 13, fontWeight: 600 }}>
              欢迎来到浮生剧场
            </div>
            <div style={{ padding: '0 0 16px', color: 'var(--text-dim)', fontSize: 11, lineHeight: 1.8 }}>
              在这座由文字编织的剧场里<br />你的每一个选择都在书写故事
            </div>
            <input
              value={nameInput}
              onChange={e => setNameInput(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && handleSetName()}
              placeholder="输入你的名字..."
              style={{
                width: '100%', padding: '12px 14px', borderRadius: 'var(--radius-sm)',
                background: 'var(--bg)', border: '1px solid var(--border)', color: 'var(--text)',
                fontSize: 15, fontFamily: 'var(--font)', marginBottom: 12, outline: 'none'
              }}
              autoFocus
            />
            <button className="result-continue" onClick={handleSetName}>开始旅程</button>
          </div>
        </div>
      )}

      <div id="ambient">
        <div className="glow" style={{width:200,height:200,background:'var(--accent)',left:-80,top:'5%'}}></div>
        <div className="glow" style={{width:160,height:160,background:'#a89ac9',right:-60,top:'35%'}}></div>
      </div>
      <div className="app">
        <header className="header">
          <div className="header-left" onClick={() => setPage('room')}>
            <div className="header-avatar">{displayName[0]}</div>
            <div>
              <div className="header-name">{roomName}</div>
              <div className="header-sub">
                {charName || displayName}
                {roomId ? ' · 游戏中' : ' · 请选择房间'}
              </div>
            </div>
          </div>
          <div className="header-right">
            <span className="header-time">{time}</span>
            <div className="header-dot"></div>
          </div>
        </header>

        <div className="main" id="main-scroll">
          <div style={{ display: page === 'story' ? 'contents' : 'none' }}>
            <StoryPage charId={charId} charName={charName} onSwitchChar={switchChar} />
          </div>
          <div style={{ display: page === 'room' ? 'contents' : 'none' }}>
            <RoomPage onJoin={handleRoomJoin} />
          </div>
          <div style={{ display: page === 'log' ? 'contents' : 'none' }}>
            <LogPage charId={charId} roomId={roomId} roomName={roomName} />
          </div>
        </div>

        <div className="bottom-nav">
          {navItems.map(p => (
            <button key={p.key} className={'nav-btn' + (page === p.key ? ' active' : '')} onClick={() => setPage(p.key)} aria-label={p.label}>
              <span className="nav-icon">{p.icon}</span>
              {p.label}
            </button>
          ))}
        </div>
      </div>
    </>
  )
}
