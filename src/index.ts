import http from 'http';
import app from './server';
import { attachWebSocket } from './services/ws.service';

const PORT = 3000;

const httpServer = http.createServer(app);

// Attach WebSocket handler (same port, same server)
attachWebSocket(httpServer);

httpServer.listen(PORT, () => {
  console.log(`Mini Solana Validator running on port ${PORT}`);
  console.log('Supported programs: System, SPL Token, Associated Token Account');
  console.log('WebSocket subscription support: signatureSubscribe, slotSubscribe');
});
