import webpush from 'web-push';

export interface PushConfig {
  vapidPublicKey: string;
  vapidPrivateKey: string;
  vapidSubject: string;
  dryRun: boolean;
}

export interface PushSendResult {
  status: 'dry_run' | 'provider_accepted' | 'failed';
  providerMessageId: string | null;
  error: string | null;
  gone: boolean;
}

export function isPushConfigured(config: PushConfig): boolean {
  return Boolean(config.vapidPublicKey && config.vapidPrivateKey && config.vapidSubject);
}

export function createPushSender(config: PushConfig) {
  const configured = isPushConfigured(config);
  if (configured) {
    webpush.setVapidDetails(config.vapidSubject, config.vapidPublicKey, config.vapidPrivateKey);
  }

  return {
    configured,
    dryRun: config.dryRun,
    publicKey: configured ? config.vapidPublicKey : null,

    async send(params: {
      subscription: { endpoint: string; keys: { p256dh: string; auth: string } };
      payload: {
        title: string;
        body: string;
        url: string;
        tag: string;
        slot: string;
        localDay: string;
      };
      idempotencyKey: string;
    }): Promise<PushSendResult> {
      if (config.dryRun || !configured) {
        return {
          status: 'dry_run',
          providerMessageId: `dry-${params.idempotencyKey}`,
          error: null,
          gone: false,
        };
      }

      try {
        const res = await webpush.sendNotification(
          params.subscription,
          JSON.stringify(params.payload),
          {
            TTL: 3600,
            headers: {
              'Idempotency-Key': params.idempotencyKey,
            },
          }
        );
        return {
          status: 'provider_accepted',
          providerMessageId: String(res.statusCode),
          error: null,
          gone: false,
        };
      } catch (err: unknown) {
        const statusCode =
          typeof err === 'object' && err !== null && 'statusCode' in err
            ? Number((err as { statusCode?: number }).statusCode)
            : 0;
        const message = err instanceof Error ? err.message : String(err);
        return {
          status: 'failed',
          providerMessageId: null,
          error: message,
          gone: statusCode === 404 || statusCode === 410,
        };
      }
    },
  };
}

export type PushSender = ReturnType<typeof createPushSender>;
