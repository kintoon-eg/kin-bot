// Scores for ".نقاطي", kept in the same Upstash Redis as the session so they
// survive a restart. The free host wipes its disk on every sleep, so a score in
// memory would reset a few times a day.
//
// The REST calls are the same shape the session store uses: POST <url>/<command>
// with the arguments in the path.

export function createScoreStore({ url, token, keyPrefix = 'kinbot:score' }, logger = console) {
  const enabled = Boolean(url && token);

  async function command(path) {
    const res = await fetch(`${url}/${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      throw new Error(`score store ${res.status}: ${(await res.text()).slice(0, 200)}`);
    }
    const json = await res.json();
    return json.result;
  }

  function keyFor(userId) {
    const id = String(userId || '').replace(/[^\d]/g, '');
    return `${keyPrefix}:${id || 'unknown'}`;
  }

  async function get(userId) {
    if (!enabled) return 0;
    try {
      return Number(await command(`get/${encodeURIComponent(keyFor(userId))}`)) || 0;
    } catch (err) {
      logger.warn(`score read failed: ${err.message}`);
      return 0;
    }
  }

  // Returns the new total, or null when the store could not be reached, so the
  // caller can say the score did not save instead of pretending it did.
  async function add(userId, points) {
    if (!enabled) return null;
    try {
      const value = await command(
        `incrby/${encodeURIComponent(keyFor(userId))}/${Math.trunc(points)}`,
      );
      return Number(value) || 0;
    } catch (err) {
      logger.warn(`score write failed: ${err.message}`);
      return null;
    }
  }

  return { get, add, enabled };
}
