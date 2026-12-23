import { useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import type { ViewBy } from './movements';

const storageKey = (tenantId: string | null | undefined) => `cashFlow.viewBy:${tenantId ?? 'anon'}`;

function read(key: string): ViewBy {
  try {
    const value = localStorage.getItem(key);
    return value === 'category' || value === 'account' ? value : 'date';
  } catch {
    return 'date';
  }
}

// "Ver por" das Movimentações, lembrado no navegador por tenant.
export function useViewBy(): [ViewBy, (view: ViewBy) => void] {
  const { user } = useAuth();
  const key = storageKey(user?.tenantId);
  const [view, setView] = useState<ViewBy>(() => read(key));
  return [
    view,
    (next: ViewBy) => {
      setView(next);
      try {
        localStorage.setItem(key, next);
      } catch {
        /* storage indisponível */
      }
    },
  ];
}
