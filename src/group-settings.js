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

  // A missing key means ON: a group the bot has just joined should greet people
  // without anyone having to switch it on. Only an explicit off value counts as
  // off, and anything unrecognised falls back rather than silently disabling.
  const ON_VALUES = ['1', 'true', 'on', 'yes'];
  const OFF_VALUES = ['0', 'false', 'off', 'no'];

  async function getFlag(groupId, name, fallback = true) {
    if (!enabled) return fallback;
    try {
      const value = await command(`get/${encodeURIComponent(keyFor(groupId, name))}`);
      if (value === null || value === undefined || value === '') return fallback;
      const raw = String(value).trim().toLowerCase();
      if (ON_VALUES.includes(raw)) return true;
      if (OFF_VALUES.includes(raw)) {
        logger.log(`group setting ${name} is off (stored value: ${raw})`);
        return false;
      }
      logger.log(`group setting ${name} had an unexpected value, treating it as ${fallback ? 'on' : 'off'}`);
      return fallback;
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

  async function setValue(key, value) {
    if (!enabled) return false;
    try {
      await command(`set/${encodeURIComponent(sanitize(key))}/${encodeURIComponent(String(value))}`);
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
