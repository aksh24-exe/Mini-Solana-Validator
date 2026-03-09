import { Request, Response, NextFunction } from 'express';

export function errorHandler(
  err: any,
  req: Request,
  res: Response,
  next: NextFunction
): void {
  console.error('[ErrorHandler]', err);
  res.status(500).json({
    jsonrpc: '2.0',
    id: req.body?.id ?? null,
    error: { code: -32600, message: 'Internal server error' },
  });
}
