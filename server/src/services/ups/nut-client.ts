import { createConnection } from 'net';

// A value is quoted, with backslash escapes for `"` and `\`.
const VARIABLE_LINE = /^VAR \S+ (\S+) "((?:[^"\\]|\\.)*)"$/;

export function parseVariableList(upsName: string, response: string): Record<string, string> {
  const lines = response.split('\n').map(line => line.trimEnd());
  const error = lines.find(line => line.startsWith('ERR '));

  if (error) {
    throw new Error(`NUT server refused LIST VAR ${upsName}: ${error}`);
  }

  const variables: Record<string, string> = {};

  for (const line of lines) {
    const match = VARIABLE_LINE.exec(line);

    if (match) {
      variables[match[1]] = match[2].replace(/\\(.)/g, '$1');
    }
  }

  return variables;
}

export function listVariables(host: string, port: number, upsName: string, timeoutMilliseconds: number): Promise<Record<string, string>> {
  const endOfList = `END LIST VAR ${upsName}`;

  return new Promise((res, rej) => {
    let response = '';

    const socket = createConnection(port, host, () => {
      socket.write(`LIST VAR ${upsName}\n`);
    });

    socket.setEncoding('utf-8');
    socket.setTimeout(timeoutMilliseconds, () => {
      socket.destroy(new Error(`Timed out after ${timeoutMilliseconds}ms waiting for ${host}:${port}`));
    });

    socket.on('data', (chunk: string) => {
      response += chunk;

      const lines = response.split('\n');

      if (lines.some(line => line.trimEnd() === endOfList || line.startsWith('ERR '))) {
        socket.end('LOGOUT\n');

        try {
          res(parseVariableList(upsName, response));
        } catch (e) {
          rej(e);
        }
      }
    });

    socket.on('error', rej);
    socket.on('close', () => rej(new Error(`${host}:${port} closed the connection before listing ${upsName}'s variables`)));
  });
}
