import { BadRequestException, Body, Controller, Get, HttpCode, Inject, Injectable, Module, NotFoundException, Param, ParseIntPipe, Post, Query, UseGuards } from '@nestjs/common';
import { z } from 'zod';
import { and, desc, eq, gte, or, partnerEnquiries, sql, type DbHandle } from '@betpro/db';
import { DB } from '../db/db.module';
import { parse } from '../common/validation';
import { AdminModule } from '../admin/admin.module';
import { AdminGuard, ClientIp, CurrentAdmin, Roles } from '../admin/admin.guard';
import type { AdminIdentity } from '../admin/admin-auth.service';
import { AuditService } from '../admin/audit.service';

export const PARTNER_KINDS = ['investor', 'business', 'advertising', 'agents', 'other'] as const;
const MAX_PER_DAY = 3;

/**
 * "Become a partner" enquiries. The website only collects contact details and a message: it never
 * takes money and never promises a return. The owner follows up and agrees anything in writing.
 */
@Injectable()
export class PartnersService {
  constructor(@Inject(DB) private readonly handle: DbHandle) {}

  private get db() {
    return this.handle.db;
  }

  async submit(input: { fullName: string; phone: string; email?: string; kind: (typeof PARTNER_KINDS)[number]; message: string }, ip: string) {
    const since = new Date(Date.now() - 24 * 3600_000);
    const [recent] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(partnerEnquiries)
      .where(and(gte(partnerEnquiries.createdAt, since), or(eq(partnerEnquiries.phone, input.phone), eq(partnerEnquiries.ip, ip))));
    if ((recent?.n ?? 0) >= MAX_PER_DAY)
      throw new BadRequestException({ message: 'We already have your request. Our team will contact you soon.', reason: 'too_many' });
    const [row] = await this.db
      .insert(partnerEnquiries)
      .values({ fullName: input.fullName, phone: input.phone, email: input.email || null, kind: input.kind, message: input.message, ip })
      .returning({ id: partnerEnquiries.id });
    return { id: row!.id };
  }

  async list(status?: 'new' | 'contacted' | 'closed') {
    const rows = await this.db
      .select()
      .from(partnerEnquiries)
      .where(status ? eq(partnerEnquiries.status, status) : undefined)
      .orderBy(desc(partnerEnquiries.id))
      .limit(200);
    const [counts] = await this.db.execute<{ new: string; contacted: string; closed: string }>(
      sql`select count(*) filter (where status = 'new') as new, count(*) filter (where status = 'contacted') as contacted, count(*) filter (where status = 'closed') as closed from partner_enquiries`,
    );
    return {
      data: rows.map(({ ip: _ip, ...r }) => r),
      counts: { new: Number(counts?.new ?? 0), contacted: Number(counts?.contacted ?? 0), closed: Number(counts?.closed ?? 0) },
    };
  }

  async newCount() {
    const [row] = await this.db.select({ n: sql<number>`count(*)::int` }).from(partnerEnquiries).where(eq(partnerEnquiries.status, 'new'));
    return row?.n ?? 0;
  }

  async setStatus(id: number, status: 'new' | 'contacted' | 'closed') {
    const [row] = await this.db.update(partnerEnquiries).set({ status, updatedAt: new Date() }).where(eq(partnerEnquiries.id, id)).returning({ id: partnerEnquiries.id });
    if (!row) throw new NotFoundException('Request not found');
    return { ok: true };
  }
}

const enquirySchema = z.object({
  fullName: z.string().trim().min(2, 'Enter your full name').max(100),
  phone: z
    .string()
    .trim()
    .transform((v) => v.replace(/[\s-]/g, ''))
    .pipe(z.string().regex(/^\+?\d{9,15}$/, 'Enter a valid phone number')),
  email: z.union([z.literal(''), z.string().trim().email('Enter a valid email').max(200)]).optional(),
  kind: z.enum(PARTNER_KINDS),
  message: z.string().trim().min(10, 'Tell us a little more (at least 10 characters)').max(2000),
});
const statusSchema = z.object({ status: z.enum(['new', 'contacted', 'closed']) });

@Controller('v1/partner-enquiries')
export class PartnersController {
  constructor(@Inject(PartnersService) private readonly partners: PartnersService) {}

  @Post()
  @HttpCode(201)
  async submit(@Body() body: unknown, @ClientIp() ip: string) {
    return this.partners.submit(parse(enquirySchema, body), ip);
  }
}

@Controller('admin/partner-enquiries')
@UseGuards(AdminGuard)
@Roles('owner')
export class AdminPartnersController {
  constructor(
    @Inject(PartnersService) private readonly partners: PartnersService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  @Get()
  async list(@Query('status') status?: string) {
    const s = status === 'new' || status === 'contacted' || status === 'closed' ? status : undefined;
    return this.partners.list(s);
  }

  @Post(':id/status')
  @HttpCode(200)
  async setStatus(@Param('id', ParseIntPipe) id: number, @Body() body: unknown, @CurrentAdmin() admin: AdminIdentity, @ClientIp() ip: string) {
    const v = parse(statusSchema, body);
    await this.partners.setStatus(id, v.status);
    await this.audit.record({ adminId: admin.id, action: 'partner_enquiry.status', entity: 'partner_enquiry', entityId: id, details: v, ip });
    return { ok: true };
  }
}

@Module({
  imports: [AdminModule],
  controllers: [PartnersController, AdminPartnersController],
  providers: [PartnersService],
  exports: [PartnersService],
})
export class PartnersModule {}
