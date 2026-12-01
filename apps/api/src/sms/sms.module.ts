import { Global, Module } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config';
import { createSmsSender, SMS_SENDER } from './sms';
import { SecretsService } from '../secrets/secrets.service';

@Global()
@Module({
  providers: [{ provide: SMS_SENDER, inject: [APP_CONFIG, SecretsService], useFactory: (c: AppConfig, keys: SecretsService) => createSmsSender(c, keys) }],
  exports: [SMS_SENDER],
})
export class SmsModule {}
