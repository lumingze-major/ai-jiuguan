import OpenAI from 'openai';
import { v4 as uuid } from 'uuid';
import { buildScenePrompt, buildActionResultPrompt, buildRoomSuggestionPrompt, buildRandomEventPrompt, buildCharacterSuggestionPrompt, buildDailySummaryPrompt, buildDreamPrompt, buildNpcDialoguePrompt, buildQuestSuggestionPrompt, buildFreeActionInferPrompt, buildFreeActionResultPrompt, buildMysteryGenerationPrompt, buildCrisisGenerationPrompt } from './promptTemplates.js';

let client: OpenAI | null = null;

function getClient(): OpenAI {
  if (!client) {
    const apiKey = process.env.OPENAI_API_KEY;
    const baseURL = process.env.OPENAI_BASE_URL;
    if (!apiKey) {
      throw new Error('OPENAI_API_KEY is not configured');
    }
    client = new OpenAI({ apiKey, baseURL });
  }
  return client;
}

function isAIConfigured(): boolean {
  return !!process.env.OPENAI_API_KEY && !process.env.OPENAI_API_KEY.startsWith('sk-placeholder')
}

const MOCK_SCENES = [
  {
    sceneText: '你走在一条铺着青石板的老街上，两旁的木楼挂着红灯笼。暮色将天空染成深紫色，远处传来三两声犬吠。街角有个卖糖葫芦的老人正在收摊，他的目光却不像是在看自己的货物——他一直在看你。',
    observations: ['老者的糖葫芦车上刻着一枚符文', '左侧巷子里有人影一闪而过', '空气中飘来药草和旧木头的气味'],
    options: [
      { id: 'opt_' + uuid().slice(0, 8), title: '走向老者', description: '假装买糖葫芦，借机观察他身上的符文', riskLevel: 'low', tone: '社交', estimatedTime: '10分钟', mayAffectOthers: false },
      { id: 'opt_' + uuid().slice(0, 8), title: '追入小巷', description: '跟上那个一闪而过的人影，看看是谁在跟踪你', riskLevel: 'medium', tone: '冒险', estimatedTime: '15分钟', mayAffectOthers: true },
      { id: 'opt_' + uuid().slice(0, 8), title: '继续沿街走', description: '假装什么都没察觉，保持正常步伐继续前行', riskLevel: 'low', tone: '隐藏', estimatedTime: '10分钟', mayAffectOthers: false },
    ]
  },
  {
    sceneText: '旅店的二楼走廊寂静无声，只有脚下的木板在吱呀作响。走廊尽头有一扇半掩的门，缝隙里透出一线昏黄的灯光。你听见里面有人在低声念着什么——像是一种你不认识的语言。',
    observations: ['门缝下露出一角 parchment', '走廊墙上有一幅画像的眼睛似乎被人挖去了', '念诵声每隔三秒停顿一次'],
    options: [
      { id: 'opt_' + uuid().slice(0, 8), title: '推门查看', description: '直接推开门，看看里面是谁在念诵', riskLevel: 'high', tone: '冒险', estimatedTime: '5分钟', mayAffectOthers: true },
      { id: 'opt_' + uuid().slice(0, 8), title: '侧耳倾听', description: '贴在门缝边，仔细听清那些词句', riskLevel: 'medium', tone: '调查', estimatedTime: '8分钟', mayAffectOthers: false },
      { id: 'opt_' + uuid().slice(0, 8), title: '退回房间', description: '现在不是莽撞的时候，先回房从长计议', riskLevel: 'low', tone: '休息', estimatedTime: '15分钟', mayAffectOthers: false },
    ]
  },
  {
    sceneText: '清晨的市场刚刚苏醒。菜贩们在摆摊，鱼贩在吆喝，一个穿旧军大衣的人坐在角落的石阶上，面前放着一只空碗，碗边压着一张纸条。纸条上只写了一行字："东三巷，桂花树下。午夜。"',
    observations: ['那个人的军大衣上有一个弹孔', '纸条上的字迹很工整，不像乞丐写的', '斜对面的茶馆二楼有人正看着这边'],
    options: [
      { id: 'opt_' + uuid().slice(0, 8), title: '在碗里放钱', description: '蹲下来放几枚钱币，顺势看清那人的脸', riskLevel: 'low', tone: '社交', estimatedTime: '5分钟', mayAffectOthers: false },
      { id: 'opt_' + uuid().slice(0, 8), title: '抄下地址', description: '默默记下纸条上的地址，午夜去看看', riskLevel: 'medium', tone: '调查', estimatedTime: '2分钟', mayAffectOthers: true },
      { id: 'opt_' + uuid().slice(0, 8), title: '反盯茶馆二楼', description: '假装伸懒腰，看看二楼那个人长什么样', riskLevel: 'medium', tone: '隐藏', estimatedTime: '10分钟', mayAffectOthers: false },
      { id: 'opt_' + uuid().slice(0, 8), title: '买份早餐离开', description: '先不急，吃碗热豆浆再决定下一步', riskLevel: 'low', tone: '休息', estimatedTime: '20分钟', mayAffectOthers: false },
    ]
  }
]

const MOCK_RESULTS = [
  {
    resultTextForActor: '你做出了选择。世界在你眼前发生了变化——有些东西已经不同了，虽然你还说不清那是什么。空气中多了一丝陌生的气味，远处传来一声似有若无的钟响。你知道，这只是开始。',
    truth: '系统内部记录：玩家执行了行动。世界状态已更新。',
    visibility: 'private',
    statePatch: [],
    riskOutcome: 'success'
  },
  {
    resultTextForActor: '事情的发展出乎你的预料。你本以为自己掌控着局面，但现实给了你一个微妙的提醒——在这座城市里，你并不是唯一在行动的人。有人在暗处看着你，而你没有发现他。',
    truth: '系统内部记录：玩家行动触发了隐藏事件。第三方势力已注意到玩家。',
    visibility: 'private',
    statePatch: [{ op: 'add_observation', text: '你有一种被注视的感觉，但回头时什么都没有。' }],
    riskOutcome: 'complication'
  },
  {
    resultTextForActor: '你小心翼翼地推进着计划。每一步都踩在关键的位置上——至少你希望如此。目前为止一切顺利，但你心里清楚，这座城市的游戏规则比你想象的要复杂得多。',
    truth: '系统内部记录：玩家行动成功。未触发额外事件。',
    visibility: 'private',
    statePatch: [],
    riskOutcome: 'success'
  }
]

let mockSceneIndex = 0
let mockResultIndex = 0

export async function generateCompletion(prompt: string, maxTokens = 512): Promise<string> {
  const openai = getClient();
  const model = process.env.OPENAI_MODEL || 'deepseek-chat';

  const response = await openai.chat.completions.create({
    model,
    messages: [{ role: 'user', content: prompt }],
    max_tokens: maxTokens,
    temperature: 0.8,
  });

  const content = response.choices[0]?.message?.content;
  if (!content) {
    throw new Error('AI response was empty');
  }
  return content.trim();
}

export async function generateJsonCompletion(prompt: string, temperature = 0.2): Promise<any> {
  const openai = getClient();
  const model = process.env.OPENAI_MODEL || 'deepseek-chat';

  const response = await openai.chat.completions.create({
    model,
    messages: [{ role: 'user', content: prompt }],
    temperature,
    response_format: { type: 'json_object' },
  });

  const content = response.choices[0]?.message?.content;
  if (!content) {
    throw new Error('AI response was empty');
  }
  return JSON.parse(content);
}

export async function generateChatCompletion(
  messages: { role: 'system' | 'user' | 'assistant'; content: string }[],
  maxTokens = 1024,
): Promise<string> {
  const openai = getClient();
  const model = process.env.OPENAI_MODEL || 'deepseek-chat';

  const response = await openai.chat.completions.create({
    model,
    messages,
    max_tokens: maxTokens,
    temperature: 0.8,
  });

  const content = response.choices[0]?.message?.content;
  if (!content) {
    throw new Error('AI response was empty');
  }
  return content.trim();
}

function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text
  return text.slice(0, maxLen) + '。'
}

export async function generateScene(params: {
  characterName: string
  personality: string
  locationDesc: string
  locationName?: string
  observations: string[]
  last7Summary: string
  worldState: string
  worldSetting?: string
  worldStyle?: string
  characterGender?: string
  characterIdentity?: string
  characterBackground?: string
  characterInventory?: string[]
  otherCharacters?: string[]
  connectedLocations?: string[]
  roomLocations?: string[]
  recentMemories?: string[]
  causalEvents?: string[]
  actionCount?: number
  maxActions?: number
  locationItems?: string[]
  locationNpc?: string
  activeQuests?: string[]
  skills?: string[]
  crisisEvent?: string
  factionName?: string
  mysteryTitle?: string
  mysteryDescription?: string
  mysteryProgress?: string
  crisisTitle?: string
  crisisDescription?: string
  crisisType?: string
  crisisProgress?: string
  relationships?: string
}): Promise<{
  sceneText: string
  observations: string[]
  options: { id: string; title: string; description: string; riskLevel: string; tone: string; estimatedTime: string; mayAffectOthers: boolean; requiresItem?: string; statePatch?: { op: string; text: string; targetId?: string }[] }[]
}> {
  if (isAIConfigured()) {
    try {
      const prompt = buildScenePrompt(params)
      const data = await generateJsonCompletion(prompt, 0.7)
      if (data && data.sceneText && Array.isArray(data.options)) {
        data.options = data.options.map((o: any, i: number) => ({
          ...o,
          id: 'opt_' + uuid().slice(0, 8) + '_' + i
        }))
        return { sceneText: truncateText(data.sceneText, 280), observations: (data.observations || []).slice(0, 5), options: data.options }
      }
    } catch (err) {
      console.error('[AI] Scene generation failed, falling back to mock:', err)
    }
  }

  const scene = MOCK_SCENES[mockSceneIndex]
  mockSceneIndex = (mockSceneIndex + 1) % MOCK_SCENES.length
  return scene
}

export async function generateActionResult(params: {
  characterName: string
  personality: string
  optionTitle: string
  optionDesc: string
  riskLevel: string
  last7Summary: string
  worldState: string
  characterGender?: string
  characterIdentity?: string
  characterBackground?: string
  characterInventory?: string[]
  otherCharacters?: string[]
  currentLocation?: string
  locationItems?: string[]
  relationships?: string
}): Promise<{
  resultTextForActor: string
  truth: string
  visibility: string
  statePatch: { op: string; text: string; targetId?: string }[]
  riskOutcome: string
}> {
  if (isAIConfigured()) {
    try {
      const prompt = buildActionResultPrompt(params)
      const data = await generateJsonCompletion(prompt, 0.6)
      if (data && data.resultTextForActor) {
        return {
          resultTextForActor: truncateText(data.resultTextForActor, 250),
          truth: data.truth || '',
          visibility: data.visibility || 'private',
          statePatch: data.statePatch || [],
          riskOutcome: data.riskOutcome || 'success'
        }
      }
    } catch (err) {
      console.error('[AI] Action result generation failed, falling back to mock:', err)
    }
  }

  const result = MOCK_RESULTS[mockResultIndex]
  mockResultIndex = (mockResultIndex + 1) % MOCK_RESULTS.length
  return result
}

export async function generateRoomSuggestions(roomName: string): Promise<{ name: string; setting: string; style: string; firstScene: string }[]> {
  if (isAIConfigured()) {
    try {
      const prompt = buildRoomSuggestionPrompt(roomName)
      const data = await generateJsonCompletion(prompt, 0.9)
      if (Array.isArray(data)) return data.slice(0, 3)
      if (data.suggestions && Array.isArray(data.suggestions)) return data.suggestions.slice(0, 3)
      if (data.options && Array.isArray(data.options)) return data.options.slice(0, 3)
    } catch (err) {
      console.error('[AI] Room suggestion failed:', err)
    }
  }
  // Fallback: 3 generic options
  return [
    { name: roomName + '·古风', setting: '一座繁华古城中的神秘客栈，各色人物在此交汇', style: '古风·悬疑', firstScene: '你推开雕花的木门，迎面而来的是热闹的人声和茶香。' },
    { name: roomName + '·新界', setting: '未来都市边缘的秘密酒吧，藏匿着各方势力的暗流', style: '赛博朋克·谍影', firstScene: '霓虹灯在雨中闪烁，你推开金属门，低沉的电子音乐扑面而来。' },
    { name: roomName + '·林间', setting: '幽深森林中的猎人小屋，迷雾中隐藏着古老的秘密', style: '西幻·探索', firstScene: '壁炉里的火焰噼啪作响，木屋外传来狼嚎声。' },
  ]
}

export async function generateRandomEvent(worldSetting: string, worldStyle: string, recentEvents: string[]): Promise<{
  eventSize: string
  impactLevel: string
  eventTitle: string
  publicText: string
  statChanges: Record<string, any>
  optionHint: string
  newLocationHint?: string
  newNpcHint?: string
}> {
  const fallback = {
    eventSize: 'small',
    impactLevel: 'none',
    eventTitle: '窗外风声',
    publicText: '一阵风吹过，窗外的树叶沙沙作响。',
    statChanges: {},
    optionHint: '',
    newLocationHint: '',
    newNpcHint: '',
  }
  if (isAIConfigured()) {
    try {
      const prompt = buildRandomEventPrompt(worldSetting, worldStyle, recentEvents.join('\n') || '暂无重大事件')
      const data = await generateJsonCompletion(prompt, 0.9)
      if (data && data.eventSize && data.eventTitle) {
        return {
          eventSize: data.eventSize || 'small',
          impactLevel: data.impactLevel || 'none',
          eventTitle: data.eventTitle,
          publicText: data.publicText || '',
          statChanges: data.statChanges || {},
          optionHint: data.optionHint || ''
        }
      }
    } catch (err) {
      console.error('[AI] Random event generation failed:', err)
    }
  }
  return fallback
}

export async function generateCharacterSuggestions(params: {
  name: string
  gender: string
  personality: string
  identity: string
  worldSetting: string
  worldStyle: string
}): Promise<any[]> {
  const fallback = [
    { personality: ['谨慎', '直觉敏锐', '沉默'], background: '来历不明的旅人，带着一封没有署名的信。', goal: '寻找解开信的秘密的人。', identity: '神秘旅人', appearance: '中等身材，眼神总是警惕地扫视四周。', age: '28岁', secrets: ['信中提到一个不该存在的名字'], brief: '一封匿名信，一个不该存在的名字' },
    { personality: ['谨慎', '好奇', '健谈'], background: '从南方来的行商，听说此地有奇特的货物。心中还藏着一个关于故人的疑问。', goal: '打探关于一件失踪货物的消息。', identity: '游方商人', appearance: '衣着整洁，手指上有常年拨弄算盘的薄茧。', age: '35岁', secrets: ['那件货物其实是一本禁书'], brief: '以经商为名，寻找一本禁书' },
    { personality: ['谨慎', '孤僻', '观察力强'], background: '曾是某组织的信使，因任务失败流落至此。一直在等一封永远不会来的信。', goal: '找到组织留下的最后一个情报站。', identity: '落魄信使', appearance: '风尘仆仆，肩膀一高一低，习惯性地压低帽檐。', age: '42岁', secrets: ['任务失败是因为有人出卖了他'], brief: '一个等信的人，一个背叛的谜' },
  ]
  if (isAIConfigured()) {
    try {
      const prompt = buildCharacterSuggestionPrompt(params)
      const data = await generateJsonCompletion(prompt, 0.8)
      if (Array.isArray(data)) return data.slice(0, 3)
      if (data.suggestions && Array.isArray(data.suggestions)) return data.suggestions.slice(0, 3)
    } catch (err) {
      console.error('[AI] Character suggestion failed:', err)
    }
  }
  return fallback
}

export async function generateDailySummary(roomId: string, period: 'noon' | 'night' = 'night'): Promise<any> {
  const db = (await import('../db/index.js')).getDb()
  const today = new Date().toISOString().slice(0, 10)

  const existing = db.prepare('SELECT id FROM daily_stories WHERE roomId = ? AND date = ? AND period = ?').get(roomId, today, period)
  if (existing) return { message: 'already generated' }

  const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(roomId) as any
  const events = db.prepare('SELECT we.*, c.name as actorName FROM world_events we LEFT JOIN characters c ON c.id = we.actorCharacterId WHERE we.roomId = ? AND we.date = ? ORDER BY we.occurredAt ASC').all(roomId, today) as any[]
  const characters = db.prepare('SELECT * FROM characters WHERE roomId = ?').all(roomId) as any[]

  const names = characters.map(c => c.name).join('、')
  const eventText = events.map((e: any) => `${e.actorName || '某人'}：${e.publicText || e.actionText || e.truth || ''}`).join('\n') || '今天没有发生特别的事件。'
  const charDetails = characters.map((c: any) => {
    const p = typeof c.personality === 'string' ? JSON.parse(c.personality || '[]').join('、') : ''
    return `${c.name}（${c.gender || ''}·${c.identity || '旅人'}·${p}）：${(c.background || '').slice(0, 60)}`
  }).join('\n')

  const periodLabel = period === 'noon' ? '午间' : '夜间'
  let novelText = `【${periodLabel}】这一天，${names || '旅人们'}在${room?.name || '旅店'}中度过了不平凡的一段时光。\n\n${events.map((e: any) => e.publicText || e.truth || e.actionText).join('\n')}\n\n${period === 'noon' ? '午时已过，故事仍在继续。' : '夜幕降临，一切归于平静——但平静之下，暗流仍在涌动。'}`
  let summary = `${periodLabel}·${today}`
  let canonSummary = `内部记录：${events.length} 个事件已发生。`
  let keyFacts: string[] = []
  let threads: string[] = []

  if (isAIConfigured() && events.length > 0) {
    try {
      const prompt = buildDailySummaryPrompt({
        roomName: room?.name || '未知',
        worldSetting: room?.setting || '未知世界',
        worldStyle: room?.style || '未知',
        characters: names || '无',
        events: eventText,
        characterDetails: charDetails || '无',
      })
      const data = await generateJsonCompletion(prompt, 0.7)
      if (data && data.novelText) {
        novelText = `【${periodLabel}】\n${data.novelText}`
        summary = data.publicSummary || summary
        canonSummary = data.privateCanonSummary || canonSummary
        keyFacts = Array.isArray(data.keyFacts) ? data.keyFacts : []
        threads = Array.isArray(data.unresolvedThreads) ? data.unresolvedThreads : []
      }
    } catch (err) {
      console.error('[AI] Summary generation failed:', err)
    }
  }

  let storyId = ''
  try {
    storyId = 'story_' + uuid().slice(0, 8)
    db.prepare(`INSERT INTO daily_stories (id, roomId, date, period, novelText, publicSummary, privateCanonSummary, keyFacts, unresolvedThreads)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      storyId, roomId, today, period, novelText, summary, canonSummary,
      JSON.stringify(keyFacts), JSON.stringify(threads)
    )

    // Publish: create an observation for every character in the room
    for (const c of characters) {
      db.prepare(`INSERT INTO observations (id, roomId, characterId, sourceEventId, text, date) VALUES (?, ?, ?, ?, ?, ?)`).run(
        'obs_' + uuid().slice(0, 8), roomId, c.id, storyId,
        `📖 ${periodLabel}故事归档已发布：${summary}——前往「归档」页阅读完整篇章。`,
        today
      )
    }

    db.prepare('UPDATE rooms SET currentDate = ? WHERE id = ?').run(today, roomId)
  } catch (err) {
    console.error('[cron] Daily summary insert failed:', err)
  }

  return { message: 'ok', storyId, events: events.length, facts: keyFacts.length, threads: threads.length, period }
}

// ============================================================
// Dream generation (new)
// ============================================================
export async function generateDream(params: {
  characterName: string
  recentMemories: string[]
  worldSetting: string
  worldStyle: string
  currentMood: string
}): Promise<string> {
  if (isAIConfigured()) {
    try {
      const prompt = buildDreamPrompt(params)
      const data = await generateJsonCompletion(prompt, 0.9)
      if (data && data.dream) return data.dream
    } catch (err) {
      console.error('[AI] Dream generation failed:', err)
    }
  }
  // Fallback
  const dreams = [
    '你梦见一扇从未见过的门，门后传来低语。你伸出手——梦醒了。',
    '雾中有人叫你的名字，声音很熟悉，但你想不起是谁。',
    '你站在一片废墟上，天边有什么东西正在坠落，但你看不清它的形状。',
    '一面破碎的镜子里，映出的不是你的脸。那双眼睛似乎在警告你什么。',
    '你握着一样东西，很温暖，像是某个人的手。醒来时手心空空。',
  ]
  return dreams[Math.floor(Math.random() * dreams.length)]
}

// ============================================================
// NPC Dialogue generation (new)
// ============================================================
export async function generateNpcDialogue(params: {
  npcName: string
  npcIdentity: string
  npcPersonality: string
  npcSecrets: string[]
  characterName: string
  characterIdentity: string
  characterInventory: string[]
  topic: string
  worldSetting: string
}): Promise<{ response: string; mood: string; hint: string; giftItem: string; tradeOffer: string }> {
  if (isAIConfigured()) {
    try {
      const prompt = buildNpcDialoguePrompt(params)
      const data = await generateJsonCompletion(prompt, 0.7)
      if (data && data.response) {
        return {
          response: data.response,
          mood: data.mood || '友善',
          hint: data.hint || '',
          giftItem: data.giftItem || '',
          tradeOffer: data.tradeOffer || '',
        }
      }
    } catch (err) {
      console.error('[AI] NPC dialogue generation failed:', err)
    }
  }
  return {
    response: `${params.npcName}看了你一眼，似乎在犹豫要不要开口。"这些日子不太平啊……"`,
    mood: '警惕',
    hint: '最近有些不寻常的事',
    giftItem: '',
    tradeOffer: '',
  }
}

// ============================================================
// Quest Suggestion generation (new)
// ============================================================
export async function generateQuestSuggestions(params: {
  characterName: string
  characterIdentity: string
  characterGoal: string
  worldSetting: string
  worldStyle: string
  existingQuests: string[]
}): Promise<any[]> {
  if (isAIConfigured()) {
    try {
      const prompt = buildQuestSuggestionPrompt(params)
      const data = await generateJsonCompletion(prompt, 0.8)
      if (Array.isArray(data)) return data.slice(0, 2)
      if (data.quests && Array.isArray(data.quests)) return data.quests.slice(0, 2)
    } catch (err) {
      console.error('[AI] Quest suggestion failed:', err)
    }
  }
  return [
    { title: '探听风声', description: '在世界中寻找关于自己目标的线索', targetCount: 1, rewardItems: ['情报残页'] },
  ]
}

// ============================================================
// Free Action Inference
// ============================================================
export async function inferFreeAction(params: {
  actionText: string
  characterName: string
  characterIdentity?: string
  currentLocation?: string
  characterInventory?: string[]
  otherCharacters?: string[]
  currentEnergy?: string
  activeQuests?: string[]
}): Promise<{ riskLevel: string; tone: string; estimatedTime: string }> {
  const fallback = { riskLevel: 'medium', tone: '冒险', estimatedTime: '约15分钟' }
  if (isAIConfigured()) {
    try {
      const prompt = buildFreeActionInferPrompt(params)
      const data = await generateJsonCompletion(prompt, 0.3)
      if (data && data.riskLevel && data.tone) {
        // Clamp risk level
        const validRisk = ['low', 'medium', 'high'].includes(data.riskLevel) ? data.riskLevel : 'medium'
        // Clamp tone
        const validTones = ['调查', '社交', '冒险', '隐藏', '对抗', '休息', '创造', '移动']
        const validTone = validTones.includes(data.tone) ? data.tone : '冒险'
        // Auto-upgrade risk if energy is low
        if ((params.currentEnergy === 'exhausted' || params.currentEnergy === 'tired') && validRisk === 'low') {
          return { riskLevel: 'medium', tone: validTone, estimatedTime: data.estimatedTime || '约15分钟' }
        }
        return { riskLevel: validRisk, tone: validTone, estimatedTime: data.estimatedTime || '约15分钟' }
      }
    } catch (err) {
      console.error('[AI] Free action inference failed:', err)
    }
  }
  return fallback
}

// ============================================================
// Free Action Result Generation
// ============================================================
export async function generateFreeActionResult(params: {
  characterName: string
  personality: string
  actionText: string
  riskLevel: string
  tone: string
  last7Summary: string
  worldState: string
  characterGender?: string
  characterIdentity?: string
  characterBackground?: string
  characterInventory?: string[]
  otherCharacters?: string[]
  currentLocation?: string
  locationItems?: string[]
  relationships?: string
  recentMemories?: string[]
}): Promise<{
  resultTextForActor: string
  truth: string
  visibility: string
  statePatch: { op: string; text: string; targetId?: string }[]
  riskOutcome: string
}> {
  if (isAIConfigured()) {
    try {
      const prompt = buildFreeActionResultPrompt(params)
      const data = await generateJsonCompletion(prompt, 0.6)
      if (data && data.resultTextForActor) {
        return {
          resultTextForActor: truncateText(data.resultTextForActor, 250),
          truth: data.truth || '',
          visibility: data.visibility || 'private',
          statePatch: data.statePatch || [],
          riskOutcome: data.riskOutcome || 'success'
        }
      }
    } catch (err) {
      console.error('[AI] Free action result generation failed, falling back to mock:', err)
    }
  }

  const result = MOCK_RESULTS[mockResultIndex]
  mockResultIndex = (mockResultIndex + 1) % MOCK_RESULTS.length
  return result
}

// ============================================================
// Mystery Generation
// ============================================================
export async function generateMystery(params: {
  worldSetting: string
  worldStyle: string
  characterNames: string[]
}): Promise<{
  title: string
  description: string
  secret: string
  totalClues: number
  rewardItems: string[]
  clues: { clueText: string; hintLocation: string; requiredSkill: string }[]
} | null> {
  if (isAIConfigured()) {
    try {
      const prompt = buildMysteryGenerationPrompt(params)
      const data = await generateJsonCompletion(prompt, 0.8)
      if (data && data.title && data.clues && Array.isArray(data.clues)) {
        return {
          title: data.title,
          description: data.description || '',
          secret: data.secret || '',
          totalClues: data.totalClues || data.clues.length,
          rewardItems: data.rewardItems || [],
          clues: data.clues.slice(0, 8),
        }
      }
    } catch (err) {
      console.error('[AI] Mystery generation failed:', err)
    }
  }
  // Fallback
  return {
    title: '消失的真相',
    description: '这个世界的某个角落隐藏着一个被刻意掩盖的秘密。零星的线索散落各处，等待有人将它们拼凑起来。',
    secret: '这个世界的创建者留下的一个隐藏机制',
    totalClues: 5,
    rewardItems: ['真相之眼', '创世者手记'],
    clues: [
      { clueText: '墙壁上的刻痕似乎是一种古老的语言', hintLocation: '起点', requiredSkill: '洞察Lv1' },
      { clueText: '老者低声提到"他们不想让你知道"', hintLocation: '集市', requiredSkill: '交际Lv2' },
      { clueText: '密道尽头有一面破碎的镜子', hintLocation: '暗巷', requiredSkill: '潜行Lv1' },
      { clueText: '某件物品上刻着奇怪的编号', hintLocation: '码头', requiredSkill: '巧手Lv2' },
      { clueText: '午夜时分能听到地下的低鸣', hintLocation: '地下室', requiredSkill: '勇气Lv2' },
    ]
  }
}

// ============================================================
// Crisis Generation
// ============================================================
export async function generateCrisisForRoom(params: {
  worldSetting: string
  worldStyle: string
  recentEvents: string
  characterCount: number
  existingCrisisTitle?: string
}): Promise<{
  title: string
  description: string
  crisisType: string
  severity: number
  requiredContributions: number
  deadlineDays: number
  failureEffect: string
  successReward: string[]
} | null> {
  if (isAIConfigured()) {
    try {
      const prompt = buildCrisisGenerationPrompt(params)
      const data = await generateJsonCompletion(prompt, 0.8)
      if (data && data.title && data.crisisType) {
        return {
          title: data.title,
          description: data.description || '',
          crisisType: data.crisisType,
          severity: Math.min(5, Math.max(1, data.severity || 3)),
          requiredContributions: data.requiredContributions || Math.max(6, (data.severity || 3) * params.characterCount * 3),
          deadlineDays: data.deadlineDays || 2,
          failureEffect: data.failureEffect || '世界陷入更深的混乱',
          successReward: data.successReward || [],
        }
      }
    } catch (err) {
      console.error('[AI] Crisis generation failed:', err)
    }
  }
  return {
    title: '暗潮涌动',
    description: '一股不明势力正在暗中活动，如果不及时应对，整个世界都将陷入危险。',
    crisisType: 'explore',
    severity: 3,
    requiredContributions: 12,
    deadlineDays: 2,
    failureEffect: '不明势力扩大影响，所有角色精力受损',
    successReward: ['守护者勋章'],
  }
}
