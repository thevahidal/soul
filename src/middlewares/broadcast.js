const { websocketSubscribers } = require('../websocket');

const MAX_BUFFERED_BYTES = 1024 * 1024;

const broadcastToTable = (tableName, data) => {
  websocketSubscribers?.get(tableName)?.forEach(({ ws }) => {
    if (ws.readyState !== ws.OPEN) return;
    // drop clients that stop reading instead of buffering for them forever
    if (ws.bufferedAmount > MAX_BUFFERED_BYTES) {
      ws.terminate();
      return;
    }
    ws.send(JSON.stringify(data));
  });
};

const broadcast = (req) => broadcastToTable(req.params.name, req.broadcast);

module.exports = {
  broadcast,
  broadcastToTable,
};
