import { useState, useEffect } from 'react'
import { api } from '../api/client'
import type { Character } from '../types'

const MOCK_CHAR: Character = {
  id: 'c1',
  roomId: 'r1',
  name: '凌',
  age: '24',
  gender: '男',
  identity: '旅人',
  personality: ['沉默寡言', '直觉敏锐', '重情重义', '好奇心强'],
  background: '自幼在边境小镇长大，跟随一位退隐的游侠学习剑术和生存技巧。三年前的冬天，师傅留下一封信后不告而别，信中只写了四个字："去旧城旅店。"从那以后，你便开始寻找这座传说中的旅店。',
  goal: '找到师傅的下落，揭开旧城旅店的秘密。',
  secrets: ['师傅的信中提到一个叫"灰烬之门"的地方', '你左手掌心有一块无法解释的印记'],
  inventory: ['生锈的匕首', '半张地图', '师傅的信', '火石', '干粮袋'],
  locationName: '旧城旅店 · 大厅',
  homeLocationName: '边境小镇 · 木屋',
  publicProfile: '一位沉默的旅人，背上斜挎着一柄用布包裹的长剑。',
  status: { health: '健康', energy: '充沛', mood: '平静' }
}

const healthLabels: Record<string, string> = {
  healthy: '健康', worn: '疲损', injured: '受伤', critical: '危重',
  健康: '健康', 疲损: '疲损', 受伤: '受伤', 危重: '危重',
}
const energyLabels: Record<string, string> = {
  full: '充沛', drained: '不足', tired: '疲惫', exhausted: '虚脱',
  充沛: '充沛', 不足: '不足', 疲惫: '疲惫', 虚脱: '虚脱',
}
const moodLabels: Record<string, string> = {
  calm: '平静', anxious: '焦虑', angry: '愤怒', sad: '悲伤', happy: '愉悦',
  平静: '平静', 焦虑: '焦虑', 愤怒: '愤怒', 悲伤: '悲伤', 愉悦: '愉悦',
  紧张: '紧张', 警觉: '警觉', 不安: '不安', 放松: '放松',
}

function mapStatus(value: string | undefined, labels: Record<string, string>, fallback: string): string {
  if (!value) return fallback
  return labels[value] || value
}

export default function CharPage() {
  const [characters, setCharacters] = useState<Character[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    api.getMyCharacters()
      .then(setCharacters)
      .catch(() => setCharacters([MOCK_CHAR]))
      .finally(() => setLoading(false))
  }, [])

  if (loading) {
    return (
      <>
        <div className="profile-header skeleton" style={{ animation: 'fadeUp 0.3s ease-out both' }}>
          <div className="skeleton-line" style={{ width: 56, height: 56, borderRadius: '50%', margin: '0 auto 10px' }}></div>
          <div className="skeleton-line" style={{ width: '30%', height: 18, margin: '0 auto 4px' }}></div>
          <div className="skeleton-line" style={{ width: '20%', height: 11, margin: '0 auto' }}></div>
        </div>
        {[1, 2, 3, 4].map(i => (
          <div key={i} className="profile-section skeleton" style={{ animation: `fadeUp 0.3s ease-out ${i * 0.08}s both` }}>
            <div className="skeleton-line" style={{ width: '25%', height: 10, marginBottom: 8 }}></div>
            <div className="skeleton-line" style={{ width: '90%' }}></div>
            <div className="skeleton-line" style={{ width: '60%' }}></div>
          </div>
        ))}
      </>
    )
  }

  if (characters.length === 0) {
    return (
      <div className="tl-empty" style={{ animation: 'fadeUp 0.3s ease-out both' }}>暂无角色数据</div>
    )
  }

  return (
    <>
      {characters.map((char, ci) => {
        const tags = Array.isArray(char.personality) ? char.personality : []
        const items = Array.isArray(char.inventory) ? char.inventory : []
        const st = typeof char.status === 'object' && char.status ? char.status : { health: '健康', energy: '充沛', mood: '平静' }

        const healthDisplay = mapStatus(st.health, healthLabels, '健康')
        const energyDisplay = mapStatus(st.energy, energyLabels, '充沛')
        const moodDisplay = mapStatus(st.mood, moodLabels, '平静')

        const healthColor = (st.health === 'healthy' || st.health === '健康') ? 'var(--accent)' :
          (st.health === 'worn' || st.health === '疲损') ? '#b09060' : '#e07050'
        const energyColor = (st.energy === 'full' || st.energy === '充沛') ? 'var(--accent)' :
          (st.energy === 'drained' || st.energy === '不足') ? '#b09060' :
          (st.energy === 'tired' || st.energy === '疲惫') ? '#c08040' : '#e07050'
        const moodColor = (st.mood === '平静' || st.mood === 'calm') ? 'var(--text-secondary)' : '#8090c0'

        return (
        <div key={char.id} style={{ animation: `fadeUp 0.4s ease-out ${ci * 0.1}s both` }}>
          <div className="profile-header">
            <div className="profile-avatar">♢</div>
            <div className="profile-name">{char.name}</div>
            {char.age && <div className="profile-role">{char.age}岁 · {char.publicProfile}</div>}
            {/* P0-1: Show current location */}
            {char.locationName && (
              <div style={{ fontSize: 10, color: 'var(--text-dim)', marginTop: 4 }}>
                ◆ 当前位置：{char.locationName}
              </div>
            )}
          </div>

          <div className="profile-section" style={{ animation: 'fadeUp 0.35s ease-out 0.1s both' }}>
            <div className="profile-section-title">状态</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {[
                { label: '身体', value: healthDisplay, color: healthColor },
                { label: '精力', value: energyDisplay, color: energyColor },
                { label: '心境', value: moodDisplay, color: moodColor },
              ].map(stat => (
                <div key={stat.label} style={{
                  padding: '6px 12px', borderRadius: 'var(--radius-sm)',
                  background: 'var(--accent-dim)', fontSize: 11, lineHeight: 1.6
                }}>
                  <div style={{ fontSize: 9, color: 'var(--text-dim)', marginBottom: 2 }}>{stat.label}</div>
                  <div style={{ color: stat.color, fontWeight: 600 }}>{stat.value}</div>
                </div>
              ))}
            </div>
            {(st.health !== 'healthy' && st.health !== '健康') || (st.energy !== 'full' && st.energy !== '充沛') || (st.mood && st.mood !== '平静' && st.mood !== 'calm') ? (
              <div style={{ marginTop: 10, fontSize: 10, color: '#e07050', lineHeight: 1.5 }}>
                {(st.health !== 'healthy' && st.health !== '健康') && '你身上有些伤尚未痊愈。'}
                {(st.energy !== 'full' && st.energy !== '充沛') && '你需要休息恢复精力。'}
                {(st.mood && st.mood !== '平静' && st.mood !== 'calm') && `你感到${moodDisplay}。`}
              </div>
            ) : null}
          </div>

          <div className="profile-section" style={{ animation: 'fadeUp 0.35s ease-out 0.15s both' }}>
            <div className="profile-section-title">性格</div>
            <div className="profile-tags">
              {tags.map((t, i) => (
                <span key={i} className="profile-tag">{t}</span>
              ))}
            </div>
          </div>

          <div className="profile-section" style={{ animation: 'fadeUp 0.35s ease-out 0.2s both' }}>
            <div className="profile-section-title">背景</div>
            <div className="profile-text">{char.background}</div>
          </div>

          <div className="profile-section" style={{ animation: 'fadeUp 0.35s ease-out 0.25s both' }}>
            <div className="profile-section-title">目标</div>
            <div className="profile-text">{char.goal}</div>
          </div>

          {/* P0-2: Enhanced inventory display */}
          <div className="profile-section" style={{ animation: 'fadeUp 0.35s ease-out 0.3s both' }}>
            <div className="profile-section-title">物品（{items.length}）</div>
            {items.length > 0 ? items.map((item, i) => (
              <div key={i} className="profile-inv-item" style={{ animation: `fadeUp 0.25s ease-out ${0.35 + i * 0.05}s both` }}>
                <span>{item}</span>
              </div>
            )) : (
              <div style={{ fontSize: 11, color: 'var(--text-dim)', fontStyle: 'italic' }}>身无长物</div>
            )}
          </div>
        </div>
        )
      })}
    </>
  )
}
