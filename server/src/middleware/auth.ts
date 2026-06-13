import { Request, Response, NextFunction } from 'express';

export function requireApiKey(req: Request, res: Response, next: NextFunction): void {
  const apiKey = req.headers['x-api-key'] as string | undefined;
  const adminKey = process.env.ADMIN_API_KEY;

  if (!adminKey) {
    res.status(500).json({ success: false, error: 'ADMIN_API_KEY not configured' });
    return;
  }

  if (!apiKey || apiKey !== adminKey) {
    res.status(401).json({ success: false, error: 'Invalid or missing API key' });
    return;
  }

  next();
}
