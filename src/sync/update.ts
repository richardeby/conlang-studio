/**
 * New versions of the app. The laptop serves /precache-manifest.json with the newest build's id;
 * this build knows its own (__BUILD_ID__). When they differ, the top bar offers Update.
 *
 * The installed phone app stays alive in the background, so without this a deploy only arrives
 * after the app is swiped away and reopened.
 */

export const BUILD_ID = __BUILD_ID__

/** The newest build's id when it is not this one; null when this is current or the laptop is out of reach. */
export async function newerBuild(): Promise<string | null> {
  try {
    // A unique address: an older service worker would otherwise answer from its cache.
    const res = await fetch(`/precache-manifest.json?check=${Date.now().toString(36)}`, { cache: 'no-store' })
    if (!res.ok) return null
    const manifest = (await res.json()) as { version?: unknown }
    return typeof manifest.version === 'string' && manifest.version !== BUILD_ID ? manifest.version : null
  } catch {
    return null
  }
}

/** Ask the browser to look for a new service worker too (it checks on its own only now and then). */
export function checkWorker(): void {
  try {
    void navigator.serviceWorker
      ?.getRegistration()
      .then((registration) => registration?.update())
      .catch(() => undefined)
  } catch {
    /* no service worker here */
  }
}

/**
 * Have the service worker store the new build first, then reload into it. Waiting for the worker
 * means a slow link to the laptop still starts the new build instead of the cached old one.
 */
export async function applyUpdate(): Promise<void> {
  try {
    const registration = await navigator.serviceWorker?.getRegistration()
    const worker = registration?.active
    if (worker) {
      await new Promise<void>((resolve) => {
        const channel = new MessageChannel()
        const timer = window.setTimeout(resolve, 20000)
        channel.port1.onmessage = () => {
          window.clearTimeout(timer)
          resolve()
        }
        worker.postMessage({ type: 'refresh' }, [channel.port2])
      })
    }
  } catch {
    /* reload anyway */
  }
  window.location.reload()
}
