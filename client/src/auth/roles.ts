export type Role = 'agent' | 'admin' | 'manager' | 'collaborateur';

const HOMES: Record<Role, string> = {
  agent: '/admin',
  admin: '/b2b/admin',
  manager: '/b2b/manager',
  collaborateur: '/b2b/collaborateur',
};

export function isRole(value: unknown): value is Role {
  return value === 'agent' || value === 'admin' || value === 'manager' || value === 'collaborateur';
}

export function homePath(role: Role): string {
  return HOMES[role];
}
