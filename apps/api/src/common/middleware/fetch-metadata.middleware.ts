import { Injectable, NestMiddleware } from '@nestjs/common';
import type { NextFunction, Request, Response } from 'express';

const EXEMPT_PREFIXES = ['/api/v1/webhooks', '/api/v1/health', '/api/v1/security/csp-report'];

@Injectable()
export class FetchMetadataMiddleware implements NestMiddleware {
  use(req: Request, res: Response, next: NextFunction): void {
    res.setHeader('Vary', 'Sec-Fetch-Dest, Sec-Fetch-Mode, Sec-Fetch-Site');

    const pathname = (req.originalUrl || req.url || '').split('?')[0] ?? '';
    if (EXEMPT_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`))) {
      next();
      return;
    }

    const site = req.header('sec-fetch-site');
    const mode = req.header('sec-fetch-mode');
    const dest = req.header('sec-fetch-dest') ?? '';

    if (!site) {
      next();
      return;
    }

    if (site === 'same-origin' || site === 'same-site' || site === 'none') {
      next();
      return;
    }

    if (
      site === 'cross-site' &&
      mode === 'navigate' &&
      req.method === 'GET' &&
      !['object', 'embed'].includes(dest)
    ) {
      next();
      return;
    }

    res.status(403).json({
      statusCode: 403,
      message: 'Cross-site request rejected by Fetch Metadata resource isolation policy.',
    });
  }
}
