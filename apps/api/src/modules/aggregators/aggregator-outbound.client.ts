import { Injectable } from '@nestjs/common';
import { AggregatorPlatform, AggregatorSyncStatus } from '@chick-city/database';
import { isSafeExternalAggregatorUrl } from '@chick-city/shared';
import { signWebhookPayload } from '@chick-city/shared/crypto';

export interface OutboundDispatchParams {
  platform: AggregatorPlatform;
  action:
    | 'ACCEPT_ORDER'
    | 'REJECT_ORDER'
    | 'MARK_READY'
    | 'HANDOVER'
    | 'SYNC_MENU'
    | 'TOGGLE_ITEM_AVAILABILITY';
  externalOutletId: string;
  apiBaseUrl: string | null;
  apiKey: string | null;
  webhookSecret: string;
  payload: Record<string, unknown>;
}

export interface OutboundDispatchResult {
  status: AggregatorSyncStatus;
  httpStatus: number | null;
  responseSummary: Record<string, unknown> | null;
  errorMessage: string | null;
}

const ACTION_ENDPOINT_MAP: Record<OutboundDispatchParams['action'], string> = {
  ACCEPT_ORDER: '/orders/accept',
  REJECT_ORDER: '/orders/reject',
  MARK_READY: '/orders/ready',
  HANDOVER: '/orders/handover',
  SYNC_MENU: '/menu/sync',
  TOGGLE_ITEM_AVAILABILITY: '/menu/availability',
};

@Injectable()
export class AggregatorOutboundClient {
  async dispatch(params: OutboundDispatchParams): Promise<OutboundDispatchResult> {
    const nowSec = Math.floor(Date.now() / 1000);
    const endpointPath = ACTION_ENDPOINT_MAP[params.action];
    const bodyString = JSON.stringify({
      platform: params.platform,
      externalOutletId: params.externalOutletId,
      action: params.action,
      timestampSec: nowSec,
      ...params.payload,
    });
    const signature = signWebhookPayload(bodyString, nowSec, params.webhookSecret);

    // Sandbox / dry-run mode when outlet has no external live partner URL configured
    if (!params.apiBaseUrl) {
      return {
        status: AggregatorSyncStatus.SIMULATED,
        httpStatus: 200,
        responseSummary: {
          mode: 'SANDBOX_SIMULATED',
          platform: params.platform,
          endpointPath,
          signedTimestampSec: nowSec,
          signaturePrefix: signature.slice(0, 12),
        },
        errorMessage: null,
      };
    }

    if (!isSafeExternalAggregatorUrl(params.apiBaseUrl)) {
      return {
        status: AggregatorSyncStatus.FAILED,
        httpStatus: null,
        responseSummary: null,
        errorMessage: 'Blocked unsafe external API Base URL (SSRF policy).',
      };
    }

    const baseTrimmed = params.apiBaseUrl.replace(/\/+$/, '');
    const targetUrl = `${baseTrimmed}${endpointPath}`;

    try {
      const response = await fetch(targetUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(params.apiKey ? { Authorization: `Bearer ${params.apiKey}` } : {}),
          'x-chick-city-signature': signature,
          'x-chick-city-timestamp': String(nowSec),
        },
        body: bodyString,
        signal: AbortSignal.timeout(5000),
        redirect: 'error',
      });

      const responseText = (await response.text()).slice(0, 400);
      if (!response.ok) {
        return {
          status: AggregatorSyncStatus.FAILED,
          httpStatus: response.status,
          responseSummary: { endpointPath, bodyPreview: responseText },
          errorMessage: `Aggregator HTTP ${response.status}`,
        };
      }

      return {
        status: AggregatorSyncStatus.SUCCESS,
        httpStatus: response.status,
        responseSummary: { endpointPath, bodyPreview: responseText },
        errorMessage: null,
      };
    } catch (err) {
      return {
        status: AggregatorSyncStatus.FAILED,
        httpStatus: null,
        responseSummary: { endpointPath },
        errorMessage: err instanceof Error ? err.message : 'Outbound request failed.',
      };
    }
  }
}
