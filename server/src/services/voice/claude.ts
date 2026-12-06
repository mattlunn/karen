import Anthropic from '@anthropic-ai/sdk';
import config from '../../config';
import dayjs from '../../dayjs';

const MAX_RESUMES = 3;

let client: Anthropic | undefined;

function systemPrompt(): string {
  return [
    'You are the voice assistant in a family home, answering through a smart speaker.',
    'Your reply is read aloud, so answer in one or two short sentences of plain spoken English, with no markdown, lists, links or citations.',
    'Latency-sensitive; begin your visible answer immediately.',
    "Use web search for anything current, such as the weather, news, sport or opening times, and for facts you're unsure of.",
    `It's ${dayjs().format('dddd D MMMM YYYY, HH:mm')} where the household lives.`,
    config.voice.claude.context,
  ].join('\n\n');
}

export async function askClaude(question: string): Promise<string> {
  client ??= new Anthropic({ apiKey: config.voice.claude.api_key, timeout: 25_000, maxRetries: 1 });

  const { city, region, country } = config.voice.claude.location;
  const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [{ role: 'user', content: question }];

  for (let attempt = 0; attempt <= MAX_RESUMES; attempt++) {
    const response = await client.beta.messages.create({
      model: 'claude-opus-5-5',
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low' },
      system: systemPrompt(),
      tools: [{
        type: 'web_search_20260318',
        name: 'web_search',
        max_uses: 3,
        user_location: { type: 'approximate', city, region, country, timezone: 'Europe/London' },
      }],
      messages,
    });

    // A long web search can pause the server's turn; sending it back unchanged resumes it.
    if (response.stop_reason === 'pause_turn') {
      messages.push({ role: 'assistant', content: response.content });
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

  throw new Error(`Claude was still searching after ${MAX_RESUMES} resumes`);
}
