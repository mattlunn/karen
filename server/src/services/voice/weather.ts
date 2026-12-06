export interface OpenMeteoForecast {
  current: {
    temperature_2m: number;
    weather_code: number;
  };
  daily: {
    weather_code: number[];
    temperature_2m_max: number[];
    temperature_2m_min: number[];
    precipitation_probability_max: number[];
  };
}

// WMO weather interpretation codes, as Open-Meteo reports them.
const CONDITIONS: Record<number, string> = {
  0: 'clear skies',
  1: 'mostly clear',
  2: 'partly cloudy',
  3: 'overcast',
  45: 'fog',
  48: 'freezing fog',
  51: 'light drizzle',
  53: 'drizzle',
  55: 'heavy drizzle',
  56: 'freezing drizzle',
  57: 'freezing drizzle',
  61: 'light rain',
  63: 'rain',
  65: 'heavy rain',
  66: 'freezing rain',
  67: 'freezing rain',
  71: 'light snow',
  73: 'snow',
  75: 'heavy snow',
  77: 'snow grains',
  80: 'light showers',
  81: 'showers',
  82: 'heavy showers',
  85: 'snow showers',
  86: 'heavy snow showers',
  95: 'thunderstorms',
  96: 'thunderstorms with hail',
  99: 'thunderstorms with hail',
};

const SPEAK_RAIN_CHANCE_FROM_PERCENT = 20;

function condition(code: number): string {
  return CONDITIONS[code] ?? 'unsettled';
}

export async function fetchForecast(latitude: number, longitude: number): Promise<OpenMeteoForecast> {
  // Two decimal places is about a kilometre: plenty for a forecast, without sending an exact address.
  const params = new URLSearchParams({
    latitude: latitude.toFixed(2),
    longitude: longitude.toFixed(2),
    current: 'temperature_2m,weather_code',
    daily: 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max',
    timezone: 'Europe/London',
    forecast_days: '2',
  });
  const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`);

  if (!response.ok) {
    throw new Error(`Open-Meteo request failed (${response.status}): ${await response.text()}`);
  }

  return response.json();
}

export function describeForecast(forecast: OpenMeteoForecast, day: 'today' | 'tomorrow'): string {
  const index = day === 'today' ? 0 : 1;
  const { daily } = forecast;
  const high = Math.round(daily.temperature_2m_max[index]);
  const low = Math.round(daily.temperature_2m_min[index]);
  const rainChance = daily.precipitation_probability_max[index];
  const sentences = [
    `${day === 'today' ? 'Today' : 'Tomorrow'}, ${condition(daily.weather_code[index])}, with a high of ${high} and a low of ${low}.`,
  ];

  if (day === 'today') {
    sentences.unshift(`It's ${Math.round(forecast.current.temperature_2m)} degrees and ${condition(forecast.current.weather_code)}.`);
  }

  if (rainChance >= SPEAK_RAIN_CHANCE_FROM_PERCENT) {
    sentences.push(`Rain is ${rainChance}% likely.`);
  }

  return sentences.join(' ');
}
