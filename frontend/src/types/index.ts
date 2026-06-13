export interface Room {
  id: string
  name: string
  setting: string
  style: string
  timezone: string
  currentDate: string
  playerCount: number
  maxPlayers: number
  createdAt: string
  creatorUserId?: string
  joinCode?: string
  crisisEvent?: string
  crisisDeadline?: string
}

export interface RoomSuggestion {
  name: string
  setting: string
  style: string
  firstScene: string
  initialLocations?: string[]
  initialNpcs?: { name: string; identity: string; location: string }[]
}

export interface Character {
  id: string
  roomId: string
  name: string
  gender: string
  identity: string
  age?: string
  personality: string[]
  background: string
  goal: string
  secrets: string[]
  inventory: string[]
  locationName: string
  homeLocationName: string
  publicProfile: string
  status: { health: string; energy: string; mood?: string; reputation?: number; physique?: number }
  factionId?: string
}

export interface CharacterSuggestion {
  personality: string[]
  background: string
  goal: string
  identity: string
  appearance: string
  age: string
  secrets: string[]
  brief: string
  initialItems?: string[]
  potentialConnections?: string[]
}

export interface SceneData {
  sceneText: string
  observations: string[]
  options: ActionOption[]
  actionCount?: number
  maxActions?: number
  currentStatus?: { health: string; energy: string; mood?: string; reputation?: number; physique?: number }
  quests?: Quest[]
  locationItems?: string[]
  locationState?: Record<string, string>
  skills?: Skill[]
}

export interface ActionOption {
  id: string
  title: string
  description: string
  riskLevel: 'low' | 'medium' | 'high'
  tone: string
  estimatedTime: string
  mayAffectOthers: boolean
  requiresItem?: string
  irreversible?: boolean
  statePatch?: { op: string; text: string; targetId?: string }[]
}

export interface ActionResult {
  resultText: string
  dreamText?: string
  actionsExhausted?: boolean
  inferredRisk?: string
  inferredTone?: string
  randomEvent: {
    eventTitle: string
    publicText: string
    impactLevel: string
    statChanges: Record<string, any>
  } | null
  changedState: {
    inventoryAdded: string[]
    inventoryRemoved: string[]
    locationChanged: boolean
    newLocationName: string
    interactedCharName: string
    pickedItems: string[]
    droppedItems: string[]
  }
  actionCount?: number
  maxActions?: number
  currentStatus?: { health: string; energy: string; mood?: string; reputation?: number; physique?: number }
  createdObservationCount: number
  questCompleted?: string[]
  questRewards?: string[]
  crisisContributed?: boolean
  crisisResolved?: boolean
  crisisTitle?: string
  clueDiscovered?: boolean
  clueText?: string
  mysteryTitle?: string
  mysteryProgress?: string
}

export interface LogEntry {
  id: string
  type: 'observation' | 'action' | 'world_event'
  text: string
  time: string
  createdAt: string
  readAt?: string
  eventSize?: string
  impactLevel?: string
}

export interface Observation {
  id: string
  text: string
  date: string
  createdAt: string
  readAt?: string
}

export interface DailyStory {
  date: string
  period?: string
  day: number
  title: string
  realDate: string
  summary: string
  excerpt: string
  threads: string[]
  keyFacts: string[]
}

export interface GameMessage {
  id: string
  fromCharacterId: string
  fromCharacterName: string
  toCharacterId: string
  text: string
  type: string
  replyToId?: string
  giftItem?: string
  readAt?: string
  createdAt: string
}

export interface GameLocation {
  id: string
  name: string
  description: string
  locationType: string
  connectedLocationIds: string[]
  items?: string[]
  state?: Record<string, string>
  npcId?: string
}

export interface Quest {
  id: string
  roomId: string
  characterId: string
  title: string
  description: string
  progress: number
  targetCount: number
  isCompleted: boolean
  rewardItems: string[]
  relatedKeyFactId: string
  createdAt: string
  completedAt?: string
}

export interface Skill {
  id: string
  name: string
  level: number
  xp: number
  maxLevel: number
}

export interface Faction {
  id: string
  roomId: string
  name: string
  description: string
  leaderCharacterId: string
  reputation: number
  memberCount?: number
}

export interface NpcDialogueResult {
  response: string
  mood: string
  hint: string
  giftItem: string
  tradeOffer: string
}

export interface RoomCharacter {
  id: string
  name: string
  identity: string
  gender: string
  publicProfile: string
  locationId: string
  locationName: string
  status: { health: string; energy: string; mood?: string }
  factionId: string
}

export interface KeyFact {
  id: string
  roomId: string
  date: string
  fact: string
  relatedCharacterIds: string[]
  isResolved: boolean
  resolvedAt?: string
}

export interface WorldMystery {
  id: string
  title: string
  description: string
  totalClues: number
  foundClueCount: number
  isRevealed: boolean
  rewardItems: string[]
  clues: {
    id: string
    clueText: string
    hintLocation: string
    requiredSkill: string
    found: boolean
    foundByName: string
  }[]
}

export interface CrisisData {
  id: string
  title: string
  description: string
  crisisType: string
  severity: number
  requiredContributions: number
  currentContributions: number
  deadline: string
  isResolved: boolean
  isFailed: boolean
  failureEffect: string
  successReward: string[]
  contributions: {
    characterName: string
    actionText: string
    contributionValue: number
    skillUsed: string
  }[]
}

export interface Relationship {
  id: string
  roomId: string
  fromCharacterId: string
  toCharacterId: string
  toCharacterName: string
  toCharacterIdentity: string
  bondType: string
  bondStrength: number
  trustLevel: number
  interactions: number
}
