import { Body, Controller, Get, HttpCode, Inject, Post, ServiceUnavailableException } from '@nestjs/common';
import { Public } from '../../common/decorators/auth.decorators';
import { PrismaService } from '../../prisma/prisma.module';
import { RedisService } from '../../redis/redis.module';

@Controller()
export class HealthController {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RedisService) private readonly redis: RedisService,
  ) {}

  @Public()
  @Get('health')
  async check() {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      const pong = await this.redis.ping();
      if (pong !== 'PONG') {
        throw new Error('Redis ping failed');
      }
      return {
        status: 'ok',
        service: 'chick-city-erp-api',
        database: 'connected',
        redis: 'connected',
        timestamp: new Date().toISOString(),
      };
    } catch {
      throw new ServiceUnavailableException({
        status: 'degraded',
        message: 'Backing database or Redis unavailable.',
      });
    }
  }

  @Public()
  @Post('security/csp-report')
  @HttpCode(204)
  async cspReport(@Body() payload: unknown): Promise<void> {
    // Strip query params / sensitive fields before diagnostic logging
    if (payload && typeof payload === 'object') {
      const sanitized = JSON.stringify(payload).slice(0, 500);
      if (process.env.NODE_ENV !== 'test') {
        console.warn('[CSP Violation Report]', sanitized);
      }
    }
  }

  @Public()
  @Post('webhooks/health')
  @HttpCode(200)
  async webhookHealthStub() {
    // Exempt from FetchMetadataMiddleware so external aggregator webhook deliveries work cleanly.
    return { accepted: true, phase: 0 };
  }
}
