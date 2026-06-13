export interface Room {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface Character {
  id: string;
  roomId: string;
  name: string;
  personality: string;
  background: string;
  goals: string;
  status: 'active' | 'inactive' | 'archived';
  createdAt: string;
  updatedAt: string;
}

export interface GameState {
  id: string;
  roomId: string;
  round: number;
  phase: 'observation' | 'reflection' | 'action' | 'completed';
  summary: string;
  metadata: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
}

export interface Observation {
  id: string;
  roomId: string;
  characterId: string;
  gameStateId: string;
  content: string;
  type: 'public' | 'private';
  createdAt: string;
}

export interface StoryEvent {
  id: string;
  roomId: string;
  gameStateId: string;
  round: number;
  characterId: string | null;
  characterName: string | null;
  eventType: 'narration' | 'dialogue' | 'action' | 'system';
  content: string;
  createdAt: string;
}

export interface ApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
}

export interface PaginatedResponse<T> extends ApiResponse<T[]> {
  total: number;
  page: number;
  pageSize: number;
}
