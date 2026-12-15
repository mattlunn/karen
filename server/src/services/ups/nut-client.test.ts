import { createServer, Server, AddressInfo } from 'net';
import { listVariables, parseVariableList } from './nut-client';

const LIST = [
  'BEGIN LIST VAR ups',
  'VAR ups battery.charge "100"',
  'VAR ups battery.runtime "2940"',
  'VAR ups ups.status "OL CHRG"',
  'VAR ups device.model "Smart-UPS 1000"',
  'VAR ups ups.test.result "Done and \\"passed\\""',
  'END LIST VAR ups',
  ''
].join('\n');

describe('parseVariableList', () => {
  it('reads each variable, unescaping quoted values', () => {
    expect(parseVariableList('ups', LIST)).toEqual({
      'battery.charge': '100',
      'battery.runtime': '2940',
      'ups.status': 'OL CHRG',
      'device.model': 'Smart-UPS 1000',
      'ups.test.result': 'Done and "passed"'
    });
  });

  it('throws on an error from the server', () => {
    expect(() => parseVariableList('ups', 'ERR ACCESS-DENIED\n')).toThrow('ERR ACCESS-DENIED');
  });
});

describe('listVariables', () => {
  let server: Server;
  let received: string[];

  function listen(respond: (command: string) => string | null): Promise<number> {
    received = [];
    server = createServer((socket) => {
      socket.setEncoding('utf-8');
      socket.on('data', (data: string) => {
        for (const command of data.split('\n').filter(Boolean)) {
          received.push(command);

          const response = respond(command);

          if (response !== null) {
            // Split in two, to check the client waits for the whole list.
            socket.write(response.slice(0, 20));
            setTimeout(() => socket.write(response.slice(20)), 10);
          }
        }
      });
    });

    return new Promise(res => server.listen(0, '127.0.0.1', () => res((server.address() as AddressInfo).port)));
  }

  afterEach(() => new Promise<void>(res => server.close(() => res())));

  it('lists the variables of the named UPS, then logs out', async () => {
    const port = await listen(command => command === 'LIST VAR ups' ? LIST : null);

    await expect(listVariables('127.0.0.1', port, 'ups', 1000)).resolves.toMatchObject({ 'ups.status': 'OL CHRG' });
    await new Promise(res => setTimeout(res, 20));
    expect(received).toEqual(['LIST VAR ups', 'LOGOUT']);
  });

  it('rejects when the server refuses', async () => {
    const port = await listen(() => 'ERR UNKNOWN-UPS\n');

    await expect(listVariables('127.0.0.1', port, 'ups', 1000)).rejects.toThrow('ERR UNKNOWN-UPS');
  });

  it('rejects when the server never answers', async () => {
    const port = await listen(() => null);

    await expect(listVariables('127.0.0.1', port, 'ups', 50)).rejects.toThrow('Timed out after 50ms');
  });
});
