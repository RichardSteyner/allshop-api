import {
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService, JwtSignOptions } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { User, UserRole } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { LoginDto } from './dto/login.dto.js';
import { AuthPrincipal, SafeUser, TokenPayload } from './auth.types.js';

type AuthResponse = {
  accessToken: string;
  refreshToken: string;
  tokenType: 'Bearer';
  user: SafeUser;
};

@Injectable()
export class AuthService {
  private readonly accessSecret: string;
  private readonly refreshSecret: string;
  private readonly accessTtl: JwtSignOptions['expiresIn'];
  private readonly refreshTtl: JwtSignOptions['expiresIn'];

  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    config: ConfigService,
  ) {
    this.accessSecret = config.getOrThrow<string>('JWT_ACCESS_SECRET');
    this.refreshSecret = config.getOrThrow<string>('JWT_REFRESH_SECRET');
    this.accessTtl = config.getOrThrow<string>('JWT_ACCESS_TTL') as JwtSignOptions['expiresIn'];
    this.refreshTtl = config.getOrThrow<string>('JWT_REFRESH_TTL') as JwtSignOptions['expiresIn'];
  }

  async login(dto: LoginDto): Promise<AuthResponse> {
    const user = await this.prisma.user.findUnique({
      where: { email: dto.email.trim().toLowerCase() },
    });
    if (!user?.isActive || !(await argon2.verify(user.passwordHash, dto.password))) {
      throw new UnauthorizedException('Correo o contraseña incorrectos');
    }
    return this.issueTokens(user);
  }

  async refresh(refreshToken: string): Promise<AuthResponse> {
    let payload: TokenPayload;
    try {
      payload = await this.jwt.verifyAsync<TokenPayload>(refreshToken, {
        secret: this.refreshSecret,
      });
    } catch {
      throw new UnauthorizedException('Refresh token inválido o expirado');
    }
    if (payload.tokenUse !== 'refresh') {
      throw new UnauthorizedException('Refresh token inválido');
    }

    const user = await this.prisma.user.findUnique({ where: { id: payload.sub } });
    if (
      !user?.isActive ||
      !user.refreshTokenHash ||
      !(await argon2.verify(user.refreshTokenHash, refreshToken))
    ) {
      throw new UnauthorizedException('Refresh token revocado');
    }
    return this.issueTokens(user, user.refreshTokenHash);
  }

  async logout(userId: string): Promise<{ success: true }> {
    await this.prisma.user.update({
      where: { id: userId },
      data: { refreshTokenHash: null },
    });
    return { success: true };
  }

  async me(principal: AuthPrincipal): Promise<SafeUser> {
    const user = await this.prisma.user.findUnique({
      where: { id: principal.sub },
      select: { id: true, email: true, name: true, role: true, isActive: true },
    });
    if (!user?.isActive) {
      throw new UnauthorizedException('Usuario inactivo o inexistente');
    }
    return this.toSafeUser(user);
  }

  private async issueTokens(
    user: User,
    expectedRefreshTokenHash?: string,
  ): Promise<AuthResponse> {
    const principal: AuthPrincipal = {
      sub: user.id,
      email: user.email,
      role: user.role as UserRole,
    };
    const [accessToken, refreshToken] = await Promise.all([
      this.jwt.signAsync(
        { ...principal, tokenUse: 'access' } satisfies TokenPayload,
        { secret: this.accessSecret, expiresIn: this.accessTtl },
      ),
      this.jwt.signAsync(
        { ...principal, tokenUse: 'refresh' } satisfies TokenPayload,
        { secret: this.refreshSecret, expiresIn: this.refreshTtl },
      ),
    ]);
    const refreshTokenHash = await argon2.hash(refreshToken);
    if (expectedRefreshTokenHash) {
      const update = await this.prisma.user.updateMany({
        where: { id: user.id, refreshTokenHash: expectedRefreshTokenHash, isActive: true },
        data: { refreshTokenHash },
      });
      if (update.count !== 1) {
        throw new UnauthorizedException('Refresh token ya rotado');
      }
    } else {
      await this.prisma.user.update({
        where: { id: user.id },
        data: { refreshTokenHash },
      });
    }

    return {
      accessToken,
      refreshToken,
      tokenType: 'Bearer',
      user: this.toSafeUser(user),
    };
  }

  private toSafeUser(user: Pick<User, 'id' | 'email' | 'name' | 'role'>): SafeUser {
    return { sub: user.id, email: user.email, name: user.name, role: user.role };
  }
}