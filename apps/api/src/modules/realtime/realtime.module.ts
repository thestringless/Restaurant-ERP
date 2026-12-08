import { Global, Logger, Module } from '@nestjs/common';
import {
  OnGatewayConnection,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import jwt from 'jsonwebtoken';
import type { Server, Socket } from 'socket.io';
import { env } from '../../config/env';
import type { AccessTokenClaims } from '../../common/types/request-context';

@WebSocketGateway({
  namespace: '/realtime',
  cors: {
    origin: env.webOrigins,
    credentials: true,
  },
})
export class RealtimeGateway implements OnGatewayConnection {
  private readonly logger = new Logger(RealtimeGateway.name);

  @WebSocketServer()
  public server?: Server;

  handleConnection(client: Socket): void {
    const origin = client.handshake.headers.origin;
    if (origin && !env.webOrigins.includes(origin)) {
      this.logger.warn(`Rejected WebSocket connection from disallowed origin: ${origin}`);
      client.disconnect(true);
      return;
    }

    const authToken =
      typeof client.handshake.auth?.token === 'string'
        ? client.handshake.auth.token.trim()
        : '';

    if (!authToken) {
      client.disconnect(true);
      return;
    }

    let claims: AccessTokenClaims;
    try {
      claims = jwt.verify(authToken, env.jwtAccessSecret) as AccessTokenClaims;
    } catch {
      client.disconnect(true);
      return;
    }

    if (!claims?.sub || !Array.isArray(claims.branchRoles) || claims.branchRoles.length === 0) {
      client.disconnect(true);
      return;
    }

    const isOwner = claims.branchRoles.some((r) => r.role === 'OWNER');
    const requestedBranchId =
      typeof client.handshake.auth?.branchId === 'string'
        ? client.handshake.auth.branchId.trim()
        : '';

    const defaultBranchId =
      claims.branchRoles.find((r) => r.isDefault)?.branchId ?? claims.branchRoles[0]!.branchId;

    const targetBranchId = requestedBranchId || defaultBranchId;
    const hasBranchAccess =
      isOwner || claims.branchRoles.some((r) => r.branchId === targetBranchId);

    if (!hasBranchAccess) {
      client.disconnect(true);
      return;
    }

    void client.join(`branch:${targetBranchId}`);
  }

  emitToBranch(branchId: string, event: string, payload: unknown): void {
    if (!this.server) return;
    this.server.to(`branch:${branchId}`).emit(event, payload);
  }
}

@Global()
@Module({
  providers: [RealtimeGateway],
  exports: [RealtimeGateway],
})
export class RealtimeModule {}
