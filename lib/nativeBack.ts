/**
 * Small registry that lets any in-app overlay (menu drawer, AI support panel,
 * sheet or modal) consume the Android hardware back button before it is allowed
 * to navigate back or close the app.
 *
 * An overlay registers a handler that returns `true` when it handled the press
 * (for example by closing itself). Handlers are consulted most-recently
 * registered first, so the top-most overlay wins.
 */

type BackHandler = () => boolean;

const handlers: BackHandler[] = [];

/** Register a back handler. Returns an unsubscribe function for effect cleanup. */
export function registerBackHandler(handler: BackHandler): () => void {
  handlers.push(handler);
  return () => {
    const index = handlers.indexOf(handler);
    if (index !== -1) handlers.splice(index, 1);
  };
}

/** Returns true when any registered overlay consumed the back press. */
export function runBackHandlers(): boolean {
  for (let i = handlers.length - 1; i >= 0; i--) {
    try {
      if (handlers[i]()) return true;
    } catch {
      // Ignore a misbehaving handler and let the next one try.
    }
  }
  return false;
}
