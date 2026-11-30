import { Global, Module } from '@nestjs/common';
import { APP_CONFIG, type AppConfig } from '../config';
import { createSmsSender, SMS_SENDER } from './sms';

@Global()
@Module({
  providers: [{ provide: SMS_SENDER, inject: [APP_CONFIG], useFactory: (c: AppConfig) => createSmsSender(c) }],
  exports: [SMS_SENDER],
})
export class SmsModule {}
