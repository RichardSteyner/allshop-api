import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import type { Request } from 'express';
import { AuthPrincipal } from './auth.types.js';

@Injectable()
export class AdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request & { user?: AuthPrincipal }>();
    if (request.user?.role !== 'ADMIN') {
      throw new ForbiddenException('Se requiere el rol ADMIN');
    }
    return true;
  }
}