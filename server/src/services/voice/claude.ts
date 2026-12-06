import Anthropic from '@anthropic-ai/sdk';
import config from '../../config';
import dayjs from '../../dayjs';
import { fetchForecast } from './weather';

const MAX_REQUESTS = 5;

let client: Anthropic | undefined;

function systemPrompt(): string {
  return [
    'You are the voice assistant in a family home, answering through a smart speaker.',
    'Your reply is read aloud, so keep it as short as possible: usually one short sentence of plain spoken English, with only the detail the question needs, and no markdown, lists, links or citations.',
    "Never mention checking the forecast, searching or using tools; just give the answer.",
    'Latency-sensitive; begin your visible answer immediately.',
    'Use get_forecast for the weather at home, and web search for anything else current, such as weather elsewhere, news, sport or opening times, and for facts you\'re unsure of.',
    `It's ${dayjs().format('dddd D MMMM YYYY, HH:mm')} where the household lives.`,
    config.voice.claude.context,
  ].join('\n\n');
}

export async function askClaude(question: string): Promise<string> {
  client ??= new Anthropic({ apiKey: config.voice.claude.api_key, timeout: 25_000, maxRetries: 1 });

  const { city, region, country } = config.voice.claude.location;
  const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [{ role: 'user', content: question }];
  // Built once, as the thinking blocks sent back with a tool result are only valid behind the same prompt.
  const system = systemPrompt();

  for (let request = 0; request < MAX_REQUESTS; request++) {
    const response = await client.beta.messages.create({
      model: 'claude-opus-5-5',
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low' },
      system,
      tools: [
        {
          name: 'get_forecast',
          description: 'The forecast for home: current conditions, the next 24 hours by hour, and the next 7 days.',
          input_schema: { type: 'object', properties: {}, additionalProperties: false },
          strict: true,
        },
        {
          type: 'web_search_20260318',
          name: 'web_search',
          max_uses: 3,
          user_location: { type: 'approximate', city, region, country, timezone: 'Europe/London' },
        },
      ],
      messages,
    });

    // A long web search can pause the server's turn; sending it back unchanged resumes it.
    if (response.stop_reason === 'pause_turn') {
      messages.push({ role: 'assistant', content: response.content });
      continue;
    }

    if (response.stop_reason === 'tool_use') {
      const forecast = JSON.stringify(await fetchForecast(config.location.latitude, config.location.longitude));

      messages.push({ role: 'assistant', content: response.content });
      messages.push({
        role: 'user',
        content: response.content
          .filter((block): block is Anthropic.Beta.Messages.BetaToolUseBlock => block.type === 'tool_use')
          .map((block) => ({ type: 'tool_result', tool_use_id: block.id, content: forecast })),
      });
      continue;
    }

    if (response.stop_reason === 'refusal') {
      return "Sorry, I can't help with that.";
    }

    return response.content
      .filter((block): block is Anthropic.Beta.Messages.BetaTextBlock => block.type === 'text')
      .map((block) => block.text)
      .join('')
      .trim();
  }

  throw new Error(`Claude hadn't answered after ${MAX_REQUESTS} requests`);
}
