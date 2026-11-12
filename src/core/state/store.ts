export interface Store<T extends object> {
  get(): T;
  set(patch: Partial<T>): void;
  subscribe(fn: (state: T, previous: T) => void): () => void;
}

function shallowEqual<T extends object>(left: T, right: T): boolean {
  const keys = Object.keys(left) as Array<keyof T>;
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every((key) => Object.is(left[key], right[key]));
}

export function createStore<T extends object>(
  initial: T,
  queue: (callback: () => void) => void = queueMicrotask,
): Store<T> {
  let state = { ...initial };
  let previousForNotification: T | null = null;
  let notificationQueued = false;
  const subscribers = new Set<(state: T, previous: T) => void>();

  const flush = (): void => {
    notificationQueued = false;
    const previous = previousForNotification;
    previousForNotification = null;
    if (previous === null || shallowEqual(state, previous)) return;
    const current = state;
    for (const subscriber of [...subscribers]) {
      if (!subscribers.has(subscriber)) continue;
      try {
        subscriber(current, previous);
      } catch (error) {
        console.error("[FastViz] store subscriber failed", error);
      }
    }
  };

  return {
    get(): T {
      return state;
    },
    set(patch: Partial<T>): void {
      const next = { ...state, ...patch };
      if (shallowEqual(state, next)) return;
      if (previousForNotification === null) previousForNotification = state;
      state = next;
      if (!notificationQueued) {
        notificationQueued = true;
        queue(flush);
      }
    },
    subscribe(fn): () => void {
      subscribers.add(fn);
      return () => subscribers.delete(fn);
    },
  };
}
