import { UserRole } from '../generated/prisma/client.js';

export type AuthPrincipal = {
  sub: string;
  email: string;
  role: UserRole;
};

export type TokenPayload = AuthPrincipal & {
  tokenUse: 'access' | 'refresh';
};

export type SafeUser = Pick<AuthPrincipal, 'sub' | 'email' | 'role'> & {
  name: string;
};