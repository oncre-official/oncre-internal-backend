import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiExcludeEndpoint, ApiProduces, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';

import { BusinessProfileDto, FaceCheckDto, SubmitBvnDto, VerifyBvnOtpDto } from '@on/app/onboarding/dto/onboarding.dto';
import { ApiErrorCodes, ApiErrors, ApiOkData } from '@on/decorators/api-response.decorator';
import { Roles } from '@on/decorators/roles.decorator';
import { User } from '@on/decorators/user.decorator';
import { ErrorResponse, JsonResponse } from '@on/handlers/responses';
import { ResponseDTO } from '@on/utils/types';

import { JwtAuthGuard } from '../auth/guard/auth.guard';
import { RoleGuard } from '../auth/guard/role.guard';
import { LogService } from '../log/log.service';
import { AuditAction } from '../log/type/audit-log.interface';

import {
  CreateWithdrawalDto,
  MerchantPaymentAccountDto,
  NotificationSettingsDto,
  PageQueryDto,
  ReconciliationQueryDto,
  ResolveWithdrawalDto,
  StaffIncomingQueryDto,
  StaffPaymentAccountDto,
  StaffWithdrawalQueryDto,
  StatementQueryDto,
  TransactionQueryDto,
  WithdrawalCheckDto,
} from './dto/wallet.dto';
import {
  BankDTO,
  BvnOtpSentDTO,
  BvnSubmittedDTO,
  IncomingPaymentDTO,
  IncomingPaymentPageDTO,
  NotificationSettingsDTO,
  PaymentAccountDTO,
  ReconciliationPageDTO,
  ResumeStepDTO,
  StaffWithdrawalDTO,
  StaffWithdrawalPageDTO,
  TransactionPageDTO,
  VerificationStatusDTO,
  WalletDTO,
  WithdrawalCheckDTO,
  WithdrawalDTO,
  WithdrawalPageDTO,
} from './dto/wallet.response';
import { Tier2Guard } from './guard/tier.guard';
import { auditStaffMoneyAction } from './helpers/staff-audit';
import { PaymentService } from './payment.service';
import { ReconciliationService } from './reconciliation.service';
import { SmsAlertService } from './sms-alert.service';
import { StatementService } from './statement.service';
import { ReviewOutcome } from './types/wallet.interface';
import { WalletSetupService } from './wallet-setup.service';
import { WalletService } from './wallet.service';
import { WithdrawalService } from './withdrawal.service';

import type { UserDocument } from '../user/model/user.model';
import type { Request, Response } from 'express';

const STAFF_ROLES = ['admin', 'super-admin', 'recovery-admin', 'recovery-officer'];

/**
 * Verification status and the create wallet steps. any logged in merchant, tier doesn't matter.
 */
@ApiTags('Merchant Verification')
@ApiErrors({ auth: true, forbidden: 'Not a merchant account.' })
@ApiBearerAuth()
@Roles('merchant')
@UseGuards(JwtAuthGuard, RoleGuard)
@Controller('merchant/verification')
export class MerchantVerificationController {
  constructor(private readonly setup: WalletSetupService) {}

  @ApiOperation({
    summary: 'Verification status',
    description: 'Status of each step, the tier and resumeStep (where the app should go next).',
  })
  @ApiOkData(VerificationStatusDTO, 'Status')
  @Get()
  async status(@User() user: UserDocument, @Res() res: Response, @Req() req: Request): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.setup.status(user));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({ summary: 'Business details', description: 'First step of Create Wallet.' })
  @ApiOkData(ResumeStepDTO, 'Saved')
  @Post('business')
  async business(
    @Body() payload: BusinessProfileDto,
    @User() user: UserDocument,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.setup.saveBusiness(user, payload));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({
    summary: 'Submit BVN',
    description:
      'Looks up the BVN, checks it is not used by another account and that its name matches the NIN. ' +
      'Returns the masked phone the OTP will go to. 3 failures -> 15 minute wait.',
  })
  @ApiOkData(BvnSubmittedDTO, 'BVN found')
  @ApiErrorCodes({
    BUSINESS_DETAILS_REQUIRED: 'save the business details first, nextStep business_details',
    BVN_IN_USE: 'BVN is on another account, nextStep sign_in',
    BVN_NAME_MISMATCH: 'name on the BVN does not match the NIN',
  })
  @Post('bvn')
  async bvn(
    @Body() payload: SubmitBvnDto,
    @User() user: UserDocument,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.setup.submitBvn(user, payload));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({ summary: 'Send OTP to BVN phone', description: 'Sends the code to the phone registered on the BVN.' })
  @ApiOkData(BvnOtpSentDTO, 'OTP sent')
  @ApiErrorCodes({
    BVN_REQUIRED: 'enter the BVN first, nextStep bvn',
    BVN_NO_PHONE: 'no phone on the BVN, nextStep face',
    OTP_DELIVERY_FAILED: 'SMS failed, nextStep face',
  })
  @Post('bvn/otp')
  async sendOtp(@User() user: UserDocument, @Res() res: Response, @Req() req: Request): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.setup.sendBvnOtp(user));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({
    summary: 'Verify BVN OTP',
    description: 'Correct -> BVN verified, wallet creation starts. 3 wrong -> 15 min wait + selfie offered.',
  })
  @ApiOkData(ResumeStepDTO, 'BVN verified')
  @ApiErrorCodes({
    BVN_REQUIRED: 'enter the BVN first, nextStep bvn',
    BVN_OTP_LOCKED: '3 wrong codes, wait 15 minutes or use the selfie, nextStep face',
  })
  @Post('bvn/otp/verify')
  async verifyOtp(
    @Body() payload: VerifyBvnOtpDto,
    @User() user: UserDocument,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.setup.verifyBvnOtp(user, payload));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({ summary: "Can't access this phone number?", description: 'Switches to the selfie.' })
  @ApiOkData(ResumeStepDTO, 'Selfie available')
  @ApiErrorCodes({
    BVN_REQUIRED: 'enter the BVN first, nextStep bvn',
  })
  @Post('face/start')
  async startFace(@User() user: UserDocument, @Res() res: Response, @Req() req: Request): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.setup.startFace(user));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({
    summary: 'Selfie (fallback)',
    description: 'Only when the BVN phone OTP route failed. Compared with the BVN photo. 3 failures -> 15 min wait.',
  })
  @ApiOkData(ResumeStepDTO, 'Identity verified')
  @ApiErrorCodes({
    BVN_REQUIRED: 'enter the BVN first, nextStep bvn',
    FACE_MISMATCH: 'selfie does not match the BVN photo, nextStep face',
  })
  @Post('face')
  async face(
    @Body() payload: FaceCheckDto,
    @User() user: UserDocument,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.setup.verifyFace(user, payload));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }
}

/**
 * Wallet routes, tier 2 only. tier 1 gets a 403 (WALLET_RESTRICTED, or WALLET_PENDING while it's being created).
 */
@ApiTags('Merchant Wallet')
@ApiErrors({
  auth: true,
  forbidden:
    'Not a merchant account, or the wallet is not ready. code W' +
    'ALLET_RESTRICTED (finish BVN, nextStep says where) or WALLET_PENDING (wallet still being created).',
})
@ApiBearerAuth()
@Roles('merchant')
@UseGuards(JwtAuthGuard, RoleGuard, Tier2Guard)
@Controller('merchant/wallet')
export class MerchantWalletController {
  constructor(
    private readonly walletService: WalletService,
    private readonly paymentService: PaymentService,
    private readonly statementService: StatementService,
    private readonly withdrawalService: WithdrawalService,
  ) {}

  @ApiOperation({ summary: 'Banks', description: 'Banks you can withdraw to. Cached for a week.' })
  @ApiOkData(BankDTO, 'Banks', { isArray: true })
  @Get('banks')
  async banks(@Res() res: Response, @Req() req: Request): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.withdrawalService.listBanks());
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({
    summary: 'Check withdrawal account',
    description: 'Account name and bank charge. The account has to be in your own name.',
  })
  @ApiOkData(WithdrawalCheckDTO, 'Account found')
  @ApiErrorCodes({
    WITHDRAWALS_PAUSED: 'withdrawals are paused while we check the balance',
    ACCOUNT_NAME_MISMATCH: 'account is not in their own name',
  })
  @Post('withdrawals/check')
  async checkWithdrawal(
    @Body() payload: WithdrawalCheckDto,
    @User() user: UserDocument,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.withdrawalService.check(user, payload));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({
    summary: 'Withdraw to my bank',
    description: 'Needs the PIN. Amount + bank charge is taken from the wallet. One withdrawal at a time.',
  })
  @ApiOkData(WithdrawalDTO, 'Withdrawal started')
  @ApiErrorCodes({
    PIN_LOCKED: 'too many wrong PINs, wait',
    PIN_CHANGE_REQUIRED: 'PIN must be changed through forgot PIN',
    WITHDRAWALS_PAUSED: 'withdrawals are paused while we check the balance',
    ACCOUNT_NAME_MISMATCH: 'account is not in their own name',
  })
  @Post('withdrawals')
  async withdraw(
    @Body() payload: CreateWithdrawalDto,
    @User() user: UserDocument,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.withdrawalService.create(user, payload));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({ summary: 'My withdrawals', description: 'Newest first.' })
  @ApiOkData(WithdrawalPageDTO, 'Withdrawals')
  @Get('withdrawals')
  async withdrawals(
    @Query() query: PageQueryDto,
    @User() user: UserDocument,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.withdrawalService.list(user._id, query));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({ summary: 'Withdrawal status', description: 'Poll this after starting a withdrawal.' })
  @ApiOkData(WithdrawalDTO, 'Withdrawal')
  @Get('withdrawals/:reference')
  async withdrawalStatus(
    @Param('reference') reference: string,
    @User() user: UserDocument,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.withdrawalService.get(user._id, reference));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({ summary: 'My wallet', description: 'Account number and balances (naira).' })
  @ApiOkData(WalletDTO, 'Wallet')
  @Get()
  async wallet(@User() user: UserDocument, @Res() res: Response, @Req() req: Request): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.walletService.getMyWallet(user._id));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({
    summary: 'Transaction history',
    description:
      'Newest first. Filter by from/to (days, Lagos time), type (comma list), direction (credit/debit) or caseId.',
  })
  @ApiOkData(TransactionPageDTO, 'Transactions')
  @Get('transactions')
  async transactions(
    @Query() query: TransactionQueryDto,
    @User() user: UserDocument,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.walletService.getMyTransactions(user._id, query));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({
    summary: 'Download statement',
    description:
      'PDF (default) or CSV for up to a year. Same filters as the history; balances are always for the whole account.',
  })
  @ApiProduces('application/pdf', 'text/csv')
  @ApiOkResponse({ description: 'The file, sent as an attachment', schema: { type: 'string', format: 'binary' } })
  @Get('statement')
  async statement(
    @Query() query: StatementQueryDto,
    @User() user: UserDocument,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<unknown> {
    try {
      const file = await this.statementService.build(user._id, query);

      res.setHeader('Content-Type', file.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
      res.setHeader('Cache-Control', 'no-store');

      if (Buffer.isBuffer(file.body)) return res.send(file.body);

      file.body.on('error', () => res.destroy());
      return file.body.pipe(res);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({
    summary: 'Generate payment account',
    description: 'One-time account (30 minutes). With caseId = payment on that case; without = fund my wallet.',
  })
  @ApiOkData(PaymentAccountDTO, 'Payment account')
  @Post('payment-accounts')
  async createPaymentAccount(
    @Body() payload: MerchantPaymentAccountDto,
    @User() user: UserDocument,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.paymentService.createForMerchant(user, payload));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({
    summary: 'Payment account status',
    description: 'Poll this while the account is open. status turns paid once the money arrives.',
  })
  @ApiOkData(PaymentAccountDTO, 'Payment account')
  @Get('payment-accounts/:reference')
  async paymentAccount(
    @Param('reference') reference: string,
    @User() user: UserDocument,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.paymentService.getForMerchant(user, reference));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }
}

/**
 * Merchant notification settings. Any logged in merchant can read them, turning SMS alerts on needs a wallet.
 */
@ApiTags('Merchant Settings')
@ApiErrors({ auth: true, forbidden: 'Not a merchant account.' })
@ApiBearerAuth()
@Roles('merchant')
@UseGuards(JwtAuthGuard, RoleGuard)
@Controller('merchant/settings')
export class MerchantSettingsController {
  constructor(private readonly smsAlerts: SmsAlertService) {}

  @ApiOperation({ summary: 'Notification settings', description: 'SMS alerts on/off and what one alert costs.' })
  @ApiOkData(NotificationSettingsDTO, 'Notification settings')
  @Get('notifications')
  async notifications(@User() user: UserDocument, @Res() res: Response, @Req() req: Request): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.smsAlerts.getSettings(user._id));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({
    summary: 'Turn SMS alerts on or off',
    description:
      'Off by default. Each alert (money in or out) costs the fee shown in GET, taken from the wallet. ' +
      'Show the fee before they confirm. Needs a wallet.',
  })
  @ApiOkData(NotificationSettingsDTO, 'Saved')
  @Patch('notifications')
  async updateNotifications(
    @Body() payload: NotificationSettingsDto,
    @User() user: UserDocument,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.smsAlerts.updateSettings(user._id, payload.smsAlerts));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }
}

/**
 * Staff routes.
 */
@ApiTags('Wallets (staff)')
@ApiErrors({ auth: true, forbidden: "Your role can't use this route." })
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RoleGuard)
@Controller('wallets')
export class StaffWalletController {
  constructor(
    private readonly paymentService: PaymentService,
    private readonly reconciliation: ReconciliationService,
    private readonly log: LogService,
  ) {}

  @ApiOperation({
    summary: 'Generate payment account for a case',
    description:
      'Roles: admin, super-admin, recovery-admin, recovery-officer. Refused (MERCHANT_WALLET_REQUIRED) if the merchant has no wallet yet; the merchant is notified.',
  })
  @ApiOkData(PaymentAccountDTO, 'Payment account')
  @ApiErrorCodes({
    MERCHANT_WALLET_REQUIRED: 'merchant has no wallet yet, they have been notified',
  })
  @Roles(...STAFF_ROLES)
  @Post('payment-accounts')
  async createPaymentAccount(
    @Body() payload: StaffPaymentAccountDto,
    @User() user: UserDocument,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      const result = await auditStaffMoneyAction(
        this.log,
        user,
        req,
        {
          action: AuditAction.CREATE,
          description: `Generated a payment account of NGN ${payload.amount} for case ${payload.caseId}`,
          recordType: 'case',
          recordId: payload.caseId,
          metadata: { amount: payload.amount, caseId: payload.caseId },
        },
        () => this.paymentService.createForStaff(user, payload),
      );
      return JsonResponse(res, result);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({
    summary: 'Reconciliation results',
    description: 'Roles: admin, super-admin. Filter by status=mismatch to see problems.',
  })
  @ApiOkData(ReconciliationPageDTO, 'Results')
  @Roles('admin', 'super-admin')
  @Get('reconciliations')
  async reconciliations(
    @Query() query: ReconciliationQueryDto,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.reconciliation.list(query));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({
    summary: 'Incoming payments',
    description: 'Roles: admin, super-admin. Newest first. status=failed for payments that stopped after 10 tries.',
  })
  @ApiOkData(IncomingPaymentPageDTO, 'Payments')
  @Roles('admin', 'super-admin')
  @Get('incoming-payments')
  async incomingPayments(
    @Query() query: StaffIncomingQueryDto,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.paymentService.listForStaff(query));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({
    summary: 'Retry a failed incoming payment',
    description:
      'Roles: super-admin. Fix the cause first (see lastError). Steps that already went through are skipped.',
  })
  @ApiOkData(IncomingPaymentDTO, 'Retried')
  @Roles('super-admin')
  @Post('incoming-payments/:id/retry')
  async retryIncoming(
    @Param('id') id: string,
    @User() user: UserDocument,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      const result = await auditStaffMoneyAction(
        this.log,
        user,
        req,
        {
          action: AuditAction.UPDATE,
          description: `Retried failed incoming payment ${id}`,
          recordType: 'incoming_payment',
          recordId: id,
        },
        () => this.paymentService.retryFailed(id, user._id),
      );
      return JsonResponse(res, result);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({ summary: 'Resume withdrawals', description: 'Roles: super-admin. After a mismatch has been fixed.' })
  @ApiOkData(null, 'Resumed')
  @Roles('super-admin')
  @Post(':walletId/resume-withdrawals')
  async resumeWithdrawals(
    @Param('walletId') walletId: string,
    @User() user: UserDocument,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      const result = await auditStaffMoneyAction(
        this.log,
        user,
        req,
        {
          action: AuditAction.APPROVE,
          description: `Resumed withdrawals on wallet ${walletId}`,
          recordType: 'wallet',
          recordId: walletId,
        },
        () => this.reconciliation.resumeWithdrawals(walletId, user._id),
      );
      return JsonResponse(res, result);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }
}

/**
 * Withdrawals for staff, mainly the ones stuck in needs_review.
 */
@ApiTags('Withdrawals (staff)')
@ApiErrors({ auth: true, forbidden: "Your role can't use this route." })
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RoleGuard)
@Controller('withdrawals')
export class StaffWithdrawalController {
  constructor(
    private readonly withdrawalService: WithdrawalService,
    private readonly log: LogService,
  ) {}

  @ApiOperation({
    summary: 'Withdrawals',
    description: 'Roles: admin, super-admin. Newest first. status=needs_review for the stuck ones.',
  })
  @ApiOkData(StaffWithdrawalPageDTO, 'Withdrawals')
  @Roles('admin', 'super-admin')
  @Get()
  async withdrawals(
    @Query() query: StaffWithdrawalQueryDto,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      return JsonResponse(res, await this.withdrawalService.listForStaff(query));
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }

  @ApiOperation({
    summary: 'Resolve a withdrawal in review',
    description:
      'Roles: super-admin. Check the reference with Paga first. paid = close it as completed, failed = money goes back to the merchant.',
  })
  @ApiOkData(StaffWithdrawalDTO, 'Resolved')
  @Roles('super-admin')
  @Post(':reference/resolve')
  async resolve(
    @Param('reference') reference: string,
    @Body() payload: ResolveWithdrawalDto,
    @User() user: UserDocument,
    @Res() res: Response,
    @Req() req: Request,
  ): Promise<ResponseDTO> {
    try {
      const result = await auditStaffMoneyAction(
        this.log,
        user,
        req,
        {
          // paid closes it, failed sends the money back to the merchant
          action: payload.outcome === ReviewOutcome.PAID ? AuditAction.APPROVE : AuditAction.REJECT,
          description: `Resolved withdrawal ${reference} as ${payload.outcome}`,
          recordType: 'withdrawal',
          recordReference: reference,
          metadata: { outcome: payload.outcome, note: payload.note },
        },
        () => this.withdrawalService.resolve(reference, user._id, payload),
      );
      return JsonResponse(res, result);
    } catch (error) {
      return ErrorResponse(res, error, req);
    }
  }
}

/**
 * Paga webhooks. Open route, we only trust it if the hash checks out.
 */
@ApiTags('Webhooks')
@Controller('webhooks')
export class WalletWebhookController {
  constructor(
    private readonly paymentService: PaymentService,
    private readonly withdrawalService: WithdrawalService,
  ) {}

  @ApiExcludeEndpoint()
  @HttpCode(200)
  @Post('paga/payout')
  async pagaPayout(
    @Body() body: Record<string, unknown>,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<Response> {
    try {
      await this.withdrawalService.handleWebhook(req.headers as Record<string, string>, body);

      return res.status(200).json({ status: 'SUCCESS' });
    } catch (error: unknown) {
      const status =
        error && typeof (error as { getStatus?: () => number }).getStatus === 'function'
          ? (error as { getStatus: () => number }).getStatus()
          : 500;

      // anything but 200 makes paga retry
      return res.status(status).json({ status: 'FAILED' });
    }
  }

  @ApiExcludeEndpoint()
  @HttpCode(200)
  @Post('paga')
  async paga(@Body() body: any, @Req() req: Request, @Res() res: Response): Promise<Response> {
    try {
      await this.paymentService.handleWebhook(req.headers as Record<string, any>, body);

      return res.status(200).json({ status: 'SUCCESS' });
    } catch (error: any) {
      const status = typeof error?.getStatus === 'function' ? error.getStatus() : 500;

      // anything but 200 makes paga retry, which is fine unless the signature was bad
      return res.status(status).json({ status: 'FAILED' });
    }
  }
}
