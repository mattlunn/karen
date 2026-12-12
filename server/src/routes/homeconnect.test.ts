jest.mock('../config', () => ({ homeconnect: { client_id: 'client-id' } }));
jest.mock('../middleware/auth', () => (req: unknown, res: unknown, next: () => void) => next());
jest.mock('../services/homeconnect/lib/auth', () => ({ exchangeAuthorizationCode: jest.fn() }));

import express from 'express';
import { AddressInfo } from 'net';
import { Server } from 'http';
import router from './homeconnect';
import { exchangeAuthorizationCode } from '../services/homeconnect/lib/auth';

let server: Server;
let baseUrl: string;

beforeAll((done) => {
  server = express().use('/homeconnect', router).listen(0, () => {
    baseUrl = `http://localhost:${(server.address() as AddressInfo).port}/homeconnect`;
    done();
  });
});

afterAll((done) => {
  server.close(done);
});

beforeEach(() => {
  jest.mocked(exchangeAuthorizationCode).mockClear();
});

async function startAuthorization(): Promise<string> {
  const res = await fetch(`${baseUrl}/authorize`, { redirect: 'manual' });

  return new URL(res.headers.get('location')!).searchParams.get('state')!;
}

describe('Home Connect authorisation', () => {
  it('redirects to Home Connect with a state, and exchanges the code once that state comes back', async () => {
    const state = await startAuthorization();
    const res = await fetch(`${baseUrl}/callback?code=the-code&state=${state}`);

    expect(res.status).toBe(200);
    expect(exchangeAuthorizationCode).toHaveBeenCalledWith('the-code');
  });

  it('rejects a callback whose state does not match', async () => {
    await startAuthorization();

    const res = await fetch(`${baseUrl}/callback?code=the-code&state=wrong`);

    expect(res.status).toBe(400);
    expect(exchangeAuthorizationCode).not.toHaveBeenCalled();
  });

  it('rejects a state that has already been used', async () => {
    const state = await startAuthorization();

    await fetch(`${baseUrl}/callback?code=the-code&state=${state}`);

    const res = await fetch(`${baseUrl}/callback?code=another-code&state=${state}`);

    expect(res.status).toBe(400);
    expect(exchangeAuthorizationCode).toHaveBeenCalledTimes(1);
  });

  it('rejects a callback with no code, e.g. when access is denied', async () => {
    const state = await startAuthorization();
    const res = await fetch(`${baseUrl}/callback?error=access_denied&state=${state}`);

    expect(res.status).toBe(400);
    expect(exchangeAuthorizationCode).not.toHaveBeenCalled();
  });
});
