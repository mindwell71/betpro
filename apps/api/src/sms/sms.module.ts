import { Controller, Global, HttpCode, Logger, Module, Post, Req, type RawBodyRequest } from '@nestjs/common';
import type { FastifyRequest } from 'fastify';
import { APP_CONFIG, type AppConfig } from '../config';
import { createSmsSender, SMS_SENDER } from './sms';
import { SecretsService } from '../secrets/secrets.service';

/** Masks a phone number for logs: +263771234567 → +26377****567. */
const mask = (p: string) => (p.length > 7 ? `${p.slice(0, 6)}****${p.slice(-3)}` : '****');

/**
 * Callback URLs to enter in the Africa's Talking dashboard (SMS → SMS Callback URLs):
 * - Delivery reports: https://<domain>/api/v1/sms/africastalking/delivery
 * - Incoming messages: https://<domain>/api/v1/sms/africastalking/incoming
 * Reports are only logged (failed deliveries as warnings); nothing is changed from them.
 */
@Controller({ path: 'sms/africastalking', version: '1' })
export class SmsCallbackController {
  private readonly log = new Logger('SMS');

  private fields(req: RawBodyRequest<FastifyRequest>): Record<string, string> {
    const raw = req.rawBody?.toString('utf8') ?? '';
    if (raw.length === 0 || raw.length > 4000) return {};
    try {
      return Object.fromEntries(new URLSearchParams(raw));
    } catch {
      return {};
    }
  }

  @Post('delivery')
  @HttpCode(200)
  delivery(@Req() req: RawBodyRequest<FastifyRequest>) {
    const f = this.fields(req);
    const line = `delivery ${String(f.status ?? '?').slice(0, 20)} to ${mask(String(f.phoneNumber ?? ''))} (id ${String(f.id ?? '?').slice(0, 60)})`;
    if (f.status === 'Failed' || f.status === 'Rejected') this.log.warn(`${line}: ${String(f.failureReason ?? 'no reason given').slice(0, 60)}`);
    else this.log.log(line);
    return 'OK';
  }

  @Post('incoming')
  @HttpCode(200)
  incoming() {
    // Players are not expected to reply by SMS; replies are acknowledged and ignored.
    return 'OK';
  }
}

@Global()
@Module({
  controllers: [SmsCallbackController],
  providers: [{ provide: SMS_SENDER, inject: [APP_CONFIG, SecretsService], useFactory: (c: AppConfig, keys: SecretsService) => createSmsSender(c, keys) }],
  exports: [SMS_SENDER],
})
export class SmsModule {}
