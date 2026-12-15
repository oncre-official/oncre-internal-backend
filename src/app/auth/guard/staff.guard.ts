import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { LogRepository } from '@on/app/log/repository/log.repository';
import { RoleRepository } from '@on/app/role/repository/role.repository';
import { UserDocument } from '@on/app/user/model/user.model';

import { BaseGuard } from './base.guard';

// merchants sign up themselves now, so "signed in" isn't enough for staff lists
const NOT_STAFF = ['merchant', 'customer'];

/**
 * Any OnCRE staff role, including ones admins create later. Merchants and customers are refused.
 * Has to come after JwtAuthGuard.
 */
@Injectable()
export class StaffGuard extends BaseGuard implements CanActivate {
  constructor(reflector: Reflector, role: RoleRepository, log: LogRepository) {
    super(reflector, role, log);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const user: UserDocument = context.switchToHttp().getRequest().user;

    const role = user?.roleId ? await this.role.findById(user.roleId) : null;
    if (!role || NOT_STAFF.includes(role.name)) await this.deny(context, 'Staff only');

    return true;
  }
}
