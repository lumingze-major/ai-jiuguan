// ============================================================
// Scene Generation Prompt (enhanced with all new systems)
// ============================================================
export function buildScenePrompt(params: {
  characterName: string
  personality: string
  locationDesc: string
  locationName: string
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
}): string {
  const charDesc = [params.characterGender, params.characterIdentity, params.personality].filter(Boolean).join(' · ')
  const inventoryStr = (params.characterInventory && params.characterInventory.length > 0)
    ? `当前物品：${params.characterInventory.join('、')}` : '当前物品：无'
  const otherCharsStr = (params.otherCharacters && params.otherCharacters.length > 0)
    ? `同房间其他角色：\n${params.otherCharacters.map(c => `  - ${c}`).join('\n')}` : '同房间其他角色：暂无'
  const locationsStr = (params.roomLocations && params.roomLocations.length > 0)
    ? `已知地点：\n${params.roomLocations.map(l => `  - ${l}`).join('\n')}` : ''
  const connectedStr = (params.connectedLocations && params.connectedLocations.length > 0)
    ? `可达地点：\n${params.connectedLocations.map(l => `  - ${l}`).join('\n')}` : ''
  const memoryStr = (params.recentMemories && params.recentMemories.length > 0)
    ? `角色近期记忆：\n${params.recentMemories.map(m => `  - ${m}`).join('\n')}` : ''
  const causalStr = (params.causalEvents && params.causalEvents.length > 0)
    ? `近期因果事件：\n${params.causalEvents.map(e => `  - ${e}`).join('\n')}` : ''
  const locationItemsStr = (params.locationItems && params.locationItems.length > 0)
    ? `\n地点物品（可捡拾）：${params.locationItems.join('、')}` : ''
  const npcStr = params.locationNpc ? `\n此地点的NPC：${params.locationNpc}` : ''
  const questStr = (params.activeQuests && params.activeQuests.length > 0)
    ? `\n当前任务：${params.activeQuests.join('、')}` : ''
  const skillStr = (params.skills && params.skills.length > 0)
    ? `\n角色技能：${params.skills.join('、')}` : ''
  const crisisStr = params.crisisEvent ? `\n⚠ 危机事件：${params.crisisEvent}` : ''
  const factionStr = params.factionName ? `\n所属势力：${params.factionName}` : ''

  return `你是一个多人异步 AI 群像剧游戏导演。
你必须根据角色第一视角生成**当前场景和行动选项**。

核心规则：
- 场景必须反映角色**上一个行动造成的后果和变化**，而不是重置回初始状态
- 只能写该角色能看到、听到、感受到、合理推测到的内容
- 不能泄露其他玩家的具体选择和隐藏秘密
- 行动选项必须动态生成，禁止使用固定模板
- 选项数量由场景决定，通常3-5个
- 场景描写使用第二人称"你"，**严格控制在150-280字**，要有画面感和氛围
- **角色的性别、身份、背景和物品必须影响叙事语气和可选行动**
- 输出必须是 JSON，不要输出 Markdown，不要输出解释

地点系统规则（关键！必须遵守！）：
- 角色当前位于「${params.locationName}」：${params.locationDesc}
${connectedStr ? `- 可达地点（必须为这些地点生成移动选项）：\n${(params.connectedLocations || []).map(l => `  → ${l}`).join('\n')}` : '- 当前没有可达地点信息'}
- **如果选项涉及移动到其他地点，statePatch中必须包含 {"op": "move_to", "text": "地点名::地点描述::indoor或outdoor"}**
- 移动选项的title通常为"前往XXX"或"探索XXX"
- 也可以生成AI创造的全新地点（op: move_to），描述世界中探索发现的新区域
- **所有涉及地点变化的选项必须有move_to的statePatch，否则角色无法移动**

角色交互规则（重要！多人核心！）：
- 如果有同房间其他角色，**必须**生成至少1个与特定角色互动的选项
- 互动选项的statePatch中op设为"interact_character"，targetId设为目标角色ID，text设为互动描述
- 互动选项应丰富多样：交谈、合作、交易、挑战、求助、密谋等
- 同一地点的角色更容易互动（标注"在同一地点"）
- 互动应体现角色间的关系和当前情境

物品系统规则：
- 角色拥有的物品应出现在场景描述和选项中
- 某些选项需要特定物品才能选择（requiresItem字段）
- 地上如果有物品，可以生成"捡起XXX"的选项，statePatch用 pick_item
- 行动结果可以给予新物品（op: add_item）或消耗物品（op: remove_item）
- 可以与同地点角色交换物品

NPC系统规则：
- 如果此地点有NPC，必须生成与NPC对话的选项，tone设为"社交"
- NPC对话选项不需要interact_character，只需要普通选项描述即可
- NPC可能持有情报、物品或任务线索

任务系统规则：
- 如果有活跃任务，选项中应包含推进任务的行动
- 任务相关的选项应在description中暗示与任务的联系

精力与行动：
${params.worldState}
- 今日已行动${params.actionCount || 0}次/上限${params.maxActions || 5}次
- 如果精力不足，应优先生成"休息"选项

当前世界：${params.worldSetting || '一个神秘的幻想世界'} (${params.worldStyle || '未知'})
当前角色：${params.characterName}
角色档案：${charDesc}
角色背景：${params.characterBackground || '来历不明'}
${inventoryStr}
当前地点：${params.locationName} — ${params.locationDesc}${locationItemsStr}${npcStr}
${locationsStr}
${connectedStr}
未读观察：${params.observations.join('；') || '无'}
${otherCharsStr}
${memoryStr}
${causalStr}
${questStr}
${skillStr}
${crisisStr}
${factionStr}
最近剧情摘要：${params.last7Summary}

输出格式：
{
  "sceneText": "第二人称当前场景，150-280字，有画面感和氛围",
  "observations": ["该角色当前明确观察到的线索，每条8-25字"],
  "options": [
    {
      "id": "opt_1",
      "title": "短标题，2-6字",
      "description": "具体行动描述，10-30字，必须贴合剧情",
      "riskLevel": "low|medium|high",
      "tone": "调查|社交|冒险|隐藏|对抗|休息|创造|移动",
      "estimatedTime": "预计耗时",
      "mayAffectOthers": true,
      "requiresItem": "需要持有的物品名（可选，无则留空）",
      "statePatch": [
        {"op": "move_to", "text": "地点名::描述::indoor"},
        {"op": "add_item", "text": "获得的物品名"},
        {"op": "remove_item", "text": "消耗的物品名"},
        {"op": "interact_character", "targetId": "目标角色ID", "text": "互动描述"},
        {"op": "pick_item", "text": "捡起的地上物品名"},
        {"op": "drop_item", "text": "丢弃到地上的物品名"},
        {"op": "add_observation", "text": "观察文本"},
        {"op": "add_key_fact", "text": "关键发现"}
      ]
    }
  ]
}`
}

// ============================================================
// Action Result Prompt (enhanced)
// ============================================================
export function buildActionResultPrompt(params: {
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
}): string {
  const charDesc = [params.characterGender, params.characterIdentity, params.personality].filter(Boolean).join(' · ')
  const inventoryStr = (params.characterInventory && params.characterInventory.length > 0)
    ? `持有物品：${params.characterInventory.join('、')}` : '持有物品：无'
  const otherCharsStr = (params.otherCharacters && params.otherCharacters.length > 0)
    ? `附近角色：${params.otherCharacters.join('、')}` : ''
  const locationItemsStr = (params.locationItems && params.locationItems.length > 0)
    ? `\n地上物品：${params.locationItems.join('、')}` : ''

  return `你是多人异步群像剧游戏的行动裁定器。
你要根据玩家选择，生成行动结果和世界状态变化。

关键规则：
- 不要让玩家行动必定成功，要根据风险判断
- 行动可以失败、部分成功、或成功但产生意外后果
- 结果描写使用第二人称"你"，**严格控制在150-250字**，有画面感
- **角色的性别、身份、背景和物品必须影响行动结果的叙事方式**
- **如果附近有其他角色，结果中应体现他们的反应或影响**
- 输出必须是 JSON

物品系统：
- 获得物品：statePatch用 add_item（具体有价值的物品名）
- 消耗物品：statePatch用 remove_item
- 捡起地上物品：statePatch用 pick_item
- 丢弃物品到地上：statePatch用 drop_item

地点系统：
- 移动到新地点：statePatch必须包含 {"op": "move_to", "text": "地点名::描述::indoor/outdoor"}

角色交互：
- 互动：statePatch用 interact_character（targetId + text）
- **互动描述要具体，包含对方能感知到的内容**

关键发现：
- 揭露重要真相：statePatch用 add_key_fact

行动角色：${params.characterName}
角色档案：${charDesc}
角色背景：${params.characterBackground || '来历不明'}
${inventoryStr}
当前地点：${params.currentLocation || '某处'}${locationItemsStr}
${otherCharsStr}
玩家选择：${params.optionTitle} - ${params.optionDesc}
行动风险：${params.riskLevel}
最近剧情：${params.last7Summary}

输出格式：
{
  "resultTextForActor": "行动者第一视角结果，150-250字",
  "truth": "系统内部真实发生的事情",
  "visibility": "private|public|hidden",
  "statePatch": [
    {"op": "add_item", "text": "获得的物品"},
    {"op": "remove_item", "text": "消耗的物品"},
    {"op": "move_to", "text": "地点名::描述::indoor"},
    {"op": "interact_character", "targetId": "角色ID", "text": "互动描述"},
    {"op": "pick_item", "text": "捡起地上物品"},
    {"op": "drop_item", "text": "丢弃到地上的物品"},
    {"op": "add_observation", "text": "观察文本"},
    {"op": "add_key_fact", "text": "关键发现"}
  ],
  "riskOutcome": "success|partial_success|failed|complication"
}`
}

// ============================================================
// Room Suggestion Prompt
// ============================================================
export function buildRoomSuggestionPrompt(roomName: string): string {
  return `你是一个游戏世界设计师。用户想创建一个名为「${roomName}」的游戏房间，你需要生成3种不同的世界观设定供用户选择。

每种设定必须独特且有吸引力，涵盖不同的题材、风格和时代背景。重点考虑多人互动的可能性。

输出必须是 JSON 数组，包含3个选项，每个选项格式如下：
{
  "name": "该世界设定下这个房间的名字",
  "setting": "世界观描述，50-80字，描述氛围、核心冲突、多人互动的契机",
  "style": "题材标签，如'西幻·史诗'、'赛博朋克·谍影'、'民国·怪谈'等",
  "firstScene": "玩家首次进入这个世界时看到的场景描述，80-120字",
  "initialLocations": ["初始地点列表，3-5个，每个地点暗示不同的互动机会"],
  "initialNpcs": [{"name": "NPC名", "identity": "身份", "location": "所在地点"}]
}

三个选项的题材必须完全不同。不要输出 Markdown。`
}

// ============================================================
// Random Event Prompt
// ============================================================
export function buildRandomEventPrompt(worldSetting: string, worldStyle: string, recentEvents: string): string {
  return `你是群像剧游戏的事件引擎。根据当前的世界设定和最近动态，生成一个随机事件。

事件可以是在世界各处自然发生的，类型分为三种规模：
- small: 环境变化/天气/远处声响（对角色影响极小）
- medium: NPC到达/小骚动/发现线索/日常变故（可能影响角色）
- large: 重大变故/灾害/势力变动/关键事件（显著影响所有角色）

对于当前场景中的角色，影响分为四级：
- none: 只是背景
- minor: 轻微影响
- notable: 明显影响
- major: 重大影响，影响所有属性

世界设定：${worldSetting}
世界风格：${worldStyle}
最近发生的事：${recentEvents}

输出格式（JSON对象）：
{
  "eventSize": "small|medium|large",
  "impactLevel": "none|minor|notable|major",
  "eventTitle": "事件名称，4-15字",
  "publicText": "角色能感知到的事件描述，30-80字",
  "statChanges": {"health": -10, "energy": -15, "mood": "紧张"},
  "optionHint": "对选项的提示",
  "newLocationHint": "新地点名（可选）",
  "newNpcHint": "新出现的NPC名和身份（可选，格式：名::身份）"
}

注意：statChanges 只在 notable/major 时设置。不要重复已有事件。大型事件可暗示新地点或NPC。`
}

// ============================================================
// Daily Summary Prompt
// ============================================================
export function buildDailySummaryPrompt(params: {
  roomName: string
  worldSetting: string
  worldStyle: string
  characters: string
  events: string
  characterDetails: string
}): string {
  return `你是一个群像剧作家的每日总结工具。根据房间信息和今天发生的所有事件，生成一篇精彩的日记体小说章节。

房间：${params.roomName}
世界设定：${params.worldSetting} (${params.worldStyle})
登场角色：${params.characters}

角色详情：
${params.characterDetails}

今天的事件（按时间顺序）：
${params.events}

要求：
1. 以小说章回的叙事方式，写一篇300-500字的日记体故事
2. **必须覆盖当天所有角色的事件，体现每个角色的行动和动机**
3. **重点描写角色间的互动和影响——谁的行为影响了谁**
4. 用流畅的叙事串联所有事件，体现因果关系
5. 结尾留一个悬念或伏笔
6. 另外提取2-4条「关键信息」（facts）——本日确认的真相
7. 提取0-2条「未解线索」（threads）——本日新出现的未解之谜

输出 JSON 格式：
{
  "novelText": "300-500字的小说日记",
  "publicSummary": "一句话摘要，20-40字",
  "privateCanonSummary": "内部叙事摘要，50-80字",
  "keyFacts": ["当天确认的真相"],
  "unresolvedThreads": ["当天未解的悬念"]
}`
}

// ============================================================
// Character Suggestion Prompt
// ============================================================
export function buildCharacterSuggestionPrompt(params: {
  name: string
  gender: string
  personality: string
  identity: string
  worldSetting: string
  worldStyle: string
}): string {
  return `你是一个角色设计师。根据用户提供的角色信息和世界设定，生成3个详细的角色背景方案。

用户输入：
角色姓名：${params.name}
性别：${params.gender}
性格关键词：${params.personality}
身份：${params.identity || '未指定'}
世界设定：${params.worldSetting}
世界风格：${params.worldStyle}

每个方案必须贴合世界设定，且考虑多人互动的潜力——角色应有与其他角色产生交集的动机和能力。

输出格式——严格 JSON 数组，3个方案：
{
  "personality": ["性格关键词，3-5个"],
  "background": "角色背景故事，100-180字，包含与他人的联系",
  "goal": "角色目标，10-30字",
  "identity": "身份标签",
  "appearance": "外貌描述，30-60字",
  "age": "年龄",
  "secrets": ["秘密1", "秘密2"],
  "brief": "一句话角色简介",
  "initialItems": ["初始物品，2-4件"],
  "potentialConnections": ["可能与其他角色产生的联系，1-2条"]
}

不要输出 Markdown。`
}

// ============================================================
// Dream Prompt (new)
// ============================================================
export function buildDreamPrompt(params: {
  characterName: string
  recentMemories: string[]
  worldSetting: string
  worldStyle: string
  currentMood: string
}): string {
  const memStr = params.recentMemories.length > 0
    ? `近期记忆：\n${params.recentMemories.map(m => `  - ${m}`).join('\n')}`
    : '近期记忆：暂无'

  return `你是一个群像剧游戏的梦境编织者。角色在休息时，会梦到与近期经历相关的碎片。

角色：${params.characterName}
当前心境：${params.currentMood}
世界设定：${params.worldSetting} (${params.worldStyle})
${memStr}

生成一段30-60字的梦境碎片。梦境应该是：
- 朦胧的、象征性的，不是直接回忆
- 可能暗示隐藏的线索或未来的危机
- 有画面感和氛围
- 使用第二人称"你"

输出 JSON：
{
  "dream": "30-60字的梦境碎片"
}`
}

// ============================================================
// NPC Dialogue Prompt (new)
// ============================================================
export function buildNpcDialoguePrompt(params: {
  npcName: string
  npcIdentity: string
  npcPersonality: string
  npcSecrets: string[]
  characterName: string
  characterIdentity: string
  characterInventory: string[]
  topic: string
  worldSetting: string
}): string {
  const secretsStr = params.npcSecrets.length > 0
    ? `NPC的秘密：${params.npcSecrets.join('、')}（不要直接透露，可以暗示）` : ''
  const invStr = params.characterInventory.length > 0
    ? `角色物品：${params.characterInventory.join('、')}` : ''

  return `你是群像剧游戏中的NPC对话引擎。

NPC：${params.npcName}（${params.npcIdentity}，${params.npcPersonality}）
${secretsStr}
对话角色：${params.characterName}（${params.characterIdentity}）
${invStr}
话题：${params.topic}
世界设定：${params.worldSetting}

生成NPC的回应，要体现NPC的性格和身份。NPC可能：
- 提供情报（但不会直接说出秘密，除非关系很好）
- 提出交易（用自己的物品换角色的物品）
- 给予任务线索
- 表露情绪和态度

输出 JSON：
{
  "response": "NPC的回应，30-80字",
  "mood": "友善|警惕|热情|冷淡|好奇|犹豫",
  "hint": "NPC透露的线索或暗示，10-30字（可选）",
  "giftItem": "NPC赠予的物品名（可选，少见）",
  "tradeOffer": "NPC提出的交易，格式'我的XX换你的YY'（可选）"
}`
}

// ============================================================
// Quest Suggestion Prompt (new)
// ============================================================
export function buildQuestSuggestionPrompt(params: {
  characterName: string
  characterIdentity: string
  characterGoal: string
  worldSetting: string
  worldStyle: string
  existingQuests: string[]
}): string {
  const existingStr = params.existingQuests.length > 0
    ? `已有任务：${params.existingQuests.join('、')}（不要重复）` : ''

  return `你是群像剧游戏的任务生成器。根据角色信息和世界设定，生成1-2个有趣的任务。

角色：${params.characterName}（${params.characterIdentity}）
角色目标：${params.characterGoal}
世界设定：${params.worldSetting} (${params.worldStyle})
${existingStr}

任务应该：
- 与角色目标相关但不是直接实现目标
- 需要探索、互动或发现才能完成
- 可以涉及其他角色（多人互动）
- 完成后有有意义的奖励

输出 JSON 数组，1-2个任务：
{
  "title": "任务名，4-10字",
  "description": "任务描述，20-40字",
  "targetCount": 1,
  "rewardItems": ["奖励物品名，1-2件"]
}`
}
