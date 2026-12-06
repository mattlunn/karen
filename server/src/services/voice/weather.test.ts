import { describeForecast, OpenMeteoForecast } from './weather';

const forecast: OpenMeteoForecast = {
  current: { temperature_2m: 6.6, weather_code: 3 },
  daily: {
    weather_code: [61, 2],
    temperature_2m_max: [9.4, 11.2],
    temperature_2m_min: [3.6, 5.1],
    precipitation_probability_max: [80, 10],
  },
};

describe('describeForecast', () => {
  it('includes the current conditions for today', () => {
    expect(describeForecast(forecast, 'today')).toBe(
      "It's 7 degrees and overcast. Today, light rain, with a high of 9 and a low of 4. Rain is 80% likely."
    );
  });

  it('leaves out a small chance of rain', () => {
    expect(describeForecast(forecast, 'tomorrow')).toBe('Tomorrow, partly cloudy, with a high of 11 and a low of 5.');
  });
});
