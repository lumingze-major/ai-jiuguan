import initSqlJs, { Database as SqlJsDatabase, SqlJsStatic } from 'sql.js'
import fs from 'fs'
import path from 'path'

const DB_PATH = process.env.DATABASE_PATH || './data/ensemble.db'

let db: SqlJsDatabase | null = null

export async function initDb(): Promise<void> {
  if (db) return
  const dir = path.dirname(DB_PATH)
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
  const SQL = await initSqlJs()
  if (fs.existsSync(DB_PATH)) {
    db = new SQL.Database(fs.readFileSync(DB_PATH))
  } else {
    db = new SQL.Database()
  }
  db.run('PRAGMA foreign_keys = ON')
  initSchema()
  save()
}

function save() {
  if (db) fs.writeFileSync(DB_PATH, Buffer.from(db.export()))
}

function initSchema() {
  if (!db) return
  db.run(`
    CREATE TABLE IF NOT EXISTS rooms (id TEXT PRIMARY KEY, name TEXT NOT NULL, setting TEXT NOT NULL DEFAULT '', style TEXT NOT NULL DEFAULT '', timezone TEXT NOT NULL DEFAULT 'Asia/Shanghai', currentDate TEXT NOT NULL DEFAULT (date('now')), maxPlayers INTEGER NOT NULL DEFAULT 8, creatorUserId TEXT NOT NULL DEFAULT '', joinCode TEXT NOT NULL DEFAULT '', crisisEvent TEXT NOT NULL DEFAULT '', crisisDeadline TEXT NOT NULL DEFAULT '', createdAt TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS characters (id TEXT PRIMARY KEY, roomId TEXT NOT NULL REFERENCES rooms(id), userId TEXT NOT NULL DEFAULT '', name TEXT NOT NULL, gender TEXT NOT NULL DEFAULT '未知', identity TEXT NOT NULL DEFAULT '', age TEXT, appearance TEXT, personality TEXT NOT NULL DEFAULT '[]', background TEXT NOT NULL DEFAULT '', goal TEXT NOT NULL DEFAULT '', secrets TEXT NOT NULL DEFAULT '[]', inventory TEXT NOT NULL DEFAULT '[]', locationId TEXT NOT NULL DEFAULT '', homeLocationId TEXT NOT NULL DEFAULT '', publicProfile TEXT NOT NULL DEFAULT '', privateMemory TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT '{"health":"healthy","energy":"full","mood":"平静","reputation":0,"physique":80}', todayActionCount INTEGER NOT NULL DEFAULT 0, lastActionDate TEXT NOT NULL DEFAULT '', factionId TEXT NOT NULL DEFAULT '', createdAt TEXT NOT NULL DEFAULT (datetime('now')), updatedAt TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS locations (id TEXT PRIMARY KEY, roomId TEXT NOT NULL REFERENCES rooms(id), name TEXT NOT NULL, ownerCharacterId TEXT, description TEXT NOT NULL DEFAULT '', items TEXT NOT NULL DEFAULT '[]', state TEXT NOT NULL DEFAULT '{}', connectedLocationIds TEXT NOT NULL DEFAULT '[]', locationType TEXT NOT NULL DEFAULT 'indoor', npcId TEXT NOT NULL DEFAULT '', createdAt TEXT NOT NULL DEFAULT (datetime('now')), updatedAt TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS world_events (id TEXT PRIMARY KEY, roomId TEXT NOT NULL REFERENCES rooms(id), actorCharacterId TEXT NOT NULL, targetCharacterIds TEXT NOT NULL DEFAULT '[]', actionText TEXT NOT NULL DEFAULT '', truth TEXT NOT NULL DEFAULT '', publicText TEXT DEFAULT '', visibility TEXT NOT NULL DEFAULT 'hidden', date TEXT NOT NULL, occurredAt TEXT NOT NULL DEFAULT (datetime('now')), discoveredByCharacterIds TEXT NOT NULL DEFAULT '[]', statePatch TEXT NOT NULL DEFAULT '[]', eventSize TEXT NOT NULL DEFAULT 'small', impactLevel TEXT NOT NULL DEFAULT 'none', statChanges TEXT NOT NULL DEFAULT '{}', causedByEventId TEXT, createdAt TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS observations (id TEXT PRIMARY KEY, roomId TEXT NOT NULL REFERENCES rooms(id), characterId TEXT NOT NULL, sourceEventId TEXT, text TEXT NOT NULL, date TEXT NOT NULL, createdAt TEXT NOT NULL DEFAULT (datetime('now')), readAt TEXT);
    CREATE TABLE IF NOT EXISTS daily_stories (id TEXT PRIMARY KEY, roomId TEXT NOT NULL, date TEXT NOT NULL, period TEXT NOT NULL DEFAULT 'night', novelText TEXT NOT NULL DEFAULT '', publicSummary TEXT NOT NULL DEFAULT '', privateCanonSummary TEXT NOT NULL DEFAULT '', keyFacts TEXT NOT NULL DEFAULT '[]', unresolvedThreads TEXT NOT NULL DEFAULT '[]', createdAt TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS key_facts (id TEXT PRIMARY KEY, roomId TEXT NOT NULL, date TEXT NOT NULL, fact TEXT NOT NULL, relatedCharacterIds TEXT NOT NULL DEFAULT '[]', relatedLocationIds TEXT NOT NULL DEFAULT '[]', relatedItem TEXT, isResolved INTEGER NOT NULL DEFAULT 0, resolvedAt TEXT, resolvedByEventId TEXT, createdAt TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS option_cache (id TEXT PRIMARY KEY, characterId TEXT NOT NULL, roomId TEXT NOT NULL, date TEXT NOT NULL, sceneText TEXT NOT NULL DEFAULT '', observations TEXT NOT NULL DEFAULT '[]', options TEXT NOT NULL DEFAULT '[]', createdAt TEXT NOT NULL DEFAULT (datetime('now')), expiresAt TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, roomId TEXT NOT NULL REFERENCES rooms(id), fromCharacterId TEXT NOT NULL, fromCharacterName TEXT NOT NULL DEFAULT '', toCharacterId TEXT NOT NULL, text TEXT NOT NULL, type TEXT NOT NULL DEFAULT 'message', replyToId TEXT NOT NULL DEFAULT '', giftItem TEXT NOT NULL DEFAULT '', readAt TEXT, createdAt TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS quests (id TEXT PRIMARY KEY, roomId TEXT NOT NULL REFERENCES rooms(id), characterId TEXT NOT NULL REFERENCES characters(id), title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', progress INTEGER NOT NULL DEFAULT 0, targetCount INTEGER NOT NULL DEFAULT 1, isCompleted INTEGER NOT NULL DEFAULT 0, rewardItems TEXT NOT NULL DEFAULT '[]', relatedKeyFactId TEXT NOT NULL DEFAULT '', createdAt TEXT NOT NULL DEFAULT (datetime('now')), completedAt TEXT);
    CREATE TABLE IF NOT EXISTS factions (id TEXT PRIMARY KEY, roomId TEXT NOT NULL REFERENCES rooms(id), name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', leaderCharacterId TEXT NOT NULL DEFAULT '', reputation TEXT NOT NULL DEFAULT '0', createdAt TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS npcs (id TEXT PRIMARY KEY, roomId TEXT NOT NULL REFERENCES rooms(id), name TEXT NOT NULL, identity TEXT NOT NULL DEFAULT '', personality TEXT NOT NULL DEFAULT '[]', secrets TEXT NOT NULL DEFAULT '[]', locationId TEXT NOT NULL DEFAULT '', dialogueHint TEXT NOT NULL DEFAULT '', tradeItems TEXT NOT NULL DEFAULT '[]', createdAt TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS skills (id TEXT PRIMARY KEY, characterId TEXT NOT NULL REFERENCES characters(id), name TEXT NOT NULL, level INTEGER NOT NULL DEFAULT 1, xp INTEGER NOT NULL DEFAULT 0, maxLevel INTEGER NOT NULL DEFAULT 5, createdAt TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS world_mysteries (id TEXT PRIMARY KEY, roomId TEXT NOT NULL REFERENCES rooms(id), title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', secret TEXT NOT NULL DEFAULT '', totalClues INTEGER NOT NULL DEFAULT 5, foundClueCount INTEGER NOT NULL DEFAULT 0, isRevealed INTEGER NOT NULL DEFAULT 0, revealedAt TEXT, rewardItems TEXT NOT NULL DEFAULT '[]', createdAt TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS mystery_clues (id TEXT PRIMARY KEY, mysteryId TEXT NOT NULL REFERENCES world_mysteries(id), roomId TEXT NOT NULL, clueText TEXT NOT NULL, hintLocation TEXT NOT NULL, requiredSkill TEXT NOT NULL DEFAULT '', isFound INTEGER NOT NULL DEFAULT 0, foundByCharacterId TEXT, foundAt TEXT, createdAt TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS crises (id TEXT PRIMARY KEY, roomId TEXT NOT NULL REFERENCES rooms(id), title TEXT NOT NULL, description TEXT NOT NULL, crisisType TEXT NOT NULL, severity INTEGER NOT NULL DEFAULT 1, requiredContributions INTEGER NOT NULL DEFAULT 10, currentContributions INTEGER NOT NULL DEFAULT 0, deadline TEXT NOT NULL, isResolved INTEGER NOT NULL DEFAULT 0, isFailed INTEGER NOT NULL DEFAULT 0, resolvedAt TEXT, failureEffect TEXT NOT NULL DEFAULT '', successReward TEXT NOT NULL DEFAULT '[]', createdAt TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS crisis_contributions (id TEXT PRIMARY KEY, crisisId TEXT NOT NULL REFERENCES crises(id), characterId TEXT NOT NULL, actionText TEXT NOT NULL, contributionValue INTEGER NOT NULL DEFAULT 1, skillUsed TEXT NOT NULL, createdAt TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE IF NOT EXISTS relationships (id TEXT PRIMARY KEY, roomId TEXT NOT NULL, fromCharacterId TEXT NOT NULL, toCharacterId TEXT NOT NULL, bondType TEXT NOT NULL DEFAULT 'neutral', bondStrength INTEGER NOT NULL DEFAULT 0, trustLevel INTEGER NOT NULL DEFAULT 50, sharedSecrets TEXT NOT NULL DEFAULT '[]', interactions INTEGER NOT NULL DEFAULT 0, lastInteractionAt TEXT, createdAt TEXT NOT NULL DEFAULT (datetime('now')), updatedAt TEXT NOT NULL DEFAULT (datetime('now')));
  `)
  // Migrations for existing DBs
  try { db.run("ALTER TABLE rooms ADD COLUMN creatorUserId TEXT NOT NULL DEFAULT ''") } catch (e) {}
  try { db.run("ALTER TABLE rooms ADD COLUMN joinCode TEXT NOT NULL DEFAULT ''") } catch (e) {}
  try { db.run("ALTER TABLE rooms ADD COLUMN crisisEvent TEXT NOT NULL DEFAULT ''") } catch (e) {}
  try { db.run("ALTER TABLE rooms ADD COLUMN crisisDeadline TEXT NOT NULL DEFAULT ''") } catch (e) {}
  try { db.run("ALTER TABLE characters ADD COLUMN userId TEXT NOT NULL DEFAULT ''") } catch (e) {}
  try { db.run("ALTER TABLE characters ADD COLUMN gender TEXT NOT NULL DEFAULT '未知'") } catch (e) {}
  try { db.run("ALTER TABLE characters ADD COLUMN identity TEXT NOT NULL DEFAULT ''") } catch (e) {}
  try { db.run("ALTER TABLE characters ADD COLUMN inventory TEXT NOT NULL DEFAULT '[]'") } catch (e) {}
  try { db.run("ALTER TABLE characters ADD COLUMN privateMemory TEXT NOT NULL DEFAULT ''") } catch (e) {}
  try { db.run("ALTER TABLE characters ADD COLUMN status TEXT NOT NULL DEFAULT '{\"health\":\"healthy\",\"energy\":\"full\",\"mood\":\"平静\",\"reputation\":0,\"physique\":80}'") } catch (e) {}
  try { db.run("ALTER TABLE characters ADD COLUMN locationId TEXT NOT NULL DEFAULT ''") } catch (e) {}
  try { db.run("ALTER TABLE characters ADD COLUMN homeLocationId TEXT NOT NULL DEFAULT ''") } catch (e) {}
  try { db.run("ALTER TABLE characters ADD COLUMN publicProfile TEXT NOT NULL DEFAULT ''") } catch (e) {}
  try { db.run("ALTER TABLE characters ADD COLUMN todayActionCount INTEGER NOT NULL DEFAULT 0") } catch (e) {}
  try { db.run("ALTER TABLE characters ADD COLUMN lastActionDate TEXT NOT NULL DEFAULT ''") } catch (e) {}
  try { db.run("ALTER TABLE characters ADD COLUMN factionId TEXT NOT NULL DEFAULT ''") } catch (e) {}
  try { db.run("ALTER TABLE characters ADD COLUMN archivedToday INTEGER NOT NULL DEFAULT 0") } catch (e) {}
  try { db.run("ALTER TABLE world_events ADD COLUMN eventSize TEXT NOT NULL DEFAULT 'small'") } catch (e) {}
  try { db.run("ALTER TABLE world_events ADD COLUMN impactLevel TEXT NOT NULL DEFAULT 'none'") } catch (e) {}
  try { db.run("ALTER TABLE world_events ADD COLUMN statChanges TEXT NOT NULL DEFAULT '{}'") } catch (e) {}
  try { db.run("ALTER TABLE world_events ADD COLUMN causedByEventId TEXT") } catch (e) {}
  try { db.run("ALTER TABLE daily_stories ADD COLUMN period TEXT NOT NULL DEFAULT 'night'") } catch (e) {}
  try { db.run("ALTER TABLE locations ADD COLUMN locationType TEXT NOT NULL DEFAULT 'indoor'") } catch (e) {}
  try { db.run("ALTER TABLE locations ADD COLUMN npcId TEXT NOT NULL DEFAULT ''") } catch (e) {}
  try { db.run("ALTER TABLE messages ADD COLUMN replyToId TEXT NOT NULL DEFAULT ''") } catch (e) {}
  try { db.run("ALTER TABLE messages ADD COLUMN giftItem TEXT NOT NULL DEFAULT ''") } catch (e) {}
  // Indexes for performance
  try { db.run("CREATE INDEX IF NOT EXISTS idx_messages_to ON messages(toCharacterId, readAt)") } catch (e) {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_events_room_date ON world_events(roomId, date)") } catch (e) {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_obs_char ON observations(characterId, readAt)") } catch (e) {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_quests_char ON quests(characterId, isCompleted)") } catch (e) {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_skills_char ON skills(characterId)") } catch (e) {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_mysteries_room ON world_mysteries(roomId, isRevealed)") } catch (e) {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_clues_mystery ON mystery_clues(mysteryId, isFound)") } catch (e) {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_crises_room ON crises(roomId, isResolved, isFailed)") } catch (e) {}
  try { db.run("CREATE INDEX IF NOT EXISTS idx_relationships_from ON relationships(fromCharacterId, toCharacterId)") } catch (e) {}
  try { db.run("CREATE UNIQUE INDEX IF NOT EXISTS idx_relationships_unique ON relationships(fromCharacterId, toCharacterId)") } catch (e) {}
}

export function getDb() {
  if (!db) throw new Error('DB not initialized')
  return {
    prepare(sql: string) {
      const stmt = db!.prepare(sql)
      return {
        get: (...params: any[]) => {
          if (params.length > 0) stmt.bind(params)
          const rows: any[] = []
          while (stmt.step()) rows.push(stmt.getAsObject())
          stmt.free()
          return rows[0] || null
        },
        all: (...params: any[]) => {
          if (params.length > 0) stmt.bind(params)
          const rows: any[] = []
          while (stmt.step()) rows.push(stmt.getAsObject())
          stmt.free()
          return rows
        },
        run: (...params: any[]) => {
          if (params.length > 0) stmt.bind(params)
          stmt.step()
          stmt.free()
          save()
          return { changes: 1 }
        }
      }
    },
    exec: (sql: string) => db!.run(sql)
  }
}

export function closeDb() {
  if (db) { save(); db.close(); db = null }
}
