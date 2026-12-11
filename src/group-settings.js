// Per-group switches that have to survive a restart, kept in the same Upstash
// Redis as the session and the scores. Right now there is one: whether the bot
// says welcome and goodbye in that group. Default is on, because he asked for
// it; the switch exists so a group can silence the bot instead of kicking it.

export function createGroupSettings({ url, token, keyPrefix = 'kinbot:group' }, logger = console) {
  const enabled = Boolean(url && token);

  async function command(path, body) {
    const res = await fetch(`${url}/${path}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { 'Content-Type': 'text/plain' }),
      },
      body,
    });
    if (!res.ok) {
      throw new Error(`group settings ${res.status}: ${(await res.text()).slice(0, 200)}`);
    }
    const json = await res.json();
    return json.result;
  }

  function keyFor(groupId, name) {
    const id = String(groupId || '').replace(/[^\w@.-]/g, '');
    return `${keyPrefix}:${id}:${name}`;
  }

  async function getFlag(groupId, name, fallback = true) {
    if (!enabled) return fallback;
    try {
      const value = await command(`get/${encodeURIComponent(keyFor(groupId, name))}`);
      if (value === null || value === undefined) return fallback;
      return String(value) === '1';
    } catch (err) {
      logger.warn(`group setting read failed: ${err.message}`);
      return fallback;
    }
  }

  async function setFlag(groupId, name, value) {
    if (!enabled) return false;
    try {
      await command(`set/${encodeURIComponent(keyFor(groupId, name))}/${value ? '1' : '0'}`);
      return true;
    } catch (err) {
      logger.warn(`group setting write failed: ${err.message}`);
      return false;
    }
  }

  // Generic string keys, used for the per-chat city and the mute switch.
  async function getValue(key, fallback = null) {
    if (!enabled) return fallback;
    try {
      const value = await command(`get/${encodeURIComponent(sanitize(key))}`);
      return value === null || value === undefined ? fallback : String(value);
    } catch (err) {
      logger.warn(`value read failed: ${err.message}`);
      return fallback;
    }
  }

  // A value with an expiry, written in the request body so a long JSON string
  // does not have to survive a URL.
  async function setValue(key, value, ttlSeconds = 0) {
    if (!enabled) return false;
    try {
      const name = encodeURIComponent(sanitize(key));
      const path = ttlSeconds > 0 ? `set/${name}/ex/${Math.round(ttlSeconds)}` : `set/${name}`;
      await command(path, String(value));
      return true;
    } catch (err) {
      logger.warn(`value write failed: ${err.message}`);
      return false;
    }
  }

  function sanitize(key) {
    return String(key || '').replace(/[^\w@.:-]/g, '');
  }

  return {
    getValue,
    setValue,
    welcomeEnabled: (groupId) => getFlag(groupId, 'welcome', true),
    setWelcome: (groupId, value) => setFlag(groupId, 'welcome', value),
    enabled,
  };
}
