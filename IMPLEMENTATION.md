# 浮生剧场 — 核心玩法增强实现文档

## 问题诊断

当前核心循环：**每天5次行动 → 选AI生成的3-5个选项 → 看结果 → 行动耗尽 → 归档 → 明日再来**

问题：
1. **选择不自由** — 玩家只能选AI给的ABCD，无法自由表达
2. **缺少长期目标** — 没有需要多天、多人协作才能完成的大目标
3. **没有真正冲突** — 势力是空壳，玩家之间无利益博弈
4. **选择无后果** — 归档就恢复，物品丢了不严重，角色不会死
5. **社交太浅** — 传信/送礼是被动社交，缺少深度协作场景

## 五大增强系统

---

### 一、自由行动输入 (Free Action)

**目标**：从"选ABCD"变成"想做就做"，极大增强玩家参与感和创造性。

#### 后端变更

**新路由** `POST /game/free-act`
- 接收：`{ roomId, characterId, actionText }` (玩家自由输入的行动描述，2-100字)
- 流程：
  1. 校验行动次数和精力（与 `/act` 一致）
  2. AI推断行动的 `riskLevel`、`tone`、`estimatedTime`
  3. AI裁定行动结果（复用 `buildActionResultPrompt`，但传入自由文本作为 `optionTitle`）
  4. 后续流程与 `/act` 完全一致：消耗行动次数、消耗精力、更新技能、应用statePatch、随机事件、自动归档

**新Prompt** `buildFreeActionInferPrompt`
- 输入：玩家自由行动文本 + 角色上下文（位置、物品、精力、其他角色）
- 输出：`{ riskLevel, tone, estimatedTime }`
- 规则：
  - 行动描述越冒险 → riskLevel越高
  - 涉及战斗/对抗 → riskLevel=high, tone=对抗
  - 涉及探索/调查 → tone=调查
  - 涉及社交/交流 → tone=社交
  - 涉及制作/建造 → tone=创造
  - 精力不足时的冒险行为 → riskLevel自动+1

**修改** `buildActionResultPrompt`
- 新增 `isFreeAction?: boolean` 参数
- 当 `isFreeAction=true` 时，prompt强调：玩家描述了自定义行动，必须基于该描述裁定结果，不能替代玩家意图

#### 前端变更

**StoryPage.tsx** 行动选项区域底部新增：
- 一个文本输入框 + "执行"按钮
- placeholder: "描述你想做的事..."
- 输入限制2-100字
- 提交后调用 `api.freeAct()`
- 结果处理与 `handleAct` 一致

**api/client.ts** 新增：
- `freeAct(roomId, characterId, actionText)` → POST `/game/free-act`

---

### 二、世界之谜 (World Mystery)

**目标**：每个房间有一个终极谜题，所有线索指向它，需要多人共享信息才能解开。

#### 数据库变更

新增 `world_mysteries` 表：
```sql
CREATE TABLE IF NOT EXISTS world_mysteries (
  id TEXT PRIMARY KEY,
  roomId TEXT NOT NULL REFERENCES rooms(id),
  title TEXT NOT NULL,                    -- 谜题名称，如"消失的城主"
  description TEXT NOT NULL DEFAULT '',    -- 谜题描述
  secret TEXT NOT NULL DEFAULT '',         -- 真相（对玩家隐藏）
  totalClues INTEGER NOT NULL DEFAULT 5,  -- 需要找到的线索总数
  foundClueCount INTEGER NOT NULL DEFAULT 0,
  isRevealed INTEGER NOT NULL DEFAULT 0,  -- 是否已被解开
  revealedAt TEXT,
  rewardItems TEXT NOT NULL DEFAULT '[]',  -- 解谜奖励
  createdAt TEXT NOT NULL DEFAULT (datetime('now'))
);
```

新增 `mystery_clues` 表：
```sql
CREATE TABLE IF NOT EXISTS mystery_clues (
  id TEXT PRIMARY KEY,
  mysteryId TEXT NOT NULL REFERENCES world_mysteries(id),
  roomId TEXT NOT NULL,
  clueText TEXT NOT NULL,        -- 线索文本
  hintLocation TEXT NOT NULL,    -- 线索可能被发现的地点
  requiredSkill TEXT NOT NULL,   -- 发现该线索需要的技能（如"洞察Lv2"）
  isFound INTEGER NOT NULL DEFAULT 0,
  foundByCharacterId TEXT,
  foundAt TEXT,
  createdAt TEXT NOT NULL DEFAULT (datetime('now'))
);
```

#### 后端变更

**房间创建时**：生成1个世界之谜
- 在 `POST /rooms` 或角色首次进入房间时触发
- AI根据房间setting/style生成谜题
- 生成5-8条线索，分布在不同地点、需要不同技能

**新路由** `GET /game/mystery/:roomId`
- 返回当前房间的世界之谜（不包含secret字段）
- 返回已发现的线索列表
- 返回谜题进度（foundClueCount/totalClues）

**新路由** `POST /game/mystery/attempt-solve`
- 接收：`{ roomId, characterId, answer }` (玩家尝试回答谜题)
- 如果所有线索已找到且答案与secret匹配（模糊匹配）：
  - 标记 `isRevealed=1`
  - 给房间内所有角色发放奖励
  - 生成"世界之谜解开"的观察通知
  - 生成新的世界之谜（保持游戏持续）

**线索发现机制**：
- 修改 `generateScene` prompt，当角色在特定地点且技能等级足够时，生成一个"调查线索"的选项
- 当 `add_key_fact` 的statePatch与某个未发现线索匹配时，自动标记线索为已发现
- 线索发现后创建全房间观察通知

**新增Prompt** `buildMysteryGenerationPrompt`
- 输入：世界设定、风格
- 输出：谜题 + 真相 + 线索列表（每条包含地点、所需技能、内容）

#### 前端变更

**StoryPage.tsx** 信息栏新增：
- "世界之谜"区块，显示谜题名称、进度条（已发现/总线索数）、已发现线索列表
- 当所有线索找到后，显示"尝试解谜"按钮

**新增API** `api.getMystery(roomId)`, `api.attemptMysterySolve(roomId, characterId, answer)`

---

### 三、危机系统 (Crisis System)

**目标**：限时世界事件需要多人协作应对，创造紧迫感和社交压力。

#### 数据库变更

新增 `crises` 表（替代rooms表中的crisisEvent/crisisDeadline字段）：
```sql
CREATE TABLE IF NOT EXISTS crises (
  id TEXT PRIMARY KEY,
  roomId TEXT NOT NULL REFERENCES rooms(id),
  title TEXT NOT NULL,              -- 危机名称，如"暗潮涌动"
  description TEXT NOT NULL,        -- 危机描述
  crisisType TEXT NOT NULL,         -- 危机类型：combat/social/explore/craft
  severity INTEGER NOT NULL DEFAULT 1, -- 严重度 1-5
  requiredContributions INTEGER NOT NULL DEFAULT 10, -- 需要的总贡献度
  currentContributions INTEGER NOT NULL DEFAULT 0,
  deadline TEXT NOT NULL,           -- 截止日期
  isResolved INTEGER NOT NULL DEFAULT 0,
  isFailed INTEGER NOT NULL DEFAULT 0,
  resolvedAt TEXT,
  failureEffect TEXT NOT NULL DEFAULT '', -- 失败后果描述
  successReward TEXT NOT NULL DEFAULT '[]', -- 成功奖励
  createdAt TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS crisis_contributions (
  id TEXT PRIMARY KEY,
  crisisId TEXT NOT NULL REFERENCES crises(id),
  characterId TEXT NOT NULL,
  actionText TEXT NOT NULL,     -- 贡献描述
  contributionValue INTEGER NOT NULL DEFAULT 1, -- 贡献值
  skillUsed TEXT NOT NULL,      -- 使用的技能
  createdAt TEXT NOT NULL DEFAULT (datetime('now'))
);
```

#### 后端变更

**危机生成**：
- 每日归档时，如果房间没有活跃危机，有30%概率生成一个
- 危机类型与技能系统挂钩：
  - combat（对抗/格斗）— 需要战斗力
  - social（交际）— 需要外交力
  - explore（洞察/轻功）— 需要探索力
  - craft（巧手）— 需要制作力
- 不同技能等级贡献不同值：Lv1=1, Lv2=2, Lv3=3, Lv4=4, Lv5=5

**修改** `generateScene` prompt：
- 当有活跃危机时，场景描述中体现危机的影响
- 必须生成至少1个"应对危机"的行动选项
- 危机相关选项的contribution值更高

**修改** `/act` 路由：
- 当行动的tone与当前危机类型匹配时，自动计算contribution值
- 更新crises表的currentContributions
- 如果达到requiredContributions，标记危机为已解决，发放奖励
- 创建全房间观察通知

**危机失败**：
- Cron任务检查deadline，如果已过且未解决：
  - 标记 `isFailed=1`
  - 执行failureEffect（影响所有角色：降低属性、丢失物品等）
  - 创建观察通知

**新增路由**：
- `GET /game/crisis/:roomId` — 获取当前活跃危机
- `POST /game/crisis/generate` — 手动触发危机生成（测试用）

**新增Prompt** `buildCrisisGenerationPrompt`

#### 前端变更

**StoryPage.tsx** 新增危机横幅：
- 在场景卡片上方显示紧急横幅（红色边框）
- 显示：危机名称、描述、进度条（贡献度/需要）、剩余时间
- 紧迫感：剩余时间<1天时闪烁

---

### 四、关系系统 (Relationship System)

**目标**：玩家之间的互动产生真实关系，关系影响游戏选项和结果。

#### 数据库变更

新增 `relationships` 表：
```sql
CREATE TABLE IF NOT EXISTS relationships (
  id TEXT PRIMARY KEY,
  roomId TEXT NOT NULL,
  fromCharacterId TEXT NOT NULL,
  toCharacterId TEXT NOT NULL,
  bondType TEXT NOT NULL DEFAULT 'neutral', -- ally/friend/neutral/rival/enemy
  bondStrength INTEGER NOT NULL DEFAULT 0,  -- -100到100
  trustLevel INTEGER NOT NULL DEFAULT 50,   -- 0-100
  sharedSecrets TEXT NOT NULL DEFAULT '[]', -- 共享的秘密
  interactions INTEGER NOT NULL DEFAULT 0,  -- 互动次数
  lastInteractionAt TEXT,
  createdAt TEXT NOT NULL DEFAULT (datetime('now')),
  updatedAt TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(fromCharacterId, toCharacterId)
);
```

#### 后端变更

**关系变更触发**：
- 传信：+5 bondStrength, +3 trustLevel
- 赠礼：+8 bondStrength, +5 trustLevel
- 直接互动（interact_character）：+3 bondStrength, +2 trustLevel
- 背叛/伤害（statePatch中 op=betray_character）：-20 bondStrength, -30 trustLevel
- 拒绝交易/无视请求：-5 bondStrength, -5 trustLevel

**bondType 自动计算**：
- bondStrength >= 50 → ally
- bondStrength >= 20 → friend
- bondStrength -20~20 → neutral
- bondStrength <= -20 → rival
- bondStrength <= -50 → enemy

**关系影响游戏**：
- 修改 `generateScene` prompt：
  - 传入角色间关系信息
  - 盟友：可生成"合作"选项，成功率更高
  - 敌对：可生成"对抗"选项，更危险但可能获得更多
  - 信任度高的角色间可分享秘密
- 修改 `generateActionResult` prompt：
  - 盟友在附近时，成功率+10%
  - 敌人在附近时，可能遭遇干扰

**新增路由**：
- `GET /game/relationships/:characterId` — 获取角色的所有关系
- statePatch新增 `op: "betray_character"` — 背叛行动，大幅降低关系

#### 前端变更

**StoryPage.tsx** 同伴区域增强：
- 每个同伴显示关系标签（盟友/朋友/中立/对手/敌人）
- 点击同伴可查看关系详情
- 互动后显示关系变化toast

---

### 五、永久后果 (Permanent Consequences)

**目标**：让选择真正有重量，物品可以永久失去，关键选择不可逆。

#### 后端变更

**1. 物品耐久系统**：
- 高风险行动失败时，有概率损坏物品
- 新增 statePatch op: `damage_item`，text格式："物品名::损坏程度(partial/destroyed)"
- partial: 物品名变为"损坏的XXX"，功能降级
- destroyed: 物品从背包中永久移除
- `buildActionResultPrompt` 中强调：high risk + failed/complication → 可损坏物品

**2. 永久伤痕**：
- 新增状态 `permanentInjury: string[]` 存储在character status中
- 触发条件：health=injured时再次受high risk伤害
- 效果：永久降低特定技能上限（如"右臂受伤"→格斗/巧手maxLevel-1）
- 休息和归档不恢复永久伤痕
- 显示在前端状态栏中

**3. 世界永久变更**：
- 新增 statePatch op: `permanent_world_change`
- 效果：修改地点state为永久标记（如"被烧毁"、"已坍塌"）
- 被标记的地点不再提供某些选项
- `buildScenePrompt` 中读取并体现这些永久变更

**4. 不可逆选择**：
- 某些行动选项标记 `irreversible: true`
- 执行后，该选项的反向行动不再生成
- 例如：加入势力后不可退出（只能被驱逐）、烧毁桥梁后不可通行

#### 前端变更

- 永久伤痕显示在状态栏
- 不可逆选项显示警告标记"⚠ 此行动不可逆"
- 物品损坏/销毁toast通知

---

## 实现优先级

| 优先级 | 系统 | 影响力 | 实现复杂度 |
|--------|------|--------|-----------|
| P0 | 自由行动输入 | 极高（改变核心体验） | 中 |
| P1 | 世界之谜 | 高（长期留存） | 高 |
| P2 | 危机系统 | 高（社交协作） | 中 |
| P3 | 关系系统 | 中高（社交深度） | 中 |
| P4 | 永久后果 | 中（选择重量） | 低 |

## 实现顺序

1. 自由行动输入（P0）— 最小改动最大收益
2. 世界之谜（P1）— 长期目标
3. 危机系统（P2）— 社交协作
4. 关系系统（P3）— 社交深度
5. 永久后果（P4）— 选择重量

---

## 六、闭环增强（P5 — 系统完整性与留存）

### 问题

五大核心系统虽然已实现，但存在以下闭环缺失：
1. **关系不可见** — 玩家看不到自己与他人的关系，社交无感
2. **成长不可见** — 技能升级了但界面没有反馈，进步感缺失
3. **线索不能分享** — 世界之谜号称多人协作，但无法共享线索
4. **贡献无差异** — 危机贡献者和旁观者拿一样奖励，没有激励
5. **关系不影响游戏** — 盟友/敌人只是标签，不影响行动结果
6. **离开无感知** — 玩家几天不上线回来什么都不知道，没有召回钩子
7. **不可逆无标记** — 重要选择没有警告，玩家不知道后果严重

### 实现

#### 6.1 关系标签可见

**前端变更**：
- `StoryPage.tsx` 新增 `relationships` 状态，通过 `api.getRelationships()` 获取
- 同伴行每个角色旁显示关系标签：盟友(绿)、朋友(浅绿)、对手(黄)、敌人(红)
- 行动后刷新关系数据

#### 6.2 技能成长可见

**前端变更**：
- `StoryPage.tsx` 新增 `skills` 状态，通过 `api.getSkills()` 获取
- 状态栏显示前4个技能的名称和等级（如"洞察3"）
- 行动后刷新技能数据

#### 6.3 线索分享机制

**后端变更**：
- `POST /game/message` 新增 `shareClueId` 参数
- 传信时可附带已发现的线索，收信人可看到线索详情
- 线索分享增加更多关系好感（bond +10, trust +8）

**前端变更**：
- 传信模态框新增"分享线索"区域
- 显示已发现线索列表，点击选中后随信发送
- 发送后显示"已将线索分享给XXX"的toast

#### 6.4 危机贡献差异化奖励

**后端变更**：
- `checkCrisisContribution()` 重构奖励逻辑：
  - 贡献者：获得全部奖励物品 + 声望 +10
  - 非贡献者：仅获得1件奖励物品 + 声望 +3，且通知"你并未参与应对……"
- 通过 `crisis_contributions` 表区分贡献者和旁观者

#### 6.5 关系影响行动结果

**后端变更**：
- `buildActionResultPrompt()` 和 `buildFreeActionResultPrompt()` 新增 `relationships` 参数
- Prompt 注入关系信息和影响规则：
  - 盟友在场 → 成功率更高、结果更积极
  - 敌人在场 → 可能遭遇干扰、结果更消极
  - 朋友 → 轻微帮助
  - 对手 → 可能制造小麻烦
- `/act` 和 `/free-act` 路由查询并传入角色关系数据

#### 6.6 离线召回（Catch-up）

**后端变更**：
- 新增 `GET /game/catch-up/:characterId` 路由
- 检查 `lastActionDate` 是否在今天之前
- 返回：摘要、重要事件、活跃危机、新发现的线索、未读观察数、未读消息数、离开天数

**前端变更**：
- `StoryPage.tsx` 首次加载时调用 `api.getCatchUp()`
- 如有离线内容，弹窗显示：
  - 离开天数和事件概要
  - 重要事件列表
  - 活跃危机提醒
  - 他人发现的新线索
  - 未读观察/消息数
- 点击"我知道了"关闭

#### 6.7 不可逆行动标记

**后端变更**：
- 场景生成 Prompt 新增不可逆行动规则
- `ActionOption` 新增 `irreversible?: boolean` 字段
- 每次场景最多1个不可逆选项
- 不可逆选项通常为高风险(high)

**前端变更**：
- 不可逆选项左侧红色边框 + "⚠ 不可逆"标签
- 点击不可逆选项时弹出 `window.confirm()` 确认
- 确认后才执行行动
