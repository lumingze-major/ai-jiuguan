import { Room, Character } from '../types/index.js';

export function validateRoom(data: Partial<Room>): string | null {
  if (!data.name || typeof data.name !== 'string' || data.name.trim().length === 0) {
    return 'Room name is required and must be a non-empty string';
  }
  if (data.name.length > 100) {
    return 'Room name must be at most 100 characters';
  }
  if (data.description !== undefined && typeof data.description !== 'string') {
    return 'Description must be a string';
  }
  if (data.description && data.description.length > 2000) {
    return 'Description must be at most 2000 characters';
  }
  return null;
}

export function validateCharacter(data: Partial<Character>): string | null {
  if (!data.name || typeof data.name !== 'string' || data.name.trim().length === 0) {
    return 'Character name is required and must be a non-empty string';
  }
  if (data.name.length > 50) {
    return 'Character name must be at most 50 characters';
  }
  if (!data.personality || typeof data.personality !== 'string' || data.personality.trim().length === 0) {
    return 'Character personality is required';
  }
  if (!data.background || typeof data.background !== 'string' || data.background.trim().length === 0) {
    return 'Character background is required';
  }
  if (!data.goals || typeof data.goals !== 'string' || data.goals.trim().length === 0) {
    return 'Character goals are required';
  }
  if (data.status !== undefined && !['active', 'inactive', 'archived'].includes(data.status)) {
    return 'Status must be one of: active, inactive, archived';
  }
  return null;
}

export function validatePagination(page: unknown, pageSize: unknown): { page: number; pageSize: number } {
  const p = typeof page === 'string' ? parseInt(page, 10) : typeof page === 'number' ? page : 1;
  const ps = typeof pageSize === 'string' ? parseInt(pageSize, 10) : typeof pageSize === 'number' ? pageSize : 20;

  return {
    page: Number.isFinite(p) && p > 0 ? p : 1,
    pageSize: Number.isFinite(ps) && ps > 0 && ps <= 100 ? ps : 20,
  };
}
