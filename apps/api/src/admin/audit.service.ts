import { Inject, Injectable } from '@nestjs/common';
import { adminAuditLog, type DbHandle } from '@betpro/db';
import { DB } from '../db/db.module';

export interface AuditEntry {
  adminId: number | null;
  action: string;
  entity?: string;
  entityId?: string | number;
  details?: Record<string, unknown>;
  ip?: string;
}

@Injectable()
export class AuditService {
  constructor(@Inject(DB) private readonly handle: DbHandle) {}

  async record(e: AuditEntry): Promise<void> {
    await this.handle.db.insert(adminAuditLog).values({
      adminId: e.adminId,
      action: e.action,
      entity: e.entity ?? null,
      entityId: e.entityId !== undefined ? String(e.entityId) : null,
      details: e.details ?? null,
      ip: e.ip?.slice(0, 64) ?? null,
    });
  }
}
