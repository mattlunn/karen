export type ApplianceEvent = {
  key: string;
  value: string | number | boolean;
};

export type EventStreamMessage = {
  type: string;
  haId: string;
  items: ApplianceEvent[];
};

function parseMessage(block: string): EventStreamMessage | null {
  let type = '';
  let haId = '';
  const data: string[] = [];

  for (const line of block.split('\n')) {
    const separator = line.indexOf(':');

    // Lines starting with a colon are comments.
    if (separator <= 0) {
      continue;
    }

    const field = line.slice(0, separator);
    const value = line.slice(separator + 1).replace(/^ /, '');

    if (field === 'event') {
      type = value;
    } else if (field === 'id') {
      haId = value;
    } else if (field === 'data') {
      data.push(value);
    }
  }

  if (type === '') {
    return null;
  }

  const json = data.join('\n');

  return { type, haId, items: json === '' ? [] : JSON.parse(json).items ?? [] };
}

export async function* parseEventStream(chunks: AsyncIterable<string>): AsyncGenerator<EventStreamMessage> {
  let buffer = '';

  for await (const chunk of chunks) {
    buffer += chunk.replaceAll('\r', '');

    let end = buffer.indexOf('\n\n');

    while (end !== -1) {
      const message = parseMessage(buffer.slice(0, end));

      buffer = buffer.slice(end + 2);
      end = buffer.indexOf('\n\n');

      if (message !== null) {
        yield message;
      }
    }
  }
}
