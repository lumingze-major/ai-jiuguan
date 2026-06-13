import type { Room, SceneData, ActionResult, Observation, DailyStory, Character, RoomSuggestion, CharacterSuggestion, GameMessage, GameLocation, Quest, Skill, Faction, NpcDialogueResult, RoomCharacter, KeyFact, WorldMystery, CrisisData, Relationship } from '../types'

const BASE = import.meta.env.VITE_API_BASE || '/api'

function getUserId(): string {
  return localStorage.getItem('userId') || ''
}

async function request<T>(url: string, options?: FetchInit, timeoutMs = 15000): Promise<T> {
  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const res = await fetch(BASE + url, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...options?.headers },
      signal: controller.signal,
    })
    if (!res.ok) {
      const body = await res.text().catch(() => '')
      let msg = `请求失败 (${res.status})`
      try { const j = JSON.parse(body); if (j.error) msg = j.error } catch {}
      throw new Error(msg)
    }
    const json = await res.json()
    if (json && typeof json === 'object' && 'success' in json && 'data' in json) {
      return json.data as T
    }
    return json as T
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('请求超时，请检查网络后重试')
    }
    throw err
  } finally {
    clearTimeout(timeoutId)
  }
}

interface FetchInit extends RequestInit {
  headers?: Record<string, string>
}

export interface JoinByCodeResult {
  roomId: string
  roomName: string
  roomSetting: string
  roomStyle: string
  playerCount: number
  maxPlayers: number
  existingCharacterId: string | null
}

export const api = {
  getMyRooms: (type?: 'created' | 'joined') =>
    request<Room[]>('/rooms/my?userId=' + getUserId() + (type ? '&type=' + type : '')),
  generateRoomSuggestions: (name: string) =>
    request<RoomSuggestion[]>('/rooms/generate-suggestions', { method: 'POST', body: JSON.stringify({ name }) }),
  createRoom: (data: { name: string; setting?: string; style?: string; maxPlayers?: number }) =>
    request<Room>('/rooms', { method: 'POST', body: JSON.stringify({ ...data, userId: getUserId() }) }),
  joinByCode: (joinCode: string) =>
    request<JoinByCodeResult>('/rooms/join-by-code', { method: 'POST', body: JSON.stringify({ joinCode, userId: getUserId() }) }),

  generateCharacterSuggestions: (data: { roomId: string; name: string; gender: string; personality: string[]; identity: string }) =>
    request<CharacterSuggestion[]>('/characters/generate-suggestions', { method: 'POST', body: JSON.stringify(data) }),
  createCharacter: (data: { roomId: string; name: string; gender?: string; identity?: string; personality?: string[]; background?: string; goal?: string; age?: string; appearance?: string; secrets?: string[]; initialItems?: string[] }) =>
    request<Character>('/characters', { method: 'POST', body: JSON.stringify({ ...data, userId: getUserId() }) }),
  getMyCharacters: () =>
    request<Character[]>('/characters/my?userId=' + getUserId()),
  getCharacterStatus: (characterId: string) =>
    request<{ health: string; energy: string; mood?: string; reputation?: number; physique?: number; actionCount: number; maxActions: number; skills: Skill[] }>('/game/status/' + characterId),

  generateOptions: (roomId: string, characterId: string, forceRefresh?: boolean, lastActText?: string) =>
    request<SceneData>('/game/generate-options', { method: 'POST', body: JSON.stringify({ roomId, characterId, forceRefresh, lastActText }) }, 30000),
  act: (roomId: string, characterId: string, optionId: string, optionText: string) =>
    request<ActionResult>('/game/act', { method: 'POST', body: JSON.stringify({ roomId, characterId, optionId, optionText }) }, 30000),
  freeAct: (roomId: string, characterId: string, actionText: string) =>
    request<ActionResult>('/game/free-act', { method: 'POST', body: JSON.stringify({ roomId, characterId, actionText }) }, 30000),
  rest: (roomId: string, characterId: string) =>
    request<ActionResult>('/game/rest', { method: 'POST', body: JSON.stringify({ roomId, characterId }) }, 30000),

  archive: (roomId: string, characterId: string) =>
    request<{ message: string; summary: string; myEventCount: number; worldEventCount: number; actionCount: number; maxActions: number; currentStatus: any }>('/game/archive', { method: 'POST', body: JSON.stringify({ roomId, characterId }) }, 30000),
  getTodaySummary: (characterId: string) =>
    request<{ myEvents: { action: string; detail: string; size: string; impact: string }[]; worldEvents: { action: string; detail: string; size: string; impact: string }[]; otherCharacters: { name: string; identity: string; location: string; status: string }[]; quests: { title: string; progress: number; target: number; done: boolean }[] }>('/game/today-summary/' + characterId),

  sendMessage: (data: { fromCharacterId: string; toCharacterId: string; text: string; roomId: string; giftItem?: string; replyToId?: string; shareClueId?: string }) =>
    request<{ id: string; sent: boolean; giftTransferred?: boolean }>('/game/message', { method: 'POST', body: JSON.stringify(data) }),
  markMessagesRead: (characterId: string, messageIds?: string[]) =>
    request<{ success: boolean }>('/game/messages/read', { method: 'POST', body: JSON.stringify({ characterId, messageIds }) }),

  getLocations: (roomId: string) =>
    request<GameLocation[]>('/game/locations/' + roomId),
  getRoomCharacters: (roomId: string) =>
    request<RoomCharacter[]>('/game/characters/' + roomId),

  getQuests: (characterId: string) =>
    request<Quest[]>('/game/quests/' + characterId),
  generateQuests: (characterId: string, roomId: string) =>
    request<any>('/game/quests/generate', { method: 'POST', body: JSON.stringify({ characterId, roomId }) }),
  getSkills: (characterId: string) =>
    request<Skill[]>('/game/skills/' + characterId),

  createFaction: (roomId: string, characterId: string, name: string, description?: string) =>
    request<{ id: string; name: string }>('/game/faction', { method: 'POST', body: JSON.stringify({ roomId, characterId, name, description }) }),
  joinFaction: (characterId: string, factionId: string) =>
    request<{ factionId: string; factionName: string }>('/game/faction/join', { method: 'POST', body: JSON.stringify({ characterId, factionId }) }),
  getFactions: (roomId: string) =>
    request<Faction[]>('/game/factions/' + roomId),

  npcTalk: (characterId: string, npcId: string, roomId: string, topic?: string) =>
    request<NpcDialogueResult>('/game/npc-talk', { method: 'POST', body: JSON.stringify({ characterId, npcId, roomId, topic }) }, 30000),

  getUnreadObservations: () => request<Observation[]>('/observations/unread'),
  markRead: (id: string) => request<{ ok: boolean }>('/observations/' + id + '/read', { method: 'POST' }),

  getStories: (roomId?: string) =>
    request<DailyStory[]>('/stories' + (roomId ? '?roomId=' + roomId : '')),

  getLogs: (characterId: string) =>
    request<{ observations: any[]; myActions: any[]; worldEvents: any[]; messages: GameMessage[]; quests: Quest[]; skills: Skill[]; keyFacts: KeyFact[] }>('/game/logs/' + characterId),

  getMystery: (roomId: string) =>
    request<WorldMystery | null>('/game/mystery/' + roomId),
  generateMystery: (roomId: string) =>
    request<{ id: string; title: string; clueCount: number }>('/game/mystery/generate', { method: 'POST', body: JSON.stringify({ roomId }) }, 30000),
  attemptMysterySolve: (roomId: string, characterId: string, answer: string) =>
    request<{ solved: boolean; message?: string; secret?: string; rewardItems?: string[] }>('/game/mystery/attempt-solve', { method: 'POST', body: JSON.stringify({ roomId, characterId, answer }) }),

  getCrisis: (roomId: string) =>
    request<CrisisData | null>('/game/crisis/' + roomId),
  generateCrisis: (roomId: string) =>
    request<{ id: string; title: string; deadline: string }>('/game/crisis/generate', { method: 'POST', body: JSON.stringify({ roomId }) }, 30000),

  getRelationships: (characterId: string) =>
    request<Relationship[]>('/game/relationships/' + characterId),

  getCatchUp: (characterId: string) =>
    request<{ needed: boolean; summary: string; events: { text: string; actor: string; date: string; impact: string }[]; notableEvents: { text: string; actor: string; date: string }[]; unreadObs: number; unreadMsgs: number; crisis: { title: string; deadline: string } | null; newClues: { text: string; foundBy: string; location: string }[]; daysAway: number }>('/game/catch-up/' + characterId),
}
