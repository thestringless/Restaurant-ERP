import {
  Body,
  Controller,
  Get,
  HttpCode,
  Inject,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import {
  abacCheckSchema,
  loginSchema,
  mfaEnableSchema,
  mfaVerifyChallengeSchema,
  pinLoginSchema,
  registerTerminalSchema,
  type AbacCheckInput,
  type LoginInput,
  type MfaEnableInput,
  type MfaVerifyChallengeInput,
  type PinLoginInput,
  type RegisterTerminalInput,
} from '@chick-city/shared';
import { env } from '../../config/env';
import {
  CurrentUser,
  Public,
  RequirePermissions,
} from '../../common/decorators/auth.decorators';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe';
import type { AuthenticatedPrincipal } from '../../common/types/request-context';
import { AuthService } from './auth.service';

@Controller('auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly authService: AuthService) {}

  private setRefreshCookie(res: Response, rawToken: string): void {
    res.cookie(env.refreshCookieName, rawToken, {
      httpOnly: true,
      secure: env.cookieSecure,
      sameSite: 'strict',
      path: '/',
      maxAge: env.refreshTokenTtlDays * 24 * 60 * 60 * 1000,
    });
  }

  private clearRefreshCookie(res: Response): void {
    res.clearCookie(env.refreshCookieName, {
      httpOnly: true,
      secure: env.cookieSecure,
      sameSite: 'strict',
      path: '/',
    });
  }

  private getRequestMeta(req: Request) {
    return {
      ipAddress: req.ip ?? null,
      userAgent: req.header('user-agent') ?? null,
    };
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  async login(
    @Body(new ZodValidationPipe(loginSchema)) body: LoginInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.authService.login(body, this.getRequestMeta(req));
    if (!result.mfaRequired && 'rawRefreshToken' in result && result.rawRefreshToken) {
      this.setRefreshCookie(res, result.rawRefreshToken);
      return {
        mfaRequired: false,
        accessToken: result.accessToken,
        user: result.user,
      };
    }
    return result;
  }

  @Public()
  @Post('mfa/verify')
  @HttpCode(200)
  async verifyMfa(
    @Body(new ZodValidationPipe(mfaVerifyChallengeSchema)) body: MfaVerifyChallengeInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const session = await this.authService.verifyMfaChallenge(body, this.getRequestMeta(req));
    this.setRefreshCookie(res, session.rawRefreshToken);
    return {
      accessToken: session.accessToken,
      user: session.user,
    };
  }

  @Post('mfa/setup')
  async setupMfa(@CurrentUser() principal: AuthenticatedPrincipal, @Req() req: Request) {
    return this.authService.setupMfa(principal, req.ip ?? null);
  }

  @Post('mfa/enable')
  @HttpCode(200)
  async enableMfa(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(mfaEnableSchema)) body: MfaEnableInput,
    @Req() req: Request,
  ) {
    return this.authService.enableMfa(principal, body.code, req.ip ?? null);
  }

  @Public()
  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const cookies = (req.cookies ?? {}) as Record<string, string | undefined>;
    const rawToken = cookies[env.refreshCookieName] ?? cookies['cc_refresh'] ?? cookies['__Host-cc_refresh'];
    try {
      const session = await this.authService.refresh(rawToken, this.getRequestMeta(req));
      this.setRefreshCookie(res, session.rawRefreshToken);
      return {
        accessToken: session.accessToken,
        user: session.user,
      };
    } catch (err) {
      this.clearRefreshCookie(res);
      throw err;
    }
  }

  @Public()
  @Post('logout')
  @HttpCode(200)
  async logout(@Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const cookies = (req.cookies ?? {}) as Record<string, string | undefined>;
    const rawToken = cookies[env.refreshCookieName] ?? cookies['cc_refresh'] ?? cookies['__Host-cc_refresh'];
    await this.authService.logout(rawToken, this.getRequestMeta(req));
    this.clearRefreshCookie(res);
    res.setHeader('Clear-Site-Data', '"cookies", "storage", "cache"');
    return { ok: true };
  }

  @Post('terminals/register')
  @RequirePermissions('terminal:manage')
  async registerTerminal(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(registerTerminalSchema)) body: RegisterTerminalInput,
    @Req() req: Request,
  ) {
    return this.authService.registerTerminal(principal, body, req.ip ?? null);
  }

  @Get('terminals')
  @RequirePermissions('terminal:manage')
  async listTerminals(@CurrentUser() principal: AuthenticatedPrincipal) {
    const terminals = await this.authService.listTerminals(principal);
    return { terminals };
  }

  @Public()
  @Post('pin-login')
  @HttpCode(200)
  async pinLogin(
    @Body(new ZodValidationPipe(pinLoginSchema)) body: PinLoginInput,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const terminalToken = req.header('x-terminal-token');
    const result = await this.authService.pinLogin(terminalToken, body, this.getRequestMeta(req));
    this.setRefreshCookie(res, result.rawRefreshToken);
    return {
      accessToken: result.accessToken,
      user: result.user,
      terminalDeviceCode: result.terminalDeviceCode,
    };
  }

  @Post('abac-check')
  @HttpCode(200)
  async abacCheck(
    @CurrentUser() principal: AuthenticatedPrincipal,
    @Body(new ZodValidationPipe(abacCheckSchema)) body: AbacCheckInput,
  ) {
    return this.authService.evaluateAbac(principal, body);
  }

  @Get('me')
  async me(@CurrentUser() principal: AuthenticatedPrincipal) {
    return this.authService.getMe(principal);
  }
}
