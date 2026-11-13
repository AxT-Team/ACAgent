import { useCallback, useEffect, useState } from "react";
import { api } from "../api/client";

const cacheKey = (key: string) => `acagent.pref.${key}`;

function cached(key: string): unknown {
  try {
    const raw = localStorage.getItem(cacheKey(key));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

// usePref loads a per-user preference document from the server. A local copy
// renders the last known value instantly, the server copy wins once loaded.
export function usePref<T>(key: string, normalize: (raw: unknown) => T) {
  const [value, setValue] = useState<T>(() => normalize(cached(key)));

  useEffect(() => {
    let alive = true;
    api
      .get<unknown>(`/api/prefs/${key}`)
      .then((raw) => {
        if (!alive || raw === null) {
          return;
        }
        localStorage.setItem(cacheKey(key), JSON.stringify(raw));
        setValue(normalize(raw));
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [key, normalize]);

  const save = useCallback(
    async (next: T) => {
      const prev = value;
      setValue(next);
      localStorage.setItem(cacheKey(key), JSON.stringify(next));
      try {
        await api.put(`/api/prefs/${key}`, next);
      } catch (err) {
        setValue(prev);
        localStorage.setItem(cacheKey(key), JSON.stringify(prev));
        throw err;
      }
    },
    [key, value],
  );

  return [value, save] as const;
}
