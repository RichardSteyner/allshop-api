import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import * as argon2 from 'argon2';
import { UserRole } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { AuthService } from './auth.service.js';

vi.mock('argon2', () => ({
  hash: vi.fn(),
  verify: vi.fn(),
}));

describe('AuthService', () => {
  const user = {
    id: 'user-id',
    email: 'admin@example.com',
    passwordHash: 'password-hash',
    refreshTokenHash: null,
    name: 'Admin',
    role: UserRole.ADMIN,
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
  const prisma = {
    user: {
      findUnique: vi.fn(),
      update: vi.fn(),
      updateMany: vi.fn(),
    },
  } as unknown as PrismaService;
  const jwt = {
    signAsync: vi.fn(),
    verifyAsync: vi.fn(),
  } as unknown as JwtService;
  const config = {
    getOrThrow: vi.fn((key: string) => {
      const values: Record<string, string> = {
        JWT_ACCESS_SECRET: 'access-secret-long-enough-for-tests-123',
        JWT_REFRESH_SECRET: 'refresh-secret-long-enough-for-tests-123',
        JWT_ACCESS_TTL: '15m',
        JWT_REFRESH_TTL: '7d',
      };
      return values[key];
    }),
  } as unknown as ConfigService;
  let service: AuthService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new AuthService(prisma, jwt, config);
  });

  it('rejects invalid credentials without returning whether the email exists', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue(null);

    await expect(
      service.login({ email: 'missing@example.com', password: 'wrong' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(vi.mocked(prisma.user.findUnique)).toHaveBeenCalledWith({
      where: { email: 'missing@example.com' },
    });
  });

  it('stores only a hash of the issued refresh token', async () => {
    vi.mocked(prisma.user.findUnique).mockResolvedValue(user);
    vi.mocked(argon2.verify).mockResolvedValue(true);
    vi.mocked(argon2.hash).mockResolvedValue('refresh-hash');
    vi.mocked(jwt.signAsync)
      .mockResolvedValueOnce('access-token')
      .mockResolvedValueOnce('refresh-token');
    vi.mocked(prisma.user.updateMany).mockResolvedValue({ count: 1 });

    const result = await service.login({
      email: ' ADMIN@example.com ',
      password: 'correct-password',
    });

    expect(result.refreshToken).toBe('refresh-token');
    expect(result.user).not.toHaveProperty('passwordHash');
    expect(vi.mocked(prisma.user.update)).toHaveBeenCalledWith({
      where: { id: user.id },
      data: { refreshTokenHash: 'refresh-hash' },
    });
  });

  it('revokes the stored refresh token on logout', async () => {
    vi.mocked(prisma.user.update).mockResolvedValue(user);

    await expect(service.logout(user.id)).resolves.toEqual({ success: true });
    expect(vi.mocked(prisma.user.update)).toHaveBeenCalledWith({
      where: { id: user.id },
      data: { refreshTokenHash: null },
    });
  });

  it('rotates a valid refresh token and persists only the replacement hash', async () => {
    vi.mocked(jwt.verifyAsync).mockResolvedValue({
      sub: user.id,
      email: user.email,
      role: user.role,
      tokenUse: 'refresh',
    });
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      ...user,
      refreshTokenHash: 'old-refresh-hash',
    });
    vi.mocked(argon2.verify).mockResolvedValue(true);
    vi.mocked(argon2.hash).mockResolvedValue('new-refresh-hash');
    vi.mocked(jwt.signAsync)
      .mockResolvedValueOnce('new-access-token')
      .mockResolvedValueOnce('new-refresh-token');
    vi.mocked(prisma.user.update).mockResolvedValue(user);

    const result = await service.refresh('old-refresh-token');

    expect(result.refreshToken).toBe('new-refresh-token');
    expect(vi.mocked(prisma.user.updateMany)).toHaveBeenCalledWith({
      where: { id: user.id, refreshTokenHash: 'old-refresh-hash', isActive: true },
      data: { refreshTokenHash: 'new-refresh-hash' },
    });
  });

  it('rejects a refresh token that has already been rotated', async () => {
    vi.mocked(jwt.verifyAsync).mockResolvedValue({
      sub: user.id,
      email: user.email,
      role: user.role,
      tokenUse: 'refresh',
    });
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      ...user,
      refreshTokenHash: 'current-refresh-hash',
    });
    vi.mocked(argon2.verify).mockResolvedValue(false);

    await expect(service.refresh('previous-refresh-token')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(vi.mocked(jwt.signAsync)).not.toHaveBeenCalled();
  });

  it('allows only one concurrent rotation of the same refresh token', async () => {
    vi.mocked(jwt.verifyAsync).mockResolvedValue({
      sub: user.id,
      email: user.email,
      role: user.role,
      tokenUse: 'refresh',
    });
    vi.mocked(prisma.user.findUnique).mockResolvedValue({
      ...user,
      refreshTokenHash: 'old-refresh-hash',
    });
    vi.mocked(argon2.verify).mockResolvedValue(true);
    vi.mocked(argon2.hash).mockResolvedValue('new-refresh-hash');
    vi.mocked(jwt.signAsync)
      .mockResolvedValueOnce('new-access-token')
      .mockResolvedValueOnce('new-refresh-token');
    vi.mocked(prisma.user.updateMany).mockResolvedValue({ count: 0 });

    await expect(service.refresh('old-refresh-token')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});