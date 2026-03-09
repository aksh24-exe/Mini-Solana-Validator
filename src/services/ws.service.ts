import { WebSocketServer, WebSocket } from 'ws';
import { Server } from 'http';
import ledger from '../db/ledger';

interface WsRpcRequest {
  jsonrpc: string;
  id: number | string;
  method: string;
  params?: any[];
}

const WS_PORT = 3001; // @solana/web3.js derives WS URL as HTTP_PORT + 1

export function attachWebSocket(_httpServer: Server): void {
  // Standalone WS server on port 3001 (Solana convention: RPC port + 1)
  const wss = new WebSocketServer({ port: WS_PORT });

  wss.on('listening', () => {
    console.log(`WebSocket server listening on port ${WS_PORT}`);
  });

  wss.on('connection', (ws: WebSocket) => {
    ws.on('error', () => { /* ignore transport-level errors */ });

    ws.on('message', (raw: Buffer) => {
      let msg: WsRpcRequest;
      try {
        msg = JSON.parse(raw.toString());
      } catch {
        return;
      }
      handleSubscription(ws, msg);
    });
  });
}

let nextSubId = 1;

function send(ws: WebSocket, data: object): void {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(data));
  }
}

function handleSubscription(ws: WebSocket, msg: WsRpcRequest): void {
  const { id, method } = msg;

  switch (method) {
    case 'signatureSubscribe': {
      const subId = nextSubId++;
      send(ws, { jsonrpc: '2.0', id, result: subId });
      // Immediately notify confirmed (our ledger is synchronous)
      setTimeout(() => {
        send(ws, {
          jsonrpc: '2.0',
          method: 'signatureNotification',
          params: {
            result: {
              context: { slot: ledger.getSlot() },
              value: { err: null },
            },
            subscription: subId,
          },
        });
      }, 50);
      break;
    }

    case 'signatureUnsubscribe':
    case 'slotUnsubscribe':
    case 'accountUnsubscribe':
    case 'programUnsubscribe':
    case 'logsUnsubscribe': {
      send(ws, { jsonrpc: '2.0', id, result: true });
      break;
    }

    case 'slotSubscribe': {
      const subId = nextSubId++;
      send(ws, { jsonrpc: '2.0', id, result: subId });
      setTimeout(() => {
        send(ws, {
          jsonrpc: '2.0',
          method: 'slotNotification',
          params: {
            result: { slot: ledger.getSlot(), parent: ledger.getSlot(), root: ledger.getSlot() },
            subscription: subId,
          },
        });
      }, 50);
      break;
    }

    case 'accountSubscribe': {
      const subId = nextSubId++;
      send(ws, { jsonrpc: '2.0', id, result: subId });
      break;
    }

    default:
      // For any unrecognized method, respond with error so call() doesn't hang
      if (id != null) {
        send(ws, {
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `WS method not found: ${method}` },
        });
      }
  }
}
