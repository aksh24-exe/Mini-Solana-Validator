import { Request, Response, NextFunction } from 'express';

export function validateJsonRpc(req: Request, res: Response, next: NextFunction): void {
  const body = req.body;

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    res.json({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32600, message: 'Invalid request: body must be a JSON object' },
    });
    return;
  }

  if (body.jsonrpc !== '2.0') {
    res.json({
      jsonrpc: '2.0',
      id: body.id ?? null,
      error: { code: -32600, message: 'Invalid request: jsonrpc must be "2.0"' },
    });
    return;
  }

  if (!body.method || typeof body.method !== 'string') {
    res.json({
      jsonrpc: '2.0',
      id: body.id ?? null,
      error: { code: -32600, message: 'Invalid request: method is required' },
    });
    return;
  }

  next();
}
