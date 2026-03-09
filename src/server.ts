import express from 'express';
import rpcRoutes from './routes/rpc.routes';
import { errorHandler } from './middleware/error.middleware';

const app = express();

// Parse incoming JSON bodies
app.use(express.json({ limit: '10mb' }));

// Mount the JSON-RPC router at root
app.use('/', rpcRoutes);

// Global error handler (must be last)
app.use(errorHandler);

export default app;
