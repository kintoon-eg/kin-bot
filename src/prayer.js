// Prayer times for ".اذان". The times come from the Aladhan API (free, no key),
// which returns the day's timings for a city in the city's own timezone. The
// city is stored per chat, defaulting to Sohag.

export const PRAYERS = [
  { key: 'Fajr', label: 'الفجر' },
  { key: 'Sunrise', label: 'الشروق' },
  { key: 'Dhuhr', label: 'الظهر' },
  { key: 'Asr', label: 'العصر' },
  { key: 'Maghrib', label: 'المغرب' },
  { key: 'Isha', label: 'العشاء' },
];

export const DEFAULT_CITY = 'Sohag';

// The Egyptian General Authority of Survey calculation method.
const METHOD = 5;

export async function fetchTimings({ city = DEFAULT_CITY, country = 'Egypt', fetchImpl = fetch }) {
  const url =
    'https://api.aladhan.com/v1/timingsByCity' +
    `?city=${encodeURIComponent(city)}&country=${encodeURIComponent(country)}&method=${METHOD}`;
  const res = await fetchImpl(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`prayer times ${res.status}`);
  const json = await res.json();
  const data = json?.data;
  if (!data?.timings) throw new Error('prayer times: unexpected response');

  const timings = PRAYERS.map(({ key, label }) => ({
    key,
    label,
    time: String(data.timings[key] || '').slice(0, 5),
  })).filter((entry) => entry.time);

  return {
    city: data.meta?.city || city,
    timezone: data.meta?.timezone || 'Africa/Cairo',
    date: data.date?.readable || '',
    timings,
  };
}

// The next prayer is the first one whose clock time is still ahead of the
// current local time in the city. Comparing HH:MM strings avoids timezone maths
// and is enough for ordering.
export function nextPrayer(timings, nowLocal = currentLocalTime('Africa/Cairo')) {
  return timings.find((entry) => entry.time > nowLocal) || null;
}

export function currentLocalTime(timeZone = 'Africa/Cairo', now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const hour = parts.find((part) => part.type === 'hour')?.value || '00';
  const minute = parts.find((part) => part.type === 'minute')?.value || '00';
  return `${hour}:${minute}`;
}
