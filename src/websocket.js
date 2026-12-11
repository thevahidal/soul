const { WebSocketServer } = require('ws');

const db = require('./db/index');
const config = require('./config/index');
const { decodeToken } = require('./utils/index');
const logger = require('./utils/logger');
const { authService } = require('./services');
const { authConstants } = require('./constants');

const wss = new WebSocketServer({
  noServer: true,
  maxPayload: config.websocket.maxPayload,
});

const websocketSubscribers = new Map();
const connectionsPerIp = new Map();

const TABLE_PATH = /^\/ws\/tables\/([^/]+)\/?$/;

const rejectUpgrade = (socket, status) => {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
  socket.destroy();
};

const isOriginAllowed = (origin) => {
  const allowed = config.cors.origin;
  return !origin || allowed.includes('*') || allowed.includes(origin);
};

const handleUpgrade = (request, socket, head) => {
  const [path] = (request.url || '').split('?');

  if (!TABLE_PATH.test(path)) {
    socket.destroy();
    return;
  }

  if (!isOriginAllowed(request.headers.origin)) {
    rejectUpgrade(socket, '403 Forbidden');
    return;
  }

  const ip = request.socket.remoteAddress;
  const count = connectionsPerIp.get(ip) || 0;
  const max = config.websocket.maxConnectionsPerIp;
  if (max > 0 && count >= max) {
    rejectUpgrade(socket, '429 Too Many Requests');
    return;
  }

  wss.handleUpgrade(request, socket, head, (ws) => {
    connectionsPerIp.set(ip, (connectionsPerIp.get(ip) || 0) + 1);
    ws.on('close', () => {
      const remaining = connectionsPerIp.get(ip) - 1;
      if (remaining > 0) connectionsPerIp.set(ip, remaining);
      else connectionsPerIp.delete(ip);
    });
    wss.emit('connection', ws, request);
  });
};

wss.on('connection', async function (ws, request) {
  ws.on('error', (error) => {
    logger.warn('WebSocket error', { error: error.message });
    ws.terminate();
  });

  const [_path, params] = (request.url || '').split('?');
  const tableName = _path.match(TABLE_PATH)[1];

  // if table does not exists close the connection
  const query = `SELECT name FROM sqlite_master WHERE type='table' AND name = ?`;
  try {
    const table = db.prepare(query).get(tableName);

    if (!table) {
      ws.send(
        JSON.stringify({
          message: `Table ${tableName} does not exist`,
        }),
      );

      ws.close();
      return;
    }
  } catch (error) {
    ws.send(
      JSON.stringify({
        message: error.message,
      }),
    );
    ws.close();
    return;
  }

  // realtime subscriptions carry the same read access requirements as the
  // REST API -- unauthenticated/unauthorized clients must not be able to
  // subscribe to row changes on a table they can't read via the REST API.
  if (config.auth) {
    // cookie v2 is ESM-only, so it is loaded lazily here.
    const { parseCookie } = await import('cookie');
    const cookies = parseCookie(request.headers.cookie || '');
    const accessToken = cookies.accessToken;

    if (!accessToken && !config.anonRole) {
      ws.send(JSON.stringify({ message: 'Missing access token' }));
      ws.close();
      return;
    }

    let payload = null;
    if (accessToken) {
      try {
        payload = await decodeToken(
          accessToken,
          config.tokenSecret,
          authConstants.ACCESS_TOKEN_SUBJECT,
        );
      } catch {
        ws.send(JSON.stringify({ message: 'Invalid access token' }));
        ws.close();
        return;
      }
    }

    if (!authService.hasTablePermission({ payload, tableName, verb: 'GET' })) {
      ws.send(
        JSON.stringify({
          message: `Not authorized to subscribe to table "${tableName}"`,
        }),
      );
      ws.close();
      return;
    }
  }

  if (ws.readyState !== ws.OPEN) {
    return;
  }

  if (!websocketSubscribers.has(tableName)) {
    websocketSubscribers.set(tableName, new Set());
  }

  const subscriber = {
    ws,
    params: new URLSearchParams(params),
  };

  logger.info(`New subscriber for table ${tableName}`);
  websocketSubscribers.get(tableName).add(subscriber);

  ws.send(JSON.stringify({ message: `Subscribed to table "${tableName}"` }));

  ws.on('message', function (message) {
    logger.debug(`received: ${message}`);
  });

  ws.on('close', function () {
    websocketSubscribers.get(tableName).delete(subscriber);
  });
});

module.exports = {
  wss,
  handleUpgrade,
  websocketSubscribers,
};
