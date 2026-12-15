import * as dotenv from 'dotenv';
dotenv.config();

const isProd = process.env.ENV === 'production';

const slackWebhook = isProd ? process.env.PROD_SLACK_API_HOOK_URL : process.env.DEV_SLACK_API_HOOK_URL;

export const config = {
  port: process.env.PORT || 3001,
  app: {
    baseUrl: process.env.BASE_URL || 'https://6ebe-102-89-22-248.ngrok-free.app',
    env: process.env.ENV || 'development',
    isProd,
    officialNumber: process.env.ONCRE_OFFICIAL_NUMBER ?? '07127099778',
    curreny: process.env.ONCRE_CURRENCY ?? 'NGN',
    webBaseUrl: isProd ? 'https://onbuffah.com/app/repayment' : 'https://staging.onbuffah.com/app/repayment',
    // number of proxies in front of the app (e.g. 1 for one load balancer). unset keeps the old behaviour
    trustProxy: process.env.TRUST_PROXY ? Number(process.env.TRUST_PROXY) : true,
  },
  email: {
    defaultTo: process.env.EMAIL_DEFAULT_TO,
    defaultFrom: process.env.EMAIL_DEFAULT_FROM,
  },
  db: {
    url: process.env.MONGO_URL,
  },
  jwt: {
    secret: process.env.JWT_SECRET,
    expiresIn: process.env.JWT_EXPIRES_IN,
    saltOrRounds: Number(process.env.JWT_SALT),
  },
  redis: {
    host: 'localhost',
    port: 6379,
    url: 'redis://localhost:6379',
  },
  utilities: {},
  termii: {
    apiKey: process.env.TERMII_API_KEY,
    secretKey: process.env.TERMII_SECRET_KEY,
    senderId: process.env.TERMII_SENDER_ID || 'N-Alert',
  },
  paystack: {
    secretKey: process.env.PAYSTACK_SECRET_KEY || '',
  },
  flutterwave: {
    secretKey: process.env.FLUTTERWAVE_SECRET_KEY,
    encryptionKey: process.env.FLUTTERWAVE_ENCRYPTION_KEY,
    webhookSecret: process.env.FLUTTERWAVE_WEBHOOK_SECRET || 'oncre-app',
    callbackUrl:
      process.env.FLUTTERWAVE_CALLBACK_URL || 'https://staging-api.onbuffah.com/api/v1/payments/flutterwave/callback',
  },
  slack: {
    webhookUrl: slackWebhook,
    chatHookUrl: process.env.MSG_SLACK_API_HOOK_URL,
    requestHookUrl: process.env.TRADES_SLACK_API_HOOK_URL,
  },
  brevo: {
    apiKey: process.env.BREVO_API_KEY,
    sendEmail: process.env.BREVO_SENDER_EMAIL || 'noreply@oncre.com',
    replyEmail: process.env.BREVO_REPLY_EMAIL || 'info@oncre.com',
  },
  cloudinary: {
    appKey: process.env.CLOUDINARY_ACCOUNT_KEY,
    cloudName: process.env.CLOUDINARY_CLOUD_NAME,
    apiSecret: process.env.CLOUDINARY_SECRET_KEY,
  },
  qoreId: {
    clientId: process.env.QOREID_CLIENT_ID,
    secretKey: process.env.QOREID_SECRET_KEY,
  },
  kyc: {
    hashSecret: process.env.KYC_HASH_SECRET,
    // KYB_VERIFY_CAC=false skips the CAC check (not allowed in production)
    verifyCac: isProd || process.env.KYB_VERIFY_CAC !== 'false',
  },
  paga: {
    baseUrl: process.env.PAGA_BASE_URL || 'https://beta-collect.paga.com',
    // business API (payouts to banks). same keys as collect, live is https://www.mypaga.com
    businessBaseUrl: process.env.PAGA_BUSINESS_BASE_URL || 'https://beta.mypaga.com',
    publicKey: process.env.PAGA_PUBLIC_KEY,
    secretKey: process.env.PAGA_SECRET_KEY,
    hashKey: process.env.PAGA_HASH_KEY,
    // how much of paga's collection fee the debtor pays, the rest comes out of the payment.
    // TODO: waiting on the client for this
    payerFeeShare: Number(process.env.PAGA_PAYER_FEE_SHARE ?? 0),
    // paga's limit (about 10 at once) is per API key, so split it across servers sharing the key
    maxConcurrent: Number(process.env.PAGA_MAX_CONCURRENT ?? 8),
  },
  smsAlerts: {
    // naira per SMS alert, taken from the merchant's wallet. 0 or not set = free
    fee: Number(process.env.SMS_ALERT_FEE ?? 0),
  },
  firebase: {
    projectId: process.env.FIREBASE_PROJECT_ID,
    clientEmail: process.env.FIREBASE_CLIENT_EMAIL,
    // key is on one line in .env with \n
    privateKey: process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n'),
  },
  providers: {
    sms: process.env.SMS_PROVIDER || 'termii',
    kyc: process.env.KYC_PROVIDER || 'qoreid',
    wallet: process.env.WALLET_PROVIDER || 'paga',
    push: process.env.PUSH_PROVIDER || 'fcm',
  },
};
