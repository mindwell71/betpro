/**
 * Prints a new VAPID key pair for push notifications. Run once, put the values in
 * .env.production, and keep them: changing them stops existing subscriptions working.
 *
 *   pnpm push:keys
 */
import webpush from 'web-push';

const k = webpush.generateVAPIDKeys();
console.log(`VAPID_PUBLIC_KEY=${k.publicKey}\nVAPID_PRIVATE_KEY=${k.privateKey}\nVAPID_SUBJECT=mailto:support@your-domain.com`);
