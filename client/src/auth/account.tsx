import { createContext, useContext } from 'react';
import type { Role } from './roles.ts';

export type Account =
  | { phase: 'loading' }
  | { phase: 'anonymous' }
  | { phase: 'ready'; role: Role; token: string }
  | { phase: 'error'; message: string };

type AccountContextValue = {
  account: Account;
  notice: string;
  clearNotice: () => void;
  retry: () => void;
};

export const AccountContext = createContext<AccountContextValue | null>(null);

export function useAccount(): AccountContextValue {
  const value = useContext(AccountContext);
  if (!value) {
    throw new Error('Compte absent');
  }
  return value;
}
