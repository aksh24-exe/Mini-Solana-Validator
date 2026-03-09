import { Router } from 'express';
import { validateJsonRpc } from '../middleware/jsonrpc.middleware';
import { handleRpc } from '../controllers/rpc.controller';

const router = Router();

// All JSON-RPC 2.0 requests arrive at POST /
router.post('/', validateJsonRpc, handleRpc);

export default router;
