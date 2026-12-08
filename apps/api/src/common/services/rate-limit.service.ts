import { HttpException, HttpStatus, Inject, Injectable } from '@nestjs/common';
import { RedisService } from '../../redis/redis.module';

@Injectable()
export class RateLimitService {
  constructor(@Inject(RedisService) private readonly redis: RedisService) {}

  async consume(
    key: string,
    maxAttempts: number,
    windowSec: number,
  ): Promise<{ remaining: number }> {
    const namespacedKey = `rl:${key}`;
    const count = await this.redis.client.incr(namespacedKey);
    if (count === 1) {
      await this.redis.client.expire(namespacedKey, windowSec);
    }
    if (count > maxAttempts) {
      const ttl = await this.redis.client.ttl(namespacedKey);
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          message: 'Too many authentication attempts. Please retry shortly.',
          retryAfterSec: Math.max(ttl, 1),
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    return { remaining: Math.max(0, maxAttempts - count) };
  }
}
