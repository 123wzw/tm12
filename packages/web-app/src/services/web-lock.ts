const ACQUIRE_TIMEOUT_MS = 5000;
const LOCK_PREFIX = 'medimage:annotation:';

export interface LockOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface LockHandle {
  release: () => Promise<void>;
  isHeld: () => boolean;
}

const activeLocks = new Set<string>();

function generateLockKey(resource: string): string {
  return `${LOCK_PREFIX}${resource}`;
}

function isWebLocksSupported(): boolean {
  return typeof navigator !== 'undefined' && 'locks' in navigator;
}

export async function acquireWebLock(
  resource: string,
  options: LockOptions = {}
): Promise<LockHandle> {
  const lockKey = generateLockKey(resource);
  const timeoutMs = options.timeoutMs ?? ACQUIRE_TIMEOUT_MS;

  if (!isWebLocksSupported()) {
    if (activeLocks.has(lockKey)) {
      throw new Error(`Lock not available for resource: ${resource}`);
    }
    activeLocks.add(lockKey);
    return {
      release: async () => {
        activeLocks.delete(lockKey);
      },
      isHeld: () => activeLocks.has(lockKey),
    };
  }

  let lockHeld = false;
  let releaseFn: (() => void) | null = null;

  const lockPromise = new Promise<LockHandle>((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error(`Timeout acquiring lock for resource: ${resource}`));
    }, timeoutMs);

    if (options.signal?.aborted) {
      clearTimeout(timeout);
      reject(new Error('Lock acquisition aborted'));
      return;
    }

    navigator.locks.request(lockKey, { signal: options.signal }, async (lock) => {
      if (!lock) {
        clearTimeout(timeout);
        reject(new Error(`Failed to acquire lock for resource: ${resource}`));
        return;
      }

      clearTimeout(timeout);
      lockHeld = true;
      activeLocks.add(lockKey);

      let released = false;
      releaseFn = () => {
        if (!released) {
          released = true;
          lockHeld = false;
          activeLocks.delete(lockKey);
        }
      };

      resolve({
        release: async () => {
          if (releaseFn) {
            releaseFn();
          }
        },
        isHeld: () => lockHeld && activeLocks.has(lockKey),
      });

      await new Promise<void>((resolveRelease) => {
        releaseFn = () => {
          if (!released) {
            released = true;
            lockHeld = false;
            activeLocks.delete(lockKey);
            resolveRelease();
          }
        };
      });
    });
  });

  return lockPromise;
}

export async function releaseWebLock(resource: string): Promise<void> {
  const lockKey = generateLockKey(resource);
  activeLocks.delete(lockKey);
}

export function isLockHeld(resource: string): boolean {
  return activeLocks.has(generateLockKey(resource));
}

export async function withWebLock<T>(
  resource: string,
  fn: () => Promise<T>,
  options: LockOptions = {}
): Promise<T> {
  const lock = await acquireWebLock(resource, options);
  try {
    return await fn();
  } finally {
    await lock.release();
  }
}
