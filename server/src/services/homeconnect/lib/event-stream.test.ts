import { EventStreamMessage, parseEventStream } from './event-stream';

async function parse(chunks: string[]): Promise<EventStreamMessage[]> {
  async function* source() {
    yield* chunks;
  }

  const messages: EventStreamMessage[] = [];

  for await (const message of parseEventStream(source())) {
    messages.push(message);
  }

  return messages;
}

describe('parseEventStream', () => {
  it('parses messages with their items', async () => {
    const messages = await parse([
      'event:EVENT\ndata:{"haId":"A","items":[{"key":"Dishcare.Dishwasher.Event.SaltNearlyEmpty","value":"BSH.Common.EnumType.EventPresentState.Present"}]}\nid:A\n\n',
    ]);

    expect(messages).toEqual([{
      type: 'EVENT',
      haId: 'A',
      items: [{ key: 'Dishcare.Dishwasher.Event.SaltNearlyEmpty', value: 'BSH.Common.EnumType.EventPresentState.Present' }],
    }]);
  });

  it('gives messages without data no items', async () => {
    expect(await parse(['event:KEEP-ALIVE\ndata: \n\n', 'event: CONNECTED\nid: B\n\n'])).toEqual([
      { type: 'KEEP-ALIVE', haId: '', items: [] },
      { type: 'CONNECTED', haId: 'B', items: [] },
    ]);
  });

  it('reassembles messages split across chunks', async () => {
    const messages = await parse(['event:NOT', 'IFY\ndata:{"items":[{"key":"k","value":"v"}]}\r\n', 'id:A\r\n', '\r\nevent:KEEP-ALIVE\n\n']);

    expect(messages).toEqual([
      { type: 'NOTIFY', haId: 'A', items: [{ key: 'k', value: 'v' }] },
      { type: 'KEEP-ALIVE', haId: '', items: [] },
    ]);
  });

  it('skips comments and blocks without an event type', async () => {
    expect(await parse([': heartbeat\n\ndata:{}\n\n'])).toEqual([]);
  });
});
