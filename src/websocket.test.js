const http = require('http');
const net = require('net');
const WebSocket = require('ws');
const supertest = require('supertest');

const app = require('./index');
const { wss, handleUpgrade, websocketSubscribers } = require('./websocket');
const { broadcastToTable } = require('./middlewares/broadcast');
const { generateToken } = require('./utils');
const config = require('./config');
const db = require('./db');

describe('websocket', () => {
  let server;
  let port;

  const wsUrl = (path) => `ws://localhost:${port}${path}`;

  beforeAll((done) => {
    server = http.createServer(app);
    server.on('upgrade', handleUpgrade);
    server.listen(0, () => {
      port = server.address().port;
      done();
    });
  });

  afterAll((done) => {
    wss.close();
    server.close(done);
  });

  it('closes the connection with a message when the table does not exist', (done) => {
    const ws = new WebSocket(wsUrl('/ws/tables/does_not_exist'));

    ws.on('message', (message) => {
      const parsed = JSON.parse(message.toString());
      expect(parsed.message).toContain('does not exist');
    });

    ws.on('close', () => done());
  });

  it('rejects a connection with no access token when auth is enabled', (done) => {
    const ws = new WebSocket(wsUrl('/ws/tables/users'));

    ws.on('message', (message) => {
      const parsed = JSON.parse(message.toString());
      expect(parsed.message).toContain('Missing access token');
    });

    ws.on('close', () => done());
  });

  it('rejects a connection with an invalid access token', (done) => {
    const ws = new WebSocket(wsUrl('/ws/tables/users'), {
      headers: { Cookie: 'accessToken=not-a-valid-token' },
    });

    ws.on('message', (message) => {
      const parsed = JSON.parse(message.toString());
      expect(parsed.message).toContain('Invalid access token');
    });

    ws.on('close', () => done());
  });

  it('accepts a connection with a valid superuser access token', async () => {
    const token = await generateToken(
      { subject: 'accessToken', username: 'John', isSuperuser: true },
      config.tokenSecret,
      '1H',
    );

    const ws = new WebSocket(wsUrl('/ws/tables/users'), {
      headers: { Cookie: `accessToken=${token}` },
    });

    const message = await new Promise((resolve) => {
      ws.on('message', (msg) => resolve(JSON.parse(msg.toString())));
    });

    expect(message.message).toContain('Subscribed to table "users"');
    ws.close();
  });

  it('broadcasts an INSERT to a subscribed client', async () => {
    const token = await generateToken(
      { subject: 'accessToken', username: 'John', isSuperuser: true },
      config.tokenSecret,
      '1H',
    );

    const ws = new WebSocket(wsUrl('/ws/tables/users'), {
      headers: { Cookie: `accessToken=${token}` },
    });

    // wait for the subscription confirmation before triggering the insert
    await new Promise((resolve) => ws.on('message', resolve));

    const broadcastPromise = new Promise((resolve) => {
      ws.on('message', (msg) => resolve(JSON.parse(msg.toString())));
    });

    await supertest(app)
      .post('/api/tables/users/rows')
      .set('Cookie', [`accessToken=${token}`])
      .send({ fields: { firstName: 'Broadcast', lastName: 'Test' } });

    const broadcastMessage = await broadcastPromise;

    expect(broadcastMessage.type).toBe('INSERT');
    expect(broadcastMessage.data).toMatchObject({
      firstName: 'Broadcast',
      lastName: 'Test',
    });

    ws.close();
  });

  describe('anonymous role', () => {
    let roleId;

    beforeAll(() => {
      roleId = db
        .prepare(`INSERT INTO _roles (name) VALUES ('ws_public')`)
        .run().lastInsertRowid;
      db.prepare(
        `INSERT INTO _roles_permissions (role_id, table_name, "create", read, "update", "delete") VALUES (?, 'users', 0, 1, 0, 0)`,
      ).run(roleId);
    });

    afterAll(() => {
      db.prepare(`DELETE FROM _roles_permissions WHERE role_id = ?`).run(
        roleId,
      );
      db.prepare(`DELETE FROM _roles WHERE id = ?`).run(roleId);
    });

    beforeEach(() => {
      config.anonRole = 'ws_public';
    });

    afterEach(() => {
      config.anonRole = null;
    });

    it('lets a client without a token subscribe to a table the anon role can read', async () => {
      const ws = new WebSocket(wsUrl('/ws/tables/users'));

      const message = await new Promise((resolve) => {
        ws.on('message', (msg) => resolve(JSON.parse(msg.toString())));
      });

      expect(message.message).toContain('Subscribed to table "users"');
      ws.close();
    });

    it('rejects a client without a token on a table the anon role cannot read', (done) => {
      const ws = new WebSocket(wsUrl('/ws/tables/posts'));

      ws.on('message', (message) => {
        expect(JSON.parse(message.toString()).message).toContain(
          'Not authorized',
        );
      });

      ws.on('close', () => done());
    });
  });

  describe('hardening', () => {
    const superuserCookie = async () =>
      `accessToken=${await generateToken(
        { subject: 'accessToken', username: 'John', isSuperuser: true },
        config.tokenSecret,
        '1H',
      )}`;

    const subscribe = async (options = {}) => {
      const ws = new WebSocket(wsUrl('/ws/tables/users'), {
        ...options,
        headers: { Cookie: await superuserCookie(), ...options.headers },
      });
      await new Promise((resolve, reject) => {
        ws.once('message', resolve);
        ws.once('error', reject);
      });
      return ws;
    };

    const closeAndWait = (ws) =>
      new Promise((resolve) => {
        ws.once('close', resolve);
        ws.close();
      });

    const expectRejected = (path, options) =>
      new Promise((resolve) => {
        const ws = new WebSocket(wsUrl(path), options);
        ws.on('unexpected-response', (_req, res) => resolve(res.statusCode));
        ws.on('error', () => resolve('error'));
      });

    it('survives an unmasked client frame', async () => {
      const cookie = await superuserCookie();
      const socket = net.connect(port, 'localhost');
      await new Promise((resolve) => socket.once('connect', resolve));

      socket.write(
        [
          'GET /ws/tables/users HTTP/1.1',
          'Host: localhost',
          'Upgrade: websocket',
          'Connection: Upgrade',
          'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
          'Sec-WebSocket-Version: 13',
          `Cookie: ${cookie}`,
          '',
          '',
        ].join('\r\n'),
      );
      await new Promise((resolve) => socket.once('data', resolve));

      const closed = new Promise((resolve) => socket.once('close', resolve));
      socket.on('error', () => {});
      socket.write(Buffer.from([0x81, 0x02, 0x68, 0x69]));
      await closed;

      const ws = await subscribe();
      await closeAndWait(ws);
    });

    it.each(['/', '/foo', '/ws', '/ws/tables/users/extra'])(
      'refuses to upgrade %s',
      async (path) => {
        expect(await expectRejected(path)).toBe('error');
      },
    );

    it('closes the connection when a message exceeds maxPayload', async () => {
      const ws = await subscribe();
      const closed = new Promise((resolve) => ws.once('close', resolve));
      ws.send('x'.repeat(config.websocket.maxPayload + 1));
      expect(await closed).toBe(1009);
    });

    it('rejects browser origins not in the CORS whitelist', async () => {
      const originalOrigin = config.cors.origin;
      config.cors.origin = ['http://allowed.test'];
      try {
        expect(
          await expectRejected('/ws/tables/users', {
            origin: 'http://evil.test',
          }),
        ).toBe(403);

        const ws = await subscribe({ origin: 'http://allowed.test' });
        await closeAndWait(ws);
      } finally {
        config.cors.origin = originalOrigin;
      }
    });

    it('caps connections per IP', async () => {
      const originalMax = config.websocket.maxConnectionsPerIp;
      config.websocket.maxConnectionsPerIp = 1;
      try {
        const ws = await subscribe();
        expect(await expectRejected('/ws/tables/users')).toBe(429);

        await closeAndWait(ws);
        const again = await subscribe();
        await closeAndWait(again);
      } finally {
        config.websocket.maxConnectionsPerIp = originalMax;
      }
    });

    it('skips closed clients and terminates slow ones on broadcast', () => {
      const makeWs = (readyState, bufferedAmount) => ({
        OPEN: 1,
        readyState,
        bufferedAmount,
        send: jest.fn(),
        terminate: jest.fn(),
      });
      const open = makeWs(1, 0);
      const closed = makeWs(3, 0);
      const slow = makeWs(1, 2 * 1024 * 1024);
      websocketSubscribers.set(
        'fake_table',
        new Set([{ ws: open }, { ws: closed }, { ws: slow }]),
      );

      broadcastToTable('fake_table', { type: 'INSERT' });
      websocketSubscribers.delete('fake_table');

      expect(open.send).toHaveBeenCalledTimes(1);
      expect(closed.send).not.toHaveBeenCalled();
      expect(slow.send).not.toHaveBeenCalled();
      expect(slow.terminate).toHaveBeenCalled();
    });
  });
});
