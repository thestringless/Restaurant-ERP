import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Permission } from '@chick-city/shared';
import type { AuthenticatedPrincipal, RequestWithAuth } from '../types/request-context';

export const IS_PUBLIC_KEY = 'chick_city:is_public';
export const REQUIRED_PERMISSIONS_KEY = 'chick_city:required_permissions';

export const Public = () => SetMetadata(IS_PUBLIC_KEY, true);
export const RequirePermissions = (...permissions: Permission[]) =>
  SetMetadata(REQUIRED_PERMISSIONS_KEY, permissions);

export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthenticatedPrincipal => {
    const req = ctx.switchToHttp().getRequest<RequestWithAuth>();
    if (!req.user) {
      throw new Error('Authenticated principal missing on request context.');
    }
    return req.user;
  },
);
